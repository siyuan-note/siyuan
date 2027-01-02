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

func TestDocumentSearchDocsReportsLimit(t *testing.T) {
	const childEnv = "SIYUAN_TEST_MCP_SEARCH_DOCS"
	if os.Getenv(childEnv) != "1" {
		cmd := exec.Command(os.Args[0], "-test.run=^TestDocumentSearchDocsReportsLimit$", "-test.v")
		cmd.Env = append(os.Environ(), childEnv+"=1")
		if output, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("search docs subprocess: %v\n%s", err, output)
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
	sql.InitDatabase(true)
	sql.InitHistoryDatabase(true)
	sql.InitAssetContentDatabase(true)
	defer sql.CloseDatabase()
	defer treenode.CloseDatabase()

	box := &model.Box{ID: ast.NewNodeID()}
	boxConf := conf.NewBoxConf()
	boxConf.Name, boxConf.Closed = "Garden", false
	if err := box.SaveConf(boxConf); err != nil {
		t.Fatal(err)
	}
	// 笔记本文档默认不显示，匹配关键字时也不能算作未列出的文档。
	for _, id := range []string{box.ID, ast.NewNodeID(), ast.NewNodeID(), ast.NewNodeID()} {
		tree := treenode.NewTree(box.ID, "/"+id+".sy", "/Twig "+id, "Twig "+id)
		if _, err := filesys.WriteTree(tree); err != nil {
			t.Fatal(err)
		}
		treenode.UpsertBlockTree(tree)
		sql.UpsertTreeQueue(tree)
	}
	sql.FlushQueue()

	for _, limit := range []int{1, 2, 3, 4} {
		search := conf.NewSearch()
		search.Limit = limit
		model.Conf.Search.Store(search)
		result, err := documentHandler(map[string]any{"action": "search_docs", "keyword": "Twig"})
		if err != nil || result.IsError {
			t.Fatalf("limit %d: %+v, %v", limit, result, err)
		}
		count, hasMore := min(limit, 3), limit < 3
		header := fmt.Sprintf("Search results matching 'Twig' (%d):\n", count)
		if hasMore {
			header = fmt.Sprintf("Search results matching 'Twig' (showing first %d):\n", count)
		}
		text, data := result.Content[0].Text, result.StructuredContent.(map[string]any)
		if !strings.HasPrefix(text, header) || strings.Count(text, "- [DOCUMENT] Twig ") != count ||
			strings.Contains(text, "\nTruncated: ") != hasMore || data["count"] != count || data["hasMore"] != hasMore {
			t.Errorf("limit %d returned %v:\n%s", limit, data, text)
		}
	}
}
