// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5

package model

import (
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/cache"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestMoveLocalShorthandsIndexesInlineTags(t *testing.T) {
	const subprocessEnv = "SIYUAN_TEST_SHORTHAND_TAGS"
	if "1" != os.Getenv(subprocessEnv) {
		cmd := exec.Command(os.Args[0], "-test.run=^TestMoveLocalShorthandsIndexesInlineTags$", "-test.v")
		cmd.Env = append(os.Environ(), subprocessEnv+"=1")
		output, err := cmd.CombinedOutput()
		if nil != err {
			t.Fatalf("shorthand tag subprocess failed: %v\n%s", err, output)
		}
		return
	}

	fixture := setupFileOperationTest(t)
	util.TempDir = t.TempDir()
	util.QueueDir = filepath.Join(util.TempDir, "queue")
	util.ConfDir = filepath.Join(util.TempDir, "conf")
	util.ShortcutsPath = filepath.Join(util.TempDir, "shortcuts")
	util.DBPath = filepath.Join(util.TempDir, util.DBName)
	util.HistoryDBPath = filepath.Join(util.TempDir, "history.db")
	util.AssetContentDBPath = filepath.Join(util.TempDir, "asset_content.db")
	shorthandsDir := filepath.Join(util.ShortcutsPath, "shorthands")
	for _, dir := range []string{util.QueueDir, util.ConfDir, shorthandsDir} {
		if err := os.MkdirAll(dir, 0755); nil != err {
			t.Fatal(err)
		}
	}
	Conf.Lang = "en"
	Conf.Search.Store(conf.NewSearch())
	util.WorkingDir = filepath.Clean(filepath.Join("..", "..", "app"))
	initLang()
	sql.InitDatabase(true)
	sql.InitHistoryDatabase(true)
	sql.InitAssetContentDatabase(true)
	t.Cleanup(sql.CloseDatabase)
	tree, err := filesys.LoadTree(fixture.box.ID, fixture.sourcePath, util.NewLute())
	if nil != err {
		t.Fatal(err)
	}
	treenode.UpsertBlockTree(tree)

	for i, tc := range []struct {
		name    string
		hPath   string
		suffix  string
		enabled bool
	}{
		{name: "existing", hPath: "/Source", enabled: true},
		{name: "existing-space", hPath: "/Source", suffix: " ", enabled: true},
		{name: "existing-newline", hPath: "/Source", suffix: "\n", enabled: true},
		{name: "new", hPath: "/New daily note", enabled: true},
		{name: "disabled", hPath: "/Source"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			Conf.FileTree.Load().ShorthandSavePath = tc.hPath
			util.MarkdownSettings.Load().InlineTag = tc.enabled
			created := time.Date(2026, 9, 8, 8, i, 0, 0, time.Local)
			label := "shorthand-" + tc.name
			md := "**bold** [link](https://example.com)\n\n测试#" + label + "#" + tc.suffix
			shorthandPath := filepath.Join(shorthandsDir, strconv.FormatInt(created.UnixMilli(), 10)+".md")
			if err := os.WriteFile(shorthandPath, []byte(md), 0644); nil != err {
				t.Fatal(err)
			}
			if _, err := MoveLocalShorthands(fixture.box.ID); nil != err {
				t.Fatal(err)
			}
			sql.FlushQueue()
			spans := sql.QueryTagSpansByLabel(label)
			want := 0
			if tc.enabled {
				want = 1
			}
			if len(spans) != want {
				t.Fatalf("tag index count: got %d, want %d", len(spans), want)
			}
			bt := treenode.GetBlockTreeRootByHPath(fixture.box.ID, tc.hPath)
			if nil == bt {
				t.Fatal("shorthand document missing")
			}
			cache.RemoveTreeDataInBox(bt.ID, bt.BoxID)
			persisted, err := loadTreeByBlockTree(bt)
			if nil != err {
				t.Fatal(err)
			}
			marks := map[string]bool{}
			blockCount := 0
			createdPrefix := created.Format("20060102150405")
			ast.Walk(persisted.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
				if !entering {
					return ast.WalkContinue
				}
				if ast.NodeDocument == n.Type {
					return ast.WalkContinue
				}
				if n.IsBlock() {
					if !strings.HasPrefix(n.ID, createdPrefix) {
						return ast.WalkSkipChildren
					}
					blockCount++
					if n.IALAttr("id") != n.ID || n.IALAttr("updated") != n.ID[:14] {
						t.Fatalf("shorthand block timestamps were not preserved: %s", n.ID)
					}
				}
				if ast.NodeTag == n.Type {
					t.Fatal("persisted document contains an unnormalized tag")
				}
				if ast.NodeTextMark == n.Type {
					for _, typ := range []string{"strong", "a"} {
						if n.IsTextMarkType(typ) {
							marks[typ] = true
						}
					}
				}
				return ast.WalkContinue
			})
			if 2 != blockCount {
				t.Fatalf("expected two shorthand paragraphs with original timestamps, got %d", blockCount)
			}
			if !marks["strong"] || !marks["a"] {
				t.Fatalf("inline formatting missing: %v", marks)
			}
			if tc.enabled && (spans[0].RootID != bt.ID || !strings.HasPrefix(spans[0].BlockID, created.Format("20060102150405"))) {
				t.Fatalf("unexpected tag location: %+v", spans[0])
			}
			if _, err := os.Stat(shorthandPath); !os.IsNotExist(err) {
				t.Fatalf("consumed shorthand was not removed: %v", err)
			}
		})
	}
}

func TestMoveLocalShorthandsDailyNote(t *testing.T) {
	fixture := setupStructureTransactionTest(t)
	setupFoldTransactionDatabase(t, fixture)
	Conf.Search.Store(conf.NewSearch())
	previous := util.ShortcutsPath
	previousMarkdown := util.MarkdownSettings.Load()
	util.MarkdownSettings.Store(shorthandMarkdownTestSettings(true))
	t.Cleanup(func() { util.MarkdownSettings.Store(previousMarkdown) })
	util.ShortcutsPath = t.TempDir()
	t.Cleanup(func() { util.ShortcutsPath = previous })
	dir := filepath.Join(util.ShortcutsPath, "shorthands")
	templates := filepath.Join(util.DataDir, "templates")
	for _, folder := range []string{dir, templates} {
		if err := os.MkdirAll(folder, 0755); err != nil {
			t.Fatal(err)
		}
	}
	box := fixture.box
	cfg := box.GetConf()
	cfg.DailyNoteSavePath = `/Daily/{{now | date "2006-01-02"}}`
	cfg.DailyNoteTemplatePath = "/daily.md"
	if err := box.SaveConf(cfg); err != nil {
		t.Fatal(err)
	}
	settings := Conf.FileTree.Load()
	settings.ShorthandSavePath = "/Inbox"
	settings.ShorthandDailyNote = true
	date := time.Date(2026, 12, 25, 23, 58, 0, 0, time.Local)
	add := func(at time.Time, text string) string {
		t.Helper()
		path := filepath.Join(dir, strconv.FormatInt(at.UnixMilli(), 10)+".md")
		if err := os.WriteFile(path, []byte(text), 0644); err != nil {
			t.Fatal(err)
		}
		return path
	}
	first := add(date, "first")
	second := add(date.Add(time.Minute), "second")
	third := add(date.Add(2*time.Minute), "third")
	if preview, err := GetShorthandDailyNotePath(box.ID, date); err != nil || preview != "/Daily/2026-12-25" {
		t.Fatalf("preview %q: %v", preview, err)
	}
	if _, err := MoveLocalShorthands(box.ID); err == nil {
		t.Fatal("expected missing template to fail")
	}
	for _, path := range []string{first, second, third} {
		if _, err := os.Stat(path); err != nil {
			t.Fatalf("lost pending shorthand: %v", err)
		}
	}
	if err := os.WriteFile(filepath.Join(templates, "daily.md"), []byte(`## Notes .action{now | date "2006-01-02"}`), 0644); err != nil {
		t.Fatal(err)
	}
	move := func(count int) []string {
		t.Helper()
		ids, err := MoveLocalShorthands(box.ID)
		if err != nil || len(ids) != count {
			t.Fatalf("move: created %v, want %d, err %v", ids, count, err)
		}
		if files, err := os.ReadDir(dir); err != nil || len(files) != 0 {
			t.Fatalf("pending: %v %v", files, err)
		}
		return ids
	}
	ids := move(2)
	check := func(id string, date time.Time, expected ...string) {
		t.Helper()
		tree, _, err := filesys.ReadTreeSnapshot(box.ID, treenode.GetBlockTreeInExactBox(id, box.ID).Path)
		if err != nil {
			t.Fatal(err)
		}
		key := date.Format("20060102")
		if tree.Root.IALAttr(DailyNoteAttrPrefix+key) != key {
			t.Fatalf("missing date attribute: %v", tree.Root.KramdownIAL)
		}
		var actual []string
		for child := tree.Root.FirstChild; child != nil; child = child.Next {
			actual = append(actual, child.Text())
			if child.Text() == "first" && !strings.HasPrefix(child.ID, date.Format("20060102150405")) {
				t.Fatalf("lost capture time: %s", child.ID)
			}
		}
		if !slices.Equal(actual, expected) {
			t.Fatalf("got %q, want %q", actual, expected)
		}
	}
	check(ids[0], date, "Notes 2026-12-25", "first", "second")
	check(ids[1], date.AddDate(0, 0, 1), "Notes 2026-12-26", "third")
	if err := RenameDoc(box.ID, treenode.GetBlockTreeInExactBox(ids[0], box.ID).Path, "Christmas"); err != nil {
		t.Fatal(err)
	}
	// 第一组复用改名后的日记。第二组缺少模板，修正后重试不能重复写入第一组。
	cfg.DailyNoteTemplatePath = "/missing.md"
	if err := box.SaveConf(cfg); err != nil {
		t.Fatal(err)
	}
	later := add(date.Add(10*time.Second), "later")
	last := date.AddDate(0, 0, 2)
	pending := add(last, "no template")
	if _, err := MoveLocalShorthands(box.ID); err == nil {
		t.Fatal("expected the second date to fail")
	}
	if _, err := os.Stat(later); !os.IsNotExist(err) {
		t.Fatal("completed batch still pending")
	}
	if _, err := os.Stat(pending); err != nil {
		t.Fatalf("lost failed batch: %v", err)
	}
	cfg.DailyNoteTemplatePath = ""
	if err := box.SaveConf(cfg); err != nil {
		t.Fatal(err)
	}
	check(move(1)[0], last, "no template")
	check(ids[0], date, "Notes 2026-12-25", "first", "second", "later")
	move(0)
	if settings.ShorthandSavePath != "/Inbox" || treenode.GetBlockTreeRootByHPath(box.ID, "/Inbox") != nil {
		t.Fatal("daily mode used or changed the custom path")
	}
}
