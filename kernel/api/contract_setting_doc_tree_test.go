// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestAPIContractSettingDocTreeBatch(t *testing.T) {
	previousConf, previousReadOnly, previousConfDir := model.Conf, util.ReadOnly, util.ConfDir
	util.ReadOnly, util.ConfDir = true, t.TempDir()
	t.Cleanup(func() { model.Conf, util.ReadOnly, util.ConfDir = previousConf, previousReadOnly, previousConfDir })
	engine := gin.New()
	engine.POST("/api/setting/setFiletree", setFiletree)
	engine.POST("/api/setting/patch", patchSetting)
	for _, route := range []string{"/api/setting/setFiletree", "/api/setting/patch"} {
		for _, test := range []struct {
			body string
			want int
			ok   bool
		}{
			{`{"maxOpenTabCount":8}`, 32, true}, {`{"docTreeBatchSize":1}`, 1, true},
			{`{"docTreeBatchSize":null}`, 512, true}, {`{"docTreeBatchSize":100000}`, 10240, true},
			{`{"docTreeBatchSize":"64"}`, 32, false},
		} {
			model.Conf = model.NewAppConf()
			setting := conf.NewFileTree()
			setting.DocTreeBatchSize, setting.MaxListCount = new(32), 64
			model.Conf.FileTree.Store(setting)
			body := test.body
			if route == "/api/setting/patch" {
				body = `{"fileTree":` + body + `}`
			}
			writer := httptest.NewRecorder()
			request := httptest.NewRequest("POST", route, strings.NewReader(body))
			request.Header.Set("Content-Type", "application/json")
			engine.ServeHTTP(writer, request)
			requireAPIContract(t, "POST", route, writer)
			var response struct {
				Code int `json:"code"`
			}
			if err := json.Unmarshal(writer.Body.Bytes(), &response); err != nil || (response.Code == 0) != test.ok ||
				*model.Conf.FileTree.Load().DocTreeBatchSize != test.want || model.Conf.FileTree.Load().MaxListCount != 64 {
				t.Fatalf("%s %s: %s, %v", route, body, writer.Body.String(), err)
			}
		}
	}
}

func TestAPIContractSettingShowLockedNotebooks(t *testing.T) {
	previousConf, previousReadOnly, previousConfDir := model.Conf, util.ReadOnly, util.ConfDir
	util.ReadOnly, util.ConfDir = true, t.TempDir()
	t.Cleanup(func() { model.Conf, util.ReadOnly, util.ConfDir = previousConf, previousReadOnly, previousConfDir })
	engine := gin.New()
	engine.POST("/api/setting/setFiletree", setFiletree)
	engine.POST("/api/setting/patch", patchSetting)

	for _, route := range []string{"/api/setting/setFiletree", "/api/setting/patch"} {
		model.Conf = model.NewAppConf()
		model.Conf.FileTree.Store(conf.NewFileTree())
		model.NormalizeAppConf(model.Conf)
		for _, step := range []struct {
			body string
			want bool
		}{
			{`{"maxOpenTabCount":8}`, false},
			{`{"showLockedNotebooks":true}`, true},
			{`{"maxOpenTabCount":8}`, true},
			{`{"showLockedNotebooks":false}`, false},
			{`{"showLockedNotebooks":true}`, true},
			{`{"showLockedNotebooks":null}`, false},
		} {
			body := step.body
			if route == "/api/setting/patch" {
				body = `{"fileTree":` + body + `}`
			}
			writer := httptest.NewRecorder()
			request := httptest.NewRequest("POST", route, strings.NewReader(body))
			request.Header.Set("Content-Type", "application/json")
			engine.ServeHTTP(writer, request)
			requireAPIContract(t, "POST", route, writer)
			var response struct {
				Code int `json:"code"`
			}
			if err := json.Unmarshal(writer.Body.Bytes(), &response); err != nil || response.Code != 0 {
				t.Fatalf("%s %s: %s, %v", route, body, writer.Body.String(), err)
			}
			data := requestSettingSection(t, model.RoleAdministrator, `{"namespace":"fileTree"}`)
			if data.Conf == nil || data.Conf.FileTree == nil || data.Conf.FileTree.ShowLockedNotebooks == nil ||
				*data.Conf.FileTree.ShowLockedNotebooks != step.want {
				t.Fatalf("%s %s: want showLockedNotebooks %t, got %+v", route, body, step.want, data.Conf.FileTree)
			}
		}
	}
}

func TestAPIContractSettingShorthandDailyNote(t *testing.T) {
	previousConf, previousReadOnly, previousConfDir := model.Conf, util.ReadOnly, util.ConfDir
	util.ReadOnly, util.ConfDir = true, t.TempDir()
	t.Cleanup(func() { model.Conf, util.ReadOnly, util.ConfDir = previousConf, previousReadOnly, previousConfDir })
	engine := gin.New()
	engine.POST("/api/setting/setFiletree", setFiletree)
	engine.POST("/api/setting/patch", patchSetting)

	for _, route := range []string{"/api/setting/setFiletree", "/api/setting/patch"} {
		model.Conf = model.NewAppConf()
		model.Conf.FileTree.Store(conf.NewFileTree())
		model.NormalizeAppConf(model.Conf)
		for _, step := range []struct {
			body string
			want bool
		}{
			{`{"shorthandSavePath":"/Inbox"}`, false},
			{`{"shorthandDailyNote":true}`, true},
			{`{"maxOpenTabCount":8}`, true},
			{`{"shorthandDailyNote":false}`, false},
			{`{"shorthandDailyNote":true}`, true},
			{`{"shorthandDailyNote":null}`, false},
		} {
			body := step.body
			if route == "/api/setting/patch" {
				body = `{"fileTree":` + body + `}`
			}
			writer := httptest.NewRecorder()
			request := httptest.NewRequest("POST", route, strings.NewReader(body))
			request.Header.Set("Content-Type", "application/json")
			engine.ServeHTTP(writer, request)
			requireAPIContract(t, "POST", route, writer)
			var response struct {
				Code int `json:"code"`
			}
			if err := json.Unmarshal(writer.Body.Bytes(), &response); err != nil || response.Code != 0 {
				t.Fatalf("%s %s: %s, %v", route, body, writer.Body.String(), err)
			}
			data := requestSettingSection(t, model.RoleAdministrator, `{"namespace":"fileTree"}`)
			if data.Conf == nil || data.Conf.FileTree == nil || data.Conf.FileTree.ShorthandDailyNote != step.want || data.Conf.FileTree.ShorthandSavePath != "/Inbox" {
				t.Fatalf("%s %s: want shorthandDailyNote %t, got %+v", route, body, step.want, data.Conf.FileTree)
			}
		}
	}
}

func TestAPIContractSettingFixedPinnedDocs(t *testing.T) {
	gin.SetMode(gin.TestMode)
	previousConf, previousReadOnly, previousConfDir := model.Conf, util.ReadOnly, util.ConfDir
	util.ReadOnly, util.ConfDir = true, t.TempDir()
	t.Cleanup(func() { model.Conf, util.ReadOnly, util.ConfDir = previousConf, previousReadOnly, previousConfDir })
	engine := gin.New()
	engine.POST("/api/setting/setFiletree", setFiletree)
	engine.POST("/api/setting/patch", patchSetting)
	for _, path := range []string{"/api/setting/setFiletree", "/api/setting/patch"} {
		for _, entry := range []struct {
			body            string
			desktop, mobile bool
			ok              bool
		}{
			{`{"maxOpenTabCount":8}`, false, true, true},
			{`{"fixedPinnedDocs":true}`, true, true, true},
			{`{"mobileFixedPinnedDocs":false}`, false, false, true},
			{`{"fixedPinnedDocs":null,"mobileFixedPinnedDocs":false}`, true, false, true},
			{`{"mobileFixedPinnedDocs":null}`, false, true, true},
			{`{"fixedPinnedDocs":"true"}`, false, true, false},
			{`{"mobileFixedPinnedDocs":1}`, false, true, false},
		} {
			model.Conf = model.NewAppConf()
			fileTree := conf.NewFileTree()
			fileTree.FixedPinnedDocs = new(false)
			model.Conf.FileTree.Store(fileTree)
			body := entry.body
			if path == "/api/setting/patch" {
				body = `{"fileTree":` + body + `}`
			}
			recorder := httptest.NewRecorder()
			request := httptest.NewRequest("POST", path, strings.NewReader(body))
			request.Header.Set("Content-Type", "application/json")
			engine.ServeHTTP(recorder, request)
			requireAPIContract(t, "POST", path, recorder)
			var response struct {
				Code int                          `json:"code"`
				Data *apicontract.SettingFileTree `json:"data"`
			}
			if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil {
				t.Fatal(err)
			}
			current := model.Conf.FileTree.Load()
			if (response.Code == 0) != entry.ok || *current.FixedPinnedDocs != entry.desktop || *current.MobileFixedPinnedDocs != entry.mobile {
				t.Fatalf("%s %s: unexpected result %s", path, body, recorder.Body.String())
			}
			if entry.ok && path == "/api/setting/setFiletree" &&
				(response.Data == nil || response.Data.FixedPinnedDocs == nil || response.Data.MobileFixedPinnedDocs == nil ||
					*response.Data.FixedPinnedDocs != entry.desktop || *response.Data.MobileFixedPinnedDocs != entry.mobile) {
				t.Fatalf("response lost pinned document preferences: %s", recorder.Body.String())
			}
		}
	}
}
