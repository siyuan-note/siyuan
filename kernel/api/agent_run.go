// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	"bytes"
	"context"
	"errors"
	"net/http"
	"sync"
	"sync/atomic"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/agent"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

const (
	maxBackgroundRuns    = 32
	maxAgentReplayBytes  = 8 << 20
	maxAgentReplayFrames = 65536
)

// 每个连接单独读取同一个有界事件窗口。网络写入和慢客户端不能阻塞模型、工具或其他订阅者。
type agentFrame struct {
	data      []byte
	ownerOnly bool
}

type agentRun struct {
	operationID    string
	cancel         context.CancelCauseFunc
	authorized     func() bool
	finished       chan struct{}
	ownerConnected atomic.Bool
	stopping       atomic.Bool

	mu      sync.Mutex
	frames  []agentFrame
	turn    agentFrame
	pending int
	first   int
	size    int
	changed chan struct{}
	closed  bool
}

func newAgentRun(id string, cancel context.CancelCauseFunc, authorized func() bool) *agentRun {
	run := &agentRun{pending: -1, operationID: id, cancel: cancel, authorized: authorized, finished: make(chan struct{})}
	run.ownerConnected.Store(true)
	return run
}

func (run *agentRun) publish(kind string, frame agentFrame, terminal bool) error {
	run.mu.Lock()
	defer run.mu.Unlock()
	if run.closed {
		return nil
	}
	// 即使最早的 turn 帧已被淘汰，重连时仍需补发它，提前为它留出空间。
	limit := maxAgentReplayBytes - len(run.turn.data)
	if len(frame.data) > limit {
		switch {
		case terminal:
			// 超长错误正文不影响终止通知，完整结果从会话读取。
			var fallback bytes.Buffer
			if err := encodeSSEEvent(&fallback, "error", apicontract.AISSEAgentError{Message: model.Conf.Language(28)}); err != nil {
				return err
			}
			frame = agentFrame{data: fallback.Bytes()}
		case kind == "confirm" || kind == "question" || kind == "browser_capability_call" || kind == "turn":
			// 不裁剪确认参数，也不能静默丢弃正在等待客户端响应的调用。
			return errors.New("agent interaction exceeds replay limit")
		default:
			return nil
		}
	}
	switch kind {
	case "turn":
		run.turn = frame
	case "confirm", "question":
		// 同轮工具串行执行，一次只会等待一张交互卡片。
		run.pending = run.first + len(run.frames)
	case "interaction_closed":
		// 尚未收到卡片的客户端无需再弹出已处理的请求。已显示的卡片由关闭事件更新。
		if run.pending >= run.first && run.pending-run.first < len(run.frames) {
			pending := &run.frames[run.pending-run.first]
			run.size -= len(pending.data)
			pending.data = nil
		}
		run.pending = -1
	}
	for len(run.frames) > 0 && (run.size+len(frame.data) > limit || len(run.frames) >= maxAgentReplayFrames-1) {
		if run.first == run.pending && !terminal {
			return nil
		}
		run.size -= len(run.frames[0].data)
		run.frames[0] = agentFrame{}
		run.frames = run.frames[1:]
		run.first++
	}
	run.frames = append(run.frames, frame)
	run.size += len(frame.data)
	run.closed = terminal
	if run.changed != nil {
		close(run.changed)
		run.changed = nil
	}
	return nil
}

func (run *agentRun) read(index int) (agentFrame, int, <-chan struct{}, bool) {
	run.mu.Lock()
	defer run.mu.Unlock()
	if index == 0 && run.first > 0 && run.turn.data != nil {
		return run.turn, run.first, nil, false
	}
	index = max(index, run.first)
	if index-run.first < len(run.frames) {
		return run.frames[index-run.first], index + 1, nil, false
	}
	if run.changed == nil && !run.closed {
		run.changed = make(chan struct{})
	}
	return agentFrame{}, index, run.changed, run.closed
}

func (run *agentRun) subscribe(c *gin.Context, owner bool) apicontract.Response[apicontract.Null] {
	return apicontract.StreamSSE[apicontract.Null](func(_ http.ResponseWriter, r *http.Request) {
		subscriberAuthorized := agentRunAuthorization(c)
		if owner {
			defer run.ownerConnected.Store(false)
		}
		c.Header("Content-Type", "text/event-stream")
		c.Header("X-SiYuan-Agent-Operation", "1")
		c.Header("Cache-Control", "no-cache")
		c.Header("X-Accel-Buffering", "no")
		// 首个事件之前也要能识别已受理的任务，等待用户操作期间保持代理连接活跃。
		heartbeat := time.NewTicker(15 * time.Second)
		defer heartbeat.Stop()
		write := func(data []byte) error {
			return flushAgentSSE(c, func() error { _, err := c.Writer.Write(data); return err })
		}
		keepAlive := func() bool {
			return subscriberAuthorized() && run.authorized() && write([]byte(": keepalive\n\n")) == nil
		}
		if write([]byte(": connected\n\n")) != nil {
			return
		}
		for cursor := 0; r.Context().Err() == nil; {
			select {
			case <-heartbeat.C:
				if !keepAlive() {
					return
				}
			default:
			}
			frame, next, changed, closed := run.read(cursor)
			if closed {
				return
			}
			if changed != nil {
				select {
				case <-changed:
				case <-r.Context().Done():
					return
				case <-heartbeat.C:
					if !keepAlive() {
						return
					}
				}
				continue
			}
			cursor = next
			if len(frame.data) == 0 || (frame.ownerOnly && !owner) {
				continue
			}
			if write(frame.data) != nil {
				return
			}
		}
	})
}

var agentWatchRun = contractHandler(apicontract.AIAgentWatchRun, agentWatchRunContract)

// 移动网络切换时，停止请求可能先于发起请求到达。仅短暂保留这些取消记录，按会话和操作共同匹配。
var pendingAgentStops = map[apicontract.AIAgentRunRequest]time.Time{} // sessionsMu

func agentStopPendingLocked(sessionID, operationID string) bool {
	expires := pendingAgentStops[apicontract.AIAgentRunRequest{SessionID: sessionID, OperationID: operationID}]
	return time.Now().Before(expires)
}

var agentStopRun = contractHandler(apicontract.AIAgentStopRun, agentStopRunContract)

func agentWatchRunContract(c *gin.Context, req apicontract.AIAgentRunRequest) apicontract.Response[apicontract.Null] {
	sessionsMu.Lock()
	running := runningSessions[req.SessionID]
	sessionsMu.Unlock()
	if running == nil || running.run == nil || running.run.operationID != req.OperationID || !running.run.authorized() {
		return apicontract.AIAgentWatchRun.WithHTTPStatus(apicontract.Failure[apicontract.Null](-1, "agent operation unavailable"), http.StatusConflict)
	}
	return running.run.subscribe(c, false)
}

func agentStopRunContract(_ *gin.Context, req apicontract.AIAgentRunRequest) apicontract.Response[apicontract.Null] {
	if req.SessionID == "" || len(req.SessionID) > 96 || req.OperationID == "" || len(req.OperationID) > 96 {
		return apicontract.Failure[apicontract.Null](-1, "invalid agent operation")
	}
	sessionsMu.Lock()
	running := runningSessions[req.SessionID]
	if running == nil {
		now := time.Now()
		for key, expiry := range pendingAgentStops {
			if !now.Before(expiry) {
				delete(pendingAgentStops, key)
			}
		}
		if len(pendingAgentStops) >= 256 && !agentStopPendingLocked(req.SessionID, req.OperationID) {
			sessionsMu.Unlock()
			return apicontract.Failure[apicontract.Null](-1, "too many pending stop requests")
		}
		pendingAgentStops[req] = now.Add(2 * time.Minute)
	}
	sessionsMu.Unlock()
	if running != nil {
		if running.run == nil || running.run.operationID != req.OperationID || !running.run.authorized() {
			return apicontract.AIAgentStopRun.WithHTTPStatus(apicontract.Failure[apicontract.Null](-1, "agent operation changed"), http.StatusConflict)
		}
		running.stop(context.Canceled)
	}
	return apicontract.SuccessWithoutData[apicontract.Null]()
}

// 先封住下一轮计费，再用当前轮次的原键取消。取消过程不依赖点击停止的连接。
func (running *runningSession) stop(cause error) {
	if !running.run.stopping.CompareAndSwap(false, true) {
		return
	}
	sessionsMu.Lock()
	op := running.builtin
	key := ""
	if op != nil && !running.terminal {
		op.stopped = true
		key = op.currentKey
	}
	sessionsMu.Unlock()
	if key == "" || !op.initial.Session.Current() {
		running.run.cancel(cause)
		return
	}
	// 与内置 AI 原停止流程一致，先通知云端，再断开本地生成连接。等待期间不能启动工具或下一轮。
	go func() {
		defer running.run.cancel(cause)
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		_, _ = op.initial.Session.Cancel(ctx, apicontract.AIBuiltinLookupRequest{RequestKey: key})
	}()
}

func (running *runningSession) serveRun(ctx context.Context, sessionID string, events <-chan agent.AgentEvent, release func(), timeout int) {
	run := running.run
	defer close(run.finished)
	defer run.cancel(nil)
	defer release()
	defer run.ownerConnected.Store(false)
	deadlineTimer, deadline := newAgentSessionDeadline(timeout)
	if deadlineTimer != nil {
		defer deadlineTimer.Stop()
	}
	monitor := time.NewTicker(500 * time.Millisecond)
	defer monitor.Stop()
	var terminal agent.AgentEvent
	for {
		select {
		case event, ok := <-events:
			if !ok {
				if terminal.Type == "" {
					terminal = agent.AgentEvent{Type: "interrupted", Error: model.Conf.Language(468)}
				}
				if running.turnID != "" {
					failure := ""
					if terminal.SnapshotFailed {
						failure = "snapshot"
					} else if terminal.Type != "done" {
						failure = terminal.Type
						if errors.Is(context.Cause(ctx), agent.ErrSessionTimeout) {
							failure = "timeout"
						}
					}
					if err := agent.CommitBackgroundTurn(sessionID, run.operationID, running.turnID, failure); err != nil {
						logging.LogErrorf("commit agent turn failed: %s", err)
						terminal = agent.AgentEvent{Type: "error", Error: model.Conf.Language(28)}
					} else {
						running.committed = true
					}
				}
				// 完成通知发出前释放互斥，确保接收者能立即读取最终会话并发送下一条消息。
				finishRunningSession(sessionID, running)
				run.emit(terminal, true)
				return
			}
			recordRunningEvent(sessionID, running, event)
			if event.Type == "turn" {
				broadcastAgentSessionChanged(running.app, sessionID, "streamStart")
			}
			switch event.Type {
			case "done", "error", "interrupted":
				terminal = event
			default:
				if err := run.emit(event, false); err != nil {
					running.stop(err)
				}
			}
		case <-deadline:
			running.stop(agent.ErrSessionTimeout)
			deadline = nil
		case <-monitor.C:
			if !run.authorized() {
				running.stop(errors.New("agent authorization expired"))
			}
		}
	}
}

func (run *agentRun) emit(event agent.AgentEvent, terminal bool) error {
	var frame bytes.Buffer
	if err := encodeAgentEvent(&frame, event); err != nil {
		return err
	}
	return run.publish(event.Type, agentFrame{data: frame.Bytes(), ownerOnly: event.Type == "browser_capability_call"}, terminal)
}

func (run *agentRun) notifyBuiltin(data apicontract.AISSEBuiltinRequest) error {
	var frame bytes.Buffer
	if err := encodeSSEEvent(&frame, "builtin_request", data); err != nil {
		return err
	}
	return run.publish("builtin_request", agentFrame{data: frame.Bytes(), ownerOnly: true}, false)
}

var agentExiting bool // 由 sessionsMu 保护

func init() {
	model.OnAgentShutdown = func(ctx context.Context) (func(), error) {
		sessionsMu.Lock()
		agentExiting = true
		var active []*runningSession
		for _, running := range runningSessions {
			if running.run != nil {
				active = append(active, running)
			}
		}
		sessionsMu.Unlock()
		resume := func() { sessionsMu.Lock(); agentExiting = false; sessionsMu.Unlock() }
		for _, running := range active {
			running.stop(context.Canceled)
		}
		for _, running := range active {
			select {
			case <-running.run.finished:
			case <-ctx.Done():
				return resume, ctx.Err()
			}
		}
		return resume, nil
	}
}

// HTTP 请求结束后只保留认证快照，不能持有 Gin 回收后复用的上下文。
func agentRunAuthorization(c *gin.Context) func() bool {
	workspace := util.WorkspaceDir
	epoch := model.AccessAuthCodeEpoch()
	var auth *util.WorkspaceSession
	if _, ok := c.Get("session"); ok {
		snapshot := *util.GetWorkspaceSession(util.GetSession(c))
		if model.IsWorkspaceSessionAuthenticated(&snapshot) {
			auth = &snapshot
		}
	}
	var token string
	if api := model.Conf.Api.Load(); api != nil && (c.GetHeader("Authorization") != "" || c.Query("token") != "") {
		token = api.Token
	}
	return func() bool {
		if token != "" {
			if api := model.Conf.Api.Load(); api == nil || !util.AuthCodeEquals(api.Token, token) {
				return false
			}
		}
		return workspace == util.WorkspaceDir && !util.IsExiting.Load() && !util.ReadOnly &&
			!util.IsDisabledFeature("ai") && epoch == model.AccessAuthCodeEpoch() &&
			(auth == nil || model.IsWorkspaceSessionAuthenticated(auth))
	}
}
