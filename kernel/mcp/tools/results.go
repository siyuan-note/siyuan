// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package tools

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"

	"github.com/88250/lute/ast"
)

func textResult(text string, data map[string]any) CallToolResult {
	return CallToolResult{Content: []ContentItem{{Type: "text", Text: text}}, StructuredContent: data, StructuredContentSet: true}
}

func previewResult(action string, data map[string]any) (CallToolResult, error) {
	data["dryRun"] = true
	data["action"] = action
	encoded, err := json.Marshal(data)
	if err != nil {
		return CallToolResult{}, err
	}
	return textResult(string(encoded), data), nil
}

func readBatchIDs(args map[string]any, key string) ([]string, error) {
	var ids []string
	switch values := args[key].(type) {
	case []string:
		ids = values
	case []any:
		for _, value := range values {
			id, _ := value.(string)
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 || len(ids) > 100 {
		return nil, fmt.Errorf("%s must contain 1-100 IDs", key)
	}
	for _, id := range ids {
		if !ast.IsNodeIDPattern(id) {
			return nil, fmt.Errorf("invalid ID in %s", key)
		}
	}
	return ids, nil
}

func positiveInt(args map[string]any, key string, fallback int) (int, error) {
	value, found := args[key]
	if !found {
		return fallback, nil
	}
	n, ok := toInt(value)
	f, isFloat := value.(float64)
	if !ok || n < 1 || isFloat && float64(n) != f {
		return 0, fmt.Errorf("%s must be a positive integer", key)
	}
	return n, nil
}

// CheckOption 校验只接受固定编号的参数，供 MCP 和 CLI 共用。其他数字必须报错，不能当作默认值处理。
func CheckOption(name string, value int, allowed ...int) error {
	if slices.Contains(allowed, value) {
		return nil
	}
	return optionError(name, allowed)
}

func optionError(name string, allowed []int) error {
	return fmt.Errorf("%s must be one of %s", name, strings.Join(strings.Fields(strings.Trim(fmt.Sprint(allowed), "[]")), ", "))
}

// optionInt 读取只接受固定编号的整数参数，未传入时使用调用方指定的默认值。
func optionInt(args map[string]any, key string, fallback int, allowed ...int) (int, error) {
	value, found := args[key]
	if !found {
		return fallback, nil
	}
	n, ok := toInt(value)
	switch v := value.(type) {
	case float64:
		ok = float64(n) == v
	case float32:
		ok = float32(n) == v
	case int64:
		ok = int64(n) == v
	}
	if !ok {
		return 0, optionError(key, allowed)
	}
	return n, CheckOption(key, n, allowed...)
}

func pageData(page, pageSize, total, pageCount int) map[string]any {
	return map[string]any{"page": page, "pageSize": pageSize, "total": total, "pageCount": pageCount, "hasMore": page < pageCount}
}

func stringListProperty(description string) Property {
	return Property{Description: description, AnyOf: []Property{{Type: "string"}, {Type: "array", Items: &Property{Type: "string"}}}}
}
