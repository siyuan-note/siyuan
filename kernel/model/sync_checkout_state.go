// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"sync/atomic"
	"time"

	"github.com/olahol/melody"
	"github.com/siyuan-note/dejavu"
	"github.com/siyuan-note/dejavu/entity"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/cache"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/util"
)

var syncCheckoutRevision atomic.Int64

var errSyncCheckoutBusy = errors.New("sync checkout write admission is busy")
var errSyncWorkspaceBusy = fmt.Errorf("%w: workspace write lock unavailable", errSyncCheckoutBusy)
var errSyncCheckoutTimeout = errors.New("sync checkout preparing: window confirmation timed out")
var errSyncCheckoutUnsaved = errors.New("sync checkout preparing: window could not save pending edits")

// 仓库事件仅更新发起操作的任务，其他仓库的快照或资源下载仍使用各自的消息通道。
func repoProgressContext(repo *dejavu.Repo, ctx map[string]any) map[string]any {
	activeSyncCheckout.Lock()
	defer activeSyncCheckout.Unlock()
	if task := activeSyncCheckout.task; task != nil && task.repo == repo {
		ctx["syncCheckoutTask"] = task
	}
	return ctx
}

func pushRepoProgress(ctx map[string]any, message string) {
	if task, ok := ctx["syncCheckoutTask"].(*syncCheckoutTask); ok {
		task.Lock()
		if !task.indexing && task.phase != "done" && (task.message != message || task.progress.Path != "") {
			task.progress = dejavu.CheckoutProgress{}
			task.sentProgress = dejavu.CheckoutProgress{}
			task.message = message
			// 后台上传沿用解除编辑保护时的版本，窗口只需刷新一次已改动的文档。
			if task.phase != "background" {
				task.revision = syncCheckoutRevision.Add(1)
			}
		}
		task.Unlock()
	}
	util.ContextPushMsg(ctx, message)
}

func (task *syncCheckoutTask) beginIndexing() {
	task.Lock()
	defer task.Unlock()
	task.indexing = true
	task.message = Conf.Language(436)
	task.revision = syncCheckoutRevision.Add(1)
	task.broadcastLocked(syncCheckoutProgressOnly)
}

func updateSyncCheckoutIndexMessage(message string) {
	activeSyncCheckout.Lock()
	defer activeSyncCheckout.Unlock()
	if task := activeSyncCheckout.task; task != nil {
		task.Lock()
		defer task.Unlock()
		if task.indexing && task.message != message {
			task.message = message
			task.revision = syncCheckoutRevision.Add(1)
		}
	}
}

type syncCheckoutClient struct {
	token     string
	confirmed bool
}

// GetSyncCheckout 同步任务快照与结束版本，避免重连后继续使用过期的编辑阻断状态。
func GetSyncCheckout(appID, clientID string) apicontract.SyncCheckoutSnapshot {
	activeSyncCheckout.Lock()
	defer activeSyncCheckout.Unlock()
	result := apicontract.SyncCheckoutSnapshot{KernelID: KernelID, Revision: syncCheckoutRevision.Load()}
	if task := activeSyncCheckout.task; task != nil {
		task.Lock()
		defer task.Unlock()
		state := task.snapshotLocked(true)
		result.Revision = state.Revision
		for session, client := range task.clients {
			app, _ := session.Get("app")
			id, _ := session.Get("id")
			if app == appID && id == clientID {
				state.Token = client.token
				break
			}
		}
		result.Task = &state
	}
	return result
}

func (task *syncCheckoutTask) snapshotLocked(includeRoots bool) apicontract.SyncCheckoutState {
	state := apicontract.SyncCheckoutState{TaskID: task.id, Revision: task.revision, Phase: task.phase,
		Blocking: task.phase != "background" && task.phase != "done", Canceling: task.canceling,
		Current: task.progress.Written, Total: task.progress.Size, Message: task.message,
		UpsertRootIDs: []string{}, RemoveRootIDs: []string{}}
	if task.indexing {
		state.Current, state.Total = 0, 0
	}
	if !includeRoots {
		return state
	}
	roots := map[string]bool{}
	if task.phase == "background" || task.phase == "done" {
		for id, upsert := range task.refreshedRoots {
			roots[id] = upsert
		}
	}
	for path := range task.removes {
		if id := checkoutDocumentID(path); id != "" {
			roots[id] = false
		}
	}
	for path := range task.upserts {
		if id := checkoutDocumentID(path); id != "" {
			roots[id] = true
		}
	}
	for id, upsert := range roots {
		if upsert {
			state.UpsertRootIDs = append(state.UpsertRootIDs, id)
		} else {
			state.RemoveRootIDs = append(state.RemoveRootIDs, id)
		}
	}
	return state
}

func ConfirmSyncCheckout(taskID, token string, saved bool) bool {
	activeSyncCheckout.Lock()
	defer activeSyncCheckout.Unlock()
	task := activeSyncCheckout.task
	if task == nil || task.id != taskID {
		return false
	}
	task.Lock()
	defer task.Unlock()
	if task.phase != "preparing" {
		return false
	}
	for _, client := range task.clients {
		if client.token != token {
			continue
		}
		if !client.confirmed {
			client.confirmed = true
			task.confirmations <- saved
		}
		return true
	}
	return false
}

func IsSyncCheckoutApplying() bool {
	activeSyncCheckout.Lock()
	defer activeSyncCheckout.Unlock()
	if task := activeSyncCheckout.task; task != nil {
		task.Lock()
		defer task.Unlock()
		return task.phase == "applying"
	}
	return false
}

func (task *syncCheckoutTask) prepareApply() error {
	return task.prepareWriteProtection(true)
}

// prepareWriteProtection 先排空各窗口输入，再取得既有写接口和编辑事务的串行区。
func (task *syncCheckoutTask) prepareWriteProtection(deferForRecovery bool) error {
	if err := task.ctx.Err(); err != nil {
		return err
	}
	task.Lock()
	if task.phase == "applying" {
		task.Unlock()
		return nil
	}
	task.Unlock()
	if deferForRecovery && sql.IndexRecoveryPending() {
		return fmt.Errorf("%w: index recovery pending", errSyncCheckoutBusy)
	}
	var sessions []*melody.Session
	for {
		if err := waitForSyncUI(task.ctx, false, false); err != nil {
			return err
		}
		// 等待正在停止的内核插件保存数据，它们有时限，可能就是本次同步上一次写入后重新启动的。此后到取得写锁之前，不再开始停止插件。
		// onunload 不能等待需要同步锁的操作，例如发起同步，否则会一直等到超过时限。
		if err := lockAssetRelink(task.ctx, &workspaceKeepAccess); err != nil {
			return err
		}
		// 就绪检查后仍可能接入新窗口，确认超时只约束这次取得的已就绪会话。等待插件期间窗口可能关闭或重新加载，因此在这之后读取。
		sessions = util.SessionsByType("main")
		ready := true
		for _, session := range sessions {
			ready = ready && util.IsSessionReady(session)
		}
		if ready {
			break
		}
		workspaceKeepAccess.Unlock() // 等待窗口就绪没有时限，不能同时持有
	}
	defer workspaceKeepAccess.Unlock()
	task.Lock()
	task.phase, task.revision = "preparing", syncCheckoutRevision.Add(1)
	task.clients = map[*melody.Session]*syncCheckoutClient{}
	task.confirmations = make(chan bool, len(sessions))
	for _, session := range sessions {
		task.clients[session] = &syncCheckoutClient{token: util.RandString(32)}
	}
	task.Unlock()
	task.push()
	ctx, cancel := context.WithTimeout(task.ctx, 15*time.Second)
	defer cancel()
	for range sessions {
		select {
		case saved := <-task.confirmations:
			if !saved {
				return errSyncCheckoutUnsaved
			}
		case <-ctx.Done():
			if task.ctx.Err() != nil {
				return task.ctx.Err()
			}
			task.Lock()
			var pending []string
			for session, client := range task.clients {
				if !client.confirmed {
					app, _ := session.Get("app")
					id, _ := session.Get("id")
					pending = append(pending, fmt.Sprintf("app=%q id=%q", app, id))
				}
			}
			task.Unlock()
			sort.Strings(pending)
			return fmt.Errorf("%w: %v", errSyncCheckoutTimeout, pending)
		}
	}
	// 窗口确认保存时，已提交的写请求可能还在收尾。只短暂重试，避免与等待同步锁的请求相互阻塞。
	if !dataImportAccess.TryLock() {
		wait, stop := context.WithTimeout(ctx, 200*time.Millisecond)
		err := lockAssetRelink(wait, &dataImportAccess)
		stop()
		if err != nil {
			if task.ctx.Err() != nil {
				return task.ctx.Err()
			}
			return errSyncWorkspaceBusy
		}
	}
	// 等待期间可能取消同步或接入新窗口，不能沿用之前的保存确认。
	if err := task.ctx.Err(); err != nil {
		dataImportAccess.Unlock()
		return err
	}
	if err := checkDataImportRecovery(); err != nil {
		dataImportAccess.Unlock()
		return err
	}
	for _, current := range util.SessionsByType("main") {
		if task.clients[current] == nil {
			dataImportAccess.Unlock()
			return fmt.Errorf("%w: main session changed", errSyncCheckoutBusy)
		}
	}
	task.Lock()
	task.releaseWrites = dataImportAccess.Unlock
	task.phase, task.revision = "applying", syncCheckoutRevision.Add(1)
	task.Unlock()
	if err := lockAssetRelink(ctx, &flushLock); err != nil {
		return err
	}
	finishDocTreeChange := cache.BeginDocTreeMutation("")
	task.releaseWrites = func() { finishDocTreeChange(); flushLock.Unlock(); dataImportAccess.Unlock() }
	for _, tx := range takeQueuedTransactions() {
		flushTx(tx)
	}
	task.push()
	return task.ctx.Err()
}

// completeApply 在后续上传开始前完成本批索引恢复，并允许前端刷新后继续编辑。
func (task *syncCheckoutTask) completeApply() {
	task.Lock()
	if task.phase != "applying" {
		task.Unlock()
		return
	}
	changes := &dejavu.MergeResult{Time: time.Now()}
	for _, file := range task.upserts {
		changes.Upserts = append(changes.Upserts, file)
	}
	for _, file := range task.removes {
		changes.Removes = append(changes.Removes, file)
	}
	previousNotebookConfs := task.previousNotebookConfs
	task.Unlock()
	if changes.DataChanged() {
		task.beginIndexing()
		calcPetalDiff(task.beforePetals, changes)
		processSyncMergeResult(false, false, changes, &dejavu.TrafficStat{}, "c", 0, true, previousNotebookConfs)
		task.beforePetals = getPetals() // 一次同步可能多次写入，例如先恢复中断的下载，每次只与上一次写入后的状态比较
	}
	task.Lock()
	if task.indexedPaths == nil {
		task.indexedPaths = map[string]bool{}
	}
	if task.refreshedRoots == nil {
		task.refreshedRoots = map[string]bool{}
	}
	// 文档移动会同时删除旧路径、写入新路径，最终仍存在的根文档按更新处理。
	for _, file := range changes.Removes {
		task.indexedPaths[file.Path] = true
		if id := checkoutDocumentID(file.Path); id != "" {
			task.refreshedRoots[id] = false
		}
	}
	for _, file := range changes.Upserts {
		task.indexedPaths[file.Path] = true
		if id := checkoutDocumentID(file.Path); id != "" {
			task.refreshedRoots[id] = true
		}
	}
	task.upserts, task.removes = map[string]*entity.File{}, map[string]*entity.File{}
	clear(task.previousNotebookConfs)
	if task.releaseWrites != nil {
		task.releaseWrites()
		task.releaseWrites = nil
	}
	task.phase, task.revision = "background", syncCheckoutRevision.Add(1)
	task.indexing = false
	task.progress, task.sentProgress = dejavu.CheckoutProgress{}, dejavu.CheckoutProgress{}
	task.message = Conf.Language(81)
	task.broadcastLocked(0)
	task.Unlock()
}

func syncCheckoutUnindexed(changes *dejavu.MergeResult) *dejavu.MergeResult {
	activeSyncCheckout.Lock()
	defer activeSyncCheckout.Unlock()
	task := activeSyncCheckout.task
	if task == nil {
		return changes
	}
	task.Lock()
	defer task.Unlock()
	filtered := *changes
	filtered.Upserts, filtered.Removes = nil, nil
	for _, file := range changes.Upserts {
		if !task.indexedPaths[file.Path] {
			filtered.Upserts = append(filtered.Upserts, file)
		}
	}
	for _, file := range changes.Removes {
		if !task.indexedPaths[file.Path] {
			filtered.Removes = append(filtered.Removes, file)
		}
	}
	return &filtered
}

// reconcileSyncCheckoutChanges 历史恢复记录也必须在保存输入及写保护下更新索引。
func reconcileSyncCheckoutChanges(changes *dejavu.MergeResult) (bool, error) {
	activeSyncCheckout.Lock()
	task := activeSyncCheckout.task
	activeSyncCheckout.Unlock()
	if task == nil || !changes.DataChanged() {
		return task != nil, nil
	}
	if !IsSyncCheckoutApplying() {
		if err := task.prepareApply(); err != nil {
			return true, err
		}
	}
	task.Lock()
	for _, file := range changes.Upserts {
		task.upserts[file.Path] = file
		delete(task.removes, file.Path)
		if boxID := syncNotebookConfBoxID(file.Path); boxID != "" {
			delete(task.previousNotebookConfs, boxID)
		}
	}
	for _, file := range changes.Removes {
		task.removes[file.Path] = file
		delete(task.upserts, file.Path)
	}
	task.Unlock()
	task.completeApply()
	return true, nil
}
