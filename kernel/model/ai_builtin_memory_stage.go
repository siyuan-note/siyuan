// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/sashabaranov/go-openai"
	"github.com/siyuan-note/siyuan/kernel/util"
)

const (
	builtinMemoryStageLifetime = 2 * time.Hour
	builtinMemoryStageCapacity = 128
	builtinMemoryStageMaxText  = 128 << 10
	builtinMemoryStageMaxFile  = 8 * builtinMemoryStageMaxText
)

var builtinMemoryStageFiles = struct {
	sync.Mutex
	active map[string]struct{}
}{active: map[string]struct{}{}}

var errBuiltinMemoryStageOutputUnavailable = errors.New("memory stage ended but its local response is unavailable")

type builtinMemoryStageCheckpoint struct {
	Fingerprint string `json:"fingerprint"`
	Response    string `json:"response,omitempty"`
}

func builtinMemoryStageDigest(secret, domain string, parts ...string) []byte {
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = fmt.Fprint(mac, domain, "\x00")
	for _, part := range parts {
		_, _ = fmt.Fprint(mac, len(part), ":", part)
	}
	return mac.Sum(nil)
}

func completeBuiltinMemoryStage(ctx context.Context, round BuiltinAIRound, operation, stage, prompt string) (string, error) {
	if err := builtinMemoryStageAllowed(ctx, round); err != nil {
		return "", err
	}
	if operation == "" || stage == "" || strings.TrimSpace(prompt) == "" || round.MaxOutputTokens <= 0 ||
		round.Session.config.CookieKey == "" || util.WorkspaceDir == "" || util.TempDir == "" {
		return "", &BuiltinAICloudError{Reason: "INVALID_REQUEST"}
	}
	secret := round.Session.config.CookieKey
	scope := builtinMemoryStageDigest(secret, "memory-stage-scope-v1", util.WorkspaceDir, round.Session.userID)
	requestHash := hex.EncodeToString(builtinMemoryStageDigest(string(scope), "memory-stage-key-v1", operation, stage))
	fingerprint := hex.EncodeToString(builtinMemoryStageDigest(string(scope), "memory-stage-input-v1",
		BuiltinAIDisclosure, strconv.FormatUint(round.StatusVersion, 10), round.ReasoningEffort,
		strconv.Itoa(round.MaxOutputTokens), memorySystemPrompt, prompt))
	round.RequestKey = "memory:" + requestHash

	dir := filepath.Join(util.TempDir, "ai-memory-stages")
	path := filepath.Join(dir, requestHash+".checkpoint")
	builtinMemoryStageFiles.Lock()
	if _, exists := builtinMemoryStageFiles.active[path]; exists {
		builtinMemoryStageFiles.Unlock()
		return "", &BuiltinAICloudError{Reason: "REQUEST_IN_PROGRESS"}
	}
	builtinMemoryStageFiles.active[path] = struct{}{}
	builtinMemoryStageFiles.Unlock()
	defer func() {
		builtinMemoryStageFiles.Lock()
		delete(builtinMemoryStageFiles.active, path)
		builtinMemoryStageFiles.Unlock()
	}()

	key := builtinMemoryStageDigest(string(scope), "memory-stage-checkpoint-key-v1")
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", err
	}
	seal, err := cipher.NewGCMWithRandomNonce(block)
	if err != nil {
		return "", err
	}
	checkpoint, err := readBuiltinMemoryStage(path, round.RequestKey, seal)
	if err != nil {
		return "", errors.New("memory stage checkpoint could not be read")
	}
	if checkpoint != nil && checkpoint.Fingerprint != fingerprint {
		return "", errors.New("memory stage input changed; start a new task")
	}
	if checkpoint != nil && checkpoint.Response != "" {
		if err = builtinMemoryStageAllowed(ctx, round); err != nil {
			return "", err
		}
		return checkpoint.Response, nil
	}

	// 先查原键；即使本地记录已淘汰，也不能重新发送已受理的阶段。
	if err = checkBuiltinMemoryStageReceipt(ctx, round); err != nil {
		return "", err
	}

	if err = builtinMemoryStageAllowed(ctx, round); err != nil {
		return "", err
	}
	// 先持久化指纹，再发送外部请求；指纹不保存任何输入正文。
	if checkpoint == nil {
		checkpoint = &builtinMemoryStageCheckpoint{Fingerprint: fingerprint}
		if err = writeBuiltinMemoryStage(path, round.RequestKey, seal, checkpoint); err != nil {
			return "", errors.New("memory stage checkpoint could not be saved")
		}
	}
	client := NewBuiltinAIProviderClient(func(callCtx context.Context, _ openai.ChatCompletionRequest) (BuiltinAIRound, error) {
		if checkErr := builtinMemoryStageAllowed(callCtx, round); checkErr != nil {
			return BuiltinAIRound{}, checkErr
		}
		if checkErr := observeBuiltinMemoryStage(callCtx, round.RequestKey); checkErr != nil {
			return BuiltinAIRound{}, checkErr
		}
		return round, nil
	})
	provider, selection := BuiltinAIProviderModel()
	content, err := callMemoryModel(ctx, client, provider.Protocol, selection.Name, round.MaxOutputTokens, round.ReasoningEffort, prompt)
	if err != nil {
		switch BuiltinAIErrorReason(err) {
		case "SETTLEMENT_PENDING", "STREAM_INTERRUPTED", "REQUEST_ALREADY_ACCEPTED":
			if ctx.Err() == nil {
				receiptErr := checkBuiltinMemoryStageReceipt(ctx, round)
				if errors.Is(receiptErr, errBuiltinMemoryStageOutputUnavailable) || BuiltinAIErrorReason(receiptErr) == "SETTLEMENT_PENDING" {
					return "", receiptErr
				}
			}
		}
		return "", err
	}
	if strings.TrimSpace(content) == "" || len(content) > builtinMemoryStageMaxText {
		return "", memoryModelError(456)
	}
	if err = builtinMemoryStageAllowed(ctx, round); err != nil {
		return "", err
	}
	checkpoint.Response = content
	if err = writeBuiltinMemoryStage(path, round.RequestKey, seal, checkpoint); err != nil {
		return "", errors.New("memory stage response checkpoint could not be saved")
	}
	return checkpoint.Response, nil
}

func checkBuiltinMemoryStageReceipt(ctx context.Context, round BuiltinAIRound) error {
	receipt, err := round.Session.Lookup(ctx, round.RequestKey)
	if err != nil {
		if BuiltinAIErrorReason(err) == "REQUEST_NOT_FOUND" {
			return nil
		}
		return err
	}
	if receipt.RequestID == "" || receipt.RequestKey != round.RequestKey {
		return &BuiltinAICloudError{Reason: "INVALID_STREAM"}
	}
	if receipt.Terminal {
		return errBuiltinMemoryStageOutputUnavailable
	}
	return &BuiltinAICloudError{Reason: "SETTLEMENT_PENDING"}
}

func builtinMemoryStageAllowed(ctx context.Context, round BuiltinAIRound) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if util.ReadOnly {
		return &BuiltinAICloudError{Reason: "FORBIDDEN"}
	}
	if !round.Session.Current() {
		return &BuiltinAICloudError{Reason: "STATUS_CHANGED"}
	}
	if op, _ := ctx.Value(builtinMemoryOperationContextKey{}).(*builtinMemoryOperation); op != nil {
		return op.check(Conf.LoadAI())
	}
	return nil
}

func readBuiltinMemoryStage(path, requestKey string, seal cipher.AEAD) (*builtinMemoryStageCheckpoint, error) {
	file, err := os.Open(path)
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return nil, err
	}
	if time.Since(info.ModTime()) >= builtinMemoryStageLifetime {
		return nil, nil
	}
	data, err := io.ReadAll(io.LimitReader(file, builtinMemoryStageMaxFile+1))
	if err != nil {
		return nil, err
	}
	if len(data) > builtinMemoryStageMaxFile {
		return nil, errors.New("memory stage checkpoint too large")
	}
	plain, err := seal.Open(nil, nil, data, []byte(requestKey))
	if err != nil {
		return nil, err
	}
	var checkpoint builtinMemoryStageCheckpoint
	if err = json.Unmarshal(plain, &checkpoint); err != nil || checkpoint.Fingerprint == "" ||
		len(checkpoint.Response) > builtinMemoryStageMaxText {
		return nil, errors.New("invalid memory stage checkpoint")
	}
	return &checkpoint, nil
}

func writeBuiltinMemoryStage(path, requestKey string, seal cipher.AEAD, checkpoint *builtinMemoryStageCheckpoint) error {
	data, err := json.Marshal(checkpoint)
	if err != nil {
		return err
	}
	dir := filepath.Dir(path)
	builtinMemoryStageFiles.Lock()
	defer builtinMemoryStageFiles.Unlock()
	if err = os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	if err = pruneBuiltinMemoryStages(dir, path); err != nil {
		return err
	}
	// 检查点按工作空间和账号派生的密钥加密，位于配置导出和文档同步之外。
	return atomicWriteFile(path, seal.Seal(nil, nil, data, []byte(requestKey)))
}

func pruneBuiltinMemoryStages(dir, keep string) error {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return err
	}
	var inactive []os.FileInfo
	retained := 0
	kept := false
	for _, entry := range entries {
		checkpoint := strings.HasSuffix(entry.Name(), ".checkpoint")
		temporary := strings.Contains(entry.Name(), ".checkpoint.") && strings.HasSuffix(entry.Name(), ".tmp")
		if !entry.Type().IsRegular() || (!checkpoint && !temporary) {
			continue
		}
		path := filepath.Join(dir, entry.Name())
		if _, busy := builtinMemoryStageFiles.active[path]; busy {
			kept = kept || path == keep
			retained++
			continue
		}
		info, statErr := entry.Info()
		if statErr != nil {
			return statErr
		}
		if time.Since(info.ModTime()) >= builtinMemoryStageLifetime {
			if err = os.Remove(path); err != nil && !os.IsNotExist(err) {
				return err
			}
			continue
		}
		if checkpoint {
			inactive = append(inactive, info)
		}
	}
	if !kept {
		retained++
	}
	if retained > builtinMemoryStageCapacity {
		return errors.New("memory stage checkpoint capacity reached")
	}
	excess := retained + len(inactive) - builtinMemoryStageCapacity
	if excess <= 0 {
		return nil
	}
	slices.SortFunc(inactive, func(a, b os.FileInfo) int { return a.ModTime().Compare(b.ModTime()) })
	for _, info := range inactive[:excess] {
		if err = os.Remove(filepath.Join(dir, info.Name())); err != nil && !os.IsNotExist(err) {
			return err
		}
	}
	return nil
}
