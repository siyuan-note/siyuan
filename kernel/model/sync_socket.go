// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"context"
	"net/http"
	"runtime"
	"sync"
	"time"

	"github.com/gorilla/websocket"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/cloudsocket"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/util"
)

type syncCommand struct {
	Kind   string
	Sync   *CloudSyncInfo `json:",omitempty"`
	Synced int64          `json:",omitempty"`
}

type syncNotification struct {
	Data CloudSyncEvent `json:"data"`
}

// RegisterCloudSync 只处理同步感知通道，保留旧版同步通知的数据格式。
func RegisterCloudSync(conn *cloudsocket.Conn, uid, origin string) *CloudSyncChannel {
	channel := &CloudSyncChannel{UID: uid, Origin: origin, Send: func(kind string, info *CloudSyncInfo, synced int64) error {
		return conn.Send("sync", syncCommand{Kind: kind, Sync: info, Synced: synced})
	}}
	cloudsocket.Handle(conn, "sync", func(msg syncNotification) bool {
		channel.Receive(&msg.Data)
		return true
	})
	return channel
}

type CloudSyncInfo struct {
	Repo, Hostname, OS, Ver string
}

type CloudSyncEvent struct {
	Cmd     string          `json:"cmd"`
	Kernels []*OnlineKernel `json:"kernels"`
}

var (
	webSocketConnLock  sync.Mutex
	webSocketConn      *websocket.Conn
	sharedSync         *CloudSyncChannel
	syncSocketRevision uint64
	syncDialCancel     context.CancelFunc
)

// CloudSyncChannel 仅在云端完成登录、订阅和设备校验后接管同步感知。写入和 MCP 帧共用一把写锁。
type CloudSyncChannel struct {
	UID, Origin string
	Send        func(kind string, info *CloudSyncInfo, synced int64) error
	joined      *CloudSyncInfo
}

func syncIdentity() (string, *CloudSyncInfo) {
	cfg := Conf.LoadSync()
	if cfg == nil || !cfg.Enabled || !cfg.Perception || cfg.Provider != conf.ProviderSiYuan || util.Container == util.ContainerDocker || !IsSubscriber() {
		return "", nil
	}
	user := Conf.GetUser()
	if user == nil {
		return "", nil
	}
	return user.UserId, &CloudSyncInfo{Repo: cfg.CloudName, Hostname: util.GetDeviceName(), OS: runtime.GOOS, Ver: util.Ver}
}

func (ch *CloudSyncChannel) subscribe(info *CloudSyncInfo) {
	if info == nil && ch.joined == nil || info != nil && ch.joined != nil && *info == *ch.joined {
		return
	}
	if ch.Send("sync", info, 0) == nil {
		ch.joined = info
		onlineKernelsLock.Lock()
		onlineKernels = nil
		onlineKernelsLock.Unlock()
	}
}

// Refresh 在启用、关闭感知或切换仓库时只改变订阅，不重连或关闭 MCP。
func (ch *CloudSyncChannel) Refresh() {
	uid, info := syncIdentity()
	webSocketConnLock.Lock()
	defer webSocketConnLock.Unlock()
	if util.IsExiting.Load() {
		return
	}
	if sharedSync != ch {
		sharedSync = ch
		closeLegacySyncLocked()
	}
	if ch.UID != uid || ch.Origin != util.GetCloudServer() {
		info = nil
	}
	ch.subscribe(info)
}

// Detach 仅在感知仍启用时恢复旧连接。旧服务不支持新协议或 MCP 鉴权失败时，原有连接始终保留。
func (ch *CloudSyncChannel) Detach() {
	webSocketConnLock.Lock()
	if sharedSync != ch {
		webSocketConnLock.Unlock()
		return
	}
	sharedSync = nil
	restore := !util.IsExiting.Load()
	webSocketConnLock.Unlock()
	if restore {
		if _, info := syncIdentity(); info != nil {
			go connectSyncWebSocket()
		}
	}
}

func (ch *CloudSyncChannel) Receive(event *CloudSyncEvent) {
	webSocketConnLock.Lock()
	active := sharedSync == ch && ch.joined != nil
	webSocketConnLock.Unlock()
	if active {
		handleSyncEvent(event)
	}
}

var syncNotices = make(chan struct{}, 1)
var startSyncNotices sync.Once

func handleSyncEvent(event *CloudSyncEvent) {
	switch event.Cmd {
	case "synced":
		// 下载和合并不占用长连接的读取循环。合并期间收到的多条通知只需再检查一次最新同步点。
		startSyncNotices.Do(func() {
			go func() {
				for range syncNotices {
					syncDataFromCloud()
				}
			}()
		})
		select {
		case syncNotices <- struct{}{}:
		default:
		}
	case "kernels":
		onlineKernelsLock.Lock()
		onlineKernels = event.Kernels
		onlineKernelsLock.Unlock()
	}
}

func notifySyncPublished(synced int64, reconnect bool) {
	webSocketConnLock.Lock()
	defer webSocketConnLock.Unlock()
	var err error
	if sharedSync != nil {
		if sharedSync.joined != nil {
			err = sharedSync.Send("synced", nil, synced)
		}
	} else if webSocketConn != nil {
		if !reconnect {
			// 退出只使用现有连接，限制写入等待。
			_ = webSocketConn.SetWriteDeadline(time.Now().Add(3 * time.Second))
			defer webSocketConn.SetWriteDeadline(time.Time{})
		}
		err = webSocketConn.WriteJSON(map[string]any{"cmd": "synced", "synced": synced})
	}
	if err != nil {
		logging.LogErrorf("write websocket message failed: %v", err)
	}
}

func closeLegacySyncLocked() {
	syncSocketRevision++
	if syncDialCancel != nil {
		syncDialCancel()
		syncDialCancel = nil
	}
	if webSocketConn != nil {
		_ = webSocketConn.Close()
		webSocketConn = nil
	}
}

func closeSyncWebSocket() {
	webSocketConnLock.Lock()
	defer webSocketConnLock.Unlock()
	closeLegacySyncLocked()
	if sharedSync != nil {
		sharedSync.subscribe(nil)
	}
}

func connectSyncWebSocket() {
	trySyncWebSocket(0)
}

func trySyncWebSocket(retry uint64) bool {
	defer logging.Recover()
	uid, info := syncIdentity()
	if info == nil || util.IsExiting.Load() {
		return true
	}
	webSocketConnLock.Lock()
	if retry != 0 && retry != syncSocketRevision {
		webSocketConnLock.Unlock()
		return true
	}
	if sharedSync != nil {
		defer webSocketConnLock.Unlock()
		if sharedSync.UID == uid && sharedSync.Origin == util.GetCloudServer() {
			sharedSync.subscribe(info)
		}
		return true
	}
	if webSocketConn != nil || syncDialCancel != nil {
		webSocketConnLock.Unlock()
		return true
	}
	endpoint := util.GetCloudWebSocketServer() + cloudsocket.Path
	header := http.Header{
		"User-Agent":        {util.UserAgent},
		"x-siyuan-uid":      {uid},
		"x-siyuan-kernel":   {KernelID},
		"x-siyuan-ver":      {info.Ver},
		"x-siyuan-os":       {info.OS},
		"x-siyuan-hostname": {info.Hostname},
		"x-siyuan-repo":     {info.Repo},
	}
	// 不在拨号时占用写锁，允许新版连接接管、退出或关闭感知时取消拨号。
	ctx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
	syncDialCancel = cancel
	revision := syncSocketRevision
	webSocketConnLock.Unlock()
	conn, resp, err := websocket.DefaultDialer.DialContext(ctx, endpoint, header)
	cancel()
	webSocketConnLock.Lock()
	defer webSocketConnLock.Unlock()
	if resp != nil && err != nil {
		_ = resp.Body.Close()
	}
	if revision != syncSocketRevision {
		if conn != nil {
			_ = conn.Close()
		}
		return true
	}
	syncDialCancel = nil
	if err != nil {
		logging.LogWarnf("connect sync websocket failed: %s", err)
		return false
	}
	webSocketConn = conn
	go readSyncSocket(conn)
	return true
}

func readSyncSocket(conn *websocket.Conn) {
	defer logging.Recover()
	for {
		var result syncNotification
		if conn.ReadJSON(&result) != nil {
			break
		}
		webSocketConnLock.Lock()
		active := webSocketConn == conn
		webSocketConnLock.Unlock()
		if !active {
			return
		}
		handleSyncEvent(&result.Data)
	}
	webSocketConnLock.Lock()
	if webSocketConn != conn {
		webSocketConnLock.Unlock()
		return
	}
	closeLegacySyncLocked()
	revision := syncSocketRevision
	webSocketConnLock.Unlock()
	for range 7 {
		time.Sleep(7 * time.Second)
		if trySyncWebSocket(revision) {
			return
		}
	}
}
