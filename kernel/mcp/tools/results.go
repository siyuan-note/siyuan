// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package tools

import (
	"encoding/json"
	"fmt"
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

func pageData(page, pageSize, total, pageCount int) map[string]any {
	return map[string]any{"page": page, "pageSize": pageSize, "total": total, "pageCount": pageCount, "hasMore": page < pageCount}
}

func stringListProperty(description string) Property {
	return Property{Description: description, AnyOf: []Property{{Type: "string"}, {Type: "array", Items: &Property{Type: "string"}}}}
}
