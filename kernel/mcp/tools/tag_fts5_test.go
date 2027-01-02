// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5

package tools

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestTagListHasNoSearchHighlight(t *testing.T) {
	const childEnv = "SIYUAN_TEST_MCP_TAG_LIST"
	if os.Getenv(childEnv) != "1" {
		cmd := exec.Command(os.Args[0], "-test.run=^TestTagListHasNoSearchHighlight$")
		cmd.Env = append(os.Environ(), childEnv+"=1")
		if output, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("tag list subprocess: %v\n%s", err, output)
		}
		return
	}
	root := t.TempDir()
	util.WorkspaceDir = root
	util.DataDir, util.TempDir = filepath.Join(root, "data"), filepath.Join(root, "temp")
	util.ConfDir, util.HistoryDir = filepath.Join(root, "conf"), filepath.Join(root, "history")
	util.QueueDir = filepath.Join(util.TempDir, "queue")
	util.DBPath, util.BlockTreeDBPath = filepath.Join(util.TempDir, "siyuan.db"), filepath.Join(util.TempDir, "blocktree.db")
	util.HistoryDBPath, util.AssetContentDBPath = filepath.Join(util.TempDir, "history.db"), filepath.Join(util.TempDir, "asset_content.db")
	for _, dir := range []string{util.DataDir, util.TempDir, util.ConfDir, util.HistoryDir, util.QueueDir} {
		if err := os.MkdirAll(dir, 0755); err != nil {
			t.Fatal(err)
		}
	}
	model.Conf = model.NewAppConf()
	model.Conf.FileTree.Store(conf.NewFileTree())
	model.Conf.NotebookCrypto = conf.NewNotebookCrypto()
	model.Conf.Sync.Store(conf.NewSync())
	model.Conf.Editor.Store(conf.NewEditor())
	model.Conf.Search.Store(conf.NewSearch())
	sql.InitDatabase(true)
	sql.InitHistoryDatabase(true)
	sql.InitAssetContentDatabase(true)
	defer sql.CloseDatabase()
	defer treenode.CloseDatabase()

	box := &model.Box{ID: ast.NewNodeID()}
	boxConf := conf.NewBoxConf()
	boxConf.Name, boxConf.Closed = "Tags", false
	if err := box.SaveConf(boxConf); err != nil {
		t.Fatal(err)
	}
	tree := treenode.NewTree(box.ID, "/"+ast.NewNodeID()+".sy", "/Tagged", "Tagged")
	for _, label := range []string{"care", "R&D"} {
		tree.Root.FirstChild.AppendChild(&ast.Node{Type: ast.NodeTextMark, TextMarkType: "tag", TextMarkTextContent: util.EscapeHTML(label)})
	}
	if _, err := filesys.WriteTree(tree); err != nil {
		t.Fatal(err)
	}
	treenode.UpsertBlockTree(tree)
	sql.UpsertTreeQueue(tree)
	sql.FlushQueue()

	for _, test := range []struct{ keyword, expected string }{
		{"", "Tags (2):\n\n- <span data-type=\"tag\">R&amp;D</span>\n- <span data-type=\"tag\">care</span>\n"},
		{"ca", "Tags (1):\n\n- <span data-type=\"tag\">care</span>\n"},
		{"R&D", "Tags (1):\n\n- <span data-type=\"tag\">R&amp;D</span>\n"},
	} {
		result, err := tagHandler(map[string]any{"action": "list", "keyword": test.keyword})
		if err != nil || result.IsError {
			t.Fatalf("list tags with keyword %q: %v %v", test.keyword, err, result)
		}
		if actual := result.Content[0].Text; actual != test.expected {
			t.Errorf("tags with keyword %q:\n%s\nexpected:\n%s", test.keyword, actual, test.expected)
		}
	}

	// 搜索结果数上限不能截断标签列表。
	many := treenode.NewTree(box.ID, "/"+ast.NewNodeID()+".sy", "/Many", "Many")
	for i := range model.Conf.Search.Load().Limit + 1 {
		many.Root.FirstChild.AppendChild(&ast.Node{Type: ast.NodeTextMark, TextMarkType: "tag", TextMarkTextContent: fmt.Sprintf("topic%03d", i)})
	}
	if _, err := filesys.WriteTree(many); err != nil {
		t.Fatal(err)
	}
	treenode.UpsertBlockTree(many)
	sql.UpsertTreeQueue(many)
	sql.FlushQueue()
	for _, test := range []struct {
		keyword string
		count   int
	}{{"", 67}, {"topic", 65}, {"topic06", 5}} {
		result, err := tagHandler(map[string]any{"action": "list", "keyword": test.keyword})
		if err != nil || result.IsError {
			t.Fatalf("list tags with keyword %q: %v %v", test.keyword, err, result)
		}
		if text := result.Content[0].Text; !strings.HasPrefix(text, fmt.Sprintf("Tags (%d):\n", test.count)) || strings.Count(text, "\n- ") != test.count {
			t.Errorf("tags with keyword %q, want %d:\n%s", test.keyword, test.count, text)
		}
	}
	if menu := model.SearchTags("topic"); len(menu) != model.Conf.Search.Load().Limit {
		t.Errorf("the search menu returned %d tags", len(menu))
	}
}
