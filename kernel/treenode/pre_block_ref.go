// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package treenode

import (
	"strings"
	"time"

	"github.com/88250/lute/ast"
)

const PreBlockRefSpec = "8"
const PreBlockRef = "pre-block-ref"

// SQLite trim 默认只去掉半角空格，保持与 strings.TrimSpace 相同的首尾空白规则。
const titleSpace = " \t\n\v\f\r\u0085\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000"

type PreRefKey struct {
	Box    string
	Kind   string
	Target string
}

func IsPreBlockRef(n *ast.Node) bool {
	return n != nil && n.Type == ast.NodeTextMark && n.IsTextMarkType(PreBlockRef)
}

func NewPreRefKey(box, kind, target string) (key PreRefKey, ok bool) {
	if kind == "" {
		kind = "document"
	}
	key = PreRefKey{box, kind, strings.TrimSpace(target)}
	if !ast.IsNodeIDPattern(box) || key.Target == "" || strings.ContainsAny(key.Target, "\x00\n\r") {
		return
	}
	switch kind {
	case "document":
		ok = true
	case "dailyNote":
		date, err := time.Parse(time.DateOnly, key.Target)
		ok = err == nil && date.Year() > 0 && date.Format(time.DateOnly) == key.Target
	}
	return
}

func PreRefKeyOf(n *ast.Node) (PreRefKey, bool) {
	if !IsPreBlockRef(n) || n.TextMarkBlockRefID != "" || n.ContainTextMarkTypes("block-ref", "a", "file-annotation-ref", "inline-math") || (n.TextMarkBlockRefSubtype != "d" && n.TextMarkBlockRefSubtype != "s") {
		return PreRefKey{}, false
	}
	return NewPreRefKey(n.TextMarkPreBlockRefBox, n.TextMarkPreBlockRefKind, n.TextMarkPreBlockRefTarget)
}

// ExactPreRefDocuments 保留当前文档，同名数量确定以后才能排除自动自引。
func ExactPreRefDocuments(box, title string) (ids []string, err error) {
	if DocumentMetadataState(box) != "ready" {
		return nil, ErrDocumentMetadataUnavailable
	}
	rows, err := queryForBox(box, `SELECT id FROM document_metadata WHERE box_id=? AND trim(title_text, '`+titleSpace+`')=? COLLATE BINARY ORDER BY id`, box, title)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}
