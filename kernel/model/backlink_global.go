// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

const GlobalBacklinkPageSize = 50
const globalBacklinkSnapshotLimit = 16
const globalBacklinkSnapshotTTL = 5 * time.Minute

type GlobalBacklinkQuery struct {
	ID, Notebook, Keyword string
	Sort                  int
	ContainChildren       bool
	ForPublish            bool
	SourceFilter          *BacklinkSourceFilter
}

type GlobalBacklinkItem struct {
	ID, RootID, Box, HPath, Anchor string
	order                          int
	content                        string
}

// 快照只保存排序所需的轻量元数据，不保存正文；锁定笔记本时立即清除。
type globalBacklinkLocation struct{ ID, RootID, Box, Anchor string }
type globalBacklinkSnapshot struct {
	key     string
	box     string
	created time.Time
	items   []globalBacklinkLocation
	bytes   int
}

var globalBacklinkSnapshots = struct {
	sync.Mutex
	values map[string]*globalBacklinkSnapshot
}{values: map[string]*globalBacklinkSnapshot{}}

func ClearGlobalBacklinkSnapshots(boxID string) {
	globalBacklinkSnapshots.Lock()
	defer globalBacklinkSnapshots.Unlock()
	for token, snapshot := range globalBacklinkSnapshots.values {
		if snapshot.box == boxID {
			delete(globalBacklinkSnapshots.values, token)
			continue
		}
		for _, item := range snapshot.items {
			if item.Box == boxID {
				delete(globalBacklinkSnapshots.values, token)
				break
			}
		}
	}
}

func globalBacklinkQueryKey(query GlobalBacklinkQuery) string {
	query.Keyword = strings.TrimSpace(query.Keyword)
	query.SourceFilter = NormalizeBacklinkSourceFilter(query.SourceFilter)
	data, _ := json.Marshal(query)
	return util.DataDir + ":" + string(data)
}

func globalBacklinkSnapshotGet(query GlobalBacklinkQuery, token string, accessible func(string) bool) *globalBacklinkSnapshot {
	globalBacklinkSnapshots.Lock()
	snapshot := globalBacklinkSnapshots.values[token]
	if snapshot != nil && time.Since(snapshot.created) > globalBacklinkSnapshotTTL {
		delete(globalBacklinkSnapshots.values, token)
		snapshot = nil
	}
	globalBacklinkSnapshots.Unlock()
	if snapshot == nil || snapshot.key != globalBacklinkQueryKey(query) {
		return nil
	}
	checked := map[string]bool{}
	for _, item := range snapshot.items {
		if accessible != nil && !accessible(item.ID) {
			return nil
		}
		if !checked[item.RootID] {
			if (accessible != nil && !accessible(item.RootID)) || treenode.GetBlockTreeInBox(item.RootID, query.Notebook) == nil {
				return nil
			}
			checked[item.RootID] = true
		}
	}
	return snapshot
}

func globalBacklinkSnapshotPut(query GlobalBacklinkQuery, items []*GlobalBacklinkItem) (string, *globalBacklinkSnapshot, error) {
	var random [24]byte
	if _, err := rand.Read(random[:]); err != nil {
		panic(err)
	}
	token := hex.EncodeToString(random[:])
	snapshot := &globalBacklinkSnapshot{key: globalBacklinkQueryKey(query), box: query.Notebook, created: time.Now()}
	for _, item := range items {
		snapshot.bytes += len(item.ID) + len(item.RootID) + len(item.Box) + len(item.Anchor) + 128
		if snapshot.bytes > 64<<20 {
			return "", nil, fmt.Errorf("backlink snapshot exceeds memory limit")
		}
		snapshot.items = append(snapshot.items, globalBacklinkLocation{item.ID, item.RootID, item.Box, item.Anchor})
	}
	globalBacklinkSnapshots.Lock()
	defer globalBacklinkSnapshots.Unlock()
	for key, value := range globalBacklinkSnapshots.values {
		if time.Since(value.created) > globalBacklinkSnapshotTTL {
			delete(globalBacklinkSnapshots.values, key)
		}
	}
	for {
		bytes := snapshot.bytes
		for _, value := range globalBacklinkSnapshots.values {
			bytes += value.bytes
		}
		if len(globalBacklinkSnapshots.values) < globalBacklinkSnapshotLimit && bytes <= 64<<20 {
			break
		}
		oldest := ""
		for key, value := range globalBacklinkSnapshots.values {
			if oldest == "" || value.created.Before(globalBacklinkSnapshots.values[oldest].created) {
				oldest = key
			}
		}
		delete(globalBacklinkSnapshots.values, oldest)
	}
	globalBacklinkSnapshots.values[token] = snapshot
	return token, snapshot, nil
}

// 同一引用块只产生一个条目，按源顺序选择首个命中的行内引用（含文档标题）。
func globalBacklinkAnchor(node *ast.Node, targets map[string]bool) string {
	text := ""
	treenode.WalkWithInlineTitles(node, func(n *ast.Node, entering bool) ast.WalkStatus {
		if !entering {
			return ast.WalkContinue
		}
		if n != node && n.IsBlock() {
			return ast.WalkSkipChildren
		}
		if anchor, ok := matchedBacklinkAnchor(n, targets); ok {
			text = strings.TrimSpace(anchor)
			return ast.WalkStop
		}
		return ast.WalkContinue
	})
	return text
}

func collectGlobalBacklinks(query GlobalBacklinkQuery, accessible func(string) bool) ([]*GlobalBacklinkItem, error) {
	definition := backlinkDefinition(query.ID, query.Notebook, query.ForPublish)
	if definition == nil {
		return []*GlobalBacklinkItem{}, nil
	}
	refs := backlinkReferences(query.ID, query.ContainChildren, query.Notebook, query.ForPublish, query.SourceFilter)
	if query.ForPublish {
		refs = accessibleBacklinkRefs(refs, accessible)
	}
	targets := map[string]map[string]bool{}
	var ids []string
	for _, ref := range refs {
		if targets[ref.BlockID] == nil {
			targets[ref.BlockID] = map[string]bool{}
			ids = append(ids, ref.BlockID)
		}
		targets[ref.BlockID][backlinkAnchorTarget(ref)] = true
	}
	var blocks []*Block
	contents := map[string]string{}
	for start := 0; start < len(ids); start += 512 {
		for _, block := range sql.GetBlocksInBox(ids[start:min(start+512, len(ids))], query.Notebook) {
			if block != nil && (accessible == nil || accessible(block.RootID)) {
				value := fromSQLBlock(block, "", 0)
				if matchBacklinkKeyword(value, strings.Fields(query.Keyword), !query.ForPublish) {
					blocks = append(blocks, value)
					contents[block.ID] = strings.TrimSpace(block.Content)
				}
			}
		}
	}
	blocks = filterBacklinkDatabaseBlocks(blocks, query.Notebook, query.SourceFilter)
	blocks = filterBacklinkSourcesInBox(blocks, definition.RootID, query.Notebook, query.SourceFilter)
	byRoot := map[string]map[string]*Block{}
	for _, block := range blocks {
		if byRoot[block.RootID] == nil {
			byRoot[block.RootID] = map[string]*Block{}
		}
		byRoot[block.RootID][block.ID] = block
	}
	items := []*GlobalBacklinkItem{}
	for rootID, selected := range byRoot {
		tree, err := loadTreeByBlockIDInBox(rootID, query.Notebook)
		if err != nil {
			return nil, err
		}
		order := 0
		ast.Walk(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
			if !entering || !n.IsBlock() {
				return ast.WalkContinue
			}
			order++
			if block := selected[n.ID]; block != nil {
				items = append(items, &GlobalBacklinkItem{ID: n.ID, RootID: rootID, Box: block.Box, HPath: block.HPath, Anchor: globalBacklinkAnchor(n, targets[n.ID]), order: order, content: contents[n.ID]})
			}
			return ast.WalkContinue
		})
	}
	sort.Slice(items, func(i, j int) bool {
		a, b := items[i], items[j]
		if a.Anchor == "" && b.Anchor != "" {
			return false
		}
		if a.Anchor != "" && b.Anchor == "" {
			return true
		}
		less, greater := util.NaturalCompare(a.Anchor, b.Anchor), util.NaturalCompare(b.Anchor, a.Anchor)
		if less != greater {
			if query.Sort == 2 {
				return greater
			}
			return less
		}
		less, greater = util.NaturalCompare(a.content, b.content), util.NaturalCompare(b.content, a.content)
		if less != greater {
			if query.Sort == 2 {
				return greater
			}
			return less
		}
		if a.RootID != b.RootID {
			return a.RootID < b.RootID
		}
		if a.order != b.order {
			return a.order < b.order
		}
		return a.ID < b.ID
	})
	return items, nil
}

func GetGlobalBacklinks(query GlobalBacklinkQuery, token string, offset int, anchorID string, accessible func(string) bool) (snapshotID string, items []*GlobalBacklinkItem, total, start int, expired bool, err error) {
	items = []*GlobalBacklinkItem{}
	var snapshot *globalBacklinkSnapshot
	var initial []*GlobalBacklinkItem
	if token == "" {
		initial, err = collectGlobalBacklinks(query, accessible)
		if err != nil {
			return
		}
		token, snapshot, err = globalBacklinkSnapshotPut(query, initial)
		if err != nil {
			return
		}
	} else {
		snapshot = globalBacklinkSnapshotGet(query, token, accessible)
		if snapshot == nil {
			expired = true
			return
		}
	}
	if anchorID != "" {
		for i, item := range snapshot.items {
			if item.ID == anchorID {
				offset = i / GlobalBacklinkPageSize * GlobalBacklinkPageSize
				break
			}
		}
	}
	total = len(snapshot.items)
	start = min(max(offset, 0), max(total-1, 0)) / GlobalBacklinkPageSize * GlobalBacklinkPageSize
	end := min(start+GlobalBacklinkPageSize, total)
	snapshotID = token
	if initial != nil {
		items = initial[start:end]
		return
	}
	for _, location := range snapshot.items[start:end] {
		block := sql.GetBlockInBox(location.ID, query.Notebook)
		if block == nil || block.RootID != location.RootID || block.Box != location.Box {
			expired = true
			items = []*GlobalBacklinkItem{}
			return
		}
		items = append(items, &GlobalBacklinkItem{ID: location.ID, RootID: location.RootID, Box: location.Box, HPath: block.HPath, Anchor: location.Anchor})
	}
	return
}

func GetGlobalBacklinkContexts(query GlobalBacklinkQuery, token string, ids []string, accessible func(string) bool) (items []*Backlink, expired bool, err error) {
	items = []*Backlink{}
	snapshot := globalBacklinkSnapshotGet(query, token, accessible)
	if snapshot == nil {
		return items, true, nil
	}
	allowed := map[string]globalBacklinkLocation{}
	for _, item := range snapshot.items {
		allowed[item.ID] = item
	}
	trees := map[string]*parse.Tree{}
	avTargetsByRoot := map[string]map[string]*BacklinkAttributeViewTarget{}
	var avRefs []*sql.Ref
	avRefsLoaded := false
	luteEngine := util.NewLute()
	for _, id := range uniqueBacklinkStrings(ids) {
		location, ok := allowed[id]
		if !ok {
			return nil, false, fmt.Errorf("block is outside backlink snapshot")
		}
		block := sql.GetBlockInBox(id, query.Notebook)
		if block == nil || block.RootID != location.RootID || block.Box != location.Box {
			return items, true, nil
		}
		tree := trees[location.RootID]
		if tree == nil {
			tree, err = loadTreeByBlockIDInBox(location.RootID, query.Notebook)
			if err != nil {
				return nil, false, err
			}
			trees[location.RootID] = tree
		}
		node := treenode.GetNodeInTree(tree, id)
		if node == nil {
			return items, true, nil
		}
		// 每个引用仍以原块 ID 标识条目，传递型引用使用普通反链的父块上下文。
		renderID := id
		originalRefBlockIDs := map[string]string{}
		if node.Type == ast.NodeParagraph {
			for _, mapping := range buildBacklinkParentMappingsWithAccess([]*Block{fromSQLBlock(block, "", 0)}, query.Notebook, true, accessible) {
				if mapping.refBlock.ID == id {
					renderID = mapping.parent.ID
					originalRefBlockIDs[renderID] = id
					break
				}
			}
		}
		renderNode := treenode.GetNodeInTree(tree, renderID)
		if renderNode == nil {
			return items, true, nil
		}
		var avTargets map[string]*BacklinkAttributeViewTarget
		if globalBacklinkContextHasAttributeView(renderNode, originalRefBlockIDs) {
			var cached bool
			if avTargets, cached = avTargetsByRoot[location.RootID]; !cached {
				if !avRefsLoaded {
					avRefs = backlinkReferences(query.ID, query.ContainChildren, query.Notebook, query.ForPublish, query.SourceFilter)
					avRefs = accessibleBacklinkRefs(avRefs, accessible)
					avRefsLoaded = true
				}
				avTargets = backlinkAttributeViewTargets(tree, avRefs, accessible)
				avTargetsByRoot[location.RootID] = avTargets
			}
		}
		var reader func(string) bool
		if query.ForPublish {
			reader = accessible
		}
		item := buildBacklink(renderID, tree, originalRefBlockIDs, nil, false, luteEngine, avTargets, reader)
		if item == nil {
			return items, true, nil
		}
		item.ID = id
		item.BlockPaths = backlinkBreadcrumb(renderNode, reader)
		items = append(items, item)
	}
	return
}

func globalBacklinkContextHasAttributeView(node *ast.Node, originalRefBlockIDs map[string]string) bool {
	nodes, _ := getBacklinkRenderNodes(node, originalRefBlockIDs)
	for _, root := range nodes {
		hasAttributeView := false
		ast.Walk(root, func(n *ast.Node, entering bool) ast.WalkStatus {
			if entering && n.Type == ast.NodeAttributeView {
				hasAttributeView = true
				return ast.WalkStop
			}
			return ast.WalkContinue
		})
		if hasAttributeView {
			return true
		}
	}
	return false
}
