// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"errors"
	"io"
	"net/http"
	"strings"

	dejavuutil "github.com/siyuan-note/dejavu/util"
	"github.com/siyuan-note/httpclient"
)

var errSyncWebDAVResponseTooLarge = errors.New("WebDAV response exceeds size limit")

const syncWebDAVLatestLimit = 1 << 10

type syncWebDAVTransport struct {
	base             http.RoundTripper
	maxResponseBytes int64
}

func newSyncWebDAVTransport(skipTLSVerify bool) *syncWebDAVTransport {
	return &syncWebDAVTransport{
		base:             httpclient.NewTransport(skipTLSVerify),
		maxResponseBytes: dejavuutil.MaxCloudMetadataCompressedBytes,
	}
}

func (t *syncWebDAVTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	resp, err := t.base.RoundTrip(req)
	if err != nil {
		return nil, err
	}
	if req.Method == http.MethodHead || resp.StatusCode == http.StatusNotModified || resp.Body == nil {
		return resp, nil
	}
	limit := t.maxResponseBytes
	if req.Method == http.MethodGet && strings.HasSuffix(req.URL.Path, "/siyuan/repo/refs/latest") {
		limit = min(limit, syncWebDAVLatestLimit)
	}
	if resp.ContentLength > limit {
		resp.Body.Close()
		return nil, errSyncWebDAVResponseTooLarge
	}
	// Transport 展开的 gzip 响应没有 Content-Length，须限制实际交给 WebDAV 客户端的字节数。
	resp.Body = &syncWebDAVResponseBody{ReadCloser: resp.Body, remaining: limit}
	return resp, nil
}

type syncWebDAVResponseBody struct {
	io.ReadCloser
	remaining int64
}

func (r *syncWebDAVResponseBody) Read(p []byte) (n int, err error) {
	if len(p) == 0 {
		return 0, nil
	}
	if r.remaining < 0 {
		return 0, errSyncWebDAVResponseTooLarge
	}
	if r.remaining == 0 {
		if n, err = r.ReadCloser.Read(p[:1]); n > 0 {
			r.remaining = -1
			return 0, errSyncWebDAVResponseTooLarge
		}
		return 0, err
	}
	n, err = r.ReadCloser.Read(p[:min(int64(len(p)), r.remaining)])
	r.remaining -= int64(n)
	return n, err
}
