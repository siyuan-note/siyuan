// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"
	"time"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/html"
	"github.com/88250/lute/parse"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
)

func RenameTag(oldLabel, newLabel string) error {
	_, err := RenameTagWithTransaction(oldLabel, newLabel)
	return err
}

func RenameTagWithTransaction(oldLabel, newLabel string, expected ...*int) (*Transaction, error) {
	return renameTag(oldLabel, newLabel, nil, expected...)
}

func renameTag(oldLabel, newLabel string, beforeCommit func(), expected ...*int) (*Transaction, error) {
	return renameTagChecked(oldLabel, newLabel, beforeCommit, nil, expected...)
}

func RenameTagWithPreview(oldLabel, newLabel string, count *int, ids []string) (*Transaction, error) {
	return renameTagChecked(oldLabel, newLabel, nil, ids, count)
}

func renameTagChecked(oldLabel, newLabel string, beforeCommit func(), ids []string, expected ...*int) (*Transaction, error) {
	if invalidChar := treenode.ContainsMarker(newLabel); invalidChar != "" {
		return nil, fmt.Errorf(Conf.Language(112), invalidChar)
	}
	newLabel = strings.TrimPrefix(newLabel, "/")
	newLabel = strings.TrimSuffix(newLabel, "/")
	newLabel = strings.TrimSpace(newLabel)
	if newLabel == "" {
		return nil, errors.New(Conf.Language(114))
	}
	if oldLabel == newLabel {
		return &Transaction{}, nil
	}
	type result struct {
		tx  *Transaction
		err error
	}
	ret := WithTransactionHistory(func(execute func(*Transaction) error) result {
		sql.FlushQueue()
		before, after := map[string]*parse.Tree{}, map[string]*parse.Tree{}
		sources := map[string][]byte{}
		changed := map[string]bool{}
		docs, err := tagReferenceDocuments(oldLabel)
		if err != nil {
			return result{err: err}
		}
		if len(expected) > 0 && expected[0] != nil && *expected[0] != len(docs) || ids != nil && !slices.Equal(ids, slices.Sorted(maps.Keys(docs))) {
			return result{err: ErrTagPreviewChanged}
		}
		for _, span := range sql.QueryTagSpansByLabel(oldLabel) {
			if changed[span.BlockID] {
				continue
			}
			node, err := tagMutationNode(span.BlockID, before, after, sources)
			if err != nil {
				return result{err: err}
			}
			if node == nil {
				continue
			}
			if err = renameNodeTags(node, oldLabel, newLabel); err != nil {
				return result{err: err}
			}
			changed[span.BlockID] = true
		}
		tx := &Transaction{fromAPI: true, Timestamp: time.Now().UnixMilli(), tagMutationSources: sources,
			tagDateRename: [2]string{oldLabel, newLabel}}
		// 在同一标签事务内验证目标标题及原文快照，避免覆盖并发改名和富文本标题。
		for id, title := range docs {
			root, err := tagMutationNode(id, before, after, sources)
			if err != nil {
				return result{err: err}
			}
			if root == nil || treenode.ReadDocumentTitle(root).Text != title || IsBoxDoc(root.Box, id) {
				return result{err: ErrTagPreviewChanged}
			}
			next := newLabel + strings.TrimPrefix(title, oldLabel)
			if _, _, err = prepareDocRename(after[id], next); err != nil {
				return result{err: err}
			}
			tx.DoOperations = append(tx.DoOperations, &Operation{Action: "setAttrs", ID: id, Data: "{}", tagTitle: [2]string{title, next}})
			tx.UndoOperations = append(tx.UndoOperations, &Operation{Action: "setAttrs", ID: id, Data: "{}", tagTitle: [2]string{next, title}})
		}
		tx.appendTagMutationOperations(before, after, changed)
		if len(tx.DoOperations) == 0 {
			return result{tx: tx}
		}
		if beforeCommit != nil {
			beforeCommit()
		}
		if err := execute(tx); err != nil {
			return result{err: err}
		}
		if err := renameTagSort(oldLabel, newLabel); err != nil {
			logging.LogErrorf("rename tag order failed: %s", err)
		}
		return result{tx: tx}
	})
	return ret.tx, ret.err
}

func renameNodeTags(node *ast.Node, oldLabel, newLabel string) error {
	rename := func(label string) string {
		if label == oldLabel || strings.HasPrefix(label, oldLabel+"/") {
			return newLabel + strings.TrimPrefix(label, oldLabel)
		}
		return label
	}
	if node.Type == ast.NodeDocument {
		tags := strings.Split(node.IALAttr("tags"), ",")
		for i, tag := range tags {
			tags[i] = rename(tag)
		}
		node.SetIALAttr("tags", strings.Join(tags, ","))
		return nil
	}
	nestedBlocks := map[*ast.Node]bool{}
	ast.Walk(node, func(n *ast.Node, entering bool) ast.WalkStatus {
		if entering && n != node && n.IsBlock() && n.ID != "" {
			nestedBlocks[n] = true
			return ast.WalkSkipChildren
		}
		return ast.WalkContinue
	})
	finishRich, err := treenode.MaterializeTableCellRich(node)
	if err != nil {
		return err
	}
	finishTitles := treenode.MaterializeInlineTitles(node)
	ast.Walk(node, func(n *ast.Node, entering bool) ast.WalkStatus {
		if !entering {
			return ast.WalkContinue
		}
		// 富文本单元格和行内标题物化出的临时块使用所属块的事务操作。
		if nestedBlocks[n] {
			return ast.WalkSkipChildren
		}
		if n.Type == ast.NodeTextMark && n.IsTextMarkType("tag") {
			if label := html.UnescapeHTMLStr(n.TextMarkTextContent); rename(label) != label {
				n.TextMarkTextContent = html.EscapeHTMLStr(rename(label))
			}
			if treenode.IsPreBlockRef(n) {
				n.TextMarkPreBlockRefTarget = rename(n.TextMarkPreBlockRefTarget)
			}
		}
		return ast.WalkContinue
	})
	finishTitles()
	return finishRich()
}
