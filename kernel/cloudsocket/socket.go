// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package cloudsocket

import (
	"encoding/json"
	"errors"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

const (
	Path     = "/apis/siyuan/dejavu/ws"
	Protocol = "siyuan-cloud-v1"
)

// Hello 只声明设备和内核实例，工作空间与授权信息由业务通道单独发送。
type Hello struct {
	Device, Kernel string
}

// Conn 在同一条已鉴权连接上传输独立的业务消息。只由读取循环分发，允许多个业务并发写入。
type Conn struct {
	*websocket.Conn
	write    sync.Mutex
	handlers map[string]func(json.RawMessage) bool
}

func New(ws *websocket.Conn) *Conn {
	return &Conn{Conn: ws, handlers: make(map[string]func(json.RawMessage) bool)}
}

// Handle 在启动读取循环前注册。各通道独立解码载荷，处理函数返回 false 时结束连接。
func Handle[T any](c *Conn, channel string, handle func(T) bool) {
	if channel == "" || c.handlers[channel] != nil {
		panic("invalid or duplicate cloud channel")
	}
	c.handlers[channel] = func(raw json.RawMessage) bool {
		var msg T
		return json.Unmarshal(raw, &msg) == nil && handle(msg)
	}
}

type message[T any] struct {
	Channel string `json:"channel"`
	Payload T      `json:"payload"`
}

func (c *Conn) Send(channel string, payload any) error {
	c.write.Lock()
	defer c.write.Unlock()
	_ = c.SetWriteDeadline(time.Now().Add(5 * time.Second))
	err := c.WriteJSON(message[any]{channel, payload})
	if err != nil {
		_ = c.Close()
	}
	return err
}

// Read 只在握手阶段读取指定通道，不能将其他通道的载荷解释成握手数据。
func (c *Conn) Read(channel string, target any) error {
	var msg message[json.RawMessage]
	if err := c.ReadJSON(&msg); err != nil {
		return err
	}
	if msg.Channel != channel {
		return errors.New("unexpected cloud channel")
	}
	return json.Unmarshal(msg.Payload, target)
}

func (c *Conn) Serve() {
	for {
		var msg message[json.RawMessage]
		if c.ReadJSON(&msg) != nil {
			return
		}
		// 已协商同一协议版本时忽略尚不支持的扩展，不能回退到其他通道。
		if handle := c.handlers[msg.Channel]; handle != nil && !handle(msg.Payload) {
			return
		}
	}
}
