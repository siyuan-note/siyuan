// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5 && !darwin

package model

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestIndexDataFileChunkReindexesSameSizeContentChange(t *testing.T) {
	fixture := setupFileOperationTest(t)
	originalTempDir, originalQueueDir := util.TempDir, util.QueueDir
	originalDBPath, originalHistoryDBPath, originalAssetContentDBPath := util.DBPath, util.HistoryDBPath, util.AssetContentDBPath
	t.Cleanup(func() {
		util.TempDir, util.QueueDir = originalTempDir, originalQueueDir
		util.DBPath, util.HistoryDBPath, util.AssetContentDBPath = originalDBPath, originalHistoryDBPath, originalAssetContentDBPath
	})
	util.TempDir = t.TempDir()
	util.QueueDir = filepath.Join(util.TempDir, "queue")
	util.DBPath = filepath.Join(util.TempDir, "siyuan.db")
	util.HistoryDBPath = filepath.Join(util.TempDir, "history.db")
	util.AssetContentDBPath = filepath.Join(util.TempDir, "asset_content.db")
	sql.InitDatabase(true)
	sql.InitHistoryDatabase(true)
	sql.InitAssetContentDatabase(true)
	t.Cleanup(sql.CloseDatabase)

	docID := "20231116221400-93ebpks"
	docPath := "/" + docID + ".sy"
	tree := treenode.NewTree(fixture.box.ID, docPath, "/Same size", "Same size")
	paragraph := tree.Root.FirstChild
	paragraph.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte("same-size-AAAA")})
	if _, err := filesys.WriteTree(tree); err != nil {
		t.Fatal(err)
	}
	absPath := filepath.Join(util.DataDir, fixture.box.ID, filepath.FromSlash(strings.TrimPrefix(docPath, "/")))
	util.ForgetDataFileWrite(absPath)
	treenode.UpsertBlockTree(tree)
	sql.UpsertTreeQueue(tree)
	sql.FlushQueue()

	oldInfo, err := os.Stat(absPath)
	if err != nil {
		t.Fatal(err)
	}
	oldStamp := util.DataFileStampOf(oldInfo)
	data, err := os.ReadFile(absPath)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Contains(data, []byte("same-size-AAAA")) {
		t.Fatalf("test document does not contain expected paragraph text: %s", data)
	}
	modified := bytes.Replace(data, []byte("same-size-AAAA"), []byte("same-size-BBBB"), 1)
	if len(modified) != len(data) {
		t.Fatalf("test fixture must keep file size unchanged")
	}
	if err = os.WriteFile(absPath, modified, 0644); err != nil {
		t.Fatal(err)
	}
	newInfo, err := os.Stat(absPath)
	if err != nil {
		t.Fatal(err)
	}
	newStamp := util.DataFileStampOf(newInfo)
	if oldStamp.Size != newStamp.Size {
		t.Fatalf("test fixture must keep file size unchanged: old=%#v new=%#v", oldStamp, newStamp)
	}
	if oldStamp.ModTime == newStamp.ModTime {
		mtime := oldInfo.ModTime().Add(2 * time.Second)
		if err = os.Chtimes(absPath, mtime, mtime); err != nil {
			t.Fatal(err)
		}
		newInfo, err = os.Stat(absPath)
		if err != nil {
			t.Fatal(err)
		}
		newStamp = util.DataFileStampOf(newInfo)
	}

	key := fixture.box.ID + docPath
	watcher := &dataWatcher{
		stamps:       map[string]util.DataFileStamp{key: oldStamp},
		missingSince: map[string]time.Time{},
		retryAt:      map[string]time.Time{},
		retryCount:   map[string]int{},
	}
	rootIDs := watcher.indexDataFileChunk([]string{key}, time.Now())
	if 1 != len(rootIDs) || docID != rootIDs[0] {
		t.Fatalf("same-size content change must be indexed, got %#v", rootIDs)
	}
	if newStamp != watcher.stamps[key] {
		t.Fatalf("baseline not updated after indexing: %#v", watcher.stamps[key])
	}

	sql.FlushQueue()
	block := sql.GetBlockInBox(paragraph.ID, fixture.box.ID)
	if nil == block || "same-size-BBBB" != block.Content {
		t.Fatalf("indexed paragraph content not refreshed: %#v", block)
	}
}
