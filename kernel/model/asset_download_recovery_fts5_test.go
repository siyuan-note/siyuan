// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5

package model

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"github.com/siyuan-note/dejavu"
	"github.com/siyuan-note/dejavu/entity"
	dejavuutil "github.com/siyuan-note/dejavu/util"
	"github.com/siyuan-note/filelock"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/cache"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestSyncNotebookHistoryRestoresDatabaseBindings(t *testing.T) {
	t.Run("synced document", func(t *testing.T) { testSyncNotebookHistoryRestoresDatabaseBindings(t, false) })
	t.Run("ignored document", func(t *testing.T) { testSyncNotebookHistoryRestoresDatabaseBindings(t, true) })
}

func testSyncNotebookHistoryRestoresDatabaseBindings(t *testing.T, ignored bool) {
	writer, reader, remote := prepareAssetDownloadRepoTest(t)
	workspace, local, history, repo := util.WorkspaceDir, util.DataDir, util.HistoryDir, util.RepoDir
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	publish := func() {
		t.Helper()
		_, err := writer.Index("publish", true, nil)
		must(err)
		_, _, err = writer.Sync(nil)
		must(err)
	}

	// 用实际的整本删除生成数据库变更。删除端和接收端各用自己的仓库和按需下载状态。
	fixture, before, _ := setupAttributeViewDeletedBlockTest(t, "container")
	util.RepoDir, util.WorkspaceDir = t.TempDir(), filepath.Dir(util.HistoryDir)
	defer func() { util.RepoDir, util.WorkspaceDir = repo, workspace }()
	related, _, _ := addDeletedBlockOneWayTestRelation(t, before)
	box := fixture.box.ID
	copyDatabases := func() {
		t.Helper()
		must(filelock.Copy(filepath.Join(util.DataDir, "storage", "av"), filepath.Join(remote, "storage", "av")))
	}
	var rule string
	source := filepath.Join(box, fixture.sourcePath)
	if ignored {
		rule = "/" + filepath.ToSlash(source)
		writer.IgnoreLines = append(writer.IgnoreLines, rule)
		reader.IgnoreLines = append(reader.IgnoreLines, rule)
	}
	must(os.MkdirAll(filepath.Dir(filepath.Join(remote, syncIgnoreRulePath)), 0755))
	must(os.WriteFile(filepath.Join(remote, syncIgnoreRulePath), []byte(rule), 0644))
	must(filelock.Copy(filepath.Join(util.DataDir, box), filepath.Join(remote, box)))
	copyDatabases()
	publish()
	_, _, err := reader.Sync(nil)
	must(err)
	if ignored {
		if _, err = os.Stat(filepath.Join(local, source)); !os.IsNotExist(err) {
			t.Fatalf("ignored document was downloaded: %v", err)
		}
		must(filelock.Copy(filepath.Join(util.DataDir, source), filepath.Join(local, source)))
	}
	id, _, err := reader.AssetDownloadChanges()
	must(err)
	must(reader.AcknowledgeAssetDownloadChanges(id))

	must(RemoveBox(box))
	must(os.Rename(filepath.Join(remote, box), filepath.Join(t.TempDir(), "former")))
	if !ignored {
		must(os.Remove(filepath.Join(remote, syncIgnoreRulePath)))
	}
	copyDatabases()
	publish()

	from, previousHistory := util.DataDir, util.HistoryDir
	util.DataDir, util.HistoryDir, util.WorkspaceDir, util.RepoDir = local, history, workspace, repo
	defer func() {
		util.DataDir, util.HistoryDir = from, previousHistory
		cache.ClearAVCache()
	}()
	cache.ClearAVCache()
	_, err = reader.Index("before sync", true, nil)
	must(err)
	merge, _, err := reader.Sync(nil)
	must(err)
	cleanupSyncedBoxResiduals(removedSyncNotebookConfs(merge))
	cache.ClearAVCache()
	current := readAttributeViewItemsTest(t, before.ID)
	if len(current.GetBlockKeyValues().Values) != 2 {
		t.Fatal("sync did not apply the removal of bound rows")
	}
	// 整本回滚只补回被清理的条目，不能用历史中的整份数据库覆盖同步之后的编辑。
	kept := current.GetBlockKeyValues().Values[0]
	kept.Block.Content = "Edited after sync"
	before.GetBlockValue(kept.BlockID).Block.Content = kept.Block.Content
	must(av.SaveAttributeView(current))
	items, err := GetNotebookHistory()
	must(err)
	if len(items) != 1 || len(items[0].Items) != 1 || items[0].Items[0].Op != HistoryOpSync {
		t.Fatalf("unexpected sync history: %+v", items)
	}
	must(RollbackNotebookHistory(items[0].Items[0].Path))
	_, err = os.Stat(filepath.Join(local, source))
	must(err)
	assertAttributeViewItemsEqual(t, before, readAttributeViewItemsTest(t, before.ID))
	assertAttributeViewFieldsTest(t, related, readAttributeViewItemsTest(t, related.ID))
}

func TestAssetDownloadRecoveryUpdatesDocumentCache(t *testing.T) {
	const childEnv = "SIYUAN_TEST_ASSET_RECOVERY"
	stage := os.Getenv(childEnv)
	if stage == "" {
		for _, stage := range []string{"pending", "applied", "edited", "removed"} {
			t.Run(stage, func(t *testing.T) {
				cmd := exec.Command(os.Args[0], "-test.run=^TestAssetDownloadRecoveryUpdatesDocumentCache$", "-test.v")
				cmd.Env = append(os.Environ(), childEnv+"="+stage)
				if output, err := cmd.CombinedOutput(); err != nil {
					t.Fatalf("recovery subprocess failed: %v\n%s", err, output)
				}
			})
		}
		return
	}
	fixture, full, partial, fullData := prepareAssetDownloadDocumentTest(t)
	if stage == "edited" || stage == "removed" {
		// 关闭的普通笔记本会将回滚文档另存到 Rollback 笔记本，使用已打开的笔记本验证原位恢复。
		cfg := fixture.box.GetConf()
		cfg.Closed = false
		if err := fixture.box.SaveConf(cfg); err != nil {
			t.Fatal(err)
		}
	}
	util.QueueDir = filepath.Join(util.TempDir, "queue")
	util.DBPath = filepath.Join(util.TempDir, util.DBName)
	util.HistoryDBPath = filepath.Join(util.TempDir, "history.db")
	util.AssetContentDBPath = filepath.Join(util.TempDir, "asset_content.db")
	if err := os.MkdirAll(util.TempDir, 0755); err != nil {
		t.Fatal(err)
	}
	sql.InitDatabase(true)
	sql.InitHistoryDatabase(true)
	sql.InitAssetContentDatabase(true)
	t.Cleanup(sql.CloseDatabase)
	tree := treenode.NewTree(fixture.box.ID, "/20260905210005-abcdefg.sy", "/OldTitle", "OldTitle")
	writeAssetDownloadDocumentTest(t, tree)
	if _, err := partial.Index("local document", true, nil); err != nil {
		t.Fatal(err)
	}
	if _, _, err := partial.Sync(nil); err != nil {
		t.Fatal(err)
	}
	if _, _, err := full.Sync(nil); err != nil {
		t.Fatal(err)
	}
	index, _ := partial.Latest()
	files, _ := partial.GetFiles(index)
	var before *entity.File
	for _, file := range files {
		if file.Path == "/"+tree.Box+tree.Path {
			before = file
		}
	}
	if before == nil {
		t.Fatal("missing original document metadata")
	}
	localDoc := filepath.Join(util.DataDir, tree.Box, tree.Path)
	oldData, err := os.ReadFile(localDoc)
	if err != nil {
		t.Fatal(err)
	}
	remoteDoc := filepath.Join(fullData, tree.Box, tree.Path)
	if stage == "removed" {
		// 模拟旧版未共享规则，归档后取消时也要能从历史搜索中找到已删除的原文。
		if err = os.Remove(remoteDoc); err != nil {
			t.Fatal(err)
		}
		if err = os.Remove(filepath.Join(fullData, syncIgnoreRulePath)); err != nil && !os.IsNotExist(err) {
			t.Fatal(err)
		}
	} else {
		remoteData := bytes.ReplaceAll(oldData, []byte("OldTitle"), []byte("RemoteTitle"))
		if err = os.WriteFile(remoteDoc, remoteData, 0644); err != nil {
			t.Fatal(err)
		}
		stamp := time.UnixMilli(before.Updated).Add(time.Minute)
		if err = os.Chtimes(remoteDoc, stamp, stamp); err != nil {
			t.Fatal(err)
		}
	}
	if _, err = full.Index("remote change", true, nil); err != nil {
		t.Fatal(err)
	}
	if _, _, err = full.Sync(nil); err != nil {
		t.Fatal(err)
	}
	if stage == "removed" {
		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		partial.SetCheckoutHooks(dejavu.CheckoutHooks{Context: ctx, Removed: func(file *entity.File) {
			if file.Path == before.Path {
				cancel()
			}
		}})
		_, err = syncIndexedRepo(partial, true, true, time.Now(), 0, newSyncContext(), nil)
		if !errors.Is(err, context.Canceled) || ctx.Err() == nil {
			t.Fatalf("expected cancellation after checkout: %v", err)
		}
		if _, err = os.Stat(localDoc); !os.IsNotExist(err) {
			t.Fatalf("expected synced document removal: %v", err)
		}
		checkRecoveredSyncHistory(t, tree.ID, tree.Box, localDoc, "OldTitle")
		return
	}
	target, _ := full.Latest()
	if _, _, _, err = partial.DownloadIndex(target.ID, nil); err != nil {
		t.Fatal(err)
	}
	files, _ = full.GetFiles(target)
	var after *entity.File
	for _, file := range files {
		if file.Path == before.Path {
			after = file
		}
	}
	if after == nil {
		t.Fatal("missing updated document metadata")
	}
	cache.RemoveTreeData(tree.ID)
	oldTree, err := filesys.LoadTree(tree.Box, tree.Path, util.NewLute())
	if err != nil || oldTree.Root.IALAttr("title") != "OldTitle" {
		t.Fatalf("old cache setup failed: %v", err)
	}
	deferred, err := DeferredSyncAssets()
	if err != nil {
		t.Fatal(err)
	}
	scope, err := dejavu.ReadAssetDownloadScope(assetDownloadStatePath(), Conf.Repo.Load().Key)
	if err != nil {
		t.Fatal(err)
	}
	deferredMap := map[string]*entity.File{}
	for _, file := range deferred {
		deferredMap[file.Path] = file
	}
	state, err := json.Marshal(map[string]any{"version": 1, "scope": scope, "deferred": deferredMap, "pending": map[string]any{
		"index": target, "base": target, "deferred": deferredMap, "upserts": []*entity.File{after}, "before": map[string]*entity.File{before.Path: before},
	}})
	if err != nil {
		t.Fatal(err)
	}
	store, err := dejavu.NewStore(t.TempDir(), Conf.Repo.Load().Key)
	if err != nil {
		t.Fatal(err)
	}
	chunk := &entity.Chunk{ID: dejavuutil.Hash(state), Data: state}
	if err = store.PutChunk(chunk); err != nil {
		t.Fatal(err)
	}
	_, stateObject := store.AbsPath(chunk.ID)
	ciphertext, err := os.ReadFile(stateObject)
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(assetDownloadStatePath(), ciphertext, 0600); err != nil {
		t.Fatal(err)
	}
	reopened, err := newRepository()
	if err != nil {
		t.Fatal(err)
	}
	disk, err := os.ReadFile(localDoc)
	if err != nil || !bytes.Contains(disk, []byte("OldTitle")) {
		t.Fatalf("repository construction changed the document: %v", err)
	}
	if stage == "edited" {
		// 传输中断后本机继续编辑。未能落盘的云端版本应在重新打开仓库后仍可检索和回滚。
		localData := bytes.ReplaceAll(oldData, []byte("OldTitle"), []byte("LocalTitle"))
		if err = os.WriteFile(localDoc, localData, 0644); err != nil {
			t.Fatal(err)
		}
		if err = processAssetDownloadRecovery(reopened, true); !errors.Is(err, dejavu.ErrIndexFileChanged) {
			t.Fatalf("expected a local edit: %v", err)
		}
		if reopened, err = newRepository(); err != nil {
			t.Fatal(err)
		}
		if err = processAssetDownloadRecovery(reopened, false); err != nil {
			t.Fatal(err)
		}
		if disk, err = os.ReadFile(localDoc); err != nil || !bytes.Equal(disk, localData) {
			t.Fatalf("overwrote local changes: %v", err)
		}
		checkRecoveredSyncHistory(t, tree.ID, tree.Box, localDoc, "RemoteTitle")
		return
	}
	if stage == "applied" {
		if _, _, err = reopened.RecoverAssetDownloads(nil); err != nil {
			t.Fatal(err)
		}
		if reopened, err = newRepository(); err != nil {
			t.Fatal(err)
		}
		uploadErr := errors.New("upload interrupted")
		operationErr := uploadErr
		finishAssetDownloadRecovery(reopened, &operationErr)
		if !errors.Is(operationErr, uploadErr) {
			t.Fatalf("reconciliation lost the sync error: %v", operationErr)
		}
	} else if err = processAssetDownloadRecovery(reopened, true); err != nil {
		t.Fatal(err)
	}
	if block := sql.GetBlock(tree.ID); block == nil || block.Content != "RemoteTitle" {
		t.Fatalf("recovered document was not indexed: %+v", block)
	}
	if id, _, readErr := reopened.AssetDownloadChanges(); readErr != nil || id != "" {
		t.Fatalf("completed indexing was not acknowledged: %q %v", id, readErr)
	}
	disk, err = os.ReadFile(localDoc)
	if err != nil || !bytes.Contains(disk, []byte("RemoteTitle")) {
		t.Fatalf("disk recovery failed: %v", err)
	}
	merge, _, err := reopened.Sync(nil)
	if err != nil {
		t.Fatal(err)
	}
	read, err := filesys.LoadTree(tree.Box, tree.Path, util.NewLute())
	if err != nil {
		t.Fatal(err)
	}
	if merge.DataChanged() {
		t.Fatal("completed recovery unexpectedly changed the sync baseline")
	}
	if read.Root.IALAttr("title") != "RemoteTitle" {
		t.Fatalf("disk is RemoteTitle but cached document is %q, and retry reports zero changed files", read.Root.IALAttr("title"))
	}
}

func checkRecoveredSyncHistory(t *testing.T, docID, boxID, localDoc, title string) {
	t.Helper()
	sql.FlushHistoryQueue()
	groups, counts, _, total := FullTextSearchHistoryGroups(docID, boxID, HistoryOpSync, HistoryTypeDocID, 1)
	if total != 1 || len(groups) != 1 || counts[groups[0]] != 1 {
		t.Fatalf("expected a single sync history entry: %v %v", groups, counts)
	}
	items := FullTextSearchHistoryItems(groups[0], docID, boxID, HistoryOpSync, HistoryTypeDocID)
	if len(items) != 1 || items[0].Title != title {
		t.Fatalf("missing original version: %+v", items)
	}
	if err := RollbackDocHistory(items[0].Path); err != nil {
		t.Fatal(err)
	}
	backgroundRefreshWaitGroup.Wait()
	if disk, err := os.ReadFile(localDoc); err != nil || !bytes.Contains(disk, []byte(title)) {
		t.Fatalf("failed to restore document: %v", err)
	}
}
