// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package mcp

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/siyuan-note/siyuan/kernel/apicontract"
)

func cloudTestManager(t *testing.T, a *cloudAccount) *cloudManager {
	t.Helper()
	c := &cloudManager{account: func() cloudAccount { return *a }, path: filepath.Join(t.TempDir(), "state.json"), instance: "volume", pending: map[string]frame{}, calls: map[string]activeCall{}}
	if err := c.update(apicontract.CloudMCPRequest{Action: "enable"}); err != nil {
		t.Fatal(err)
	}
	c.state.Grants = []apicontract.CloudMCPEntry{{ID: strings.Repeat("g", 43), Time: time.Now().Add(time.Hour).UnixMilli()}}
	return c
}

func TestCloudMCPRestartAndAccountSwitch(t *testing.T) {
	a := cloudAccount{"https://example.test", "alice", "session", "device", "original", true}
	c := cloudTestManager(t, &a)
	now := time.Now()
	if c.handleOverlap(now) != "connecting" || c.handleOverlap(now.Add(time.Minute)) != "connecting" || len(c.state.Grants) != 1 || c.state.Binding != a.binding {
		t.Fatal("overlap removed authorization")
	}
	socket := &cloudSocket{account: a}
	c.conn = socket
	if !c.receive(socket, frame{Kind: "ready"}) || !c.overlap.IsZero() {
		t.Fatal("reconnect")
	}
	c.conn = nil
	a.uid, a.binding = "bob", "different"
	if status := c.snapshot(); status.State != "conflict" || len(status.Grants) != 0 {
		t.Fatal("other account visible")
	}
	a.uid, a.binding = "alice", "original"
	if len(c.snapshot().Grants) != 1 {
		t.Fatal("could not recover original account")
	}
	c.instance = "duplicate"
	if c.sameInstance() || len(c.snapshot().Grants) != 0 {
		t.Fatal("copied volume")
	}
	c.instance = "volume"
	c.handleOverlap(now)
	if c.handleOverlap(now.Add(76*time.Second)) != "conflict" || !c.state.Blocked {
		t.Fatal("persistent conflict accepted")
	}
	if c.update(apicontract.CloudMCPRequest{Action: "disable"}) != nil || len(c.state.Revocations) != 0 {
		t.Fatal("duplicate revoked original device")
	}
}

func TestCloudMCPOfflineRemoval(t *testing.T) {
	for _, action := range []string{"disable", "revoke"} {
		t.Run(action, func(t *testing.T) {
			var calls atomic.Int32
			var target string
			grant := strings.Repeat("g", 43)
			server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				var payload struct {
					Target string
					Grants []string
				}
				if r.URL.Path != "/oauth/cloud-mcp/device/revoke" || r.Header.Get("Authorization") != "Bearer test-session" || json.NewDecoder(r.Body).Decode(&payload) != nil || payload.Target != target || len(payload.Grants) != 1 || payload.Grants[0] != grant {
					t.Error("invalid revoke")
					w.WriteHeader(400)
					return
				}
				if calls.Add(1) == 1 {
					w.WriteHeader(503)
					return
				}
				w.WriteHeader(204)
			}))
			defer server.Close()
			a := cloudAccount{server.URL, "alice", "test-session", "pc", "binding", true}
			c := cloudTestManager(t, &a)
			target = a.target(c.state.Workspace)
			if err := c.update(apicontract.CloudMCPRequest{Action: action, ID: grant}); err != nil {
				t.Fatal(err)
			}
			if len(c.state.Grants) != 0 || len(c.state.Revocations) != 1 {
				t.Fatal("revocation not queued")
			}
			if action == "disable" {
				if c.state.Workspace != "" {
					t.Fatal("still enabled")
				}
				if c.update(apicontract.CloudMCPRequest{Action: "enable"}) != nil || a.target(c.state.Workspace) == target {
					t.Fatal("old workspace reused")
				}
			}
			raw, err := os.ReadFile(c.path)
			if err != nil || strings.Contains(string(raw), a.token) {
				t.Fatal("unexpected persisted state")
			}
			c.state = cloudState{}
			if json.Unmarshal(raw, &c.state) != nil {
				t.Fatal("restore")
			}
			a.uid = "bob"
			if pending, ok := c.revokeNext(t.Context(), server.Client()); !pending || ok || calls.Load() != 0 {
				t.Fatal("cross-account delivery")
			}
			a.uid = "alice"
			if _, ok := c.revokeNext(t.Context(), server.Client()); ok || len(c.state.Revocations) != 1 {
				t.Fatal("dropped unacknowledged request")
			}
			if _, ok := c.revokeNext(t.Context(), server.Client()); !ok || len(c.state.Revocations) != 0 || calls.Load() != 2 {
				t.Fatal("not acknowledged")
			}
		})
	}
}

func TestCloudMCPResponseWindow(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	packets := make(chan frame, 6)
	w := &cloudWriter{id: "request", ctx: ctx, window: make(chan struct{}, 1), send: func(m frame) error { packets <- m; return nil }}
	done := make(chan error, 1)
	go func() { _, err := w.Write(make([]byte, 3*48*1024)); done <- err }()
	if (<-packets).Kind != "response" || (<-packets).Kind != "chunk" {
		t.Fatal("first response")
	}
	if len(packets) != 0 {
		t.Fatal("sent without credit")
	}
	<-w.window
	if (<-packets).Kind != "chunk" {
		t.Fatal("second response")
	}
	cancel()
	if err := <-done; err != context.Canceled {
		t.Fatal("waiting writer ignored cancellation", err)
	}
}
