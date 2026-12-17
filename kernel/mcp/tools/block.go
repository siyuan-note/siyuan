// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package tools

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

var BlockTool = &Tool{
	Name: "block",
	Description: `Block operations, including native Tabs (NodeTabs/NodeTabItem) and Mindmap (NodeMindmap/NodeMindmapItem).
Actions: get(id), get_kramdown(id, mode?), get_children(id), tree_stat(id, by document), dom(id), insert(data, dataType, parentID?, nextID?, previousID?), append(data, dataType, parentID) / prepend(...) add a NEW child and return its ID — use after block.update when both modifying and adding, update(id, data, dataType, lockType?) replaces ONE block only (no append), delete(id, dryRun?), move(id, parentID, previousID?, dryRun?), breadcrumb(id), batch_get(ids) / batch_kramdown(ids, mode?) where ids is comma-separated.

Use document for document lifecycle and metadata, sql.query for structured discovery or statistics, and export for export-formatted output. Pass the owning notebook for encrypted content; alternative tools are not a way to bypass scope checks or authorization.

Reading content:
- Read referenced or bare block IDs with get/get_kramdown before answering about their content; anchor text is only a preview. get returns at most 5120 characters per Content/Markdown field, with ... on truncation; a document root returns its title, not its body. Use get_kramdown for complete block or document-body Markdown.
- get_children lists block IDs with previews truncated to 200 characters and followed by ... when truncated. Read the relevant IDs with get/get_kramdown before quoting or reasoning from their content; traverse nested containers when the whole document is needed.
- batch_get returns only metadata (name, rootID, refCount), not block content. Use batch_kramdown for multiple content reads and inspect each result for missing blocks.
- Before update, read the current ordinary block with get_kramdown, or use dom for native structured containers. data is the complete replacement, not a delta; preserve content, IDs and metadata outside the requested edit. lockType protects the block type, not its content.

Block placement:
- Headings (h1-h6) are leaf blocks; content shown below a heading is its following siblings, not its children. To place a block below a heading, use the heading ID (or the last block currently below it) as previousID, never as parentID.
- A list-item must have a NodeList parent and cannot directly contain another list-item. To nest lists, create a NodeList inside the outer list-item, then add list-items to the inner list.

Native SQL query embeds (NodeBlockQueryEmbed):
- Create a dynamic single-line {{SQL}} block using insert/append/prepend with dataType=markdown; see the data syntax and sql.schema for examples and how query, search and embeds differ.
- Read a single-line embed's stored query and IAL with get_kramdown(id), edit only the SQL inside {{...}}, then update the same ID with dataType=markdown and lockType=true. Preserve the returned IAL and embed display settings; never replace the embed with static results or delete/recreate it.
- Markdown embeds require one physical line. For multiline SQL or -- comments, use dom(id), edit only the HTML-escaped data-content attribute, and update with dataType=dom and lockType=true while retaining the ID and all other attributes. See sql.schema for newline encoding and reuse.

Native container structure and operations:
- These are native, editable blocks; do not substitute HTML widgets, Mermaid diagrams, or plugins unless requested.
- Tabs: NodeTabs contains only NodeTabItem; each item contains at least one body block and may contain nested tabs. Use an empty paragraph for an empty body. Use attr.set for tabs-position (top/left) and tabs-active-id (an existing direct item ID).
- Mindmap: NodeMindmap contains only NodeMindmapItem. Each item contains content blocks and may contain a nested NodeMindmap for child branches; never put a plain NodeList, NodeListItem, or a bare NodeMindmapItem directly inside an item. A mindmap code fence creates an ordinary code block, not a native mindmap.
- To add tabs or sibling mindmap items, pass a group containing only the new items to insert/append/prepend. When the target container is of the same type, only the group's direct items are inserted and the target container's attributes are preserved. To add a child mindmap branch, insert a NodeMindmap under a NodeMindmapItem.
- Use move/delete on existing item IDs for reordering/removal, and edit body blocks individually.

Structural reads and updates:
- get/get_kramdown/batch_kramdown return Markdown for reading, which flattens tabs and renders mindmaps as lists; use dom before editing these containers. Never rebuild these containers from their reading Markdown.
- Preserve all existing data-node-id values and attributes, including active tabs and mindmap metadata. Update with dataType=dom and lockType=true unless the user explicitly requests a type conversion.`,
	EffectScope: EffectScopeLocal,
	ActionEffects: map[string]ToolEffects{
		"get":            {LocalRead: true},
		"get_kramdown":   {LocalRead: true},
		"get_children":   {LocalRead: true},
		"tree_stat":      {LocalRead: true},
		"dom":            {LocalRead: true},
		"breadcrumb":     {LocalRead: true},
		"batch_get":      {LocalRead: true},
		"batch_kramdown": {LocalRead: true},
		"insert":         {LocalWrite: true},
		"append":         {LocalWrite: true},
		"prepend":        {LocalWrite: true},
		"update":         {LocalWrite: true},
		"delete":         {LocalWrite: true},
		"move":           {LocalWrite: true},
	},
	InputSchema: ToolSchema{
		Type: "object",
		Properties: map[string]Property{
			"dryRun":   {Type: "boolean", Description: "Preview delete or move without writing. Normal permissions still apply."},
			"mode":     {Type: "string", Enum: []string{"md", "textmark"}, Description: "Kramdown mode for get_kramdown and batch_kramdown (default md)"},
			"action":   {Type: "string", Description: "Operation", Enum: []string{"get", "get_kramdown", "get_children", "tree_stat", "dom", "insert", "append", "prepend", "update", "delete", "move", "breadcrumb", "batch_get", "batch_kramdown"}},
			"notebook": {Type: "string", Description: "Notebook ID that owns the target blocks; required for encrypted notebooks"},
			"id":       {Type: "string", Description: "Block ID"},
			"ids":      {Type: "string", Description: "Comma-separated block IDs (for batch_get, batch_kramdown)"},
			"data": {Type: "string", Description: `Content in markdown or block DOM. For update, provide the complete replacement after reading current content with get_kramdown or dom, preserving unrelated content and metadata; this is not an append or delta. Prefer markdown for ordinary blocks. Use insert/append/prepend to create native containers.

Native Tabs Markdown (dataType=markdown):
::: tabs
@tab First

Body

@tab:active Second

Other body

:::
The opening fence requires a space before tabs; never write :::tabs or :::tab. Nested groups require longer outer colon fences.

Native Mindmap DOM (dataType=dom):
<div data-type="NodeMindmap" data-subtype="u" class="mindmap"><div data-type="NodeMindmapItem" data-subtype="u" data-marker="-" class="mindmap-item"><div data-type="NodeParagraph" class="p"><div contenteditable="true">Root</div></div><div data-type="NodeMindmap" data-subtype="u" class="mindmap"><div data-type="NodeMindmapItem" data-subtype="u" data-marker="-" class="mindmap-item"><div data-type="NodeParagraph" class="p"><div contenteditable="true">Child</div></div></div></div></div></div>
Every block needs an explicit data-type. New native DOM blocks may omit data-node-id; the tool generates IDs.

Raw super-block DOM uses data-type="NodeSuperBlock" and data-sb-layout="row" or data-sb-layout="col", never data-layout, and every child needs an explicit data-type; otherwise content may become an HTML block.

` + markdownContentSyntax},
			"dataType":   {Type: "string", Description: "Content type: markdown or dom", Enum: []string{"markdown", "dom"}},
			"lockType":   {Type: "boolean", Description: "Reject update when the parsed block type differs from the existing block type; defaults to true for native Tabs/Mindmap containers and items, false otherwise. Set false only for an intentional type conversion"},
			"parentID":   {Type: "string", Description: "Parent container block ID; never a heading or another leaf block. A list-item requires a NodeList parent"},
			"nextID":     {Type: "string", Description: "Next sibling block ID (for insert)"},
			"previousID": {Type: "string", Description: "Previous sibling block ID (for insert)"},
		},
		Required: []string{"action"},
	},
	Handler:        blockHandler,
	ContextHandler: blockContextHandler,
}

func init() {
	register(BlockTool)
}

func blockHandler(args map[string]any) (CallToolResult, error) {
	return blockContextHandler(context.Background(), args)
}

func blockContextHandler(ctx context.Context, args map[string]any) (CallToolResult, error) {
	action, _ := args["action"].(string)
	if args["dryRun"] == true && !SupportsDryRun("block", action) {
		return blockToolError("dryRun is supported only for delete or move")
	}
	switch action {
	case "get":
		return blockGet(args)
	case "get_kramdown":
		return blockGetKramdown(args)
	case "get_children":
		return blockGetChildren(args)
	case "tree_stat":
		return blockTreeStat(args)
	case "dom":
		return blockDom(args)
	case "insert":
		return blockInsert(ctx, args)
	case "append":
		return blockAppend(ctx, args)
	case "prepend":
		return blockPrepend(ctx, args)
	case "update":
		return blockUpdate(ctx, args)
	case "delete":
		return blockDelete(args)
	case "move":
		return blockMove(args)
	case "breadcrumb":
		return blockBreadcrumb(args)
	case "batch_get":
		return blockBatchGet(args)
	case "batch_kramdown":
		return blockBatchKramdown(args)
	}
	return CallToolResult{
		Content: []ContentItem{{Type: "text", Text: "unknown action '" + action + "', expected one of: [get, get_kramdown, get_children, tree_stat, dom, insert, append, prepend, update, delete, move, breadcrumb, batch_get, batch_kramdown]"}},
		IsError: true,
	}, nil
}

func blockReadData(b *model.Block) map[string]any {
	return map[string]any{"id": b.ID, "rootID": b.RootID, "box": b.Box, "hPath": b.HPath, "name": b.Name, "type": b.Type, "content": b.Content, "markdown": b.Markdown, "tag": b.Tag, "created": b.Created, "updated": b.Updated}
}

func blockGet(args map[string]any) (CallToolResult, error) {
	id, _ := args["id"].(string)
	if id == "" {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "id is required"}}, IsError: true}, nil
	}

	boxID, release, scopeErr := beginBlockToolScope(args, false, id)
	if scopeErr != nil {
		return blockToolError(scopeErr.Error())
	}
	defer release()

	var b *model.Block
	var err error
	if boxID != "" {
		b, err = model.GetBlockInBox(id, boxID)
	} else {
		b, err = model.GetBlock(id, nil)
	}
	if err != nil {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: fmt.Sprintf("get block failed: %s", err)}}, IsError: true}, nil
	}
	if b == nil {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "block not found: " + id}}, IsError: true}, nil
	}

	return textResult(fmt.Sprintf(
		"ID: %s\nType: %s\nHPath: %s\nContent: %s\nMarkdown: %s\nTags: %s\nCreated: %s\nUpdated: %s",
		b.ID, b.Type, b.HPath, b.Content, b.Markdown, b.Tag, b.Created, b.Updated,
	), blockReadData(b)), nil
}

func kramdownMode(args map[string]any) string {
	if args["mode"] == "textmark" {
		return "textmark"
	}
	return "md"
}

func blockGetKramdown(args map[string]any) (CallToolResult, error) {
	id, _ := args["id"].(string)
	if id == "" {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "id is required"}}, IsError: true}, nil
	}

	boxID, release, scopeErr := beginBlockToolScope(args, false, id)
	if scopeErr != nil {
		return blockToolError(scopeErr.Error())
	}
	defer release()

	kramdown := model.GetBlockKramdownInBox(id, kramdownMode(args), boxID)
	if kramdown == "" {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "block not found or empty: " + id}}, IsError: true}, nil
	}

	return textResult(kramdown, map[string]any{"id": id, "mode": kramdownMode(args), "kramdown": kramdown}), nil
}

func blockGetChildren(args map[string]any) (CallToolResult, error) {
	id, _ := args["id"].(string)
	if id == "" {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "id is required"}}, IsError: true}, nil
	}

	boxID, release, scopeErr := beginBlockToolScope(args, false, id)
	if scopeErr != nil {
		return blockToolError(scopeErr.Error())
	}
	defer release()

	children := model.GetChildBlocksInBox(id, boxID)
	items := make([]map[string]any, 0, len(children))
	if len(children) == 0 {
		return textResult("no child blocks found", map[string]any{"id": id, "children": items}), nil
	}

	var sb strings.Builder
	for _, c := range children {
		content := c.Markdown
		if content == "" {
			content = c.Content
		}
		content = truncateText(content, 200)
		items = append(items, map[string]any{"id": c.ID, "type": c.Type, "content": content})
		fmt.Fprintf(&sb, "- [%s] %s (%s)\n", c.Type, content, c.ID)
	}
	return textResult(sb.String(), map[string]any{"id": id, "children": items}), nil
}

func blockInsert(ctx context.Context, args map[string]any) (CallToolResult, error) {
	data, dataType := getBlockData(args)
	if data == "" {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "data is required"}}, IsError: true}, nil
	}

	var parentID, previousID, nextID string
	if v, ok := args["parentID"].(string); ok {
		parentID = v
	}
	if v, ok := args["previousID"].(string); ok {
		previousID = v
	}
	if v, ok := args["nextID"].(string); ok {
		nextID = v
	}
	if parentID == "" && previousID == "" && nextID == "" {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "parentID, previousID, or nextID is required"}}, IsError: true}, nil
	}
	boxID, release, scopeErr := beginBlockToolScope(args, true, parentID, previousID, nextID)
	if scopeErr != nil {
		return blockToolError(scopeErr.Error())
	}
	defer release()

	// 仅靠 parentID 定位目标时，目标必须是容器块，否则非法嵌套
	if parentID != "" && previousID == "" && nextID == "" {
		if err := treenode.CheckContainerParent(parentID); err != nil {
			return CallToolResult{Content: []ContentItem{{Type: "text", Text: err.Error()}}, IsError: true}, nil
		}
	}

	data, err := prepareBlockWriteData(data, dataType)
	if err != nil {
		return blockToolError("prepare block data failed: " + err.Error())
	}

	operation := &model.Operation{
		Action:     "insert",
		Data:       markAgentWriteDOM(ctx, data),
		ParentID:   parentID,
		PreviousID: previousID,
		NextID:     nextID,
	}
	if _, err := model.PerformBlockOperation(operation); err != nil {
		return blockToolError("insert block failed: " + err.Error())
	}

	reloadID := nextID
	if reloadID == "" {
		reloadID = previousID
	}
	if reloadID == "" {
		reloadID = parentID
	}
	if reloadID != "" {
		if bt := treenode.GetBlockTreeInExactBox(reloadID, boxID); bt != nil {
			util.PushReloadProtyle(bt.RootID)
		}
	}

	return blockWriteSuccess("insert", operation.ID)
}

func blockAppend(ctx context.Context, args map[string]any) (CallToolResult, error) {
	data, dataType := getBlockData(args)
	if data == "" {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "data is required"}}, IsError: true}, nil
	}
	parentID, _ := args["parentID"].(string)
	if parentID == "" {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "parentID is required"}}, IsError: true}, nil
	}
	boxID, release, scopeErr := beginBlockToolScope(args, true, parentID)
	if scopeErr != nil {
		return blockToolError(scopeErr.Error())
	}
	defer release()
	// append 只用 parentID 定位目标，目标必须是容器块，否则非法嵌套
	if err := treenode.CheckContainerParent(parentID); err != nil {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: err.Error()}}, IsError: true}, nil
	}

	data, err := prepareBlockWriteData(data, dataType)
	if err != nil {
		return blockToolError("prepare block data failed: " + err.Error())
	}

	operation := &model.Operation{
		Action:   "appendInsert",
		Data:     markAgentWriteDOM(ctx, data),
		ParentID: parentID,
	}
	if _, err := model.PerformBlockOperation(operation); err != nil {
		return blockToolError("append block failed: " + err.Error())
	}

	if bt := treenode.GetBlockTreeInExactBox(parentID, boxID); bt != nil {
		util.PushReloadProtyle(bt.RootID)
	}
	return blockWriteSuccess("append", operation.ID)
}

func blockPrepend(ctx context.Context, args map[string]any) (CallToolResult, error) {
	data, dataType := getBlockData(args)
	if data == "" {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "data is required"}}, IsError: true}, nil
	}
	parentID, _ := args["parentID"].(string)
	if parentID == "" {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "parentID is required"}}, IsError: true}, nil
	}
	boxID, release, scopeErr := beginBlockToolScope(args, true, parentID)
	if scopeErr != nil {
		return blockToolError(scopeErr.Error())
	}
	defer release()
	// prepend 只用 parentID 定位目标，目标必须是容器块，否则非法嵌套
	if err := treenode.CheckContainerParent(parentID); err != nil {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: err.Error()}}, IsError: true}, nil
	}

	data, err := prepareBlockWriteData(data, dataType)
	if err != nil {
		return blockToolError("prepare block data failed: " + err.Error())
	}

	operation := &model.Operation{
		Action:   "prependInsert",
		Data:     markAgentWriteDOM(ctx, data),
		ParentID: parentID,
	}
	if _, err := model.PerformBlockOperation(operation); err != nil {
		return blockToolError("prepend block failed: " + err.Error())
	}

	if bt := treenode.GetBlockTreeInExactBox(parentID, boxID); bt != nil {
		util.PushReloadProtyle(bt.RootID)
	}
	return blockWriteSuccess("prepend", operation.ID)
}

type blockWriteOutput struct {
	Action string `json:"action"`
	ID     string `json:"id"`
}

func blockWriteSuccess(action, id string) (CallToolResult, error) {
	if id == "" {
		return blockToolError(action + " block failed: empty block ID")
	}
	output := &blockWriteOutput{Action: action, ID: id}
	serialized, err := json.Marshal(output)
	if err != nil {
		return CallToolResult{}, err
	}
	return CallToolResult{
		Content:              []ContentItem{{Type: "text", Text: string(serialized)}},
		StructuredContent:    output,
		StructuredContentSet: true,
	}, nil
}

func blockUpdate(ctx context.Context, args map[string]any) (CallToolResult, error) {
	id, _ := args["id"].(string)
	if id == "" {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "id is required"}}, IsError: true}, nil
	}
	data, dataType := getBlockData(args)
	if _, exists := args["data"]; !exists {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "data is required"}}, IsError: true}, nil
	}
	boxID, release, scopeErr := beginBlockToolScope(args, true, id)
	if scopeErr != nil {
		return blockToolError(scopeErr.Error())
	}
	defer release()

	lockType, explicitLockType := args["lockType"].(bool)
	if !explicitLockType {
		if block := treenode.GetBlockTreeInExactBox(id, boxID); block != nil {
			switch block.Type {
			case "tabs", "tab", "mindmap", "mindmap_item":
				lockType = true
			}
		}
	}

	if dataType == "dom" {
		var err error
		data, err = prepareBlockWriteData(data, dataType)
		if err != nil {
			return blockToolError("prepare block data failed: " + err.Error())
		}
	}

	_, rootIDs, err := model.PerformBlockUpdates([]model.BlockUpdateInput{{
		ID:             id,
		Data:           data,
		DataType:       dataType,
		LockType:       lockType,
		AgentGenerated: isAgentWrite(ctx),
	}})
	if err != nil {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: err.Error()}}, IsError: true}, nil
	}

	for _, rootID := range rootIDs {
		util.PushReloadProtyle(rootID)
	}
	return textResult("block updated", map[string]any{"action": "update", "id": id, "rootIDs": rootIDs}), nil
}

func blockDelete(args map[string]any) (CallToolResult, error) {
	id, _ := args["id"].(string)
	if id == "" {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "id is required"}}, IsError: true}, nil
	}

	boxID, release, scopeErr := beginBlockToolScope(args, true, id)
	if scopeErr != nil {
		return blockToolError(scopeErr.Error())
	}
	defer release()

	bt := treenode.GetBlockTreeInExactBox(id, boxID)

	if args["dryRun"] == true {
		if bt == nil || bt.RootID == id {
			return blockToolError("a non-document block is required")
		}
		return previewResult("delete", map[string]any{"id": id, "rootID": bt.RootID, "notebook": bt.BoxID})
	}
	if _, err := model.PerformBlockOperation(&model.Operation{Action: "delete", ID: id}); err != nil {
		return blockToolError("delete block failed: " + err.Error())
	}

	if bt != nil {
		util.PushReloadProtyle(bt.RootID)
	}
	return textResult("block deleted: "+id, map[string]any{"action": "delete", "id": id}), nil
}

func getBlockData(args map[string]any) (data, dataType string) {
	data, _ = args["data"].(string)
	dataType, _ = args["dataType"].(string)
	if dataType == "" {
		dataType = "markdown"
	}
	return
}

func markdownToBlockDOM(md string) (string, error) {
	luteEngine := util.NewLute()
	luteEngine.SetHTMLTag2TextMark(true)
	result, err := model.DataBlockDOM(md, luteEngine)
	if err != nil {
		return "", err
	}
	if result == "" {
		return "", fmt.Errorf("empty result")
	}
	return result, nil
}

// 新块缺失身份时由系统生成，显式身份必须有效且在输入中唯一。
func prepareBlockWriteData(data, dataType string) (string, error) {
	if dataType == "markdown" {
		return markdownToBlockDOM(data)
	}
	if dataType != "dom" {
		return "", fmt.Errorf("unsupported block data type [%s]", dataType)
	}
	return PrepareBlockDOM(data)
}

// PrepareBlockDOM 为 MCP 和 CLI 的块 DOM 写入补齐身份并校验显式 ID。
func PrepareBlockDOM(data string) (string, error) {
	engine := util.NewLute()
	tree := engine.BlockDOM2Tree(data)
	if tree == nil || tree.Root == nil {
		return "", fmt.Errorf("parse tree failed")
	}
	var err error
	ids := map[string]struct{}{}
	ast.Walk(tree.Root, func(node *ast.Node, entering bool) ast.WalkStatus {
		if !entering || !node.IsBlock() || node.Type == ast.NodeDocument || node.Type == ast.NodeKramdownBlockIAL {
			return ast.WalkContinue
		}
		if node.ID == "" {
			node.ID = ast.NewNodeID()
			node.SetIALAttr("id", node.ID)
		} else if !ast.IsNodeIDPattern(node.ID) {
			err = fmt.Errorf("found invalid ID [%s]", node.ID)
			return ast.WalkStop
		}
		if _, exists := ids[node.ID]; exists {
			err = fmt.Errorf("found duplicate ID [%s]", node.ID)
			return ast.WalkStop
		}
		ids[node.ID] = struct{}{}
		if node.IALAttr("updated") == "" {
			node.SetIALAttr("updated", node.ID[:14])
		}
		return ast.WalkContinue
	})
	if err != nil {
		return "", err
	}
	return engine.Tree2BlockDOM(tree, engine.RenderOptions, engine.ParseOptions), nil
}

func blockMove(args map[string]any) (CallToolResult, error) {
	id, _ := args["id"].(string)
	if id == "" {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "id is required"}}, IsError: true}, nil
	}
	parentID, _ := args["parentID"].(string)
	if parentID == "" {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "parentID is required"}}, IsError: true}, nil
	}
	previousID, _ := args["previousID"].(string)
	boxID, release, scopeErr := beginBlockToolScope(args, true, id, parentID, previousID)
	if scopeErr != nil {
		return blockToolError(scopeErr.Error())
	}
	defer release()

	// 仅靠 parentID 定位目标时（无 previousID），目标必须是容器块，否则 doMove parent-only 分支会形成非法嵌套
	if previousID == "" {
		if err := treenode.CheckListItemNesting(parentID, id); err != nil {
			return CallToolResult{Content: []ContentItem{{Type: "text", Text: err.Error()}}, IsError: true}, nil
		}
		if err := treenode.CheckContainerParent(parentID); err != nil {
			return CallToolResult{Content: []ContentItem{{Type: "text", Text: err.Error()}}, IsError: true}, nil
		}
	}

	if args["dryRun"] == true {
		bt := treenode.GetBlockTreeInExactBox(id, boxID)
		if bt == nil || bt.RootID == id || id == parentID || id == previousID {
			return blockToolError("invalid block move target")
		}
		return previewResult("move", map[string]any{"id": id, "rootID": bt.RootID, "parentID": parentID, "previousID": previousID})
	}
	transaction := &model.Transaction{
		DoOperations: []*model.Operation{{
			Action:     "move",
			ID:         id,
			ParentID:   parentID,
			PreviousID: previousID,
		}},
	}

	if err := model.PerformTxSync(transaction); err != nil {
		return blockToolError("move block failed: " + err.Error())
	}

	if bt := treenode.GetBlockTreeInExactBox(id, boxID); bt != nil {
		util.PushReloadProtyle(bt.RootID)
	}
	return textResult("block moved: "+id, map[string]any{"action": "move", "id": id, "parentID": parentID, "previousID": previousID}), nil
}

func blockBreadcrumb(args map[string]any) (CallToolResult, error) {
	id, _ := args["id"].(string)
	if id == "" {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "id is required"}}, IsError: true}, nil
	}

	boxID, release, scopeErr := beginBlockToolScope(args, false, id)
	if scopeErr != nil {
		return blockToolError(scopeErr.Error())
	}
	defer release()

	paths, err := model.BuildBlockBreadcrumbInBox(id, nil, boxID)
	if err != nil {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "breadcrumb failed: " + err.Error()}}, IsError: true}, nil
	}

	var sb strings.Builder
	for _, p := range paths {
		fmt.Fprintf(&sb, "%s/%s (%s)\n", p.Type, p.Name, p.ID)
	}
	return textResult(sb.String(), map[string]any{"id": id, "breadcrumb": paths}), nil
}

func blockTreeStat(args map[string]any) (CallToolResult, error) {
	id, _ := args["id"].(string)
	if id == "" {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "id is required"}}, IsError: true}, nil
	}
	boxID, release, scopeErr := beginBlockToolScope(args, false, id)
	if scopeErr != nil {
		return blockToolError(scopeErr.Error())
	}
	defer release()

	stat := filesys.StatTreeInBox(id, boxID)
	if stat == nil {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "document not found or empty"}}, IsError: true}, nil
	}
	text := fmt.Sprintf("Document statistics:\n- Characters: %d\n- Words: %d\n- Blocks: %d\n- Links: %d\n- Images: %d\n- Refs: %d",
		stat.RuneCount, stat.WordCount, stat.BlockCount, stat.LinkCount, stat.ImageCount, stat.RefCount)
	return textResult(text, map[string]any{"id": id, "stat": stat}), nil
}

func blockDom(args map[string]any) (CallToolResult, error) {
	id, _ := args["id"].(string)
	if id == "" {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "id is required"}}, IsError: true}, nil
	}
	boxID, release, scopeErr := beginBlockToolScope(args, false, id)
	if scopeErr != nil {
		return blockToolError(scopeErr.Error())
	}
	defer release()

	dom := model.GetBlockDOMInBox(id, boxID, nil)
	if dom == "" {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "block not found or empty: " + id}}, IsError: true}, nil
	}
	return textResult(dom, map[string]any{"id": id, "dom": dom}), nil
}

func blockBatchGet(args map[string]any) (CallToolResult, error) {
	idsStr, _ := args["ids"].(string)
	if idsStr == "" {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "ids is required (comma-separated)"}}, IsError: true}, nil
	}

	ids := strings.Split(idsStr, ",")
	for i := range ids {
		ids[i] = strings.TrimSpace(ids[i])
	}

	if len(ids) == 0 {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "no valid IDs provided"}}, IsError: true}, nil
	}

	boxID, release, scopeErr := beginBlockToolScope(args, false, ids...)
	if scopeErr != nil {
		return blockToolError(scopeErr.Error())
	}
	defer release()

	var infos []*model.BlockInfo
	if boxID == "" {
		infos = model.GetDocsInfo(ids, false, false)
	} else {
		for _, id := range ids {
			info, err := model.GetDocInfoInBox(id, boxID)
			if err == nil && info != nil {
				infos = append(infos, info)
			}
		}
	}

	var sb strings.Builder
	items := make([]map[string]any, 0, len(infos))
	fmt.Fprintf(&sb, "Batch get %d blocks (found %d):\n\n", len(ids), len(infos))
	for _, info := range infos {
		items = append(items, map[string]any{"id": info.ID, "rootID": info.RootID, "name": info.Name, "refCount": info.RefCount})
		fmt.Fprintf(&sb, "- %s: %s (rootID: %s, refCount: %d)\n", info.ID, info.Name, info.RootID, info.RefCount)
	}
	for _, id := range ids {
		found := false
		for _, info := range infos {
			if info.ID == id {
				found = true
				break
			}
		}
		if !found {
			fmt.Fprintf(&sb, "- %s: not found\n", id)
		}
	}

	return textResult(sb.String(), map[string]any{"ids": ids, "blocks": items}), nil
}

func blockBatchKramdown(args map[string]any) (CallToolResult, error) {
	idsStr, _ := args["ids"].(string)
	if idsStr == "" {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "ids is required (comma-separated)"}}, IsError: true}, nil
	}

	ids := strings.Split(idsStr, ",")
	for i := range ids {
		ids[i] = strings.TrimSpace(ids[i])
	}

	if len(ids) == 0 {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "no valid IDs provided"}}, IsError: true}, nil
	}

	boxID, release, scopeErr := beginBlockToolScope(args, false, ids...)
	if scopeErr != nil {
		return blockToolError(scopeErr.Error())
	}
	defer release()

	kramdowns := model.GetBlockKramdownsInBox(ids, kramdownMode(args), boxID)

	var sb strings.Builder
	fmt.Fprintf(&sb, "Batch kramdown %d blocks (found %d):\n\n", len(ids), len(kramdowns))
	for _, id := range ids {
		if kd, ok := kramdowns[id]; ok {
			fmt.Fprintf(&sb, "--- %s ---\n%s\n\n", id, kd)
		} else {
			fmt.Fprintf(&sb, "--- %s ---\n(not found)\n\n", id)
		}
	}

	return textResult(sb.String(), map[string]any{"ids": ids, "mode": kramdownMode(args), "kramdowns": kramdowns}), nil
}

func beginBlockToolScope(args map[string]any, mutation bool, ids ...string) (boxID string, release func(), err error) {
	release = func() {}
	notebook, _ := args["notebook"].(string)
	notebook = strings.TrimSpace(notebook)
	encrypted := notebook != "" && model.IsEncryptedBox(notebook)
	if encrypted {
		model.HoldBoxReadLock(notebook)
		if !model.IsBoxUnlocked(notebook) {
			model.ReleaseBoxReadLock(notebook)
			return "", release, fmt.Errorf("encrypted notebook is locked, please unlock it first")
		}
		release = func() {
			model.ReleaseBoxReadLock(notebook)
		}
		boxID = notebook
	}

	fail := func(format string, values ...any) (string, func(), error) {
		release()
		return "", func() {}, fmt.Errorf(format, values...)
	}
	for _, id := range ids {
		if id == "" {
			continue
		}
		queryBoxID := ""
		if encrypted {
			queryBoxID = notebook
		}
		bt := treenode.GetBlockTreeInExactBox(id, queryBoxID)
		if bt == nil || (notebook != "" && bt.BoxID != notebook) {
			if notebook == "" {
				return fail("block %s was not found in a normal notebook; provide notebook for encrypted targets", id)
			}
			return fail("block %s does not belong to notebook %s", id, notebook)
		}
		if mutation && encrypted {
			if treenode.GetBlockTreeInExactBox(id, "") != nil {
				return fail("block ID %s is ambiguous across notebook boundaries", id)
			}
			for _, openedBoxID := range treenode.GetOpenedEncryptedBoxIDs() {
				if openedBoxID != notebook && treenode.GetBlockTreeInExactBox(id, openedBoxID) != nil {
					return fail("block ID %s is ambiguous across notebook boundaries", id)
				}
			}
		}
	}
	return
}

func blockToolError(message string) (CallToolResult, error) {
	return CallToolResult{
		Content: []ContentItem{{Type: "text", Text: message}},
		IsError: true,
	}, nil
}
