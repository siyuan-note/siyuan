// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5

package model

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/siyuan-note/dejavu"
	"github.com/siyuan-note/dejavu/entity"
	"github.com/siyuan-note/siyuan/kernel/cache"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestSyncNotebookDocumentConflictCopy(t *testing.T) {
	const childEnv = "SIYUAN_TEST_SYNC_NOTEBOOK_CONFLICT_COPY"
	if os.Getenv(childEnv) == "" {
		cmd := exec.Command(os.Args[0], "-test.run=^TestSyncNotebookDocumentConflictCopy$", "-test.timeout=30s")
		cmd.Env = append(os.Environ(), childEnv+"=1")
		if output, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("sync conflict subprocess failed: %v\n%s", err, output)
		}
		return
	}
	setupSyncMergePluginTest(t)
	fixture := setupFileOperationTest(t)
	Conf.System.Store(conf.NewSystem())
	Conf.Editor.Store(conf.NewEditor())
	syncConf := conf.NewSync()
	syncConf.GenerateConflictDoc = true
	Conf.Sync.Store(syncConf)
	setupNotebookDocumentImportDatabase(t)

	boxID := fixture.box.ID
	notebookDoc := addFileOperationTestDoc(t, fixture, boxID, "Notebook", true)
	notebookDoc.Root.SetIALAttr(boxDocTitleSourceAttr, "document")
	if _, err := filesys.WriteTree(notebookDoc); err != nil {
		t.Fatal(err)
	}
	hiddenDoc := addFileOperationTestDoc(t, fixture, "20260718000003-abcdefg", "Hidden", true)
	now := time.Now()
	mergeResult := &dejavu.MergeResult{Time: now}
	for _, treePath := range []string{notebookDoc.Path, hiddenDoc.Path} {
		conflictPath := filepath.Join(util.TempDir, "repo", "sync", "conflicts", now.Format("2006-01-02-150405"), boxID, treePath)
		if err := os.MkdirAll(filepath.Dir(conflictPath), 0755); err != nil {
			t.Fatal(err)
		}
		data, err := os.ReadFile(filepath.Join(util.DataDir, boxID, treePath))
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(conflictPath, data, 0644); err != nil {
			t.Fatal(err)
		}
		file := &entity.File{Path: "/" + boxID + treePath}
		mergeResult.ConflictDetails = append(mergeResult.ConflictDetails, &dejavu.ConflictDetail{
			Path: file.Path, Type: dejavu.ConflictTypeLocalUpsertCloudUpsert, Local: file, Winner: dejavu.ConflictSideCloud,
		})
	}

	processSyncMergeResult(true, true, mergeResult, &dejavu.TrafficStat{}, "a", 0, true, nil)

	entries, err := os.ReadDir(filepath.Join(util.DataDir, boxID))
	if err != nil {
		t.Fatal(err)
	}
	copies := map[string]string{}
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".sy") {
			continue
		}
		docPath := "/" + entry.Name()
		attrs, err := filesys.DocIAL(filepath.Join(util.DataDir, boxID, docPath))
		if err != nil {
			t.Fatal(err)
		}
		title, _, conflicted := strings.Cut(attrs["title"], " (Conflicted ")
		if !conflicted {
			continue
		}
		id := util.GetTreeID(docPath)
		t.Cleanup(func() {
			cache.RemoveTreeData(id)
			cache.RemoveDocIALInBox(docPath, boxID)
		})
		copies[title] = id
		if title == "Notebook" && (attrs[DocHiddenAttr] != "" || attrs[boxDocTitleSourceAttr] != "") {
			t.Errorf("notebook conflict copy kept notebook-only attributes: %v", attrs)
		}
		if title == "Hidden" && attrs[DocHiddenAttr] != "true" {
			t.Errorf("regular hidden document conflict copy lost its hidden attribute: %v", attrs)
		}
	}
	if len(copies) != 2 {
		t.Fatalf("expected two conflict copies, got %v", copies)
	}
	sortIDs, err := readSortConfMap(filepath.Join(util.DataDir, boxID, ".siyuan", "sort.json"))
	if err != nil {
		t.Fatal(err)
	}
	ordered, err := loadSiblingCustomOrder(boxID, "/", sortIDs)
	if err != nil {
		t.Fatal(err)
	}
	_, notebookCopySorted := sortIDs[copies["Notebook"]]
	if !notebookCopySorted || ordered[len(ordered)-1] != copies["Notebook"] {
		t.Errorf("notebook conflict copy should follow the default append order: %v", sortIDs)
	}
	if originalIndex := slices.Index(ordered, hiddenDoc.ID); originalIndex < 0 ||
		slices.Index(ordered, copies["Hidden"]) != originalIndex+1 {
		t.Errorf("regular conflict copy should follow its source: %v", ordered)
	}
	batch, err := ListDocTreeRange(context.Background(), boxID, "", 0, 32, "", DocTreeAccess{})
	if err != nil || batch.Total != 3 || !slices.ContainsFunc(batch.Files, func(file *File) bool {
		return file.ID == copies["Notebook"]
	}) {
		t.Errorf("expected two visible documents and the notebook conflict copy: %+v, %v", batch, err)
	}
	if attrs, err := filesys.DocIAL(filepath.Join(util.DataDir, boxID, notebookDoc.Path)); err != nil ||
		attrs[DocHiddenAttr] != "true" || attrs[boxDocTitleSourceAttr] != "document" {
		t.Errorf("source notebook document changed: %v, %v", attrs, err)
	}
}
