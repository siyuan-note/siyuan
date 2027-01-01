// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"strings"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/cache"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

const collectionScopesPath = "/api/av/getAttributeViewCollectionScopes"

func collectionScopesRequest(t *testing.T, role model.Role, body string) *httptest.ResponseRecorder {
	t.Helper()
	gin.SetMode(gin.TestMode)
	engine := gin.New()
	engine.Use(boxLeaseMiddleware, func(c *gin.Context) { c.Set(model.RoleContextKey, role); c.Next() })
	registerAvRoutes(engine)
	recorder := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, collectionScopesPath, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	engine.ServeHTTP(recorder, req)
	return recorder
}

func requireCollectionScopes(t *testing.T, notebook string, expected []apicontract.AVBlockCollectionScopeSummary) {
	t.Helper()
	body, err := json.Marshal(apicontract.AVBlockCollectionScopesRequest{EncryptedNotebook: notebook})
	if err != nil {
		t.Fatal(err)
	}
	rec := collectionScopesRequest(t, model.RoleAdministrator, string(body))
	requireAPIContract(t, http.MethodPost, collectionScopesPath, rec)
	var response struct {
		Code int
		Data []apicontract.AVBlockCollectionScopeSummary
	}
	if err = json.Unmarshal(rec.Body.Bytes(), &response); err != nil || response.Code != 0 ||
		!reflect.DeepEqual(response.Data, expected) {
		t.Fatalf("unexpected collection scopes: %s (%v), want %+v", rec.Body.String(), err, expected)
	}
}

func requireCollectionScopesError(t *testing.T, body string) {
	t.Helper()
	rec := collectionScopesRequest(t, model.RoleAdministrator, body)
	requireAPIContract(t, http.MethodPost, collectionScopesPath, rec)
	var response struct {
		Code int
		Data json.RawMessage
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &response); err != nil || response.Code != -1 || string(response.Data) != "null" {
		t.Fatalf("incomplete query returned success: %s (%v)", rec.Body.String(), err)
	}
}

func TestAPIContractAttributeViewCollectionScopes(t *testing.T) {
	setupAttributeViewContextFilterAPITest(t)
	requireCollectionScopes(t, "", []apicontract.AVBlockCollectionScopeSummary{})
	view := av.NewAttributeView(ast.NewNodeID())
	notebook, doc := ast.NewNodeID(), ast.NewNodeID()
	zero, no := 0, false
	view.Automations = &av.AutomationConfig{Spec: 7, Rules: []*av.AutomationRule{
		{ID: ast.NewNodeID(), Name: "private rule name", Enabled: true, Trigger: "block",
			BlockSource: &av.AutomationBlockSource{NotebookIDs: []string{notebook}, DocumentIDs: []string{doc},
				DocumentDepth: &zero, IncludeSelectedDocuments: &no, Tags: []string{"private tag"}},
			Actions: []*av.AutomationAction{{Type: "collect", Target: "current"}}},
		{ID: ast.NewNodeID(), Enabled: true, Trigger: "block", BlockSource: &av.AutomationBlockSource{DocumentIDs: []string{doc}}},
		{ID: ast.NewNodeID(), Enabled: false, Trigger: "block", BlockSource: &av.AutomationBlockSource{NotebookIDs: []string{ast.NewNodeID()}}},
		{ID: ast.NewNodeID(), Enabled: true, Trigger: "added"},
	}}
	if err := av.SaveAttributeView(view); err != nil {
		t.Fatal(err)
	}
	// 未知范围不能从候选中排除；使用未来版本头部，冷扫描应返回 null 范围。
	unknown := ast.NewNodeID()
	path := filepath.Join(util.DataDir, "storage", "av", unknown+".json")
	data, err := json.Marshal(map[string]any{"id": unknown, "spec": av.CurrentSpec + 1, "automations": view.Automations})
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
	cache.ClearAVCache()
	expected := []apicontract.AVBlockCollectionScopeSummary{
		{AvID: view.ID, Scopes: []*apicontract.AVBlockCollectionScope{
			{NotebookIDs: []string{notebook}, DocumentIDs: []string{doc}, DocumentDepth: &zero, IncludeSelectedDocuments: &no},
			{DocumentIDs: []string{doc}},
		}},
		{AvID: unknown, Scopes: []*apicontract.AVBlockCollectionScope{nil}},
	}
	sort.Slice(expected, func(i, j int) bool { return expected[i].AvID < expected[j].AvID })
	before, err := os.ReadFile(av.GetAttributeViewDataPath(view.ID))
	if err != nil {
		t.Fatal(err)
	}
	for range 2 {
		requireCollectionScopes(t, "", expected)
	}
	rec := collectionScopesRequest(t, model.RoleAdministrator, "{}")
	for _, secret := range []string{"private rule name", "private tag", "actions", "conditions", "keyValues", "rules", "ruleID"} {
		if bytes.Contains(rec.Body.Bytes(), []byte(secret)) {
			t.Fatalf("query returned private or unnecessary fields: %s", rec.Body.String())
		}
	}
	after, err := os.ReadFile(av.GetAttributeViewDataPath(view.ID))
	if err != nil || !bytes.Equal(before, after) {
		t.Fatal("query modified database", err)
	}
	// 保存后不等待文件时间戳变化；禁用和删除规则应立即生效。
	view.Automations.Rules[0].Enabled = false
	view.Automations.Rules = view.Automations.Rules[:1]
	if err = av.SaveAttributeView(view); err != nil {
		t.Fatal(err)
	}
	requireCollectionScopes(t, "", []apicontract.AVBlockCollectionScopeSummary{{AvID: unknown, Scopes: []*apicontract.AVBlockCollectionScope{nil}}})
	if err = os.Remove(path); err != nil {
		t.Fatal(err)
	}
	cache.ClearAVCache()
	requireCollectionScopes(t, "", []apicontract.AVBlockCollectionScopeSummary{})
	// 冷索引读取失败不能伪装成空列表。
	if err = os.WriteFile(path, []byte("{"), 0600); err != nil {
		t.Fatal(err)
	}
	cache.ClearAVCache()
	requireCollectionScopesError(t, "{}")
	for _, role := range []model.Role{model.RoleReader, model.RoleEditor} {
		if rec = collectionScopesRequest(t, role, "{}"); rec.Code != http.StatusForbidden {
			t.Fatalf("non-admin query accepted: %d", rec.Code)
		}
	}
}

func TestAPIContractAttributeViewCollectionScopesBoundaryAdmission(t *testing.T) {
	_, locked := setupArchiveWorkspace(t)
	cache.ClearAVCache()
	t.Cleanup(cache.ClearAVCache)
	for _, body := range []string{`{"encryptedNotebook":"../storage"}`, `{"encryptedNotebook":"` + ast.NewNodeID() + `"}`, `{"encryptedNotebook":"` + locked + `"}`, `{"encryptedNotebook":123}`} {
		requireCollectionScopesError(t, body)
	}
	requireCollectionScopes(t, "", []apicontract.AVBlockCollectionScopeSummary{})
}

func assertCollectionScopesEncryptedBoundaries(t *testing.T, boxes []string) {
	t.Helper()
	expected := map[string][]apicontract.AVBlockCollectionScopeSummary{}
	for _, box := range append([]string{""}, boxes...) {
		view := av.NewAttributeView(ast.NewNodeID())
		av.SetAVBoxID(view.ID, box)
		defer av.SetAVBoxID(view.ID, "")
		doc := ast.NewNodeID()
		view.Automations = &av.AutomationConfig{Spec: 5, Rules: []*av.AutomationRule{{
			ID: ast.NewNodeID(), Enabled: true, Trigger: "block", BlockSource: &av.AutomationBlockSource{DocumentIDs: []string{doc}},
		}}}
		if err := av.SaveAttributeView(view); err != nil {
			t.Fatal(err)
		}
		expected[box] = []apicontract.AVBlockCollectionScopeSummary{
			{AvID: view.ID, Scopes: []*apicontract.AVBlockCollectionScope{{DocumentIDs: []string{doc}}}},
		}
	}
	for box, scopes := range expected {
		requireCollectionScopes(t, box, scopes)
	}
}
