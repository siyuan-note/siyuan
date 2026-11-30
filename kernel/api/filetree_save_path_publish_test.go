// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/siyuan/kernel/model"
)

func TestAPIContractSavePathResolversRequireAdministrator(t *testing.T) {
	for _, role := range []model.Role{model.RoleReader, model.RoleEditor, model.RoleAdministrator} {
		engine := gin.New()
		engine.Use(func(c *gin.Context) { c.Set(model.RoleContextKey, role) })
		ServeAPI(engine)
		for _, name := range []string{"getDocCreateSavePath", "getRefCreateSavePath", "getShorthandSavePath"} {
			route := "/api/filetree/" + name
			recorder := httptest.NewRecorder()
			request := httptest.NewRequest(http.MethodPost, route, strings.NewReader("{"))
			request.Header.Set("Content-Type", "application/json")
			engine.ServeHTTP(recorder, request)
			if role == model.RoleAdministrator {
				requireAPIContract(t, http.MethodPost, route, recorder)
				if !strings.Contains(recorder.Body.String(), `"code":-1`) {
					t.Errorf("%s did not validate the administrator request: %s", name, recorder.Body)
				}
			} else if recorder.Code != http.StatusForbidden || recorder.Body.Len() != 0 {
				t.Errorf("%s returned data for role %d: %d %s", name, role, recorder.Code, recorder.Body)
			}
		}
	}
}
