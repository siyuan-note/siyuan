// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package sql

import (
	"strings"

	"github.com/siyuan-note/siyuan/kernel/util"
)

type TagReference struct {
	RootID, BlockID, Label, TargetBox, DefID string
	Mixed                                    bool
}

// 索引只记录实际携带引用的标签。普通标签仅从 spans 中读取，不参与目标选择。
func TagTargets(label, defID string, descendants bool) ([]TagReference, error) {
	// 面板展开以及输入时只需要不同的目标，不必把每一处同名标签都加载到内存。
	stmt := "SELECT DISTINCT label,target_box,def_id FROM tag_refs WHERE "
	arg := defID
	if defID != "" {
		stmt += "def_id=?"
	} else {
		arg = label
		stmt += "label=?1"
		if descendants {
			stmt += " OR (label>=?1||'/' AND label<?1||'0')"
		}
	}
	rows, err := query(stmt, arg)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ret []TagReference
	for rows.Next() {
		var v TagReference
		if err = rows.Scan(&v.Label, &v.TargetBox, &v.DefID); err != nil {
			return nil, err
		}
		ret = append(ret, v)
	}
	return ret, rows.Err()
}

func TagReferenceRoots(defID string) ([]string, error) {
	rows, err := query("SELECT DISTINCT root_id FROM tag_refs WHERE def_id=?", defID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ret []string
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			return nil, err
		}
		ret = append(ret, id)
	}
	return ret, rows.Err()
}

func HasDirectTag(label string) (bool, error) {
	rows, err := query("SELECT 1 FROM spans WHERE "+tagSpanPredicate+" AND content IN (?1,?2) LIMIT 1", label, util.EscapeHTML(label))
	if err != nil {
		return false, err
	}
	defer rows.Close()
	return rows.Next(), rows.Err()
}

// UTF-8 二进制排序下斜杠的下一个字符是 0，按区间匹配可同时保留大小写和内容索引。
func TaggedBlocks(label string, descendants bool, rootID, definition string) ([]*Ref, error) {
	stmt := "SELECT block_id,root_id,box,path,content FROM spans WHERE " + tagSpanPredicate + " AND (content IN (?1,?2)"
	if descendants {
		stmt += " OR (content>=?1||'/' AND content<?1||'0') OR (content>=?2||'/' AND content<?2||'0')"
	}
	stmt += ")"
	args := []any{label, util.EscapeHTML(label)}
	if rootID != "" {
		stmt += " AND root_id=?"
		args = append(args, rootID)
	}
	if definition != "" {
		// 同名标签在不同设备上绑定过不同目标时，文档面板不能串入另一目标的标签式引用。
		stmt += " AND (instr(' '||type||' ',' block-ref ')=0 OR EXISTS (SELECT 1 FROM tag_refs t WHERE t.block_id=spans.block_id AND t.def_id=? AND t.label=?1))"
		args = append(args, definition)
	}
	rows, err := query(stmt, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ret []*Ref
	for rows.Next() {
		r := &Ref{Type: "tag"}
		if err = rows.Scan(&r.BlockID, &r.RootID, &r.Box, &r.Path, &r.Content); err != nil {
			return nil, err
		}
		r.Content = util.UnescapeHTML(r.Content)
		if r.Content == label || descendants && strings.HasPrefix(r.Content, label+"/") {
			ret = append(ret, r)
		}
	}
	return ret, rows.Err()
}

// 关闭笔记本前保存与它有关的目标。只保留文档级关系，不把转移到内容块的引用当作标题匹配。
type SuspendedTag struct {
	Label  string
	Box    string
	ID     string
	Source string
}

func TagsForClosingBox(box string) (ret []SuspendedTag, err error) {
	rows, err := query(`SELECT DISTINCT t.label,coalesce(d.box,t.target_box),t.def_id,s.box FROM tag_refs t
        JOIN blocks s ON s.id=t.root_id LEFT JOIN blocks d ON d.id=t.def_id
        WHERE (s.box=?1 OR d.box=?1 OR t.target_box=?1) AND (t.def_id='' OR d.type='d')`, box)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var item SuspendedTag
		if err = rows.Scan(&item.Label, &item.Box, &item.ID, &item.Source); err != nil {
			return nil, err
		}
		ret = append(ret, item)
	}
	return ret, rows.Err()
}
