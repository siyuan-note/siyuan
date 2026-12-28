// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"context"
	"net"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/siyuan-note/siyuan/kernel/cloudsocket"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestCloudSyncChannelTakeoverAndFallback(t *testing.T) {
	oldConf, oldContainer, oldDialer := Conf, util.Container, websocket.DefaultDialer
	Conf = NewAppConf()
	util.Container = util.ContainerStd
	Conf.SetUser(&conf.User{UserId: "alice", UserSiYuanProExpireTime: -1})
	settings := conf.NewSync()
	settings.Enabled, settings.Perception = true, true
	Conf.Sync.Store(settings)
	connections := make(chan *websocket.Conn, 3)
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != cloudsocket.Path || r.Header.Get("x-siyuan-uid") != "alice" || r.Header.Get("x-siyuan-repo") != "main" || r.Header.Get("Authorization") != "" {
			t.Error("legacy headers changed")
		}
		conn, err := (&websocket.Upgrader{}).Upgrade(w, r, nil)
		if err != nil {
			t.Error(err)
			return
		}
		connections <- conn
	}))
	defer server.Close()
	tlsConf := server.Client().Transport.(*http.Transport).TLSClientConfig.Clone()
	tlsConf.ServerName = "example.com"
	websocket.DefaultDialer = &websocket.Dialer{TLSClientConfig: tlsConf, NetDialContext: func(ctx context.Context, network, addr string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "tcp", server.Listener.Addr().String())
	}}
	defer func() {
		closeSyncWebSocket()
		webSocketConnLock.Lock()
		sharedSync = nil
		webSocketConnLock.Unlock()
		Conf, util.Container, websocket.DefaultDialer = oldConf, oldContainer, oldDialer
	}()
	readConn := func() *websocket.Conn {
		t.Helper()
		select {
		case conn := <-connections:
			_ = conn.SetReadDeadline(time.Now().Add(5 * time.Second))
			return conn
		case <-time.After(5 * time.Second):
			t.Fatal("sync connection unavailable")
		}
		return nil
	}
	connectSyncWebSocket()
	first := readConn()
	defer first.Close()
	var messages []string
	channel := &CloudSyncChannel{UID: "alice", Origin: util.GetCloudServer(), Send: func(kind string, info *CloudSyncInfo, synced int64) error {
		if info != nil {
			kind += ":" + info.Repo
		}
		messages = append(messages, kind)
		return nil
	}}
	channel.Refresh()
	if _, _, err := first.ReadMessage(); err == nil {
		t.Fatal("legacy socket still active")
	}
	channel.Refresh()
	connectSyncWebSocket()
	notifySyncPublished(42, true)
	channel.Receive(&CloudSyncEvent{Cmd: "kernels", Kernels: []*OnlineKernel{{ID: "other"}}})
	if got := GetOnlineKernels(); len(got) != 1 || got[0].ID != "other" {
		t.Fatal("online kernel notification missing")
	}
	closeSyncWebSocket()
	notifySyncPublished(43, true)
	channel.Refresh()
	if len(messages) != 4 || messages[0] != "sync:main" || messages[1] != "synced" || messages[2] != "sync" || messages[3] != "sync:main" {
		t.Fatal("unexpected channel changes", messages)
	}
	select {
	case <-connections:
		t.Fatal("duplicate connection")
	default:
	}
	channel.Detach()
	fallback := readConn()
	defer fallback.Close()
	// 等待拨号结果安装后再测试退出同步通知。
	for limit := time.Now().Add(5 * time.Second); ; {
		webSocketConnLock.Lock()
		ready := webSocketConn != nil
		webSocketConnLock.Unlock()
		if ready {
			break
		}
		if time.Now().After(limit) {
			t.Fatal("fallback was not installed")
		}
		time.Sleep(time.Millisecond)
	}
	notifySyncPublished(44, false)
	var msg struct {
		Cmd    string
		Synced int64
	}
	if err := fallback.ReadJSON(&msg); err != nil || msg.Cmd != "synced" || msg.Synced != 44 {
		t.Fatal("fallback notification unavailable", err)
	}
	closeSyncWebSocket()
}
