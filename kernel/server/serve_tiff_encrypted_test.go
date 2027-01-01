// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build (sqlcipher || libsqlcipher) && cgo

package server

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

type tiffBlockedWriter struct {
	*httptest.ResponseRecorder
	ready, release chan struct{}
	once           sync.Once
}

func (w *tiffBlockedWriter) Write(data []byte) (int, error) {
	w.once.Do(func() { close(w.ready) })
	<-w.release
	return w.ResponseRecorder.Write(data)
}

func TestServeTIFFEncryptedLifecycle(t *testing.T) {
	runWithEncryptedBox(t, testServeTIFFEncryptedLifecycle)
}

func testServeTIFFEncryptedLifecycle(t *testing.T, boxID string) {
	dek, err := model.GetDEK(boxID)
	if err != nil {
		t.Fatal(err)
	}
	source := tiffSource(t)
	ciphertext, err := model.EncryptAsset(boxID, "preview.tif", "original.tif", dek, source)
	clear(dek)
	if err != nil {
		t.Fatal(err)
	}
	assetPath := filepath.Join(util.DataDir, boxID, "assets", "preview.tif")
	historyPath := filepath.Join(util.HistoryDir, "2026-10-21-120000-update", boxID, "assets", "preview.tif")
	writeAssetTestFile(t, assetPath, ciphertext)
	writeAssetTestFile(t, historyPath, ciphertext)
	repoPath := filepath.ToSlash(filepath.Join(boxID, "assets", "preview.tif"))
	previews := openTIFFSnapshots(t, repoPath)
	stagedPath := filepath.Join(util.TempDir, "repo", "diff", filepath.FromSlash(repoPath))
	if staged, err := os.ReadFile(stagedPath); err != nil || !bytes.Equal(staged, ciphertext) {
		t.Fatalf("encrypted snapshot did not preserve ciphertext: %v", err)
	}
	engine := gin.New()
	engine.Use(func(c *gin.Context) { c.Set(model.RoleContextKey, model.RoleAdministrator); c.Next() })
	serveAssets(engine)
	serveRepoDiff(engine)
	urls := []string{
		"/assets/preview.tif?box=" + boxID,
		"/history/2026-10-21-120000-update/" + boxID + "/assets/preview.tif?box=" + boxID,
		previews[repoPath] + "?box=" + boxID,
	}
	for _, url := range urls {
		for _, query := range []string{"", "&style=thumb", "&download=true"} {
			recorder := httptest.NewRecorder()
			engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, url+query, nil))
			if query == "&download=true" {
				if recorder.Code != http.StatusOK || !bytes.Equal(recorder.Body.Bytes(), source) {
					t.Fatalf("encrypted original download %s = %d", url, recorder.Code)
				}
			} else {
				assertTIFFPreview(t, recorder)
			}
			if recorder.Header().Get("Cache-Control") != "private, no-store" || recorder.Header().Get("ETag") != "" {
				t.Fatalf("encrypted response may be cached: %v", recorder.Header())
			}
		}
	}
	if _, err := os.Stat(filepath.Join(util.TempDir, "assets-cache", "tiff")); !os.IsNotExist(err) {
		t.Fatal("encrypted TIFF preview leaked to disk cache")
	}
	for _, path := range []string{assetPath, historyPath, stagedPath} {
		before, _ := os.ReadFile(path)
		if !bytes.Equal(before, ciphertext) {
			t.Fatal("preview modified ciphertext")
		}
		corrupt := bytes.Clone(ciphertext)
		corrupt[len(corrupt)-1] ^= 1
		writeAssetTestFile(t, path, corrupt)
	}
	for _, url := range urls {
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, url, nil))
		if recorder.Code != http.StatusInternalServerError {
			t.Fatalf("authentication failure %s = %d", url, recorder.Code)
		}
	}
	writeAssetTestFile(t, assetPath, ciphertext)
	writeAssetTestFile(t, historyPath, ciphertext)
	writeAssetTestFile(t, stagedPath, ciphertext)
	writer := &tiffBlockedWriter{ResponseRecorder: httptest.NewRecorder(), ready: make(chan struct{}), release: make(chan struct{})}
	var release sync.Once
	defer release.Do(func() { close(writer.release) })
	done := make(chan struct{})
	go func() { engine.ServeHTTP(writer, httptest.NewRequest(http.MethodGet, urls[0], nil)); close(done) }()
	select {
	case <-writer.ready:
	case <-time.After(10 * time.Second):
		t.Fatal("preview never reached response writer")
	}
	locked := make(chan struct{})
	go func() { model.LockBox(boxID); close(locked) }()
	early := false
	select {
	case <-locked:
		early = true
	case <-time.After(300 * time.Millisecond):
	}
	release.Do(func() { close(writer.release) })
	<-done
	select {
	case <-locked:
	case <-time.After(10 * time.Second):
		t.Fatal("notebook lock did not drain preview request")
	}
	if early {
		t.Fatal("preview lease ended before response serialization")
	}
	for _, url := range urls {
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, url, nil))
		if recorder.Code != http.StatusForbidden {
			t.Fatalf("locked encrypted preview %s = %d", url, recorder.Code)
		}
	}
}
