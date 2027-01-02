// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/88250/gulu"
	"github.com/88250/lute"
	"github.com/88250/lute/ast"
	"github.com/88250/lute/editor"
	"github.com/88250/lute/parse"
	"github.com/siyuan-note/filelock"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/cache"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/task"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func IsMoveOutlineHeading(transactions *[]*Transaction) bool {
	for _, tx := range *transactions {
		for _, op := range tx.DoOperations {
			if "moveOutlineHeading" == op.Action {
				return true
			}
		}
	}
	return false
}

func FlushTxQueue() {
	diagnostic := util.WatchOperation("flush editing transactions", "wait for transaction queue")
	defer diagnostic.Finish()
	for 0 < txQueueSize() || isFlushing.Load() {
		time.Sleep(10 * time.Millisecond)
	}
}

// WaitForTransactions 等待已提交批次的写入、撤销记录和清理完成，不等待后续事务到达。
func WaitForTransactions(transactions []*Transaction) {
	diagnostic := util.WatchOperation("flush editing transactions", "wait for submitted transactions")
	defer diagnostic.Finish()
	for _, tx := range transactions {
		tx.WaitForCommit()
	}
}

// PerformTxSync 同步执行单笔事务并返回错误，供需要获知落盘结果的调用方使用。
// 与异步入队的 PerformTransactions 不同，这里直接持有 flushLock 串行执行 performTx，
// 失败时返回原始错误（不转成推送消息），调用方可以保留待处理数据或回滚状态。
func PerformTxSync(tx *Transaction) (err error) {
	completion := tx.prepareCommitWait()
	defer close(completion.done)
	defer logging.Recover()
	flushLock.Lock()
	isFlushing.Store(true)
	defer func() {
		isFlushing.Store(false)
		flushLock.Unlock()
	}()
	if !tx.isReplay && len(tx.DoOperations) == 1 && tx.DoOperations[0].Action == "convertList" {
		// 完整列表转换读取前先执行已排队编辑，确保各客户端的提交顺序一致。
		for _, queued := range takeQueuedTransactions() {
			flushTx(queued)
		}
	}
	return performTxSyncLocked(tx)
}

// WithTransactionHistory drains already queued edits before selecting a history entry.
// Selection, replay, stack finalization and its broadcast share the transaction execution lock.
// The callback must use execute instead of re-entering PerformTxSync.
func WithTransactionHistory[T any](action func(execute func(*Transaction) error) T) T {
	flushLock.Lock()
	isFlushing.Store(true)
	defer func() {
		isFlushing.Store(false)
		flushLock.Unlock()
	}()
	for _, queued := range takeQueuedTransactions() {
		flushTx(queued)
	}
	return action(func(tx *Transaction) error {
		completion := tx.prepareCommitWait()
		defer close(completion.done)
		return performTxSyncLocked(tx)
	})
}

func performTxSyncLocked(tx *Transaction) (err error) {
	// 初始化事务互斥锁（异步路径 PerformTransactions 在入队前初始化，同步路径这里补上）
	if nil == tx.m {
		tx.m = &sync.Mutex{}
	}
	if txErr := performTx(tx); nil != txErr {
		return txErr
	}
	return
}

var (
	txQueue     []*Transaction
	txQueueLock sync.Mutex
	flushLock   sync.RWMutex
	isFlushing  atomic.Bool
)

func init() {
	go flushQueue()
}

func flushQueue() {
	ticker := time.NewTicker(50 * time.Millisecond)
	defer ticker.Stop()
	for range ticker.C {
		flushLock.Lock()
		isFlushing.Store(true)
		transactions := takeQueuedTransactions()
		for _, tx := range transactions {
			flushTx(tx)
		}
		isFlushing.Store(false)
		flushLock.Unlock()
	}
}

func flushTx(tx *Transaction) {
	if completion := tx.completion.Load(); completion != nil {
		defer close(completion.done)
	}
	defer logging.Recover()

	start := time.Now()
	if txErr := performTx(tx); nil != txErr {
		handleTxErr(tx, txErr)
	}
	elapsed := time.Since(start).Milliseconds()
	if 0 < len(tx.DoOperations) {
		if 2000 < elapsed {
			logging.LogWarnf("op tx [%dms]", elapsed)
		}
	}
}

// handleTxErr 按错误码处理事务失败：状态异常提示、界面重载或记录致命日志。
// 异步队列与同步执行共用本函数，避免同步路径丢失界面重载和提示。
func handleTxErr(tx *Transaction, txErr *TxErr) {
	switch txErr.code {
	case TxErrCodeSkipTx:
		// 操作已跳过，不弹状态异常
		return
	case TxErrCodeBlockNotFound, TxErrCodePushMsg:
		pushMsg := txErr.msg
		if pushMsg == "" {
			if TxErrCodeBlockNotFound == txErr.code {
				pushMsg = "Transaction failed: block not found"
			} else {
				pushMsg = "Transaction failed"
			}
		}
		if txErr.id != "" && !strings.Contains(pushMsg, txErr.id) {
			pushMsg += fmt.Sprintf(" [%s]", txErr.id)
		}
		util.PushTxErr(pushMsg, txErr.code, nil)
		return
	case TxErrCodeReloadUI:
		logging.LogErrorf("transaction failed and requires UI reload: %s", txErr.msg)
		util.ReloadUI()
		return
	case TxErrCodeDataIsSyncing:
		util.PushMsg(Conf.Language(222), 5000)
	case TxErrHandleAttributeView:
		util.PushMsg(attributeViewTransactionErrorMessage(txErr), 5000)
		logging.LogErrorf("handle attribute view failed: %s", txErr.msg)
	default:
		txData, _ := gulu.JSON.MarshalJSON(tx)
		logging.LogFatalf(logging.ExitCodeFatal, "transaction failed [%d]: %s\n  tx [%s]", txErr.code, txErr.msg, txData)
	}
}

func attributeViewTransactionErrorMessage(err error) string {
	var invalid *av.SubItemsValidationError
	if errors.As(err, &invalid) {
		if invalid.Kind == "cycle" {
			return fmt.Sprintf(Conf.language(460), invalid.ItemID)
		}
		return fmt.Sprintf(Conf.language(461), invalid.ItemID)
	}
	return Conf.language(258)
}

func PerformTransactions(transactions *[]*Transaction) {
	txQueueLock.Lock()
	defer txQueueLock.Unlock()
	for _, tx := range *transactions {
		tx.m = &sync.Mutex{}
		tx.prepareCommitWait()
		txQueue = append(txQueue, tx)
	}
	sort.SliceStable(txQueue, func(i, j int) bool {
		return txQueue[i].Timestamp < txQueue[j].Timestamp
	})
}

// PerformTransactionSync 先执行已排队编辑，再同步执行事务并返回实际错误，同时发送事务错误通知。
// 主动跳过的操作保持成功语义，结构校验或提交失败仍返回错误。
func PerformTransactionSync(transaction *Transaction) (err error) {
	completion := transaction.prepareCommitWait()
	defer close(completion.done)
	flushLock.Lock()
	isFlushing.Store(true)
	defer func() {
		isFlushing.Store(false)
		flushLock.Unlock()
	}()

	// 先处理已入队的修改，确保目标校验和执行使用一致的文档状态。
	for _, queued := range takeQueuedTransactions() {
		flushTx(queued)
	}

	if err = performTxSyncLocked(transaction); nil != err {
		if transaction.storedAutomation != nil && (errors.Is(err, ErrAutomaticHTTPObsolete) ||
			errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded)) {
			return err
		}
		if txErr, ok := err.(*TxErr); ok {
			handleTxErr(transaction, txErr)
			if txErr.code == TxErrCodeSkipTx {
				return nil
			}
		}
	}
	return
}

func takeQueuedTransactions() (ret []*Transaction) {
	txQueueLock.Lock()
	defer txQueueLock.Unlock()
	ret = txQueue
	txQueue = nil
	return
}

func txQueueSize() int {
	txQueueLock.Lock()
	defer txQueueLock.Unlock()
	return len(txQueue)
}

const (
	TxErrCodeBlockNotFound   = 0
	TxErrCodeDataIsSyncing   = 1
	TxErrCodeWriteTree       = 2
	TxErrHandleAttributeView = 3
	TxErrCodePushMsg         = 4
	TxErrCodeSkipTx          = 5 // 操作被跳过，不弹状态异常
	TxErrCodeReloadUI        = 6 // 事务已回滚，重新加载界面以恢复前后端一致状态
)

type TxErr struct {
	code  int
	msg   string
	id    string
	cause error
}

func (e *TxErr) Unwrap() error { return e.cause }

// Error 实现 error 接口，供跨包（如 undo API）读取事务错误信息。
func (e *TxErr) Error() string {
	if "" != e.id {
		return e.msg + " [" + e.id + "]"
	}
	return e.msg
}

// Code 返回事务错误码。
func (e *TxErr) Code() int {
	return e.code
}

func performTx(tx *Transaction) (ret *TxErr) {
	defer func() { tx.globalAttributes = nil }()
	if 1 > len(tx.DoOperations) && tx.storedAutomation == nil {
		return
	}
	timing := util.BeginPerformance("transaction")
	timing.Count("operations", int64(len(tx.DoOperations)))
	defer timing.Finish()
	diagnostic := util.WatchOperation("editing transaction", "begin transaction")
	defer diagnostic.Finish()

	//os.MkdirAll("pprof", 0755)
	//cpuProfile, _ := os.Create("pprof/cpu_profile_tx")
	//pprof.StartCPUProfile(cpuProfile)
	//defer pprof.StopCPUProfile()

	var err error
	if err = tx.begin(); err != nil {
		if strings.Contains(err.Error(), "database is closed") {
			return
		}
		logging.LogErrorf("begin tx failed: %s", err)
		ret = &TxErr{code: TxErrCodePushMsg, msg: err.Error()}
		return
	}

	defer func() {
		if tx.sourceRollbackErr != nil {
			if ret == nil {
				ret = &TxErr{code: TxErrCodePushMsg, msg: tx.sourceRollbackErr.Error()}
			} else {
				ret.msg += "; source recovery incomplete: " + tx.sourceRollbackErr.Error()
			}
		}
	}()
	defer func() {
		if e := recover(); nil != e {
			msg := fmt.Sprintf("PANIC RECOVERED: %v\n\t%s\n", e, logging.ShortStack())
			logging.LogError(msg)

			state := tx.state.Load()
			if 1 == state {
				tx.rollback()
			}
			ret = txErrFromPanic(state, e)
		}
	}()

	diagnostic.Stage("prepare database automations")
	timing.Stage("automations")
	if err = tx.validateStoredAttributeViewAutomation(); err != nil {
		tx.rollback()
		return &TxErr{code: TxErrHandleAttributeView, msg: err.Error(), cause: err}
	}
	if err = tx.validateCollectionRemovalSources(); err != nil {
		tx.rollback()
		return &TxErr{code: TxErrHandleAttributeView, msg: err.Error()}
	}
	if err = tx.prepareRelationDetailOperations(); err != nil {
		tx.rollback()
		return &TxErr{code: TxErrHandleAttributeView, msg: err.Error()}
	}
	if err = tx.prepareAttributeViewAutomations(); err != nil {
		tx.rollback()
		return &TxErr{code: TxErrHandleAttributeView, msg: err.Error()}
	}
	if tx.storedAutomation != nil {
		if err = tx.applyStoredAttributeViewAutomation(); err != nil {
			tx.rollback()
			return &TxErr{code: TxErrHandleAttributeView, msg: err.Error(), cause: err}
		}
	}
	diagnostic.Stage("process bulk operations")
	timing.Stage("apply")
	isLargeInsert, ret := tx.processLargeInsert()
	if ret != nil {
		tx.rollback()
		return ret
	}
	isLargeDelete, ret := tx.processLargeDelete()
	if ret != nil {
		tx.rollback()
		return ret
	}
	if !isLargeInsert && tx.storedAutomation == nil {
		for operationIndex := 0; operationIndex < len(tx.DoOperations); operationIndex++ {
			op := tx.DoOperations[operationIndex]
			if err = tx.validateAttributeViewRelationCellOperation(op); err != nil {
				tx.rollback()
				return &TxErr{code: TxErrHandleAttributeView, id: op.AvID, msg: err.Error()}
			}
			diagnostic.Stage("execute " + op.Action)
			if isLargeDelete && "delete" == op.Action {
				continue
			}
			switch op.Action {
			case "setDocTitle":
				ret = tx.doSetDocTitle(op)
			case "create":
				ret = tx.doCreate(op)
			case "restoreCreatedDoc":
				ret = tx.doRestoreCreatedDoc(op)
			case "removeCreatedDoc":
				ret = tx.doRemoveCreatedDoc(op)
			case "update":
				ret = tx.doUpdate(op)
			case "insert":
				ret = tx.doInsert(op)
			case "delete":
				ret = tx.doDelete(op)
			case "move":
				ret = tx.doMove(op)
			case "swapBlockRef":
				ret = tx.doSwapBlockRef(op)
			case "convertList":
				ret = tx.doConvertList(op)
			case "moveOutlineHeading":
				ret = tx.doMoveOutlineHeading(op)
			case "append":
				ret = tx.doAppend(op)
			case "appendInsert":
				ret = tx.doAppendInsert(op)
			case "prependInsert":
				ret = tx.doPrependInsert(op)
			case "foldHeading":
				ret = tx.doFoldHeading(op)
			case "unfoldHeading":
				ret = tx.doUnfoldHeading(op)
			case "setAttrs":
				ret = tx.doSetAttrs(op)
			case "doUpdateUpdated":
				ret = tx.doUpdateUpdated(op)
			case "addFlashcards":
				ret = tx.doAddFlashcards(op)
			case "removeFlashcards":
				ret = tx.doRemoveFlashcards(op)
			case "setAttrViewName":
				ret = tx.doSetAttrViewName(op)
			case "setAttrViewNewItemTemplates":
				ret = tx.doSetAttrViewNewItemTemplates(op)
			case "setAttrViewAutomations":
				ret = tx.doSetAttrViewAutomations(op)
			case "collectAttrViewBlocks":
				ret = tx.doCollectAttrViewBlocks(op)
			case "cleanupAttrViewBlocks":
				ret = tx.doCleanupAttrViewBlocks(op)
			case "setAttrViewFilters":
				ret = tx.doSetAttrViewFilters(op)
			case "setAttrViewContextFilter":
				ret = tx.doSetAttrViewContextFilter(op)
			case "setAttrViewColRelationFilters":
				ret = tx.doSetAttrViewColRelationFilters(op)
			case "setAttrViewRelationDetail":
				ret = tx.doSetAttrViewRelationDetail(op)
			case "updateAttrViewRelationItems":
				ret = tx.doUpdateAttrViewRelationItems(op)
			case "setAttrViewColRollupFilters":
				ret = tx.doSetAttrViewColRollupFilters(op)
			case "setAttrViewSorts":
				ret = tx.doSetAttrViewSorts(op)
			case "setAttrViewPageSize":
				ret = tx.doSetAttrViewPageSize(op)
			case "setAttrViewColWidth":
				ret = tx.doSetAttrViewColumnWidth(op)
			case "setAttrViewColsWidth":
				ret = tx.doSetAttrViewColumnsWidth(op)
			case "setAttrViewColAlign":
				ret = tx.doSetAttrViewColumnAlign(op)
			case "setAttrViewColWrap":
				ret = tx.doSetAttrViewColumnWrap(op)
			case "setAttrViewColHidden":
				ret = tx.doSetAttrViewColumnHidden(op)
			case "setAttrViewColPin":
				ret = tx.doSetAttrViewColumnPin(op)
			case "setAttrViewColIcon":
				ret = tx.doSetAttrViewColumnIcon(op)
			case "setAttrViewColDesc":
				ret = tx.doSetAttrViewColumnDesc(op)
			case "setAttrViewColAttributePanelVisibility":
				ret = tx.doSetAttrViewColAttributePanelVisibility(op)
			case "insertAttrViewBlock":
				ret = tx.doInsertAttrViewBlock(op)
			case "setAttrViewSubItems", "setAttrViewSubItemsDisplay", "setAttrViewSubItemsFilterRootsOnly", "reparentAttrViewItems", "promoteAttrViewItems", "duplicateAttrViewSubtree":
				ret = tx.doAttributeViewSubItems(op)
			case "removeAttrViewBlock":
				ret = tx.doRemoveAttrViewBlock(op)
			case "addAttrViewCol":
				ret = tx.doAddAttrViewColumn(op)
			case "updateAttrViewCol":
				ret = tx.doUpdateAttrViewColumn(op)
			case "removeAttrViewCol":
				ret = tx.doRemoveAttrViewColumn(op)
			case "sortAttrViewRow":
				ret = tx.doSortAttrViewRow(op)
			case "sortAttrViewCol":
				ret = tx.doSortAttrViewColumn(op)
			case "sortAttrViewKey":
				ret = tx.doSortAttrViewKey(op)
			case "sortAttrViewBinding":
				ret = tx.doSortAttrViewBinding(op)
			case "updateAttrViewCell":
				operations := []*Operation{op}
				for nextIndex := operationIndex + 1; nextIndex < len(tx.DoOperations); nextIndex++ {
					nextOperation := tx.DoOperations[nextIndex]
					if "updateAttrViewCell" != nextOperation.Action || op.AvID != nextOperation.AvID ||
						op.BlockID != nextOperation.BlockID {
						break
					}
					operations = append(operations, nextOperation)
				}
				if 1 == len(operations) {
					ret = tx.doUpdateAttrViewCell(op)
				} else {
					ret = tx.doBatchUpdateAttrViewCells(operations)
					operationIndex += len(operations) - 1
				}
			case "updateAttrViewCells":
				ret = tx.doUpdateAttrViewCells(op)
			case "updateAttrViewColOptions":
				ret = tx.doUpdateAttrViewColOptions(op)
			case "removeAttrViewColOption":
				ret = tx.doRemoveAttrViewColOption(op)
			case "updateAttrViewColOption":
				ret = tx.doUpdateAttrViewColOption(op)
			case "setAttrViewColOptionDesc":
				ret = tx.doSetAttrViewColOptionDesc(op)
			case "setAttrViewCustomColors":
				ret = tx.doSetAttrViewCustomColors(op)
			case "setAttrViewColCalc":
				ret = tx.doSetAttrViewColCalc(op)
			case "updateAttrViewColNumberFormat":
				ret = tx.doUpdateAttrViewColNumberFormat(op)
			case "setAttrViewColDateFormat":
				ret = tx.doSetAttrViewColDateFormat(op)
			case "replaceAttrViewBlock":
				ret = tx.doReplaceAttrViewBlock(op)
			case "updateAttrViewColTemplate":
				ret = tx.doUpdateAttrViewColTemplate(op)
			case "addAttrViewView":
				ret = tx.doAddAttrViewView(op)
			case "removeAttrViewView":
				ret = tx.doRemoveAttrViewView(op)
			case "setAttrViewViewName":
				ret = tx.doSetAttrViewViewName(op)
			case "setAttrViewViewIcon":
				ret = tx.doSetAttrViewViewIcon(op)
			case "setAttrViewViewDesc":
				ret = tx.doSetAttrViewViewDesc(op)
			case "duplicateAttrViewView":
				ret = tx.doDuplicateAttrViewView(op)
			case "duplicateAttrViewRow":
				ret = tx.doDuplicateAttrViewRow(op)
			case "sortAttrViewView":
				ret = tx.doSortAttrViewView(op)
			case "updateAttrViewColRelation":
				ret = tx.doUpdateAttrViewColRelation(op)
			case "updateAttrViewColRollup":
				ret = tx.doUpdateAttrViewColRollup(op)
			case "hideAttrViewName":
				ret = tx.doHideAttrViewName(op)
			case "setAttrViewColDateFillCreated":
				ret = tx.doSetAttrViewColDateFillCreated(op)
			case "setAttrViewColDateFillSpecificTime":
				ret = tx.doSetAttrViewColDateFillSpecificTime(op)
			case "setAttrViewCreatedIncludeTime":
				ret = tx.doSetAttrViewCreatedIncludeTime(op)
			case "setAttrViewUpdatedIncludeTime":
				ret = tx.doSetAttrViewUpdatedIncludeTime(op)
			case "duplicateAttrViewKey":
				ret = tx.doDuplicateAttrViewKey(op)
			case "setAttrViewCoverFrom":
				ret = tx.doSetAttrViewCoverFrom(op)
			case "setAttrViewCoverFromAssetKeyID":
				ret = tx.doSetAttrViewCoverFromAssetKeyID(op)
			case "setAttrViewCardCoverPosition":
				ret = tx.doSetAttrViewCardCoverPosition(op)
			case "setAttrViewCardSize":
				ret = tx.doSetAttrViewCardSize(op)
			case "setAttrViewCardWidth":
				ret = tx.doSetAttrViewCardWidth(op)
			case "setAttrViewConditionalColors":
				ret = tx.doSetAttrViewConditionalColors(op)
			case "setAttrViewChart":
				ret = tx.doSetAttrViewChart(op)
			case "setAttrViewCalendar":
				ret = tx.doSetAttrViewCalendar(op)
			case "setAttrViewCardLayout":
				ret = tx.doSetAttrViewCardLayout(op)
			case "setAttrViewColFullRow":
				ret = tx.doSetAttrViewColFullRow(op)
			case "setAttrViewFitImage":
				ret = tx.doSetAttrViewFitImage(op)
			case "setAttrViewDisplayFieldName":
				ret = tx.doSetAttrViewDisplayFieldName(op)
			case "setAttrViewDisplayEmptyFields":
				ret = tx.doSetAttrViewDisplayEmptyFields(op)
			case "setAttrViewFillColBackgroundColor":
				ret = tx.doSetAttrViewFillColBackgroundColor(op)
			case "setAttrViewShowRelationIcon":
				ret = tx.doSetAttrViewShowRelationIcon(op)
			case "setAttrViewShowIcon":
				ret = tx.doSetAttrViewShowIcon(op)
			case "setAttrViewWrapField":
				ret = tx.doSetAttrViewWrapField(op)
			case "changeAttrViewLayout":
				ret = tx.doChangeAttrViewLayout(op)
			case "setAttrViewBlockView":
				ret = tx.doSetAttrViewBlockView(op)
			case "setAttrViewBlockVisibleViews":
				ret = tx.doSetAttrViewBlockVisibleViews(op)
			case "setAttrViewCardAspectRatio":
				ret = tx.doSetAttrViewCardAspectRatio(op)
			case "setAttrViewCardAspectRatioValue":
				ret = tx.doSetAttrViewCardAspectRatioValue(op)
			case "setAttrViewGroup":
				ret = tx.doSetAttrViewGroup(op)
			case "hideAttrViewGroup":
				ret = tx.doHideAttrViewGroup(op)
			case "hideAttrViewAllGroups":
				ret = tx.doHideAttrViewAllGroups(op)
			case "foldAttrViewGroup":
				ret = tx.doFoldAttrViewGroup(op)
			case "foldAttrViewGroups":
				ret = tx.doFoldAttrViewGroups(op)
			case "syncAttrViewTableColWidth":
				ret = tx.doSyncAttrViewTableColWidth(op)
			case "removeAttrViewGroup":
				ret = tx.doRemoveAttrViewGroup(op)
			case "sortAttrViewGroup":
				ret = tx.doSortAttrViewGroup(op)
			}

			if nil != ret {
				tx.rollback()
				return
			}
			if "delete" != op.Action || operationIndex == len(tx.DoOperations)-1 ||
				"delete" != tx.DoOperations[operationIndex+1].Action {
				tx.flushDeletedAttributeViewBlocks()
			}
		}
	}

	diagnostic.Stage("finalize database bindings and block structure")
	timing.Stage("finalize")
	if err = tx.runAttributeViewAutomations(); err != nil {
		tx.rollback()
		return &TxErr{code: TxErrHandleAttributeView, msg: err.Error()}
	}
	if ret = tx.normalizeListItemFolds(); nil != ret {
		tx.rollback()
		return
	}
	if ret = tx.validateStructureChanges(); nil != ret {
		tx.rollback()
		return
	}
	if ret = tx.normalizeListMindmapMetadata(); nil != ret {
		tx.rollback()
		return
	}
	tx.UndoOperations = append(tx.UndoOperations, tx.attributeViewDeletionUndo...)

	diagnostic.Stage("commit transaction")
	timing.Stage("commit")
	if plan := tx.storedAutomation; plan != nil {
		if err = plan.ctx.Err(); err == nil && plan.runtime != nil {
			err = plan.runtime.Err()
		}
		if err != nil {
			tx.rollback()
			return &TxErr{code: TxErrHandleAttributeView, msg: err.Error(), cause: err}
		}
	}
	if cr := tx.commit(); nil != cr {
		logging.LogErrorf("commit tx failed: %s", cr)
		if 1 == tx.state.Load() {
			tx.rollback()
		}
		var txErr *TxErr
		if errors.As(cr, &txErr) {
			return txErr
		}
		return &TxErr{code: TxErrCodePushMsg, msg: cr.Error(), cause: cr}
	}
	return
}

func txErrFromPanic(state int32, recovered any) *TxErr {
	if 2 == state {
		return nil
	}
	return &TxErr{code: TxErrCodePushMsg, msg: fmt.Sprintf("transaction panic: %v", recovered)}
}

func (tx *Transaction) processLargeDelete() (bool, *TxErr) {
	opSize := len(tx.DoOperations)
	if 32 > opSize {
		return false, nil
	}

	var deleteOps []*Operation
	for i, op := range tx.DoOperations {
		if "delete" != op.Action {
			if i != opSize-1 {
				return false, nil
			}

			continue
		}

		deleteOps = append(deleteOps, op)
	}

	if 1 > len(deleteOps) {
		return false, nil
	}

	if txErr := tx.doLargeDelete(deleteOps); txErr != nil {
		return true, txErr
	}
	tx.flushDeletedAttributeViewBlocks()
	return true, nil
}

func (tx *Transaction) processLargeInsert() (bool, *TxErr) {
	opSize := len(tx.DoOperations)
	if 32 > opSize {
		return false, nil
	}

	var insertOps []*Operation
	var firstDeleteOp, lastDeleteOp *Operation
	for i, op := range tx.DoOperations {
		if "insert" != op.Action {
			if "delete" != op.Action {
				return false, nil
			}
			if 0 != i && i != opSize-1 {
				return false, nil
			}

			if "delete" == op.Action {
				if 0 == i {
					firstDeleteOp = op
				} else {
					lastDeleteOp = op
				}
			}
			continue
		}

		insertOps = append(insertOps, op)
	}

	if 1 > len(insertOps) {
		return false, nil
	}

	if nil != firstDeleteOp {
		if txErr := tx.doDelete(firstDeleteOp); txErr != nil {
			return true, txErr
		}
		tx.flushDeletedAttributeViewBlocks()
	}
	if txErr := tx.doLargeInsert(insertOps); txErr != nil {
		return true, txErr
	}
	if nil != lastDeleteOp {
		if txErr := tx.doDelete(lastDeleteOp); txErr != nil {
			return true, txErr
		}
		tx.flushDeletedAttributeViewBlocks()
	}
	return true, nil
}

func (tx *Transaction) doMove(operation *Operation) (ret *TxErr) {
	var err error
	id := operation.ID
	srcTree, err := tx.loadTree(id)
	if err != nil {
		return loadTreeTxErr(id, err)
	}

	srcNode := treenode.GetNodeInTree(srcTree, id)
	if nil == srcNode {
		logging.LogErrorf("get node [%s] in tree [%s] failed", id, srcTree.Root.ID)
		return &TxErr{code: TxErrCodeBlockNotFound, id: id}
	}
	if ast.NodeDocument == srcNode.Type {
		msg := "document blocks cannot be moved with block transactions"
		logging.LogWarnf("%s [%s]", msg, id)
		return &TxErr{code: TxErrCodePushMsg, msg: msg, id: id}
	}
	targetSiblingID := operation.NextID
	moveBefore := "" != targetSiblingID
	if !moveBefore {
		targetSiblingID = operation.PreviousID
	}
	if "" != targetSiblingID {
		if targetBlockTree := treenode.GetBlockTree(targetSiblingID); nil != targetBlockTree &&
			treenode.TypeAbbr(ast.NodeDocument.String()) == targetBlockTree.Type {
			msg := "document blocks cannot be used as sibling anchors"
			logging.LogWarnf("%s [%s]", msg, targetSiblingID)
			return &TxErr{code: TxErrCodePushMsg, msg: msg, id: targetSiblingID}
		}
	}

	// 生成文档历史 https://github.com/siyuan-note/siyuan/issues/14359
	generateOpTypeHistory(srcTree, HistoryOpUpdate)

	headingChildren, captureHeadingMoveGroup, moveGroupErr := tx.resolveHeadingMoveChildren(operation, srcNode)
	if nil != moveGroupErr {
		return moveGroupErr
	}
	srcParent := srcNode.Parent

	var srcEmptyList *ast.Node
	if ast.NodeListItem == srcNode.Type && srcNode.Parent.FirstChild == srcNode && srcNode.Parent.LastChild == srcNode {
		// 列表中唯一的列表项被移除后，该列表就为空了
		srcEmptyList = srcNode.Parent
	}

	if nil != operation.Context && "true" == operation.Context["removeFold"] {
		treenode.SetSelfFolded(srcNode, false)
	}

	targetParentID := operation.ParentID
	if "" != targetSiblingID {
		if id == targetSiblingID {
			return &TxErr{code: TxErrCodeSkipTx}
		}

		var targetTree *parse.Tree
		targetTree, err = tx.loadTree(targetSiblingID)
		if err != nil {
			return loadTreeTxErr(targetSiblingID, err)
		}
		isSameTree := srcTree.ID == targetTree.ID
		if isSameTree {
			targetTree = srcTree
		}
		// 禁止跨加密边界移动块：加密笔记本是孤岛，跨 box 移动会破坏隔离（内容从 A 泄漏到 B）
		if !isSameTree && !IsSameCryptoBoundary(srcTree.Box, targetTree.Box) {
			util.PushMsg(Conf.Language(391), 5000)
			return &TxErr{code: TxErrCodeSkipTx}
		}

		targetNode := treenode.GetNodeInTree(targetTree, targetSiblingID)
		if nil == targetNode {
			logging.LogErrorf("get node [%s] in tree [%s] failed", targetSiblingID, targetTree.Root.ID)
			return &TxErr{code: TxErrCodeBlockNotFound, id: targetSiblingID}
		}
		if ast.NodeDocument == targetNode.Type {
			msg := "document blocks cannot be used as sibling anchors"
			logging.LogWarnf("%s [%s]", msg, targetSiblingID)
			return &TxErr{code: TxErrCodePushMsg, msg: msg, id: targetSiblingID}
		}

		if !moveBefore && ast.NodeHeading == targetNode.Type && treenode.IsSelfFolded(targetNode) {
			targetChildren := treenode.HeadingChildren(targetNode)

			if l := len(targetChildren); 0 < l {
				targetNode = targetChildren[l-1]
			}
		}

		if isMovingFoldHeadingIntoSelf(targetNode, headingChildren) {
			return &TxErr{code: TxErrCodeSkipTx}
		}

		if isMovingParentIntoChild(srcNode, targetNode) {
			return &TxErr{code: TxErrCodeSkipTx}
		}

		if !moveBefore && nil == operation.BlockIDs && 0 < len(headingChildren) {
			// 折叠标题再编辑形成外层列表（前面加上 * ）时，前端给的 tx 序列会形成死循环，在这里解开
			// Nested lists cause hang after collapsing headings https://github.com/siyuan-note/siyuan/issues/15943
			lastChild := headingChildren[len(headingChildren)-1]
			if ast.NodeList == lastChild.Type &&
				nil != lastChild.FirstChild && nil != lastChild.FirstChild.FirstChild && lastChild.FirstChild.FirstChild.ID == targetSiblingID {
				headingChildren = headingChildren[:len(headingChildren)-1]
			}
		}
		if captureHeadingMoveGroup {
			tx.storeHeadingMoveBlockIDs(operation, headingChildren)
		}

		tx.markListItemFoldCandidate(srcParent, srcTree)
		if moveBefore {
			// 先插入标题，再按原顺序插入下辖块，保持整个移动集合位于锚点之前。
			targetNode.InsertBefore(srcNode)
			for _, child := range headingChildren {
				targetNode.InsertBefore(child)
			}
		} else {
			for i := len(headingChildren) - 1; -1 < i; i-- {
				targetNode.InsertAfter(headingChildren[i])
			}
			targetNode.InsertAfter(srcNode)
		}
		if nil != srcEmptyList {
			srcEmptyList.Unlink()
		}

		tx.finishMove(srcTree, targetTree, srcNode, headingChildren)
		return
	}

	if id == targetParentID {
		return &TxErr{code: TxErrCodeSkipTx}
	}

	targetTree, err := tx.loadTree(targetParentID)
	if err != nil {
		return loadTreeTxErr(targetParentID, err)
	}
	isSameTree := srcTree.ID == targetTree.ID
	if isSameTree {
		targetTree = srcTree
	}
	// 禁止跨加密边界移动块（同 doMove targetSiblingID 分支）
	if !isSameTree && !IsSameCryptoBoundary(srcTree.Box, targetTree.Box) {
		util.PushMsg(Conf.Language(391), 5000)
		return &TxErr{code: TxErrCodeSkipTx}
	}

	targetNode := treenode.GetNodeInTree(targetTree, targetParentID)
	if nil == targetNode {
		logging.LogErrorf("get node [%s] in tree [%s] failed", targetParentID, targetTree.Root.ID)
		return &TxErr{code: TxErrCodeBlockNotFound, id: targetParentID}
	}

	if isMovingFoldHeadingIntoSelf(targetNode, headingChildren) {
		return &TxErr{code: TxErrCodeSkipTx}
	}

	if isMovingParentIntoChild(srcNode, targetNode) {
		return &TxErr{code: TxErrCodeSkipTx}
	}
	if captureHeadingMoveGroup {
		tx.storeHeadingMoveBlockIDs(operation, headingChildren)
	}

	tx.markListItemFoldCandidate(srcParent, srcTree)
	processed := false
	if ast.NodeSuperBlock == targetNode.Type {
		// 在布局节点后插入
		targetNode = targetNode.FirstChild.Next
		for i := len(headingChildren) - 1; -1 < i; i-- {
			c := headingChildren[i]
			targetNode.InsertAfter(c)
		}
		targetNode.InsertAfter(srcNode)
		if nil != srcEmptyList {
			srcEmptyList.Unlink()
		}
		processed = true
	} else if ast.NodeListItem == targetNode.Type {
		if 3 == targetNode.ListData.Typ {
			// 在任务列表标记节点后插入
			targetNode = targetNode.FirstChild
			for i := len(headingChildren) - 1; -1 < i; i-- {
				c := headingChildren[i]
				targetNode.InsertAfter(c)
			}
			targetNode.InsertAfter(srcNode)
			if nil != srcEmptyList {
				srcEmptyList.Unlink()
			}
			processed = true
		}
	}

	if !processed {
		for i := len(headingChildren) - 1; -1 < i; i-- {
			c := headingChildren[i]
			targetNode.PrependChild(c)
		}

		targetNode.PrependChild(srcNode)
		if nil != srcEmptyList {
			srcEmptyList.Unlink()
		}
	}

	tx.finishMove(srcTree, targetTree, srcNode, headingChildren)
	return
}

func (tx *Transaction) finishMove(srcTree, targetTree *parse.Tree, srcNode *ast.Node, headingChildren []*ast.Node) {
	treenode.RefreshUpdated(srcNode)
	tx.nodes[srcNode.ID] = srcNode
	tx.markStructureCheck(srcNode)
	for _, child := range headingChildren {
		tx.markStructureCheck(child)
	}
	treenode.RefreshUpdated(srcTree.Root)
	tx.writeTree(srcTree)
	if srcTree.ID != targetTree.ID {
		tx.writeTree(targetTree)
		tx.recordCrossTreeMoveRefRefresh(srcTree, targetTree, srcNode, headingChildren)
	}
}

const moveGroupIDContextKey = "moveGroupID"

func (tx *Transaction) resolveHeadingMoveChildren(operation *Operation, srcNode *ast.Node) (children []*ast.Node,
	capture bool, ret *TxErr) {
	if !tx.isReplay {
		// 移动集合由内核根据提交前的树生成，不能信任调用方传入的块 ID。
		operation.BlockIDs = nil
	}
	if tx.isReplay && nil != operation.BlockIDs {
		// 重放只移动首次执行保存的子块前缀，当前位置后来纳入的块仍留在原处。
		if ast.NodeHeading != srcNode.Type {
			return nil, false, invalidHeadingMoveGroupError(srcNode.ID)
		}
		if children, ok := headingMoveChildrenByBlockIDs(srcNode, operation.BlockIDs); ok {
			return children, false, nil
		}
		return nil, false, invalidHeadingMoveGroupError(srcNode.ID)
	}
	if ast.NodeHeading == srcNode.Type && treenode.IsSelfFolded(srcNode) {
		return treenode.HeadingChildren(srcNode), !tx.isReplay, nil
	}
	return nil, false, nil
}

func headingMoveChildrenByBlockIDs(heading *ast.Node, blockIDs []string) (ret []*ast.Node, ok bool) {
	if nil == blockIDs {
		return nil, false
	}
	if 0 == len(blockIDs) {
		return []*ast.Node{}, true
	}

	children := treenode.HeadingChildren(heading)
	blockIndex := 0
	for i, child := range children {
		ret = append(ret, child)
		if !child.IsBlock() || ast.NodeKramdownBlockIAL == child.Type {
			continue
		}
		if child.ID != blockIDs[blockIndex] {
			return nil, false
		}
		blockIndex++
		if blockIndex != len(blockIDs) {
			continue
		}
		for next := i + 1; next < len(children) && ast.NodeKramdownBlockIAL == children[next].Type; next++ {
			ret = append(ret, children[next])
		}
		return ret, true
	}
	return nil, false
}

func invalidHeadingMoveGroupError(id string) *TxErr {
	msg := "folded heading move group changed"
	logging.LogWarnf("%s [%s]", msg, id)
	return &TxErr{code: TxErrCodeReloadUI, msg: msg, id: id}
}

func (tx *Transaction) storeHeadingMoveBlockIDs(operation *Operation, headingChildren []*ast.Node) {
	blockIDs := make([]string, 0)
	for _, child := range headingChildren {
		if child.IsBlock() && ast.NodeKramdownBlockIAL != child.Type {
			blockIDs = append(blockIDs, child.ID)
		}
	}
	operation.BlockIDs = cloneOperationBlockIDs(blockIDs)

	moveGroupID, _ := operation.Context[moveGroupIDContextKey].(string)
	if "" != moveGroupID {
		for _, undoOperation := range tx.UndoOperations {
			undoMoveGroupID, _ := undoOperation.Context[moveGroupIDContextKey].(string)
			if moveGroupID == undoMoveGroupID {
				undoOperation.BlockIDs = cloneOperationBlockIDs(blockIDs)
			}
		}
		return
	}

	var candidates []*Operation
	for _, undoOperation := range tx.UndoOperations {
		if operation.ID == undoOperation.ID && ("move" == undoOperation.Action || "append" == undoOperation.Action) {
			candidates = append(candidates, undoOperation)
		}
	}
	if 1 == len(candidates) {
		candidates[0].BlockIDs = cloneOperationBlockIDs(blockIDs)
	}
}

func cloneOperationBlockIDs(blockIDs []string) []string {
	if nil == blockIDs {
		return nil
	}
	ret := make([]string, len(blockIDs))
	copy(ret, blockIDs)
	return ret
}

func isMovingFoldHeadingIntoSelf(targetNode *ast.Node, headingChildren []*ast.Node) bool {
	headingChildIDs := map[string]struct{}{}
	for _, headingChild := range headingChildren {
		headingChildIDs[headingChild.ID] = struct{}{}
	}
	visited := map[*ast.Node]struct{}{}
	for target := targetNode; nil != target; target = target.Parent {
		if _, ok := visited[target]; ok {
			return true
		}
		visited[target] = struct{}{}
		if _, ok := headingChildIDs[target.ID]; ok {
			// 不能将折叠标题移动到自己下方节点的前后或内部 https://github.com/siyuan-note/siyuan/issues/7163
			return true
		}
	}
	return false
}

func isMovingParentIntoChild(srcNode, targetNode *ast.Node) bool {
	for parent := targetNode.Parent; nil != parent; parent = parent.Parent {
		if parent.ID == srcNode.ID {
			return true
		}
	}
	return false
}

func (tx *Transaction) doPrependInsert(operation *Operation) (ret *TxErr) {
	var err error
	block := treenode.GetBlockTree(operation.ParentID)
	if nil == block {
		logging.LogWarnf("not found block [%s]", operation.ParentID)
		return &TxErr{code: TxErrCodeReloadUI, msg: "parent block not found", id: operation.ParentID}
	}
	tree, err := tx.loadTree(block.ID)
	if err != nil {
		return loadTreeTxErr(block.ID, err)
	}

	data := strings.ReplaceAll(operation.Data.(string), editor.FrontEndCaret, "")
	subTree := tx.luteEngine.BlockDOM2Tree(data)
	operation.restoredGlobalAttributes[tree.Box].restore(subTree.Root)
	if changed, insertErr := unwrapNativeContainerInsert(subTree.Root, treenode.GetNodeInTree(tree, operation.ParentID), false); insertErr != nil {
		return &TxErr{code: TxErrCodeReloadUI, msg: insertErr.Error(), id: operation.ParentID}
	} else if changed {
		operation.Data = tx.renderInsertBlockDOM(subTree)
	}
	if err = tx.validateBlockWriteIDs(subTree.Root, tree, nil); err != nil {
		return &TxErr{code: TxErrCodePushMsg, msg: err.Error(), id: operation.ParentID}
	}
	if tx.fromAPI {
		operation.Data = tx.renderInsertBlockDOM(subTree)
	}
	// 兜底校验：禁止跨加密边界块引（粘贴/拖拽/API 直调可能携带跨边界引用）
	// subTree.Box 此时尚未设置，用目标树所在 box 作为 srcBox
	tx.degradeCrossBoundaryBlockRefs(subTree.Root, tree.Box)
	insertedNode := subTree.Root.FirstChild
	if nil == insertedNode {
		return &TxErr{code: TxErrCodeBlockNotFound, msg: "invalid data tree", id: block.ID}
	}
	if "" == insertedNode.ID {
		insertedNode.ID = ast.NewNodeID()
		insertedNode.SetIALAttr("id", insertedNode.ID)
	}
	var toInserts []*ast.Node
	for toInsert := insertedNode; nil != toInsert; toInsert = toInsert.Next {
		if ast.NodeKramdownBlockIAL != toInsert.Type {
			if "" == toInsert.ID {
				toInsert.ID = ast.NewNodeID()
				toInsert.SetIALAttr("id", toInsert.ID)
			}
			toInserts = append(toInserts, toInsert)
		}
	}
	attrViews := map[string]*av.AttributeView{}
	if normalizeDatabaseBlockViews(subTree.Root, tree.Box, attrViews) {
		operation.Data = tx.renderInsertBlockDOM(subTree)
	}

	node := treenode.GetNodeInTree(tree, operation.ParentID)
	if nil == node {
		logging.LogErrorf("get node [%s] in tree [%s] failed", operation.ParentID, tree.Root.ID)
		return &TxErr{code: TxErrCodeBlockNotFound, id: operation.ParentID}
	}
	isContainer := node.IsContainerBlock()
	var insertedListItems []*ast.Node
	slices.Reverse(toInserts)

	for _, toInsert := range toInserts {
		if isContainer {
			if ast.NodeList == node.Type {
				// 列表下只能挂列表项，所以这里需要分情况处理
				if ast.NodeList == toInsert.Type {
					var childLis []*ast.Node
					for childLi := toInsert.FirstChild; nil != childLi; childLi = childLi.Next {
						childLis = append(childLis, childLi)
					}
					insertedListItems = append(childLis, insertedListItems...)
					for i := len(childLis) - 1; -1 < i; i-- {
						node.PrependChild(childLis[i])
					}
				} else {
					newLi := newListEdgeItem(node.ListData.Typ)
					insertedListItems = append([]*ast.Node{newLi}, insertedListItems...)
					node.PrependChild(newLi)
					newLi.AppendChild(toInsert)
				}
			} else if ast.NodeSuperBlock == node.Type {
				layout := node.ChildByType(ast.NodeSuperBlockLayoutMarker)
				if nil != layout {
					layout.InsertAfter(toInsert)
				} else {
					node.FirstChild.InsertAfter(toInsert)
				}
			} else {
				node.PrependChild(toInsert)
			}
		} else {
			node.InsertAfter(toInsert)
		}

		treenode.CreatedUpdated(toInsert)
		tx.nodes[toInsert.ID] = toInsert
		tx.markStructureCheck(toInsert)
	}

	if len(insertedListItems) > 0 {
		insertedNode = insertedListItems[0]
		var dom strings.Builder
		for _, item := range insertedListItems {
			if item.Type == ast.NodeKramdownBlockIAL {
				continue
			}
			dom.WriteString(tx.renderInsertNodeBlockDOM(item))
			tx.markStructureCheck(item)
		}
		operation.Data = dom.String()
	}

	treenode.CreatedUpdated(insertedNode)
	tx.nodes[insertedNode.ID] = insertedNode
	tx.writeTree(tree)

	operation.ID = insertedNode.ID
	operation.ParentID = insertedNode.Parent.ID

	// 将 prependInsert 转换为 insert 推送
	operation.Action = "insert"
	if nil != insertedNode.Previous {
		operation.PreviousID = insertedNode.Previous.ID
	}
	return
}

func (tx *Transaction) doAppendInsert(operation *Operation) (ret *TxErr) {
	var err error
	block := treenode.GetBlockTree(operation.ParentID)
	if nil == block {
		logging.LogWarnf("not found block [%s]", operation.ParentID)
		return &TxErr{code: TxErrCodeReloadUI, msg: "parent block not found", id: operation.ParentID}
	}
	tree, err := tx.loadTree(block.ID)
	if err != nil {
		return loadTreeTxErr(block.ID, err)
	}

	data := strings.ReplaceAll(operation.Data.(string), editor.FrontEndCaret, "")
	subTree := tx.luteEngine.BlockDOM2Tree(data)
	operation.restoredGlobalAttributes[tree.Box].restore(subTree.Root)
	if changed, insertErr := unwrapNativeContainerInsert(subTree.Root, treenode.GetNodeInTree(tree, operation.ParentID), false); insertErr != nil {
		return &TxErr{code: TxErrCodeReloadUI, msg: insertErr.Error(), id: operation.ParentID}
	} else if changed {
		operation.Data = tx.renderInsertBlockDOM(subTree)
	}
	if err = tx.validateBlockWriteIDs(subTree.Root, tree, nil); err != nil {
		return &TxErr{code: TxErrCodePushMsg, msg: err.Error(), id: operation.ParentID}
	}
	if tx.fromAPI {
		operation.Data = tx.renderInsertBlockDOM(subTree)
	}
	// 兜底校验：禁止跨加密边界块引（粘贴/拖拽/API 直调可能携带跨边界引用）
	// subTree.Box 此时尚未设置，用目标树所在 box 作为 srcBox
	tx.degradeCrossBoundaryBlockRefs(subTree.Root, tree.Box)
	insertedNode := subTree.Root.FirstChild
	if nil == insertedNode {
		return &TxErr{code: TxErrCodeBlockNotFound, msg: "invalid data tree", id: block.ID}
	}
	if "" == insertedNode.ID {
		insertedNode.ID = ast.NewNodeID()
		insertedNode.SetIALAttr("id", insertedNode.ID)
	}
	var toInserts []*ast.Node
	for toInsert := insertedNode; nil != toInsert; toInsert = toInsert.Next {
		if ast.NodeKramdownBlockIAL != toInsert.Type {
			if "" == toInsert.ID {
				toInsert.ID = ast.NewNodeID()
				toInsert.SetIALAttr("id", toInsert.ID)
			}
			toInserts = append(toInserts, toInsert)
		}
	}
	attrViews := map[string]*av.AttributeView{}
	if normalizeDatabaseBlockViews(subTree.Root, tree.Box, attrViews) {
		operation.Data = tx.renderInsertBlockDOM(subTree)
	}

	node := treenode.GetNodeInTree(tree, operation.ParentID)
	if nil == node {
		logging.LogErrorf("get node [%s] in tree [%s] failed", operation.ParentID, tree.Root.ID)
		return &TxErr{code: TxErrCodeBlockNotFound, id: operation.ParentID}
	}
	isContainer := node.IsContainerBlock()
	var insertedListItems []*ast.Node
	if !isContainer {
		slices.Reverse(toInserts)
	}
	var lastChildBelowHeading *ast.Node
	if ast.NodeHeading == node.Type {
		if children := treenode.HeadingChildren(node); 0 < len(children) {
			lastChildBelowHeading = children[len(children)-1]
		}
	}

	for _, toInsert := range toInserts {
		if isContainer {
			if ast.NodeList == node.Type {
				// 列表下只能挂列表项，所以这里需要分情况处理 https://github.com/siyuan-note/siyuan/issues/9955
				if ast.NodeList == toInsert.Type {
					var childLis []*ast.Node
					for childLi := toInsert.FirstChild; nil != childLi; childLi = childLi.Next {
						childLis = append(childLis, childLi)
					}
					insertedListItems = append(insertedListItems, childLis...)
					for _, childLi := range childLis {
						node.AppendChild(childLi)
					}
				} else {
					newLi := newListEdgeItem(node.ListData.Typ)
					insertedListItems = append(insertedListItems, newLi)
					node.AppendChild(newLi)
					newLi.AppendChild(toInsert)
				}
			} else if ast.NodeSuperBlock == node.Type {
				node.LastChild.InsertBefore(toInsert)
			} else {
				node.AppendChild(toInsert)
			}
		} else {
			if ast.NodeHeading == node.Type {
				if nil != lastChildBelowHeading {
					lastChildBelowHeading.InsertAfter(toInsert)
				} else {
					node.InsertAfter(toInsert)
				}
			} else {
				node.InsertAfter(toInsert)
			}
		}

		treenode.CreatedUpdated(toInsert)
		tx.nodes[toInsert.ID] = toInsert
		tx.markStructureCheck(toInsert)
	}

	if len(insertedListItems) > 0 {
		insertedNode = insertedListItems[0]
		var dom strings.Builder
		for _, item := range insertedListItems {
			if item.Type == ast.NodeKramdownBlockIAL {
				continue
			}
			dom.WriteString(tx.renderInsertNodeBlockDOM(item))
			tx.markStructureCheck(item)
		}
		operation.Data = dom.String()
	}

	treenode.CreatedUpdated(insertedNode)
	tx.nodes[insertedNode.ID] = insertedNode
	tx.writeTree(tree)

	operation.ID = insertedNode.ID
	operation.ParentID = insertedNode.Parent.ID

	// 将 appendInsert 转换为 insert 推送
	operation.Action = "insert"
	if nil != insertedNode.Previous {
		operation.PreviousID = insertedNode.Previous.ID
	}
	return
}

func (tx *Transaction) doAppend(operation *Operation) (ret *TxErr) {
	var err error
	id := operation.ID
	srcTree, err := tx.loadTree(id)
	if err != nil {
		return loadTreeTxErr(id, err)
	}

	srcNode := treenode.GetNodeInTree(srcTree, id)
	if nil == srcNode {
		logging.LogErrorf("get node [%s] in tree [%s] failed", id, srcTree.Root.ID)
		return &TxErr{code: TxErrCodeBlockNotFound, id: id}
	}

	if ast.NodeDocument == srcNode.Type {
		logging.LogWarnf("can't append a root to another root")
		return
	}
	srcParent := srcNode.Parent

	headingChildren, captureHeadingMoveGroup, moveGroupErr := tx.resolveHeadingMoveChildren(operation, srcNode)
	if nil != moveGroupErr {
		return moveGroupErr
	}
	var srcEmptyList, targetNewList *ast.Node
	if ast.NodeListItem == srcNode.Type {
		targetNewListID := ast.NewNodeID()
		targetNewList = &ast.Node{ID: targetNewListID, Type: ast.NodeList, ListData: &ast.ListData{Typ: srcNode.ListData.Typ}}
		targetNewList.SetIALAttr("id", targetNewListID)
		if srcNode.Parent.FirstChild == srcNode && srcNode.Parent.LastChild == srcNode {
			// 列表中唯一的列表项被移除后，该列表就为空了
			srcEmptyList = srcNode.Parent
		}
	}

	targetRootID := operation.ParentID
	if id == targetRootID {
		logging.LogWarnf("target root id is nil")
		return
	}

	targetTree, err := tx.loadTree(targetRootID)
	if err != nil {
		return loadTreeTxErr(targetRootID, err)
	}
	isSameTree := srcTree.ID == targetTree.ID
	if isSameTree {
		targetTree = srcTree
	}
	// 禁止跨加密边界插入块（同 doMove 守卫）
	if !isSameTree && !IsSameCryptoBoundary(srcTree.Box, targetTree.Box) {
		util.PushMsg(Conf.Language(391), 5000)
		return &TxErr{code: TxErrCodeSkipTx}
	}
	if captureHeadingMoveGroup {
		tx.storeHeadingMoveBlockIDs(operation, headingChildren)
	}

	targetRoot := targetTree.Root
	tx.markListItemFoldCandidate(srcParent, srcTree)
	if nil != targetNewList {
		if nil != targetRoot.LastChild {
			if ast.NodeList != targetRoot.LastChild.Type {
				targetNewList.AppendChild(srcNode)
				targetRoot.AppendChild(targetNewList)
			} else {
				targetRoot.LastChild.AppendChild(srcNode)
			}
		} else {
			targetRoot.AppendChild(srcNode)
		}
	} else {
		targetRoot.AppendChild(srcNode)
	}
	for _, c := range headingChildren {
		targetRoot.AppendChild(c)
	}
	if nil != srcEmptyList {
		srcEmptyList.Unlink()
	}
	tx.markStructureCheck(srcNode)
	tx.markStructureCheck(targetNewList)
	for _, child := range headingChildren {
		tx.markStructureCheck(child)
	}

	tx.writeTree(srcTree)
	if !isSameTree {
		tx.writeTree(targetTree)
		tx.recordCrossTreeMoveRefRefresh(srcTree, targetTree, srcNode, headingChildren)
	}
	return
}

func (tx *Transaction) doLargeDelete(operations []*Operation) *TxErr {
	tree, err := tx.loadTree(operations[0].ID)
	if err != nil {
		if errors.Is(err, ErrBlockNotFound) {
			return nil
		}
		return loadTreeTxErr(operations[0].ID, err)
	}

	var ids []string
	for _, operation := range operations {
		deletedNode := tx.doDelete0(operation, tree)
		ids = append(ids, deletedNode.BlockIDs()...)
	}
	ids = gulu.Str.RemoveDuplicatedElem(ids)
	if err := treenode.RemoveBlockTreesByIDsWithError(tree.Box, ids); err != nil {
		return &TxErr{code: TxErrCodePushMsg, msg: err.Error()}
	}
	tx.writeTree(tree)
	return nil
}

func (tx *Transaction) doDelete(operation *Operation) (ret *TxErr) {
	var err error
	id := operation.ID
	tree, err := tx.loadTree(id)
	if err != nil {
		if errors.Is(err, ErrBlockNotFound) {
			// move 以后这里会空，算作正常情况
			return
		}

		return loadTreeTxErr(id, err)
	}

	deletedNode := tx.doDelete0(operation, tree)
	if nil == deletedNode {
		return
	}
	// 同步清理被删除容器块的索引节点及其子节点，否则删除列表/超级块等容器块后其子节点依然存在，ExistBlockTree 仍返回 true
	// Improve editor state synchronization when deleting blocks https://github.com/siyuan-note/siyuan/issues/17742
	deletedIDs := deletedNode.BlockIDs()
	if err := treenode.RemoveBlockTreesByIDsWithError(tree.Box, deletedIDs); err != nil {
		return &TxErr{code: TxErrCodePushMsg, msg: err.Error()}
	}
	tx.writeTree(tree)
	return
}

func (tx *Transaction) doDelete0(operation *Operation, tree *parse.Tree) (deletedNode *ast.Node) {
	node := treenode.GetNodeInTree(tree, operation.ID)
	if nil == node {
		return // move 以后的情况，列表项移动导致的状态异常 https://github.com/siyuan-note/insider/issues/961
	}

	tx.captureDeletedGlobalAttributes(node, tree.Box)

	// 收集引用的定义块 ID
	refDefIDs := getRefDefIDs(node)
	// 推送定义节点引用计数
	for _, defID := range refDefIDs {
		task.AppendAsyncTaskWithDelay(task.SetDefRefCount, util.SQLFlushInterval, refreshRefCount, defID)
	}
	// 删除被引用的块后需刷新其所属文档的引用计数，否则源文档级计数角标不会更新
	task.AppendAsyncTaskWithDelay(task.SetDefRefCount, util.SQLFlushInterval, refreshRefCount, tree.Root.ID)

	parent := node.Parent
	tx.markListItemFoldCandidate(parent, tree)
	updated := util.CurrentTimeSecondsStr()
	for _, ancestor := range treenode.ParentNodesWithHeadings(node) {
		ancestor.SetIALAttr("updated", updated)
	}
	if nil != node.Next && ast.NodeKramdownBlockIAL == node.Next.Type && bytes.Contains(node.Next.Tokens, []byte(node.ID)) {
		// 列表块撤销状态异常 https://github.com/siyuan-note/siyuan/issues/3985
		node.Next.Unlink()
	}

	node.Unlink()

	if nil != parent && ast.NodeListItem == parent.Type && nil == parent.FirstChild {
		needAppendEmptyListItem := true
		for _, op := range tx.DoOperations {
			if "insert" == op.Action && op.ParentID == parent.ID {
				needAppendEmptyListItem = false
				break
			}
		}

		if needAppendEmptyListItem {
			parent.AppendChild(treenode.NewParagraph(ast.NewNodeID()))
		}
	}

	delete(tx.nodes, node.ID)

	// 如果是断开列表时的删除列表项事务，则不需要删除数据库绑定块，因为断开列表事务后面会再次插入相同 ID 的列表项
	// List item disconnection no longer affects database binding blocks https://github.com/siyuan-note/siyuan/issues/12235
	needSyncDel2AvBlock := true
	if ast.NodeListItem == node.Type {
		for _, op := range tx.DoOperations {
			// 不可能出现相同 ID 先插入再删除的情况，只可能出现先删除再插入的情况，所以这里只需要查找插入操作
			if "insert" == op.Action {
				data := strings.ReplaceAll(op.Data.(string), editor.FrontEndCaret, "")
				subTree := tx.luteEngine.BlockDOM2Tree(data)
				ast.Walk(subTree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
					if !entering || ast.NodeListItem != n.Type {
						return ast.WalkContinue
					}

					if n.ID == operation.ID {
						needSyncDel2AvBlock = false
						return ast.WalkStop
					}
					return ast.WalkContinue
				})

				break
			}
		}
	}

	if needSyncDel2AvBlock {
		syncDelete2AvBlock(node, tree, true, tx)
	}

	deletedNode = node
	return
}

func syncDelete2AvBlock(node *ast.Node, nodeTree *parse.Tree, delChildrenWhenDelParent bool, tx *Transaction) {
	tx.collectDeletedAttributeViewBlocks(node, nodeTree, delChildrenWhenDelParent)

	avIDs, err := tx.syncDelete2Block(node, nodeTree)
	if err != nil {
		tx.setSourceError(err)
	}
	for _, avID := range avIDs {
		ReloadAttrView(avID)
	}
}

func (tx *Transaction) syncDelete2Block(node *ast.Node, nodeTree *parse.Tree) (changedAvIDs []string, err error) {
	ast.Walk(node, func(n *ast.Node, entering bool) ast.WalkStatus {
		if !entering || ast.NodeAttributeView != n.Type {
			return ast.WalkContinue
		}

		avID := n.AttributeViewID
		isMirror := av.IsMirror(avID)
		if tx != nil {
			tx.sourceMirrors = append(tx.sourceMirrors, av.BlockRelRecovery{ID: n.ID, AttributeViewID: avID, BoxID: nodeTree.Box})
		}
		changed, removeErr := av.RemoveBlockRelWithError(avID, n.ID, treenode.ExistBlockTree)
		if removeErr != nil {
			err = removeErr
			return ast.WalkStop
		}
		if changed {
			changedAvIDs = append(changedAvIDs, avID)
		}

		if isMirror {
			// 删除镜像数据库节点后不需要解绑块，因为其他镜像节点还在使用
			return ast.WalkContinue
		}

		attrView, loadErr := av.ParseAttributeView(avID)
		if loadErr != nil {
			err = loadErr
			return ast.WalkStop
		}

		trees, nodes := tx.getAttrViewBoundNodes(attrView)
		if tx != nil && tx.sourceErr != nil {
			err = tx.sourceErr
			return ast.WalkStop
		}
		for _, toChangNode := range nodes {
			oldAttrs := parse.IAL2Map(toChangNode.KramdownIAL)
			avs := toChangNode.IALAttr(av.NodeAttrNameAvs)
			if "" != avs {
				avIDs := strings.Split(avs, ",")
				avIDs = gulu.Str.RemoveElem(avIDs, avID)
				if 1 > len(avIDs) {
					toChangNode.RemoveIALAttr(av.NodeAttrNameAvs)
				} else {
					toChangNode.SetIALAttr(av.NodeAttrNameAvs, strings.Join(avIDs, ","))
				}
			}
			avNames := getAvNames(toChangNode.IALAttr(av.NodeAttrNameAvs))
			toChangNode.SetIALAttr(av.NodeAttrViewNames, avNames)
			if tx != nil {
				tx.stageSourceBlockAttrs(oldAttrs, toChangNode)
			} else {
				pushBlockAttrs(oldAttrs, toChangNode)
			}
		}

		for _, tree := range trees {
			if nodeTree.ID != tree.ID {
				if tx != nil {
					tx.writeTree(tree)
				} else if err = indexWriteTreeUpsertQueue(tree); err != nil {
					return ast.WalkStop
				}
			}
		}
		return ast.WalkContinue
	})

	changedAvIDs = gulu.Str.RemoveDuplicatedElem(changedAvIDs)
	return
}

func collectDeletedAttributeViewBlocks(node *ast.Node, delChildrenWhenDelParent bool, deletedAttrViewBlockIDs map[string]map[string]struct{}) {
	collect := func(n *ast.Node) {
		avs := n.IALAttr(av.NodeAttrNameAvs)
		if "" == avs {
			return
		}
		for avID := range strings.SplitSeq(avs, ",") {
			blockIDs := deletedAttrViewBlockIDs[avID]
			if nil == blockIDs {
				blockIDs = map[string]struct{}{}
				deletedAttrViewBlockIDs[avID] = blockIDs
			}
			blockIDs[n.ID] = struct{}{}
		}
	}
	if !delChildrenWhenDelParent {
		collect(node)
		return
	}
	ast.Walk(node, func(n *ast.Node, entering bool) ast.WalkStatus {
		if entering && n.IsBlock() {
			collect(n)
		}
		return ast.WalkContinue
	})
}

func groupDeletedAttributeViewBlocks(boundAVIDs map[string][]string) (ret map[string]map[string]struct{}) {
	ret = map[string]map[string]struct{}{}
	for blockID, avIDs := range boundAVIDs {
		blockID = strings.TrimSpace(blockID)
		if "" == blockID {
			continue
		}
		for _, avID := range avIDs {
			avID = strings.TrimSpace(avID)
			if "" == avID {
				continue
			}
			blockIDs := ret[avID]
			if nil == blockIDs {
				blockIDs = map[string]struct{}{}
				ret[avID] = blockIDs
			}
			blockIDs[blockID] = struct{}{}
		}
	}
	return
}

func (tx *Transaction) flushDeletedAttributeViewBlocks() {
	if tx.attributeViewDeletionErr == nil {
		tx.attributeViewDeletionErr = tx.flushAttributeViewBlockDeletions()
	}
	tx.deletedAttrViewBlockIDs = map[string]map[string]struct{}{}
}

// 非编辑器删除先准备整批数据库变化，保存失败或文档删除失败时统一回滚。
func (tx *Transaction) prepareDeletedBoundAttributeViewBlocks(deleted map[string]map[string]struct{}, boxID string) (
	before, after map[string]*av.AttributeView, err error) {
	before, after = map[string]*av.AttributeView{}, map[string]*av.AttributeView{}
	for _, id := range sortedAttributeViewFieldKeys(deleted) {
		original := before[id]
		if original == nil {
			original, err = tx.readAttributeViewForMutation(id, "", boxID)
			if errors.Is(err, av.ErrViewNotFound) {
				continue
			}
			if err != nil {
				return nil, nil, err
			}
		}
		current := after[id]
		if current == nil {
			current, err = cloneAttributeViewForFieldMutation(original)
			if err != nil {
				return nil, nil, err
			}
		}
		if !removeAttributeViewBoundBlocks(current, deleted[id]) {
			continue
		}
		before[id], after[id] = original, current
		if err = tx.clearDeletedAttributeViewRelations(original, current, "", boxID, before, after); err != nil {
			return nil, nil, err
		}
	}
	for _, view := range after {
		regenAttrViewGroups(view)
	}
	return before, after, nil
}

func removeAttributeViewBoundBlocks(attrView *av.AttributeView, deletedBlockIDs map[string]struct{}) (changed bool) {
	return removeAttributeViewBoundItems(attrView, deletedBlockIDs, false)
}

func removeAttributeViewBoundItems(attrView *av.AttributeView, deletedBlockIDs map[string]struct{}, removeValues bool) (changed bool) {
	if nil == attrView {
		return false
	}

	blockValues := attrView.GetBlockKeyValues()
	if nil == blockValues {
		return false
	}
	values := make([]*av.Value, 0, len(blockValues.Values))
	itemIDs := map[string]bool{}
	for _, blockValue := range blockValues.Values {
		if nil != blockValue && nil != blockValue.Block {
			if _, deleted := deletedBlockIDs[blockValue.Block.ID]; deleted {
				changed = true
				if blockValue.BlockID != "" {
					itemIDs[blockValue.BlockID] = true
				}
				continue
			}
		}
		values = append(values, blockValue)
	}
	if changed {
		if attrView.HasSubItems() {
			ids := make([]string, 0, len(itemIDs))
			for id := range itemIDs {
				ids = append(ids, id)
			}
			if err := attrView.PromoteSubItemsForRemoval(ids); err != nil {
				return false
			}
		}
		blockValues.Values = values
		if !removeValues {
			if attrView.HasSubItems() {
				for _, kv := range attrView.KeyValues {
					if attrView.IsSubItemsKey(kv.Key.ID) {
						kv.Values = slices.DeleteFunc(kv.Values, func(value *av.Value) bool { return value != nil && itemIDs[value.BlockID] })
					}
				}
			}
			return true
		}
		for _, kv := range attrView.KeyValues {
			if kv != blockValues {
				kv.Values = slices.DeleteFunc(kv.Values, func(value *av.Value) bool { return value != nil && itemIDs[value.BlockID] })
			}
		}
		for _, view := range attrView.Views {
			view.ItemIDs = slices.DeleteFunc(view.ItemIDs, func(id string) bool { return itemIDs[id] })
			for _, group := range view.Groups {
				group.GroupItemIDs = slices.DeleteFunc(group.GroupItemIDs, func(id string) bool { return itemIDs[id] })
			}
		}
		for id := range itemIDs {
			delete(attrView.CardCoverPositions, id)
		}
	}
	return
}

// 只在同一批连续插入正文段落期间复用，前后的删除及其他事务各自校验。
type paragraphInsertBatch struct {
	anchor   *ast.Node
	existing map[string]bool
}

func (tx *Transaction) doLargeInsert(operations []*Operation) *TxErr {
	var tree *parse.Tree
	for _, id := range []string{operations[0].ID, operations[0].PreviousID, operations[0].ParentID, operations[0].NextID} {
		var err error
		tree, err = tx.loadTree(id)
		if err != nil && !errors.Is(err, ErrBlockNotFound) {
			return loadTreeTxErr(id, err)
		}
		if tree != nil {
			break
		}
	}

	if nil == tree {
		logging.LogErrorf("load tree [%s] failed", operations[0].ID)
		return &TxErr{code: TxErrCodeReloadUI, msg: "insertion target block not found"}
	}

	var batch paragraphInsertBatch
	for _, operation := range operations {
		if txErr := tx.doInsertWithBatch(operation, tree, &batch); nil != txErr {
			return txErr
		}
	}

	tx.writeTree(tree)
	return nil
}

func (tx *Transaction) doInsert(operation *Operation) (ret *TxErr) {
	var bt *treenode.BlockTree
	bts := treenode.GetBlockTrees([]string{operation.ParentID, operation.PreviousID, operation.NextID})
	for _, b := range bts {
		if "" != b.ID {
			bt = b
			break
		}
	}
	if nil == bt {
		// 全局 blocktree 找不到时，遍历已打开的加密笔记本查找
		for _, encBoxID := range treenode.GetOpenedEncryptedBoxIDs() {
			encBTs := treenode.GetBlockTreesInBox([]string{operation.ParentID, operation.PreviousID, operation.NextID}, encBoxID)
			for _, b := range encBTs {
				if "" != b.ID {
					bt = b
					break
				}
			}
			if nil != bt {
				break
			}
		}
	}
	if nil == bt {
		logging.LogWarnf("not found block tree [%s, %s, %s]", operation.ParentID, operation.PreviousID, operation.NextID)
		return &TxErr{code: TxErrCodeReloadUI, msg: "insertion target block not found"}
	}

	var err error
	tree, err := tx.loadTreeByBlockTree(bt)
	if err != nil {
		return loadTreeTxErr(bt.ID, err)
	}

	if ret = tx.doInsert0(operation, tree); nil != ret {
		return
	}
	tx.writeTree(tree)
	return
}

func (tx *Transaction) doInsert0(operation *Operation, tree *parse.Tree) (ret *TxErr) {
	return tx.doInsertWithBatch(operation, tree, nil)
}

func (tx *Transaction) doInsertWithBatch(operation *Operation, tree *parse.Tree, batch *paragraphInsertBatch) (ret *TxErr) {
	var node *ast.Node
	nextID, previousID := operation.NextID, operation.PreviousID
	anchorID, anchorName := nextID, "nextID"
	if anchorID == "" {
		anchorID, anchorName = previousID, "previousID"
	}
	// 按插入优先级检查实际生效的同级锚点，文档根没有父节点，不能在其前后插入块。
	if anchorID != "" {
		if batch != nil && batch.anchor != nil && batch.anchor.ID == anchorID {
			node = batch.anchor
		} else {
			node = treenode.GetNodeInTree(tree, anchorID)
		}
		if node == nil {
			logging.LogErrorf("get node [%s] in tree [%s] failed", anchorID, tree.Root.ID)
			return &TxErr{code: TxErrCodeBlockNotFound, id: anchorID, msg: "insertion target block not found"}
		}
		if node.Parent == nil {
			return &TxErr{code: TxErrCodeReloadUI, msg: fmt.Sprintf("`%s` cannot be the ID of a document", anchorName)}
		}
	}

	data := strings.ReplaceAll(operation.Data.(string), editor.FrontEndCaret, "")
	subTree := tx.luteEngine.BlockDOM2Tree(data)
	operation.restoreInsertedGlobalAttributes(tree.Root, subTree.Root, tree.Box)
	if !tx.isReplay && strings.Contains(data, "pre-block-ref") && strings.Contains(data, "tag") && resolveInlineTags(subTree.Root, tree) {
		operation.Data = tx.renderInsertBlockDOM(subTree)
	}
	var insertParent *ast.Node
	if node != nil {
		insertParent = node.Parent
	} else {
		insertParent = treenode.GetNodeInTree(tree, operation.ParentID)
	}
	if changed, insertErr := unwrapNativeContainerInsert(subTree.Root, insertParent, true); insertErr != nil {
		return &TxErr{code: TxErrCodeReloadUI, msg: insertErr.Error(), id: operation.ParentID}
	} else if changed {
		operation.Data = tx.renderInsertBlockDOM(subTree)
	}
	subTree.Box, subTree.Path = tree.Box, tree.Path
	if batch != nil {
		// 单段落后可能附带块属性节点，容器解包和多块片段仍按实际文档重新校验。
		first := subTree.Root.FirstChild
		if node == nil || node.Type != ast.NodeParagraph || insertParent != tree.Root ||
			first == nil || first.Type != ast.NodeParagraph ||
			(first.Next != nil && (first.Next.Type != ast.NodeKramdownBlockIAL || first.Next.Next != nil)) ||
			!tx.fromAPI || tx.isReplay {
			*batch = paragraphInsertBatch{}
			batch = nil
		} else {
			batch.anchor = node
		}
	}
	if err := tx.validateBlockWriteIDsForBatch(subTree.Root, tree, nil, batch); err != nil {
		return &TxErr{code: TxErrCodePushMsg, msg: err.Error(), id: operation.ParentID}
	}
	if tx.fromAPI {
		operation.Data = tx.renderInsertBlockDOM(subTree)
	}
	tx.processGlobalAssets(subTree)
	// 兜底校验：禁止跨加密边界块引（粘贴/拖拽/API 直调可能携带跨边界引用）
	tx.degradeCrossBoundaryBlockRefs(subTree.Root, subTree.Box)

	insertedNode := subTree.Root.FirstChild
	if nil == insertedNode {
		logging.LogErrorf("invalid data tree: insert op id[%s] parent[%s] previous[%s] next[%s] root[%s]",
			operation.ID, operation.ParentID, operation.PreviousID, operation.NextID, tree.Root.ID)
		return &TxErr{code: TxErrCodeBlockNotFound, msg: "invalid data tree"}
	}
	var remains []*ast.Node
	for remain := insertedNode.Next; nil != remain; remain = remain.Next {
		if ast.NodeKramdownBlockIAL != remain.Type {
			if "" == remain.ID {
				remain.ID = ast.NewNodeID()
				remain.SetIALAttr("id", remain.ID)
			}
			remains = append(remains, remain)
		}
	}
	if !ast.IsNodeIDPattern(insertedNode.ID) {
		insertedNode.ID = ast.NewNodeID()
		insertedNode.SetIALAttr("id", insertedNode.ID)
	}
	if ast.NodeAttributeView == insertedNode.Type {
		if !ast.IsNodeIDPattern(insertedNode.AttributeViewID) {
			insertedNode.AttributeViewID = ast.NewNodeID()
		}
	}
	attrViews := map[string]*av.AttributeView{}
	if normalizeDatabaseBlockViews(subTree.Root, tree.Box, attrViews) {
		operation.Data = tx.renderInsertBlockDOM(subTree)
	}

	if "" != nextID {
		if ast.NodeList == insertedNode.Type && nil != node.Parent && ast.NodeList == node.Parent.Type {
			insertedNode = insertedNode.FirstChild
		}
		node.InsertBefore(insertedNode)
		for _, remain := range remains {
			node.InsertBefore(remain)
		}
	} else if "" != previousID {
		if ast.NodeHeading == node.Type && treenode.IsSelfFolded(node) {
			children := treenode.HeadingChildren(node)
			if l := len(children); 0 < l {
				node = children[l-1]
			}
		}
		if ast.NodeList == insertedNode.Type && nil != node.Parent && ast.NodeList == node.Parent.Type {
			insertedNode = insertedNode.FirstChild
		}
		for i := len(remains) - 1; 0 <= i; i-- {
			remain := remains[i]
			node.InsertAfter(remain)
		}
		node.InsertAfter(insertedNode)
	} else {
		node = insertParent
		if nil == node {
			logging.LogErrorf("get node [%s] in tree [%s] failed", operation.ParentID, tree.Root.ID)
			return &TxErr{code: TxErrCodeBlockNotFound, id: operation.ParentID}
		}
		if ast.NodeSuperBlock == node.Type {
			// 在布局节点后插入
			node.FirstChild.Next.InsertAfter(insertedNode)
		} else {
			if ast.NodeList == insertedNode.Type && nil != insertedNode.FirstChild && operation.ID == insertedNode.FirstChild.ID && operation.ID != insertedNode.ID {
				// 将一个列表项移动到另一个列表的第一项时 https://github.com/siyuan-note/siyuan/issues/2341
				insertedNode = insertedNode.FirstChild
			}

			if ast.NodeListItem == node.Type && 3 == node.ListData.Typ {
				// 在任务列表标记节点后插入
				node.FirstChild.InsertAfter(insertedNode)
				for _, remain := range remains {
					node.FirstChild.InsertAfter(remain)
				}
			} else {
				if !node.IsContainerBlock() {
					for i := len(remains) - 1; 0 <= i; i-- {
						remain := remains[i]
						node.InsertAfter(remain)
					}
					node.InsertAfter(insertedNode)
				} else {
					for i := len(remains) - 1; 0 <= i; i-- {
						remain := remains[i]
						node.PrependChild(remain)
					}
					node.PrependChild(insertedNode)
				}
			}
		}
	}

	treenode.CreatedUpdated(insertedNode)
	tx.nodes[insertedNode.ID] = insertedNode
	tx.markStructureCheck(insertedNode)
	for _, remain := range remains {
		tx.markStructureCheck(remain)
	}

	// 收集引用的定义块 ID
	refDefIDs := getRefDefIDs(insertedNode)
	// 推送定义节点引用计数
	for _, defID := range refDefIDs {
		task.AppendAsyncTaskWithDelay(task.SetDefRefCount, util.SQLFlushInterval, refreshRefCount, defID)
	}
	// 新插入块中的引用均为本次新增，刷新其最近引用时间用于块引"最近引用"排序
	TouchRefUsed(refDefIDs)
	// 粘贴被引用的块后需刷新目标文档的引用计数，否则目标文档级计数角标不会更新
	task.AppendAsyncTaskWithDelay(task.SetDefRefCount, util.SQLFlushInterval, refreshRefCount, tree.Root.ID)

	tx.upsertAvBlockRel(insertedNode, tree)

	// 复制为副本时移除数据库绑定状态 https://github.com/siyuan-note/siyuan/issues/12294
	insertedNode.RemoveIALAttr(av.NodeAttrNameAvs)
	insertedNode.RemoveIALAttr(av.NodeAttrViewNames)
	insertedNode.RemoveIALAttrsByPrefix(av.NodeAttrViewStaticText)

	// 复制为副本时移除闪卡相关属性 https://github.com/siyuan-note/siyuan/issues/13987
	if !tx.isReplay {
		if insertedNode.IALAttr(NodeAttrRiffDecks) != "" {
			insertedNode.RemoveIALAttr(NodeAttrRiffDecks)
			// 重做使用规范化后的插入数据，副本保持与首次插入一致的闪卡状态。
			normalized := tx.luteEngine.BlockDOM2Tree(operation.Data.(string))
			if copied := treenode.GetNodeInTree(normalized, insertedNode.ID); copied != nil {
				copied.RemoveIALAttr(NodeAttrRiffDecks)
				operation.Data = tx.renderInsertBlockDOM(normalized)
			}
		}
	}

	if ast.NodeAttributeView == insertedNode.Type {
		// 插入数据库块时需要重新绑定其中已经存在的块
		// 比如剪切操作时，会先进行 delete 数据库解绑块，这里需要重新绑定 https://github.com/siyuan-note/siyuan/issues/13031
		attrView := cachedAttributeViewForBox(insertedNode.AttributeViewID, tree.Box, attrViews)
		if nil != attrView {
			trees, toBindNodes := tx.getAttrViewBoundNodes(attrView)
			for _, toBindNode := range toBindNodes {
				t := trees[toBindNode.ID]
				bindBlockAv0(tx, insertedNode.AttributeViewID, toBindNode, t)
			}
		}
	}

	operation.ID = insertedNode.ID
	operation.ParentID = insertedNode.Parent.ID
	return
}

func (tx *Transaction) processGlobalAssets(tree *parse.Tree) {
	if !tx.isGlobalAssetsInit {
		tx.assetsDir = getAssetsDir(filepath.Join(util.DataDir, tree.Box), filepath.Dir(filepath.Join(util.DataDir, tree.Box, tree.Path)))
		tx.isGlobalAssets = strings.HasPrefix(tx.assetsDir, filepath.Join(util.DataDir, "assets"))
		tx.isGlobalAssetsInit = true
	}

	if tx.isGlobalAssets {
		return
	}

	// 本地资源文件需要移动到用户手动建立的 assets 下 https://github.com/siyuan-note/siyuan/issues/2410
	ast.Walk(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
		if !entering {
			return ast.WalkContinue
		}

		if ast.NodeLinkDest == n.Type && bytes.HasPrefix(n.Tokens, []byte("assets/")) {
			assetP := gulu.Str.FromBytes(n.Tokens)
			assetPath, e := GetAssetAbsPathInBox(assetP, tree.Box)
			if nil != e {
				logging.LogErrorf("get path of asset [%s] failed: %s", assetP, e)
				return ast.WalkContinue
			}

			if !strings.HasPrefix(assetPath, filepath.Join(util.DataDir, "assets")) {
				// 非全局 assets 则跳过
				return ast.WalkContinue
			}

			// 只有全局 assets 才移动到相对 assets
			if !filelock.IsExist(assetPath) {
				// 未下载的资源保留全局引用，文档事务不触发网络请求。
				return ast.WalkContinue
			}
			targetP := filepath.Join(tx.assetsDir, filepath.Base(assetPath))
			if e = filelock.Rename(assetPath, targetP); e != nil {
				logging.LogErrorf("copy path of asset from [%s] to [%s] failed: %s", assetPath, targetP, e)
				return ast.WalkContinue
			}
		}
		return ast.WalkContinue
	})
}

func (tx *Transaction) doUpdate(operation *Operation) (ret *TxErr) {
	if operation.reviewMarkIDs != nil {
		return tx.prepareFlashcardReviewMarks(operation)
	}
	id := operation.ID
	updateData, ok := operation.Data.(string)
	if !ok || "" == updateData {
		msg := "update data is invalid"
		logging.LogError(msg)
		return &TxErr{code: TxErrCodePushMsg, msg: msg, id: id}
	}

	tree, err := tx.loadTree(id)
	if err != nil {
		return loadTreeTxErr(id, err)
	}

	data := strings.ReplaceAll(updateData, editor.FrontEndCaret, "")
	if "" == data {
		msg := "update data is invalid"
		logging.LogError(msg)
		return &TxErr{code: TxErrCodePushMsg, msg: msg, id: id}
	}

	subTree := tx.luteEngine.BlockDOM2Tree(data)
	operation.restoredGlobalAttributes[tree.Box].restore(subTree.Root)
	subTree.ID, subTree.Box, subTree.Path = tree.ID, tree.Box, tree.Path
	oldNode := treenode.GetNodeInTree(tree, id)
	if nil == oldNode {
		logging.LogErrorf("get node [%s] in tree [%s] failed", id, tree.Root.ID)
		return &TxErr{code: TxErrCodeBlockNotFound, msg: ErrBlockNotFound.Error(), id: id}
	}

	updatedNode, resolveErr := resolveBlockUpdateNode(oldNode, subTree.Root)
	if resolveErr != nil {
		logging.LogErrorf("resolve updated block [%s] failed: %s", id, resolveErr)
		return &TxErr{code: TxErrCodePushMsg, msg: resolveErr.Error(), id: id}
	}
	if !tx.isReplay && tx.tagMutationSources == nil && strings.Contains(data, "pre-block-ref") && strings.Contains(data, "tag") && resolveInlineTags(updatedNode, tree) {
		data = tx.luteEngine.Tree2BlockDOM(subTree, tx.luteEngine.RenderOptions, tx.luteEngine.ParseOptions)
		operation.Data = data
	}
	if err = tx.validateBlockWriteIDs(updatedNode, tree, oldNode); err != nil {
		return &TxErr{code: TxErrCodePushMsg, msg: err.Error(), id: id}
	}
	preserveGlobalAttributes(oldNode, updatedNode)
	if ast.NodeTable == oldNode.Type && ast.NodeTable == updatedNode.Type &&
		(treenode.HasTableCellRich(oldNode) || "1" == oldNode.IALAttr(treenode.TableCellRichTableAttribute)) &&
		"1" != updatedNode.IALAttr(treenode.TableCellRichTableAttribute) {
		if !tx.isReplay || "" != updatedNode.IALAttr(treenode.TableCellRichTableAttribute) {
			return &TxErr{code: TxErrCodeReloadUI, msg: "table update omitted rich text format metadata", id: id}
		}
		// 撤销日志中的普通表格快照保留富文本格式标记，确保连续撤销和重做可恢复。
		updatedNode.SetIALAttr(treenode.TableCellRichTableAttribute, "1")
		data = tx.luteEngine.Tree2BlockDOM(subTree, tx.luteEngine.RenderOptions, tx.luteEngine.ParseOptions)
		operation.Data = data
	}
	if err = treenode.ValidateTableCellRich(updatedNode); nil != err {
		return &TxErr{code: TxErrCodeReloadUI, msg: err.Error(), id: id}
	}
	if err = treenode.ValidateBlockReplacement(oldNode, updatedNode); err != nil {
		logging.LogErrorf("validate updated block [%s] structure failed: %s", id, err)
		return &TxErr{code: TxErrCodeReloadUI, msg: err.Error(), id: id}
	}
	if err = validateBlockUpdateType(oldNode, updatedNode, operation.LockType); err != nil {
		logging.LogError(err.Error())
		return &TxErr{code: TxErrCodePushMsg, msg: err.Error(), id: id}
	}
	attrViews := map[string]*av.AttributeView{}
	if normalizeDatabaseBlockViews(updatedNode, tree.Box, attrViews) {
		data = tx.luteEngine.Tree2BlockDOM(subTree, tx.luteEngine.RenderOptions, tx.luteEngine.ParseOptions)
		operation.Data = data
	}

	// 收集引用的定义块 ID
	oldDefIDs := getRefDefIDs(oldNode)
	var newDefIDs []string

	// 兜底校验：禁止跨加密边界块引（加密笔记本↔ 普通 box，或不同加密笔记本之间）
	tx.degradeCrossBoundaryBlockRefs(subTree.Root, subTree.Box)

	var unlinks []*ast.Node
	ast.Walk(subTree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
		if !entering {
			return ast.WalkContinue
		}

		if ast.NodeTextMark == n.Type {
			if n.IsTextMarkType("inline-math") {
				// 富文本单元格中的行级公式是派生投影，空公式块也需要保留对应节点。
				if "" == strings.TrimSpace(n.TextMarkInlineMathContent) &&
					(nil == n.Parent || nil == n.Parent.TableCellRich) {
					// 剔除空白的行级公式
					unlinks = append(unlinks, n)
				}
			}
		}
		return ast.WalkContinue
	})
	for _, n := range unlinks {
		n.Unlink()
	}
	treenode.WalkWithInlineTitles(subTree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
		if !entering {
			return ast.WalkContinue
		}
		if ast.NodeTextMark == n.Type && n.IsTextMarkType("block-ref") {
			if "" == n.TextMarkBlockRefID {
				// 已被 degradeCrossBoundaryBlockRefs 降级为纯文本，跳过引用处理
				return ast.WalkContinue
			}

			sql.CacheRef(subTree, n)

			if "d" == n.TextMarkBlockRefSubtype {
				// 偶发编辑文档标题后引用处的动态锚文本不更新 https://github.com/siyuan-note/siyuan/issues/5891
				// 使用缓存的动态锚文本强制覆盖当前块中的引用节点动态锚文本
				if dRefText := treenode.GetDynamicRefText(n.TextMarkBlockRefID, tree.Box); "" != dRefText {
					n.TextMarkTextContent = dRefText
				}
			}

			newDefIDs = append(newDefIDs, n.TextMarkBlockRefID)
		}
		return ast.WalkContinue
	})

	oldDefIDs = gulu.Str.RemoveDuplicatedElem(oldDefIDs)
	newDefIDs = gulu.Str.RemoveDuplicatedElem(newDefIDs)
	refDefIDs := oldDefIDs

	if !slices.Equal(oldDefIDs, newDefIDs) { // 如果引用发生了变化，则推送定义节点引用计数
		refDefIDs = append(refDefIDs, newDefIDs...)
		refDefIDs = gulu.Str.RemoveDuplicatedElem(refDefIDs)
		for _, defID := range refDefIDs {
			task.AppendAsyncTaskWithDelay(task.SetDefRefCount, util.SQLFlushInterval, refreshRefCount, defID)
		}

		// 本次新增引用的目标块，刷新其最近引用时间用于块引"最近引用"排序
		var newRefDefIDs []string
		for _, defID := range newDefIDs {
			if !gulu.Str.Contains(defID, oldDefIDs) {
				newRefDefIDs = append(newRefDefIDs, defID)
			}
		}
		TouchRefUsed(newRefDefIDs)
	}

	if ast.NodeListItem == oldNode.Type {
		tx.markListItemFoldCandidate(oldNode, tree)
	}

	tx.captureIndexReplacement(tree, oldNode, updatedNode)
	if oldNode.IsContainerBlock() {
		// 更新容器块的话需要考虑其子块中可能存在的折叠标题，需要把这些折叠标题的下方块移动到新节点下面
		treenode.MoveFoldHeading(updatedNode, oldNode)
	}

	cache.PutBlockIALInBox(updatedNode.ID, tree.Box, parse.IAL2Map(updatedNode.KramdownIAL))

	if ast.NodeHTMLBlock == updatedNode.Type {
		content := string(updatedNode.Tokens)
		// 剔除连续的空行（包括空行内包含空格的情况） https://github.com/siyuan-note/siyuan/issues/15377
		var newLines []string
		lines := strings.SplitSeq(content, "\n")
		for line := range lines {
			if strings.TrimSpace(line) != "" {
				newLines = append(newLines, line)
			}
		}
		updatedNode.Tokens = []byte(strings.Join(newLines, "\n"))
	}

	removedNodes := getRemovedNodes(oldNode, updatedNode)
	for _, n := range removedNodes {
		syncDelete2AvBlock(n, tree, false, tx)
	}

	// 将不属于折叠标题的块移动到折叠标题下方，需要展开折叠标题
	needUnfoldParentHeading := 0 < oldNode.HeadingLevel && (0 == updatedNode.HeadingLevel || oldNode.HeadingLevel < updatedNode.HeadingLevel)

	oldParentFoldedHeading := treenode.GetParentFoldedHeading(oldNode)
	// 将原先折叠标题下的块提升为与折叠标题同级或更高一级的标题时，需要在折叠标题后插入该提升后的标题块（只需要推送界面插入）
	needInsertAfterParentHeading := nil != oldParentFoldedHeading && 0 != updatedNode.HeadingLevel && updatedNode.HeadingLevel <= oldParentFoldedHeading.HeadingLevel

	oldNode.InsertAfter(updatedNode)
	oldNode.Unlink()

	batchRootID, _ := operation.Context["headingBatchRootID"].(string)
	preserveHeadingFold := batchRootID == tree.Root.ID && oldNode.Type == ast.NodeHeading && updatedNode.Type == ast.NodeHeading
	if needUnfoldParentHeading && !preserveHeadingFold {
		newParentFoldedHeading := treenode.GetParentFoldedHeading(updatedNode)
		if nil == oldParentFoldedHeading || (nil != newParentFoldedHeading && oldParentFoldedHeading.ID != newParentFoldedHeading.ID) {
			unfoldHeading(newParentFoldedHeading, updatedNode)
		}
	}

	if needInsertAfterParentHeading && !preserveHeadingFold {
		insertDom := data
		if 2 == len(tx.DoOperations) && "foldHeading" == tx.DoOperations[1].Action {
			treenode.SetSelfFolded(updatedNode, true)
			insertDom = tx.luteEngine.RenderNodeBlockDOM(updatedNode)
		}

		evt := util.NewCmdResult("transactions", 0, util.PushModeBroadcast)
		evt.Data = []*Transaction{{
			DoOperations:   []*Operation{{Action: "insert", ID: updatedNode.ID, PreviousID: oldParentFoldedHeading.ID, Data: insertDom}},
			UndoOperations: []*Operation{{Action: "delete", ID: updatedNode.ID}},
		}}
		util.PushEvent(evt)
	}

	if avNames := getAvNames(updatedNode.IALAttr(av.NodeAttrNameAvs)); "" != avNames {
		// updateBlock 会清空数据库角标 https://github.com/siyuan-note/siyuan/issues/16549
		runBackgroundRefresh(200*time.Millisecond, func() {
			oldAttrs := parse.IAL2Map(updatedNode.KramdownIAL)
			updatedNode.SetIALAttr(av.NodeAttrViewNames, avNames)
			pushBlockAttrs(oldAttrs, updatedNode)
		})
	}

	treenode.CreatedUpdated(updatedNode)
	tx.captureIndexReplacement(tree, updatedNode, updatedNode)
	tx.nodes[updatedNode.ID] = updatedNode
	tx.writeTreeWithIndexChanges(tree)

	tx.upsertAvBlockRel(updatedNode, tree)

	return
}

func unfoldHeading(heading, currentNode *ast.Node) {
	if nil == heading {
		return
	}

	treenode.SetSelfFolded(heading, false)

	util.BroadcastByType("protyle", "unfoldHeading", 0, "", map[string]any{"id": heading.ID, "currentNodeID": currentNode.ID})
}

func getRefDefIDs(node *ast.Node) (refDefIDs []string) {
	treenode.WalkWithInlineTitles(node, func(n *ast.Node, entering bool) ast.WalkStatus {
		if !entering {
			return ast.WalkContinue
		}

		if treenode.IsBlockRef(n) {
			refDefIDs = append(refDefIDs, n.TextMarkBlockRefID)
		} else if treenode.IsEmbedBlockRef(n) {
			defID := treenode.GetEmbedBlockRef(n)
			refDefIDs = append(refDefIDs, defID)
		}
		return ast.WalkContinue
	})
	refDefIDs = gulu.Str.RemoveDuplicatedElem(refDefIDs)
	return
}

// degradeCrossBoundaryBlockRefs 遍历树，把跨越加密边界的块引节点降级为纯文本。
// 加密笔记本禁止跨边界块引（双向）：防止手工输入/拖拽/粘贴/API 直调绕过前端搜索分流。
// 返回被降级的引用数。
func degradeCrossBoundaryBlockRefs(root *ast.Node, srcBox string) int {
	return degradeCrossBoundaryBlockRefs0(root, srcBox, nil)
}

func (tx *Transaction) degradeCrossBoundaryBlockRefs(root *ast.Node, srcBox string) int {
	return degradeCrossBoundaryBlockRefs0(root, srcBox, tx.restoredCreatedDocBoxes)
}

func degradeCrossBoundaryBlockRefs0(root *ast.Node, srcBox string, restoredCreatedDocBoxes map[string]string) int {
	return degradeCrossBoundaryBlockRefsWithAllowed(root, srcBox, restoredCreatedDocBoxes, nil)
}

// degradeCrossBoundaryBlockRefsWithAllowed 与 degradeCrossBoundaryBlockRefs 语义相同，
// 额外把 allowedBlockIDs 视为本地块。导入 .sy.zip 时包内文档尚未入库，块树查不到，
// 只有把本次导入的全部块 ID 一并放行，才能既拦住包外引用又不误伤包内跨文档引用。
func degradeCrossBoundaryBlockRefsWithAllowed(root *ast.Node, srcBox string, restoredCreatedDocBoxes map[string]string,
	allowedBlockIDs map[string]bool) (degraded int) {
	localBlockIDs := map[string]struct{}{}
	ast.Walk(root, func(n *ast.Node, entering bool) ast.WalkStatus {
		if entering && n.IsBlock() && n.ID != "" {
			localBlockIDs[n.ID] = struct{}{}
		}
		return ast.WalkContinue
	})
	treenode.WalkWithInlineTitles(root, func(n *ast.Node, entering bool) ast.WalkStatus {
		if !entering {
			return ast.WalkContinue
		}

		if treenode.IsPreBlockRef(n) {
			key, valid := treenode.PreRefKeyOf(n)
			if !valid || !IsSameCryptoBoundary(srcBox, key.Box) {
				replacePreRef(n, "", "")
				degraded++
			}
			return ast.WalkContinue
		}
		if ast.NodeTextMark == n.Type && n.IsTextMarkType("block-ref") {
			if _, local := localBlockIDs[n.TextMarkBlockRefID]; local {
				return ast.WalkContinue
			}
			if allowedBlockIDs[n.TextMarkBlockRefID] {
				return ast.WalkContinue
			}
			if targetBox, restored := restoredCreatedDocBoxes[n.TextMarkBlockRefID]; restored && "" != targetBox && targetBox == srcBox {
				return ast.WalkContinue
			}
			if IsBlockRefCrossingBoundary(srcBox, n.TextMarkBlockRefID) {
				logging.LogWarnf("block ref crosses encrypted boundary, src box [%s] -> def block [%s], degrade to text", srcBox, n.TextMarkBlockRefID)
				n.TextMarkBlockRefID = ""
				n.TextMarkBlockRefSubtype = ""
				n.TextMarkType = strings.TrimSpace(strings.ReplaceAll(n.TextMarkType, "block-ref", ""))
				n.TextMarkTextContent = strings.TrimSpace(n.TextMarkTextContent)
				degraded++
			}
		}
		return ast.WalkContinue
	})
	return degraded
}

func getRemovedNodes(oldNode, newNode *ast.Node) (ret []*ast.Node) {
	oldNodes := map[string]*ast.Node{}
	ast.Walk(oldNode, func(n *ast.Node, entering bool) ast.WalkStatus {
		if !entering || !n.IsBlock() {
			return ast.WalkContinue
		}
		oldNodes[n.ID] = n
		return ast.WalkContinue
	})
	ast.Walk(newNode, func(n *ast.Node, entering bool) ast.WalkStatus {
		if !entering || !n.IsBlock() {
			return ast.WalkContinue
		}
		delete(oldNodes, n.ID)
		return ast.WalkContinue
	})
	for _, n := range oldNodes {
		ret = append(ret, n)
	}
	return
}

func (tx *Transaction) upsertAvBlockRel(node *ast.Node, tree *parse.Tree) {
	var affectedAvIDs []string
	ast.Walk(node, func(n *ast.Node, entering bool) ast.WalkStatus {
		if !entering {
			return ast.WalkContinue
		}

		if ast.NodeAttributeView == n.Type {
			avID := n.AttributeViewID
			if tx.isReplay {
				tx.sourceMirrors = append(tx.sourceMirrors, av.BlockRelRecovery{ID: n.ID, AttributeViewID: avID, BoxID: tree.Box})
			}
			if changed := av.UpsertBlockRel(avID, n.ID); changed {
				affectedAvIDs = append(affectedAvIDs, avID)
			}
		}
		return ast.WalkContinue
	})

	updatedNodes := []*ast.Node{node}
	var parents []*ast.Node
	for parent := node.Parent; nil != parent && ast.NodeDocument != parent.Type; parent = parent.Parent {
		parents = append(parents, parent)
	}
	updatedNodes = append(updatedNodes, parents...)
	for _, updatedNode := range updatedNodes {
		ast.Walk(updatedNode, func(n *ast.Node, entering bool) ast.WalkStatus {
			avs := n.IALAttr(av.NodeAttrNameAvs)
			if "" == avs {
				return ast.WalkContinue
			}

			avIDs := strings.Split(avs, ",")
			affectedAvIDs = append(affectedAvIDs, avIDs...)
			return ast.WalkContinue
		})
	}

	runBackgroundRefresh(100*time.Millisecond, func() {

		affectedAvIDs = gulu.Str.RemoveDuplicatedElem(affectedAvIDs)
		relatedAvIDs := av.GetSrcAvIDsForRefresh(affectedAvIDs)
		affectedAvIDs = append(affectedAvIDs, relatedAvIDs...)
		for _, avID := range affectedAvIDs {
			attrView, _ := av.ParseAttributeView(avID)
			if nil != attrView {
				regenAttrViewGroups(attrView)
				av.SaveAttributeView(attrView)
			}

			ReloadAttrView(avID)
		}
	})
}

func (tx *Transaction) doUpdateUpdated(operation *Operation) (ret *TxErr) {
	id := operation.ID
	tree, err := tx.loadTree(id)
	if err != nil {
		if errors.Is(err, ErrBlockNotFound) {
			logging.LogWarnf("not found block [%s]", id)
			return
		}

		return loadTreeTxErr(id, err)
	}

	node := treenode.GetNodeInTree(tree, id)
	if nil == node {
		logging.LogErrorf("get node [%s] in tree [%s] failed", id, tree.Root.ID)
		return &TxErr{code: TxErrCodeBlockNotFound, msg: ErrBlockNotFound.Error(), id: id}
	}

	node.SetIALAttr("updated", operation.Data.(string))
	treenode.CreatedUpdated(node)
	tx.nodes[node.ID] = node
	tx.writeTree(tree)
	return
}

func (tx *Transaction) doCreate(operation *Operation) (ret *TxErr) {
	tree := operation.Tree
	if nil == tree && nil != operation.Data {
		if t, ok := operation.Data.(*parse.Tree); ok {
			tree = t
		}
	}
	if nil == tree {
		return &TxErr{code: TxErrCodePushMsg, msg: "invalid create operation: tree is nil", id: operation.ID}
	}
	// 兜底校验：禁止跨加密边界块引（创建文档可能携带跨边界引用）
	// 必须在 getRefDefIDs 之前，避免跨边界引用被收集进引用缓存
	tx.degradeCrossBoundaryBlockRefs(tree.Root, tree.Box)
	tx.markStructureCheck(tree.Root)
	tx.writeTree(tree)
	// 新建文档中的引用均为本次新增，刷新其最近引用时间用于块引"最近引用"排序
	TouchRefUsed(getRefDefIDs(tree.Root))
	return
}

// doRestoreCreatedDoc 在首次执行时登记已创建文档，在重做时从快照恢复该文档。
func (tx *Transaction) doRestoreCreatedDoc(operation *Operation) (ret *TxErr) {
	tree := operation.Tree
	if nil == tree || nil == tree.Root || operation.ID != tree.Root.ID {
		return &TxErr{code: TxErrCodePushMsg, msg: "invalid created doc snapshot", id: operation.ID}
	}
	var existing *parse.Tree
	var loadErr error
	if "" != operation.templateDocTreeRootID {
		existing, loadErr = LoadTreeByBlockIDInExactBox(tree.Root.ID, tree.Box)
	} else {
		existing, loadErr = LoadTreeByBlockID(tree.Root.ID)
		if errors.Is(loadErr, ErrIndexing) {
			// 已知文档快照按原笔记本查找，后台索引任务不应阻止重做；下方仍检查目标文件是否存在。
			existing, loadErr = LoadTreeByBlockIDInExactBox(tree.Root.ID, tree.Box)
		}
	}
	if nil == loadErr && nil != existing {
		if "" != operation.templateDocTreeRootID || tx.isReplay || existing.Box != tree.Box || existing.Path != tree.Path {
			return &TxErr{code: TxErrCodePushMsg, msg: "created doc already exists", id: operation.ID}
		}
		tx.writeTree(existing)
		return
	}
	if nil != loadErr && !errors.Is(loadErr, ErrBlockNotFound) && !errors.Is(loadErr, ErrTreeNotFound) {
		return &TxErr{code: TxErrCodePushMsg, msg: loadErr.Error(), id: operation.ID}
	}
	box := Conf.Box(tree.Box)
	if nil == box {
		return &TxErr{code: TxErrCodePushMsg, msg: ErrBoxNotFound.Error(), id: operation.ID}
	}
	if box.Exist(tree.Path) {
		return &TxErr{code: TxErrCodePushMsg, msg: "created doc path already exists", id: operation.ID}
	}
	if ret = tx.doCreate(&Operation{Action: "create", Tree: tree}); nil == ret {
		if "" != operation.templateDocTreeRootID {
			tx.restoredTemplateCreatedDocs = append(tx.restoredTemplateCreatedDocs, tree)
		} else {
			tx.restoredCreatedDocs = append(tx.restoredCreatedDocs, tree)
		}
	}
	return
}

// doRemoveCreatedDoc 将本次新增条目生成的文档登记为提交阶段删除，删除前会进入文档历史。
func (tx *Transaction) doRemoveCreatedDoc(operation *Operation) (ret *TxErr) {
	if nil == operation.Tree || nil == operation.Tree.Root || operation.ID != operation.Tree.Root.ID {
		return &TxErr{code: TxErrCodePushMsg, msg: "invalid created doc snapshot", id: operation.ID}
	}
	tree, err := LoadTreeByBlockID(operation.ID)
	if nil != err {
		if errors.Is(err, ErrBlockNotFound) {
			return
		}
		return &TxErr{code: TxErrCodeBlockNotFound, msg: err.Error(), id: operation.ID}
	}
	if "" != operation.templateDocTreeRootID {
		tx.removedTemplateCreatedDocs = append(tx.removedTemplateCreatedDocs, tree)
	} else {
		tx.removedCreatedDocs = append(tx.removedCreatedDocs, tree)
	}
	return
}

func (tx *Transaction) doSetAttrs(operation *Operation) (ret *TxErr) {
	id := operation.ID
	attrs := map[string]string{}
	if err := gulu.JSON.UnmarshalJSON([]byte(operation.Data.(string)), &attrs); err != nil {
		logging.LogErrorf("unmarshal attrs failed: %s", err)
		return &TxErr{code: TxErrCodeBlockNotFound, id: id}
	}
	if value, ok := attrs[treenode.TagCreatedAttr]; ok && len(attrs) == 1 {
		if tx.isReplay {
			tx.replayedTagDates[id] = readTagDates(value)
		}
		return nil
	}
	var tree *parse.Tree
	var err error
	if _, scoped := operation.Context["expectedGlobalAttrs"]; scoped {
		box, _ := operation.Context["globalAttributeBox"].(string)
		bt, locateErr := ResolveGlobalAttributeBlock(id, box)
		if locateErr != nil {
			return loadTreeTxErr(id, locateErr)
		}
		tree, err = tx.loadIndexedTree(bt)
	} else {
		tree, err = tx.loadTree(id)
	}
	if err != nil {
		return loadTreeTxErr(id, err)
	}

	if names := operation.tagTitle; names[0] != "" {
		if tree.ID != id || treenode.ReadDocumentTitle(tree.Root).Text != names[0] {
			return documentTitleConflict(id)
		}
		if _, _, err = prepareDocRename(tree, names[1]); err != nil {
			return &TxErr{code: TxErrCodePushMsg, id: id, msg: err.Error(), cause: err}
		}
		tx.writeTree(tree)
		return nil
	}
	node := treenode.GetNodeInTree(tree, id)
	if nil == node {
		logging.LogErrorf("get node [%s] in tree [%s] failed", id, tree.Root.ID)
		return &TxErr{code: TxErrCodeBlockNotFound, id: id}
	}

	if operation.GlobalID != "" {
		if err = tx.validateGlobalFieldTarget(operation.GlobalID, attrs, node, tree.Box); err != nil {
			return &TxErr{code: TxErrCodePushMsg, id: id, msg: err.Error()}
		}
	}
	if raw, ok := operation.Context["expectedGlobalAttrs"].(string); ok {
		var expected map[string]string
		if err = gulu.JSON.UnmarshalJSON([]byte(raw), &expected); err != nil || len(expected) != len(attrs) {
			return &TxErr{code: TxErrCodePushMsg, id: id, msg: "invalid expected attribute values"}
		}
		for name := range attrs {
			if previous, exists := expected[name]; !exists || previous != node.IALAttr(name) {
				return &TxErr{code: TxErrCodePushMsg, id: id, msg: "block attributes changed since editing"}
			}
		}
		if err = tx.rememberAttributeViewTree(tree); err != nil {
			return &TxErr{code: TxErrCodePushMsg, id: id, msg: err.Error()}
		}
	}
	if IsBoxDoc(tree.Box, tree.ID) {
		attrs[DocHiddenAttr] = "true"
		if icon, ok := attrs["icon"]; ok {
			icon = filterBoxIcon(icon)
			attrs["icon"] = icon
			tx.boxIcons[tree.Box] = icon
		}
	}

	if operation.attributeViewAutomation {
		// 撤销和重做也要重新校验绑定范围，并在提交后统一广播最新属性。
		if err = tx.validateAttributeViewBinding(operation.AvID, tree); err == nil {
			err = tx.rememberAttributeViewMutationTree(id)
		}
		if err == nil {
			err = setNodeAttrsWithTx(tx, node, tree, attrs)
		}
		if err != nil {
			return &TxErr{code: TxErrHandleAttributeView, id: operation.AvID, msg: err.Error(), cause: err}
		}
		state := tx.attributeViewAutomations
		if state.iconSources == nil {
			state.iconSources = map[string]*ast.Node{}
		}
		state.iconSources[id] = node
		return nil
	}

	if _, setErr := setNodeAttrs0(tx, node, attrs, tree.Box); nil != setErr {
		logging.LogErrorf("set attrs failed: %s", setErr)
		return &TxErr{code: TxErrCodePushMsg, msg: setErr.Error(), id: id}
	}
	tx.writeTree(tree)
	cache.PutBlockIALInBox(id, tree.Box, parse.IAL2Map(node.KramdownIAL))
	refreshGlobalAttributeViews(attrs, node)
	return
}

func (tx *Transaction) markListItemFoldCandidate(node *ast.Node, tree *parse.Tree) {
	if nil == node || ast.NodeListItem != node.Type || "" == node.ID || nil == tree {
		return
	}
	if nil == tx.listItemFoldCandidateIDs {
		tx.listItemFoldCandidateIDs = map[string]struct{}{}
	}
	if _, ok := tx.listItemFoldCandidateIDs[node.ID]; ok {
		return
	}
	tx.listItemFoldCandidateIDs[node.ID] = struct{}{}
	tx.listItemFoldCandidates = append(tx.listItemFoldCandidates, listItemFoldCandidate{id: node.ID, tree: tree})
}

func listItemDirectBlockCount(node *ast.Node) (ret int) {
	for child := node.FirstChild; nil != child; child = child.Next {
		if child.IsBlock() && ast.NodeKramdownBlockIAL != child.Type {
			ret++
		}
	}
	return
}

func (tx *Transaction) normalizeListItemFolds() (ret *TxErr) {
	var undoOperations []*Operation
	hasUndo := 0 < len(tx.UndoOperations)
	for _, candidate := range tx.listItemFoldCandidates {
		node := treenode.GetNodeInTree(candidate.tree, candidate.id)
		if nil == node || ast.NodeListItem != node.Type || "1" != node.IALAttr("fold") ||
			1 < listItemDirectBlockCount(node) {
			continue
		}

		attrs := map[string]string{"fold": ""}
		if _, err := setNodeAttrs0(tx, node, attrs, candidate.tree.Box); nil != err {
			logging.LogErrorf("normalize list item [%s] fold failed: %s", node.ID, err)
			return &TxErr{code: TxErrCodePushMsg, msg: err.Error(), id: node.ID}
		}
		cache.PutBlockIALInBox(node.ID, candidate.tree.Box, parse.IAL2Map(node.KramdownIAL))

		// 规范化发生在原始操作执行完毕后，需补充操作供界面同步、撤销日志和重做使用。
		tx.DoOperations = append(tx.DoOperations, &Operation{
			Action:  "setAttrs",
			ID:      node.ID,
			Data:    `{"fold":""}`,
			Context: map[string]any{"kernelGenerated": "normalizeListItemFold"},
		})
		if hasUndo {
			undoOperations = append(undoOperations, &Operation{
				Action:  "setAttrs",
				ID:      node.ID,
				Data:    `{"fold":"1"}`,
				Context: map[string]any{"kernelGenerated": "normalizeListItemFold"},
			})
		}
	}
	if 0 < len(undoOperations) {
		slices.Reverse(undoOperations)
		tx.UndoOperations = append(undoOperations, tx.UndoOperations...)
	}
	return
}

type Operation struct {
	GlobalID                 string `json:"globalID,omitempty"`
	tagTitle                 [2]string
	reviewMarkIDs            []string
	relationDetailConfig     *attributeViewRelationDetailSnapshot
	relationDetailConfigUndo bool
	relationDetailContext    *AttributeViewRelationContext
	RelationContext          *AttributeViewRelationContext `json:"relationContext,omitempty"`
	Action                   string                        `json:"action"`
	Data                     any                           `json:"data"`
	ID                       string                        `json:"id"`
	RootID                   string                        `json:"rootID"` // 思源内部暂时没有用到 https://github.com/siyuan-note/siyuan/issues/17179#issuecomment-4051604916
	ParentID                 string                        `json:"parentID"`
	PreviousID               string                        `json:"previousID"`
	NextID                   string                        `json:"nextID"`
	RetData                  any                           `json:"retData"`
	BlockIDs                 []string                      `json:"blockIDs"` // move/append 时为随折叠标题移动的顶层块，闪卡操作时为目标块
	BlockID                  string                        `json:"blockID"`

	DeckID                        string      `json:"deckID"` // 用于添加/删除闪卡
	Tree                          *parse.Tree `json:"-"`      // 仅用于内核事务重放，不发送到前端
	templateDocTreeRootID         string
	blockSwapState                *blockSwapState
	blockSwapUndo                 bool
	documentTitleState            *documentTitleUndoState
	documentTitleUndo             bool
	tagDatesReplay                bool // 仅内核生成，用于随编辑事务恢复标签添加时间
	listConversion                *listConversionState
	listConversionUndo            bool
	attributeViewItems            *attributeViewItemsSnapshot
	attributeViewCreatedSubItems  *attributeViewCreatedSubItemsSnapshot
	attributeViewRelationSubItems *attributeViewRelationSubItemsSnapshot
	attributeViewRelationSubUndo  bool
	attributeViewFields           *attributeViewFieldsSnapshot
	relationCellContext           *AttributeViewRelationCellContext
	relationCellReplay            *attributeViewRelationCellReplay
	relationCellReplayUndo        bool
	attributeViewFieldUndo        bool
	attributeViewColumnWidths     map[string]string
	attributeViewAutomation       bool
	attributeViewCollectionRuleID string
	restoredGlobalAttributes      map[string]globalAttributeSnapshot // 内核撤销数据，按笔记本隔离，不发送给客户端。
	attributeViewBinding          *attributeViewBindingSnapshot
	attributeViewBindingUndo      bool

	LockType bool `json:"-"` // 外部块更新是否禁止改变主类型

	AvID              string                `json:"avID"`                  // 属性视图 ID
	SrcIDs            []string              `json:"srcIDs"`                // 用于从属性视图中删除行
	Srcs              []map[string]any      `json:"srcs"`                  // 用于添加属性视图行（包括绑定块）{id, content, isDetached}
	IsDetached        bool                  `json:"isDetached"`            // 用于标识是否未绑定块，仅存在于属性视图中
	Name              string                `json:"name"`                  // 属性视图列名
	Typ               string                `json:"type"`                  // 属性视图列类型
	Format            string                `json:"format"`                // 属性视图列格式化
	KeyID             string                `json:"keyID"`                 // 属性视图字段 ID
	RowID             string                `json:"rowID"`                 // 属性视图行 ID
	CellUpdates       []*AttrViewCellUpdate `json:"cellUpdates,omitempty"` // 属性视图单元格批量更新
	IsTwoWay          bool                  `json:"isTwoWay"`              // 属性视图关联列是否是双向关系
	BackRelationKeyID string                `json:"backRelationKeyID"`     // 属性视图关联列回链关联列的 ID
	RemoveDest        bool                  `json:"removeDest"`            // 属性视图删除关联目标
	Layout            av.LayoutType         `json:"layout"`                // 属性视图布局类型
	GroupID           string                `json:"groupID"`               // 属性视图分组视图 ID
	TargetGroupID     string                `json:"targetGroupID"`         // 属性视图目标分组视图 ID
	ViewID            string                `json:"viewID"`                // 属性视图视图 ID
	ViewIDs           []string              `json:"viewIDs,omitempty"`     // 数据库视图 ID 列表
	IgnoreDefaultFill bool                  `json:"ignoreDefaultFill"`     // 是否忽略默认填充

	Context map[string]any `json:"context"` // 上下文信息
}

type AttrViewCellUpdate struct {
	KeyID string `json:"keyID"`
	RowID string `json:"rowID"`
	Data  any    `json:"data"`
}

type listItemFoldCandidate struct {
	id   string
	tree *parse.Tree
}

func (tx *Transaction) markStructureCheck(node *ast.Node) {
	if nil == node {
		return
	}
	if nil == tx.structureCheckNodes {
		tx.structureCheckNodes = map[*ast.Node]struct{}{}
	}
	tx.structureCheckNodes[node] = struct{}{}
}

func isNodeInDocument(node *ast.Node) bool {
	for current := node; nil != current; current = current.Parent {
		if ast.NodeDocument == current.Type {
			return true
		}
	}
	return false
}

func (tx *Transaction) structureOperationSummary() string {
	var operations []string
	for index, operation := range tx.DoOperations {
		switch operation.Action {
		case "append", "appendInsert", "insert", "move", "moveOutlineHeading", "prependInsert":
			operations = append(operations, fmt.Sprintf("%d:%s id=%s parent=%s previous=%s next=%s",
				index, operation.Action, operation.ID, operation.ParentID, operation.PreviousID, operation.NextID))
		}
	}
	return strings.Join(operations, "; ")
}

func (tx *Transaction) validateStructureChanges() (ret *TxErr) {
	for _, tree := range tx.trees {
		treenode.NormalizeTabs(tree.Root)
		treenode.UpgradeSpec(tree)
	}
	for node := range tx.structureCheckNodes {
		if !isNodeInDocument(node) {
			continue
		}
		if err := treenode.ValidateBlockPlacement(node); nil != err {
			msg := fmt.Sprintf("%s, operations [%s]", err, tx.structureOperationSummary())
			return &TxErr{code: TxErrCodeReloadUI, msg: msg, id: node.ID}
		}
	}
	return
}

type crossTreeMoveRefRefresh struct {
	BoxID         string
	OldRootID     string
	NewRootID     string
	MovedBlockIDs []string
}

func collectCrossTreeMovedBlockIDs(srcNode *ast.Node, headingChildren []*ast.Node) (ret []string) {
	seen := map[string]struct{}{}
	appendNode := func(node *ast.Node) {
		if nil == node {
			return
		}
		for _, id := range node.BlockIDs() {
			if _, ok := seen[id]; ok {
				continue
			}
			seen[id] = struct{}{}
			ret = append(ret, id)
		}
	}
	appendNode(srcNode)
	for _, child := range headingChildren {
		appendNode(child)
	}
	return
}

func (tx *Transaction) recordCrossTreeMoveRefRefresh(srcTree, targetTree *parse.Tree, srcNode *ast.Node,
	headingChildren []*ast.Node) {
	if nil == srcTree || nil == targetTree || srcTree.ID == targetTree.ID {
		return
	}
	movedBlockIDs := collectCrossTreeMovedBlockIDs(srcNode, headingChildren)
	if 1 > len(movedBlockIDs) {
		return
	}

	for i := range tx.crossTreeMoveRefRefreshes {
		refresh := &tx.crossTreeMoveRefRefreshes[i]
		if refresh.BoxID != targetTree.Box || refresh.OldRootID != srcTree.ID || refresh.NewRootID != targetTree.ID {
			continue
		}
		refresh.MovedBlockIDs = gulu.Str.RemoveDuplicatedElem(append(refresh.MovedBlockIDs, movedBlockIDs...))
		return
	}
	tx.crossTreeMoveRefRefreshes = append(tx.crossTreeMoveRefRefreshes, crossTreeMoveRefRefresh{
		BoxID:         targetTree.Box,
		OldRootID:     srcTree.ID,
		NewRootID:     targetTree.ID,
		MovedBlockIDs: movedBlockIDs,
	})
}

type transactionCompletion struct {
	done chan struct{}
}

type Transaction struct {
	globalAttributes        map[string]*globalAttributeDefinitions
	deletedGlobalAttributes map[string]globalAttributeSnapshot

	CollectionRemovalSourceVersions map[string]string `json:"collectionRemovalSourceVersions,omitempty"`
	Timestamp                       int64             `json:"timestamp"`
	DoOperations                    []*Operation      `json:"doOperations"`
	UndoOperations                  []*Operation      `json:"undoOperations"`
	TemplateDocTreePlanID           string            `json:"templateDocTreePlanID,omitempty"`

	trees          map[string]*parse.Tree // 事务中变更的树
	nodes          map[string]*ast.Node   // 事务中变更的节点
	relatedAvIDs   []string               // 事务中变更的属性视图 ID
	changedRootIDs []string               // 变更的树 ID 列表（包含了变更定义块后影响的动态锚文本所在的树）
	indexChanges   map[string]*transactionIndexChanges
	mutatedRootIDs []string          // 提交后保留实际修改的文档 ID，避免为查询结果持有文档树
	boxIcons       map[string]string // 事务提交后需要同步的笔记本图标

	isGlobalAssetsInit            bool   // 是否初始化过全局资源判断
	isGlobalAssets                bool   // 是否属于全局资源
	assetsDir                     string // 资源目录路径
	removedCreatedDocs            []*parse.Tree
	removedTemplateCreatedDocs    []*parse.Tree
	restoredCreatedDocs           []*parse.Tree
	restoredTemplateCreatedDocs   []*parse.Tree
	restoredCreatedDocBoxes       map[string]string
	attemptedTemplateCreatedDocs  map[string]*parse.Tree
	templateDocTreeRootSnapshot   *parse.Tree
	templateDocTreeRootRevision   string
	templateDocTreeCommitRevision string
	removeCreatedDoc              func(*Box, string, *lute.Lute) (*parse.Tree, error)
	writeTransactionTree          func(*parse.Tree) error
	documentTitleWrite            *documentTitleWriteState
	tagMutationSources            map[string][]byte
	trackTagDates                 bool
	previousTagDates              map[string]tagDates
	replayedTagDates              map[string]tagDates
	tagDateRename                 [2]string
	collectionRemovalVersions     map[string]string
	blockSwapOriginalTrees        []*parse.Tree
	sourceJournal                 *documentSourceJournal
	sourceLeases                  map[string]bool
	sourceErr                     error
	sourceRollbackErr             error
	sourceWrites                  av.SourceWriteScope
	sourceDatabaseBefore          map[string]*documentSourceFile
	sourceRelationBoundaries      map[string]bool
	sourceMirrors                 []av.BlockRelRecovery
	sourceBlockAttrs              map[string]*Operation
	flashcardLocked               bool
	flashcardBefore               map[string]*flashcardDeckBefore
	writeFlashcardFile            func(string, []byte, []byte) error
	attributeViewRollback         *attributeViewRollback
	historyRecovery               *attributeViewHistoryRecovery
	attributeViewAutomations      *attributeViewAutomationState
	storedAutomation              *storedAttributeViewAutomation
	httpAutomationOwner           *attributeViewHTTPOwner
	pendingHTTPAutomations        map[string]*attributeViewHTTPAutomation
	httpAutomationJobs            []*apicontract.AVHTTPAutomationJob
	pushAutomationMessage         func(string, int) string
	attributeViewCollections      *attributeViewCollectionState
	attributeViewItemCreation     bool
	attributeViewStorageContexts  map[string]string
	relationDetailUndoUsed        map[*Operation]bool
	invalidatedAvHistory          map[string]bool

	fromAPI  bool // 用户主动修改（HTTP、CLI、MCP 等）；允许自动化，撤销日志仍需具备 UndoOperations
	isReplay bool // 是否为 undo/redo 重放构造的事务（重放不再进入撤销日志）

	listItemFoldCandidates    []listItemFoldCandidate
	listItemFoldCandidateIDs  map[string]struct{}
	deletedAttrViewBlockIDs   map[string]map[string]struct{}
	deletedAttrViewCarriers   map[string]string
	attributeViewDeletionUndo []*Operation
	attributeViewDeletionErr  error
	structureCheckNodes       map[*ast.Node]struct{}
	crossTreeMoveRefRefreshes []crossTreeMoveRefRefresh
	mindmapSummarySiblings    map[string]map[string][]string

	luteEngine *lute.Lute
	m          *sync.Mutex
	state      atomic.Int32 // 0: 初始化，1：未提交，:2: 已提交，3: 已回滚
	completion atomic.Pointer[transactionCompletion]
}

func (tx *Transaction) GetChangedRootIDs() (ret []string) {
	ret = tx.GetMutatedRootIDs()

	for _, id := range tx.changedRootIDs {
		ret = append(ret, id)
	}
	ret = gulu.Str.RemoveDuplicatedElem(ret)
	return
}

// MarkFromAPI 标记事务来自 /api/transactions HTTP 入口，供全局撤销日志捕获判别。
func (tx *Transaction) MarkFromAPI() {
	tx.fromAPI = true
}

// MarkReplay 标记事务为 undo/redo 重放构造，重放不再进入撤销日志。
func (tx *Transaction) MarkReplay() {
	tx.isReplay = true
}

// GetMutatedRootIDs 返回真正被写盘修改结构的树 rootID，不含 refreshDynamicRefTexts 刷新的引用树。
// 用于跨文档撤销判定：单文档编辑返回 1 个 rootID，跨文档移动返回多个，引用文本刷新不计入。
func (tx *Transaction) GetMutatedRootIDs() (ret []string) {
	ret = append(ret, tx.mutatedRootIDs...)
	for t := range tx.trees {
		ret = append(ret, t)
	}
	ret = gulu.Str.RemoveDuplicatedElem(ret)
	return
}

// 每次入队或同步执行前建立独立完成信号，执行入口在提交、回滚及后续处理结束后关闭。
func (tx *Transaction) prepareCommitWait() *transactionCompletion {
	completion := &transactionCompletion{done: make(chan struct{})}
	tx.completion.Store(completion)
	return completion
}

func (tx *Transaction) WaitForCommit() {
	if completion := tx.completion.Load(); completion != nil {
		<-completion.done
		return
	}
	// 未经过执行入口的内部事务保留按执行状态等待的行为。
	for {
		if 1 == tx.state.Load() {
			time.Sleep(10 * time.Millisecond)
			continue
		}
		return
	}
}

func (tx *Transaction) begin() (err error) {
	if err = tx.prepareCollectionRemovalVersions(); err != nil {
		return err
	}
	tx.attributeViewStorageContexts = nil
	tx.relationDetailUndoUsed = nil
	tx.sourceJournal, tx.sourceLeases = nil, nil
	tx.sourceMirrors, tx.sourceBlockAttrs = nil, nil
	tx.sourceDatabaseBefore = nil
	tx.sourceRelationBoundaries = nil
	tx.sourceErr, tx.sourceRollbackErr = nil, nil
	expectedTemplateDocTreeRoot := tx.templateDocTreeRootSnapshot
	expectedTemplateDocTreeRevision := tx.templateDocTreeRootRevision
	tx.templateDocTreeCommitRevision = expectedTemplateDocTreeRevision
	tx.templateDocTreeRootRevision = ""
	tx.templateDocTreeRootSnapshot = nil
	tx.trees = map[string]*parse.Tree{}
	tx.nodes = map[string]*ast.Node{}
	tx.indexChanges = nil
	tx.documentTitleWrite = nil
	tx.trackTagDates = false
	tx.previousTagDates, tx.replayedTagDates = nil, nil
	tx.mindmapSummarySiblings = nil
	tx.mutatedRootIDs = nil
	tx.changedRootIDs = nil
	tx.boxIcons = map[string]string{}
	tx.removedCreatedDocs = nil
	tx.removedTemplateCreatedDocs = nil
	tx.restoredCreatedDocs = nil
	tx.restoredTemplateCreatedDocs = nil
	tx.restoredCreatedDocBoxes = map[string]string{}
	tx.attemptedTemplateCreatedDocs = map[string]*parse.Tree{}
	for _, operation := range tx.DoOperations {
		if nil == operation {
			continue
		}
		if !tx.trackTagDates && tracksTagDates(operation) {
			tx.trackTagDates = true
			tx.previousTagDates, tx.replayedTagDates = map[string]tagDates{}, map[string]tagDates{}
		}
		if "restoreCreatedDoc" == operation.Action && "" != operation.templateDocTreeRootID &&
			nil != operation.Tree && nil != operation.Tree.Root &&
			operation.ID == operation.Tree.Root.ID {
			if existingBox, exists := tx.restoredCreatedDocBoxes[operation.ID]; exists {
				if existingBox != operation.Tree.Box {
					tx.restoredCreatedDocBoxes[operation.ID] = ""
				}
			} else {
				tx.restoredCreatedDocBoxes[operation.ID] = operation.Tree.Box
			}
		}
		if ("restoreCreatedDoc" != operation.Action && "removeCreatedDoc" != operation.Action) ||
			"" == operation.templateDocTreeRootID || nil == operation.Tree {
			continue
		}
		if nil == tx.templateDocTreeRootSnapshot {
			snapshot, loadErr := LoadTreeByBlockID(operation.templateDocTreeRootID)
			if nil != loadErr {
				return fmt.Errorf("load template document tree parent snapshot failed: %w", loadErr)
			}
			if nil == snapshot {
				return errors.New("template document tree parent snapshot is invalid")
			}
			if nil != expectedTemplateDocTreeRoot &&
				(expectedTemplateDocTreeRoot.ID != snapshot.ID || expectedTemplateDocTreeRoot.Box != snapshot.Box ||
					expectedTemplateDocTreeRoot.Path != snapshot.Path) {
				return errors.New("the document used to render the template has changed")
			}
			if expectedTemplateDocTreeRevision != "" {
				location, err := getDocumentPath(snapshot.Box, snapshot.ID)
				if err != nil || location.Revision != expectedTemplateDocTreeRevision {
					return errors.New("the document used to render the template has changed")
				}
			}
			tx.templateDocTreeRootSnapshot = snapshot
		}
		if nil == tx.templateDocTreeRootSnapshot || tx.templateDocTreeRootSnapshot.ID != operation.templateDocTreeRootID ||
			tx.templateDocTreeRootSnapshot.Box != operation.Tree.Box {
			return errors.New("template document tree parent snapshot is invalid")
		}
	}
	tx.listItemFoldCandidates = nil
	tx.listItemFoldCandidateIDs = map[string]struct{}{}
	tx.deletedAttrViewBlockIDs = map[string]map[string]struct{}{}
	tx.deletedAttrViewCarriers = map[string]string{}
	tx.attributeViewDeletionUndo, tx.attributeViewDeletionErr = nil, nil
	tx.structureCheckNodes = map[*ast.Node]struct{}{}
	tx.crossTreeMoveRefRefreshes = nil
	tx.luteEngine = util.NewLute()
	tx.m.Lock()
	tx.state.Store(1)
	return
}

func (tx *Transaction) commit() (err error) {
	if tx.sourceErr != nil {
		return tx.sourceErr
	}
	for _, tree := range tx.trees {
		if err = tx.rememberDocumentSource(tree); err != nil {
			return err
		}
	}
	changedTagDates := tx.reconcileTagDates()
	// Persist each staged deck only once, with write-ahead recovery for both files.
	for id := range tx.flashcardBefore {
		if deck := Decks[id]; deck != nil {
			if err = tx.saveFlashcardDeck(deck); err != nil {
				return err
			}
		}
	}
	if tx.attributeViewDeletionErr != nil {
		return tx.attributeViewDeletionErr
	}
	var attemptedRemovedDocs []*parse.Tree
	compensationRequired := 0 < len(tx.restoredTemplateCreatedDocs) || 0 < len(tx.removedTemplateCreatedDocs) ||
		nil != tx.templateDocTreeRootSnapshot
	committed := false
	defer func() {
		if !committed {
			for _, tree := range tx.blockSwapOriginalTrees {
				if tx.documentSource(tree) != nil {
					continue
				}
				if restoreErr := restoreCreatedDocTreeSnapshot(tree); restoreErr != nil {
					err = errors.Join(err, restoreErr)
				}
			}
		}
		if compensationRequired && !committed {
			if compensationErr := tx.compensateCreatedDocCommit(attemptedRemovedDocs); nil != compensationErr {
				err = errors.Join(err, compensationErr)
			}
		}
	}()

	for _, tree := range tx.removedTemplateCreatedDocs {
		if nil == tree {
			continue
		}
		attemptedRemovedDocs = append(attemptedRemovedDocs, tree)
		box := Conf.Box(tree.Box)
		if nil == box {
			return ErrBoxNotFound
		}
		removeCreatedDoc := tx.removeCreatedDoc
		if nil == removeCreatedDoc {
			removeCreatedDoc = removeDoc
		}
		removedTree, removeErr := removeCreatedDoc(box, tree.Path, util.NewLute())
		if nil != removeErr {
			return removeErr
		}
		if nil == removedTree {
			return errors.New("removed created document snapshot is missing")
		}
		attemptedRemovedDocs[len(attemptedRemovedDocs)-1] = removedTree
		refreshBoxDocInfo(removedTree)
	}

	var orderedTrees []*parse.Tree
	restoredIDs := map[string]struct{}{}
	for _, tree := range tx.restoredTemplateCreatedDocs {
		if nil == tree {
			continue
		}
		if current := tx.trees[tree.ID]; nil != current {
			orderedTrees = append(orderedTrees, current)
			restoredIDs[tree.ID] = struct{}{}
		}
	}
	for id, tree := range tx.trees {
		if _, restored := restoredIDs[id]; !restored {
			orderedTrees = append(orderedTrees, tree)
		}
	}
	for _, op := range tx.DoOperations {
		if _, ok := op.Data.(*parse.Tree); ok {
			if nil == op.Tree {
				op.Tree = op.Data.(*parse.Tree)
			}
			op.Data = nil
		}
	}
	for _, op := range tx.UndoOperations {
		if _, ok := op.Data.(*parse.Tree); ok {
			if nil == op.Tree {
				op.Tree = op.Data.(*parse.Tree)
			}
			op.Data = nil
		}
	}
	for _, tree := range orderedTrees {
		if _, restored := restoredIDs[tree.ID]; restored {
			box := Conf.Box(tree.Box)
			if nil == box {
				return ErrBoxNotFound
			}
			if box.Exist(tree.Path) {
				return fmt.Errorf("created doc path [%s] already exists", tree.Path)
			}
			tx.attemptedTemplateCreatedDocs[tree.ID] = tree
		}
		writeTransactionTree := tx.writeTransactionTree
		if nil == writeTransactionTree {
			writeTransactionTree = func(source *parse.Tree) error {
				preflight := func() error {
					if tx.templateDocTreeCommitRevision == "" {
						return nil
					}
					root := tx.templateDocTreeRootSnapshot
					if root == nil {
						return errors.New("template document tree parent snapshot is missing")
					}
					location, err := getDocumentPath(root.Box, root.ID)
					if err != nil || location.Revision != tx.templateDocTreeCommitRevision {
						return errors.New("the document used to render the template has changed")
					}
					return nil
				}
				if tx.documentTitleWrite != nil && tx.documentTitleWrite.id == source.ID {
					return tx.writeDocumentTitleTree(source, preflight)
				}
				return writeTreeUpsertQueueWithPreflight(source, tx.treeIndexChanges(source), preflight)
			}
		}
		if err = tx.recordDocumentWrite(tree, func() error { return writeTransactionTree(tree) }); err != nil {
			return
		}

		var sources []any
		sources = append(sources, tx)
		util.PushSaveDoc(tree.ID, "tx", sources)

		checkUpsertInUserGuide(tree)
		for _, operation := range tx.DoOperations {
			if operation.tagTitle[0] != "" && operation.ID == tree.ID {
				publishDocRename(tree, true, false)
				break
			}
			if operation.Action == "setDocTitle" && operation.ID == tree.ID {
				publishDocumentTitleProjection(tree, tx.documentTitleWrite.title.Text)
				break
			}
		}
	}
	if tx.isReplay && len(tx.sourceMirrors) > 0 {
		// 恢复的加密块在提交后才进入索引，镜像映射按已写入的文档树恢复。
		present := map[string]string{}
		for _, tree := range orderedTrees {
			for _, node := range tree.Root.ChildrenByType(ast.NodeAttributeView) {
				present[node.ID] = node.AttributeViewID
			}
		}
		if err = av.ReconcileBlockRels(tx.sourceMirrors, present); err != nil {
			return err
		}
	}
	for boxID, icon := range tx.boxIcons {
		box := &Box{ID: boxID}
		boxConf := box.GetConf()
		oldIcon := boxConf.Icon
		boxConf.Icon = icon
		if err = box.SaveConf(boxConf); err != nil {
			return
		}
		if oldIcon != icon {
			pushNotebookIconChanged(boxID, icon)
		}
	}
	tx.changedRootIDs = refreshDynamicRefTexts(tx.nodes, tx.trees)

	tx.relatedAvIDs = gulu.Str.RemoveDuplicatedElem(tx.relatedAvIDs)
	for _, avID := range tx.relatedAvIDs {
		destAv, parseErr := tx.parseAttributeViewForOperation(avID, "")
		if boxID, scoped := tx.attributeViewStorageContexts[avID]; scoped && parseErr != nil {
			// 反向关联索引可能仍指向已删除的数据库。仅跳过当前存储范围内确认缺失且未参与本次读写的刷新项。
			if errors.Is(parseErr, av.ErrViewNotFound) && tx.sourceDatabaseBefore[boxID+"/"+avID] == nil {
				if _, statErr := os.Lstat(filepath.Join(util.DataDir, boxID, "storage", "av", avID+".json")); os.IsNotExist(statErr) {
					continue
				}
			}
			return parseErr
		}
		if nil == destAv {
			continue
		}

		if err = tx.rememberAutomationView(destAv, ""); err != nil {
			return err
		}
		regenAttrViewGroups(destAv)
		if saveErr := av.SaveAttributeView(destAv); saveErr != nil && (tx.attributeViewAutomations != nil || tx.attributeViewStorageContexts != nil) {
			return saveErr
		}
		ReloadAttrView(avID)
	}
	for _, tree := range tx.removedCreatedDocs {
		box := Conf.Box(tree.Box)
		if nil == box {
			return ErrBoxNotFound
		}
		removedTree, removeErr := removeDoc(box, tree.Path, util.NewLute())
		if nil != removeErr {
			return removeErr
		}
		refreshBoxDocInfo(removedTree)
	}
	for _, tree := range append(append([]*parse.Tree{}, tx.restoredCreatedDocs...), tx.restoredTemplateCreatedDocs...) {
		box := Conf.Box(tree.Box)
		if nil == box {
			return ErrBoxNotFound
		}
		box.setSortByConf(path.Dir(tree.Path), tree.ID)
		PushCreate(box, tree.Path, map[string]any{"listDocTree": tree.Root.IALAttr(DocHiddenAttr) != "true"})
	}

	crossTreeMoveRefRefreshes := append([]crossTreeMoveRefRefresh(nil), tx.crossTreeMoveRefRefreshes...)
	if err = tx.commitDocumentSources(); err != nil {
		return err
	}
	for _, refresh := range crossTreeMoveRefRefreshes {
		sql.RefreshDefinitionRefsQueue(refresh.BoxID, refresh.MovedBlockIDs)
	}
	IncSync()
	tx.mutatedRootIDs = tx.GetMutatedRootIDs()
	memoryDatabaseIDs := tx.memoryChangedDatabaseIDs()
	tx.appendAutomationBlockAttrs()
	tx.publishSourceBlockAttrs()
	tx.state.Store(2)
	committed = true
	publishTagDateChanges(changedTagDates)
	// 已提交且 trees 稳定后记录到全局撤销日志（rollback 不记录）
	GlobalUndoLog.Record(tx)
	tx.commitHTTPAutomations(memoryDatabaseIDs)
	tx.finishAttributeViewMutation(false)
	tx.releaseCommittedResources()
	tx.m.Unlock()
	memoryCommittedSourcesChanged(tx.mutatedRootIDs)
	QueueAIMemoryDatabaseSources(memoryDatabaseIDs)
	if 0 < len(crossTreeMoveRefRefreshes) {
		task.AppendAsyncTaskWithDelay(task.RefreshCrossTreeMoveRefs, util.SQLFlushInterval,
			refreshCrossTreeMoveRefs, crossTreeMoveRefRefreshes)
	}
	return
}

// releaseCommittedResources 释放执行期间的文档树；操作中的撤销快照及广播所需的文档 ID 继续保留。
func (tx *Transaction) releaseCommittedResources() {
	tx.releaseDocumentSources(true)
	tx.finishFlashcardMutation(false)
	tx.trees, tx.nodes, tx.boxIcons = nil, nil, nil
	tx.indexChanges = nil
	tx.documentTitleWrite = nil
	tx.mindmapSummarySiblings = nil
	tx.relatedAvIDs = nil
	tx.tagMutationSources = nil
	tx.previousTagDates, tx.replayedTagDates = nil, nil
	tx.collectionRemovalVersions = nil
	tx.removedCreatedDocs, tx.removedTemplateCreatedDocs = nil, nil
	tx.restoredCreatedDocs, tx.restoredTemplateCreatedDocs = nil, nil
	tx.restoredCreatedDocBoxes, tx.attemptedTemplateCreatedDocs = nil, nil
	tx.blockSwapOriginalTrees = nil
	tx.templateDocTreeRootSnapshot = nil
	tx.listItemFoldCandidates, tx.listItemFoldCandidateIDs = nil, nil
	tx.deletedAttrViewBlockIDs, tx.deletedAttrViewCarriers = nil, nil
	tx.attributeViewDeletionUndo, tx.attributeViewDeletionErr = nil, nil
	tx.structureCheckNodes = nil
	tx.crossTreeMoveRefRefreshes = nil
	tx.removeCreatedDoc, tx.writeTransactionTree = nil, nil
	tx.luteEngine = nil
	tx.attributeViewAutomations = nil
	tx.pushAutomationMessage = nil
	tx.attributeViewCollections = nil
	tx.attributeViewItemCreation = false
}

func (tx *Transaction) rollback() {
	tx.indexChanges = nil
	tx.tagMutationSources = nil
	tx.previousTagDates, tx.replayedTagDates = nil, nil
	tx.collectionRemovalVersions = nil
	tx.documentTitleWrite = nil
	tx.mindmapSummarySiblings = nil
	tx.rollbackCollectionCreatedTrees()
	tx.finishAttributeViewMutation(true)
	for _, tree := range tx.blockSwapOriginalTrees {
		treenode.RemoveBlockTreesByRootID(tree.Box, tree.ID)
		treenode.UpsertBlockTree(tree)
	}
	tx.blockSwapOriginalTrees = nil
	for _, tree := range tx.restoredTemplateCreatedDocs {
		if nil != tree {
			treenode.RemoveBlockTreesByRootID(tree.Box, tree.ID)
		}
	}
	if nil != tx.templateDocTreeRootSnapshot {
		treenode.SetBlockTreePath(tx.templateDocTreeRootSnapshot)
	}
	tx.rollbackDocumentSources()
	tx.finishFlashcardMutation(true)
	tx.releaseDocumentSources(false)
	tx.trees, tx.nodes, tx.boxIcons = nil, nil, nil
	tx.removedCreatedDocs, tx.removedTemplateCreatedDocs = nil, nil
	tx.restoredCreatedDocs, tx.restoredTemplateCreatedDocs = nil, nil
	tx.restoredCreatedDocBoxes, tx.attemptedTemplateCreatedDocs = nil, nil
	tx.listItemFoldCandidates, tx.listItemFoldCandidateIDs = nil, nil
	tx.deletedAttrViewBlockIDs = nil
	tx.structureCheckNodes = nil
	tx.crossTreeMoveRefRefreshes = nil
	tx.templateDocTreeRootSnapshot = nil
	tx.removeCreatedDoc = nil
	tx.writeTransactionTree = nil
	tx.state.Store(3)
	tx.m.Unlock()
}

// cleanupRestoredCreatedDocs 清理提交失败前已经写入的计划文档，避免父文档失败后遗留孤儿文档。
func (tx *Transaction) cleanupRestoredCreatedDocs() {
	for index := len(tx.restoredTemplateCreatedDocs) - 1; 0 <= index; index-- {
		plannedTree := tx.restoredTemplateCreatedDocs[index]
		if nil == plannedTree {
			continue
		}
		tree := tx.attemptedTemplateCreatedDocs[plannedTree.ID]
		if nil == tree {
			continue
		}
		box := Conf.Box(tree.Box)
		if nil != box && box.Exist(tree.Path) {
			if removeErr := box.Remove(tree.Path); nil != removeErr {
				logging.LogErrorf("cleanup template-created document [%s] failed: %s", tree.ID, removeErr)
			}
			parentDir := path.Dir(tree.Path)
			if "/" != parentDir {
				absParentDir := filepath.Join(util.DataDir, tree.Box, parentDir)
				if entries, readErr := os.ReadDir(absParentDir); nil == readErr && 0 == len(entries) {
					if removeErr := box.Remove(parentDir); nil != removeErr {
						logging.LogWarnf("cleanup empty template-created directory [%s] failed: %s", parentDir, removeErr)
					}
				}
			}
		}
		cache.RemoveTreeDataInBox(tree.ID, tree.Box)
		cache.RemoveDocIALInBox(tree.Path, tree.Box)
		treenode.RemoveBlockTreesByRootID(tree.Box, tree.ID)
		sql.RemoveTreeQueue(tree.Box, tree.ID)
	}
}

func (tx *Transaction) compensateCreatedDocCommit(attemptedRemovedDocs []*parse.Tree) (err error) {
	tx.cleanupRestoredCreatedDocs()
	for index := len(attemptedRemovedDocs) - 1; 0 <= index; index-- {
		tree := attemptedRemovedDocs[index]
		if nil == tree {
			continue
		}
		if restoreErr := restoreCreatedDocTreeSnapshot(tree); nil != restoreErr {
			err = errors.Join(err, restoreErr)
			continue
		}
		if box := Conf.Box(tree.Box); nil != box {
			box.setSortByConf(path.Dir(tree.Path), tree.ID)
			PushCreate(box, tree.Path, map[string]any{"listDocTree": tree.Root.IALAttr(DocHiddenAttr) != "true"})
		}
	}
	if nil != tx.templateDocTreeRootSnapshot {
		err = errors.Join(err, restoreCreatedDocTreeSnapshot(tx.templateDocTreeRootSnapshot))
	}
	return
}

func restoreCreatedDocTreeSnapshot(tree *parse.Tree) error {
	if nil == tree || nil == tree.Root {
		return errors.New("invalid created doc compensation snapshot")
	}
	if err := writeTreeUpsertQueue(tree); nil != err {
		return err
	}
	treenode.UpsertBlockTree(tree)
	return nil
}

// loadTreeTxErr 保留文档读取失败的原因，仅索引中缺失的块归类为块不存在。
func loadTreeTxErr(id string, err error) *TxErr {
	msg := fmt.Sprintf("load tree [%s] failed: %s", id, err)
	logging.LogError(msg)
	code := TxErrCodePushMsg
	if errors.Is(err, ErrBlockNotFound) {
		code = TxErrCodeBlockNotFound
	}
	return &TxErr{code: code, msg: msg, id: id, cause: err}
}

func (tx *Transaction) loadTreeByBlockTree(bt *treenode.BlockTree) (ret *parse.Tree, err error) {
	if nil == bt {
		return nil, ErrBlockNotFound
	}

	ret = tx.trees[bt.RootID]
	if nil != ret {
		return
	}

	var original []byte
	ret, original, err = tx.readDocumentSource(bt.BoxID, bt.Path)
	if err != nil {
		return
	}
	if err = tx.rememberDocumentSourceBytes(ret, original); err != nil {
		return nil, err
	}
	if err = tx.rememberAutomationTree(ret); err != nil {
		return nil, err
	}
	tx.captureTagDates(ret)
	tx.trees[bt.RootID] = ret
	if err = tx.captureCollectionTree(ret); err != nil {
		return nil, err
	}
	tx.captureListMindmapSummarySiblings(ret)
	return
}

func (tx *Transaction) loadTree(id string) (ret *parse.Tree, err error) {
	bt := treenode.GetBlockTree(id)
	if nil == bt {
		// 全局 blocktree 找不到时，遍历已打开的加密笔记本查找
		for _, encBoxID := range treenode.GetOpenedEncryptedBoxIDs() {
			if encBT := treenode.GetBlockTreeInBox(id, encBoxID); nil != encBT {
				bt = encBT
				break
			}
		}
	}
	if nil == bt {
		return nil, ErrBlockNotFound
	}
	return tx.loadIndexedTree(bt)
}

func (tx *Transaction) loadIndexedTree(bt *treenode.BlockTree) (ret *parse.Tree, err error) {
	rootID, box, p := bt.RootID, bt.BoxID, bt.Path

	ret = tx.trees[rootID]
	if nil != ret {
		if ret.Box != box {
			return nil, errors.New("conflicting notebooks in transaction")
		}
		return
	}

	var original []byte
	ret, original, err = tx.readDocumentSource(box, p)
	if err != nil {
		return
	}
	if err = tx.rememberDocumentSourceBytes(ret, original); err != nil {
		return nil, err
	}
	if err = tx.rememberAutomationTree(ret); err != nil {
		return nil, err
	}
	tx.captureTagDates(ret)
	tx.trees[rootID] = ret
	if err = tx.captureCollectionTree(ret); err != nil {
		return nil, err
	}
	tx.captureListMindmapSummarySiblings(ret)
	return
}

func (tx *Transaction) writeTree(tree *parse.Tree) {
	if tx.indexChanges == nil {
		tx.indexChanges = map[string]*transactionIndexChanges{}
	}
	tx.indexChanges[tree.ID] = &transactionIndexChanges{full: true}
	tx.writeTreeWithIndexChanges(tree)
}

func (tx *Transaction) writeTreeWithIndexChanges(tree *parse.Tree) {
	if err := tx.rememberDocumentSource(tree); err != nil {
		tx.setSourceError(err)
		return
	}
	tx.trees[tree.ID] = tree
	if err := tx.captureCollectionTree(tree); err != nil {
		tx.collectionState().err = err
	}
	if err := treenode.UpsertBlockTreePendingWithError(tree); err != nil {
		tx.setSourceError(err)
	}
}

func getRefsCacheByDefNode(updateNode *ast.Node, boxID string) (ret []*sql.Ref, changedNodes []*ast.Node) {
	changedNodesMap := map[string]*ast.Node{}
	ret = sql.GetRefsCacheByDefIDInBox(updateNode.ID, boxID)
	if nil != updateNode.Parent && ast.NodeDocument != updateNode.Parent.Type &&
		updateNode.Parent.IsContainerBlock() && updateNode == treenode.FirstLeafBlock(updateNode.Parent) {
		// 如果是容器块下第一个叶子块，则需要向上查找引用
		for parent := updateNode.Parent; nil != parent; parent = parent.Parent {
			if ast.NodeDocument == parent.Type {
				break
			}

			parentRefs := sql.GetRefsCacheByDefIDInBox(parent.ID, boxID)
			if 0 < len(parentRefs) {
				ret = append(ret, parentRefs...)
				if _, ok := changedNodesMap[parent.ID]; !ok {
					changedNodesMap[parent.ID] = parent
				}
			}
		}
	}
	if ast.NodeDocument != updateNode.Type && updateNode.IsContainerBlock() {
		// 如果是容器块，则需要向下查找引用
		ast.Walk(updateNode, func(n *ast.Node, entering bool) ast.WalkStatus {
			if !entering || !n.IsBlock() {
				return ast.WalkContinue
			}

			childRefs := sql.GetRefsCacheByDefIDInBox(n.ID, boxID)
			if 0 < len(childRefs) {
				ret = append(ret, childRefs...)
				changedNodesMap[n.ID] = n
			}
			return ast.WalkContinue
		})
	}
	if ast.NodeHeading == updateNode.Type && treenode.IsSelfFolded(updateNode) {
		// 如果是折叠标题，则需要向下查找引用
		children := treenode.HeadingChildren(updateNode)
		for _, child := range children {
			childRefs := sql.GetRefsCacheByDefIDInBox(child.ID, boxID)
			if 0 < len(childRefs) {
				ret = append(ret, childRefs...)
				changedNodesMap[child.ID] = child
			}
		}
	}
	for _, n := range changedNodesMap {
		changedNodes = append(changedNodes, n)
	}
	return
}

var updateRefTextRenameDocs = map[dynamicRefTextRetryKey]struct{}{}
var updateRefTextRenameDocLock = sync.Mutex{}

func updateRefTextRenameDoc(renamedTree *parse.Tree) {
	updateRefTextRenameDocLock.Lock()
	updateRefTextRenameDocs[dynamicRefTextRetryKey{renamedTree.Box, renamedTree.ID}] = struct{}{}
	updateRefTextRenameDocLock.Unlock()
}

func FlushUpdateRefTextRenameDocJob() {
	sql.WaitFlushTx()
	flushUpdateRefTextRenameDoc()
	flushDynamicRefTextRetries()
	flushPreBlockRefs()
}

func flushUpdateRefTextRenameDoc() {
	if util.IsExiting.Load() || util.ReadOnly {
		return
	}
	updateRefTextRenameDocLock.Lock()
	pending := updateRefTextRenameDocs
	updateRefTextRenameDocs = map[dynamicRefTextRetryKey]struct{}{}
	updateRefTextRenameDocLock.Unlock()
	if len(pending) == 0 {
		return
	}
	defer func() {
		updateRefTextRenameDocLock.Lock()
		for key := range pending {
			updateRefTextRenameDocs[key] = struct{}{}
		}
		updateRefTextRenameDocLock.Unlock()
	}()

	// 不持队列锁等待编辑锁，刷新期间新登记的定义保留到下一批；失败或锁定的笔记本仍待刷新。
	flushLock.Lock()
	isFlushing.Store(true)
	defer func() {
		isFlushing.Store(false)
		flushLock.Unlock()
	}()
	sql.FlushQueue()
	if !sql.IndexQueueIdle() {
		return
	}
	for key := range pending {
		if util.IsExiting.Load() {
			return
		}
		if retryDynamicRefText(key) {
			delete(pending, key)
		}
	}
}

type changedDefNode struct {
	tag     bool
	id      string
	refText string
	refType string // ref-d/ref-s/embed
}

func updateRefText(refNode *ast.Node, changedDefNodes map[string]*ast.Node, resolved ...*dynamicRefAnchorResolver) (changed bool, defNodes []*changedDefNode) {
	treenode.WalkWithInlineTitles(refNode, func(n *ast.Node, entering bool) ast.WalkStatus {
		if !entering {
			return ast.WalkContinue
		}
		if refNode.Type == ast.NodeDocument && refNode.DocumentTitle != nil && n != refNode && n.IsBlock() {
			return ast.WalkSkipChildren
		}
		if treenode.IsBlockRef(n) {
			defID, refText, subtype := treenode.GetBlockRef(n)
			if "" == defID {
				return ast.WalkContinue
			}

			defNode := changedDefNodes[defID]
			if nil == defNode {
				return ast.WalkSkipChildren
			}

			if "d" == subtype {
				var newRefText string
				if n.IsTextMarkType("tag") {
					// 非文档目标由转移引用显式选定，标签继续保留原名。
					if defNode.Type != ast.NodeDocument {
						return ast.WalkContinue
					}
					newRefText = util.EscapeHTML(treenode.ReadDocumentTitle(defNode).Text)
				} else if len(resolved) > 0 && resolved[0] != nil {
					newRefText = resolved[0].refText(refNode, defID)
				} else {
					newRefText = strings.TrimSpace(getNodeRefText(defNode))
				}
				if "" == newRefText {
					newRefText = n.TextMarkBlockRefID
				}
				if strings.TrimSpace(refText) == newRefText {
					return ast.WalkContinue
				}
				if n.IsTextMarkType("tag") {
					n.TextMarkTextContent = newRefText
				} else {
					treenode.SetDynamicBlockRefText(n, newRefText)
				}
				changed = true
				refText = newRefText
				defNodes = append(defNodes, &changedDefNode{tag: n.IsTextMarkType("tag"), id: defID, refText: refText, refType: "ref-" + subtype})
			}
		}
		return ast.WalkContinue
	})
	return
}

func checkUpsertInUserGuide(tree *parse.Tree) {
	// In production mode, data reset warning pops up when editing data in the user guide https://github.com/siyuan-note/siyuan/issues/9757
	if "prod" == util.Mode && IsUserGuide(tree.Box) {
		util.PushErrMsg(Conf.Language(52), 7000)
	}
}
