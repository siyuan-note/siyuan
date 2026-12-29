// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build (sqlcipher || libsqlcipher) && cgo

package server

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func runWithEncryptedBox(t *testing.T, test func(*testing.T, string)) {
	t.Helper()
	const helper = "SIYUAN_TEST_SERVER_ENCRYPTED_BOX"
	if os.Getenv(helper) != t.Name() {
		// 独立进程隔离数据库和密钥状态，不访问运行中的工作空间。
		ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
		defer cancel()
		command := exec.CommandContext(ctx, os.Args[0], "-test.run=^"+t.Name()+"$", "-test.v")
		command.Env = append(os.Environ(), helper+"="+t.Name())
		if output, err := command.CombinedOutput(); err != nil {
			t.Fatalf("encrypted notebook subprocess: %v\n%s", err, output)
		}
		return
	}
	root := filepath.Join(t.TempDir(), "notes#1")
	util.WorkspaceDir = root
	util.DataDir, util.TempDir, util.ConfDir, util.HistoryDir = filepath.Join(root, "data"), filepath.Join(root, "temp"), filepath.Join(root, "conf"), filepath.Join(root, "history")
	util.QueueDir = filepath.Join(util.TempDir, "queue")
	util.DBPath, util.HistoryDBPath = filepath.Join(util.TempDir, util.DBName), filepath.Join(util.TempDir, "history.db")
	util.AssetContentDBPath, util.BlockTreeDBPath = filepath.Join(util.TempDir, "asset_content.db"), filepath.Join(util.TempDir, "blocktree.db")
	for _, directory := range []string{util.DataDir, util.TempDir, util.ConfDir, util.HistoryDir} {
		if err := os.MkdirAll(directory, 0700); err != nil {
			t.Fatal(err)
		}
	}
	model.Conf = model.NewAppConf()
	model.Conf.NotebookCrypto = conf.NewNotebookCrypto()
	model.Conf.FileTree.Store(conf.NewFileTree())
	model.Conf.Sync.Store(conf.NewSync())
	model.Conf.System.Store(conf.NewSystem())
	model.Conf.Editor.Store(conf.NewEditor())
	model.Conf.Search.Store(conf.NewSearch())
	model.Conf.Export.Store(conf.NewExport())
	sql.InitDatabase(true)
	sql.InitHistoryDatabase(true)
	sql.InitAssetContentDatabase(true)
	defer sql.CloseDatabase()
	const password = "encrypted notebook regression"
	if err := model.EnableEncryptedNotebook(password); err != nil {
		t.Fatal(err)
	}
	boxID, err := model.CreateEncryptedBox("Server tests", password)
	if err != nil {
		t.Fatal(err)
	}
	test(t, boxID)
}

func TestServeExportEncryptedPreview(t *testing.T) {
	runWithEncryptedBox(t, testServeExportEncryptedPreview)
}

func testServeExportEncryptedPreview(t *testing.T, boxID string) {
	const html = "<!DOCTYPE html><title>PDF preview</title>"
	write := func(dir string) string {
		t.Helper()
		file := filepath.Join(util.TempDir, "export", dir, "preview")
		if err := os.MkdirAll(filepath.Dir(file), 0700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, []byte(html), 0600); err != nil {
			t.Fatal(err)
		}
		return file
	}
	write("temp")
	preview := "/export/" + model.RegisterManagedEncryptedExport(boxID, "temp", write(filepath.Join(boxID, "temp")))
	download := "/export/" + model.RegisterManagedEncryptedExport(boxID, "html", write(filepath.Join(boxID, "html")))
	engine := gin.New()
	engine.Use(func(c *gin.Context) { c.Set(model.RoleContextKey, model.RoleAdministrator); c.Next() })
	serveExport(engine)
	get := func(url string) *httptest.ResponseRecorder {
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, url, nil))
		return recorder
	}
	for _, url := range []string{"/export/temp/preview", preview} {
		resp := get(url)
		if resp.Code != http.StatusOK || resp.Body.String() != html ||
			!strings.HasPrefix(resp.Header().Get("Content-Type"), "text/html") || resp.Header().Get("Content-Disposition") != "" {
			t.Fatalf("expected inline HTML for %s, got %d %v", url, resp.Code, resp.Header())
		}
		if url == preview && resp.Header().Get("Cache-Control") != "private, no-store" {
			t.Fatalf("encrypted preview may be cached: %v", resp.Header())
		}
	}
	if resp := get(download); resp.Code != http.StatusOK || !strings.HasPrefix(resp.Header().Get("Content-Disposition"), "attachment") {
		t.Fatalf("expected download, got %d %v", resp.Code, resp.Header())
	}
	model.LockBox(boxID)
	if resp := get(preview); resp.Code != http.StatusNotFound {
		t.Fatalf("revoked preview returned %d", resp.Code)
	}
}
