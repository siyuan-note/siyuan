// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package sql

import (
	"database/sql"
	"sync/atomic"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

// 根块删除和移动包括按路径删除、关闭笔记本及整批移动，均在同一事务中清理来源。
func ensurePreRefs(database *sql.DB) error {
	for _, stmt := range []string{
		`CREATE TABLE IF NOT EXISTS tag_refs (root_id TEXT, block_id TEXT, label TEXT, target_box TEXT, def_id TEXT, mixed INTEGER)`,
		`CREATE INDEX IF NOT EXISTS idx_tag_refs_root ON tag_refs(root_id)`,
		`CREATE INDEX IF NOT EXISTS idx_tag_refs_label ON tag_refs(label)`,
		`CREATE INDEX IF NOT EXISTS idx_tag_refs_source ON tag_refs(block_id,def_id)`,
		`CREATE INDEX IF NOT EXISTS idx_tag_refs_def ON tag_refs(def_id)`,
		`CREATE TRIGGER IF NOT EXISTS delete_tag_refs AFTER DELETE ON blocks WHEN OLD.type='d' BEGIN
 DELETE FROM tag_refs WHERE root_id=OLD.id; END`,
		`CREATE TABLE IF NOT EXISTS pre_refs (id TEXT PRIMARY KEY, box TEXT, root_id TEXT, block_id TEXT, target_box TEXT, kind TEXT, target TEXT, content TEXT, subtype TEXT, is_tag INTEGER NOT NULL DEFAULT 0)`,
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
	// 已存在的预引用索引没有来源类型。按块和同名标记数回填，避免影响同一块中的普通预引用。
	var hasTag int
	if err := database.QueryRow("SELECT count(*) FROM pragma_table_info('pre_refs') WHERE name='is_tag'").Scan(&hasTag); err != nil {
		return err
	}
	if hasTag == 0 {
		tx, err := database.Begin()
		if err != nil {
			return err
		}
		defer tx.Rollback()
		if _, err = tx.Exec("ALTER TABLE pre_refs ADD COLUMN is_tag INTEGER NOT NULL DEFAULT 0"); err != nil {
			return err
		}
		if _, err = tx.Exec(`UPDATE pre_refs AS p SET is_tag=1 WHERE kind='document' AND
            (SELECT count(*) FROM tag_refs t WHERE t.block_id=p.block_id AND t.target_box=p.target_box AND t.label=p.target) >
            (SELECT count(*) FROM pre_refs q WHERE q.root_id=p.root_id AND q.block_id=p.block_id AND q.target_box=p.target_box AND q.kind=p.kind AND q.target=p.target AND q.rowid<p.rowid)`); err != nil {
			return err
		}
		return tx.Commit()
	}
	return nil
}

type PreRefSource struct {
	Tag                                             bool
	Box, RootID, BlockID, Content, Subtype, Context string
}

// 面板只订阅普通笔记本的索引变化。待 SQL 事务提交后合并通知，不向窗口发送标题或来源。
var preRefDockChanged atomic.Bool

func TakePreRefDockChange() bool {
	return preRefDockChanged.Swap(false)
}

// 文档使用预引用后不降低规格，最后一处删除时也需要清空旧行。
func replacePreRefs(tx *sql.Tx, tree *parse.Tree) (err error) {
	if tree.Root.Spec != treenode.PreBlockRefSpec {
		return nil
	}
	if IsEncryptedBoxFn != nil && !IsEncryptedBoxFn(tree.Box) {
		preRefDockChanged.Store(true)
	}
	if _, err = tx.Exec("DELETE FROM tag_refs WHERE root_id=?", tree.ID); err != nil {
		return err
	}
	if _, err = tx.Exec("DELETE FROM pre_refs WHERE root_id=?", tree.ID); err != nil {
		return err
	}
	// refs 已按来源和目标去重。单独记录同一块中是否还存在指向同一目标的普通引用。
	ordinary := map[[2]string]bool{}
	var tags []TagReference
	allowTags := IsEncryptedBoxFn == nil || !IsEncryptedBoxFn(tree.Box)
	treenode.WalkWithInlineTitles(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
		if entering && allowTags && treenode.IsBlockRef(n) && !n.IsTextMarkType("tag") {
			if parent := treenode.ParentBlock(n); parent != nil {
				ordinary[[2]string{parent.ID, n.TextMarkBlockRefID}] = true
			}
		}
		if entering && allowTags && n.IsTextMarkType("tag") {
			target, def := "", ""
			if key, valid := treenode.PreRefKeyOf(n); valid && key.Kind == "document" {
				target = key.Box
			} else if treenode.IsBlockRef(n) && ast.IsNodeIDPattern(n.TextMarkBlockRefID) {
				def = n.TextMarkBlockRefID
			}
			if parent := treenode.ParentBlock(n); parent != nil && (def != "" || target != "") && (target == "" || IsEncryptedBoxFn == nil || !IsEncryptedBoxFn(target)) {
				tags = append(tags, TagReference{RootID: tree.ID, BlockID: parent.ID, Label: util.UnescapeHTML(n.TextMarkTextContent), TargetBox: target, DefID: def})
			}
		}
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
		_, err = tx.Exec(`INSERT INTO pre_refs (id,box,root_id,block_id,target_box,kind,target,content,subtype,is_tag) VALUES (?,?,?,?,?,?,?,?,?,?)`, ast.NewNodeID(), tree.Box, tree.ID, parent.ID, key.Box, key.Kind, key.Target, n.TextMarkTextContent, n.TextMarkBlockRefSubtype, n.IsTextMarkType("tag"))
		if err != nil {
			return ast.WalkStop
		}
		return ast.WalkContinue
	})
	if err != nil {
		return err
	}
	for _, tag := range tags {
		if _, err = tx.Exec("INSERT INTO tag_refs VALUES (?,?,?,?,?,?)", tree.ID, tag.BlockID, tag.Label, tag.TargetBox, tag.DefID, ordinary[[2]string{tag.BlockID, tag.DefID}]); err != nil {
			return err
		}
	}
	return
}

// 按来源笔记本分开计数，便于汇总前剔除已关闭或不可见的来源。空作用域只访问普通索引。
func CountPreRefGroups() (map[treenode.PreRefKey]map[string]int, error) {
	rows, err := queryForBox("", "SELECT target_box,kind,target,box,count(*) FROM pre_refs GROUP BY target_box,kind,target,box")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	groups := map[treenode.PreRefKey]map[string]int{}
	for rows.Next() {
		var key treenode.PreRefKey
		var box string
		var count int
		if err = rows.Scan(&key.Box, &key.Kind, &key.Target, &box, &count); err != nil {
			return nil, err
		}
		if groups[key] == nil {
			groups[key] = map[string]int{}
		}
		groups[key][box] = count
	}
	return groups, rows.Err()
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

// 补全仅取计数，不逐处读取文档路径和来源正文。
func PreRefCount(key treenode.PreRefKey) (int, error) {
	rows, err := queryForBox(key.Box, "SELECT count(*) FROM pre_refs WHERE target_box=? AND kind=? AND target=?", key.Box, key.Kind, key.Target)
	if err != nil {
		return 0, err
	}
	defer rows.Close()
	var count int
	if rows.Next() {
		err = rows.Scan(&count)
	}
	if err != nil {
		return 0, err
	}
	return count, rows.Err()
}

// 只查来源所在的索引库。优先同名、当前笔记本及已多次使用的分组，保留大小写不同的独立标题。
func RelatedPreRefs(key treenode.PreRefKey) ([]treenode.PreRefKey, error) {
	rows, err := queryForBox(key.Box, `SELECT target_box, target FROM pre_refs
 WHERE kind='document' AND instr(lower(target),lower(?))>0 AND NOT (target_box=? AND target=?)
 GROUP BY target_box,target ORDER BY (target=?) DESC,(target_box=?) DESC,count(*) DESC,target,target_box LIMIT 24`,
		key.Target, key.Box, key.Target, key.Target, key.Box)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var keys []treenode.PreRefKey
	for rows.Next() {
		other := treenode.PreRefKey{Kind: "document"}
		if err = rows.Scan(&other.Box, &other.Target); err != nil {
			return nil, err
		}
		keys = append(keys, other)
	}
	return keys, rows.Err()
}

func PreRefSources(key treenode.PreRefKey) (sources []PreRefSource, err error) {
	return preRefSources(key, false)
}

func PreRefSourcesWithContext(key treenode.PreRefKey) ([]PreRefSource, error) {
	return preRefSources(key, true)
}

func preRefSources(key treenode.PreRefKey, context bool) (sources []PreRefSource, err error) {
	column := "''"
	if context {
		column = `coalesce((SELECT content FROM blocks b WHERE b.id=p.block_id AND b.box=p.box AND b.root_id=p.root_id),'')`
	}
	rows, err := queryForBox(key.Box, `SELECT box,root_id,block_id,content,subtype,is_tag,`+column+` FROM pre_refs p
 WHERE target_box=? AND kind=? AND target=? ORDER BY box,root_id,rowid`, key.Box, key.Kind, key.Target)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var s PreRefSource
		if err = rows.Scan(&s.Box, &s.RootID, &s.BlockID, &s.Content, &s.Subtype, &s.Tag, &s.Context); err != nil {
			return nil, err
		}
		sources = append(sources, s)
	}
	return sources, rows.Err()
}
