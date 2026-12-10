// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"strconv"
	"strings"

	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/util"
)

const builtinAutomaticOCRScopeKey = "builtinAI.automaticOCR"
const builtinAutomaticOCRScopeVersion = "ordinaryWorkspaceImages-v1"

func (session BuiltinAICloudSession) automaticOCRSignature(version uint64, effort string) string {
	if session.config == nil || session.config.CookieKey == "" {
		return ""
	}
	mac := hmac.New(sha256.New, []byte(session.config.CookieKey))
	_, _ = fmt.Fprintf(mac, "%s\x00%s\x00%s\x00%s\x00%d\x00%s",
		builtinAutomaticOCRScopeVersion, BuiltinAIDisclosure, session.workspace, session.userID, version, effort)
	return hex.EncodeToString(mac.Sum(nil))
}

func SaveBuiltinAutomaticOCRScope(round BuiltinAIRound) error {
	if !round.Session.Current() {
		return &BuiltinAICloudError{Reason: "STATUS_CHANGED"}
	}
	signature := round.Session.automaticOCRSignature(round.StatusVersion, round.ReasoningEffort)
	if signature == "" {
		return &BuiltinAICloudError{Reason: "FORBIDDEN"}
	}
	_, err := SetLocalStorageVals(map[string]any{
		builtinAutomaticOCRScopeKey: strconv.FormatUint(round.StatusVersion, 10) + ":" + signature,
	})
	return err
}

func (session BuiltinAICloudSession) automaticOCRScope(effort string) (uint64, string, bool) {
	local, err := getLocalStorageWithError()
	if err != nil {
		return 0, "", false
	}
	value, _ := local[builtinAutomaticOCRScopeKey].(string)
	rawVersion, expected, found := strings.Cut(value, ":")
	version, err := strconv.ParseUint(rawVersion, 10, 64)
	if !found || err != nil {
		return 0, "", false
	}
	actual := session.automaticOCRSignature(version, effort)
	return version, actual, actual != "" && hmac.Equal([]byte(actual), []byte(expected))
}

func HasBuiltinAutomaticOCRScope(effort string) bool {
	effort, supported := BuiltinAIReasoningEffort(effort)
	session, err := CurrentBuiltinAICloudSession()
	if !supported || err != nil {
		return false
	}
	_, _, authorized := session.automaticOCRScope(effort)
	return authorized
}

func RevokeBuiltinAutomaticOCRScope() error {
	local, err := getLocalStorageWithError()
	if err != nil {
		return err
	}
	if _, exists := local[builtinAutomaticOCRScopeKey]; !exists {
		return nil
	}
	return RemoveLocalStorageVals([]string{builtinAutomaticOCRScopeKey})
}

func builtinAutomaticOCRRound(ctx context.Context, value conf.OCR, path string, image util.PreparedImage) (BuiltinAIRound, error) {
	if !automaticOCRMatches(value) {
		return BuiltinAIRound{}, &BuiltinAICloudError{Reason: "FORBIDDEN"}
	}
	effort, supported := BuiltinAIReasoningEffort(value.ReasoningEffort)
	session, err := CurrentBuiltinAICloudSession()
	if !supported || err != nil {
		return BuiltinAIRound{}, &BuiltinAICloudError{Reason: "FORBIDDEN"}
	}
	version, signature, authorized := session.automaticOCRScope(effort)
	if !authorized {
		return BuiltinAIRound{}, &BuiltinAICloudError{Reason: "FORBIDDEN"}
	}
	account, err := session.Account(ctx)
	if err != nil {
		return BuiltinAIRound{}, err
	}
	if account.AccountStatus != 1 || account.StatusVersion != version || account.Limits == nil || account.Limits.MaxOutputTokens <= 0 {
		return BuiltinAIRound{}, &BuiltinAICloudError{Reason: "STATUS_CHANGED"}
	}
	if !automaticOCRMatches(value) {
		return BuiltinAIRound{}, &BuiltinAICloudError{Reason: "FORBIDDEN"}
	}
	// 同一工作空间图片和作用域的后台重试复用原键，不保存图片或正文。
	mac := hmac.New(sha256.New, []byte(signature))
	_, _ = io.WriteString(mac, path+"\x00"+image.MIMEType+"\x00")
	_, _ = mac.Write(image.Data)
	return BuiltinAIRound{
		Session: session, StatusVersion: version, RequestKey: "ocr:" + hex.EncodeToString(mac.Sum(nil)),
		ReasoningEffort: effort, MaxOutputTokens: account.Limits.MaxOutputTokens, Limits: *account.Limits,
		BeforeSend: func() error {
			if err := ctx.Err(); err != nil {
				return err
			}
			if !session.Current() {
				return &BuiltinAICloudError{Reason: "STATUS_CHANGED"}
			}
			if util.ReadOnly || !automaticOCRMatches(value) || IsEncryptedOCRAsset(path) {
				return &BuiltinAICloudError{Reason: "FORBIDDEN"}
			}
			currentVersion, currentSignature, authorized := session.automaticOCRScope(effort)
			if !authorized {
				return &BuiltinAICloudError{Reason: "FORBIDDEN"}
			}
			if currentVersion != version || !hmac.Equal([]byte(currentSignature), []byte(signature)) {
				return &BuiltinAICloudError{Reason: "STATUS_CHANGED"}
			}
			return nil
		},
	}, nil
}

func BuiltinOCRAvailability(ctx context.Context, reasoningEffort string) (visible, automatic bool) {
	session, err := CurrentBuiltinAICloudSession()
	if err != nil {
		return false, false
	}
	account, err := session.Account(ctx)
	if err != nil || account.AccountStatus != 1 {
		return false, false
	}
	effort, supported := BuiltinAIReasoningEffort(reasoningEffort)
	version, _, authorized := session.automaticOCRScope(effort)
	return true, supported && authorized && account.StatusVersion == version
}
