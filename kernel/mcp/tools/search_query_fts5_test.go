// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5

package tools

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestSearchReportsInvalidQuery(t *testing.T) {
	const childEnv = "SIYUAN_TEST_MCP_SEARCH_QUERY"
	if os.Getenv(childEnv) != "1" {
		cmd := exec.Command(os.Args[0], "-test.run=^TestSearchReportsInvalidQuery$")
		cmd.Env = append(os.Environ(), childEnv+"=1")
		if output, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("search query subprocess: %v\n%s", err, output)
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
	sql.UpsertTreeQueue(tree)
	sql.FlushQueue()

	// 加密笔记本索引不可用时，语法检查也不能回退到全局索引。
	boxID := ast.NewNodeID()
	previous := sql.IsEncryptedBoxFn
	sql.IsEncryptedBoxFn = func(id string) bool { return id == boxID }
	err := model.CheckSearchQuery("Saw", 1, boxID)
	sql.IsEncryptedBoxFn = previous
	if err == nil || !strings.Contains(err.Error(), boxID) {
		t.Fatalf("expected the unavailable notebook index to be reported, got %v", err)
	}

	// 关键字方式把符号当作普通文本，只有查询语法和正则表达式需要校验。
	for _, test := range []struct {
		method  int
		query   string
		invalid bool
	}{
		{0, `"Saw (`, false}, {0, "Saw", false},
		{1, `"Saw`, true}, {1, "Saw AND", true}, {1, "missing : Saw", true}, {1, `"Saw" NOT cut`, false}, {1, "", false}, {1, tree.ID, false},
		{1, "Absent", false}, {3, "Absent", false},
		{3, "(", true}, {3, "S[a", true}, {3, "S.w", false}, {3, "", false},
	} {
		for _, action := range []string{"fulltext", "asset"} {
			if action == "asset" && test.query == tree.ID {
				continue // 只有内容块搜索支持直接输入块 ID
			}
			result, err := searchHandler(map[string]any{"action": action, "method": float64(test.method), "query": test.query})
			if err != nil || result.IsError != test.invalid || test.invalid != strings.HasPrefix(result.Content[0].Text, "invalid search query: ") {
				t.Errorf("%s method=%d %q: %+v, %v", action, test.method, test.query, result, err)
			}
			if action == "fulltext" && !test.invalid && strings.Contains(result.Content[0].Text, "Found 1 results") != (test.query == "Saw" || test.query == "S.w" || test.query == tree.ID || test.query == `"Saw" NOT cut`) {
				t.Errorf("method=%d %q found: %s", test.method, test.query, result.Content[0].Text)
			}
		}
	}
}
