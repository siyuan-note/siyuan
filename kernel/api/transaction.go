// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/88250/gulu"
	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

var performTransactions = contractHandler(apicontract.PerformTransactions, func(c *gin.Context, request apicontract.PerformTransactionsRequest) apicontract.Response[[]*apicontract.Transaction] {
	start := time.Now()
	if !util.IsBooted() {
		return apicontract.FailureWithTimeout[[]*apicontract.Transaction](-1, fmt.Sprintf(model.Conf.Language(74), int(util.GetBootProgress())), 5000)
	}

	if request.DecodeError != nil {
		return apicontract.Failure[[]*apicontract.Transaction](-1, "parses request failed")
	}
	var transactions []*model.Transaction
	if err := gulu.JSON.UnmarshalJSON(request.TransactionJSON, &transactions); err != nil {
		return apicontract.Failure[[]*apicontract.Transaction](-1, "parses request failed")
	}
	timestamp := int64(request.ReqID)
	var err error
	convertList := false
	setDocTitle := false
	collectionRemoval := false
	globalEdit := false
	for _, transaction := range transactions {
		if transaction == nil {
			continue
		}
		collectionRemoval = collectionRemoval || len(transaction.CollectionRemovalSourceVersions) > 0
		for _, operation := range transaction.DoOperations {
			if operation != nil && (operation.GlobalID != "" || operation.Context["expectedGlobalAttrs"] != nil || operation.Context["globalBinding"] != nil) {
				globalEdit = true
			}
			if operation != nil && operation.Action == "setDocTitle" {
				setDocTitle = true
			}
			if operation != nil && operation.Action == "convertList" {
				convertList = true
			}
			if operation != nil && operation.Action == "cleanupAttrViewBlocks" {
				if data, ok := operation.Data.(map[string]interface{}); ok {
					if versions, ok := data["sourceVersions"].(map[string]interface{}); ok && len(versions) > 0 {
						collectionRemoval = true
					}
				}
			}
		}
	}
	if collectionRemoval && len(transactions) != 1 {
		return apicontract.Failure[[]*apicontract.Transaction](-1, "collection removal requires a single transaction")
	}
	if setDocTitle {
		if len(transactions) != 1 || len(transactions[0].DoOperations) != 1 {
			return apicontract.Failure[[]*apicontract.Transaction](-1, "document title requires a separate transaction")
		}
		model.FlushTxQueue()
	}
	if convertList {
		if len(transactions) != 1 || len(transactions[0].DoOperations) != 1 {
			return apicontract.Failure[[]*apicontract.Transaction](-1, "list conversion requires a separate transaction")
		}
		model.FlushTxQueue()
	}

	if err = model.ValidateFlashcardTransactions(c.Request.Context(), transactions); err != nil {
		return apicontract.Failure[[]*apicontract.Transaction](-1, err.Error())
	}
	if err = holdTransactionEncryptedBoxRequests(c, transactions); err != nil {
		return apicontract.Failure[[]*apicontract.Transaction](-1, model.Conf.Language(314))
	}
	for _, transaction := range transactions {
		if nil != transaction && "" != transaction.TemplateDocTreePlanID {
			model.FlushTxQueue()
			break
		}
	}
	templateDocTreeAttached, err := model.AttachTemplateDocTreePlans(transactions)
	if nil != err {
		return apicontract.Failure[[]*apicontract.Transaction](-1, util.EscapeHTML(err.Error()))
	}
	for _, transaction := range transactions {
		transaction.Timestamp = timestamp
		transaction.SetHTTPAutomationOwner(c.GetHeader("X-Siyuan-Template-App"), c.GetHeader("X-Siyuan-Template-Session"))
		transaction.MarkFromAPI() // 标记来自 HTTP 入口，供全局撤销日志捕获判别
	}

	if collectionRemoval {
		// 来源版本校验失败必须返回真实错误，不能广播未提交的操作或让前端记入撤销历史。
		if err = model.PerformTransactionSync(transactions[0]); err != nil {
			return apicontract.Failure[[]*apicontract.Transaction](-1, util.EscapeHTML(err.Error()))
		}
	} else if templateDocTreeAttached || convertList || setDocTitle {
		if err = model.PerformTxSync(transactions[0]); nil != err {
			if errors.Is(err, model.ErrDocumentTitleConflict) {
				return apicontract.Failure[[]*apicontract.Transaction](-409, util.EscapeHTML(err.Error()))
			}
			return apicontract.Failure[[]*apicontract.Transaction](-1, util.EscapeHTML(err.Error()))
		}
	} else {
		if globalEdit {
			for i, tx := range transactions {
				if err = model.PerformTransactionSync(tx); err != nil {
					if i > 0 {
						pushTransactions(request.App, request.Session, transactions[:i])
					}
					return apicontract.Failure[[]*apicontract.Transaction](-1, util.EscapeHTML(err.Error()))
				}
			}
		} else {
			model.PerformTransactions(&transactions)
		}
	}

	pushTransactions(request.App, request.Session, transactions)

	if model.IsMoveOutlineHeading(&transactions) {
		if retData := transactions[0].DoOperations[0].RetData; nil != retData {
			util.PushReloadDoc(retData.(string))
		}
	}

	elapsed := time.Since(start).Milliseconds()
	c.Header("Server-Timing", fmt.Sprintf("total;dur=%d", elapsed))
	result, err := transactionContracts(transactions)
	if err != nil {
		return apicontract.Failure[[]*apicontract.Transaction](-1, err.Error())
	}
	for index, transaction := range transactions {
		result[index].HTTPAutomationJobs = transaction.HTTPAutomationJobs()
	}
	return apicontract.Success(result)
})

func holdTransactionEncryptedBoxRequests(c *gin.Context, transactions []*model.Transaction) error {
	boxIDs := map[string]struct{}{}
	addBoxID := func(boxID string) {
		if boxID != "" && model.IsEncryptedBox(boxID) {
			boxIDs[boxID] = struct{}{}
		}
	}
	addBlockID := func(blockID string) {
		if blockID == "" {
			return
		}
		block := treenode.GetBlockTree(blockID)
		if nil == block {
			for _, encryptedBoxID := range treenode.GetOpenedEncryptedBoxIDs() {
				if block = treenode.GetBlockTreeInBox(blockID, encryptedBoxID); nil != block {
					break
				}
			}
		}
		if nil != block {
			addBoxID(block.BoxID)
			return
		}
		addBoxID(blockID)
	}
	for _, transaction := range transactions {
		for rootID := range transaction.CollectionRemovalSourceVersions {
			addBlockID(rootID)
		}
		for _, operation := range transaction.DoOperations {
			if operation == nil {
				continue
			}
			if operation.Action == "cleanupAttrViewBlocks" {
				if data, ok := operation.Data.(map[string]interface{}); ok {
					if versions, ok := data["sourceVersions"].(map[string]interface{}); ok {
						for rootID := range versions {
							addBlockID(rootID)
						}
					}
				}
			}
			for _, id := range []string{
				operation.ID, operation.RootID, operation.ParentID, operation.PreviousID, operation.NextID, operation.BlockID,
			} {
				addBlockID(id)
			}
			for _, id := range operation.BlockIDs {
				addBlockID(id)
			}
			for _, id := range operation.SrcIDs {
				addBlockID(id)
			}
			for _, src := range operation.Srcs {
				if id, ok := src["id"].(string); ok {
					addBlockID(id)
				}
			}
			if operation.Tree != nil {
				addBoxID(operation.Tree.Box)
			}
			if boxID, scoped, err := operation.ResolveRelationDetailStorage(); err != nil {
				return err
			} else if scoped {
				addBoxID(boxID)
			} else if _, boxID := av.FindAttributeViewPath(operation.AvID); boxID != "" {
				addBoxID(boxID)
			}
			for _, key := range []string{"notebook", "box", "boxID", "rootID", "blockID"} {
				if id, ok := operation.Context[key].(string); ok {
					addBlockID(id)
				}
			}
		}
	}

	sortedBoxIDs := make([]string, 0, len(boxIDs))
	for boxID := range boxIDs {
		sortedBoxIDs = append(sortedBoxIDs, boxID)
	}
	sort.Strings(sortedBoxIDs)
	for _, boxID := range sortedBoxIDs {
		if err := holdEncryptedBoxRequest(c, boxID); err != nil {
			return err
		}
	}
	return nil
}

func pushTransactions(app, session string, transactions []*model.Transaction) {
	// 等待本批事务执行完毕，再读取变更文档和撤销状态并广播。
	for _, tx := range transactions {
		tx.WaitForCommit()
	}

	pushMode := util.PushModeBroadcastExcludeSelf
	if 0 < len(transactions) && 0 < len(transactions[0].DoOperations) {
		if shouldBroadcastAttrViewTransactions(transactions) {
			pushMode = util.PushModeBroadcast
		}
	}

	evt := util.NewCmdResult("transactions", 0, pushMode)
	evt.AppId = app
	evt.SessionId = session
	evt.Data = transactions

	var rootIDs []string
	for _, tx := range transactions {
		rootIDs = append(rootIDs, tx.GetChangedRootIDs()...)
	}
	rootIDs = gulu.Str.RemoveDuplicatedElem(rootIDs)

	// 附带每个 rootID 的撤销/重做可用状态，供前端本地镜像同步（多窗口/多端按钮态）
	// 必须在 WaitForCommit 之后读取，确保 Record 已完成，状态含最新条目
	undoStates := map[string]map[string]bool{}
	for _, rootID := range rootIDs {
		canUndo, canRedo, _ := model.GlobalUndoLog.State(rootID)
		undoStates[rootID] = map[string]bool{
			"canUndo": canUndo,
			"canRedo": canRedo,
		}
	}
	evt.Context = map[string]any{
		"rootIDs":   rootIDs,
		"undoState": undoStates,
	}

	util.PushEvent(evt)
	if pushMode == util.PushModeBroadcastExcludeSelf {
		// 发起编辑器只补充自动操作，正文继续使用本地输入和光标。
		var automatic []*model.Transaction
		for _, tx := range transactions {
			var operations []*model.Operation
			for _, operation := range tx.DoOperations {
				if operation.IsAutomaticAttributeViewOperation() {
					operations = append(operations, operation)
				}
			}
			if len(operations) > 0 {
				automatic = append(automatic, &model.Transaction{Timestamp: tx.Timestamp,
					DoOperations: operations, UndoOperations: []*model.Operation{}})
			}
		}
		if len(automatic) > 0 {
			evt.PushMode = util.PushModeSingleSelf
			evt.Data = automatic
			util.PushEvent(evt)
		}
	}
}

// undoState 查询指定文档的撤销/重做可用性及栈顶关联的 mutatedRootIDs。
// 前端在打开文档时调用以初始化本地镜像。
var undoState = contractHandler(apicontract.UndoState, func(c *gin.Context, request apicontract.TransactionUndoStateRequest) apicontract.Response[apicontract.TransactionUndoState] {
	canUndo, canRedo, peekMutatedRootIDs := model.GlobalUndoLog.State(request.RootID)
	if model.IsReadOnlyRole(model.GetGinContextRole(c)) {
		peekMutatedRootIDs = []string{}
	}
	return apicontract.Success(apicontract.TransactionUndoState{CanUndo: canUndo, CanRedo: canRedo, PeekMutatedRootIDs: peekMutatedRootIDs})
})

// performUndo 撤销指定文档最近一次操作。
// 弹出 rootID 撤销栈顶，同步执行其逆操作，广播给其他窗口/端。
// 单文档撤销：发起窗口靠响应数据本地乐观应用，广播排除发起方（ExcludeSelf）。
// 跨文档撤销：发起窗口无法本地乐观应用（锚点分散），广播含发起方（Broadcast）刷新其 DOM。
// 逆操作失败时回滚栈状态（UndoRollback）并返回 data.failed=true，前端镜像不动。
var performUndo = contractHandler(apicontract.PerformUndo, func(c *gin.Context, request apicontract.TransactionHistoryRequest) apicontract.Response[apicontract.TransactionHistoryResult] {
	return model.WithTransactionHistory(func(execute func(*model.Transaction) error) apicontract.Response[apicontract.TransactionHistoryResult] {
		entry := model.GlobalUndoLog.Undo(request.RootID)
		if nil == entry {
			// 栈空，无可撤销
			return apicontract.Success(apicontract.EmptyTransactionHistory())
		}

		tx := &model.Transaction{
			Timestamp:      time.Now().UnixMilli(),
			DoOperations:   entry.UndoOperationsForReplay(),
			UndoOperations: entry.DoOperationsForReplay(),
		}
		if err := holdBlockSwapReplayRequests(c, tx, entry.MutatedRootIDs()); err != nil {
			model.GlobalUndoLog.UndoRollback(entry, request.RootID)
			return apicontract.Success(apicontract.FailedTransactionHistory("undo failed: " + err.Error()))
		}
		tx.MarkReplay()
		// 重放前解决剪切后粘贴造成的块 ID 冲突（已存在的 ID 换新，避免重复）
		model.ResolveReplayDuplicateIds(tx)

		if err := execute(tx); nil != err {
			// 逆操作执行失败，回滚执行栈。返回 code=0 + data.failed=true（而非 code=-1），
			// 否则前端 processMessage 拦截导致 fetchPost 回调不执行、isUndoing 永不复位。
			model.GlobalUndoLog.UndoRollback(entry, request.RootID)
			return apicontract.Success(apicontract.FailedTransactionHistory("undo failed: " + err.Error()))
		}

		// 成功：联动从其他关联栈移除该 entry
		model.GlobalUndoLog.UndoCommit(entry, request.RootID)

		crossDoc := len(entry.MutatedRootIDs()) > 1
		pushUndoTransactions(request.App, request.Session, []*model.Transaction{tx}, true, crossDoc)

		canUndo, canRedo, _ := model.GlobalUndoLog.State(request.RootID)
		// 返回重放后（已解决 ID 冲突）的 tx 操作，前端乐观应用与 kernel 落盘一致
		operations, err := transactionOperationContracts(tx.DoOperations)
		if err != nil {
			return apicontract.Failure[apicontract.TransactionHistoryResult](-1, err.Error())
		}
		undoOperations, err := transactionOperationContracts(tx.UndoOperations)
		if err != nil {
			return apicontract.Failure[apicontract.TransactionHistoryResult](-1, err.Error())
		}
		return apicontract.Success(apicontract.AppliedTransactionHistory(apicontract.TransactionHistoryApplied{
			DoOperations: operations, UndoOperations: undoOperations, MutatedRootIDs: entry.MutatedRootIDs(), CanUndo: canUndo, CanRedo: canRedo, IsUndo: true,
		}))
	})
})

// performRedo 重做指定文档最近一次撤销的操作。
var performRedo = contractHandler(apicontract.PerformRedo, func(c *gin.Context, request apicontract.TransactionHistoryRequest) apicontract.Response[apicontract.TransactionHistoryResult] {
	return model.WithTransactionHistory(func(execute func(*model.Transaction) error) apicontract.Response[apicontract.TransactionHistoryResult] {
		entry := model.GlobalUndoLog.Redo(request.RootID)
		if nil == entry {
			return apicontract.Success(apicontract.EmptyTransactionHistory())
		}

		tx := &model.Transaction{
			Timestamp:      time.Now().UnixMilli(),
			DoOperations:   entry.DoOperationsForReplay(),
			UndoOperations: entry.UndoOperationsForReplay(),
		}
		if err := holdBlockSwapReplayRequests(c, tx, entry.MutatedRootIDs()); err != nil {
			model.GlobalUndoLog.RedoRollback(entry, request.RootID)
			return apicontract.Success(apicontract.FailedTransactionHistory("redo failed: " + err.Error()))
		}
		tx.MarkReplay()
		// 重放前解决剪切后粘贴造成的块 ID 冲突（已存在的 ID 换新，避免重复）
		model.ResolveReplayDuplicateIds(tx)

		if err := execute(tx); nil != err {
			// 重做失败，回滚执行栈。返回 code=0 + data.failed=true（避免前端 isUndoing 死锁）。
			model.GlobalUndoLog.RedoRollback(entry, request.RootID)
			return apicontract.Success(apicontract.FailedTransactionHistory("redo failed: " + err.Error()))
		}

		// 成功：联动把 entry 重新挂到其他关联栈
		model.GlobalUndoLog.RedoCommit(entry, request.RootID)

		crossDoc := len(entry.MutatedRootIDs()) > 1
		pushUndoTransactions(request.App, request.Session, []*model.Transaction{tx}, true, crossDoc)

		canUndo, canRedo, _ := model.GlobalUndoLog.State(request.RootID)
		// 返回重放后（已解决 ID 冲突）的 tx 操作，前端乐观应用与 kernel 落盘一致
		operations, err := transactionOperationContracts(tx.DoOperations)
		if err != nil {
			return apicontract.Failure[apicontract.TransactionHistoryResult](-1, err.Error())
		}
		undoOperations, err := transactionOperationContracts(tx.UndoOperations)
		if err != nil {
			return apicontract.Failure[apicontract.TransactionHistoryResult](-1, err.Error())
		}
		return apicontract.Success(apicontract.AppliedTransactionHistory(apicontract.TransactionHistoryApplied{
			DoOperations: operations, UndoOperations: undoOperations, MutatedRootIDs: entry.MutatedRootIDs(), CanUndo: canUndo, CanRedo: canRedo, IsUndo: false,
		}))
	})
})

// clearHistory 清理撤销日志。rootID 非空时清该文档栈并联动移除其他栈相关条目；为空时清空全部。
var clearHistory = contractHandler(apicontract.ClearHistory, func(c *gin.Context, request apicontract.TransactionClearHistoryRequest) apicontract.Response[apicontract.Null] {
	return model.WithTransactionHistory(func(_ func(*model.Transaction) error) apicontract.Response[apicontract.Null] {
		model.GlobalUndoLog.Clear(request.RootID)
		return apicontract.Success(apicontract.Null{})
	})
})

// pushUndoTransactions 广播 undo/redo 重放事务。
// isReplay=true 时 context 标记 isUndoReplay（前端据此重置 lastHTMLs）。
// includeSelf=true 时用 PushModeBroadcast（含发起方），用于跨文档撤销/重做——
// 此时 undoOperations 锚点分散在多个文档，发起方无法本地乐观应用，需靠广播刷新自身 DOM；
// includeSelf=false 时用 PushModeBroadcastExcludeSelf，发起方靠响应数据本地乐观应用。
func pushUndoTransactions(app, session string, transactions []*model.Transaction, isReplay, includeSelf bool) {
	pushMode := util.PushModeBroadcastExcludeSelf
	if includeSelf {
		pushMode = util.PushModeBroadcast
	}
	if !includeSelf && 0 < len(transactions) && 0 < len(transactions[0].DoOperations) {
		if shouldBroadcastAttrViewTransactions(transactions) {
			pushMode = util.PushModeBroadcast
		}
	}

	evt := util.NewCmdResult("transactions", 0, pushMode)
	evt.AppId = app
	evt.SessionId = session
	evt.Data = transactions

	var rootIDs []string
	for _, tx := range transactions {
		rootIDs = append(rootIDs, tx.GetChangedRootIDs()...)
	}
	rootIDs = gulu.Str.RemoveDuplicatedElem(rootIDs)

	undoStates := map[string]map[string]bool{}
	for _, rootID := range rootIDs {
		canUndo, canRedo, _ := model.GlobalUndoLog.State(rootID)
		undoStates[rootID] = map[string]bool{
			"canUndo": canUndo,
			"canRedo": canRedo,
		}
	}
	evt.Context = map[string]any{
		"rootIDs":      rootIDs,
		"undoState":    undoStates,
		"isUndoReplay": isReplay,
	}

	for _, tx := range transactions {
		tx.WaitForCommit()
	}
	util.PushEvent(evt)
}

func holdBlockSwapReplayRequests(c *gin.Context, tx *model.Transaction, rootIDs []string) error {
	for _, operation := range tx.DoOperations {
		if operation != nil && (operation.Action == "swapBlockRef" || operation.Action == "convertList" || operation.Action == "setDocTitle") {
			return holdEncryptedBlockRequests(c, "", rootIDs, false)
		}
	}
	return nil
}

func shouldBroadcastAttrViewTransactions(transactions []*model.Transaction) bool {
	for _, tx := range transactions {
		for _, operation := range tx.DoOperations {
			if nil != operation && !operation.IsAutomaticAttributeViewOperation() &&
				"setAttrViewName" != operation.Action && strings.Contains(strings.ToLower(operation.Action), "attrview") {
				return true
			}
		}
	}
	return false
}

// transactionContracts 在提交及推送完成后读取最终操作，保留模型更新的内容和返回数据。
func transactionContracts(values []*model.Transaction) (result []*apicontract.Transaction, err error) {
	data, err := json.Marshal(values)
	if err != nil {
		return nil, err
	}
	err = json.Unmarshal(data, &result)
	return result, err
}

func transactionOperationContracts(values []*model.Operation) (result []*apicontract.TransactionOperation, err error) {
	data, err := json.Marshal(values)
	if err != nil {
		return nil, err
	}
	err = json.Unmarshal(data, &result)
	return result, err
}
