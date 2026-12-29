// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/emirpasic/gods/sets/hashset"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestRemoveEmptyPackageDirs(t *testing.T) {
	basePath := t.TempDir()
	emptyPath := filepath.Join(basePath, "empty", "i18n")
	nonEmptyPath := filepath.Join(basePath, "non-empty", "i18n")
	if err := os.MkdirAll(emptyPath, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(nonEmptyPath, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(nonEmptyPath, "en_US.json"), nil, 0644); err != nil {
		t.Fatal(err)
	}

	removeEmptyPackageDirs(basePath, hashset.New("empty", "non-empty", "missing"))

	if _, err := os.Stat(filepath.Join(basePath, "empty")); !os.IsNotExist(err) {
		t.Fatalf("expected empty package directory to be removed: %v", err)
	}
	if _, err := os.Stat(filepath.Join(nonEmptyPath, "en_US.json")); err != nil {
		t.Fatalf("expected non-empty package directory to be preserved: %s", err)
	}
}

func TestCleanupSyncedBoxResidualsBacksUpFilesBeforeRemoval(t *testing.T) {
	oldDataDir, oldHistoryDir := util.DataDir, util.HistoryDir
	workspaceDir := t.TempDir()
	util.DataDir = filepath.Join(workspaceDir, "data")
	util.HistoryDir = filepath.Join(workspaceDir, "history")
	t.Cleanup(func() {
		util.DataDir, util.HistoryDir = oldDataDir, oldHistoryDir
	})

	boxID := "20260903120700-xyzabcd"
	boxDirPath := filepath.Join(util.DataDir, boxID)
	docPath := filepath.Join(boxDirPath, "20260903120800-efghijk.sy")
	if err := os.MkdirAll(filepath.Dir(docPath), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(docPath, []byte("residual document"), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(boxDirPath, ".DS_Store"), nil, 0644); err != nil {
		t.Fatal(err)
	}
	documentlessBoxID := "20260903120900-lmnopqr"
	documentlessBoxPath := filepath.Join(util.DataDir, documentlessBoxID)
	if err := os.MkdirAll(filepath.Join(documentlessBoxPath, "20260903121000-stuvwxy"), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(documentlessBoxPath, ".DS_Store"), nil, 0644); err != nil {
		t.Fatal(err)
	}
	unconfirmedBoxID := "20260903121100-zabcdef"
	unconfirmedDocPath := filepath.Join(util.DataDir, unconfirmedBoxID, "20260903121200-ghijklm.sy")
	if err := os.MkdirAll(filepath.Dir(unconfirmedDocPath), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(unconfirmedDocPath, []byte("unconfirmed document"), 0644); err != nil {
		t.Fatal(err)
	}

	cleanupSyncedBoxResiduals(map[string]bool{boxID: true})

	if _, err := os.Stat(boxDirPath); !os.IsNotExist(err) {
		t.Fatalf("expected synced box residual to be removed: %v", err)
	}
	historyDocs, err := filepath.Glob(filepath.Join(util.HistoryDir, "*-delete", boxID, filepath.Base(docPath)))
	if err != nil {
		t.Fatal(err)
	}
	if 1 != len(historyDocs) {
		t.Fatalf("expected one residual document backup, got %v", historyDocs)
	}
	data, err := os.ReadFile(historyDocs[0])
	if err != nil {
		t.Fatal(err)
	}
	if "residual document" != string(data) {
		t.Fatalf("unexpected residual document backup: %q", data)
	}
	if _, err = os.Stat(documentlessBoxPath); !os.IsNotExist(err) {
		t.Fatalf("expected documentless synced box residual to be removed: %v", err)
	}
	if _, err = os.Stat(unconfirmedDocPath); err != nil {
		t.Fatalf("expected unconfirmed notebook documents to be preserved: %v", err)
	}
}

func TestCleanupSyncedBoxResidualsPreservesUnconfirmedData(t *testing.T) {
	oldDataDir, oldHistoryDir := util.DataDir, util.HistoryDir
	root := t.TempDir()
	util.DataDir, util.HistoryDir = filepath.Join(root, "data"), filepath.Join(root, "history")
	t.Cleanup(func() { util.DataDir, util.HistoryDir = oldDataDir, oldHistoryDir })

	const recreated = "20261225000001-abcdefg"
	files := []string{
		"20261225000002-bcdefgh/assets/attachment.pdf",
		"20261225000003-cdefghi/.siyuan/" + notebookCryptoBackupFilename,
		recreated + "/.siyuan/conf.json",
		recreated + "/20261225000004-defghij.sy",
	}
	for _, name := range files {
		target := filepath.Join(util.DataDir, name)
		if err := os.MkdirAll(filepath.Dir(target), 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(target, []byte(name), 0644); err != nil {
			t.Fatal(err)
		}
	}
	cleanupSyncedBoxResiduals(map[string]bool{recreated: true})
	cleanupSyncedBoxResiduals(nil)
	for _, name := range files {
		if data, err := os.ReadFile(filepath.Join(util.DataDir, name)); err != nil || string(data) != name {
			t.Errorf("lost %s during sync cleanup: %v", name, err)
		}
	}
}

func TestArchiveSyncedBoxResidualPreservesExistingHistory(t *testing.T) {
	root := t.TempDir()
	source, archived := filepath.Join(root, "data"), filepath.Join(root, "history")
	write := func(dir, name, content string) {
		t.Helper()
		if err := os.MkdirAll(dir, 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, name), []byte(content), 0644); err != nil {
			t.Fatal(err)
		}
	}
	write(source, "file", "current")
	write(archived, "file", "previous")
	if err := archiveSyncedBoxResidual(source, archived); !os.IsExist(err) {
		t.Fatalf("unexpected archive collision result: %v", err)
	}
	write(filepath.Join(source, ".siyuan"), "conf.json", "{}")
	if err := archiveSyncedBoxResidual(source, filepath.Join(root, "later")); err != nil {
		t.Fatal(err)
	}
	for dir, want := range map[string]string{source: "current", archived: "previous"} {
		if data, err := os.ReadFile(filepath.Join(dir, "file")); err != nil || string(data) != want {
			t.Fatalf("lost %q after archive: %q, %v", want, data, err)
		}
	}
}
