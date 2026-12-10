// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"context"
	"time"

	"github.com/siyuan-note/siyuan/kernel/util"
)

type builtinAIAppStoreCancellation struct {
	ID              string `json:"id"`
	AppAccountToken string `json:"appAccountToken"`
}

type builtinAIAppStoreCancelledOrder struct {
	ID         string `json:"id"`
	OrderState string `json:"orderState"`
}

// CancelBuiltinAIAppStoreRecharge 关闭 StoreKit 已明确取消的本账号原单。
func CancelBuiltinAIAppStoreRecharge(ctx context.Context, orderID, appAccountToken string) bool {
	if util.Container != util.ContainerIOS {
		return false
	}
	session, err := CurrentBuiltinAICloudSession()
	return err == nil && session.cancelAppStoreRecharge(ctx, orderID, appAccountToken)
}

func (session BuiltinAICloudSession) cancelAppStoreRecharge(ctx context.Context, orderID, appAccountToken string) bool {
	if !builtinAppStoreOrderID.MatchString(orderID) || !session.matchesAppStoreToken(appAccountToken) || !session.Current() ||
		session.updateBuiltinAppStoreCancellation(orderID, appAccountToken, false) != nil {
		return false
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	order, err := builtinAICloudJSON[builtinAIAppStoreCancellation, builtinAIAppStoreCancelledOrder](ctx, session,
		"/apis/siyuan/ai/cancelAppStoreRecharge", builtinAIAppStoreCancellation{
			ID: orderID, AppAccountToken: appAccountToken,
		})
	done := err == nil && order.ID == orderID &&
		(order.OrderState == "CLOSED" || order.OrderState == "CREDITED" || order.OrderState == "PAID_UNCREDITED")
	return done && session.updateBuiltinAppStoreCancellation(orderID, appAccountToken, true) == nil
}
