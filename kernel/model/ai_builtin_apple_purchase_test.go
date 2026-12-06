// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/util"
)

const (
	testAppStoreOwner   = "1377616491562"
	testAppStoreToken   = "6ba7b810-9dad-11d1-0001-377616491562"
	testAppStoreProduct = "test.ai.consumable"
	testAppStoreOrderID = "0123456789abcdef012"
)

func setBuiltinAIAppStoreTestWorkspace(t *testing.T) {
	t.Helper()
	oldWorkspace, oldConfDir, oldContainer, oldReadOnly := util.WorkspaceDir, util.ConfDir, util.Container, util.ReadOnly
	util.WorkspaceDir = t.TempDir()
	util.ConfDir = filepath.Join(util.WorkspaceDir, "conf")
	util.Container, util.ReadOnly = util.ContainerIOS, false
	if err := os.Mkdir(util.ConfDir, 0700); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		util.WorkspaceDir, util.ConfDir, util.Container, util.ReadOnly = oldWorkspace, oldConfDir, oldContainer, oldReadOnly
	})
}

func setBuiltinAIAppStoreTestLogin(userID string) {
	Conf = NewAppConf()
	Conf.SetUser(&conf.User{UserId: userID, UserToken: "appstore-test-login"})
}

func TestBuiltinAIAppStoreRecoversOriginalAfterReopeningAndRestart(t *testing.T) {
	for _, action := range []string{"purchase", "close"} {
		t.Run(action, func(t *testing.T) {
			setBuiltinAICloudTestUser(t, testAppStoreOwner, "test-session")
			setBuiltinAIAppStoreTestWorkspace(t)
			ctx := context.Background()
			request := apicontract.AIBuiltinAppStoreRequest{RequestKey: "first-window", ProductID: testAppStoreProduct}
			var firstKey string
			orderCount := 0
			state := "PENDING"
			builtinAICloudHTTP = newBuiltinAIHTTPClient(cloudAuthTestTransport(func(req *http.Request) (*http.Response, error) {
				var input apicontract.AIBuiltinAppStoreRequest
				if req.URL.Path == "/apis/siyuan/ai/cancelAppStoreRecharge" {
					var cancel builtinAIAppStoreCancellation
					if err := json.NewDecoder(req.Body).Decode(&cancel); err != nil ||
						cancel.ID != testAppStoreOrderID || cancel.AppAccountToken != testAppStoreToken {
						t.Fatalf("closure lost its original binding: %#v, %v", cancel, err)
					}
					state = "CLOSED"
					return cloudAuthResponse(req, http.StatusOK, fmt.Sprintf(`{"code":0,"data":{"id":%q,"orderState":"CLOSED"}}`, testAppStoreOrderID)), nil
				}
				if req.URL.Path != "/apis/siyuan/ai/prepareAppStoreRecharge" ||
					json.NewDecoder(req.Body).Decode(&input) != nil || input.ProductID != testAppStoreProduct {
					t.Fatalf("unexpected preparation: %+v", input)
				}
				if firstKey == "" {
					firstKey = input.RequestKey
					orderCount++
					return nil, errors.New("response dropped after order committed")
				}
				if input.RequestKey != firstKey {
					t.Fatal("retry would insert a second original order")
				}
				return cloudAuthResponse(req, http.StatusOK, fmt.Sprintf(
					`{"code":0,"data":{"id":%q,"productId":%q,"appAccountToken":%q,"orderState":%q,"created":false,"orderAmountFen":1200}}`,
					testAppStoreOrderID, testAppStoreProduct, testAppStoreToken, state)), nil
			}))

			if _, err := PrepareBuiltinAIAppStorePurchase(ctx, request); err == nil {
				t.Fatal("expected the initial response to be lost")
			}
			path := builtinAppStoreAttemptPath(util.WorkspaceDir)
			slot := builtinAppStoreAttemptSlot(testAppStoreOwner, testAppStoreProduct)
			saved, err := readBuiltinAppStoreAttempts(path)
			if err != nil || saved[slot].RequestKey != firstKey || saved[slot].Order.ID != "" {
				t.Fatalf("missing preflight record on disk: %v", err)
			}
			if action == "close" {
				setBuiltinAIAppStoreTestLogin(testAppStoreOwner)
			}
			request.RequestKey = "new-window"
			order, err := PrepareBuiltinAIAppStorePurchase(ctx, request)
			if err != nil || order.ID != testAppStoreOrderID || orderCount != 1 {
				t.Fatalf("original order was not recovered: %+v, %v", order, err)
			}
			setBuiltinAIAppStoreTestLogin("1377616491563")
			if AuthorizeBuiltinAIAppStorePurchase(order.ID, order.AppAccountToken, order.ProductID) ||
				AuthorizeBuiltinAIAppStorePurchase(order.ID, order.AppAccountToken, "other-product") {
				t.Fatal("another account was allowed to buy")
			}
			setBuiltinAIAppStoreTestLogin(testAppStoreOwner)
			if AuthorizeBuiltinAIAppStorePurchase(order.ID, order.AppAccountToken, "other-product") ||
				ClaimUnlaunchedBuiltinAIAppStorePurchase(order.ID, order.AppAccountToken, "other-product") {
				t.Fatal("a different product was accepted")
			}
			if action == "close" {
				if !ClaimUnlaunchedBuiltinAIAppStorePurchase(order.ID, order.AppAccountToken, order.ProductID) {
					t.Fatal("unlaunched original was not safe to close")
				}
				setBuiltinAIAppStoreTestLogin(testAppStoreOwner)
				if AuthorizeBuiltinAIAppStorePurchase(order.ID, order.AppAccountToken, order.ProductID) ||
					!CancelBuiltinAIAppStoreRecharge(ctx, order.ID, order.AppAccountToken) || state != "CLOSED" {
					t.Fatal("claimed order was not exclusively closed after restart")
				}
				saved, err = readBuiltinAppStoreAttempts(path)
				if err != nil || len(saved) != 0 {
					t.Fatalf("confirmed terminal attempt remained active: %v", err)
				}
				return
			}
			if !AuthorizeBuiltinAIAppStorePurchase(order.ID, order.AppAccountToken, order.ProductID) {
				t.Fatal("first launch was not authorized")
			}
			setBuiltinAIAppStoreTestLogin(testAppStoreOwner)
			order, err = PrepareBuiltinAIAppStorePurchase(ctx, request)
			if err != nil || order.ID != testAppStoreOrderID ||
				AuthorizeBuiltinAIAppStorePurchase(order.ID, order.AppAccountToken, order.ProductID) ||
				ClaimUnlaunchedBuiltinAIAppStorePurchase(order.ID, order.AppAccountToken, order.ProductID) {
				t.Fatal("already launched original was rearmed or selected for closure")
			}
		})
	}
}

func TestBuiltinAIAppStoreRecoveryAcrossProcesses(t *testing.T) {
	const stageEnv = "SIYUAN_TEST_AI_APPSTORE_RECOVERY_STAGE"
	const workspaceEnv = "SIYUAN_TEST_AI_APPSTORE_RECOVERY_WORKSPACE"
	const endpointEnv = "SIYUAN_TEST_AI_APPSTORE_RECOVERY_ENDPOINT"
	if stage := os.Getenv(stageEnv); stage != "" {
		workspace := os.Getenv(workspaceEnv)
		endpoint, err := url.Parse(os.Getenv(endpointEnv))
		if err != nil || endpoint.Scheme != "http" || endpoint.Hostname() != "127.0.0.1" || workspace == "" {
			t.Fatal("invalid isolated recovery fixture")
		}
		setBuiltinAICloudTestUser(t, testAppStoreOwner, "test-session")
		util.WorkspaceDir, util.ConfDir = workspace, filepath.Join(workspace, "conf")
		util.Container, util.ReadOnly = util.ContainerIOS, false
		builtinAICloudHTTP = newBuiltinAIHTTPClient(builtinAILoopbackTransport{endpoint: endpoint})
		order, err := PrepareBuiltinAIAppStorePurchase(context.Background(), apicontract.AIBuiltinAppStoreRequest{
			RequestKey: stage, ProductID: testAppStoreProduct,
		})
		if stage == "drop-first-reply" {
			if BuiltinAIErrorReason(err) != "SERVICE_UNAVAILABLE" {
				t.Fatalf("unexpected outcome after dropping the reply: %v", err)
			}
			return
		}
		if err != nil || order.ID != testAppStoreOrderID {
			t.Fatalf("another process could not recover the original: %+v, %v", order, err)
		}
		if launched := AuthorizeBuiltinAIAppStorePurchase(order.ID, order.AppAccountToken, order.ProductID); launched != (stage == "recover-and-launch") {
			t.Fatalf("unexpected launch decision in %s: %t", stage, launched)
		}
		if ClaimUnlaunchedBuiltinAIAppStorePurchase(order.ID, order.AppAccountToken, order.ProductID) {
			t.Fatal("an original already handed to StoreKit was eligible for cancellation")
		}
		return
	}

	workspace := t.TempDir()
	if err := os.Mkdir(filepath.Join(workspace, "conf"), 0700); err != nil {
		t.Fatal(err)
	}
	var mutex sync.Mutex
	var originalKey string
	calls := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
		mutex.Lock()
		defer mutex.Unlock()
		var input apicontract.AIBuiltinAppStoreRequest
		if json.NewDecoder(req.Body).Decode(&input) != nil || input.RequestKey == "" || input.ProductID != testAppStoreProduct {
			t.Error("invalid prepare request")
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		calls++
		if calls == 1 {
			originalKey = input.RequestKey
			conn, _, err := w.(http.Hijacker).Hijack()
			if err != nil {
				t.Error(err)
				return
			}
			conn.Close()
			return
		}
		if input.RequestKey != originalKey {
			t.Error("a new process would create a second order")
			w.WriteHeader(http.StatusConflict)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = fmt.Fprintf(w,
			`{"code":0,"data":{"id":%q,"productId":%q,"appAccountToken":%q,"orderState":"PENDING","created":false,"orderAmountFen":1200}}`,
			testAppStoreOrderID, testAppStoreProduct, testAppStoreToken)
	}))
	defer server.Close()
	for _, stage := range []string{"drop-first-reply", "recover-and-launch", "check-launched-after-restart"} {
		command := exec.Command(os.Args[0], "-test.run=^TestBuiltinAIAppStoreRecoveryAcrossProcesses$")
		command.Env = append(os.Environ(), stageEnv+"="+stage, workspaceEnv+"="+workspace, endpointEnv+"="+server.URL)
		if output, err := command.CombinedOutput(); err != nil {
			t.Fatalf("%s: %v\n%s", stage, err, output)
		}
	}
	mutex.Lock()
	defer mutex.Unlock()
	if calls != 3 {
		t.Fatalf("expected one prepare call per process, got %d", calls)
	}
}

func TestBuiltinAIAppStoreExpiredPermitAndStaleResponse(t *testing.T) {
	setBuiltinAICloudTestUser(t, testAppStoreOwner, "test-session")
	setBuiltinAIAppStoreTestWorkspace(t)
	path := builtinAppStoreAttemptPath(util.WorkspaceDir)
	slot := builtinAppStoreAttemptSlot(testAppStoreOwner, testAppStoreProduct)
	attempt, err := loadOrCreateBuiltinAppStoreAttempt(path, slot)
	if err != nil {
		t.Fatal(err)
	}
	prepared := builtinAppStorePreparation{
		OrderState: "PENDING",
		AIBuiltinAppStoreOrder: apicontract.AIBuiltinAppStoreOrder{
			ID: testAppStoreOrderID, AppAccountToken: testAppStoreToken, ProductID: testAppStoreProduct, OrderAmountFen: 1200,
		},
	}
	if err = saveBuiltinAppStorePreparation(path, slot, attempt.RequestKey, prepared, time.Now().Add(-6*time.Minute)); err != nil {
		t.Fatal(err)
	}
	if err = saveBuiltinAppStorePreparation(path, slot, attempt.RequestKey, prepared, time.Now()); err != nil {
		t.Fatal(err)
	}
	if AuthorizeBuiltinAIAppStorePurchase(prepared.ID, prepared.AppAccountToken, prepared.ProductID) ||
		!ClaimUnlaunchedBuiltinAIAppStorePurchase(prepared.ID, prepared.AppAccountToken, prepared.ProductID) ||
		ClaimUnlaunchedBuiltinAIAppStorePurchase(prepared.ID, prepared.AppAccountToken, prepared.ProductID) {
		t.Fatal("the original expired permit was reissued or its closure was granted twice")
	}
	session, err := CurrentBuiltinAICloudSession()
	if err != nil {
		t.Fatal(err)
	}
	if err = session.updateBuiltinAppStoreCancellation(prepared.ID, prepared.AppAccountToken, true); err != nil {
		t.Fatal(err)
	}
	if BuiltinAIErrorReason(saveBuiltinAppStorePreparation(path, slot, attempt.RequestKey, prepared, time.Now())) != "ORDER_NOT_PENDING" {
		t.Fatal("a delayed PENDING response reinstated a terminal order")
	}
}

func TestBuiltinAIAppStoreDoesNotPrepareWithoutPersistentState(t *testing.T) {
	setBuiltinAICloudTestUser(t, testAppStoreOwner, "test-session")
	setBuiltinAIAppStoreTestWorkspace(t)
	if err := os.WriteFile(builtinAppStoreAttemptPath(util.WorkspaceDir), []byte("invalid"), 0600); err != nil {
		t.Fatal(err)
	}
	builtinAICloudHTTP = newBuiltinAIHTTPClient(cloudAuthTestTransport(func(*http.Request) (*http.Response, error) {
		t.Fatal("irrecoverable local state sent a new order to the cloud")
		return nil, nil
	}))
	_, err := PrepareBuiltinAIAppStorePurchase(context.Background(),
		apicontract.AIBuiltinAppStoreRequest{RequestKey: "test-request", ProductID: testAppStoreProduct})
	if BuiltinAIErrorReason(err) != "SERVICE_UNAVAILABLE" {
		t.Fatalf("unexpected storage failure result: %v", err)
	}
}

func TestBuiltinAIAppStoreBillReleasesOnlyConfirmedTerminalOrder(t *testing.T) {
	setBuiltinAICloudTestUser(t, testAppStoreOwner, "test-session")
	setBuiltinAIAppStoreTestWorkspace(t)
	path := builtinAppStoreAttemptPath(util.WorkspaceDir)
	slot := builtinAppStoreAttemptSlot(testAppStoreOwner, testAppStoreProduct)
	attempt, err := loadOrCreateBuiltinAppStoreAttempt(path, slot)
	if err != nil {
		t.Fatal(err)
	}
	prepared := builtinAppStorePreparation{
		OrderState: "PENDING",
		AIBuiltinAppStoreOrder: apicontract.AIBuiltinAppStoreOrder{
			ID: testAppStoreOrderID, AppAccountToken: testAppStoreToken, ProductID: testAppStoreProduct,
		},
	}
	if err = saveBuiltinAppStorePreparation(path, slot, attempt.RequestKey, prepared, time.Now()); err != nil ||
		!AuthorizeBuiltinAIAppStorePurchase(prepared.ID, prepared.AppAccountToken, prepared.ProductID) {
		t.Fatalf("expected a launched local attempt: %v", err)
	}
	setBuiltinAIAppStoreTestLogin(testAppStoreOwner)
	state, id := "PENDING", testAppStoreOrderID
	builtinAICloudHTTP = newBuiltinAIHTTPClient(cloudAuthTestTransport(func(req *http.Request) (*http.Response, error) {
		if req.URL.Path != "/apis/siyuan/ai/getRecharge" {
			t.Fatalf("unexpected request: %s", req.URL.Path)
		}
		return cloudAuthResponse(req, http.StatusOK, fmt.Sprintf(
			`{"code":0,"data":{"id":%q,"paymentChannel":"appstore","orderState":%q}}`, id, state)), nil
	}))
	check := func(retained bool) {
		t.Helper()
		if _, err := GetBuiltinAIRecharge(context.Background(), apicontract.AIBuiltinRechargeRequest{ID: testAppStoreOrderID}); err != nil {
			t.Fatal(err)
		}
		attempts, err := readBuiltinAppStoreAttempts(path)
		if err != nil || (attempts[slot].State == builtinAppStoreLaunched) != retained {
			t.Fatalf("unexpected recovery state: %+v, %v", attempts[slot], err)
		}
	}
	check(true)
	if status := RefreshBuiltinAIAppStoreRecharge(context.Background(), testAppStoreOrderID, testAppStoreToken); status != "PENDING" {
		t.Fatalf("unexpected native status for an unresolved order: %q", status)
	}
	state, id = "CLOSED", "8123456789abcdef012"
	check(true)
	if status := RefreshBuiltinAIAppStoreRecharge(context.Background(), testAppStoreOrderID, testAppStoreToken); status != "" {
		t.Fatalf("native refresh accepted a different order: %q", status)
	}
	id = testAppStoreOrderID
	if status := RefreshBuiltinAIAppStoreRecharge(context.Background(), testAppStoreOrderID, "21339f34-defa-489b-0009-000000000000"); status != "" {
		t.Fatalf("native refresh accepted another account's token: %q", status)
	}
	if status := RefreshBuiltinAIAppStoreRecharge(context.Background(), testAppStoreOrderID, testAppStoreToken); status != "CLOSED" {
		t.Fatalf("unexpected native status for a confirmed order: %q", status)
	}
	check(false)
}
