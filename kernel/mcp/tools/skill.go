// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package tools

import (
	"context"
	"encoding/json"
	"fmt"
	"html"
	"path/filepath"
	"strings"

	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

var SkillTool = &Tool{
	Name:        "skill",
	Description: "Skill operations: load(name) loads Skill instructions; load(name/resource-path) loads a bundled text resource; save(name, content), install(url), remove(name), rename(name, new_name), list(), status(name) compares a workspace skill directory with its installation digest locally, check-update(name?) queries GitHub for the current commit of tracked installation references. Explicit source=builtin selects immutable official skills and requires the server-confirmed workflow choice before load.\n\n" + skillListDesc(),
	InputSchema: ToolSchema{
		Type: "object",
		Properties: map[string]Property{
			"action": {Type: "string", Description: "Operation", Enum: []string{"load", "save", "install", "remove", "rename", "list", "status", "check-update"}},
			"name": {
				Type:        "string",
				Description: "Skill name. For load, use <skill-name> for instructions or <skill-name>/<relative-resource-path> for a bundled text resource. For status and check-update, use the exact workspace directory name (installation.name from list). Status returns changed file paths when a file baseline is available. Omit name in check-update to check all GitHub installations",
			},
			"content":  {Type: "string", Description: "SKILL.md full content with YAML frontmatter (for save)"},
			"url":      {Type: "string", Description: "Skill source for install: 'owner/repo' shorthand (e.g. Tencent/WeChatReading), a full GitHub URL, a raw SKILL.md URL, or a release zip URL"},
			"new_name": {Type: "string", Description: "New skill name (for rename)"},
			"source":   {Type: "string", Description: "Omit for existing workspace/user resolution. Use builtin only for official list/load; builtin load requires a real workflow choice", Enum: []string{"builtin"}},
		},
		Required: []string{"action"},
	},
	EffectScope: EffectScopeMixed,
	ActionEffects: map[string]ToolEffects{
		"":             {LocalRead: true},
		"load":         {LocalRead: true},
		"save":         {LocalWrite: true},
		"install":      {LocalWrite: true, DataEgress: true},
		"remove":       {LocalWrite: true},
		"rename":       {LocalWrite: true},
		"list":         {LocalRead: true},
		"status":       {LocalRead: true},
		"check-update": {LocalRead: true, DataEgress: true},
	},
	Handler:        skillHandler,
	ContextHandler: skillContextHandler,
}

func init() {
	register(SkillTool)
}

func skillHandler(args map[string]any) (CallToolResult, error) {
	return skillContextHandler(context.Background(), args)
}

func skillContextHandler(ctx context.Context, args map[string]any) (CallToolResult, error) {
	source, valid := args["source"].(string)
	if args["source"] != nil && (!valid || source != "" && source != "builtin") {
		return skillError("unknown skill source"), nil
	}
	action, _ := args["action"].(string)
	if source == "builtin" {
		switch action {
		case "load", "":
			return skillLoadBuiltin(ctx, args)
		case "list":
			return skillBuiltinList(), nil
		case "status":
			return skillError("status requires a workspace skill directory"), nil
		case "check-update":
			return skillError("check-update requires a workspace skill installation"), nil
		default:
			return skillError("builtin skills are read-only"), nil
		}
	}
	switch action {
	case "load", "":
		return skillLoad(args)
	case "save":
		return skillSave(args)
	case "install":
		return skillInstall(args)
	case "remove":
		return skillRemove(args)
	case "rename":
		return skillRename(args)
	case "list":
		return skillList(args)
	case "status":
		return skillStatus(args), nil
	case "check-update":
		return skillCheckUpdate(ctx, args), nil
	}
	return CallToolResult{
		Content: []ContentItem{{Type: "text", Text: "unknown action '" + action + "', expected one of: [load, save, install, remove, rename, list, status, check-update]"}},
		IsError: true,
	}, nil
}

func skillError(message string) CallToolResult {
	return CallToolResult{Content: []ContentItem{{Type: "text", Text: message}}, IsError: true}
}

func skillLoadBuiltin(ctx context.Context, args map[string]any) (CallToolResult, error) {
	name, _ := args["name"].(string)
	root, resource, _ := strings.Cut(name, "/")
	if root != util.PluginDevelopmentSkillName {
		return skillError("exact builtin skill name is required"), nil
	}
	operation := "read"
	if resource == "" || resource == "SKILL.md" {
		operation = "load"
	}
	if _, err := util.RequirePluginDevelopment(ctx, operation); err != nil {
		return skillError(err.Error()), nil
	}
	loaded, err := util.LoadBuiltinSkill(name, model.DisabledBuiltinSkills())
	if err != nil {
		return skillError(err.Error()), nil
	}
	if loaded.ResourcePath == "" {
		text := formatSkillContent(loaded)
		if len(text) >= util.MaxToolOutputChars {
			return skillError("builtin skill output exceeds the tool output limit"), nil
		}
		// 成功读取后才记录激活；内置正文不执行用户变量替换，摘要始终对应原文。
		if _, err = util.RequirePluginDevelopment(ctx, "loaded"); err != nil {
			return skillError(err.Error()), nil
		}
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: text}}}, nil
	}
	text := formatSkillResource(loaded)
	if len(text) >= util.MaxToolOutputChars {
		return skillError("builtin skill resource output exceeds the tool output limit"), nil
	}
	return CallToolResult{Content: []ContentItem{{Type: "text", Text: text}}}, nil
}

func skillBuiltinList() CallToolResult {
	var text strings.Builder
	text.WriteString("official skills (source=builtin; workflow choice required before load):\n")
	for _, info := range util.DiscoverBuiltinSkills(model.DisabledBuiltinSkills()) {
		fmt.Fprintf(&text, "- %s: %s (id=%s, version=%s, digest=%s, enabled=%t)\n", info.Name, info.Description, info.ID, info.Version, info.Digest, info.Enabled)
	}
	return CallToolResult{Content: []ContentItem{{Type: "text", Text: text.String()}}}
}

func skillLoad(args map[string]any) (CallToolResult, error) {
	name, _ := args["name"].(string)
	if name == "" {
		return CallToolResult{
			Content: []ContentItem{{Type: "text", Text: "skill name is required"}},
			IsError: true,
		}, nil
	}

	loaded, err := util.LoadSkill(name, model.EnabledUserSkills())
	if err != nil {
		return CallToolResult{
			Content: []ContentItem{{Type: "text", Text: err.Error()}},
			IsError: true,
		}, nil
	}

	var result string
	if loaded.ResourcePath == "" {
		// Variables.Resolve 还会匹配 $NAME 和 ${NAME}。
		// 资源可能包含脚本或模板，因此只解析技能正文，避免误改资源内容。
		loaded.Content = model.Conf.Variables.Load().Resolve(loaded.Content)
		result = formatSkillContent(loaded)
	} else {
		result = formatSkillResource(loaded)
	}
	return CallToolResult{
		Content: []ContentItem{{Type: "text", Text: result}},
	}, nil
}

func formatSkillContent(loaded *util.SkillLoadResult) string {
	var sb strings.Builder
	sb.WriteString(`<skill_content name="`)
	sb.WriteString(html.EscapeString(loaded.Name))
	sb.WriteString(skillMetadataAttributes(loaded))
	sb.WriteString("\">\n\n")
	sb.WriteString(loaded.Content)

	if len(loaded.Resources) > 0 || loaded.ResourcesTruncated {
		sb.WriteString("\n\n<skill_resources")
		if loaded.ResourcesTruncated {
			sb.WriteString(` truncated="true"`)
		}
		sb.WriteString(">\n")
		for _, resource := range loaded.Resources {
			sb.WriteString("  <file>")
			sb.WriteString(html.EscapeString(resource))
			sb.WriteString("</file>\n")
		}
		sb.WriteString("</skill_resources>")
	}

	if location := workspaceSkillLocation(loaded.SkillDir); location != "" {
		sb.WriteString("\n\n<skill_location path=\"")
		sb.WriteString(html.EscapeString(location))
		sb.WriteString("\">\n")
		sb.WriteString("  For this skill directory, use the `file` tool's read-only actions: `read`, `list`, `grep`, and `find`.\n")
		sb.WriteString("</skill_location>")
	}

	sb.WriteString("\n\n</skill_content>")
	return sb.String()
}

func formatSkillResource(loaded *util.SkillLoadResult) string {
	return `<skill_resource skill="` + html.EscapeString(loaded.Name) + `" path="` +
		html.EscapeString(loaded.ResourcePath) + skillMetadataAttributes(loaded) + "\">\n\n" + loaded.Content + "\n\n</skill_resource>"
}

func skillMetadataAttributes(loaded *util.SkillLoadResult) string {
	if loaded.Source != "builtin" {
		return ""
	}
	return `" source="builtin" id="` + html.EscapeString(loaded.ID) + `" version="` +
		html.EscapeString(loaded.Version) + `" digest="` + html.EscapeString(loaded.Digest)
}

func workspaceSkillLocation(skillDir string) string {
	if skillDir == "" {
		return ""
	}
	location, err := filepath.Rel(util.WorkspaceDir, skillDir)
	if err != nil {
		return ""
	}
	location = filepath.ToSlash(location)
	if _, err = resolvePath(location); err != nil {
		return ""
	}
	return location
}

func skillSave(args map[string]any) (CallToolResult, error) {
	name, _ := args["name"].(string)
	if name == "" {
		return CallToolResult{
			Content: []ContentItem{{Type: "text", Text: "skill name is required"}},
			IsError: true,
		}, nil
	}
	content, _ := args["content"].(string)
	if content == "" {
		return CallToolResult{
			Content: []ContentItem{{Type: "text", Text: "skill content is required"}},
			IsError: true,
		}, nil
	}

	if err := util.SaveSkill(name, content); err != nil {
		return CallToolResult{
			Content: []ContentItem{{Type: "text", Text: err.Error()}},
			IsError: true,
		}, nil
	}

	return CallToolResult{
		Content: []ContentItem{{Type: "text", Text: "skill saved: " + name}},
	}, nil
}

func skillInstall(args map[string]any) (CallToolResult, error) {
	rawURL, _ := args["url"].(string)
	if rawURL == "" {
		return CallToolResult{
			Content: []ContentItem{{Type: "text", Text: "url is required for install (owner/repo shorthand, GitHub URL, raw SKILL.md URL, or release zip URL)"}},
			IsError: true,
		}, nil
	}

	result, err := util.InstallSkill(rawURL)
	if err != nil {
		return CallToolResult{
			Content: []ContentItem{{Type: "text", Text: "install failed: " + err.Error()}},
			IsError: true,
		}, nil
	}

	var sb strings.Builder
	fmt.Fprintf(&sb, "installed %d skill(s):\n", len(result.Names))
	for i, name := range result.Names {
		desc := ""
		if i < len(result.Descriptions) {
			desc = result.Descriptions[i]
		}
		sb.WriteString("- **")
		sb.WriteString(name)
		sb.WriteString("**: ")
		sb.WriteString(desc)
		sb.WriteString("\n")
	}
	return CallToolResult{
		Content: []ContentItem{{Type: "text", Text: sb.String()}},
	}, nil
}

func skillRemove(args map[string]any) (CallToolResult, error) {
	name, _ := args["name"].(string)
	if name == "" {
		return CallToolResult{
			Content: []ContentItem{{Type: "text", Text: "skill name is required"}},
			IsError: true,
		}, nil
	}

	if err := util.RemoveSkill(name); err != nil {
		return CallToolResult{
			Content: []ContentItem{{Type: "text", Text: err.Error()}},
			IsError: true,
		}, nil
	}

	return CallToolResult{
		Content: []ContentItem{{Type: "text", Text: "skill removed: " + name}},
	}, nil
}

func skillRename(args map[string]any) (CallToolResult, error) {
	name, _ := args["name"].(string)
	if name == "" {
		return CallToolResult{
			Content: []ContentItem{{Type: "text", Text: "skill name is required"}},
			IsError: true,
		}, nil
	}
	newName, _ := args["new_name"].(string)
	if newName == "" {
		return CallToolResult{
			Content: []ContentItem{{Type: "text", Text: "new skill name is required"}},
			IsError: true,
		}, nil
	}

	if err := util.RenameSkill(name, newName); err != nil {
		return CallToolResult{
			Content: []ContentItem{{Type: "text", Text: err.Error()}},
			IsError: true,
		}, nil
	}

	return CallToolResult{
		Content: []ContentItem{{Type: "text", Text: "skill renamed: " + name + " -> " + newName}},
	}, nil
}

func skillList(_ map[string]any) (CallToolResult, error) {
	skills, err := util.DiscoverSkillInstallations(model.EnabledUserSkills())
	if err != nil {
		return skillError("cannot read skill installation records: " + err.Error()), nil
	}
	if len(skills) == 0 {
		return CallToolResult{
			Content: []ContentItem{{Type: "text", Text: "no skills available"}},
		}, nil
	}

	var sb strings.Builder
	sb.WriteString("available skills:\n")
	for _, s := range skills {
		sb.WriteString("- **")
		sb.WriteString(s.Name)
		sb.WriteString("**: ")
		sb.WriteString(s.Description)
		if s.Installation == nil {
			sb.WriteString(" (installation: unknown)")
		} else {
			installation := *s.Installation
			installation.Files = nil
			metadata, _ := json.Marshal(installation)
			sb.WriteString(" (installation record, not current content verification: ")
			sb.Write(metadata)
			sb.WriteString(")")
			if s.Installation.SourceScope == "manifest-only" {
				sb.WriteString(" [source URL applies only to SKILL.md; retained resources have unknown origin; digest covers the entire installed directory]")
			}
		}
		sb.WriteString("\n")
	}
	return CallToolResult{
		Content: []ContentItem{{Type: "text", Text: sb.String()}},
	}, nil
}

func skillStatus(args map[string]any) CallToolResult {
	name, _ := args["name"].(string)
	status, err := util.CheckSkillInstallation(name)
	if err != nil {
		return skillError("cannot check skill status: " + err.Error())
	}
	encoded, _ := json.Marshal(status)
	return CallToolResult{Content: []ContentItem{{Type: "text", Text: string(encoded)}}}
}

func skillCheckUpdate(ctx context.Context, args map[string]any) CallToolResult {
	name, ok := args["name"].(string)
	if args["name"] != nil && !ok {
		return skillError("invalid skill name")
	}
	results, err := util.CheckSkillUpdates(ctx, name)
	if err != nil {
		return skillError("cannot check skill updates: " + err.Error())
	}
	var result any = results
	if name != "" {
		result = results[0]
	}
	encoded, _ := json.Marshal(result)
	return CallToolResult{Content: []ContentItem{{Type: "text", Text: string(encoded)}}}
}

func skillListDesc() string {
	skills := util.DiscoverSkills(model.EnabledUserSkills())
	if len(skills) == 0 {
		return "No skills are currently available."
	}
	var sb strings.Builder
	sb.WriteString("Available skills:\n")
	for _, s := range skills {
		sb.WriteString("- **")
		sb.WriteString(s.Name)
		sb.WriteString("**: ")
		sb.WriteString(s.Description)
		sb.WriteString("\n")
	}
	return sb.String()
}
