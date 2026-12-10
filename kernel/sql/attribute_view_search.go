// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package sql

import (
	"database/sql"
	"errors"
	"fmt"
	"os"
	"unicode/utf8"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/treenode"
)

const liveAttributeViewSearchContentStat = "live_attribute_view_search_content"

type indexedAttributeViewBlock struct {
	rowID         int64
	id, box, path string
}

// 旧索引含没有主键记录的字段值；从文档及数据库源刷新对应的块行，保留其它索引表。
func migrateAttributeViewSearchContent() error {
	tx, err := beginTx()
	if err != nil {
		return err
	}
	defer tx.Rollback()
	defer closeTxPreparedStmts(tx)
	var migrated bool
	if err = tx.QueryRow("SELECT EXISTS (SELECT 1 FROM stat WHERE key = ?)", liveAttributeViewSearchContentStat).Scan(&migrated); err != nil || migrated {
		return err
	}
	blocks, err := indexedAttributeViewBlocks(tx)
	if err != nil {
		return err
	}
	var sourceErrors error
	var tree *parse.Tree
	var box, path string
	for _, block := range blocks {
		if IsEncryptedBoxFn != nil && IsEncryptedBoxFn(block.box) {
			continue
		}
		if box != block.box || path != block.path {
			box, path = block.box, block.path
			tree, _, err = filesys.ReadTreeSnapshot(box, path)
			if err != nil {
				tree = nil
				if !errors.Is(err, os.ErrNotExist) {
					sourceErrors = errors.Join(sourceErrors, fmt.Errorf("read database carrier [%s%s]: %w", box, path, err))
				}
			}
		}
		if tree == nil {
			continue
		}
		node := treenode.GetNodeInTree(tree, block.id)
		if node == nil || node.Type != ast.NodeAttributeView || node.AttributeViewID == "" {
			continue
		}
		text, readErr := readAttributeViewSearchContent(node.AttributeViewID, "")
		if readErr != nil {
			if !errors.Is(readErr, av.ErrViewNotFound) {
				sourceErrors = errors.Join(sourceErrors, readErr)
			}
			continue
		}
		if err = writeAttributeViewSearchContent(tx, block.rowID, text); err != nil {
			return err
		}
	}
	if sourceErrors == nil {
		if err = putStat(tx, liveAttributeViewSearchContentStat, "1"); err != nil {
			return err
		}
	}
	return errors.Join(commitTx(tx), sourceErrors)
}

func readAttributeViewSearchContent(avID, boxID string) (string, error) {
	view, err := av.ParseAttributeViewForIndexInBox(avID, boxID)
	if err != nil {
		return "", err
	}
	if view == nil {
		return "", av.ErrViewNotFound
	}
	return view.SearchContent(), nil
}

func writeAttributeViewSearchContent(tx *sql.Tx, rowID int64, text string) error {
	content := normalizeBlockSearchText(text)
	if err := execStmtTx(tx, "UPDATE blocks_fts SET content = ? WHERE rowid = ? AND content IS NOT ?", content, rowID, content); err != nil {
		return err
	}
	return execStmtTx(tx, "UPDATE blocks SET content = ?, length = ? WHERE rowid = ? AND content IS NOT ?",
		content, utf8.RuneCountInString(text), rowID, content)
}

func indexedAttributeViewBlocks(tx *sql.Tx) (blocks []indexedAttributeViewBlock, err error) {
	rows, err := tx.Query("SELECT rowid, id, box, path FROM blocks WHERE type = 'av' ORDER BY box, path")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var block indexedAttributeViewBlock
		if err = rows.Scan(&block.rowID, &block.id, &block.box, &block.path); err != nil {
			return nil, err
		}
		blocks = append(blocks, block)
	}
	return blocks, rows.Err()
}
