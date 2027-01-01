// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"maps"
	"sort"
	"strings"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

// 将通过来源过滤的整篇文档条目展开为可独立排序的引用，保留列表项和标题等局部上下文。
func expandBacklinkDocumentEntries(blocks []*Block, refs []*sql.Ref, defRootID string, keywords []string,
	boxID string, originalRefBlockIDs map[string]string, mode int, accessible func(string) bool, filters ...*BacklinkSourceFilter) []*Block {
	if mode != 1 && mode != 2 {
		return blocks
	}
	var result []*Block
	for _, block := range blocks {
		if block.Type != "NodeDocument" || originalRefBlockIDs[block.ID] == "" {
			result = append(result, block)
			continue
		}
		var documentRefs []*sql.Ref
		for _, ref := range refs {
			if ref.RootID == block.ID {
				documentRefs = append(documentRefs, ref)
			}
		}
		entries, _, _, mappings := buildLinkRefsInBoxWithDocumentGrouping(defRootID, removeDuplicatedRefs(documentRefs), keywords, boxID, false, accessible, filters...)
		maps.Copy(originalRefBlockIDs, mappings)
		result = append(result, entries...)
	}
	return result
}

// 标签汇总还包含没有定义块 ID 的历史标签和预引用，用实际命中的完整标签名定位锚文本。
func backlinkAnchorTarget(ref *sql.Ref) string {
	if ref.Type == "tag" {
		return "tag:" + ref.Content
	}
	return ref.DefBlockID
}

func matchedBacklinkAnchor(n *ast.Node, targets map[string]bool) (string, bool) {
	if n.Type == ast.NodeTextMark && n.IsTextMarkType("tag") {
		text := util.UnescapeHTML(n.TextMarkTextContent)
		return text, targets["tag:"+text]
	}
	id, text, _ := treenode.GetBlockRef(n)
	return text, id != "" && targets[id]
}

// 在渲染高亮前提取每个展示条目内首个命中引用的锚文本，保留父块合并后的正文顺序。
func backlinkAnchorSortKeys(blocks []*Block, tree *parse.Tree, refs []*sql.Ref, originalRefBlockIDs map[string]string, mode int) map[string]string {
	if mode != 1 && mode != 2 {
		return nil
	}
	matched := map[string]map[string]bool{}
	for _, ref := range refs {
		if matched[ref.BlockID] == nil {
			matched[ref.BlockID] = map[string]bool{}
		}
		matched[ref.BlockID][backlinkAnchorTarget(ref)] = true
	}
	keys := map[string]string{}
	for _, block := range blocks {
		node := treenode.GetNodeInTree(tree, block.ID)
		if node == nil {
			continue
		}
		nodes, _ := getBacklinkRenderNodes(node, originalRefBlockIDs)
		found := false
		for _, root := range nodes {
			treenode.WalkWithInlineTitles(root, func(n *ast.Node, entering bool) ast.WalkStatus {
				if !entering || n.Type != ast.NodeTextMark && n.Type != ast.NodeBlockRef {
					return ast.WalkContinue
				}
				parent := treenode.ParentBlock(n)
				if parent == nil {
					return ast.WalkContinue
				}
				text, ok := matchedBacklinkAnchor(n, matched[parent.ID])
				if !ok {
					return ast.WalkContinue
				}
				keys[block.ID] = strings.TrimSpace(text)
				found = true
				return ast.WalkStop
			})
			if found {
				break
			}
		}
	}
	return keys
}

// 以正文顺序为稳定次序，缺少锚文本的条目在升序和降序中均置后。
func sortBacklinksByAnchor(backlinks []*Backlink, keys map[string]string, mode int) {
	if mode != 1 && mode != 2 {
		return
	}
	sort.SliceStable(backlinks, func(i, j int) bool {
		a, b := keys[backlinks[i].ID], keys[backlinks[j].ID]
		if a == "" || b == "" {
			return a != "" && b == ""
		}
		if mode == 2 {
			a, b = b, a
		}
		return util.NaturalCompare(a, b) && !util.NaturalCompare(b, a)
	})
}
