// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"time"

	"github.com/siyuan-note/siyuan/kernel/util"
)

// CloudMCPAccount 在同一把锁下读取区域和账号，避免切换区域时将旧令牌发送到另一区域。
func CloudMCPAccount() (server, uid, token string, subscriber bool) {
	cloudAccountMu.Lock()
	defer cloudAccountMu.Unlock()
	if Conf == nil || builtinAICloudAuthBusy.Load() || Conf.CloudRegion != util.CurrentCloudRegion {
		return
	}
	server = util.GetCloudServer()
	Conf.userLock.RLock()
	defer Conf.userLock.RUnlock()
	u := Conf.User
	if u != nil && Conf.builtinAIUserRegion == Conf.CloudRegion {
		uid, token = u.UserId, u.UserToken
		subscriber = (u.UserSiYuanProExpireTime == -1 || u.UserSiYuanProExpireTime > float64(time.Now().UnixMilli())) && u.UserSiYuanSubscriptionStatus == 0
	}
	return
}
