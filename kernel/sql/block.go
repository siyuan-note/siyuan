// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package sql

import (
	"bytes"
	"database/sql"
	"errors"
	"fmt"
	"maps"
	"strings"

	"github.com/88250/gulu"
	"github.com/88250/lute/ast"
	"github.com/88250/lute/editor"
	"github.com/88250/lute/html"
	"github.com/88250/lute/parse"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/cache"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

type Block struct {
	ID         string
	ParentID   string
	RootID     string
	Hash       string
	Box        string
	Path       string
	HPath      string
	Name       string
	Alias      string
	Memo       string
	Tag        string
	Content    string
	FContent   string
	Markdown   string
	Length     int
	Type       string
	SubType    string
	IAL        string
	Sort       int
	Created    string
	Updated    string
	inlineMemo string
}

func visibleTextMarkContent(node *ast.Node) string {
	if node.TextMarkInlineMemoContent == "" {
		return node.Content()
	}
	visible := *node
	visible.TextMarkInlineMemoContent = ""
	return visible.Content()
}

func indexedInlineMemos(node *ast.Node) string {
	var notes strings.Builder
	ast.Walk(node, func(n *ast.Node, entering bool) ast.WalkStatus {
		if entering && n.Type == ast.NodeTextMark && n.TextMarkInlineMemoContent != "" {
			if notes.Len() != 0 {
				notes.WriteByte(' ')
			}
			notes.WriteString(strings.ReplaceAll(n.TextMarkInlineMemoContent, editor.IALValEscNewLine, " "))
		}
		return ast.WalkContinue
	})
	return normalizeBlockSearchText(notes.String())
}

// blockRowIDByBlockID 返回指定 block 的 blocks 表隐式 rowid。
// external content 模式下，blocks_fts 的写操作需以此为定位键。
func blockRowIDByBlockID(tx *sql.Tx, id string) (rowID int64, err error) {
	err = tx.QueryRow("SELECT ROWID FROM blocks WHERE id = ?", id).Scan(&rowID)
	if err == sql.ErrNoRows {
		err = fmt.Errorf("block rowid not found: %s: %w", id, err)
	}
	return
}

// queryBlockRowIDsTx 批量返回 ids 对应的 blocks rowid，按 id 索引。
// 与 deleteBlocksByIDs 一致，采用字符串内插 IN 列表（ids 为内核生成的 block id，非用户输入）。
func queryBlockRowIDsTx(tx *sql.Tx, blocks []*Block) (ret map[string]int64, err error) {
	ret = map[string]int64{}
	if 1 > len(blocks) {
		return
	}
	var ids []string
	for _, b := range blocks {
		ids = append(ids, "\""+b.ID+"\"")
	}
	stmt := "SELECT id, ROWID FROM blocks WHERE id IN (" + strings.Join(ids, ",") + ")"
	rows, err := tx.Query(stmt)
	if err != nil {
		logging.LogErrorf("query block rowids failed: %s", err)
		return
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		var rowID int64
		if err = rows.Scan(&id, &rowID); err != nil {
			logging.LogErrorf("scan block rowid failed: %s", err)
			return
		}
		ret[id] = rowID
	}
	if err = rows.Err(); err != nil {
		logging.LogErrorf("iterate block rowids failed: %s", err)
	}
	return
}

// 下列局部更新索引列的路径（updateRootContent、updateBlockContent、indexNode）须先写 blocks_fts、再写 blocks，
// 以便 FTS 删除旧 token 时仍能从 blocks 读到旧值。

func updateRootContent(tx *sql.Tx, content, updated, ialContent, id string) (err error) {
	var rowID int64
	if rowID, err = blockRowIDByBlockID(tx, id); err != nil {
		return
	}
	stmt := "UPDATE blocks_fts SET content = ?, fcontent = ?, ial = ? WHERE rowid = ?"
	if err = execStmtTx(tx, stmt, content, content, ialContent, rowID); err != nil {
		return
	}
	stmt = "UPDATE blocks SET content = ?, fcontent = ?, updated = ?, ial = ? WHERE id = ?"
	if err = execStmtTx(tx, stmt, content, content, updated, ialContent, id); err != nil {
		return
	}
	removeBlockCache(id)
	cache.RemoveBlockIAL(id)
	return
}

func updateBlockContent(tx *sql.Tx, block *Block) (err error) {
	var rowID int64
	if rowID, err = blockRowIDByBlockID(tx, block.ID); err != nil {
		return
	}
	stmt := "UPDATE blocks_fts SET content = ? WHERE rowid = ?"
	if err = execStmtTx(tx, stmt, block.Content, rowID); err != nil {
		return
	}
	stmt = "UPDATE blocks SET content = ? WHERE id = ?"
	if err = execStmtTx(tx, stmt, block.Content, block.ID); err != nil {
		return
	}

	putBlockCache(block)
	return
}

func normalizeBlockSearchText(text string) string {
	// 零宽空格和标签末尾的连接符不参与索引匹配。
	text = strings.ReplaceAll(text, editor.Zwsp, "")
	return strings.ReplaceAll(text, string(gulu.ZWJ)+"#", "#")
}

func indexNode(tx *sql.Tx, id, boxID string) (err error) {
	bt := treenode.GetBlockTreeInExactBox(id, boxID)
	if nil == bt {
		return
	}

	tree, _ := filesys.LoadTree(bt.BoxID, bt.Path, luteEngine)
	if nil == tree {
		return
	}

	node := treenode.GetNodeInTree(tree, id)
	if nil == node {
		return
	}
	if node.Type == ast.NodeAttributeView {
		viewBoxID := ""
		if IsEncryptedBoxFn != nil && IsEncryptedBoxFn(bt.BoxID) {
			viewBoxID = bt.BoxID
		}
		text, readErr := readAttributeViewSearchContent(node.AttributeViewID, viewBoxID)
		if errors.Is(readErr, av.ErrViewNotFound) {
			return nil
		}
		if readErr != nil {
			return readErr
		}
		rowID, rowErr := blockRowIDByBlockID(tx, id)
		if errors.Is(rowErr, sql.ErrNoRows) {
			return nil
		}
		if rowErr != nil {
			return rowErr
		}
		if err = writeAttributeViewSearchContent(tx, rowID, text); err != nil {
			return err
		}
		removeBlockCache(id)
		return nil
	}

	block, _ := buildBlockFromNode(node, tree)
	var rowID int64
	if rowID, err = blockRowIDByBlockID(tx, id); err != nil {
		tx.Rollback()
		return
	}
	stmt := "UPDATE blocks_fts SET content = ?, fcontent = ? WHERE rowid = ?"
	if err = execStmtTx(tx, stmt, block.Content, block.FContent, rowID); err != nil {
		tx.Rollback()
		return
	}
	stmt = "UPDATE blocks SET content = ?, fcontent = ?, length = ? WHERE id = ?"
	if err = execStmtTx(tx, stmt, block.Content, block.FContent, block.Length, id); err != nil {
		tx.Rollback()
		return
	}
	removeBlockCache(id)
	putBlockCache(block)
	return
}

func NodeStaticContent(node *ast.Node, excludeTypes []string, includeTextMarkATitleURL, includeAssetPath, fullAttrView bool) string {
	return nodeStaticContent(node, excludeTypes, includeTextMarkATitleURL, includeAssetPath, fullAttrView, false, true)
}

// NodeStaticContentWithoutOCRAssets 与 NodeStaticContent 相同，但不读取资源的 OCR 文本。
func NodeStaticContentWithoutOCRAssets(node *ast.Node, excludeTypes []string, includeTextMarkATitleURL, includeAssetPath, fullAttrView bool) string {
	return nodeStaticContent(node, excludeTypes, includeTextMarkATitleURL, includeAssetPath, fullAttrView, false, false)
}

func nodeStaticContent(node *ast.Node, excludeTypes []string, includeTextMarkATitleURL, includeAssetPath, fullAttrView, unescapeBlockRef, includeOCRAssets bool) string {
	if nil == node {
		return ""
	}

	if ast.NodeDocument == node.Type {
		return html.EscapeHTMLStr(treenode.ReadDocumentTitle(node).Text)
	}

	if ast.NodeAttributeView == node.Type {
		if fullAttrView {
			return av.GetAttributeViewContent(node.AttributeViewID)
		}

		ret, _ := av.GetAttributeViewName(node.AttributeViewID)
		return html.EscapeHTMLStr(ret)
	}

	buf := bytes.Buffer{}
	buf.Grow(4096)
	lastSpace := false
	ast.Walk(node, func(n *ast.Node, entering bool) ast.WalkStatus {
		if !entering {
			if ast.NodeTable == n.Type {
				caption := n.IALAttr("caption")
				if "" != caption {
					caption = html.UnescapeHTMLStr(caption)
					if strings.Contains(caption, "caption-side:") && strings.Contains(caption, "bottom") {
						caption = gulu.Str.SubStringBetween(caption, ">", "<")
						buf.WriteByte(' ')
						buf.WriteString(caption)
					}
				}
			}
			return ast.WalkContinue
		}

		if n.IsContainerBlock() {
			if !lastSpace {
				buf.WriteByte(' ')
				lastSpace = true
			}
			if ast.NodeTabItem == n.Type {
				if title := treenode.TabTitleParagraph(n); nil != title {
					buf.WriteString(nodeStaticContent(title, excludeTypes, includeTextMarkATitleURL,
						includeAssetPath, fullAttrView, unescapeBlockRef, includeOCRAssets))
					buf.WriteByte(' ')
				}
			}
			if ast.NodeCallout == n.Type {
				buf.WriteString(n.CalloutType)
				buf.WriteString(" ")
				if "" != n.CalloutIcon && 0 == n.CalloutIconType {
					buf.WriteString(n.CalloutIcon)
					buf.WriteString(" ")
				}
				if "" != n.CalloutTitle {
					if titleTree := parse.Inline("", []byte(n.CalloutTitle), luteEngine.ParseOptions); nil != titleTree && nil != titleTree.Root.FirstChild.FirstChild {
						var inlines []*ast.Node
						for c := titleTree.Root.FirstChild.FirstChild; nil != c; c = c.Next {
							inlines = append(inlines, c)
						}
						for _, inline := range inlines {
							buf.WriteString(inline.Content())
						}
					}
					buf.WriteByte(' ')
				}
			}
			return ast.WalkContinue
		}

		if ast.NodeCustomBlock == n.Type {
			if !gulu.Str.Contains(n.Type.String(), excludeTypes) {
				buf.Write(n.Tokens)
			}
			lastSpace = false
			return ast.WalkSkipChildren
		}

		if gulu.Str.Contains(n.Type.String(), excludeTypes) {
			return ast.WalkContinue
		}

		switch n.Type {
		case ast.NodeTable:
			caption := n.IALAttr("caption")
			if "" != caption {
				caption = html.UnescapeHTMLStr(caption)
				if strings.Contains(caption, "caption-side:") && strings.Contains(caption, "bottom") {
					return ast.WalkContinue
				}
				caption = gulu.Str.SubStringBetween(caption, ">", "<")
				buf.WriteString(caption)
				buf.WriteByte(' ')
			}
		case ast.NodeTableCell:
			// 表格块写入数据库表时在单元格之间添加空格 https://github.com/siyuan-note/siyuan/issues/7654
			if 0 < buf.Len() && ' ' != buf.Bytes()[buf.Len()-1] {
				buf.WriteByte(' ')
			}
		case ast.NodeImage:
			linkDest := n.ChildByType(ast.NodeLinkDest)
			var linkDestStr, ocrText string
			if nil != linkDest {
				linkDestStr = linkDest.TokensStr()
				if includeOCRAssets {
					ocrText = util.GetAssetText(linkDestStr)
				}
			}

			linkText := n.ChildByType(ast.NodeLinkText)
			if nil != linkText {
				buf.Write(linkText.Tokens)
				buf.WriteByte(' ')
			}
			if "" != ocrText {
				buf.WriteString(ocrText)
				buf.WriteByte(' ')
			}
			if nil != linkDest {
				if !bytes.HasPrefix(linkDest.Tokens, []byte("assets/")) || includeAssetPath {
					buf.Write(linkDest.Tokens)
					buf.WriteByte(' ')
				}
			}
			if linkTitle := n.ChildByType(ast.NodeLinkTitle); nil != linkTitle {
				buf.Write(linkTitle.Tokens)
			}
			return ast.WalkSkipChildren
		case ast.NodeLinkText:
			buf.Write(n.Tokens)
			buf.WriteByte(' ')
		case ast.NodeLinkDest:
			buf.Write(n.Tokens)
			buf.WriteByte(' ')
		case ast.NodeLinkTitle:
			buf.Write(n.Tokens)
		case ast.NodeText, ast.NodeCodeBlockCode, ast.NodeMathBlockContent, ast.NodeHTMLBlock:
			tokens := n.Tokens
			if treenode.IsChartCodeBlockCode(n) {
				// 图表块的内容在数据库 `blocks` 表 `content` 字段中被转义 https://github.com/siyuan-note/siyuan/issues/6326
				tokens = html.UnescapeHTML(tokens)
			}
			buf.Write(tokens)
		case ast.NodeTextMark:
			for _, excludeType := range excludeTypes {
				if strings.HasPrefix(excludeType, "NodeTextMark-") {
					if n.IsTextMarkType(excludeType[len("NodeTextMark-"):]) {
						return ast.WalkContinue
					}
				}
			}

			if n.IsTextMarkType("tag") {
				buf.WriteByte('#')
			}
			content := visibleTextMarkContent(n)
			if unescapeBlockRef && treenode.IsBlockRef(n) {
				content = util.UnescapeHTML(content)
			}
			buf.WriteString(content)
			if n.IsTextMarkType("tag") {
				buf.WriteByte('#')
			}
			if n.IsTextMarkType("a") && includeTextMarkATitleURL {
				// 搜索不到超链接元素的 URL 和标题 https://github.com/siyuan-note/siyuan/issues/7352
				if "" != n.TextMarkATitle {
					buf.WriteString(" ")
					buf.WriteString(util.UnescapeHTML(n.TextMarkATitle))
				}

				if !strings.HasPrefix(n.TextMarkAHref, "assets/") || includeAssetPath {
					href := util.UnescapeHTML(n.TextMarkAHref)
					buf.WriteString(" ")
					buf.WriteString(util.UnescapeHTML(href))
				}
			}
		case ast.NodeBackslashContent:
			buf.Write(n.Tokens)
		case ast.NodeAudio, ast.NodeVideo:
			buf.WriteString(treenode.GetNodeSrcTokens(n))
			buf.WriteByte(' ')
		}
		lastSpace = false
		return ast.WalkContinue
	})

	// 这里不要 trim，否则无法搜索首尾空格
	// Improve search and replace for spaces https://github.com/siyuan-note/siyuan/issues/10231
	return buf.String()
}

func BatchGetBlockAttrsWitTrees(ids []string, trees map[string]*parse.Tree) (ret map[string]map[string]string) {
	ret = map[string]map[string]string{}

	hitCache := true
	for _, id := range ids {
		boxID := ""
		if tree := trees[id]; nil != tree {
			boxID = tree.Box
		}
		ial := cache.GetBlockIALWithBoxFallback(id, boxID)
		if nil != ial {
			ret[id] = ial
			continue
		}
		hitCache = false
		break
	}
	if hitCache {
		return
	}

	for _, id := range ids {
		tree := trees[id]
		if nil == tree {
			continue
		}

		ret[id] = getBlockAttrsFromTree(id, tree)
	}
	return
}

func BatchGetBlockAttrs(ids []string) (ret map[string]map[string]string) {
	ret = map[string]map[string]string{}

	hitCache := true
	for _, id := range ids {
		boxID := ""
		if bt := treenode.GetBlockTree(id); nil != bt {
			boxID = bt.BoxID
		}
		ial := cache.GetBlockIALWithBoxFallback(id, boxID)
		if nil != ial {
			ret[id] = ial
			continue
		}
		hitCache = false
		break
	}
	if hitCache {
		return
	}

	trees := filesys.LoadTrees(ids)
	for _, id := range ids {
		tree := trees[id]
		if nil == tree {
			continue
		}

		ret[id] = getBlockAttrsFromTree(id, tree)
	}
	return
}

func GetBlockAttrs(id string) (ret map[string]string) {
	ret = map[string]string{}
	// 写入端部分路径用 box-aware key、部分用 bare key，这里按 box-aware 优先、bare key 回退查询，
	// 避免漏掉任一命名空间的更新（如块绑定数据库后写 box-aware key，但旧 bare key 仍是绑定前旧值）。
	bt := treenode.GetBlockTree(id)
	boxID := ""
	if nil != bt {
		boxID = bt.BoxID
	}
	if cached := cache.GetBlockIALWithBoxFallback(id, boxID); nil != cached {
		ret = cached
		return
	}

	var tree *parse.Tree
	if nil != bt {
		tree, _ = filesys.LoadTree(bt.BoxID, bt.Path, luteEngine)
	} else {
		tree = loadTreeByBlockID(id)
	}
	if nil == tree {
		return
	}

	ret = getBlockAttrsFromTree(id, tree)
	return
}

func getBlockAttrsFromTree(id string, tree *parse.Tree) (ret map[string]string) {
	ret = map[string]string{}

	ial := cache.GetBlockIALWithBoxFallback(id, tree.Box)
	if nil != ial {
		maps.Copy(ret, ial)
		return
	}

	node := treenode.GetNodeInTree(tree, id)
	if nil == node {
		logging.LogWarnf("block [%s] not found", id)
		return
	}

	for _, kv := range node.KramdownIAL {
		ret[kv[0]] = html.UnescapeAttrVal(kv[1])
	}
	cache.PutBlockIALInBox(id, tree.Box, ret)
	return
}

func loadTreeByBlockID(id string) (ret *parse.Tree) {
	bt := treenode.GetBlockTree(id)
	if nil == bt {
		return
	}

	ret, err := filesys.LoadTree(bt.BoxID, bt.Path, luteEngine)
	if nil != err {
		return
	}
	return
}
