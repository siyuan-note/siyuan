// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package cmd

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"regexp"
	"slices"
	"strings"

	"github.com/siyuan-note/siyuan/kernel/mcp/tools"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/spf13/cobra"
)

// 只为明确选择的内置工具生成命令。每个动作单独声明参数范围，参数类型和校验沿用工具定义。
type toolCommand struct {
	tool     *tools.Tool
	action   string
	use      string
	short    string
	required string
	optional string
}

var flagBoundary = regexp.MustCompile("([a-z0-9])([A-Z])")

func toolFlagName(tool *tools.Tool, key string) string {
	if tool == tools.DatabaseTool && key == "id" {
		return "av"
	}
	if tool == tools.WebFetchTool && key == "format" {
		return "content-format"
	}
	key = strings.TrimSuffix(key, "ID")
	return strings.ToLower(flagBoundary.ReplaceAllString(strings.ReplaceAll(key, "_", "-"), "$1-$2"))
}

func (spec toolCommand) addTo(parent *cobra.Command) {
	parent.AddCommand(spec.command())
}

func (spec toolCommand) command() *cobra.Command {
	cmd := &cobra.Command{Use: spec.use, Short: spec.short, Args: cobra.NoArgs}
	if (spec.tool == tools.SQLTool && spec.action == "schema") || (spec.tool == tools.SystemTool && spec.action == "version") {
		cmd.PersistentPreRunE = func(*cobra.Command, []string) error { return nil }
		cmd.PersistentPostRunE = func(*cobra.Command, []string) error { return nil }
	}
	required := strings.Fields(spec.required)
	keys := append(strings.Fields(spec.optional), required...)
	for _, key := range keys {
		prop := spec.tool.InputSchema.Properties[key]
		flag := toolFlagName(spec.tool, key)
		help := prop.Description
		if len(prop.Enum) > 0 {
			help += " (" + strings.Join(prop.Enum, " | ") + ")"
		}
		if slices.Contains(required, key) {
			help += " (required)"
		}
		switch prop.Type {
		case "boolean":
			cmd.Flags().Bool(flag, false, help)
		case "number":
			cmd.Flags().Float64(flag, 0, help)
		case "integer":
			cmd.Flags().Int64(flag, 0, help)
		case "array", "object":
			cmd.Flags().String(flag, "", "JSON "+prop.Type+" (- for stdin). "+help)
		case "string":
			if stdinToolText(key) {
				help += " (- for stdin)"
			}
			cmd.Flags().String(flag, "", help)
		}
		if slices.Contains(required, key) {
			_ = cmd.MarkFlagRequired(flag)
		}
	}
	if spec.tool == tools.FileTool {
		cmd.Args = cobra.ExactArgs(1)
	}
	cmd.RunE = func(cmd *cobra.Command, args []string) error {
		input := map[string]any{}
		if spec.action != "" {
			input["action"] = spec.action
		}
		if spec.tool == tools.FileTool {
			input["path"] = args[0]
		}
		if err := readToolFlags(cmd, spec.tool, input, keys); err != nil {
			return err
		}
		return runToolCommand(cmd, spec.tool, input)
	}
	return cmd
}

func stdinToolText(key string) bool {
	return key == "html" || key == "content" || key == "body" || key == "prompt"
}

func readToolFlags(cmd *cobra.Command, tool *tools.Tool, input map[string]any, keys []string) error {
	usedStdin := false
	for _, key := range keys {
		name := toolFlagName(tool, key)
		if !cmd.Flags().Changed(name) {
			continue
		}
		value := cmd.Flags().Lookup(name).Value.String()
		kind := tool.InputSchema.Properties[key].Type
		if value == "-" && (kind == "array" || kind == "object" || stdinToolText(key)) {
			if usedStdin {
				return errors.New("only one flag can read from stdin")
			}
			usedStdin = true
			data, err := io.ReadAll(cmd.InOrStdin())
			if err != nil {
				return err
			}
			value = string(data)
		}
		if kind == "string" {
			input[key] = value
		} else {
			var decoded any
			if err := json.Unmarshal([]byte(value), &decoded); err != nil {
				return fmt.Errorf("--%s: %w", name, err)
			}
			input[key] = decoded
		}
	}
	return nil
}

func runToolCommand(cmd *cobra.Command, tool *tools.Tool, input map[string]any) error {
	ctx := cmd.Context()
	if ctx == nil {
		ctx = context.Background()
	}
	registered, validator := tools.LookupToolWithValidator(tool.Name)
	if registered != tool || tool.AgentOnly || tool.Source != "native" || tool.Runtime != "kernel" || !tool.IsAvailable() {
		return fmt.Errorf("built-in tool %q is unavailable", tool.Name)
	}
	action, _ := input["action"].(string)
	previewEdit := dryRun && tool == tools.FileTool && action == "edit"
	if previewEdit {
		input["dryRun"] = true
	}
	if err := validator.ValidateInputContext(ctx, input); err != nil {
		return fmt.Errorf("invalid %s arguments: %w", tool.Name, err)
	}
	// 单次 CLI 不解锁加密笔记本。补查由数据库、文档和资源路径间接指定的目标。
	if tool == tools.DatabaseTool && action == "items_add" {
		items, _ := input["items"].([]any)
		for _, row := range items {
			item, _ := row.(map[string]any)
			if blockID, _ := item["blockID"].(string); blockID != "" {
				if err := rejectEncryptedBlockID(blockID); err != nil {
					return err
				}
			}
		}
	}
	// 精确批量读取的块 ID 来自已解析的 JSON 数组，不能按原始标志字符串拆分；行 ID 不属于块 ID。
	var blockIDsKey string
	switch {
	case tool == tools.DatabaseTool && action == "bindings":
		blockIDsKey = "blockIDs"
	case tool == tools.RefTool && action == "batch_query":
		blockIDsKey = "ids"
	}
	if blockIDsKey != "" {
		ids, _ := input[blockIDsKey].([]any)
		for _, id := range ids {
			if blockID, ok := id.(string); ok {
				if err := rejectEncryptedBlockID(strings.TrimSpace(blockID)); err != nil {
					return err
				}
			}
		}
	}
	if tool.BoxLeaseResolver != nil {
		for _, id := range tool.BoxLeaseResolver(input) {
			if model.IsEncryptedBox(id) {
				return fmt.Errorf("CLI does not support encrypted notebook [%s]", id)
			}
		}
	}
	if dryRun && !previewEdit {
		_, err := fmt.Fprintf(cmd.OutOrStdout(), "[dry-run] Would run %s\n", cmd.CommandPath())
		return err
	}
	var result tools.CallToolResult
	var err error
	if tool.ContextHandler != nil {
		result, err = tool.ContextHandler(ctx, input)
	} else {
		result, err = tool.Handler(input)
	}
	if err != nil {
		return err
	}
	if result.IsError {
		return errors.New(toolText(result))
	}
	if effects, ok := tool.EffectsFor(action); ok && effects.LocalWrite && !dryRun {
		queueToolReload(tool, input)
	}
	if err = validator.ValidateOutputContext(ctx, result); err != nil {
		return fmt.Errorf("invalid %s output after execution, do not retry automatically: %w", tool.Name, err)
	}
	return writeToolResult(cmd.OutOrStdout(), result, outputFormat)
}

func queueToolReload(tool *tools.Tool, input map[string]any) {
	id, _ := input["id"].(string)
	switch tool {
	case tools.DatabaseTool:
		if id != "" {
			model.AppendPushReloadAttrViewEntry(id)
		}
		for _, key := range []string{"parentID", "blockID"} {
			if target, ok := input[key].(string); ok {
				if bt := treenode.GetBlockTree(target); bt != nil {
					model.AppendPushReloadProtyleEntry(bt.RootID)
				}
			}
		}
	case tools.AssetTool:
		model.AppendPushReloadProtyleEntry(id)
	default:
		if tool.Name == "flashcard_add_cards" {
			model.AppendPushReloadFiletreeEntry()
		}
	}
}

func toolText(result tools.CallToolResult) string {
	var lines []string
	for _, item := range result.Content {
		lines = append(lines, item.Text)
	}
	return strings.Join(lines, "\n")
}

func writeToolResult(w io.Writer, result tools.CallToolResult, format string) error {
	text := toolText(result)
	// CLI 没有下一轮模型请求，直接输出预览图及其 MIME 类型，避免只返回 attached=true。
	if len(result.ModelAttachments) != 0 {
		image := result.ModelAttachments[0]
		var metadata map[string]any
		if err := json.Unmarshal([]byte(text), &metadata); err != nil || metadata == nil {
			return errors.New("invalid image metadata")
		}
		delete(metadata, "attached")
		metadata["data"] = image.Data
		metadata["mimeType"] = image.MIMEType
		metadata["documentID"] = image.DocumentID
		metadata["path"] = image.Path
		if image.Detail != "" {
			metadata["detail"] = image.Detail
		}
		if image.PDFImage != nil {
			metadata["revision"] = image.PDFImage.Revision
		}
		return json.NewEncoder(w).Encode(metadata)
	}
	if format == "json" {
		if result.HasStructuredContent() {
			return json.NewEncoder(w).Encode(result.StructuredContent)
		}
		if !json.Valid([]byte(text)) {
			return json.NewEncoder(w).Encode(text)
		}
	}
	_, err := fmt.Fprintln(w, text)
	return err
}
