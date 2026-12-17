// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"bytes"
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestInstallPkgParallelDownload(t *testing.T) {
	dir := prepareInstallPackageTest(t)
	const prefix = 64 << 10
	content := bytes.Repeat([]byte("SiYuan-"), (installPkgMinSize+prefix)/7+1)
	metadata := installPkgDownloadMetadata(content)
	slow := newInstallPkgTestSource(t, content, 1024, time.Second)
	var full, ranges atomic.Int32
	allStarted := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Accept-Encoding") != "identity" {
			t.Errorf("unexpected content encoding request: %q", r.Header.Get("Accept-Encoding"))
		}
		if r.Header.Get("Range") == "" {
			full.Add(1)
			<-slow.started
			w.Header().Set("Content-Length", strconv.Itoa(len(content)))
			w.Header().Set("Accept-Ranges", "bytes")
			_, _ = w.Write(content[:prefix])
			w.(http.Flusher).Flush()
			select {
			case <-allStarted:
				// 原连接的尾部不提供有效数据，确保校验通过时确实使用了分片。
				tail := (len(content) - prefix) / installPkgConnections * (installPkgConnections - 1)
				_, _ = w.Write(content[prefix : len(content)-tail])
				_, _ = w.Write(make([]byte, tail))
			case <-r.Context().Done():
			case <-time.After(5 * time.Second):
				t.Error("range requests did not start")
			}
			return
		}
		if ranges.Add(1) == installPkgConnections-1 {
			close(allStarted)
		}
		select {
		case <-allStarted:
			http.ServeContent(w, r, metadata.FileName, time.Time{}, bytes.NewReader(content))
		case <-r.Context().Done():
		}
	}))
	t.Cleanup(server.Close)
	urls := []string{slow.server.URL, server.URL}
	if err := probeAndDownloadInstallPkgWithin(dir, urls, metadata, 3*time.Second, prefix); err != nil {
		t.Fatal(err)
	}
	if full.Load() != 1 || ranges.Load() != installPkgConnections-1 || slow.requests.Load() != 1 {
		t.Fatalf("requests: full=%d ranges=%d slow=%d", full.Load(), ranges.Load(), slow.requests.Load())
	}
	assertInstallPkgDownloaded(t, dir, content)
}

func TestInstallPkgRangeFallback(t *testing.T) {
	content := bytes.Repeat([]byte("package!"), installPkgMinSize/8)
	metadata := installPkgDownloadMetadata(content)
	for _, scenario := range []string{"ignored", "wrong range", "encoded", "short", "long"} {
		t.Run(scenario, func(t *testing.T) {
			dir := prepareInstallPackageTest(t)
			var full atomic.Int32
			var once sync.Once
			started := make(chan struct{})
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				header := r.Header.Get("Range")
				if header == "" {
					full.Add(1)
					w.Header().Set("Content-Length", strconv.Itoa(len(content)))
					w.Header().Set("Accept-Ranges", "bytes")
					w.(http.Flusher).Flush()
					select {
					case <-started:
						_, _ = w.Write(content)
					case <-time.After(5 * time.Second):
						t.Error("no range request")
					}
					return
				}
				once.Do(func() { close(started) })
				if scenario == "ignored" {
					w.WriteHeader(http.StatusOK)
					return
				}
				span := strings.TrimPrefix(header, "bytes=")
				n := len(content) / installPkgConnections
				switch scenario {
				case "wrong range":
					span = "0-1"
				case "encoded":
					w.Header().Set("Content-Encoding", "gzip")
				case "short":
					n--
				case "long":
					n++
				}
				w.Header().Set("Content-Range", fmt.Sprintf("bytes %s/%d", span, len(content)))
				w.WriteHeader(http.StatusPartialContent)
				w.(http.Flusher).Flush()
				_, _ = w.Write(make([]byte, n))
			}))
			t.Cleanup(server.Close)
			if err := downloadInstallPkg(server.URL, metadata); err != nil {
				t.Fatal(err)
			}
			if full.Load() != 1 {
				t.Fatalf("original connection was not reused: %d full requests", full.Load())
			}
			assertInstallPkgDownloaded(t, dir, content)
		})
	}
}

func TestInstallPkgRangeCancellation(t *testing.T) {
	dir := prepareInstallPackageTest(t)
	content := make([]byte, installPkgMinSize)
	metadata := installPkgDownloadMetadata(content)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Range") == "" {
			w.Header().Set("Content-Length", strconv.Itoa(len(content)))
			w.Header().Set("Accept-Ranges", "bytes")
			w.(http.Flusher).Flush()
		} else {
			cancel()
		}
		<-r.Context().Done()
	}))
	t.Cleanup(server.Close)
	source := &installPkgProbe{url: server.URL, ctx: ctx}
	if err := source.download(nil, dir, metadata); err == nil || ctx.Err() != context.Canceled {
		t.Fatalf("canceled transfer returned %v, context %v", err, ctx.Err())
	}
}

func TestInstallPkgStatus(t *testing.T) {
	urls := getUpdatePackageURLs("siyuan.exe", "https://github.com/siyuan-note/siyuan/releases/download/v1/siyuan.exe?token=private")
	for i, want := range []string{"b3log", "liuyun", "github"} {
		if got := installPkgSourceName(urls[i]); got != want {
			t.Errorf("source %d: got %q, want %q", i, got, want)
		}
	}
	if got := installPkgStatus(1272, 10000, 1350000, "b3log"); got != "12.72% 1.35 MB/s b3log" {
		t.Error(got)
	}
	if got := installPkgStatus(20, -1, 250000, "github"); got != "250 kB/s github" {
		t.Error(got)
	}
}

func TestInstallPkgProgressNotification(t *testing.T) {
	prepareInstallPackageTest(t)
	original := util.Langs
	util.Langs = map[string]map[int]string{"en": {133: "Downloading [%s]"}}
	t.Cleanup(func() { util.Langs = original })
	Conf.Lang = "en"
	read := installPackageNotifications(t)
	var progress installPkgProgress
	progress.written.Store(1000000)
	stop := progress.report("https://release.liuyun.io/siyuan/pkg", 4000000)
	defer stop()
	_, _ = progress.Write(make([]byte, 500000))
	_, _ = progress.Write(make([]byte, 500000))
	receiving := false
	deadline := time.Now().Add(6 * time.Second)
	for time.Now().Before(deadline) {
		time.Sleep(50 * time.Millisecond)
		for _, event := range read() {
			if event.Cmd != "statusbar" || !strings.HasPrefix(event.Msg, "Downloading [50.00% ") || !strings.Contains(event.Msg, "/s liuyun] (") {
				t.Fatalf("unexpected status: %+v", event)
			}
			if strings.Contains(event.Msg, " 0 B/s ") {
				if receiving {
					return
				}
				t.Fatal("no transfer speed reported")
			}
			receiving = true
		}
	}
	t.Fatal("missing status while transfer was idle")
}
