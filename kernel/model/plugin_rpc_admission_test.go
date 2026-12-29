// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/siyuan/kernel/util"
)

type pluginAdmissionCase struct {
	method      string
	route, path string
	headers     http.Header
	idle        bool
}

func (entry pluginAdmissionCase) request() *http.Request {
	req := httptest.NewRequest(entry.method, entry.path, nil)
	if entry.headers != nil {
		req.Header = entry.headers.Clone()
	}
	return req
}

func pluginAdmissionCases() []pluginAdmissionCase {
	const service = "/plugin/private/:name/*path"
	ws := http.Header{"Connection": {"Upgrade"}, "Upgrade": {"websocket"}}
	sse := http.Header{"Accept": {"text/event-stream"}}
	return []pluginAdmissionCase{
		{http.MethodGet, "/ws/plugin/rpc", "/ws/plugin/rpc?name=test", nil, true},
		{http.MethodGet, "/ws/plugin/rpc/:name", "/ws/plugin/rpc/test", nil, true},
		{http.MethodPost, "/mcp", "/mcp", nil, true},
		{http.MethodDelete, "/mcp", "/mcp", nil, true},
		{http.MethodGet, service, "/plugin/private/test/ws", ws, true},
		{http.MethodGet, service, "/plugin/private/test/events", sse, true},
		{http.MethodGet, service, "/plugin/private/test/file", nil, false},
		{http.MethodPost, service, "/plugin/private/test/write", http.Header{"Accept": {"text/event-stream, application/json"}}, false},
		{http.MethodPost, "/api/test/write", "/api/test/write", nil, false},
		{http.MethodGet, "/api/test/events", "/api/test/events", sse, false},
	}
}

func TestPluginRPCHandshakeReleasesWriteAdmission(t *testing.T) {
	for _, entry := range pluginAdmissionCases() {
		t.Run(entry.path, func(t *testing.T) {
			task := prepareSyncCheckoutStateTest(t)
			entered, release, done := make(chan struct{}), make(chan struct{}), make(chan struct{})
			engine := gin.New()
			engine.Handle(entry.method, entry.route, func(c *gin.Context) { c.Set(RoleContextKey, RoleAdministrator) }, CheckReadonly, func(c *gin.Context) {
				close(entered)
				<-release
			})
			go func() {
				defer close(done)
				engine.ServeHTTP(httptest.NewRecorder(), entry.request())
			}()
			defer func() { close(release); <-done }()
			select {
			case <-entered:
			case <-done:
				t.Fatal("request rejected before reaching handler")
			}
			err := task.prepareApply()
			if entry.idle {
				if err != nil || !IsSyncCheckoutApplying() {
					t.Fatalf("idle connection blocked sync: %v", err)
				}
				task.completeApply()
			} else if !errors.Is(err, errSyncCheckoutBusy) {
				t.Fatalf("ordinary write lost its admission lease: %v", err)
			}
		})
	}
}

func TestPluginRPCWriteAdmission(t *testing.T) {
	testWorkspaceWriteAdmission(t, AcquirePluginRPCWrite)
}

func TestPluginStorageWriteAdmission(t *testing.T) {
	testWorkspaceWriteAdmission(t, AcquirePluginStorageWrite)
}

func TestMCPToolWriteAdmission(t *testing.T) {
	testWorkspaceWriteAdmission(t, AcquireMCPToolWrite)
}

func testWorkspaceWriteAdmission(t *testing.T, acquire func() (func(), error)) {
	task := prepareSyncCheckoutStateTest(t)
	previousReadonly := util.ReadOnly
	previousRecovery := dataImportRecoveryRequired.Load()
	t.Cleanup(func() { util.ReadOnly = previousReadonly; dataImportRecoveryRequired.Store(previousRecovery) })
	util.Langs["en"][34] = "Read only"
	util.Langs["en"][239] = "Busy"
	util.Langs["en"][424] = "Recovery required"
	release, err := acquire()
	if err != nil {
		t.Fatal(err)
	}
	if dataImportAccess.TryLock() {
		dataImportAccess.Unlock()
		release()
		t.Fatal("active write did not exclude sync/import")
	}
	release()
	if err = task.prepareApply(); err != nil {
		t.Fatal(err)
	}
	if release, err = acquire(); err == nil {
		release()
		t.Fatal("write admitted during sync application")
	}
	assertPluginHandshakeDenied(t)
	task.completeApply()
	for _, state := range []string{"readonly", "recovery", "import"} {
		t.Run(state, func(t *testing.T) {
			util.ReadOnly = state == "readonly"
			dataImportRecoveryRequired.Store(state == "recovery")
			if state == "import" {
				dataImportAccess.Lock()
				defer dataImportAccess.Unlock()
			}
			release, err := acquire()
			if err == nil {
				release()
				t.Fatal("write admitted while workspace was unavailable")
			}
			if state != "import" {
				assertPluginHandshakeDenied(t)
			}
		})
	}
	util.ReadOnly = false
	dataImportRecoveryRequired.Store(false)
	if !dataImportAccess.TryLock() {
		t.Fatal("rejected write leaked a read lease")
	}
	dataImportAccess.Unlock()
}

func assertPluginHandshakeDenied(t *testing.T) {
	t.Helper()
	for _, entry := range pluginAdmissionCases() {
		if !entry.idle {
			continue
		}
		engine := gin.New()
		engine.Handle(entry.method, entry.route, func(c *gin.Context) { c.Set(RoleContextKey, RoleAdministrator) }, CheckReadonly, func(*gin.Context) {
			t.Fatalf("unexpected handshake for %s", entry.path)
		})
		engine.ServeHTTP(httptest.NewRecorder(), entry.request())
	}
}
