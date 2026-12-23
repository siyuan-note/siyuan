// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"slices"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/sashabaranov/go-openai"
	"github.com/siyuan-note/siyuan/kernel/agent"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func builtinAIFailure[Request, Data any](endpoint apicontract.Endpoint[Request, Data], err error, data Data,
	setFailure func(*Data, apicontract.AIBuiltinFailure)) apicontract.Response[Data] {
	failure := apicontract.AIBuiltinFailure{Reason: model.BuiltinAIErrorReason(err)}
	var cloudError *model.BuiltinAICloudError
	if errors.As(err, &cloudError) {
		failure.RetryAfterSeconds = cloudError.RetryAfterSeconds
	}
	setFailure(&data, failure)
	return endpoint.FailureWithData(-1, failure.Reason, data)
}

func builtinAIResult[Request, Data any](endpoint apicontract.Endpoint[Request, Data], data Data, err error,
	setFailure func(*Data, apicontract.AIBuiltinFailure)) apicontract.Response[Data] {
	if err != nil {
		var zero Data
		return builtinAIFailure(endpoint, err, zero, setFailure)
	}
	return apicontract.Success(data)
}

var builtinAIGetAccount = contractHandler(apicontract.AIBuiltinGetAccount, builtinAIGetAccountContract)

func builtinAIGetAccountContract(c *gin.Context, req apicontract.EmptyRequest) apicontract.Response[apicontract.AIBuiltinAccount] {
	account := apicontract.AIBuiltinAccount{}
	session, err := model.CurrentBuiltinAICloudSession()
	if err == nil {
		account, err = session.Account(c.Request.Context())
	}
	return builtinAIResult(apicontract.AIBuiltinGetAccount, account, err, func(data *apicontract.AIBuiltinAccount, failure apicontract.AIBuiltinFailure) {
		data.AIBuiltinFailure = failure
	})
}

var builtinAIGetUsage = contractHandler(apicontract.AIBuiltinGetUsage, builtinAIGetUsageContract)

func builtinAIGetUsageContract(c *gin.Context, req apicontract.AIBuiltinUsageRequest) apicontract.Response[apicontract.AIBuiltinUsage] {
	data, err := model.ReadBuiltinAICloud[apicontract.AIBuiltinUsageRequest, apicontract.AIBuiltinUsage](c.Request.Context(), "getUsage", req)
	return builtinAIResult(apicontract.AIBuiltinGetUsage, data, err, func(data *apicontract.AIBuiltinUsage, failure apicontract.AIBuiltinFailure) {
		data.AIBuiltinFailure = failure
	})
}

var builtinAIGetRecharge = contractHandler(apicontract.AIBuiltinGetRecharge, builtinAIGetRechargeContract)

func builtinAIGetRechargeContract(c *gin.Context, req apicontract.AIBuiltinRechargeRequest) apicontract.Response[apicontract.AIBuiltinRecharge] {
	data, err := model.GetBuiltinAIRecharge(c.Request.Context(), req)
	return builtinAIResult(apicontract.AIBuiltinGetRecharge, data, err, func(data *apicontract.AIBuiltinRecharge, failure apicontract.AIBuiltinFailure) {
		data.AIBuiltinFailure = failure
	})
}

var builtinAIListRechargeBills = contractHandler(apicontract.AIBuiltinListRechargeBills, builtinAIListRechargeBillsContract)

func builtinAIListRechargeBillsContract(c *gin.Context, req apicontract.AIBuiltinPageRequest) apicontract.Response[apicontract.AIBuiltinRechargeBills] {
	data, err := model.ReadBuiltinAICloud[apicontract.AIBuiltinPageRequest, apicontract.AIBuiltinRechargeBills](c.Request.Context(), "listRechargeBills", req)
	return builtinAIResult(apicontract.AIBuiltinListRechargeBills, data, err, func(data *apicontract.AIBuiltinRechargeBills, failure apicontract.AIBuiltinFailure) {
		data.AIBuiltinFailure = failure
	})
}

var builtinAIListGrantBills = contractHandler(apicontract.AIBuiltinListGrantBills, builtinAIListGrantBillsContract)

func builtinAIListGrantBillsContract(c *gin.Context, req apicontract.AIBuiltinPageRequest) apicontract.Response[apicontract.AIBuiltinGrantBills] {
	data, err := model.ReadBuiltinAICloud[apicontract.AIBuiltinPageRequest, apicontract.AIBuiltinGrantBills](c.Request.Context(), "listGrantBills", req)
	return builtinAIResult(apicontract.AIBuiltinListGrantBills, data, err, func(data *apicontract.AIBuiltinGrantBills, failure apicontract.AIBuiltinFailure) {
		data.AIBuiltinFailure = failure
	})
}

var builtinAIPrepareAppStoreRecharge = contractHandler(apicontract.AIBuiltinPrepareAppStore, builtinAIPrepareAppStoreRechargeContract)

func builtinAIPrepareAppStoreRechargeContract(c *gin.Context, req apicontract.AIBuiltinAppStoreRequest) apicontract.Response[apicontract.AIBuiltinAppStoreOrder] {
	if util.Container != util.ContainerIOS || !model.ValidBuiltinAIRequestKey(req.RequestKey) {
		return builtinAIFailure(apicontract.AIBuiltinPrepareAppStore, &model.BuiltinAICloudError{Reason: "FORBIDDEN"}, apicontract.AIBuiltinAppStoreOrder{}, func(data *apicontract.AIBuiltinAppStoreOrder, failure apicontract.AIBuiltinFailure) {
			data.AIBuiltinFailure = failure
		})
	}
	data, err := model.PrepareBuiltinAIAppStorePurchase(c.Request.Context(), req)
	return builtinAIResult(apicontract.AIBuiltinPrepareAppStore, data, err, func(data *apicontract.AIBuiltinAppStoreOrder, failure apicontract.AIBuiltinFailure) {
		data.AIBuiltinFailure = failure
	})
}

var builtinAIGetRequest = contractHandler(apicontract.AIBuiltinGetRequest, builtinAIGetRequestContract)

func builtinAIGetRequestContract(c *gin.Context, req apicontract.AIBuiltinLookupRequest) apicontract.Response[apicontract.AIBuiltinRequest] {
	if (req.RequestID == "") == (req.RequestKey == "") || (req.RequestKey != "" && !model.ValidBuiltinAIRequestKey(req.RequestKey)) {
		return builtinAIFailure(apicontract.AIBuiltinGetRequest, &model.BuiltinAICloudError{Reason: "INVALID_REQUEST"}, apicontract.AIBuiltinRequest{}, func(data *apicontract.AIBuiltinRequest, failure apicontract.AIBuiltinFailure) {
			data.AIBuiltinFailure = failure
		})
	}
	session, err := model.CurrentBuiltinAICloudSession()
	var data apicontract.AIBuiltinRequest
	if err == nil {
		data, err = session.LookupRequest(c.Request.Context(), req)
	}
	return builtinAIResult(apicontract.AIBuiltinGetRequest, data, err, func(data *apicontract.AIBuiltinRequest, failure apicontract.AIBuiltinFailure) {
		data.AIBuiltinFailure = failure
	})
}

var builtinAICancelRequest = contractHandler(apicontract.AIBuiltinCancelRequest, builtinAICancelRequestContract)

func builtinAICancelRequestContract(c *gin.Context, req apicontract.AIBuiltinLookupRequest) apicontract.Response[apicontract.AIBuiltinRequest] {
	if (req.RequestID == "") == (req.RequestKey == "") || (req.RequestKey != "" && !model.ValidBuiltinAIRequestKey(req.RequestKey)) {
		return builtinAIFailure(apicontract.AIBuiltinCancelRequest, &model.BuiltinAICloudError{Reason: "INVALID_REQUEST"}, apicontract.AIBuiltinRequest{}, func(data *apicontract.AIBuiltinRequest, failure apicontract.AIBuiltinFailure) {
			data.AIBuiltinFailure = failure
		})
	}
	session, err := model.CurrentBuiltinAICloudSession()
	var data apicontract.AIBuiltinRequest
	if err == nil {
		if req.RequestKey != "" {
			key, cancel := stopBuiltinAgentOperation(session, c.GetHeader("X-SiYuan-App-ID"), req.RequestKey)
			req.RequestKey = key
			if cancel != nil {
				// 先通知链滴主动停止，再取消本地任务上下文。
				defer cancel(context.Canceled)
			}
		}
		data, err = session.Cancel(c.Request.Context(), req)
	}
	return builtinAIResult(apicontract.AIBuiltinCancelRequest, data, err, func(data *apicontract.AIBuiltinRequest, failure apicontract.AIBuiltinFailure) {
		data.AIBuiltinFailure = failure
	})
}

type builtinAITitleSnapshot struct {
	round     model.BuiltinAIRound
	appID     string
	expiresAt time.Time
	digest    [32]byte
}

var builtinAITitles = struct {
	sync.Mutex
	values map[string]builtinAITitleSnapshot
}{values: make(map[string]builtinAITitleSnapshot)}

func builtinAIDirectRound(ctx context.Context, key, effort string) (model.BuiltinAIRound, error) {
	if util.ReadOnly || !model.ValidBuiltinAIRequestKey(key) {
		return model.BuiltinAIRound{}, &model.BuiltinAICloudError{Reason: "FORBIDDEN"}
	}
	round, err := builtinAIRoundForAccount(ctx, effort)
	if err != nil {
		return model.BuiltinAIRound{}, err
	}
	round.RequestKey = key
	session := round.Session
	round.BeforeSend = func() error {
		if err := ctx.Err(); err != nil {
			return err
		}
		return session.TrackBuiltinAIRequest(key)
	}
	return round, nil
}

func builtinAIRoundForAccount(ctx context.Context, effort string) (model.BuiltinAIRound, error) {
	effort, supported := model.BuiltinAIReasoningEffort(effort)
	if !supported {
		return model.BuiltinAIRound{}, &model.BuiltinAICloudError{Reason: "MODEL_UNAVAILABLE"}
	}
	session, err := model.CurrentBuiltinAICloudSession()
	if err != nil {
		return model.BuiltinAIRound{}, err
	}
	account, err := session.Account(ctx)
	if err != nil {
		return model.BuiltinAIRound{}, err
	}
	if account.AccountStatus != 1 {
		reason := "AI_NOT_ENABLED"
		if account.AccountStatus == 2 {
			reason = "AI_RESTRICTED"
		}
		return model.BuiltinAIRound{}, &model.BuiltinAICloudError{Reason: reason}
	}
	if account.Limits == nil || account.Limits.MaxOutputTokens <= 0 {
		return model.BuiltinAIRound{}, &model.BuiltinAICloudError{Reason: "SERVICE_PAUSED"}
	}
	return model.BuiltinAIRound{
		Session: session, StatusVersion: account.StatusVersion, ReasoningEffort: effort,
		MaxOutputTokens: account.Limits.MaxOutputTokens, Limits: *account.Limits,
	}, nil
}

func storeBuiltinAITitle(c *gin.Context, round model.BuiltinAIRound, digest [32]byte) string {
	return storeBuiltinAITitleForApp(c.GetHeader("X-SiYuan-App-ID"), round, digest)
}

func storeBuiltinAITitleForApp(app string, round model.BuiltinAIRound, digest [32]byte) string {
	var nonce [24]byte
	if _, err := rand.Read(nonce[:]); err != nil {
		return ""
	}
	id := hex.EncodeToString(nonce[:])
	now := time.Now()
	builtinAITitles.Lock()
	defer builtinAITitles.Unlock()
	for key, snapshot := range builtinAITitles.values {
		if !snapshot.expiresAt.After(now) || snapshot.round.Session != round.Session {
			delete(builtinAITitles.values, key)
		}
	}
	if len(builtinAITitles.values) >= 128 {
		return ""
	}
	builtinAITitles.values[id] = builtinAITitleSnapshot{
		round: round, appID: app, expiresAt: now.Add(5 * time.Minute), digest: digest,
	}
	return id
}

func builtinAITitleSourceDigest(message, resolved string) [32]byte {
	return sha256.Sum256([]byte(message + "\x00" + resolved))
}

func consumeBuiltinAITitle(c *gin.Context, req apicontract.AITitleRequest) (model.BuiltinAIRound, error) {
	deny := &model.BuiltinAICloudError{Reason: "FORBIDDEN"}
	if !model.ValidBuiltinAIRequestKey(req.BuiltinRequestKey) || req.Message == "" {
		return model.BuiltinAIRound{}, deny
	}
	builtinAITitles.Lock()
	snapshot, found := builtinAITitles.values[req.BuiltinSnapshotID]
	builtinAITitles.Unlock()
	if !found || snapshot.appID != c.GetHeader("X-SiYuan-App-ID") || !snapshot.expiresAt.After(time.Now()) ||
		req.BuiltinRequestKey != snapshot.round.RequestKey+":title" ||
		snapshot.digest != builtinAITitleSourceDigest(req.Message, model.Conf.Variables.Load().Resolve(req.Message)) {
		return model.BuiltinAIRound{}, deny
	}
	round := snapshot.round
	original, err := round.Session.Lookup(c.Request.Context(), snapshot.round.RequestKey)
	if err != nil {
		return model.BuiltinAIRound{}, err
	}
	if !original.Terminal || original.BillingState != "SETTLED" || original.RequestKey != snapshot.round.RequestKey {
		return model.BuiltinAIRound{}, deny
	}
	round.RequestKey = req.BuiltinRequestKey
	round.ReasoningEffort = "disabled"
	return round, nil
}

const builtinAIModelTestPrompt = "Reply with OK."

var builtinAIStream = contractHandler(apicontract.AIBuiltinStream, builtinAIStreamContract)

var builtinAIAuthorizeOCR = contractHandler(apicontract.AIBuiltinAuthorizeOCR, builtinAIAuthorizeOCRContract)

func builtinAIAuthorizeOCRContract(c *gin.Context, req apicontract.AIBuiltinAutomationRequest) apicontract.Response[apicontract.Null] {
	round, err := builtinAIRoundForAccount(c.Request.Context(), req.ReasoningEffort)
	if err == nil {
		err = model.SaveBuiltinAutomaticOCRScope(round)
	}
	if err != nil {
		return apicontract.Failure[apicontract.Null](-1, model.BuiltinAIErrorReason(err))
	}
	return apicontract.SuccessWithoutData[apicontract.Null]()
}

func builtinAIStreamContract(c *gin.Context, req apicontract.AIBuiltinStreamRequest) apicontract.Response[apicontract.AIBuiltinStreamFailure] {
	round, err := builtinAIDirectRound(c.Request.Context(), req.RequestKey, "high")
	var stream *model.BuiltinAIStream
	if err == nil {
		round.MaxOutputTokens = min(round.MaxOutputTokens, 256)
		stream, err = round.Open(c.Request.Context(), []openai.ChatCompletionMessage{
			{Role: openai.ChatMessageRoleUser, Content: builtinAIModelTestPrompt},
		}, nil, nil)
	}
	if err != nil {
		return builtinAIFailure(apicontract.AIBuiltinStream, err, apicontract.AIBuiltinStreamFailure{},
			func(data *apicontract.AIBuiltinStreamFailure, failure apicontract.AIBuiltinFailure) {
				data.AIBuiltinFailure = failure
				var cloudError *model.BuiltinAICloudError
				if errors.As(err, &cloudError) {
					data.AvailableUnits = cloudError.AvailableUnits
				}
			})
	}
	return apicontract.StreamSSE[apicontract.AIBuiltinStreamFailure](func(w http.ResponseWriter, req *http.Request) {
		defer stream.Close()
		serveBuiltinAIStream(w, stream)
	})
}

func serveBuiltinAIStream(w http.ResponseWriter, stream *model.BuiltinAIStream) {
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("X-Accel-Buffering", "no")
	control := http.NewResponseController(w)
	for {
		event, err := stream.Recv()
		if errors.Is(err, io.EOF) {
			return
		}
		if err != nil {
			message, _ := json.Marshal(apicontract.AIBuiltinStreamError{
				RequestID: stream.RequestID(),
				AIBuiltinStreamFailure: apicontract.AIBuiltinStreamFailure{
					AIBuiltinFailure: apicontract.AIBuiltinFailure{Reason: model.BuiltinAIErrorReason(err)},
				},
			})
			_ = writeBuiltinAISSE(w, "error", message)
			_ = control.Flush()
			return
		}
		if writeBuiltinAISSE(w, event.Name, event.Data) != nil || control.Flush() != nil {
			return
		}
	}
}

func writeBuiltinAISSE(w http.ResponseWriter, name string, payload []byte) error {
	// 重新编码为单行 JSON，保留上游多行 data 的值和数字精度。
	data, err := json.Marshal(json.RawMessage(payload))
	if err != nil {
		return err
	}
	_, err = io.WriteString(w, "event: "+name+"\ndata: "+string(data)+"\n\n")
	return err
}

func builtinAIEditorPrompt(c *gin.Context, ids []string, input, action string) (string, error) {
	if err := holdEncryptedBlockRequests(c, "", ids, false); err != nil {
		return "", &model.BuiltinAICloudError{Reason: "FORBIDDEN"}
	}
	prompt := model.ResolveAIEditorPrompt(ids, input, action)
	if prompt == "" {
		return "", &model.BuiltinAICloudError{Reason: "INVALID_REQUEST"}
	}
	return prompt, nil
}

func builtinAIAgentHistory(c *gin.Context, req apicontract.AIAgentChatRequest) (agent.BuiltinAIHistory, error) {
	history, err := agent.ReadBuiltinAIHistory(req.SessionID)
	if err != nil {
		return history, &model.BuiltinAICloudError{Reason: "INVALID_REQUEST"}
	}
	editor := req.AIEditorContext
	blocks := append(history.BlockIDs, editor.ActiveDocID, editor.FocusedBlockID)
	blocks = append(blocks, editor.SelectedBlockIDs...)
	blocks = append(blocks, editor.VisibleBlockIDs...)
	for _, reference := range req.References {
		if reference.MessageID == "" {
			blocks = append(blocks, reference.ID)
		}
	}
	for _, notebook := range append(history.NotebookIDs, editor.NotebookID) {
		if err := holdEncryptedBoxRequest(c, notebook); err != nil {
			return history, &model.BuiltinAICloudError{Reason: "FORBIDDEN"}
		}
	}
	if err := holdEncryptedBlockRequests(c, "", blocks, false); err != nil {
		return history, &model.BuiltinAICloudError{Reason: "FORBIDDEN"}
	}
	history.AllowedNotebookIDs = slices.Clone(requestBoxLeases(c))
	slices.Sort(history.AllowedNotebookIDs)
	history.ResolvedMessage = model.Conf.Variables.Load().Resolve(req.Message)
	history.BindImages()
	return history, nil
}
