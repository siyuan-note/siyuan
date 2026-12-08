// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package server

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
)

func TestCORSMiddlewareAllowsAppIDHeader(t *testing.T) {
	gin.SetMode(gin.TestMode)
	recorder := httptest.NewRecorder()
	context, _ := gin.CreateTestContext(recorder)
	context.Request = httptest.NewRequest(http.MethodOptions, "/api/file/putFile", nil)

	corsMiddleware()(context)

	if recorder.Code != http.StatusNoContent {
		t.Fatalf("expected status %d, got %d", http.StatusNoContent, recorder.Code)
	}
	allowedHeaders := strings.ToLower(recorder.Header().Get("Access-Control-Allow-Headers"))
	if !strings.Contains(allowedHeaders, strings.ToLower("X-SiYuan-App-ID")) {
		t.Fatalf("app id header is not allowed by CORS: %s", allowedHeaders)
	}
}

func TestCORSMiddlewareDoesNotAllowCrossOriginWallpaper(t *testing.T) {
	testCORSMiddlewarePrivateRoute(t, apicontract.SystemGetLockScreenWallpaper.Definition().Path)
}

func TestCORSMiddlewareDoesNotAllowCrossOriginOIDCCallback(t *testing.T) {
	testCORSMiddlewarePrivateRoute(t, apicontract.SystemOIDCCallback.Definition().Path)
}

func testCORSMiddlewarePrivateRoute(t *testing.T, path string) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	engine := gin.New()
	engine.Use(corsMiddleware())
	engine.GET(path, func(c *gin.Context) { c.Status(http.StatusOK) })

	for _, test := range []struct {
		method string
		status int
	}{
		{http.MethodGet, http.StatusOK},
		{http.MethodOptions, http.StatusNoContent},
	} {
		t.Run(test.method, func(t *testing.T) {
			request := httptest.NewRequest(test.method, path+"?v=1", nil)
			request.Header.Set("Origin", "https://other.example")
			if test.method == http.MethodOptions {
				request.Header.Set("Access-Control-Request-Method", http.MethodGet)
			}
			response := httptest.NewRecorder()
			engine.ServeHTTP(response, request)
			if response.Code != test.status {
				t.Fatalf("expected status %d, got %d", test.status, response.Code)
			}
			for header := range response.Header() {
				if strings.HasPrefix(header, "Access-Control-") {
					t.Errorf("private response advertised CORS: %s", header)
				}
			}
		})
	}
}
