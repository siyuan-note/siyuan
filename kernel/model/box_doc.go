// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/88250/gulu"
	"github.com/88250/lute/ast"
	"github.com/88250/lute/html"
	"github.com/88250/lute/parse"
	"github.com/siyuan-note/filelock"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/cache"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

const (
	boxDocMetaSpec        = 1
	boxDocMetaName        = "boxDoc.json"
	boxDocTitleSourceAttr = "custom-sy-notebook-title-source"
)

var boxDocTitleNameLock sync.Mutex

type boxDocMeta struct {
	Spec     int    `json:"spec"`
	BoxDocID string `json:"boxDocID"`
}

func boxDocMetaPath(boxID string) string {
	return filepath.Join(util.DataDir, boxID, ".siyuan", boxDocMetaName)
}

func boxDocPath(boxID string) string {
	if "" == boxID {
		return ""
	}
	return "/" + boxID + ".sy"
}

func readBoxDocID(boxID string) (ret string, err error) {
	data, err := filelock.ReadFile(boxDocMetaPath(boxID))
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			err = nil
		}
		return
	}

	meta := &boxDocMeta{}
	if err = gulu.JSON.UnmarshalJSON(data, meta); err != nil {
		return "", fmt.Errorf("unmarshal box document metadata failed: %w", err)
	}
	if boxDocMetaSpec != meta.Spec {
		return "", fmt.Errorf("unsupported box document metadata spec [%d]", meta.Spec)
	}
	if !ast.IsNodeIDPattern(meta.BoxDocID) {
		return "", fmt.Errorf("invalid box document ID [%s]", meta.BoxDocID)
	}
	if boxID != meta.BoxDocID {
		return "", fmt.Errorf("box document ID [%s] does not match box ID [%s]", meta.BoxDocID, boxID)
	}
	return boxID, nil
}

func writeBoxDocID(boxID string) error {
	meta := &boxDocMeta{Spec: boxDocMetaSpec, BoxDocID: boxID}
	data, err := gulu.JSON.MarshalIndentJSON(meta, "", "  ")
	if err != nil {
		return fmt.Errorf("marshal box document metadata failed: %w", err)
	}
	return filelock.WriteFile(boxDocMetaPath(boxID), data)
}

func IsBoxDocEnabled() bool {
	confFileTreeSnapshot := Conf.LoadFileTree()

	return nil != Conf && nil != confFileTreeSnapshot && confFileTreeSnapshot.BoxDocEnabled
}

func hiddenBoxDocRootIDs() (ret []string) {
	if IsBoxDocEnabled() || nil == Conf {
		return
	}
	for _, box := range Conf.GetOpenedBoxes() {
		ret = append(ret, box.ID)
	}
	return
}

func isHiddenBoxDocBlock(id, boxID string) bool {
	if IsBoxDocEnabled() {
		return false
	}
	var bt *treenode.BlockTree
	if "" == boxID {
		bt = treenode.GetBlockTree(id)
	} else {
		bt = treenode.GetBlockTreeInBox(id, boxID)
	}
	return nil != bt && IsBoxDoc(bt.BoxID, bt.RootID)
}

func EnsureBoxDoc(boxID string) (boxDocID string, err error) {
	createDocLock.Lock()
	defer createDocLock.Unlock()
	return ensureBoxDoc0(boxID)
}

// ensureBoxDoc0 的调用方必须持有 createDocLock。
func ensureBoxDoc0(boxID string) (boxDocID string, err error) {
	if !ast.IsNodeIDPattern(boxID) {
		return "", fmt.Errorf("invalid box ID [%s]", boxID)
	}

	box := Conf.GetBox(boxID)
	if nil == box {
		return "", ErrBoxNotFound
	}

	if !IsBoxDocEnabled() {
		return
	}
	boxDocID = boxID

	boxDocID, err = findBoxDoc(box)
	if err != nil {
		return "", err
	}
	created, changed := false, false
	if "" == boxDocID {
		boxDocID = boxID
		if box.Exist(boxDocPath(boxDocID)) || nil != treenode.GetBlockTree(boxDocID) || "" != findUnindexedTreePathInAllBoxes(boxDocID) {
			return "", fmt.Errorf("box document ID [%s] is already in use", boxDocID)
		}
		if err = createBoxDoc(box, boxDocID); err != nil {
			return "", err
		}
		created = true
		changed = true
	} else {
		indexBoxDocIfNeeded(boxID, boxDocID)
		if err = reconcileBoxDoc(box, boxDocID); err != nil {
			return "", err
		}
	}

	storedBoxDocID, _ := readBoxDocID(boxID)
	if storedBoxDocID != boxID {
		if err = writeBoxDocID(boxID); err != nil {
			return "", err
		}
		changed = true
	}
	if changed {
		IncSync()
	}
	if created {
		logging.LogInfof("initialized box document [box=%s, id=%s]", boxID, boxDocID)
	}
	return
}

func RefreshBoxDocFeature() {
	if IsBoxDocEnabled() {
		for _, box := range Conf.GetOpenedBoxes() {
			if _, err := EnsureBoxDoc(box.ID); nil != err {
				logging.LogErrorf("ensure box document [%s] after enabling feature failed: %s", box.ID, err)
			}
		}
	}
	util.PushBoxDocFeatureChanged()
}

func findBoxDoc(box *Box) (ret string, err error) {
	boxDocID := box.ID
	if !box.Exist(boxDocPath(boxDocID)) {
		return
	}
	tree, err := filesys.LoadTree(box.ID, boxDocPath(boxDocID), util.NewLute())
	if err != nil {
		return "", err
	}
	if tree.ID != boxDocID || tree.Root.IALAttr(DocHiddenAttr) != "true" {
		return "", fmt.Errorf("box document ID [%s] is already in use", boxDocID)
	}
	return boxDocID, nil
}

func createBoxDoc(box *Box, boxDocID string) error {
	boxConf := box.GetConf()
	title := normalizeTitleText(boxConf.Name)
	if "" == title {
		title = Conf.Language(16)
	}
	p := boxDocPath(boxDocID)
	tree := treenode.NewTree(box.ID, p, "/"+title, html.EscapeAttrVal(title))
	tree.Root.SetIALAttr(DocHiddenAttr, "true")
	if "" != boxConf.Icon {
		tree.Root.SetIALAttr("icon", boxConf.Icon)
	}
	if err := indexWriteTreeIndexQueue(tree); err != nil {
		return err
	}
	cache.PutDocIALInBox(tree.Path, tree.Box, parse.IAL2Map(tree.Root.KramdownIAL))
	return nil
}

func indexBoxDocIfNeeded(boxID, boxDocID string) {
	if nil != treenode.GetBlockTreeInBox(boxDocID, boxID) {
		return
	}
	tree, err := filesys.LoadTree(boxID, boxDocPath(boxDocID), util.NewLute())
	if err != nil {
		logging.LogErrorf("load box document [box=%s, id=%s] failed: %s", boxID, boxDocID, err)
		return
	}
	treenode.IndexBlockTree(tree)
	sql.IndexTreeQueue(tree)
	cache.PutDocIALInBox(tree.Path, tree.Box, parse.IAL2Map(tree.Root.KramdownIAL))
}

func reconcileBoxDoc(box *Box, boxDocID string) error {
	boxDocTitleNameLock.Lock()
	locked := true
	defer func() {
		if locked {
			boxDocTitleNameLock.Unlock()
		}
	}()
	tree, err := filesys.LoadTree(box.ID, boxDocPath(boxDocID), util.NewLute())
	if err != nil {
		return err
	}
	boxConf := box.GetConf()
	title := normalizeTitleText(boxConf.Name)
	if "" == title {
		title = Conf.Language(16)
	}
	if tree.Root.IALAttr(boxDocTitleSourceAttr) == "document" || tree.Root.DocumentTitle != nil {
		if err = syncBoxDocTitleName0(tree, box); err != nil {
			return err
		}
		title = treenode.ReadDocumentTitle(tree.Root).Text
	}
	titleChanged := treenode.ReadDocumentTitle(tree.Root).Text != title
	changed := titleChanged || tree.HPath != "/"+title || tree.Root.IALAttr(DocHiddenAttr) != "true" ||
		tree.Root.IALAttr("icon") != boxConf.Icon
	if !changed {
		return nil
	}
	tree.HPath = "/" + title
	tree.Root.SetIALAttr("title", title)
	tree.Root.SetIALAttr(DocHiddenAttr, "true")
	if "" == boxConf.Icon {
		tree.Root.RemoveIALAttr("icon")
	} else {
		tree.Root.SetIALAttr("icon", boxConf.Icon)
	}
	tree.Root.SetIALAttr("updated", util.CurrentTimeSecondsStr())
	if err = indexWriteTreeUpsertQueue(tree); err != nil {
		return err
	}
	boxDocTitleNameLock.Unlock()
	locked = false
	if titleChanged {
		updateRefTextRenameDoc(tree)
	}
	IncSync()
	return nil
}

// BoxDocSubFileCount 返回笔记本顶层文档的可见下级文档数。
func BoxDocSubFileCount(boxID string) int {
	return boxDocSubFileCount(boxID, "/", "owner", nil)
}

// BoxDocSubFileCountForPublish 返回发布访问控制下笔记本顶层文档的可见下级文档数。
func BoxDocSubFileCountForPublish(boxID string, publishAccess PublishAccess) int {
	return boxDocSubFileCount(boxID, "/", DocTreePublishAccessRevision(publishAccess), PublishVisibleDocPathFilter(boxID, publishAccess))
}

// BoxDocSubFileCountForPublishAt 返回发布访问控制下指定文档的可见直接子文档数，docPath 为该文档的 .sy 路径。
func BoxDocSubFileCountForPublishAt(boxID, docPath string, publishAccess PublishAccess) int {
	return boxDocSubFileCount(boxID, strings.TrimSuffix(docPath, ".sy"), DocTreePublishAccessRevision(publishAccess),
		PublishVisibleDocPathFilter(boxID, publishAccess))
}

func boxDocSubFileCount(boxID, parentPath, policy string, include func(docPath string) bool) int {
	if IsEncryptedBox(boxID) && !isBoxUnlockedForAccess(boxID) {
		return 0
	}
	key := "notebook-document-count\x00" + filepath.Clean(util.DataDir) + "\x00" + boxID + "\x00" + policy
	version, stable := cache.DocTreeSourceVersion(boxID, true)
	if count, ok := cache.GetDocTreeChildCount(key, boxID, parentPath); stable && ok {
		return count
	}
	cacheable := stable
	ret, err := visibleDocCount(boxID, parentPath, func(p string) map[string]string {
		ial, readErr := filesys.DocIAL(filepath.Join(util.DataDir, boxID, p))
		if readErr != nil {
			cacheable = false
		}
		return ial
	}, include)
	// 读取失败或源版本变化时，不能将临时计数留给后续请求。
	if err == nil && cacheable {
		cache.PutDocTreeChildCount(key, boxID, parentPath, version, ret)
	}
	return ret
}

func IsBoxDoc(boxID, id string) bool {
	return boxID == id && Conf.Box(boxID) != nil
}

func IsBoxDocPath(boxID, p string) bool {
	return IsBoxDoc(boxID, util.GetTreeID(p))
}

// normalizeBoxDocPath 将虚拟根文档下的路径映射到笔记本物理根路径。
func normalizeBoxDocPath(boxID, p string) string {
	box := Conf.Box(boxID)
	if nil == box {
		return p
	}
	prefix := "/" + box.ID + "/"
	if after, ok := strings.CutPrefix(p, prefix); ok {
		return "/" + after
	}
	return p
}

func normalizeBoxDocTarget(boxID, p string) string {
	box := Conf.Box(boxID)
	if nil == box {
		return p
	}
	if boxDocPath(box.ID) == p {
		return "/"
	}
	return normalizeBoxDocPath(boxID, p)
}

// 笔记本文档保存完整标题，配置中的名称是可重新生成的纯文本投影。
func syncBoxDocTitleName(tree *parse.Tree) error {
	boxDocTitleNameLock.Lock()
	defer boxDocTitleNameLock.Unlock()
	return syncBoxDocTitleName0(tree, Conf.Box(tree.Box))
}

func syncStoredBoxDocAttrTitle(boxID string) error {
	boxDocTitleNameLock.Lock()
	defer boxDocTitleNameLock.Unlock()
	box := Conf.Box(boxID)
	if box == nil {
		return ErrBoxNotFound
	}
	// 锁内读取已落盘的标题，避免用属性写入时的旧快照覆盖较新的标题。
	tree, _, err := filesys.ReadTreeSnapshot(boxID, boxDocPath(boxID))
	if err != nil {
		return err
	}
	if tree.Root.IALAttr(boxDocTitleSourceAttr) != "document" {
		return nil
	}
	previousName := box.Name
	if err = syncBoxDocTitleName0(tree, box); err != nil {
		return err
	}
	if previousName != box.Name {
		event := util.NewCmdResult("renamenotebook", 0, util.PushModeBroadcast)
		event.Data = map[string]any{"box": boxID, "name": box.Name}
		util.PushEvent(event)
	}
	return nil
}

// 调用方持有 boxDocTitleNameLock，避免旧的重开快照覆盖已提交的历史标题。
func syncBoxDocTitleName0(tree *parse.Tree, box *Box) error {
	if box == nil || tree.Box != box.ID || tree.ID != box.ID {
		return ErrBoxNotFound
	}
	boxConf, err := readRawBoxConf(box.ID)
	if err != nil {
		return err
	}
	if boxConf == nil {
		return errors.New("notebook configuration is missing")
	}
	if boxConf.Encrypted {
		if err = revealBoxMetadataIfUnlocked(box.ID, boxConf); err != nil {
			return err
		}
	}
	name := boxDocTitleName(treenode.ReadDocumentTitle(tree.Root).Text)
	if boxConf.Name != name {
		boxConf.Name = name
		if err = box.SaveConf(boxConf); err != nil {
			return err
		}
	}
	box.Name = name
	return nil
}

func boxDocTitleName(title string) string {
	if title == "" {
		return Conf.Language(16)
	}
	return title
}

func setBoxDocIcon(boxID, icon string) error {
	box := Conf.Box(boxID)
	if nil == box || !box.Exist(boxDocPath(box.ID)) {
		return nil
	}
	tree, err := filesys.LoadTree(boxID, boxDocPath(box.ID), util.NewLute())
	if err != nil {
		return err
	}
	oldAttrs := parse.IAL2Map(tree.Root.KramdownIAL)
	if "" == icon {
		tree.Root.RemoveIALAttr("icon")
	} else {
		tree.Root.SetIALAttr("icon", icon)
	}
	tree.Root.SetIALAttr("updated", util.CurrentTimeSecondsStr())
	if err = indexWriteTreeUpsertQueue(tree); err != nil {
		return err
	}
	cache.PutDocIALInBox(tree.Path, tree.Box, parse.IAL2Map(tree.Root.KramdownIAL))
	pushBlockAttrs(oldAttrs, tree.Root)
	return nil
}

func removeBoxDocHiddenAttr(tree *parse.Tree) {
	if nil == tree || nil == tree.Root {
		return
	}
	tree.Root.RemoveIALAttr(DocHiddenAttr)
}
