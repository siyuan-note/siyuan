// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package treenode

import (
	"errors"
	"strings"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
)

func TestPreBlockRefSpec(t *testing.T) {
	box := ast.NewNodeID()
	tree := &parse.Tree{Root: &ast.Node{Type: ast.NodeDocument, Spec: BaseSpec}}
	UpgradeSpec(tree)
	if tree.Root.Spec != BaseSpec {
		t.Fatal("changed old document spec")
	}
	tree.Root.AppendChild(&ast.Node{Type: ast.NodeTextMark, TextMarkType: "strong pre-block-ref", TextMarkPreBlockRefTarget: "Example", TextMarkPreBlockRefBox: box, TextMarkBlockRefSubtype: "d"})
	UpgradeSpec(tree)
	if tree.Root.Spec != PreBlockRefSpec {
		t.Fatal("missing forward compatibility guard")
	}
	old := CurrentSpec
	defer func() { CurrentSpec = old }()
	CurrentSpec = "7"
	if !errors.Is(CheckSpec(tree), ErrSpecTooNew) {
		t.Fatal("legacy reader accepted new source")
	}
	CurrentSpec = old
	valid := `{"Type":"NodeDocument","Spec":"8","Children":[{"Type":"NodeTextMark","TextMarkType":"pre-block-ref","TextMarkPreBlockRefBox":"` + box + `","TextMarkPreBlockRefTarget":"Example","TextMarkBlockRefSubtype":"d"}]}`
	if err := CheckSpecJSON([]byte(valid)); err != nil {
		t.Fatal(err)
	}
	for _, broken := range []string{strings.Replace(valid, `"8"`, `"7"`, 1), strings.Replace(valid, box, "", 1), strings.Replace(valid, `"d"`, `"d","TextMarkBlockRefID":"conflict"`, 1)} {
		if CheckSpecJSON([]byte(broken)) == nil {
			t.Fatal("accepted malformed source")
		}
	}
}

func TestPreBlockRefKeys(t *testing.T) {
	box := ast.NewNodeID()
	k, ok := NewPreRefKey(box, "", "　A/B  ")
	if !ok || k.Target != "A/B" || k.Kind != "document" {
		t.Fatalf("invalid literal key: %+v", k)
	}
	for _, tt := range [][2]string{{"", " "}, {"bad", "x"}, {"dailyNote", "2026-02-29"}, {"dailyNote", "tomorrow"}, {"document", "X\nY"}} {
		if _, ok = NewPreRefKey(box, tt[0], tt[1]); ok {
			t.Errorf("invalid target %q", tt)
		}
	}
}
