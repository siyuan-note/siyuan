// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/88250/gulu"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/util"
)

type builtinAppStorePreparation struct {
	apicontract.AIBuiltinAppStoreOrder
	OrderState string `json:"orderState"`
}

type builtinAppStoreAttempt struct {
	RequestKey string                             `json:"requestKey"`
	Order      apicontract.AIBuiltinAppStoreOrder `json:"order"`
	ExpiresAt  int64                              `json:"expiresAt"`
	State      string                             `json:"state"`
}

const (
	builtinAppStoreLaunched = "launched"
	builtinAppStoreClosing  = "closing"
)

var builtinAppStoreOrderID = regexp.MustCompile(`^[a-f0-9]{19}$`)
var builtinAppStorePurchases = struct {
	sync.Mutex
	preparing map[string]struct{}
}{preparing: map[string]struct{}{}}

func builtinAppStoreAttemptPath(workspace string) string {
	if workspace == "" || workspace != util.WorkspaceDir || util.ConfDir != filepath.Join(workspace, "conf") || util.ReadOnly {
		return ""
	}
	// 购买阶段用于限制原生付款，单独保存，避免被前端存储写入或同步覆盖。
	return filepath.Join(util.ConfDir, "ai-appstore-purchases.json")
}

func readBuiltinAppStoreAttempts(path string) (map[string]builtinAppStoreAttempt, error) {
	if path == "" {
		return nil, &BuiltinAICloudError{Reason: "SERVICE_UNAVAILABLE"}
	}
	attempts := map[string]builtinAppStoreAttempt{}
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return attempts, nil
	}
	if err != nil || json.Unmarshal(data, &attempts) != nil || attempts == nil {
		return nil, &BuiltinAICloudError{Reason: "SERVICE_UNAVAILABLE"}
	}
	return attempts, nil
}

func writeBuiltinAppStoreAttempts(path string, attempts map[string]builtinAppStoreAttempt) error {
	data, err := json.Marshal(attempts)
	if err != nil || gulu.File.WriteFileSafer(path, data, 0600) != nil {
		return &BuiltinAICloudError{Reason: "SERVICE_UNAVAILABLE"}
	}
	return nil
}

func builtinAppStoreAttemptSlot(userID, product string) string {
	return userID + ":" + product
}

func loadOrCreateBuiltinAppStoreAttempt(path, slot string) (builtinAppStoreAttempt, error) {
	builtinAppStorePurchases.Lock()
	defer builtinAppStorePurchases.Unlock()
	attempts, err := readBuiltinAppStoreAttempts(path)
	if err != nil {
		return builtinAppStoreAttempt{}, err
	}
	if attempt, exists := attempts[slot]; exists {
		return attempt, nil
	}
	attempt := builtinAppStoreAttempt{RequestKey: rand.Text()}
	attempts[slot] = attempt
	return attempt, writeBuiltinAppStoreAttempts(path, attempts)
}

// PrepareBuiltinAIAppStorePurchase 取回此账号和商品未完成的原单，或在首次建单前保存链滴请求键。
func PrepareBuiltinAIAppStorePurchase(ctx context.Context, request apicontract.AIBuiltinAppStoreRequest) (apicontract.AIBuiltinAppStoreOrder, error) {
	session, err := CurrentBuiltinAICloudSession()
	if err != nil {
		return apicontract.AIBuiltinAppStoreOrder{}, err
	}
	if !ValidBuiltinAIRequestKey(request.RequestKey) || request.ProductID == "" || len(request.ProductID) > 100 {
		return apicontract.AIBuiltinAppStoreOrder{}, &BuiltinAICloudError{Reason: "INVALID_REQUEST"}
	}
	path := builtinAppStoreAttemptPath(session.workspace)
	slot := builtinAppStoreAttemptSlot(session.userID, request.ProductID)
	inFlight := path + "\x00" + slot
	builtinAppStorePurchases.Lock()
	if _, exists := builtinAppStorePurchases.preparing[inFlight]; exists {
		builtinAppStorePurchases.Unlock()
		return apicontract.AIBuiltinAppStoreOrder{}, &BuiltinAICloudError{Reason: "REQUEST_IN_PROGRESS"}
	}
	builtinAppStorePurchases.preparing[inFlight] = struct{}{}
	builtinAppStorePurchases.Unlock()
	defer func() {
		builtinAppStorePurchases.Lock()
		delete(builtinAppStorePurchases.preparing, inFlight)
		builtinAppStorePurchases.Unlock()
	}()
	attempt, err := loadOrCreateBuiltinAppStoreAttempt(path, slot)
	if err != nil {
		return apicontract.AIBuiltinAppStoreOrder{}, err
	}
	if attempt.State == builtinAppStoreClosing {
		if !session.cancelAppStoreRecharge(ctx, attempt.Order.ID, attempt.Order.AppAccountToken) {
			return apicontract.AIBuiltinAppStoreOrder{}, &BuiltinAICloudError{Reason: "REQUEST_IN_PROGRESS"}
		}
		attempt, err = loadOrCreateBuiltinAppStoreAttempt(path, slot)
		if err != nil {
			return apicontract.AIBuiltinAppStoreOrder{}, err
		}
		if attempt.State == builtinAppStoreClosing {
			return apicontract.AIBuiltinAppStoreOrder{}, &BuiltinAICloudError{Reason: "SERVICE_UNAVAILABLE"}
		}
	}
	request.RequestKey = attempt.RequestKey
	prepared, err := builtinAICloudJSON[apicontract.AIBuiltinAppStoreRequest, builtinAppStorePreparation](
		ctx, session, "/apis/siyuan/ai/prepareAppStoreRecharge", request)
	if err != nil {
		return apicontract.AIBuiltinAppStoreOrder{}, err
	}
	if prepared.ProductID != request.ProductID || !session.matchesAppStoreToken(prepared.AppAccountToken) ||
		!builtinAppStoreOrderID.MatchString(prepared.ID) || !session.Current() {
		return apicontract.AIBuiltinAppStoreOrder{}, &BuiltinAICloudError{Reason: "ORDER_NOT_PENDING"}
	}
	if err = saveBuiltinAppStorePreparation(path, slot, attempt.RequestKey, prepared, time.Now()); err != nil {
		return apicontract.AIBuiltinAppStoreOrder{}, err
	}
	return prepared.AIBuiltinAppStoreOrder, nil
}

func saveBuiltinAppStorePreparation(path, slot, requestKey string, prepared builtinAppStorePreparation, now time.Time) error {
	builtinAppStorePurchases.Lock()
	defer builtinAppStorePurchases.Unlock()
	attempts, err := readBuiltinAppStoreAttempts(path)
	if err != nil {
		return err
	}
	attempt := attempts[slot]
	if attempt.RequestKey != requestKey || (attempt.Order.ID != "" &&
		(attempt.Order.ID != prepared.ID || attempt.Order.AppAccountToken != prepared.AppAccountToken)) {
		return &BuiltinAICloudError{Reason: "ORDER_NOT_PENDING"}
	}
	switch prepared.OrderState {
	case "CLOSED", "CREDITED", "PAID_UNCREDITED":
		delete(attempts, slot)
		if err = writeBuiltinAppStoreAttempts(path, attempts); err != nil {
			return err
		}
		return &BuiltinAICloudError{Reason: "ORDER_NOT_PENDING"}
	case "PENDING":
		if attempt.State != "" && attempt.State != builtinAppStoreLaunched {
			return &BuiltinAICloudError{Reason: "REQUEST_IN_PROGRESS"}
		}
		if attempt.Order.ID == "" {
			attempt.Order = prepared.AIBuiltinAppStoreOrder
			attempt.ExpiresAt = now.Add(5 * time.Minute).UnixMilli()
			attempts[slot] = attempt
			return writeBuiltinAppStoreAttempts(path, attempts)
		}
		return nil
	default:
		return &BuiltinAICloudError{Reason: "ORDER_NOT_PENDING"}
	}
}

func (session BuiltinAICloudSession) matchesAppStoreToken(token string) bool {
	return len(token) == 36 && token[19] == '0' && strings.ReplaceAll(token[22:], "-", "") == session.userID
}

// AuthorizeBuiltinAIAppStorePurchase 在原生购买前持久化购买已启动状态。
func AuthorizeBuiltinAIAppStorePurchase(id, token, product string) bool {
	if util.Container != util.ContainerIOS {
		return false
	}
	session, err := CurrentBuiltinAICloudSession()
	return err == nil && session.matchesAppStoreToken(token) && session.Current() &&
		advanceBuiltinAppStoreAttempt(session.workspace, session.userID, id, token, product, builtinAppStoreLaunched, time.Now())
}

// ClaimUnlaunchedBuiltinAIAppStorePurchase 为从未获准购买的原单持久化关单意图。
func ClaimUnlaunchedBuiltinAIAppStorePurchase(id, token, product string) bool {
	if util.Container != util.ContainerIOS || len(token) != 36 || token[19] != '0' {
		return false
	}
	userID := strings.ReplaceAll(token[22:], "-", "")
	return advanceBuiltinAppStoreAttempt(util.WorkspaceDir, userID, id, token, product, builtinAppStoreClosing, time.Now())
}

func advanceBuiltinAppStoreAttempt(workspace, userID, id, token, product, state string, now time.Time) bool {
	if id == "" || token == "" {
		return false
	}
	path := builtinAppStoreAttemptPath(workspace)
	slot := builtinAppStoreAttemptSlot(userID, product)
	builtinAppStorePurchases.Lock()
	defer builtinAppStorePurchases.Unlock()
	attempts, err := readBuiltinAppStoreAttempts(path)
	if err != nil {
		return false
	}
	attempt := attempts[slot]
	if attempt.Order.ID != id || attempt.Order.AppAccountToken != token || attempt.State != "" ||
		(state == builtinAppStoreLaunched && now.UnixMilli() >= attempt.ExpiresAt) {
		return false
	}
	attempt.State = state
	attempts[slot] = attempt
	return writeBuiltinAppStoreAttempts(path, attempts) == nil
}

func (session BuiltinAICloudSession) updateBuiltinAppStoreCancellation(id, token string, confirmed bool) error {
	path := builtinAppStoreAttemptPath(session.workspace)
	builtinAppStorePurchases.Lock()
	defer builtinAppStorePurchases.Unlock()
	attempts, err := readBuiltinAppStoreAttempts(path)
	if err != nil {
		return err
	}
	for slot, attempt := range attempts {
		if slot == builtinAppStoreAttemptSlot(session.userID, attempt.Order.ProductID) && attempt.Order.ID == id &&
			(attempt.Order.AppAccountToken == token || (confirmed && token == "")) {
			if confirmed {
				delete(attempts, slot)
			} else {
				attempt.State = builtinAppStoreClosing
				attempts[slot] = attempt
			}
			return writeBuiltinAppStoreAttempts(path, attempts)
		}
	}
	return nil
}

// GetBuiltinAIRecharge 查询本账号原单。服务端确认终态后，解除 iOS 本地购买占用。
func GetBuiltinAIRecharge(ctx context.Context, request apicontract.AIBuiltinRechargeRequest) (apicontract.AIBuiltinRecharge, error) {
	session, err := CurrentBuiltinAICloudSession()
	if err != nil {
		return apicontract.AIBuiltinRecharge{}, err
	}
	return session.getBuiltinAIRecharge(ctx, request, "")
}

// RefreshBuiltinAIAppStoreRecharge 为原生购买管理器核实当前账号的原付款单。
func RefreshBuiltinAIAppStoreRecharge(ctx context.Context, id, token string) string {
	if util.Container != util.ContainerIOS || !builtinAppStoreOrderID.MatchString(id) {
		return ""
	}
	session, err := CurrentBuiltinAICloudSession()
	if err != nil || !session.matchesAppStoreToken(token) || !session.Current() {
		return ""
	}
	bill, err := session.getBuiltinAIRecharge(ctx, apicontract.AIBuiltinRechargeRequest{ID: id}, token)
	if err != nil || !session.Current() || bill.ID != id || bill.PaymentChannel != "appstore" {
		return ""
	}
	return bill.OrderState
}

func (session BuiltinAICloudSession) getBuiltinAIRecharge(ctx context.Context, request apicontract.AIBuiltinRechargeRequest,
	token string) (apicontract.AIBuiltinRecharge, error) {
	bill, err := builtinAICloudJSON[apicontract.AIBuiltinRechargeRequest, apicontract.AIBuiltinRecharge](
		ctx, session, "/apis/siyuan/ai/getRecharge", request)
	if util.Container == util.ContainerIOS && err == nil && isTerminalBuiltinAIAppStoreBill(bill, request.ID) {
		if clearErr := session.updateBuiltinAppStoreCancellation(bill.ID, token, true); clearErr != nil && token != "" {
			return bill, clearErr
		}
	}
	return bill, err
}

func isTerminalBuiltinAIAppStoreBill(bill apicontract.AIBuiltinRecharge, id string) bool {
	if bill.ID != id || !builtinAppStoreOrderID.MatchString(id) || bill.PaymentChannel != "appstore" {
		return false
	}
	switch bill.OrderState {
	case "CLOSED", "CREDITED", "PAID_UNCREDITED":
		return true
	}
	return false
}
