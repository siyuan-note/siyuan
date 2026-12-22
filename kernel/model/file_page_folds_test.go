// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"slices"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/treenode"
)

func TestPageFoldsVisibility(t *testing.T) {
	doc := &ast.Node{Type: ast.NodeDocument}
	add := func(id string, level int, folded bool) *ast.Node {
		n := &ast.Node{Type: ast.NodeParagraph, ID: id}
		if level > 0 {
			n.Type = ast.NodeHeading
			n.HeadingLevel = level
			treenode.SetSelfFolded(n, folded)
		}
		doc.AppendChild(n)
		return n
	}
	first := add("first", 0, false)
	h := add("h", 1, true)
	nested := add("nested", 2, true)
	container := add("container", 0, false)
	container.Type = ast.NodeBlockquote
	child := &ast.Node{Type: ast.NodeParagraph, ID: "child"}
	container.AppendChild(child)
	sibling := add("sibling", 2, false)
	end := add("end", 1, false)
	last := add("last", 0, false)

	for mode := 0; mode <= 4; mode++ {
		for _, isDoc := range []bool{false, true} {
			var want []*ast.Node
			candidates := []*ast.Node{first, h, nested, container, child, sibling, end, last}
			for _, n := range candidates {
				if !treenode.IsInFoldedHeading(n, nil) || !isDoc && (mode == 0 || n == nested) {
					want = append(want, n)
				}
			}
			folds := pageFolds{}
			got := folds.visibleNodes(candidates, mode, isDoc, nested.ID)
			if !slices.Equal(got, want) {
				t.Fatalf("visibility mismatch for mode %d, isDoc %v: %v, want %v", mode, isDoc, got, want)
			}
		}
	}
	for _, tc := range []struct {
		mode   int
		anchor *ast.Node
		want   []*ast.Node
		eof    bool
	}{
		{0, first, []*ast.Node{first, h, end, last}, false},
		{1, last, []*ast.Node{first, h, end}, false},
		{2, h, []*ast.Node{end, last}, false},
		{3, end, []*ast.Node{first, h, end, last}, false},
		{4, last, []*ast.Node{first, h, end, last}, true},
	} {
		folds := pageFolds{}
		nodes, eof := folds.loadNodesByMode(tc.anchor, 0, tc.mode, 192, true, false)
		if !slices.Equal(nodes, tc.want) || eof != tc.eof {
			t.Fatalf("mode %d: nodes %v, eof %v", tc.mode, nodes, eof)
		}
		if !slices.Equal(folds.visibleNodes(nodes, tc.mode, true, doc.ID), tc.want) || len(folds) != 1 {
			t.Fatalf("unexpected fold state in mode %d", tc.mode)
		}
	}
}
