// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/siyuan-note/dejavu"
	"github.com/siyuan-note/dejavu/entity"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestSyncNotebookDatabase(t *testing.T) {
	const book = "/20260807000000-abcdefg"
	for p, want := range map[string]bool{
		"/storage/av/view.json":                  true,
		book + "/storage/av/view.json":           true,
		book + "/storage/av/other.txt":           false,
		book + "/assets/storage/av/picture.json": false,
		"/assets/storage/av/info.json":           false,
		book + notebookConfSyncSuffix:            false,
	} {
		if syncNotebookDatabase(p) != want {
			t.Fatalf("unexpected database classification: %s", p)
		}
	}
}

func TestSyncNotebookDocumentMove(t *testing.T) {
	for _, scenario := range []string{"same", "cross", "new", "boundary"} {
		t.Run(scenario, func(t *testing.T) {
			writer, reader, remote := prepareAssetDownloadRepoTest(t)
			Conf.NotebookCrypto = conf.NewNotebookCrypto()
			must := func(err error) {
				t.Helper()
				if err != nil {
					t.Fatal(err)
				}
			}
			const fromBook = "20260807000000-abcdefg"
			const otherBook = "20260807000001-abcdefg"
			const childID = "20260807000002-abcdefg"
			const parentID = "20260807000003-abcdefg"
			const newID = "20260807000004-abcdefg"
			const from = fromBook + "/" + childID
			dest := fromBook
			if scenario != "same" {
				dest = otherBook
			}
			to := dest + "/" + parentID + "/" + childID
			write := func(dir, p, body string) {
				name := filepath.Join(dir, p)
				must(os.MkdirAll(filepath.Dir(name), 0755))
				must(os.WriteFile(name, []byte(body), 0644))
			}
			document := func(id, title string) string {
				return `{"ID":"` + id + `","Type":"NodeDocument","Properties":{"id":"` + id + `","title":"` + title + `"},"Children":[]}`
			}
			syncRepo := func(r *dejavu.Repo) {
				_, err := r.Index("publish", true, nil)
				must(err)
				_, _, err = r.Sync(nil)
				must(err)
				id, _, err := r.AssetDownloadChanges()
				must(err)
				must(r.AcknowledgeAssetDownloadChanges(id))
			}
			write(remote, syncIgnoreRulePath, "")
			write(remote, fromBook+notebookConfSyncSuffix, `{"name":"One","closed":true}`)
			config := `{"name":"Two","closed":true}`
			if scenario == "boundary" {
				config = `{"name":"Two","encrypted":true,"closed":true}`
			}
			createTarget := func() {
				write(remote, otherBook+notebookConfSyncSuffix, config)
				write(remote, dest+"/"+parentID+".sy", document(parentID, "Parent"))
			}
			if scenario != "new" {
				createTarget()
			}
			write(remote, from+".sy", document(childID, "Previous"))
			syncRepo(writer)
			syncRepo(reader)

			if scenario == "new" {
				createTarget()
			}
			// 分别在普通笔记本中移动、跨本移动，或移除原文后在独立的加密笔记本中新增同 ID 文件。
			if scenario == "boundary" {
				must(os.Remove(filepath.Join(remote, from+".sy")))
				write(remote, to+".sy", "independent")
			} else {
				must(os.MkdirAll(filepath.Dir(filepath.Join(remote, to)), 0755))
				must(os.Rename(filepath.Join(remote, from+".sy"), filepath.Join(remote, to+".sy")))
			}
			syncRepo(writer)
			additions := map[string]string{".sy": document(childID, "Modified"), "/" + newID + ".sy": document(newID, "New"), "/assets/photo.png": "new asset"}
			for p, content := range additions {
				write(util.DataDir, from+p, content)
			}
			reader, err := newRepository()
			must(err)
			reader.SetCheckoutHooks(dejavu.CheckoutHooks{Preflight: syncDocumentPreflight(reader), ReloadIgnoreLines: getSyncIgnoreLines})
			syncRepo(reader)
			syncRepo(writer)
			for _, root := range []string{util.DataDir, remote} {
				active := to
				if scenario == "boundary" {
					active = from
					if raw, e := os.ReadFile(filepath.Join(root, to+".sy")); e != nil || string(raw) != "independent" {
						t.Fatalf("crossed notebook boundary: %q %v", raw, e)
					}
				}
				for p, content := range additions {
					if data, e := os.ReadFile(filepath.Join(root, active+p)); e != nil || string(data) != content {
						t.Fatalf("missing edit %s%s: %q %v", active, p, data, e)
					}
					if active != from {
						if _, e := os.Stat(filepath.Join(root, from+p)); !os.IsNotExist(e) {
							t.Fatalf("file left at old location %s: %v", p, e)
						}
					}
				}
			}
		})
	}
}

func TestSyncNotebookDeletionWithEdits(t *testing.T) {
	for _, scenario := range []string{"cloud-deleted", "local-deleted", "manual-download", "deferred-asset", "deferred-purge", "deferred-reset", "local-only", "hidden"} {
		t.Run(scenario, func(t *testing.T) {
			writer, reader, remote := prepareAssetDownloadRepoTest(t)
			Conf.NotebookCrypto = conf.NewNotebookCrypto()
			must := func(err error) {
				t.Helper()
				if err != nil {
					t.Fatal(err)
				}
			}
			const boxID = "20260807000000-abcdefg"
			const config = boxID + notebookConfSyncSuffix
			const doc = boxID + "/20260807000001-abcdefg.sy"
			const child = boxID + "/20260807000001-abcdefg/20260807000002-abcdefg.sy"
			const other = boxID + "/20260807000003-abcdefg.sy"
			const asset = boxID + "/assets/example.bin"
			document := func(p, title string) string {
				id := strings.TrimSuffix(filepath.Base(p), ".sy")
				return `{"ID":"` + id + `","Type":"NodeDocument","Properties":{"id":"` + id + `","title":"` + title + `"},"Children":[]}`
			}
			write := func(root, p, text string) {
				path := filepath.Join(root, p)
				must(os.MkdirAll(filepath.Dir(path), 0755))
				must(os.WriteFile(path, []byte(text), 0644))
			}
			publish := func() {
				_, err := writer.Index("publish", true, nil)
				must(err)
				_, _, err = writer.Sync(nil)
				must(err)
			}
			const local = boxID + "/assets/local.bin"
			deferred := strings.HasPrefix(scenario, "deferred-")
			extra := deferred || scenario == "manual-download" || scenario == "local-only" || scenario == "hidden"
			if extra {
				write(remote, syncIgnoreRulePath, "/"+local)
				writer.IgnoreLines = []string{"/" + local}
			} else {
				write(remote, syncIgnoreRulePath, "")
			}
			files := map[string]string{config: `{"name":"Project","closed":true}`, doc: document(doc, "Original"), other: document(other, "Unchanged")}
			if deferred {
				files[asset] = "original attachment"
			}
			for p, text := range files {
				write(remote, p, text)
			}
			publish()
			_, _, err := reader.Sync(nil)
			must(err)
			id, _, err := reader.AssetDownloadChanges()
			must(err)
			must(reader.AcknowledgeAssetDownloadChanges(id))

			deleted, edited := remote, util.DataDir
			if deferred {
				if _, statErr := os.Stat(filepath.Join(util.DataDir, asset)); !os.IsNotExist(statErr) {
					t.Fatalf("expected the attachment to be deferred: %v", statErr)
				}
			}
			localDeleted := scenario == "local-deleted"
			if localDeleted {
				deleted, edited = edited, deleted
			}
			for p := range files {
				must(os.Remove(filepath.Join(deleted, p)))
			}
			conflicts := 0
			if scenario != "local-only" && scenario != "hidden" {
				conflicts = 2
				files[doc], files[child] = document(doc, "Offline"), document(child, "New")
				write(edited, doc, files[doc])
				write(edited, child, files[child])
			}
			if extra {
				files[local] = "only on this device"
				write(edited, local, files[local])
			}
			if scenario == "hidden" {
				must(os.Remove(filepath.Join(remote, syncIgnoreRulePath)))
			}
			publish()
			reader, err = newRepository()
			must(err)
			_, err = reader.Index("offline edits", true, nil)
			must(err)
			sync := reader.Sync
			if scenario == "manual-download" {
				sync = reader.SyncDownload
			}
			merge, _, err := sync(nil)
			must(err)
			removed := removedSyncNotebookConfs(merge)
			cleanupSyncedBoxResiduals(removed)
			if removed[boxID] == localDeleted || merge.ConflictCount() != conflicts {
				t.Fatalf("unexpected directory conflict: %+v", merge)
			}
			index, err := reader.Latest()
			must(err)
			entries, err := reader.GetFiles(index)
			must(err)
			for _, entry := range entries {
				if !localDeleted && strings.HasPrefix(entry.Path, "/"+boxID+"/") {
					t.Fatalf("republished %s without its notebook", entry.Path)
				}
			}
			if !localDeleted {
				if _, err = os.Stat(filepath.Join(util.DataDir, boxID)); !os.IsNotExist(err) {
					t.Fatalf("notebook still present after cloud deletion: %v", err)
				}
				history, err := GetNotebookHistory()
				must(err)
				if len(history) != 1 || len(history[0].Items) != 1 || history[0].Items[0].Op != HistoryOpSync {
					t.Fatalf("missing complete sync history: %+v", history)
				}
				if extra {
					archived := filepath.Join(util.HistoryDir, merge.Time.Format("2006-01-02-150405")+"-sync", boxID)
					content, readErr := os.ReadFile(filepath.Join(localNotebookHistoryPath(archived), "assets", "local.bin"))
					if readErr != nil || string(content) != files[local] {
						t.Fatalf("missing local attachment: %q %v", content, readErr)
					}
				}
				if scenario == "deferred-asset" {
					// 下载不可用时保留历史和空目标，重试会使用原版本补齐附件。
					before := Conf.Sync.Load()
					disabled := *before
					disabled.Enabled = false
					Conf.Sync.Store(&disabled)
					restoreErr := RollbackNotebookHistory(history[0].Items[0].Path)
					Conf.Sync.Store(before)
					if _, statErr := os.Stat(filepath.Join(util.DataDir, boxID)); restoreErr == nil || !os.IsNotExist(statErr) {
						t.Fatalf("published incomplete notebook: %v %v", restoreErr, statErr)
					}
				} else if deferred {
					// 先清掉旧快照再切回全量下载。仅由历史引用的附件也应补齐，并能在清理或重置后离线恢复。
					id, _, err := reader.AssetDownloadChanges()
					must(err)
					must(reader.AcknowledgeAssetDownloadChanges(id))
					_, err = reader.Purge(context.Background())
					must(err)
					must(SetSyncAssetDownloadMode(0))
					reader, err = newRepository()
					must(err)
					_, err = reader.Purge(context.Background())
					must(err)
					if scenario == "deferred-reset" {
						must(reader.ClearAssetDownloadState())
						must(reader.Reset())
						Conf.Repo.Load().Key = nil
					} else {
						archived := filepath.Join(util.HistoryDir, merge.Time.Format("2006-01-02-150405")+"-sync", boxID)
						must(os.Rename(dejavu.SyncHistoryAssetsPath(archived), filepath.Join(t.TempDir(), "manifest")))
					}
					disabled := *Conf.Sync.Load()
					disabled.Enabled = false
					Conf.Sync.Store(&disabled)
				}
				must(RollbackNotebookHistory(history[0].Items[0].Path))
				if scenario == "local-only" {
					_, err = reader.Index("restore", true, nil)
					must(err)
					restored, err := reader.Latest()
					must(err)
					included, err := reader.GetFiles(restored)
					must(err)
					for _, file := range included {
						if file.Path == "/"+local {
							t.Fatal("included ignored attachment after rollback")
						}
					}
				}
			}
			for p, text := range files {
				data, err := os.ReadFile(filepath.Join(util.DataDir, p))
				must(err)
				if string(data) != text {
					t.Errorf("unexpected recovered content of %s: %s", p, data)
				}
			}
		})
	}
}

func TestSyncNotebookWithOnlyCloudAttachments(t *testing.T) {
	for _, scenario := range []string{"auto", "hidden", "download", "hidden-download"} {
		t.Run(scenario, func(t *testing.T) {
			writer, _, remote := prepareAssetDownloadRepoTest(t)
			Conf.NotebookCrypto = conf.NewNotebookCrypto()
			Conf.Sync.Load().AssetDownloadMode = 0
			must := func(err error) {
				t.Helper()
				if err != nil {
					t.Fatal(err)
				}
			}
			const box = "20260807000000-abcdefg"
			const config = box + notebookConfSyncSuffix
			const doc = box + "/20260807000001-abcdefg.sy"
			const asset = box + "/assets/project.pdf"
			files := map[string]string{
				config: `{"name":"Project","closed":true}`,
				doc:    `{"ID":"20260807000001-abcdefg","Type":"NodeDocument","Children":[]}`,
				asset:  "original attachment", syncIgnoreRulePath: "",
			}
			write := func(p, content string) {
				p = filepath.Join(remote, p)
				must(os.MkdirAll(filepath.Dir(p), 0755))
				must(os.WriteFile(p, []byte(content), 0644))
			}
			publish := func() {
				_, err := writer.Index("legacy", true, nil)
				must(err)
				_, err = writer.SyncUpload(nil)
				must(err)
			}
			for p, content := range files {
				write(p, content)
			}
			publish()
			reader, err := newRepository()
			must(err)
			_, _, err = reader.Sync(nil)
			must(err)
			// 旧设备移除配置和全部正文，云端仍保留笔记本附件。
			for _, p := range []string{config, doc} {
				must(os.Remove(filepath.Join(remote, p)))
			}
			if strings.HasPrefix(scenario, "hidden") {
				must(os.Remove(filepath.Join(remote, syncIgnoreRulePath)))
			}
			write(asset, "updated attachment from older device")
			publish()
			apply := reader.Sync
			if strings.HasSuffix(scenario, "download") {
				apply = reader.SyncDownload
			}
			merge, _, err := apply(nil)
			must(err)
			cleanupSyncedBoxResiduals(removedSyncNotebookConfs(merge))
			backup := filepath.Join(util.HistoryDir, merge.Time.Format("2006-01-02-150405")+"-sync", asset)
			content, readErr := os.ReadFile(backup)
			if strings.HasPrefix(scenario, "hidden") {
				if !os.IsNotExist(readErr) {
					t.Fatalf("duplicated attachment while configuration is hidden: %v", readErr)
				}
			} else if readErr != nil || string(content) != "updated attachment from older device" {
				t.Fatalf("missing legacy attachment history: %q %v", content, readErr)
			}
			for path, want := range map[string]string{config: files[config], asset: "updated attachment from older device"} {
				data, err := os.ReadFile(filepath.Join(util.DataDir, path))
				if err != nil || string(data) != want {
					t.Fatalf("unexpected %s: %q %v", path, data, err)
				}
			}
			_, err = reader.Index("after cleanup", true, nil)
			must(err)
			_, _, err = reader.Sync(nil)
			must(err)
			_, _, err = writer.Sync(nil)
			must(err)
			data, err := os.ReadFile(filepath.Join(remote, asset))
			if err != nil || string(data) != "updated attachment from older device" {
				t.Fatalf("removed a live cloud attachment: %q %v", data, err)
			}
		})
	}
}

func TestSyncNotebookCanceledDownload(t *testing.T) {
	writer, reader, remote := prepareAssetDownloadRepoTest(t)
	Conf.NotebookCrypto = conf.NewNotebookCrypto()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	const box = "20260807000000-abcdefg"
	const config = box + notebookConfSyncSuffix
	files := map[string]string{
		config:                             `{"name":"Incoming","closed":true}`,
		box + "/20260807000001-abcdefg.sy": `{"Type":"NodeDocument","ID":"20260807000001-abcdefg"}`,
		box + "/20260807000002-abcdefg.sy": `{"Type":"NodeDocument","ID":"20260807000002-abcdefg"}`,
		syncIgnoreRulePath:                 "",
	}
	for p, data := range files {
		target := filepath.Join(remote, p)
		must(os.MkdirAll(filepath.Dir(target), 0755))
		must(os.WriteFile(target, []byte(data), 0644))
	}
	_, err := writer.Index("send notebook", true, nil)
	must(err)
	_, _, err = writer.Sync(nil)
	must(err)

	// 单向下载在第一篇文档落盘后中断。误报配置删除会让残留目录清理移走已完成的文档，
	// 续传跳过这篇文档后，下一轮还会将这次删除同步给其他设备。
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	var first string
	reader.SetCheckoutHooks(dejavu.CheckoutHooks{Context: ctx, Committed: func(file *entity.File) {
		if strings.HasSuffix(file.Path, ".sy") && first == "" {
			first = file.Path
			cancel()
		}
	}})
	_, _, err = reader.SyncDownload(nil)
	if !errors.Is(err, context.Canceled) || first == "" {
		t.Fatalf("expected cancellation after first document: %q %v", first, err)
	}
	reader.SetCheckoutHooks(dejavu.CheckoutHooks{})
	_, changes, err := reader.AssetDownloadChanges()
	must(err)
	removed := removedSyncNotebookConfs(changes)
	cleanupSyncedBoxResiduals(removed)
	if removed[box] {
		t.Fatal("incoming notebook reported as deleted")
	}
	if data, err := os.ReadFile(filepath.Join(util.DataDir, config)); err != nil || string(data) != files[config] {
		t.Fatalf("missing config after cancellation: %q %v", data, err)
	}

	reader, err = newRepository()
	must(err)
	id, _, err := reader.RecoverAssetDownloads(nil)
	must(err)
	must(reader.AcknowledgeAssetDownloadChanges(id))
	for _, repo := range []*dejavu.Repo{reader, writer} {
		_, err = repo.Index("retry", true, nil)
		must(err)
		_, _, err = repo.Sync(nil)
		must(err)
	}
	for _, root := range []string{util.DataDir, remote} {
		for p, want := range files {
			data, err := os.ReadFile(filepath.Join(root, p))
			if err != nil || string(data) != want {
				t.Errorf("unexpected file after recovery %s: %q %v", p, data, err)
			}
		}
	}
}

func TestSyncNotebookLegacyDeferredAttachment(t *testing.T) {
	for _, scenario := range []string{"auto", "download", "ignored", "hidden"} {
		t.Run(scenario, func(t *testing.T) {
			writer, reader, remote := prepareAssetDownloadRepoTest(t)
			Conf.NotebookCrypto = conf.NewNotebookCrypto()
			must := func(err error) {
				t.Helper()
				if err != nil {
					t.Fatal(err)
				}
			}
			const box = "20260807000000-abcdefg"
			const asset = box + "/assets/new.pdf"
			const data = "offline attachment"
			must(os.MkdirAll(filepath.Join(remote, box, "assets"), 0755))
			must(os.WriteFile(filepath.Join(remote, asset), []byte(data), 0644))
			if scenario != "hidden" {
				must(os.MkdirAll(filepath.Dir(filepath.Join(remote, syncIgnoreRulePath)), 0755))
				rules := ""
				if scenario == "ignored" {
					rules = "/" + box + "/.siyuan/"
				}
				must(os.WriteFile(filepath.Join(remote, syncIgnoreRulePath), []byte(rules), 0644))
			}
			publish := func() {
				_, err := writer.Index("legacy", true, nil)
				must(err)
				_, _, err = writer.Sync(nil)
				must(err)
			}
			publish()
			apply := reader.Sync
			if scenario == "download" {
				apply = reader.SyncDownload
			}
			merge, _, err := apply(nil)
			must(err)
			if _, err := os.Stat(filepath.Join(util.DataDir, asset)); !os.IsNotExist(err) {
				t.Fatalf("unexpected workspace attachment: %v", err)
			}
			backup := filepath.Join(util.HistoryDir, merge.Time.Format("2006-01-02-150405")+"-sync", asset)
			if scenario == "ignored" || scenario == "hidden" {
				if _, err := os.Stat(backup); !os.IsNotExist(err) {
					t.Fatalf("unexpected attachment history: %v", err)
				}
				return
			}
			// 旧设备清理完无配置目录后又发布了删除，本机历史应保留第一次收到的内容。
			must(os.Remove(filepath.Join(remote, asset)))
			publish()
			_, _, err = reader.Sync(nil)
			must(err)
			if content, err := os.ReadFile(backup); err != nil || string(content) != data {
				t.Fatalf("lost legacy attachment: %q %v", content, err)
			}
			// 整本还原后，附件历史应能写回原笔记本下面的对应路径。
			previous := filepath.Join(util.HistoryDir, "2026-01-02-030405-delete", box, ".siyuan")
			must(os.MkdirAll(previous, 0755))
			must(os.WriteFile(filepath.Join(previous, "conf.json"), []byte(`{"name":"Offline","closed":true}`), 0644))
			history, err := GetNotebookHistory()
			must(err)
			if len(history) != 1 || len(history[0].Items) != 1 {
				t.Fatalf("expected the original notebook only: %+v", history)
			}
			must(RollbackNotebookHistory(history[0].Items[0].Path))
			must(RollbackAssetsHistory(filepath.ToSlash(strings.TrimPrefix(backup, util.WorkspaceDir))))
			if content, err := os.ReadFile(filepath.Join(util.DataDir, asset)); err != nil || string(content) != data {
				t.Fatalf("failed to restore legacy attachment: %q %v", content, err)
			}
		})
	}
}

func TestSyncNotebookHistoryLocalCollision(t *testing.T) {
	root := t.TempDir()
	const box = "20260807000000-abcdefg"
	archived, staging := filepath.Join(root, box), filepath.Join(root, "staging")
	local := localNotebookHistoryPath(archived)
	files := map[string]string{local: "private", staging: "shared"}
	for dir, value := range files {
		if err := os.MkdirAll(dir, 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, "file.txt"), []byte(value), 0644); err != nil {
			t.Fatal(err)
		}
	}
	if err := restoreLocalNotebookFiles(archived, staging, box); !errors.Is(err, os.ErrExist) {
		t.Fatalf("expected a collision: %v", err)
	}
	for dir, want := range files {
		data, err := os.ReadFile(filepath.Join(dir, "file.txt"))
		if err != nil || string(data) != want {
			t.Fatalf("overwrote %s: %q %v", dir, data, err)
		}
	}
}

func TestSyncNotebookConcurrentConfigCreation(t *testing.T) {
	name := filepath.Join(t.TempDir(), ".siyuan", "conf.json")
	for _, data := range []string{"current", "previous"} {
		installed, err := installMissingSyncNotebookConf(name, []byte(data))
		if err != nil || installed != (data == "current") {
			t.Fatalf("unexpected recovery result: %t %v", installed, err)
		}
	}
	if data, err := os.ReadFile(name); err != nil || string(data) != "current" {
		t.Fatalf("overwrote current configuration: %s %v", data, err)
	}
}

func TestSyncNotebookPartialConfig(t *testing.T) {
	for _, scenario := range []string{"existing", "delete", "sync", "manual", "ignored", "hidden", "incomplete", "encrypted", "invalid", "fresh"} {
		t.Run(scenario, func(t *testing.T) {
			writer, reader, remote := prepareAssetDownloadRepoTest(t)
			Conf.NotebookCrypto = conf.NewNotebookCrypto()
			must := func(err error) {
				t.Helper()
				if err != nil {
					t.Fatal(err)
				}
			}
			const box = "20260807000000-abcdefg"
			const config = box + notebookConfSyncSuffix
			const doc = box + "/20260807000001-abcdefg.sy"
			const old = box + "/20260807000002-abcdefg.sy"
			const metadata = `{"name":"Project","closed":true,"unknown":{"preserve":true}}`
			const original = `{"ID":"20260807000001-abcdefg","Type":"NodeDocument","Children":[]}`
			const previous = `{"ID":"20260807000002-abcdefg","Type":"NodeDocument","Children":[]}`
			edit := `{"ID":"20260807000001-abcdefg","Type":"NodeDocument","Properties":{"title":"Offline"},"Children":[]}`
			write := func(root, p, s string) {
				abs := filepath.Join(root, p)
				must(os.MkdirAll(filepath.Dir(abs), 0755))
				must(os.WriteFile(abs, []byte(s), 0644))
			}
			require := func(root, p, value string) {
				t.Helper()
				body, err := os.ReadFile(filepath.Join(root, p))
				if value == "" && os.IsNotExist(err) {
					return
				}
				if err != nil || value == "" || string(body) != value {
					t.Fatalf("unexpected %s: %q %v", p, body, err)
				}
			}
			write(remote, syncIgnoreRulePath, "")
			if scenario != "fresh" {
				write(remote, config, metadata)
				write(remote, doc, original)
				write(remote, old, previous)
				_, err := writer.Index("initial", true, nil)
				must(err)
				_, _, err = writer.Sync(nil)
				must(err)
				_, _, err = reader.Sync(nil)
				must(err)
				id, _, err := reader.AssetDownloadChanges()
				must(err)
				must(reader.AcknowledgeAssetDownloadChanges(id))
				must(os.Remove(filepath.Join(remote, config)))
				must(os.Remove(filepath.Join(remote, old)))
			}
			wantRestore := scenario == "delete" || scenario == "sync" || scenario == "manual"
			if scenario != "existing" && scenario != "fresh" {
				op := HistoryOpDelete
				if scenario == "sync" || scenario == "incomplete" {
					op = HistoryOpSync
				}
				backup := filepath.Join(util.HistoryDir, "2026-01-02-030405-"+op)
				must(os.MkdirAll(backup, 0755))
				must(os.Rename(filepath.Join(util.DataDir, box), filepath.Join(backup, box)))
				if scenario == "sync" {
					write(backup, dejavu.SyncRemovedDirsFile, `["`+box+`"]`)
				} else if scenario == "encrypted" {
					write(backup, config, `{"name":"Locked","encrypted":true}`)
				}
				_, err := reader.Index("deleted", true, nil)
				must(err)
				_, _, err = reader.Sync(nil)
				must(err)
				defer require(backup, old, previous)
			}
			switch scenario {
			case "ignored":
				write(remote, syncIgnoreRulePath, "/"+box+"/.siyuan/")
			case "hidden":
				must(os.Remove(filepath.Join(remote, syncIgnoreRulePath)))
			case "invalid":
				edit = "unrecognized data"
			}
			// 旧设备收到整本删除后，仍可能上传缺少配置的正文。
			write(remote, doc, edit)
			_, err := writer.Index("legacy edit", true, nil)
			must(err)
			_, err = writer.SyncUpload(nil)
			must(err)
			reader, err = newRepository()
			must(err)
			reader.SetCheckoutHooks(dejavu.CheckoutHooks{Preflight: syncDocumentPreflight(reader), ReloadIgnoreLines: getSyncIgnoreLines})
			_, err = reader.Index("receive", true, nil)
			must(err)
			apply := reader.Sync
			if scenario == "manual" {
				apply = reader.SyncDownload
			}
			merge, _, err := apply(nil)
			must(err)
			removed := removedSyncNotebookConfs(merge)
			recovered := recoverSyncedNotebookConfs(merge.Upserts, removed)
			cleanupSyncedBoxResiduals(removed)
			if (len(recovered) > 0) != wantRestore || removed[box] {
				t.Fatalf("recovered %v, removed %v", recovered, removed)
			}
			require(util.DataDir, doc, edit)
			require(util.DataDir, old, "")
			if wantRestore || scenario == "existing" {
				require(util.DataDir, config, metadata)
			} else {
				require(util.DataDir, config, "")
			}
			if scenario != "ignored" && scenario != "hidden" {
				require(filepath.Join(util.HistoryDir, merge.Time.Format("2006-01-02-150405")+"-sync"), doc, edit)
			}
			if wantRestore {
				// 后续快照只回传原配置，不能顺带复活整本历史中的旧文档。
				id, _, err := reader.AssetDownloadChanges()
				must(err)
				must(reader.AcknowledgeAssetDownloadChanges(id))
				_, err = reader.Index("recovered", true, nil)
				must(err)
				_, _, err = reader.Sync(nil)
				must(err)
				_, _, err = writer.Sync(nil)
				must(err)
				require(remote, config, metadata)
				require(remote, doc, edit)
				require(remote, old, "")
			}
		})
	}
}

func TestSyncedNotebookConfIndexChanges(t *testing.T) {
	oldDataDir := util.DataDir
	util.DataDir = t.TempDir()
	t.Cleanup(func() { util.DataDir = oldDataDir })
	const boxID = "20261111090000-syncbox"
	path := filepath.Join(util.DataDir, boxID, ".siyuan", "conf.json")
	if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { forgetRuntimeNormalBox(boxID) })
	const open = `{"closed":false,"name":"First","icon":"1f4c4","sort":3,"future":999}`
	const closed = `{"closed":true,"name":"First"}`
	for _, test := range []struct {
		name, before, after string
		unindex, index      bool
	}{
		{"presentation and creation settings", open, `{"closed":false,"name":"Second","icon":"1f680","sort":7,"docCreateSavePath":"/New","future":999}`, false, false},
		{"unknown fields", open, `{"futureOther":{"list":[1,true]},"sort":3,"icon":"1f4c4","name":"First","closed":false}`, false, false},
		{"closed settings", closed, `{"closed":true,"name":"Second"}`, false, false},
		{"close notebook", open, closed, true, false},
		{"open notebook", closed, open, true, true},
		{"new notebook", "", open, true, true},
		{"encrypted transition", open, `{"closed":false,"encrypted":true}`, true, true},
		{"changed key envelope", `{"encrypted":true,"boxCrypt":{"spec":1}}`, `{"encrypted":true,"boxCrypt":{"spec":2}}`, true, true},
		{"malformed previous config", `{"closed":`, open, true, true},
		{"malformed downloaded config", open, `{"closed":"false"}`, true, true},
		{"non-object config", closed, `null`, true, true},
	} {
		t.Run(test.name, func(t *testing.T) {
			forgetRuntimeNormalBox(boxID)
			if err := os.WriteFile(path, []byte(test.before), 0644); err != nil {
				t.Fatal(err)
			}
			previous := map[string][]byte{}
			snapshotSyncNotebookConfs([]*entity.File{{Path: "/" + boxID + notebookConfSyncSuffix}}, previous)
			if err := os.WriteFile(path, []byte(test.after), 0644); err != nil {
				t.Fatal(err)
			}
			change := classifySyncedNotebookConf(boxID, previous[boxID])
			if change.unindex != test.unindex || change.index != test.index {
				t.Fatalf("got unindex=%t and index=%t, want %t and %t", change.unindex, change.index, test.unindex, test.index)
			}
		})
	}
}

func TestSaveNotebookConfPreservesUnknownFields(t *testing.T) {
	oldDataDir := util.DataDir
	util.DataDir = t.TempDir()
	t.Cleanup(func() { util.DataDir = oldDataDir })
	box := &Box{ID: "20261111090100-syncbox"}
	t.Cleanup(func() { forgetRuntimeNormalBox(box.ID) })
	path := filepath.Join(util.DataDir, box.ID, ".siyuan", "conf.json")
	if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(`{"NAME":"Before","future":9007199254740993,"futureObject":{"x":[true,null]},"futureNull":null}`), 0644); err != nil {
		t.Fatal(err)
	}
	settings := box.GetConf()
	if settings.Name != "Before" || !settings.Closed || len(settings.Extra) != 3 {
		t.Fatalf("unexpected decoded notebook settings: %+v", settings)
	}
	settings.Name = "After"
	settings.Extra["nAmE"] = json.RawMessage(`"Do not override"`)
	settings.Extra["DocCreateTarget"] = json.RawMessage(`true`)
	if err := box.SaveConf(settings); err != nil {
		t.Fatal(err)
	}
	saved, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var fields map[string]json.RawMessage
	if err = json.Unmarshal(saved, &fields); err != nil {
		t.Fatal(err)
	}
	if string(fields["name"]) != `"After"` || string(fields["future"]) != `9007199254740993` ||
		string(fields["futureNull"]) != `null` || !bytes.Contains(fields["futureObject"], []byte(`"x"`)) ||
		fields["nAmE"] != nil || fields["DocCreateTarget"] != nil {
		t.Fatalf("unexpected saved notebook settings: %s", saved)
	}
	stamp := time.Unix(1700000000, 0)
	if err = os.Chtimes(path, stamp, stamp); err != nil {
		t.Fatal(err)
	}
	if err = box.SaveConf(box.GetConf()); err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(path)
	if err != nil || !info.ModTime().Equal(stamp) {
		t.Fatalf("unchanged configuration was rewritten: %v, %v", info, err)
	}
	if data, err := os.ReadFile(path); err != nil || !bytes.Equal(data, saved) {
		t.Fatalf("unchanged configuration bytes differ: %v", err)
	}
	persisted, err := prepareBoxConfForSave(box.ID, settings)
	if err != nil {
		t.Fatal(err)
	}
	persisted.Extra["future"][0] = '8'
	delete(persisted.Extra, "futureNull")
	if string(settings.Extra["future"]) != `9007199254740993` || settings.Extra["futureNull"] == nil {
		t.Fatal("persisted configuration shares unknown fields with its source")
	}
}

func TestSyncedEncryptedNotebookConfChecksMetadata(t *testing.T) {
	oldDataDir := util.DataDir
	util.DataDir = t.TempDir()
	t.Cleanup(func() { util.DataDir = oldDataDir })
	const boxID = "20261111090200-syncbox"
	path := filepath.Join(util.DataDir, boxID, ".siyuan", "conf.json")
	if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
		t.Fatal(err)
	}
	kek := bytes.Repeat([]byte{2}, 32)
	envelope, dek, err := WrapNewDEK(boxID, kek)
	if err != nil {
		t.Fatal(err)
	}
	defer zeroAndClear(dek)
	settings := &conf.BoxConf{Name: "Before", Encrypted: true, BoxCrypt: envelope}
	if err = encryptBoxMetadata(boxID, settings, dek); err != nil {
		t.Fatal(err)
	}
	check := func(name string, rebuild bool) {
		t.Helper()
		settings.Name = "Before"
		previous, err := json.Marshal(settings)
		if err != nil {
			t.Fatal(err)
		}
		settings.Name = name
		current, err := json.Marshal(settings)
		if err != nil {
			t.Fatal(err)
		}
		if err = os.WriteFile(path, current, 0644); err != nil {
			t.Fatal(err)
		}
		if change := classifySyncedNotebookConf(boxID, previous); change.unindex != rebuild || change.index != rebuild {
			t.Fatalf("got unindex=%t and index=%t, want %t for both", change.unindex, change.index, rebuild)
		}
	}
	check("Renamed while locked", false)
	cachedDEKsLock.Lock()
	cachedDEKs[boxID] = bytes.Clone(dek)
	cachedDEKsLock.Unlock()
	t.Cleanup(func() {
		cachedDEKsLock.Lock()
		zeroAndClear(cachedDEKs[boxID])
		delete(cachedDEKs, boxID)
		cachedDEKsLock.Unlock()
	})
	check("Renamed while unlocked", false)
	envelope.Metadata[len(envelope.Metadata)-1] ^= 1
	check("Unauthenticated metadata", true)
}
