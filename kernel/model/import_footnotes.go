// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"html"
	"strconv"
	"strings"

	"github.com/88250/lute"
	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
	"github.com/88250/lute/render"
)

// convertMarkdownFootnotes 将脚注定义转换为列表项，引用转换为带上标的静态块引用。
func convertMarkdownFootnotes(tree *parse.Tree) {
	var blocks, definitions, refs []*ast.Node
	ast.Walk(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
		if entering {
			switch n.Type {
			case ast.NodeFootnotesDefBlock:
				blocks = append(blocks, n)
			case ast.NodeFootnotesDef:
				if n.ID == "" {
					n.ID = ast.NewNodeID()
				}
				n.SetIALAttr("id", n.ID)
				definitions = append(definitions, n)
			case ast.NodeFootnotesRef:
				refs = append(refs, n)
			}
		}
		return ast.WalkContinue
	})
	for _, ref := range refs {
		_, def := tree.FindFootnotesDef(ref.FootnotesRefLabel)
		if def == nil {
			continue
		}
		ref.InsertBefore(&ast.Node{
			Type: ast.NodeTextMark, TextMarkType: "block-ref sup",
			TextMarkBlockRefID: def.ID, TextMarkBlockRefSubtype: "s",
			TextMarkTextContent: html.EscapeString("[" + strings.TrimPrefix(string(ref.FootnotesRefLabel), "^") + "]"),
		})
		ref.Unlink()
	}
	for _, block := range blocks {
		block.Type = ast.NodeList
		block.ListData = &ast.ListData{Typ: 1, Num: 1, Delimiter: '.', Marker: []byte("1.")}
		number := 0
		for def := block.FirstChild; def != nil; def = def.Next {
			if def.Type != ast.NodeFootnotesDef {
				continue
			}
			number++
			def.ListData = &ast.ListData{Typ: 1, Num: number, Delimiter: '.', Marker: []byte(strconv.Itoa(number) + ".")}
		}
	}
	for _, def := range definitions {
		def.Type = ast.NodeListItem
		def.Tokens = nil
		def.FootnotesRefs = nil
		if def.FirstChild == nil || def.FirstChild.Type == ast.NodeList {
			def.PrependChild(&ast.Node{Type: ast.NodeParagraph})
		}
	}
}

// 建文档时保留编辑器语法并转换标准脚注，剪藏的脚本查询仅作为代码展示。
func documentMarkdown2BlockDOM(engine *lute.Lute, markdown string, clipped bool) string {
	hasFootnotes := strings.Contains(markdown, "[^")
	if !clipped && !hasFootnotes {
		return engine.Md2BlockDOM(markdown, false)
	}
	options := *engine.ParseOptions
	if hasFootnotes {
		options.Footnotes = true
	} else {
		options.KeepEscaped = true
		options.PreserveTableCellSource = true
	}
	tree := parse.Parse("", []byte(markdown), &options)
	if hasFootnotes {
		convertMarkdownFootnotes(tree)
	} else {
		lute.NormalizeMarkdownTableCells(tree)
	}
	parse.TextMarks2Inlines(tree)
	parse.NestedInlines2FlattedSpansHybrid(tree, false)
	if clipped {
		sanitizeImportedTree(tree)
	}
	return string(render.NewProtyleRenderer(tree, engine.RenderOptions, &options).Render())
}
