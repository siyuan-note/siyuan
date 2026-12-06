// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"sync/atomic"
	"testing"

	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestBuiltinAIAppStoreCancellationKeepsOriginalAccount(t *testing.T) {
	const user = "1377616491562"
	const order = "0123456789abcdef012"
	const token = "6ba7b810-9dad-11d1-0001-377616491562"
	const other = "6ba7b810-9dad-11d1-0002-377616491562"
	setBuiltinAICloudTestUser(t, user, "test-session")
	setBuiltinAIAppStoreTestWorkspace(t)
	oldContainer := util.Container
	util.Container = util.ContainerIOS
	defer func() { util.Container = oldContainer }()

	var sent atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sent.Add(1)
		var request builtinAIAppStoreCancellation
		if r.Method != http.MethodPost || r.URL.Path != "/apis/siyuan/ai/cancelAppStoreRecharge" ||
			json.NewDecoder(r.Body).Decode(&request) != nil || request.ID != order || request.AppAccountToken != token {
			t.Error("unexpected App Store cancellation request")
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		cookie, err := r.Cookie("symphony")
		if err != nil || cookie.Value != "test-session" {
			t.Error("cancellation did not use the active login")
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"code":0,"data":{"id":"0123456789abcdef012","orderState":"PAID_UNCREDITED"}}`))
	}))
	defer server.Close()
	endpoint, err := url.Parse(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	builtinAICloudHTTP = newBuiltinAIHTTPClient(builtinAILoopbackTransport{endpoint: endpoint})
	if CancelBuiltinAIAppStoreRecharge(context.Background(), order, other) || sent.Load() != 0 {
		t.Fatal("cancellation for another account reached the cloud")
	}
	if !CancelBuiltinAIAppStoreRecharge(context.Background(), order, token) || sent.Load() != 1 {
		t.Fatal("durable late payment should complete the cancellation replay without another call")
	}
}
