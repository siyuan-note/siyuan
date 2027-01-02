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
	"testing"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestBookmarkLabelsAreNotEscaped(t *testing.T) {
	const childEnv = "SIYUAN_TEST_MCP_BOOKMARK_LABELS"
	if os.Getenv(childEnv) != "1" {
		cmd := exec.Command(os.Args[0], "-test.run=^TestBookmarkLabelsAreNotEscaped$")
		cmd.Env = append(os.Environ(), childEnv+"=1")
		if output, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("bookmark labels subprocess: %v\n%s", err, output)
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
	model.Conf.Export.Store(conf.NewExport())
	sql.InitDatabase(true)
	sql.InitHistoryDatabase(true)
	sql.InitAssetContentDatabase(true)
	defer sql.CloseDatabase()
	defer treenode.CloseDatabase()

	box := &model.Box{ID: ast.NewNodeID()}
	boxConf := conf.NewBoxConf()
	boxConf.Name, boxConf.Closed = "Bookmarks", false
	if err := box.SaveConf(boxConf); err != nil {
		t.Fatal(err)
	}
	// 最后一个标签本身就是实体形式，只能还原一次。
	for i, label := range []string{"R&D <x>", "Later", "&amp;"} {
		title := fmt.Sprintf("Marked %d", i)
		tree := treenode.NewTree(box.ID, "/"+ast.NewNodeID()+".sy", "/"+title, title)
		tree.Root.SetIALAttr("bookmark", label)
		if _, err := filesys.WriteTree(tree); err != nil {
			t.Fatal(err)
		}
		treenode.UpsertBlockTree(tree)
		sql.UpsertTreeQueue(tree)
	}
	sql.FlushQueue()

	for action, expected := range map[string]string{
		"labels": "Bookmark labels (3):\n\n- &amp;\n- Later\n- R&D <x>\n",
		"list":   "Bookmarks (3):\n\n- &amp;: 1 blocks\n- Later: 1 blocks\n- R&D <x>: 1 blocks\n",
	} {
		result, err := bookmarkHandler(map[string]any{"action": action})
		if err != nil || result.IsError {
			t.Fatalf("%s: %+v, %v", action, result, err)
		}
		if actual := result.Content[0].Text; actual != expected {
			t.Errorf("%s:\n%s\nexpected:\n%s", action, actual, expected)
		}
	}
}
