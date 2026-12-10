// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package apicontract

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

func TestBuiltinAIWireSamples(t *testing.T) {
	bundle, err := BuildBundle()
	if err != nil {
		t.Fatal(err)
	}
	const stream = "/api/ai/builtin/stream"
	events := map[string]string{
		"accepted":        `{"requestId":"r1","requestKey":"k1","priceVersion":"test-v1"}`,
		"content":         `{"text":"第一段"}`,
		"tool_call_delta": `{"index":0,"id":"call1","name":"lookup","arguments":"{\"id\":\""}`,
		"output_done":     `{"finishReason":"stop","generationState":"SUCCEEDED"}`,
		"billing":         `{"requestId":"r1","requestKey":"k1","generationState":"SUCCEEDED","billingState":"SETTLED","terminal":true,"chargedUnits":"4000000","giftChargedUnits":"0","cashChargedUnits":"3000000","debtIncurredUnits":"1000000","availableUnits":"-1000000","totalTokens":3250,"settlementReason":null}`,
	}
	for name, payload := range events {
		if err = bundle.ValidateSSEEvent(http.MethodPost, stream, name, []byte(payload)); err != nil {
			t.Errorf("%s: %v", name, err)
		}
	}
	billingWithUsage := strings.TrimSuffix(events["billing"], "}") + `,"promptTokens":1250,"completionTokens":2000,"cachedTokens":0}`
	if err = bundle.ValidateSSEEvent(http.MethodPost, stream, "billing", []byte(billingWithUsage)); err != nil {
		t.Fatalf("billing with usage: %v", err)
	}
	response := `{"code":-1,"msg":"insufficient funds","data":{"reason":"INSUFFICIENT_FUNDS","availableUnits":"-1000000"}}`
	if err = bundle.ValidateHTTPResponse(http.MethodPost, stream, http.StatusOK, "application/json", []byte(response)); err != nil {
		t.Fatal(err)
	}
	account := `{"code":0,"msg":"","data":{"contractVersion":1,"accountStatus":1,"statusVersion":1,"hasAIHistory":true,"availableUnits":"9007199254740993"}}`
	if err = bundle.ValidateHTTPResponse(http.MethodPost, "/api/ai/builtin/getAccount", http.StatusOK, "application/json", []byte(account)); err != nil {
		t.Fatal(err)
	}
	if err = bundle.ValidateHTTPResponse(http.MethodPost, "/api/ai/builtin/getAccount", http.StatusOK, "application/json",
		[]byte(strings.ReplaceAll(account, `"9007199254740993"`, "9007199254740993"))); err == nil {
		t.Fatal("numeric representation accepted for monetary units")
	}
}

func TestBuiltinAIRechargeDeadlineContract(t *testing.T) {
	bundle, err := BuildBundle()
	if err != nil {
		t.Fatal(err)
	}
	const path = "/api/ai/builtin/getRecharge"
	for _, sample := range []struct {
		deadline *int64
		expected string
	}{
		{nil, `"alipayPayDeadlineAt":null`},
		{new(int64(1796524200000)), `"alipayPayDeadlineAt":1796524200000`},
	} {
		response := Success(AIBuiltinRecharge{
			ID: "fixture", OrderState: "PENDING", PaymentChannel: "alipay", OrderAmountFen: 300,
			AlipayPayDeadlineAt: sample.deadline, CreditedUnits: "0", DebtRepaidAtCreditUnits: "0",
		})
		payload, err := json.Marshal(response)
		if err != nil {
			t.Fatal(err)
		}
		if !strings.Contains(string(payload), sample.expected) {
			t.Fatalf("deadline did not serialize as expected: %s", payload)
		}
		if err = bundle.ValidateHTTPResponse(http.MethodPost, path, http.StatusOK, "application/json", payload); err != nil {
			t.Fatal(err)
		}
	}
}
