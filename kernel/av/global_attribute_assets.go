// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package av

import (
	"encoding/json"
	"strings"

	"github.com/88250/lute/ast"
)

// 资源扫描和重命名无需读取属性库。带类型的属性名使独立文档及历史版本也能解析链接。
func VisitGlobalAttributeLinks(node *ast.Node, visit func(string) string) {
	if !node.IsBlock() {
		return
	}
	for _, pair := range node.KramdownIAL {
		if len(pair) != 2 || !strings.HasPrefix(pair[0], GlobalAttributePrefix) {
			continue
		}
		kind, id, ok := strings.Cut(strings.TrimPrefix(pair[0], GlobalAttributePrefix), "-")
		if !ok || !ast.IsNodeIDPattern(id) {
			continue
		}
		var payload any
		raw := node.IALAttr(pair[0])
		changed := false
		link := func(path *string) {
			if *path == "" {
				return
			}
			if next := visit(*path); next != *path {
				*path = next
				changed = true
			}
		}
		switch kind {
		case "masset":
			var assets []*ValueAsset
			if json.Unmarshal([]byte(raw), &assets) != nil {
				continue
			}
			for _, asset := range assets {
				if asset != nil {
					link(&asset.Content)
				}
			}
			payload = assets
		case "url":
			var url ValueURL
			if json.Unmarshal([]byte(raw), &url) != nil {
				continue
			}
			link(&url.Content)
			payload = url
		case "text":
			var text ValueText
			if json.Unmarshal([]byte(raw), &text) != nil || text.Rich == nil {
				continue
			}
			value := &Value{Type: KeyTypeText, Text: &text}
			tree, err := RichValueTree(value)
			if err != nil || tree == nil {
				continue
			}
			ast.Walk(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
				if !entering {
					return ast.WalkContinue
				}
				switch {
				case n.Type == ast.NodeLinkDest:
					dest := n.TokensStr()
					link(&dest)
					n.Tokens = []byte(dest)
				case n.IsTextMarkType("a"):
					link(&n.TextMarkAHref)
				}
				return ast.WalkContinue
			})
			if changed && SetRichValueTree(value, tree) != nil {
				continue
			}
			payload = value.Text
		default:
			continue
		}
		if changed {
			if data, err := json.Marshal(payload); err == nil {
				node.SetIALAttr(pair[0], string(data))
			}
		}
	}
}
