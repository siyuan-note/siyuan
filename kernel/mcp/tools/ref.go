// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package tools

import (
	"encoding/json"
	"fmt"
	"math"
	"strings"

	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/sql"
)

var RefTool = &Tool{
	Name:        "ref",
	Description: "Reference/backlink operations. Actions: backlinks(id, keyword?, sort?), mentions(id, keyword?, sort?), refresh(id), batch_query(ids, direction, page=1, pageSize=100, notebook?). batch_query reads exact block edges from the refs index without descendants or text. Returns references (sourceBlockID, sourceRootID, targetBlockID, type) sorted by source, target, type and root, with hasMore. Repeated references from one block to the same target are indexed once.",
	EffectScope: EffectScopeLocal,
	ActionEffects: map[string]ToolEffects{
		"batch_query": {LocalRead: true},
		"backlinks":   {LocalRead: true},
		"mentions":    {LocalRead: true},
		"refresh":     {LocalWrite: true},
	},
	InputSchema: ToolSchema{
		Type: "object",
		Properties: map[string]Property{
			"action":    {Type: "string", Description: "Operation", Enum: []string{"backlinks", "mentions", "refresh", "batch_query"}},
			"id":        {Type: "string", Description: "Block ID required for backlinks, mentions and refresh"},
			"ids":       {Type: "array", Items: &Property{Type: "string"}, Description: "1-100 exact block IDs for batch_query"},
			"direction": {Type: "string", Enum: []string{"in", "out"}, Description: "Required for batch_query. in matches target IDs, out matches source IDs"},
			"page":      {Type: "integer", Description: "Page number for batch_query, starting at 1"},
			"pageSize":  {Type: "integer", Description: "References per page, 1-100 (default 100)"},
			"notebook":  {Type: "string", Description: "For batch_query, pass the unlocked encrypted notebook ID to select its index. Omit for the normal index."},
			"keyword":   {Type: "string", Description: "Filter by keyword"},
			"sort":      {Type: "number", Description: "Document sort for backlinks and mentions: 0=name-asc (default) 1=name-desc 2=updated-asc 3=updated-desc 4=alphanum-asc 5=alphanum-desc 9=created-asc 10=created-desc. Backlinks only: 7=ref-count-asc 8=ref-count-desc."},
		},
		Required: []string{"action"},
	},
	Handler: refHandler,
}

func init() {
	register(RefTool)
}

func refHandler(args map[string]any) (CallToolResult, error) {
	action, _ := args["action"].(string)
	if action != "batch_query" {
		if id, _ := args["id"].(string); id == "" {
			return blockToolError("id is required")
		}
	}
	switch action {
	case "batch_query":
		return refBatchQuery(args)
	case "backlinks":
		return refBacklinks(args)
	case "mentions":
		return refMentions(args)
	case "refresh":
		return refRefresh(args)
	}
	return CallToolResult{
		Content: []ContentItem{{Type: "text", Text: "unknown action '" + action + "', expected one of: [backlinks, mentions, refresh, batch_query]"}},
		IsError: true,
	}, nil
}

func refBatchQuery(args map[string]any) (CallToolResult, error) {
	ids, err := readBatchIDs(args, "ids")
	if err != nil {
		return blockToolError(err.Error())
	}
	direction, _ := args["direction"].(string)
	if direction != "in" && direction != "out" {
		return blockToolError("direction must be in or out")
	}
	page, err := positiveInt(args, "page", 1)
	if err != nil {
		return blockToolError(err.Error())
	}
	pageSize, err := positiveInt(args, "pageSize", 100)
	if err != nil || pageSize > 100 {
		return blockToolError("pageSize must be between 1 and 100")
	}
	if page-1 > math.MaxInt/pageSize {
		return blockToolError("page is too large")
	}
	boxID, release, err := beginBlockToolScope(args, false)
	if err != nil {
		return blockToolError(err.Error())
	}
	defer release()
	refs, err := sql.QueryBlockRefEdges(boxID, ids, direction == "out", (page-1)*pageSize, pageSize+1)
	if err != nil {
		return blockToolError("reference index unavailable")
	}
	hasMore := len(refs) > pageSize
	if hasMore {
		refs = refs[:pageSize]
	}
	data := map[string]any{"source": "refs", "direction": direction, "references": refs, "page": page, "pageSize": pageSize, "hasMore": hasMore}
	raw, err := json.Marshal(data)
	if err != nil {
		return CallToolResult{}, err
	}
	return textResult(string(raw), data), nil
}

func refBacklinks(args map[string]any) (CallToolResult, error) {
	id, _ := args["id"].(string)
	model.FlushTxQueue()
	if _, err := loadExistingToolBlock(id); err != nil {
		return blockToolError(err.Error())
	}
	keyword, _ := args["keyword"].(string)
	sortMode, err := optionInt(args, "sort", 0, 0, 1, 2, 3, 4, 5, 7, 8, 9, 10)
	if err != nil {
		return blockToolError(err.Error())
	}

	_, backlinks, _, _, _ := model.GetBacklink2(id, keyword, "", sortMode, 0, model.Conf.Editor.Load().BacklinkContainChildren)
	if len(backlinks) == 0 {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "no backlinks found"}}}, nil
	}

	var sb strings.Builder
	fmt.Fprintf(&sb, "Backlinks (%d):\n\n", len(backlinks))
	for _, p := range backlinks {
		fmt.Fprintf(&sb, "- [%s] %s (id: %s)\n", p.NodeType, p.HPath, p.ID)
	}
	return CallToolResult{Content: []ContentItem{{Type: "text", Text: sb.String()}}}, nil
}

func refMentions(args map[string]any) (CallToolResult, error) {
	id, _ := args["id"].(string)
	model.FlushTxQueue()
	if _, err := loadExistingToolBlock(id); err != nil {
		return blockToolError(err.Error())
	}
	keyword, _ := args["keyword"].(string)
	sortMode, err := optionInt(args, "sort", 0, 0, 1, 2, 3, 4, 5, 9, 10)
	if err != nil {
		return blockToolError(err.Error())
	}

	_, _, mentions, _, _ := model.GetBacklink2(id, "", keyword, 0, sortMode, model.Conf.Editor.Load().BacklinkContainChildren)
	if len(mentions) == 0 {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "no mentions found"}}}, nil
	}

	var sb strings.Builder
	fmt.Fprintf(&sb, "Mentions (%d):\n\n", len(mentions))
	for _, p := range mentions {
		fmt.Fprintf(&sb, "- [%s] %s (id: %s)\n", p.NodeType, p.HPath, p.ID)
	}
	return CallToolResult{Content: []ContentItem{{Type: "text", Text: sb.String()}}}, nil
}

func refRefresh(args map[string]any) (CallToolResult, error) {
	id, _ := args["id"].(string)
	if id == "" {
		return blockToolError("id is required")
	}
	model.FlushTxQueue()
	if _, err := loadExistingToolBlock(id); err != nil {
		return blockToolError(err.Error())
	}
	model.RefreshBacklink(id)
	return CallToolResult{Content: []ContentItem{{Type: "text", Text: "backlink refreshed for: " + id}}}, nil
}
