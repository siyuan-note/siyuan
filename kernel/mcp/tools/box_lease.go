// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package tools

import (
	"path/filepath"
	"sort"
	"strings"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/treenode"
)

var encryptedBoxScopedToolNames = map[string]struct{}{
	"asset":     {},
	"attr":      {},
	"block":     {},
	"dailynote": {},
	"document":  {},
	"export":    {},
	"history":   {},
	"image":     {},
	"import":    {},
	"outline":   {},
	"pdf":       {},
	"repo":      {},
	"search":    {},
	"sql":       {},
	"template":  {},
}

func attachEncryptedBoxLeaseResolver(tool *Tool) {
	if tool == nil || tool.BoxLeaseResolver != nil {
		return
	}
	if tool.Name == "notebook" {
		tool.BoxLeaseResolver = resolveNotebookToolBoxLeases
		return
	}
	if tool.Name == "repo" {
		tool.BoxLeaseResolver = resolveRepoToolBoxLeases
		return
	}
	if tool.Name == "database" || tool.Name == "ref" {
		tool.BoxLeaseResolver = func(args map[string]any) []string {
			action, _ := args["action"].(string)
			// 精确批量读取只访问显式指定的索引，不根据输入 ID 探测其他笔记本或申请无关租约。
			if (tool.Name == "database" && (action == "bindings" || action == "rows")) || (tool.Name == "ref" && action == "batch_query") {
				notebook, _ := args["notebook"].(string)
				if notebook = strings.TrimSpace(notebook); notebook != "" && model.IsEncryptedBox(notebook) {
					return []string{notebook}
				}
				return nil
			}
			return resolveEncryptedBoxLeases(args)
		}
		return
	}
	if _, ok := encryptedBoxScopedToolNames[tool.Name]; ok {
		tool.BoxLeaseResolver = resolveEncryptedBoxLeases
	}
}

func resolveNotebookToolBoxLeases(args map[string]any) []string {
	action, _ := args["action"].(string)
	switch action {
	case "list":
		var ret []string
		for _, boxID := range model.ListAllEncryptedBoxIDs() {
			if model.IsBoxUnlocked(boxID) {
				ret = append(ret, boxID)
			}
		}
		return ret
	case "open", "rename", "set_icon":
		id, _ := args["id"].(string)
		return []string{id}
	case "random_icon":
		if id, _ := args["id"].(string); id != "" {
			return []string{id}
		}
		return model.ListAllEncryptedBoxIDs()
	default:
		return nil
	}
}

func resolveRepoToolBoxLeases(args map[string]any) []string {
	action, _ := args["action"].(string)
	if !strings.HasPrefix(action, "file_") {
		return nil
	}
	id, _ := args["id"].(string)
	if id == "" {
		return nil
	}
	boxID, err := model.ResolveRepoFileBoxID(id)
	if err != nil || boxID == "" {
		return nil
	}
	return []string{boxID}
}

func resolveEncryptedBoxLeases(args map[string]any) []string {
	boxIDs := map[string]struct{}{}
	addBoxID := func(boxID string) {
		boxID = strings.TrimSpace(boxID)
		if boxID != "" && model.IsEncryptedBox(boxID) {
			boxIDs[boxID] = struct{}{}
		}
	}
	addObjectID := func(id string) {
		id = strings.TrimSpace(id)
		if !ast.IsNodeIDPattern(id) {
			return
		}
		addBoxID(id)
		if block := treenode.GetBlockTree(id); block != nil {
			addBoxID(block.BoxID)
		}
		if _, boxID := av.FindAttributeViewPath(id); boxID != "" {
			addBoxID(boxID)
		}
	}
	addValue := func(value any, add func(string)) {
		switch typed := value.(type) {
		case string:
			for item := range strings.SplitSeq(typed, ",") {
				add(item)
			}
		case []string:
			for _, item := range typed {
				add(item)
			}
		case []any:
			for _, item := range typed {
				if text, ok := item.(string); ok {
					add(text)
				}
			}
		}
	}

	for _, key := range []string{"notebook", "notebooks", "box", "boxID", "boxIDs"} {
		addValue(args[key], addBoxID)
	}
	for _, key := range []string{
		"id", "ids", "blockID", "blockIDs", "documentID", "documentIDs", "parentID", "parentIDs", "rootID", "rootIDs",
		"nextID", "previousID",
	} {
		addValue(args[key], addObjectID)
	}
	for _, key := range []string{"path", "historyPath"} {
		addValue(args[key], func(pathValue string) {
			for segment := range strings.SplitSeq(filepath.ToSlash(pathValue), "/") {
				addBoxID(segment)
			}
		})
	}

	ret := make([]string, 0, len(boxIDs))
	for boxID := range boxIDs {
		ret = append(ret, boxID)
	}
	sort.Strings(ret)
	return ret
}
