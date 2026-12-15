// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/fsnotify/fsnotify"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestListBoxDocumentStamps(t *testing.T) {
	boxDir := t.TempDir()
	writeFile := func(rel, content string) {
		t.Helper()
		absPath := filepath.Join(boxDir, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(absPath), 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(absPath, []byte(content), 0644); err != nil {
			t.Fatal(err)
		}
	}

	writeFile("20231116221400-93ebpks.sy", "{}")
	writeFile("20231116222315-6qifl14/20231116223000-abcdefg.sy", "{}")
	writeFile(".siyuan/history/20231116221400-93ebpks.sy", "{}")
	writeFile("assets/20231116224000-hijklmn.sy", "{}")
	writeFile(".hidden/20231116225000-opqrstu.sy", "{}")
	writeFile("not-a-document.sy", "{}")
	writeFile("20231116226000-zzzzzzz.txt", "{}")

	stamps, err := listBoxDocumentStamps(boxDir)
	if err != nil {
		t.Fatal(err)
	}
	if 2 != len(stamps) {
		t.Fatalf("expected 2 document stamps, got %d: %#v", len(stamps), stamps)
	}
	if _, ok := stamps["/20231116221400-93ebpks.sy"]; !ok {
		t.Fatalf("missing root document: %#v", stamps)
	}
	if _, ok := stamps["/20231116222315-6qifl14/20231116223000-abcdefg.sy"]; !ok {
		t.Fatalf("missing nested document: %#v", stamps)
	}
}

func TestListDocumentStampsInDir(t *testing.T) {
	boxDir := t.TempDir()
	subDir := filepath.Join(boxDir, "20231116222315-6qifl14")
	if err := os.MkdirAll(subDir, 0755); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"20231116223000-abcdefg.sy", "20231116224000-hijklmn.sy"} {
		if err := os.WriteFile(filepath.Join(subDir, name), []byte("{}"), 0644); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(boxDir, "20231116221400-93ebpks.sy"), []byte("{}"), 0644); err != nil {
		t.Fatal(err)
	}

	// 只返回子目录中的文档，路径相对笔记本根目录。
	stamps, err := listDocumentStampsInDir(subDir, boxDir)
	if err != nil {
		t.Fatal(err)
	}
	if 2 != len(stamps) {
		t.Fatalf("expected 2 document stamps, got %d: %#v", len(stamps), stamps)
	}
	if _, ok := stamps["/20231116222315-6qifl14/20231116223000-abcdefg.sy"]; !ok {
		t.Fatalf("missing nested document: %#v", stamps)
	}
}

func TestDiffDataWatchSnapshot(t *testing.T) {
	now := time.Unix(1700000000, 0)
	grace := 2 * time.Minute
	prev := map[string]util.DataFileStamp{
		"box/20231116221400-a.sy": {Size: 1, ModTime: 1},
		"box/20231116221400-b.sy": {Size: 2, ModTime: 2},
		"box/20231116221400-c.sy": {Size: 3, ModTime: 3},
	}
	current := map[string]util.DataFileStamp{
		"box/20231116221400-a.sy": {Size: 10, ModTime: 10},
		"box/20231116221400-b.sy": {Size: 2, ModTime: 2},
		"box/20231116221400-d.sy": {Size: 4, ModTime: 4},
	}
	missingSince := map[string]time.Time{}

	changed, removed := diffDataWatchSnapshot(prev, current, missingSince, now, grace)
	if 2 != len(changed) || "box/20231116221400-a.sy" != changed[0] || "box/20231116221400-d.sy" != changed[1] {
		t.Fatalf("unexpected changed list: %#v", changed)
	}
	if 0 != len(removed) {
		t.Fatalf("removal must wait for grace, got %#v", removed)
	}
	if _, ok := missingSince["box/20231116221400-c.sy"]; !ok {
		t.Fatalf("missing file must be tracked: %#v", missingSince)
	}

	// scan 会把宽限期内缺失的文件保留在基线中。
	baseline := map[string]util.DataFileStamp{}
	for key, stamp := range current {
		baseline[key] = stamp
	}
	baseline["box/20231116221400-c.sy"] = prev["box/20231116221400-c.sy"]
	changed, removed = diffDataWatchSnapshot(baseline, current, missingSince, now.Add(grace), grace)
	if 0 != len(changed) || 1 != len(removed) || "box/20231116221400-c.sy" != removed[0] {
		t.Fatalf("expired missing file must be removed, changed=%#v removed=%#v", changed, removed)
	}
	if _, ok := missingSince["box/20231116221400-c.sy"]; ok {
		t.Fatalf("removed file must clear missing state: %#v", missingSince)
	}

	// 文件在宽限期内恢复时不产生删除。
	missingSince = map[string]time.Time{"box/20231116221400-c.sy": now}
	restored := map[string]util.DataFileStamp{
		"box/20231116221400-a.sy": {Size: 1, ModTime: 1},
		"box/20231116221400-b.sy": {Size: 2, ModTime: 2},
		"box/20231116221400-c.sy": {Size: 3, ModTime: 3},
	}
	changed, removed = diffDataWatchSnapshot(prev, restored, missingSince, now.Add(time.Minute), grace)
	if 0 != len(changed) || 0 != len(removed) || 0 != len(missingSince) {
		t.Fatalf("restored file must be cleared, changed=%#v removed=%#v missing=%#v", changed, removed, missingSince)
	}
}

func TestDiffDataWatchSnapshotDetectsSameSizeModification(t *testing.T) {
	now := time.Unix(1700000000, 0)
	key := "20231116220919-s0vnv7y/20231116221400-93ebpks.sy"
	prev := map[string]util.DataFileStamp{
		key: {Size: 128, ModTime: 100},
	}
	current := map[string]util.DataFileStamp{
		key: {Size: 128, ModTime: 200},
	}

	changed, removed := diffDataWatchSnapshot(prev, current, map[string]time.Time{}, now, time.Minute)
	if 1 != len(changed) || key != changed[0] {
		t.Fatalf("same-size modification must be detected, changed=%#v removed=%#v", changed, removed)
	}
	if 0 != len(removed) {
		t.Fatalf("unexpected removed files: %#v", removed)
	}
}

func TestParseDataWatchKey(t *testing.T) {
	valid := []string{
		"20231116220919-s0vnv7y/20231116221400-93ebpks.sy",
		"20231116220919-s0vnv7y/20231116222315-6qifl14/20231116223000-abcdefg.sy",
	}
	for _, key := range valid {
		boxID, rel, ok := parseDataWatchKey(key)
		if !ok || "20231116220919-s0vnv7y" != boxID || !strings.HasSuffix(rel, ".sy") {
			t.Fatalf("valid key rejected: %s -> %q %q %v", key, boxID, rel, ok)
		}
	}

	invalid := []string{
		"",
		"20231116220919-s0vnv7y",
		"not-a-box/20231116221400-93ebpks.sy",
		"20231116220919-s0vnv7y/not-a-document.txt",
		"20231116220919-s0vnv7y/../20231116221400-93ebpks.sy",
		"20231116220919-s0vnv7y//20231116221400-93ebpks.sy",
		"20231116220919-s0vnv7y/20231116221400-93ebpks.sy/extra",
	}
	for _, key := range invalid {
		if _, _, ok := parseDataWatchKey(key); ok {
			t.Fatalf("invalid key accepted: %s", key)
		}
	}
}

func TestEnqueueDataWatchEvent(t *testing.T) {
	oldDataDir := util.DataDir
	util.DataDir = filepath.Join(t.TempDir(), "data")
	defer func() { util.DataDir = oldDataDir }()

	boxID := "20231116220919-s0vnv7y"
	boxPath := filepath.Join(util.DataDir, boxID)
	watcher := &dataWatcher{
		pendingFiles: map[string]struct{}{},
		pendingDirs:  map[string]struct{}{},
	}
	event := func(rel string, op fsnotify.Op) bool {
		return watcher.enqueueEvent(fsnotify.Event{Name: filepath.Join(util.DataDir, filepath.FromSlash(rel)), Op: op})
	}

	if !event(boxID+"/20231116221400-93ebpks.sy", fsnotify.Write) {
		t.Fatal("document write event must be queued")
	}
	if _, ok := watcher.pendingFiles[filepath.Join(boxPath, "20231116221400-93ebpks.sy")]; !ok {
		t.Fatalf("document event must be queued: %#v", watcher.pendingFiles)
	}
	if event(boxID+"/assets/20231116224000-hijklmn.png", fsnotify.Write) {
		t.Fatal("asset write event must be ignored")
	}
	if event(boxID+"/assets/20231116224000-hijklmn.sy", fsnotify.Write) {
		t.Fatal("document inside a reserved directory must be ignored")
	}
	if !event(boxID+"/.siyuan/conf.json", fsnotify.Write) {
		t.Fatal("notebook conf event must trigger a notebook check")
	}
	if !watcher.boxCheckPending {
		t.Fatal("notebook conf event must set boxCheckPending")
	}
	if event(boxID+"/.siyuan/history/20231116221400-93ebpks.sy", fsnotify.Write) {
		t.Fatal("history document event must be ignored")
	}
	if !event(boxID+"/20231116222315-6qifl14", fsnotify.Create) {
		t.Fatal("directory create event must be queued")
	}
	if _, ok := watcher.pendingDirs[filepath.Join(boxPath, "20231116222315-6qifl14")]; !ok {
		t.Fatalf("directory event must be queued: %#v", watcher.pendingDirs)
	}
	if event(boxID+"/20231116222315-6qifl14", fsnotify.Write) {
		t.Fatal("directory write event must be ignored")
	}
	if !event(boxID, fsnotify.Create) {
		t.Fatal("notebook directory create event must trigger a notebook check")
	}
	if event("storage/petal/settings.json", fsnotify.Write) {
		t.Fatal("event outside a notebook must be ignored")
	}
}

func TestDataWatchKeyOfAbsPath(t *testing.T) {
	oldDataDir := util.DataDir
	util.DataDir = filepath.Join(t.TempDir(), "data")
	defer func() { util.DataDir = oldDataDir }()

	key, ok := dataWatchKeyOfAbsPath(filepath.Join(util.DataDir, "20231116220919-s0vnv7y", "20231116221400-93ebpks.sy"))
	if !ok || "20231116220919-s0vnv7y/20231116221400-93ebpks.sy" != key {
		t.Fatalf("unexpected key: %q %v", key, ok)
	}
	if _, ok := dataWatchKeyOfAbsPath(filepath.Join(util.DataDir, "20231116220919-s0vnv7y", "a.md")); ok {
		t.Fatal("non document path must be rejected")
	}

	key, ok = dataWatchKeyOfIndexPath("/20231116220919-s0vnv7y/20231116221400-93ebpks.sy")
	if !ok || "20231116220919-s0vnv7y/20231116221400-93ebpks.sy" != key {
		t.Fatalf("unexpected key: %q %v", key, ok)
	}
}

func TestIndexDataFileChunkSkipsRememberedWrite(t *testing.T) {
	oldDataDir := util.DataDir
	util.DataDir = filepath.Join(t.TempDir(), "data")
	defer func() { util.DataDir = oldDataDir }()

	boxID := "20231116220919-s0vnv7y"
	key := boxID + "/20231116221400-93ebpks.sy"
	absPath := filepath.Join(util.DataDir, boxID, "20231116221400-93ebpks.sy")
	if err := os.MkdirAll(filepath.Dir(absPath), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(absPath, []byte("{}"), 0644); err != nil {
		t.Fatal(err)
	}
	util.RememberDataFileWrite(absPath)
	defer util.ForgetDataFileWrite(absPath)

	info, err := os.Stat(absPath)
	if err != nil {
		t.Fatal(err)
	}
	stamp := util.DataFileStampOf(info)
	oldStamp := stamp
	oldStamp.ModTime -= int64(time.Second)
	watcher := &dataWatcher{
		stamps:       map[string]util.DataFileStamp{key: oldStamp},
		missingSince: map[string]time.Time{},
		retryAt:      map[string]time.Time{},
		retryCount:   map[string]int{},
	}

	rootIDs := watcher.indexDataFileChunk([]string{key}, time.Now())
	if 0 != len(rootIDs) {
		t.Fatalf("self write must not be indexed again: %#v", rootIDs)
	}
	if stamp != watcher.stamps[key] {
		t.Fatalf("self write baseline not updated: %#v", watcher.stamps[key])
	}
}

func TestDataWatchStateRoundTrip(t *testing.T) {
	oldConfDir := util.ConfDir
	util.ConfDir = t.TempDir()
	defer func() { util.ConfDir = oldConfDir }()

	boxID := "20231116220919-s0vnv7y"
	key := boxID + "/20231116221400-93ebpks.sy"
	stamp := util.DataFileStamp{Size: 128, ModTime: 1700000000000000000}
	watcher := &dataWatcher{
		stamps: map[string]util.DataFileStamp{key: stamp},
		boxes:  map[string]bool{boxID: false},
	}
	watcher.saveState(true)

	restored := &dataWatcher{
		stamps: map[string]util.DataFileStamp{},
		boxes:  map[string]bool{},
	}
	restored.loadState()
	if !restored.stateLoaded {
		t.Fatal("saved state must be loaded")
	}
	if stamp != restored.stamps[key] {
		t.Fatalf("file stamp not restored: %#v", restored.stamps)
	}
	if closed, ok := restored.boxes[boxID]; !ok || closed {
		t.Fatalf("notebook state not restored: %#v", restored.boxes)
	}
}
