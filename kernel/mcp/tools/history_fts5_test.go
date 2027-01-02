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
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestHistoryReportsLimitedGroups(t *testing.T) {
	const childEnv = "SIYUAN_TEST_MCP_HISTORY_GROUPS"
	if os.Getenv(childEnv) != "1" {
		cmd := exec.Command(os.Args[0], "-test.run=^TestHistoryReportsLimitedGroups$", "-test.v")
		cmd.Env = append(os.Environ(), childEnv+"=1")
		if output, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("history groups subprocess: %v\n%s", err, output)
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
	model.Conf.Editor.Store(conf.NewEditor())
	model.Conf.Search.Store(conf.NewSearch())
	sql.InitDatabase(true)
	sql.InitHistoryDatabase(true)
	sql.InitAssetContentDatabase(true)
	t.Cleanup(sql.CloseDatabase)

	const boxID = "20260101000000-box0001"
	now := time.Now().Unix()
	// 每组条目数覆盖未达上限、恰好达到上限和超过上限。
	groups := map[string]int{}
	histories := []*sql.History{}
	for i, count := range []int{1, 32, 33, 100} {
		created := strconv.FormatInt(now-int64(i), 10)
		groups[created] = count
		for n := range count {
			id := fmt.Sprintf("202601010000%02d-doc%04d", i, n)
			histories = append(histories, &sql.History{ID: id, Type: model.HistoryTypeDoc, Op: model.HistoryOpDelete, Title: "Plan", Path: "2026-01-01-000000-delete/" + boxID + "/" + id + ".sy", Created: created})
		}
	}
	sql.IndexHistoriesQueue(histories)
	sql.FlushHistoryQueue()
	for _, action := range []string{"list", "search"} {
		result, err := historyHandler(map[string]any{"action": action, "query": "Plan"})
		if err != nil || result.IsError {
			t.Fatalf("%s: %+v, %v", action, result, err)
		}
		text := result.Content[0].Text
		for created, count := range groups {
			_, group, _ := strings.Cut(text, "--- "+created+" (")
			group, _, _ = strings.Cut(group, "\n--- ")
			header := fmt.Sprintf("%d items) ---\n", count)
			if count > 32 {
				header = fmt.Sprintf("%d items, showing first 32) ---\n", count)
			}
			if !strings.HasPrefix(group, header) || strings.Count(group, "  - [delete] Plan") != min(count, 32) ||
				strings.Contains(group, "more specific query") != (count > 32) {
				t.Errorf("%s of %d items returned:\n%s", action, count, group)
			}
		}
	}
	// 显式选择资源文件历史时不能退回默认的文档内容搜索。
	for _, action := range []string{"list", "search"} {
		for _, typ := range []any{2, int64(2), float64(2)} {
			result, err := historyHandler(map[string]any{"action": action, "query": "Plan", "type": typ})
			if err != nil || result.IsError || !strings.HasPrefix(result.Content[0].Text, "no history found") {
				t.Errorf("%s type %T: %+v, %v", action, typ, result, err)
			}
		}
	}
	// 每个已有的操作类型都能筛选，不存在的类型必须报错，不能当作没有历史。
	for _, action := range []string{"list", "search"} {
		for _, op := range []string{"", "all", "clean", "update", "delete", "format", "sync", "replace", "outline", "create"} {
			result, err := historyHandler(map[string]any{"action": action, "query": "Plan", "op": op})
			expected := "no history found"
			if op == "" || op == "all" || op == "delete" {
				expected = "(4 total, page 1/1)"
			} else if op == "create" {
				expected = "unknown op 'create', expected one of: [clean, update, delete, format, sync, replace, outline]"
			}
			if err != nil || result.IsError != (op == "create") || !strings.Contains(result.Content[0].Text, expected) {
				t.Errorf("%s with op %q: %+v, %v", action, op, result, err)
			}
		}
	}
}
