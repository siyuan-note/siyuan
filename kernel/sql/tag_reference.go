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
func TagReferences(label, defID string, descendants bool) ([]TagReference, error) {
	stmt := "SELECT root_id,block_id,label,target_box,def_id,mixed FROM tag_refs WHERE "
	arg := defID
	if defID != "" {
		stmt += "def_id=?"
	} else {
		arg = label
		stmt += "label=?1"
		if descendants {
			stmt += " OR substr(label,1,length(?1)+1)=?1||'/'"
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
		if err = rows.Scan(&v.RootID, &v.BlockID, &v.Label, &v.TargetBox, &v.DefID, &v.Mixed); err != nil {
			return nil, err
		}
		ret = append(ret, v)
	}
	return ret, rows.Err()
}

// 标签内容可能包含 SQL 通配符，层级只按完整的斜杠边界匹配。
func TaggedBlocks(label string, descendants bool) ([]*Ref, error) {
	stmt := "SELECT block_id,root_id,box,path,content FROM spans WHERE " + tagSpanPredicate + " AND (content IN (?1,?2)"
	if descendants {
		stmt += " OR substr(content,1,length(?1)+1)=?1||'/' OR substr(content,1,length(?2)+1)=?2||'/'"
	}
	rows, err := query(stmt+")", label, util.EscapeHTML(label))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ret []*Ref
	for rows.Next() {
		r := &Ref{}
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
