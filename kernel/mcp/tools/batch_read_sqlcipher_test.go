// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build sqlcipher

package tools

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestEncryptedBatchReads(t *testing.T) {
	const helper = "SIYUAN_TEST_ENCRYPTED_BATCH_READS"
	if os.Getenv(helper) != "1" {
		ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
		defer cancel()
		cmd := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestEncryptedBatchReads$", "-test.v")
		cmd.Env = append(os.Environ(), helper+"=1")
		if output, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("encrypted batch reads: %v\n%s", err, output)
		}
		return
	}
	root := t.TempDir()
	util.WorkspaceDir = root
	util.DataDir, util.TempDir = filepath.Join(root, "data"), filepath.Join(root, "temp")
	util.ConfDir, util.HistoryDir = filepath.Join(root, "conf"), filepath.Join(root, "history")
	util.QueueDir = filepath.Join(util.TempDir, "queue")
	util.DBPath, util.HistoryDBPath = filepath.Join(util.TempDir, "siyuan.db"), filepath.Join(util.TempDir, "history.db")
	util.AssetContentDBPath, util.BlockTreeDBPath = filepath.Join(util.TempDir, "asset_content.db"), filepath.Join(util.TempDir, "blocktree.db")
	for _, dir := range []string{util.DataDir, util.TempDir, util.ConfDir, util.HistoryDir} {
		if err := os.MkdirAll(dir, 0755); err != nil {
			t.Fatal(err)
		}
	}
	model.Conf = model.NewAppConf()
	model.Conf.NotebookCrypto = conf.NewNotebookCrypto()
	model.Conf.FileTree.Store(conf.NewFileTree())
	model.Conf.Sync.Store(conf.NewSync())
	model.Conf.System.Store(conf.NewSystem())
	model.Conf.Editor.Store(conf.NewEditor())
	model.Conf.Search.Store(conf.NewSearch())
	model.Conf.Export.Store(conf.NewExport())
	sql.InitDatabase(true)
	sql.InitHistoryDatabase(true)
	sql.InitAssetContentDatabase(true)
	defer sql.CloseDatabase()
	defer treenode.CloseDatabase()
	const password = "batch read fixture password"
	if err := model.EnableEncryptedNotebook(password); err != nil {
		t.Fatal(err)
	}
	boxID, err := model.CreateEncryptedBox("Batch reads", password)
	if err != nil {
		t.Fatal(err)
	}
	defer model.LockBox(boxID)

	source, target, item := ast.NewNodeID(), ast.NewNodeID(), ast.NewNodeID()
	tree := treenode.NewTree(boxID, "/"+source+".sy", "/Source", "Source")
	treenode.UpsertBlockTree(tree)
	index := sql.GetEncryptedDB(boxID)
	if index == nil {
		t.Fatal("encrypted index unavailable")
	}
	if _, err = index.Exec("INSERT INTO blocks (id,root_id) VALUES (?,?),(?,?)", source, source, target, target); err != nil {
		t.Fatal(err)
	}
	if _, err = index.Exec("INSERT INTO refs (block_id,root_id,def_block_id,type) VALUES (?,?,?,?)", source, source, target, "textmark"); err != nil {
		t.Fatal(err)
	}
	key := ast.NewNodeID()
	view := &av.View{ID: ast.NewNodeID(), LayoutType: av.LayoutTypeTable, Table: av.NewLayoutTable()}
	view.Table.Columns = []*av.ViewTableColumn{{BaseField: &av.BaseField{ID: key}}}
	primary := &av.Value{ID: ast.NewNodeID(), BlockID: item, KeyID: key, Type: av.KeyTypeBlock, Block: &av.ValueBlock{ID: source, Content: "private"}}
	db := &av.AttributeView{ID: ast.NewNodeID(), Spec: av.PlainTextSpec, Views: []*av.View{view}, KeyValues: []*av.KeyValues{{Key: &av.Key{ID: key, Type: av.KeyTypeBlock}, Values: []*av.Value{primary}}}}
	if err = db.SetStorageContext(boxID); err != nil {
		t.Fatal(err)
	}
	if err = av.SaveAttributeView(db); err != nil {
		t.Fatal(err)
	}
	tests := []struct {
		tool *Tool
		args map[string]any
		want string
	}{
		{DatabaseTool, map[string]any{"action": "bindings", "id": db.ID, "blockIDs": []any{source}}, item},
		{DatabaseTool, map[string]any{"action": "rows", "id": db.ID, "itemIDs": []any{item}}, source},
		{RefTool, map[string]any{"action": "batch_query", "ids": []any{target}, "direction": "in"}, source},
	}
	for _, tc := range tests {
		if leases := tc.tool.BoxLeaseResolver(tc.args); len(leases) != 0 {
			t.Fatalf("unexpected implicit lease: %v", leases)
		}
		result, err := tc.tool.Handler(tc.args)
		if err != nil || strings.Contains(result.Content[0].Text, tc.want) || strings.Contains(result.Content[0].Text, "private") {
			t.Fatalf("crossed notebook boundary: %+v %v", result, err)
		}
		tc.args["notebook"] = boxID
		if leases := tc.tool.BoxLeaseResolver(tc.args); !slices.Equal(leases, []string{boxID}) {
			t.Fatalf("incorrect leases: %v", leases)
		}
		result, err = tc.tool.Handler(tc.args)
		if err != nil || result.IsError || !strings.Contains(result.Content[0].Text, tc.want) {
			t.Fatalf("unlocked %s: %+v %v", tc.args["action"], result, err)
		}
	}
	model.LockBox(boxID)
	for _, tc := range tests {
		result, err := tc.tool.Handler(tc.args)
		if err != nil || !result.IsError || strings.Contains(result.Content[0].Text, tc.want) {
			t.Fatalf("locked %s: %+v %v", tc.args["action"], result, err)
		}
	}
}
