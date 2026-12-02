// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"context"
	"errors"
	"slices"
	"strconv"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	flashcardv2 "github.com/siyuan-note/siyuan/kernel/flashcard"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

// 分段格式可能让同一个空对应多个文本节点；已写入的标记 ID 是它们的共同身份。
func flashcardReviewMarks(node *ast.Node) (ids []string, pending map[*ast.Node]string, err error) {
	if node == nil || node.Type != ast.NodeParagraph && node.Type != ast.NodeHeading {
		return nil, nil, errors.New("mark review requires a paragraph or heading")
	}
	seen := map[string]bool{}
	pending = map[*ast.Node]string{}
	index := 0
	ast.Walk(node, func(n *ast.Node, entering bool) ast.WalkStatus {
		if !entering || n.Type != ast.NodeTextMark || !n.IsTextMarkType("mark") {
			return ast.WalkContinue
		}
		id := n.TextMarkFlashcardOcclusionID
		if id == "" {
			id = flashcardv2.DeterministicID("inline-review-mark", node.ID, strconv.Itoa(index), n.TextMarkTextContent)
			pending[n] = id
		}
		if !seen[id] {
			ids = append(ids, id)
			seen[id] = true
		}
		index++
		return ast.WalkContinue
	})
	return
}

func ChangeFlashcardMarkReview(ctx context.Context, sourceID, blockID, mode string, updatedAt int64, confirmation string) (flashcardv2.MarkReviewResult, error) {
	var empty flashcardv2.MarkReviewResult
	if err := validateFlashcardV2ReorderBlocks([]string{blockID}); err != nil {
		return empty, err
	}
	store, err := requireFlashcardV2Store(ctx, true)
	if err != nil {
		return empty, err
	}
	if err = validateFlashcardV2Source(ctx, store, sourceID); err != nil {
		return empty, err
	}
	bt := treenode.GetBlockTreeInExactBox(blockID, "")
	if bt == nil {
		return empty, ErrBlockNotFound
	}
	tree, _, err := filesys.ReadTreeSnapshot(bt.BoxID, bt.Path)
	if err != nil {
		return empty, err
	}
	node := treenode.GetNodeInTree(tree, blockID)
	if node == nil {
		return empty, ErrBlockNotFound
	}
	if node.Type != ast.NodeParagraph && node.Type != ast.NodeHeading {
		return empty, nil
	}
	ids, _, err := flashcardReviewMarks(node)
	if err != nil {
		return empty, err
	}
	if len(ids) == 0 && mode != "together" {
		return empty, nil
	}
	request := flashcardv2.MarkReviewRequest{SourceID: sourceID, BlockID: blockID, MarkReview: flashcardv2.MarkReview{Mode: mode, MarkIDs: ids}, UpdatedAt: updatedAt, Confirmation: confirmation}
	return store.ChangeMarkReview(ctx, request, func() error {
		// 在编辑事务队列中重新比对标记，只补齐缺失的 ID，避免用预览快照覆盖用户正文。
		op := &Operation{Action: "update", ID: blockID, reviewMarkIDs: append([]string{}, ids...)}
		if err := PerformTransactionSync(&Transaction{DoOperations: []*Operation{op}}); err != nil {
			return err
		}
		if op.Data != nil {
			util.PushReloadProtyle(bt.RootID)
		}
		return nil
	})
}

func (tx *Transaction) prepareFlashcardReviewMarks(op *Operation) *TxErr {
	if err := validateFlashcardV2ReorderBlocks([]string{op.ID}); err != nil {
		return &TxErr{code: TxErrCodePushMsg, msg: err.Error(), id: op.ID}
	}
	tree, err := tx.loadTree(op.ID)
	if err != nil {
		return loadTreeTxErr(op.ID, err)
	}
	node := treenode.GetNodeInTree(tree, op.ID)
	ids, pending, err := flashcardReviewMarks(node)
	if err != nil || !slices.Equal(ids, op.reviewMarkIDs) {
		return &TxErr{code: TxErrCodePushMsg, msg: "flashcard source marks changed", id: op.ID}
	}
	if len(pending) == 0 {
		return nil
	}
	for n, id := range pending {
		n.TextMarkFlashcardOcclusionID = id
	}
	node.SetIALAttr("updated", util.CurrentTimeSecondsStr())
	op.Data = tx.luteEngine.RenderNodeBlockDOM(node)
	tx.nodes[node.ID] = node
	tx.writeTree(tree)
	return nil
}
