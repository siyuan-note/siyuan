// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"errors"
	"maps"
	"net/url"
	"slices"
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
	return backlinkReferencesInRoot(id, children, box, publish, "", filters...)
}

func backlinkReferencesInRoot(id string, children bool, box string, publish bool, rootID string, filters ...*BacklinkSourceFilter) []*sql.Ref {
	virtual := IsTagBacklink(id)
	definition := id
	if virtual {
		definition = ""
	}
	if box != "" || publish {
		if virtual {
			return nil
		}
		return sql.QueryRefsByDefIDInBox(id, children, box)
	}
	var refs []*sql.Ref
	kind := ""
	var include *bool
	if len(filters) > 0 && filters[0] != nil {
		kind = filters[0].ReferenceKind
		include = filters[0].IncludeSubtags
	}
	labels, targets := map[string]bool{}, map[string]bool{}
	if virtual {
		label, err := url.PathUnescape(id[4:])
		if err != nil || label == "" {
			return nil
		}
		labels[label] = true
		if kind != "tag" {
			bindings, _ := sql.TagTargets(label, "", false)
			for _, v := range bindings {
				if v.DefID != "" {
					targets[v.DefID] = true
				}
			}
		}
	} else {
		targets[id] = true
		if kind != "block" {
			bindings, _ := sql.TagTargets("", id, false)
			for _, v := range bindings {
				labels[v.Label] = true
			}
		}
	}
	if kind != "tag" {
		for def := range targets {
			refs = append(refs, sql.QueryRefsByDefIDInRoot(def, children, rootID, kind == "block")...)
		}
	}
	if kind != "block" {
		for label := range labels {
			tagged, err := sql.TaggedBlocks(label, include != nil && *include, rootID, definition)
			if err != nil {
				continue
			}
			if include == nil && virtual && len(tagged) == 0 && Conf.Editor.Load().TagAsRef {
				if direct, err := sql.HasDirectTag(label); err == nil && !direct {
					tagged, _ = sql.TaggedBlocks(label, true, rootID, definition)
				}
			}
			for _, v := range tagged {
				v.DefBlockID = id
			}
			refs = append(refs, tagged...)
		}
	}
	return refs
}

func tagReferenceDocuments(label string) (map[string]string, error) {
	if label == "" {
		return nil, errPreRefTarget
	}
	rows, err := sql.TagTargets(label, "", true)
	if err != nil {
		return nil, err
	}
	docs := map[string]string{}
	for _, r := range rows {
		if r.DefID == "" {
			continue
		}
		bt := treenode.GetBlockTree(r.DefID)
		// 目标暂时不可读时仍纳入预览，由预览和提交一起阻止部分重命名。
		if bt != nil && (bt.RootID != bt.ID || IsEncryptedBox(bt.BoxID)) {
			continue
		}
		docs[r.DefID] = r.Label
	}
	return docs, nil
}

func GetTagReference(label string, directOnly ...bool) (info apicontract.TagReferenceInfo, err error) {
	if label == "" {
		return info, errPreRefTarget
	}
	sql.FlushQueue()
	info.Direct, err = sql.HasDirectTag(label)
	if err != nil || len(directOnly) > 0 && directOnly[0] {
		return
	}
	docs, err := tagReferenceDocuments(label)
	if err != nil {
		return info, err
	}
	info.TargetIDs = slices.Sorted(maps.Keys(docs))
	if info.TargetIDs == nil {
		info.TargetIDs = []string{}
	}
	info.Documents = len(docs)
	for _, id := range info.TargetIDs {
		bt := treenode.GetBlockTree(id)
		if bt == nil || IsBoxDoc(bt.BoxID, id) || IsEncryptedBox(bt.BoxID) {
			info.Blocked = append(info.Blocked, docs[id])
			continue
		}
		metadata, loadErr := treenode.GetDocumentMetadata(bt.BoxID, id)
		if loadErr != nil {
			return info, loadErr
		}
		if metadata.Title.Format == "inline-ast" || metadata.Title.Text != docs[id] {
			info.Blocked = append(info.Blocked, docs[id])
		}
	}
	return
}

// 输入和后台任务共用目标判定。已关闭目标只保留原笔记本，不按当前笔记本重匹配。
func tagDestination(label, fallback string) (box, id string, ready bool) {
	rows, err := sql.TagTargets(label, "", false)
	if err != nil {
		return fallback, "", false
	}
	for _, entry := range suspendedTags(label) {
		rows = append(rows, sql.TagReference{DefID: entry.ID, TargetBox: entry.Box})
	}
	boxes, defs := map[string]bool{}, map[string]bool{}
	for _, r := range rows {
		if r.DefID != "" {
			if bt := treenode.GetBlockTree(r.DefID); bt != nil {
				if bt.ID != bt.RootID {
					continue
				}
				r.TargetBox = bt.BoxID
			}
			defs[r.DefID] = true
		}
		if r.TargetBox != "" {
			boxes[r.TargetBox] = true
		}
	}
	if len(defs) > 1 || len(boxes) > 1 {
		return fallback, "", false
	}
	box = fallback
	for owner := range boxes {
		box = owner
	}
	if IsEncryptedBox(box) {
		return fallback, "", false
	}
	for target := range defs {
		if bt := treenode.GetBlockTree(target); bt == nil || bt.BoxID != box {
			return box, "", false
		}
		id = target
	}
	return box, id, Conf.Box(box) != nil && treenode.DocumentMetadataState(box) == "ready"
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
		box, def, ready := tagDestination(key.Target, key.Box)
		if key.Box != box {
			changed = true
			key.Box = box
			n.TextMarkPreBlockRefBox = box
		}
		if !ready {
			return ast.WalkContinue
		}
		if def != "" {
			if def != tree.ID {
				replacePreRef(n, def, key.Target)
				changed = true
			}
			return ast.WalkContinue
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
func restoreDeletedTagRefs(box string, ids []string, execute func(*Transaction) error) error {
	if IsEncryptedBox(box) {
		return nil
	}
	removed := map[string]bool{}
	sources := map[string]bool{}
	for _, id := range ids {
		removed[id] = true
		rows, err := sql.TagReferenceRoots(id)
		if err != nil {
			return err
		}
		for _, row := range rows {
			sources[row] = true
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
		treenode.WalkWithInlineTitles(root, func(n *ast.Node, entering bool) ast.WalkStatus {
			if entering && n.IsTextMarkType("tag") && treenode.IsBlockRef(n) && removed[n.TextMarkBlockRefID] {
				n.TextMarkPreBlockRefBox = box
				n.TextMarkPreBlockRefTarget = html.UnescapeHTMLStr(n.TextMarkTextContent)
				n.TextMarkType = strings.Replace(n.TextMarkType, "block-ref", "pre-block-ref", 1)
				n.TextMarkBlockRefID = ""
				n.TextMarkBlockRefSubtype = "d"
				if block := treenode.ParentBlock(n); block != nil {
					changed[block.ID] = true
				}
			}
			return ast.WalkContinue
		})
	}
	tx := &Transaction{fromAPI: true, tagMutationSources: snapshots}
	tx.appendTagMutationOperations(before, after, changed)
	if len(tx.DoOperations) == 0 {
		return nil
	}
	if err := execute(tx); err != nil {
		return err
	}
	for id := range after {
		util.PushReloadProtyle(id)
	}
	return nil
}

var ErrTagPreviewChanged = errors.New("tag reference targets changed")
