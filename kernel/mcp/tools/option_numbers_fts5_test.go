// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5

package tools

import (
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestOptionsOutsideTheListAreRejected(t *testing.T) {
	const childEnv = "SIYUAN_TEST_MCP_OPTION_NUMBERS"
	if os.Getenv(childEnv) != "1" {
		cmd := exec.Command(os.Args[0], "-test.run=^TestOptionsOutsideTheListAreRejected$")
		cmd.Env = append(os.Environ(), childEnv+"=1")
		if output, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("option numbers subprocess: %v\n%s", err, output)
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

	tree := treenode.NewTree(ast.NewNodeID(), "/"+ast.NewNodeID()+".sy", "/Saw", "Saw")
	if _, err := filesys.WriteTree(tree); err != nil {
		t.Fatal(err)
	}
	treenode.UpsertBlockTree(tree)

	// 两端之外和非整数都要拒绝，列表内的首尾编号照常执行。
	for _, test := range []struct {
		handler        func(map[string]any) (CallToolResult, error)
		action, key    string
		valid, invalid []float64
		allowed        string
	}{
		{searchHandler, "fulltext", "method", []float64{0, 1, 3}, []float64{-1, 4, 1.5}, "0, 1, 2, 3"},
		{searchHandler, "fulltext", "orderBy", []float64{0, 7}, []float64{-1, 8}, "0, 1, 2, 3, 4, 5, 6, 7"},
		{searchHandler, "fulltext", "groupBy", []float64{0, 1}, []float64{-1, 2}, "0, 1"},
		{searchHandler, "asset", "method", []float64{0, 3}, []float64{-1, 4}, "0, 1, 2, 3"},
		{searchHandler, "asset", "orderBy", []float64{0, 3}, []float64{-1, 4}, "0, 1, 2, 3"},
		{refHandler, "backlinks", "sort", []float64{0, 8, 10}, []float64{-1, 6, 11}, "0, 1, 2, 3, 4, 5, 7, 8, 9, 10"},
		{refHandler, "mentions", "sort", []float64{0, 10}, []float64{-1, 7, 11}, "0, 1, 2, 3, 4, 5, 9, 10"},
		{historyHandler, "list", "type", []float64{0, 4}, []float64{-1, 1.5, 5}, "0, 1, 2, 3, 4"},
		{historyHandler, "search", "type", []float64{0, 4}, []float64{-1, 1.5, 5}, "0, 1, 2, 3, 4"},
	} {
		for _, value := range append(test.valid, test.invalid...) {
			result, err := test.handler(map[string]any{"action": test.action, "id": tree.ID, "query": "Saw", test.key: value})
			rejected := result.IsError && result.Content[0].Text == test.key+" must be one of "+test.allowed
			if err != nil || rejected != slices.Contains(test.invalid, value) || result.IsError != rejected {
				t.Errorf("%s %s=%v: %+v, %v", test.action, test.key, value, result, err)
			}
		}
	}
	result, err := searchHandler(map[string]any{"action": "fulltext", "method": 2.0, "query": "SELECT 1", "orderBy": 99.0, "groupBy": 99.0})
	if err != nil || result.IsError {
		t.Errorf("SQL search must ignore orderBy and groupBy: %+v, %v", result, err)
	}
}
