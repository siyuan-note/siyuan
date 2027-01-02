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

var RepoTool = &Tool{
	Name:        "repo",
	Description: "Repository (data snapshot) operations, distinct from automatic document versions accessed through history and history paths. Actions: list(tag?, page=1), create(memo?), tag(id, name), untag(name), checkout(id), diff(left, right), search(keyword, page?), purge(), file_get(id), file_rollback(id), file_open(id), file_export(id). list returns snapshot IDs for tag/checkout/diff, and with tag=true also the tag names for untag; search and diff return repository file IDs for file_* actions, not live block IDs or history paths. file_get reads stored file content and its path (documents are .sy JSON); file_open returns a title and preview content (document block DOM or fallback text), without opening an editor. file_rollback restores that file into current data. file_export writes a temporary export and returns its download path: documents become <title>.sy.zip, other files retain their basename. Ordinary exports use /export/repo/; encrypted notebook exports use a notebook-scoped managed path. Use the returned path rather than constructing one.",
	EffectScope: EffectScopeLocal,
	ResolveEffects: syncAssetEffects(map[string]ToolEffects{
		"create": {LocalWrite: true}, "checkout": {LocalWrite: true},
		"file_get": {LocalRead: true}, "file_open": {LocalRead: true, LocalWrite: true},
		"file_rollback": {LocalWrite: true}, "file_export": {LocalWrite: true},
	}),
	ActionEffects: map[string]ToolEffects{
		"list":          {LocalRead: true},
		"diff":          {LocalRead: true},
		"search":        {LocalRead: true},
		"file_get":      {LocalRead: true},
		"file_open":     {LocalRead: true, LocalWrite: true},
		"create":        {LocalWrite: true},
		"tag":           {LocalWrite: true},
		"untag":         {LocalWrite: true},
		"checkout":      {LocalWrite: true},
		"purge":         {LocalWrite: true},
		"file_rollback": {LocalWrite: true},
		"file_export":   {LocalWrite: true},
	},
	InputSchema: ToolSchema{
		Type: "object",
		Properties: map[string]Property{
			"action":  {Type: "string", Description: "Operation", Enum: []string{"list", "create", "tag", "untag", "checkout", "diff", "search", "purge", "file_get", "file_rollback", "file_open", "file_export"}},
			"id":      {Type: "string", Description: "Snapshot ID from list for tag/checkout; repository file ID from search or diff for file_get/file_rollback/file_open/file_export. These are not interchangeable with live block IDs or history paths"},
			"name":    {Type: "string", Description: "Tag name (for tag, untag)"},
			"memo":    {Type: "string", Description: "Snapshot memo (for create, optional; default: Create manually)"},
			"keyword": {Type: "string", Description: "Search keyword (for search)"},
			"left":    {Type: "string", Description: "Left snapshot ID (for diff)"},
			"right":   {Type: "string", Description: "Right snapshot ID (for diff)"},
			"tag":     {Type: "boolean", Description: "List tagged snapshots only (for list, optional)"},
			"page":    {Type: "number", Description: "Page number (for list, search; default 1)"},
		},
		Required: []string{"action"},
	},
	Handler: repoHandler,
}

func init() {
	register(RepoTool)
}

func repoHandler(args map[string]any) (CallToolResult, error) {
	action, _ := args["action"].(string)
	switch action {
	case "list":
		return repoList(args)
	case "create":
		return repoCreate(args)
	case "tag":
		return repoTag(args)
	case "untag":
		return repoUntag(args)
	case "checkout":
		return repoCheckout(args)
	case "diff":
		return repoDiff(args)
	case "search":
		return repoSearch(args)
	case "purge":
		return repoPurge(args)
	case "file_get":
		return repoFileGet(args)
	case "file_rollback":
		return repoFileRollback(args)
	case "file_open":
		return repoFileOpen(args)
	case "file_export":
		return repoFileExport(args)
	}
	return CallToolResult{
		Content: []ContentItem{{Type: "text", Text: "unknown action '" + action + "', expected one of: [list, create, tag, untag, checkout, diff, search, purge, file_get, file_rollback, file_open, file_export]"}},
		IsError: true,
	}, nil
}

func repoList(args map[string]any) (CallToolResult, error) {
	tagged := false
	if v, ok := args["tag"].(bool); ok {
		tagged = v
	}
	page := 1
	if v, ok := args["page"].(float64); ok {
		page = int(v)
	}
	if page < 1 {
		page = 1
	}

	if tagged {
		snapshots, err := model.GetTagSnapshots()
		if err != nil {
			return CallToolResult{Content: []ContentItem{{Type: "text", Text: "get tagged snapshots failed: " + err.Error()}}, IsError: true}, nil
		}
		if len(snapshots) == 0 {
			return CallToolResult{Content: []ContentItem{{Type: "text", Text: "no tagged snapshots found"}}}, nil
		}
		var sb strings.Builder
		fmt.Fprintf(&sb, "Tagged snapshots (%d):\n\n", len(snapshots))
		for _, s := range snapshots {
			fmt.Fprintf(&sb, "- %s (tag: %s, memo: %s)\n", s.ID, s.Tag, s.Memo)
		}
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: sb.String()}}}, nil
	}

	snapshots, pageCount, totalCount, err := model.GetRepoSnapshots(page)
	if err != nil {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "get snapshots failed: " + err.Error()}}, IsError: true}, nil
	}
	if len(snapshots) == 0 {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "no snapshots found"}}}, nil
	}
	var sb strings.Builder
	fmt.Fprintf(&sb, "Snapshots (page %d/%d, %d total):\n\n", page, pageCount, totalCount)
	for _, s := range snapshots {
		fmt.Fprintf(&sb, "- %s (memo: %s)\n", s.ID, s.Memo)
	}
	return CallToolResult{Content: []ContentItem{{Type: "text", Text: sb.String()}}}, nil
}

func repoCreate(args map[string]any) (CallToolResult, error) {
	memo, _ := args["memo"].(string)
	id, created, err := model.CreateRepoSnapshot(memo)
	if err != nil {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "create snapshot failed: " + err.Error()}}, IsError: true}, nil
	}
	message := "no changes; existing snapshot: " + id
	if created {
		message = "snapshot created: " + id
	}
	return CallToolResult{Content: []ContentItem{{Type: "text", Text: message}}}, nil
}

func repoTag(args map[string]any) (CallToolResult, error) {
	id, _ := args["id"].(string)
	name, _ := args["name"].(string)
	if id == "" || name == "" {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "id and name are required"}}, IsError: true}, nil
	}
	if err := model.TagSnapshot(id, name); err != nil {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "tag snapshot failed: " + err.Error()}}, IsError: true}, nil
	}
	return CallToolResult{Content: []ContentItem{{Type: "text", Text: fmt.Sprintf("tagged snapshot %s with '%s'", id, name)}}}, nil
}

func repoUntag(args map[string]any) (CallToolResult, error) {
	name, _ := args["name"].(string)
	if name == "" {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "name is required"}}, IsError: true}, nil
	}
	if err := model.RemoveTagSnapshot(name); err != nil {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "remove tag failed: " + err.Error()}}, IsError: true}, nil
	}
	return CallToolResult{Content: []ContentItem{{Type: "text", Text: "tag removed: " + name}}}, nil
}

func repoCheckout(args map[string]any) (CallToolResult, error) {
	id, _ := args["id"].(string)
	if id == "" {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "id is required"}}, IsError: true}, nil
	}
	if err := model.CheckoutRepoDirect(id); err != nil {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "checkout snapshot failed: " + err.Error()}}, IsError: true}, nil
	}
	util.PushReloadFiletree()
	util.ReloadUI()
	return CallToolResult{Content: []ContentItem{{Type: "text", Text: "checkout to snapshot: " + id}}}, nil
}

func repoDiff(args map[string]any) (CallToolResult, error) {
	left, _ := args["left"].(string)
	right, _ := args["right"].(string)
	if left == "" || right == "" {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "left and right are required"}}, IsError: true}, nil
	}
	diff, err := model.DiffRepoSnapshots(left, right)
	if err != nil {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "diff failed: " + err.Error()}}, IsError: true}, nil
	}
	var sb strings.Builder
	fmt.Fprintf(&sb, "Diff between %s and %s:\n\n", left, right)
	if len(diff.AddsLeft) > 0 {
		fmt.Fprintf(&sb, "Adds (%d):\n", len(diff.AddsLeft))
		for _, f := range diff.AddsLeft {
			fmt.Fprintf(&sb, "- [%s] %s (%s)\n", f.FileID, f.Title, f.Path)
		}
	}
	if len(diff.UpdatesLeft) > 0 {
		fmt.Fprintf(&sb, "\nUpdates (%d):\n", len(diff.UpdatesLeft))
		for _, f := range diff.UpdatesLeft {
			fmt.Fprintf(&sb, "- [%s] %s (%s)\n", f.FileID, f.Title, f.Path)
		}
	}
	if len(diff.RemovesRight) > 0 {
		fmt.Fprintf(&sb, "\nRemoves (%d):\n", len(diff.RemovesRight))
		for _, f := range diff.RemovesRight {
			fmt.Fprintf(&sb, "- [%s] %s (%s)\n", f.FileID, f.Title, f.Path)
		}
	}
	if len(diff.AddsLeft) == 0 && len(diff.UpdatesLeft) == 0 && len(diff.RemovesRight) == 0 {
		sb.WriteString("no differences found")
	}
	return CallToolResult{Content: []ContentItem{{Type: "text", Text: sb.String()}}}, nil
}

func repoSearch(args map[string]any) (CallToolResult, error) {
	keyword, _ := args["keyword"].(string)
	if keyword == "" {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "keyword is required"}}, IsError: true}, nil
	}
	page := 1
	if v, ok := args["page"].(float64); ok {
		page = int(v)
	}
	if page < 1 {
		page = 1
	}
	files, pageCount, totalCount, err := model.SearchRepoFile(keyword, page)
	if err != nil {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "search repo failed: " + err.Error()}}, IsError: true}, nil
	}
	if len(files) == 0 {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "no files found"}}}, nil
	}
	var sb strings.Builder
	fmt.Fprintf(&sb, "Files matching '%s' (page %d/%d, %d total):\n\n", keyword, page, pageCount, totalCount)
	for _, f := range files {
		fmt.Fprintf(&sb, "- [%s] %s (%s)\n", f.FileID, f.Title, f.Path)
	}
	return CallToolResult{Content: []ContentItem{{Type: "text", Text: sb.String()}}}, nil
}

func repoPurge(_ map[string]any) (CallToolResult, error) {
	if err := model.PurgeRepo(); err != nil {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "purge failed: " + err.Error()}}, IsError: true}, nil
	}
	return CallToolResult{Content: []ContentItem{{Type: "text", Text: "old snapshots purged"}}}, nil
}

func repoFileGet(args map[string]any) (CallToolResult, error) {
	id, _ := args["id"].(string)
	if id == "" {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "id is required"}}, IsError: true}, nil
	}
	data, path, err := model.GetRepoFile(id)
	if err != nil {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "get repo file failed: " + err.Error()}}, IsError: true}, nil
	}
	return CallToolResult{Content: []ContentItem{{Type: "text", Text: fmt.Sprintf("Path: %s\nSize: %d\n---\n%s", path, len(data), string(data))}}}, nil
}

func repoFileRollback(args map[string]any) (CallToolResult, error) {
	id, _ := args["id"].(string)
	if id == "" {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "id is required"}}, IsError: true}, nil
	}
	if err := model.RollbackRepoSnapshotFile(id); err != nil {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "rollback repo file failed: " + err.Error()}}, IsError: true}, nil
	}
	if bt := treenode.GetBlockTree(id); bt != nil {
		util.PushReloadProtyle(bt.RootID)
	}
	return CallToolResult{Content: []ContentItem{{Type: "text", Text: "file rolled back: " + id}}}, nil
}

func repoFileOpen(args map[string]any) (CallToolResult, error) {
	id, _ := args["id"].(string)
	if id == "" {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "id is required"}}, IsError: true}, nil
	}
	title, content, _, _, err := model.OpenRepoSnapshotFile(id)
	if err != nil {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "open repo file failed: " + err.Error()}}, IsError: true}, nil
	}
	return CallToolResult{Content: []ContentItem{{Type: "text", Text: fmt.Sprintf("Title: %s\n---\n%s", title, content)}}}, nil
}

func repoFileExport(args map[string]any) (CallToolResult, error) {
	id, _ := args["id"].(string)
	if id == "" {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "id is required"}}, IsError: true}, nil
	}
	exportPath, err := model.ExportRepoFile(id)
	if err != nil {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "export repo file failed: " + err.Error()}}, IsError: true}, nil
	}
	return CallToolResult{Content: []ContentItem{{Type: "text", Text: fmt.Sprintf("exported to: %s", exportPath)}}}, nil
}
