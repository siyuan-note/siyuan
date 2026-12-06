// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/memory"
	"github.com/siyuan-note/siyuan/kernel/util"
)

const builtinMemoryScopeKey = "builtinAI.automaticMemory"
const builtinMemoryScopeVersion = "committedConversationsAndOverview-v1"

func UsesBuiltinMemoryModel(cfg *conf.AI) bool {
	return cfg != nil && cfg.Memory != nil && cfg.Memory.ModelID == BuiltinAIModelID
}

func (session BuiltinAICloudSession) matchesMemoryModel(value *conf.BuiltinAIDefault, statusVersion uint64) bool {
	if value == nil || session.config == nil {
		return false
	}
	system := session.config.System.Load()
	return system != nil && value.ModelID == BuiltinAIModelID && value.UserID == session.userID &&
		value.CloudRegion == 0 && value.WorkspaceDir == session.workspace && value.DeviceID == system.ID &&
		value.StatusVersion == statusVersion
}

func validateSelectedMemoryModel(cfg *conf.AI) error {
	if !UsesBuiltinMemoryModel(cfg) {
		return cfg.ValidateMemoryModel()
	}
	if _, supported := BuiltinAIReasoningEffort(cfg.Memory.ReasoningEffort); !cfg.Memory.Enabled || !supported {
		return &BuiltinAICloudError{Reason: "MODEL_UNAVAILABLE"}
	}
	return nil
}

type builtinManualMemoryContextKey struct{}

type builtinManualMemoryConsent struct {
	round  BuiltinAIRound
	digest [32]byte
}

func ContextWithBuiltinMemoryConsent(ctx context.Context, round BuiltinAIRound, digest [32]byte) context.Context {
	return context.WithValue(ctx, builtinManualMemoryContextKey{}, builtinManualMemoryConsent{round: round, digest: digest})
}

func builtinMemoryInputDigest(req apicontract.AIMemoryMaintainRequest, sources []memory.Source) [32]byte {
	req.AIBuiltinMemoryConsent = apicontract.AIBuiltinMemoryConsent{}
	data, _ := json.Marshal(struct {
		Request apicontract.AIMemoryMaintainRequest
		Sources []memory.Source
	}{req, sources})
	return sha256.Sum256(data)
}

// PreviewBuiltinMemoryMaintain 读取与实际维护相同的来源快照，供界面在发送前展示。
func PreviewBuiltinMemoryMaintain(ctx context.Context, req apicontract.AIMemoryMaintainRequest) ([32]byte, string, string, error) {
	cfg := Conf.LoadAI()
	if err := memoryWriteAllowed(); err != nil {
		return [32]byte{}, "", "", err
	}
	if !UsesBuiltinMemoryModel(cfg) || validateSelectedMemoryModel(cfg) != nil {
		return [32]byte{}, "", "", &BuiltinAICloudError{Reason: "MODEL_UNAVAILABLE"}
	}
	sources, err := memoryMaintainSources(newMemoryReadScope(ctx), req, false)
	if err != nil {
		return [32]byte{}, "", "", err
	}
	preview := []string{req.Text}
	for _, source := range sources {
		if source.Kind != "user" {
			preview = append(preview, source.Evidence)
		}
	}
	return builtinMemoryInputDigest(req, sources), strings.TrimSpace(strings.Join(preview, "\n\n")), cfg.Memory.ReasoningEffort, nil
}

func builtinMemoryTranslationDigest(req apicontract.AIMemoryTranslateRequest) [32]byte {
	req.AIBuiltinMemoryConsent = apicontract.AIBuiltinMemoryConsent{}
	data, _ := json.Marshal(req)
	return sha256.Sum256(data)
}

// PreviewBuiltinMemoryTranslate 只允许预览当前语言与有效概览。
func PreviewBuiltinMemoryTranslate(ctx context.Context, req apicontract.AIMemoryTranslateRequest) ([32]byte, string, string, error) {
	cfg, err := memoryTranslationAllowed(req)
	if err != nil {
		return [32]byte{}, "", "", err
	}
	if !UsesBuiltinMemoryModel(cfg) {
		return [32]byte{}, "", "", &BuiltinAICloudError{Reason: "MODEL_UNAVAILABLE"}
	}
	if err = validateMemoryTranslation(ctx, req, util.DataDir, memoryConfigHash(cfg)); err != nil {
		return [32]byte{}, "", "", err
	}
	return builtinMemoryTranslationDigest(req), req.Memory, cfg.Memory.ReasoningEffort, nil
}

func (session BuiltinAICloudSession) memoryScopeSignature(version uint64, effort string) string {
	if session.config == nil || session.config.CookieKey == "" {
		return ""
	}
	mac := hmac.New(sha256.New, []byte(session.config.CookieKey))
	_, _ = fmt.Fprintf(mac, "%s\x00%s\x00%s\x00%s\x00%d\x00%s",
		builtinMemoryScopeVersion, BuiltinAIDisclosure, session.workspace, session.userID, version, effort)
	return hex.EncodeToString(mac.Sum(nil))
}

func SaveBuiltinAutomaticMemoryScope(round BuiltinAIRound) error {
	if !round.Session.Current() {
		return &BuiltinAICloudError{Reason: "STATUS_CHANGED"}
	}
	signature := round.Session.memoryScopeSignature(round.StatusVersion, round.ReasoningEffort)
	if signature == "" {
		return &BuiltinAICloudError{Reason: "FORBIDDEN"}
	}
	_, err := SetLocalStorageVals(map[string]any{
		builtinMemoryScopeKey: strconv.FormatUint(round.StatusVersion, 10) + ":" + signature,
	})
	return err
}

func (session BuiltinAICloudSession) memoryScope(effort string) (uint64, bool) {
	local, err := getLocalStorageWithError()
	if err != nil {
		return 0, false
	}
	value, _ := local[builtinMemoryScopeKey].(string)
	versionText, expected, found := strings.Cut(value, ":")
	version, err := strconv.ParseUint(versionText, 10, 64)
	if !found || err != nil {
		return 0, false
	}
	actual := session.memoryScopeSignature(version, effort)
	return version, actual != "" && hmac.Equal([]byte(actual), []byte(expected))
}

func revokeBuiltinMemoryScopeOnChange(previous, next *conf.AI) {
	if UsesBuiltinMemoryModel(previous) && previous.Memory.Enabled &&
		(!UsesBuiltinMemoryModel(next) || !next.Memory.Enabled) {
		_ = RemoveLocalStorageVals([]string{builtinMemoryScopeKey})
	}
}

type builtinMemoryOperationContextKey struct{}
type builtinMemoryStageCheckKey struct{}

func withBuiltinMemoryStageCheck(ctx context.Context, check func() error) context.Context {
	operation, _ := ctx.Value(builtinMemoryOperationContextKey{}).(*builtinMemoryOperation)
	if operation == nil {
		return ctx
	}
	previous, _ := ctx.Value(builtinMemoryStageCheckKey{}).(func() error)
	if previous != nil {
		next := check
		check = func() error {
			if err := previous(); err != nil {
				return err
			}
			return next()
		}
	}
	return context.WithValue(ctx, builtinMemoryStageCheckKey{}, check)
}

type builtinMemoryOperation struct {
	round     BuiltinAIRound
	name      string
	automatic bool

	mu        sync.Mutex
	latestKey string
	cancelled bool
}

func (op *builtinMemoryOperation) context(ctx context.Context) context.Context {
	if op == nil {
		return ctx
	}
	return context.WithValue(ctx, builtinMemoryOperationContextKey{}, op)
}

func newBuiltinManualMemoryOperation(ctx context.Context, cfg *conf.AI, name string, digest [32]byte) (*builtinMemoryOperation, error) {
	consent, ok := ctx.Value(builtinManualMemoryContextKey{}).(builtinManualMemoryConsent)
	effort, valid := BuiltinAIReasoningEffort(cfg.Memory.ReasoningEffort)
	if !ok || consent.digest != digest || !consent.round.Session.Current() || !valid || consent.round.ReasoningEffort != effort {
		return nil, &BuiltinAICloudError{Reason: "FORBIDDEN"}
	}
	if !consent.round.Session.matchesMemoryModel(cfg.Memory.BuiltinDefault, consent.round.StatusVersion) {
		return nil, &BuiltinAICloudError{Reason: "STATUS_CHANGED"}
	}
	return &builtinMemoryOperation{round: consent.round, name: name}, nil
}

func newBuiltinAutomaticMemoryOperation(cfg *conf.AI, name string) *builtinMemoryOperation {
	if !UsesBuiltinMemoryModel(cfg) || validateSelectedMemoryModel(cfg) != nil {
		return nil
	}
	session, err := CurrentBuiltinAICloudSession()
	if err != nil {
		return nil
	}
	effort, _ := BuiltinAIReasoningEffort(cfg.Memory.ReasoningEffort)
	version, authorized := session.memoryScope(effort)
	if !authorized || !session.matchesMemoryModel(cfg.Memory.BuiltinDefault, version) {
		return nil
	}
	return &builtinMemoryOperation{
		round: BuiltinAIRound{Session: session, StatusVersion: version, ReasoningEffort: effort},
		name:  name, automatic: true,
	}
}

func (op *builtinMemoryOperation) check(cfg *conf.AI) error {
	if op == nil || !op.round.Session.Current() || !UsesBuiltinMemoryModel(cfg) || validateSelectedMemoryModel(cfg) != nil {
		return &BuiltinAICloudError{Reason: "FORBIDDEN"}
	}
	effort, _ := BuiltinAIReasoningEffort(cfg.Memory.ReasoningEffort)
	if effort != op.round.ReasoningEffort || !op.round.Session.matchesMemoryModel(cfg.Memory.BuiltinDefault, op.round.StatusVersion) {
		return &BuiltinAICloudError{Reason: "STATUS_CHANGED"}
	}
	if op.automatic {
		version, allowed := op.round.Session.memoryScope(effort)
		if !allowed || version != op.round.StatusVersion {
			return &BuiltinAICloudError{Reason: "FORBIDDEN"}
		}
	}
	op.mu.Lock()
	defer op.mu.Unlock()
	if op.cancelled {
		return context.Canceled
	}
	return nil
}

func (op *builtinMemoryOperation) runStage(ctx context.Context, cfg *conf.AI, stage, prompt string) (string, error) {
	if err := op.check(cfg); err != nil {
		return "", err
	}
	round := op.round
	account, err := round.Session.Account(ctx)
	if err != nil {
		return "", err
	}
	if account.AccountStatus != 1 || account.StatusVersion != round.StatusVersion || account.Limits == nil ||
		account.Limits.MaxOutputTokens <= 0 {
		return "", &BuiltinAICloudError{Reason: "STATUS_CHANGED"}
	}
	if err := op.check(Conf.LoadAI()); err != nil {
		return "", err
	}
	check, _ := ctx.Value(builtinMemoryStageCheckKey{}).(func() error)
	if check != nil {
		if err := check(); err != nil {
			return "", err
		}
	}
	round.Limits = *account.Limits
	round.MaxOutputTokens = min(8192, account.Limits.MaxOutputTokens)
	operation := op.name
	if operation == "" {
		operation = "overview:" + memoryHash([]byte(prompt))
	}
	raw, err := completeBuiltinMemoryStage(ctx, round, operation, stage, prompt)
	if err == nil {
		err = op.check(Conf.LoadAI())
	}
	if err == nil && check != nil {
		err = check()
	}
	return raw, err
}

func observeBuiltinMemoryStage(ctx context.Context, requestKey string) error {
	op, _ := ctx.Value(builtinMemoryOperationContextKey{}).(*builtinMemoryOperation)
	if op == nil {
		return ctx.Err()
	}
	if err := op.check(Conf.LoadAI()); err != nil {
		return err
	}
	if check, _ := ctx.Value(builtinMemoryStageCheckKey{}).(func() error); check != nil {
		if err := check(); err != nil {
			return err
		}
	}
	op.mu.Lock()
	defer op.mu.Unlock()
	if op.cancelled || ctx.Err() != nil {
		return context.Canceled
	}
	op.latestKey = requestKey
	return nil
}

// stopBuiltinMemoryOperation 先登记用户停止，再以同一个阶段键请求云端取消。
func stopBuiltinMemoryOperation(op *builtinMemoryOperation, cancel context.CancelFunc) {
	defer cancel()
	if op == nil {
		return
	}
	op.mu.Lock()
	op.cancelled = true
	key := op.latestKey
	op.mu.Unlock()
	if key == "" || !op.round.Session.Current() {
		return
	}
	ctx, done := context.WithTimeout(context.Background(), 3*time.Second)
	defer done()
	_, _ = op.round.Session.Cancel(ctx, apicontract.AIBuiltinLookupRequest{RequestKey: key})
}

func builtinMemoryTaskOwner(session BuiltinAICloudSession) string {
	return memoryHash([]byte(session.workspace + "\x00" + session.userID))
}

func builtinMemoryTaskKey(dataDir, id, owner string) string {
	if owner == "" {
		return dataDir + "\x00" + id
	}
	return dataDir + "\x00builtin\x00" + owner + "\x00" + id
}

func currentBuiltinMemoryTaskOwner() string {
	session, err := CurrentBuiltinAICloudSession()
	if err != nil {
		return ""
	}
	return builtinMemoryTaskOwner(session)
}

func checkBuiltinMemoryCandidates(ctx context.Context, entries []memory.Entry) error {
	validationCtx := newMemoryReadScope(ctx)
	store := aiMemoryStore()
	for _, candidate := range entries {
		current, err := store.Get(validationCtx, candidate.Record.ID)
		if err != nil || current.Revision != candidate.Revision || !validateMemorySources(validationCtx, candidate.Record) {
			return errors.New("memory candidate sources changed; please retry")
		}
	}
	return nil
}
