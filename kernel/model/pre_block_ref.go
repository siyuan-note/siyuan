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

// 只在展开来源时读取上下文。以锚文本为中心截取，避免把整段正文带入补全响应。
func preRefContext(text, anchor string) string {
	text = strings.Join(strings.Fields(text), " ")
	offset := strings.Index(text, anchor)
	runes := []rune(text)
	if len(runes) <= 100 {
		return text
	}
	start := 0
	if offset > 0 {
		start = max(0, len([]rune(text[:offset]))-36)
	}
	end := min(len(runes), start+100)
	excerpt := string(runes[start:end])
	if start > 0 {
		excerpt = "…" + excerpt
	}
	if end < len(runes) {
		excerpt += "…"
	}
	return excerpt
}

// 批量读取补全和移动端抽屉计数。传入的目标和建议都必须重新校验笔记本边界，不返回任何来源内容。
func preRefHints(source string, first treenode.PreRefKey, options *apicontract.PreBlockRefHints) (*apicontract.PreBlockRefInfo, error) {
	if len(options.Additional) > 127 {
		return nil, errPreRefTarget
	}
	ret := &apicontract.PreBlockRefInfo{Sources: []apicontract.PreBlockRefSource{}, Candidates: []apicontract.PreBlockRefCandidate{}}
	seen := map[treenode.PreRefKey]bool{}
	add := func(key treenode.PreRefKey, suggested bool) {
		if seen[key] {
			return
		}
		seen[key] = true
		ids, err := preRefTargetIDs(key)
		if err != nil {
			return
		}
		count, err := sql.PreRefCount(key)
		if err != nil || suggested && count == 0 {
			return
		}
		item := apicontract.PreBlockRefHint{Notebook: key.Box, Kind: key.Kind, Value: key.Target, Count: count, Matches: len(ids)}
		if len(ids) == 1 {
			item.UniqueID = ids[0]
		}
		ret.Hints = append(ret.Hints, item)
	}
	add(first, false)
	for _, target := range options.Additional {
		if key, err := preRefKey(source, target); err == nil {
			add(key, false)
		}
	}
	if options.Related && first.Kind == "document" {
		keys, err := sql.RelatedPreRefs(first)
		if err != nil {
			return nil, errPreRefBusy
		}
		limit := len(ret.Hints) + 6
		for _, key := range keys {
			if len(ret.Hints) >= limit {
				break
			}
			target := apicontract.PreBlockRefTarget{Notebook: key.Box, Title: key.Target}
			if checked, err := preRefKey(source, target); err == nil {
				add(checked, true)
			}
		}
	}
	return ret, nil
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
	sources, err := sql.PreRefSourcesWithContext(key)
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
		anchor := html.UnescapeHTMLStr(s.Content)
		ret.Sources = append(ret.Sources, apicontract.PreBlockRefSource{Tag: s.Tag, ID: s.BlockID, RootID: s.RootID, Notebook: s.Box, Path: paths[s.RootID], Anchor: anchor, Context: preRefContext(s.Context, anchor)})
	}
	return ret, nil
}

// 全局面板不枚举加密库。每个普通笔记本在本次查询中只检查一次，避免按行读取来源文档。
func ListPreBlockRefs() ([]apicontract.PreBlockRefGroup, error) {
	if !syncLock.TryLock() {
		return nil, errPreRefBusy
	}
	defer syncLock.Unlock()
	if !databaseIndexDataLock.TryLock() {
		return nil, errPreRefBusy
	}
	defer databaseIndexDataLock.Unlock()
	groups, err := sql.CountPreRefGroups()
	if err != nil {
		return nil, errPreRefBusy
	}
	allowed := map[string]bool{}
	visible := func(box string) bool {
		if ok, found := allowed[box]; found {
			return ok
		}
		allowed[box] = !IsEncryptedBox(box) && checkDocumentPathNotebook(box) == nil
		return allowed[box]
	}
	ret := make([]apicontract.PreBlockRefGroup, 0, len(groups))
	for key, sources := range groups {
		if !visible(key.Box) {
			continue
		}
		count := 0
		for box, n := range sources {
			if visible(box) {
				count += n
			}
		}
		if count > 0 {
			ret = append(ret, apicontract.PreBlockRefGroup{Notebook: key.Box, Kind: key.Kind, Value: key.Target, Count: count})
		}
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
	if request.Hints != nil {
		return preRefHints(request.Notebook, key, request.Hints)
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

func matchesPreRefKind(kind string, tag bool) bool {
	return kind == "" || kind == "tag" && tag || kind == "block" && !tag
}

func convertPreRefMarks(tree *parse.Tree, key treenode.PreRefKey, id, title string, selected map[string]bool, kind string) (count int) {
	if id == "" || tree.ID == id {
		return 0
	}
	treenode.WalkWithInlineTitles(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
		if !entering || !treenode.IsPreBlockRef(n) || !matchesPreRefKind(kind, n.IsTextMarkType("tag")) {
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

type preRefMatch int

const (
	preRefAutomatic preRefMatch = iota
	preRefSelectedDocument
	preRefSelectedBlock
)

// 每篇文档只保存一次。比较认证源快照，避免用索引生成时的旧内容覆盖并发编辑。
func savePreRefSource(tree *parse.Tree, original []byte, key treenode.PreRefKey, targetID string, match preRefMatch) error {
	if util.ReadOnly || util.IsExiting.Load() || !IsSameCryptoBoundary(tree.Box, key.Box) {
		return errPreRefBusy
	}
	if err := saveDocumentConversionHistory([]*parse.Tree{tree}); err != nil {
		return err
	}
	write := func(changed *parse.Tree) error {
		size, err := filesys.WriteTreeIfUnchangedWithPreflight(changed, original, func() error {
			if !IsSameCryptoBoundary(tree.Box, key.Box) || treenode.GetBlockTreeInExactBox(tree.ID, tree.Box) == nil {
				return errPreRefBusy
			}
			if targetID != "" {
				if treenode.GetBlockTreeInExactBox(targetID, key.Box) == nil {
					return errPreRefBusy
				}
				// 仅明确选取已有块时跳过同名检查，写入前仍须验证目标确实位于指定普通笔记本。
				if match == preRefSelectedBlock {
					if IsEncryptedBox(key.Box) || checkDocumentPathNotebook(key.Box) != nil {
						return errPreRefBusy
					}
					return nil
				}
				ids, err := preRefTargetIDs(key)
				if err != nil || !slices.Contains(ids, targetID) || match == preRefAutomatic && len(ids) != 1 {
					return errPreRefBusy
				}
			}
			return nil
		})
		if err != nil {
			return err
		}
		treenode.UpsertBlockTree(changed)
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
	util.PushReloadProtyle(tree.ID)
	return nil
}

func resolvePreRefSources(key, destination treenode.PreRefKey, target apicontract.PreBlockRefCandidate, selected map[string]bool, match preRefMatch, result *apicontract.PreBlockRefResult, kind string) error {
	rows, err := sql.PreRefSources(key)
	if err != nil {
		return errPreRefBusy
	}
	if match == preRefAutomatic && key.Kind == "document" && !IsEncryptedBox(key.Box) {
		for _, source := range rows {
			if !source.Tag {
				continue
			}
			box, id, ready := tagDestination(key.Target, key.Box)
			if !ready || box != key.Box || id != "" && id != target.ID {
				kind = "block"
			}
			break
		}
	}
	for len(rows) > 0 {
		source := rows[0]
		var expected int
		for len(rows) > 0 && rows[0].RootID == source.RootID && rows[0].Box == source.Box {
			if matchesPreRefKind(kind, rows[0].Tag) && (selected == nil || selected[rows[0].BlockID]) {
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
		count := convertPreRefMarks(tree, key, target.ID, target.Title, selected, kind)
		if count == 0 {
			continue
		}
		if err = savePreRefSource(tree, original, destination, target.ID, match); err != nil {
			result.Failed += count
			continue
		}
		result.Converted += count
	}
	// 批量提示可立即打开目标反链，先让新引用在反链索引中可见。
	if result.Converted > 1 || result.Converted > 0 && result.Failed > 0 {
		sql.FlushQueue()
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
		if err = savePreRefSource(tree, original, key, result.ID, preRefAutomatic); err != nil {
			return err
		}
		if len(info.Candidates) == 1 {
			// 追加已成功，不能因其他来源暂时无法写入而引导调用方再次追加。
			if err = resolvePreRefSources(key, key, info.Candidates[0], nil, preRefAutomatic, result, ""); err != nil {
				result.Failed = len(info.Sources)
			}
		}
		return nil
	})
	return
}

func ResolvePreBlockRef(request apicontract.ResolvePreBlockRefRequest) (result *apicontract.PreBlockRefResult, err error) {
	if request.All == (len(request.BlockIDs) > 0) ||
		request.ReferenceKind != "" && request.ReferenceKind != "block" && request.ReferenceKind != "tag" ||
		request.ReferenceKind == "tag" && !request.All && !request.ExistingBlock {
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
		if request.ExistingBlock {
			// 面板没有当前光标，确认只覆盖已列出的来源块。不得把并发新增的其他来源也改向。
			if request.All || IsEncryptedBox(key.Box) || !ast.IsNodeIDPattern(request.ID) || selected[request.ID] {
				return errPreRefTarget
			}
			destination := key
			if request.Destination != "" {
				destination.Box = request.Destination
			}
			if IsEncryptedBox(destination.Box) || checkDocumentPathNotebook(destination.Box) != nil {
				return errPreRefTarget
			}
			bt := treenode.GetBlockTreeInExactBox(request.ID, destination.Box)
			if bt == nil {
				return errPreRefTarget
			}
			tree, _, readErr := filesys.LoadTreeSnapshot(destination.Box, bt.Path, util.NewLute())
			if readErr != nil || tree.ID != bt.RootID {
				return errPreRefBusy
			}
			node := treenode.GetNodeInTree(tree, request.ID)
			if node == nil || !node.IsBlock() {
				return errPreRefTarget
			}
			candidate := apicontract.PreBlockRefCandidate{ID: request.ID, Title: getNodeRefText(node)}
			result = &apicontract.PreBlockRefResult{Type: "block-ref", ID: request.ID, Info: info}
			return resolvePreRefSources(key, destination, candidate, selected, preRefSelectedBlock, result, request.ReferenceKind)
		}
		// 仅显式整组改向时允许另一个普通笔记本。来源仍按原分组读取，写入前按新分组复核目标。
		destination := key
		candidates := info.Candidates
		if request.Destination != "" && request.Destination != key.Box {
			if !request.All || key.Kind != "document" || len(candidates) != 0 || IsEncryptedBox(key.Box) {
				return errPreRefTarget
			}
			target := request.Target
			target.Notebook = request.Destination
			destination, err = preRefKey(request.Notebook, target)
			if err != nil {
				return err
			}
			ids, lookupErr := preRefTargetIDs(destination)
			if lookupErr != nil {
				return errPreRefBusy
			}
			if !slices.Contains(ids, request.ID) {
				return errPreRefTarget
			}
			candidates = []apicontract.PreBlockRefCandidate{{ID: request.ID, Title: destination.Target}}
		}
		for _, c := range candidates {
			if c.ID == request.ID {
				result = &apicontract.PreBlockRefResult{Type: "block-ref", ID: c.ID, Info: info}
				return resolvePreRefSources(key, destination, c, selected, preRefSelectedDocument, result, request.ReferenceKind)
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
	retryDeletedTagRefs()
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
			result := &apicontract.PreBlockRefResult{ID: meta.ID}
			if err := resolvePreRefSources(key, key, apicontract.PreBlockRefCandidate{ID: meta.ID, Title: meta.Title.Text}, nil, preRefAutomatic, result, ""); err != nil {
				return err
			}
			// 仅广播目标标识和实际写入的处数，不把标题、路径或来源正文传给其他窗口。
			if result.Converted > 1 || result.Failed > 0 {
				util.BroadcastByType("main", "preRefConverted", 0, "", struct {
					Notebook  string `json:"notebook"`
					ID        string `json:"id"`
					Converted int    `json:"converted"`
					Failed    int    `json:"failed"`
				}{key.Box, meta.ID, result.Converted, result.Failed})
			}
			return nil
		}); err != nil {
			continue
		}
	}
}
