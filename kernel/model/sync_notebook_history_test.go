// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/dejavu"
	"github.com/siyuan-note/filelock"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestSyncNotebookHistoryAfterMove(t *testing.T) {
	writer, reader, remote := prepareAssetDownloadRepoTest(t)
	Conf.NotebookCrypto = conf.NewNotebookCrypto()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	write := func(root, rel string, data []byte) {
		t.Helper()
		p := filepath.Join(root, rel)
		must(os.MkdirAll(filepath.Dir(p), 0755))
		must(os.WriteFile(p, data, 0644))
	}
	unchanged := func(root, rel string, want []byte) {
		t.Helper()
		data, err := os.ReadFile(filepath.Join(root, rel))
		must(err)
		if !bytes.Equal(data, want) {
			t.Fatalf("unexpected file %s: %s", rel, data)
		}
	}
	sync := func(repo *dejavu.Repo) *dejavu.MergeResult {
		t.Helper()
		_, err := repo.Index("move", true, nil)
		must(err)
		merge, _, err := repo.Sync(nil)
		must(err)
		id, _, err := repo.AssetDownloadChanges()
		must(err)
		must(repo.AcknowledgeAssetDownloadChanges(id))
		return merge
	}
	const box = "20260807000000-abcdefg"
	const moved = "20260807000001-abcdefg"
	const child = "20260807000002-abcdefg"
	const other = "20260807000003-abcdefg"
	const dest = "20260807000008-abcdefg"
	const parent = box + "/" + moved
	const active = dest + "/" + moved
	write(remote, syncIgnoreRulePath, nil)
	write(remote, box+notebookConfSyncSuffix, []byte(`{"name":"Source","closed":true,"future":9007199254740993,"docCreateTarget":{"version":2,"notebook":"`+box+`","anchor":{"kind":"document","id":"`+moved+`"},"up":0,"parents":[],"title":"`+moved+`","onMissingParent":"error"}}`))
	write(remote, dest+notebookConfSyncSuffix, []byte(`{"name":"Closed","closed":true}`))
	write(remote, box+"/.siyuan/sort.json", []byte(`{"`+moved+`":1,"`+other+`":2}`))
	tree := treenode.NewTree(box, "/"+moved+".sy", "/First", "First")
	block := tree.Root.FirstChild
	nested := treenode.NewTree(box, "/"+moved+"/"+child+".sy", "/First/Child", "Child")
	ref := treenode.NewTree(box, "/"+other+".sy", "/Ref", "Ref")
	ref.Root.FirstChild.AppendChild(&ast.Node{Type: ast.NodeTextMark, TextMarkType: "block-ref", TextMarkBlockRefID: block.ID, TextMarkBlockRefSubtype: "s", TextMarkTextContent: "reference"})
	ref.Root.FirstChild.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(moved)})
	write(remote, parent+".sy", treeToSYJSON(tree))
	write(remote, parent+"/"+child+".sy", treeToSYJSON(nested))
	write(remote, parent+"/assets/note.pdf", []byte("attached"))
	write(remote, box+"/"+other+".sy", treeToSYJSON(ref))
	sync(writer)
	sync(reader)

	// 一端跨本移动并删除源笔记本，另一端在原文追加本机内容。
	block.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte("mover")})
	current := treeToSYJSON(tree)
	write(remote, active+".sy", current)
	must(os.Rename(filepath.Join(remote, parent), filepath.Join(remote, active)))
	must(os.Rename(filepath.Join(remote, box), filepath.Join(filepath.Dir(remote), "deleted")))
	sync(writer)
	block.FirstChild.Tokens = []byte("offline")
	added := treenode.NewParagraph("")
	added.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte("new block")})
	tree.Root.AppendChild(added)
	offline := treeToSYJSON(tree)
	write(util.DataDir, parent+".sy", offline)
	reader, err := newRepository()
	must(err)
	merge := sync(reader)
	cleanupSyncedBoxResiduals(removedSyncNotebookConfs(merge))
	history, err := GetNotebookHistory()
	must(err)
	if len(history) != 1 || len(history[0].Items) != 1 {
		t.Fatalf("history=%+v", history)
	}
	item := history[0].Items[0]
	archived := filepath.Join(util.WorkspaceDir, item.Path)
	unchanged(archived, moved+".sy", offline)
	// 子文档和附件改名后，排序配置处理失败也不能发布半份笔记本。重新恢复应仍能使用原历史。
	err = rollbackNotebookHistory(item.Path, func(from, staging string) error {
		if err := filelock.CopyNewtimes(from, staging); err != nil {
			return err
		}
		return os.WriteFile(filepath.Join(staging, ".siyuan", "sort.json"), []byte("broken"), 0644)
	})
	if _, statErr := os.Stat(filepath.Join(util.DataDir, box)); err == nil || !os.IsNotExist(statErr) {
		t.Fatalf("partial recovery: %v %v", err, statErr)
	}
	unchanged(util.DataDir, active+".sy", current)
	unchanged(archived, moved+".sy", offline)
	must(RollbackNotebookHistory(item.Path))

	config, err := readRawBoxConf(box)
	must(err)
	if config == nil || config.DocCreateTarget == nil || !config.Closed || string(config.Extra["future"]) != "9007199254740993" {
		t.Fatalf("configuration lost: %+v", config)
	}
	id := config.DocCreateTarget.Anchor.ID
	if id == moved || !ast.IsNodeIDPattern(id) || config.DocCreateTarget.Title != moved {
		t.Fatalf("unexpected document target: %+v", config.DocCreateTarget)
	}
	copied := box + "/" + id
	sorts, err := readDocTreeSorts(filepath.Join(util.DataDir, box, ".siyuan", "sort.json"))
	must(err)
	if sorts[id] != 1 || sorts[other] != 2 || len(sorts) != 2 {
		t.Fatalf("incorrect order: %v", sorts)
	}
	// 不能只检查恢复瞬间的文件。再次同步后两端仍须各自保留两个版本。
	sync(reader)
	sync(writer)
	unchanged(archived, moved+".sy", offline)
	for _, root := range []string{util.DataDir, remote} {
		unchanged(root, active+".sy", current)
		unchanged(root, copied+"/assets/note.pdf", []byte("attached"))
		copyTree, err := readRecoveryDocument(filepath.Join(root, copied+".sy"))
		must(err)
		copyBlock := copyTree.Root.FirstChild
		if copyBlock == nil || copyBlock.FirstChild == nil || copyBlock.ID == block.ID ||
			copyBlock.FirstChild.TokensStr() != "offline" || copyTree.Root.LastChild.ID != added.ID {
			t.Fatalf("wrong recovered blocks in %s", root)
		}
		refTree, err := readRecoveryDocument(filepath.Join(root, box, other+".sy"))
		must(err)
		refBlock := refTree.Root.FirstChild
		if refBlock == nil || refBlock.FirstChild == nil || refBlock.FirstChild.TextMarkBlockRefID != copyBlock.ID || refBlock.LastChild.TokensStr() != moved {
			t.Fatalf("reference or literal changed in %s", root)
		}
		children, err := filepath.Glob(filepath.Join(root, copied, "*.sy"))
		must(err)
		if len(children) != 1 || filepath.Base(children[0]) == child+".sy" {
			t.Fatalf("wrong recovered hierarchy: %v", children)
		}
		_, err = readRecoveryDocument(children[0])
		must(err)
	}
}

func TestSyncNotebookHistoryIndependentFiles(t *testing.T) {
	const box = "20260807000000-abcdefg"
	const other = "20260807000001-abcdefg"
	const name = "20260807000002-abcdefg.sy"
	const ordinary = `{"name":"Project","closed":true}`
	const encrypted = `{"name":"Independent","encrypted":true}`
	for _, test := range []struct {
		name, source, target, dir string
	}{
		{"attachment", ordinary, ordinary, "assets"},
		{"encrypted-source", encrypted, ordinary, ""},
		{"encrypted-target", ordinary, encrypted, ""},
	} {
		t.Run(test.name, func(t *testing.T) {
			before := util.DataDir
			util.DataDir = t.TempDir()
			t.Cleanup(func() { util.DataDir = before })
			staging := filepath.Join(t.TempDir(), box)
			active := filepath.Join(util.DataDir, other)
			for p, content := range map[string]string{
				filepath.Join(staging, notebookConfSyncSuffix): test.source,
				filepath.Join(active, notebookConfSyncSuffix):  test.target,
				filepath.Join(staging, name):                   "original",
				filepath.Join(active, test.dir, name):          "independent",
			} {
				if err := os.MkdirAll(filepath.Dir(p), 0755); err != nil {
					t.Fatal(err)
				}
				if err := os.WriteFile(p, []byte(content), 0644); err != nil {
					t.Fatal(err)
				}
			}
			if err := remapSyncedNotebookHistory(staging, box); err != nil {
				t.Fatal(err)
			}
			if data, err := os.ReadFile(filepath.Join(staging, name)); err != nil || string(data) != "original" {
				t.Fatalf("changed archived file: %q %v", data, err)
			}
		})
	}
}
