// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package apicontract

type AIBuiltinFailure struct {
	Reason            string `json:"reason,omitempty"`
	RetryAfterSeconds *int   `json:"retryAfterSeconds,omitempty"`
}

type AIBuiltinAccount struct {
	AIBuiltinFailure
	ContractVersion    int                `json:"contractVersion"`
	AccountStatus      int                `json:"accountStatus"`
	StatusVersion      uint64             `json:"statusVersion"`
	HasAIHistory       bool               `json:"hasAIHistory"`
	ServiceState       string             `json:"serviceState,omitempty"`
	Models             []AIBuiltinModel   `json:"models,omitempty"`
	PriceVersion       string             `json:"priceVersion,omitempty"`
	Prices             []AIBuiltinPrice   `json:"prices,omitempty"`
	Channels           []AIBuiltinChannel `json:"channels,omitempty"`
	Limits             *AIBuiltinLimits   `json:"limits,omitempty"`
	HasPaidAIRecharge  *bool              `json:"hasPaidAIRecharge,omitempty"`
	AvailableUnits     string             `json:"availableUnits,omitempty"`
	GiftAvailableUnits string             `json:"giftAvailableUnits,omitempty"`
	CashAvailableUnits string             `json:"cashAvailableUnits,omitempty"`
	DebtUnits          string             `json:"debtUnits,omitempty"`
}

type AIBuiltinModel struct {
	ProviderKey            string                `json:"providerKey"`
	ModelKey               string                `json:"modelKey"`
	Name                   string                `json:"name"`
	Capabilities           AIBuiltinCapabilities `json:"capabilities"`
	ReasoningEfforts       []string              `json:"reasoningEfforts"`
	DefaultReasoningEffort string                `json:"defaultReasoningEffort"`
}

type AIBuiltinCapabilities struct {
	Text      bool `json:"text"`
	Vision    bool `json:"vision"`
	Tools     bool `json:"tools"`
	Reasoning bool `json:"reasoning"`
}

type AIBuiltinPrice struct {
	ProviderKey      string `json:"providerKey"`
	ModelKey         string `json:"modelKey"`
	PriceSlot        string `json:"priceSlot"`
	Currency         string `json:"currency"`
	MeteringMode     string `json:"meteringMode"`
	TokensPerUnit    int    `json:"tokensPerUnit"`
	HitPriceUnits    string `json:"hitPriceUnits"`
	MissPriceUnits   string `json:"missPriceUnits"`
	OutputPriceUnits string `json:"outputPriceUnits"`
	TimeZone         string `json:"timeZone"`
	EffectiveAt      int64  `json:"effectiveAt"`
}

type AIBuiltinChannel struct {
	PaymentChannel string `json:"paymentChannel"`
	Enabled        bool   `json:"enabled"`
	ProductID      string `json:"productId,omitempty"`
	OrderAmountFen int    `json:"orderAmountFen,omitempty"`
	MinAmountFen   int    `json:"minAmountFen,omitempty"`
	MaxAmountFen   int    `json:"maxAmountFen,omitempty"`
}

type AIBuiltinLimits struct {
	MaxTextBytes     int `json:"maxTextBytes"`
	MaxImageBytes    int `json:"maxImageBytes"`
	MaxRequestBytes  int `json:"maxRequestBytes"`
	MaxOutputTokens  int `json:"maxOutputTokens"`
	MaxImages        int `json:"maxImages"`
	MaxStreamSeconds int `json:"maxStreamSeconds"`
}

type AIBuiltinUsageRequest struct {
	Range       string `json:"range,omitempty" api:"optional"`
	From        string `json:"from,omitempty" api:"optional"`
	To          string `json:"to,omitempty" api:"optional"`
	ProviderKey string `json:"providerKey,omitempty" api:"optional"`
	ModelKey    string `json:"modelKey,omitempty" api:"optional"`
}

type AIBuiltinUsage struct {
	AIBuiltinFailure
	TimeZone             string                `json:"timeZone"`
	AsOf                 int64                 `json:"asOf"`
	AvailableUnits       string                `json:"availableUnits"`
	LifetimeChargedUnits string                `json:"lifetimeChargedUnits"`
	Period               AIBuiltinUsagePeriod  `json:"period"`
	Daily                []AIBuiltinUsageDay   `json:"daily"`
	Models               []AIBuiltinUsageModel `json:"models"`
}

type AIBuiltinUsageTotals struct {
	ChargedUnits      string `json:"chargedUnits"`
	GiftChargedUnits  string `json:"giftChargedUnits"`
	CashChargedUnits  string `json:"cashChargedUnits"`
	DebtIncurredUnits string `json:"debtIncurredUnits"`
	RequestCount      int64  `json:"requestCount"`
	TotalTokens       *int64 `json:"totalTokens"`
}

type AIBuiltinUsagePeriod struct {
	AIBuiltinUsageTotals
	From string `json:"from"`
	To   string `json:"to"`
}

type AIBuiltinUsageDay struct {
	AIBuiltinUsageTotals
	Day string `json:"day"`
}

type AIBuiltinUsageModel struct {
	ProviderKey string               `json:"providerKey"`
	ModelKey    string               `json:"modelKey"`
	Sums        AIBuiltinUsageTotals `json:"sums"`
	Daily       []AIBuiltinUsageDay  `json:"daily"`
}

type AIBuiltinPageRequest struct {
	Cursor string `json:"cursor,omitempty" api:"optional"`
	Limit  int    `json:"limit,omitempty" api:"optional"`
}

type AIBuiltinRechargeRequest struct {
	ID string `json:"id"`
}

type AIBuiltinRecharge struct {
	AIBuiltinFailure
	ID                        string  `json:"id"`
	OrderState                string  `json:"orderState"`
	PaymentChannel            string  `json:"paymentChannel"`
	OrderAmountFen            int     `json:"orderAmountFen"`
	PaidAmount                *string `json:"paidAmount"`
	PaidCurrency              *string `json:"paidCurrency"`
	TransactionID             *string `json:"transactionId"`
	PaidAt                    *int64  `json:"paidAt"`
	CreditedUnits             string  `json:"creditedUnits"`
	DebtRepaidAtCreditUnits   string  `json:"debtRepaidAtCreditUnits"`
	AvailableAfterCreditUnits *string `json:"availableAfterCreditUnits"`
	// 支付宝付款截止时间，Unix 毫秒。苹果内购或没有固定截止时间的旧单为 null。
	AlipayPayDeadlineAt *int64 `json:"alipayPayDeadlineAt"`
	CreatedAt           int64  `json:"createdAt"`
}

type AIBuiltinRechargeBills struct {
	AIBuiltinFailure
	Items      []AIBuiltinRecharge `json:"items"`
	NextCursor *string             `json:"nextCursor"`
}

type AIBuiltinGrantBill struct {
	ID             string `json:"id"`
	GrantReason    string `json:"grantReason"`
	CreatedAt      int64  `json:"createdAt"`
	GrantedUnits   string `json:"grantedUnits"`
	RemainingUnits string `json:"remainingUnits"`
	GrantState     string `json:"grantState"`
}

type AIBuiltinGrantBills struct {
	AIBuiltinFailure
	Items      []AIBuiltinGrantBill `json:"items"`
	NextCursor *string              `json:"nextCursor"`
}

type AIBuiltinAppStoreRequest struct {
	RequestKey string `json:"requestKey"`
	ProductID  string `json:"productId"`
}

type AIBuiltinAppStoreOrder struct {
	AIBuiltinFailure
	ID              string `json:"id"`
	AppAccountToken string `json:"appAccountToken"`
	ProductID       string `json:"productId"`
	OrderAmountFen  int    `json:"orderAmountFen"`
}

type AIBuiltinPrepareRequest struct {
	ProviderKey     string                    `json:"providerKey"`
	ModelKey        string                    `json:"modelKey"`
	ReasoningEffort string                    `json:"reasoningEffort,omitempty" api:"optional"`
	Scene           string                    `json:"scene"`
	Editor          *AIEditorChatRequest      `json:"editor,omitempty" api:"optional"`
	Agent           *AIAgentChatRequest       `json:"agent,omitempty" api:"optional"`
	AssetPath       string                    `json:"assetPath,omitempty" api:"optional"`
	LegacyMessage   *AIMessageRequest         `json:"legacyMessage,omitempty" api:"optional"`
	LegacyAction    *AIActionRequest          `json:"legacyAction,omitempty" api:"optional"`
	MemoryMaintain  *AIMemoryMaintainRequest  `json:"memoryMaintain,omitempty" api:"optional"`
	MemoryTranslate *AIMemoryTranslateRequest `json:"memoryTranslate,omitempty" api:"optional"`
}

type AIBuiltinPrepared struct {
	AIBuiltinFailure
	SnapshotID          string `json:"snapshotId"`
	ExpiresAt           int64  `json:"expiresAt"`
	ProviderKey         string `json:"providerKey"`
	ModelKey            string `json:"modelKey"`
	Scene               string `json:"scene"`
	DisclosureVersion   string `json:"disclosureVersion"`
	PreviewText         string `json:"previewText"`
	PreviewImage        string `json:"previewImage,omitempty"`
	PreviewMemory       string `json:"previewMemory,omitempty" api:"optional"`
	IncludesHistory     bool   `json:"includesHistory"`
	IncludesAttachments bool   `json:"includesAttachments"`
	IncludesTools       bool   `json:"includesTools"`
}

type AIBuiltinSelection struct {
	ModelID           string `json:"modelId,omitempty" api:"optional"`
	BuiltinSnapshotID string `json:"snapshotId,omitempty" api:"optional"`
	BuiltinRequestKey string `json:"builtinRequestKey,omitempty" api:"optional"`
}

type AIOCRAssetRequest struct {
	AssetPathRequest
	AIBuiltinSelection
}

type AIBuiltinStreamRequest struct {
	SnapshotID string `json:"snapshotId"`
	RequestKey string `json:"requestKey"`
}

type AIBuiltinLookupRequest struct {
	RequestID  string `json:"requestId,omitempty" api:"optional"`
	RequestKey string `json:"requestKey,omitempty" api:"optional"`
}

type AIBuiltinRequest struct {
	AIBuiltinFailure
	RequestID         string  `json:"requestId"`
	RequestKey        string  `json:"requestKey"`
	GenerationState   string  `json:"generationState"`
	BillingState      string  `json:"billingState"`
	Terminal          bool    `json:"terminal"`
	ChargedUnits      *string `json:"chargedUnits"`
	GiftChargedUnits  *string `json:"giftChargedUnits"`
	CashChargedUnits  *string `json:"cashChargedUnits"`
	DebtIncurredUnits *string `json:"debtIncurredUnits"`
	TotalTokens       *int64  `json:"totalTokens"`
	SettlementReason  *string `json:"settlementReason"`
}

type AIBuiltinAccepted struct {
	RequestID    string `json:"requestId"`
	RequestKey   string `json:"requestKey"`
	PriceVersion string `json:"priceVersion"`
}

type AIBuiltinDelta struct {
	Text string `json:"text"`
}

type AIBuiltinToolDelta struct {
	Index     int    `json:"index"`
	ID        string `json:"id,omitempty"`
	Name      string `json:"name,omitempty"`
	Arguments string `json:"arguments,omitempty"`
}

type AIBuiltinOutputDone struct {
	FinishReason    string `json:"finishReason"`
	GenerationState string `json:"generationState"`
}

type AIBuiltinBilling struct {
	AIBuiltinRequest
	AvailableUnits string `json:"availableUnits"`
}

type AIBuiltinStreamFailure struct {
	AIBuiltinFailure
	AvailableUnits *string `json:"availableUnits,omitempty"`
}

type AIBuiltinStreamError struct {
	AIBuiltinStreamFailure
	RequestID string `json:"requestId,omitempty"`
}

func aiBuiltinStreamOptions() ResponseOptions {
	result := SSEOptions(
		SSEEvent[AIBuiltinAccepted]("accepted"),
		SSEEvent[AIBuiltinDelta]("content"),
		SSEEvent[AIBuiltinDelta]("reasoning"),
		SSEEvent[AIBuiltinToolDelta]("tool_call_delta"),
		SSEEvent[AIBuiltinOutputDone]("output_done"),
		SSEEvent[AIBuiltinBilling]("billing"),
		SSEEvent[AIBuiltinStreamError]("error"),
	)
	result.DataOnError = true
	return result
}
