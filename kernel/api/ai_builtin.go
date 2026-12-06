// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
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

type builtinAISnapshot struct {
	prepared    apicontract.AIBuiltinPrepared
	round       model.BuiltinAIRound
	appID       string
	digest      [32]byte
	titleDigest [32]byte
	requestKey  string
}

var builtinAISnapshots = struct {
	sync.Mutex
	values map[string]builtinAISnapshot
}{values: make(map[string]builtinAISnapshot)}

var builtinAIPrepare = contractHandler(apicontract.AIBuiltinPrepare, builtinAIPrepareContract)

func builtinAIPrepareContract(c *gin.Context, request apicontract.AIBuiltinPrepareRequest) apicontract.Response[apicontract.AIBuiltinPrepared] {
	prepared, err := prepareBuiltinAI(c, request)
	return builtinAIResult(apicontract.AIBuiltinPrepare, prepared, err, func(data *apicontract.AIBuiltinPrepared, failure apicontract.AIBuiltinFailure) {
		data.AIBuiltinFailure = failure
	})
}

func prepareBuiltinAI(c *gin.Context, request apicontract.AIBuiltinPrepareRequest) (apicontract.AIBuiltinPrepared, error) {
	prepared := apicontract.AIBuiltinPrepared{
		ProviderKey: request.ProviderKey, ModelKey: request.ModelKey, Scene: request.Scene,
		DisclosureVersion: model.BuiltinAIDisclosure,
	}
	if request.ProviderKey != model.BuiltinAIProvider || request.ModelKey != model.BuiltinAIModel {
		return prepared, &model.BuiltinAICloudError{Reason: "MODEL_UNAVAILABLE"}
	}
	if (request.Editor != nil && request.Scene != "editor") || (request.Agent != nil && request.Scene != "agent") ||
		(request.AssetPath != "" && request.Scene != "ocr") || (request.LegacyMessage != nil && request.Scene != "legacyMessage") ||
		(request.LegacyAction != nil && request.Scene != "legacyAction") ||
		(request.MemoryMaintain != nil && request.Scene != "memoryMaintain") ||
		(request.MemoryTranslate != nil && request.Scene != "memoryTranslate") {
		return prepared, &model.BuiltinAICloudError{Reason: "INVALID_REQUEST"}
	}
	effort := request.ReasoningEffort
	var digest [32]byte
	var titleDigest [32]byte
	switch request.Scene {
	case "modelTest":
		prepared.PreviewText = builtinAIModelTestPrompt
	case "automaticOCR":
		prepared.IncludesAttachments = true
	case "automaticMemory":
		prepared.IncludesHistory = true
	case "memoryMaintain":
		if request.MemoryMaintain == nil {
			return prepared, &model.BuiltinAICloudError{Reason: "INVALID_REQUEST"}
		}
		var err error
		digest, prepared.PreviewText, effort, err = model.PreviewBuiltinMemoryMaintain(c.Request.Context(), *request.MemoryMaintain)
		if err != nil {
			return prepared, err
		}
	case "memoryTranslate":
		if request.MemoryTranslate == nil {
			return prepared, &model.BuiltinAICloudError{Reason: "INVALID_REQUEST"}
		}
		var err error
		digest, prepared.PreviewText, effort, err = model.PreviewBuiltinMemoryTranslate(c.Request.Context(), *request.MemoryTranslate)
		if err != nil {
			return prepared, err
		}
	case "editor":
		if request.Editor == nil || request.Editor.ModelID != model.BuiltinAIModelID {
			return prepared, &model.BuiltinAICloudError{Reason: "INVALID_REQUEST"}
		}
		if request.Editor.ReasoningEffort != nil {
			effort = *request.Editor.ReasoningEffort
		}
		var err error
		digest, prepared.PreviewText, err = builtinAIEditorMaterial(c, *request.Editor)
		if err != nil {
			return prepared, err
		}
		prepared.IncludesHistory = len(request.Editor.History) > 0
	case "agent":
		if request.Agent == nil || request.Agent.Model != model.BuiltinAIModelID {
			return prepared, &model.BuiltinAICloudError{Reason: "INVALID_REQUEST"}
		}
		agentRequest, err := aiAgentRequest(*request.Agent)
		if err != nil {
			return prepared, &model.BuiltinAICloudError{Reason: "INVALID_REQUEST"}
		}
		var history agent.BuiltinAIHistory
		memoryIDs := agent.AIMemorySourceIDs(agentRequest.EditorContext, agentRequest.References)
		digest, prepared.PreviewText, history, err = builtinAIAgentMaterial(c, *request.Agent, memoryIDs)
		if err != nil {
			return prepared, err
		}
		effort = request.Agent.ReasoningEffort
		titleDigest = builtinAITitleSourceDigest(request.Agent.Message, history.ResolvedMessage)
		prepared.IncludesHistory = history.IncludesHistory
		prepared.IncludesAttachments = history.IncludesAttachments || request.Agent.BlockHTML != nil
		prepared.IncludesTools = true
		prepared.PreviewMemory = history.MemoryContext
	case "ocr":
		if request.AssetPath == "" {
			return prepared, &model.BuiltinAICloudError{Reason: "INVALID_REQUEST"}
		}
		image, err := model.BuiltinAIOCRImage(c.Request.Context(), request.AssetPath)
		if err != nil {
			return prepared, err
		}
		digest = builtinAIOCRDigest(request.AssetPath, image)
		prepared.PreviewText = request.AssetPath
		prepared.PreviewImage = "data:" + image.MIMEType + ";base64," + base64.StdEncoding.EncodeToString(image.Data)
		prepared.IncludesAttachments = true
	case "legacyMessage":
		if request.LegacyMessage == nil || request.LegacyMessage.ModelID != model.BuiltinAIModelID {
			return prepared, &model.BuiltinAICloudError{Reason: "INVALID_REQUEST"}
		}
		prepared.PreviewText = request.LegacyMessage.Msg
		digest = sha256.Sum256([]byte(prepared.PreviewText))
	case "legacyAction":
		if request.LegacyAction == nil || request.LegacyAction.ModelID != model.BuiltinAIModelID {
			return prepared, &model.BuiltinAICloudError{Reason: "INVALID_REQUEST"}
		}
		var err error
		digest, prepared.PreviewText, err = builtinAILegacyAction(c, *request.LegacyAction)
		if err != nil {
			return prepared, err
		}
	default:
		return prepared, &model.BuiltinAICloudError{Reason: "INVALID_REQUEST"}
	}
	if (prepared.PreviewText == "" && request.Scene != "automaticOCR" && request.Scene != "automaticMemory") ||
		(request.Scene == "legacyMessage" && prepared.PreviewText == "Clear context") {
		return prepared, &model.BuiltinAICloudError{Reason: "INVALID_REQUEST"}
	}
	round, err := builtinAIRoundForAccount(c.Request.Context(), effort)
	if err != nil {
		return prepared, err
	}
	err = storeBuiltinAISnapshot(c, &prepared, round, digest, titleDigest)
	return prepared, err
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

func storeBuiltinAISnapshot(c *gin.Context, prepared *apicontract.AIBuiltinPrepared, round model.BuiltinAIRound, digest, titleDigest [32]byte) error {
	var nonce [24]byte
	if _, err := rand.Read(nonce[:]); err != nil {
		return err
	}
	now := time.Now()
	prepared.SnapshotID = hex.EncodeToString(nonce[:])
	prepared.ExpiresAt = now.Add(5 * time.Minute).UnixMilli()
	builtinAISnapshots.Lock()
	defer builtinAISnapshots.Unlock()
	for id, snapshot := range builtinAISnapshots.values {
		if snapshot.prepared.ExpiresAt <= now.UnixMilli() || snapshot.round.Session != round.Session {
			delete(builtinAISnapshots.values, id)
		}
	}
	if len(builtinAISnapshots.values) >= 128 {
		return &model.BuiltinAICloudError{Reason: "RATE_LIMITED"}
	}
	stored := *prepared
	stored.PreviewText = ""
	stored.PreviewImage = ""
	stored.PreviewMemory = ""
	builtinAISnapshots.values[prepared.SnapshotID] = builtinAISnapshot{
		prepared: stored, round: round, appID: c.GetHeader("X-SiYuan-App-ID"), digest: digest,
		requestKey: round.RequestKey, titleDigest: titleDigest,
	}
	return nil
}

func builtinAIOCRDigest(path string, image util.PreparedImage) (digest [32]byte) {
	hash := sha256.New()
	_, _ = io.WriteString(hash, path+"\x00"+image.MIMEType+"\x00")
	_, _ = hash.Write(image.Data)
	hash.Sum(digest[:0])
	return
}

func consumeBuiltinAISnapshot(c *gin.Context, snapshotID, requestKey, scene string, digest [32]byte) (model.BuiltinAIRound, error) {
	deny := &model.BuiltinAICloudError{Reason: "FORBIDDEN"}
	if !model.ValidBuiltinAIRequestKey(requestKey) {
		return model.BuiltinAIRound{}, deny
	}
	session, err := model.CurrentBuiltinAICloudSession()
	if err != nil {
		return model.BuiltinAIRound{}, err
	}
	builtinAISnapshots.Lock()
	defer builtinAISnapshots.Unlock()
	snapshot, exists := builtinAISnapshots.values[snapshotID]
	if !exists || snapshot.round.Session != session || snapshot.appID != c.GetHeader("X-SiYuan-App-ID") ||
		snapshot.prepared.Scene != scene || snapshot.digest != digest ||
		snapshot.prepared.ExpiresAt <= time.Now().UnixMilli() ||
		(snapshot.requestKey != "" && snapshot.requestKey != requestKey) {
		return model.BuiltinAIRound{}, deny
	}
	snapshot.requestKey = requestKey
	if scene == "automaticMemory" {
		delete(builtinAISnapshots.values, snapshotID)
	} else {
		builtinAISnapshots.values[snapshotID] = snapshot
	}
	round := snapshot.round
	round.RequestKey = requestKey
	return round, nil
}

func builtinAITitleSourceDigest(message, resolved string) [32]byte {
	return sha256.Sum256([]byte(message + "\x00" + resolved))
}

func consumeBuiltinAITitle(c *gin.Context, req apicontract.AITitleRequest) (model.BuiltinAIRound, error) {
	deny := &model.BuiltinAICloudError{Reason: "FORBIDDEN"}
	if !model.ValidBuiltinAIRequestKey(req.BuiltinRequestKey) || req.Message == "" {
		return model.BuiltinAIRound{}, deny
	}
	builtinAISnapshots.Lock()
	snapshot, found := builtinAISnapshots.values[req.BuiltinSnapshotID]
	builtinAISnapshots.Unlock()
	if !found || snapshot.requestKey == "" || (snapshot.prepared.Scene != "agent" && snapshot.prepared.Scene != "agentTitle") ||
		snapshot.appID != c.GetHeader("X-SiYuan-App-ID") || snapshot.prepared.ExpiresAt <= time.Now().UnixMilli() ||
		req.BuiltinRequestKey != snapshot.requestKey+":title" ||
		snapshot.titleDigest != builtinAITitleSourceDigest(req.Message, model.Conf.Variables.Load().Resolve(req.Message)) {
		return model.BuiltinAIRound{}, deny
	}
	round := snapshot.round
	original, err := round.Session.Lookup(c.Request.Context(), snapshot.requestKey)
	if err != nil {
		return model.BuiltinAIRound{}, err
	}
	if !original.Terminal || original.BillingState != "SETTLED" || original.RequestKey != snapshot.requestKey {
		return model.BuiltinAIRound{}, deny
	}
	round.RequestKey = req.BuiltinRequestKey
	round.ReasoningEffort = "disabled"
	return round, nil
}

const builtinAIModelTestPrompt = "Reply with OK."

var builtinAIStream = contractHandler(apicontract.AIBuiltinStream, builtinAIStreamContract)

var builtinAIAuthorizeOCR = contractHandler(apicontract.AIBuiltinAuthorizeOCR, builtinAIAuthorizeOCRContract)

func builtinAIAuthorizeOCRContract(c *gin.Context, req apicontract.AIBuiltinStreamRequest) apicontract.Response[apicontract.Null] {
	round, err := consumeBuiltinAISnapshot(c, req.SnapshotID, req.RequestKey, "automaticOCR", [32]byte{})
	if err == nil {
		err = model.SaveBuiltinAutomaticOCRScope(round)
	}
	if err != nil {
		return apicontract.Failure[apicontract.Null](-1, model.BuiltinAIErrorReason(err))
	}
	return apicontract.SuccessWithoutData[apicontract.Null]()
}

func builtinAIStreamContract(c *gin.Context, req apicontract.AIBuiltinStreamRequest) apicontract.Response[apicontract.AIBuiltinStreamFailure] {
	round, err := consumeBuiltinAISnapshot(c, req.SnapshotID, req.RequestKey, "modelTest", [32]byte{})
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

func builtinAIEditorMaterial(c *gin.Context, req apicontract.AIEditorChatRequest) ([32]byte, string, error) {
	if err := holdEncryptedBlockRequests(c, "", req.IDs, false); err != nil {
		return [32]byte{}, "", &model.BuiltinAICloudError{Reason: "FORBIDDEN"}
	}
	req.BuiltinRequestKey, req.BuiltinSnapshotID = "", ""
	prompt := model.ResolveAIEditorPrompt(req.IDs, req.Input, req.Action)
	if prompt == "" {
		return [32]byte{}, "", &model.BuiltinAICloudError{Reason: "INVALID_REQUEST"}
	}
	encoded, err := json.Marshal(req)
	return sha256.Sum256(append(append(encoded, 0), prompt...)), prompt, err
}

func builtinAILegacyAction(c *gin.Context, req apicontract.AIActionRequest) ([32]byte, string, error) {
	if req.Action == "Clear context" {
		return [32]byte{}, "", &model.BuiltinAICloudError{Reason: "FORBIDDEN"}
	}
	return builtinAIEditorMaterial(c, apicontract.AIEditorChatRequest{ModelID: req.ModelID, IDs: req.IDs, Action: req.Action})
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

func builtinAIAgentMaterial(c *gin.Context, req apicontract.AIAgentChatRequest, memoryIDs []string) ([32]byte, string, agent.BuiltinAIHistory, error) {
	history, err := builtinAIAgentHistory(c, req)
	if err != nil {
		return [32]byte{}, "", history, err
	}
	history.MemoryContext, err = model.BuildAIMemoryContext(c.Request.Context(), req.Message, memoryIDs, agent.AIMemoryContextBudget)
	if err != nil {
		return [32]byte{}, "", history, &model.BuiltinAICloudError{Reason: "STATUS_CHANGED"}
	}
	history.UsePreparedMemory = true
	req.BuiltinRequestKey, req.BuiltinSnapshotID = "", ""
	encoded, err := json.Marshal(req)
	preview := history.ResolvedMessage
	if history.Preview != "" {
		preview += "\n\n" + history.Preview
	}
	data := append(append(append(encoded, 0), preview...), history.Digest[:]...)
	notebooks, _ := json.Marshal(history.AllowedNotebookIDs)
	memory := sha256.Sum256([]byte(history.MemoryContext))
	data = append(append(append(data, history.ImageDigest[:]...), memory[:]...), notebooks...)
	return sha256.Sum256(data), preview, history, err
}
