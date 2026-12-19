// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package mcp

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/88250/gulu"
	"github.com/gorilla/websocket"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/cloudsocket"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

const cloudPath = "/apis/siyuan/mcp"

var cloud cloudManager
var errUnavailable = errors.New("cloud MCP unavailable")

type cloudAccount struct {
	origin, uid, token, device, binding string
	subscriber                          bool
}

func currentAccount() cloudAccount {
	origin, uid, token, sub := model.CloudMCPAccount()
	if model.Conf == nil || model.Conf.System.Load() == nil {
		return cloudAccount{}
	}
	device := model.Conf.System.Load().ID
	sum := sha256.Sum256([]byte(strings.Join([]string{origin, uid, device, util.WorkspaceDir}, "\x00")))
	return cloudAccount{origin, uid, token, device, base64.RawURLEncoding.EncodeToString(sum[:]), sub}
}

type cloudState struct {
	Binding, Workspace string
	Grants, History    []apicontract.CloudMCPEntry
}
type cloudManager struct {
	dialer  *websocket.Dialer
	once    sync.Once
	mu      sync.Mutex
	account func() cloudAccount
	path    string
	state   cloudState
	status  string
	conn    *cloudSocket
	wake    chan struct{}
	pending map[string]frame
	calls   map[string]activeCall
}
type activeCall struct {
	grant  string
	cancel context.CancelFunc
}
type cloudSocket struct {
	*cloudsocket.Conn
	account cloudAccount
}

func supported() bool {
	return (util.Container == util.ContainerStd || util.Container == util.ContainerDocker) && !util.IsDisabledFeature("ai")
}
func StartCloud() {
	if !supported() {
		return
	}
	cloud.once.Do(func() {
		cloud.path = filepath.Join(util.ConfDir, "cloud-mcp.json")
		cloud.account = currentAccount
		cloud.dialer = websocket.DefaultDialer
		cloud.wake = make(chan struct{}, 1)
		cloud.pending = map[string]frame{}
		cloud.calls = map[string]activeCall{}
		raw, err := os.ReadFile(cloud.path)
		if err == nil {
			var state cloudState
			if json.Unmarshal(raw, &state) == nil {
				cloud.state = state
			} else {
				cloud.status = "error"
			}
		} else if !errors.Is(err, os.ErrNotExist) {
			cloud.status = "error"
		}
		go cloud.run()
	})
}
func CloudStatus() apicontract.CloudMCPStatus {
	if !supported() {
		return apicontract.CloudMCPStatus{State: "disabled", Grants: []apicontract.CloudMCPEntry{}, Pending: []apicontract.CloudMCPEntry{}, History: []apicontract.CloudMCPEntry{}}
	}
	StartCloud()
	return cloud.snapshot()
}
func (c *cloudManager) snapshot() apicontract.CloudMCPStatus {
	c.mu.Lock()
	defer c.mu.Unlock()
	a := c.account()
	s := apicontract.CloudMCPStatus{Supported: true, Endpoint: a.origin + cloudPath, State: c.status, Enabled: c.state.Workspace != "", Pending: []apicontract.CloudMCPEntry{}, Grants: []apicontract.CloudMCPEntry{}, History: []apicontract.CloudMCPEntry{}}
	switch {
	case c.status == "error":
		return s
	case a.token == "":
		s.State = "login"
	case !a.subscriber:
		s.State = "subscription"
	case !s.Enabled:
		s.State = "disabled"
	case s.State == "":
		s.State = "connecting"
	}
	if c.state.Binding != a.binding {
		return s
	}
	s.History = append(s.History, c.state.History...)
	for _, g := range c.state.Grants {
		if g.Time > time.Now().UnixMilli() {
			s.Grants = append(s.Grants, g)
		}
	}
	for id, p := range c.pending {
		if p.Until <= time.Now().Unix() {
			delete(c.pending, id)
			continue
		}
		s.Pending = append(s.Pending, apicontract.CloudMCPEntry{ID: id, App: p.App, Time: p.Until * 1000})
	}
	slices.SortFunc(s.Pending, func(a, b apicontract.CloudMCPEntry) int { return strings.Compare(a.ID, b.ID) })
	return s
}
func (c *cloudManager) save(next cloudState) error {
	b, err := json.Marshal(next)
	if err != nil {
		return err
	}
	if err = gulu.File.WriteFileSafer(c.path, b, 0600); err != nil {
		return err
	}
	c.state = next
	return nil
}

// 仅给一个已就绪的主窗口发送待确认请求 ID，其他窗口只刷新设置列表。
// 前端仍通过管理员接口读取请求详情和提交决定。
func notifyCloudMCP(id string) {
	event := util.NewResult()
	event.Cmd = "cloudMCPChanged"
	changed := event.Bytes()
	for _, session := range util.SessionsByType("main") {
		if !util.RevalidatePushChannel(session) {
			continue
		}
		if id != "" && util.IsSessionReady(session) {
			event.Data = id
			if session.Write(event.Bytes()) == nil {
				id = ""
			}
			continue
		}
		_ = session.Write(changed)
	}
}

func (c *cloudManager) disconnect() {
	if c.conn != nil {
		_ = c.conn.Close()
		c.conn = nil
	}
	if len(c.pending) != 0 {
		clear(c.pending)
		notifyCloudMCP("")
	}
	for id, call := range c.calls {
		call.cancel()
		delete(c.calls, id)
	}
}
func UpdateCloud(req apicontract.CloudMCPRequest) error {
	if !supported() {
		return errUnavailable
	}
	StartCloud()
	return cloud.update(req)
}
func (c *cloudManager) update(req apicontract.CloudMCPRequest) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	a := c.account()
	switch req.Action {
	case "disable":
		old := c.state
		if err := c.save(cloudState{}); err != nil {
			return err
		}
		if c.conn != nil {
			for _, g := range old.Grants {
				_ = c.conn.send(frame{Kind: "revoke", Grant: g.ID})
			}
		}
		c.disconnect()
		c.status = "disabled"
		return nil
	case "enable":
		if c.state.Workspace != "" || !a.subscriber || a.uid == "" || a.token == "" || a.device == "" {
			return errUnavailable
		}
		var key [32]byte
		rand.Read(key[:])
		if err := c.save(cloudState{Workspace: base64.RawURLEncoding.EncodeToString(key[:]), Binding: a.binding}); err != nil {
			return err
		}
		c.status = "connecting"
		select {
		case c.wake <- struct{}{}:
		default:
		}
		return nil
	case "revoke":
		if err := c.remove(req.ID); err != nil {
			return err
		}
		if c.conn != nil {
			_ = c.conn.send(frame{Kind: "revoke", Grant: req.ID})
		}
		return nil
	case "accept", "deny":
		p, ok := c.pending[req.ID]
		if !ok || p.Until <= time.Now().Unix() || c.conn == nil || c.conn.account != a || !a.subscriber {
			return errUnavailable
		}
		if req.Action == "accept" {
			next := c.state
			next.Grants = slices.DeleteFunc(slices.Clone(next.Grants), func(g apicontract.CloudMCPEntry) bool { return g.Time <= time.Now().UnixMilli() })
			if len(next.Grants) >= 128 {
				return errUnavailable
			}
			next.Grants = append(next.Grants, apicontract.CloudMCPEntry{ID: p.Grant, App: p.App, Time: (p.Until + 60) * 1000})
			if err := c.save(next); err != nil {
				return err
			}
		}
		delete(c.pending, req.ID)
		notifyCloudMCP("")
		return c.conn.send(frame{Kind: req.Action, Grant: p.Grant, ID: req.ID})
	}
	return errUnavailable
}
func (c *cloudManager) remove(id string) error {
	next := c.state
	next.Grants = slices.DeleteFunc(slices.Clone(next.Grants), func(g apicontract.CloudMCPEntry) bool { return g.ID == id })
	if len(next.Grants) == len(c.state.Grants) {
		return errUnavailable
	}
	if err := c.save(next); err != nil {
		return err
	}
	for _, call := range c.calls {
		if call.grant == id {
			call.cancel()
		}
	}
	return nil
}

func (c *cloudManager) run() {
	delay := time.Second
	for {
		c.mu.Lock()
		id := c.state.Workspace
		if id == "" {
			c.mu.Unlock()
			<-c.wake
			continue
		}
		a := c.account()
		if a.uid != "" && a.binding != c.state.Binding {
			c.status = "conflict"
		}
		active := c.status != "conflict" && c.state.Binding == a.binding && a.subscriber && a.token != "" && util.IsBooted()
		c.mu.Unlock()
		if active {
			start := time.Now()
			status := c.connect(a, id)
			c.mu.Lock()
			c.disconnect()
			if c.state.Workspace == id {
				c.status = status
			}
			c.mu.Unlock()
			if time.Since(start) > time.Minute {
				delay = time.Second
			} else {
				delay = min(delay*2, time.Minute)
			}
		} else {
			delay = 3 * time.Second
		}
		select {
		case <-time.After(delay):
		case <-c.wake:
			delay = time.Second
		}
	}
}
func (c *cloudManager) connect(a cloudAccount, id string) string {
	ctx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
	defer cancel()
	dialer := *c.dialer
	dialer.Subprotocols = []string{cloudsocket.Protocol}
	ws, resp, err := dialer.DialContext(ctx, "wss"+strings.TrimPrefix(a.origin, "https")+cloudsocket.Path, http.Header{"Authorization": {"Bearer " + a.token}})
	if err != nil {
		if resp != nil {
			_ = resp.Body.Close()
			switch resp.StatusCode {
			case 401:
				return "login"
			case 403:
				return "subscription"
			}
		}
		return "offline"
	}
	defer ws.Close()
	// 老服务可能接受 WebSocket 升级但不会确认子协议，不能把 MCP 信息发给旧的同步广播处理器。
	if ws.Subprotocol() != cloudsocket.Protocol {
		return "offline"
	}
	socket := &cloudSocket{Conn: cloudsocket.New(ws), account: a}
	if socket.Send("session", cloudsocket.Hello{Device: a.device, Kernel: model.KernelID}) != nil {
		return "offline"
	}
	channel := model.RegisterCloudSync(socket.Conn, a.uid, a.origin)
	defer channel.Detach()
	c.mu.Lock()
	if c.account() != a || c.state.Workspace != id {
		c.mu.Unlock()
		return "offline"
	}
	var grants []string
	for _, g := range c.state.Grants {
		grants = append(grants, g.ID)
	}
	c.conn = socket
	c.mu.Unlock()
	ws.SetReadLimit(6 << 20)
	label := model.Conf.System.Load().Name + " / " + filepath.Base(util.WorkspaceDir) + " (" + id[:min(6, len(id))] + ")"
	if socket.send(frame{Kind: "hello", Grants: grants, Workspace: id, Label: label}) != nil {
		return "offline"
	}
	done := make(chan struct{})
	ready := make(chan struct{})
	stopped := make(chan struct{})
	defer func() { close(done); <-stopped }()
	go func() {
		defer close(stopped)
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-done:
				return
			case <-ticker.C:
				if c.account() != a {
					_ = ws.Close()
					return
				}
				select {
				case <-ready:
					channel.Refresh()
				default:
				}
			}
		}
	}()
	_ = ws.SetReadDeadline(time.Now().Add(75 * time.Second))
	ping := ws.PingHandler()
	ws.SetPingHandler(func(data string) error { _ = ws.SetReadDeadline(time.Now().Add(75 * time.Second)); return ping(data) })
	status := "offline"
	cloudsocket.Handle(socket.Conn, "mcp", func(m frame) bool {
		if m.Kind == "conflict" {
			c.mu.Lock()
			if c.conn == socket {
				next := c.state
				next.Grants = nil
				next.Binding = ""
				_ = c.save(next)
			}
			c.mu.Unlock()
			status = "conflict"
			return false
		}
		if !c.receive(socket, m) {
			return false
		}
		if m.Kind == "ready" {
			select {
			case <-ready:
				return false
			default:
			}
			channel.Refresh()
			close(ready)
		}
		return true
	})
	socket.Serve()
	return status
}

func (c *cloudManager) receive(socket *cloudSocket, m frame) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.conn != socket || socket.account != c.account() {
		return false
	}
	switch m.Kind {
	case "ready":
		c.status = "online"
	case "prompt":
		for id, p := range c.pending {
			if p.Until <= time.Now().Unix() {
				delete(c.pending, id)
			}
		}
		if len(c.pending) >= 16 || len(m.Grant) != 43 || m.ID == "" || m.App == "" {
			return false
		}
		if _, exists := c.pending[m.ID]; !exists {
			c.pending[m.ID] = m
			notifyCloudMCP(m.ID)
		}
	case "active":
		// 仅延长本机已确认的授权。未兑换的授权码最多保留到确认窗口结束后一分钟。
		now := time.Now()
		if m.Until <= now.Unix() || m.Until > now.Add(31*24*time.Hour).Unix() {
			return false
		}
		for i, g := range c.state.Grants {
			if g.ID != m.Grant || g.Time <= now.UnixMilli() {
				continue
			}
			if g.Time == m.Until*1000 {
				return true
			}
			next := c.state
			next.Grants = slices.Clone(next.Grants)
			next.Grants[i].Time = m.Until * 1000
			return c.save(next) == nil
		}
		return socket.send(frame{Kind: "revoke", Grant: m.Grant}) == nil
	case "revoke":
		_ = c.remove(m.Grant)
	case "cancel":
		if call, ok := c.calls[m.ID]; ok {
			call.cancel()
		}
	case "call":
		if len(c.calls) >= 8 || m.ID == "" || c.calls[m.ID].cancel != nil {
			return false
		}
		for _, g := range c.state.Grants {
			if g.ID != m.Grant || g.Time <= time.Now().UnixMilli() {
				continue
			}
			ctx, cancel := context.WithTimeout(context.Background(), 85*time.Second)
			c.calls[m.ID] = activeCall{m.Grant, cancel}
			if m.Method != "GET" && m.Method != "POST" && m.Method != "DELETE" {
				cancel()
				return false
			}
			entry := apicontract.CloudMCPEntry{App: g.App, Method: m.Method, Time: time.Now().UnixMilli()}
			next := c.state
			next.History = append([]apicontract.CloudMCPEntry{entry}, next.History[:min(len(next.History), 49)]...)
			if err := c.save(next); err != nil {
				cancel()
				return false
			}
			go func() {
				defer func() {
					cancel()
					c.mu.Lock()
					if c.conn == socket {
						delete(c.calls, m.ID)
					}
					c.mu.Unlock()
				}()
				serveCloudCall(ctx, socket, m)
			}()
			return true
		}
		_ = socket.send(frame{Kind: "revoke", Grant: m.Grant})
		_ = socket.send(frame{Kind: "abort", ID: m.ID})
	}
	return true
}
