// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"bytes"
	"errors"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/editor"
	"github.com/88250/lute/parse"
	"github.com/88250/lute/render"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func AutoSpace(rootID string) error {
	FlushTxQueue()
	bt, err := lookupBlockTreeInBox(rootID, "", true)
	if err != nil {
		return err
	}
	tree, original, err := filesys.LoadTreeSnapshot(bt.BoxID, bt.Path, util.NewLute())
	if err != nil {
		return err
	}

	logging.LogInfof("formatting tree [%s]...", tree.ID)
	generateOpTypeHistory(tree, HistoryOpFormat)
	if err = formatDocumentSnapshot(tree, original); err != nil {
		if errors.Is(err, util.ErrFileChanged) {
			return errors.New(Conf.Language(508))
		}
		return err
	}

	// 引用和嵌入块刷新依赖最新索引。
	sql.FlushQueue()
	ReloadProtyle(tree.ID)
	logging.LogInfof("formatted tree [%s]", tree.ID)
	return nil
}

func formatDocumentSnapshot(tree *parse.Tree, original []byte) error {
	newTree := autoSpaceTree(tree)
	if err := autoSpaceRichTableCells(newTree.Root); err != nil {
		return err
	}
	// 排版期间其他窗口仍可编辑，仅在源文件未变化时提交整篇文档。
	size, err := filesys.WriteTreeIfUnchanged(newTree, original)
	if err != nil {
		return err
	}
	sql.UpsertTreeQueue(newTree)
	refreshDocInfoWithSize(newTree, size)
	invalidateDocumentHistory(newTree.ID)
	return nil
}

func autoSpaceRichTableCells(root *ast.Node) (err error) {
	ast.Walk(root, func(cell *ast.Node, entering bool) ast.WalkStatus {
		if !entering || cell.TableCellRich == nil {
			return ast.WalkContinue
		}

		var content string
		if content, err = av.AutoSpaceTableCellRich(cell.TableCellRich); err != nil {
			return ast.WalkStop
		}
		if content != cell.TableCellRich.Content {
			rich := *cell.TableCellRich
			rich.Content = content
			cell.TableCellRich = &rich
			if err = treenode.RefreshTableCellRichProjection(cell); err != nil {
				return ast.WalkStop
			}
		}
		return ast.WalkSkipChildren
	})
	return
}

func autoSpaceTree(tree *parse.Tree) *parse.Tree {
	luteEngine := NewLute()
	mindmapTypes := map[string]ast.NodeType{}
	ast.Walk(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
		if !entering {
			return ast.WalkContinue
		}

		switch n.Type {
		case ast.NodeMindmap, ast.NodeMindmapItem:
			mindmapTypes[n.ID] = n.Type
		case ast.NodeTextMark:
			luteEngine.MergeSameTextMark(n) // 合并相邻的同类行级节点
		case ast.NodeCodeBlockCode:
			// 代码块中包含 ``` 时 `优化排版` 异常 `Optimize typography` exception when code block contains ``` https://github.com/siyuan-note/siyuan/issues/15843
			n.Tokens = bytes.ReplaceAll(n.Tokens, []byte(editor.Zwj+"```"), []byte("```"))
			n.Tokens = bytes.ReplaceAll(n.Tokens, []byte("```"), []byte(editor.Zwj+"```"))
		}
		return ast.WalkContinue
	})
	// Markdown 使用列表语法表示脑图，每次解析后按块 ID 恢复原生类型，正文中的普通列表保持不变。
	restoreMindmapTypes := func(tree *parse.Tree) {
		ast.Walk(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
			if entering && (n.Type == ast.NodeList || n.Type == ast.NodeListItem) {
				if typ, ok := mindmapTypes[n.ID]; ok {
					n.Type = typ
				}
			}
			return ast.WalkContinue
		})
	}

	rootIAL := tree.Root.KramdownIAL
	addBlockIALNodes(tree, false)

	// 第一次格式化为了合并相邻的文本节点
	formatRenderer := render.NewFormatRenderer(tree, luteEngine.RenderOptions, luteEngine.ParseOptions)
	formatRenderer.PreserveTextCodeFences = true
	md := formatRenderer.Render()
	newTree := parseKTree(md)
	restoreMindmapTypes(newTree)
	newTree.Root.Spec = tree.Root.Spec
	// 第二次格式化启用自动空格
	luteEngine.SetAutoSpace(true)
	formatRenderer = render.NewFormatRenderer(newTree, luteEngine.RenderOptions, luteEngine.ParseOptions)
	formatRenderer.PreserveTextCodeFences = true
	md = formatRenderer.Render()
	newTree = parseKTree(md)
	restoreMindmapTypes(newTree)
	newTree.Root.Spec = tree.Root.Spec
	newTree.Root.ID = tree.ID
	newTree.Root.KramdownIAL = rootIAL
	newTree.ID = tree.ID
	newTree.Path = tree.Path
	newTree.HPath = tree.HPath
	newTree.Box = tree.Box
	return newTree
}
