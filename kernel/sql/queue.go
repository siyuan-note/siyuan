// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package sql

import (
	"database/sql"
	"errors"
	"fmt"
	"os"
	"reflect"
	"runtime/debug"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/88250/lute"
	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
	"github.com/siyuan-note/eventbus"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/cache"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/task"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

var (
	operationQueue []*dbQueueOperation
	dbQueueLock    = sync.Mutex{}
	dbQueueCond    = sync.NewCond(&dbQueueLock)
)

const indexRecoveryBatchSize = 512

type dbQueueOperation struct {
	inQueueTime                   time.Time
	action                        string      // upsert/delete/delete_id/rename/move/delete_box/delete_box_refs/index/delete_ids/update_block_content/delete_assets/index_node
	indexTree                     *parse.Tree // index/rename/move
	upsertTree                    *parse.Tree // upsert/update_refs/delete_refs
	indexChanges                  *TreeIndexChanges
	removeTreeBox, removeTreePath string   // delete
	removeTreeID                  string   // delete_id
	removeTreeIDs                 []string // delete_ids
	box                           string   // delete_box/delete_box_refs/index/index_node
	block                         *Block   // update_block_content
	id                            string   // index_node
	removeAssetHashes             []string // delete_assets
	refreshDefIDs                 []string // refresh_def_refs
	recoveryEntry                 *indexEntry
	recoveryEnd                   int64
	recoveredIndex                bool
	repairedEmbed                 *indexQueueRepair
}

type indexQueueRepair struct {
	box, path, rootID, embedID string
}

func (repair *indexQueueRepair) currentLocation() bool {
	source := treenode.GetBlockTreeInBox(repair.embedID, repair.box)
	return source != nil && source.BoxID == repair.box && source.Path == repair.path && source.RootID == repair.rootID &&
		!isIndexIgnored(&parse.Tree{Box: repair.box, Path: repair.path})
}

func (repair *indexQueueRepair) matches(block *Block) bool {
	return block != nil && block.Box == repair.box && block.Path == repair.path && block.RootID == repair.rootID &&
		repair.currentLocation() && isServerEmbedQuery(embedBlockQueryStatement(block))
}

type backlinkIndexChange struct {
	rootIDs map[string]struct{}
	changed bool
	full    bool
}

func newBacklinkIndexChange() *backlinkIndexChange {
	return &backlinkIndexChange{rootIDs: map[string]struct{}{}}
}

func (change *backlinkIndexChange) addRootID(rootID string) {
	if rootID == "" {
		change.full = true
		return
	}
	change.rootIDs[rootID] = struct{}{}
}

func (change *backlinkIndexChange) addOperation(op *dbQueueOperation) {
	switch op.action {
	case "index", "rename", "rename_doc", "move":
		change.changed = true
		if op.indexTree == nil {
			change.full = true
		} else {
			change.addRootID(op.indexTree.ID)
		}
	case "upsert", "update_refs", "delete_refs":
		change.changed = true
		if op.upsertTree == nil {
			change.full = true
		} else {
			change.addRootID(op.upsertTree.ID)
		}
	case "update_block_content":
		change.changed = true
		if op.block == nil {
			change.full = true
		} else {
			change.addRootID(op.block.RootID)
		}
	case "delete_id":
		change.changed = true
		change.addRootID(op.removeTreeID)
	case "delete_ids":
		change.changed = true
		for _, rootID := range op.removeTreeIDs {
			change.addRootID(rootID)
		}
	case "index_node":
		change.changed = true
		if bt := treenode.GetBlockTree(op.id); bt != nil {
			change.addRootID(bt.RootID)
		} else {
			change.full = true
		}
	case "delete", "delete_box", "delete_box_refs", "refresh_def_refs":
		change.changed = true
		change.full = true
	}
}

func (change *backlinkIndexChange) data() map[string]any {
	rootIDs := make([]string, 0, len(change.rootIDs))
	for rootID := range change.rootIDs {
		rootIDs = append(rootIDs, rootID)
	}
	sort.Strings(rootIDs)
	return map[string]any{
		"rootIDs":         rootIDs,
		"backlinkChanged": change.changed,
		"backlinkFull":    change.full,
	}
}

// boxID 从 op 提取目标 boxID，供 beginTxForBox 路由到加密 db 或全局 db。
// delete_ids/delete_assets 无 box 上下文，返回空串 → 走全局 db。
func (op *dbQueueOperation) boxID() string {
	if op.recoveryEntry != nil {
		return op.recoveryEntry.Box
	}
	switch op.action {
	case "index", "rename", "rename_doc", "move":
		if op.indexTree != nil {
			return op.indexTree.Box
		}
	case "upsert", "update_refs", "delete_refs":
		if op.upsertTree != nil {
			return op.upsertTree.Box
		}
	case "delete", "delete_id":
		return op.removeTreeBox
	case "delete_box", "delete_box_refs", "index_node", "refresh_def_refs":
		return op.box
	case "update_block_content":
		if op.block != nil {
			return op.block.Box
		}
	}
	return ""
}

func FlushTxJob() {
	if IndexRecoveryPending() {
		// 历史索引恢复在独立任务中分批执行，重建索引等串行任务可以在批次之间取得执行锁。
		task.AppendAsyncTaskWithDelay(task.DatabaseIndexCommit, 0, FlushQueue)
		return
	}
	task.AppendTask(task.DatabaseIndexCommit, FlushQueue)
}

func WaitFlushTx() {
	dbQueueLock.Lock()
	defer dbQueueLock.Unlock()

	var printLog, lastPrintLog bool
	var i int

	for len(operationQueue) > 0 || flushingTx.Load() {
		if i == 0 {
			// 第一次等待时使用较短的超时
			dbQueueCond.Wait()
		} else {
			// 后续等待添加超时检测，用于打印警告日志
			timer := time.AfterFunc(50*time.Millisecond, func() {
				dbQueueCond.Broadcast()
			})
			dbQueueCond.Wait()
			timer.Stop()
		}

		i++
		if 200 < i && !printLog { // 10s 后打日志
			logging.LogWarnf("database is writing: \n%s", logging.ShortStack())
			printLog = true
		}
		if 1200 < i && !lastPrintLog { // 60s 后打日志
			logging.LogWarnf("database is still writing")
			lastPrintLog = true
		}
	}
}

func ClearQueue() {
	HPathRefreshLock.Lock()
	defer HPathRefreshLock.Unlock()
	initDatabaseLock.Lock()
	defer initDatabaseLock.Unlock()
	clearQueue()
}

func clearQueue() {
	dbQueueLock.Lock()
	defer dbQueueLock.Unlock()
	operationQueue = nil
	clearIndexQueueEntries()
	dbQueueCond.Broadcast()
}

var flushingTx = atomic.Bool{}

// IndexQueueIdle 在索引执行锁内检查队列，避免把已取出但尚未提交的操作误判为空闲。
func IndexQueueIdle() bool {
	initDatabaseLock.Lock()
	defer initDatabaseLock.Unlock()
	dbQueueLock.Lock()
	defer dbQueueLock.Unlock()
	return len(operationQueue) == 0 && !flushingTx.Load()
}

func FlushQueue() {
	for flushQueueBatch() {
	}
}

func flushQueueBatch() (more bool) {
	timing := util.BeginPerformance("index.flush")
	timing.Stage("wait_lock")
	diagnostic := util.WatchOperation("flush database index", "wait for index lock")
	defer diagnostic.Finish()
	initDatabaseLock.Lock()
	defer initDatabaseLock.Unlock()

	diagnostic.Stage("take queued operations")
	timing.Stage("take_queue")
	var ops []*dbQueueOperation
	var recoveryEnds []int64
	if IndexRecoveryPending() {
		ops, recoveryEnds = takeIndexRecoveryBatch()
	}
	recovering := len(recoveryEnds) > 0
	var indexSnapshot int64
	if !recovering {
		ops, indexSnapshot = getOperations()
	}
	total := len(ops)
	if 1 > total && !flushingTx.Load() {
		return
	}
	defer timing.Finish()
	timing.Count("operations", int64(total))

	flushingTx.Store(true)
	backlinkChange := newBacklinkIndexChange()
	defer func() {
		var recovered int
		if recovering {
			diagnostic.Stage("persist index queue completion")
			for _, op := range ops {
				if op != nil {
					break
				}
				recovered++
			}
			if recovered > 0 {
				checkpointIndexRecovery(recoveryEnds[recovered-1])
			}
			if backlinkChange.changed {
				util.BroadcastByType("main", "databaseIndexCommit", 0, "", backlinkChange.data())
			}
		}

		// 中断或恢复失败时保留尚未完成的操作，并排在刷新期间追加的操作之前。
		dbQueueLock.Lock()
		defer dbQueueLock.Unlock()
		var pending []*dbQueueOperation
		for _, op := range ops {
			if op != nil {
				pending = append(pending, op)
			}
		}
		if len(pending) > 0 {
			operationQueue = append(pending, operationQueue...)
		}
		flushingTx.Store(false)
		// 通知等待的协程队列已刷新完成
		dbQueueCond.Broadcast()
		if recovered > 0 && indexRecoveryRemaining.Add(-int64(recovered)) == 0 && len(operationQueue) == 0 {
			more = false
			eventbus.Publish(eventbus.EvtSQLIndexFlushed)
		}
	}()

	start := time.Now()

	// logging.LogInfof("flushing database queue, total operations [%d]", total)

	context := map[string]any{eventbus.CtxPushMsg: eventbus.CtxPushMsgToStatusBar}
	if 512 < len(ops) {
		disableCache()
		defer enableCache()
	}

	groupOpsTotal := map[string]int{}
	for _, op := range ops {
		groupOpsTotal[op.action]++
	}
	if timing != nil {
		var oldest time.Time
		for _, op := range ops {
			if !op.inQueueTime.IsZero() && (oldest.IsZero() || op.inQueueTime.Before(oldest)) {
				oldest = op.inQueueTime
			}
		}
		if !oldest.IsZero() {
			timing.Count("oldest_wait_us", time.Since(oldest).Microseconds())
		}
	}

	groupOpsCurrent := map[string]int{}
	var recoveryLute *lute.Lute
	for i, op := range ops {
		if util.IsExiting.Load() {
			return
		}
		recovered := op.recoveryEntry != nil
		boxID := op.boxID()
		if IsEncryptedBoxFn != nil && IsEncryptedBoxFn(boxID) && GetEncryptedDB(boxID) == nil {
			// Locked notebooks rebuild derived indexes on mount. Obsolete live or
			// recovered work must not block indexing ordinary notebooks.
			ops[i] = nil
			continue
		}
		if recovered {
			if recoveryLute == nil {
				recoveryLute = lute.New()
			}
			repairScope := op.repairedEmbed
			if repairScope != nil && !repairScope.currentLocation() {
				ops[i] = nil
				continue
			}
			var err error
			op, err = indexEntryToOp(*op.recoveryEntry, recoveryLute, "recover index queue")
			if err != nil {
				if os.IsNotExist(err) {
					ops[i] = nil
					continue
				}
				// 损坏或认证失败的文档保留恢复记录，不能当作已处理而删除。
				logging.LogErrorf("recover index queue failed: %s", err)
				return
			}
			if repairScope != nil && !repairScope.matches(op.block) {
				ops[i] = nil
				continue
			}
		}

		diagnostic.Stage("begin " + op.action)
		timing.Stage("begin")
		tx, err := beginTxForBox(op.boxID())
		if err != nil {
			logging.LogWarnf("retain queue operation [%s] for box [%s]: %s", op.action, op.boxID(), err)
			return
		}

		groupOpsCurrent[op.action]++
		context["current"] = groupOpsCurrent[op.action]
		context["total"] = groupOpsTotal[op.action]
		diagnostic.Stage("execute " + op.action)
		timing.Stage("execute")
		context["docTreeRefsChanged"] = true
		repair, err := execOp(op, tx, context)
		if err != nil {
			tx.Rollback()
			closeTxPreparedStmts(tx)
			invalidateRefsCacheForOperation(op)
			logging.LogErrorf("queue operation [%s] failed: %s", op.action, err)
			return
		}

		diagnostic.Stage("commit " + op.action)
		timing.Stage("commit")
		finishDocTreeRefs := func() {}
		if changed, _ := context["docTreeRefsChanged"].(bool); changed {
			finishDocTreeRefs = cache.BeginDocTreeRefMutation()
		}
		if err = commitTx(tx); err != nil {
			finishDocTreeRefs()
			invalidateRefsCacheForOperation(op)
			logging.LogErrorf("commit tx failed: %s", err)
			return
		}
		invalidateRefsCacheForOperation(op)
		backlinkChange.addOperation(op)
		finishDocTreeRefs()
		if repair != nil {
			eventbus.Publish(eventbus.EvtEmbeddingDirty, repair.rootID)
			if repair.embedID != "" {
				// 嵌入查询等待修复事务提交，持久队列仍保留本项以便重新计算失败时重试。
				entry := indexEntry{Action: "update_block_content", Box: repair.box, ID: repair.embedID}
				recoveryEnd := ops[i].recoveryEnd
				ops[i] = newRecoveredIndexOperation(entry)
				ops[i].recoveryEnd = recoveryEnd
				ops[i].repairedEmbed = repair
				if err = refreshRepairedEmbed(entry, repair); err != nil {
					if !recovering {
						committed := newBacklinkIndexChange()
						committed.changed = true
						committed.addRootID(repair.rootID)
						util.BroadcastByType("main", "databaseIndexCommit", 0, "", committed.data())
					}
					logging.LogErrorf("queue operation [%s] failed after repairing index: %s", op.action, err)
					return
				}
			}
		}

		switch op.action {
		case "index":
			eventbus.Publish(eventbus.EvtEmbeddingDirty, op.indexTree.ID)
		case "upsert":
			eventbus.Publish(eventbus.EvtEmbeddingDirty, op.upsertTree.ID)
		case "update_block_content":
			eventbus.Publish(eventbus.EvtEmbeddingDirty, op.block.ID)
		case "index_node":
			eventbus.Publish(eventbus.EvtEmbeddingDirty, op.id)
		}
		// 切断已完成操作对文档树的引用，使批量处理期间的回收能够释放这些文档。
		ops[i] = nil
		op = nil

		if 16 < i && 0 == i%128 {
			debug.FreeOSMemory()
		}
	}

	if 128 < total {
		debug.FreeOSMemory()
	}

	elapsed := time.Since(start).Milliseconds()
	if 7000 < elapsed {
		logging.LogInfof("database op tx [%dms]", elapsed)
	}

	if recovering {
		return true
	}

	// Push database index commit event https://github.com/siyuan-note/siyuan/issues/8814
	diagnostic.Stage("notify index completion")
	timing.Stage("notify")
	util.BroadcastByType("main", "databaseIndexCommit", 0, "", backlinkChange.data())

	eventbus.Publish(eventbus.EvtSQLIndexFlushed)

	// 刷新期间追加的操作仍在内存队列中，磁盘队列仅用于进程重启恢复，不能在这里重复执行。
	diagnostic.Stage("persist index queue completion")
	timing.Stage("persist_queue")
	clearIndexQueue(indexSnapshot)
	return false
}

func invalidateRefsCacheForOperation(op *dbQueueOperation) {
	if op != nil && op.action == "refresh_def_refs" {
		for _, id := range op.refreshDefIDs {
			removeRefCacheByDefID(id)
		}
	}
	if nil != op && ("update_refs" == op.action || "delete_refs" == op.action) && nil != op.upsertTree {
		removeRefCacheByPath(op.upsertTree.Box, op.upsertTree.Path)
	}
}

func execOp(op *dbQueueOperation, tx *sql.Tx, context map[string]any) (repair *indexQueueRepair, err error) {
	// 排队中的内容快照保留编辑内容，但路径采用已经提交的文档元数据。
	currentOp := *op
	op = &currentOp
	if op.action == "rename_doc" {
		doc := treenode.GetBlockTreeInBox(op.indexTree.ID, op.indexTree.Box)
		if doc == nil || doc.BoxID != op.indexTree.Box || doc.Path != op.indexTree.Path {
			// 移动或删除后的文档由对应操作维护，旧重命名快照不能写回原路径。
			return nil, nil
		}
	}
	if op.indexTree != nil && op.action != "rename" {
		if op.indexTree, err = currentDocumentIndexSnapshot(op.indexTree); err != nil {
			return nil, err
		}
	}
	if op.upsertTree != nil && op.action == "upsert" {
		if op.upsertTree, err = currentDocumentIndexSnapshot(op.upsertTree); err != nil {
			return nil, err
		}
	}
	updateEmbeddings := func(stmt string, args ...any) error {
		// Encrypted notebooks do not participate in vector indexing and their
		// content database intentionally has no block_embeddings table.
		if GetEncryptedDB(op.boxID()) != nil {
			return nil
		}
		_, execErr := tx.Exec(stmt, args...)
		return execErr
	}
	switch op.action {
	case "index":
		if op.recoveredIndex {
			// 提交后、清理队列前发生中断时可能重放同一文档，先移除已有派生索引以保持幂等。
			if err = deleteByRootID(tx, op.indexTree.ID, context); err != nil {
				return
			}
		}
		err = indexTree(tx, op.indexTree, context)
	case "upsert":
		err = upsertTreeWithChanges(tx, op.upsertTree, context, op.indexChanges)
	case "delete":
		err = batchDeleteByPathPrefix(tx, op.removeTreeBox, op.removeTreePath)
		if nil == err {
			condition, args := documentPathPrefixCondition("path", op.removeTreeBox, op.removeTreePath)
			err = updateEmbeddings("DELETE FROM block_embeddings WHERE "+condition, args...)
		}
	case "delete_id":
		err = deleteByRootID(tx, op.removeTreeID, context)
		if nil == err {
			err = updateEmbeddings("DELETE FROM block_embeddings WHERE root_id = ?", op.removeTreeID)
		}
	case "delete_ids":
		err = batchDeleteByRootIDs(tx, op.removeTreeIDs, context)
		if nil == err {
			for _, rootID := range op.removeTreeIDs {
				if err = updateEmbeddings("DELETE FROM block_embeddings WHERE root_id = ?", rootID); err != nil {
					return
				}
			}
		}
	case "rename", "rename_doc":
		if op.action == "rename_doc" {
			err = execStmtTx(tx, "UPDATE blocks SET hpath = ? WHERE id = ? AND box = ? AND type = 'd'", op.indexTree.HPath, op.indexTree.ID, op.indexTree.Box)
		} else {
			// 保留既有磁盘队列的逐文档重命名恢复行为。
			err = batchUpdateHPath(tx, op.indexTree, context)
		}
		if err != nil {
			break
		}

		err = updateRootContent(tx, treenode.ReadDocumentTitle(op.indexTree.Root).Text, op.indexTree.Root.IALAttr("updated"), treenode.IALStr(op.indexTree.Root), op.indexTree.ID)
		if errors.Is(err, sql.ErrNoRows) {
			doc := treenode.GetBlockTreeInBox(op.indexTree.ID, op.indexTree.Box)
			if doc != nil && (doc.BoxID != op.indexTree.Box || doc.Path != op.indexTree.Path) {
				return nil, nil
			}
			var current *parse.Tree
			current, err = loadIndexRepairTree(op.indexTree.Box, op.indexTree.Path, op.indexTree.ID)
			if err != nil || current == nil || isIndexIgnored(current) {
				return
			}
			err = upsertTree(tx, current, context)
			if err != nil {
				return
			}
			repair = &indexQueueRepair{box: current.Box, path: current.Path, rootID: current.ID}
		}
		if nil == err {
			err = updateEmbeddings("UPDATE block_embeddings SET box = ?, path = ? WHERE root_id = ?", op.indexTree.Box, op.indexTree.Path, op.indexTree.ID)
		}
	case "move":
		err = batchUpdatePath(tx, op.indexTree, context)
		if nil == err {
			err = updateEmbeddings("UPDATE block_embeddings SET box = ?, path = ? WHERE root_id = ?", op.indexTree.Box, op.indexTree.Path, op.indexTree.ID)
		}
	case "delete_box":
		// 清理 box 的内容索引。事务由 beginTxForBox(op.boxID()) 按所属库路由：
		// 普通 box 落到全局 siyuan.db，加密笔记本落到其独立 content db，删除均生效。
		// 注意加密笔记本关闭时必须清空 content db 数据，否则下次 Mount 的全量 Index
		// 会用纯 INSERT 在无主键的 blocks 表上叠加重复行，导致搜索结果翻倍。
		err = deleteByBoxTx(tx, op.box)
		if nil == err {
			err = updateEmbeddings("DELETE FROM block_embeddings WHERE box = ?", op.box)
		}
	case "delete_box_refs":
		err = deleteRefsByBoxTx(tx, op.box)
	case "update_refs":
		err = upsertRefs(tx, op.upsertTree)
	case "delete_refs":
		err = deleteRefs(tx, op.upsertTree)
	case "refresh_def_refs":
		err = refreshDefinitionRefLocations(tx, op.box, op.refreshDefIDs)
	case "update_block_content":
		err = updateBlockContent(tx, op.block)
		if errors.Is(err, sql.ErrNoRows) {
			repair, err = repairMissingEmbedIndex(tx, op.block, context)
		}
	case "delete_assets":
		err = deleteAssetsByHashes(tx, op.removeAssetHashes)
	case "index_node":
		err = indexNode(tx, op.id, op.box)
	default:
		msg := fmt.Sprintf("unknown operation [%s]", op.action)
		logging.LogErrorf("%s", msg)
		err = errors.New(msg)
	}
	return
}

func IndexNodeQueue(id string) {
	boxID := ""
	if bt := treenode.GetBlockTree(id); bt != nil {
		boxID = bt.BoxID
	}
	IndexNodeInBoxQueue(id, boxID)
}

func IndexNodeInBoxQueue(id, boxID string) {
	dbQueueLock.Lock()
	defer dbQueueLock.Unlock()

	newOp := &dbQueueOperation{id: id, box: boxID, inQueueTime: time.Now(), action: "index_node"}
	for i, op := range operationQueue {
		if "index_node" == op.action && op.recoveryEntry == nil && op.id == id && op.box == boxID {
			replaceOperation(i, newOp)
			return
		}
	}
	appendOperation(newOp)
}

// RefreshDefinitionRefsQueue follows the committed source/target indexing
// operations. Recovery needs only stable IDs, never the reference source files.
func RefreshDefinitionRefsQueue(boxID string, ids []string) {
	if len(ids) == 0 {
		return
	}
	dbQueueLock.Lock()
	defer dbQueueLock.Unlock()
	appendOperation(&dbQueueOperation{action: "refresh_def_refs", box: boxID,
		refreshDefIDs: append([]string(nil), ids...), inQueueTime: time.Now()})
}

func refreshDefinitionRefLocations(tx *sql.Tx, boxID string, ids []string) error {
	for _, id := range ids {
		var parent, root, path string
		err := tx.QueryRow("SELECT parent_id, root_id, path FROM blocks WHERE id = ? AND box = ? LIMIT 1", id, boxID).Scan(&parent, &root, &path)
		if errors.Is(err, sql.ErrNoRows) {
			continue // A later deletion superseded the move.
		}
		if err != nil {
			return err
		}
		if err = execStmtTx(tx, "UPDATE refs SET def_block_parent_id = ?, def_block_root_id = ?, def_block_path = ? WHERE def_block_id = ?", parent, root, path, id); err != nil {
			return err
		}
	}
	return nil
}

func BatchRemoveAssetsQueue(hashes []string) {
	if 1 > len(hashes) {
		return
	}

	dbQueueLock.Lock()
	defer dbQueueLock.Unlock()

	newOp := &dbQueueOperation{removeAssetHashes: hashes, inQueueTime: time.Now(), action: "delete_assets"}
	appendOperation(newOp)
}

func UpdateBlockContentQueue(block *Block) {
	dbQueueLock.Lock()
	defer dbQueueLock.Unlock()

	newOp := &dbQueueOperation{block: block, inQueueTime: time.Now(), action: "update_block_content"}
	for i, op := range operationQueue {
		if "update_block_content" == op.action && op.recoveryEntry == nil && op.block.ID == block.ID && op.block.Box == block.Box {
			replaceOperation(i, newOp)
			return
		}
	}
	appendOperation(newOp)
}

func DeleteRefsTreeQueue(tree *parse.Tree) {
	dbQueueLock.Lock()
	defer dbQueueLock.Unlock()

	newOp := &dbQueueOperation{upsertTree: tree, inQueueTime: time.Now(), action: "delete_refs"}
	for i, op := range operationQueue {
		if "delete_refs" == op.action && op.upsertTree != nil && op.upsertTree.ID == tree.ID {
			replaceOperation(i, newOp)
			return
		}
	}
	appendOperation(newOp)
}

func UpdateRefsTreeQueue(tree *parse.Tree) {
	dbQueueLock.Lock()
	defer dbQueueLock.Unlock()

	newOp := &dbQueueOperation{upsertTree: tree, inQueueTime: time.Now(), action: "update_refs"}
	for i, op := range operationQueue {
		if "update_refs" == op.action && op.upsertTree != nil && op.upsertTree.ID == tree.ID {
			replaceOperation(i, newOp)
			return
		}
	}
	appendOperation(newOp)
}

func DeleteBoxRefsQueue(boxID string) {
	dbQueueLock.Lock()
	defer dbQueueLock.Unlock()

	newOp := &dbQueueOperation{box: boxID, inQueueTime: time.Now(), action: "delete_box_refs"}
	for i, op := range operationQueue {
		if "delete_box_refs" == op.action && op.recoveryEntry == nil && op.box == boxID {
			replaceOperation(i, newOp)
			return
		}
	}
	appendOperation(newOp)
}

func DeleteBoxQueue(boxID string) {
	dbQueueLock.Lock()
	defer dbQueueLock.Unlock()

	newOp := &dbQueueOperation{box: boxID, inQueueTime: time.Now(), action: "delete_box"}
	for i, op := range operationQueue {
		if "delete_box" == op.action && op.recoveryEntry == nil && op.box == boxID {
			replaceOperation(i, newOp)
			return
		}
	}
	appendOperation(newOp)
}

// 缺少派生行时，以磁盘中同一路径的文档为准，不能用旧队列的正文快照补树。
func loadIndexRepairTree(box, path, rootID string) (*parse.Tree, error) {
	tree, _, err := filesys.LoadTreeSnapshot(box, path, util.NewLute())
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if tree.ID != rootID {
		return nil, fmt.Errorf("index repair document [%s] does not match queued root [%s]", tree.ID, rootID)
	}
	return tree, nil
}

func repairMissingEmbedIndex(tx *sql.Tx, block *Block, context map[string]any) (*indexQueueRepair, error) {
	source := treenode.GetBlockTreeInBox(block.ID, block.Box)
	if source == nil || source.BoxID != block.Box || source.RootID != block.RootID {
		return nil, nil
	}
	tree, err := loadIndexRepairTree(block.Box, source.Path, block.RootID)
	if err != nil || tree == nil || isIndexIgnored(tree) {
		return nil, err
	}
	node := treenode.GetNodeInTree(tree, block.ID)
	if node == nil || node.Type != ast.NodeBlockQueryEmbed {
		return nil, nil
	}
	if err = upsertTree(tx, tree, context); err != nil {
		return nil, err
	}
	repair := &indexQueueRepair{box: tree.Box, path: tree.Path, rootID: tree.ID}
	if script := node.FirstChild; script != nil && strings.HasPrefix(strings.TrimSpace(script.TokensStr()), "//!js") {
		// JavaScript 结果来自渲染器，只在脚本未变化时保留本次待写入的结果。
		current, _ := buildBlockFromNode(node, tree)
		if block.Markdown == current.Markdown {
			current.Content = block.Content
			if err = updateBlockContent(tx, current); err != nil {
				return nil, err
			}
		}
	} else {
		repair.embedID = block.ID
	}
	return repair, nil
}

func refreshRepairedEmbed(entry indexEntry, repair *indexQueueRepair) error {
	if !repair.currentLocation() {
		return nil
	}
	op, err := indexEntryToOp(entry, util.NewLute(), "refresh repaired embed index")
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	if !repair.matches(op.block) {
		return nil
	}
	tx, err := beginTxForBox(entry.Box)
	if err != nil {
		return err
	}
	if err = updateBlockContent(tx, op.block); err != nil {
		tx.Rollback()
		closeTxPreparedStmts(tx)
		return err
	}
	return commitTx(tx)
}

func IndexTreeQueue(tree *parse.Tree) {
	dbQueueLock.Lock()
	defer dbQueueLock.Unlock()

	newOp := &dbQueueOperation{indexTree: tree, inQueueTime: time.Now(), action: "index"}
	for i, op := range operationQueue {
		if "index" == op.action && op.indexTree != nil && op.indexTree.ID == tree.ID { // 相同树则覆盖
			replaceOperation(i, newOp)
			return
		}
	}
	appendOperation(newOp)
}

func UpsertTreeQueue(tree *parse.Tree) {
	UpsertTreeQueueWithChanges(tree, nil)
}

// UpsertTreeQueueWithChanges 合并同一文档的影响集合；未知影响范围或有序操作边界保留完整更新。
func UpsertTreeQueueWithChanges(tree *parse.Tree, changes *TreeIndexChanges) {
	dbQueueLock.Lock()
	defer dbQueueLock.Unlock()

	newOp := &dbQueueOperation{upsertTree: tree, indexChanges: mergeTreeIndexChanges(changes, changes), inQueueTime: time.Now(), action: "upsert"}
	for i := len(operationQueue) - 1; i >= 0; i-- {
		op := operationQueue[i]
		if "upsert" == op.action && op.upsertTree != nil && op.upsertTree.Box == tree.Box && op.upsertTree.ID == tree.ID && op.upsertTree.Path == tree.Path {
			newOp.indexChanges = mergeTreeIndexChanges(op.indexChanges, newOp.indexChanges)
			newOp.inQueueTime = op.inQueueTime
			replaceOperation(i, newOp)
			return
		}
		// 删除、移动、重命名及其他索引操作不参与快照覆盖，保留原始执行顺序。
		if op.action != "upsert" && (op.boxID() == tree.Box || op.boxID() == "" || op.action == "delete_ids") ||
			op.action == "upsert" && op.upsertTree != nil && op.upsertTree.Box == tree.Box && op.upsertTree.ID == tree.ID {
			break
		}
	}
	appendOperation(newOp)
}

// RenameDocQueue 及时更新文档标题，内容块的路径副本由独立后台任务补齐。
func RenameDocQueue(tree *parse.Tree) {
	renameTreeQueue(tree, "rename_doc")
}

func renameTreeQueue(tree *parse.Tree, action string) {
	dbQueueLock.Lock()
	defer dbQueueLock.Unlock()

	newOp := &dbQueueOperation{
		indexTree:   tree,
		inQueueTime: time.Now(),
		action:      action,
	}
	for i, op := range operationQueue {
		if action == op.action && op.indexTree != nil && op.indexTree.Box == tree.Box && op.indexTree.ID == tree.ID {
			replaceOperation(i, newOp)
			return
		}
	}
	appendOperation(newOp)
}

func MoveTreeQueue(tree *parse.Tree) {
	dbQueueLock.Lock()
	defer dbQueueLock.Unlock()

	newOp := &dbQueueOperation{
		indexTree:   tree,
		inQueueTime: time.Now(),
		action:      "move",
	}
	for i, op := range operationQueue {
		if "move" == op.action && op.indexTree != nil && op.indexTree.ID == tree.ID { // 相同树则覆盖
			replaceOperation(i, newOp)
			return
		}
	}
	appendOperation(newOp)
}

func RemoveTreeQueue(boxID, rootID string) {
	dbQueueLock.Lock()
	defer dbQueueLock.Unlock()

	newOp := &dbQueueOperation{removeTreeBox: boxID, removeTreeID: rootID, inQueueTime: time.Now(), action: "delete_id"}
	for i, op := range operationQueue {
		if "delete_id" == op.action && op.removeTreeID == rootID {
			replaceOperation(i, newOp)
			return
		}
	}
	appendOperation(newOp)
}

func BatchRemoveTreeQueue(rootIDs []string) {
	if 1 > len(rootIDs) {
		return
	}

	dbQueueLock.Lock()
	defer dbQueueLock.Unlock()

	newOp := &dbQueueOperation{removeTreeIDs: rootIDs, inQueueTime: time.Now(), action: "delete_ids"}
	appendOperation(newOp)
}

func RemoveTreePathQueue(treeBox, treePathPrefix string) {
	dbQueueLock.Lock()
	defer dbQueueLock.Unlock()

	newOp := &dbQueueOperation{removeTreeBox: treeBox, removeTreePath: treePathPrefix, inQueueTime: time.Now(), action: "delete"}
	for i, op := range operationQueue {
		if "delete" == op.action && (op.removeTreeBox == treeBox && op.removeTreePath == treePathPrefix) {
			replaceOperation(i, newOp)
			return
		}
	}
	appendOperation(newOp)
}

func getOperations() (ops []*dbQueueOperation, indexSnapshot int64) {
	dbQueueLock.Lock()
	defer dbQueueLock.Unlock()

	ops = operationQueue
	operationQueue = nil
	indexSnapshot = indexQueueSize.Load()
	return
}

func takeIndexRecoveryBatch() (ops []*dbQueueOperation, journalEnds []int64) {
	dbQueueLock.Lock()
	defer dbQueueLock.Unlock()

	limit := min(len(operationQueue), indexRecoveryBatchSize)
	journalEnds = make([]int64, 0, limit)
	for _, op := range operationQueue[:limit] {
		if op.recoveryEnd == 0 {
			break
		}
		journalEnds = append(journalEnds, op.recoveryEnd)
	}
	n := len(journalEnds)
	ops = operationQueue[:n:n]
	operationQueue = operationQueue[n:]
	return
}

func appendOperation(op *dbQueueOperation) {
	operationQueue = append(operationQueue, op)
	recordIndexOperation(op)
	eventbus.Publish(eventbus.EvtSQLIndexChanged)
}

// Caller holds dbQueueLock. Preserve the latest recovery location when an
// in-memory operation is coalesced. Unchanged descriptors already reload the
// latest document from disk and do not need another journal entry.
func replaceOperation(index int, op *dbQueueOperation) {
	if operationQueue[index].recoveryEnd > 0 {
		appendOperation(op)
		return
	}
	previous := dbOpToIndexEntry(operationQueue[index])
	operationQueue[index] = op
	if !reflect.DeepEqual(previous, dbOpToIndexEntry(op)) {
		recordIndexOperation(op)
	}
}
