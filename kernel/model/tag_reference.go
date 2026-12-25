// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"errors"
	"net/url"
	"strings"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/html"
	"github.com/88250/lute/parse"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

// 标签面板使用独立的视图键，不把标签名当成真实块 ID 写入引用索引。
func IsTagBacklink(id string) bool { return strings.HasPrefix(id, "tag:") }

func backlinkDefinition(id, box string, publish bool) *sql.Block {
	if !IsTagBacklink(id) {
		return sql.GetBlockInBox(id, box)
	}
	if publish || box != "" {
		return nil
	}
	label, err := url.PathUnescape(id[4:])
	if err != nil || label == "" {
		return nil
	}
	return &sql.Block{ID: id, RootID: id, Content: label, Type: "d"}
}

func backlinkReferences(id string, children bool, box string, publish bool, filters ...*BacklinkSourceFilter) []*sql.Ref {
	virtual := IsTagBacklink(id)
	if box != "" || publish {
		if virtual {
			return nil
		}
		return sql.QueryRefsByDefIDInBox(id, children, box)
	}
	var refs []*sql.Ref
	var bindings []sql.TagReference
	labels, targets := map[string]bool{}, map[string]bool{}
	if virtual {
		label, err := url.PathUnescape(id[4:])
		if err != nil || label == "" {
			return nil
		}
		labels[label] = true
		bindings, _ = sql.TagReferences(label, "", false)
		for _, v := range bindings {
			if v.DefID != "" {
				targets[v.DefID] = true
			}
		}
		for def := range targets {
			refs = append(refs, sql.QueryRefsByDefID(def, children)...)
		}
	} else {
		refs = sql.QueryRefsByDefID(id, children)
		bindings, _ = sql.TagReferences("", id, false)
		for _, v := range bindings {
			labels[v.Label] = true
		}
	}
	kind := ""
	var include *bool
	if len(filters) > 0 && filters[0] != nil {
		kind = filters[0].ReferenceKind
		include = filters[0].IncludeSubtags
	}
	// 混合来源在两种筛选下都可见。只排除没有对应普通引用的标签式引用。
	if kind == "block" {
		tagOnly := map[[2]string]bool{}
		for _, v := range bindings {
			tagOnly[[2]string{v.BlockID, v.DefID}] = !v.Mixed
		}
		ordinary := make([]*sql.Ref, 0, len(refs))
		for _, ref := range refs {
			if tagOnly[[2]string{ref.BlockID, ref.DefBlockID}] {
				continue
			}
			ordinary = append(ordinary, ref)
		}
		refs = ordinary
	} else {
		if kind == "tag" {
			refs = nil
		}
		for label := range labels {
			tagged, err := sql.TaggedBlocks(label, include != nil && *include)
			if err != nil {
				continue
			}
			if include == nil && virtual && len(tagged) == 0 && Conf.Editor.Load().TagAsRef {
				tagged, _ = sql.TaggedBlocks(label, true)
			}
			for _, v := range tagged {
				v.DefBlockID = id
			}
			refs = append(refs, tagged...)
		}
	}
	if virtual {
		for _, v := range refs {
			v.DefBlockID = id
		}
	}
	return refs
}

func tagReferenceDocuments(label string) (map[string]string, error) {
	if label == "" {
		return nil, errPreRefTarget
	}
	rows, err := sql.TagReferences(label, "", true)
	if err != nil {
		return nil, err
	}
	docs := map[string]string{}
	for _, r := range rows {
		if r.DefID == "" {
			continue
		}
		bt := treenode.GetBlockTree(r.DefID)
		if bt == nil || bt.RootID != bt.ID || IsEncryptedBox(bt.BoxID) {
			continue
		}
		docs[r.DefID] = r.Label
	}
	return docs, nil
}

func GetTagReference(label string) (apicontract.TagReferenceInfo, error) {
	sql.FlushQueue()
	docs, err := tagReferenceDocuments(label)
	if err != nil {
		return apicontract.TagReferenceInfo{}, err
	}
	tagged, err := sql.TaggedBlocks(label, false)
	return apicontract.TagReferenceInfo{Documents: len(docs), Direct: len(tagged) > 0}, err
}

// 编辑器只在新建标签时附加预引用。粘贴、载入、重建索引时不扫描普通标签进行转换。
func resolveInlineTags(root *ast.Node, tree *parse.Tree) (changed bool) {
	if IsEncryptedBox(tree.Box) {
		return
	}
	ast.Walk(root, func(n *ast.Node, entering bool) ast.WalkStatus {
		if !entering || !treenode.IsPreBlockRef(n) || !n.IsTextMarkType("tag") {
			return ast.WalkContinue
		}
		key, ok := treenode.PreRefKeyOf(n)
		if !ok || key.Kind != "document" || IsEncryptedBox(key.Box) {
			return ast.WalkContinue
		}
		rows, err := sql.TagReferences(key.Target, "", false)
		if err != nil {
			return ast.WalkContinue
		}
		boxes, defs := map[string]bool{}, map[string]bool{}
		for _, r := range rows {
			if r.DefID != "" {
				defs[r.DefID] = true
			} else if r.TargetBox != "" {
				boxes[r.TargetBox] = true
			}
		}
		if len(defs) > 1 || len(boxes) > 1 {
			return ast.WalkContinue
		}
		for id := range defs {
			bt := treenode.GetBlockTree(id)
			if bt == nil || IsEncryptedBox(bt.BoxID) {
				return ast.WalkContinue
			}
			if bt.RootID != tree.ID {
				replacePreRef(n, id, key.Target)
				changed = true
			}
			return ast.WalkContinue
		}
		for box := range boxes {
			if key.Box != box && !IsEncryptedBox(box) {
				changed = true
				key.Box = box
				n.TextMarkPreBlockRefBox = box
			}
		}
		if ids, err := preRefTargetIDs(key); err == nil && len(ids) == 1 && ids[0] != tree.ID {
			replacePreRef(n, ids[0], key.Target)
			changed = true
		}
		return ast.WalkContinue
	})
	return
}

// 仅在确认删除文档后恢复标签式预引用。关闭笔记本或索引暂不可用不能触发恢复。
func restoreDeletedTagRefs(box string, ids []string) error {
	if IsEncryptedBox(box) {
		return nil
	}
	removed := map[string]bool{}
	sources := map[string]bool{}
	for _, id := range ids {
		removed[id] = true
		rows, err := sql.TagReferences("", id, false)
		if err != nil {
			return err
		}
		for _, row := range rows {
			sources[row.RootID] = true
		}
	}
	before, after, snapshots := map[string]*parse.Tree{}, map[string]*parse.Tree{}, map[string][]byte{}
	changed := map[string]bool{}
	for source := range sources {
		if removed[source] {
			continue
		}
		root, err := tagMutationNode(source, before, after, snapshots)
		if err != nil {
			return err
		}
		if root == nil {
			continue
		}
		ast.Walk(root, func(n *ast.Node, entering bool) ast.WalkStatus {
			if entering && n.IsTextMarkType("tag") && treenode.IsBlockRef(n) && removed[n.TextMarkBlockRefID] {
				n.TextMarkPreBlockRefBox = box
				n.TextMarkPreBlockRefTarget = html.UnescapeHTMLStr(n.TextMarkTextContent)
				n.TextMarkType = strings.Replace(n.TextMarkType, "block-ref", "pre-block-ref", 1)
				n.TextMarkBlockRefID = ""
				n.TextMarkBlockRefSubtype = "d"
				changed[treenode.ParentBlock(n).ID] = true
			}
			return ast.WalkContinue
		})
	}
	tx := &Transaction{fromAPI: true, tagMutationSources: snapshots}
	tx.appendTagMutationOperations(before, after, changed)
	if len(tx.DoOperations) == 0 {
		return nil
	}
	if err := PerformTxSync(tx); err != nil {
		return err
	}
	for id := range after {
		util.PushReloadProtyle(id)
	}
	return nil
}

var ErrTagPreviewChanged = errors.New("tag reference targets changed")
