// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"errors"
	"slices"
	"strings"
	"sync/atomic"
	"time"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/html"
	"github.com/88250/lute/parse"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

var errPreRefTarget = errors.New("invalid pre-reference target")
var errPreRefBusy = errors.New("pre-reference index is not ready")

func preRefKey(source string, target apicontract.PreBlockRefTarget) (treenode.PreRefKey, error) {
	if target.Notebook == "" {
		target.Notebook = source
	}
	value, other := target.Title, target.Date
	if target.Kind == "dailyNote" {
		value, other = other, value
	}
	key, ok := treenode.NewPreRefKey(target.Notebook, target.Kind, value)
	if !ok || other != "" || !ast.IsNodeIDPattern(source) || !IsSameCryptoBoundary(source, key.Box) {
		return key, errPreRefTarget
	}
	if err := checkDocumentPathNotebook(source); err != nil {
		return key, errPreRefBusy
	}
	if source != key.Box {
		if err := checkDocumentPathNotebook(key.Box); err != nil {
			return key, errPreRefBusy
		}
	}
	return key, nil
}

func preRefTargetIDs(key treenode.PreRefKey) ([]string, error) {
	if key.Kind == "document" {
		return treenode.ExactPreRefDocuments(key.Box, key.Target)
	}
	if key.Kind != "dailyNote" || treenode.DocumentMetadataState(key.Box) != "ready" {
		return nil, errPreRefBusy
	}
	date, err := time.ParseInLocation(time.DateOnly, key.Target, time.Local)
	if err != nil {
		return nil, err
	}
	stamp := date.Format("20060102")
	ids, err := sql.QueryDailyNoteRootIDsInBox(key.Box, DailyNoteAttrPrefix+stamp, stamp)
	if err != nil || len(ids) > 0 {
		return ids, err
	}
	// 没有日记属性时只预览配置的位置，不套用模板或创建路径。
	target, err := GetDocCreateTarget(key.Box, "dailyNote")
	if err != nil || target.Notebook != key.Box {
		return nil, errPreRefBusy
	}
	plan, err := PlanDocumentCreation(DocumentPlanRequest{Notebook: key.Box, Purpose: "dailyNote", ID: ast.NewNodeID(), Now: date, Reuse: true, SkipContentTemplateCheck: true, Target: target})
	if err != nil {
		return nil, err
	}
	if plan.ExistingID != "" {
		return []string{plan.ExistingID}, nil
	}
	return nil, nil
}

func preRefInfo(key treenode.PreRefKey) (*apicontract.PreBlockRefInfo, error) {
	ids, err := preRefTargetIDs(key)
	if err != nil {
		return nil, errPreRefBusy
	}
	ret := &apicontract.PreBlockRefInfo{Candidates: []apicontract.PreBlockRefCandidate{}, Sources: []apicontract.PreBlockRefSource{}}
	for _, id := range ids {
		p, err := getDocumentPath(key.Box, id)
		if err != nil {
			return nil, errPreRefBusy
		}
		ret.Candidates = append(ret.Candidates, apicontract.PreBlockRefCandidate{ID: id, Title: p.Title.Text, Path: p.DisplayPath})
	}
	sources, err := sql.PreRefSources(key)
	if err != nil {
		return nil, errPreRefBusy
	}
	paths := map[string]string{}
	for _, s := range sources {
		if !IsSameCryptoBoundary(s.Box, key.Box) {
			continue
		}
		if _, found := paths[s.RootID]; !found {
			p, err := getDocumentPath(s.Box, s.RootID)
			if err != nil {
				continue
			}
			paths[s.RootID] = p.DisplayPath
		}
		ret.Sources = append(ret.Sources, apicontract.PreBlockRefSource{ID: s.BlockID, RootID: s.RootID, Notebook: s.Box, Path: paths[s.RootID], Anchor: html.UnescapeHTMLStr(s.Content)})
	}
	return ret, nil
}

func GetPreBlockRef(request apicontract.GetPreBlockRefRequest) (*apicontract.PreBlockRefInfo, error) {
	if !syncLock.TryLock() {
		return nil, errPreRefBusy
	}
	defer syncLock.Unlock()
	if !databaseIndexDataLock.TryLock() {
		return nil, errPreRefBusy
	}
	defer databaseIndexDataLock.Unlock()
	key, err := preRefKey(request.Notebook, request.Target)
	if err != nil {
		return nil, err
	}
	return preRefInfo(key)
}

// 仅替换标记中的完整类型名，保留其他行内格式。跨界降级时清除所有定位信息。
func replacePreRef(n *ast.Node, id, title string) {
	types := strings.Fields(n.TextMarkType)
	types = slices.DeleteFunc(types, func(t string) bool { return t == treenode.PreBlockRef || t == "block-ref" })
	n.TextMarkPreBlockRefBox, n.TextMarkPreBlockRefKind, n.TextMarkPreBlockRefTarget = "", "", ""
	n.TextMarkBlockRefID = id
	if id != "" {
		types = append(types, "block-ref")
		if n.TextMarkBlockRefSubtype == "d" {
			n.TextMarkTextContent = html.EscapeHTMLStr(title)
		}
	} else {
		n.TextMarkBlockRefSubtype = ""
		if len(types) == 0 {
			types = append(types, "text")
		}
	}
	n.TextMarkType = strings.Join(types, " ")
}

func preRefMark(key treenode.PreRefKey, anchor string) *ast.Node {
	n := &ast.Node{Type: ast.NodeTextMark, TextMarkType: treenode.PreBlockRef, TextMarkPreBlockRefBox: key.Box, TextMarkPreBlockRefTarget: key.Target, TextMarkBlockRefSubtype: "d"}
	if key.Kind == "dailyNote" {
		n.TextMarkPreBlockRefKind = key.Kind
	}
	if anchor == "" {
		anchor = key.Target
	} else {
		n.TextMarkBlockRefSubtype = "s"
	}
	n.TextMarkTextContent = html.EscapeHTMLStr(anchor)
	return n
}

func convertPreRefMarks(tree *parse.Tree, key treenode.PreRefKey, id, title string, selected map[string]bool) (count int) {
	if id == "" || tree.ID == id {
		return 0
	}
	ast.Walk(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
		if !entering || !treenode.IsPreBlockRef(n) {
			return ast.WalkContinue
		}
		if k, ok := treenode.PreRefKeyOf(n); ok && k == key {
			block := treenode.ParentBlock(n)
			if block != nil && (selected == nil || selected[block.ID]) {
				replacePreRef(n, id, title)
				treenode.RefreshUpdated(block)
				count++
			}
		}
		return ast.WalkContinue
	})
	return
}

// 每篇文档只保存一次。比较认证源快照，避免用索引生成时的旧内容覆盖并发编辑。
func savePreRefSource(tree *parse.Tree, original []byte, key treenode.PreRefKey, targetID string, manual bool) error {
	if util.ReadOnly || util.IsExiting.Load() || !IsSameCryptoBoundary(tree.Box, key.Box) {
		return errPreRefBusy
	}
	if err := saveDocumentConversionHistory([]*parse.Tree{tree}); err != nil {
		return err
	}
	size, err := filesys.WriteTreeIfUnchangedWithPreflight(tree, original, func() error {
		if !IsSameCryptoBoundary(tree.Box, key.Box) || treenode.GetBlockTreeInExactBox(tree.ID, tree.Box) == nil {
			return errPreRefBusy
		}
		if targetID != "" {
			if treenode.GetBlockTreeInExactBox(targetID, key.Box) == nil {
				return errPreRefBusy
			}
			ids, err := preRefTargetIDs(key)
			if err != nil || !slices.Contains(ids, targetID) || !manual && len(ids) != 1 {
				return errPreRefBusy
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	treenode.UpsertBlockTree(tree)
	sql.UpsertTreeQueue(tree)
	refreshDocInfoWithSize(tree, size)
	IncSync()
	util.PushReloadProtyle(tree.ID)
	return nil
}

func resolvePreRefSources(key treenode.PreRefKey, target apicontract.PreBlockRefCandidate, selected map[string]bool, manual bool, result *apicontract.PreBlockRefResult) error {
	rows, err := sql.PreRefSources(key)
	if err != nil {
		return errPreRefBusy
	}
	for len(rows) > 0 {
		source := rows[0]
		var expected int
		for len(rows) > 0 && rows[0].RootID == source.RootID && rows[0].Box == source.Box {
			if selected == nil || selected[rows[0].BlockID] {
				expected++
			}
			rows = rows[1:]
		}
		if expected == 0 || source.RootID == target.ID || !IsSameCryptoBoundary(source.Box, key.Box) {
			continue
		}
		bt := treenode.GetBlockTreeInExactBox(source.RootID, source.Box)
		if bt == nil || bt.RootID != source.RootID || treenode.DocumentMetadataState(source.Box) != "ready" {
			result.Failed += expected
			continue
		}
		tree, original, readErr := filesys.LoadTreeSnapshot(source.Box, bt.Path, util.NewLute())
		if readErr != nil || tree.ID != source.RootID {
			result.Failed += expected
			continue
		}
		count := convertPreRefMarks(tree, key, target.ID, target.Title, selected)
		if count == 0 {
			continue
		}
		if err = savePreRefSource(tree, original, key, target.ID, manual); err != nil {
			result.Failed += count
			continue
		}
		result.Converted += count
	}
	return nil
}

// 与同步、批量导入和重建索引互斥；编辑事务先入队的内容必须先落盘。
func withPreRefWrite(action func() error) error {
	if util.ReadOnly || util.IsExiting.Load() || !syncLock.TryLock() {
		return errPreRefBusy
	}
	defer syncLock.Unlock()
	if !databaseIndexDataLock.TryLock() {
		return errPreRefBusy
	}
	defer databaseIndexDataLock.Unlock()
	return WithTransactionHistory(func(_ func(*Transaction) error) error {
		sql.FlushQueue()
		if !sql.IndexQueueIdle() {
			return errPreRefBusy
		}
		return action()
	})
}

func InsertPreBlockRef(request apicontract.InsertPreBlockRefRequest) (result *apicontract.PreBlockRefResult, err error) {
	err = withPreRefWrite(func() error {
		key, err := preRefKey(request.Notebook, request.Target)
		if err != nil {
			return err
		}
		bt := treenode.GetBlockTreeInExactBox(request.ID, request.Notebook)
		if bt == nil {
			return ErrBlockNotFound
		}
		info, err := preRefInfo(key)
		if err != nil {
			return err
		}
		tree, original, err := filesys.LoadTreeSnapshot(bt.BoxID, bt.Path, util.NewLute())
		if err != nil || tree.ID != bt.RootID {
			return ErrBlockNotFound
		}
		block := treenode.GetNodeInTree(tree, request.ID)
		if block == nil || block.Type != ast.NodeParagraph && block.Type != ast.NodeHeading {
			return errPreRefTarget
		}
		n := preRefMark(key, request.Anchor)
		result = &apicontract.PreBlockRefResult{Type: treenode.PreBlockRef, Info: info}
		if len(info.Candidates) == 1 && info.Candidates[0].ID != tree.ID {
			target := info.Candidates[0]
			replacePreRef(n, target.ID, target.Title)
			result.Type, result.ID = "block-ref", target.ID
		}
		block.AppendChild(n)
		treenode.RefreshUpdated(block)
		if err = savePreRefSource(tree, original, key, result.ID, false); err != nil {
			return err
		}
		if len(info.Candidates) == 1 {
			// 追加已成功，不能因其他来源暂时无法写入而引导调用方再次追加。
			if err = resolvePreRefSources(key, info.Candidates[0], nil, false, result); err != nil {
				result.Failed = len(info.Sources)
			}
		}
		return nil
	})
	return
}

func ResolvePreBlockRef(request apicontract.ResolvePreBlockRefRequest) (result *apicontract.PreBlockRefResult, err error) {
	if request.All == (len(request.BlockIDs) > 0) {
		return nil, errPreRefTarget
	}
	err = withPreRefWrite(func() error {
		key, err := preRefKey(request.Notebook, request.Target)
		if err != nil {
			return err
		}
		info, err := preRefInfo(key)
		if err != nil {
			return err
		}
		var selected map[string]bool
		if !request.All {
			selected = map[string]bool{}
			for _, id := range request.BlockIDs {
				if !ast.IsNodeIDPattern(id) {
					return errPreRefTarget
				}
				selected[id] = true
			}
		}
		for _, c := range info.Candidates {
			if c.ID == request.ID {
				result = &apicontract.PreBlockRefResult{Type: "block-ref", ID: c.ID, Info: info}
				return resolvePreRefSources(key, c, selected, true, result)
			}
		}
		return errPreRefTarget
	})
	return
}

// 只保存失效信号。挂载、重建或中途失败后，即使没有新的索引事务也会定期重新检查。
var preRefIndexChanged atomic.Bool
var preRefLastScan atomic.Int64

// 复用引用刷新任务。未转换的源文件本身即为可恢复的待办，不向全局队列写入加密内容。
func flushPreBlockRefs() {
	if !util.IsBooted() || util.IsExiting.Load() || util.ReadOnly || txQueueSize() > 0 || isFlushing.Load() || !sql.IndexQueueIdle() {
		return
	}
	if !preRefIndexChanged.Swap(false) && time.Now().Unix()-preRefLastScan.Load() < 60 {
		return
	}
	preRefLastScan.Store(time.Now().Unix())
	flushPreRefScope("")
	for _, scope := range treenode.GetOpenedEncryptedBoxIDs() {
		func() {
			if AcquireEncryptedBoxOperation(scope) != nil {
				return
			}
			defer ReleaseEncryptedBoxOperation(scope)
			flushPreRefScope(scope)
		}()
	}
}

func flushPreRefScope(scope string) {
	keys, err := sql.PreRefGroups(scope)
	if err != nil || len(keys) == 0 {
		return
	}
	for _, key := range keys {
		if util.IsExiting.Load() || txQueueSize() > 0 || isFlushing.Load() {
			preRefIndexChanged.Store(true)
			return
		}
		if scope != "" && key.Box != scope || scope == "" && IsEncryptedBox(key.Box) {
			continue
		}
		if treenode.DocumentMetadataState(key.Box) != "ready" {
			continue
		}
		ids, err := preRefTargetIDs(key)
		if err != nil || len(ids) != 1 {
			continue
		}
		if err = withPreRefWrite(func() error {
			if scope == "" && IsEncryptedBox(key.Box) || Conf.Box(key.Box) == nil || treenode.DocumentMetadataState(key.Box) != "ready" {
				return errPreRefBusy
			}
			current, err := preRefTargetIDs(key)
			if err != nil || len(current) != 1 || current[0] != ids[0] {
				return errPreRefBusy
			}
			meta, err := treenode.GetDocumentMetadata(key.Box, ids[0])
			if err != nil {
				return err
			}
			return resolvePreRefSources(key, apicontract.PreBlockRefCandidate{ID: meta.ID, Title: meta.Title.Text}, nil, false, &apicontract.PreBlockRefResult{})
		}); err != nil {
			continue
		}
	}
}
