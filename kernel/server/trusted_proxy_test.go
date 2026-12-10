// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package server

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/siyuan/kernel/model"
)

func TestConfiguredTrustedProxyClientIP(t *testing.T) {
	for _, test := range []struct {
		name, trusted, peer, forwarded, want string
	}{
		{"default loopback", "", "127.0.0.1:1234", "192.0.2.10", "192.0.2.10"},
		{"unconfigured proxy", "", "192.0.2.20:1234", "192.0.2.10", "192.0.2.20"},
		{"configured proxy, first client", "192.0.2.20, 2001:db8::2", "192.0.2.20:1234", "192.0.2.10", "192.0.2.10"},
		{"configured proxy, second client", "192.0.2.20", "192.0.2.20:1234", "192.0.2.11", "192.0.2.11"},
		{"configured IPv6 proxy", "2001:db8::2", "[2001:db8::2]:1234", "2001:db8::10", "2001:db8::10"},
		{"untrusted peer", "192.0.2.20", "192.0.2.21:1234", "192.0.2.10", "192.0.2.21"},
		{"missing client address", "192.0.2.20", "192.0.2.20:1234", "", "192.0.2.20"},
	} {
		t.Run(test.name, func(t *testing.T) {
			engine := gin.New()
			if err := configureTrustedProxies(engine, test.trusted); err != nil {
				t.Fatal(err)
			}
			engine.GET("/", func(c *gin.Context) {
				if got := c.ClientIP(); got != test.want {
					t.Errorf("client IP = %s, want %s", got, test.want)
				}
				if model.IsLocalRequest(c) {
					t.Error("proxy request received local privileges")
				}
				c.Status(http.StatusNoContent)
			})
			request := httptest.NewRequest(http.MethodGet, "/", nil)
			request.RemoteAddr = test.peer
			request.Header.Set("X-Forwarded-For", test.forwarded)
			engine.ServeHTTP(httptest.NewRecorder(), request)
		})
	}
}

func TestConfiguredTrustedProxyRejectsInvalidAddresses(t *testing.T) {
	for _, invalid := range []string{"192.0.2.0/24", "localhost", "192.0.2.20,", "0.0.0.0", "::", "::ffff:0.0.0.0", "ff02::1", "fe80::1%eth0"} {
		if err := configureTrustedProxies(gin.New(), invalid); err == nil {
			t.Errorf("invalid proxy address accepted: %q", invalid)
		}
	}
}
