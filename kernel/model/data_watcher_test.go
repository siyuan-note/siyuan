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

func TestCommitDataWatchSnapshot(t *testing.T) {
	now := time.Unix(1700000000, 0)
	grace := 2 * time.Minute
	a := util.DataFileStamp{Size: 1, ModTime: 1}
	b := util.DataFileStamp{Size: 2, ModTime: 2}
	c := util.DataFileStamp{Size: 3, ModTime: 3}
	watcher := &dataWatcher{
		stamps:       map[string]util.DataFileStamp{"box/a.sy": a, "box/b.sy": b, "box/c.sy": c},
		missingSince: map[string]time.Time{},
	}

	current := map[string]util.DataFileStamp{"box/a.sy": a, "box/b.sy": b}
	_, removed := diffDataWatchSnapshot(watcher.stamps, current, watcher.missingSince, now, grace)
	watcher.commitSnapshot(current, removed)
	if 0 != len(removed) {
		t.Fatalf("removal must wait for grace: %#v", removed)
	}
	if _, ok := watcher.stamps["box/c.sy"]; !ok {
		t.Fatalf("missing file must stay in baseline: %#v", watcher.stamps)
	}

	current = map[string]util.DataFileStamp{"box/a.sy": a, "box/b.sy": b}
	_, removed = diffDataWatchSnapshot(watcher.stamps, current, watcher.missingSince, now.Add(grace), grace)
	watcher.commitSnapshot(current, removed)
	if 1 != len(removed) || "box/c.sy" != removed[0] {
		t.Fatalf("expired missing file must be removed: %#v", removed)
	}
	if _, ok := watcher.stamps["box/c.sy"]; ok {
		t.Fatalf("removed file must leave baseline: %#v", watcher.stamps)
	}
}
