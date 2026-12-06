// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package mobile

import (
	"context"

	"github.com/siyuan-note/siyuan/kernel/model"
)

// CancelAIAppStoreRecharge 转发 StoreKit 对原付款单的明确取消结果。
func CancelAIAppStoreRecharge(orderID, appAccountToken string) bool {
	return model.CancelBuiltinAIAppStoreRecharge(context.Background(), orderID, appAccountToken)
}

// AuthorizeAIAppStorePurchase 在 StoreKit 购买前消耗当前账号对应原单的许可。
func AuthorizeAIAppStorePurchase(orderID, appAccountToken, productID string) bool {
	return model.AuthorizeBuiltinAIAppStorePurchase(orderID, appAccountToken, productID)
}

// ClaimUnlaunchedAIAppStorePurchase 锁定已知尚未进入 StoreKit 的原单，防止后续购买与关单并发。
func ClaimUnlaunchedAIAppStorePurchase(orderID, appAccountToken, productID string) bool {
	return model.ClaimUnlaunchedBuiltinAIAppStorePurchase(orderID, appAccountToken, productID)
}

// RefreshAIAppStoreRecharge 查询当前账号原付款单的状态。
func RefreshAIAppStoreRecharge(orderID, appAccountToken string) string {
	return model.RefreshBuiltinAIAppStoreRecharge(context.Background(), orderID, appAccountToken)
}
