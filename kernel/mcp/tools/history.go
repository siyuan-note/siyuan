// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package tools

import (
	"fmt"
	"strings"

	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

var HistoryTool = &Tool{
	Name:        "history",
	Description: "Document history operations. Actions: list(query?, notebook?, op?, type?, page?), search(query, notebook?, op?, type?, page?), get(path), rollback(path), clear(). Use get with a history path from list/search for document history. Use repo.file_get/file_open with repository file IDs for data-snapshot content; history paths and repository file IDs are not interchangeable. rollback restores the entire document from the selected history version, overwriting its current content, not an individual block.",
	EffectScope: EffectScopeLocal,
	ActionEffects: map[string]ToolEffects{
		"list":     {LocalRead: true},
		"search":   {LocalRead: true},
		"get":      {LocalRead: true},
		"rollback": {LocalWrite: true},
		"clear":    {LocalWrite: true},
	},
	InputSchema: ToolSchema{
		Type: "object",
		Properties: map[string]Property{
			"action":   {Type: "string", Description: "Operation", Enum: []string{"list", "search", "get", "rollback", "clear"}},
			"query":    {Type: "string", Description: "Search query (for list, search)"},
			"notebook": {Type: "string", Description: "Notebook ID filter (for list, search)"},
			"op":       {Type: "string", Description: "Operation filter: clean/update/delete/format/sync/replace/outline (for list, search)"},
			"type":     {Type: "number", Description: "Search type: 0=name,1=content,2=asset,3=docID,4=database (default 1)"},
			"page":     {Type: "number", Description: "Page number (default 1)"},
			"path":     {Type: "string", Description: "History path relative to workspace directory (for get, rollback). Obtained from list/search output, e.g. history/2024-03-15-.../docid/..."},
		},
		Required: []string{"action"},
	},
	Handler: historyHandler,
}

func init() {
	register(HistoryTool)
}

func historyHandler(args map[string]any) (CallToolResult, error) {
	action, _ := args["action"].(string)
	if action == "list" || action == "search" {
		if _, err := optionInt(args, "type", 0, 1, 2, 3, 4); err != nil {
			return blockToolError(err.Error())
		}
	}
	switch action {
	case "list":
		return historyList(args)
	case "search":
		return historySearch(args)
	case "get":
		return historyGet(args)
	case "rollback":
		return historyRollback(args)
	case "clear":
		return historyClear(args)
	}
	return CallToolResult{
		Content: []ContentItem{{Type: "text", Text: "unknown action '" + action + "', expected one of: [list, search, get, rollback, clear]"}},
		IsError: true,
	}, nil
}

func historyList(args map[string]any) (CallToolResult, error) {
	query, _ := args["query"].(string)
	notebook, _ := args["notebook"].(string)
	op, _ := args["op"].(string)
	if err := model.CheckHistoryOp(op); err != nil {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: err.Error()}}, IsError: true}, nil
	}
	typ := 1
	if v, ok := args["type"].(float64); ok {
		typ = int(v)
	}
	page := 1
	if v, ok := args["page"].(float64); ok {
		page = int(v)
	}

	results, pageCount, totalCount := model.FullTextSearchHistory(query, notebook, op, typ, page)
	if len(results) == 0 {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "no history found"}}}, nil
	}

	var sb strings.Builder
	fmt.Fprintf(&sb, "History (%d total, page %d/%d):\n\n", totalCount, page, pageCount)
	for _, ts := range results {
		writeHistoryGroup(&sb, ts, query, notebook, op, typ)
	}
	return CallToolResult{Content: []ContentItem{{Type: "text", Text: sb.String()}}}, nil
}

// writeHistoryGroup 输出同一时间的历史条目。一组最多返回一页，条目更多时必须说明，避免把部分结果当成全部。
func writeHistoryGroup(sb *strings.Builder, created, query, box, op string, typ int) {
	items, _, total := model.FullTextSearchHistoryItemsPage(created, query, box, op, typ, 1)
	if total > len(items) {
		fmt.Fprintf(sb, "--- %s (%d items, showing first %d) ---\n", created, total, len(items))
	} else {
		fmt.Fprintf(sb, "--- %s (%d items) ---\n", created, len(items))
	}
	for _, item := range items {
		fmt.Fprintf(sb, "  - [%s] %s (path: %s)\n", item.Op, item.Title, item.Path)
	}
	if total > len(items) {
		sb.WriteString("  ...use a more specific query to find the other items.\n")
	}
}

func historyGet(args map[string]any) (CallToolResult, error) {
	path, _ := args["path"].(string)
	if path == "" {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "path is required"}}, IsError: true}, nil
	}

	_, _, content, _, err := model.GetDocHistoryContent(path, "", false)
	if err != nil {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "get history failed: " + err.Error()}}, IsError: true}, nil
	}
	if content == "" {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "no content"}}, IsError: true}, nil
	}

	return CallToolResult{Content: []ContentItem{{Type: "text", Text: content}}}, nil
}

func historySearch(args map[string]any) (CallToolResult, error) {
	query, _ := args["query"].(string)
	if query == "" {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "query is required"}}, IsError: true}, nil
	}
	box, _ := args["notebook"].(string)
	op, _ := args["op"].(string)
	if err := model.CheckHistoryOp(op); err != nil {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: err.Error()}}, IsError: true}, nil
	}
	typ := 1
	if v, ok := args["type"].(float64); ok {
		typ = int(v)
	}
	page := 1
	if v, ok := args["page"].(float64); ok {
		page = int(v)
	}

	timestamps, pageCount, totalCount := model.FullTextSearchHistory(query, box, op, typ, page)
	if len(timestamps) == 0 {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: fmt.Sprintf("no history found for '%s'", query)}}}, nil
	}

	var sb strings.Builder
	fmt.Fprintf(&sb, "Search '%s' (%d total, page %d/%d):\n\n", query, totalCount, page, pageCount)
	for _, ts := range timestamps {
		writeHistoryGroup(&sb, ts, query, box, op, typ)
	}
	return CallToolResult{Content: []ContentItem{{Type: "text", Text: sb.String()}}}, nil
}

func historyRollback(args map[string]any) (CallToolResult, error) {
	path, _ := args["path"].(string)
	if path == "" {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "path is required"}}, IsError: true}, nil
	}
	if err := model.RollbackDocHistory(path); err != nil {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "rollback failed: " + err.Error()}}, IsError: true}, nil
	}
	docID := util.GetTreeID(path)
	if bt := treenode.GetBlockTree(docID); bt != nil {
		util.PushReloadProtyle(bt.RootID)
	}
	util.PushReloadFiletree()
	return CallToolResult{Content: []ContentItem{{Type: "text", Text: "history rolled back: " + path}}}, nil
}

func historyClear(_ map[string]any) (CallToolResult, error) {
	if err := model.ClearWorkspaceHistory(); err != nil {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "clear history failed: " + err.Error()}}, IsError: true}, nil
	}
	return CallToolResult{Content: []ContentItem{{Type: "text", Text: "all history cleared"}}}, nil
}
