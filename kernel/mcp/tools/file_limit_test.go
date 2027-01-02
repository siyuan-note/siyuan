// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package tools

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestFileQueryLimits(t *testing.T) {
	workspace := setupProbeWorkspace(t)
	for i := range 205 {
		writeProbeFile(t, filepath.Join(workspace, "data", "query", fmt.Sprintf("%03d.txt", i)), "match\n")
	}
	writeProbeFile(t, filepath.Join(workspace, "data", "lines.txt"), strings.Repeat("match\n", 205))
	// 子用例只读取共享夹具，限制查询并发，避免同时遍历大量文件。
	querySlots := make(chan struct{}, 2)
	for _, operation := range []string{"list", "find", "grep", "grep-file"} {
		for _, tc := range []struct {
			name  string
			limit any
			count int
		}{
			{"default", nil, 200},
			{"zero", float64(0), 205},
			{"negative", float64(-1), 205},
			{"one", float64(1), 1},
			{"positive", float64(3), 3},
			{"exact", float64(205), 205},
		} {
			t.Run(operation+"/"+tc.name, func(t *testing.T) {
				t.Parallel()
				querySlots <- struct{}{}
				defer func() { <-querySlots }()
				args := map[string]any{"path": "data/query", "pattern": "match"}
				if tc.limit != nil {
					args["limit"] = tc.limit
				}
				var result CallToolResult
				var err error
				switch operation {
				case "list":
					result, err = fileList(args)
				case "find":
					result, err = fileFind(args)
				case "grep":
					result, err = fileGrep(args)
				case "grep-file":
					args["path"] = "data/lines.txt"
					result, err = fileGrep(args)
				}
				if err != nil || result.IsError {
					t.Fatalf("query failed: %v, %s", err, probeText(result))
				}
				text := probeText(result)
				marker := ".txt"
				if operation == "grep-file" {
					marker = " match"
				}
				if count := strings.Count(text, marker); count != tc.count {
					t.Fatalf("returned %d results, want %d: %s", count, tc.count, text)
				}
				if limited := strings.Contains(text, "output limited to"); limited != (tc.count < 205) {
					t.Fatalf("limited notice = %t for %d of 205 results", limited, tc.count)
				}
				if tc.count == 1 && operation != "list" {
					unit := "line"
					if operation == "find" {
						unit = "file"
					}
					if !strings.HasPrefix(text, "Found more than 1 "+unit+" (") || !strings.Contains(text, "output limited to 1 "+unit+".") {
						t.Fatalf("unexpected single-result notice: %s", text)
					}
				}
			})
		}
	}
}

func TestGrepContextOutOfRange(t *testing.T) {
	workspace := setupProbeWorkspace(t)
	writeProbeFile(t, filepath.Join(workspace, "data", "lines.txt"), "before\nmatch\nafter\n")
	for _, tc := range []struct {
		context float64
		lines   int
	}{{-2, 1}, {-1, 1}, {0, 1}, {1, 3}, {1 << 50, 3}, {1e30, 3}} {
		result, err := fileGrep(map[string]any{"path": "data/lines.txt", "pattern": "match", "context": tc.context})
		if err != nil || result.IsError || strings.Count(probeText(result), "lines.txt:") != tc.lines {
			t.Fatalf("grep with context %v: %v, %s", tc.context, err, probeText(result))
		}
	}
}

func TestGrepUnlimitedContextAndAuthorization(t *testing.T) {
	workspace := setupProbeWorkspace(t)
	writeProbeFile(t, filepath.Join(workspace, "data", "query", "lines.txt"), strings.Repeat("before\nmatch\nafter\n", 100))
	writeProbeFile(t, filepath.Join(workspace, "conf", "conf.json"), `{"secret":"match"}`)
	for _, limit := range []float64{0, -1} {
		result, err := fileGrep(map[string]any{"path": "data/query", "pattern": "match", "context": float64(1), "limit": limit})
		if err != nil || result.IsError || strings.Count(probeText(result), ".txt:") != 300 {
			t.Fatalf("unlimited context query failed: %v, %s", err, probeText(result))
		}
		result, err = fileGrep(map[string]any{"path": "conf", "pattern": "match", "limit": limit})
		if err != nil || result.IsError || strings.Contains(probeText(result), "secret") {
			t.Fatalf("unlimited query exposed protected content: %v, %s", err, probeText(result))
		}
	}
}

func TestFileQueryStartPath(t *testing.T) {
	workspace := setupProbeWorkspace(t)
	hidden := filepath.Join(workspace, "data", "plugins", ".demo")
	writeProbeFile(t, filepath.Join(hidden, "visible.txt"), "match\n")
	writeProbeFile(t, filepath.Join(hidden, ".nested", "skipped.txt"), "match\n")
	writeProbeFile(t, filepath.Join(workspace, "data", ".siyuan", "publishAccess.json"), `{"password":"match"}`)
	if err := os.MkdirAll(filepath.Join(workspace, "data", "empty"), 0755); err != nil {
		t.Fatal(err)
	}
	for name, query := range map[string]func(map[string]any) (CallToolResult, error){"find": fileFind, "grep": fileGrep} {
		for _, tc := range []struct {
			path    string
			count   int
			isError bool
		}{
			{"data/missing", 0, true},
			{"data/empty", 0, false},
			{"data/plugins", 0, false},
			{"data/plugins/.demo", 1, false},
			{"data/plugins/.demo/visible.txt", 1, false},
			{"data/.siyuan", 0, false},
		} {
			result, err := query(map[string]any{"path": tc.path, "pattern": "match"})
			if err != nil || result.IsError != tc.isError {
				t.Fatalf("%s %s: %v, %s", name, tc.path, err, probeText(result))
			}
			text := probeText(result)
			if strings.Count(text, "visible.txt") != tc.count || strings.Contains(text, "skipped.txt") || strings.Contains(text, "publishAccess") {
				t.Errorf("%s %s returned: %s", name, tc.path, text)
			}
		}
	}
}
