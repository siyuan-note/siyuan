// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package mcp

import (
	"bytes"
	"context"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/modelcontextprotocol/go-sdk/auth"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

// 仅承载 /mcp 的协议字段，不接收目标地址、Cookie 或本机鉴权头。
type frame struct {
	DeviceRevoke     bool     `json:",omitempty"`
	Window           int      `json:",omitempty"`
	Grants           []string `json:",omitempty"`
	Kind             string
	ID, Grant, App   string      `json:",omitempty"`
	Until            int64       `json:",omitempty"`
	Workspace, Label string      `json:",omitempty"`
	Method           string      `json:",omitempty"`
	Header           http.Header `json:",omitempty"`
	Body             []byte      `json:",omitempty"`
	Status           int         `json:",omitempty"`
}

func protocolHeaders(src http.Header) http.Header {
	h := make(http.Header)
	for k, v := range src {
		lower := strings.ToLower(k)
		if lower == "accept" || lower == "content-type" || lower == "last-event-id" || lower == "allow" || strings.HasPrefix(lower, "mcp-") {
			h[http.CanonicalHeaderKey(k)] = v
		}
	}
	return h
}

func (s *cloudSocket) send(m frame) error {
	return s.Send("mcp", m)
}

type cloudWriter struct {
	window  chan struct{}
	id      string
	ctx     context.Context
	send    func(frame) error
	header  http.Header
	started bool
	err     error
}

func (w *cloudWriter) Header() http.Header { return w.header }
func (w *cloudWriter) WriteHeader(status int) {
	if w.started {
		return
	}
	w.started = true
	w.err = w.send(frame{Kind: "response", ID: w.id, Header: protocolHeaders(w.header), Status: status})
}
func (w *cloudWriter) Flush() { w.WriteHeader(200) }
func (w *cloudWriter) Write(data []byte) (int, error) {
	w.Flush()
	n := 0
	for n < len(data) {
		if w.err != nil {
			return n, w.err
		}
		if err := w.ctx.Err(); err != nil {
			return n, err
		}
		// 只等待当前请求的分块确认，不持有连接写锁。旧服务没有协商窗口时保持原协议。
		if w.window != nil {
			select {
			case w.window <- struct{}{}:
			case <-w.ctx.Done():
				return n, w.ctx.Err()
			}
		}
		end := min(n+48*1024, len(data))
		if err := w.send(frame{Kind: "chunk", ID: w.id, Body: data[n:end]}); err != nil {
			w.err = err
			return n, err
		}
		n = end
	}
	return n, nil
}

// 专用内存路由不监听端口。调用前已校验本机授权，协议会话按授权 ID 隔离。
// 保留管理员、只读、同步切换及加密笔记本操作租约，与本机 MCP 共用工具注册表。
var cloudEngine = sync.OnceValue(func() *gin.Engine {
	engine := gin.New()
	engine.Use(model.ControlConcurrency, func(c *gin.Context) {
		if info := auth.TokenInfoFromContext(c.Request.Context()); info == nil || info.UserID == "" || c.Request.Context().Err() != nil {
			c.AbortWithStatus(403)
			return
		}
		c.Set(model.RoleContextKey, model.RoleAdministrator)
		c.Next()
	}, model.CheckAdminRole)
	handler := serveHTTP(getHTTPHandler())
	engine.GET("/mcp", handler)
	// 允许只读时握手、枚举和结束会话。每次执行工具仍须通过 AcquireMCPToolWrite，
	// 不使用客户端或扩展提供的只读提示作为权限依据。
	check := func(c *gin.Context) {
		if util.ReadOnly && model.IsAdminRoleContext(c) {
			c.Next()
			return
		}
		model.CheckReadonly(c)
	}
	engine.POST("/mcp", check, handler)
	engine.DELETE("/mcp", check, handler)
	return engine
})

func serveCloudCall(ctx context.Context, socket *cloudSocket, m frame, window chan struct{}) {
	w := &cloudWriter{window: window, ctx: ctx, id: m.ID, header: make(http.Header), send: socket.send}
	defer func() {
		kind := "end"
		if recover() != nil || w.err != nil || ctx.Err() != nil {
			kind = "abort"
		}
		_ = socket.send(frame{Kind: kind, ID: m.ID})
	}()
	if m.Method != "GET" && m.Method != "POST" && m.Method != "DELETE" {
		w.WriteHeader(405)
		return
	}
	req, err := http.NewRequestWithContext(ctx, m.Method, "https://localhost/mcp", bytes.NewReader(m.Body))
	if err != nil {
		w.WriteHeader(400)
		return
	}
	req.Header = protocolHeaders(m.Header)
	req.Header.Set("Authorization", "Bearer "+m.Grant)
	verify := func(ctx context.Context, value string, r *http.Request) (*auth.TokenInfo, error) {
		if value != m.Grant || value == "" || ctx.Err() != nil {
			return nil, auth.ErrInvalidToken
		}
		r.Header.Del("Authorization")
		return &auth.TokenInfo{UserID: "cloud:" + value, Scopes: []string{"mcp"}, Expiration: time.Now().Add(90 * time.Second)}, nil
	}
	auth.RequireBearerToken(verify, nil)(cloudEngine()).ServeHTTP(w, req)
}
