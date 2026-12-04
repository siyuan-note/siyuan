// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5

package model

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"sync/atomic"
	"testing"

	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestEmbeddingSpaceSearch(t *testing.T) {
	const childEnv = "SIYUAN_TEST_EMBEDDING_SPACE"
	if os.Getenv(childEnv) == "" {
		cmd := exec.Command(os.Args[0], "-test.run=^TestEmbeddingSpaceSearch$", "-test.timeout=60s", "-test.v")
		cmd.Env = append(os.Environ(), childEnv+"=1")
		if output, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("%v\n%s", err, output)
		}
		return
	}
	setupFileOperationTest(t)
	Conf.FileTree.Load().BoxDocEnabled = true
	Conf.Search.Store(conf.NewSearch())
	Conf.AI.Store(conf.NewAI())
	Conf.AI.Load().Embedding = &conf.Embedding{Enabled: true, APIKey: "test", Name: "model", Dimensions: 2}
	util.TempDir = t.TempDir()
	util.QueueDir = filepath.Join(util.TempDir, "queue")
	util.DBPath = filepath.Join(util.TempDir, "siyuan.db")
	util.HistoryDBPath = filepath.Join(util.TempDir, "history.db")
	util.AssetContentDBPath = filepath.Join(util.TempDir, "asset_content.db")
	sql.InitDatabase(true)
	sql.InitHistoryDatabase(true)
	if err := sql.InitAssetContentDatabase(true); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(sql.CloseDatabase)
	embeddingTableOk = true
	var calls atomic.Int32
	var switchConfig atomic.Bool
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if switchConfig.Load() {
			Conf.AI.Load().Embedding.Name = "changed-during-query"
		}
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"data":[{"embedding":[1,0],"index":0}],"model":"model"}`)
	}))
	defer server.Close()
	Conf.AI.Load().Embedding.BaseURL = server.URL
	space := embeddingSpaceID(server.URL, "model", 2)
	exec := func(q string, args ...any) {
		t.Helper()
		if err := sql.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	for i, item := range []struct {
		space  string
		vector []float32
	}{
		{space, []float32{1, 0}},
		{embeddingSpaceID(server.URL, "other", 2), []float32{1, 0}},
		{embeddingSpaceID(server.URL+"/other", "model", 2), []float32{1, 0}},
		{embeddingSpaceID(server.URL, "model", 3), []float32{1, 0}},
		{"", []float32{1, 0}},
		{space, []float32{1, 0, 0}},
	} {
		id := fmt.Sprintf("2026102710000%d-test%03d", i, i)
		exec("INSERT INTO blocks VALUES (?, '', ?, '', 'box', '/doc.sy', '/Doc', '', '', '', '', 'search content', '', 'search content', 14, 'p', '', '', 0, '1', '1')", id, id)
		exec("INSERT INTO block_embeddings (id, root_id, box, path, embedding, model, space) VALUES (?, ?, 'box', '/doc.sy', ?, 'model', ?)", id, id, encodeVector(item.vector), item.space)
	}
	for _, boxes := range [][]string{nil, {"box"}} {
		blocks, count, _, _ := SemanticSearchBlock("query", boxes, nil, nil, nil, 1, 20, nil, nil)
		if count != 1 || len(blocks) != 1 || blocks[0].ID != "20261027100000-test000" {
			t.Fatalf("boxes=%v: count=%d, blocks=%+v", boxes, count, blocks)
		}
	}
	for _, change := range []string{"model", "endpoint", "dimensions"} {
		cfg := Conf.AI.Load().Embedding
		cfg.Name, cfg.BaseURL, cfg.Dimensions = "model", server.URL, 2
		switch change {
		case "model":
			cfg.Name = "new"
		case "endpoint":
			cfg.BaseURL += "/new"
		case "dimensions":
			cfg.Dimensions = 4
		}
		_, count, _, _ := SemanticSearchBlock("query", nil, nil, nil, nil, 1, 20, nil, nil)
		if count != 0 {
			t.Fatalf("%s mixed old vectors: %d", change, count)
		}
	}
	Conf.AI.Load().Embedding.Name, Conf.AI.Load().Embedding.BaseURL, Conf.AI.Load().Embedding.Dimensions = "model", server.URL, 2
	switchConfig.Store(true)
	_, count, _, _ := SemanticSearchBlock("query", nil, nil, nil, nil, 1, 20, nil, nil)
	if count != 0 || calls.Load() != 6 {
		t.Fatalf("inflight config change: count=%d, calls=%d", count, calls.Load())
	}
	rows, err := sql.QueryNoLimit("SELECT COUNT(*) AS c FROM block_embeddings")
	if err != nil || rows[0]["c"].(int64) != 6 {
		t.Fatalf("old index changed: %v, %v", rows, err)
	}

	// 搜索必须在同一向量空间内跨批次保留得分最高的块。
	switchConfig.Store(false)
	Conf.AI.Load().Embedding.Name = "model"
	const first = "20261027100000-test000"
	const heading = "20261027100006-test006"
	const last = "20261027100007-test007"
	exec("UPDATE block_embeddings SET embedding = ? WHERE id = ?", encodeVector([]float32{1, 1}), first)
	exec("WITH RECURSIVE nums(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM nums WHERE i < ?) INSERT INTO block_embeddings (id, root_id, box, path, embedding, model, space) SELECT printf('20261027110000-%07d', i), 'doc', 'box', '/doc.sy', ?, 'model', ? FROM nums", embeddingSearchPageSize, encodeVector([]float32{0, 1}), space)
	exec("INSERT INTO blocks SELECT id, '', 'doc', '', 'box', '/doc.sy', '/Doc', '', '', '', '', 'search content', '', 'search content', 14, 'p', '', '', 0, '1', '1' FROM block_embeddings WHERE root_id = 'doc'")
	for _, candidate := range []struct {
		id     string
		box    string
		typ    string
		vector []float32
	}{
		{heading, "box", "h", []float32{1, 2}},
		{last, "other-box", "p", []float32{1, 0}},
	} {
		exec("INSERT INTO blocks VALUES (?, '', ?, '', ?, '/doc.sy', '/Doc', '', '', '', '', 'search content', '', 'search content', 14, ?, '', '', 0, '1', '1')", candidate.id, candidate.id, candidate.box, candidate.typ)
		exec("INSERT INTO block_embeddings (id, root_id, box, path, embedding, model, space) VALUES (?, ?, ?, '/doc.sy', ?, 'model', ?)", candidate.id, candidate.id, candidate.box, encodeVector(candidate.vector), space)
	}
	for _, check := range []struct {
		boxes []string
		types map[string]bool
		page  int
		want  string
	}{
		{nil, nil, 1, last},
		{nil, nil, 2, first},
		{[]string{"box"}, nil, 1, first},
		{[]string{"box"}, nil, 2, heading},
		{nil, map[string]bool{"paragraph": true}, 1, last},
		{nil, map[string]bool{"heading": true}, 1, heading},
	} {
		blocks, _, _, _ := SemanticSearchBlock("query", check.boxes, nil, check.types, nil, check.page, 1, nil, nil)
		if len(blocks) != 1 || blocks[0].ID != check.want {
			t.Fatalf("boxes=%v types=%v page=%d: got %v, want %s", check.boxes, check.types, check.page, blocks, check.want)
		}
	}

	const database = "20261027100008-test008"
	exec("INSERT INTO blocks VALUES (?, '', ?, '', 'box', '/doc.sy', '/Doc', '', '', '', '', 'database cell text', '', '', 18, 'av', '', '', 0, '1', '1')", database, database)
	exec("INSERT INTO block_embeddings (id, root_id, box, path, embedding, model, space) VALUES (?, ?, 'box', '/doc.sy', ?, 'model', ?)", database, database, encodeVector([]float32{1, 0}), space)
	blocks, _, _, _ := SemanticSearchBlockForPublish("query", []string{"box"}, nil, nil, nil, 1, 1, nil, nil)
	if len(blocks) != 1 || blocks[0].ID != first {
		t.Fatalf("reader search lost the visible match: %+v", blocks)
	}
	types := map[string]bool{"databaseBlock": true}
	blocks, count, roots, pages := SemanticSearchBlockForPublish("query", nil, nil, types, nil, 1, 20, nil, nil)
	if len(blocks) != 0 || count != 0 || roots != 0 || pages != 0 {
		t.Fatalf("reader search returned database index data: %+v, %d/%d/%d", blocks, count, roots, pages)
	}
	blocks, count, _, _ = SemanticSearchBlock("query", nil, nil, types, nil, 1, 20, nil, nil)
	if len(blocks) != 1 || blocks[0].ID != database || count != 1 {
		t.Fatalf("administrator search lost the database match: %+v, %d", blocks, count)
	}
}
