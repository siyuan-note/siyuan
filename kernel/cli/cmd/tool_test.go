// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package cmd

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/siyuan-note/siyuan/kernel/mcp/tools"
	"github.com/siyuan-note/siyuan/kernel/util"
	"github.com/spf13/cobra"
)

// 以注册表为准。已有命令保留原来的拼写，新增动作必须有可执行入口或说明为何依赖应用内上下文。
func TestBuiltinToolCoverage(t *testing.T) {
	aliases := map[string]string{
		"block get_kramdown": "block kramdown", "block get_children": "block children", "block tree_stat": "block stat",
		"document delete": "document remove", "document search_docs": "document search",
		"search fulltext": "search", "search semantic": "search", "search asset": "search", "search getasset": "search",
		"sql query": "sql", "sync perform": "sync", "sync upload": "sync push", "sync download": "sync pull",
		"web_fetch": "web fetch", "web_search": "web search",
	}
	mapped := map[*cobra.Command]bool{}
	checked := 0
	for _, tool := range tools.GetAllTools() {
		if tool.Source != "native" || tool.Runtime != "kernel" || tool.AgentOnly {
			continue
		}
		actions := tool.InputSchema.Properties["action"].Enum
		if len(actions) == 0 {
			actions = []string{""}
		}
		for _, action := range actions {
			if tool == tools.BazaarTool && slices.Contains([]string{"prepare_project", "project_status", "restore_project", "package_local"}, action) {
				// 托管项目要求当前插件开发任务的授权，CLI 无法提供。
				continue
			}
			id := strings.TrimSpace(tool.Name + " " + action)
			path := aliases[id]
			if path == "" {
				switch {
				case strings.HasPrefix(tool.Name, "flashcard_"):
					path = "flashcard " + strings.TrimPrefix(tool.Name, "flashcard_")
				case tool == tools.DatabaseTool || tool == tools.RepoTool:
					action = strings.Replace(action, "sub_items_", "sub-items_", 1)
					path = tool.Name + " " + strings.Replace(action, "_", " ", 1)
				default:
					path = id
				}
				path = strings.ReplaceAll(path, "_", "-")
			}
			cmd, rest, err := rootCmd.Find(strings.Fields(path))
			if err != nil || len(rest) != 0 || !cmd.Runnable() {
				t.Errorf("%s has no CLI command at %q", id, path)
			}
			mapped[cmd] = true
			if strings.HasPrefix(tool.Name, "flashcard_") {
				for key := range tool.InputSchema.Properties {
					if cmd.Flags().Lookup(toolFlagName(tool, key)) == nil {
						t.Errorf("%s missing argument %s", id, key)
					}
				}
			}
			checked++
		}
	}
	// 反向检查 CLI 新增的入口。进程管理、宿主机字体和 Cobra 辅助命令只在本地提供。
	var check func(*cobra.Command)
	check = func(cmd *cobra.Command) {
		path := strings.TrimPrefix(cmd.CommandPath(), rootCmd.Name()+" ")
		switch path {
		case "help", "completion", "serve", "system fonts", "workspace wait-exit":
			return
		}
		if cmd.Runnable() && !mapped[cmd] {
			t.Errorf("no MCP operation for CLI command %q", path)
		}
		for _, child := range cmd.Commands() {
			check(child)
		}
	}
	check(rootCmd)

	t.Logf("checked %d built-in operations", checked)
}

func TestBuiltinToolParameterParity(t *testing.T) {
	for _, tc := range []struct {
		path, flag, tool, action, key string
		value                         any
	}{
		{"block kramdown", "mode", "block", "get_kramdown", "mode", "textmark"},
		{"sql", "limit", "sql", "query", "limit", 2},
		{"asset upload", "file", "asset", "upload", "files", []string{"a,b.pdf", "c.pdf"}},
		{"import md", "hpath", "import", "md", "hPath", "/notes"},
		{"import sy", "path", "import", "sy", "targetPath", "/"},
		{"document remove", "dry-run", "document", "delete", "dryRun", true},
		{"block move", "dry-run", "block", "move", "dryRun", true},
		{"asset clean", "dry-run", "asset", "clean", "dryRun", true},
		{"database clean", "dry-run", "database", "clean", "dryRun", true},
	} {
		cmd, rest, err := rootCmd.Find(strings.Fields(tc.path))
		if err != nil || len(rest) > 0 || cmd.Flag(tc.flag) == nil {
			t.Fatalf("%s missing --%s", tc.path, tc.flag)
		}
		tool, validator := tools.LookupToolWithValidator(tc.tool)
		if _, ok := tool.InputSchema.Properties[tc.key]; !ok {
			t.Fatalf("%s missing %s", tc.tool, tc.key)
		}
		if err = validator.ValidateInput(map[string]any{"action": tc.action, tc.key: tc.value}); err != nil {
			t.Errorf("%s.%s: %v", tc.tool, tc.action, err)
		}
	}
	cmd, _, _ := rootCmd.Find([]string{"search"})
	tool, validator := tools.LookupToolWithValidator("search")
	for _, key := range []string{"notebook", "type", "subtype", "path", "ext"} {
		if cmd.Flag(key) == nil || len(tool.InputSchema.Properties[key].AnyOf) == 0 {
			t.Errorf("missing repeatable search filter %s", key)
		}
		for _, input := range []any{"a,b", []string{"a", "b"}} {
			if err := validator.ValidateInput(map[string]any{"action": "fulltext", key: input}); err != nil {
				t.Errorf("%s: %v", key, err)
			}
		}
	}
}

func TestToolCommandArguments(t *testing.T) {
	spec := toolCommand{tools.DatabaseTool, "sub_items_set", "set", "", "id subItemsEnabled", "viewID"}
	cmd := spec.command()
	if err := cmd.ParseFlags([]string{"--av", "db", "--sub-items-enabled=false"}); err != nil {
		t.Fatal(err)
	}
	input := map[string]any{}
	if err := readToolFlags(cmd, spec.tool, input, []string{"id", "subItemsEnabled", "viewID"}); err != nil {
		t.Fatal(err)
	}
	if input["id"] != "db" || input["subItemsEnabled"] != false || len(input) != 2 {
		t.Fatal(input)
	}
	cmd = toolCommand{tools.DatabaseTool, "view_move", "move", "", "previousID", ""}.command()
	if err := cmd.ParseFlags([]string{"--previous="}); err != nil {
		t.Fatal(err)
	}
	if err := readToolFlags(cmd, spec.tool, input, []string{"previousID"}); err != nil || input["previousID"] != "" {
		t.Fatalf("%v %v", input, err)
	}
}

func TestToolCommandValidationAndDryRun(t *testing.T) {
	old := dryRun
	dryRun = true
	t.Cleanup(func() { dryRun = old })
	for _, tc := range []struct {
		items string
		valid bool
	}{
		{"[", false}, {`[{"detached":"false"}]`, false}, {`[{"detached":true,"content":"one"}]`, true},
	} {
		cmd := toolCommand{tools.DatabaseTool, "items_add", "add", "", "id items", ""}.command()
		var out bytes.Buffer
		cmd.SetIn(strings.NewReader(tc.items))
		cmd.SetOut(&out)
		cmd.SetErr(&out)
		cmd.SetArgs([]string{"--av", "missing", "--items", "-"})
		if err := cmd.Execute(); (err == nil) != tc.valid || tc.valid != strings.Contains(out.String(), "[dry-run]") {
			t.Fatalf("%s: %v %s", tc.items, err, out.String())
		}
	}
	if err := runToolCommand(&cobra.Command{}, tools.AgentLogTool, map[string]any{"action": "stat"}); err == nil {
		t.Fatal("agent-only tool allowed")
	}
}

func TestFileToolEditRevision(t *testing.T) {
	oldWorkspace, oldData, oldDry, oldFormat := util.WorkspaceDir, util.DataDir, dryRun, outputFormat
	util.WorkspaceDir = t.TempDir()
	util.DataDir = filepath.Join(util.WorkspaceDir, "data")
	outputFormat = "json"
	t.Cleanup(func() {
		util.WorkspaceDir, util.DataDir, dryRun, outputFormat = oldWorkspace, oldData, oldDry, oldFormat
	})
	path := filepath.Join(util.WorkspaceDir, "demo.txt")
	if err := os.WriteFile(path, []byte("hello 世界"), 0600); err != nil {
		t.Fatal(err)
	}
	var out bytes.Buffer
	read := &cobra.Command{}
	read.SetOut(&out)
	dryRun = false
	if err := runToolCommand(read, tools.FileTool, map[string]any{"action": "read", "path": "demo.txt", "withMetadata": true}); err != nil {
		t.Fatal(err)
	}
	var metadata struct{ Revision string }
	if err := json.Unmarshal(out.Bytes(), &metadata); err != nil || metadata.Revision == "" {
		t.Fatal(out.String())
	}
	for i, want := range []string{"hello 世界", "hi 世界", "hi 世界"} {
		out.Reset()
		dryRun = i == 0
		cmd := toolCommand{tools.FileTool, "edit", "edit <path>", "", "expectedRevision edits", ""}.command()
		cmd.SetOut(&out)
		cmd.SetErr(&out)
		cmd.SetArgs([]string{"demo.txt", "--expected-revision", metadata.Revision, "--edits", `[{"oldText":"hello","newText":"hi"}]`})
		err := cmd.Execute()
		if (err != nil) != (i == 2) || (i < 2 && !json.Valid(out.Bytes())) {
			t.Fatalf("%d: %v %s", i, err, out.String())
		}
		if data, err := os.ReadFile(path); err != nil || string(data) != want {
			t.Fatalf("%d: %v %s", i, err, data)
		}
	}
}

func TestToolCommandOutput(t *testing.T) {
	result := tools.CallToolResult{Content: []tools.ContentItem{{Type: "text", Text: "ok"}}}
	var out bytes.Buffer
	for _, want := range []string{`"ok"`, "null"} {
		if err := writeToolResult(&out, result, "json"); err != nil || strings.TrimSpace(out.String()) != want {
			t.Fatal(out.String(), err)
		}
		out.Reset()
		result.StructuredContentSet = true
	}
	result.Content[0].Text = `{"attached":true,"page":2}`
	result.ModelAttachments = []tools.ModelAttachment{{Data: []byte("abc"), MIMEType: "image/png"}}
	if err := writeToolResult(&out, result, "json"); err != nil || !strings.Contains(out.String(), `"data":"YWJj"`) || !strings.Contains(out.String(), `"page":2`) || strings.Contains(out.String(), "attached") {
		t.Fatal(out.String(), err)
	}
}

func TestToolEncryptedInputs(t *testing.T) {
	oldWorkspace, oldData := util.WorkspaceDir, util.DataDir
	util.WorkspaceDir = t.TempDir()
	util.DataDir = filepath.Join(util.WorkspaceDir, "data")
	t.Cleanup(func() { util.WorkspaceDir, util.DataDir = oldWorkspace, oldData })
	const box = "20261213000000-crypto1"
	dir := filepath.Join(util.DataDir, box, ".siyuan")
	if err := os.MkdirAll(dir, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "conf.json"), []byte(`{"encrypted":true}`), 0600); err != nil {
		t.Fatal(err)
	}
	for _, input := range []map[string]any{
		{"action": "create", "parentID": box},
		{"action": "items_add", "id": "other", "items": []any{map[string]any{"blockID": box}}},
	} {
		err := runToolCommand(&cobra.Command{}, tools.DatabaseTool, input)
		if err == nil || !strings.Contains(err.Error(), "encrypted notebook") {
			t.Fatalf("%v: %v", input, err)
		}
	}
}
