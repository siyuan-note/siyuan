// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5

package cmd

import (
	"bytes"
	"context"
	gosql "database/sql"
	"encoding/json"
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

func TestCLIBatchReads(t *testing.T) {
	const helper = "SIYUAN_TEST_CLI_BATCH_READS"
	if os.Getenv(helper) != "1" {
		ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
		defer cancel()
		cmd := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestCLIBatchReads$", "-test.v")
		cmd.Env = append(os.Environ(), helper+"=1")
		if output, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("batch read CLI: %v\n%s", err, output)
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
	model.Conf.Sync.Store(conf.NewSync())
	model.Conf.Editor.Store(conf.NewEditor())
	outputFormat, dryRun = "json", false
	sql.InitDatabase(true)
	sql.InitHistoryDatabase(true)
	sql.InitAssetContentDatabase(true)
	defer sql.CloseDatabase()
	defer treenode.CloseDatabase()

	array := func(ids ...string) string {
		data, err := json.Marshal(ids)
		if err != nil {
			t.Fatal(err)
		}
		return string(data)
	}
	run := func(spec toolCommand, stdin string, args ...string) (string, error) {
		t.Helper()
		cmd := spec.command()
		var out bytes.Buffer
		cmd.SetOut(&out)
		cmd.SetErr(&out)
		cmd.SetIn(strings.NewReader(stdin))
		cmd.SetArgs(args)
		err := cmd.Execute()
		return out.String(), err
	}
	read := func(spec toolCommand, stdin string, args ...string) string {
		t.Helper()
		out, err := run(spec, stdin, args...)
		if err != nil || !json.Valid([]byte(out)) {
			t.Fatalf("%s %v: %v %s", spec.use, args, err, out)
		}
		return out
	}

	source, target, other := ast.NewNodeID(), ast.NewNodeID(), ast.NewNodeID()
	box := ast.NewNodeID()
	treenode.UpsertBlockTree(treenode.NewTree(box, "/"+source+".sy", "/Source", "Source"))
	key, item, detached, missing := ast.NewNodeID(), ast.NewNodeID(), ast.NewNodeID(), ast.NewNodeID()
	view := &av.View{ID: ast.NewNodeID(), Name: "Table", LayoutType: av.LayoutTypeTable, Table: av.NewLayoutTable()}
	view.Table.Columns = []*av.ViewTableColumn{{BaseField: &av.BaseField{ID: key}}}
	view.ItemIDs = []string{detached}
	view.PageSize = 1
	view.Filters = []*av.ViewFilter{{Column: key, Operator: av.FilterOperatorIsEmpty}}
	db := &av.AttributeView{ID: ast.NewNodeID(), Spec: av.PlainTextSpec, Views: []*av.View{view},
		KeyValues: []*av.KeyValues{{Key: &av.Key{ID: key, Type: av.KeyTypeBlock, Name: "Name"},
			Values: []*av.Value{
				{ID: ast.NewNodeID(), KeyID: key, BlockID: item, Type: av.KeyTypeBlock, Block: &av.ValueBlock{ID: source, Content: "Source"}},
				{ID: ast.NewNodeID(), KeyID: key, BlockID: detached, Type: av.KeyTypeBlock, IsDetached: true, Block: &av.ValueBlock{Content: "Detached"}},
			}}}}
	if err := av.SaveAttributeView(db); err != nil {
		t.Fatal(err)
	}

	type binding struct{ InputID, Status, BlockID, ItemID string }
	var bindings struct {
		Data struct{ Bindings []binding }
	}
	out := read(databaseBindingsSpec, array(detached, item, missing, item), "--av", db.ID, "--item-ids", "-")
	if err := json.Unmarshal([]byte(out), &bindings); err != nil || !slices.Equal(bindings.Data.Bindings, []binding{
		{InputID: detached, Status: "detached", ItemID: detached},
		{InputID: item, Status: "bound", BlockID: source, ItemID: item},
		{InputID: missing, Status: "unresolved"},
		{InputID: item, Status: "bound", BlockID: source, ItemID: item},
	}) {
		t.Fatalf("bindings: %s %v", out, err)
	}
	out = read(databaseBindingsSpec, "", "--av", db.ID, "--block-ids", array(source))
	if err := json.Unmarshal([]byte(out), &bindings); err != nil || !slices.Equal(bindings.Data.Bindings, []binding{
		{InputID: source, Status: "bound", BlockID: source, ItemID: item},
	}) {
		t.Fatalf("block bindings: %s %v", out, err)
	}

	out = read(databaseRowsSpec, "", "--av", db.ID, "--item-ids", array(item, detached, item, missing),
		"--view", view.ID, "--key-ids", array(key), "--include-columns=false")
	var rows struct {
		Data struct {
			View struct {
				Rows     []struct{ ID string }
				RowCount int
			}
			UnresolvedItemIDs []string
		}
	}
	if err := json.Unmarshal([]byte(out), &rows); err != nil || rows.Data.View.RowCount != 3 ||
		len(rows.Data.View.Rows) != 3 || rows.Data.View.Rows[0].ID != item || rows.Data.View.Rows[1].ID != detached ||
		rows.Data.View.Rows[2].ID != item || !slices.Equal(rows.Data.UnresolvedItemIDs, []string{missing}) ||
		strings.Contains(out, "\"columns\"") {
		t.Fatalf("rows: %s %v", out, err)
	}

	// 普通索引使用独立临时数据库，直接插入两条边以验证 CLI 的方向和分页。
	index, err := gosql.Open("sqlite3_extended", util.DBPath)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = index.Exec("INSERT INTO blocks (id,root_id) VALUES (?,?),(?,?),(?,?)", source, source, target, target, other, other); err != nil {
		index.Close()
		t.Fatal(err)
	}
	if _, err = index.Exec("INSERT INTO refs (block_id,root_id,def_block_id,type) VALUES (?,?,?,?),(?,?,?,?)", source, source, target, "textmark", other, other, target, "textmark"); err != nil {
		index.Close()
		t.Fatal(err)
	}
	if err = index.Close(); err != nil {
		t.Fatal(err)
	}
	var refs struct {
		References []sql.BlockRefEdge
		HasMore    bool
	}
	out = read(refBatchQuerySpec, "", "--ids", array(source), "--direction", "out")
	if err := json.Unmarshal([]byte(out), &refs); err != nil || len(refs.References) != 1 || refs.References[0].TargetBlockID != target || refs.HasMore {
		t.Fatalf("out reference: %s %v", out, err)
	}
	var got []string
	for _, page := range []string{"1", "2"} {
		out = read(refBatchQuerySpec, "", "--ids", array(target), "--direction", "in", "--page", page, "--page-size", "1")
		if err := json.Unmarshal([]byte(out), &refs); err != nil || len(refs.References) != 1 || refs.HasMore != (page == "1") {
			t.Fatalf("reference page %s: %s %v", page, out, err)
		}
		got = append(got, refs.References[0].SourceBlockID)
	}
	want := []string{source, other}
	slices.Sort(want)
	if !slices.Equal(got, want) {
		t.Fatalf("reference pages: %v, want %v", got, want)
	}

	for _, spec := range []toolCommand{databaseBindingsSpec, databaseRowsSpec, refBatchQuerySpec} {
		parent := "database"
		if spec == refBatchQuerySpec {
			parent = "ref"
		}
		cmd, rest, err := rootCmd.Find([]string{parent, spec.use})
		if err != nil || len(rest) != 0 || !cmd.Runnable() {
			t.Fatalf("unregistered %s %s: %v", parent, spec.use, err)
		}
		for _, key := range strings.Fields(spec.required + " " + spec.optional) {
			if cmd.Flags().Lookup(toolFlagName(spec.tool, key)) == nil {
				t.Fatalf("missing flag %s for %s", key, spec.use)
			}
		}
	}
	for _, args := range [][]string{
		{"--av", db.ID},
		{"--av", db.ID, "--item-ids", array(item), "--block-ids", array(source)},
	} {
		if _, err := run(databaseBindingsSpec, "", args...); err == nil {
			t.Fatalf("accepted invalid bindings: %v", args)
		}
	}
	encrypted := "20270101000000-private"
	dir := filepath.Join(util.DataDir, encrypted, ".siyuan")
	if err := os.MkdirAll(dir, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "conf.json"), []byte("{\"encrypted\":true}"), 0600); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		spec  toolCommand
		stdin string
		args  []string
	}{
		{databaseBindingsSpec, array(encrypted), []string{"--av", db.ID, "--block-ids", "-"}},
		{refBatchQuerySpec, array(encrypted), []string{"--ids", "-", "--direction", "in"}},
		{databaseRowsSpec, "", []string{"--av", db.ID, "--item-ids", array(item), "--notebook", encrypted}},
		{refBatchQuerySpec, "", []string{"--ids", array(source), "--direction", "out", "--notebook", encrypted}},
	} {
		if _, err := run(tc.spec, tc.stdin, tc.args...); err == nil || !strings.Contains(err.Error(), "encrypted notebook") {
			t.Fatalf("expected encrypted-scope rejection for %s: %v", tc.spec.use, err)
		}
	}
}
