// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"errors"
	"os"
	"path"
	"path/filepath"
	"strings"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/cache"
	"github.com/siyuan-note/siyuan/kernel/documentaddressing"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

// 只有笔记本内按文档 ID 组成的路径才会影响文档树。资源、模板和插件也可能含有同名 .sy 文件。
func checkoutDocumentID(p string) string {
	name, ok := strings.CutSuffix(p, ".sy")
	if !ok {
		return ""
	}
	name = strings.TrimPrefix(name, "/")
	if !strings.Contains(name, "/") {
		return ""
	}
	var id string
	for part := range strings.SplitSeq(name, "/") {
		if !ast.IsNodeIDPattern(part) {
			return ""
		}
		id = part
	}
	return id
}

// 同步可能只更新正文，或在首次下载时没有旧配置。每批只核对一次各笔记本的落盘状态。
// 关闭的普通笔记本只清理旧缓存，重新打开时再建立文档树和搜索索引。
func skipClosedSyncDocument(closedBoxes map[string]bool, name, rootID string) bool {
	boxID, rel, _ := strings.Cut(strings.TrimPrefix(name, "/"), "/")
	closed, checked := closedBoxes[boxID]
	if !checked {
		cfg, err := readRawBoxConf(boxID)
		if err != nil {
			logging.LogWarnf("read synced notebook configuration [%s] failed: %s", boxID, err)
		}
		closed = cfg != nil && !cfg.Encrypted && cfg.Closed
		closedBoxes[boxID] = closed
	}
	if closed {
		cache.RemoveTreeDataInBox(rootID, boxID)
		cache.RemoveDocIALInBox("/"+rel, boxID)
	}
	return closed
}

// 移动或删除整棵文档树后，原路径可能已经不存在。优先把冲突副本放在现用文档旁，
// 原父文档也已删除时退到笔记本根目录，不能重新创建旧目录或留下无法浏览的子文档。
func syncConflictCopyPath(boxID, source string) (string, bool) {
	exists := func(name string) bool {
		info, err := os.Stat(filepath.Join(util.DataDir, boxID, name))
		return err == nil && info.Mode().IsRegular()
	}
	if exists(source) {
		return source, true
	}
	if current := treenode.GetBlockTreeInExactBox(util.GetTreeID(source), boxID); current != nil && current.Path != source && exists(current.Path) {
		return current.Path, true
	}
	if parent := path.Dir(source); parent != "/" && !exists(parent+".sy") {
		return "/" + path.Base(source), false
	}
	return source, false
}

// unindexUnsupportedSyncDocument 清除旧版本索引和缓存，磁盘中的同步源保持原始字节。
func unindexUnsupportedSyncDocument(boxID, path, rootID string, err error) {
	if !errors.Is(err, treenode.ErrSpecTooNew) && !errors.Is(err, documentaddressing.ErrInvalidTitle) {
		return
	}
	cache.RemoveTreeDataInBox(rootID, boxID)
	cache.RemoveDocIALInBox(path, boxID)
	for _, block := range treenode.GetBlockTreesByRootIDInBox(rootID, boxID) {
		cache.RemoveBlockIAL(block.ID)
	}
	sql.RemoveTreeQueue(boxID, rootID)
	treenode.RemoveBlockTreesByRootID(boxID, rootID)
}
