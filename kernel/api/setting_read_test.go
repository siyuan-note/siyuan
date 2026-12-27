// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func requestSettingSection(t *testing.T, role model.Role, body string) apicontract.SettingSectionData {
	t.Helper()
	gin.SetMode(gin.TestMode)
	engine := gin.New()
	engine.Use(func(c *gin.Context) { c.Set(model.RoleContextKey, role) })
	engine.POST("/api/setting/getSection", getSettingSection)
	recorder := httptest.NewRecorder()
	engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, "/api/setting/getSection", strings.NewReader(body)))
	requireAPIContract(t, "POST", "/api/setting/getSection", recorder)
	var response struct {
		Code int                            `json:"code"`
		Data apicontract.SettingSectionData `json:"data"`
		Msg  string                         `json:"msg"`
	}
	if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil {
		t.Fatalf("unmarshal getSection response failed: %s (%v)", recorder.Body.String(), err)
	}
	if response.Code != 0 {
		t.Fatalf("getSection failed: %s", response.Msg)
	}
	return response.Data
}

func TestAPIContractSettingSectionReadsSingleSection(t *testing.T) {
	previousConf, previousReadOnly := model.Conf, util.ReadOnly
	util.ReadOnly = true
	t.Cleanup(func() { model.Conf, util.ReadOnly = previousConf, previousReadOnly })
	model.Conf = model.NewAppConf()
	model.Conf.Editor.Store(conf.NewEditor())
	model.Conf.Editor.Load().FontSize = 18
	model.Conf.FileTree.Store(conf.NewFileTree())
	model.Conf.FileTree.Load().Sort = 3
	model.Conf.AI.Store(conf.NewAI())
	model.NormalizeAppConf(model.Conf)

	data := requestSettingSection(t, model.RoleAdministrator, `{"namespace":"editor"}`)
	if data.Namespace != "editor" || data.Conf == nil || data.Conf.Editor == nil {
		t.Fatalf("missing editor section: %+v", data)
	}
	if data.Conf.Editor.FontSize != 18 {
		t.Fatalf("editor section did not reflect the stored value: %+v", data.Conf.Editor)
	}
	// 其余配置段不随单段读取返回，避免重复传输完整配置。
	if data.Conf.FileTree != nil || data.Conf.Appearance != nil || data.Conf.AI != nil || data.Conf.Keymap != nil {
		t.Fatalf("unexpected sections in a single-section response: %+v", data.Conf)
	}
	if data.SettingTasks == nil {
		t.Fatal("setting tasks snapshot missing")
	}
	if data.Revision != model.ConfNamespaceRevision("editor") {
		t.Fatalf("revision %d is not the editor revision %d", data.Revision, model.ConfNamespaceRevision("editor"))
	}
}

func TestAPIContractSettingSectionVisibility(t *testing.T) {
	previousConf, previousReadOnly := model.Conf, util.ReadOnly
	util.ReadOnly = true
	t.Cleanup(func() { model.Conf, util.ReadOnly = previousConf, previousReadOnly })
	model.Conf = model.NewAppConf()
	ai := conf.NewAI()
	ai.Providers = []*conf.Provider{{ID: "20261019120000-prov001", BaseURL: "https://example.com", APIKey: "secret-key", Enabled: true}}
	ai.Web.ExaAPIKey = "secret-exa-key"
	model.Conf.AI.Store(ai)
	model.Conf.System.Store(conf.NewSystem())
	model.NormalizeAppConf(model.Conf)

	admin := requestSettingSection(t, model.RoleAdministrator, `{"namespace":"ai"}`)
	if admin.Conf == nil || admin.Conf.AI == nil || len(admin.Conf.AI.Providers) != 1 ||
		admin.Conf.AI.Providers[0].APIKey != "secret-key" || admin.Conf.AI.Web == nil || admin.Conf.AI.Web.ExaAPIKey != "secret-exa-key" {
		t.Fatalf("administrator did not receive AI credentials: %+v", admin.Conf)
	}

	// 非管理员使用与 getConf 相同的脱敏规则，不返回任何凭据。
	reader := requestSettingSection(t, model.RoleReader, `{"namespace":"ai"}`)
	if reader.Conf == nil || reader.Conf.AI == nil || len(reader.Conf.AI.Providers) != 0 || reader.Conf.AI.Web != nil {
		t.Fatalf("non-administrator received AI credentials: %+v", reader.Conf)
	}

	system := requestSettingSection(t, model.RoleAdministrator, `{"namespace":"system"}`)
	if system.Conf == nil || system.Conf.System == nil || system.Conf.Api == nil || system.Conf.OIDC == nil {
		t.Fatalf("system section did not include the access authorization fields: %+v", system.Conf)
	}
	// 发布角色读取 system 段时与完整配置一致，带上只读标记。
	publish := requestSettingSection(t, model.RoleReader, `{"namespace":"system"}`)
	if publish.Conf == nil || !publish.Conf.ReadOnly {
		t.Fatalf("system section lost the read-only flag: %+v", publish.Conf)
	}
}

func TestAPIContractPublishFileTreeDestinations(t *testing.T) {
	previousConf := model.Conf
	t.Cleanup(func() { model.Conf = previousConf })
	model.Conf = model.NewAppConf()
	model.NormalizeAppConf(model.Conf)
	fileTree := model.Conf.FileTree.Load()
	fileTree.RefCreateSaveBox, fileTree.RefCreateSavePath = "reference-notebook", "/References"
	fileTree.DocCreateSaveBox, fileTree.DocCreateSavePath, fileTree.DocCreateTemplatePath = "document-notebook", "/Documents", "/Templates/New"
	fileTree.ShorthandSaveBox, fileTree.ShorthandSavePath = "shorthand-notebook", "/Shorthand"
	fileTree.ShorthandDailyNote = true
	fileTree.AlwaysSelectOpenedFile = true

	gin.SetMode(gin.TestMode)
	const path = "/api/system/getConf"
	destinations := func(got *apicontract.SettingFileTree) [7]string {
		return [7]string{got.RefCreateSaveBox, got.RefCreateSavePath, got.DocCreateSaveBox, got.DocCreateSavePath,
			got.DocCreateTemplatePath, got.ShorthandSaveBox, got.ShorthandSavePath}
	}
	private := destinations(settingFileTreePayload(fileTree))
	for _, role := range []model.Role{model.RoleReader, model.RoleVisitor, model.RoleEditor, model.RoleAdministrator} {
		engine := gin.New()
		engine.Use(func(c *gin.Context) { c.Set(model.RoleContextKey, role) })
		engine.POST(path, getConf)
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, path, nil))
		requireAPIContract(t, http.MethodPost, path, recorder)
		var response struct {
			Code int                        `json:"code"`
			Data apicontract.SystemConfData `json:"data"`
		}
		if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil || response.Code != 0 || response.Data.Conf == nil {
			t.Fatalf("getConf failed for role %d: %v", role, err)
		}
		section := requestSettingSection(t, role, `{"namespace":"fileTree"}`)
		for _, got := range []*apicontract.SettingFileTree{response.Data.Conf.FileTree, section.Conf.FileTree} {
			if got == nil || !got.AlwaysSelectOpenedFile {
				t.Fatalf("role %d lost public file-tree preferences: %+v", role, got)
			}
			want := private
			if model.IsReadOnlyRole(role) {
				want = [7]string{}
			}
			if targets := destinations(got); targets != want || got.ShorthandDailyNote == model.IsReadOnlyRole(role) {
				t.Fatalf("role %d: got file-tree destinations %v, want %v", role, targets, want)
			}
		}
	}
}

func TestAPIContractSettingSectionRejectsUnknownNamespace(t *testing.T) {
	previousConf, previousReadOnly := model.Conf, util.ReadOnly
	util.ReadOnly = true
	gin.SetMode(gin.TestMode)
	t.Cleanup(func() { model.Conf, util.ReadOnly = previousConf, previousReadOnly })
	model.Conf = model.NewAppConf()
	model.NormalizeAppConf(model.Conf)

	engine := gin.New()
	engine.POST("/api/setting/getSection", getSettingSection)
	for _, body := range []string{`{"namespace":"unknown"}`, `{"namespace":""}`, `{}`} {
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, "/api/setting/getSection", strings.NewReader(body)))
		var response struct {
			Code int `json:"code"`
		}
		if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil || response.Code == 0 {
			t.Fatalf("invalid namespace accepted: %s (%v)", body, err)
		}
	}
}
