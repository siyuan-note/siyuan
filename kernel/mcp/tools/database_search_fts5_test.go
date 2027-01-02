// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5

package tools

import (
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestDatabaseSearchReportsLimit(t *testing.T) {
	const childEnv = "SIYUAN_TEST_MCP_DATABASE_SEARCH"
	if os.Getenv(childEnv) != "1" {
		cmd := exec.Command(os.Args[0], "-test.run=^TestDatabaseSearchReportsLimit$")
		cmd.Env = append(os.Environ(), childEnv+"=1")
		if output, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("database search subprocess: %v\n%s", err, output)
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
	boxConf.Name, boxConf.Closed = "Databases", false
	if err := box.SaveConf(boxConf); err != nil {
		t.Fatal(err)
	}
	// 搜索最多返回 12 个数据库：全部匹配 Stock，恰好 12 个匹配 shelf。
	tree := treenode.NewTree(box.ID, "/"+ast.NewNodeID()+".sy", "/Databases", "Databases")
	for i := range 13 {
		node := &ast.Node{Type: ast.NodeAttributeView, ID: ast.NewNodeID(), AttributeViewID: ast.NewNodeID(), AttributeViewType: string(av.LayoutTypeTable)}
		node.SetIALAttr("id", node.ID)
		tree.Root.AppendChild(node)
		name := "shelf"
		if i == 12 {
			name = "cellar"
		}
		if err := av.SaveAttributeView(&av.AttributeView{ID: node.AttributeViewID, Spec: av.PlainTextSpec, Name: fmt.Sprintf("Stock %s %d", name, i)}); err != nil {
			t.Fatal(err)
		}
		av.UpsertBlockRel(node.AttributeViewID, node.ID)
	}
	if _, err := filesys.WriteTree(tree); err != nil {
		t.Fatal(err)
	}
	treenode.UpsertBlockTree(tree)

	// 失效的块关系不能挤占有效结果，也不能在正好 12 个有效结果时误报截断。
	staleID := ast.NewNodeID()
	if err := av.SaveAttributeView(&av.AttributeView{ID: staleID, Spec: av.PlainTextSpec, Name: "Stock shelf"}); err != nil {
		t.Fatal(err)
	}
	av.UpsertBlockRel(staleID, ast.NewNodeID())

	for _, test := range []struct {
		keyword string
		count   int
		hasMore bool
	}{{"Stock", 12, true}, {"shelf", 12, false}, {"cellar", 1, false}, {"Missing", 0, false}} {
		result, err := databaseHandler(map[string]any{"action": "search", "keyword": test.keyword})
		if err != nil || result.IsError {
			t.Fatalf("%q: %+v, %v", test.keyword, result, err)
		}
		var output struct {
			Data struct {
				Count   int   `json:"count"`
				HasMore *bool `json:"hasMore"`
				Results []any `json:"results"`
			} `json:"data"`
		}
		if err = json.Unmarshal([]byte(result.Content[0].Text), &output); err != nil {
			t.Fatal(err)
		}
		if data := output.Data; data.Count != test.count || len(data.Results) != test.count || data.HasMore == nil || *data.HasMore != test.hasMore {
			t.Errorf("%q, want %d and hasMore=%v: %s", test.keyword, test.count, test.hasMore, result.Content[0].Text)
		}
	}
}
