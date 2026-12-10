// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"compress/gzip"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/studio-b12/gowebdav"
)

func TestSyncWebDAVResponseSizeLimit(t *testing.T) {
	for _, compressed := range []bool{false, true} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			data := "12345678"
			if r.URL.Path == "/above" {
				data += "9"
			}
			if compressed {
				w.Header().Set("Content-Encoding", "gzip")
				writer := gzip.NewWriter(w)
				writer.Write([]byte(data))
				writer.Close()
				return
			}
			w.Write([]byte(data))
		}))
		t.Cleanup(srv.Close)
		transport := newSyncWebDAVTransport(false)
		transport.maxResponseBytes = 8
		client := gowebdav.NewClient(srv.URL, "", "")
		client.SetTransport(transport)
		if data, err := client.Read("/exact"); err != nil || string(data) != "12345678" {
			t.Fatalf("compressed=%v: boundary read = %q, %v", compressed, data, err)
		}
		if _, err := client.Read("/above"); !errors.Is(err, errSyncWebDAVResponseTooLarge) {
			t.Fatalf("compressed=%v: oversized read = %v", compressed, err)
		}
	}
}

func TestSyncWebDAVLatestResponseLimit(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(strings.Repeat("a", syncWebDAVLatestLimit+1)))
	}))
	t.Cleanup(srv.Close)
	client := gowebdav.NewClient(srv.URL, "", "")
	client.SetTransport(newSyncWebDAVTransport(false))
	if _, err := client.Read("/workspace/siyuan/repo/refs/latest"); !errors.Is(err, errSyncWebDAVResponseTooLarge) {
		t.Fatalf("oversized latest ref = %v", err)
	}
	if data, err := client.Read("/workspace/siyuan/repo/indexes/example"); err != nil || len(data) != syncWebDAVLatestLimit+1 {
		t.Fatalf("ordinary object read = %d bytes, %v", len(data), err)
	}
}
