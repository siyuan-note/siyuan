// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"encoding/json"
	"maps"
	"slices"
	"strings"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/av"
)

func visibleGlobalAttributeNames(boxID, blockID string) map[string]bool {
	if boxID == "" {
		bt, err := ResolveGlobalAttributeBlock(blockID, "")
		if err != nil {
			return nil
		}
		boxID = bt.BoxID
	}
	if !IsEncryptedBox(boxID) {
		boxID = ""
	}
	catalog, err := av.ReadGlobalAttributeCatalog(boxID)
	visible := map[string]bool{}
	if err == nil {
		for _, field := range catalog.Fields {
			if field.ShowInDOM && field.Attribute == "" {
				visible[av.GlobalAttributeName(&field)] = true
			}
		}
	}
	return visible
}

// 仅在生成编辑器 DOM 时屏蔽内部字段；恢复原切片，以免内存中的树或后续落盘丢失属性。
func hideGlobalAttributeDOM(boxID string, published bool, nodes ...*ast.Node) func() {
	original := map[*ast.Node][][]string{}
	var visible map[string]bool
	for _, root := range nodes {
		ast.Walk(root, func(n *ast.Node, entering bool) ast.WalkStatus {
			if !entering {
				return ast.WalkContinue
			}
			for _, pair := range n.KramdownIAL {
				if len(pair) != 2 || !strings.HasPrefix(pair[0], av.GlobalAttributePrefix) {
					continue
				}
				if !published && visible == nil {
					visible = visibleGlobalAttributeNames(boxID, n.ID)
				}
				if !visible[pair[0]] {
					original[n] = n.KramdownIAL
					n.KramdownIAL = slices.DeleteFunc(slices.Clone(n.KramdownIAL), func(p []string) bool {
						return len(p) == 2 && strings.HasPrefix(p[0], av.GlobalAttributePrefix) && !visible[p[0]]
					})
					break
				}
			}
			return ast.WalkContinue
		})
	}
	return func() {
		for n, ial := range original {
			n.KramdownIAL = ial
		}
	}
}

func globalAttributeDOMMap(attrs map[string]string, boxID, blockID string) map[string]string {
	for name := range attrs {
		if strings.HasPrefix(name, av.GlobalAttributePrefix) {
			visible := visibleGlobalAttributeNames(boxID, blockID)
			next := maps.Clone(attrs)
			maps.DeleteFunc(next, func(name, value string) bool {
				return strings.HasPrefix(name, av.GlobalAttributePrefix) && !visible[name]
			})
			return next
		}
	}
	return attrs
}

// 编辑器只提交可见字段，内容编辑时以同一块已保存的全局属性为准。
func preserveGlobalAttributes(old, replacement *ast.Node) {
	saved := globalAttributeSnapshot{}
	saved.collect(old, true)
	saved.restore(replacement)
}

type globalAttributeSnapshot map[string][][]string

// 复制块的 DOM 只包含可见属性。首次插入时从同一文档取值，重做时复用该快照。
func (op *Operation) restoreInsertedGlobalAttributes(source, inserted *ast.Node, box string) {
	if copies, ok := op.Context["globalAttributeCopies"].(string); ok && op.restoredGlobalAttributes == nil {
		var ids map[string]string
		if err := json.Unmarshal([]byte(copies), &ids); err == nil {
			snapshot := globalAttributeSnapshot{}
			ast.Walk(source, func(n *ast.Node, entering bool) ast.WalkStatus {
				if id := ids[n.ID]; entering && id != "" && n.IsBlock() {
					snapshot[id] = nil
					snapshot.collectNode(id, n)
				}
				return ast.WalkContinue
			})
			op.restoredGlobalAttributes = map[string]globalAttributeSnapshot{box: snapshot}
		}
	}
	op.restoredGlobalAttributes[box].restore(inserted)
}

func (saved globalAttributeSnapshot) collectNode(id string, n *ast.Node) {
	for _, p := range n.KramdownIAL {
		if len(p) == 2 && strings.HasPrefix(p[0], av.GlobalAttributePrefix) {
			saved[id] = append(saved[id], slices.Clone(p))
		}
	}
}

func (saved globalAttributeSnapshot) collect(old *ast.Node, includeEmpty bool) {
	ast.Walk(old, func(n *ast.Node, entering bool) ast.WalkStatus {
		if entering && n.ID != "" {
			if includeEmpty {
				saved[n.ID] = nil
			}
			saved.collectNode(n.ID, n)
		}
		return ast.WalkContinue
	})
}

func (saved globalAttributeSnapshot) restore(replacement *ast.Node) {
	if len(saved) == 0 {
		return
	}
	ast.Walk(replacement, func(n *ast.Node, entering bool) ast.WalkStatus {
		if attrs, exists := saved[n.ID]; entering && exists {
			n.KramdownIAL = slices.DeleteFunc(n.KramdownIAL, func(p []string) bool { return len(p) == 2 && strings.HasPrefix(p[0], av.GlobalAttributePrefix) })
			for _, pair := range attrs {
				n.KramdownIAL = append(n.KramdownIAL, slices.Clone(pair))
			}
		}
		return ast.WalkContinue
	})
}

func (tx *Transaction) captureDeletedGlobalAttributes(node *ast.Node, box string) {
	if len(tx.UndoOperations) == 0 {
		return
	}
	saved := tx.deletedGlobalAttributes[box]
	if saved == nil {
		saved = globalAttributeSnapshot{}
	}
	saved.collect(node, false)
	if len(saved) == 0 {
		return
	}
	if tx.deletedGlobalAttributes == nil {
		tx.deletedGlobalAttributes = map[string]globalAttributeSnapshot{}
		for _, inverse := range tx.UndoOperations {
			switch inverse.Action {
			case "insert", "appendInsert", "prependInsert", "update":
				inverse.restoredGlobalAttributes = tx.deletedGlobalAttributes
			}
		}
	}
	tx.deletedGlobalAttributes[box] = saved
}
