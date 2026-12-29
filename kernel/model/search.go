// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	stdhtml "html"
	"maps"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/88250/gulu"
	"github.com/88250/lute"
	"github.com/88250/lute/ast"
	"github.com/88250/lute/editor"
	"github.com/88250/lute/lex"
	"github.com/88250/lute/parse"
	"github.com/88250/vitess-sqlparser/sqlparser"
	"github.com/gin-gonic/gin"
	"github.com/jinzhu/copier"
	"github.com/siyuan-note/filelock"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/search"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/task"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
	"github.com/xrash/smetrics"
)

func ListInvalidBlockRefs(page, pageSize int, excludeBoxIDs, excludeDocIDs []string) (ret []*Block, matchedBlockCount, matchedRootCount, pageCount int) {
	excludedBlocks := map[string]bool{}
	if filter, args := buildPublishAccessExclusionFilter(nil, excludeDocIDs); filter != "" {
		rows, err := sql.QueryNoLimitArgsInBoxContext(context.Background(), "SELECT id FROM blocks WHERE NOT (1=1"+filter+")", "", args...)
		if err != nil {
			return []*Block{}, 0, 0, 0
		}
		for _, row := range rows {
			excludedBlocks[row["id"].(string)] = true
		}
	}
	refBlockMap := map[string][]string{}
	blockMap := map[string]bool{}
	var invalidBlockIDs []string
	notebooks, err := ListNotebooks()
	if err != nil {
		return
	}
	luteEngine := util.NewLute()
	for _, notebook := range notebooks {
		if slices.Contains(excludeBoxIDs, notebook.ID) {
			continue
		}
		pages := pagedPaths(filepath.Join(util.DataDir, notebook.ID), 32)
		for _, paths := range pages {
			var trees []*parse.Tree
			for _, localPath := range paths {
				tree, loadTreeErr := loadTree(localPath, luteEngine)
				if nil != loadTreeErr {
					continue
				}
				if isTreeExcludedByPublishAccess(tree, excludeDocIDs) {
					continue
				}
				trees = append(trees, tree)
			}
			for _, tree := range trees {
				ast.Walk(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
					if entering {
						if n.IsBlock() {
							blockMap[n.ID] = true
							return ast.WalkContinue
						}

						if ast.NodeTextMark == n.Type && !excludedBlocks[treenode.ParentBlock(n).ID] {
							if n.IsTextMarkType("a") {
								if after, ok := strings.CutPrefix(n.TextMarkAHref, "siyuan://blocks/"); ok {
									defID := after
									if strings.Contains(defID, "?") {
										defID = strings.Split(defID, "?")[0]
									}
									refID := treenode.ParentBlock(n).ID
									if defIDs := refBlockMap[refID]; 1 > len(defIDs) {
										refBlockMap[refID] = []string{defID}
									} else {
										refBlockMap[refID] = append(defIDs, defID)
									}
								}
							} else if n.IsTextMarkType("block-ref") {
								defID := n.TextMarkBlockRefID
								refID := treenode.ParentBlock(n).ID
								if defIDs := refBlockMap[refID]; 1 > len(defIDs) {
									refBlockMap[refID] = []string{defID}
								} else {
									refBlockMap[refID] = append(defIDs, defID)
								}
							}
						}
					}
					return ast.WalkContinue
				})
			}
		}
	}

	invalidDefIDs := map[string]bool{}
	for _, refDefIDs := range refBlockMap {
		for _, defID := range refDefIDs {
			invalidDefIDs[defID] = true
		}
	}

	var toRemoves []string
	for defID := range invalidDefIDs {
		if _, ok := blockMap[defID]; ok {
			toRemoves = append(toRemoves, defID)
		}
	}
	for _, toRemove := range toRemoves {
		delete(invalidDefIDs, toRemove)
	}

	toRemoves = nil
	for refID, defIDs := range refBlockMap {
		var tmp []string
		for _, defID := range defIDs {
			if _, ok := invalidDefIDs[defID]; !ok {
				tmp = append(tmp, defID)
			}
		}

		for _, toRemove := range tmp {
			defIDs = gulu.Str.RemoveElem(defIDs, toRemove)
		}

		if 1 > len(defIDs) {
			toRemoves = append(toRemoves, refID)
		}
	}
	for _, toRemove := range toRemoves {
		delete(refBlockMap, toRemove)
	}

	for refID := range refBlockMap {
		invalidBlockIDs = append(invalidBlockIDs, refID)
	}
	invalidBlockIDs = gulu.Str.RemoveDuplicatedElem(invalidBlockIDs)

	sort.Strings(invalidBlockIDs)
	allInvalidBlockIDs := invalidBlockIDs

	start := (page - 1) * pageSize
	end := min(page*pageSize, len(invalidBlockIDs))
	invalidBlockIDs = invalidBlockIDs[start:end]

	sqlBlocks := sql.GetBlocks(invalidBlockIDs)
	var tmp []*sql.Block
	for _, sqlBlock := range sqlBlocks {
		if nil != sqlBlock {
			tmp = append(tmp, sqlBlock)
		}
	}
	sqlBlocks = tmp

	ret = fromSQLBlocks(&sqlBlocks, "", 36)
	if 1 > len(ret) {
		ret = []*Block{}
	}
	matchedBlockCount = len(allInvalidBlockIDs)
	rootCount := map[string]bool{}
	for _, id := range allInvalidBlockIDs {
		bt := treenode.GetBlockTree(id)
		if nil == bt {
			continue
		}
		rootCount[bt.RootID] = true
	}
	matchedRootCount = len(rootCount)
	pageCount = (matchedBlockCount + pageSize - 1) / pageSize
	return
}

type EmbedBlock struct {
	Block               *Block       `json:"block"`
	BlockPaths          []*BlockPath `json:"blockPaths"`
	AllowChildOperation bool         `json:"allowChildOperation"`
}

func UpdateEmbedBlock(id, content string) (err error) {
	bt := treenode.GetBlockTree(id)
	if nil == bt {
		err = ErrBlockNotFound
		return
	}

	if treenode.TypeAbbr(ast.NodeBlockQueryEmbed.String()) != bt.Type {
		err = errors.New("not query embed block")
		return
	}

	embedBlock := &EmbedBlock{
		Block: &Block{
			Markdown: content,
		},
	}

	updateEmbedBlockContent(id, []*EmbedBlock{embedBlock}, bt.BoxID)
	return
}

func GetEmbedBlock(embedBlockID string, includeIDs []string, headingMode int, breadcrumb bool) (ret []*EmbedBlock) {
	return getEmbedBlock(embedBlockID, includeIDs, headingMode, breadcrumb, nil, "")
}

func GetEmbedBlockInBox(embedBlockID string, includeIDs []string, headingMode int, breadcrumb bool, boxID string) (ret []*EmbedBlock) {
	return getEmbedBlock(embedBlockID, includeIDs, headingMode, breadcrumb, nil, boxID)
}

func GetEmbedBlockForPublish(c *gin.Context, publishAccess PublishAccess, embedBlockID string, includeIDs []string, headingMode int, breadcrumb bool) (ret []*EmbedBlock) {
	return getEmbedBlock(embedBlockID, includeIDs, headingMode, breadcrumb, newBlockDOMPublishAccess(c, "", publishAccess), "")
}

func getEmbedBlock(embedBlockID string, includeIDs []string, headingMode int, breadcrumb bool, access *BlockDOMPublishAccess, boxID string) (ret []*EmbedBlock) {
	validIDs := validEmbedBlockIDs(includeIDs, 1024)
	var sqlBlocks []*sql.Block
	if boxID != "" {
		sqlBlocks = sql.GetBlocksInBox(validIDs, boxID)
	} else {
		sqlBlocks = sql.GetBlocks(validIDs)
	}
	var existingBlocks []*sql.Block
	for _, block := range sqlBlocks {
		if nil != block {
			existingBlocks = append(existingBlocks, block)
		}
	}
	sqlBlocks = existingBlocks

	// 根据 includeIDs 的顺序排序 Improve `//!js` query embed block result sorting https://github.com/siyuan-note/siyuan/issues/9977
	m := map[string]int{}
	for i, id := range validIDs {
		m[id] = i
	}
	sort.Slice(sqlBlocks, func(i, j int) bool {
		return m[sqlBlocks[i].ID] < m[sqlBlocks[j].ID]
	})

	ret = buildEmbedBlock(embedBlockID, []string{}, headingMode, breadcrumb, "", sqlBlocks, access, boxID)
	return
}

func validEmbedBlockIDs(includeIDs []string, limit int) (ret []string) {
	if 1 > limit {
		return
	}
	seen := map[string]struct{}{}
	for _, id := range includeIDs {
		if !ast.IsNodeIDPattern(id) {
			continue
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		ret = append(ret, id)
		if limit <= len(ret) {
			break
		}
	}
	return
}

func GetQueryEmbedStatement(embedBlockID string) (stmt, boxID string, err error) {
	bt := treenode.GetBlockTree(embedBlockID)
	if nil == bt {
		err = ErrBlockNotFound
		return
	}
	if treenode.TypeAbbr(ast.NodeBlockQueryEmbed.String()) != bt.Type {
		err = errors.New("not query embed block")
		return
	}

	tree, loadErr := filesys.LoadTree(bt.BoxID, bt.Path, util.NewLute())
	if nil != loadErr {
		err = loadErr
		return
	}
	node := treenode.GetNodeInTree(tree, embedBlockID)
	if nil == node || ast.NodeBlockQueryEmbed != node.Type {
		err = ErrBlockNotFound
		return
	}
	scriptNode := node.ChildByType(ast.NodeBlockQueryEmbedScript)
	if nil == scriptNode {
		err = errors.New("query embed block statement not found")
		return
	}

	stmt = stdhtml.UnescapeString(scriptNode.TokensStr())
	stmt = strings.ReplaceAll(stmt, editor.IALValEscNewLine, "\n")
	boxID = bt.BoxID
	return
}

// SearchEmbedBlockInBox 与 SearchEmbedBlock 一致，但按 boxID 路由 SQL 到加密 content db。
// 加密笔记本的嵌入块查询走独立加密库（全局 siyuan.db 不含加密数据），boxID 为空时落回全局库。
func SearchEmbedBlockInBox(embedBlockID, stmt string, excludeIDs []string, headingMode int, breadcrumb bool, boxID string) (ret []*EmbedBlock) {
	return searchEmbedBlockInBox(embedBlockID, stmt, excludeIDs, headingMode, breadcrumb, boxID, nil)
}

func SearchEmbedBlockForPublish(c *gin.Context, publishAccess PublishAccess, embedBlockID, stmt string, excludeIDs []string, headingMode int, breadcrumb bool,
	boxID string) (ret []*EmbedBlock) {
	return searchEmbedBlockInBox(embedBlockID, stmt, excludeIDs, headingMode, breadcrumb, boxID, newBlockDOMPublishAccess(c, "", publishAccess))
}

func searchEmbedBlockInBox(embedBlockID, stmt string, excludeIDs []string, headingMode int, breadcrumb bool, boxID string,
	access *BlockDOMPublishAccess) (ret []*EmbedBlock) {
	confSearchSnapshot := Conf.LoadSearch()

	var sqlBlocks []*sql.Block
	if "" != boxID {
		sqlBlocks = sql.SelectBlocksRawStmtNoParseInBox(stmt, confSearchSnapshot.Limit, boxID)
	} else {
		sqlBlocks = sql.SelectBlocksRawStmtNoParse(stmt, confSearchSnapshot.Limit)
	}
	ret = buildEmbedBlock(embedBlockID, excludeIDs, headingMode, breadcrumb, treenode.GetEmbedBlockRefID(stmt), sqlBlocks, access, boxID)
	return
}

func buildEmbedBlock(embedBlockID string, excludeIDs []string, headingMode int, breadcrumb bool, embedBlockRefID string,
	sqlBlocks []*sql.Block, access *BlockDOMPublishAccess, boxID string) (ret []*EmbedBlock) {
	var tmp []*sql.Block
	for _, b := range sqlBlocks {
		if "query_embed" == b.Type { // 嵌入块不再嵌入
			// 嵌入块支持搜索 https://github.com/siyuan-note/siyuan/issues/7112
			// 这里会导致上面的 limit 限制不准确，导致结果变少，暂时没有解决方案，只能靠用户自己调整 SQL，加上 type != 'query_embed' 的条件
			continue
		}
		if !gulu.Str.Contains(b.ID, excludeIDs) {
			tmp = append(tmp, b)
		}
	}
	sqlBlocks = tmp

	// 缓存最多 128 棵语法树
	trees := map[string]*parse.Tree{}
	count := 0
	for _, sb := range sqlBlocks {
		if nil == trees[sb.RootID] {
			tree, _ := LoadTreeByBlockID(sb.RootID)
			if nil == tree {
				continue
			}
			trees[sb.RootID] = tree
			count++
		}
		if 127 < count {
			break
		}
	}

	for _, sb := range sqlBlocks {
		block, blockPaths := getEmbeddedBlock(trees, sb, headingMode, breadcrumb, access)
		if nil == block {
			continue
		}
		ret = append(ret, &EmbedBlock{
			Block:               block,
			BlockPaths:          blockPaths,
			AllowChildOperation: embedBlockRefID == block.ID && block.IsContainerBlock(),
		})
	}

	if access == nil {
		// 嵌入块支持搜索 https://github.com/siyuan-note/siyuan/issues/7112
		task.AppendTaskWithTimeout(task.DatabaseIndexEmbedBlock, 30*time.Second, updateEmbedBlockContent, embedBlockID, ret, boxID)
	}

	// 添加笔记本名称
	var boxIDs []string
	for _, embedBlock := range ret {
		boxIDs = append(boxIDs, embedBlock.Block.Box)
	}
	boxIDs = gulu.Str.RemoveDuplicatedElem(boxIDs)
	boxNames := Conf.BoxNames(boxIDs)
	for _, embedBlock := range ret {
		name := boxNames[embedBlock.Block.Box]
		embedBlock.Block.HPath = name + embedBlock.Block.HPath
	}

	if 1 > len(ret) {
		ret = []*EmbedBlock{}
	}
	return
}

func SearchRefBlock(id, rootID, keyword string, beforeLen int, isSquareBrackets, isDatabase bool) (ret []*Block, newDoc bool) {
	return SearchRefBlockInBox(id, rootID, keyword, beforeLen, isSquareBrackets, isDatabase, "")
}

// SearchRefBlockInBox 与 SearchRefBlock 一致，但按 boxID 路由到加密 db 或全局 db。
// 加密笔记本内搜索块引目标时传入 boxID，只搜该 box 自己的加密 db，避免跨加密边界引用。
func SearchRefBlockInBox(id, rootID, keyword string, beforeLen int, isSquareBrackets, isDatabase bool, boxID string) (ret []*Block, newDoc bool) {
	return searchRefBlockInBox(id, rootID, keyword, beforeLen, isSquareBrackets, isDatabase, boxID, false, nil, nil)
}

func SearchRefBlockForPublish(id, rootID, keyword string, beforeLen int, isSquareBrackets, isDatabase bool, excludeBoxIDs, excludeDocIDs []string) ([]*Block, bool) {
	return searchRefBlockInBox(id, rootID, keyword, beforeLen, isSquareBrackets, isDatabase, "", true, excludeBoxIDs, excludeDocIDs)
}

func searchRefBlockInBox(id, rootID, keyword string, beforeLen int, isSquareBrackets, isDatabase bool, boxID string, forPublish bool, excludeBoxIDs, excludeDocIDs []string) (ret []*Block, newDoc bool) {
	confEditorSnapshot := Conf.LoadEditor()

	cachedTrees := map[string]*parse.Tree{}
	nodeTrees := map[string]*parse.Tree{}
	var nodeIDs []string
	var nodes []*ast.Node

	onlyDoc := false
	if isSquareBrackets {
		onlyDoc = confEditorSnapshot.OnlySearchForDoc
	}

	if "" == keyword {
		// 查询为空时默认的块引排序规则按最近引用优先 https://github.com/siyuan-note/siyuan/issues/3218

		searchSettings := Conf.LoadSearch()
		if forPublish {
			readerSettings := *searchSettings
			readerSettings.DatabaseBlock = false
			searchSettings = &readerSettings
		}
		typeFilter := searchSettings.TypeFilter()
		ignoreLines := getRefSearchIgnoreLines()
		refUsed := GetRefUsed()
		excludeFilter, excludeArgs := buildPublishAccessExclusionFilter(excludeBoxIDs, excludeDocIDs, "b.")
		refs := sql.QueryRefsRecentFilteredInBox(onlyDoc, typeFilter, ignoreLines, sortedRefUsedIDs(refUsed), boxID, excludeFilter, excludeArgs)
		// 查询阶段已将有使用记录的目标块放入候选集，这里再按最近引用时间精确排序。
		// 无记录的历史数据保持 refs.id DESC 兜底顺序。
		sort.SliceStable(refs, func(i, j int) bool {
			ti, oki := refUsed[refs[i].DefBlockID]
			tj, okj := refUsed[refs[j].DefBlockID]
			if oki && okj {
				return ti > tj
			}
			if oki != okj {
				return oki
			}
			return false
		})
		if 32 < len(refs) {
			refs = refs[:32]
		}
		var defBlockIDs []string
		for _, ref := range refs {
			defBlockIDs = append(defBlockIDs, ref.DefBlockID)
		}
		bts := treenode.GetBlockTreesInBox(defBlockIDs, boxID)

		for _, ref := range refs {
			// 按目标块的当前索引定位文档，兼容引用记录中尚未更新的所属文档信息。
			bt := bts[ref.DefBlockID]
			if nil == bt {
				continue
			}
			tree := cachedTrees[bt.RootID]
			if nil == tree {
				tree, _ = loadTreeByBlockTree(bt)
			}
			if nil == tree {
				continue
			}
			cachedTrees[bt.RootID] = tree

			node := treenode.GetNodeInTree(tree, ref.DefBlockID)
			if nil == node {
				continue
			}

			nodes = append(nodes, node)
			nodeIDs = append(nodeIDs, node.ID)
			nodeTrees[node.ID] = tree
		}

		refCount := sql.QueryRefCountInBox(nodeIDs, boxID)

		for _, node := range nodes {
			tree := nodeTrees[node.ID]
			sqlBlock := sql.BuildBlockFromNode(node, tree)
			if nil == sqlBlock {
				return
			}

			block := fromSQLBlock(sqlBlock, "", 0)
			block.RefText = getNodeRefText(node)
			block.RefText = maxContent(block.RefText, confEditorSnapshot.BlockRefDynamicAnchorTextMaxLen)
			block.RefCount = refCount[node.ID]
			ret = append(ret, block)
		}

		if 1 > len(ret) {
			ret = []*Block{}
		}

		prependNotebookNameInHPath(ret)
		filterSelfHPath(ret)
		return
	}

	ret = fullTextSearchRefBlockInBox(keyword, beforeLen, onlyDoc, boxID, forPublish, excludeBoxIDs, excludeDocIDs)
	tmp := ret[:0]
	var btsID []string
	for _, b := range ret {
		btsID = append(btsID, b.RootID)
	}
	btsID = gulu.Str.RemoveDuplicatedElem(btsID)
	bts := treenode.GetBlockTreesInBox(btsID, boxID)
	for _, b := range ret {
		tree := cachedTrees[b.RootID]
		if nil == tree {
			tree, _ = loadTreeByBlockTree(bts[b.RootID])
		}
		if nil == tree {
			continue
		}
		cachedTrees[b.RootID] = tree
		b.RefText = getBlockRefText(b.ID, tree)

		hitFirstChildID := false
		if b.IsContainerBlock() && "NodeDocument" != b.Type {
			// `((` 引用候选中排除当前块的父块 https://github.com/siyuan-note/siyuan/issues/4538
			tree = cachedTrees[b.RootID]
			if nil == tree {
				tree, _ = loadTreeByBlockTree(bts[b.RootID])
				cachedTrees[b.RootID] = tree
			}
			if nil != tree {
				bNode := treenode.GetNodeInTree(tree, b.ID)
				if fc := treenode.FirstLeafBlock(bNode); nil != fc && fc.ID == id {
					hitFirstChildID = true
				}
			}
		}

		if "NodeAttributeView" == b.Type {
			// 数据库块可以添加到自身数据库块中，当前文档也可以添加到自身数据库块中
			tmp = append(tmp, b)
			nodeIDs = append(nodeIDs, b.ID)
			nodeTrees[b.ID] = tree
		} else {
			// 排除自身块、父块和根块
			if b.ID != id && !hitFirstChildID && b.ID != rootID {
				tmp = append(tmp, b)
				nodeIDs = append(nodeIDs, b.ID)
				nodeTrees[b.ID] = tree
			}
		}

	}
	ret = tmp

	refCount := sql.QueryRefCountInBox(nodeIDs, boxID)
	for _, b := range ret {
		b.RefCount = refCount[b.ID]
	}

	if !isDatabase {
		// 如果非数据库中搜索块引，则不允许新建重名文档
		if block := treenode.GetBlockTreeInBox(id, boxID); nil != block {
			parentID := block.RootID
			resolved, resolveErr := ResolveDocPath(block.BoxID, "document", &parentID, []string{keyword})
			newDoc = resolveErr == nil && resolved.Status == "missing"
		}
	} else { // 如果是数据库中搜索绑定块，则允许新建重名文档 https://github.com/siyuan-note/siyuan/issues/11713
		newDoc = true
	}

	prependNotebookNameInHPath(ret)
	filterSelfHPath(ret)
	return
}

func filterSelfHPath(blocks []*Block) {
	// 简化搜索结果列表中的文档块路径 Simplify document block paths in search results https://github.com/siyuan-note/siyuan/issues/13364
	// 文档块不显示自己的路径（最后一层）

	for _, b := range blocks {
		if b.IsDoc() {
			if metadata, err := treenode.GetDocumentMetadata(b.Box, b.RootID); err == nil {
				b.HPath = trimDocumentTitleHPath(b.HPath, metadata.Title.Text)
			}
		}
	}
}

func trimDocumentTitleHPath(hPath, title string) string {
	inTag := false
	var separators []int
	for i, r := range hPath {
		switch r {
		case '<':
			inTag = true
		case '>':
			inTag = false
		case '/':
			if !inTag {
				separators = append(separators, i)
			}
		}
	}
	position := len(separators) - strings.Count(title, "/") - 1
	if position < 0 {
		return hPath
	}
	prefix := hPath[:separators[position]+1]
	if strings.Count(prefix, "<mark>") > strings.Count(prefix, "</mark>") {
		prefix += "</mark>"
	}
	return prefix
}

func prependNotebookNameInHPath(blocks []*Block) {
	// 在 hPath 中加入笔记本名 Show notebooks in hpath of block ref search list results https://github.com/siyuan-note/siyuan/issues/9378

	var boxIDs []string
	for _, b := range blocks {
		boxIDs = append(boxIDs, b.Box)
	}
	boxIDs = gulu.Str.RemoveDuplicatedElem(boxIDs)
	boxNames := Conf.BoxNames(boxIDs)
	for _, b := range blocks {
		name := boxNames[b.Box]
		b.HPath = util.EscapeHTML(name) + b.HPath
	}
}

func FindReplace(keyword, replacement string, replaceTypes map[string]bool, ids []string, paths, boxes []string, types, subTypes map[string]bool, method, orderBy, groupBy int) (err error) {
	// orderBy 和 groupBy 仅用于兼容现有调用，替换目标不依赖搜索结果的展示顺序和分组方式。
	return FindReplaceInBox(keyword, replacement, replaceTypes, ids, paths, boxes, types, subTypes, method, "")
}

// FindReplaceInBox 与 FindReplace 一致，但按 boxID 路由到加密 db 或全局 db。
func FindReplaceInBox(keyword, replacement string, replaceTypes map[string]bool, ids []string, paths, boxes []string, types, subTypes map[string]bool, method int, boxID string) (err error) {
	return findReplaceInBox(keyword, replacement, replaceTypes, ids, paths, boxes, types, subTypes, method, boxID, nil)
}

func findReplaceInBox(keyword, replacement string, replaceTypes map[string]bool, ids []string, paths, boxes []string, types, subTypes map[string]bool, method int, boxID string, beforeCommit func()) (err error) {
	// method：0：文本，1：查询语法，2：SQL，3：正则表达式，4：语义搜索。
	// SQL 和语义搜索不支持替换，必须在查询目标和生成历史前拒绝。
	if 2 == method || 4 == method {
		err = errors.New(Conf.Language(132))
		return
	}

	if 1 == method {
		// 将查询语法等价于关键字，因为 keyword 参数已经是结果关键字了
		// Find and replace supports query syntax https://github.com/siyuan-note/siyuan/issues/14937
		method = 0
	}

	// No longer trim spaces for the keyword and replacement https://github.com/siyuan-note/siyuan/issues/9229
	if keyword == replacement {
		return
	}

	r, _ := regexp.Compile(keyword)
	tagReplacement := strings.TrimSuffix(strings.TrimPrefix(replacement, "#"), "#")
	escapedKey := util.EscapeHTML(keyword)
	escapedKey = strings.ReplaceAll(escapedKey, "&#34;", "&quot;")
	escapedKey = strings.ReplaceAll(escapedKey, "&#39;", "'")
	ids = gulu.Str.RemoveDuplicatedElem(ids)
	renameRootTitles := map[string]string{}
	sourceRootTitles := map[string]treenode.DocumentTitle{}
	cachedTrees := map[string]*parse.Tree{}
	originals := map[string][]byte{}

	historyDir, err := getHistoryDir(HistoryOpReplace)
	if err != nil {
		return
	}

	if 1 > len(ids) {
		// `Replace All` is no longer affected by pagination https://github.com/siyuan-note/siyuan/issues/8265
		// 替换目标始终使用未分组的块级结果，分组仅影响搜索结果展示
		// https://github.com/siyuan-note/siyuan/issues/10825
		blocks, _, _, _, _ := FullTextSearchBlock(BlockSearchOptions{
			Query:       keyword,
			Boxes:       boxes,
			Paths:       paths,
			Types:       types,
			SubTypes:    subTypes,
			Method:      method,
			OrderBy:     0,
			GroupBy:     0,
			Page:        1,
			PageSize:    math.MaxInt,
			BoxID:       boxID,
			SearchHPath: new(false),
		})
		for _, block := range blocks {
			ids = append(ids, block.ID)
		}
	}

	for _, id := range ids {
		bt := treenode.GetBlockTree(id)
		if nil == bt {
			continue
		}

		tree := cachedTrees[bt.RootID]
		if nil != tree {
			continue
		}

		tree, originals[bt.RootID], err = filesys.LoadTreeSnapshot(bt.BoxID, bt.Path, util.NewLute())
		if err != nil {
			return
		}

		generateTreeHistory(tree, historyDir)

		cachedTrees[bt.RootID] = tree
	}
	indexHistoryDir(filepath.Base(historyDir), util.NewLute())

	luteEngine := util.NewLute()
	var reloadTreeIDs []string
	updateNodes := map[string]*ast.Node{}
	pendingNodes := map[string]map[string]*ast.Node{}
	var changedRoots []string
	seenRoots := map[string]bool{}
	defer func() {
		sql.FlushQueue()
		for _, rootID := range reloadTreeIDs {
			ReloadProtyle(rootID)
		}
		updateAttributeViewBlockText(updateNodes)
		sql.FlushQueue()
		util.PushClearProgress()
	}()
	for i, id := range ids {
		bt := treenode.GetBlockTree(id)
		if nil == bt {
			continue
		}

		tree := cachedTrees[bt.RootID]
		if nil == tree {
			continue
		}

		node := treenode.GetNodeInTree(tree, id)
		if nil == node {
			continue
		}

		if ast.NodeDocument == node.Type {
			if !replaceTypes["docTitle"] {
				continue
			}

			title := treenode.ReadDocumentTitle(node).Text
			tags := node.IALAttr("tags")
			sourceAware := node.DocumentTitle != nil || !IsBoxDoc(tree.Box, node.ID)
			if sourceAware {
				previous := treenode.ReadDocumentTitle(node)
				changed, replaceErr := replaceDocumentTitleText(node, method, keyword, replacement, r)
				if replaceErr != nil {
					return replaceErr
				}
				if changed {
					sourceRootTitles[node.ID] = previous
				}
			}
			if 0 == method {
				if newTitle, matched := replaceSearchText(title, method, keyword, replacement, r); matched && !sourceAware {
					renameRootTitles[node.ID] = newTitle
				}

				if newTags, matched := replaceSearchText(tags, method, keyword, tagReplacement, r); matched {
					tags = newTags
					tags = strings.ReplaceAll(tags, editor.Zwsp, "")
					node.SetIALAttr("tags", tags)
					ReloadTag()
				}
			} else if 3 == method {
				if nil != r && r.MatchString(title) && !sourceAware {
					renameRootTitles[node.ID] = r.ReplaceAllString(title, replacement)
				}

				if nil != r && r.MatchString(tags) {
					tags = r.ReplaceAllString(tags, tagReplacement)
					tags = strings.ReplaceAll(tags, editor.Zwsp, "")
					node.SetIALAttr("tags", tags)
					ReloadTag()
				}
			}
		} else {
			finishRich, richErr := treenode.MaterializeTableCellRich(node)
			if richErr != nil {
				return richErr
			}
			finishTitles := treenode.MaterializeInlineTitles(node)
			var unlinks []*ast.Node
			skipReplaceNodes := map[*ast.Node]struct{}{}
			if replaceTypes["text"] {
				skipReplaceNodes, _ = replaceTextAcrossBackslashes(node, method, keyword, replacement, r, luteEngine)
			}
			ast.Walk(node, func(n *ast.Node, entering bool) ast.WalkStatus {
				if !entering {
					return ast.WalkContinue
				}
				if _, ok := skipReplaceNodes[n]; ok {
					return ast.WalkSkipChildren
				}

				switch n.Type {
				case ast.NodeText:
					if !replaceTypes["text"] {
						return ast.WalkContinue
					}
					if nil != n.Parent && ast.NodeBackslash == n.Parent.Type {
						return ast.WalkContinue
					}

					if replaceTextNode(n, method, keyword, replacement, r, luteEngine) {
						unlinks = append(unlinks, n)
					}
				case ast.NodeLinkDest:
					if !replaceTypes["imgSrc"] {
						return ast.WalkContinue
					}

					replaceNodeTokens(n, method, keyword, strings.TrimSpace(replacement), r)
					if 1 > len(n.Tokens) {
						unlinks = append(unlinks, n.Parent)
						mergeSamePreNext(n)
					}
				case ast.NodeLinkText:
					if !replaceTypes["imgText"] {
						return ast.WalkContinue
					}

					replaceNodeTokens(n, method, keyword, replacement, r)
				case ast.NodeLinkTitle:
					if !replaceTypes["imgTitle"] {
						return ast.WalkContinue
					}

					replaceNodeTokens(n, method, keyword, replacement, r)
				case ast.NodeCodeBlockCode:
					if !replaceTypes["codeBlock"] {
						return ast.WalkContinue
					}

					replaceNodeTokens(n, method, keyword, replacement, r)
				case ast.NodeMathBlockContent:
					if !replaceTypes["mathBlock"] {
						return ast.WalkContinue
					}

					replaceNodeTokens(n, method, keyword, replacement, r)
				case ast.NodeHTMLBlock:
					if !replaceTypes["htmlBlock"] {
						return ast.WalkContinue
					}

					replaceNodeTokens(n, method, keyword, replacement, r)
				case ast.NodeTextMark:
					if n.IsTextMarkType("code") {
						if !replaceTypes["code"] {
							return ast.WalkContinue
						}

						n.TextMarkTextContent, _ = replaceEscapedTextMarkContent(n.TextMarkTextContent, method, keyword, replacement, r)

						if "" == n.TextMarkTextContent {
							unlinks = append(unlinks, n)
							mergeSamePreNext(n)
						}
					} else if n.IsTextMarkType("a") {
						if replaceTypes["aText"] {
							n.TextMarkTextContent, _ = replaceEscapedTextMarkContent(n.TextMarkTextContent, method, keyword, replacement, r)
							if "" == n.TextMarkTextContent {
								unlinks = append(unlinks, n)
								mergeSamePreNext(n)
							}
						}

						if replaceTypes["aTitle"] {
							if 0 == method {
								title := util.UnescapeHTML(n.TextMarkATitle)
								if content, matched := replaceSearchText(title, method, escapedKey, replacement, r); matched {
									n.TextMarkATitle = content
								} else if content, matched = replaceSearchText(title, method, keyword, replacement, r); matched {
									n.TextMarkATitle = content
								}
							} else if 3 == method {
								if nil != r && r.MatchString(n.TextMarkATitle) {
									n.TextMarkATitle = r.ReplaceAllString(n.TextMarkATitle, replacement)
								}
							}
						}

						if replaceTypes["aHref"] {
							if 0 == method {
								href := util.UnescapeHTML(n.TextMarkAHref)
								if content, matched := replaceSearchText(href, method, escapedKey, util.EscapeHTML(replacement), r); matched {
									n.TextMarkAHref = content
								} else if content, matched = replaceSearchText(href, method, keyword, strings.TrimSpace(replacement), r); matched {
									n.TextMarkAHref = content
								}
							} else if 3 == method {
								if nil != r && r.MatchString(n.TextMarkAHref) {
									n.TextMarkAHref = r.ReplaceAllString(n.TextMarkAHref, strings.TrimSpace(replacement))
								}
							}

							if "" == n.TextMarkAHref {
								if "" == n.TextMarkTextContent {
									unlinks = append(unlinks, n)
									mergeSamePreNext(n)
								} else {
									n.Type = ast.NodeText
									n.Tokens = []byte(n.TextMarkTextContent)
								}
							}
						}
					} else if n.IsTextMarkType("em") {
						if !replaceTypes["em"] {
							return ast.WalkContinue
						}

						replaceNodeTextMarkTextContent(n, method, keyword, escapedKey, replacement, r, "em", luteEngine)
						if "" == n.TextMarkTextContent {
							unlinks = append(unlinks, n)
							mergeSamePreNext(n)
						}
					} else if n.IsTextMarkType("strong") {
						if !replaceTypes["strong"] {
							return ast.WalkContinue
						}

						replaceNodeTextMarkTextContent(n, method, keyword, escapedKey, replacement, r, "strong", luteEngine)
						if "" == n.TextMarkTextContent {
							unlinks = append(unlinks, n)
							mergeSamePreNext(n)
						}
					} else if n.IsTextMarkType("kbd") {
						if !replaceTypes["kbd"] {
							return ast.WalkContinue
						}

						replaceNodeTextMarkTextContent(n, method, keyword, escapedKey, replacement, r, "kbd", luteEngine)
						if "" == n.TextMarkTextContent {
							unlinks = append(unlinks, n)
						}
					} else if n.IsTextMarkType("mark") {
						if !replaceTypes["mark"] {
							return ast.WalkContinue
						}

						replaceNodeTextMarkTextContent(n, method, keyword, escapedKey, replacement, r, "mark", luteEngine)
						if "" == n.TextMarkTextContent {
							unlinks = append(unlinks, n)
							mergeSamePreNext(n)
						}
					} else if n.IsTextMarkType("s") {
						if !replaceTypes["s"] {
							return ast.WalkContinue
						}

						replaceNodeTextMarkTextContent(n, method, keyword, escapedKey, replacement, r, "s", luteEngine)
						if "" == n.TextMarkTextContent {
							unlinks = append(unlinks, n)
							mergeSamePreNext(n)
						}
					} else if n.IsTextMarkType("sub") {
						if !replaceTypes["sub"] {
							return ast.WalkContinue
						}

						replaceNodeTextMarkTextContent(n, method, keyword, escapedKey, replacement, r, "sub", luteEngine)
						if "" == n.TextMarkTextContent {
							unlinks = append(unlinks, n)
						}
					} else if n.IsTextMarkType("sup") {
						if !replaceTypes["sup"] {
							return ast.WalkContinue
						}

						replaceNodeTextMarkTextContent(n, method, keyword, escapedKey, replacement, r, "sup", luteEngine)
						if "" == n.TextMarkTextContent {
							unlinks = append(unlinks, n)
						}
					} else if n.IsTextMarkType("tag") {
						if !replaceTypes["tag"] {
							return ast.WalkContinue
						}

						replaceNodeTextMarkTextContent(n, method, keyword, escapedKey, replacement, r, "tag", luteEngine)
						if "" == n.TextMarkTextContent {
							unlinks = append(unlinks, n)
						}

						ReloadTag()
					} else if n.IsTextMarkType("u") {
						if !replaceTypes["u"] {
							return ast.WalkContinue
						}

						replaceNodeTextMarkTextContent(n, method, keyword, escapedKey, replacement, r, "u", luteEngine)
						if "" == n.TextMarkTextContent {
							unlinks = append(unlinks, n)
							mergeSamePreNext(n)
						}
					} else if n.IsTextMarkType("inline-math") {
						if !replaceTypes["inlineMath"] {
							return ast.WalkContinue
						}

						n.TextMarkInlineMathContent, _ = replaceSearchText(n.TextMarkInlineMathContent, method, keyword, replacement, r)

						if "" == n.TextMarkInlineMathContent {
							unlinks = append(unlinks, n)
						}
					} else if n.IsTextMarkType("inline-memo") {
						if !replaceTypes["inlineMemo"] {
							return ast.WalkContinue
						}

						if content, matched := replaceSearchText(n.TextMarkInlineMemoContent, method, keyword, replacement, r); matched {
							n.TextMarkInlineMemoContent = content
							n.TextMarkTextContent, _ = replaceEscapedTextMarkContent(n.TextMarkTextContent, method, keyword, replacement, r)
						}

						if "" == n.TextMarkTextContent {
							unlinks = append(unlinks, n)
						}
					} else if n.IsTextMarkType("text") {
						// Search and replace fails in some cases https://github.com/siyuan-note/siyuan/issues/10016
						if !replaceTypes["text"] {
							return ast.WalkContinue
						}

						replaceNodeTextMarkTextContent(n, method, keyword, escapedKey, replacement, r, "text", luteEngine)
						if "" == n.TextMarkTextContent {
							unlinks = append(unlinks, n)
							mergeSamePreNext(n)
						}
					} else if n.IsTextMarkType("block-ref") {
						if !replaceTypes["blockRef"] {
							return ast.WalkContinue
						}

						if content, matched := replaceEscapedTextMarkContent(n.TextMarkTextContent, method, keyword, replacement, r); matched {
							n.TextMarkTextContent = content
							n.TextMarkBlockRefSubtype = "s"
						}

						if "" == n.TextMarkTextContent {
							unlinks = append(unlinks, n)
						}
					} else if n.IsTextMarkType("file-annotation-ref") {
						if !replaceTypes["fileAnnotationRef"] {
							return ast.WalkContinue
						}

						n.TextMarkTextContent, _ = replaceEscapedTextMarkContent(n.TextMarkTextContent, method, keyword, replacement, r)
						if "" == n.TextMarkTextContent {
							unlinks = append(unlinks, n)
						}
					}
				}
				return ast.WalkContinue
			})

			for _, unlink := range unlinks {
				unlink.Unlink()
			}
			finishTitles()
			if err = finishRich(); err != nil {
				return err
			}
		}

		if !seenRoots[tree.ID] {
			changedRoots = append(changedRoots, tree.ID)
			seenRoots[tree.ID] = true
		}
		if pendingNodes[tree.ID] == nil {
			pendingNodes[tree.ID] = map[string]*ast.Node{}
		}
		pendingNodes[tree.ID][id] = node
		util.PushEndlessProgress(fmt.Sprintf(Conf.Language(206), i+1, len(ids)))
	}

	if beforeCommit != nil {
		beforeCommit()
	}
	for _, rootID := range changedRoots {
		tree := cachedTrees[rootID]
		title, rename := renameRootTitles[rootID]
		var sourceTitleBefore *treenode.DocumentTitle
		if previous, changed := sourceRootTitles[rootID]; changed {
			sourceTitleBefore = &previous
		}
		if err = writeReplacementTree(tree, originals[rootID], title, rename, sourceTitleBefore); err != nil {
			return
		}
		reloadTreeIDs = append(reloadTreeIDs, rootID)
		maps.Copy(updateNodes, pendingNodes[rootID])
	}
	return
}

// 每个文档只提交一次；文件、缓存、索引及撤销失效与编辑器事务串行，标题也使用同一份扫描基线。
func writeReplacementTree(tree *parse.Tree, original []byte, title string, rename bool, sourceTitleBefore *treenode.DocumentTitle) error {
	FlushTxQueue()
	flushLock.Lock()
	defer flushLock.Unlock()
	current, err := filelock.ReadFile(filepath.Join(util.DataDir, tree.Box, tree.Path))
	if err != nil {
		return err
	}
	if !bytes.Equal(current, original) {
		return fmt.Errorf("%w: %s", util.ErrFileChanged, tree.Path)
	}
	var changedTagDates []string
	if bytes.Contains(original, []byte(treenode.TagCreatedAttr)) && !IsEncryptedBox(tree.Box) {
		changedTagDates = pruneInactiveTagDates(tree.Root)
	}
	var size uint64
	var titleChanged, emptyAttrUpdated bool
	if sourceTitleBefore != nil {
		current := treenode.ReadDocumentTitle(tree.Root)
		titleChanged, emptyAttrUpdated = current.Text != sourceTitleBefore.Text, current.Empty != sourceTitleBefore.Empty
		if titleChanged {
			parentHPath, pathErr := documentParentDisplayPath(tree.Box, tree.Path)
			if pathErr != nil {
				return pathErr
			}
			tree.HPath = parentHPath + "/" + current.Text
		}
		tree.Root.SetIALAttr("updated", util.CurrentTimeSecondsStr())
	} else if rename {
		if IsBoxDocPath(tree.Box, tree.Path) {
			title = normalizeBoxName(title)
		}
		if titleChanged, emptyAttrUpdated, err = prepareDocRename(tree, title); err != nil {
			return err
		}
	}
	write := func(changed *parse.Tree) error {
		if titleChanged || emptyAttrUpdated {
			size, err = writeRenameDocIfUnchanged(changed, original)
		} else {
			size, err = filesys.WriteTreeIfUnchanged(changed, original)
		}
		if err != nil {
			return err
		}
		sql.UpsertTreeQueue(changed)
		refreshDocInfoWithSize(changed, size)
		return nil
	}
	handled, err := writeDocumentWithCollections(tree, write)
	if err != nil {
		return err
	}
	if !handled {
		if err = write(tree); err != nil {
			return err
		}
		IncSync()
	}
	invalidateDocumentHistory(tree.ID)
	publishTagDateChanges(changedTagDates)
	publishDocRename(tree, titleChanged, emptyAttrUpdated)
	if sourceTitleBefore != nil && !titleChanged && !emptyAttrUpdated {
		IncSync()
	}
	if (rename || sourceTitleBefore != nil) && IsBoxDocPath(tree.Box, tree.Path) {
		box := Conf.Box(tree.Box)
		previousName := box.Name
		if err = syncBoxDocTitleName(tree); err != nil {
			return err
		}
		name := boxDocTitleName(treenode.ReadDocumentTitle(tree.Root).Text)
		if rename || previousName != name {
			event := util.NewCmdResult("renamenotebook", 0, util.PushModeBroadcast)
			event.Data = map[string]any{"box": box.ID, "name": name}
			util.PushEvent(event)
		}
	}
	return nil
}

func replaceNodeTextMarkTextContent(n *ast.Node, method int, keyword, escapedKey string, replacement string, r *regexp.Regexp, typ string, luteEngine *lute.Lute) {
	if 0 == method {
		if strings.Contains(typ, "tag") {
			keyword = strings.TrimPrefix(keyword, "#")
			keyword = strings.TrimSuffix(keyword, "#")
			escapedKey = strings.TrimPrefix(escapedKey, "#")
			escapedKey = strings.TrimSuffix(escapedKey, "#")
			if strings.HasPrefix(replacement, "#") && strings.HasSuffix(replacement, "#") {
				replacement = strings.TrimPrefix(replacement, "#")
				replacement = strings.TrimSuffix(replacement, "#")
			} else if equalSearchText(n.TextMarkTextContent, keyword) || equalSearchText(n.TextMarkTextContent, escapedKey) {
				// 将标签转换为纯文本

				if "tag" == n.TextMarkType { // 没有其他类型，仅是标签时直接转换
					content := n.TextMarkTextContent
					if replaced, matched := replaceSearchText(content, method, escapedKey, replacement, r); matched {
						content = replaced
					} else {
						content, _ = replaceSearchText(content, method, keyword, replacement, r)
					}
					content = strings.ReplaceAll(content, editor.Zwsp, "")

					tree := parse.Inline("", []byte(content), luteEngine.ParseOptions)
					if nil == tree.Root.FirstChild {
						return
					}
					parse.NestedInlines2FlattedSpans(tree, false)

					var replaceNodes []*ast.Node
					for rNode := tree.Root.FirstChild.FirstChild; nil != rNode; rNode = rNode.Next {
						replaceNodes = append(replaceNodes, rNode)
						if blockRefID, _, _ := treenode.GetBlockRef(rNode); "" != blockRefID {
							task.AppendAsyncTaskWithDelay(task.SetDefRefCount, util.SQLFlushInterval, refreshRefCount, blockRefID)
						}
					}

					for _, rNode := range replaceNodes {
						n.InsertBefore(rNode)
					}
					n.TextMarkTextContent = ""
					return
				}

				// 存在其他类型时仅移除标签类型
				n.TextMarkType = strings.ReplaceAll(n.TextMarkType, "tag", "")
				n.TextMarkType = strings.TrimSpace(n.TextMarkType)
			} else { // 标签包含部分关键字时保留标签类型。
				if "tag" == n.TextMarkType { // 没有其他类型，仅是标签时保持标签类型不变，仅替换标签部分内容
					content, _ := replaceEscapedTextMarkContent(n.TextMarkTextContent, method, keyword, replacement, r)
					content = strings.ReplaceAll(content, editor.Zwsp, "")
					n.TextMarkTextContent = content
					return
				}
			}
		}

		n.TextMarkTextContent, _ = replaceEscapedTextMarkContent(n.TextMarkTextContent, method, keyword, replacement, r)
		n.TextMarkTextContent = strings.ReplaceAll(n.TextMarkTextContent, editor.Zwsp, "")
	} else if 3 == method {
		n.TextMarkTextContent, _ = replaceEscapedTextMarkContent(n.TextMarkTextContent, method, keyword, replacement, r)
		n.TextMarkTextContent = strings.ReplaceAll(n.TextMarkTextContent, editor.Zwsp, "")
	}
}

// replaceEscapedTextMarkContent 在正文上匹配和展开捕获组，写回时统一转义，避免替换结果变成 HTML 标签。
func replaceEscapedTextMarkContent(content string, method int, keyword, replacement string, r *regexp.Regexp) (string, bool) {
	text := util.UnescapeHTML(content)
	if replaced, matched := replaceSearchText(text, method, keyword, replacement, r); matched {
		return util.EscapeHTML(replaced), true
	}
	return content, false
}

// replaceSearchText 的文本匹配遵循大小写设置并按字面量替换，正则模式保持捕获组展开语义。
func replaceSearchText(input string, method int, keyword, replacement string, r *regexp.Regexp) (string, bool) {
	if method == 0 {
		if !Conf.Search.Load().CaseSensitive {
			return replaceCaseInsensitiveText(input, keyword, replacement)
		}
		if strings.Contains(input, keyword) {
			return strings.ReplaceAll(input, keyword, replacement), true
		}
	} else if method == 3 && r != nil && r.MatchString(input) {
		return r.ReplaceAllString(input, replacement), true
	}
	return input, false
}

func replaceSearchTokens(input []byte, method int, keyword, replacement string, r *regexp.Regexp) ([]byte, bool) {
	if content, matched := replaceSearchText(string(input), method, keyword, replacement, r); matched {
		return []byte(content), true
	}
	return input, false
}

func equalSearchText(input, keyword string) bool {
	if Conf.Search.Load().CaseSensitive {
		return input == keyword
	}
	return strings.EqualFold(input, keyword)
}

type replaceTextFragment struct {
	start       int
	end         int
	node        *ast.Node
	contentNode *ast.Node
	escaped     bool
}

type replaceTextRun struct {
	start     int
	end       int
	fragments []*replaceTextFragment
}

type replaceTextRunPlan struct {
	run     *replaceTextRun
	matches [][]int
}

// replaceTextAcrossBackslashes 在可见文本投影上处理跨转义节点的匹配。
func replaceTextAcrossBackslashes(root *ast.Node, method int, keyword, replacement string, r *regexp.Regexp,
	luteEngine *lute.Lute) (skipNodes map[*ast.Node]struct{}, changed bool) {
	skipNodes = map[*ast.Node]struct{}{}
	if nil == root || "" == keyword || (0 != method && 3 != method) {
		return
	}

	var parents []*ast.Node
	parentSet := map[*ast.Node]struct{}{}
	ast.Walk(root, func(n *ast.Node, entering bool) ast.WalkStatus {
		if !entering || ast.NodeBackslash != n.Type || nil == n.Parent {
			return ast.WalkContinue
		}
		if _, ok := parentSet[n.Parent]; !ok {
			parentSet[n.Parent] = struct{}{}
			parents = append(parents, n.Parent)
		}
		return ast.WalkSkipChildren
	})

	for _, parent := range parents {
		content, runs := buildReplaceTextRuns(parent)
		if "" == content || 1 > len(runs) {
			continue
		}

		indexes := findReplaceTextMatchIndexes(content, method, keyword, r)
		if 1 > len(indexes) {
			continue
		}

		var plans []*replaceTextRunPlan
		for _, run := range runs {
			var matches [][]int
			hasEscapedMatch := false
			for _, index := range indexes {
				if !replaceTextMatchInRun(index, run, len(content)) {
					continue
				}
				matches = append(matches, index)
				if replaceTextMatchTouchesBackslash(index, run) {
					hasEscapedMatch = true
				}
			}
			if hasEscapedMatch {
				plans = append(plans, &replaceTextRunPlan{run: run, matches: matches})
			}
		}

		for i := len(plans) - 1; 0 <= i; i-- {
			plan := plans[i]
			output, ok := buildReplaceTextRunOutput(content, plan, method, replacement, r, luteEngine)
			if !ok {
				continue
			}
			if applyReplaceTextRunOutput(plan.run, output, skipNodes) {
				changed = true
			}
		}
	}
	return
}

func buildReplaceTextRuns(parent *ast.Node) (content string, runs []*replaceTextRun) {
	var buf strings.Builder
	var current *replaceTextRun
	for child := parent.FirstChild; nil != child; child = child.Next {
		contentNode, escaped := replaceTextContentNode(child)
		if nil == contentNode {
			if nil != current {
				current.end = buf.Len()
				runs = append(runs, current)
				current = nil
			}
			buf.WriteString(child.Content())
			continue
		}

		if nil == current {
			current = &replaceTextRun{start: buf.Len()}
		}
		start := buf.Len()
		buf.Write(contentNode.Tokens)
		current.fragments = append(current.fragments, &replaceTextFragment{
			start:       start,
			end:         buf.Len(),
			node:        child,
			contentNode: contentNode,
			escaped:     escaped,
		})
	}
	if nil != current {
		current.end = buf.Len()
		runs = append(runs, current)
	}
	return buf.String(), runs
}

func replaceTextContentNode(node *ast.Node) (contentNode *ast.Node, escaped bool) {
	if ast.NodeText == node.Type {
		return node, false
	}
	if ast.NodeBackslash != node.Type {
		return nil, false
	}
	for child := node.FirstChild; nil != child; child = child.Next {
		if ast.NodeText == child.Type || ast.NodeBackslashContent == child.Type {
			return child, true
		}
	}
	return nil, false
}

func findReplaceTextMatchIndexes(content string, method int, keyword string, r *regexp.Regexp) (ret [][]int) {
	if 3 == method {
		if nil != r {
			ret = r.FindAllStringSubmatchIndex(content, -1)
		}
		return
	}

	exp := regexp.QuoteMeta(keyword)
	if !Conf.Search.Load().CaseSensitive {
		exp = "(?i:" + exp + ")"
	}
	matcher, err := regexp.Compile(exp)
	if nil != err {
		return
	}
	return matcher.FindAllStringSubmatchIndex(content, -1)
}

func replaceTextMatchInRun(index []int, run *replaceTextRun, contentLength int) bool {
	if 2 > len(index) || 0 > index[0] || 0 > index[1] {
		return false
	}
	if index[0] == index[1] {
		return run.start <= index[0] && (index[0] < run.end || index[0] == run.end && run.end == contentLength)
	}
	return run.start <= index[0] && index[1] <= run.end
}

func replaceTextMatchTouchesBackslash(index []int, run *replaceTextRun) bool {
	if 2 > len(index) {
		return false
	}
	if index[0] == index[1] {
		for _, fragment := range run.fragments {
			if fragment.escaped && fragment.start <= index[0] && index[0] <= fragment.end {
				return true
			}
		}
		return false
	}
	for _, fragment := range run.fragments {
		if fragment.escaped && index[0] < fragment.end && fragment.start < index[1] {
			return true
		}
	}
	return false
}

func buildReplaceTextRunOutput(content string, plan *replaceTextRunPlan, method int, replacement string, r *regexp.Regexp,
	luteEngine *lute.Lute) (ret []*ast.Node, ok bool) {
	cursor := plan.run.start
	for _, index := range plan.matches {
		ret = appendReplaceOriginalText(ret, plan.run, cursor, index[0])

		replacementText := replacement
		if 3 == method {
			replacementText = string(r.ExpandString(nil, replacement, content, index))
		}
		replacementNodes, parsed := parseReplaceText(replacementText, luteEngine)
		if !parsed {
			return nil, false
		}
		for _, replacementNode := range replacementNodes {
			ret = appendReplaceOutputNode(ret, replacementNode)
		}
		cursor = index[1]
	}
	ret = appendReplaceOriginalText(ret, plan.run, cursor, plan.run.end)
	return ret, true
}

func appendReplaceOriginalText(output []*ast.Node, run *replaceTextRun, start, end int) []*ast.Node {
	if end <= start {
		return output
	}
	for _, fragment := range run.fragments {
		fragmentStart := max(start, fragment.start)
		fragmentEnd := min(end, fragment.end)
		if fragmentEnd <= fragmentStart {
			continue
		}

		node := cloneReplaceTextFragment(fragment, fragmentStart-fragment.start, fragmentEnd-fragment.start)
		if nil != node {
			output = appendReplaceOutputNode(output, node)
		}
	}
	return output
}

func cloneReplaceTextFragment(fragment *replaceTextFragment, start, end int) *ast.Node {
	ret := cloneReplaceTextNode(fragment.node)
	if nil == ret {
		return nil
	}
	tokens := bytes.Clone(fragment.contentNode.Tokens[start:end])
	if fragment.escaped {
		contentNode, _ := replaceTextContentNode(ret)
		if nil == contentNode {
			return nil
		}
		contentNode.Tokens = tokens
	} else {
		ret.Tokens = tokens
	}
	return ret
}

func cloneReplaceTextNode(node *ast.Node) *ast.Node {
	if nil == node {
		return nil
	}
	ret := *node
	ret.Parent, ret.Previous, ret.Next = nil, nil, nil
	ret.FirstChild, ret.LastChild = nil, nil
	ret.Children = nil
	ret.Tokens = bytes.Clone(node.Tokens)
	if nil != node.Properties {
		ret.Properties = map[string]string{}
		maps.Copy(ret.Properties, node.Properties)
	}
	if nil != node.KramdownIAL {
		ret.KramdownIAL = make([][]string, len(node.KramdownIAL))
		for i, item := range node.KramdownIAL {
			ret.KramdownIAL[i] = append([]string(nil), item...)
		}
	}
	for child := node.FirstChild; nil != child; child = child.Next {
		ret.AppendChild(cloneReplaceTextNode(child))
	}
	return &ret
}

func parseReplaceText(replacement string, luteEngine *lute.Lute) (ret []*ast.Node, ok bool) {
	tree := parse.Inline("", []byte(replacement), luteEngine.ParseOptions)
	if nil == tree.Root.FirstChild {
		return nil, "" == replacement
	}
	parse.NestedInlines2FlattedSpansHybrid(tree, false)
	for child := tree.Root.FirstChild.FirstChild; nil != child; {
		next := child.Next
		child.Unlink()
		ret = append(ret, child)
		child = next
	}
	return ret, true
}

func appendReplaceOutputNode(output []*ast.Node, node *ast.Node) []*ast.Node {
	if nil == node || (ast.NodeText == node.Type && 1 > len(node.Tokens)) {
		return output
	}
	if 0 < len(output) && ast.NodeText == output[len(output)-1].Type && ast.NodeText == node.Type &&
		0 == len(output[len(output)-1].KramdownIAL) && 0 == len(node.KramdownIAL) {
		output[len(output)-1].Tokens = append(output[len(output)-1].Tokens, node.Tokens...)
		return output
	}
	return append(output, node)
}

func applyReplaceTextRunOutput(run *replaceTextRun, output []*ast.Node, skipNodes map[*ast.Node]struct{}) bool {
	if 1 > len(run.fragments) {
		return false
	}
	first := run.fragments[0].node
	last := run.fragments[len(run.fragments)-1].node
	parent := first.Parent
	if nil == parent || parent != last.Parent {
		return false
	}
	after := last.Next
	block := treenode.ParentBlock(first)

	for current := first; current != after; {
		next := current.Next
		current.Unlink()
		current = next
	}
	for _, node := range output {
		if nil != after {
			after.InsertBefore(node)
		} else {
			parent.AppendChild(node)
		}
		ast.Walk(node, func(current *ast.Node, entering bool) ast.WalkStatus {
			if entering {
				skipNodes[current] = struct{}{}
			}
			return ast.WalkContinue
		})
	}
	if nil != block {
		treenode.RefreshUpdated(block)
	}
	return true
}

// replaceTextNode 替换文本节点为其他节点。
// Supports replacing text elements with other elements https://github.com/siyuan-note/siyuan/issues/11058
func replaceTextNode(text *ast.Node, method int, keyword string, replacement string, r *regexp.Regexp, luteEngine *lute.Lute) bool {
	if 0 == method {
		newContent, _ := replaceSearchTokens(text.Tokens, method, keyword, replacement, r)
		if !bytes.Equal(newContent, text.Tokens) {
			tree := parse.Inline("", newContent, luteEngine.ParseOptions)
			if nil == tree.Root.FirstChild {
				return false
			}
			parse.NestedInlines2FlattedSpans(tree, false)

			var replaceNodes []*ast.Node
			for rNode := tree.Root.FirstChild.FirstChild; nil != rNode; rNode = rNode.Next {
				replaceNodes = append(replaceNodes, rNode)
			}

			for _, rNode := range replaceNodes {
				text.InsertBefore(rNode)
			}
			block := treenode.ParentBlock(text)
			treenode.RefreshUpdated(block)
			return true
		}
	} else if 3 == method {
		if nil != r && r.MatchString(string(text.Tokens)) {
			newContent := []byte(r.ReplaceAllString(string(text.Tokens), replacement))
			tree := parse.Inline("", newContent, luteEngine.ParseOptions)
			if nil == tree.Root.FirstChild {
				return false
			}

			var replaceNodes []*ast.Node
			for rNode := tree.Root.FirstChild.FirstChild; nil != rNode; rNode = rNode.Next {
				replaceNodes = append(replaceNodes, rNode)
			}

			for _, rNode := range replaceNodes {
				text.InsertBefore(rNode)
			}
			block := treenode.ParentBlock(text)
			treenode.RefreshUpdated(block)
			return true
		}
	}
	return false
}

func replaceNodeTokens(n *ast.Node, method int, keyword string, replacement string, r *regexp.Regexp) {
	n.Tokens, _ = replaceSearchTokens(n.Tokens, method, keyword, replacement, r)
}

func mergeSamePreNext(n *ast.Node) {
	prev, next := n.Previous, n.Next
	if nil != n.Parent && ast.NodeImage == n.Parent.Type {
		prev = n.Parent.Previous
		next = n.Parent.Next
	}

	if nil == prev || nil == next || prev.Type != next.Type || ast.NodeKramdownSpanIAL == prev.Type {
		return
	}

	switch prev.Type {
	case ast.NodeText:
		prev.Tokens = append(prev.Tokens, next.Tokens...)
		next.Unlink()
	case ast.NodeTextMark:
		if prev.TextMarkType != next.TextMarkType {
			break
		}

		switch prev.TextMarkType {
		case "em", "strong", "mark", "s", "u", "text":
			prev.TextMarkTextContent += next.TextMarkTextContent
			next.Unlink()
		}
	}
}

// BlockSearchOptions 汇总内容块搜索条件；未指定上下文时使用后台上下文，SearchHPath 缺省为 true。
// BoxID 决定普通或加密笔记本的数据库路由，访问排除条件仍由调用方按请求权限提供。
type BlockSearchOptions struct {
	Context          context.Context
	Query            string
	Boxes            []string
	Paths            []string
	Types            map[string]bool
	SubTypes         map[string]bool
	Method           int
	OrderBy          int
	GroupBy          int
	Page             int
	PageSize         int
	BoxID            string
	SearchHPath      *bool
	ExcludeBoxIDs    []string
	ExcludeDocIDs    []string
	PublicFieldsOnly bool

	MergeDatabaseMirrors bool
}

// 数据库和查询嵌入块的索引混合了不同来源的内容，无法按发布读者的权限逐项筛选。
const publishSearchBlockTypeFilter = "type NOT IN ('av', 'query_embed')"

// FullTextSearchBlock 按同一组命名条件搜索内容块。
// Method：0 为关键字，1 为查询语法，2 为 SQL，3 为正则表达式；GroupBy：0 不分组，1 按文档分组。
// OrderBy：0 按块类型，1/2 按创建时间升/降序，3/4 按更新时间升/降序，5 按文档内内容顺序，6/7 按相关度升/降序。
func FullTextSearchBlock(options BlockSearchOptions) (ret []*Block, matchedBlockCount, matchedRootCount, pageCount int, docMode bool) {
	timing := util.BeginPerformance("search")
	timing.Count("method", int64(options.Method))
	defer func() {
		timing.Count("results", int64(len(ret)))
		timing.Count("matches", int64(matchedBlockCount))
		timing.Finish()
	}()
	ctx := options.Context
	if ctx == nil {
		ctx = context.Background()
	}
	defer func() {
		if ctx.Err() != nil {
			timing.Count("canceled", 1)
			ret = []*Block{}
			matchedBlockCount, matchedRootCount, pageCount = 0, 0, 0
			docMode = false
		}
	}()
	if ctx.Err() != nil {
		return
	}
	query := options.Query
	boxes := options.Boxes
	paths := options.Paths
	types := options.Types
	subTypes := options.SubTypes
	method := options.Method
	orderBy := options.OrderBy
	groupBy := options.GroupBy
	page := options.Page
	pageSize := options.PageSize
	boxID := options.BoxID
	searchHPath := options.SearchHPath == nil || *options.SearchHPath
	excludeBoxIDs, excludeDocIDs := options.ExcludeBoxIDs, options.ExcludeDocIDs

	ret = []*Block{}
	if "" == query {
		return
	}

	if method != 2 {
		query = filterQueryInvisibleChars(query)
	}
	if 2 != method && 3 != method && ast.IsNodeIDPattern(query) && isHiddenBoxDocBlock(query, boxID) {
		return
	}
	searchSettings := Conf.LoadSearch()
	if options.PublicFieldsOnly {
		if method == 1 && !hasBalancedFTSQuery(query) {
			return
		}
		publicSettings := *searchSettings
		// 原始 IAL 也包含块备注和其他仅编辑者可见的属性。
		publicSettings.Memo, publicSettings.IAL = false, false
		searchSettings = &publicSettings
	}
	ftsColumns := ftsColumnFilter(ftsSearchColumns(searchSettings, !options.PublicFieldsOnly))
	typeFilter := buildTypeFilter(types, subTypes)
	if options.PublicFieldsOnly {
		typeFilter += " AND " + publishSearchBlockTypeFilter
	}
	excludeFilter, excludeArgs := buildPublishAccessExclusionFilter(excludeBoxIDs, excludeDocIDs)
	var ignoreFilter string
	if ignoreLines := getSearchIgnoreLines(); 0 < len(ignoreLines) {
		// Support ignore search results https://github.com/siyuan-note/siyuan/issues/10089
		buf := bytes.Buffer{}
		for _, line := range ignoreLines {
			buf.WriteString(" AND ")
			buf.WriteString(line)
		}
		ignoreFilter += buf.String()
	}

	beforeLen := 36
	var blocks []*Block
	orderByClause := buildOrderBy(query, method, orderBy)
	timing.Stage("query")
	switch method {
	case 1: // 查询语法
		boxFilter, boxArgs := buildBoxesFilter(boxes)
		boxDocFilter, boxDocArgs := buildRootIDExclusionFilter(hiddenBoxDocRootIDs())
		boxFilter += boxDocFilter + excludeFilter
		boxArgs = append(boxArgs, boxDocArgs...)
		boxArgs = append(boxArgs, excludeArgs...)
		pathFilter, pathArgs := buildPathsFilter(paths)
		if ast.IsNodeIDPattern(query) {
			blocks, matchedBlockCount, matchedRootCount = searchByIDInBoxContext(ctx, query, boxFilter, pathFilter, boxArgs, pathArgs, typeFilter, ignoreFilter, beforeLen, page, pageSize, boxID)
		} else {
			blocks, matchedBlockCount, matchedRootCount = fullTextSearchByFTSInBox(ctx, ftsColumns+":("+query+")", boxFilter, pathFilter, boxArgs, pathArgs, typeFilter, ignoreFilter, orderByClause, beforeLen, page, pageSize, boxID)
		}
	case 2: // SQL
		if expression, ok := strings.CutPrefix(query, globalAttributeQueryPrefix); ok {
			scope := ""
			if boxID != "" && IsEncryptedBox(boxID) {
				scope = boxID
			}
			catalog, err := av.ReadGlobalAttributeCatalog(scope)
			if err != nil {
				return
			}
			query, err = globalAttributeSearchSQL(expression, &catalog)
			if err != nil {
				return
			}
			// 属性事务提交后索引可能仍在队列中，先刷入再统计和分页。
			sql.FlushQueue()
			boxFilter, args := buildBoxesFilter(boxes, "a.")
			pathFilter, pathArgs := buildPathsFilter(paths, "a.")
			hidden, hiddenArgs := buildRootIDExclusionFilter(hiddenBoxDocRootIDs(), "a.")
			excluded, excludedArgs := buildPublishAccessExclusionFilter(excludeBoxIDs, excludeDocIDs, "a.")
			query += boxFilter + pathFilter + hidden + excluded + " AND " + buildTypeFilter(types, subTypes, "a.") + ignoreFilter
			args = append(args, pathArgs...)
			args = append(args, hiddenArgs...)
			args = append(args, excludedArgs...)
			countSQL := "select count(a.id) as matches, count(distinct a.root_id) as docs " + strings.TrimPrefix(query, "select a.* ")
			count, err := sql.QueryNoLimitArgsInBoxContext(ctx, countSQL, boxID, args...)
			if err != nil || len(count) != 1 {
				return
			}
			rows, err := sql.SelectBlocksRawStmtArgsInBoxContext(ctx, query+" order by a.updated desc, a.id limit ? offset ?", append(args, pageSize, (page-1)*pageSize), pageSize, boxID)
			if err != nil {
				return
			}
			blocks = fromSQLBlocksContext(ctx, &rows, "", beforeLen)
			matchedBlockCount = int(count[0]["matches"].(int64))
			matchedRootCount = int(count[0]["docs"].(int64))
		} else {
			blocks, matchedBlockCount, matchedRootCount = searchBySQLInBoxContext(ctx, query, beforeLen, page, pageSize, boxID)
		}
		if ctx.Err() != nil {
			return
		}
	case 3: // 正则表达式
		boxFilter, boxArgs := buildBoxesFilter(boxes)
		boxDocFilter, boxDocArgs := buildRootIDExclusionFilter(hiddenBoxDocRootIDs())
		boxFilter += boxDocFilter + excludeFilter
		boxArgs = append(boxArgs, boxDocArgs...)
		boxArgs = append(boxArgs, excludeArgs...)
		pathFilter, pathArgs := buildPathsFilter(paths)
		blocks, matchedBlockCount, matchedRootCount = fullTextSearchByRegexpInBox(ctx, searchSettings, query, boxFilter, pathFilter, boxArgs, pathArgs, typeFilter, ignoreFilter, orderByClause, beforeLen, page, pageSize, boxID, !options.PublicFieldsOnly)
	default: // 关键字
		boxFilter, boxArgs := buildBoxesFilter(boxes)
		boxDocFilter, boxDocArgs := buildRootIDExclusionFilter(hiddenBoxDocRootIDs())
		boxFilter += boxDocFilter + excludeFilter
		boxArgs = append(boxArgs, boxDocArgs...)
		boxArgs = append(boxArgs, excludeArgs...)
		pathFilter, pathArgs := buildPathsFilter(paths)
		if ast.IsNodeIDPattern(query) {
			blocks, matchedBlockCount, matchedRootCount = searchByIDInBoxContext(ctx, query, boxFilter, pathFilter, boxArgs, pathArgs, typeFilter, ignoreFilter, beforeLen, page, pageSize, boxID)
		} else {
			if 2 > len(strings.Split(strings.TrimSpace(query), " ")) {
				ftsQuery, hPathQuery := buildKeywordSearchQueries(query)
				match := ftsColumns + ":(" + ftsQuery + ")"
				withHPath := "" != hPathQuery && searchHPath && isDocumentSearchEnabled(types)
				if options.MergeDatabaseMirrors && groupBy == 0 && strings.Contains(typeFilter, "'av'") {
					if mirrorGroups := searchMirrorBlockGroups(boxID); len(mirrorGroups) != 0 {
						var err error
						blocks, matchedBlockCount, matchedRootCount, err = searchWithDatabaseMirrors(ctx, mirrorGroups,
							hPathQuery, match, withHPath, boxFilter, pathFilter, boxArgs, pathArgs, typeFilter,
							ignoreFilter, orderByClause, orderBy, beforeLen, page, pageSize, boxID)
						if err == nil || ctx.Err() != nil {
							break
						}
						logging.LogErrorf("search with database mirrors failed: %s", err)
					}
				}
				if withHPath {
					blocks, matchedBlockCount, matchedRootCount = fullTextSearchByFTSAndHPathInBox(ctx, hPathQuery, match, boxFilter, pathFilter, boxArgs, pathArgs, typeFilter, ignoreFilter, orderBy, beforeLen, page, pageSize, boxID)
				} else {
					blocks, matchedBlockCount, matchedRootCount = fullTextSearchByFTSInBox(ctx, match, boxFilter, pathFilter, boxArgs, pathArgs, typeFilter, ignoreFilter, orderByClause, beforeLen, page, pageSize, boxID)
				}
			} else {
				docMode = true // 文档全文搜索模式 https://github.com/siyuan-note/siyuan/issues/10584
				blocks, matchedBlockCount, matchedRootCount = fullTextSearchByLikeWithRootInBox(ctx, searchSettings, query, boxFilter, pathFilter, boxArgs, pathArgs, typeFilter, ignoreFilter, orderBy, beforeLen, page, pageSize, boxID, searchHPath, !options.PublicFieldsOnly)
			}
		}
	}
	if ctx.Err() != nil {
		return
	}
	pageCount = (matchedBlockCount + pageSize - 1) / pageSize
	timing.Stage("format")
	if 2 != method {
		compactAttributeViewSearchResultsContext(ctx, blocks)
	}

	switch groupBy {
	case 0: // 不分组
		ret = blocks
	case 1: // 按文档分组
		rootMap := map[string]bool{}
		var rootIDs []string
		contentSorts := map[string]int{}
		var btsID []string
		for _, b := range blocks {
			if ctx.Err() != nil {
				return
			}
			btsID = append(btsID, b.RootID)
		}
		btsID = gulu.Str.RemoveDuplicatedElem(btsID)
		bts := treenode.GetBlockTreesInBox(btsID, boxID)
		for _, b := range blocks {
			if ctx.Err() != nil {
				return
			}
			if _, ok := rootMap[b.RootID]; !ok {
				rootMap[b.RootID] = true
				rootIDs = append(rootIDs, b.RootID)
				tree, _ := loadTreeByBlockTree(bts[b.RootID])
				if nil == tree {
					continue
				}

				if 5 == orderBy { // 按内容顺序（仅在按文档分组时）
					sortVal := 0
					ast.Walk(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
						if ctx.Err() != nil {
							return ast.WalkStop
						}
						if !entering || !n.IsBlock() {
							return ast.WalkContinue
						}

						contentSorts[n.ID] = sortVal
						sortVal++
						return ast.WalkContinue
					})
				}
			}
		}

		sqlRoots := sql.GetBlocksInBoxContext(ctx, rootIDs, boxID)
		roots := fromSQLBlocksContext(ctx, &sqlRoots, "", beforeLen)
		for _, root := range roots {
			for _, b := range blocks {
				if ctx.Err() != nil {
					return
				}
				if 5 == orderBy { // 按内容顺序（仅在按文档分组时）
					b.Sort = contentSorts[b.ID]
				}
				if b.RootID == root.ID {
					root.Children = append(root.Children, b)
				}
			}

			switch orderBy {
			case 1: //按创建时间升序
				sort.Slice(root.Children, func(i, j int) bool { return root.Children[i].Created < root.Children[j].Created })
			case 2: // 按创建时间降序
				sort.Slice(root.Children, func(i, j int) bool { return root.Children[i].Created > root.Children[j].Created })
			case 3: // 按更新时间升序
				sort.Slice(root.Children, func(i, j int) bool { return root.Children[i].Updated < root.Children[j].Updated })
			case 4: // 按更新时间降序
				sort.Slice(root.Children, func(i, j int) bool { return root.Children[i].Updated > root.Children[j].Updated })
			case 5: // 按内容顺序（仅在按文档分组时）
				sort.Slice(root.Children, func(i, j int) bool { return root.Children[i].Sort < root.Children[j].Sort })
			default: // 按块类型（默认）
				sort.Slice(root.Children, func(i, j int) bool { return root.Children[i].Sort < root.Children[j].Sort })
			}
		}

		switch orderBy {
		case 1: //按创建时间升序
			sort.Slice(roots, func(i, j int) bool { return roots[i].Created < roots[j].Created })
		case 2: // 按创建时间降序
			sort.Slice(roots, func(i, j int) bool { return roots[i].Created > roots[j].Created })
		case 3: // 按更新时间升序
			sort.Slice(roots, func(i, j int) bool { return roots[i].Updated < roots[j].Updated })
		case 4: // 按更新时间降序
			sort.Slice(roots, func(i, j int) bool { return roots[i].Updated > roots[j].Updated })
		case 5: // 按内容顺序（仅在按文档分组时）
			// 都是文档，按更新时间降序
			sort.Slice(roots, func(i, j int) bool { return roots[i].IAL["updated"] > roots[j].IAL["updated"] })
		case 6, 7: // 按相关度
		// 已在 ORDER BY 中处理
		default: // 按块类型（默认）
			// 都是文档，不需要再次排序
		}
		ret = roots
	default:
		ret = blocks
	}
	if 1 > len(ret) {
		ret = []*Block{}
	}

	if 0 == groupBy {
		filterSelfHPath(ret)
	}

	var nodeIDs []string
	for _, b := range ret {
		if 0 == groupBy {
			nodeIDs = append(nodeIDs, b.ID)
		} else {
			for _, c := range b.Children {
				nodeIDs = append(nodeIDs, c.ID)
			}
		}
	}

	timing.Stage("references")
	refCount := sql.QueryRefCountInBoxContext(ctx, nodeIDs, boxID)
	for _, b := range ret {
		if 0 == groupBy {
			b.RefCount = refCount[b.ID]
		} else {
			for _, c := range b.Children {
				c.RefCount = refCount[c.ID]
			}
		}
	}
	return
}

// IsValidSearchBoxPath 校验搜索入参中的笔记本 ID 与文档路径，阻止 SQL 元字符进入语句拼接。
// box 必须是合法的节点 ID；docPath 为空表示仅限定笔记本范围；否则须为以 "/" 开头、
// 由节点 ID 段组成的文档路径（如 "/20210808180117-6v0mkxr.sy" 或子树目录 "/20210808180117-6v0mkxr"）。
func IsValidSearchBoxPath(box, docPath string) bool {
	if !ast.IsNodeIDPattern(box) {
		return false
	}
	if "" == docPath || "/" == docPath {
		return true
	}
	if !strings.HasPrefix(docPath, "/") {
		return false
	}
	segments := strings.Split(strings.TrimPrefix(docPath, "/"), "/")
	for i, segment := range segments {
		id := segment
		if i == len(segments)-1 {
			// 末段允许带 ".sy" 后缀（具体文档）或不带（子树目录范围）
			id = strings.TrimSuffix(id, ".sy")
		}
		if !ast.IsNodeIDPattern(id) {
			return false
		}
	}
	return true
}

// buildBoxesFilter 构造笔记本过滤子句，box 值通过绑定参数传递，避免 SQL 拼接注入。
// 返回的 args 顺序与 clause 中 "?" 的出现顺序一致。
func buildBoxesFilter(boxes []string, alias ...string) (clause string, args []any) {
	if 0 == len(boxes) {
		return
	}
	prefix := ""
	if 0 < len(alias) && "" != alias[0] {
		prefix = alias[0]
	}
	builder := bytes.Buffer{}
	builder.WriteString(" AND (")
	for i, box := range boxes {
		fmt.Fprintf(&builder, "%sbox = ?", prefix)
		args = append(args, box)
		if i < len(boxes)-1 {
			builder.WriteString(" OR ")
		}
	}
	builder.WriteString(")")
	clause = builder.String()
	return
}

// buildPathsFilter 构造文档路径过滤子句，path 前缀通过绑定参数传递，避免 SQL 拼接注入。
// 返回的 args 顺序与 clause 中 "?" 的出现顺序一致。
func buildPathsFilter(paths []string, alias ...string) (clause string, args []any) {
	if 0 == len(paths) {
		return
	}
	prefix := ""
	if 0 < len(alias) && "" != alias[0] {
		prefix = alias[0]
	}
	builder := bytes.Buffer{}
	builder.WriteString(" AND (")
	for i, path := range paths {
		fmt.Fprintf(&builder, "%spath LIKE ?", prefix)
		args = append(args, path+"%")
		if i < len(paths)-1 {
			builder.WriteString(" OR ")
		}
	}
	builder.WriteString(")")
	clause = builder.String()
	return
}

// buildRootIDExclusionFilter 构造根文档 ID 排除子句，ID 通过绑定参数传递。
func buildRootIDExclusionFilter(rootIDs []string, alias ...string) (clause string, args []any) {
	if 0 == len(rootIDs) {
		return
	}
	prefix := ""
	if 0 < len(alias) && "" != alias[0] {
		prefix = alias[0]
	}
	builder := bytes.Buffer{}
	fmt.Fprintf(&builder, " AND %sroot_id NOT IN (", prefix)
	for i, rootID := range rootIDs {
		if 0 < i {
			builder.WriteString(", ")
		}
		builder.WriteString("?")
		args = append(args, rootID)
	}
	builder.WriteString(")")
	clause = builder.String()
	return
}

// buildPublishAccessExclusionFilter 排除受限笔记本、文档路径、受限块及其子块，并排除会汇总受限内容的容器。
// 排除值通过绑定参数传递，避免 SQL 拼接注入；返回的 args 顺序与 clause 中 "?" 的出现顺序一致。
func buildPublishAccessExclusionFilter(boxIDs, docIDs []string, alias ...string) (clause string, args []any) {
	if 0 == len(boxIDs) && 0 == len(docIDs) {
		return
	}
	prefix := ""
	if 0 < len(alias) && "" != alias[0] {
		prefix = alias[0]
	}
	conds := make([]string, 0, len(boxIDs)+len(docIDs))
	for _, boxID := range boxIDs {
		conds = append(conds, fmt.Sprintf("%sbox = ?", prefix))
		args = append(args, boxID)
	}
	for _, docID := range docIDs {
		conds = append(conds, fmt.Sprintf("%spath LIKE ?", prefix))
		args = append(args, "%"+docID+"%")
	}
	if len(docIDs) > 0 {
		ids, _ := json.Marshal(docIDs)
		conds = append(conds, prefix+`id IN (
WITH RECURSIVE denied(id) AS (
    SELECT value FROM json_each(?) WHERE value NOT IN (SELECT id FROM blocks WHERE type = 'd')
    UNION SELECT child.id FROM blocks child JOIN denied ON child.parent_id = denied.id
), ancestors(id) AS (
    SELECT id FROM denied
    UNION SELECT parent.id FROM blocks parent JOIN blocks child ON child.parent_id = parent.id
        JOIN ancestors ON child.id = ancestors.id WHERE parent.type <> 'd'
)
SELECT id FROM denied
UNION SELECT b.id FROM blocks b JOIN ancestors a ON b.id = a.id
    WHERE b.type IN ('b', 'l', 'i', 's', 'callout', 'tabs', 'tab', 'mindmap', 'mindmap_item'))`)
		args = append(args, string(ids))
	}
	clause = " AND NOT (" + strings.Join(conds, " OR ") + ")"
	return
}

func buildOrderBy(query string, method, orderBy int) string {
	escapedQuery := strings.ReplaceAll(query, "'", "''")
	switch orderBy {
	case 1:
		return "ORDER BY created ASC"
	case 2:
		return "ORDER BY created DESC"
	case 3:
		return "ORDER BY updated ASC"
	case 4:
		return "ORDER BY updated DESC"
	case 6:
		if 0 != method && 1 != method {
			// 只有关键字搜索和查询语法搜索才支持按相关度升序 https://github.com/siyuan-note/siyuan/issues/7861
			return "ORDER BY sort DESC, updated DESC"
		}
		return "ORDER BY rank DESC" // 默认是按相关度降序，所以按相关度升序要反过来使用 DESC
	case 7:
		if 0 != method && 1 != method {
			return "ORDER BY sort ASC, updated DESC"
		}
		exactContent := buildExactSearchOrderCondition("content", query)
		clause := "ORDER BY CASE " +
			"WHEN " + exactContent + " AND type = 'd' THEN 10 " +
			"WHEN " + exactContent + " AND type = 'h' THEN 20 " +
			"ELSE 65535 END ASC, rank"
		return clause // 默认是按相关度降序
	default:
		exactName := buildExactSearchOrderCondition("name", query)
		exactAlias := buildExactAliasSearchOrderCondition("alias", query)
		exactContent := buildExactSearchOrderCondition("content", query)
		clause := "ORDER BY CASE " +
			"WHEN " + exactName + " THEN 10 " +
			"WHEN " + exactAlias + " THEN 20 " +
			"WHEN " + exactContent + " AND type = 'd' THEN 30 " +
			"WHEN content LIKE '%${keyword}%' AND type = 'd' THEN 40 " +
			"WHEN name LIKE '%${keyword}%' THEN 50 " +
			"WHEN alias LIKE '%${keyword}%' THEN 60 " +
			"WHEN " + exactContent + " AND type = 'h' THEN 70 " +
			"WHEN content LIKE '%${keyword}%' AND type = 'h' THEN 80 " +
			"ELSE 65535 END ASC, sort ASC, updated DESC"
		clause = strings.ReplaceAll(clause, "${keyword}", escapedQuery)
		return clause
	}
}

func buildExactSearchOrderCondition(field, query string) string {
	escapedQuery := strings.ReplaceAll(query, "'", "''")
	if Conf.Search.Load().CaseSensitive {
		return field + " = '" + escapedQuery + "'"
	}
	escapedQuery = conf.EscapeSearchLikePattern(query)
	return field + " LIKE '" + escapedQuery + "' ESCAPE '\\'"
}

func buildExactAliasSearchOrderCondition(field, query string) string {
	if "" == query || strings.Contains(query, ",") {
		return "0"
	}

	escapedQuery := strings.ReplaceAll(query, "'", "''")
	if Conf.Search.Load().CaseSensitive {
		return "instr(',' || " + field + " || ',', '," + escapedQuery + ",') > 0"
	}
	escapedQuery = conf.EscapeSearchLikePattern(query)
	return "(',' || " + field + " || ',') LIKE '%," + escapedQuery + ",%' ESCAPE '\\'"
}

// buildTypeFilter 按父类型独立限制子类型，组内为空时仅按父类型筛选。
func buildTypeFilter(types, subTypes map[string]bool, alias ...string) string {
	confSearchSnapshot := Conf.LoadSearch()

	prefix := ""
	if 0 < len(alias) && "" != alias[0] {
		prefix = alias[0]
	}
	s := conf.NewSearch()
	if err := copier.Copy(s, confSearchSnapshot); err != nil {
		logging.LogErrorf("copy search conf failed: %s", err)
	}
	if nil != types {
		s.Mindmap = new(types["mindmap"])
		s.MindmapItem = new(types["mindmapItem"])
		s.Document = types["document"]
		s.Heading = types["heading"]
		s.List = types["list"]
		s.ListItem = types["listItem"]
		s.CodeBlock = types["codeBlock"]
		s.MathBlock = types["mathBlock"]
		s.Table = types["table"]
		s.Blockquote = types["blockquote"]
		s.SuperBlock = types["superBlock"]
		s.Paragraph = types["paragraph"]
		s.HTMLBlock = types["htmlBlock"]
		s.EmbedBlock = types["embedBlock"]
		s.DatabaseBlock = types["databaseBlock"]
		s.AudioBlock = types["audioBlock"]
		s.VideoBlock = types["videoBlock"]
		s.IFrameBlock = types["iframeBlock"]
		s.WidgetBlock = types["widgetBlock"]
		s.Callout = types["callout"]
		s.Tabs = types["tabs"]
		s.TabItem = types["tabItem"]
		s.CustomBlock = new(types["customBlock"])
	} else {
		s.Document = confSearchSnapshot.Document
		s.Heading = confSearchSnapshot.Heading
		s.List = confSearchSnapshot.List
		s.ListItem = confSearchSnapshot.ListItem
		s.CodeBlock = confSearchSnapshot.CodeBlock
		s.MathBlock = confSearchSnapshot.MathBlock
		s.Table = confSearchSnapshot.Table
		s.Blockquote = confSearchSnapshot.Blockquote
		s.SuperBlock = confSearchSnapshot.SuperBlock
		s.Paragraph = confSearchSnapshot.Paragraph
		s.HTMLBlock = confSearchSnapshot.HTMLBlock
		s.EmbedBlock = confSearchSnapshot.EmbedBlock
		s.DatabaseBlock = confSearchSnapshot.DatabaseBlock
		s.AudioBlock = confSearchSnapshot.AudioBlock
		s.VideoBlock = confSearchSnapshot.VideoBlock
		s.IFrameBlock = confSearchSnapshot.IFrameBlock
		s.WidgetBlock = confSearchSnapshot.WidgetBlock
		s.Callout = confSearchSnapshot.Callout
		s.Tabs = confSearchSnapshot.Tabs
		s.TabItem = confSearchSnapshot.TabItem
	}

	var simpleTypes []string
	addSimple := func(enabled bool, abbr string) {
		if enabled {
			simpleTypes = append(simpleTypes, abbr)
		}
	}
	addSimple(s.Document, treenode.TypeAbbr(ast.NodeDocument.String()))
	addSimple(s.CodeBlock, treenode.TypeAbbr(ast.NodeCodeBlock.String()))
	addSimple(s.MathBlock, treenode.TypeAbbr(ast.NodeMathBlock.String()))
	addSimple(s.Table, treenode.TypeAbbr(ast.NodeTable.String()))
	addSimple(s.Blockquote, treenode.TypeAbbr(ast.NodeBlockquote.String()))
	addSimple(s.SuperBlock, treenode.TypeAbbr(ast.NodeSuperBlock.String()))
	addSimple(s.Paragraph, treenode.TypeAbbr(ast.NodeParagraph.String()))
	addSimple(s.HTMLBlock, treenode.TypeAbbr(ast.NodeHTMLBlock.String()))
	addSimple(s.EmbedBlock, treenode.TypeAbbr(ast.NodeBlockQueryEmbed.String()))
	addSimple(s.DatabaseBlock, treenode.TypeAbbr(ast.NodeAttributeView.String()))
	addSimple(s.AudioBlock, treenode.TypeAbbr(ast.NodeAudio.String()))
	addSimple(s.VideoBlock, treenode.TypeAbbr(ast.NodeVideo.String()))
	addSimple(s.IFrameBlock, treenode.TypeAbbr(ast.NodeIFrame.String()))
	addSimple(s.WidgetBlock, treenode.TypeAbbr(ast.NodeWidget.String()))
	addSimple(s.Callout, treenode.TypeAbbr(ast.NodeCallout.String()))
	addSimple(s.Tabs, "tabs")
	addSimple(s.TabItem, "tab")
	addSimple(s.CustomBlockEnabled(), "custom")
	addSimple(s.MindmapEnabled(), "mindmap")
	addSimple(s.MindmapItemEnabled(), "mindmap_item")

	var clauses []string

	for _, group := range []struct {
		enabled bool
		abbr    string
		prefix  string
		keys    []string
	}{
		{s.Heading, "h", "", []string{"h1", "h2", "h3", "h4", "h5", "h6"}},
		{s.List, "l", "list:", []string{"o", "u", "t"}},
		{s.ListItem, "i", "listItem:", []string{"o", "u", "t"}},
	} {
		if !group.enabled {
			continue
		}
		var selected []string
		for _, key := range group.keys {
			if subTypes[group.prefix+key] {
				selected = append(selected, key)
			}
		}
		if 0 == len(selected) {
			simpleTypes = append(simpleTypes, group.abbr)
		} else {
			clauses = append(clauses, fmt.Sprintf("(%stype = '%s' AND %ssubtype IN (%s))",
				prefix, group.abbr, prefix, sqlQuoteJoin(selected)))
		}
	}

	if len(simpleTypes) == 1 && simpleTypes[0] == "d" && len(clauses) == 0 {
		// 文档类型的等值条件与文档部分索引的筛选条件保持一致。
		return "(" + prefix + "type = 'd')"
	}
	if 0 < len(simpleTypes) {
		clauses = append([]string{prefix + "type IN (" + sqlQuoteJoin(simpleTypes) + ")"}, clauses...)
	}

	if 0 == len(clauses) {
		return "(1 = 0)"
	}
	return "(" + strings.Join(clauses, " OR ") + ")"
}

func isDocumentSearchEnabled(types map[string]bool) bool {
	if nil != types {
		return types["document"]
	}
	return Conf.Search.Load().Document
}

func sqlQuoteJoin(items []string) string {
	quoted := make([]string, len(items))
	for i, item := range items {
		quoted[i] = "'" + item + "'"
	}
	return strings.Join(quoted, ",")
}

// isTreeExcludedByPublishAccess 判断文档树是否命中发布访问排除的文档 ID。
// 文档路径包含排除 ID 即视为不可见，覆盖被排除文档的整个子树。
func isTreeExcludedByPublishAccess(tree *parse.Tree, excludeDocIDs []string) bool {
	for _, docID := range excludeDocIDs {
		if strings.Contains(tree.Path, docID) {
			return true
		}
	}
	return false
}

func buildSearchByIDStatement(query, boxFilter, pathFilter, typeFilter, ignoreFilter string, boxArgs, pathArgs []any) (string, []any) {
	statement := "SELECT * FROM blocks WHERE id = ? AND " + typeFilter + boxFilter + pathFilter + ignoreFilter
	args := append([]any{query}, boxArgs...)
	args = append(args, pathArgs...)
	return statement, args
}

func searchByIDInBoxContext(ctx context.Context, query, boxFilter, pathFilter string, boxArgs, pathArgs []any,
	typeFilter, ignoreFilter string, beforeLen, page, pageSize int, boxID string) (ret []*Block, matchedBlockCount, matchedRootCount int) {
	statement, args := buildSearchByIDStatement(query, boxFilter, pathFilter, typeFilter, ignoreFilter, boxArgs, pathArgs)
	statement += " LIMIT " + strconv.Itoa(pageSize) + " OFFSET " + strconv.Itoa((page-1)*pageSize)
	rows, err := sql.QueryNoLimitArgsInBoxContext(ctx, statement, boxID, args...)
	if err != nil || ctx.Err() != nil {
		return
	}
	blocks := sql.ToBlocks(rows)
	ret = fromSQLBlocksContext(ctx, &blocks, "", beforeLen)
	matchedBlockCount = len(ret)
	matchedRootCount = matchedBlockCount // 精确块 ID 最多命中一个结果。
	return
}

// searchBySQLInBox 按 boxID 选择加密或全局数据库，执行分页查询并统计匹配数量。
func searchBySQLInBox(stmt string, beforeLen, page, pageSize int, boxID string) (ret []*Block, matchedBlockCount, matchedRootCount int) {
	return searchBySQLInBoxContext(context.Background(), stmt, beforeLen, page, pageSize, boxID)
}

func searchBySQLInBoxContext(ctx context.Context, stmt string, beforeLen, page, pageSize int, boxID string) (ret []*Block, matchedBlockCount, matchedRootCount int) {
	stmt = strings.TrimSpace(stmt)
	blocks, err := sql.SelectBlocksRawStmtInBoxContext(ctx, stmt, page, pageSize, boxID)
	if err != nil {
		return
	}
	ret = fromSQLBlocksContext(ctx, &blocks, "", beforeLen)
	if 1 > len(ret) {
		ret = []*Block{}
		return
	}

	// 仅改写已知投影的前缀，保留条件中的大小写、注释和完整块查询的别名。
	lowerStmt := strings.ToLower(stmt)
	stdQuery := !strings.Contains(lowerStmt, "union") &&
		(strings.HasPrefix(lowerStmt, "select * ") || strings.HasPrefix(lowerStmt, "select a.* "))
	if stdQuery {
		if strings.HasPrefix(lowerStmt, "select a.* ") {
			stmt = "SELECT COUNT(a.id) AS `matches`, COUNT(DISTINCT(a.root_id)) AS `docs` " + stmt[len("select a.* "):]
		} else {
			stmt = "SELECT COUNT(id) AS `matches`, COUNT(DISTINCT(root_id)) AS `docs` " + stmt[len("select * "):]
		}
	}
	stmt = removeLimitClause(stmt)
	result, err := sql.QueryNoLimitInBoxContext(ctx, stmt, boxID)
	if err != nil {
		return
	}
	if 1 > len(result) {
		return
	}

	if !stdQuery {
		var rootIDs, blockIDs []string
		for _, queryResult := range result {
			rootID, hasRoot := queryResult["root_id"].(string)
			blockID, hasID := queryResult["id"].(string)
			if !hasRoot || !hasID {
				return ret, 0, 0
			}
			rootIDs = append(rootIDs, rootID)
			blockIDs = append(blockIDs, blockID)
		}
		rootIDs = gulu.Str.RemoveDuplicatedElem(rootIDs)
		blockIDs = gulu.Str.RemoveDuplicatedElem(blockIDs)
		matchedRootCount = len(rootIDs)
		matchedBlockCount = len(blockIDs)
	} else {
		matchedBlockCount = int(result[0]["matches"].(int64))
		matchedRootCount = int(result[0]["docs"].(int64))
	}
	return
}

func removeLimitClause(stmt string) string {
	parsedStmt, err := sqlparser.Parse(stmt)
	if err != nil {
		return stmt
	}

	switch stmtNode := parsedStmt.(type) {
	case *sqlparser.Select:
		if nil != stmtNode.Limit {
			stmtNode.Limit = nil
		}
		stmt = sqlparser.String(stmtNode)
	}
	return stmt
}

// fullTextSearchRefBlockInBox 在指定笔记本内搜索可引用块，空 boxID 使用全局数据库。
func fullTextSearchRefBlockInBox(keyword string, beforeLen int, onlyDoc bool, boxID string, forPublish bool, excludeBoxIDs, excludeDocIDs []string) (ret []*Block) {
	confSearchSnapshot := Conf.LoadSearch()

	keyword = filterQueryInvisibleChars(keyword)
	publishFilter, publishArgs := buildPublishAccessExclusionFilter(excludeBoxIDs, excludeDocIDs)
	if forPublish {
		publishFilter += " AND " + publishSearchBlockTypeFilter
		readerSettings := *confSearchSnapshot
		readerSettings.Memo, readerSettings.IAL = false, false
		confSearchSnapshot = &readerSettings
	}

	if id := extractID(keyword); "" != id {
		stmt := "SELECT * FROM blocks WHERE id = ?" + publishFilter
		blocks, _ := sql.SelectBlocksRawStmtArgsInBoxContext(context.Background(), stmt, append([]any{id}, publishArgs...), 32, boxID)
		return fromSQLBlocks(&blocks, "", 36)
	}

	table := "blocks_fts"

	projections := "id, parent_id, root_id, hash, box, path, " +
		"snippet(" + table + ", 6, '" + search.SearchMarkLeft + "', '" + search.SearchMarkRight + "', '...', 64) AS hpath, " +
		"snippet(" + table + ", 7, '" + search.SearchMarkLeft + "', '" + search.SearchMarkRight + "', '...', 64) AS name, " +
		"snippet(" + table + ", 8, '" + search.SearchMarkLeft + "', '" + search.SearchMarkRight + "', '...', 64) AS alias, " +
		"snippet(" + table + ", 9, '" + search.SearchMarkLeft + "', '" + search.SearchMarkRight + "', '...', 64) AS memo, " +
		"snippet(" + table + ", 10, '" + search.SearchMarkLeft + "', '" + search.SearchMarkRight + "', '...', 64) AS tag, " +
		"snippet(" + table + ", 11, '" + search.SearchMarkLeft + "', '" + search.SearchMarkRight + "', '...', 64) AS content, " +
		"fcontent, markdown, length, type, subtype, ial, sort, created, updated"
	stmt := "SELECT " + projections + " FROM " + table + " WHERE " + table + " MATCH ? AND type"
	if onlyDoc {
		stmt += " = 'd'"
	} else {
		stmt += " IN " + confSearchSnapshot.TypeFilter()
	}
	stmt += publishFilter

	if ignoreLines := getRefSearchIgnoreLines(); 0 < len(ignoreLines) {
		// Support ignore search results https://github.com/siyuan-note/siyuan/issues/10089
		buf := bytes.Buffer{}
		for _, line := range ignoreLines {
			buf.WriteString(" AND ")
			buf.WriteString(line)
		}
		stmt += buf.String()
	}

	orderBy := " ORDER BY " + buildRefUsedOrderBy(GetRefUsed()) + `CASE
             WHEN name = '${keyword}' THEN 10
             WHEN alias = '${keyword}' THEN 20
             WHEN memo = '${keyword}' THEN 30
             WHEN content = '${keyword}' and type = 'd' THEN 40
             WHEN content LIKE '%${keyword}%' and type = 'd' THEN 41
             WHEN name LIKE '%${keyword}%' THEN 50
             WHEN alias LIKE '%${keyword}%' THEN 60
             WHEN content = '${keyword}' and type = 'h' THEN 70
             WHEN content LIKE '%${keyword}%' and type = 'h' THEN 71
             WHEN fcontent = '${keyword}' and type = 'i' THEN 80
             WHEN fcontent LIKE '%${keyword}%' and type = 'i' THEN 81
             WHEN memo LIKE '%${keyword}%' THEN 90
             WHEN content LIKE '%${keyword}%' and type != 'i' and type != 'l' THEN 100
             ELSE 65535 END ASC, sort ASC, length ASC`
	orderBy = strings.ReplaceAll(orderBy, "${keyword}", strings.ReplaceAll(keyword, "'", "''"))
	stmt += orderBy + " LIMIT " + strconv.Itoa(confSearchSnapshot.Limit)
	match := ftsColumnFilter(ftsSearchColumns(confSearchSnapshot, !forPublish)) + ":(" + stringQuery(keyword) + ")"
	blocks, _ := sql.SelectBlocksRawStmtArgsInBoxContext(context.Background(), stmt, append([]any{match}, publishArgs...), confSearchSnapshot.Limit, boxID)
	ret = fromSQLBlocks(&blocks, "", beforeLen)
	if 1 > len(ret) {
		ret = []*Block{}
	}
	return
}

func buildRefUsedOrderBy(refUsed map[string]int64) string {
	ids := sortedRefUsedIDs(refUsed)
	if 1 > len(ids) {
		return ""
	}

	buf := bytes.Buffer{}
	buf.WriteString("CASE id ")
	for i, id := range ids {
		buf.WriteString("WHEN '")
		buf.WriteString(id)
		buf.WriteString("' THEN ")
		buf.WriteString(strconv.Itoa(i))
		buf.WriteByte(' ')
	}
	buf.WriteString("ELSE ")
	buf.WriteString(strconv.Itoa(len(ids)))
	buf.WriteString(" END ASC, ")
	return buf.String()
}

func sortedRefUsedIDs(refUsed map[string]int64) (ret []string) {
	type refUsedEntry struct {
		id        string
		timestamp int64
	}

	entries := make([]refUsedEntry, 0, len(refUsed))
	for id, timestamp := range refUsed {
		if 22 == len(id) && ast.IsNodeIDPattern(id) {
			entries = append(entries, refUsedEntry{id: id, timestamp: timestamp})
		}
	}
	sort.Slice(entries, func(i, j int) bool {
		if entries[i].timestamp == entries[j].timestamp {
			return entries[i].id > entries[j].id
		}
		return entries[i].timestamp > entries[j].timestamp
	})

	for _, entry := range entries {
		ret = append(ret, entry.id)
	}
	return
}

func extractID(content string) (ret string) {
	// Improve block ref search ID extraction https://github.com/siyuan-note/siyuan/issues/10848

	if 22 > len(content) {
		return
	}

	// 从第一个字符开始循环，直到找到一个合法的 ID 为止
	for i := 0; i < len(content)-21; i++ {
		if ast.IsNodeIDPattern(content[i : i+22]) {
			ret = content[i : i+22]
			return
		}
	}
	return
}

func fullTextSearchByRegexpInBox(ctx context.Context, searchSettings *conf.Search, exp, boxFilter, pathFilter string, boxArgs, pathArgs []any, typeFilter, ignoreFilter, orderBy string, beforeLen, page, pageSize int, boxID string, includeInlineMemo bool) (ret []*Block, matchedBlockCount, matchedRootCount int) {
	timing := util.BeginPerformance("search.regexp")
	defer timing.Finish()
	fieldFilter := fieldRegexp(exp, searchSettings)
	projections := "*"
	if includeInlineMemo {
		fieldFilter = "(" + fieldFilter + " OR " + inlineMemoSearchExpr + " REGEXP '" + strings.ReplaceAll(exp, "'", "''") + "')"
		projections = blocksWithInlineMemoContent
	}
	stmt := "SELECT " + projections + " FROM `blocks` WHERE " + fieldFilter + " AND " + typeFilter
	stmt += boxFilter + pathFilter + ignoreFilter + " " + orderBy
	regex, err := regexp.Compile(exp)
	if nil != err {
		util.PushErrMsg(err.Error(), 5000)
		return
	}

	// box/path 过滤值通过绑定参数传递，避免 SQL 拼接注入
	args := append(append([]any{}, boxArgs...), pathArgs...)
	timing.Stage("query_highlight")
	blocks, _ := sql.SelectBlocksRegexArgsInBoxContext(ctx, stmt, regex, searchSettings.Name, searchSettings.Alias, searchSettings.Memo, searchSettings.IAL, page, pageSize, boxID, args...)
	timing.Stage("format")
	ret = fromSQLBlocksContext(ctx, &blocks, "", beforeLen)
	if 1 > len(ret) {
		ret = []*Block{}
	}

	timing.Stage("count")
	matchedBlockCount, matchedRootCount = fullTextSearchCountByRegexpInBox(ctx, fieldFilter, boxFilter, pathFilter, boxArgs, pathArgs, typeFilter, ignoreFilter, boxID)
	return
}

func fullTextSearchCountByRegexpInBox(ctx context.Context, fieldFilter, boxFilter, pathFilter string, boxArgs, pathArgs []any, typeFilter, ignoreFilter, boxID string) (matchedBlockCount, matchedRootCount int) {
	stmt := "SELECT COUNT(id) AS `matches`, COUNT(DISTINCT(root_id)) AS `docs` FROM `blocks` WHERE " + fieldFilter + " AND " + typeFilter + ignoreFilter
	stmt += boxFilter + pathFilter
	args := append(append([]any{}, boxArgs...), pathArgs...)
	result, _ := sql.QueryNoLimitArgsInBoxContext(ctx, stmt, boxID, args...)
	if 1 > len(result) {
		return
	}
	matchedBlockCount = int(result[0]["matches"].(int64))
	matchedRootCount = int(result[0]["docs"].(int64))
	return
}

func fullTextSearchByFTSInBox(ctx context.Context, match, boxFilter, pathFilter string, boxArgs, pathArgs []any, typeFilter, ignoreFilter, orderBy string, beforeLen, page, pageSize int, boxID string) (ret []*Block, matchedBlockCount, matchedRootCount int) {
	timing := util.BeginPerformance("search.fts")
	defer timing.Finish()
	table := "blocks_fts"
	projections := "id, parent_id, root_id, hash, box, path, " +
		// Search result content snippet returns more text https://github.com/siyuan-note/siyuan/issues/10707
		"snippet(" + table + ", 6, '" + search.SearchMarkLeft + "', '" + search.SearchMarkRight + "', '...', 512) AS hpath, " +
		"snippet(" + table + ", 7, '" + search.SearchMarkLeft + "', '" + search.SearchMarkRight + "', '...', 512) AS name, " +
		"snippet(" + table + ", 8, '" + search.SearchMarkLeft + "', '" + search.SearchMarkRight + "', '...', 512) AS alias, " +
		"snippet(" + table + ", 9, '" + search.SearchMarkLeft + "', '" + search.SearchMarkRight + "', '...', 512) AS memo, " +
		"snippet(" + table + ", 10, '" + search.SearchMarkLeft + "', '" + search.SearchMarkRight + "', '...', 64) AS tag, " +
		"snippet(" + table + ", 11, '" + search.SearchMarkLeft + "', '" + search.SearchMarkRight + "', '...', 512) AS content, " +
		"fcontent, markdown, length, type, subtype, ial, sort, created, updated"
	stmt := "SELECT " + projections + " FROM " + table + " WHERE (`" + table + "` MATCH ?"
	stmt += ") AND " + typeFilter
	stmt += boxFilter + pathFilter + ignoreFilter + " " + orderBy
	stmt += " LIMIT " + strconv.Itoa(pageSize) + " OFFSET " + strconv.Itoa((page-1)*pageSize)
	// MATCH 操作数与 box/path 过滤值通过绑定参数传递，避免 SQL 拼接注入；绕开 sqlparser 以保留 "?" 占位
	args := []any{match}
	args = append(args, boxArgs...)
	args = append(args, pathArgs...)
	timing.Stage("query")
	var blocks []*sql.Block
	counted := boxID == "" && ignoreFilter == ""
	if counted {
		countStatement := "SELECT COUNT(id), COUNT(DISTINCT root_id) FROM " + table + " WHERE (" + table + " MATCH ?) AND " + typeFilter + boxFilter + pathFilter
		blocks, matchedBlockCount, matchedRootCount, _ = sql.SelectFTSBlocksWithCountContext(ctx, stmt, countStatement, args)
	} else {
		blocks, _ = sql.SelectBlocksRawStmtArgsInBoxContext(ctx, stmt, args, pageSize, boxID)
	}
	timing.Stage("format")
	ret = fromSQLBlocksContext(ctx, &blocks, "", beforeLen)
	if 1 > len(ret) {
		ret = []*Block{}
	}

	timing.Stage("count")
	if !counted {
		matchedBlockCount, matchedRootCount = fullTextSearchCountByFTSInBox(ctx, match, boxFilter, pathFilter, boxArgs, pathArgs, typeFilter, ignoreFilter, boxID)
	}
	return
}

func fullTextSearchByFTSAndHPathInBox(ctx context.Context, rawQuery, match, boxFilter, pathFilter string, boxArgs, pathArgs []any, typeFilter, ignoreFilter string, orderBy, beforeLen, page, pageSize int, boxID string) (ret []*Block, matchedBlockCount, matchedRootCount int) {
	timing := util.BeginPerformance("search.path")
	defer timing.Finish()
	cte, args := buildFTSAndHPathMatchesCTE(rawQuery, match, boxFilter, pathFilter, boxArgs, pathArgs, typeFilter, ignoreFilter)
	stmt := cte + " SELECT b.rowid AS block_rowid, matches.match_source FROM matches JOIN blocks b ON b.rowid = matches.block_rowid"
	stmt += " " + buildHPathSearchOrderBy(rawQuery, orderBy)
	stmt += " LIMIT " + strconv.Itoa(pageSize) + " OFFSET " + strconv.Itoa((page-1)*pageSize)
	timing.Stage("query")
	result, err := sql.QueryNoLimitArgsInBoxContext(ctx, stmt, boxID, args...)
	if err != nil {
		if ctx.Err() != nil {
			return
		}
		logging.LogErrorf("query blocks by FTS and hpath failed: %s", err)
		ret = []*Block{}
		return
	}

	matches := make([]ftsAndHPathMatch, 0, len(result))
	for _, row := range result {
		matches = append(matches, ftsAndHPathMatch{
			rowID:  row["block_rowid"].(int64),
			source: int(row["match_source"].(int64)),
		})
	}
	timing.Stage("format")
	ret, err = loadFTSAndHPathMatchBlocks(ctx, matches, rawQuery, match, beforeLen, boxID)
	if err != nil {
		if ctx.Err() != nil {
			return
		}
		logging.LogErrorf("load blocks by FTS and hpath failed: %s", err)
		ret = []*Block{}
		return
	}
	if 1 > len(ret) {
		ret = []*Block{}
	}

	countStmt := cte + " SELECT COUNT(*) AS matches, COUNT(DISTINCT b.root_id) AS docs" +
		" FROM matches JOIN blocks b ON b.rowid = matches.block_rowid"
	timing.Stage("count")
	countResult, err := sql.QueryNoLimitArgsInBoxContext(ctx, countStmt, boxID, args...)
	if err != nil {
		if ctx.Err() != nil {
			return
		}
		logging.LogErrorf("count blocks by FTS and hpath failed: %s", err)
		return
	}
	if 0 < len(countResult) {
		matchedBlockCount = int(countResult[0]["matches"].(int64))
		matchedRootCount = int(countResult[0]["docs"].(int64))
	}
	return
}

type ftsAndHPathMatch struct {
	rowID  int64
	source int
}

func loadFTSAndHPathMatchBlocks(ctx context.Context, matches []ftsAndHPathMatch, rawQuery, match string, beforeLen int, boxID string) (ret []*Block, err error) {
	var ftsRowIDs, hPathRowIDs []int64
	for _, match := range matches {
		if err = ctx.Err(); err != nil {
			return nil, err
		}
		if 0 == match.source {
			ftsRowIDs = append(ftsRowIDs, match.rowID)
		} else {
			hPathRowIDs = append(hPathRowIDs, match.rowID)
		}
	}

	ftsBlocks, err := queryFTSSnippetBlocksByRowID(ctx, match, ftsRowIDs, boxID)
	if err != nil {
		return nil, err
	}
	hPathBlocks, err := queryRawBlocksByRowID(ctx, hPathRowIDs, boxID)
	if err != nil {
		return nil, err
	}
	for _, match := range matches {
		sqlBlock := ftsBlocks[match.rowID]
		if err = ctx.Err(); err != nil {
			return nil, err
		}
		if 0 != match.source {
			sqlBlock = hPathBlocks[match.rowID]
		}
		if nil == sqlBlock {
			continue
		}
		block := fromFTSAndHPathMatchSQLBlockContext(ctx, sqlBlock, match.source, rawQuery, beforeLen)
		if err = ctx.Err(); err != nil {
			return nil, err
		}
		ret = append(ret, block)
	}
	return
}

func fromFTSAndHPathMatchSQLBlock(sqlBlock *sql.Block, source int, rawQuery string, beforeLen int) *Block {
	return fromFTSAndHPathMatchSQLBlockContext(context.Background(), sqlBlock, source, rawQuery, beforeLen)
}

func fromFTSAndHPathMatchSQLBlockContext(ctx context.Context, sqlBlock *sql.Block, source int, rawQuery string, beforeLen int) *Block {
	if 0 == source {
		return fromSQLBlockWithHPathTermsContext(ctx, sqlBlock, "", "", beforeLen)
	}
	return fromSQLBlockWithHPathTermsContext(ctx, sqlBlock, "", rawQuery, beforeLen)
}

func queryFTSSnippetBlocksByRowID(ctx context.Context, match string, rowIDs []int64, boxID string) (ret map[int64]*sql.Block, err error) {
	ret = map[int64]*sql.Block{}
	if 1 > len(rowIDs) {
		return
	}

	stmt, args := buildFTSSnippetBlocksByRowIDQuery(match, rowIDs)
	result, err := sql.QueryNoLimitArgsInBoxContext(ctx, stmt, boxID, args...)
	if err != nil {
		return nil, err
	}
	ret = mapSQLBlocksByRowID(result)
	return
}

func buildFTSSnippetBlocksByRowIDQuery(match string, rowIDs []int64) (stmt string, args []any) {
	table := "blocks_fts"
	projections := "rowid AS block_rowid, id, parent_id, root_id, hash, box, path, hpath, " +
		"snippet(" + table + ", 7, '" + search.SearchMarkLeft + "', '" + search.SearchMarkRight + "', '...', 512) AS name, " +
		"snippet(" + table + ", 8, '" + search.SearchMarkLeft + "', '" + search.SearchMarkRight + "', '...', 512) AS alias, " +
		"snippet(" + table + ", 9, '" + search.SearchMarkLeft + "', '" + search.SearchMarkRight + "', '...', 512) AS memo, " +
		"snippet(" + table + ", 10, '" + search.SearchMarkLeft + "', '" + search.SearchMarkRight + "', '...', 64) AS tag, " +
		"snippet(" + table + ", 11, '" + search.SearchMarkLeft + "', '" + search.SearchMarkRight + "', '...', 512) AS content, " +
		"fcontent, markdown, length, type, subtype, ial, sort, created, updated"
	stmt = "SELECT " + projections + " FROM " + table +
		" WHERE (`" + table + "` MATCH ?)" +
		" AND rowid IN (" + strings.TrimSuffix(strings.Repeat("?,", len(rowIDs)), ",") + ")"
	// MATCH 操作数与 rowid 过滤值通过绑定参数传递，避免 SQL 拼接注入
	args = []any{match}
	for _, rowID := range rowIDs {
		args = append(args, rowID)
	}
	return
}

func queryRawBlocksByRowID(ctx context.Context, rowIDs []int64, boxID string) (ret map[int64]*sql.Block, err error) {
	ret = map[int64]*sql.Block{}
	if 1 > len(rowIDs) {
		return
	}
	stmt := "SELECT rowid AS block_rowid, * FROM blocks WHERE rowid IN (" +
		strings.TrimSuffix(strings.Repeat("?,", len(rowIDs)), ",") + ")"
	args := make([]any, len(rowIDs))
	for i, rowID := range rowIDs {
		args[i] = rowID
	}
	result, err := sql.QueryNoLimitArgsInBoxContext(ctx, stmt, boxID, args...)
	if err != nil {
		return nil, err
	}
	ret = mapSQLBlocksByRowID(result)
	return
}

func mapSQLBlocksByRowID(result []map[string]any) (ret map[int64]*sql.Block) {
	ret = map[int64]*sql.Block{}
	for _, row := range result {
		rowID := row["block_rowid"].(int64)
		blocks := sql.ToBlocks([]map[string]any{row})
		if 0 < len(blocks) {
			ret[rowID] = blocks[0]
		}
	}
	return
}

func buildFTSAndHPathMatchesCTE(rawQuery, match, boxFilter, pathFilter string, boxArgs, pathArgs []any, typeFilter, ignoreFilter string) (cte string, args []any) {
	table := "blocks_fts"
	hPathCondition, hPathArg := buildHPathContainsCondition(rawQuery)
	ftsMatches := "SELECT rowid AS block_rowid, rank AS fts_rank FROM " + table +
		" WHERE (`" + table + "` MATCH ?) AND " + typeFilter +
		boxFilter + pathFilter + ignoreFilter
	pathMatches := "SELECT rowid AS block_rowid, NULL AS fts_rank, 1 AS match_source, " +
		"length(hpath) - length(replace(hpath, '/', '')) AS path_level FROM blocks" +
		" WHERE type = 'd' AND " + hPathCondition + boxFilter + pathFilter + ignoreFilter +
		" AND NOT EXISTS (SELECT 1 FROM fts_matches WHERE fts_matches.block_rowid = blocks.rowid)"
	cte = "WITH fts_matches AS MATERIALIZED (" + ftsMatches + "), matches AS (" +
		"SELECT block_rowid, fts_rank, 0 AS match_source, 0 AS path_level FROM fts_matches UNION ALL " +
		pathMatches + ")"

	// MATCH 操作数与各过滤值通过绑定参数传递，参数顺序与语句中 "?" 占位的出现顺序一致
	args = []any{match}
	args = append(args, boxArgs...)
	args = append(args, pathArgs...)
	args = append(args, hPathArg)
	args = append(args, boxArgs...)
	args = append(args, pathArgs...)
	return
}

func buildHPathContainsCondition(query string) (condition, arg string) {
	confSearchSnapshot := Conf.LoadSearch()

	if confSearchSnapshot.CaseSensitive && confSearchSnapshot.HanSensitiveVal() {
		return "instr(hpath, ?) > 0", query
	}
	caseSensitive, hanSensitive := searchNormalizationFlags()
	condition = "instr(search_normalize(hpath, " + strconv.Itoa(caseSensitive) + ", " + strconv.Itoa(hanSensitive) + "), ?) > 0"
	arg = search.NormalizeSearchText(query, confSearchSnapshot.CaseSensitive, confSearchSnapshot.HanSensitiveVal())
	return
}

func searchNormalizationFlags() (caseSensitive, hanSensitive int) {
	confSearchSnapshot := Conf.LoadSearch()

	if confSearchSnapshot.CaseSensitive {
		caseSensitive = 1
	}
	if confSearchSnapshot.HanSensitiveVal() {
		hanSensitive = 1
	}
	return
}

func normalizedHPathSearchField(field string) string {
	caseSensitive, hanSensitive := searchNormalizationFlags()
	return "search_normalize(" + field + ", " + strconv.Itoa(caseSensitive) + ", " + strconv.Itoa(hanSensitive) + ")"
}

func buildHPathSearchOrderBy(query string, orderBy int) string {
	stableOrder := ", b.id ASC"
	switch orderBy {
	case 1:
		return "ORDER BY b.created ASC, matches.match_source ASC" + stableOrder
	case 2:
		return "ORDER BY b.created DESC, matches.match_source ASC" + stableOrder
	case 3:
		return "ORDER BY b.updated ASC, matches.match_source ASC" + stableOrder
	case 4:
		return "ORDER BY b.updated DESC, matches.match_source ASC" + stableOrder
	case 5:
		return "ORDER BY b.sort ASC, matches.match_source ASC" + stableOrder
	case 6:
		return "ORDER BY matches.match_source ASC, matches.fts_rank DESC, " + hPathOnlyOrderBy() + stableOrder
	case 7:
		exactContent := buildExactSearchOrderCondition("b.content", query)
		clause := "ORDER BY matches.match_source ASC, CASE " +
			"WHEN " + exactContent + " AND b.type = 'd' THEN 10 " +
			"WHEN " + exactContent + " AND b.type = 'h' THEN 20 " +
			"ELSE 65535 END ASC, matches.fts_rank, " + hPathOnlyOrderBy()
		return clause + stableOrder
	default:
		exactName := buildExactSearchOrderCondition("b.name", query)
		exactAlias := buildExactAliasSearchOrderCondition("b.alias", query)
		exactContent := buildExactSearchOrderCondition("b.content", query)
		escapedQuery := strings.ReplaceAll(query, "'", "''")
		clause := "ORDER BY matches.match_source ASC, CASE " +
			"WHEN " + exactName + " THEN 10 " +
			"WHEN " + exactAlias + " THEN 20 " +
			"WHEN " + exactContent + " AND b.type = 'd' THEN 30 " +
			"WHEN b.content LIKE '%${keyword}%' AND b.type = 'd' THEN 40 " +
			"WHEN b.name LIKE '%${keyword}%' THEN 50 " +
			"WHEN b.alias LIKE '%${keyword}%' THEN 60 " +
			"WHEN " + exactContent + " AND b.type = 'h' THEN 70 " +
			"WHEN b.content LIKE '%${keyword}%' AND b.type = 'h' THEN 80 " +
			"ELSE 65535 END ASC, " + hPathOnlyOrderBy() + ", b.sort ASC, b.updated DESC"
		clause = strings.ReplaceAll(clause, "${keyword}", escapedQuery)
		return clause + stableOrder
	}
}

func hPathOnlyOrderBy() string {
	return "CASE WHEN matches.match_source = 1 THEN matches.path_level END ASC, " +
		"CASE WHEN matches.match_source = 1 THEN b.hpath END ASC"
}

func fullTextSearchCountByFTSInBox(ctx context.Context, match, boxFilter, pathFilter string, boxArgs, pathArgs []any, typeFilter, ignoreFilter, boxID string) (matchedBlockCount, matchedRootCount int) {
	table := "blocks_fts"

	stmt := "SELECT COUNT(id) AS `matches`, COUNT(DISTINCT(root_id)) AS `docs` FROM `" + table + "` WHERE (`" + table + "` MATCH ?"
	stmt += ") AND " + typeFilter
	stmt += boxFilter + pathFilter + ignoreFilter
	// MATCH 操作数与 box/path 过滤值通过绑定参数传递，避免 SQL 拼接注入
	args := []any{match}
	args = append(args, boxArgs...)
	args = append(args, pathArgs...)
	result, _ := sql.QueryNoLimitArgsInBoxContext(ctx, stmt, boxID, args...)
	if 1 > len(result) {
		return
	}
	matchedBlockCount = int(result[0]["matches"].(int64))
	matchedRootCount = int(result[0]["docs"].(int64))
	return
}

func fullTextSearchByLikeWithRootInBox(ctx context.Context, searchSettings *conf.Search, query, boxFilter, pathFilter string, boxArgs, pathArgs []any, typeFilter, ignoreFilter string, orderBy, beforeLen, page, pageSize int, boxID string, searchHPath, includeInlineMemo bool) (ret []*Block, matchedBlockCount, matchedRootCount int) {
	timing := util.BeginPerformance("search.document")
	defer timing.Finish()
	rawQuery := query
	query = strings.ReplaceAll(query, "'", "''") // 不需要转义双引号，因为条件都是通过单引号包裹的，只需要转义单引号即可
	keywords := strings.Split(query, " ")
	// box/path 过滤子句在文档匹配与最终块查询中各出现一次，绑定参数需按出现顺序收集两份。
	args := append(append([]any{}, boxArgs...), pathArgs...)
	args = append(args, append(append([]any{}, boxArgs...), pathArgs...)...)
	selectStmt := buildDocumentSearchStatementWithMemos(searchSettings, rawQuery, keywords, typeFilter, boxFilter, pathFilter, ignoreFilter, orderBy, page, pageSize, searchHPath, includeInlineMemo)
	timing.Stage("query_count")
	result, _ := sql.QueryNoLimitArgsInBoxContext(ctx, selectStmt, boxID, args...)
	if ctx.Err() != nil {
		return
	}
	timing.Stage("format")
	resultBlocks := sql.ToBlocks(result)
	if 0 < len(resultBlocks) {
		matchedRootCount = int(result[0]["docs"].(int64))
		matchedBlockCount = matchedRootCount
	}

	keywords = gulu.Str.RemoveDuplicatedElem(keywords)
	terms := strings.Join(keywords, search.TermSep)
	terms = strings.ReplaceAll(terms, "''", "'")
	for i, resultBlock := range resultBlocks {
		if ctx.Err() != nil {
			return nil, 0, 0
		}
		if 1 == result[i]["matchSource"].(int64) {
			docContent, _ := result[i]["docContent"].(string)
			contentTerms, hPathTerms := partitionSearchTermsContext(ctx, docContent, terms)
			ret = append(ret, fromSQLBlockWithHPathTermsContext(ctx, resultBlock, contentTerms, hPathTerms, beforeLen))
		} else {
			ret = append(ret, fromSQLBlockWithHPathTermsContext(ctx, resultBlock, terms, "", beforeLen))
		}
	}
	if ctx.Err() != nil {
		return nil, 0, 0
	}
	if 1 > len(ret) {
		ret = []*Block{}
	}
	return
}

func buildDocumentSearchStatement(searchSettings *conf.Search, rawQuery string, keywords []string, typeFilter, boxFilter, pathFilter, ignoreFilter string, orderBy, page, pageSize int, searchHPath bool) string {
	return buildDocumentSearchStatementWithMemos(searchSettings, rawQuery, keywords, typeFilter, boxFilter, pathFilter, ignoreFilter, orderBy, page, pageSize, searchHPath, false)
}

func buildDocumentSearchStatementWithMemos(searchSettings *conf.Search, rawQuery string, keywords []string, typeFilter, boxFilter, pathFilter, ignoreFilter string, orderBy, page, pageSize int, searchHPath, includeInlineMemo bool) string {
	contentField := strings.Join(searchColumns(searchSettings), "||")
	matchField := contentField
	if includeInlineMemo {
		matchField += " || ' ' || " + inlineMemoSearchExpr
	}
	contentDocumentLikeFilter := buildSearchDocumentLikeFilter("GROUP_CONCAT("+matchField+")", keywords)
	documentLikeFilter := contentDocumentLikeFilter
	if searchHPath {
		hPathField := "MAX(CASE WHEN type = 'd' THEN " + normalizedHPathSearchField("hpath") + " ELSE '' END)"
		documentLikeFilter = buildSearchDocumentLikeFilterWithHPath("GROUP_CONCAT("+matchField+")", hPathField, keywords)
	}
	blockLikeFilter := buildSearchDocumentLikeFilter(matchField, keywords)
	docContentField := "MAX(CASE WHEN type = 'd' THEN (" + contentField + ") END)"
	docMatchScore := buildDocumentMatchScore(docContentField, keywords)
	candidateFilter := ""
	if candidates := buildDocumentSearchCandidatesWithMemos(searchSettings, keywords, typeFilter, searchHPath, includeInlineMemo); candidates != "" {
		candidateFilter = " AND root_id IN (" + candidates + ")"
	}
	dMatchStmt := "SELECT root_id, " + docContentField + " AS docContent, " +
		"CASE WHEN " + contentDocumentLikeFilter + " THEN 0 ELSE 1 END AS matchSource, " +
		docMatchScore + " AS docMatchScore, MAX(created) AS docCreated, MAX(updated) AS docUpdated" +
		" FROM blocks WHERE " + typeFilter + boxFilter + pathFilter + ignoreFilter + candidateFilter +
		" GROUP BY root_id HAVING " + documentLikeFilter
	limit := " LIMIT " + strconv.Itoa(pageSize) + " OFFSET " + strconv.Itoa((page-1)*pageSize)
	pagedDocsStmt := "SELECT root_id AS docRootID, docContent, matchSource, docMatchScore, docCreated, docUpdated FROM docBlocks" +
		buildDocumentMatchOrderBy("docMatchScore", orderBy) + limit
	cteStmt := "WITH docBlocks AS (" + dMatchStmt + "), pagedDocs AS (" + pagedDocsStmt + ")"
	selectStmt := cteStmt + "\nSELECT blocks.*, " +
		"(" + contentField + ") AS concatContent, " +
		"(SELECT COUNT(root_id) FROM docBlocks) AS docs, " +
		"(CASE WHEN (" + blockLikeFilter + ") THEN 1 ELSE 0 END) AS blockSort, " +
		"pagedDocs.docContent AS docContent, pagedDocs.matchSource AS matchSource, pagedDocs.docMatchScore AS docMatchScore" +
		" FROM blocks JOIN pagedDocs ON pagedDocs.docRootID = blocks.root_id" +
		" WHERE " + typeFilter + boxFilter + pathFilter + ignoreFilter +
		" AND (id = root_id OR (" + blockLikeFilter + "))"
	selectStmt += " " + buildDocumentSearchOrderBy(rawQuery, orderBy)
	return selectStmt
}

func buildDocumentMatchOrderBy(matchScore string, orderBy int) string {
	stableOrder := ", docRootID ASC"
	switch orderBy {
	case 1:
		return " ORDER BY docCreated ASC, matchSource ASC, " + matchScore + " DESC" + stableOrder
	case 2:
		return " ORDER BY docCreated DESC, matchSource ASC, " + matchScore + " DESC" + stableOrder
	case 3:
		return " ORDER BY docUpdated ASC, matchSource ASC, " + matchScore + " DESC" + stableOrder
	case 4:
		return " ORDER BY docUpdated DESC, matchSource ASC, " + matchScore + " DESC" + stableOrder
	case 6:
		return " ORDER BY matchSource ASC, " + matchScore + " ASC, docUpdated DESC" + stableOrder
	default:
		return " ORDER BY matchSource ASC, " + matchScore + " DESC, docUpdated DESC" + stableOrder
	}
}

func buildDocumentSearchOrderBy(query string, orderBy int) string {
	switch orderBy {
	case 1, 2, 3, 4:
		return buildOrderBy(query, 0, orderBy) + ", matchSource ASC, docMatchScore DESC, id ASC"
	}

	blockSort := "blockSort DESC"
	matchScore := "docMatchScore DESC"
	if 6 == orderBy {
		blockSort = "blockSort ASC"
		matchScore = "docMatchScore ASC"
	}
	ret := buildOrderBy(query, 0, 0)
	ret = strings.Replace(ret, "ORDER BY ", "ORDER BY matchSource ASC, "+matchScore+", ", 1)
	ret = strings.Replace(ret, "END ASC, ", "END ASC, "+blockSort+", ", 1)
	return ret + ", id ASC"
}

// 文档查询构造器接收的关键词已经转义 SQL 引号，还原后交由统一的字面量 LIKE 模式构造器处理。
func documentKeywordLikePattern(keyword string) string {
	return conf.SearchLikePattern(strings.ReplaceAll(keyword, "''", "'"))
}

func buildDocumentMatchScore(field string, keywords []string) string {
	var ret strings.Builder
	ret.WriteString("(")
	for i, keyword := range keywords {
		ret.WriteString("(")
		ret.WriteString(field)
		ret.WriteString(" LIKE ")
		ret.WriteString(documentKeywordLikePattern(keyword))
		ret.WriteString(")")
		if i < len(keywords)-1 {
			ret.WriteString(" + ")
		}
	}
	ret.WriteString(")")
	return ret.String()
}

func buildSearchDocumentLikeFilter(field string, keywords []string) string {
	var ret strings.Builder
	for i, keyword := range keywords {
		ret.WriteString(field)
		ret.WriteString(" LIKE ")
		ret.WriteString(documentKeywordLikePattern(keyword))
		if i < len(keywords)-1 {
			ret.WriteString(" AND ")
		}
	}
	return ret.String()
}

func buildSearchDocumentLikeFilterWithHPath(contentField, hPathField string, keywords []string) string {
	confSearchSnapshot := Conf.LoadSearch()

	var ret strings.Builder
	for i, keyword := range keywords {
		normalizedKeyword := search.NormalizeSearchText(keyword, confSearchSnapshot.CaseSensitive, confSearchSnapshot.HanSensitiveVal())
		ret.WriteString("(")
		ret.WriteString(contentField)
		ret.WriteString(" LIKE ")
		ret.WriteString(documentKeywordLikePattern(keyword))
		ret.WriteString(" OR instr(")
		ret.WriteString(hPathField)
		ret.WriteString(", '")
		ret.WriteString(normalizedKeyword)
		ret.WriteString("') > 0)")
		if i < len(keywords)-1 {
			ret.WriteString(" AND ")
		}
	}
	return ret.String()
}

// highlightByFTSInBox 按 boxID 选择加密或全局数据库，获取全文检索高亮片段。
func highlightByFTSInBox(query, typeFilter, id, boxID string, access *BlockDOMPublishAccess) (ret []string) {
	query = strings.ReplaceAll(query, " ", " OR ")
	const limit = 256
	table := "blocks_fts"
	projections := "id, parent_id, root_id, hash, box, path, " +
		"highlight(" + table + ", 6, '" + search.SearchMarkLeft + "', '" + search.SearchMarkRight + "') AS hpath, " +
		"highlight(" + table + ", 7, '" + search.SearchMarkLeft + "', '" + search.SearchMarkRight + "') AS name, " +
		"highlight(" + table + ", 8, '" + search.SearchMarkLeft + "', '" + search.SearchMarkRight + "') AS alias, " +
		"highlight(" + table + ", 9, '" + search.SearchMarkLeft + "', '" + search.SearchMarkRight + "') AS memo, " +
		"highlight(" + table + ", 10, '" + search.SearchMarkLeft + "', '" + search.SearchMarkRight + "') AS tag, " +
		"highlight(" + table + ", 11, '" + search.SearchMarkLeft + "', '" + search.SearchMarkRight + "') AS content, " +
		"fcontent, highlight(" + table + ", 21, '" + search.SearchMarkLeft + "', '" + search.SearchMarkRight + "') AS markdown, length, type, subtype, " +
		"highlight(" + table + ", 17, '" + search.SearchMarkLeft + "', '" + search.SearchMarkRight + "') AS ial, " +
		"sort, created, updated"
	stmt := "SELECT " + projections + " FROM " + table + " WHERE (`" + table + "` MATCH ?"
	stmt += ") AND " + typeFilter
	stmt += " AND root_id = ?"
	settings := *Conf.LoadSearch()
	if access != nil {
		settings.Memo, settings.IAL = false, false
	}
	args := []any{ftsColumnFilter(ftsSearchColumns(&settings, access == nil)) + ":(" + query + ")", id}
	if access != nil {
		exclusion, exclusionArgs := buildPublishAccessExclusionFilter(nil, access.deniedIDs)
		stmt += exclusion
		args = append(args, exclusionArgs...)
	}
	stmt += " LIMIT " + strconv.Itoa(limit)
	// MATCH 操作数通过绑定参数传递，避免 SQL 拼接注入
	sqlBlocks := sql.SelectBlocksRawStmtArgsInBox(stmt, args, limit, boxID)
	for _, block := range sqlBlocks {
		keyword := gulu.Str.SubstringsBetween(block.HPath, search.SearchMarkLeft, search.SearchMarkRight)
		if 0 < len(keyword) {
			ret = append(ret, keyword...)
		}
		keyword = gulu.Str.SubstringsBetween(block.Name, search.SearchMarkLeft, search.SearchMarkRight)
		if 0 < len(keyword) {
			ret = append(ret, keyword...)
		}
		keyword = gulu.Str.SubstringsBetween(block.Alias, search.SearchMarkLeft, search.SearchMarkRight)
		if 0 < len(keyword) {
			ret = append(ret, keyword...)
		}
		keyword = gulu.Str.SubstringsBetween(block.Memo, search.SearchMarkLeft, search.SearchMarkRight)
		if 0 < len(keyword) {
			ret = append(ret, keyword...)
		}
		keyword = gulu.Str.SubstringsBetween(block.Tag, search.SearchMarkLeft, search.SearchMarkRight)
		if 0 < len(keyword) {
			ret = append(ret, keyword...)
		}
		keyword = gulu.Str.SubstringsBetween(block.IAL, search.SearchMarkLeft, search.SearchMarkRight)
		if 0 < len(keyword) {
			ret = append(ret, keyword...)
		}
		keyword = gulu.Str.SubstringsBetween(block.Content, search.SearchMarkLeft, search.SearchMarkRight)
		if 0 < len(keyword) {
			ret = append(ret, keyword...)
		}
		if access == nil {
			ret = append(ret, gulu.Str.SubstringsBetween(block.Markdown, search.SearchMarkLeft, search.SearchMarkRight)...)
		}
	}
	ret = gulu.Str.RemoveDuplicatedElem(ret)
	return
}

// highlightByRegexpInBox 按 boxID 选择加密或全局数据库，获取正则检索高亮片段。
func highlightByRegexpInBox(query, typeFilter, id, boxID string, access *BlockDOMPublishAccess) (ret []string) {
	confSearchSnapshot := *Conf.LoadSearch()
	if access != nil {
		confSearchSnapshot.Memo, confSearchSnapshot.IAL = false, false
	}

	fieldFilter := fieldRegexp(query, &confSearchSnapshot)
	projections := "*"
	var args []any
	if access == nil {
		fieldFilter = "(" + fieldFilter + " OR " + inlineMemoSearchExpr + " REGEXP ?)"
		args = append(args, query)
		projections = blocksWithInlineMemoContent
	}
	stmt := "SELECT " + projections + " FROM `blocks` WHERE " + fieldFilter + " AND " + typeFilter + " AND root_id = ?"
	args = append(args, id)
	if access != nil {
		exclusion, exclusionArgs := buildPublishAccessExclusionFilter(nil, access.deniedIDs)
		stmt += exclusion
		args = append(args, exclusionArgs...)
	}
	regex, _ := regexp.Compile(query)
	if nil == regex {
		return
	}
	sqlBlocks, _ := sql.SelectBlocksRegexArgsInBoxContext(context.Background(), stmt, regex, confSearchSnapshot.Name, confSearchSnapshot.Alias, confSearchSnapshot.Memo, confSearchSnapshot.IAL, 1, 256, boxID, args...)
	for _, block := range sqlBlocks {
		keyword := gulu.Str.SubstringsBetween(block.HPath, search.SearchMarkLeft, search.SearchMarkRight)
		if 0 < len(keyword) {
			ret = append(ret, keyword...)
		}
		keyword = gulu.Str.SubstringsBetween(block.Name, search.SearchMarkLeft, search.SearchMarkRight)
		if 0 < len(keyword) {
			ret = append(ret, keyword...)
		}
		keyword = gulu.Str.SubstringsBetween(block.Alias, search.SearchMarkLeft, search.SearchMarkRight)
		if 0 < len(keyword) {
			ret = append(ret, keyword...)
		}
		keyword = gulu.Str.SubstringsBetween(block.Memo, search.SearchMarkLeft, search.SearchMarkRight)
		if 0 < len(keyword) {
			ret = append(ret, keyword...)
		}
		keyword = gulu.Str.SubstringsBetween(block.Tag, search.SearchMarkLeft, search.SearchMarkRight)
		if 0 < len(keyword) {
			ret = append(ret, keyword...)
		}
		keyword = gulu.Str.SubstringsBetween(block.Content, search.SearchMarkLeft, search.SearchMarkRight)
		if 0 < len(keyword) {
			ret = append(ret, keyword...)
		}
	}
	ret = gulu.Str.RemoveDuplicatedElem(ret)
	return
}

func markSearch(text string, keyword string, beforeLen int) (marked string, score float64) {
	return markSearchContext(context.Background(), text, keyword, beforeLen, true)
}

func markSearchContext(ctx context.Context, text, keyword string, beforeLen int, scoreResult bool) (marked string, score float64) {
	if ctx.Err() != nil {
		return
	}
	confSearchSnapshot := Conf.LoadSearch()

	if 0 == len(keyword) {
		if strings.Contains(text, search.SearchMarkLeft) { // 使用 FTS snippet() 处理过高亮片段，这里简单替换后就返回
			marked = util.EscapeHTML(text)
			marked = strings.ReplaceAll(marked, search.SearchMarkLeft, "<mark>")
			marked = strings.ReplaceAll(marked, search.SearchMarkRight, "</mark>")
			return
		}

		keywords := gulu.Str.SubstringsBetween(text, search.SearchMarkLeft, search.SearchMarkRight)
		keywords = gulu.Str.RemoveDuplicatedElem(keywords)
		keyword = strings.Join(keywords, search.TermSep)
		marked = strings.ReplaceAll(text, search.SearchMarkLeft, "")
		marked = strings.ReplaceAll(marked, search.SearchMarkRight, "")
		_, marked = search.MarkTextContext(ctx, marked, keyword, beforeLen, confSearchSnapshot.CaseSensitive)
		if ctx.Err() != nil {
			return "", 0
		}
		marked = util.EscapeHTML(marked)
		return
	}

	pos, marked := search.MarkTextContext(ctx, text, keyword, beforeLen, confSearchSnapshot.CaseSensitive)
	if ctx.Err() != nil {
		return "", 0
	}
	if scoreResult && -1 < pos {
		if 0 == pos {
			score = 1
		}
		score += float64(strings.Count(marked, "<mark>"))
		winkler := smetrics.JaroWinkler(text, keyword, 0.7, 4)
		score += winkler
	}
	score = -score // 分越小排序越靠前
	return
}

func partitionSearchTerms(text, terms string) (matched, unmatched string) {
	return partitionSearchTermsContext(context.Background(), text, terms)
}

func partitionSearchTermsContext(ctx context.Context, text, terms string) (matched, unmatched string) {
	var matchedTerms, unmatchedTerms []string
	for _, term := range search.SplitKeyword(terms) {
		if ctx.Err() != nil {
			return "", ""
		}
		pos, _ := search.MarkTextContext(ctx, text, term, -1, Conf.Search.Load().CaseSensitive)
		if -1 < pos {
			matchedTerms = append(matchedTerms, term)
		} else {
			unmatchedTerms = append(unmatchedTerms, term)
		}
	}
	if ctx.Err() != nil {
		return "", ""
	}
	return strings.Join(matchedTerms, search.TermSep), strings.Join(unmatchedTerms, search.TermSep)
}

func fromSQLBlocks(sqlBlocks *[]*sql.Block, terms string, beforeLen int) (ret []*Block) {
	return fromSQLBlocksContext(context.Background(), sqlBlocks, terms, beforeLen)
}

func fromSQLBlocksContext(ctx context.Context, sqlBlocks *[]*sql.Block, terms string, beforeLen int) (ret []*Block) {
	for _, sqlBlock := range *sqlBlocks {
		if ctx.Err() != nil {
			return nil
		}
		block := fromSQLBlockWithHPathTermsContext(ctx, sqlBlock, terms, terms, beforeLen)
		if ctx.Err() != nil {
			return nil
		}
		ret = append(ret, block)
	}
	return
}

func fromSQLBlock(sqlBlock *sql.Block, terms string, beforeLen int) (block *Block) {
	return fromSQLBlockWithHPathTerms(sqlBlock, terms, terms, beforeLen)
}

func fromSQLBlockWithHPathTerms(sqlBlock *sql.Block, contentTerms, hPathTerms string, beforeLen int) (block *Block) {
	return fromSQLBlockWithHPathTermsContext(context.Background(), sqlBlock, contentTerms, hPathTerms, beforeLen)
}

func fromSQLBlockWithHPathTermsContext(ctx context.Context, sqlBlock *sql.Block, contentTerms, hPathTerms string, beforeLen int) (block *Block) {
	if nil == sqlBlock || ctx.Err() != nil {
		return
	}

	id := sqlBlock.ID
	content := sqlBlock.Content
	if 1 < strings.Count(content, search.SearchMarkRight) && strings.HasSuffix(content, search.SearchMarkRight+"...") {
		// 返回多个关键字命中时需要检查最后一个关键字是否被截断
		firstKeyword := gulu.Str.SubStringBetween(content, search.SearchMarkLeft, search.SearchMarkRight)
		lastKeyword := gulu.Str.LastSubStringBetween(content, search.SearchMarkLeft, search.SearchMarkRight)
		if firstKeyword != lastKeyword {
			// 如果第一个关键字和最后一个关键字不相同，说明最后一个关键字被截断了
			// 此时需要将 content 中的最后一个关键字替换为完整的关键字
			content = strings.TrimSuffix(content, search.SearchMarkLeft+lastKeyword+search.SearchMarkRight+"...")
			content += search.SearchMarkLeft + firstKeyword + search.SearchMarkRight + "..."
		}
	}

	content, _ = markSearchContext(ctx, content, contentTerms, beforeLen, false)
	if ctx.Err() != nil {
		return nil
	}
	content = maxContent(content, 5120)
	tag, _ := markSearchContext(ctx, sqlBlock.Tag, contentTerms, beforeLen, false)
	if ctx.Err() != nil {
		return nil
	}
	markdown := maxContent(sqlBlock.Markdown, 5120)
	fContent := util.EscapeHTML(sqlBlock.FContent) // fContent 会用于和 content 对比，在反链计算时用于判断是否是列表项下第一个子块，所以也需要转义 https://github.com/siyuan-note/siyuan/issues/11001
	block = &Block{
		Box:      sqlBlock.Box,
		Path:     sqlBlock.Path,
		ID:       id,
		RootID:   sqlBlock.RootID,
		ParentID: sqlBlock.ParentID,
		Alias:    sqlBlock.Alias,
		Name:     sqlBlock.Name,
		Memo:     sqlBlock.Memo,
		Tag:      tag,
		Content:  content,
		FContent: fContent,
		Markdown: markdown,
		Type:     treenode.FromAbbrType(sqlBlock.Type),
		SubType:  sqlBlock.SubType,
		Sort:     sqlBlock.Sort,
		Created:  sqlBlock.Created,
		Updated:  sqlBlock.Updated,
	}
	if "" != sqlBlock.IAL {
		block.IAL = map[string]string{}
		ialStr := strings.TrimPrefix(sqlBlock.IAL, "{:")
		ialStr = strings.TrimSuffix(ialStr, "}")
		ial := parse.Tokens2IAL([]byte(ialStr))
		for _, kv := range ial {
			block.IAL[kv[0]] = kv[1]
		}
	}

	hPathBeforeLen := 18
	if "" != hPathTerms {
		hPathBeforeLen = -1
	}
	markBlockHPathContext(ctx, block, sqlBlock.HPath, hPathTerms, hPathBeforeLen)
	for _, field := range []*string{&block.Name, &block.Alias, &block.Memo} {
		if ctx.Err() != nil {
			return nil
		}
		if *field != "" {
			*field, _ = markSearchContext(ctx, *field, contentTerms, 256, false)
		}
	}
	if ctx.Err() != nil {
		return nil
	}
	return
}

func markBlockHPathContext(ctx context.Context, block *Block, hPath, terms string, beforeLen int) {
	hPath, _ = markSearchContext(ctx, hPath, terms, beforeLen, false)
	if !strings.HasPrefix(hPath, "/") {
		hPath = "/" + hPath
	}
	block.HPath = hPath
}

func fromHPathSearchSQLBlock(sqlBlock *sql.Block, terms string, beforeLen int) (block *Block) {
	return fromSQLBlockWithHPathTerms(sqlBlock, "", terms, beforeLen)
}

func fromHPathSearchSQLBlockWithContentTerms(sqlBlock *sql.Block, hPathTerms, contentTerms string, beforeLen int) (block *Block) {
	return fromSQLBlockWithHPathTerms(sqlBlock, contentTerms, hPathTerms, beforeLen)
}

func maxContent(content string, maxLen int) string {
	idx := strings.Index(content, "<mark>")
	if 128 < maxLen && maxLen <= idx {
		const matchContextBytes = 64
		matchIdx := idx
		for idx > 0 && matchIdx-idx <= matchContextBytes {
			_, size := utf8.DecodeLastRuneInString(content[:idx])
			idx -= size
		}

		content = content[idx:]
	}

	if maxLen < utf8.RuneCountInString(content) {
		return gulu.Str.SubStr(content, maxLen) + "..."
	}
	return content
}

func fieldRegexp(expression string, settings *conf.Search) string {
	pattern := " REGEXP '" + strings.ReplaceAll(expression, "'", "''") + "'"
	return "(" + strings.Join(searchColumns(settings), pattern+" OR ") + pattern + ")"
}

func searchColumns(settings *conf.Search) []string {
	columns := []string{"content"}
	if settings.Name {
		columns = append(columns, "name")
	}
	if settings.Alias {
		columns = append(columns, "alias")
	}
	if settings.Memo {
		columns = append(columns, "memo")
	}
	if settings.IAL {
		columns = append(columns, "ial")
	}
	return append(columns, "tag")
}

const inlineMemoSearchExpr = "COALESCE((SELECT content FROM block_inline_memos WHERE rowid = blocks.rowid), '')"

const blocksWithInlineMemoContent = "id, parent_id, root_id, hash, box, path, hpath, name, alias, memo, tag, " +
	"rtrim(content || ' ' || " + inlineMemoSearchExpr + ") AS content, fcontent, markdown, length, type, subtype, ial, sort, created, updated"

func ftsSearchColumns(settings *conf.Search, includeInlineMemo bool) []string {
	columns := searchColumns(settings)
	if includeInlineMemo {
		columns = append(columns, "inline_memo")
	}
	return columns
}

func ftsColumnFilter(columns []string) string {
	return "{" + strings.Join(columns, " ") + "}"
}

func columnFilter() string {
	return ftsColumnFilter(searchColumns(Conf.LoadSearch()))
}

// 外层 FTS5 列限制需要完整包住查询；双引号内的括号属于短语。
func hasBalancedFTSQuery(query string) bool {
	depth := 0
	quoted := false
	for _, char := range query {
		if char == 0 {
			return false
		}
		if char == '"' {
			quoted = !quoted
		} else if !quoted {
			switch char {
			case '(':
				depth++
			case ')':
				depth--
				if depth < 0 {
					return false
				}
			}
		}
	}
	return depth == 0 && !quoted
}

func buildKeywordSearchQueries(query string) (ftsQuery, hPathQuery string) {
	return stringQuery(query), strings.TrimSpace(query)
}

func stringQuery(query string) string {
	trimmedQuery := strings.TrimSpace(query)
	if "" == trimmedQuery {
		return "\"" + query + "\""
	}

	query = strings.ReplaceAll(query, "\"", "\"\"")

	if strings.Contains(trimmedQuery, " ") {
		buf := bytes.Buffer{}
		parts := strings.SplitSeq(query, " ")
		for part := range parts {
			part = strings.TrimSpace(part)
			part = "\"" + part + "\""
			buf.WriteString(part)
			buf.WriteString(" ")
		}
		return strings.TrimSpace(buf.String())
	}
	return "\"" + query + "\""
}

// markReplaceSpan 用于处理搜索高亮。
func markReplaceSpan(n *ast.Node, unlinks *[]*ast.Node, keywords []string, markSpanDataType string, luteEngine *lute.Lute) bool {
	confSearchSnapshot := Conf.LoadSearch()

	if ast.NodeText == n.Type {
		text := n.Content()
		text, matched := search.EncloseHighlightingRaw(text, keywords, search.GetMarkSpanStart(markSpanDataType), search.GetMarkSpanEnd(), confSearchSnapshot.CaseSensitive, false)
		if !matched {
			return false
		}
		n.Tokens = gulu.Str.ToBytes(text)
		if bytes.Contains(n.Tokens, []byte(search.MarkDataType)) {
			linkTree := parse.Inline("", n.Tokens, luteEngine.ParseOptions)
			var children []*ast.Node
			for c := linkTree.Root.FirstChild.FirstChild; nil != c; c = c.Next {
				children = append(children, c)
			}
			for _, c := range children {
				n.InsertBefore(c)
			}
			*unlinks = append(*unlinks, n)
			return true
		}
	} else if ast.NodeTextMark == n.Type {
		// 搜索结果高亮支持大部分行级元素 https://github.com/siyuan-note/siyuan/issues/6745

		if n.IsTextMarkType("inline-math") || n.IsTextMarkType("inline-memo") {
			return false
		}

		text := n.Content()
		startTag := search.GetMarkSpanStart(markSpanDataType)
		text, matched := search.EncloseHighlightingRaw(text, keywords, startTag, search.GetMarkSpanEnd(), confSearchSnapshot.CaseSensitive, false)
		if matched {
			dataType := search.GetMarkSpanStart(n.TextMarkType + " " + search.MarkDataType)
			text = strings.ReplaceAll(text, startTag, dataType)
			tokens := gulu.Str.ToBytes(text)
			linkTree := parse.Inline("", tokens, luteEngine.ParseOptions)
			var children []*ast.Node
			for c := linkTree.Root.FirstChild.FirstChild; nil != c; c = c.Next {
				if ast.NodeText == c.Type {
					c.Type = ast.NodeTextMark
					c.TextMarkType = n.TextMarkType
					c.TextMarkTextContent = string(c.Tokens)
					if n.IsTextMarkType("a") {
						c.TextMarkAHref, c.TextMarkATitle = n.TextMarkAHref, n.TextMarkATitle
					} else if treenode.IsBlockRef(n) {
						c.TextMarkBlockRefID = n.TextMarkBlockRefID
						c.TextMarkBlockRefSubtype = n.TextMarkBlockRefSubtype
					} else if treenode.IsFileAnnotationRef(n) {
						c.TextMarkFileAnnotationRefID = n.TextMarkFileAnnotationRefID
					}
				} else if ast.NodeTextMark == c.Type {
					if n.IsTextMarkType("a") {
						c.TextMarkAHref, c.TextMarkATitle = n.TextMarkAHref, n.TextMarkATitle
					} else if treenode.IsBlockRef(n) {
						c.TextMarkBlockRefID = n.TextMarkBlockRefID
						c.TextMarkBlockRefSubtype = n.TextMarkBlockRefSubtype
					} else if treenode.IsFileAnnotationRef(n) {
						c.TextMarkFileAnnotationRefID = n.TextMarkFileAnnotationRefID
					}
				}

				children = append(children, c)
				if nil != n.Next && ast.NodeKramdownSpanIAL == n.Next.Type {
					c.KramdownIAL = n.KramdownIAL
					ial := &ast.Node{Type: ast.NodeKramdownSpanIAL, Tokens: n.Next.Tokens}
					children = append(children, ial)
				}
			}
			for _, c := range children {
				n.InsertBefore(c)
			}
			*unlinks = append(*unlinks, n)
			return true
		}
	}
	return false
}

// markReplaceSpanWithSplit 用于处理虚拟引用和反链提及高亮。
func markReplaceSpanWithSplit(text string, keywords []string, replacementStart, replacementEnd string) (ret string, matched bool) {
	// 虚拟引用和反链提及关键字按最长匹配优先 https://github.com/siyuan-note/siyuan/issues/7465
	sort.Slice(keywords, func(i, j int) bool { return len(keywords[i]) > len(keywords[j]) })

	tmp, matched := search.EncloseHighlightingRaw(text, keywords, replacementStart, replacementEnd, Conf.Search.Load().CaseSensitive, true)
	if !matched {
		ret = tmp
		return
	}

	parts := strings.Split(tmp, replacementEnd)
	buf := bytes.Buffer{}
	for i := range len(parts) {
		if i >= len(parts)-1 {
			buf.WriteString(parts[i])
			break
		}

		if nextPart := parts[i+1]; 0 < len(nextPart) && lex.IsASCIILetter(nextPart[0]) {
			// 取消已经高亮的部分
			part := strings.ReplaceAll(parts[i], replacementStart, "")
			buf.WriteString(part)
			continue
		}

		buf.WriteString(parts[i])
		buf.WriteString(replacementEnd)
	}
	ret = buf.String()
	matched = strings.Contains(ret, replacementStart)
	return
}

func getMarkedTextContents(text, replacementStart, replacementEnd string) (ret []string) {
	ret = gulu.Str.SubstringsBetween(text, replacementStart, replacementEnd)
	for i, content := range ret {
		ret[i] = stdhtml.UnescapeString(content)
	}
	return
}

var (
	searchIgnoreLastModified int64
	searchIgnore             []string
	searchIgnoreLock         = sync.Mutex{}
)

func getSearchIgnoreLines() (ret []string) {
	// Support ignore search results https://github.com/siyuan-note/siyuan/issues/10089

	now := time.Now().UnixMilli()
	if now-searchIgnoreLastModified < 30*1000 {
		return searchIgnore
	}

	searchIgnoreLock.Lock()
	defer searchIgnoreLock.Unlock()

	searchIgnoreLastModified = now

	searchIgnorePath := filepath.Join(util.DataDir, ".siyuan", "searchignore")
	err := os.MkdirAll(filepath.Dir(searchIgnorePath), 0755)
	if err != nil {
		return
	}
	if !gulu.File.IsExist(searchIgnorePath) {
		if err = gulu.File.WriteFileSafer(searchIgnorePath, nil, 0644); err != nil {
			logging.LogErrorf("create searchignore [%s] failed: %s", searchIgnorePath, err)
			return
		}
	}
	data, err := os.ReadFile(searchIgnorePath)
	if err != nil {
		logging.LogErrorf("read searchignore [%s] failed: %s", searchIgnorePath, err)
		return
	}
	dataStr := string(data)
	dataStr = strings.ReplaceAll(dataStr, "\r\n", "\n")
	ret = strings.Split(dataStr, "\n")

	ret = gulu.Str.RemoveDuplicatedElem(ret)
	if 0 < len(ret) && "" == ret[0] {
		ret = ret[1:]
	}
	searchIgnore = nil
	for _, line := range ret {
		searchIgnore = append(searchIgnore, line)
	}
	return
}

var (
	refSearchIgnoreLastModified int64
	refSearchIgnore             []string
	refSearchIgnoreLock         = sync.Mutex{}
)

func getRefSearchIgnoreLines() (ret []string) {
	// Support ignore search results https://github.com/siyuan-note/siyuan/issues/10089

	now := time.Now().UnixMilli()
	if now-refSearchIgnoreLastModified < 30*1000 {
		return refSearchIgnore
	}

	refSearchIgnoreLock.Lock()
	defer refSearchIgnoreLock.Unlock()

	refSearchIgnoreLastModified = now

	searchIgnorePath := filepath.Join(util.DataDir, ".siyuan", "refsearchignore")
	err := os.MkdirAll(filepath.Dir(searchIgnorePath), 0755)
	if err != nil {
		return
	}
	if !gulu.File.IsExist(searchIgnorePath) {
		if err = gulu.File.WriteFileSafer(searchIgnorePath, nil, 0644); err != nil {
			logging.LogErrorf("create refsearchignore [%s] failed: %s", searchIgnorePath, err)
			return
		}
	}
	data, err := os.ReadFile(searchIgnorePath)
	if err != nil {
		logging.LogErrorf("read refsearchignore [%s] failed: %s", searchIgnorePath, err)
		return
	}
	dataStr := string(data)
	dataStr = strings.ReplaceAll(dataStr, "\r\n", "\n")
	ret = strings.Split(dataStr, "\n")

	ret = gulu.Str.RemoveDuplicatedElem(ret)
	if 0 < len(ret) && "" == ret[0] {
		ret = ret[1:]
	}
	refSearchIgnore = nil
	for _, line := range ret {
		refSearchIgnore = append(refSearchIgnore, line)
	}
	return
}

func filterQueryInvisibleChars(query string) string {
	query = strings.ReplaceAll(query, "　", "_@full_width_space@_")
	query = strings.ReplaceAll(query, "\u2002", "_@en_space@_")
	query = strings.ReplaceAll(query, "\u2003", "_@em_space@_")
	query = strings.ReplaceAll(query, "\t", "_@tab@_")
	query = strings.ReplaceAll(query, string(gulu.ZWJ), "__@ZWJ@__")
	query = util.RemoveInvalid(query)
	query = strings.ReplaceAll(query, "_@full_width_space@_", "　")
	query = strings.ReplaceAll(query, "_@en_space@_", "\u2002")
	query = strings.ReplaceAll(query, "_@em_space@_", "\u2003")
	query = strings.ReplaceAll(query, "_@tab@_", "\t")
	query = strings.ReplaceAll(query, "__@ZWJ@__", string(gulu.ZWJ))
	query = strings.ReplaceAll(query, string(gulu.ZWJ)+"#", "#")
	return query
}

func replaceCaseInsensitive(input, old, new []byte) []byte {
	content, _ := replaceCaseInsensitiveText(string(input), string(old), string(new))
	return []byte(content)
}

func replaceCaseInsensitiveText(input, keyword, replacement string) (string, bool) {
	r := regexp.MustCompile("(?i)" + regexp.QuoteMeta(keyword))
	if !r.MatchString(input) {
		return input, false
	}
	return r.ReplaceAllStringFunc(input, func(string) string { return replacement }), true
}
