// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"compress/gzip"
	"errors"
	"maps"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/siyuan-note/dejavu"
	"github.com/siyuan-note/dejavu/cloud"
	"github.com/studio-b12/gowebdav"
	"golang.org/x/net/webdav"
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

func TestSyncWebDAVIncompleteListing(t *testing.T) {
	const start = `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">`
	const self = `<d:response><d:href>/refs/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`
	const latest = `<d:response><d:href>/refs/latest</d:href><d:propstat><d:prop><d:getcontentlength>40</d:getcontentlength></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat><d:propstat><d:prop><d:getetag/></d:prop><d:status>HTTP/1.1 404 Not Found</d:status></d:propstat></d:response>`
	const end = `</d:multistatus>`
	for _, test := range []struct {
		name, body string
		want       int
	}{
		{"empty collection", start + self + end, 0},
		{"UTF-8 BOM", "\ufeff" + start + self + latest + end, 1},
		{"optional property", start + self + latest + end, 1},
		{"absolute URL", start + strings.Replace(self, "/refs/", "http://127.0.0.1/base/refs/", 1) + latest + end, 1},
		{"absolute child", start + self + strings.Replace(latest, "/refs/latest", "https://example.com/proxy/refs/latest", 1) + end, 1},
		{"relative child", start + self + strings.Replace(latest, "/refs/latest", "latest", 1) + end, 1},
		{"escaped child", start + self + strings.Replace(latest, "/refs/latest", "/main/siyuan/repo/refs/%6Catest", 1) + end, 1},
		{"rewritten base", start + self + strings.Replace(latest, "/refs/latest", "https://example.com/dav/main/siyuan/repo/refs/latest", 1) + end, 1},
		{"sibling repository", start + self + strings.Replace(latest, "/refs/latest", "/other/siyuan/repo/refs/latest", 1) + end, -1},
		{"other collection", start + strings.Replace(self, "/refs/", "/other/siyuan/repo/refs/", 1) + latest + end, -1},
		{"another directory", start + self + strings.Replace(latest, "/refs/latest", "/indexes/latest", 1) + end, -1},
		{"indirect child", start + self + strings.Replace(latest, "/refs/latest", "/refs/tags/latest", 1) + end, -1},
		{"escaped indirect child", start + self + strings.Replace(latest, "/refs/latest", "/refs/tags%2Flatest", 1) + end, -1},
		{"repeated directory", start + self + strings.Replace(latest, "/refs/latest", "/main/siyuan/repo/refs/tags/refs/latest", 1) + end, -1},
		{"child instead of collection", start + strings.Replace(self, "/refs/", "/refs/tags/", 1) + latest + end, -1},
		{"empty body", "", -1},
		{"no responses", start + end, -1},
		{"html", "<html></html>", -1},
		{"truncated", start + self + latest, -1},
		{"partial entry", start + self + latest + "<d:response><d:href>", -1},
		{"trailing invalid", start + self + latest + end + "<", -1},
		{"failed child", start + self + latest + `<d:response><d:href>/refs/tag</d:href><d:status>HTTP/1.1 503 Unavailable</d:status></d:response>` + end, -1},
		{"no properties", start + self + strings.Replace(latest, "200 OK", "403 Denied", 1) + end, -1},
		{"no href", start + self + strings.Replace(latest, "<d:href>/refs/latest</d:href>", "", 1) + end, -1},
		{"oversized stream", start + self + latest + end, -1},
	} {
		t.Run(test.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method != "PROPFIND" {
					t.Error("unexpected write")
					w.WriteHeader(500)
					return
				}
				w.WriteHeader(http.StatusMultiStatus)
				w.(http.Flusher).Flush()
				_, _ = w.Write([]byte(test.body))
			}))
			defer srv.Close()
			client := gowebdav.NewClient(srv.URL, "", "")
			transport := newSyncWebDAVTransport(false)
			if test.name == "oversized stream" {
				transport.maxResponseBytes = int64(len(test.body) - 1)
			}
			client.SetTransport(transport)
			backend := cloud.NewWebDAV(&cloud.BaseCloud{Conf: &cloud.Conf{Dir: "main"}}, client)
			objects, err := backend.ListObjects("refs/")
			if test.want >= 0 {
				if err != nil || len(objects) != test.want || (test.want > 0 && objects["latest"] == nil) {
					t.Fatalf("result: entries=%d err=%v", len(objects), err)
				}
				return
			}
			if err == nil || len(objects) != 0 {
				t.Fatalf("accepted incomplete listing: entries=%d err=%v", len(objects), err)
			}
			if test.name == "oversized stream" && !errors.Is(err, errSyncWebDAVResponseTooLarge) {
				t.Fatalf("lost response limit: %v", err)
			}
		})
	}
}

func TestSyncWebDAVVerifiesStatPath(t *testing.T) {
	const start = `<d:multistatus xmlns:d="DAV:">`
	const end = `</d:multistatus>`
	entry := func(href string) string {
		return `<d:response><d:href>` + href + `</d:href><d:propstat><d:prop><d:getetag>"previous"</d:getetag></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`
	}
	for _, test := range []struct {
		name, entries string
		match         bool
	}{
		{"requested path", entry("/main/siyuan/repo/refs/latest"), true},
		{"rewritten prefix", entry("https://example.com/proxy/refs/%6Catest"), true},
		{"relative name", entry("latest"), true},
		{"rewritten base", entry("https://example.com/dav/%6Dain/siyuan/repo/refs/latest"), true},
		{"omitted repository", entry("https://example.com/siyuan/repo/refs/latest"), true},
		{"sibling repository", entry("/other/siyuan/repo/refs/latest"), false},
		{"relative sibling repository", entry("other/siyuan/repo/refs/latest"), false},
		{"absolute sibling repository", entry("https://example.com/dav/other/siyuan/repo/refs/latest"), false},
		{"other relative name", entry("other"), false},
		{"other file", entry("/main/siyuan/repo/refs/other"), false},
		{"backup", entry("/main/siyuan/repo/refs/tags/latest"), false},
		{"multiple results", entry("/refs/latest") + entry("/refs/other"), false},
	} {
		t.Run(test.name, func(t *testing.T) {
			var reads atomic.Int32
			var repeat atomic.Bool
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/main/siyuan/repo/refs/latest" {
					if r.Method == "PROPFIND" && r.Header.Get("Depth") == "0" {
						entries := test.entries
						if !repeat.Load() {
							entries = entry(r.URL.Path)
						}
						w.WriteHeader(http.StatusMultiStatus)
						_, _ = w.Write([]byte(start + entries + end))
						return
					}
					if r.Method == http.MethodGet {
						if !repeat.Load() {
							_, _ = w.Write([]byte("old"))
							return
						}
						reads.Add(1)
						_, _ = w.Write([]byte("current"))
						return
					}
				}
				t.Error("unexpected request")
				w.WriteHeader(http.StatusBadRequest)
			}))
			defer srv.Close()
			client := gowebdav.NewClient(srv.URL, "", "")
			client.SetTransport(newSyncWebDAVTransport(false))
			backend := cloud.NewWebDAV(&cloud.BaseCloud{Conf: &cloud.Conf{Dir: "main"}}, client)
			old, previous, _, err := backend.DownloadObjectIfChanged("refs/latest", "")
			if err != nil || previous != `"previous"` || string(old) != "old" {
				t.Fatalf("initial reference: %v", err)
			}
			repeat.Store(true)
			data, etag, unchanged, err := backend.DownloadObjectIfChanged("refs/latest", previous)
			if err != nil {
				t.Fatal(err)
			}
			if test.match {
				if !unchanged || etag != `"previous"` || reads.Load() != 0 {
					t.Fatal("did not reuse the verified version")
				}
			} else if unchanged || etag != "" || string(data) != "current" || reads.Load() != 1 {
				t.Fatalf("unrelated stat masked the latest reference: unchanged=%t reads=%d", unchanged, reads.Load())
			}
		})
	}
}

func TestSyncWebDAVPurgeRejectsPartialTags(t *testing.T) {
	previousConf := Conf
	Conf = &AppConf{Lang: "en"}
	t.Cleanup(func() { Conf = previousConf })

	backend := &webdav.Handler{FileSystem: webdav.NewMemFS(), LockSystem: webdav.NewMemLS()}
	var fault atomic.Int32
	var writes, faults atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if mode := fault.Load(); mode != 0 {
			if (mode == 1 || mode == 4) && r.Method == "PROPFIND" && strings.HasSuffix(r.URL.Path, "/refs/tags/") {
				// 传输在备份标签出现前中断，或两次列举都返回另一个仓库的空标签目录。
				body := `<d:multistatus xmlns:d="DAV:"><d:response><d:href>/main/siyuan/repo/refs/tags/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`
				if mode == 4 {
					body = strings.Replace(body, "/main/", "/other/", 1) + "</d:multistatus>"
				}
				faults.Add(1)
				w.WriteHeader(http.StatusMultiStatus)
				_, _ = w.Write([]byte(body))
				return
			}
			if (mode == 2 || mode == 3) && r.Method == "PROPFIND" && strings.HasSuffix(r.URL.Path, "/refs/") {
				// 目录把标签错列为直接子项，或只列出主引用而漏掉整个标签目录。
				child := "tags/latest"
				if mode == 3 {
					child = "latest"
				}
				faults.Add(1)
				w.WriteHeader(http.StatusMultiStatus)
				_, _ = w.Write([]byte(`<d:multistatus xmlns:d="DAV:">
<d:response><d:href>/main/siyuan/repo/refs/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
<d:response><d:href>/main/siyuan/repo/refs/` + child + `</d:href><d:propstat><d:prop><d:getcontentlength>40</d:getcontentlength></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
</d:multistatus>`))
				return
			}
			if (r.Method == http.MethodDelete || r.Method == http.MethodPut) && !strings.HasSuffix(r.URL.Path, "/lock-sync") {
				writes.Add(1)
			}
		}
		backend.ServeHTTP(w, r)
	}))
	defer srv.Close()
	client := gowebdav.NewClient(srv.URL, "", "")
	client.SetTransport(newSyncWebDAVTransport(false))
	root := t.TempDir()
	data, store := filepath.Join(root, "data"), filepath.Join(root, "repo")
	remote := cloud.NewWebDAV(&cloud.BaseCloud{Conf: &cloud.Conf{
		Dir: "main", RepoPath: store, AvailableSize: 1 << 30, WebDAV: &cloud.ConfWebDAV{ConcurrentReqs: 2},
	}}, client)
	repo, err := dejavu.NewRepo(data, store, filepath.Join(root, "history"), filepath.Join(root, "temp"),
		"device", "desktop", "windows", []byte("0123456789abcdef0123456789abcdef"), nil, remote)
	if err != nil {
		t.Fatal(err)
	}
	if err = os.MkdirAll(data, 0755); err != nil {
		t.Fatal(err)
	}
	note := filepath.Join(data, "note.txt")
	if err = os.WriteFile(note, []byte("backup"), 0644); err != nil {
		t.Fatal(err)
	}
	backup, err := repo.Index("backup", true, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err = repo.AddTag(backup.ID, "latest"); err != nil {
		t.Fatal(err)
	}
	if _, _, _, err = repo.UploadTagIndex("latest", backup.ID, nil); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(note, []byte("latest note"), 0644); err != nil {
		t.Fatal(err)
	}
	latest, err := repo.Index("latest", true, nil)
	if err != nil || latest.ID == backup.ID {
		t.Fatalf("expected a new snapshot: %v", err)
	}
	if _, err = repo.SyncUpload(nil); err != nil {
		t.Fatal(err)
	}
	snapshot := func() map[string]string {
		t.Helper()
		objects, err := remote.ListObjects("")
		if err != nil {
			t.Fatal(err)
		}
		result := make(map[string]string, len(objects))
		for name := range objects {
			body, err := remote.DownloadObject(name)
			if err != nil {
				t.Fatal(err)
			}
			result[name] = string(body)
		}
		return result
	}
	before := snapshot()
	if before["refs/tags/latest"] != backup.ID || before["refs/latest"] != latest.ID {
		t.Fatal("missing backup or head")
	}
	for _, mode := range []int32{1, 2, 3, 4} {
		faults.Store(0)
		fault.Store(mode)
		_, err = repo.PurgeCloud()
		fault.Store(0)
		after := snapshot()
		want := cloud.ErrWebDAVInvalidResponse
		if mode == 3 {
			want = dejavu.ErrCloudSyncChanged
		}
		if !errors.Is(err, want) || faults.Load() == 0 || writes.Load() != 0 || !maps.Equal(before, after) {
			t.Fatalf("mode=%d err=%v faults=%d writes=%d objects=%d -> %d", mode, err, faults.Load(), writes.Load(), len(before), len(after))
		}
	}
	if _, err = repo.PurgeCloud(); err != nil {
		t.Fatal(err)
	}
	if !maps.Equal(before, snapshot()) {
		t.Fatal("retry lost a referenced object")
	}
}
