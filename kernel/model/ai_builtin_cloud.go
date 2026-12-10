// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"strings"
	"sync/atomic"
	"time"

	"github.com/siyuan-note/httpclient"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/util"
)

const BuiltinAIProvider = "deepseek"
const BuiltinAIModel = "deepseek-flash"
const BuiltinAIModelID = "builtin:" + BuiltinAIProvider + "/" + BuiltinAIModel
const BuiltinAIDisclosure = "v1.21"

type BuiltinAICloudError struct {
	Reason            string  `json:"reason"`
	AvailableUnits    *string `json:"availableUnits"`
	RetryAfterSeconds *int    `json:"retryAfterSeconds"`
}

func (err *BuiltinAICloudError) Error() string { return err.Reason }

type BuiltinAICloudSession struct {
	config    *AppConf
	epoch     uint64
	userID    string
	token     string
	workspace string
}

func CurrentBuiltinAICloudSession() (BuiltinAICloudSession, error) {
	cloudAccountMu.Lock()
	defer cloudAccountMu.Unlock()
	if Conf == nil || builtinAICloudAuthBusy.Load() || util.IsDisabledFeature("ai") || util.CurrentAIModelPolicy() == util.AIModelsUnavailable ||
		util.CurrentCloudRegion != 0 || Conf.CloudRegion != 0 {
		return BuiltinAICloudSession{}, &BuiltinAICloudError{Reason: "AI_NOT_ENABLED"}
	}
	Conf.userLock.RLock()
	defer Conf.userLock.RUnlock()
	if user := Conf.User; user != nil && Conf.builtinAIUserRegion == 0 && user.UserId != "" && user.UserToken != "" {
		return BuiltinAICloudSession{config: Conf, epoch: Conf.builtinAIUserEpoch, userID: user.UserId, token: user.UserToken, workspace: util.WorkspaceDir}, nil
	}
	return BuiltinAICloudSession{}, &BuiltinAICloudError{Reason: "AUTH_REQUIRED"}
}

func (session BuiltinAICloudSession) Current() bool {
	current, err := CurrentBuiltinAICloudSession()
	return err == nil && current == session
}

var builtinAICloudAuthBusy atomic.Bool

func beginBuiltinAICloudAuthChange() func() {
	builtinAICloudAuthBusy.Store(true)
	Conf.userLock.Lock()
	Conf.builtinAIUserEpoch++
	Conf.userLock.Unlock()
	return func() { builtinAICloudAuthBusy.Store(false) }
}

func newBuiltinAIHTTPClient(transport http.RoundTripper) *http.Client {
	client := httpclient.NewUserAgentClient(transport)
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	return client
}

var builtinAICloudHTTP = newBuiltinAIHTTPClient(nil)

func (session BuiltinAICloudSession) post(ctx context.Context, path string, body []byte, accept string) (*http.Response, error) {
	if !session.Current() {
		return nil, &BuiltinAICloudError{Reason: "STATUS_CHANGED"}
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://ld246.com"+path, bytes.NewReader(body))
	if err != nil {
		return nil, &BuiltinAICloudError{Reason: "INVALID_REQUEST"}
	}
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Accept", accept)
	request.AddCookie(&http.Cookie{Name: "symphony", Value: session.token})
	response, err := builtinAICloudHTTP.Do(request)
	if err != nil {
		return nil, &BuiltinAICloudError{Reason: "SERVICE_UNAVAILABLE"}
	}
	if !session.Current() {
		response.Body.Close()
		return nil, &BuiltinAICloudError{Reason: "STATUS_CHANGED"}
	}
	return response, nil
}

type builtinAIEnvelope struct {
	Code *int            `json:"code"`
	Data json.RawMessage `json:"data"`
}

func builtinAIEnvelopeError(status int, envelope builtinAIEnvelope) *BuiltinAICloudError {
	failure := &BuiltinAICloudError{}
	_ = json.Unmarshal(envelope.Data, failure)
	if failure.Reason != "" {
		return failure
	}
	switch status {
	case http.StatusUnauthorized:
		failure.Reason = "AUTH_REQUIRED"
	case http.StatusForbidden:
		failure.Reason = "FORBIDDEN"
	case http.StatusNotFound:
		failure.Reason = "NOT_FOUND"
	default:
		failure.Reason = "SERVICE_UNAVAILABLE"
	}
	return failure
}

func decodeBuiltinAIEnvelope(body io.Reader) (envelope builtinAIEnvelope, err error) {
	decoder := json.NewDecoder(io.LimitReader(body, 4<<20))
	err = decoder.Decode(&envelope)
	return
}

func builtinAICloudJSON[Request, Data any](ctx context.Context, session BuiltinAICloudSession, path string, request Request) (zero Data, err error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	body, err := json.Marshal(request)
	if err != nil {
		return zero, &BuiltinAICloudError{Reason: "INVALID_REQUEST"}
	}
	response, err := session.post(ctx, path, body, "application/json")
	if err != nil {
		return zero, err
	}
	defer response.Body.Close()
	envelope, err := decodeBuiltinAIEnvelope(response.Body)
	if response.StatusCode != http.StatusOK || err != nil || envelope.Code == nil || *envelope.Code != 0 {
		return zero, builtinAIEnvelopeError(response.StatusCode, envelope)
	}
	if !session.Current() {
		return zero, &BuiltinAICloudError{Reason: "STATUS_CHANGED"}
	}
	if len(envelope.Data) == 0 || string(envelope.Data) == "null" {
		return zero, &BuiltinAICloudError{Reason: "SERVICE_UNAVAILABLE"}
	}
	if err = json.Unmarshal(envelope.Data, &zero); err != nil {
		return zero, &BuiltinAICloudError{Reason: "SERVICE_UNAVAILABLE"}
	}
	return zero, nil
}

func ReadBuiltinAICloud[Request, Data any](ctx context.Context, action string, request Request) (zero Data, err error) {
	session, err := CurrentBuiltinAICloudSession()
	if err != nil {
		return zero, err
	}
	return builtinAICloudJSON[Request, Data](ctx, session, "/apis/siyuan/ai/"+action, request)
}

func (session BuiltinAICloudSession) Account(ctx context.Context) (apicontract.AIBuiltinAccount, error) {
	account, err := builtinAICloudJSON[apicontract.EmptyRequest, apicontract.AIBuiltinAccount](
		ctx, session, "/apis/siyuan/ai/getAccount", apicontract.EmptyRequest{})
	if err == nil && (account.ContractVersion != 1 || account.AccountStatus < 0 || account.AccountStatus > 2) {
		err = &BuiltinAICloudError{Reason: "SERVICE_UNAVAILABLE"}
	}
	return account, err
}

func (session BuiltinAICloudSession) Lookup(ctx context.Context, requestKey string) (apicontract.AIBuiltinRequest, error) {
	return builtinAICloudJSON[apicontract.AIBuiltinLookupRequest, apicontract.AIBuiltinRequest](
		ctx, session, "/apis/siyuan/ai/getRequest", apicontract.AIBuiltinLookupRequest{RequestKey: requestKey})
}

func (session BuiltinAICloudSession) LookupRequest(ctx context.Context, request apicontract.AIBuiltinLookupRequest) (apicontract.AIBuiltinRequest, error) {
	lookupStartedAt := time.Now()
	data, err := builtinAICloudJSON[apicontract.AIBuiltinLookupRequest, apicontract.AIBuiltinRequest](
		ctx, session, "/apis/siyuan/ai/getRequest", request)
	if err != nil {
		if request.RequestKey != "" && BuiltinAIErrorReason(err) == "REQUEST_NOT_FOUND" {
			_ = session.updateAgentRound(request.RequestKey, builtinAgentPendingNotFound, lookupStartedAt)
		}
		return data, err
	}
	if data.RequestID == "" || !ValidBuiltinAIRequestKey(data.RequestKey) ||
		(request.RequestID != "" && request.RequestID != data.RequestID) ||
		(request.RequestKey != "" && request.RequestKey != data.RequestKey) {
		return apicontract.AIBuiltinRequest{}, &BuiltinAICloudError{Reason: "SERVICE_UNAVAILABLE"}
	}
	if data.Terminal {
		_ = session.updateAgentRound(data.RequestKey, builtinAgentPendingTerminal, lookupStartedAt)
	}
	return data, nil
}

func (session BuiltinAICloudSession) Cancel(ctx context.Context, request apicontract.AIBuiltinLookupRequest) (apicontract.AIBuiltinRequest, error) {
	return builtinAICloudJSON[apicontract.AIBuiltinLookupRequest, apicontract.AIBuiltinRequest](
		ctx, session, "/apis/siyuan/ai/cancelRequest", request)
}

func (session BuiltinAICloudSession) OpenStream(ctx context.Context, body []byte) (io.ReadCloser, error) {
	response, err := session.post(ctx, "/apis/siyuan/ai/stream", body, "text/event-stream")
	if err != nil {
		return nil, err
	}
	mediaType, _, _ := mime.ParseMediaType(response.Header.Get("Content-Type"))
	if response.StatusCode == http.StatusOK && mediaType == "text/event-stream" {
		return response.Body, nil
	}
	defer response.Body.Close()
	envelope, _ := decodeBuiltinAIEnvelope(response.Body)
	return nil, builtinAIEnvelopeError(response.StatusCode, envelope)
}

type builtinAIAppStoreVerifyRequest struct {
	AccountToken  string `json:"accountToken"`
	TransactionID string `json:"transactionId"`
	UserID        string `json:"userId"`
}

type BuiltinAIAppStoreReceipt struct {
	ID            string `json:"id"`
	OrderState    string `json:"orderState"`
	TransactionID string `json:"transactionId"`
	CreditedUnits string `json:"creditedUnits"`
}

func VerifyBuiltinAIAppStore(ctx context.Context, appAccountToken, transactionID string) (BuiltinAIAppStoreReceipt, error) {
	if util.Container != util.ContainerIOS || len(appAccountToken) != 36 || len(transactionID) == 0 ||
		len(transactionID) > 64 || strings.IndexFunc(transactionID, func(r rune) bool { return r < '0' || r > '9' }) >= 0 {
		return BuiltinAIAppStoreReceipt{}, errors.New("invalid AI App Store transaction")
	}
	session, err := CurrentBuiltinAICloudSession()
	if err != nil {
		return BuiltinAIAppStoreReceipt{}, err
	}
	receipt, err := builtinAICloudJSON[builtinAIAppStoreVerifyRequest, BuiltinAIAppStoreReceipt](ctx, session,
		"/apis/siyuan/verifyAppStoreTransaction", builtinAIAppStoreVerifyRequest{
			AccountToken: appAccountToken, TransactionID: transactionID, UserID: session.userID,
		})
	if err != nil {
		return BuiltinAIAppStoreReceipt{}, err
	}
	if receipt.ID == "" || receipt.TransactionID != transactionID ||
		(receipt.OrderState != "CREDITED" && receipt.OrderState != "PAID_UNCREDITED") {
		return BuiltinAIAppStoreReceipt{}, errors.New("AI App Store transaction has no durable payment result")
	}
	_ = session.updateBuiltinAppStoreCancellation(receipt.ID, appAccountToken, true)
	return receipt, nil
}
