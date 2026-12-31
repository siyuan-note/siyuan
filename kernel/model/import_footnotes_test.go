// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"fmt"
	"html"
	"strings"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestMarkdownFootnotesPreserveLabelPunctuation(t *testing.T) {
	for _, label := range []string{"a_b", "a*b", "a&b", "a<b", "a=b", "a~b", "a^b", "a$b", "a#b", "a!b", "a(b)", "a`b", "a&amp;b"} {
		for _, api := range []bool{false, true} {
			t.Run(fmt.Sprintf("label=%s/api=%v", label, api), func(t *testing.T) {
				markdown := "*Before[^" + label + "] after*.\n\n[^" + label + "]: body\n"
				engine := util.NewLute()
				tree, _, _, _ := parseStdMd([]byte(markdown), true)
				if api {
					tree = engine.BlockDOM2Tree(documentMarkdown2BlockDOM(engine, markdown, false))
				}
				refs := markdownFootnoteRefs(t, tree)
				if len(refs) != 1 || !refs[0].IsTextMarkType("em") {
					t.Fatalf("lost reference or surrounding emphasis: %+v", refs)
				}
				want := "Before[" + label + "] after."
				if api {
					// BlockDOM 中的上标引用两侧保留编辑器插入符边界。
					want = "Before\u200b[" + label + "]\u200b after."
				}
				if got := html.UnescapeString(tree.Root.FirstChild.Text()); got != want {
					t.Fatalf("label altered paragraph: got %q, want %q", got, want)
				}
				if refs[0].TextMarkTextContent != html.EscapeString("["+label+"]") ||
					treenode.GetNodeInTree(tree, refs[0].TextMarkBlockRefID).Text() != "body" {
					t.Fatal("changed footnote label or definition")
				}
				if api {
					dom := engine.Tree2BlockDOM(tree, engine.RenderOptions, engine.ParseOptions)
					reopened := engine.BlockDOM2Tree(engine.SpinBlockDOM(dom))
					reopenedRefs := markdownFootnoteRefs(t, reopened)
					if len(reopenedRefs) != 1 || !reopenedRefs[0].IsTextMarkType("em") ||
						reopenedRefs[0].TextMarkTextContent != refs[0].TextMarkTextContent ||
						reopenedRefs[0].TextMarkBlockRefID != refs[0].TextMarkBlockRefID ||
						treenode.GetNodeInTree(reopened, reopenedRefs[0].TextMarkBlockRefID).Text() != "body" ||
						html.UnescapeString(reopened.Root.FirstChild.Text()) != want {
						t.Fatal("editing changed footnote label, boundary, emphasis or target")
					}
				}
			})
		}
	}
}

func TestMarkdownFootnotesStartingWithList(t *testing.T) {
	const markdown = "Text[^note].\n\n[^note]: - First\n    - Second\n"
	for _, api := range []bool{false, true} {
		t.Run(fmt.Sprintf("api=%v", api), func(t *testing.T) {
			engine := util.NewLute()
			tree, _, _, _ := parseStdMd([]byte(markdown), true)
			if api {
				tree = engine.BlockDOM2Tree(documentMarkdown2BlockDOM(engine, markdown, false))
			} else {
				reassignIDUpdated(tree, ast.NewNodeID(), "")
			}
			refs := markdownFootnoteRefs(t, tree)
			if len(refs) != 1 {
				t.Fatalf("expected one reference, got %d", len(refs))
			}
			item := treenode.GetNodeInTree(tree, refs[0].TextMarkBlockRefID)
			paragraph := item.FirstChild
			if paragraph == nil || paragraph.Type != ast.NodeParagraph || paragraph.ID == "" || paragraph.Text() != "" {
				t.Fatalf("missing editable summary paragraph: %+v", paragraph)
			}
			if list := item.ChildByType(ast.NodeList); list == nil || list.Text() != "FirstSecond" {
				t.Fatalf("lost nested list content: %+v", list)
			}
			dom := engine.Tree2BlockDOM(tree, engine.RenderOptions, engine.ParseOptions)
			reopened := engine.BlockDOM2Tree(engine.SpinBlockDOM(dom))
			reopenedRefs := markdownFootnoteRefs(t, reopened)
			if len(reopenedRefs) != 1 || reopenedRefs[0].TextMarkBlockRefID != item.ID {
				t.Fatal("editing changed the footnote target")
			}
			if got := treenode.GetNodeInTree(reopened, item.ID).FirstChild.ID; got != paragraph.ID {
				t.Fatalf("editing replaced the summary paragraph: %s != %s", got, paragraph.ID)
			}
		})
	}
}

func TestMarkdownFootnotes(t *testing.T) {
	for _, separator := range []string{"\n", "\n\n", "\r\n", "\r\n\r\n"} {
		for _, api := range []bool{false, true} {
			t.Run(fmt.Sprintf("separator=%q/api=%v", separator, api), func(t *testing.T) {
				markdown := "Text[^one] and[^two] and again[^ONE].\n\n[^one]: First **bold**\n\n    Second paragraph\n\n    - Nested item" + separator + "[^two]: Second [link](https://example.com)\n"
				var tree *parse.Tree
				if api {
					engine := util.NewLute()
					tree = engine.BlockDOM2Tree(documentMarkdown2BlockDOM(engine, markdown, false))
				} else {
					tree, _, _, _ = parseStdMd([]byte(markdown), true)
					reassignIDUpdated(tree, ast.NewNodeID(), "20260901000000")
				}
				refs := markdownFootnoteRefs(t, tree)
				if len(refs) != 3 || refs[0].TextMarkBlockRefID != refs[2].TextMarkBlockRefID || refs[0].TextMarkBlockRefID == refs[1].TextMarkBlockRefID {
					t.Fatalf("incorrect footnote targets: %+v", refs)
				}
				for i, want := range []string{"First boldSecond paragraphNested item", "Second link"} {
					target := treenode.GetNodeInTree(tree, refs[i].TextMarkBlockRefID)
					if target == nil || target.Type != ast.NodeListItem || strings.ReplaceAll(target.Text(), "\n", "") != want {
						t.Fatalf("lost footnote definition %d: %+v", i, target)
					}
				}
			})
		}
	}
}

func markdownFootnoteRefs(t *testing.T, tree *parse.Tree) (refs []*ast.Node) {
	t.Helper()
	ast.Walk(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
		if !entering {
			return ast.WalkContinue
		}
		if n.Type == ast.NodeFootnotesRef || n.Type == ast.NodeFootnotesDef || n.Type == ast.NodeFootnotesDefBlock {
			t.Errorf("unconverted footnote: %s", n.Type)
		}
		if treenode.IsBlockRef(n) {
			if !n.IsTextMarkType("sup") || n.TextMarkBlockRefSubtype != "s" {
				t.Errorf("expected superscript static reference: %+v", n)
			}
			if n.TextMarkBlockRefID == "" || treenode.GetNodeInTree(tree, n.TextMarkBlockRefID) == nil {
				t.Errorf("missing footnote target: %s", n.TextMarkBlockRefID)
			}
			refs = append(refs, n)
		}
		return ast.WalkContinue
	})
	return
}

func TestMarkdownFootnotesPreserveLiteralAndUnreferencedContent(t *testing.T) {
	markdown := "Text[^note].\n\nUnknown[^missing].\n\n`[^note]` and \\[^note].\n\n```md\n[^code]: code definition\n```\n\n[^note]: First\n[^NOTE]: Duplicate\n[^unused]: Unreferenced\n[^empty]:\n"
	for _, api := range []bool{false, true} {
		engine := util.NewLute()
		tree, _, _, _ := parseStdMd([]byte(markdown), true)
		if api {
			tree = engine.BlockDOM2Tree(documentMarkdown2BlockDOM(engine, markdown, false))
		}
		refs := markdownFootnoteRefs(t, tree)
		if len(refs) != 1 {
			t.Fatalf("api=%v: converted literal or undefined reference: %d", api, len(refs))
		}
		target := treenode.GetNodeInTree(tree, refs[0].TextMarkBlockRefID)
		if target.Text() != "First" {
			t.Fatalf("api=%v: duplicate label did not resolve to the first definition: %s", api, target.Text())
		}
		text := tree.Root.Text()
		for _, want := range []string{"[^missing]", "[^note]", "Duplicate", "Unreferenced"} {
			if !strings.Contains(text, want) {
				t.Errorf("api=%v: lost %q in %q", api, want, text)
			}
		}
		code := tree.Root.ChildByType(ast.NodeCodeBlock)
		if code == nil || !strings.Contains(code.ChildByType(ast.NodeCodeBlockCode).TokensStr(), "[^code]: code definition") {
			t.Errorf("api=%v: modified code example", api)
		}
	}
}

func TestMarkdownFootnotesLargeDocument(t *testing.T) {
	var source strings.Builder
	for i := 1; i <= 1459; i++ {
		fmt.Fprintf(&source, "Text[^%d]\n\n", i)
	}
	for i := 1; i <= 1459; i++ {
		fmt.Fprintf(&source, "[^%d]: Definition %d\n", i, i)
	}
	tree, _, _, _ := parseStdMd([]byte(source.String()), true)
	refs := markdownFootnoteRefs(t, tree)
	if len(refs) != 1459 {
		t.Fatalf("lost references: %d", len(refs))
	}
	seen := map[string]bool{}
	for i, ref := range refs {
		id := ref.TextMarkBlockRefID
		if seen[id] || treenode.GetNodeInTree(tree, id).Text() != fmt.Sprintf("Definition %d", i+1) {
			t.Fatalf("merged or misdirected definition %d", i+1)
		}
		seen[id] = true
	}
}

func TestClippedMarkdownQueries(t *testing.T) {
	for _, suffix := range []string{"", "\n\nNotes[^1]\n\n[^1]: footnote"} {
		engine := util.NewLute()
		md := "{{//!js Notes}}\n\n{{select 1}}" + suffix
		for _, clipped := range []bool{false, true} {
			dom := documentMarkdown2BlockDOM(engine, md, clipped)
			want := 2
			if clipped {
				want = 1
			}
			if strings.Count(dom, `data-type="NodeBlockQueryEmbed"`) != want || !strings.Contains(dom, "select 1") || !strings.Contains(dom, "Notes") || strings.Contains(dom, `data-type="NodeCodeBlock"`) != clipped {
				t.Fatalf("clipped=%v: %s", clipped, dom)
			}
		}
	}
	cell := &ast.Node{Type: ast.NodeTableCell, KramdownIAL: [][]string{{"data-type", "reserved"}, {"DATA-CONTENT", "reserved"}, {"custom-note", "kept"}}}
	sanitizeImportedNode(cell)
	if len(cell.KramdownIAL) != 1 || cell.IALAttr("custom-note") != "kept" {
		t.Fatalf("cell attributes: %v", cell.KramdownIAL)
	}
}
