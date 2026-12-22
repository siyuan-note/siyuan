// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package mcp

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/olahol/melody"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/cloudsocket"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestCloudMCPPromptOneWindow(t *testing.T) {
	hub := melody.New()
	connected := make(chan struct{}, 1)
	hub.HandleConnect(func(session *melody.Session) {
		util.AddPushChan(session)
		connected <- struct{}{}
	})
	hub.HandleDisconnect(util.RemovePushChan)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = hub.HandleRequest(w, r)
	}))
	defer server.Close()
	defer hub.Close()
	var windows []*websocket.Conn
	for _, name := range []string{"first", "second", "loading&ready=false"} {
		ws, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http")+"/ws?type=main&id=main&app=cloud-mcp-"+name, nil)
		if err != nil {
			t.Fatal(err)
		}
		defer ws.Close()
		<-connected
		windows = append(windows, ws)
	}
	for _, id := range []string{"pending", ""} {
		notifyCloudMCP(id)
		prompts := 0
		for i, ws := range windows {
			_ = ws.SetReadDeadline(time.Now().Add(5 * time.Second))
			var event struct{ Cmd, Data string }
			if err := ws.ReadJSON(&event); err != nil || event.Cmd != "cloudMCPChanged" {
				t.Fatal("missing cloud update", err)
			}
			if event.Data != "" {
				if event.Data != id || i == 2 {
					t.Fatal("prompt in unready window or after decision")
				}
				prompts++
			}
		}
		if id != "" && prompts != 1 {
			t.Fatalf("expected exactly one prompt, got %d", prompts)
		}
	}
}

func TestCloudDeviceConsentAndMCP(t *testing.T) {
	old := model.Conf
	model.Conf = model.NewAppConf()
	model.Conf.System.Store(&conf.System{ID: "device", Name: "NAS"})
	model.Conf.AI.Store(conf.NewAI())
	model.Conf.Sync.Store(conf.NewSync())
	t.Cleanup(func() { model.Conf = old })
	devices := make(chan *websocket.Conn, 1)
	ts := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != cloudsocket.Path || r.Header.Get("Authorization") != "Bearer browser-independent" {
			w.WriteHeader(403)
			return
		}
		up := websocket.Upgrader{Subprotocols: []string{cloudsocket.Protocol}}
		ws, err := up.Upgrade(w, r, nil)
		if err == nil {
			devices <- ws
		}
	}))
	defer ts.Close()
	a := cloudAccount{origin: ts.URL, device: "device", binding: "b", uid: "alice", token: "browser-independent"}
	c := &cloudManager{account: func() cloudAccount { return a }, path: filepath.Join(t.TempDir(), "state.json"), pending: map[string]frame{}, calls: map[string]activeCall{}, dialer: &websocket.Dialer{TLSClientConfig: ts.Client().Transport.(*http.Transport).TLSClientConfig}}
	update := func(action, id string) error { return c.update(apicontract.CloudMCPRequest{Action: action, ID: id}) }
	if update("enable", "") == nil {
		t.Fatal("non-subscriber")
	}
	a.subscriber = true
	if err := update("enable", ""); err != nil {
		t.Fatal(err)
	}
	id := c.state.Workspace
	done := make(chan string, 1)
	go func() { done <- c.connect(a, id) }()
	var ws *websocket.Conn
	select {
	case ws = <-devices:
	case status := <-done:
		t.Fatal(status)
	case <-time.After(5 * time.Second):
		t.Fatal("connect timeout")
	}
	defer func() { ws.Close(); <-done }()
	_ = ws.SetReadDeadline(time.Now().Add(15 * time.Second))
	peer := cloudsocket.New(ws)
	read := func() frame {
		t.Helper()
		var m frame
		if err := peer.Read("mcp", &m); err != nil {
			t.Fatal(err)
		}
		return m
	}
	send := func(m frame) {
		t.Helper()
		if err := peer.Send("mcp", m); err != nil {
			t.Fatal(err)
		}
	}
	var identity cloudsocket.Hello
	if err := peer.Read("session", &identity); err != nil || identity.Device != "device" || identity.Kernel == "" {
		t.Fatal("missing kernel identity", err)
	}
	if hello := read(); hello.Workspace != id {
		t.Fatal(hello)
	}
	if err := peer.Send("future", map[string]string{"Kind": "conflict"}); err != nil {
		t.Fatal(err)
	}
	send(frame{Kind: "ready"})
	grant := strings.Repeat("a", 43)
	send(frame{Kind: "prompt", Grant: grant, App: "Claude", ID: "pending", Until: time.Now().Unix() + 60})
	for limit := time.Now().Add(time.Second); len(c.snapshot().Pending) == 0; {
		if time.Now().After(limit) {
			t.Fatal("missing approval")
		}
		time.Sleep(time.Millisecond)
	}
	if update("accept", "wrong") == nil || update("accept", "pending") != nil || read().Kind != "accept" || update("accept", "pending") == nil {
		t.Fatal("approval must be single-use")
	}
	if grants := c.snapshot().Grants; len(grants) != 1 || grants[0].Time > time.Now().Add(3*time.Minute).UnixMilli() {
		t.Fatal("unredeemed authorization retained")
	}
	until := time.Now().Add(time.Hour).Unix()
	send(frame{Kind: "active", Grant: grant, Until: until})
	headers := http.Header{"Content-Type": {"application/json"}, "Accept": {"application/json, text/event-stream"}, "Mcp-Protocol-Version": {protocolVersion20260728}, "Mcp-Method": {"tools/list"}}
	body := `{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}}}`
	call := frame{Kind: "call", ID: "request", Method: "POST", Grant: grant, Header: headers, Body: []byte(body)}
	previous := util.ReadOnly
	util.ReadOnly = true
	defer func() { util.ReadOnly = previous }()
	send(call)
	if response := read(); response.Status != 200 {
		t.Fatal("MCP response", response)
	}
	var result bytes.Buffer
	for {
		m := read()
		if m.Kind == "end" {
			break
		}
		if m.Kind != "chunk" {
			t.Fatal(m)
		}
		result.Write(m.Body)
	}
	if !json.Valid(result.Bytes()) || !strings.Contains(result.String(), `"search"`) {
		t.Fatalf("tools not returned: %.200s", result.String())
	}
	util.ReadOnly = previous
	if grants := c.snapshot().Grants; len(grants) != 1 || grants[0].Time != until*1000 {
		t.Fatal("authorization lifetime")
	}
	data, err := os.ReadFile(c.path)
	if err != nil || bytes.Contains(data, []byte("browser-independent")) || bytes.Contains(data, []byte("tools/list")) || len(c.snapshot().History) != 1 {
		t.Fatal("unexpected access log")
	}
	if update("revoke", grant) != nil || read().Kind != "revoke" {
		t.Fatal("revocation")
	}
	send(frame{Kind: "active", Grant: grant, Until: until})
	if read().Kind != "revoke" || len(c.snapshot().Grants) != 0 {
		t.Fatal("reactivated revoked grant")
	}
	call.ID = "after"
	send(call)
	if read().Kind != "revoke" || read().Kind != "abort" {
		t.Fatal("revoked grant accepted")
	}
	if update("disable", "") != nil || c.snapshot().Enabled {
		t.Fatal("disable")
	}
}

func TestCloudHeaders(t *testing.T) {
	h := protocolHeaders(http.Header{"Cookie": {"secret"}, "Authorization": {"token"}, "Mcp-Session-Id": {"abc"}, "Set-Cookie": {"no"}, "X-Forwarded-For": {"no"}})
	if len(h) != 1 || h.Get("Mcp-Session-Id") != "abc" {
		t.Fatal(h)
	}
}

func TestCloudMCPRequiresProtocolAcknowledgement(t *testing.T) {
	frames := make(chan bool, 1)
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// 旧服务允许升级，但没有确认新版子协议。
		ws, err := (&websocket.Upgrader{}).Upgrade(w, r, nil)
		if err != nil {
			t.Error(err)
			return
		}
		defer ws.Close()
		_ = ws.SetReadDeadline(time.Now().Add(3 * time.Second))
		_, _, err = ws.ReadMessage()
		frames <- err == nil
	}))
	defer server.Close()
	c := &cloudManager{dialer: &websocket.Dialer{TLSClientConfig: server.Client().Transport.(*http.Transport).TLSClientConfig}}
	if status := c.connect(cloudAccount{origin: server.URL, token: "test"}, "test"); status != "offline" {
		t.Fatal(status)
	}
	select {
	case received := <-frames:
		if received {
			t.Fatal("MCP frame sent to legacy server")
		}
	case <-time.After(5 * time.Second):
		t.Fatal("old server was not reached")
	}
}
