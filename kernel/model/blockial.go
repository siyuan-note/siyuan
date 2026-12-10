// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/88250/gulu"
	"github.com/88250/lute/ast"
	"github.com/88250/lute/editor"
	"github.com/88250/lute/html"
	"github.com/88250/lute/parse"
	"github.com/araddon/dateparse"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/cache"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func SetCloudReminder(id, content, timed string) (err error) {
	if !IsSubscriber() {
		if "ios" == util.Container {
			return errors.New(Conf.Language(122))
		}
		return errors.New(Conf.Language(29))
	}

	var timedMills int64
	if "0" != timed {
		t, e := dateparse.ParseIn(timed, time.Now().Location())
		if nil != e {
			return e
		}
		timedMills = t.UnixMilli()
	}

	content = strings.TrimSpace(content)
	err = SetCloudBlockReminder(id, content, timedMills)
	if err != nil {
		return
	}

	if "0" == timed {
		util.PushMsg(fmt.Sprintf(Conf.Language(109), content), 3000)
	} else {
		util.PushMsg(fmt.Sprintf(Conf.Language(101), time.UnixMilli(timedMills).Format("2006-01-02 15:04")), 5000)
	}

	IncSync()
	return
}

func SetBlockReminder(id, timed string) (err error) {
	if !IsSubscriber() {
		if "ios" == util.Container {
			return errors.New(Conf.Language(122))
		}
		return errors.New(Conf.Language(29))
	}

	var timedMills int64
	if "0" != timed {
		t, e := dateparse.ParseIn(timed, time.Now().Location())
		if nil != e {
			return e
		}
		timedMills = t.UnixMilli()
	}

	FlushTxQueue()

	attrs := sql.GetBlockAttrs(id)
	tree, err := LoadTreeByBlockID(id)
	if err != nil {
		return
	}

	node := treenode.GetNodeInTree(tree, id)
	if nil == node {
		return fmt.Errorf(Conf.Language(15), id)
	}

	if ast.NodeDocument != node.Type && node.IsContainerBlock() {
		node = treenode.FirstLeafBlock(node)
	}

	content := sql.NodeStaticContent(node, nil, false, false, false)
	content = gulu.Str.SubStr(content, 128)
	content = strings.ReplaceAll(content, editor.Zwsp, "")
	err = SetCloudBlockReminder(id, content, timedMills)
	if err != nil {
		return
	}

	attrName := reminderWechatAttr
	if "0" == timed {
		delete(attrs, attrName)
		old := node.IALAttr(attrName)
		oldTimedMills, e := dateparse.ParseIn(old, time.Now().Location())
		if nil == e {
			util.PushMsg(fmt.Sprintf(Conf.Language(109), oldTimedMills.Format("2006-01-02 15:04")), 3000)
		}
		node.RemoveIALAttr(attrName)
	} else {
		attrs[attrName] = timed
		node.SetIALAttr(attrName, timed)
		util.PushMsg(fmt.Sprintf(Conf.Language(101), time.UnixMilli(timedMills).Format("2006-01-02 15:04")), 5000)
	}
	if err = indexWriteTreeUpsertQueue(tree); err != nil {
		return
	}
	IncSync()
	cache.PutBlockIALInBox(id, tree.Box, attrs)
	return
}

func BatchSetBlockAttrs(blockAttrs []map[string]any) (err error) {
	if util.ReadOnly {
		return
	}

	FlushTxQueue()
	if handled, collectionErr := performCollectionAttributeOperations(blockAttrs, true); handled || collectionErr != nil {
		return collectionErr
	}
	return batchSetBlockAttrs(blockAttrs, indexWriteTreeUpsertQueue)
}

// Validate the entire batch before publishing changes, then publish only persisted documents.
func batchSetBlockAttrs(blockAttrs []map[string]any, writeTree func(*parse.Tree) error) (err error) {
	var blockIDs []string
	for _, blockAttr := range blockAttrs {
		blockIDs = append(blockIDs, blockAttr["id"].(string))
	}

	trees := filesys.LoadTrees(blockIDs)
	type attributeChange struct {
		oldAttrs map[string]string
		node     *ast.Node
	}
	changes := map[string][]attributeChange{}
	var orderedTrees []*parse.Tree
	seenTrees := map[string]bool{}
	boxIcons := map[string]string{}
	boxTitles := map[string]bool{}
	for _, blockAttr := range blockAttrs {
		id := blockAttr["id"].(string)
		tree := trees[id]
		if nil == tree {
			return fmt.Errorf(Conf.Language(15), id)
		}

		node := treenode.GetNodeInTree(tree, id)
		if nil == node {
			return fmt.Errorf(Conf.Language(15), id)
		}

		attrs := blockAttr["attrs"].(map[string]string)
		if IsBoxDoc(tree.Box, tree.ID) {
			attrs[DocHiddenAttr] = "true"
			if icon, ok := attrs["icon"]; ok {
				boxIcons[tree.Box] = filterBoxIcon(icon)
				attrs["icon"] = boxIcons[tree.Box]
			}
		}
		oldAttrs, e := setNodeAttrsWithTagDates(node, attrs, tree.Box)
		if nil != e {
			return e
		}
		if markBoxDocAttrTitle(node, tree.Box, attrs) {
			boxTitles[tree.Box] = true
		}

		if !seenTrees[tree.ID] {
			seenTrees[tree.ID] = true
			orderedTrees = append(orderedTrees, tree)
		}
		changes[tree.ID] = append(changes[tree.ID], attributeChange{oldAttrs: oldAttrs, node: node})
	}

	for i, tree := range orderedTrees {
		if err = writeTree(tree); err != nil {
			return fmt.Errorf("batch attribute write failed after saving %d of %d documents: %w", i, len(orderedTrees), err)
		}
		IncSync()
		for _, change := range changes[tree.ID] {
			newAttrs := parse.IAL2Map(change.node.KramdownIAL)
			cache.PutBlockIALInBox(change.node.ID, tree.Box, newAttrs)
			pushBlockAttrs(change.oldAttrs, change.node)
			if html.EscapeAttrVal(change.oldAttrs["tags"]) != change.node.IALAttr("tags") {
				ReloadTag()
			}
			if change.oldAttrs[DocSortModeAttr] != newAttrs[DocSortModeAttr] && ast.NodeDocument == change.node.Type {
				cache.RemoveDocIALInBox(tree.Path, tree.Box)
				cache.PutDocIALInBox(tree.Path, tree.Box, newAttrs)
			}
			pushDocSortModeChanged(change.oldAttrs, change.node, tree)
		}
		if icon, ok := boxIcons[tree.Box]; ok && IsBoxDoc(tree.Box, tree.ID) {
			box := &Box{ID: tree.Box}
			boxConf := box.GetConf()
			oldIcon := boxConf.Icon
			boxConf.Icon = icon
			if err = box.SaveConf(boxConf); err != nil {
				return fmt.Errorf("batch attribute write failed after saving %d of %d documents: %w", i+1, len(orderedTrees), err)
			}
			if oldIcon != icon {
				pushNotebookIconChanged(tree.Box, icon)
			}
		}
		if boxTitles[tree.Box] && IsBoxDoc(tree.Box, tree.ID) {
			if err = syncStoredBoxDocAttrTitle(tree.Box); err != nil {
				return fmt.Errorf("batch attribute write failed after saving %d of %d documents: %w", i+1, len(orderedTrees), err)
			}
		}
	}
	// 批量属性写入路径不刷新动态锚文本；需要刷新的调用方按 attrsAffectRefText 白名单自行触发。
	return
}

func SetBlockAttrs(id string, nameValues map[string]string) (err error) {
	if util.ReadOnly {
		return
	}
	if nil == nameValues {
		nameValues = map[string]string{}
	}

	FlushTxQueue()
	if handled, collectionErr := performCollectionAttributeOperations([]map[string]any{{"id": id, "attrs": nameValues}}, false); handled || collectionErr != nil {
		return collectionErr
	}

	tree, err := LoadTreeByBlockID(id)
	if err != nil {
		return err
	}

	node := treenode.GetNodeInTree(tree, id)
	if nil == node {
		return fmt.Errorf(Conf.Language(15), id)
	}

	if IsBoxDoc(tree.Box, tree.ID) {
		nameValues[DocHiddenAttr] = "true"
		if icon, ok := nameValues["icon"]; ok {
			nameValues["icon"] = filterBoxIcon(icon)
		}
	}
	err = setNodeAttrs(node, tree, nameValues)
	if nil == err && IsBoxDoc(tree.Box, tree.ID) {
		if icon, ok := nameValues["icon"]; ok {
			box := &Box{ID: tree.Box}
			boxConf := box.GetConf()
			oldIcon := boxConf.Icon
			boxConf.Icon = icon
			err = box.SaveConf(boxConf)
			if nil == err && oldIcon != icon {
				pushNotebookIconChanged(tree.Box, icon)
			}
		}
	}
	if err == nil {
		memoryCommittedSourcesChanged([]string{tree.ID})
	}
	return
}

func setNodeAttrs(node *ast.Node, tree *parse.Tree, nameValues map[string]string) (err error) {
	oldAttrs, err := setNodeAttrsWithTagDates(node, nameValues, tree.Box)
	if err != nil {
		return
	}
	boxTitle := markBoxDocAttrTitle(node, tree.Box, nameValues)

	if err = indexWriteTreeUpsertQueue(tree); err != nil {
		return
	}
	if oldAttrs["tags"] != node.IALAttr("tags") {
		ReloadTag()
	}

	IncSync()
	newAttrs := parse.IAL2Map(node.KramdownIAL)
	cache.PutBlockIALInBox(node.ID, tree.Box, newAttrs)
	if oldAttrs[DocSortModeAttr] != newAttrs[DocSortModeAttr] && ast.NodeDocument == node.Type {
		cache.RemoveDocIALInBox(tree.Path, tree.Box)
		cache.PutDocIALInBox(tree.Path, tree.Box, newAttrs)
	}

	pushBlockAttrs(oldAttrs, node)
	refreshGlobalAttributeViews(nameValues, node)
	pushDocSortModeChanged(oldAttrs, node, tree)

	if ("true" == oldAttrs[DocHiddenAttr]) != ("true" == nameValues[DocHiddenAttr]) {
		ReloadFiletree()
	}

	if attrsAffectRefText(nameValues) {
		go func() {
			sql.FlushQueue()
			refreshDynamicRefText(node, tree)
		}()
	}
	if attrsAffectAvBlock(nameValues) {
		go func() {
			updateAttributeViewBlockText(map[string]*ast.Node{node.ID: node})
		}()
	}
	if boxTitle {
		return syncStoredBoxDocAttrTitle(tree.Box)
	}
	return
}

// attrsAffectRefText 判断本次属性变更是否可能影响引用处的动态锚文本。
//
// 动态锚文本（ref-d）由定义块的 name（命名）或 title（文档标题）派生而来，
// 仅当这两个属性发生变化时才需要调用 refreshDynamicRefText 去刷新引用方文档；
// 其他属性（如锁定状态、滚动位置、自定义属性等）不影响锚文本，跳过刷新可避免
// 对引用方文档的无意义落盘和历史记录生成（详见 https://github.com/siyuan-note/siyuan/issues/18058）。
//
// 注意：若后续动态锚文本的派生规则扩展到其他属性，需同步在本函数的白名单中补齐。
func attrsAffectRefText(nameValues map[string]string) bool {
	for name := range nameValues {
		switch strings.ToLower(name) {
		case "name", "title":
			return true
		}
	}
	return false
}

// attrsAffectAvBlock 判断本次属性变更是否可能影响数据库（属性视图）主键块的显示。
//
// 数据库主键块的 icon 和 content 由 getNodeAvBlockText 从块的 icon、name、
// custom-sy-av-s-text-<avID> 属性派生，这些属性变更时需调用 updateAttributeViewBlockText
// 同步到 AV JSON，否则数据库视图中显示的图标/内容不会更新。
//
// icon、name 与 custom-sy-av-s-text-<avID> 的变更必须由 attrsAffectAvBlock 独立触发；
// 不要依赖 refreshDynamicRefText，它的 attrsAffectRefText 白名单只放行 name/title
// （详见 https://github.com/siyuan-note/siyuan/issues/18204）。
func attrsAffectAvBlock(nameValues map[string]string) bool {
	for name := range nameValues {
		lowerName := strings.ToLower(name)
		if "icon" == lowerName || "name" == lowerName {
			return true
		}
		if strings.HasPrefix(lowerName, av.NodeAttrViewStaticText) {
			return true
		}
	}
	return false
}

func setNodeAttrsWithTx(tx *Transaction, node *ast.Node, tree *parse.Tree, nameValues map[string]string) (err error) {
	oldAttrs, err := setNodeAttrs0(tx, node, nameValues, tree.Box)
	if err != nil {
		return
	}

	tx.writeTree(tree)

	IncSync()
	newAttrs := parse.IAL2Map(node.KramdownIAL)
	cache.PutBlockIALInBox(node.ID, tree.Box, newAttrs)
	if oldAttrs[DocSortModeAttr] != newAttrs[DocSortModeAttr] && ast.NodeDocument == node.Type {
		cache.RemoveDocIALInBox(tree.Path, tree.Box)
		cache.PutDocIALInBox(tree.Path, tree.Box, newAttrs)
	}
	if state := tx.attributeViewAutomations; state != nil {
		if state.blockAttrs == nil {
			state.blockAttrs = map[string]*Operation{}
		}
		operation := blockAttrsOperation(oldAttrs, node)
		if previous := state.blockAttrs[node.ID]; previous != nil {
			operation.Data.(map[string]any)["old"] = previous.Data.(map[string]any)["old"]
		}
		operation.attributeViewAutomation = true
		state.blockAttrs[node.ID] = operation
	} else {
		pushBlockAttrs(oldAttrs, node)
	}
	pushDocSortModeChanged(oldAttrs, node, tree)
	return
}

func setNodeAttrs0(tx *Transaction, node *ast.Node, nameValues map[string]string, boxID string) (oldAttrs map[string]string, err error) {
	oldAttrs, err = setNodeAttrsData(tx, node, nameValues, boxID)
	if err == nil && html.EscapeAttrVal(oldAttrs["tags"]) != node.IALAttr("tags") {
		ReloadTag()
	}
	return
}

func setNodeAttrsData(tx *Transaction, node *ast.Node, nameValues map[string]string, boxID string) (oldAttrs map[string]string, err error) {
	if err = tx.validateGlobalBlockAttrs(nameValues, boxID); err != nil {
		return
	}
	if node.DocumentTitle != nil {
		for name, value := range nameValues {
			if strings.EqualFold(name, "title") && value != treenode.ReadDocumentTitle(node).Text ||
				strings.EqualFold(name, treenode.DocumentTitleEmptyAttr) && value != node.IALAttr(treenode.DocumentTitleEmptyAttr) {
				return nil, &TxErr{code: TxErrCodePushMsg, msg: Conf.Language(446), cause: treenode.ErrRichDocumentTitleWrite}
			}
		}
	}
	if err = treenode.ValidateTabsAttrs(node, nameValues); nil != err {
		return
	}
	// 加密笔记本不支持书签和标签（依赖全局 SQLite 聚合，加密笔记本是孤岛）
	if IsEncryptedBox(boxID) && boxID != "" {
		for name := range nameValues {
			switch strings.ToLower(name) {
			case "bookmark", "tags":
				err = fmt.Errorf(Conf.Language(390), name)
				return
			}
		}
	}
	oldAttrs = parse.IAL2Map(node.KramdownIAL)
	newAttrsUnEsc := parse.IAL2MapUnEsc(node.KramdownIAL)
	writesTitle := false
	for name := range nameValues {
		if "fold" == strings.ToLower(name) {
			delete(newAttrsUnEsc, "heading-fold")
			break
		}
	}

	for name, value := range nameValues {
		value = util.RemoveInvalidRetainCtrl(value)
		value = strings.TrimSpace(value)
		lowerName := strings.ToLower(name)
		if lowerName == treenode.TagCreatedAttr {
			continue
		}
		// 转换为小写再验证属性名
		if !isValidAttrName(lowerName) {
			err = errors.New(Conf.Language(25) + " [" + node.ID + "]")
			return
		}
		if lowerName == "data-task" {
			err = errors.New(`setting or removing [data-task] attribute is not allowed via this interface. Please use "/api/block/updateTaskListItemMarker" or "/api/block/batchUpdateTaskListItemMarker" to update the task list item marker`)
			return
		}
		if DocSortModeAttr == lowerName {
			if ast.NodeDocument != node.Type || IsBoxDoc(boxID, node.ID) {
				err = fmt.Errorf("attribute [%s] is only supported on regular document roots", DocSortModeAttr)
				return
			}
			if "" != value {
				sortMode, parseErr := strconv.Atoi(value)
				if nil != parseErr || !IsValidDocSortMode(sortMode) {
					err = fmt.Errorf("invalid document sort mode [%s]", value)
					return
				}
				value = strconv.Itoa(sortMode)
			}
		}

		// 处理文档标签 https://github.com/siyuan-note/siyuan/issues/13311
		if lowerName == "tags" {
			var tags []string
			tmp := strings.SplitSeq(value, ",")
			for t := range tmp {
				t = strings.TrimSpace(t)
				if "" != t {
					tags = append(tags, t)
				}
			}
			tags = gulu.Str.RemoveDuplicatedElem(tags)
			if 0 < len(tags) {
				value = strings.Join(tags, ",")
			} else {
				value = ""
			}
		}

		if lowerName == "icon" && "" != value {
			value = normalizeIconValue(value)
		}

		if "" == value {
			// 删除属性
			if name != lowerName {
				if _, exists := newAttrsUnEsc[name]; exists {
					// 仅删除完全匹配的包含大写字母的属性
					delete(newAttrsUnEsc, name)
					continue
				}
			}
			delete(newAttrsUnEsc, lowerName)
		} else {
			// 添加或更新属性
			// 删除大小写完全匹配的属性
			delete(newAttrsUnEsc, name)
			// 保存小写的属性 https://github.com/siyuan-note/siyuan/issues/16447
			newAttrsUnEsc[lowerName] = html.EscapeAttrVal(value)
			writesTitle = writesTitle || lowerName == "title"
		}
	}

	if node.Type == ast.NodeDocument && node.DocumentTitle == nil && writesTitle && newAttrsUnEsc["title"] != "" {
		delete(newAttrsUnEsc, treenode.DocumentTitleEmptyAttr)
	}
	node.KramdownIAL = parse.Map2IAL(newAttrsUnEsc)

	return
}

// 笔记本文档通过属性写入普通标题时，以已保存的文档标题为准。
func markBoxDocAttrTitle(node *ast.Node, boxID string, attrs map[string]string) bool {
	if node.Type != ast.NodeDocument || node.DocumentTitle != nil || !IsBoxDoc(boxID, node.ID) {
		return false
	}
	for name := range attrs {
		if strings.EqualFold(name, "title") {
			if node.IALAttr("title") == "" {
				node.RemoveIALAttr(boxDocTitleSourceAttr)
				return false
			}
			node.SetIALAttr(boxDocTitleSourceAttr, "document")
			return true
		}
	}
	return false
}

// isValidAttrName 验证属性名是否合法
func isValidAttrName(name string) bool {
	n := len(name)
	if n == 0 {
		return false
	}

	// 事件处理器属性名（on*）写入 DOM 后会被浏览器当作脚本执行，不允许持久化为 IAL
	// https://github.com/siyuan-note/siyuan/security/advisories/GHSA-x62v-7955-xx6v
	if isHandlerAttrName(name) {
		return false
	}

	// 首字符必须是小写字母
	c := name[0]
	if c < 'a' || c > 'z' {
		return false
	}

	// 后续字符只能是小写字母、数字、连字符
	if strings.HasPrefix(name, "custom-") {
		return util.IsValidCustomAttributeName(name)
	}

	// 非自定义属性
	return validateChars(name, 1, n)
}

// isHandlerAttrName 判断 IAL 属性名是否为事件处理器属性（on*）。
func isHandlerAttrName(name string) bool {
	return strings.HasPrefix(strings.ToLower(name), "on")
}

// FilterHandlerIALAttrs 返回移除事件处理器属性后的 IAL 副本。
// 历史数据、.sy.zip 导入和外部 Markdown 可能已经带有这类属性名，输出边界需要再次过滤。
func FilterHandlerIALAttrs(ial map[string]string) map[string]string {
	if 0 == len(ial) {
		return ial
	}
	ret := make(map[string]string, len(ial))
	for name, value := range ial {
		if isHandlerAttrName(name) {
			continue
		}
		ret[name] = value
	}
	return ret
}

// filterHandlerIALInTree 移除树中所有节点 IAL 的事件处理器属性。
func filterHandlerIALInTree(root *ast.Node) {
	ast.Walk(root, func(node *ast.Node, entering bool) ast.WalkStatus {
		if !entering || 0 == len(node.KramdownIAL) {
			return ast.WalkContinue
		}
		filtered := node.KramdownIAL[:0]
		for _, kv := range node.KramdownIAL {
			if 2 > len(kv) || isHandlerAttrName(kv[0]) {
				continue
			}
			filtered = append(filtered, kv)
		}
		node.KramdownIAL = filtered
		return ast.WalkContinue
	})
}

// validateChars 验证从指定索引开始的字符是否合法（小写字母、数字、连字符）
func validateChars(name string, startIdx, n int) bool {
	for i := startIdx; i < n; i++ {
		c := name[i]
		if (c < 'a' || c > 'z') && (c < '0' || c > '9') && c != '-' {
			return false
		}
	}
	return true
}

func normalizeIconValue(value string) string {
	if strings.ContainsAny(value, "./") {
		return value
	}

	allASCII := true
	for _, r := range value {
		if r > 127 {
			allASCII = false
			break
		}
	}
	if allASCII {
		if !util.IsValidIconUnicode(value) {
			// 非法图标值，置空以删除该属性，防止存储可执行标记
			// https://github.com/siyuan-note/siyuan/security/advisories/GHSA-vx5w-qrvp-mmcq
			return ""
		}
		return value
	}

	var parts []string
	for _, r := range value {
		parts = append(parts, strconv.FormatInt(int64(r), 16))
	}
	ret := strings.Join(parts, "-")
	if !util.IsValidIconUnicode(ret) {
		return ""
	}
	return ret
}

func blockAttrsOperation(oldAttrs map[string]string, node *ast.Node) *Operation {
	// 推送的 new 由前端直接写入块元素，事件处理器属性名在推送前过滤，覆盖 .sy 导入与历史数据中已存在的属性
	newAttrs := FilterHandlerIALAttrs(parse.IAL2Map(node.KramdownIAL))
	newAttrs = globalAttributeDOMMap(newAttrs, "", node.ID)
	oldAttrs = globalAttributeDOMMap(oldAttrs, "", node.ID)
	data := map[string]any{"old": oldAttrs, "new": newAttrs}
	if "" != node.AttributeViewType {
		data["data-av-type"] = node.AttributeViewType
	}
	return &Operation{Action: "updateAttrs", Data: data, ID: node.ID, RootID: treenode.TreeRoot(node).ID}
}

func pushBlockAttrs(oldAttrs map[string]string, node *ast.Node) {
	evt := util.NewCmdResult("transactions", 0, util.PushModeBroadcast)
	evt.Data = []*Transaction{{
		DoOperations:   []*Operation{blockAttrsOperation(oldAttrs, node)},
		UndoOperations: []*Operation{},
	}}
	util.PushEvent(evt)
}
