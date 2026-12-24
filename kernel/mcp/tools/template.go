// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package tools

import (
	"encoding/json"
	"fmt"
	"path"
	"path/filepath"
	"strings"

	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

var TemplateTool = &Tool{
	Name:        "template",
	Description: "Markdown document template management. Actions: search(keyword?), get(path, includeRevision?), remove(path), render(path, id), save_as(id, name, directory?, overwrite?), create(name, content, directory?, overwrite?), update(path, content, revision). To edit an existing template, use relativePath from search, get with includeRevision=true, then update with that revision and the full edited source. Templates supply reusable document content; use snippet for CSS/JS customization of the frontend.",
	EffectScope: EffectScopeLocal,
	ActionEffects: map[string]ToolEffects{
		"search":  {LocalRead: true},
		"get":     {LocalRead: true},
		"render":  {LocalRead: true},
		"remove":  {LocalWrite: true},
		"save_as": {LocalWrite: true},
		"create":  {LocalWrite: true},
		"update":  {LocalWrite: true},
	},
	InputSchema: ToolSchema{
		Type: "object",
		Properties: map[string]Property{
			"action":          {Type: "string", Description: "Operation", Enum: []string{"search", "get", "remove", "render", "save_as", "create", "update"}},
			"keyword":         {Type: "string", Description: "Search keyword; empty lists all (for search)"},
			"path":            {Type: "string", Description: "Template file path for get, remove, render or update. Use relativePath including .md for update and get with includeRevision"},
			"id":              {Type: "string", Description: "Block ID (for render, save_as)"},
			"name":            {Type: "string", Description: "Template name without .md for save_as or create. May include an existing folder prefix, e.g. reviews/daily, if directory is omitted"},
			"directory":       {Type: "string", Description: "Existing folder relative to the templates root, using / (for save_as, create with a bare name)"},
			"includeRevision": {Type: "boolean", Description: "Return JSON with content and revision for editing (get only, default false)"},
			"revision":        {Type: "string", Description: "Revision returned by get with includeRevision=true (required for update)"},
			"content":         {Type: "string", Description: "Markdown content (for create, update).\n\n" + markdownContentSyntax},
			"overwrite":       {Type: "boolean", Description: "Overwrite if exists (for save_as, create, default false)"},
		},
		Required: []string{"action"},
	},
	Handler: templateHandler,
}

func init() {
	register(TemplateTool)
}

func templateHandler(args map[string]any) (CallToolResult, error) {
	action, _ := args["action"].(string)
	switch action {
	case "search":
		return templateSearch(args)
	case "get":
		return templateGet(args)
	case "remove":
		return templateRemove(args)
	case "render":
		return templateRender(args)
	case "save_as", "create":
		return templateSave(action, args)
	case "update":
		return templateUpdate(args)
	}
	return CallToolResult{
		Content: []ContentItem{{Type: "text", Text: "unknown action '" + action + "', expected one of: [search, get, remove, render, save_as, create, update]"}},
		IsError: true,
	}, nil
}

func templateSearch(args map[string]any) (CallToolResult, error) {
	keyword, _ := args["keyword"].(string)
	results := model.SearchTemplate(keyword)
	if len(results) == 0 {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "no templates found"}}}, nil
	}

	var sb strings.Builder
	fmt.Fprintf(&sb, "Templates (%d):\n\n", len(results))
	for _, r := range results {
		fmt.Fprintf(&sb, "- %s\n", r.Content)
		fmt.Fprintf(&sb, "  path: %s\n  relativePath: %s\n", r.Path, r.RelativePath)
	}
	return CallToolResult{Content: []ContentItem{{Type: "text", Text: sb.String()}}}, nil
}

func templateGet(args map[string]any) (CallToolResult, error) {
	p, _ := args["path"].(string)
	if include, _ := args["includeRevision"].(bool); include {
		data, err := model.ManageTemplateFiles(model.TemplateFileRequest{Action: "read", Path: p})
		if err != nil {
			return templateError(err.Error())
		}
		source, ok := data.(map[string]string)
		if !ok || source["path"] == "" {
			return templateError("expected a template file")
		}
		// 模板管理界面使用绝对路径，工具返回可直接传给 update 的模板库相对路径。
		source["path"] = p
		encoded, err := json.Marshal(source)
		if err != nil {
			return templateError(err.Error())
		}
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: string(encoded)}}, StructuredContent: data}, nil
	}
	data, err := model.ReadTemplateFile(p)
	if err != nil {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "read template failed: " + err.Error()}}, IsError: true}, nil
	}
	return CallToolResult{Content: []ContentItem{{Type: "text", Text: string(data)}}}, nil
}

func templateRemove(args map[string]any) (CallToolResult, error) {
	p, _ := args["path"].(string)
	abs, err := model.ResolveTemplatePath(p)
	if err != nil {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: err.Error()}}, IsError: true}, nil
	}
	if err := model.RemoveTemplate(abs); err != nil {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "remove template failed: " + err.Error()}}, IsError: true}, nil
	}
	return CallToolResult{Content: []ContentItem{{Type: "text", Text: "template removed: " + p}}}, nil
}

func templateRender(args map[string]any) (CallToolResult, error) {
	p, _ := args["path"].(string)
	id, _ := args["id"].(string)
	if id == "" {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "id is required"}}, IsError: true}, nil
	}
	abs, err := model.ResolveTemplatePath(p)
	if err != nil {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: err.Error()}}, IsError: true}, nil
	}

	_, dom, err := model.RenderTemplate(abs, id, true)
	if err != nil {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "render template failed: " + err.Error()}}, IsError: true}, nil
	}
	return CallToolResult{Content: []ContentItem{{Type: "text", Text: dom}}}, nil
}

func templateError(message string) (CallToolResult, error) {
	return CallToolResult{Content: []ContentItem{{Type: "text", Text: message}}, IsError: true}, nil
}

func templateSave(action string, args map[string]any) (CallToolResult, error) {
	name, _ := args["name"].(string)
	directory, ok := args["directory"].(string)
	if !ok && args["directory"] != nil {
		return templateError("directory must be a string")
	}
	if args["path"] != nil || args["revision"] != nil {
		return templateError("use update with path and revision, or specify only name and optional directory for " + action)
	}
	// 先拆分目录，再校验原始路径。不能用 path.Join 清除空段或父目录，也不能把目录分隔符改成下划线。
	if prefix, base := path.Split(name); prefix != "" {
		if directory != "" || prefix == "/" {
			return templateError("use a relative name without a directory argument or a bare name with directory")
		}
		directory, name = strings.TrimSuffix(prefix, "/"), base
	}
	if name == "" || strings.HasPrefix(name, ".") || strings.TrimSpace(name) != name || strings.HasSuffix(name, ".") ||
		util.TruncateLenFileName(name+".md") != name+".md" {
		return templateError("invalid template name")
	}
	target := name + ".md"
	if directory != "" {
		target = directory + "/" + target
	}
	overwrite, _ := args["overwrite"].(bool)
	content, hasContent := args["content"].(string)
	verb := "created"
	if action == "save_as" {
		id, _ := args["id"].(string)
		if id == "" {
			return templateError("id is required")
		}
		var err error
		content, err = model.ExportTemplateSource(id, model.TemplateDatabaseModeCopy)
		if err != nil {
			return templateError("save as template failed: " + err.Error())
		}
		verb = "saved"
	} else if !hasContent {
		return templateError("content is required")
	}
	code, err := model.CreateTemplateFile(target, content, overwrite)
	if err != nil {
		return templateError("write template failed: " + err.Error())
	}
	if code == 1 {
		return templateError("template already exists, set overwrite=true to replace: " + target)
	}
	return CallToolResult{Content: []ContentItem{{Type: "text", Text: "template " + verb + ": " + target}}}, nil
}

func templateUpdate(args map[string]any) (CallToolResult, error) {
	p, _ := args["path"].(string)
	revision, _ := args["revision"].(string)
	content, ok := args["content"].(string)
	if p == "" || revision == "" || !ok {
		return templateError("path, revision and content are required")
	}
	if args["name"] != nil || args["directory"] != nil {
		return templateError("use only path to identify the template for update")
	}
	_, err := model.ManageTemplateFiles(model.TemplateFileRequest{Action: "write", Path: p, Content: content, Revision: revision})
	if err != nil {
		return templateError("update template failed: " + err.Error())
	}
	model.IncSyncIfNeeded(filepath.Join(util.DataDir, "templates", filepath.FromSlash(p)))
	return CallToolResult{Content: []ContentItem{{Type: "text", Text: "template updated: " + p}}}, nil
}
