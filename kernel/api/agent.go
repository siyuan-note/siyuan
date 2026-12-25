// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"sync"
	"time"

	"github.com/88250/gulu"
	"github.com/88250/lute/ast"
	"github.com/gin-gonic/gin"
	"github.com/sashabaranov/go-openai"
	"github.com/siyuan-note/siyuan/kernel/agent"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/mcp/tools"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

type agentChatReq struct {
	SessionID            string                     `json:"sessionID"`
	UserEntryID          string                     `json:"userEntryID"`
	ContentRevision      *int64                     `json:"contentRevision"`
	Message              string                     `json:"message"`
	BlockHTML            *string                    `json:"blockHTML"`
	Language             string                     `json:"language"`
	References           []agent.Reference          `json:"references"`
	EditorContext        agent.EditorContext        `json:"editorContext"`
	FrontendCapabilities []agent.FrontendCapability `json:"frontendCapabilities"`
	Model                string                     `json:"model,omitempty"`
	Regenerate           bool                       `json:"regenerate"`
	ReasoningEffort      string                     `json:"reasoningEffort,omitempty"`
}

type runningSession struct {
	run       *agentRun
	app       string
	turnID    string
	committed bool
	terminal  bool
	builtin   *builtinAgentOperation
}

type builtinAgentOperation struct {
	initial    model.BuiltinAIRound
	currentKey string
	steps      uint64
	stopped    bool
	cancel     context.CancelCauseFunc
}

type builtinAgentRoundNotice struct {
	key     string
	flushed chan struct{}
}

var sessionsMu sync.Mutex
var runningSessions = map[string]*runningSession{}

func (operation *builtinAgentOperation) nextRound() (model.BuiltinAIRound, error) {
	sessionsMu.Lock()
	defer sessionsMu.Unlock()
	if operation.stopped {
		return model.BuiltinAIRound{}, context.Canceled
	}
	round := operation.initial
	operation.steps++
	// 每个模型步骤独立受理。同一操作重放时复用相同步骤的键。
	if operation.steps > 1 {
		key := sha256.Sum256([]byte(round.RequestKey + "\\x00" + strconv.FormatUint(operation.steps, 10)))
		round.RequestKey = hex.EncodeToString(key[:])
	}
	requestKey := round.RequestKey
	session := round.Session
	operation.currentKey = requestKey
	round.BeforeSend = func() error {
		if err := operation.checkRound(requestKey); err != nil {
			return err
		}
		if err := session.TrackBuiltinAIRequest(requestKey); err != nil {
			return err
		}
		return operation.checkRound(requestKey)
	}
	return round, nil
}

func (operation *builtinAgentOperation) checkRound(requestKey string) error {
	sessionsMu.Lock()
	defer sessionsMu.Unlock()
	if operation.stopped || operation.currentKey != requestKey {
		return context.Canceled
	}
	return nil
}

func findBuiltinAgentOperationLocked(session model.BuiltinAICloudSession, app, key string) *builtinAgentOperation {
	for _, running := range runningSessions {
		op := running.builtin
		if !running.terminal && op != nil && running.app == app && op.initial.Session == session && op.initial.RequestKey == key {
			return op
		}
	}
	return nil
}

func stopBuiltinAgentOperation(session model.BuiltinAICloudSession, app, key string) (string, context.CancelCauseFunc) {
	sessionsMu.Lock()
	defer sessionsMu.Unlock()
	op := findBuiltinAgentOperationLocked(session, app, key)
	if op == nil {
		return key, nil
	}
	op.stopped = true
	if op.currentKey != "" {
		key = op.currentKey
	}
	return key, op.cancel
}

var agentChat = contractHandler(apicontract.AIAgentChat, agentChatContract, aiProviderAdmission)

func resolveAgentProvider(cfg *conf.AI, modelID string) (*conf.Provider, *conf.Model) {
	switch modelID {
	case model.BuiltinAIModelID:
		return model.BuiltinAIProviderModel()
	case "":
		return cfg.GetAgentModel()
	default:
		return cfg.GetModel(modelID)
	}
}

func agentChatContract(c *gin.Context, request apicontract.AIAgentChatRequest) apicontract.Response[apicontract.Null] {
	confAISnapshot := model.Conf.LoadAI()

	req, err := aiAgentRequest(request)
	if err != nil {
		return apicontract.Failure[apicontract.Null](-1, err.Error())
	}
	background := request.OperationID != ""
	if background && (req.SessionID == "" || req.UserEntryID == "" || req.ContentRevision == nil || *req.ContentRevision < 0 || len(request.OperationID) > 96) {
		return apicontract.Failure[apicontract.Null](-1, "invalid agent operation")
	}
	selectedProvider, selectedModel := resolveAgentProvider(confAISnapshot, req.Model)
	if selectedProvider == nil || selectedModel == nil {
		return apicontract.Failure[apicontract.Null](-1, model.Conf.Language(193))
	}
	var managedRound model.BuiltinAIRound
	var managedHistory agent.BuiltinAIHistory
	managed := req.Model == model.BuiltinAIModelID
	if managed {
		if !model.ValidBuiltinAIRequestKey(request.BuiltinRequestKey) {
			return apicontract.Failure[apicontract.Null](-1, "INVALID_REQUEST")
		}
		managedRound, err = builtinAIRoundForAccount(c.Request.Context(), req.ReasoningEffort)
		if err != nil {
			return apicontract.Failure[apicontract.Null](-1, model.BuiltinAIErrorReason(err))
		}
		managedRound.RequestKey = request.BuiltinRequestKey
		managedHistory, err = builtinAIAgentHistory(c, request)
		if err != nil {
			return apicontract.Failure[apicontract.Null](-1, model.BuiltinAIErrorReason(err))
		}
	}
	running := &runningSession{app: c.GetHeader("X-SiYuan-App-ID")}
	var noticeCh chan builtinAgentRoundNotice
	var client *util.AIClient
	if managed {
		operation := &builtinAgentOperation{initial: managedRound}
		running.builtin = operation
		noticeCh = make(chan builtinAgentRoundNotice)
		client = model.NewBuiltinAIProviderClient(func(ctx context.Context, modelRequest openai.ChatCompletionRequest) (model.BuiltinAIRound, error) {
			if err := ctx.Err(); err != nil {
				return model.BuiltinAIRound{}, err
			}
			round, err := operation.nextRound()
			if err != nil {
				return model.BuiltinAIRound{}, err
			}
			beforeSend := round.BeforeSend
			round.BeforeSend = func() error {
				if !managedHistory.AllowsImages(modelRequest.Messages) {
					return &model.BuiltinAICloudError{Reason: "STATUS_CHANGED"}
				}
				if err := beforeSend(); err != nil {
					return err
				}
				if _, err := model.CheckEncryptedBoxSendScope(ctx, managedHistory.AllowedNotebookIDs); err != nil {
					return &model.BuiltinAICloudError{Reason: "FORBIDDEN"}
				}
				return nil
			}
			if background {
				// BeforeSend 仍须先保存每轮原键。通知仅供发起端实时显示，不等待连接刷新。
				data := apicontract.AISSEBuiltinRequest{RequestKey: round.RequestKey}
				if round.RequestKey == managedRound.RequestKey && request.Message != "" && running.run.ownerConnected.Load() && managedRound.Session.Current() {
					data.TitleSnapshotID = storeBuiltinAITitleForApp(running.app, managedRound, builtinAITitleSourceDigest(request.Message, managedHistory.ResolvedMessage))
				}
				return round, running.run.notifyBuiltin(data)
			}
			// 先交付该轮原键，断流后界面可用它查询结算。
			notice := builtinAgentRoundNotice{key: round.RequestKey, flushed: make(chan struct{})}
			select {
			case noticeCh <- notice:
			case <-ctx.Done():
				return model.BuiltinAIRound{}, ctx.Err()
			}
			select {
			case <-notice.flushed:
				return round, ctx.Err()
			case <-ctx.Done():
				return model.BuiltinAIRound{}, ctx.Err()
			}
		})
	} else {
		client = model.NewAIProviderClient(selectedProvider, selectedModel.Name)
	}

	confirmTimeout := resolveAgentConfirmTimeout(confAISnapshot.Agent.ConfirmTimeout)
	maxRetries := max(confAISnapshot.Agent.MaxRetries, 0)
	// Provider 请求超时只限制建立上游流；流建立后由可重置的空闲超时检测连续无输出，
	// 避免持续正常输出的长回答被固定截止时间中断。
	requestTimeout := time.Duration(selectedProvider.RequestTimeout) * time.Second
	if requestTimeout <= 0 {
		requestTimeout = 30 * time.Second
	}
	streamIdleTimeout := time.Duration(confAISnapshot.Agent.StreamIdleTimeout) * time.Second
	if streamIdleTimeout <= 0 {
		streamIdleTimeout = 120 * time.Second
	}

	app := running.app

	parent := c.Request.Context()
	var release func()
	if background {
		// 不能把 Gin 请求的租约带到响应结束之后。在原租约有效时为任务独立取得所需租约。
		parent, release = model.WithEncryptedBoxOperationScope(context.Background())
		if _, err = model.AcquireEncryptedBoxOperations(parent, managedHistory.AllowedNotebookIDs); err != nil {
			release()
			return apicontract.Failure[apicontract.Null](-1, "FORBIDDEN")
		}
	} else if managed {
		parent = encryptedBoxRequestScope(c)
	}
	// 实例级互斥：同一 session 同时只允许一个活跃流。
	// 检查和占用在同一把锁内完成，成功占用后才启动 Agent goroutine。
	sessionsMu.Lock()
	if background && agentStopPendingLocked(req.SessionID, request.OperationID) {
		sessionsMu.Unlock()
		release()
		return apicontract.Failure[apicontract.Null](-1, model.Conf.Language(468))
	}
	if runningSessions[req.SessionID] != nil || agentExiting || util.IsExiting.Load() || (background && len(runningSessions) >= maxBackgroundRuns) {
		sessionsMu.Unlock()
		if release != nil {
			release()
		}
		return apicontract.AIAgentChat.WithHTTPStatus(apicontract.Failure[apicontract.Null](-1, "session is busy in another instance"), http.StatusConflict)
	}
	if managed && findBuiltinAgentOperationLocked(managedRound.Session, app, managedRound.RequestKey) != nil {
		sessionsMu.Unlock()
		if release != nil {
			release()
		}
		return apicontract.AIAgentChat.WithHTTPStatus(apicontract.Failure[apicontract.Null](-1, "REQUEST_IN_PROGRESS"), http.StatusConflict)
	}
	ctx, cancel := context.WithCancelCause(parent)
	ctx = util.ContextWithOpenAIResponsesBaseURL(ctx, selectedProvider.BaseURL)
	if managed {
		ctx = agent.ContextWithBuiltinAIHistory(ctx, managedHistory)
		maxRetries = 0
		running.builtin.cancel = cancel
	}
	if background {
		authorized := agentRunAuthorization(c)
		run := newAgentRun(request.OperationID, cancel, func() bool {
			return authorized() && (!managed || managedRound.Session.Current()) && model.EncryptedBoxScopeActive(parent)
		})
		running.run = run
		ctx = agent.ContextWithBackgroundRun(ctx, agent.BackgroundRun{
			SessionID: req.SessionID, App: app, OperationID: request.OperationID, BrowserConnected: run.ownerConnected.Load,
			Authorized: func() bool { return !run.stopping.Load() && run.authorized() },
		})
	}
	runningSessions[req.SessionID] = running
	sessionsMu.Unlock()

	start := func() <-chan agent.AgentEvent {

		contentRevision := int64(-1)
		if req.ContentRevision != nil {
			contentRevision = *req.ContentRevision
		}
		contextLimit := agent.ResolveModelContextLimit(selectedProvider.BaseURL, selectedModel.Name, selectedModel.ContextLength)
		imageCapabilityKey := fmt.Sprintf("%s\x00%s\x00%s\x00%s\x00%s",
			selectedProvider.ID, selectedModel.ID, selectedProvider.BaseURL, selectedProvider.Protocol, selectedModel.Name)
		chatCtx := agent.ContextWithCompactionThreshold(ctx, selectedModel.CompactionThreshold)
		return agent.AgentChat(chatCtx, client, selectedProvider.Protocol, selectedModel.Name, imageCapabilityKey,
			contextLimit, req.SessionID, req.UserEntryID, contentRevision, req.Message, req.BlockHTML, req.Language,
			req.References, req.EditorContext, req.FrontendCapabilities, req.Regenerate, confirmTimeout, maxRetries,
			req.ReasoningEffort, requestTimeout, streamIdleTimeout)
	}
	if background {
		go running.serveRun(ctx, req.SessionID, start(), release, confAISnapshot.Agent.SessionTimeout)
		return running.run.subscribe(c, true)
	}
	return apicontract.StreamSSE[apicontract.Null](func(_ http.ResponseWriter, _ *http.Request) {
		eventCh := start()
		defer cancel(nil)
		streamClosed := false
		defer func() {
			if streamClosed {
				return
			}
			go func() {
				for event := range eventCh {
					recordRunningEvent(req.SessionID, running, event)
				}
				finishRunningSession(req.SessionID, running)
			}()
		}()

		c.Header("Content-Type", "text/event-stream")
		c.Header("Cache-Control", "no-cache")
		c.Header("Connection", "keep-alive")

		deadlineTimer, deadline := newAgentSessionDeadline(model.Conf.AI.Load().Agent.SessionTimeout)
		if deadlineTimer != nil {
			defer deadlineTimer.Stop()
		}

		// 通知其他实例：该会话的流已开始，镜像端可显示"对话进行中"占位。
		broadcastAgentSessionChanged(app, req.SessionID, "streamStart")

		for {
			select {
			case event, ok := <-eventCh:
				if !ok {
					streamClosed = true
					finishRunningSession(req.SessionID, running)
					return
				}
				recordRunningEvent(req.SessionID, running, event)
				if err := writeAgentSSE(c, event); err != nil {
					return
				}
			case notice := <-noticeCh:
				data := apicontract.AISSEBuiltinRequest{RequestKey: notice.key}
				if notice.key == managedRound.RequestKey && request.Message != "" && managedRound.Session.Current() {
					digest := builtinAITitleSourceDigest(request.Message, managedHistory.ResolvedMessage)
					data.TitleSnapshotID = storeBuiltinAITitle(c, managedRound, digest)
				}
				if err := flushAgentSSE(c, func() error {
					return writeSSEEvent(c, "builtin_request", data)
				}); err != nil {
					return
				}
				close(notice.flushed)
			case <-c.Request.Context().Done():
				return
			case <-deadline:
				cancel(agent.ErrSessionTimeout)
				deadline = nil
			}
		}
	})
}

// sessionDeadlineTimeoutSeconds 解析会话总超时秒数：小于等于 0 表示不限制，超过上限时按上限截断。
func sessionDeadlineTimeoutSeconds(timeoutSeconds int) (seconds int, unlimited bool) {
	if timeoutSeconds <= 0 {
		return 0, true
	}
	if timeoutSeconds > conf.MaxAgentSessionTimeout {
		timeoutSeconds = conf.MaxAgentSessionTimeout
	}
	return timeoutSeconds, false
}

func newAgentSessionDeadline(timeoutSeconds int) (*time.Timer, <-chan time.Time) {
	seconds, unlimited := sessionDeadlineTimeoutSeconds(timeoutSeconds)
	if unlimited {
		return nil, nil
	}
	timer := time.NewTimer(time.Duration(seconds) * time.Second)
	return timer, timer.C
}

func resolveAgentConfirmTimeout(timeoutSeconds int) time.Duration {
	if timeoutSeconds < 0 {
		return conf.DefaultAgentConfirmTimeout * time.Second
	}
	return time.Duration(timeoutSeconds) * time.Second
}

func recordRunningEvent(sessionID string, running *runningSession, event agent.AgentEvent) {
	sessionsMu.Lock()
	if runningSessions[sessionID] != running {
		sessionsMu.Unlock()
		return
	}
	if event.Type == "turn" {
		running.turnID = event.TurnID
	}
	if event.Type == "done" || event.Type == "error" || event.Type == "interrupted" {
		running.terminal = true
	}
	sessionsMu.Unlock()
	if event.Type == agent.AgentEventPermission {
		broadcastAgentSessionChanged(running.app, sessionID, "permission")
	}
}

func finishRunningSession(sessionID string, running *runningSession) {
	sessionsMu.Lock()
	current := runningSessions[sessionID]
	if current != running {
		sessionsMu.Unlock()
		return
	}
	uncommitted := running.turnID != "" && !running.committed
	delete(runningSessions, sessionID)
	sessionsMu.Unlock()
	broadcastAgentSessionChanged(running.app, sessionID, "streamEnd")
	if uncommitted || running.run != nil {
		util.BroadcastByType("agentChat", "agentSessionChanged", 0, "", map[string]string{
			"sessionID": sessionID,
			"action":    "update",
		})
	}
}

var agentChatConfirm = contractHandler(apicontract.AIAgentConfirm, agentChatConfirmContract)

func agentChatConfirmContract(c *gin.Context, req apicontract.AIConfirmRequest) apicontract.Response[apicontract.Null] {
	accepted, err := agent.ConfirmSession(req.ConfirmID, req.Approved, req.Always)
	if err != nil {
		return apicontract.Failure[apicontract.Null](-1, err.Error())
	}
	if !accepted {
		return apicontract.AIAgentConfirm.WithHTTPStatus(apicontract.Failure[apicontract.Null](-1, "agent confirmation expired"), http.StatusConflict)
	}
	return apicontract.SuccessWithoutData[apicontract.Null]()
}

var setAgentSessionPermission = contractHandler(apicontract.AIAgentSetPermission, setAgentSessionPermissionContract)

var setAgentSessionPinned = contractHandler(apicontract.AISetSessionPinned, setAgentSessionPinnedContract)

func setAgentSessionPinnedContract(c *gin.Context, req apicontract.AISessionPinnedRequest) apicontract.Response[apicontract.AISessionPinnedData] {
	pinnedAt, err := agent.SetSessionPinned(req.ID, req.Pinned)
	if err != nil {
		return apicontract.Failure[apicontract.AISessionPinnedData](-1, err.Error())
	}
	return apicontract.WithAfterWrite(apicontract.Success(apicontract.AISessionPinnedData{PinnedAt: pinnedAt}), func() {
		broadcastAgentSessionChanged(c.GetHeader("X-SiYuan-App-ID"), req.ID, "pin")
	})
}

func setAgentSessionPermissionContract(c *gin.Context, req apicontract.AIPermissionRequest) apicontract.Response[apicontract.AIPermissionData] {
	if err := agent.SetSessionPermissionMode(req.SessionID, req.PermissionMode); err != nil {
		return apicontract.Failure[apicontract.AIPermissionData](-1, err.Error())
	}
	return apicontract.WithAfterWrite(apicontract.Success(apicontract.AIPermissionData{PermissionMode: req.PermissionMode}), func() {
		broadcastAgentSessionChanged(c.GetHeader("X-SiYuan-App-ID"), req.SessionID, "permission")
	})
}

var agentChatQuestion = contractHandler(apicontract.AIAgentQuestion, agentChatQuestionContract)

func agentChatQuestionContract(c *gin.Context, req apicontract.AIQuestionRequest) apicontract.Response[apicontract.Null] {
	if !agent.AnswerQuestion(req.QuestionID, req.Answers) {
		return apicontract.AIAgentQuestion.WithHTTPStatus(apicontract.Failure[apicontract.Null](-1, "agent question expired"), http.StatusConflict)
	}
	return apicontract.SuccessWithoutData[apicontract.Null]()
}

var agentClaimBrowserCapability = contractHandler(apicontract.AIAgentClaimBrowserCapability, func(c *gin.Context, req apicontract.AIClaimBrowserCapabilityRequest) apicontract.Response[apicontract.Null] {
	if !agent.ClaimBrowserCapability(req.SessionID, req.OperationID, req.CallID, c.GetHeader("X-SiYuan-App-ID")) {
		return apicontract.AIAgentClaimBrowserCapability.WithHTTPStatus(apicontract.Failure[apicontract.Null](-1, "agent browser call unavailable"), http.StatusConflict)
	}
	return apicontract.SuccessWithoutData[apicontract.Null]()
})

var agentChatBrowserCapabilityResult = contractHandler(apicontract.AIAgentBrowserCapabilityResult, agentChatBrowserCapabilityResultContract)

func agentChatBrowserCapabilityResultContract(c *gin.Context, req apicontract.AIBrowserCapabilityResultRequest) apicontract.Response[apicontract.Null] {
	if !agent.BrowserCapabilityResult(req.CallID, req.Result, req.StructuredContent, req.StructuredContentSet, req.IsError) {
		return apicontract.AIAgentBrowserCapabilityResult.WithHTTPStatus(apicontract.Failure[apicontract.Null](-1, "agent browser capability call expired"), http.StatusConflict)
	}
	return apicontract.SuccessWithoutData[apicontract.Null]()
}

var lsCapabilities = contractHandler(apicontract.AIListCapabilities, lsCapabilitiesContract)

func lsCapabilitiesContract(c *gin.Context, req apicontract.EmptyRequest) apicontract.Response[[]apicontract.AICapabilityManifest] {
	return apicontract.Success(aiCapabilityManifestsContract(tools.ListCapabilityManifests()))
}

var agentChatTitle = contractHandler(apicontract.AIAgentTitle, agentChatTitleContract)

func agentChatTitleContract(c *gin.Context, req apicontract.AITitleRequest) apicontract.Response[string] {
	selectedProvider, selectedModel := resolveAgentProvider(model.Conf.LoadAI(), req.Model)
	if selectedProvider == nil || selectedModel == nil {
		return apicontract.Failure[string](-1, "no AI provider configured")
	}
	message := req.Message
	var client *util.AIClient
	if req.Model == model.BuiltinAIModelID {
		round, err := consumeBuiltinAITitle(c, req)
		if err != nil {
			return apicontract.Failure[string](-1, model.BuiltinAIErrorReason(err))
		}
		client = model.NewBuiltinAIProviderClient(func(context.Context, openai.ChatCompletionRequest) (model.BuiltinAIRound, error) {
			return round, nil
		})
		message = model.Conf.Variables.Load().Resolve(message)
	} else {
		client = model.NewAIProviderClient(selectedProvider, selectedModel.Name)
	}
	title := agent.GenerateTitle(c.Request.Context(), client, selectedProvider.BaseURL, selectedProvider.Protocol, selectedModel.Name,
		message, req.Language)
	return apicontract.Success(title)
}

var lsSessions = contractHandler(apicontract.AIListSessions, lsSessionsContract)

func lsSessionsContract(c *gin.Context, req apicontract.AISessionsRequest) apicontract.Response[apicontract.AISessionList] {

	result := agent.ListSessions(req.Page, req.PageSize, req.Keyword)
	sessionsMu.Lock()
	for _, session := range result.Sessions {
		_, session.AgentRunning = runningSessions[session.ID]
	}
	sessionsMu.Unlock()
	return apicontract.Success(aiSessionListContract(result))
}

var getSession = contractHandler(apicontract.AIGetSession, getSessionContract)

func getSessionContract(c *gin.Context, req apicontract.AISessionIDRequest) apicontract.Response[*apicontract.AISession] {

	sessionsMu.Lock()
	_, running := runningSessions[req.ID]
	if !running {
		if err := agent.FinalizeOrphanedTurn(req.ID); err != nil {
			sessionsMu.Unlock()
			return apicontract.AIGetSession.WithHTTPStatus(apicontract.Failure[*apicontract.AISession](-1, err.Error()), http.StatusInternalServerError)
		}
	}
	var session map[string]any
	var err error
	if current := runningSessions[req.ID]; running && current.run != nil && current.turnID != "" && current.run.authorized() {
		session, err = agent.GetBackgroundSession(req.ID, current.run.operationID)
		if err == nil && session["lastCommittedTurnID"] != current.turnID {
			session["agentOperationID"] = current.run.operationID
		}
	} else {
		session, err = agent.GetSessionState(req.ID, !running)
	}
	if err == nil && running {
		session["agentRunning"] = true
	}
	sessionsMu.Unlock()
	if err != nil {
		return apicontract.Failure[*apicontract.AISession](-1, err.Error())
	}

	payload, err := aiSessionContract(session)
	if err != nil {
		return apicontract.Failure[*apicontract.AISession](-1, err.Error())
	}
	return apicontract.Success(payload)
}

var removeSession = contractHandler(apicontract.AIRemoveSession, removeSessionContract)

func removeSessionContract(c *gin.Context, req apicontract.AISessionIDRequest) apicontract.Response[apicontract.Null] {

	sessionsMu.Lock()
	_, running := runningSessions[req.ID]
	if running {
		sessionsMu.Unlock()
		return apicontract.AIRemoveSession.WithHTTPStatus(apicontract.Failure[apicontract.Null](-1, "session is running"), http.StatusConflict)
	}
	err := agent.DeleteSession(req.ID)
	sessionsMu.Unlock()
	if err != nil {
		return apicontract.AIRemoveSession.WithHTTPStatus(apicontract.Failure[apicontract.Null](-1, err.Error()), http.StatusInternalServerError)
	}
	// 通知其他实例：会话已删除，刷新列表；若为当前会话则清空视图。
	broadcastAgentSessionChanged(c.GetHeader("X-SiYuan-App-ID"), req.ID, "delete")
	return apicontract.SuccessWithoutData[apicontract.Null]()
}

var removeSessions = contractHandler(apicontract.AIRemoveSessions, removeSessionsContract)

func removeSessionsContract(c *gin.Context, req apicontract.AIRemoveSessionsRequest) apicontract.Response[apicontract.AIRemoveSessionsData] {
	if len(req.IDs) == 0 {
		return apicontract.Failure[apicontract.AIRemoveSessionsData](-1, "missing session IDs")
	}
	seen := make(map[string]bool, len(req.IDs))
	for _, id := range req.IDs {
		if seen[id] || !ast.IsNodeIDPattern(id) {
			return apicontract.Failure[apicontract.AIRemoveSessionsData](-1, "invalid or duplicate session ID")
		}
		seen[id] = true
	}

	result := apicontract.AIRemoveSessionsData{Deleted: []string{}, Running: []string{}, Failed: []string{}}
	for _, id := range req.IDs {
		// 运行检查与删除互斥，每次只锁一个会话的删除过程，允许其他会话在批次中途启动和结束。
		sessionsMu.Lock()
		if _, running := runningSessions[id]; running {
			result.Running = append(result.Running, id)
		} else if err := agent.DeleteSessionFiles(id); err != nil {
			result.Failed = append(result.Failed, id)
		} else {
			result.Deleted = append(result.Deleted, id)
		}
		sessionsMu.Unlock()
	}
	if len(result.Deleted) > 0 {
		agent.PruneSessionIndex(result.Deleted)
		util.BroadcastByTypeAndExcludeApp(c.GetHeader("X-SiYuan-App-ID"), "agentChat", "agentSessionChanged", 0, "",
			gin.H{"action": "delete", "sessionIDs": result.Deleted})
	}
	return apicontract.Success(result)
}

var saveSession = contractHandler(apicontract.AISaveSession, saveSessionContract)

func saveSessionContract(c *gin.Context, req apicontract.AISession) apicontract.Response[apicontract.AISessionSaveData] {
	body := req.Bytes()
	var err error
	var meta sessionMeta
	if gulu.JSON.UnmarshalJSON(body, &meta) != nil || meta.ID == "" {
		return apicontract.AISaveSession.WithHTTPStatus(apicontract.Failure[apicontract.AISessionSaveData](-1, "invalid session data"), http.StatusBadRequest)
	}
	sessionsMu.Lock()
	running := runningSessions[meta.ID]
	if running != nil && (running.run != nil || running.app != c.GetHeader("X-SiYuan-App-ID")) {
		sessionsMu.Unlock()
		return apicontract.AISaveSession.WithHTTPStatus(apicontract.Failure[apicontract.AISessionSaveData](-1, "session is running in another instance"), http.StatusConflict)
	}
	commitTurnID := meta.CommitTurnID
	if commitTurnID == "" {
		commitTurnID = meta.RecoveryTurnID
	}
	if running != nil && commitTurnID == "" && c.GetHeader("X-SiYuan-Agent-Checkpoint") != "2" && running.terminal && running.turnID != "" {
		var payload map[string]any
		if err := gulu.JSON.UnmarshalJSON(body, &payload); err != nil {
			sessionsMu.Unlock()
			return apicontract.AISaveSession.WithHTTPStatus(apicontract.Failure[apicontract.AISessionSaveData](-1, err.Error()), http.StatusBadRequest)
		}
		payload["commitTurnID"] = running.turnID
		body, err = gulu.JSON.MarshalJSON(payload)
		if err != nil {
			sessionsMu.Unlock()
			return apicontract.AISaveSession.WithHTTPStatus(apicontract.Failure[apicontract.AISessionSaveData](-1, err.Error()), http.StatusInternalServerError)
		}
		commitTurnID = running.turnID
	}
	if running == nil {
		if runtimeErr := agent.FinalizeOrphanedTurn(meta.ID); runtimeErr != nil {
			sessionsMu.Unlock()
			return apicontract.AISaveSession.WithHTTPStatus(apicontract.Failure[apicontract.AISessionSaveData](-1, runtimeErr.Error()), http.StatusInternalServerError)
		}
		// 未携带 commitTurnID 的前端在流结束后从终止检查点补出提交标识。
		if commitTurnID == "" && c.GetHeader("X-SiYuan-Agent-Checkpoint") != "2" {
			recoverableTurnID, runtimeErr := agent.RecoverableTurnID(meta.ID)
			if runtimeErr != nil {
				sessionsMu.Unlock()
				return apicontract.AISaveSession.WithHTTPStatus(apicontract.Failure[apicontract.AISessionSaveData](-1, runtimeErr.Error()), http.StatusInternalServerError)
			}
			if recoverableTurnID != "" {
				var payload map[string]any
				if err := gulu.JSON.UnmarshalJSON(body, &payload); err != nil {
					sessionsMu.Unlock()
					return apicontract.AISaveSession.WithHTTPStatus(apicontract.Failure[apicontract.AISessionSaveData](-1, err.Error()), http.StatusBadRequest)
				}
				payload["commitTurnID"] = recoverableTurnID
				body, err = gulu.JSON.MarshalJSON(payload)
				if err != nil {
					sessionsMu.Unlock()
					return apicontract.AISaveSession.WithHTTPStatus(apicontract.Failure[apicontract.AISessionSaveData](-1, err.Error()), http.StatusInternalServerError)
				}
				commitTurnID = recoverableTurnID
			}
		}
	}
	// 已占用会话但尚未收到本轮 turn 事件，通常表示 Agent 初始化失败。此时若磁盘上仍有旧的
	// 未提交 turn，不能让无 commitTurnID 的普通保存绕过恢复协议并覆盖它。
	if commitTurnID == "" && (running == nil || running.turnID == "") {
		uncommitted, runtimeErr := agent.HasUncommittedTurn(meta.ID)
		if runtimeErr != nil {
			sessionsMu.Unlock()
			return apicontract.AISaveSession.WithHTTPStatus(apicontract.Failure[apicontract.AISessionSaveData](-1, runtimeErr.Error()), http.StatusInternalServerError)
		}
		if uncommitted {
			sessionsMu.Unlock()
			return apicontract.AISaveSession.WithHTTPStatus(apicontract.Failure[apicontract.AISessionSaveData](-1, "session has an uncommitted turn"), http.StatusConflict)
		}
	}

	revision, canonicalSession, err := agent.SaveSessionState(body)
	if commitTurnID == "" {
		canonicalSession = nil
	}
	if err == nil && running != nil {
		if commitTurnID != "" && commitTurnID == running.turnID {
			running.committed = true
		}
	}
	sessionsMu.Unlock()
	if err != nil {
		if errors.Is(err, agent.ErrSessionConflict) || errors.Is(err, agent.ErrRuntimeNotFinalized) {
			return apicontract.AISaveSession.WithHTTPStatus(apicontract.AISaveSession.FailureWithData(-1, err.Error(), apicontract.AISessionSaveData{Revision: revision}), http.StatusConflict)
		}
		return apicontract.AISaveSession.WithHTTPStatus(apicontract.Failure[apicontract.AISessionSaveData](-1, err.Error()), http.StatusInternalServerError)
	}
	// 从 body 解出 sessionID 用于广播。update 仅触发其他实例刷新会话列表元数据，
	// 不触发当前视图重绘（重绘由 streamEnd 负责），回避流式中途半截数据的时序问题。
	broadcastAgentSessionChanged(c.GetHeader("X-SiYuan-App-ID"), meta.ID, "update")
	payload, err := aiSessionContract(canonicalSession)
	if err != nil {
		return apicontract.AISaveSession.WithHTTPStatus(apicontract.Failure[apicontract.AISessionSaveData](-1, err.Error()), http.StatusInternalServerError)
	}
	return apicontract.Success(apicontract.AISessionSaveData{Revision: revision, Session: payload})
}

// broadcastAgentSessionChanged 向除发起者 app 外、所有打开了 agentChat dock 的实例推送会话变更通知。
// action: streamStart / streamEnd / update / permission / delete。
// 排除发起者 app，它已通过 SSE 自渲染或在本地持有最新状态。
func broadcastAgentSessionChanged(app, sessionID, action string) {
	if "" == app || "" == sessionID {
		return
	}
	data := map[string]string{"sessionID": sessionID, "action": action}
	util.BroadcastByTypeAndExcludeApp(app, "agentChat", "agentSessionChanged", 0, "", data)
}

// sessionMeta 用于从 saveSession 的 body 中解析出会话 ID，agent 包内也有同名字段，此处独立定义避免循环依赖。
type sessionMeta struct {
	ID             string `json:"id"`
	CommitTurnID   string `json:"commitTurnID"`
	RecoveryTurnID string `json:"recoveryTurnID"`
}

func writeSSE(c *gin.Context, event agent.AgentEvent) error {
	return encodeAgentEvent(c.Writer, event)
}

func encodeAgentEvent(writer io.Writer, event agent.AgentEvent) error {
	var arguments map[string]apicontract.JSONValue
	switch event.Type {
	case "confirm", "tool_call", "question", "browser_capability_call":
		encoded, err := json.Marshal(event.Arguments)
		if err != nil {
			return err
		}
		if err = json.Unmarshal(encoded, &arguments); err != nil {
			return err
		}
	}
	switch event.Type {
	case "turn":
		return encodeSSEEvent(writer, "turn", apicontract.AISSETurn{TurnID: event.TurnID})
	case "interaction_closed":
		return encodeSSEEvent(writer, event.Type, apicontract.AISSEInteractionClosed{ID: event.CallID, Status: event.Result})
	case "content":
		return encodeSSEEvent(writer, "content", apicontract.AISSEToken{Token: event.Token})
	case "thinking":
		return encodeSSEEvent(writer, "thinking", apicontract.AISSEThinking{
			Reasoning: event.Reasoning,
			RoundID:   event.RoundID,
		})
	case "reasoning":
		return encodeSSEEvent(writer, "reasoning", apicontract.AISSEToken{Token: event.Token})
	case "confirm":
		return encodeSSEEvent(writer, "confirm", apicontract.AISSEConfirm{
			Name:      event.Name,
			Arguments: arguments,
			ConfirmID: event.ConfirmID,
			Effects:   apicontract.AIToolEffects(event.Effects),
			Forced:    event.ForcedConfirm,
		})
	case agent.AgentEventPermission:
		return encodeSSEEvent(writer, agent.AgentEventPermission, apicontract.AIPermissionData{
			PermissionMode: event.PermissionMode,
		})
	case "tool_call":
		return encodeSSEEvent(writer, "tool_call", apicontract.AISSEToolCall{
			Name:      event.Name,
			CallID:    event.ToolCallID,
			RoundID:   event.RoundID,
			Arguments: arguments,
		})
	case "tool_result":
		return encodeSSEEvent(writer, "tool_result", apicontract.AISSEToolResult{
			Name:    event.Name,
			CallID:  event.ToolCallID,
			RoundID: event.RoundID,
			Result:  event.Result,
		})
	case "error":
		return encodeSSEEvent(writer, "error", apicontract.AISSEAgentError{Message: event.Error, SnapshotFailed: event.SnapshotFailed})
	case "interrupted":
		return encodeSSEEvent(writer, "interrupted", apicontract.AISSEMessage{Message: event.Error})
	case "usage":
		return encodeSSEEvent(writer, "usage", apicontract.AISSEUsage{
			PromptTokens:        event.PromptTokens,
			CompletionTokens:    event.CompletionTokens,
			LastPromptTokens:    event.LastPromptTokens,
			TokenBreakdown:      event.TokenBreakdown,
			CachedTokens:        event.CachedTokens,
			ContextLimit:        event.ContextLimit,
			CompactionThreshold: event.CompactionThreshold,
		})
	case "done":
		return encodeSSEEvent(writer, "done", apicontract.AISSETurn{TurnID: event.TurnID})
	case "retry":
		return encodeSSEEvent(writer, "retry", apicontract.AISSERetry{
			Attempt:    event.RetryAttempt,
			MaxRetries: event.RetryMax,
		})
	case "question":
		return encodeSSEEvent(writer, "question", apicontract.AISSEQuestion{
			QuestionID: event.QuestionID,
			RoundID:    event.RoundID,
			Arguments:  arguments,
		})
	case "browser_capability_call":
		return encodeSSEEvent(writer, "browser_capability_call", apicontract.AISSEBrowserCapabilityCall{
			CallID:       event.CallID,
			Name:         event.Name,
			CapabilityID: event.CapabilityID,
			Generation:   event.Generation,
			Arguments:    arguments,
		})
	case "snapshot":
		return encodeSSEEvent(writer, "snapshot", apicontract.AISSESnapshot{
			SnapshotID: event.SnapshotID,
			RoundID:    event.RoundID,
		})
	}
	return nil
}

func writeSSEEvent[Payload any](c *gin.Context, eventType string, data Payload) error {
	return encodeSSEEvent(c.Writer, eventType, data)
}

func encodeSSEEvent[Payload any](writer io.Writer, eventType string, data Payload) error {
	b, err := json.Marshal(data)
	if err != nil {
		return err
	}
	_, err = fmt.Fprintf(writer, "event:%s\ndata:%s\n\n", eventType, string(b))
	return err
}

func writeSSEError(c *gin.Context, message string) error {
	return writeSSEEvent(c, "error", apicontract.AISSEAgentError{Message: message})
}

func writeAgentSSE(c *gin.Context, event agent.AgentEvent) error {
	return flushAgentSSE(c, func() error { return writeSSE(c, event) })
}

func flushAgentSSE(c *gin.Context, write func() error) error {
	writer := http.ResponseWriter(c.Writer)
	if unwrapper, ok := writer.(interface{ Unwrap() http.ResponseWriter }); ok {
		// Gin 的 Flush 不返回底层错误，使用原始 writer 的 FlushError 识别断流。
		writer = unwrapper.Unwrap()
	}
	controller := http.NewResponseController(writer)
	if err := controller.SetWriteDeadline(time.Now().Add(agent.EventDeliveryTimeout)); err != nil &&
		!errors.Is(err, http.ErrNotSupported) {
		return err
	}
	defer controller.SetWriteDeadline(time.Time{})
	if err := write(); err != nil {
		return err
	}
	c.Writer.WriteHeaderNow()
	return controller.Flush()
}

var lsSkills = contractHandler(apicontract.AIListSkills, lsSkillsContract)

func lsSkillsContract(c *gin.Context, req apicontract.EmptyRequest) apicontract.Response[[]apicontract.AISkillInfo] {
	skills := util.DiscoverSkills(model.EnabledUserSkills())
	return apicontract.Success(aiSkillsContract(skills))
}

var lsUserSkills = contractHandler(apicontract.AIListUserSkills, lsUserSkillsContract)

var lsBuiltinSkills = contractHandler(apicontract.AIListBuiltinSkills, lsBuiltinSkillsContract)

func lsBuiltinSkillsContract(c *gin.Context, req apicontract.EmptyRequest) apicontract.Response[[]apicontract.AIBuiltinSkillInfo] {
	return apicontract.Success(aiBuiltinSkillsContract(util.DiscoverBuiltinSkills(model.DisabledBuiltinSkills())))
}

func lsUserSkillsContract(c *gin.Context, req apicontract.EmptyRequest) apicontract.Response[[]apicontract.AIUserSkillInfo] {
	return apicontract.Success(aiUserSkillsContract(util.DiscoverUserSkills(model.EnabledUserSkills())))
}

var getSkill = contractHandler(apicontract.AIGetSkill, getSkillContract)

func getSkillContract(c *gin.Context, req apicontract.AISkillNameRequest) apicontract.Response[apicontract.AISkillData] {
	if req.Source != "" {
		return apicontract.Failure[apicontract.AISkillData](-1, "official skill content requires a confirmed agent workflow")
	}

	content, err := util.ReadSkill(req.Name, model.EnabledUserSkills())
	if err != nil {
		return apicontract.Failure[apicontract.AISkillData](-1, err.Error())
	}

	return apicontract.Success(apicontract.AISkillData{Name: req.Name, Content: content})
}

var saveSkill = contractHandler(apicontract.AISaveSkill, saveSkillContract)

func saveSkillContract(c *gin.Context, req apicontract.AISkillSaveRequest) apicontract.Response[apicontract.Null] {
	if req.Source != "" {
		return apicontract.Failure[apicontract.Null](-1, "only workspace skills can be modified")
	}

	if err := util.SaveSkill(req.Name, req.Content); err != nil {
		return apicontract.Failure[apicontract.Null](-1, err.Error())
	}
	return apicontract.SuccessWithoutData[apicontract.Null]()
}

var removeSkill = contractHandler(apicontract.AIRemoveSkill, removeSkillContract)

func removeSkillContract(c *gin.Context, req apicontract.AISkillNameRequest) apicontract.Response[apicontract.Null] {
	if req.Source != "" {
		return apicontract.Failure[apicontract.Null](-1, "only workspace skills can be modified")
	}

	if err := util.RemoveSkill(req.Name); err != nil {
		return apicontract.Failure[apicontract.Null](-1, err.Error())
	}
	return apicontract.SuccessWithoutData[apicontract.Null]()
}

var renameSkill = contractHandler(apicontract.AIRenameSkill, renameSkillContract)

func renameSkillContract(c *gin.Context, req apicontract.AISkillRenameRequest) apicontract.Response[apicontract.Null] {
	if req.Source != "" {
		return apicontract.Failure[apicontract.Null](-1, "only workspace skills can be modified")
	}

	if err := util.RenameSkill(req.OldName, req.NewName); err != nil {
		return apicontract.Failure[apicontract.Null](-1, err.Error())
	}
	return apicontract.SuccessWithoutData[apicontract.Null]()
}
