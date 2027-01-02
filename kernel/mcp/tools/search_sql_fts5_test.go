// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5

package tools

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestSearchSQLQueries(t *testing.T) {
	// 子进程隔离数据库连接和全局路径，所有数据写入临时目录。
	const childEnv = "SIYUAN_TEST_MCP_SEARCH_SQL"
	if os.Getenv(childEnv) != "1" {
		cmd := exec.Command(os.Args[0], "-test.run=^TestSearchSQLQueries$", "-test.v")
		cmd.Env = append(os.Environ(), childEnv+"=1")
		if output, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("search SQL subprocess failed: %v\n%s", err, output)
		}
		return
	}
	util.TempDir = t.TempDir()
	util.DataDir = t.TempDir()
	util.QueueDir = filepath.Join(util.TempDir, "queue")
	util.DBPath = filepath.Join(util.TempDir, "siyuan.db")
	util.BlockTreeDBPath = filepath.Join(util.TempDir, "blocktree.db")
	util.HistoryDBPath = filepath.Join(util.TempDir, "history.db")
	util.AssetContentDBPath = filepath.Join(util.TempDir, "asset_content.db")
	sql.InitDatabase(true)
	sql.InitHistoryDatabase(true)
	sql.InitAssetContentDatabase(true)
	t.Cleanup(sql.CloseDatabase)
	if err := sql.Exec("INSERT INTO blocks (id, type, hpath) VALUES ('row-1', 'p', '/中文ABC'), ('row-2', 'h', '/Other'), ('row-3', 'd', '/Third')"); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name, stmt, want string
		isError          bool
	}{
		{"projection", "SELECT id, type FROM blocks ORDER BY id LIMIT 3", "| row-1 | p |", false},
		{"line comments", "-- first comment\nWITH selected AS (SELECT * FROM blocks)\nSELECT * FROM selected -- preserve newline\nWHERE id='row-1'", "row-1", false},
		{"all columns", "SELECT * FROM blocks LIMIT 3", "row-1", false},
		{"aggregate", "SELECT count(*) AS total FROM blocks", "| 3 |", false},
		{"literal", "SELECT id FROM blocks WHERE hpath = '/中文ABC'", "| row-1 |", false},
		{"offset", "SELECT id FROM blocks ORDER BY id LIMIT 1 OFFSET 1", "| row-2 |", false},
		{"default limit", "WITH RECURSIVE numbers(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM numbers WHERE n<101) SELECT n FROM numbers", "Query results (100 rows;", false},
		{"empty", "SELECT id FROM blocks WHERE 0", "no results", false},
		{"unknown column", "SELECT missing FROM blocks", "query failed: no such column: missing", true},
		{"unknown table", "SELECT * FROM missing", "query failed: no such table: missing", true},
		{"syntax error", "SELECT id FROM blocks WHERE", "query failed: incomplete input", true},
		{"write", "DELETE FROM blocks", "readonly SQL required:", true},
		{"multiple", "SELECT id FROM blocks; DELETE FROM blocks", "invalid SQL:", true},
		{"missing", "", "stmt is required", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			args := map[string]any{"action": "fulltext", "method": float64(2), "query": tc.stmt,
				"page": float64(9), "pageSize": float64(1), "type": "heading", "path": "/ignored", "groupBy": float64(1)}
			got, err := searchHandler(args)
			if err != nil {
				t.Fatal(err)
			}
			want, err := sqlHandler(map[string]any{"action": "query", "stmt": tc.stmt})
			if err != nil || !reflect.DeepEqual(got, want) {
				t.Fatalf("search and SQL differ: search=%+v SQL=%+v err=%v", got, want, err)
			}
			if got.IsError != tc.isError || len(got.Content) != 1 || !strings.Contains(got.Content[0].Text, tc.want) {
				t.Fatalf("unexpected result: %+v", got)
			}
		})
	}
	for _, stmt := range []string{"SELECT id FROM blocks LIMIT 2", "SELECT id FROM blocks LIMIT 3"} {
		result, err := searchHandler(map[string]any{"action": "fulltext", "method": float64(2), "query": stmt, "limit": float64(2)})
		if err != nil || result.IsError {
			t.Fatalf("limited query: %+v %v", result, err)
		}
		data := result.StructuredContent.(map[string]any)
		if data["rowCount"] != 2 || data["limit"] != 2 || data["truncated"] != strings.HasSuffix(stmt, "3") || data["possiblyTruncated"] != data["truncated"] {
			t.Fatalf("unexpected truncation for %s: %+v", stmt, data)
		}
	}

	const blockID = "20261010120000-sqltest"
	if err := sql.Exec("INSERT INTO blocks VALUES ('" + blockID + "', '', '" + blockID + "', '', '', '', '', '', '', '', '', 'inline|text', '', '', 11, 'p', '', '', 0, '', '')"); err != nil {
		t.Fatal(err)
	}
	result, err := sqlHandler(map[string]any{"action": "query", "stmt": "SELECT id, content FROM blocks WHERE id='" + blockID + "'"})
	if err != nil || result.IsError || !result.HasStructuredContent() ||
		!strings.Contains(result.Content[0].Text, "siyuan://blocks/"+blockID) {
		t.Fatalf("SQL block links: %+v, %v", result, err)
	}
	output := result.StructuredContent.(map[string]any)
	if output["rowCount"] != 1 || output["rows"].([]map[string]any)[0]["content"] != "inline|text" {
		t.Fatalf("SQL structured rows: %+v", output)
	}
	t.Run("exact block references", checkRefBatchQuery)
	const boxID = "20260915000000-mcpsql1"
	boxDir := filepath.Join(util.DataDir, boxID, ".siyuan")
	if err := os.MkdirAll(boxDir, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(boxDir, "conf.json"), []byte(`{"encrypted":true}`), 0644); err != nil {
		t.Fatal(err)
	}
	for _, notebooks := range []string{boxID, boxID + ",20260915000000-normal1"} {
		got, err := searchHandler(map[string]any{"action": "fulltext", "method": float64(2), "query": "SELECT id FROM blocks", "notebook": notebooks})
		if err != nil || !got.IsError || len(got.Content) != 1 || !strings.Contains(got.Content[0].Text, "encrypted") {
			t.Fatalf("encrypted search was not rejected: %+v, %v", got, err)
		}
	}
}

func checkRefBatchQuery(t *testing.T) {
	const a, b, c = "20261201000000-source1", "20261201000000-source2", "20261201000000-source3"
	const x, y, root = "20261201000000-target1", "20261201000000-target2", "20261201000000-root001"
	for _, id := range []string{a, b, c, x, y} {
		if err := sql.Exec("INSERT INTO blocks (id,root_id,parent_id,content) VALUES (?,?,?,?)", id, root, x, "private text"); err != nil {
			t.Fatal(err)
		}
	}
	for _, edge := range [][2]string{{b, x}, {a, x}, {a, x}, {c, y}, {a, y}, {a, "20261201000000-missing"}, {"20261201000000-missing", x}} {
		if err := sql.Exec("INSERT INTO refs (block_id,root_id,def_block_id,type,content) VALUES (?,?,?,?,?)", edge[0], root, edge[1], "textmark", "private text"); err != nil {
			t.Fatal(err)
		}
	}
	validator, err := CompileToolValidator(RefTool)
	if err != nil {
		t.Fatal(err)
	}
	if effect, ok := RefTool.EffectsFor("batch_query"); !ok || effect != (ToolEffects{LocalRead: true}) {
		t.Fatal(effect)
	}
	check := func(direction string, ids []any, page, size int, more bool, want ...[2]string) {
		t.Helper()
		args := map[string]any{"action": "batch_query", "ids": ids, "direction": direction, "page": float64(page), "pageSize": float64(size)}
		if err := validator.ValidateInput(args); err != nil {
			t.Fatal(err)
		}
		result, err := refHandler(args)
		if err != nil || result.IsError {
			t.Fatalf("%+v %v", result, err)
		}
		raw, err := json.Marshal(result.StructuredContent)
		var out struct {
			Source, Direction string
			Page, PageSize    int
			HasMore           bool
			References        []sql.BlockRefEdge
		}
		if err != nil || string(raw) != result.Content[0].Text || strings.Contains(string(raw), "private text") || json.Unmarshal(raw, &out) != nil ||
			out.Source != "refs" || out.Direction != direction || out.Page != page || out.PageSize != size || out.HasMore != more || out.References == nil || len(out.References) != len(want) {
			t.Fatalf("unexpected page: %s", raw)
		}
		for i, pair := range want {
			if out.References[i] != (sql.BlockRefEdge{SourceBlockID: pair[0], SourceRootID: root, TargetBlockID: pair[1], Type: "textmark"}) {
				t.Fatalf("unexpected edge: %s", raw)
			}
		}
	}
	check("in", []any{x, x}, 1, 1, true, [2]string{a, x})
	check("in", []any{x}, 2, 1, false, [2]string{b, x})
	check("in", []any{x}, 3, 1, false)
	check("in", []any{y, x}, 1, 100, false, [2]string{a, x}, [2]string{a, y}, [2]string{b, x}, [2]string{c, y})
	check("out", []any{c, a}, 1, 100, false, [2]string{a, x}, [2]string{a, y}, [2]string{c, y})
	for _, args := range []map[string]any{
		{"action": "backlinks"}, {"action": "mentions"}, {"action": "refresh"},
		{"action": "batch_query", "ids": []any{x}}, {"action": "batch_query", "direction": "in"},
		{"action": "batch_query", "ids": []any{x}, "direction": "out", "page": 1.5},
		{"action": "batch_query", "ids": []any{x}, "direction": "in", "pageSize": 101},
	} {
		if got, err := refHandler(args); err != nil || !got.IsError {
			t.Fatalf("accepted %+v", args)
		}
	}
}
