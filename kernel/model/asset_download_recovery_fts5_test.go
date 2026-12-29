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

	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
	"github.com/siyuan-note/dejavu"
	"github.com/siyuan-note/dejavu/entity"
	dejavuutil "github.com/siyuan-note/dejavu/util"
	"github.com/siyuan-note/filelock"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/cache"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/task"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestSyncDocumentHistoryKeepsCurrentDatabase(t *testing.T) {
	for _, deleted := range []bool{false, true} {
		t.Run(map[bool]string{true: "deleted", false: "updated"}[deleted], func(t *testing.T) {
			fixture, view, _, _ := setupAttributeViewItemsTest(t, true)
			must := func(err error) {
				t.Helper()
				if err != nil {
					t.Fatal(err)
				}
			}
			prev := util.WorkspaceDir
			util.WorkspaceDir = filepath.Dir(util.HistoryDir)
			t.Cleanup(func() { backgroundRefreshWaitGroup.Wait(); util.WorkspaceDir = prev })
			tree, err := LoadTreeByBlockID(fixture.sourceID)
			must(err)
			node := &ast.Node{Type: ast.NodeAttributeView, ID: ast.NewNodeID(), AttributeViewID: view.ID}
			node.SetIALAttr("id", node.ID)
			tree.Root.AppendChild(node)
			tree.Root.FirstChild.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte("recovered paragraph")})
			dir := filepath.Join(util.HistoryDir, "2026-08-07-120000-sync")
			doc := filepath.Join(dir, tree.Box, tree.Path)
			must(os.MkdirAll(filepath.Dir(doc), 0755))
			must(os.WriteFile(doc, treeToSYJSON(tree), 0644))
			path := boundAttributeViewHistoryPath(dir, "", view.ID)
			must(os.MkdirAll(filepath.Dir(path), 0755))
			must(filelock.Copy(av.GetAttributeViewDataPath(view.ID), path))
			view.GetBlockKeyValues().Values[0].Block.Content = "edited since then"
			must(av.SaveAttributeView(view))
			if deleted {
				must(os.Remove(filepath.Join(util.DataDir, tree.Box, tree.Path)))
				treenode.RemoveBlockTreesByRootID(tree.Box, tree.ID)
				sql.RemoveTreeQueue(tree.Box, tree.ID)
				sql.FlushQueue()
			}
			relative, err := filepath.Rel(util.WorkspaceDir, doc)
			must(err)
			must(RollbackDocHistory(relative))
			backgroundRefreshWaitGroup.Wait()
			sql.FlushQueue()
			cache.ClearAVCache()
			if data, e := os.ReadFile(filepath.Join(util.DataDir, tree.Box, tree.Path)); e != nil || !bytes.Contains(data, []byte("recovered paragraph")) {
				t.Fatalf("failed to restore: %v", e)
			}
			assertAttributeViewItemsEqual(t, view, readAttributeViewItemsTest(t, view.ID))
		})
	}
}

func TestSyncDocumentHistoryAfterCrossNotebookMove(t *testing.T) {
	for _, closed := range []bool{false, true} {
		t.Run(map[bool]string{true: "closed", false: "open"}[closed], func(t *testing.T) {
			fixture, view, _, _ := setupAttributeViewItemsTest(t, false)
			must := func(err error) {
				t.Helper()
				if err != nil {
					t.Fatal(err)
				}
			}
			prev := util.WorkspaceDir
			util.WorkspaceDir = filepath.Dir(util.HistoryDir)
			t.Cleanup(func() { backgroundRefreshWaitGroup.Wait(); util.WorkspaceDir = prev })
			dest := &Box{ID: ast.NewNodeID()}
			t.Cleanup(func() { forgetRuntimeNormalBox(dest.ID) })
			settings := conf.NewBoxConf()
			settings.Closed = closed
			must(dest.SaveConf(settings))
			// 新旧位置的父子文档共用 ID。回滚时不能在原本补出空白父文档，也不能删除新位置的索引。
			parentID, childID := ast.NewNodeID(), ast.NewNodeID()
			parent := treenode.NewTree(dest.ID, "/"+parentID+".sy", "/Moved", "Moved")
			child := treenode.NewTree(dest.ID, "/"+parentID+"/"+childID+".sy", "/Moved/Child", "Child")
			avNode := &ast.Node{Type: ast.NodeAttributeView, ID: ast.NewNodeID(), AttributeViewID: view.ID}
			avNode.SetIALAttr("id", avNode.ID)
			child.Root.AppendChild(avNode)
			child.Root.FirstChild.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte("current")})
			for _, tree := range []*parse.Tree{parent, child} {
				_, err := filesys.WriteTree(tree)
				must(err)
				if !closed {
					treenode.UpsertBlockTree(tree)
					sql.IndexTreeQueue(tree)
				}
				t.Cleanup(func() {
					cache.RemoveTreeDataInBox(tree.ID, tree.Box)
					cache.RemoveDocIALInBox(tree.Path, tree.Box)
				})
			}
			sql.FlushQueue()
			active := filepath.Join(util.DataDir, dest.ID, child.Path)
			original, err := os.ReadFile(active)
			must(err)
			history := filepath.Join(util.HistoryDir, "2026-08-07-120000-sync")
			old := filepath.Join(history, fixture.box.ID, child.Path)
			must(os.MkdirAll(filepath.Dir(old), 0755))
			snapshot := bytes.Replace(original, []byte("current"), []byte("older"), 1)
			must(os.WriteFile(old, snapshot, 0644))
			avPath := boundAttributeViewHistoryPath(history, "", view.ID)
			must(os.MkdirAll(filepath.Dir(avPath), 0755))
			must(filelock.Copy(av.GetAttributeViewDataPath(view.ID), avPath))
			// 回滚的文档指向现用数据库，副本不能撤销同步后的编辑。
			view.GetBlockKeyValues().Values[0].Block.Content = "edited after sync"
			must(av.SaveAttributeView(view))
			relative, err := filepath.Rel(util.WorkspaceDir, old)
			must(err)
			must(RollbackDocHistory(relative))
			backgroundRefreshWaitGroup.Wait()
			sql.FlushQueue()
			cache.ClearAVCache()
			assertAttributeViewItemsEqual(t, view, readAttributeViewItemsTest(t, view.ID))
			if now, e := os.ReadFile(active); e != nil || !bytes.Equal(now, original) {
				t.Fatalf("changed moved document: %v", e)
			}
			if data, e := os.ReadFile(old); e != nil || !bytes.Equal(data, snapshot) {
				t.Fatalf("changed original history: %v", e)
			}
			if _, e := os.Stat(filepath.Join(util.DataDir, fixture.box.ID, parentID)); !os.IsNotExist(e) {
				t.Fatalf("recreated old parent: %v", e)
			}
			restored := treenode.GetBlockTreeRootByHPath(fixture.box.ID, "/Child")
			if restored == nil || restored.ID == childID || restored.Path != "/"+restored.ID+".sy" {
				t.Fatalf("incorrect recovered document: %+v", restored)
			}
			if b := sql.GetBlock(childID); closed && b != nil || !closed && (b == nil || b.Box != dest.ID || b.Path != child.Path) {
				t.Fatalf("incorrect active document index: %+v", b)
			}
			raw, e := os.ReadFile(filepath.Join(util.DataDir, fixture.box.ID, restored.Path))
			if e != nil || !bytes.Contains(raw, []byte("older")) || bytes.Contains(raw, []byte(child.Root.FirstChild.ID)) {
				t.Fatalf("recovered wrong version: %s %v", raw, e)
			}
		})
	}
}

func TestSyncNotebookHistoryRestoresDatabaseBindings(t *testing.T) {
	t.Run("synced document", func(t *testing.T) { testSyncHistoryRestoresDatabaseBindings(t, "notebook") })
	t.Run("ignored document", func(t *testing.T) { testSyncHistoryRestoresDatabaseBindings(t, "ignored") })
	t.Run("cleaned databases and retry", func(t *testing.T) { testSyncHistoryRestoresDatabaseBindings(t, "cleaned notebook") })
}

func TestSyncDocumentHistoryRestoresDatabaseBindings(t *testing.T) {
	t.Run("missing rule", func(t *testing.T) { testSyncHistoryRestoresDatabaseBindings(t, "document") })
	t.Run("new child", func(t *testing.T) { testSyncHistoryRestoresDatabaseBindings(t, "subtree") })
	t.Run("cleaned database", func(t *testing.T) { testSyncHistoryRestoresDatabaseBindings(t, "cleaned document") })
	t.Run("cleaned related database", func(t *testing.T) { testSyncHistoryRestoresDatabaseBindings(t, "cleaned relation") })
}

func testSyncHistoryRestoresDatabaseBindings(t *testing.T, scenario string) {
	ignored := scenario == "ignored"
	notebook := scenario == "notebook" || scenario == "cleaned notebook" || ignored
	removeBound := scenario == "cleaned notebook" || scenario == "cleaned document"
	removeRelated := scenario == "cleaned notebook" || scenario == "cleaned relation"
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

	// 用实际的笔记本和文档删除生成数据库变更。删除端和接收端各用自己的仓库和按需下载状态。
	fixture, before, _ := setupAttributeViewDeletedBlockTest(t, "container")
	util.RepoDir, util.WorkspaceDir = t.TempDir(), filepath.Dir(util.HistoryDir)
	defer func() {
		backgroundRefreshWaitGroup.Wait()
		util.RepoDir, util.WorkspaceDir = repo, workspace
	}()
	var related *av.AttributeView
	if removeRelated {
		related, _, _ = addDeletedBlockTestRelation(t, before, false)
	} else {
		related, _, _ = addDeletedBlockOneWayTestRelation(t, before)
	}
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

	if notebook {
		must(RemoveBox(box))
		must(os.Rename(filepath.Join(remote, box), filepath.Join(t.TempDir(), "former")))
	} else {
		_, err = removeDoc(fixture.box, fixture.sourcePath, util.NewLute())
		must(err)
		sql.FlushQueue()
		must(os.Remove(filepath.Join(remote, source)))
	}
	if !ignored && scenario != "subtree" {
		// 模拟旧端同时排除了规则和文档，接收端应在应用删除前归档本机副本。
		must(os.Remove(filepath.Join(remote, syncIgnoreRulePath)))
	}
	copyDatabases()
	publish()

	// 删除和回滚都会刷新已打开的文档，切换工作空间前需等待本端的刷新完成。
	backgroundRefreshWaitGroup.Wait()
	from, previousHistory := util.DataDir, util.HistoryDir
	util.DataDir, util.HistoryDir, util.WorkspaceDir, util.RepoDir = local, history, workspace, repo
	defer func() {
		backgroundRefreshWaitGroup.Wait()
		util.DataDir, util.HistoryDir = from, previousHistory
		cache.ClearAVCache()
	}()
	cache.ClearAVCache()
	if scenario == "subtree" {
		child := treenode.NewTree(box, "/"+fixture.sourceID+"/20260718000003-abcdefg.sy", "/Source/Offline", "Offline")
		_, err = filesys.WriteTree(child)
		must(err)
	}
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
	if removeBound {
		must(RemoveUnusedAttributeView(before.ID))
	} else {
		// 回滚只补回被清理的条目，不能用历史中的整份数据库覆盖同步之后的编辑。
		kept := current.GetBlockKeyValues().Values[0]
		kept.Block.Content = "Edited after sync"
		before.GetBlockValue(kept.BlockID).Block.Content = kept.Block.Content
		must(av.SaveAttributeView(current))
	}
	if removeRelated {
		must(RemoveUnusedAttributeView(related.ID))
	}
	cache.ClearAVCache()
	if notebook {
		items, err := GetNotebookHistory()
		must(err)
		if len(items) != 1 || len(items[0].Items) != 1 || items[0].Items[0].Op != HistoryOpSync {
			t.Fatalf("unexpected sync history: %+v", items)
		}
		if removeBound {
			dest := filepath.Join(local, box)
			err = rollbackNotebookHistory(items[0].Items[0].Path, func(from, staging string) error {
				must(filelock.CopyNewtimes(from, staging))
				return os.Mkdir(dest, 0755)
			})
			if err == nil {
				t.Fatal("notebook publication collision was accepted")
			}
			for _, id := range []string{before.ID, related.ID} {
				if _, err = os.Stat(av.GetAttributeViewDataPath(id)); !os.IsNotExist(err) {
					t.Fatalf("partial database after failed recovery: %s %v", id, err)
				}
			}
			must(os.Remove(dest))
		}
		must(RollbackNotebookHistory(items[0].Items[0].Path))
	} else {
		paths, err := filepath.Glob(filepath.Join(history, "*-sync", source))
		must(err)
		if len(paths) != 1 {
			t.Fatalf("document history: %v", paths)
		}
		relative, err := filepath.Rel(workspace, paths[0])
		must(err)
		must(RollbackDocHistory(relative))
		sql.FlushQueue()
	}
	_, err = os.Stat(filepath.Join(local, source))
	must(err)
	assertAttributeViewItemsEqual(t, before, readAttributeViewItemsTest(t, before.ID))
	assertAttributeViewFieldsTest(t, related, readAttributeViewItemsTest(t, related.ID))
}

func openSyncTestBox(t *testing.T, box *Box) {
	t.Helper()
	cfg := box.GetConf()
	cfg.Closed = false
	if err := box.SaveConf(cfg); err != nil {
		t.Fatal(err)
	}
}

func TestAssetDownloadRecoveryUpdatesDocumentCache(t *testing.T) {
	const childEnv = "SIYUAN_TEST_ASSET_RECOVERY"
	stage := os.Getenv(childEnv)
	if stage == "" {
		for _, stage := range []string{"pending", "applied", "edited", "removed", "move", "delete-notebook", "closed"} {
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
	if stage != "closed" {
		// 使用已打开的笔记本验证索引更新和文档原位回滚。
		openSyncTestBox(t, fixture.box)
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
	t.Cleanup(backgroundRefreshWaitGroup.Wait)
	tree := treenode.NewTree(fixture.box.ID, "/20260905210005-abcdefg.sy", "/OldTitle", "OldTitle")
	writeAssetDownloadDocumentTest(t, tree)
	if stage == "delete-notebook" {
		checkDeferredNotebookRemoval(t, tree.Box, tree.ID, tree.Path)
		return
	}
	if stage == "closed" {
		// 首次下载没有旧配置，之后的中断恢复只更新正文。两次都不能给已关闭的笔记本建索引。
		unindex(tree.Box)
		sql.FlushQueue()
		changes := &dejavu.MergeResult{Time: time.Now(), Upserts: []*entity.File{
			{Path: "/" + tree.Box + notebookConfSyncSuffix}, {Path: "/" + tree.Box + tree.Path},
		}}
		processSyncMergeResult(false, true, changes, &dejavu.TrafficStat{}, "c", 0, true, nil)
		if sql.GetBlock(tree.ID) != nil || treenode.GetBlockTreeInExactBox(tree.ID, tree.Box) != nil {
			t.Fatal("initial download indexed a closed notebook")
		}
	}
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
	if stage == "move" {
		// 云端移入新建的父文档，本机编辑。新位置写好后取消，重试只剩旧位置需要删除。
		const parentID = "20260905210006-abcdefg"
		next := "/" + parentID + tree.Path
		remoteTarget := filepath.Join(fullData, tree.Box, next)
		must := func(err error) {
			t.Helper()
			if err != nil {
				t.Fatal(err)
			}
		}
		parent := []byte(`{"ID":"` + parentID + `","Spec":"2","Type":"NodeDocument","Properties":{"id":"` + parentID + `","title":"Folder"},"Children":[]}`)
		must(os.WriteFile(filepath.Join(fullData, tree.Box, parentID+".sy"), parent, 0644))
		must(os.MkdirAll(filepath.Dir(remoteTarget), 0755))
		must(os.Rename(remoteDoc, remoteTarget))
		_, err = full.Index("move", true, nil)
		must(err)
		_, _, err = full.Sync(nil)
		must(err)
		must(os.WriteFile(localDoc, bytes.ReplaceAll(oldData, []byte("OldTitle"), []byte("LocalTitle")), 0644))
		_, err = partial.Index("edit", true, nil)
		must(err)
		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		partial.SetCheckoutHooks(dejavu.CheckoutHooks{Context: ctx, Committed: func(f *entity.File) {
			if f.Path == "/"+tree.Box+next {
				cancel()
			}
		}})
		if _, _, err = partial.Sync(nil); !errors.Is(err, context.Canceled) || ctx.Err() == nil {
			t.Fatalf("expected cancellation: %v", err)
		}
		partial.SetCheckoutHooks(dejavu.CheckoutHooks{})
		// 中断时就要能按原始父级加载，不能由索引器补出空白的 Untitled 文档。
		if p, e := os.ReadFile(filepath.Join(util.DataDir, tree.Box, parentID+".sy")); e != nil || !bytes.Equal(p, parent) {
			t.Fatalf("missing new parent before reindex: %s %v", p, e)
		}
		reopened, err := newRepository()
		must(err)
		task := startSyncCheckout(reopened)
		err = processAssetDownloadRecovery(reopened, true)
		task.finish(reopened, &err)
		must(err)
		_, err = reopened.Index("resume", true, nil)
		must(err)
		task = startSyncCheckout(reopened)
		changes, traffic, err := reopened.Sync(nil)
		if err == nil {
			err = processAssetSyncMergeResult(reopened, false, true, changes, traffic, "a", 0)
		}
		task.finish(reopened, &err)
		must(err)
		sql.FlushQueue()
		if _, e := os.Stat(localDoc); !os.IsNotExist(e) {
			t.Fatalf("old path survived: %v", e)
		}
		if b := sql.GetBlock(tree.ID); b == nil || b.Content != "LocalTitle" || b.Path != next || b.HPath != "/Folder/LocalTitle" {
			t.Fatalf("missing moved document index: %+v", b)
		}
		if b := treenode.GetBlockTreeInBox(tree.ID, tree.Box); b == nil || b.Path != next {
			t.Fatalf("missing moved block tree: %+v", b)
		}
		return
	}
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
	if stage == "closed" {
		if sql.GetBlock(tree.ID) != nil || treenode.GetBlockTreeInExactBox(tree.ID, tree.Box) != nil {
			t.Fatal("recovery indexed a closed notebook")
		}
	} else if block := sql.GetBlock(tree.ID); block == nil || block.Content != "RemoteTitle" {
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
	if stage == "closed" {
		openSyncTestBox(t, fixture.box)
		indexBox(tree.Box)
		sql.FlushQueue()
		if block := sql.GetBlock(tree.ID); block == nil || block.Content != "RemoteTitle" || treenode.GetBlockTreeInExactBox(tree.ID, tree.Box) == nil {
			t.Fatalf("reopening did not index the updated document: %+v", block)
		}
	}
}

func checkDeferredNotebookRemoval(t *testing.T, box, id, doc string) {
	t.Helper()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	upsertIndexes([]string{"/" + box + doc})
	sql.FlushQueue()
	local := filepath.Join(util.DataDir, box, id, "assets", "file.bin")
	must(os.MkdirAll(filepath.Dir(local), 0755))
	must(os.WriteFile(local, []byte("local"), 0644))
	history := util.HistoryDir
	for _, dir := range []string{local, history} {
		// 第一次无法创建历史，第二次局部资源与未下载的全局资源冲突。
		util.HistoryDir = dir
		err := RemoveBox(box)
		util.HistoryDir = history
		sql.FlushQueue()
		if err == nil || Conf.Box(box) == nil || treenode.GetBlockTreeInExactBox(id, box) == nil || sql.GetBlock(id) == nil {
			t.Fatalf("failed deletion closed or unindexed notebook: %v", err)
		}
		if data, readErr := os.ReadFile(local); readErr != nil || string(data) != "local" {
			t.Fatalf("lost local attachment: %q %v", data, readErr)
		}
	}
	if data, err := os.ReadFile(filepath.Join(util.DataDir, "assets", "file.bin")); err != nil || string(data) != "version one" {
		t.Fatalf("global attachment was overwritten: %q %v", data, err)
	}

	// 冲突解除后可再次删除。历史中的笔记本应当关闭，其他版本写入的字段仍可读。
	must(os.WriteFile(local, []byte("version one"), 0644))
	cfg := filepath.Join(util.DataDir, box, ".siyuan", "conf.json")
	data, err := os.ReadFile(cfg)
	must(err)
	var fields map[string]json.RawMessage
	must(json.Unmarshal(data, &fields))
	fields["futureField"] = json.RawMessage(`{"value":42}`)
	data, err = json.Marshal(fields)
	must(err)
	must(os.WriteFile(cfg, data, 0644))
	must(RemoveBox(box))
	sql.FlushQueue()
	if task.ContainIndexTask() || treenode.GetBlockTreeInExactBox(id, box) != nil || sql.GetBlock(id) != nil {
		t.Fatal("deletion must finish unindexing before the notebook can be restored")
	}
	dirs, err := filepath.Glob(filepath.Join(history, "*-delete", box))
	must(err)
	if len(dirs) != 1 {
		t.Fatalf("missing notebook history: %v", dirs)
	}
	relative, err := filepath.Rel(util.WorkspaceDir, dirs[0])
	must(err)
	must(RollbackNotebookHistory("/" + filepath.ToSlash(relative)))
	data, err = os.ReadFile(cfg)
	must(err)
	var restored struct {
		Closed      bool
		FutureField struct{ Value int }
	}
	must(json.Unmarshal(data, &restored))
	if !restored.Closed || restored.FutureField.Value != 42 {
		t.Fatalf("incorrect notebook state after rollback: %s", data)
	}
	if _, err = os.Stat(filepath.Join(util.DataDir, box, doc)); err != nil {
		t.Fatal(err)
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
