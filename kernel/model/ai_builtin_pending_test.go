// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func builtinAgentPendingTestSession(t *testing.T) BuiltinAICloudSession {
	t.Helper()
	setBuiltinAICloudTestUser(t, "journal-test-account", "test-session")
	workspace, data, readonly := util.WorkspaceDir, util.DataDir, util.ReadOnly
	t.Cleanup(func() { util.WorkspaceDir, util.DataDir, util.ReadOnly = workspace, data, readonly })
	util.WorkspaceDir = t.TempDir()
	useTestLocalDir(t, filepath.Join(util.WorkspaceDir, "local"))
	util.DataDir = filepath.Join(util.WorkspaceDir, "data")
	util.ReadOnly = false
	session, err := CurrentBuiltinAICloudSession()
	if err != nil {
		t.Fatal(err)
	}
	return session
}

func readBuiltinAgentPendingTestFile(t *testing.T) map[string]map[string]int64 {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join(util.LocalDir, "local.json"))
	if err != nil {
		t.Fatal(err)
	}
	var local map[string]json.RawMessage
	if err = json.Unmarshal(raw, &local); err != nil {
		t.Fatal(err)
	}
	var pending map[string]map[string]int64
	if entry, exists := local[builtinAgentPendingStorageKey]; exists {
		if err = json.Unmarshal(entry, &pending); err != nil {
			t.Fatal(err)
		}
	}
	return pending
}

func TestBuiltinAIAgentPendingJournalLookup(t *testing.T) {
	session := builtinAgentPendingTestSession(t)
	if _, err := SetLocalStorageVals(map[string]any{"other-setting": "preserved"}); err != nil {
		t.Fatal(err)
	}
	const recent = "recent-missing"
	const old = "old-missing"
	const settled = "settled-leaf"
	const refreshed = "refreshed-leaf"
	now := time.Now()
	for _, key := range []string{old, refreshed} {
		if err := session.updateAgentRound(key, builtinAgentPendingTrack, now.Add(-2*builtinAgentPendingMissingAge)); err != nil {
			t.Fatal(err)
		}
	}
	for _, key := range []string{recent, settled, refreshed} {
		if err := session.TrackBuiltinAIRequest(key); err != nil {
			t.Fatal(err)
		}
	}
	owner := "0:" + session.userID
	if keys := readBuiltinAgentPendingTestFile(t)[owner]; len(keys) != 4 || keys[recent] == 0 || keys[refreshed] <= keys[old] {
		t.Fatalf("start and retry markers were not stored: %v", keys)
	}

	builtinAICloudHTTP = newBuiltinAIHTTPClient(cloudAuthTestTransport(func(request *http.Request) (*http.Response, error) {
		var selection apicontract.AIBuiltinLookupRequest
		if request.URL.Path != "/apis/siyuan/ai/getRequest" || json.NewDecoder(request.Body).Decode(&selection) != nil {
			t.Error("unexpected lookup")
		}
		status, body := http.StatusNotFound, `{"code":-1,"data":{"reason":"REQUEST_NOT_FOUND"}}`
		switch {
		case selection.RequestID == "terminal-id":
			status, body = http.StatusOK, `{"code":0,"data":{"requestId":"terminal-id","requestKey":"settled-leaf","terminal":true,"billingState":"SETTLED"}}`
		case selection.RequestKey == settled:
			status, body = http.StatusOK, `{"code":0,"data":{"requestId":"terminal-id","requestKey":"settled-leaf","terminal":false}}`
		case selection.RequestKey == "mismatched":
			status, body = http.StatusOK, `{"code":0,"data":{"requestId":"terminal-id","requestKey":"settled-leaf","terminal":true}}`
		}
		return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(body))}, nil
	}))
	for _, key := range []string{recent, old, refreshed} {
		if _, err := session.LookupRequest(context.Background(), apicontract.AIBuiltinLookupRequest{RequestKey: key}); BuiltinAIErrorReason(err) != "REQUEST_NOT_FOUND" {
			t.Fatalf("missing key %q returned %v", key, err)
		}
	}
	if data, err := session.LookupRequest(context.Background(), apicontract.AIBuiltinLookupRequest{RequestKey: settled}); err != nil || data.Terminal {
		t.Fatalf("pending lookup: %+v (%v)", data, err)
	}
	if _, err := session.LookupRequest(context.Background(), apicontract.AIBuiltinLookupRequest{RequestKey: "mismatched"}); err == nil {
		t.Fatal("accepted a lookup with the wrong original key")
	}
	if keys := readBuiltinAgentPendingTestFile(t)[owner]; len(keys) != 3 || keys[recent] == 0 || keys[old] != 0 || keys[refreshed] == 0 || keys[settled] == 0 {
		t.Fatalf("lookup removed a recent, refreshed or pending key: %v", keys)
	}
	if data, err := session.LookupRequest(context.Background(), apicontract.AIBuiltinLookupRequest{RequestID: "terminal-id"}); err != nil || !data.Terminal {
		t.Fatalf("terminal lookup: %+v (%v)", data, err)
	}
	if keys := readBuiltinAgentPendingTestFile(t)[owner]; len(keys) != 2 || keys[settled] != 0 {
		t.Fatalf("terminal lookup did not prune the saved original: %v", keys)
	}
	if got := GetLocalStorage()["other-setting"]; got != "preserved" {
		t.Fatalf("storage merge changed an unrelated preference: %v", got)
	}
}

func TestBuiltinAIAgentPendingJournalOwnerAndCapacity(t *testing.T) {
	original := builtinAgentPendingTestSession(t)
	owner := "0:" + original.userID
	entries := make(map[string]int64, builtinAgentPendingMaxAccount)
	for index := range builtinAgentPendingMaxAccount {
		entries[fmt.Sprintf("existing-%d", index)] = 1
	}
	if _, err := SetLocalStorageVals(map[string]any{builtinAgentPendingStorageKey: map[string]map[string]int64{owner: entries}}); err != nil {
		t.Fatal(err)
	}
	if err := original.TrackBuiltinAIRequest("extra"); err == nil {
		t.Fatal("full journal silently evicted a recoverable original")
	}
	if err := original.TrackBuiltinAIRequest("existing-0"); err != nil {
		t.Fatal(err)
	}
	Conf.SetUser(&conf.User{UserId: "other-account", UserToken: "other-test-session"})
	if err := original.TrackBuiltinAIRequest("stale"); BuiltinAIErrorReason(err) != "STATUS_CHANGED" {
		t.Fatalf("stale login could still add a journal entry: %v", err)
	}
	other, err := CurrentBuiltinAICloudSession()
	if err != nil {
		t.Fatal(err)
	}
	if err = other.TrackBuiltinAIRequest("existing-0"); err != nil {
		t.Fatal(err)
	}
	if err = other.updateAgentRound("existing-0", builtinAgentPendingTerminal, time.Now()); err != nil {
		t.Fatal(err)
	}
	pending := readBuiltinAgentPendingTestFile(t)
	if len(pending) != 1 || len(pending[owner]) != builtinAgentPendingMaxAccount || pending[owner]["existing-0"] <= 1 {
		t.Fatalf("capacity or account switch changed a different owner's originals: %v", pending)
	}
}
