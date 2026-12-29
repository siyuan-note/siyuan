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
	"github.com/siyuan-note/siyuan/kernel/agent"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestAPIContractAISessionBatchRemoval(t *testing.T) {
	aiContractConfiguration(t)
	const first = "20261020120000-abcdefg"
	const busy = "20261020120001-abcdefg"
	const last = "20261020120002-abcdefg"
	const keep = "20261020120003-abcdefg"
	for _, id := range []string{first, busy, last, keep} {
		if _, _, err := agent.SaveSessionState([]byte(`{"id":"` + id + `"}`)); err != nil {
			t.Fatal(err)
		}
	}
	sessionsMu.Lock()
	runningSessions[busy] = &runningSession{}
	sessionsMu.Unlock()
	t.Cleanup(func() {
		sessionsMu.Lock()
		delete(runningSessions, busy)
		sessionsMu.Unlock()
	})
	const path = "/api/ai/agent/removeSessions"
	engine := gin.New()
	engine.POST(path, removeSessions)
	call := func(body string, code int) apicontract.AIRemoveSessionsData {
		t.Helper()
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, httptest.NewRequest("POST", path, strings.NewReader(body)))
		requireAPIContract(t, "POST", path, recorder)
		var result struct {
			Code int
			Data apicontract.AIRemoveSessionsData
		}
		if err := json.Unmarshal(recorder.Body.Bytes(), &result); err != nil || result.Code != code {
			t.Fatalf("%s: %s %v", body, recorder.Body.String(), err)
		}
		return result.Data
	}
	for _, body := range []string{`{}`, `{"ids":[]}`, `{"ids":["` + first + `","../bad"]}`, `{"ids":["` + first + `","` + first + `"]}`} {
		call(body, -1)
	}
	if list := agent.ListSessions(1, 30, ""); list.Total != 4 {
		t.Fatal("invalid batch removed sessions")
	}
	body := `{"ids":["` + first + `","` + busy + `","` + last + `"]}`
	for i := 0; i < 2; i++ {
		result := call(body, 0)
		if strings.Join(result.Deleted, ",") != first+","+last || strings.Join(result.Running, ",") != busy || len(result.Failed) != 0 {
			t.Fatalf("unexpected results: %+v", result)
		}
	}
	if list := agent.ListSessions(1, 30, ""); list.Total != 2 || list.Sessions[0].ID != keep || list.Sessions[1].ID != busy {
		t.Fatalf("unexpected remaining sessions: %+v", list)
	}
}

func TestAPIContractAISessionBatchRemovalAuthorization(t *testing.T) {
	aiContractConfiguration(t)
	previous := util.ReadOnly
	t.Cleanup(func() { util.ReadOnly = previous })
	for _, test := range []struct {
		role     model.Role
		readonly bool
		status   int
	}{
		{model.RoleReader, false, http.StatusForbidden},
		{model.RoleEditor, false, http.StatusForbidden},
		{model.RoleAdministrator, true, http.StatusOK},
	} {
		util.ReadOnly = test.readonly
		engine := gin.New()
		engine.Use(func(c *gin.Context) { c.Set(model.RoleContextKey, test.role); c.Next() })
		ServeAPI(engine)
		request := httptest.NewRequest("POST", "/api/ai/agent/removeSessions", nil)
		request.Body = aiUnreadBody{t: t}
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, request)
		if recorder.Code != test.status || (test.readonly && !strings.Contains(recorder.Body.String(), `"code":-1`)) {
			t.Fatalf("admission: %d %s", recorder.Code, recorder.Body.String())
		}
	}
}
