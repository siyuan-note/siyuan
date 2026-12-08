// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package apicontract

import (
	"encoding/json"
	"errors"
	"reflect"
	"strings"
	"testing"
)

func TestRequestDecodeDepth(t *testing.T) {
	body := func(groups int) string {
		return `{"id":"database","temporaryFilters":[` +
			strings.Repeat(`{"combination":"and","filters":[`, groups) +
			`{"operator":"Is empty","column":"field"}` +
			strings.Repeat(`]}`, groups) + `]}`
	}
	request, err := RenderAttributeView.Decode(strings.NewReader(body(2)))
	if err != nil {
		t.Fatal(err)
	}
	leaf := request.TemporaryFilters[0].Filters[0].Filters[0]
	if leaf.Column != "field" || leaf.Operator != "Is empty" {
		t.Fatalf("nested filter was not decoded: %+v", leaf)
	}
	if _, err = RenderAttributeView.Decode(strings.NewReader(body(maxRequestDecodeDepth / 2))); !errors.Is(err, errRequestDecodeBudget) {
		t.Fatalf("expected the depth limit, got %v", err)
	}
}

func TestRequestDecodeBudgetAcrossFields(t *testing.T) {
	var request struct {
		First  []map[string]string `json:"first"`
		Second []map[string]string `json:"second" api:"ignoretype"`
	}
	fields := map[string]json.RawMessage{"first": []byte(`[{"name":"one"}]`), "second": []byte(`[{"name":"two"}]`)}
	decoder := requestDecoder{remainingBytes: 45}
	err := decoder.fields(reflect.ValueOf(&request).Elem(), fields, 0)
	if !errors.Is(err, errRequestDecodeBudget) {
		t.Fatalf("expected the shared decoding limit, got %v", err)
	}
	if len(request.First) != 1 || request.First[0]["name"] != "one" {
		t.Fatalf("first field was not decoded: %+v", request.First)
	}
}
