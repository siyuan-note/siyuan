// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"bytes"
	"fmt"
	"sort"
	"strings"

	"github.com/88250/gulu"
	"github.com/88250/lute"
	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
	"github.com/emirpasic/gods/sets/hashset"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/search"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/task"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func RefreshBacklink(id string) {
	FlushTxQueue()
	refreshRefsByDefID(id)
}

func refreshRefsByDefID(defID string) {
	// 全局查 + 加密笔记本fallback
	refs := sql.QueryRefsByDefID(defID, true)
	if len(refs) == 0 {
		for _, encBoxID := range treenode.GetOpenedEncryptedBoxIDs() {
			if encRefs := sql.QueryRefsByDefIDInBox(defID, true, encBoxID); len(encRefs) > 0 {
				refs = encRefs
				break
			}
		}
	}
	var rootIDs []string
	for _, ref := range refs {
		rootIDs = append(rootIDs, ref.RootID)
		task.AppendAsyncTaskWithDelay(task.SetDefRefCount, util.SQLFlushInterval, refreshRefCount, ref.DefBlockID)
	}
	rootIDs = gulu.Str.RemoveDuplicatedElem(rootIDs)
	trees := filesys.LoadTrees(rootIDs)
	for _, tree := range trees {
		sql.UpdateRefsTreeQueue(tree)
		task.AppendAsyncTaskWithDelay(task.SetDefRefCount, util.SQLFlushInterval, refreshRefCount, tree.ID)
	}
	if bt := treenode.GetBlockTree(defID); nil != bt {
		task.AppendAsyncTaskWithDelay(task.SetDefRefCount, util.SQLFlushInterval, refreshRefCount, defID)
	}
}

type refTreeLocation struct {
	RootID string
	BoxID  string
}

func refreshCrossTreeMoveRefs(refreshes []crossTreeMoveRefRefresh) {
	if 1 > len(refreshes) {
		return
	}

	// 先确保块索引已经反映移动后的文档归属，再按稳定的定义块 ID 重建引用方索引。
	sql.FlushQueue()
	movedDefIDsByBox := map[string][]string{}
	rootIDs := []string{}
	rootIDSet := map[string]struct{}{}
	for _, refresh := range refreshes {
		movedDefIDsByBox[refresh.BoxID] = append(movedDefIDsByBox[refresh.BoxID], refresh.MovedBlockIDs...)
		for _, rootID := range []string{refresh.OldRootID, refresh.NewRootID} {
			if "" == rootID {
				continue
			}
			if _, ok := rootIDSet[rootID]; ok {
				continue
			}
			rootIDSet[rootID] = struct{}{}
			rootIDs = append(rootIDs, rootID)
		}
	}

	refTreeLocations := []refTreeLocation{}
	refTreeLocationSet := map[string]struct{}{}
	affectedDefIDs := []string{}
	affectedDefIDSet := map[string]struct{}{}
	for boxID, movedDefIDs := range movedDefIDsByBox {
		refs := sql.QueryRefsByDefIDsInBox(movedDefIDs, boxID)
		for _, ref := range refs {
			if _, ok := affectedDefIDSet[ref.DefBlockID]; !ok {
				affectedDefIDSet[ref.DefBlockID] = struct{}{}
				affectedDefIDs = append(affectedDefIDs, ref.DefBlockID)
			}
			locationKey := ref.Box + "\x00" + ref.RootID
			if _, ok := refTreeLocationSet[locationKey]; ok {
				continue
			}
			refTreeLocationSet[locationKey] = struct{}{}
			refTreeLocations = append(refTreeLocations, refTreeLocation{RootID: ref.RootID, BoxID: ref.Box})
		}
	}

	for _, location := range refTreeLocations {
		refTree, err := loadTreeByBlockIDInBox(location.RootID, location.BoxID)
		if nil != err {
			logging.LogWarnf("load moved block ref tree [%s] in box [%s] failed: %s",
				location.RootID, location.BoxID, err)
			continue
		}
		sql.UpdateRefsTreeQueue(refTree)
	}
	sql.FlushQueue()

	for _, rootID := range rootIDs {
		refreshRefCount(rootID)
	}
	for _, defID := range affectedDefIDs {
		refreshRefCount(defID)
	}
	ResetVirtualBlockRefCache()
}

type Backlink struct {
	Type                 string                         `json:"type,omitempty"`
	ReferenceBlockID     string                         `json:"referenceBlockID,omitempty"`
	AttributeViewTargets []*BacklinkAttributeViewTarget `json:"attributeViewTargets,omitempty"`
	ID                   string                         `json:"id"`
	DOM                  string                         `json:"dom"`
	BlockPaths           []*BlockPath                   `json:"blockPaths"`
	Expand               bool                           `json:"expand"`

	node *ast.Node // 仅用于按文档内容顺序排序
}

const (
	BacklinkDailyNoteAll     = "all"
	BacklinkDailyNoteOnly    = "only"
	BacklinkDailyNoteExclude = "exclude"
)

type BacklinkSourceFilter struct {
	// ReferenceKind 留空合并来源，block 只列普通引用，tag 只列标签。IncludeSubtags 只扩展标签汇总范围。
	ReferenceKind       string                  `json:"referenceKind,omitempty"`
	IncludeSubtags      *bool                   `json:"includeSubtags,omitempty"`
	DailyNote           string                  `json:"dailyNote"`
	ExcludedNotebookIDs []string                `json:"excludedNotebookIDs"`
	ExcludeSelf         bool                    `json:"excludeSelf"`
	ExcludedRefDefIDs   []string                `json:"excludedRefDefIDs"`
	Database            *BacklinkDatabaseFilter `json:"database,omitempty"`
}

type BacklinkDatabaseFilter struct {
	AvID    string           `json:"avID"`
	Filters []*av.ViewFilter `json:"filters"`
}

func NormalizeBacklinkSourceFilter(filter *BacklinkSourceFilter) *BacklinkSourceFilter {
	if nil == filter {
		return nil
	}

	dailyNote := filter.DailyNote
	if BacklinkDailyNoteOnly != dailyNote && BacklinkDailyNoteExclude != dailyNote {
		dailyNote = BacklinkDailyNoteAll
	}
	excludedNotebookIDs := make([]string, 0, len(filter.ExcludedNotebookIDs))
	excludedNotebookIDSet := map[string]bool{}
	for _, notebookID := range filter.ExcludedNotebookIDs {
		if "" == notebookID || excludedNotebookIDSet[notebookID] {
			continue
		}
		excludedNotebookIDSet[notebookID] = true
		excludedNotebookIDs = append(excludedNotebookIDs, notebookID)
	}
	sort.Strings(excludedNotebookIDs)
	excludedRefDefIDs := normalizeBacklinkRefDefIDs(filter.ExcludedRefDefIDs)
	if filter.ReferenceKind != "tag" && filter.ReferenceKind != "block" {
		filter.ReferenceKind = ""
	}
	if filter.ReferenceKind == "" && filter.IncludeSubtags == nil && BacklinkDailyNoteAll == dailyNote && 0 == len(excludedNotebookIDs) && !filter.ExcludeSelf && 0 == len(excludedRefDefIDs) && nil == filter.Database {
		return nil
	}
	return &BacklinkSourceFilter{
		ReferenceKind: filter.ReferenceKind, IncludeSubtags: filter.IncludeSubtags,
		DailyNote:           dailyNote,
		ExcludedNotebookIDs: excludedNotebookIDs,
		ExcludeSelf:         filter.ExcludeSelf,
		ExcludedRefDefIDs:   excludedRefDefIDs,
		Database:            filter.Database,
	}
}

// BackmentionNotifier 向本次提及查询的发起端发送提示；显式传入 nil 时不发送。
type BackmentionNotifier func(msg string, timeout int) string

func backmentionNotifier(notifiers []BackmentionNotifier) BackmentionNotifier {
	if len(notifiers) == 0 {
		return util.PushMsg
	}
	return notifiers[0]
}

// 先校验引用双方，再合并父块、匹配关键字和计数。引用切片可能来自缓存，不原地修改。
func accessibleBacklinkRefs(refs []*sql.Ref, accessible func(string) bool) []*sql.Ref {
	if accessible == nil {
		return refs
	}
	ret := make([]*sql.Ref, 0, len(refs))
	for _, ref := range refs {
		if ref != nil && accessible(ref.BlockID) && accessible(ref.DefBlockID) {
			ret = append(ret, ref)
		}
	}
	return ret
}

func GetBackmentionDoc(defID, refTreeID, keyword string, containChildren, highlight bool, accessible func(string) bool, notifiers ...BackmentionNotifier) (ret []*Backlink, keywords []string) {
	keyword = strings.TrimSpace(keyword)
	if "" != keyword {
		keywords = strings.Split(keyword, " ")
	}
	ret = []*Backlink{}
	beforeLen := 12
	sqlBlock := sql.GetBlock(defID)
	if nil == sqlBlock {
		return
	}
	rootID := sqlBlock.RootID

	refs := sql.QueryRefsByDefID(defID, containChildren)
	refs = removeDuplicatedRefs(accessibleBacklinkRefs(refs, accessible))

	linkRefs, _, excludeBacklinkIDs, originalRefBlockIDs := buildLinkRefsInBox(rootID, refs, keywords, "", accessible)
	tmpMentions, mentionKeywords := buildTreeBackmention(sqlBlock, linkRefs, keyword, excludeBacklinkIDs, beforeLen, accessible, notifiers...)
	luteEngine := util.NewLute()
	var mentions []*Block
	for _, mention := range tmpMentions {
		if mention.RootID == refTreeID {
			mentions = append(mentions, mention)
		}
	}
	var mentionBlockIDs []string
	for _, mention := range mentions {
		mentionBlockIDs = append(mentionBlockIDs, mention.ID)
	}
	mentionBlockIDs = gulu.Str.RemoveDuplicatedElem(mentionBlockIDs)

	if "" != keyword {
		mentionKeywords = append(mentionKeywords, strings.Split(keyword, " ")...)
	}
	mentionKeywords = gulu.Str.RemoveDuplicatedElem(mentionKeywords)
	keywords = append(keywords, mentionKeywords...)
	keywords = gulu.Str.RemoveDuplicatedElem(keywords)
	if 1 > len(keywords) {
		keywords = []string{}
	}

	var refTree *parse.Tree
	trees := filesys.LoadTrees(mentionBlockIDs)
	for id, tree := range trees {
		backlink := buildBacklink(id, tree, originalRefBlockIDs, mentionKeywords, highlight, luteEngine, nil, accessible)
		if nil != backlink {
			ret = append(ret, backlink)
		}
		if nil != tree && nil == refTree {
			refTree = tree
		}
	}

	if 0 < len(trees) {
		sortBacklinks(ret, refTree)
		filterBlockPaths(ret)
	}
	return
}

func GetBacklinkDoc(defID, refTreeID, keyword string, containChildren, highlight bool, accessible func(string) bool, filters ...*BacklinkSourceFilter) (ret []*Backlink, keywords []string) {
	return GetBacklinkDocWithSort(defID, refTreeID, keyword, containChildren, highlight, 0, accessible, filters...)
}

func GetBacklinkDocWithSort(defID, refTreeID, keyword string, containChildren, highlight bool, blockSort int, accessible func(string) bool, filters ...*BacklinkSourceFilter) (ret []*Backlink, keywords []string) {
	keyword = strings.TrimSpace(keyword)
	if "" != keyword {
		keywords = strings.Split(keyword, " ")
	}
	keywords = gulu.Str.RemoveDuplicatedElem(keywords)
	if 1 > len(keywords) {
		keywords = []string{}
	}

	ret = []*Backlink{}
	sqlBlock := backlinkDefinition(defID, "", accessible != nil)
	if nil == sqlBlock && !IsTagBacklink(defID) {
		for _, encBoxID := range treenode.GetOpenedEncryptedBoxIDs() {
			if encBlock := sql.GetBlockInBox(defID, encBoxID); nil != encBlock {
				sqlBlock = encBlock
				break
			}
		}
	}
	if nil == sqlBlock {
		return
	}
	rootID := sqlBlock.RootID

	tmpRefs := backlinkReferencesInRoot(defID, containChildren, "", accessible != nil, refTreeID, filters...)
	var encBoxIDUsed string
	if len(tmpRefs) == 0 && !IsTagBacklink(defID) && sql.GetBlock(defID) == nil {
		for _, encBoxID := range treenode.GetOpenedEncryptedBoxIDs() {
			if encRefs := sql.QueryRefsByDefIDInBox(defID, containChildren, encBoxID); len(encRefs) > 0 {
				tmpRefs = encRefs
				encBoxIDUsed = encBoxID
				break
			}
		}
	}
	tmpRefs = accessibleBacklinkRefs(tmpRefs, accessible)
	var refs []*sql.Ref
	for _, ref := range tmpRefs {
		if ref.RootID == refTreeID {
			refs = append(refs, ref)
		}
	}
	refs = removeDuplicatedRefs(refs)

	linkRefs, _, _, originalRefBlockIDs := buildLinkRefsInBox(rootID, refs, keywords, encBoxIDUsed, accessible, filters...)
	if len(filters) > 0 {
		linkRefs = filterBacklinkSourcesInBox(linkRefs, rootID, encBoxIDUsed, filters[0])
	}
	refTree, err := LoadTreeByBlockID(refTreeID)
	if err != nil {
		logging.LogWarnf("load ref tree [%s] failed: %s", refTreeID, err)
		return
	}

	linkRefs = expandBacklinkDocumentEntries(linkRefs, tmpRefs, rootID, keywords, encBoxIDUsed, originalRefBlockIDs, blockSort, accessible, filters...)
	anchorKeys := backlinkAnchorSortKeys(linkRefs, refTree, tmpRefs, originalRefBlockIDs, blockSort)
	avTargets := backlinkAttributeViewTargets(refTree, tmpRefs, accessible)
	luteEngine := util.NewLute()
	for _, linkRef := range linkRefs {
		backlink := buildBacklink(linkRef.ID, refTree, originalRefBlockIDs, keywords, highlight, luteEngine, avTargets, accessible)
		if nil != backlink {
			ret = append(ret, backlink)
		}
	}

	sortBacklinks(ret, refTree)
	sortBacklinksByAnchor(ret, anchorKeys, blockSort)
	filterBlockPaths(ret)
	return
}

func GetBacklinkDocInBox(defID, refTreeID, keyword string, containChildren, highlight bool, boxID string, accessible func(string) bool, filters ...*BacklinkSourceFilter) (ret []*Backlink, keywords []string) {
	return GetBacklinkDocInBoxWithSort(defID, refTreeID, keyword, containChildren, highlight, boxID, 0, accessible, filters...)
}

func GetBacklinkDocInBoxWithSort(defID, refTreeID, keyword string, containChildren, highlight bool, boxID string, blockSort int, accessible func(string) bool, filters ...*BacklinkSourceFilter) (ret []*Backlink, keywords []string) {
	keyword = strings.TrimSpace(keyword)
	if "" != keyword {
		keywords = strings.Split(keyword, " ")
	}
	keywords = gulu.Str.RemoveDuplicatedElem(keywords)
	if 1 > len(keywords) {
		keywords = []string{}
	}

	ret = []*Backlink{}
	sqlBlock := sql.GetBlockInBox(defID, boxID)
	if nil == sqlBlock {
		return
	}
	rootID := sqlBlock.RootID

	tmpRefs := sql.QueryRefsByDefIDInBox(defID, containChildren, boxID)
	tmpRefs = accessibleBacklinkRefs(tmpRefs, accessible)
	var refs []*sql.Ref
	for _, ref := range tmpRefs {
		if ref.RootID == refTreeID {
			refs = append(refs, ref)
		}
	}
	refs = removeDuplicatedRefs(refs)

	linkRefs, _, _, originalRefBlockIDs := buildLinkRefsInBox(rootID, refs, keywords, boxID, accessible, filters...)
	if len(filters) > 0 {
		linkRefs = filterBacklinkSourcesInBox(linkRefs, rootID, boxID, filters[0])
	}
	refTree, err := loadTreeByBlockIDInBox(refTreeID, boxID)
	if err != nil {
		logging.LogWarnf("load ref tree [%s] failed: %s", refTreeID, err)
		return
	}

	linkRefs = expandBacklinkDocumentEntries(linkRefs, tmpRefs, rootID, keywords, boxID, originalRefBlockIDs, blockSort, accessible, filters...)
	anchorKeys := backlinkAnchorSortKeys(linkRefs, refTree, tmpRefs, originalRefBlockIDs, blockSort)
	avTargets := backlinkAttributeViewTargets(refTree, tmpRefs, accessible)
	luteEngine := util.NewLute()
	for _, linkRef := range linkRefs {
		backlink := buildBacklink(linkRef.ID, refTree, originalRefBlockIDs, keywords, highlight, luteEngine, avTargets, accessible)
		if nil != backlink {
			ret = append(ret, backlink)
		}
	}

	sortBacklinks(ret, refTree)
	sortBacklinksByAnchor(ret, anchorKeys, blockSort)
	filterBlockPaths(ret)
	return
}

func GetBackmentionDocInBox(defID, refTreeID, keyword string, containChildren, highlight bool, boxID string, accessible func(string) bool, notifiers ...BackmentionNotifier) (ret []*Backlink, keywords []string) {
	keyword = strings.TrimSpace(keyword)
	if "" != keyword {
		keywords = strings.Split(keyword, " ")
	}
	ret = []*Backlink{}
	beforeLen := 12
	sqlBlock := sql.GetBlockInBox(defID, boxID)
	if nil == sqlBlock {
		return
	}
	rootID := sqlBlock.RootID

	refs := sql.QueryRefsByDefIDInBox(defID, containChildren, boxID)
	refs = removeDuplicatedRefs(accessibleBacklinkRefs(refs, accessible))

	linkRefs, _, excludeBacklinkIDs, originalRefBlockIDs := buildLinkRefsInBox(rootID, refs, keywords, boxID, accessible)
	tmpMentions, mentionKeywords := buildTreeBackmentionInBox(sqlBlock, linkRefs, keyword, excludeBacklinkIDs, beforeLen, boxID, accessible, notifiers...)
	luteEngine := util.NewLute()
	var mentions []*Block
	for _, mention := range tmpMentions {
		if mention.RootID == refTreeID {
			mentions = append(mentions, mention)
		}
	}
	var mentionBlockIDs []string
	for _, mention := range mentions {
		mentionBlockIDs = append(mentionBlockIDs, mention.ID)
	}
	mentionBlockIDs = gulu.Str.RemoveDuplicatedElem(mentionBlockIDs)

	if "" != keyword {
		mentionKeywords = append(mentionKeywords, strings.Split(keyword, " ")...)
	}
	mentionKeywords = gulu.Str.RemoveDuplicatedElem(mentionKeywords)
	keywords = append(keywords, mentionKeywords...)
	keywords = gulu.Str.RemoveDuplicatedElem(keywords)
	if 1 > len(keywords) {
		keywords = []string{}
	}

	var refTree *parse.Tree
	for _, id := range mentionBlockIDs {
		tree, loadErr := loadTreeByBlockIDInBox(id, boxID)
		if loadErr != nil || tree == nil {
			continue
		}
		backlink := buildBacklink(id, tree, originalRefBlockIDs, mentionKeywords, highlight, luteEngine, nil, accessible)
		if nil != backlink {
			ret = append(ret, backlink)
		}
		if nil == refTree {
			refTree = tree
		}
	}

	if 0 < len(ret) {
		sortBacklinks(ret, refTree)
		filterBlockPaths(ret)
	}
	return
}

func filterBlockPaths(blockLinks []*Backlink) {
	for _, b := range blockLinks {
		if 2 == len(b.BlockPaths) {
			// 根下只有一层则不显示
			b.BlockPaths = []*BlockPath{}
		}
	}
}

func sortBacklinks(backlinks []*Backlink, tree *parse.Tree) {
	contentSorts := map[string]int{}
	sortVal := 0
	ast.Walk(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
		if !entering || !n.IsBlock() {
			return ast.WalkContinue
		}

		contentSorts[n.ID] = sortVal
		sortVal++
		return ast.WalkContinue
	})

	sort.Slice(backlinks, func(i, j int) bool {
		s1 := contentSorts[backlinks[i].node.ID]
		s2 := contentSorts[backlinks[j].node.ID]
		return s1 < s2
	})
}

func buildBacklink(refID string, refTree *parse.Tree, originalRefBlockIDs map[string]string, keywords []string, highlight bool, luteEngine *lute.Lute, avTargets map[string]*BacklinkAttributeViewTarget, accessible func(string) bool) (ret *Backlink) {
	node := treenode.GetNodeInTree(refTree, refID)
	if nil == node {
		return
	}

	renderNodes, expand := getBacklinkRenderNodes(node, originalRefBlockIDs)
	if accessible != nil {
		if !accessible(refID) {
			return nil
		}
		if source := originalRefBlockIDs[refID]; source != "" && !accessible(source) {
			return nil
		}
		access := &BlockDOMPublishAccess{allowsID: accessible}
		renderNodes = access.filterRenderNodes(cleanRenderNodes(renderNodes, false))
	}
	if len(renderNodes) == 0 {
		return nil
	}
	referenceBlockID := getBacklinkReferenceBlockID(node, renderNodes, originalRefBlockIDs[node.ID])
	var blockPaths []*BlockPath
	if (nil != node.Parent && ast.NodeDocument != node.Parent.Type) || (ast.NodeHeading != node.Type && 0 < treenode.HeadingLevel(node)) {
		blockPaths = backlinkBreadcrumb(node, accessible)
	}
	if 1 > len(blockPaths) {
		blockPaths = []*BlockPath{}
	}

	if highlight && 0 < len(keywords) {
		for _, renderNode := range renderNodes {
			var unlinks []*ast.Node

			ast.Walk(renderNode, func(n *ast.Node, entering bool) ast.WalkStatus {
				if !entering {
					return ast.WalkContinue
				}

				if n.IsBlock() {
					return ast.WalkContinue
				}

				markReplaceSpan(n, &unlinks, keywords, search.MarkDataType, luteEngine)
				return ast.WalkContinue
			})

			for _, unlink := range unlinks {
				unlink.Unlink()
			}
		}
	}

	// 反链面板中显示块引用计数 Display reference counts in the backlink panel https://github.com/siyuan-note/siyuan/issues/13618
	fillBlockRefCount(renderNodes, refTree.Box)

	dom := renderVisibleBlockDOMByNodes(renderNodes, luteEngine)
	if node.Type == ast.NodeDocument && originalRefBlockIDs[node.ID] == "" {
		// 仅标记临时预览，前端通过文档标题事务编辑，不能作为正文段落写回。
		dom = strings.ReplaceAll(dom, `contenteditable="true"`, `contenteditable="false"`)
		dom = strings.Replace(dom, "<div ", `<div data-document-title="true" contenteditable="false" `, 1)
	}
	ret = &Backlink{ID: refID, DOM: dom, BlockPaths: blockPaths, Expand: expand, ReferenceBlockID: referenceBlockID, node: node}
	ret.Type = node.Type.String()
	if 0 < len(avTargets) {
		appendBacklinkAttributeViewTargets(ret, renderNodes, avTargets)
	}
	return
}

func backlinkBreadcrumb(node *ast.Node, accessible func(string) bool) []*BlockPath {
	paths := buildBlockBreadcrumb(node, nil, false)
	if accessible == nil {
		return paths
	}
	ret := paths[:0]
	for _, entry := range paths {
		if accessible(entry.ID) {
			ret = append(ret, entry)
		}
	}
	return ret
}

func getBacklinkRenderNodes(n *ast.Node, originalRefBlockIDs map[string]string) (ret []*ast.Node, expand bool) {
	if n.Type == ast.NodeDocument && originalRefBlockIDs[n.ID] == "" {
		paragraph, err := treenode.DocumentTitleParagraph(n)
		if err != nil {
			logging.LogErrorf("render backlink document title [%s] failed: %s", n.ID, err)
			return nil, false
		}
		paragraph.ID, paragraph.Box, paragraph.Path = n.ID, n.Box, n.Path
		paragraph.SetIALAttr("id", n.ID)
		paragraph.SetIALAttr("updated", n.IALAttr("updated"))
		return []*ast.Node{paragraph}, false
	}
	expand = true
	if ast.NodeListItem == n.Type {
		if nil == n.FirstChild {
			return
		}

		c := n.FirstChild
		if 3 == n.ListData.Typ {
			c = n.FirstChild.Next
		}

		if c != n.LastChild { // 存在子列表
			for ; nil != c; c = c.Next {
				if originalRefBlockIDs[n.ID] != c.ID {
					continue
				}

				for liFirstBlockSpan := c.FirstChild; nil != liFirstBlockSpan; liFirstBlockSpan = liFirstBlockSpan.Next {
					if treenode.IsBlockRef(liFirstBlockSpan) {
						continue
					}
					if "" != strings.TrimSpace(liFirstBlockSpan.Text()) {
						expand = false
						break
					}
				}
			}
		}

		ret = append(ret, n)
	} else if ast.NodeHeading == n.Type {
		c := n.FirstChild
		if nil == c {
			return
		}

		if "" == originalRefBlockIDs[n.ID] {
			for headingFirstSpan := c; nil != headingFirstSpan; headingFirstSpan = headingFirstSpan.Next {
				if treenode.IsBlockRef(headingFirstSpan) {
					continue
				}
				if "" != strings.TrimSpace(headingFirstSpan.Text()) {
					expand = false
					break
				}
			}
		}

		ret = append(ret, n)
		cc := treenode.HeadingChildren(n)
		ret = append(ret, cc...)
	} else {
		ret = append(ret, n)
	}
	return
}

func GetBacklink2(id, keyword, mentionKeyword string, sortMode, mentionSortMode int, containChildren bool) (boxID string, backlinks, backmentions []*Path, linkRefsCount, mentionsCount int) {
	return GetBacklink2WithFilter(id, keyword, mentionKeyword, sortMode, mentionSortMode, containChildren, nil)
}

func GetBacklink2WithFilter(id, keyword, mentionKeyword string, sortMode, mentionSortMode int, containChildren bool, sourceFilter *BacklinkSourceFilter) (boxID string, backlinks, backmentions []*Path, linkRefsCount, mentionsCount int) {
	return GetBacklink2InBoxWithFilter(id, keyword, mentionKeyword, sortMode, mentionSortMode, containChildren, "", sourceFilter)
}

// GetBacklink2InBox 与 GetBacklink2 一致，但按 boxID 路由到加密 db 或全局 db。
func GetBacklink2InBox(id, keyword, mentionKeyword string, sortMode, mentionSortMode int, containChildren bool, boxID string) (boxIDOut string, backlinks, backmentions []*Path, linkRefsCount, mentionsCount int) {
	return GetBacklink2InBoxWithFilter(id, keyword, mentionKeyword, sortMode, mentionSortMode, containChildren, boxID, nil)
}

func GetBacklink2InBoxWithFilter(id, keyword, mentionKeyword string, sortMode, mentionSortMode int, containChildren bool, boxID string, sourceFilter *BacklinkSourceFilter) (boxIDOut string, backlinks, backmentions []*Path, linkRefsCount, mentionsCount int) {
	return GetBacklink2InBoxWithOptions(id, keyword, mentionKeyword, sortMode, mentionSortMode, containChildren, boxID, sourceFilter, true, true)
}

// GetBacklink2InBoxWithOptions 按需查询反链文档分组与提及列表。
func GetBacklink2InBoxWithOptions(id, keyword, mentionKeyword string, sortMode, mentionSortMode int, containChildren bool, boxID string, sourceFilter *BacklinkSourceFilter, includeMentions, includeBacklinks bool, notifiers ...BackmentionNotifier) (boxIDOut string, backlinks, backmentions []*Path, linkRefsCount, mentionsCount int) {
	return getBacklink2InBox(id, keyword, mentionKeyword, sortMode, mentionSortMode, containChildren, boxID, sourceFilter, includeMentions, includeBacklinks, nil, notifiers...)
}

func GetBacklink2ForPublish(id, keyword, mentionKeyword string, sortMode, mentionSortMode int, containChildren bool, sourceFilter *BacklinkSourceFilter, includeMentions, includeBacklinks bool, accessible func(string) bool) (boxIDOut string, backlinks, backmentions []*Path, linkRefsCount, mentionsCount int) {
	return getBacklink2InBox(id, keyword, mentionKeyword, sortMode, mentionSortMode, containChildren, "", sourceFilter, includeMentions, includeBacklinks, accessible)
}

func getBacklink2InBox(id, keyword, mentionKeyword string, sortMode, mentionSortMode int, containChildren bool, boxID string, sourceFilter *BacklinkSourceFilter, includeMentions, includeBacklinks bool, accessible func(string) bool, notifiers ...BackmentionNotifier) (boxIDOut string, backlinks, backmentions []*Path, linkRefsCount, mentionsCount int) {
	keyword = strings.TrimSpace(keyword)
	var keywords []string
	if "" != keyword {
		keywords = strings.Split(keyword, " ")
	}
	mentionKeyword = strings.TrimSpace(mentionKeyword)
	backlinks, backmentions = []*Path{}, []*Path{}

	sqlBlock := backlinkDefinition(id, boxID, accessible != nil)
	if nil == sqlBlock {
		return
	}
	rootID := sqlBlock.RootID
	boxIDOut = sqlBlock.Box
	if !includeMentions && !includeBacklinks {
		return
	}

	refs := backlinkReferences(id, containChildren, boxID, accessible != nil, sourceFilter)
	refs = removeDuplicatedRefs(accessibleBacklinkRefs(refs, accessible))

	linkRefs, linkRefsCount, excludeBacklinkIDs, _ := buildLinkRefsInBox(rootID, refs, keywords, boxID, accessible)
	if includeBacklinks {
		backlinkRefs := linkRefs
		if sourceFilter != nil && sourceFilter.Database != nil {
			backlinkRefs, _, _, _ = buildLinkRefsInBox(rootID, refs, keywords, boxID, accessible, sourceFilter)
		}
		filteredLinkRefs := filterBacklinkSourcesInBox(backlinkRefs, rootID, boxID, sourceFilter)
		if nil != NormalizeBacklinkSourceFilter(sourceFilter) {
			linkRefsCount = len(filteredLinkRefs)
		}
		backlinks = backlinkListPaths(filteredLinkRefs, boxID)
	} else {
		linkRefsCount = 0
	}

	sort.Slice(backlinks, func(i, j int) bool {
		switch sortMode {
		case util.SortModeUpdatedDESC:
			return backlinks[i].Updated > backlinks[j].Updated
		case util.SortModeUpdatedASC:
			return backlinks[i].Updated < backlinks[j].Updated
		case util.SortModeCreatedDESC:
			return backlinks[i].Created > backlinks[j].Created
		case util.SortModeCreatedASC:
			return backlinks[i].Created < backlinks[j].Created
		case util.SortModeNameDESC:
			return util.PinYinCompare(backlinks[j].Name, backlinks[i].Name)
		case util.SortModeNameASC:
			return util.PinYinCompare(backlinks[i].Name, backlinks[j].Name)
		case util.SortModeAlphanumDESC:
			return util.NaturalCompare(backlinks[j].Name, backlinks[i].Name)
		case util.SortModeAlphanumASC:
			return util.NaturalCompare(backlinks[i].Name, backlinks[j].Name)
		case util.SortModeRefCountASC, util.SortModeRefCountDESC:
			left, right := backlinks[i], backlinks[j]
			if left.Count != right.Count {
				if sortMode == util.SortModeRefCountASC {
					return left.Count < right.Count
				}
				return left.Count > right.Count
			}
			// 名称等价时 PinYinCompare 双向均返回 true，沿用下方的文档 ID 顺序。
			if !util.PinYinCompare(left.Name, right.Name) {
				return false
			}
			if !util.PinYinCompare(right.Name, left.Name) {
				return true
			}
		}
		return backlinks[i].ID > backlinks[j].ID
	})

	if includeMentions && !IsTagBacklink(id) {
		mentionRefs, _ := buildTreeBackmentionInBox(sqlBlock, linkRefs, mentionKeyword, excludeBacklinkIDs, 12, boxID, accessible, notifiers...)
		backmentions = backlinkListPaths(mentionRefs, boxID)
	}

	sort.Slice(backmentions, func(i, j int) bool {
		switch mentionSortMode {
		case util.SortModeUpdatedDESC:
			return backmentions[i].Updated > backmentions[j].Updated
		case util.SortModeUpdatedASC:
			return backmentions[i].Updated < backmentions[j].Updated
		case util.SortModeCreatedDESC:
			return backmentions[i].Created > backmentions[j].Created
		case util.SortModeCreatedASC:
			return backmentions[i].Created < backmentions[j].Created
		case util.SortModeNameDESC:
			return util.PinYinCompare(backmentions[j].Name, backmentions[i].Name)
		case util.SortModeNameASC:
			return util.PinYinCompare(backmentions[i].Name, backmentions[j].Name)
		case util.SortModeAlphanumDESC:
			return util.NaturalCompare(backmentions[j].Name, backmentions[i].Name)
		case util.SortModeAlphanumASC:
			return util.NaturalCompare(backmentions[i].Name, backmentions[j].Name)
		}
		return backmentions[i].ID > backmentions[j].ID
	})

	for _, backmention := range backmentions {
		mentionsCount += backmention.Count
	}

	// 添加笔记本名称
	var boxIDs []string
	for _, l := range backlinks {
		boxIDs = append(boxIDs, l.Box)
	}
	for _, l := range backmentions {
		boxIDs = append(boxIDs, l.Box)
	}
	boxIDs = gulu.Str.RemoveDuplicatedElem(boxIDs)
	boxNames := Conf.BoxNames(boxIDs)
	for _, l := range backlinks {
		name := boxNames[l.Box]
		l.HPath = name + l.HPath
	}
	for _, l := range backmentions {
		name := boxNames[l.Box]
		l.HPath = name + l.HPath
	}
	return
}

// 反链和提及列表只需要文档元数据及命中数量，按笔记本读取索引，避免为每组加载和渲染整篇文档。
func backlinkListPaths(blocks []*Block, boxID string) (ret []*Path) {
	ret = []*Path{}
	counts := map[string]int{}
	var rootIDs []string
	for _, block := range blocks {
		if counts[block.RootID] == 0 {
			rootIDs = append(rootIDs, block.RootID)
		}
		counts[block.RootID]++
	}
	for start := 0; start < len(rootIDs); start += 512 {
		for _, root := range sql.GetBlocksInBox(rootIDs[start:min(start+512, len(rootIDs))], boxID) {
			if root == nil {
				continue
			}
			block := fromSQLBlock(root, "", 0)
			ret = append(ret, &Path{
				ID: block.ID, Box: block.Box, Name: root.Content, HPath: block.HPath,
				NodeType: block.Type, Type: "backlink", SubType: block.SubType,
				Count: counts[block.ID], Updated: block.IAL["updated"], Created: block.ID[:14],
			})
		}
	}
	sort.Slice(ret, func(i, j int) bool { return ret[i].ID > ret[j].ID })
	return
}

func buildLinkRefsInBox(defRootID string, refs []*sql.Ref, keywords []string, boxID string, accessible func(string) bool, filters ...*BacklinkSourceFilter) (ret []*Block, refsCount int, excludeBacklinkIDs *hashset.Set, originalRefBlockIDs map[string]string) {
	return buildLinkRefsInBoxWithDocumentGrouping(defRootID, refs, keywords, boxID, true, accessible, filters...)
}

func buildLinkRefsInBoxWithDocumentGrouping(defRootID string, refs []*sql.Ref, keywords []string, boxID string, groupDocuments bool, accessible func(string) bool, filters ...*BacklinkSourceFilter) (ret []*Block, refsCount int, excludeBacklinkIDs *hashset.Set, originalRefBlockIDs map[string]string) {
	// 数据库条件先约束实际引用来源，再合并父块，避免一个来源命中后放行同文档的其他引用。
	refs = filterBacklinkDatabaseRefs(refs, boxID, filters...)
	// 为了减少查询，组装好 IDs 后一次查出
	defSQLBlockIDs, refSQLBlockIDs := map[string]bool{}, map[string]bool{}
	var queryBlockIDs []string
	for _, ref := range refs {
		if IsTagBacklink(defRootID) {
			// 分组使用虚拟定义，排序和上下文仍使用引用原本的目标 ID。
			refSQLBlockIDs[ref.BlockID] = true
			queryBlockIDs = append(queryBlockIDs, ref.BlockID)
			continue
		}
		defSQLBlockIDs[ref.DefBlockID] = true
		refSQLBlockIDs[ref.BlockID] = true
		if !IsTagBacklink(ref.DefBlockID) {
			queryBlockIDs = append(queryBlockIDs, ref.DefBlockID)
		}
		queryBlockIDs = append(queryBlockIDs, ref.BlockID)
	}
	queryBlockIDs = gulu.Str.RemoveDuplicatedElem(queryBlockIDs)
	querySQLBlocks := sql.GetBlocksInBox(queryBlockIDs, boxID)
	defSQLBlocksCache := map[string]*sql.Block{}
	if IsTagBacklink(defRootID) {
		defSQLBlocksCache[defRootID] = backlinkDefinition(defRootID, "", false)
	}
	for _, defSQLBlock := range querySQLBlocks {
		if nil != defSQLBlock && defSQLBlockIDs[defSQLBlock.ID] {
			defSQLBlocksCache[defSQLBlock.ID] = defSQLBlock
		}
	}
	refSQLBlocksCache := map[string]*sql.Block{}
	for _, refSQLBlock := range querySQLBlocks {
		if nil != refSQLBlock && refSQLBlockIDs[refSQLBlock.ID] {
			refSQLBlocksCache[refSQLBlock.ID] = refSQLBlock
		}
	}

	var links []*Block
	excludeBacklinkIDs = hashset.New()
	for _, ref := range refs {
		defSQLBlock := defSQLBlocksCache[ref.DefBlockID]
		if IsTagBacklink(defRootID) {
			defSQLBlock = defSQLBlocksCache[defRootID]
		}
		if nil == defSQLBlock {
			continue
		}

		refSQLBlock := refSQLBlocksCache[ref.BlockID]
		if nil == refSQLBlock {
			continue
		}
		refBlock := fromSQLBlock(refSQLBlock, "", 12)
		if defRootID == refBlock.RootID { // 排除当前文档内引用提及
			excludeBacklinkIDs.Add(refBlock.RootID, refBlock.ID)
		}
		defBlock := fromSQLBlock(defSQLBlock, "", 12)
		if defBlock.RootID == defRootID { // 当前文档的定义块
			links = append(links, defBlock)
			if ref.DefBlockID == defBlock.ID || IsTagBacklink(defRootID) {
				defBlock.Refs = append(defBlock.Refs, refBlock)
			}
		}
	}

	for _, link := range links {
		for _, ref := range link.Refs {
			excludeBacklinkIDs.Add(ref.RootID, ref.ID)
		}
		refsCount += len(link.Refs)
	}

	var backlinkRefBlocks []*Block
	for _, link := range links {
		for _, ref := range link.Refs {
			backlinkRefBlocks = append(backlinkRefBlocks, ref)
		}
	}
	originalRefBlockIDs = map[string]string{}
	refBlocksByID := map[string]*Block{}
	for _, refBlock := range backlinkRefBlocks {
		refBlocksByID[refBlock.ID] = refBlock
	}
	coveredRefIDs := map[string]bool{}
	for _, mapping := range buildBacklinkParentMappingsWithAccess(backlinkRefBlocks, boxID, groupDocuments, accessible) {
		originalRefBlockIDs[mapping.parent.ID] = mapping.refBlock.ID
		mapping.parent.backlinkDocumentContext = mapping.parent.Type == "NodeDocument"
		for refID := range mapping.coveredRefIDs {
			coveredRefIDs[refID] = true
		}

		if !matchBacklinkParentMapping(mapping, refBlocksByID, keywords, boxID, accessible) {
			refsCount -= len(mapping.coveredRefIDs)
			continue
		}

		refsCount -= len(mapping.coveredRefIDs) - 1
		ret = append(ret, mapping.parent)
	}
	for _, link := range links {
		for _, ref := range link.Refs {
			if coveredRefIDs[ref.ID] {
				continue
			}

			if !matchBacklinkKeyword(ref, keywords, accessible == nil) {
				refsCount--
				continue
			}

			ref.DefID = link.ID
			ref.DefPath = link.Path
			ret = append(ret, ref)
		}
	}

	if 0 < len(keywords) {
		// 过滤场景处理标题下方块 Improve backlink filtering below the heading https://github.com/siyuan-note/siyuan/issues/14929
		headingRefChildren := map[string]*Block{}
		var headingIDs []string
		for _, link := range links {
			for _, ref := range link.Refs {
				if "NodeHeading" == ref.Type && !coveredRefIDs[ref.ID] {
					headingRefChildren[ref.ID] = ref
					headingIDs = append(headingIDs, ref.ID)
				}
			}
		}
		var headingChildren []*Block
		for _, headingID := range headingIDs {
			sqlChildren := sql.GetChildBlocksInBox(headingID, "", -1, boxID)
			children := fromSQLBlocks(&sqlChildren, "", 12)
			headingChildren = append(headingChildren, children...)
		}
		for _, child := range headingChildren {
			if nil == child || (accessible != nil && !accessible(child.ID)) {
				continue
			}

			if matchBacklinkKeyword(child, keywords, accessible == nil) {
				heading := headingRefChildren[child.ParentID]
				if nil != heading && !existBlock(heading, ret) {
					ret = append(ret, heading)
				}
			}
		}
	}
	return
}

func existBlock(block *Block, blocks []*Block) bool {
	for _, b := range blocks {
		if block.ID == b.ID {
			return true
		}
	}
	return false
}

func matchBacklinkKeyword(block *Block, keywords []string, includeMemos bool) bool {
	if 1 > len(keywords) {
		return true
	}

	title := documentTitleText(block.Box, block.RootID)
	for _, k := range keywords {
		k = strings.ToLower(k)
		if strings.Contains(strings.ToLower(block.Content), k) ||
			strings.Contains(strings.ToLower(title), k) ||
			strings.Contains(strings.ToLower(block.Name), k) ||
			strings.Contains(strings.ToLower(block.Alias), k) ||
			(includeMemos && strings.Contains(strings.ToLower(block.Memo), k)) ||
			strings.Contains(strings.ToLower(block.Tag), k) {
			return true
		}
	}
	return false
}

func filterBacklinkSourcesInBox(linkRefs []*Block, defRootID, boxID string, filter *BacklinkSourceFilter) (ret []*Block) {
	filter = NormalizeBacklinkSourceFilter(filter)
	if nil == filter {
		return linkRefs
	}
	dailyNoteRootIDs := backlinkDailyNoteRootIDsInBox(linkRefs, boxID, BacklinkDailyNoteAll != filter.DailyNote)
	ret = filterBacklinkSources(linkRefs, defRootID, filter, dailyNoteRootIDs)
	if 0 < len(filter.ExcludedRefDefIDs) {
		ret = filterBacklinkRefDefs(ret, boxID, filter.ExcludedRefDefIDs)
	}
	return
}

func filterBacklinkSources(linkRefs []*Block, defRootID string, filter *BacklinkSourceFilter, dailyNoteRootIDs map[string]bool) (ret []*Block) {
	excludedNotebookIDs := map[string]bool{}
	for _, notebookID := range filter.ExcludedNotebookIDs {
		excludedNotebookIDs[notebookID] = true
	}
	for _, linkRef := range linkRefs {
		if nil == linkRef || excludedNotebookIDs[linkRef.Box] || filter.ExcludeSelf && defRootID == linkRef.RootID {
			continue
		}
		isDailyNote := dailyNoteRootIDs[linkRef.RootID]
		if BacklinkDailyNoteOnly == filter.DailyNote && !isDailyNote ||
			BacklinkDailyNoteExclude == filter.DailyNote && isDailyNote {
			continue
		}
		ret = append(ret, linkRef)
	}
	return
}

func backlinkDailyNoteRootIDsInBox(linkRefs []*Block, boxID string, load bool) (ret map[string]bool) {
	ret = map[string]bool{}
	if !load {
		return
	}

	var rootIDs []string
	rootIDSet := map[string]bool{}
	for _, linkRef := range linkRefs {
		if nil == linkRef || "" == linkRef.RootID || rootIDSet[linkRef.RootID] {
			continue
		}
		rootIDSet[linkRef.RootID] = true
		rootIDs = append(rootIDs, linkRef.RootID)
	}
	const batchSize = 512
	for start := 0; start < len(rootIDs); start += batchSize {
		end := min(start+batchSize, len(rootIDs))
		for _, sqlBlock := range sql.GetBlocksInBox(rootIDs[start:end], boxID) {
			block := fromSQLBlock(sqlBlock, "", 0)
			if isDailyNoteBlock(block) {
				ret[block.ID] = true
			}
		}
	}
	return
}

func isDailyNoteBlock(block *Block) bool {
	if nil == block {
		return false
	}
	for name := range block.IAL {
		if strings.HasPrefix(name, DailyNoteAttrPrefix) {
			return true
		}
	}
	return false
}

func removeDuplicatedRefs(refs []*sql.Ref) (ret []*sql.Ref) {
	// 同一个块中引用多个块后反链去重
	// De-duplication of backlinks after referencing multiple blocks in the same block https://github.com/siyuan-note/siyuan/issues/12147

	seen := make(map[string]bool, len(refs))
	for _, ref := range refs {
		if !seen[ref.BlockID] {
			seen[ref.BlockID] = true
			ret = append(ret, ref)
		}
	}
	return
}

func buildTreeBackmention(defSQLBlock *sql.Block, refBlocks []*Block, keyword string, excludeBacklinkIDs *hashset.Set, beforeLen int, accessible func(string) bool, notifiers ...BackmentionNotifier) (ret []*Block, mentionKeywords []string) {
	return buildTreeBackmentionInBox(defSQLBlock, refBlocks, keyword, excludeBacklinkIDs, beforeLen, "", accessible, notifiers...)
}

// buildTreeBackmentionInBox 与 buildTreeBackmention 一致，但按 boxID 路由到加密 db 或全局 db。
func buildTreeBackmentionInBox(defSQLBlock *sql.Block, refBlocks []*Block, keyword string, excludeBacklinkIDs *hashset.Set, beforeLen int, boxID string, accessible func(string) bool, notifiers ...BackmentionNotifier) (ret []*Block, mentionKeywords []string) {
	confSearchSnapshot := Conf.LoadSearch()

	ret = []*Block{}

	var names, aliases []string
	var fName, rootID string
	if "d" == defSQLBlock.Type {
		if confSearchSnapshot.BacklinkMentionName {
			names = sql.QueryBlockNamesByRootIDInBox(defSQLBlock.ID, boxID, accessible)
		}
		if confSearchSnapshot.BacklinkMentionAlias {
			aliases = sql.QueryBlockAliasesInBox(defSQLBlock.ID, boxID, accessible)
		}
		if confSearchSnapshot.BacklinkMentionDoc {
			fName = defSQLBlock.Content
		}
		rootID = defSQLBlock.ID
	} else {
		if confSearchSnapshot.BacklinkMentionName {
			if "" != defSQLBlock.Name {
				names = append(names, defSQLBlock.Name)
			}
		}
		if confSearchSnapshot.BacklinkMentionAlias {
			if "" != defSQLBlock.Alias {
				aliases = strings.Split(defSQLBlock.Alias, ",")
			}
		}
		root := treenode.GetBlockTreeInBox(defSQLBlock.RootID, boxID)
		if nil == root {
			return
		}
		rootID = root.ID
	}

	set := hashset.New()
	for _, name := range names {
		set.Add(name)
	}
	for _, alias := range aliases {
		set.Add(alias)
	}
	if "" != fName {
		set.Add(fName)
	}

	if confSearchSnapshot.BacklinkMentionAnchor {
		for _, refBlock := range refBlocks {
			refs := sql.QueryRefsByDefIDRefIDInBox(refBlock.DefID, refBlock.ID, boxID)
			for _, anchor := range backmentionAnchorKeywords(refs, accessible) {
				set.Add(anchor)
			}
		}
	}

	for _, v := range set.Values() {
		mentionKeywords = append(mentionKeywords, v.(string))
	}
	mentionKeywords = excludeKeywords(mentionKeywords, Conf.Editor.Load().BacklinkMentionExclude)
	mentionKeywords = prepareMarkKeywords(mentionKeywords)
	mentionKeywords, ret = searchBackmentionWithMemoPolicy(mentionKeywords, keyword, excludeBacklinkIDs, rootID, beforeLen, boxID, accessible == nil, notifiers...)
	if accessible != nil {
		filtered := ret[:0]
		for _, mention := range ret {
			if accessible(mention.ID) {
				filtered = append(filtered, mention)
			}
		}
		ret = filtered
	}
	return
}

// backmentionAnchorKeywords 收集引用块上的锚文本；accessible 不为空时只保留可访问来源的锚文本。
func backmentionAnchorKeywords(refs []*sql.Ref, accessible func(string) bool) (ret []string) {
	for _, ref := range refs {
		if nil == ref {
			continue
		}
		if nil != accessible && !accessible(ref.BlockID) {
			continue
		}
		ret = append(ret, ref.Content)
	}
	return
}

func searchBackmention(mentionKeywords []string, keyword string, excludeBacklinkIDs *hashset.Set, rootID string, beforeLen int, notifiers ...BackmentionNotifier) (retMentionKeywords []string, ret []*Block) {
	return searchBackmentionInBox(mentionKeywords, keyword, excludeBacklinkIDs, rootID, beforeLen, "", notifiers...)
}

func quoteFTSPhrase(phrase string) string {
	return "\"" + strings.ReplaceAll(phrase, "\"", "\"\"") + "\""
}

func buildBackmentionQuery(matchExpression, rootID, beforeID string, limit int) (query string, args []any) {
	query = "SELECT id, parent_id, root_id, hash, box, path, hpath, name, alias, memo, tag, content, fcontent, markdown, length, type, subtype, ial, sort, created, updated" +
		" FROM blocks_fts WHERE blocks_fts MATCH ? AND root_id != ?" +
		" AND type IN ('d', 'h', 'p', 't')"
	args = []any{matchExpression, rootID}
	if "" != beforeID {
		query += " AND id < ?"
		args = append(args, beforeID)
	}
	query += " ORDER BY id DESC LIMIT ?"
	args = append(args, limit)
	return
}

// searchBackmentionInBox 与 searchBackmention 一致，但按 boxID 路由到加密 db 或全局 db。
func searchBackmentionInBox(mentionKeywords []string, keyword string, excludeBacklinkIDs *hashset.Set, rootID string, beforeLen int, boxID string, notifiers ...BackmentionNotifier) (retMentionKeywords []string, ret []*Block) {
	return searchBackmentionWithMemoPolicy(mentionKeywords, keyword, excludeBacklinkIDs, rootID, beforeLen, boxID, true, notifiers...)
}

func searchBackmentionWithMemoPolicy(mentionKeywords []string, keyword string, excludeBacklinkIDs *hashset.Set, rootID string, beforeLen int, boxID string, includeMemos bool, notifiers ...BackmentionNotifier) (retMentionKeywords []string, ret []*Block) {
	confSearchSnapshot := Conf.LoadSearch()

	ret = []*Block{}
	if 1 > len(mentionKeywords) {
		return
	}

	if !includeMemos {
		publicSettings := *confSearchSnapshot
		publicSettings.Memo, publicSettings.IAL = false, false
		confSearchSnapshot = &publicSettings
	}
	buf := bytes.Buffer{}
	buf.WriteString(ftsColumnFilter(searchColumns(confSearchSnapshot)))
	buf.WriteString(":(")
	if !includeMemos {
		// 列限制同时覆盖提及短语和用户输入的筛选词。
		buf.WriteByte('(')
	}
	for i, mentionKeyword := range mentionKeywords {
		if confSearchSnapshot.BacklinkMentionKeywordsLimit < i {
			if notify := backmentionNotifier(notifiers); notify != nil {
				notify(fmt.Sprintf(Conf.Language(38), len(mentionKeywords)), 5000)
			}
			buf.WriteString(quoteFTSPhrase(mentionKeyword))
			break
		}

		buf.WriteString(quoteFTSPhrase(mentionKeyword))
		if i < len(mentionKeywords)-1 {
			buf.WriteString(" OR ")
		}
	}
	buf.WriteString(")")
	if "" != keyword {
		buf.WriteString(" AND (")
		buf.WriteString(quoteFTSPhrase(keyword))
		buf.WriteString(")")
	}
	if !includeMemos {
		buf.WriteString(")")
	}
	terms := mentionKeywords
	if "" != keyword {
		terms = append(terms, keyword)
	}
	luteEngine := util.NewLute()
	markStart, markEnd := search.GetMarkSpanStart(search.MarkDataType), search.GetMarkSpanEnd()
	limit := confSearchSnapshot.Limit
	beforeID := ""
	// 按块 ID 分批补取候选，正文校验和反链排除后的有效提及才占用结果额度。
	for len(ret) < limit {
		query, args := buildBackmentionQuery(buf.String(), rootID, beforeID, limit)
		sqlBlocks := sql.SelectBlocksRawStmtArgsInBox(query, args, limit, boxID)
		if len(sqlBlocks) == 0 {
			break
		}
		beforeID = sqlBlocks[len(sqlBlocks)-1].ID
		blocks := fromSQLBlocks(&sqlBlocks, strings.Join(terms, search.TermSep), beforeLen)
		for _, b := range blocks {
			if excludeBacklinkIDs.Contains(b.ID) {
				continue
			}
			markdown := b.Markdown
			var textRoot, documentRoot *ast.Node
			if b.IsDoc() {
				// 文档索引没有正文 Markdown；读取原始标题片段，避免把摘要中的代码或引用当作普通文字。
				tree, err := LoadTreeByBlockIDInExactBox(b.ID, b.Box)
				if err != nil || tree.Root.ID != b.ID {
					continue
				}
				documentRoot = tree.Root
				paragraph, err := treenode.DocumentTitleParagraph(documentRoot)
				if err != nil {
					continue
				}
				if documentRoot.DocumentTitle == nil {
					// 旧标题本来就是普通文字，不能重新解释其中的 Markdown 符号。
					textRoot = paragraph
				} else {
					markdown = treenode.ExportNodeStdMd(paragraph, luteEngine)
				}
			}
			if textRoot == nil {
				tree := parse.Parse("", gulu.Str.ToBytes(markdown), luteEngine.ParseOptions)
				if tree == nil {
					continue
				}
				textRoot = tree.Root
			}

			textBuf := &bytes.Buffer{}
			ast.Walk(textRoot, func(n *ast.Node, entering bool) ast.WalkStatus {
				if !entering || n.IsBlock() {
					return ast.WalkContinue
				}
				if ast.NodeText == n.Type /* NodeText 包含了标签命中的情况 */ || ast.NodeLinkText == n.Type {
					textBuf.Write(n.Tokens)
				}
				return ast.WalkContinue
			})

			text := textBuf.String()
			text = strings.TrimSpace(text)
			if "" == text && documentRoot == nil {
				continue
			}

			newText, matched := markReplaceSpanWithSplit(text, mentionKeywords, markStart, markEnd)
			if matched {
				ret = append(ret, b)

				k := getMarkedTextContents(newText, markStart, markEnd)
				retMentionKeywords = append(retMentionKeywords, k...)
			} else if documentRoot != nil {
				// 标题没有普通文字时仍可匹配文档命名、别名，并遵循搜索范围及大小写规则。
				var fields []string
				if confSearchSnapshot.Name {
					fields = append(fields, documentRoot.IALAttr("name"))
				}
				if confSearchSnapshot.Alias {
					fields = append(fields, documentRoot.IALAttr("alias"))
				}
				for _, field := range fields {
					if _, matched = markReplaceSpanWithSplit(field, mentionKeywords, markStart, markEnd); matched {
						ret = append(ret, b)
						break
					}
				}
			} else {
				// columnFilter 中的命名、别名和备注命中的情况
				// 反链提及搜索范围增加命名、别名和备注 https://github.com/siyuan-note/siyuan/issues/7639
				if gulu.Str.Contains(trimMarkTags(b.Name), mentionKeywords) ||
					gulu.Str.Contains(trimMarkTags(b.Alias), mentionKeywords) ||
					(includeMemos && gulu.Str.Contains(trimMarkTags(b.Memo), mentionKeywords)) {
					ret = append(ret, b)
				}
			}
			if len(ret) == limit {
				break
			}
		}
		if len(sqlBlocks) < limit {
			break
		}
	}
	retMentionKeywords = gulu.Str.RemoveDuplicatedElem(retMentionKeywords)
	for _, block := range ret {
		block.RefText = getContainStr(block.Content, retMentionKeywords)
	}
	return
}

func trimMarkTags(str string) string {
	return strings.TrimSuffix(strings.TrimPrefix(str, "<mark>"), "</mark>")
}

func getContainStr(str string, strs []string) string {
	str = strings.ToLower(str)
	for _, s := range strs {
		if strings.Contains(str, strings.ToLower(s)) {
			return s
		}
	}
	return ""
}

// buildFullLinks 构建正向和反向链接列表。
// forwardlinks：正向链接关系 refs
// backlinks：反向链接关系 defs
func buildFullLinks(condition string) (forwardlinks, backlinks []*Block) {
	forwardlinks, backlinks = []*Block{}, []*Block{}
	defs := buildDefsAndRefs(condition)
	backlinks = append(backlinks, defs...)
	for _, def := range defs {
		for _, ref := range def.Refs {
			forwardlinks = append(forwardlinks, ref)
		}
	}
	return
}

func buildDefsAndRefs(condition string) (defBlocks []*Block) {
	defBlockMap := map[string]*Block{}
	refBlockMap := map[string]*Block{}
	defRefs := sql.DefRefs(condition, Conf.Graph.Load().MaxBlocks)

	// 将 sql block 转为 block
	for _, row := range defRefs {
		for def, ref := range row {
			if nil == ref {
				continue
			}

			refBlock := refBlockMap[ref.ID]
			if nil == refBlock {
				refBlock = fromSQLBlock(ref, "", 0)
				refBlockMap[ref.ID] = refBlock
			}

			// ref 块自己也需要作为定义块，否则图上没有节点
			if defBlock := defBlockMap[ref.ID]; nil == defBlock {
				defBlockMap[ref.ID] = refBlock
			}

			if defBlock := defBlockMap[def.ID]; nil == defBlock {
				defBlock = fromSQLBlock(def, "", 0)
				defBlockMap[def.ID] = defBlock
			}
		}
	}

	// 组装 block.Defs 和 block.Refs 字段
	for _, row := range defRefs {
		for def, ref := range row {
			if nil == ref {
				defBlock := fromSQLBlock(def, "", 0)
				defBlockMap[def.ID] = defBlock
				continue
			}

			refBlock := refBlockMap[ref.ID]
			defBlock := defBlockMap[def.ID]
			if refBlock.ID == defBlock.ID { // 自引用
				continue
			}

			refBlock.Defs = append(refBlock.Defs, defBlock)
			defBlock.Refs = append(defBlock.Refs, refBlock)
		}
	}

	for _, def := range defBlockMap {
		defBlocks = append(defBlocks, def)
	}
	return
}
