// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package tools

import (
	"archive/zip"
	"errors"
	"path/filepath"

	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

var ImportTool = &Tool{
	Name:        "import",
	Description: "Import operations (absolute local paths). Actions: md(notebook, path), sy(notebook, path) — .sy.zip, data(path) — restore a full data backup zip into the current workspace, overwriting existing files at matching paths while retaining files absent from the backup. data is destructive: use only when the user explicitly requests restoring a backup and approves overwriting current data. md and sy accept one optional destination: parentID, hPath or targetPath. dryRun checks the source and destination without extracting archives or verifying their contents.",
	EffectScope: EffectScopeLocal,
	ActionEffects: map[string]ToolEffects{
		"md":   {LocalWrite: true},
		"sy":   {LocalWrite: true},
		"data": {LocalWrite: true},
	},
	InputSchema: ToolSchema{
		Type: "object",
		Properties: map[string]Property{
			"dryRun":     {Type: "boolean", Description: "Preview md, sy or data without writing. Normal permissions still apply."},
			"parentID":   {Type: "string", Description: "Parent document ID for md or sy. Empty means notebook root."},
			"hPath":      {Type: "string", Description: "Unambiguous display path of the destination document for md or sy."},
			"action":     {Type: "string", Description: "Operation", Enum: []string{"md", "sy", "data"}},
			"notebook":   {Type: "string", Description: "Notebook ID (for md, sy)"},
			"path":       {Type: "string", Description: "Absolute local file path"},
			"targetPath": {Type: "string", Description: "Target internal filesystem path (for md, sy; default /). This is the ID-based path like /2022...ws.sy, not hPath."},
		},
		Required: []string{"action"},
	},
	Handler: importHandler,
}

func init() {
	register(ImportTool)
}

func importHandler(args map[string]any) (CallToolResult, error) {
	action, _ := args["action"].(string)
	if action != "md" && action != "sy" && action != "data" {
		return blockToolError("unknown action '" + action + "', expected one of: [md, sy, data]")
	}
	filePath, _ := args["path"].(string)
	if filePath == "" {
		return blockToolError("path is required")
	}
	absPath, err := filepath.Abs(filePath)
	if err != nil {
		return blockToolError("resolve path failed: " + err.Error())
	}
	notebook, _ := args["notebook"].(string)
	data := map[string]any{"action": action, "path": filePath}
	var targetPath string
	if action != "data" {
		if notebook == "" {
			return blockToolError("notebook is required")
		}
		targetPath, err = importTargetPath(notebook, args)
		if err != nil {
			return documentTargetFailure(err), nil
		}
		data["notebook"], data["targetPath"] = notebook, targetPath
	} else {
		for _, key := range []string{"targetPath", "hPath", "parentID"} {
			if _, set := args[key]; set {
				return blockToolError("data restores the workspace and does not accept a document destination")
			}
		}
		data["overwriteMatchingFiles"] = true
	}
	if args["dryRun"] == true {
		if action != "data" {
			if err = model.ValidateImportFromLocalPath(notebook, absPath, targetPath); err != nil {
				return blockToolError(err.Error())
			}
		}
		if action != "md" {
			archive, openErr := zip.OpenReader(absPath)
			if openErr != nil {
				return blockToolError(openErr.Error())
			}
			archive.Close()
			data["archiveEntries"] = len(archive.File)
		}
		return previewResult(action, data)
	}

	var message string
	switch action {
	case "md":
		err = model.ImportFromLocalPath(notebook, absPath, targetPath)
		message = "markdown imported to notebook " + notebook
	case "sy":
		err = model.ImportSY(absPath, notebook, targetPath)
		message = "sy archive imported to notebook " + notebook
	case "data":
		err = model.ImportData(absPath)
		message = "data backup imported"
	}
	if err != nil {
		return blockToolError("import " + action + " failed: " + err.Error())
	}
	if action != "data" {
		util.PushReloadFiletree()
	}
	return textResult(message, data), nil
}

func importTargetPath(notebook string, args map[string]any) (string, error) {
	parent, byID := args["parentID"]
	hPath, byName := args["hPath"]
	internal, byPath := args["targetPath"]
	if byID && byName || byPath && (byID || byName) {
		return "", errors.New("choose only one of parentID, hPath or targetPath")
	}
	if !byID && !byName {
		if path, ok := internal.(string); ok && path != "" {
			return path, nil
		}
		return "/", nil
	}
	// path 是本地源文件，不能当作文档路径交给目标解析器。
	selector := map[string]any{}
	if byID {
		selector["parentID"] = parent
	} else {
		selector["path"] = hPath
	}
	target, err := resolveDocumentTarget(notebook, selector, false, false)
	if err != nil {
		return "", err
	}
	return target.path, nil
}
