// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/dejavu/entity"
	"github.com/siyuan-note/filelock"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/util"
)

const notebookConfSyncSuffix = "/.siyuan/conf.json"

type syncedNotebookConfChange struct {
	unindex, index, closed bool
	name, icon, sort       bool
}

func syncNotebookConfBoxID(path string) string {
	boxID, ok := strings.CutSuffix(strings.TrimPrefix(path, "/"), notebookConfSyncSuffix)
	if ok && ast.IsNodeIDPattern(boxID) {
		return boxID
	}
	return ""
}

func syncNotebookFileBoxID(path string) string {
	if strings.Contains(path, "/.siyuan/") {
		return ""
	}
	boxID, _, ok := strings.Cut(strings.TrimPrefix(path, "/"), "/")
	if !ok || !ast.IsNodeIDPattern(boxID) {
		return ""
	}
	return boxID
}

// 普通笔记本的绑定行和关联保存在全局数据库中。加密笔记本只删单篇文档时也需要保留本内数据库的原件。
func syncNotebookDatabase(path string) bool {
	if !strings.HasSuffix(path, ".json") {
		return false
	}
	if strings.HasPrefix(path, "/storage/av/") {
		return true
	}
	box, rest, ok := strings.Cut(strings.TrimPrefix(path, "/"), "/")
	return ok && strings.HasPrefix(rest, "storage/av/") && ast.IsNodeIDPattern(box)
}

// 普通笔记本共用文档 ID 空间。加密笔记本中相同的 ID 可能指向独立文档。
func syncNotebookAllowsCrossMove(data []byte) bool {
	return ordinarySyncNotebook(decodeSyncNotebookConf(data))
}

func ordinarySyncNotebook(cfg *conf.BoxConf) bool {
	return cfg != nil && cfg.Name != "" && !cfg.Encrypted && cfg.BoxCrypt == nil
}

func syncConfigForNotebookFile(path string) string {
	if !strings.HasSuffix(path, ".sy") && !strings.Contains(path, "/assets/") {
		return ""
	}
	boxID := syncNotebookFileBoxID(path)
	if boxID == "" {
		return ""
	}
	return "/" + boxID + notebookConfSyncSuffix
}

// 3.9.0 可能在收到整本删除后只传回离线编辑的正文。发起删除的设备没有现用配置，
// 只能从同一笔记本的完整历史中找回原配置，不补造配置，也不恢复已删除的其他正文。
func recoverSyncedNotebookConfs(upserts []*entity.File, removed map[string]bool) (restored []string) {
	missing := map[string][]string{}
	checked := map[string]bool{}
	for _, file := range upserts {
		// 附件需要归档，但单独收到附件不能作为恢复笔记本配置的依据。
		if checkoutDocumentID(file.Path) == "" {
			continue
		}
		id := syncNotebookFileBoxID(file.Path)
		if id == "" || removed[id] {
			continue
		}
		if !checked[id] {
			checked[id] = true
			if !IsUserGuide(id) && syncedBoxConfMissing(filepath.Join(util.DataDir, id)) {
				missing[id] = nil
			}
		}
		if docs, ok := missing[id]; ok {
			missing[id] = append(docs, file.Path)
		}
	}
	if len(missing) == 0 {
		return
	}
	// 没有共享规则时无法区分旧版隐藏配置和真实删除。
	if _, err := os.Stat(filepath.Join(util.DataDir, syncIgnoreRulePath)); err != nil {
		return
	}
	_, matcher, err := cachedSyncIgnoreRules(true)
	if err != nil {
		return
	}
	var entries []os.DirEntry
	for id, docs := range missing {
		if matcher.MatchesPath("/" + id + notebookConfSyncSuffix) {
			continue
		}
		if entries == nil {
			entries, err = os.ReadDir(util.HistoryDir)
			if err != nil || len(entries) == 0 {
				return
			}
		}
		ok, restoreErr := recoverSyncedNotebookConf(id, docs, entries)
		if restoreErr != nil {
			logging.LogWarnf("restore synced notebook configuration [%s] failed: %s", id, restoreErr)
		} else if ok {
			restored = append(restored, id)
		}
	}
	return
}

func recoverSyncedNotebookConf(id string, docs []string, entries []os.DirEntry) (bool, error) {
	if _, busy := boxLock.LoadOrStore(id, true); busy {
		return false, nil
	}
	defer boxLock.Delete(id)
	// 加密笔记本仍需按原有流程校验备份和身份，不能将旧的普通配置应用到密文。
	if backup, err := readNotebookCryptBackup(id); err != nil || backup != nil || IsEncryptedBox(id) {
		return false, err
	}
	for _, entry := range slices.Backward(entries) {
		if !entry.IsDir() || !strings.HasSuffix(entry.Name(), "-"+HistoryOpDelete) && !strings.HasSuffix(entry.Name(), "-"+HistoryOpSync) {
			continue
		}
		src := filepath.Join(util.HistoryDir, entry.Name(), id)
		if _, err := validateNotebookHistoryPath(src); err != nil {
			continue
		}
		data, err := filelock.ReadFile(filepath.Join(src, notebookConfSyncSuffix))
		if err != nil {
			return false, err
		}
		cfg := decodeSyncNotebookConf(data)
		if cfg == nil || cfg.Encrypted || cfg.BoxCrypt != nil || cfg.Name == "" {
			return false, nil
		}
		for _, path := range docs {
			doc, readErr := filelock.ReadFile(filepath.Join(util.DataDir, path))
			if readErr != nil {
				return false, readErr
			}
			var root struct{ ID, Type string }
			if json.Unmarshal(bytes.TrimPrefix(doc, []byte("\xef\xbb\xbf")), &root) != nil ||
				root.Type != "NodeDocument" || root.ID != strings.TrimSuffix(filepath.Base(path), ".sy") {
				return false, nil
			}
		}
		return installMissingSyncNotebookConf(filepath.Join(util.DataDir, id, notebookConfSyncSuffix), data)
	}
	return false, nil
}

func installMissingSyncNotebookConf(dst string, data []byte) (bool, error) {
	dir := filepath.Dir(dst)
	if err := os.Mkdir(dir, 0755); err != nil {
		if !os.IsExist(err) {
			return false, err
		}
		if info, statErr := os.Lstat(dir); statErr != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
			return false, statErr
		}
	}
	// 不覆盖签出后重新创建的配置，写入失败也只清理本次创建的文件。
	filelock.Lock(dst)
	defer filelock.Unlock(dst)
	file, err := os.OpenFile(dst, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0644)
	if err != nil {
		if os.IsExist(err) {
			return false, nil
		}
		return false, err
	}
	created, _ := file.Stat()
	_, err = file.Write(data)
	if err = errors.Join(err, file.Sync(), file.Close()); err != nil {
		if current, statErr := os.Lstat(dst); statErr == nil && created != nil && os.SameFile(created, current) {
			err = errors.Join(err, os.Remove(dst))
		}
		return false, err
	}
	return true, nil
}

func snapshotSyncNotebookConfs(files []*entity.File, previous map[string][]byte) {
	for _, file := range files {
		boxID := syncNotebookConfBoxID(file.Path)
		if boxID == "" {
			continue
		}
		data, err := filelock.ReadFile(filepath.Join(util.DataDir, boxID, notebookConfSyncSuffix))
		if err != nil {
			delete(previous, boxID)
			continue
		}
		previous[boxID] = data
	}
}

func decodeSyncNotebookConf(data []byte) *conf.BoxConf {
	data = bytes.TrimSpace(data)
	if len(data) == 0 || data[0] != '{' {
		return nil
	}
	boxConf := conf.NewBoxConf()
	if err := json.Unmarshal(data, boxConf); err != nil {
		return nil
	}
	return boxConf
}

func classifySyncedNotebookConf(boxID string, previous []byte) syncedNotebookConfChange {
	rebuild := syncedNotebookConfChange{unindex: true, index: true}
	before := decodeSyncNotebookConf(previous)
	if before == nil {
		return rebuild
	}
	data, err := filelock.ReadFile(filepath.Join(util.DataDir, boxID, notebookConfSyncSuffix))
	if err != nil {
		return rebuild
	}
	after := decodeSyncNotebookConf(data)
	if after == nil || before.Encrypted != after.Encrypted || !reflect.DeepEqual(before.BoxCrypt, after.BoxCrypt) {
		return rebuild
	}
	if after.Encrypted {
		if err := validateBoxEncryption(after.BoxCrypt); err != nil {
			return rebuild
		}
		if dek, ok := cachedDEKCopy(boxID); ok {
			defer zeroAndClear(dek)
			verified := *after
			if err := decryptBoxMetadata(boxID, &verified, dek); err != nil {
				return rebuild
			}
		}
	} else if after.BoxCrypt != nil || IsEncryptedBox(boxID) {
		return rebuild
	}
	if before.Closed != after.Closed {
		closed := !after.Encrypted && after.Closed
		return syncedNotebookConfChange{unindex: true, index: !closed, closed: closed}
	}
	if !reflect.DeepEqual(before.Extra, after.Extra) {
		before.Extra, after.Extra = nil, nil
		if reflect.DeepEqual(before, after) {
			logging.LogDebugf("synced unknown notebook configuration fields [box=%s]", boxID)
		}
	}
	return syncedNotebookConfChange{
		closed: !after.Encrypted && after.Closed,
		name:   before.Name != after.Name,
		icon:   !after.Encrypted && filterBoxIcon(before.Icon) != filterBoxIcon(after.Icon),
		sort:   !after.Encrypted && before.Sort != after.Sort,
	}
}
