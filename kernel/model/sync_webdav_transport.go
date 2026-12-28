// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"bytes"
	"encoding/xml"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"

	"github.com/siyuan-note/dejavu/cloud"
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
	cloud.ObserveWebDAVResponse(req, resp)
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
	if req.Method == "PROPFIND" && resp.StatusCode == http.StatusMultiStatus {
		// gowebdav 会忽略 XML 读取错误和没有成功属性的条目。先校验整个响应，避免用部分目录计算同步差异或清理对象。
		data, readErr := io.ReadAll(resp.Body)
		resp.Body.Close()
		if readErr != nil {
			return nil, readErr
		}
		if !validSyncWebDAVListing(req, data) {
			return nil, cloud.ErrWebDAVInvalidResponse
		}
		resp.Body = io.NopCloser(bytes.NewReader(data))
	}
	return resp, nil
}

// 空目录也应包含集合自身。逐条检查，避免同时保留两份完整的目录结构。
func validSyncWebDAVListing(req *http.Request, data []byte) bool {
	data = bytes.TrimPrefix(data, []byte("\ufeff"))
	decoder := xml.NewDecoder(bytes.NewReader(data))
	root := xml.Name{Space: "DAV:", Local: "multistatus"}
	repo, target, inRepo := syncWebDAVRepoPath(strings.TrimSuffix(req.URL.Path, "/"))
	depth := req.Header.Get("Depth")
	checkDir := inRepo && depth == "1"
	checkFile := inRepo && depth == "0" && !strings.HasSuffix(req.URL.Path, "/")
	started, complete, found := false, false, false
	for {
		token, err := decoder.Token()
		if err != nil {
			return err == io.EOF && complete && found
		}
		switch element := token.(type) {
		case xml.StartElement:
			if complete {
				return false
			}
			if !started {
				if element.Name != root {
					return false
				}
				started = true
				continue
			}
			if element.Name.Local != "response" {
				if element.Name.Local == "error" || decoder.Skip() != nil {
					return false
				}
				continue
			}
			var entry struct {
				Href  string `xml:"DAV: href"`
				Props []struct {
					Status string    `xml:"DAV: status"`
					Prop   *struct{} `xml:"DAV: prop"`
				} `xml:"DAV: propstat"`
			}
			if element.Name.Space != "DAV:" || decoder.DecodeElement(&entry, &element) != nil || strings.TrimSpace(entry.Href) == "" {
				return false
			}
			// Stat 只取第一条成功记录。其他文件的 ETag 可能使最新引用或对象被误判为未变化。
			if checkFile && found {
				return false
			}
			if (checkDir || checkFile) && !validSyncWebDAVEntry(repo, target, entry.Href, !found) {
				return false
			}
			// 可选属性（例如 ETag）可能单独返回 404，但每一项至少要有一组读取成功的属性。
			ok := false
			for _, prop := range entry.Props {
				status := strings.Fields(prop.Status)
				if len(status) >= 2 && status[1] == "200" && prop.Prop != nil {
					ok = true
					break
				}
			}
			if !ok {
				return false
			}
			found = true
		case xml.EndElement:
			complete = element.Name == root
		case xml.CharData:
			if len(bytes.TrimSpace(element)) != 0 {
				return false
			}
		}
	}
}

// 反向代理可以改写端点前缀。仓库名紧邻固定目录，不能把另一个仓库的同名引用或空标签列表当作当前结果。
func syncWebDAVRepoPath(name string) (repo, key string, ok bool) {
	const marker = "/siyuan/repo/"
	i := strings.LastIndex(name, marker)
	if i < 0 {
		return "", "", false
	}
	return name[strings.LastIndexByte(name[:i], '/')+1 : i], name[i+len(marker):], true
}

// gowebdav 跳过集合自身，并只取后续路径的文件名。若返回了孙级条目，refs/tags/latest 会被误认成 refs/latest。
// 和客户端一样先解码 href。允许直接返回相对文件名，绝对 URL 的主机名不属于仓库路径。
func validSyncWebDAVEntry(repo, target, href string, self bool) bool {
	href = strings.TrimSpace(href)
	if strings.Contains(href, "://") {
		u, err := url.Parse(href)
		if err != nil {
			return false
		}
		href = u.EscapedPath()
	}
	name, err := url.PathUnescape(href)
	if err != nil {
		return false
	}
	name = strings.TrimSuffix(name, "/")
	if self && !strings.Contains(name, "/") {
		return name == target || strings.HasSuffix(target, "/"+name)
	}
	if !self {
		i := strings.LastIndexByte(name, '/')
		if i < 0 {
			return name != "" && name != "." && name != ".."
		}
		if i == len(name)-1 {
			return false
		}
		name = name[:i]
	}
	if dir, relative, ok := syncWebDAVRepoPath(name); ok {
		return relative == target && (dir == "" || repo == "" || dir == repo)
	}
	return name == target || strings.HasSuffix(name, "/"+target)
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
