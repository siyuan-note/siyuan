// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package sql

import (
	"database/sql"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
	"github.com/siyuan-note/siyuan/kernel/treenode"
)

// 根块删除和移动包括按路径删除、关闭笔记本及整批移动，均在同一事务中清理来源。
func ensurePreRefs(database *sql.DB) error {
	for _, stmt := range []string{
		`CREATE TABLE IF NOT EXISTS pre_refs (id TEXT PRIMARY KEY, box TEXT, root_id TEXT, block_id TEXT, target_box TEXT, kind TEXT, target TEXT, content TEXT, subtype TEXT)`,
		`CREATE INDEX IF NOT EXISTS idx_pre_refs_group ON pre_refs(target_box,kind,target)`,
		`CREATE INDEX IF NOT EXISTS idx_pre_refs_root ON pre_refs(root_id)`,
		`CREATE TRIGGER IF NOT EXISTS delete_pre_refs AFTER DELETE ON blocks WHEN OLD.type='d' BEGIN
 DELETE FROM pre_refs WHERE root_id=OLD.id AND box=OLD.box; END`,
		`CREATE TRIGGER IF NOT EXISTS move_pre_refs AFTER UPDATE OF box ON blocks WHEN OLD.type='d' AND OLD.box<>NEW.box BEGIN
 UPDATE pre_refs SET box=NEW.box WHERE root_id=OLD.id AND box=OLD.box; END`,
	} {
		if _, err := database.Exec(stmt); err != nil {
			return err
		}
	}
	return nil
}

type PreRefSource struct {
	Box, RootID, BlockID, Content, Subtype string
}

// 文档使用预引用后不降低规格，最后一处删除时也需要清空旧行。
func replacePreRefs(tx *sql.Tx, tree *parse.Tree) (err error) {
	if tree.Root.Spec != treenode.PreBlockRefSpec {
		return nil
	}
	if _, err = tx.Exec("DELETE FROM pre_refs WHERE root_id=?", tree.ID); err != nil {
		return err
	}
	ast.Walk(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
		if !entering || !treenode.IsPreBlockRef(n) {
			return ast.WalkContinue
		}
		key, valid := treenode.PreRefKeyOf(n)
		parent := treenode.ParentBlock(n)
		if !valid || parent == nil {
			return ast.WalkContinue
		}
		if IsEncryptedBoxFn != nil && tree.Box != key.Box && (IsEncryptedBoxFn(tree.Box) || IsEncryptedBoxFn(key.Box)) {
			return ast.WalkContinue
		}
		_, err = tx.Exec(`INSERT INTO pre_refs (id,box,root_id,block_id,target_box,kind,target,content,subtype) VALUES (?,?,?,?,?,?,?,?,?)`, ast.NewNodeID(), tree.Box, tree.ID, parent.ID, key.Box, key.Kind, key.Target, n.TextMarkTextContent, n.TextMarkBlockRefSubtype)
		if err != nil {
			return ast.WalkStop
		}
		return ast.WalkContinue
	})
	return
}

// 每个加密库单独查询。普通笔记本共享全局库，只需枚举一次。
func PreRefGroups(scope string) (keys []treenode.PreRefKey, err error) {
	rows, err := queryForBox(scope, "SELECT DISTINCT target_box,kind,target FROM pre_refs")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var key treenode.PreRefKey
		if err = rows.Scan(&key.Box, &key.Kind, &key.Target); err != nil {
			return nil, err
		}
		keys = append(keys, key)
	}
	return keys, rows.Err()
}

func PreRefSources(key treenode.PreRefKey) (sources []PreRefSource, err error) {
	rows, err := queryForBox(key.Box, `SELECT box,root_id,block_id,content,subtype FROM pre_refs
 WHERE target_box=? AND kind=? AND target=? ORDER BY box,root_id,rowid`, key.Box, key.Kind, key.Target)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var s PreRefSource
		if err = rows.Scan(&s.Box, &s.RootID, &s.BlockID, &s.Content, &s.Subtype); err != nil {
			return nil, err
		}
		sources = append(sources, s)
	}
	return sources, rows.Err()
}
