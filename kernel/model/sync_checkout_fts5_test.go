// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5

package model

import (
	"bytes"
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/88250/lute/render"
	"github.com/siyuan-note/dejavu"
	"github.com/siyuan-note/dejavu/entity"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/task"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestSyncCheckoutCancellationRefreshesDocumentIndex(t *testing.T) {
	const childEnv = "SIYUAN_TEST_CHECKOUT_CANCEL_INDEX"
	if os.Getenv(childEnv) == "" {
		cmd := exec.Command(os.Args[0], "-test.run=^TestSyncCheckoutCancellationRefreshesDocumentIndex$", "-test.v")
		cmd.Env = append(os.Environ(), childEnv+"=1")
		if output, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("isolated index test failed: %v\n%s", err, output)
		}
		return
	}
	fixture, _, repo, _ := prepareAssetDownloadDocumentTest(t)
	openSyncTestBox(t, fixture.box)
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
	tree := treenode.NewTree(fixture.box.ID, "/20261020220000-cancel1.sy", "/BeforeCancel", "BeforeCancel")
	writeAssetDownloadDocumentTest(t, tree)
	doc := filepath.Join(util.DataDir, tree.Box, tree.Path)
	oldData, err := os.ReadFile(doc)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = filesys.LoadTree(tree.Box, tree.Path, util.NewLute()); err != nil {
		t.Fatal(err)
	}
	after := bytes.ReplaceAll(oldData, []byte("BeforeCancel"), []byte("AfterCancel"))
	if err = os.WriteFile(doc, after, 0644); err != nil {
		t.Fatal(err)
	}
	task := startSyncCheckout(repo)
	if task == nil {
		t.Fatal("missing checkout task")
	}
	file := entity.NewFile("/"+tree.Box+tree.Path, int64(len(after)), time.Now().UnixMilli())
	task.upserts[file.Path] = file
	operationErr := context.Canceled
	task.finish(repo, &operationErr)
	if block := sql.GetBlock(tree.ID); block == nil || block.Content != "AfterCancel" {
		t.Fatalf("retained file not indexed: %+v", block)
	}
	read, err := filesys.LoadTree(tree.Box, tree.Path, util.NewLute())
	if err != nil || read.Root.IALAttr("title") != "AfterCancel" {
		t.Fatalf("stale document cache: %v", err)
	}
	if CancelSyncCheckout(task.id) {
		t.Fatal("completed task still active")
	}
}

func TestSyncCheckoutCompletesIndexesBeforeResuming(t *testing.T) {
	const childEnv = "SIYUAN_TEST_CHECKOUT_COMPLETE_INDEX"
	if os.Getenv(childEnv) == "" {
		for _, scenario := range []string{"move", "notebook"} {
			t.Run(scenario, func(t *testing.T) {
				cmd := exec.Command(os.Args[0], "-test.run=^TestSyncCheckoutCompletesIndexesBeforeResuming$", "-test.v")
				cmd.Env = append(os.Environ(), childEnv+"="+scenario)
				if output, err := cmd.CombinedOutput(); err != nil {
					t.Fatalf("isolated index test failed: %v\n%s", err, output)
				}
			})
		}
		return
	}
	fixture, _, repo, _ := prepareAssetDownloadDocumentTest(t)
	boxConf := conf.NewBoxConf()
	boxConf.Closed = false
	if err := fixture.box.SaveConf(boxConf); err != nil {
		t.Fatal(err)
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
	const parentID, movedID = "20261021090000-parent1", "20261021090001-moved01"
	parent := treenode.NewTree(fixture.box.ID, "/"+parentID+".sy", "/Parent", "Parent")
	tree := treenode.NewTree(fixture.box.ID, "/"+movedID+".sy", "/Moved", "Moved")
	writeAssetDownloadDocumentTest(t, parent)
	writeAssetDownloadDocumentTest(t, tree)
	checkout := startSyncCheckout(repo)
	if checkout == nil {
		t.Fatal("missing checkout task")
	}
	t.Cleanup(func() { var err error; checkout.finish(repo, &err) })
	if err := checkout.prepareApply(); err != nil {
		t.Fatal(err)
	}
	wantPath := tree.Path
	if os.Getenv(childEnv) == "move" {
		oldPath := "/" + tree.Box + tree.Path
		upsertIndexes([]string{"/" + parent.Box + parent.Path, oldPath})
		sql.FlushQueue()
		wantPath = "/" + parentID + tree.Path
		newPath := "/" + tree.Box + wantPath
		if err := os.MkdirAll(filepath.Dir(filepath.Join(util.DataDir, newPath)), 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.Rename(filepath.Join(util.DataDir, oldPath), filepath.Join(util.DataDir, newPath)); err != nil {
			t.Fatal(err)
		}
		checkout.upserts[newPath] = entity.NewFile(newPath, 0, time.Now().UnixMilli())
		checkout.removes[oldPath] = entity.NewFile(oldPath, 0, time.Now().UnixMilli())
	} else {
		path := "/" + fixture.box.ID + "/.siyuan/conf.json"
		checkout.upserts[path] = entity.NewFile(path, 0, time.Now().UnixMilli())
	}
	releaseWrites := checkout.releaseWrites
	checkout.releaseWrites = func() {
		block := sql.GetBlock(movedID)
		if block == nil || block.Path != wantPath {
			t.Errorf("editing resumed before the document was indexed: %+v", block)
		}
		if task.ContainIndexTask() {
			t.Error("notebook indexing remained queued when editing resumed")
		}
		releaseWrites()
	}
	checkout.completeApply()
	snapshot := GetSyncCheckout("", "").Task
	if snapshot.Blocking || snapshot.Phase != "background" {
		t.Fatalf("completed indexing retained the editing guard: %+v", snapshot)
	}
	if os.Getenv(childEnv) == "move" &&
		(!slices.Contains(snapshot.UpsertRootIDs, movedID) || slices.Contains(snapshot.RemoveRootIDs, movedID)) {
		t.Fatalf("a moved document was reported as removed: %+v", snapshot)
	}
}

func TestSyncCheckoutNotebookSettingsPreserveIndex(t *testing.T) {
	const childEnv = "SIYUAN_TEST_CHECKOUT_NOTEBOOK_SETTINGS"
	if os.Getenv(childEnv) == "" {
		cmd := exec.Command(os.Args[0], "-test.run=^TestSyncCheckoutNotebookSettingsPreserveIndex$", "-test.v")
		cmd.Env = append(os.Environ(), childEnv+"=1")
		if output, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("isolated index test failed: %v\n%s", err, output)
		}
		return
	}
	fixture, full, repo, fullData := prepareAssetDownloadDocumentTest(t)
	Conf.Lang = "file-operation-test"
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

	settings := conf.NewBoxConf()
	settings.Closed = false
	if err := fixture.box.SaveConf(settings); err != nil {
		t.Fatal(err)
	}
	fileTree := conf.NewFileTree()
	fileTree.BoxDocEnabled = true
	Conf.FileTree.Store(fileTree)
	if _, err := EnsureBoxDoc(fixture.box.ID); err != nil {
		t.Fatal(err)
	}
	const docID = "20261111090300-syncdoc"
	tree := treenode.NewTree(fixture.box.ID, "/"+docID+".sy", "/Document", "Document")
	writeAssetDownloadDocumentTest(t, tree)
	if _, err := repo.Index("notebook baseline", true, nil); err != nil {
		t.Fatal(err)
	}
	if _, _, err := repo.Sync(nil); err != nil {
		t.Fatal(err)
	}
	if _, _, err := full.Sync(nil); err != nil {
		t.Fatal(err)
	}
	upsertIndexes([]string{"/" + tree.Box + tree.Path})
	// 仅存在于索引中的区块用于识别整库重建。
	marker := treenode.NewTree(tree.Box, "/20261111090400-idxmark.sy", "/Index marker", "Index marker")
	sql.IndexTreeQueue(marker)
	sql.FlushQueue()
	if sql.GetBlock(tree.ID) == nil || sql.GetBlock(marker.ID) == nil {
		t.Fatal("initial indexes are missing")
	}

	remoteConf := filepath.Join(fullData, fixture.box.ID, ".siyuan", "conf.json")
	syncSettings := func() {
		t.Helper()
		data, err := json.Marshal(settings)
		if err != nil {
			t.Fatal(err)
		}
		if err = os.WriteFile(remoteConf, data, 0644); err != nil {
			t.Fatal(err)
		}
		if _, err = full.IndexWithOptions("notebook changes", true, nil, dejavu.IndexOptions{FullCheck: true}); err != nil {
			t.Fatal(err)
		}
		if _, _, err = full.Sync(nil); err != nil {
			t.Fatal(err)
		}
		if _, err = repo.Index("before download", true, nil); err != nil {
			t.Fatal(err)
		}
		checkout := startSyncCheckout(repo)
		if checkout == nil {
			t.Fatal("missing checkout task")
		}
		_, _, err = repo.SyncDownload(nil)
		checkout.finish(repo, &err)
		if err != nil {
			t.Fatal(err)
		}
	}
	settings.Name, settings.Icon, settings.Sort, settings.DocCreateSavePath = "Renamed", "1f680", 5, "/New"
	settings.Extra = map[string]json.RawMessage{"future": json.RawMessage(`999`)}
	syncSettings()
	box := Conf.Box(fixture.box.ID)
	if box == nil || box.Name != settings.Name || box.Icon != settings.Icon || box.Sort != settings.Sort {
		t.Fatalf("notebook list did not reflect downloaded settings: %+v", box)
	}
	if local := fixture.box.GetConf(); local.DocCreateSavePath != settings.DocCreateSavePath || string(local.Extra["future"]) != `999` {
		t.Fatalf("downloaded settings are missing: %+v", local)
	}
	if sql.GetBlock(tree.ID) == nil || sql.GetBlock(marker.ID) == nil {
		t.Fatal("a settings-only download rebuilt the notebook index")
	}
	boxDoc, err := filesys.LoadTree(fixture.box.ID, boxDocPath(fixture.box.ID), util.NewLute())
	if err != nil || boxDoc.Root.IALAttr("title") != settings.Name || boxDoc.Root.IALAttr("icon") != settings.Icon {
		t.Fatalf("notebook document did not reflect downloaded settings: %v", err)
	}
	settings.Closed = true
	added := treenode.NewTree(tree.Box, "/20261111090500-syncdoc.sy", "/Added", "Added")
	luteEngine := util.NewLute()
	data := render.NewJSONRenderer(added, luteEngine.RenderOptions, luteEngine.ParseOptions).Render()
	if err = os.WriteFile(filepath.Join(fullData, added.Box, added.Path), data, 0644); err != nil {
		t.Fatal(err)
	}
	syncSettings()
	if _, err = os.Stat(filepath.Join(util.DataDir, added.Box, added.Path)); err != nil {
		t.Fatalf("document in the same download was not applied: %v", err)
	}
	if Conf.Box(fixture.box.ID) != nil || sql.GetBlock(tree.ID) != nil || sql.GetBlock(added.ID) != nil || sql.GetBlock(marker.ID) != nil {
		t.Fatal("closing the notebook did not remove its indexes")
	}
	settings.Closed = false
	syncSettings()
	if Conf.Box(fixture.box.ID) == nil || sql.GetBlock(tree.ID) == nil || sql.GetBlock(added.ID) == nil || sql.GetBlock(marker.ID) != nil {
		t.Fatal("reopening the notebook did not rebuild its indexes from disk")
	}
}
