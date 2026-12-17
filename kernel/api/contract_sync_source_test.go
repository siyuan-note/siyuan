// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/dejavu"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestAPIContractSyncSourceDecision(t *testing.T) {
	syncTestConfiguration(t)
	engine := gin.New()
	engine.POST("/api/sync/performSync", performSync)
	for _, body := range []string{
		`{"source":"changed","localID":"local","cloudID":"cloud"}`,
		`{"source":"changed","upload":true}`,
		`{"source":"changed","localID":"local","cloudID":"cloud","upload":null}`,
		`{"source":"changed","localID":3,"cloudID":"cloud","upload":true}`,
	} {
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, httptest.NewRequest("POST", "/api/sync/performSync", strings.NewReader(body)))
		requireAPIContract(t, "POST", "/api/sync/performSync", recorder)
		var response struct{ Code int }
		if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil || response.Code != -1 {
			t.Fatalf("invalid decision accepted: %s %v", recorder.Body.String(), err)
		}
	}
	// A new endpoint's response is validated through the actual HTTP adapter.
	engine.POST("/api/sync/getSyncSourceState", contractHandler(apicontract.GetSyncSourceState,
		func(_ *gin.Context, _ apicontract.EmptyRequest) apicontract.Response[apicontract.SyncSourceState] {
			return apicontract.Success(apicontract.SyncSourceState{Pending: true, Source: "source", LocalID: "local", CloudID: "cloud", LocalFiles: 12, CloudFiles: 10, CloudCreated: 123, CloudDevice: "device", UploadFiles: 3, OverwriteFiles: 1, RemoveFiles: 2})
		}))
	recorder := httptest.NewRecorder()
	engine.ServeHTTP(recorder, httptest.NewRequest("POST", "/api/sync/getSyncSourceState", strings.NewReader("ignored")))
	requireAPIContract(t, "POST", "/api/sync/getSyncSourceState", recorder)
}

func TestAPIContractManualSyncPreviewCancellation(t *testing.T) {
	setupDeferredAssetAPIWorkspace(t, false, nil)
	model.Conf.Sync.Load().Mode = 3
	langs := util.Langs
	t.Cleanup(func() { util.Langs = langs })
	const canceled = "Sync canceled"
	util.Langs = map[string]map[int]string{"en": {433: canceled}}

	const path = "/api/sync/getSyncSourceState"
	engine := gin.New()
	engine.POST(path, getSyncSourceState)
	connection := connectSettingNotifications(t, engine)
	request := httptest.NewRequest("POST", path, nil)
	request.Header.Set(syncNoticeHeader, "2")
	recorder := httptest.NewRecorder()
	done := make(chan struct{})
	t.Cleanup(func() { <-done })
	go func() {
		defer close(done)
		engine.ServeHTTP(recorder, request)
	}()

	// 在编辑器确认保存前取消，确保覆盖预览阶段的 HTTP 返回和实际推送。
	_ = connection.SetReadDeadline(time.Now().Add(5 * time.Second))
	var noticeID string
	for {
		var event struct {
			Cmd, Msg string
			Code     int
			Data     struct{ TaskID, Phase, ID string }
		}
		if err := connection.ReadJSON(&event); err != nil {
			t.Fatal(err)
		}
		if event.Cmd == "syncProgress" && event.Data.Phase == "preparing" {
			if !model.CancelSyncCheckout(event.Data.TaskID) {
				t.Fatal("preview could not be canceled")
			}
		}
		if event.Cmd == "msg" {
			if event.Code != 0 || event.Msg != canceled || noticeID != "" {
				t.Fatalf("unexpected notification: %+v", event)
			}
			noticeID = event.Data.ID
		}
		if event.Cmd == "syncProgress" && event.Data.Phase == "done" {
			break
		}
	}
	<-done
	requireAPIContract(t, "POST", path, recorder)
	var response struct {
		Code int
		Msg  string
	}
	if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil || response.Code != -1 || response.Msg != canceled {
		t.Fatalf("unexpected preview response: %s (%v)", recorder.Body, err)
	}
	if header := recorder.Header().Get(syncNoticeHeader); noticeID == "" || header != noticeID+";0;10000" {
		t.Fatalf("preview notice %q did not match push %q", header, noticeID)
	}
}

func TestAPIContractSyncSourcePreviewFailure(t *testing.T) {
	for _, fixture := range []struct {
		err  error
		code int
		msg  string
	}{
		{dejavu.ErrSyncSourcePreviewChanged, 2, ""},
		{fmt.Errorf("wrapped: %w", dejavu.ErrSyncSourcePreviewChanged), 2, ""},
		{errors.New("cloud unavailable"), -1, "cloud unavailable"},
	} {
		engine := gin.New()
		engine.POST("/api/sync/performSync", contractHandler(apicontract.PerformSync,
			func(c *gin.Context, _ apicontract.PerformSyncRequest) apicontract.Response[apicontract.Null] {
				return syncSourceDecisionFailure(c, fixture.err)
			}))
		recorder := httptest.NewRecorder()
		request := httptest.NewRequest("POST", "/api/sync/performSync", strings.NewReader(`{}`))
		request.Header.Set(syncNoticeHeader, "2")
		engine.ServeHTTP(recorder, request)
		requireAPIContract(t, "POST", "/api/sync/performSync", recorder)
		if notice := recorder.Header().Get(syncNoticeHeader); notice != "" {
			t.Fatalf("unexpected sync notice for %v: %q", fixture.err, notice)
		}
		var response struct {
			Code int
			Msg  string
			Data json.RawMessage
		}
		if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil || response.Code != fixture.code || response.Msg != fixture.msg || string(response.Data) != "null" {
			t.Fatalf("unexpected decision failure: %s %v", recorder.Body.String(), err)
		}
	}
}
