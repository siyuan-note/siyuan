// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package tools

import (
	"fmt"
	"strings"

	"github.com/siyuan-note/siyuan/kernel/model"
)

var SearchTool = &Tool{
	Name:        "search",
	Description: "Search. Actions: fulltext(query, page=1, pageSize=32, notebook?, path?, type?, subtype?, method?, orderBy?, groupBy?), semantic(query, page=1, pageSize=32, notebook?, path?, type?, subtype?) — semantic needs AI embedding configured; asset(query, page=1, pageSize=32, ext?, method?, orderBy?) — full-text search inside asset file contents (PDF/Word/Excel/txt etc.), returns matched snippets with <mark> tags; getasset(path) — get the full indexed content of one asset file by its path (e.g. 'assets/foo.pdf').",
	InputSchema: ToolSchema{
		Type: "object",
		Properties: map[string]Property{
			"limit":    {Type: "integer", Description: "Optional positive row cap for fulltext method=2, as in sql.query"},
			"action":   {Type: "string", Description: "Operation: fulltext, semantic, asset, or getasset", Enum: []string{"fulltext", "semantic", "asset", "getasset"}},
			"query":    {Type: "string", Description: "Search keywords (required for fulltext/semantic/asset)"},
			"page":     {Type: "number", Description: "Page number (default 1)"},
			"pageSize": {Type: "number", Description: "Results per page (default 32 for fulltext, semantic and asset; values below 1 also use 32)"},
			"notebook": stringListProperty("Array or comma-separated notebook IDs to filter (optional, fulltext/semantic only)"),
			"path":     stringListProperty("Array or comma-separated path prefixes to filter (optional, fulltext/semantic only); for getasset, a single asset file path like 'assets/foo.pdf'"),
			"type":     stringListProperty("Array or comma-separated block types to filter, e.g. 'document,heading,paragraph' (optional, fulltext/semantic only)"),
			"subtype":  stringListProperty("Array or comma-separated block subtypes to filter, e.g. 'h1,list:o,listItem:t' (heading: h1-h6; list/listItem: o=ordered, u=unordered, t=task) (optional, fulltext/semantic only)"),
			"ext":      stringListProperty("Array or comma-separated asset file extensions to filter, e.g. 'pdf,docx,xlsx' (optional, asset only)"),
			"method":   {Type: "number", Description: "Search method: fulltext/asset 0=keyword 1=query-syntax 2=sql 3=regex (default 0). fulltext method=2 delegates query to the sql tool and returns SQL rows, with the same read-only checks and default 100-row limit. Use SQL LIMIT/OFFSET for pagination; page, pageSize, path, type, subtype, orderBy and groupBy are ignored. notebook only selects an encrypted notebook database (exactly one notebook required when encrypted); filter ordinary notebooks in SQL"},
			"orderBy":  {Type: "number", Description: "Sort order — fulltext: 0=type 1=created-asc 2=created-desc 3=updated-asc 4=updated-desc 5=content 6=relevance-asc 7=relevance-desc; asset: 0=relevance-desc 1=relevance-asc 2=updated-asc 3=updated-desc (default 0)"},
			"groupBy":  {Type: "number", Description: "Group by (fulltext only): 0=none 1=document (default 0)"},
		},
		Required: []string{"action"},
	},
	EffectScope: EffectScopeLocal,
	ActionEffects: map[string]ToolEffects{
		"fulltext": {LocalRead: true},
		"semantic": {LocalRead: true, DataEgress: true, ExternalCost: true},
		"asset":    {LocalRead: true},
		"getasset": {LocalRead: true},
	},
	Handler: searchHandler,
}

func init() {
	register(SearchTool)
}

func searchHandler(args map[string]any) (CallToolResult, error) {
	action, _ := args["action"].(string)
	switch action {
	case "fulltext":
		return fulltextSearch(args)
	case "semantic":
		return semanticSearch(args)
	case "asset":
		return assetSearch(args)
	case "getasset":
		return getAssetHandler(args)
	}
	return CallToolResult{
		Content: []ContentItem{{Type: "text", Text: "unknown action '" + action + "', expected one of: [fulltext, semantic, asset, getasset]"}},
		IsError: true,
	}, nil
}

func searchPage(args map[string]any) (page, pageSize int) {
	page, _ = toInt(args["page"])
	pageSize, _ = toInt(args["pageSize"])
	if page < 1 {
		page = 1
	}
	if pageSize < 1 {
		pageSize = 32
	}
	return
}

func fulltextSearch(args map[string]any) (CallToolResult, error) {
	query, _ := args["query"].(string)
	page, pageSize := searchPage(args)

	notebooks := parseStringSlice(args["notebook"])
	paths := parseStringSlice(args["path"])
	types := parseStringSet(args["type"])
	subtypes := parseStringSet(args["subtype"])
	method, err := optionInt(args, "method", 0, 0, 1, 2, 3)
	orderBy, groupBy := 0, 0
	if err == nil && method != 2 {
		// SQL 模式忽略排序和分组
		if orderBy, err = optionInt(args, "orderBy", 0, 0, 1, 2, 3, 4, 5, 6, 7); err == nil {
			groupBy, err = optionInt(args, "groupBy", 0, 0, 1)
		}
	}
	if err != nil {
		return blockToolError(err.Error())
	}

	encryptedNotebook := encryptedSearchNotebook(notebooks)
	if encryptedNotebook != "" {
		if len(notebooks) != 1 {
			return CallToolResult{
				Content: []ContentItem{{Type: "text", Text: "encrypted full-text search must target exactly one notebook"}},
				IsError: true,
			}, nil
		}
		model.HoldBoxReadLock(encryptedNotebook)
		defer model.ReleaseBoxReadLock(encryptedNotebook)
		if !model.IsBoxUnlocked(encryptedNotebook) {
			return CallToolResult{
				Content: []ContentItem{{Type: "text", Text: "encrypted notebook is locked, please unlock it first"}},
				IsError: true,
			}, nil
		}
	}
	if method == 2 {
		// SQL 模式复用通用行查询，笔记本读锁覆盖校验和查询过程。
		input := map[string]any{"stmt": query, "notebook": encryptedNotebook}
		if limit, ok := args["limit"]; ok {
			input["limit"] = limit
		}
		return sqlQuery(input)
	}
	if err := model.CheckSearchQuery(query, method, encryptedNotebook); err != nil {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "invalid search query: " + err.Error()}}, IsError: true}, nil
	}
	blocks, matchedCount, matchedRootCount, pageCount, docMode := model.FullTextSearchBlock(model.BlockSearchOptions{
		Query:    query,
		Boxes:    notebooks,
		Paths:    paths,
		Types:    types,
		SubTypes: subtypes,
		Method:   method,
		OrderBy:  orderBy,
		GroupBy:  groupBy,
		Page:     page,
		PageSize: pageSize,
		BoxID:    encryptedNotebook,
	})
	return searchBlocksResult(blocks, matchedCount, matchedRootCount, pageCount, page, pageSize, docMode, false)
}

func semanticSearch(args map[string]any) (CallToolResult, error) {
	query, _ := args["query"].(string)
	page, pageSize := searchPage(args)

	notebooks := parseStringSlice(args["notebook"])
	if encryptedSearchNotebook(notebooks) != "" {
		return CallToolResult{
			Content: []ContentItem{{Type: "text", Text: "semantic search is not available for encrypted notebooks"}},
			IsError: true,
		}, nil
	}
	paths := parseStringSlice(args["path"])
	types := parseStringSet(args["type"])
	subtypes := parseStringSet(args["subtype"])

	blocks, matchedCount, matchedRootCount, pageCount := model.SemanticSearchBlock(
		query, notebooks, paths, types, subtypes, page, pageSize, nil, nil,
	)

	return searchBlocksResult(blocks, matchedCount, matchedRootCount, pageCount, page, pageSize, false, true)
}

func searchBlockItem(b *model.Block) map[string]any {
	content := b.Markdown
	if content == "" {
		content = b.Content
	}
	return map[string]any{"id": b.ID, "rootID": b.RootID, "box": b.Box, "hPath": b.HPath, "type": b.Type, "content": truncateText(content, 200)}
}

func searchBlocksResult(blocks []*model.Block, matchedCount, matchedRootCount, pageCount, page, pageSize int, docMode, semantic bool) (CallToolResult, error) {
	data := pageData(page, pageSize, matchedCount, pageCount)
	data["matchedBlockCount"], data["matchedRootCount"], data["docMode"] = matchedCount, matchedRootCount, docMode
	items := make([]map[string]any, 0, len(blocks))
	var sb strings.Builder
	if matchedCount == 0 {
		data["blocks"] = items
		msg := "No results found."
		if semantic {
			msg = "No semantic search results. Make sure AI embedding is configured in SiYuan settings."
		}
		return textResult(msg, data), nil
	}
	label := "results"
	if semantic {
		label = "semantic results"
	}
	fmt.Fprintf(&sb, "Found %d %s (page %d/%d):\n\n", matchedCount, label, page, pageCount)
	for _, b := range blocks {
		item := searchBlockItem(b)
		if len(b.Children) > 0 {
			children := make([]map[string]any, 0, len(b.Children))
			for _, child := range b.Children {
				children = append(children, searchBlockItem(child))
			}
			item["children"] = children
		}
		items = append(items, item)
		fmt.Fprintf(&sb, "- [%s] %s\n  %s\n  id: %s\n\n", b.HPath, b.Type, item["content"], b.ID)
	}
	if docMode {
		fmt.Fprintf(&sb, "(grouped by document, %d documents matched)\n", matchedRootCount)
	} else if semantic && matchedRootCount > 0 {
		fmt.Fprintf(&sb, "(%d documents matched)\n", matchedRootCount)
	}
	data["blocks"] = items
	return textResult(sb.String(), data), nil
}

func assetSearch(args map[string]any) (CallToolResult, error) {
	query, _ := args["query"].(string)
	page, pageSize := searchPage(args)

	// ext 入参为逗号分隔的扩展名白名单，底层按 map[string]bool 接收
	extSlice := parseStringSlice(args["ext"])
	types := map[string]bool{}
	for _, e := range extSlice {
		types[e] = true
	}

	method, err := optionInt(args, "method", 0, 0, 1, 2, 3)
	if err != nil {
		return blockToolError(err.Error())
	}
	orderBy, err := optionInt(args, "orderBy", 0, 0, 1, 2, 3)
	if err != nil {
		return blockToolError(err.Error())
	}

	if err := model.CheckAssetContentQuery(query, method); err != nil {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "invalid search query: " + err.Error()}}, IsError: true}, nil
	}
	assetContents, matchedAssetCount, pageCount, err := model.FullTextSearchAssetContent(query, types, method, orderBy, page, pageSize)
	if err != nil {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: err.Error()}}, IsError: true}, nil
	}

	data := pageData(page, pageSize, matchedAssetCount, pageCount)
	data["matchedAssetCount"] = matchedAssetCount
	items := make([]map[string]any, 0, len(assetContents))
	data["assetContents"] = items
	if matchedAssetCount == 0 {
		return textResult("No asset content results found.", data), nil
	}

	var sb strings.Builder
	fmt.Fprintf(&sb, "Found %d asset matches (page %d/%d):\n\n", matchedAssetCount, page, pageCount)
	for _, a := range assetContents {
		content := a.Content
		content = truncateText(content, 200)
		items = append(items, map[string]any{"id": a.ID, "name": a.Name, "path": a.Path, "ext": a.Ext, "hSize": a.HSize, "content": content})
		fmt.Fprintf(&sb, "- [%s] %s\n", a.Ext, a.Name)
		fmt.Fprintf(&sb, "  path: %s\n", a.Path)
		fmt.Fprintf(&sb, "  size: %s\n", a.HSize)
		fmt.Fprintf(&sb, "  content: %s\n", content)
		fmt.Fprintf(&sb, "  id: %s\n\n", a.ID)
	}
	data["assetContents"] = items
	return textResult(sb.String(), data), nil
}

func getAssetHandler(args map[string]any) (CallToolResult, error) {
	path, _ := args["path"].(string)
	if path == "" {
		return CallToolResult{
			Content: []ContentItem{{Type: "text", Text: "missing required parameter 'path' (e.g. 'assets/foo.pdf')"}},
			IsError: true,
		}, nil
	}

	a := model.GetAssetContentByPath(path)
	if a == nil {
		return textResult("No indexed content found for path: "+path+" (the file may not be indexed yet)", map[string]any{"path": path, "found": false}), nil
	}

	var sb strings.Builder
	fmt.Fprintf(&sb, "Asset: %s\n", a.Name)
	fmt.Fprintf(&sb, "Ext: %s\n", a.Ext)
	fmt.Fprintf(&sb, "Path: %s\n", a.Path)
	fmt.Fprintf(&sb, "Size: %s\n", a.HSize)
	fmt.Fprintf(&sb, "ID: %s\n", a.ID)
	sb.WriteString("\nContent:\n")
	sb.WriteString(a.Content)
	return textResult(sb.String(), map[string]any{"id": a.ID, "name": a.Name, "path": a.Path, "ext": a.Ext, "hSize": a.HSize, "content": a.Content}), nil
}

func parseStringSlice(v any) []string {
	var parts []string
	switch value := v.(type) {
	case string:
		parts = strings.Split(value, ",")
	case []string:
		parts = value
	case []any:
		for _, item := range value {
			if str, ok := item.(string); ok {
				parts = append(parts, str)
			}
		}
	}
	var result []string
	for _, p := range parts {
		p = strings.TrimSpace(p)
		if p != "" {
			result = append(result, p)
		}
	}
	if len(result) == 0 {
		return nil
	}
	return result
}

func parseStringSet(v any) map[string]bool {
	slice := parseStringSlice(v)
	if len(slice) == 0 {
		return nil
	}
	m := make(map[string]bool)
	for _, s := range slice {
		m[s] = true
	}
	return m
}

func encryptedSearchNotebook(notebooks []string) string {
	for _, notebook := range notebooks {
		if model.IsEncryptedBox(notebook) {
			return notebook
		}
	}
	return ""
}
