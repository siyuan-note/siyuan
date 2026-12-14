// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/88250/gulu"
	"github.com/88250/lute/ast"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

const (
	// dataWatchInterval 是文档源后台扫描间隔。扫描只读取目录项和 .sy 文件元数据，不读取正文。
	dataWatchInterval = 30 * time.Second
	// dataWatchBurstInterval 在发现变更后追加一次扫描，覆盖持续写入中的 git 签出。
	dataWatchBurstInterval = 3 * time.Second
	// dataWatchRemoveGrace 避免删除并重建文件时产生短暂的移除事件。
	dataWatchRemoveGrace = 2 * dataWatchInterval
	// dataWatchBoxRemoveGrace 等待更长时间再处理笔记本目录消失，兼容外接磁盘暂时不可用。
	dataWatchBoxRemoveGrace = 5 * time.Minute
	// dataWatchStateSaveInterval 限制快照落盘频率，减少后台磁盘写入。
	dataWatchStateSaveInterval = 10 * time.Minute
	dataWatchStateVersion      = 2
	dataWatchStateLimit        = 128 << 20
)

var (
	dataWatchMu   sync.Mutex
	dataWatchStop chan struct{}
	dataWatchDone chan struct{}
)

// dataWatchState 是跨启动保存的文档元数据快照。
type dataWatchState struct {
	Version int                           `json:"version"`
	Boxes   map[string]bool               `json:"boxes"` // 笔记本 ID -> 是否关闭
	Files   map[string]util.DataFileStamp `json:"files"`
}

type dataWatcher struct {
	stop chan struct{}

	stamps            map[string]util.DataFileStamp
	missingSince      map[string]time.Time
	boxes             map[string]bool // 笔记本 ID -> 是否关闭
	openBoxes         map[string]bool
	boxesMissingSince map[string]time.Time
	seedBoxes         map[string]bool

	stateLoaded    bool
	initialized    bool
	dirty          bool
	lastStateSaved time.Time
}

// WatchData 开始监听 data 目录中的外部文档变更。
func WatchData() {
	if util.IsMobileContainer() {
		return
	}

	CloseWatchData()

	stop := make(chan struct{})
	done := make(chan struct{})
	dataWatchMu.Lock()
	dataWatchStop, dataWatchDone = stop, done
	dataWatchMu.Unlock()

	watcher := &dataWatcher{
		stop:              stop,
		stamps:            map[string]util.DataFileStamp{},
		missingSince:      map[string]time.Time{},
		boxes:             map[string]bool{},
		openBoxes:         map[string]bool{},
		boxesMissingSince: map[string]time.Time{},
		seedBoxes:         map[string]bool{},
	}
	go func() {
		defer close(done)
		watcher.run()
	}()
	logging.LogInfof("watching data directory for external document changes, interval=%s", dataWatchInterval)
}

// CloseWatchData 停止后台扫描并保存最后一次快照。
func CloseWatchData() {
	dataWatchMu.Lock()
	stop, done := dataWatchStop, dataWatchDone
	dataWatchStop, dataWatchDone = nil, nil
	if nil != stop {
		close(stop)
	}
	dataWatchMu.Unlock()

	if nil == done {
		return
	}
	select {
	case <-done:
	case <-time.After(10 * time.Second):
		logging.LogWarnf("stop data watcher timed out")
	}
}

func (w *dataWatcher) run() {
	defer logging.Recover()

	w.loadState()
	w.scan()
	if !w.stateLoaded {
		w.saveState(true)
	}

	ticker := time.NewTicker(dataWatchInterval)
	defer ticker.Stop()
	for {
		select {
		case <-w.stop:
			w.saveState(true)
			return
		case <-ticker.C:
		}

		if w.scan() {
			w.saveState(true)
			// git 签出可能持续写入，发现变更后很快再扫描一次。
			select {
			case <-w.stop:
				w.saveState(true)
				return
			case <-time.After(dataWatchBurstInterval):
			}
			if w.scan() {
				w.saveState(true)
			}
			ticker.Reset(dataWatchInterval)
		} else if w.dirty && time.Since(w.lastStateSaved) >= dataWatchStateSaveInterval {
			w.saveState(true)
		}
	}
}

// scan 枚举打开的笔记本，比对上轮快照并增量更新索引。返回是否发现外部变更。
func (w *dataWatcher) scan() (changed bool) {
	if isSyncing.Load() || isBootSyncing.Load() {
		// 同步过程会自行更新索引并推送刷新事件，避免重复处理。
		return false
	}

	boxes, err := ListNotebooks()
	if err != nil {
		logging.LogWarnf("scan data directory for external changes failed: %s", err)
		return false
	}

	now := time.Now()
	currentBoxes := make(map[string]bool, len(boxes))
	for _, box := range boxes {
		currentBoxes[box.ID] = box.Closed
	}

	if !w.initialized && !w.stateLoaded {
		// 没有历史快照时以当前磁盘状态为基准，避免把已有笔记本当作新增笔记本或外部文档处理。
		for boxID, closed := range currentBoxes {
			w.boxes[boxID] = closed
			if !closed {
				w.seedBoxes[boxID] = true
			}
		}
	} else {
		for boxID, closed := range currentBoxes {
			prevClosed, known := w.boxes[boxID]
			if !known {
				w.boxes[boxID] = closed
				delete(w.boxesMissingSince, boxID)
				if !closed {
					// 新出现的笔记本在挂载/索引后以当前文件状态为基线。
					w.seedBoxes[boxID] = true
				}
				if w.handleNewBox(boxID, closed) {
					changed = true
				}
				continue
			}
			if prevClosed && !closed {
				// 笔记本可能由外部工具从不可用变为可用，确保已完成挂载和索引后再建立基线。
				if indexErr := ensureBoxIndexed(boxID); nil != indexErr {
					logging.LogWarnf("index externally opened notebook [%s] failed: %s", boxID, indexErr)
				} else {
					w.seedBoxes[boxID] = true
				}
			}
			w.boxes[boxID] = closed
			delete(w.boxesMissingSince, boxID)
		}
	}
	w.initialized = true

	for boxID := range w.boxes {
		if _, ok := currentBoxes[boxID]; ok {
			continue
		}
		since, ok := w.boxesMissingSince[boxID]
		if !ok {
			w.boxesMissingSince[boxID] = now
			continue
		}
		if now.Sub(since) < dataWatchBoxRemoveGrace {
			continue
		}
		if gulu.File.IsDir(filepath.Join(util.DataDir, boxID)) {
			// 目录仍在但笔记本暂时不可用（例如配置读取失败），保留索引继续等待。
			continue
		}

		delete(w.boxes, boxID)
		delete(w.boxesMissingSince, boxID)
		delete(w.openBoxes, boxID)
		for key := range w.stamps {
			if id, _, ok := parseDataWatchKey(key); ok && id == boxID {
				delete(w.stamps, key)
				delete(w.missingSince, key)
			}
		}
		databaseIndexDataLock.Lock()
		unindex(boxID)
		databaseIndexDataLock.Unlock()
		sql.FlushQueue()
		evt := util.NewCmdResult("removeBox", 0, util.PushModeBroadcast)
		evt.Data = map[string]any{"box": boxID}
		util.PushEvent(evt)
		logging.LogInfof("detected externally removed notebook [%s]", boxID)
		changed = true
	}

	current := map[string]util.DataFileStamp{}
	openBoxes := map[string]bool{}
	failedBoxes := map[string]bool{}
	for _, box := range boxes {
		if box.Closed {
			continue
		}
		openBoxes[box.ID] = true
		boxStamps, listErr := listBoxDocumentStamps(filepath.Join(util.DataDir, box.ID))
		if nil != listErr {
			logging.LogWarnf("list notebook [%s] documents for external changes failed: %s", box.ID, listErr)
			if !os.IsNotExist(listErr) {
				// 读取失败时保留上次快照，避免把临时 IO 错误当作文档删除。
				failedBoxes[box.ID] = true
			}
			continue
		}
		for rel, stamp := range boxStamps {
			current[box.ID+rel] = stamp
		}
	}

	// 关闭或暂时不可用的笔记本不参与比较，避免把未扫描的文件误判为删除。
	for key := range w.stamps {
		boxID, _, ok := parseDataWatchKey(key)
		if !ok || !openBoxes[boxID] {
			delete(w.stamps, key)
			delete(w.missingSince, key)
		}
	}
	for boxID := range w.seedBoxes {
		for key, stamp := range current {
			if id, _, ok := parseDataWatchKey(key); ok && id == boxID {
				w.stamps[key] = stamp
				delete(w.missingSince, key)
			}
		}
		delete(w.seedBoxes, boxID)
	}
	for key, stamp := range w.stamps {
		if boxID, _, ok := parseDataWatchKey(key); ok && failedBoxes[boxID] {
			current[key] = stamp
		}
	}
	for key := range w.missingSince {
		if boxID, _, ok := parseDataWatchKey(key); ok && failedBoxes[boxID] {
			delete(w.missingSince, key)
		}
	}

	changedKeys, removedKeys := diffDataWatchSnapshot(w.stamps, current, w.missingSince, now, dataWatchRemoveGrace)
	w.commitSnapshot(current, removedKeys)
	w.openBoxes = openBoxes

	upserts := w.filterChangedDataFiles(changedKeys, current)
	removes := filterRemovedDataFiles(removedKeys)
	var upsertRootIDs, removeRootIDs []string
	if 0 < len(removes) {
		removeRootIDs = removeIndexesWithoutStatus(removes)
	}
	if 0 < len(upserts) {
		upsertRootIDs = upsertIndexesWithoutStatus(upserts)
	}
	if 0 < len(upsertRootIDs)+len(removeRootIDs) {
		sql.FlushQueue()
		// 复用同步后的前端刷新事件，重载受影响的编辑器、文档树、大纲和反链。
		util.BroadcastByType("main", "syncMergeResult", 0, "", map[string]any{
			"upsertRootIDs": upsertRootIDs,
			"removeRootIDs": removeRootIDs,
		})
		logging.LogInfof("indexed external document changes [upsert=%d, remove=%d]", len(upsertRootIDs), len(removeRootIDs))
		changed = true
	}
	if changed {
		w.dirty = true
	}
	return changed
}

// commitSnapshot 用本轮扫描结果作为下轮基线，宽限期内缺失的文件继续保留，
// 否则下一轮无法判断它仍然缺失，删除将永远无法生效。
func (w *dataWatcher) commitSnapshot(current map[string]util.DataFileStamp, removed []string) {
	nextStamps := current
	for key := range w.missingSince {
		if stamp, ok := w.stamps[key]; ok {
			nextStamps[key] = stamp
		} else {
			delete(w.missingSince, key)
		}
	}
	for _, key := range removed {
		delete(nextStamps, key)
	}
	w.stamps = nextStamps
}

func (w *dataWatcher) handleNewBox(boxID string, closed bool) (changed bool) {
	if !closed {
		if indexErr := ensureBoxIndexed(boxID); nil != indexErr {
			logging.LogWarnf("mount externally added notebook [%s] failed: %s", boxID, indexErr)
			// 下轮扫描重新检测，避免笔记本永久停留在未索引状态。
			delete(w.boxes, boxID)
			delete(w.seedBoxes, boxID)
			return false
		}
	}

	box := Conf.GetBox(boxID)
	if nil == box {
		return false
	}
	evt := util.NewCmdResult("createnotebook", 0, util.PushModeBroadcast)
	evt.Data = map[string]any{"box": box}
	util.PushEvent(evt)
	logging.LogInfof("detected externally added notebook [%s]", boxID)
	return true
}

func ensureBoxIndexed(boxID string) (err error) {
	if hasIndexedDocuments(boxID) {
		return nil
	}

	var alreadyMount bool
	if alreadyMount, err = Mount(boxID); nil != err {
		return
	}
	if alreadyMount && !hasIndexedDocuments(boxID) {
		if box := Conf.Box(boxID); nil != box {
			box.Index()
		}
	}
	return nil
}

func (w *dataWatcher) filterChangedDataFiles(keys []string, current map[string]util.DataFileStamp) (ret []string) {
	for _, key := range keys {
		boxID, rel, ok := parseDataWatchKey(key)
		if !ok {
			continue
		}
		stamp, ok := current[key]
		if !ok {
			continue
		}

		absPath := filepath.Join(util.DataDir, filepath.FromSlash(key))
		if writeStamp, ok := util.DataFileWriteStamp(absPath); ok && writeStamp == stamp {
			// 内核自身写入，索引已由编辑事务更新。
			util.ForgetDataFileWrite(absPath)
			continue
		}
		info, err := os.Stat(absPath)
		if nil != err || util.DataFileStampOf(info) != stamp {
			// 文件仍在写入或本轮扫描后又被修改，下一轮再处理。
			continue
		}
		if documentUpdatedMatchesIndex(boxID, rel) {
			continue
		}
		ret = append(ret, "/"+key)
	}
	sort.Strings(ret)
	return
}

func filterRemovedDataFiles(keys []string) (ret []string) {
	for _, key := range keys {
		boxID, rel, ok := parseDataWatchKey(key)
		if !ok {
			continue
		}
		absPath := filepath.Join(util.DataDir, filepath.FromSlash(key))
		if _, err := os.Stat(absPath); nil == err {
			continue
		}
		rootID := util.GetTreeID(rel)
		bt := treenode.GetBlockTreeInBox(rootID, boxID)
		if nil == bt || bt.Path != rel {
			// 索引中已不存在或已指向新路径，无需重复移除。
			continue
		}
		ret = append(ret, "/"+key)
	}
	sort.Strings(ret)
	return
}

func documentUpdatedMatchesIndex(boxID, rel string) bool {
	updated, err := filesys.DocUpdated(filepath.Join(util.DataDir, filepath.FromSlash(boxID+rel)))
	if nil != err || "" == updated {
		return false
	}
	bt := treenode.GetBlockTreeInBox(util.GetTreeID(rel), boxID)
	return nil != bt && bt.Path == rel && bt.Updated == updated
}

func hasIndexedDocuments(boxID string) bool {
	return 0 < len(treenode.GetRootBlockIDsByBoxID(boxID))
}

// listBoxDocumentStamps 返回笔记本内文档源相对路径到元数据的映射，路径以 / 开头。
func listBoxDocumentStamps(boxDir string) (ret map[string]util.DataFileStamp, err error) {
	ret = map[string]util.DataFileStamp{}
	err = filepath.WalkDir(boxDir, func(absPath string, entry fs.DirEntry, walkErr error) error {
		if nil != walkErr {
			if errors.Is(walkErr, fs.ErrNotExist) {
				return nil
			}
			return walkErr
		}
		if entry.IsDir() {
			if absPath != boxDir && util.IsReservedFilename(entry.Name()) {
				return fs.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(entry.Name(), ".sy") ||
			!ast.IsNodeIDPattern(strings.TrimSuffix(entry.Name(), ".sy")) {
			return nil
		}
		info, infoErr := entry.Info()
		if nil != infoErr {
			// 目录枚举后条目可能被并发移动或删除。
			return nil
		}
		rel, relErr := filepath.Rel(boxDir, absPath)
		if nil != relErr {
			return nil
		}
		ret["/"+filepath.ToSlash(rel)] = util.DataFileStampOf(info)
		return nil
	})
	if errors.Is(err, fs.ErrNotExist) {
		err = nil
	}
	return
}

func diffDataWatchSnapshot(prev, current map[string]util.DataFileStamp, missingSince map[string]time.Time, now time.Time, removeGrace time.Duration) (changed, removed []string) {
	for key, stamp := range current {
		old, ok := prev[key]
		if !ok || old != stamp {
			changed = append(changed, key)
		}
		delete(missingSince, key)
	}
	for key := range prev {
		if _, ok := current[key]; ok {
			continue
		}
		since, ok := missingSince[key]
		if !ok {
			missingSince[key] = now
			continue
		}
		if now.Sub(since) >= removeGrace {
			removed = append(removed, key)
			delete(missingSince, key)
		}
	}
	sort.Strings(changed)
	sort.Strings(removed)
	return
}

func parseDataWatchKey(key string) (boxID, rel string, ok bool) {
	key = strings.TrimPrefix(filepath.ToSlash(key), "/")
	boxID, relSlash, found := strings.Cut(key, "/")
	if !found || !ast.IsNodeIDPattern(boxID) || "" == relSlash {
		return "", "", false
	}
	if !strings.HasSuffix(relSlash, ".sy") || strings.ContainsAny(relSlash, "\\\x00") {
		return "", "", false
	}
	rel = "/" + relSlash
	if path.Clean(rel) != rel {
		return "", "", false
	}
	return boxID, rel, true
}

func (w *dataWatcher) loadState() {
	statePath := filepath.Join(util.ConfDir, "data-watch.json")
	info, err := os.Stat(statePath)
	if nil != err || info.Size() > dataWatchStateLimit {
		return
	}
	data, err := os.ReadFile(statePath)
	if nil != err {
		logging.LogWarnf("read data watch state [%s] failed: %s", statePath, err)
		return
	}
	var state dataWatchState
	if err = json.Unmarshal(data, &state); nil != err {
		logging.LogWarnf("parse data watch state [%s] failed: %s", statePath, err)
		return
	}
	if dataWatchStateVersion != state.Version {
		return
	}
	if 0 == len(state.Files) && 0 == len(state.Boxes) {
		return
	}
	for key, stamp := range state.Files {
		if _, _, ok := parseDataWatchKey(key); ok {
			w.stamps[key] = stamp
		}
	}
	for boxID, closed := range state.Boxes {
		if ast.IsNodeIDPattern(boxID) {
			w.boxes[boxID] = closed
		}
	}
	for key := range w.stamps {
		if boxID, _, ok := parseDataWatchKey(key); ok {
			if _, exists := w.boxes[boxID]; !exists {
				w.boxes[boxID] = false
			}
		}
	}
	w.stateLoaded = true
}

func (w *dataWatcher) saveState(force bool) {
	if !force && time.Since(w.lastStateSaved) < dataWatchStateSaveInterval {
		return
	}
	if "" == util.ConfDir {
		return
	}

	state := dataWatchState{Version: dataWatchStateVersion, Boxes: w.boxes, Files: w.stamps}
	data, err := json.Marshal(state)
	if nil != err {
		logging.LogWarnf("marshal data watch state failed: %s", err)
		return
	}
	statePath := filepath.Join(util.ConfDir, "data-watch.json")
	if err = os.MkdirAll(util.ConfDir, 0755); nil != err {
		logging.LogWarnf("create data watch state directory failed: %s", err)
		return
	}
	if err = gulu.File.WriteFileSafer(statePath, data, 0600); nil != err {
		logging.LogWarnf("write data watch state [%s] failed: %s", statePath, err)
		return
	}
	w.lastStateSaved = time.Now()
	w.dirty = false
}
