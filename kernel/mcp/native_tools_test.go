// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package mcp

import (
	"net/http/httptest"
	"testing"

	mcpsdk "github.com/modelcontextprotocol/go-sdk/mcp"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/internal/testutil/tooltest"
	"github.com/siyuan-note/siyuan/kernel/mcp/tools"
	"github.com/siyuan-note/siyuan/kernel/model"
)

func TestNativeToolInputCompatibility(t *testing.T) {
	previous := model.Conf
	t.Cleanup(func() { model.Conf = previous })
	model.Conf = model.NewAppConf()
	ai := conf.NewAI()
	ai.MCP.ExposurePolicy = &conf.CapabilityPolicy{Default: "allow"}
	model.Conf.AI.Store(ai)

	server := newServer()
	projection := newToolProjection(server, externalMCPToolAllowed)
	want := tooltest.KernelInputs(true)
	for _, tool := range tools.GetAllTools() {
		if tool.Source != "native" {
			continue
		}
		projection.sync(tool.Name, tool)
	}
	httpServer := httptest.NewServer(newHTTPHandler(server))
	defer httpServer.Close()
	for _, version := range []string{protocolVersion20260728, "2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"} {
		t.Run(version, func(t *testing.T) {
			client := mcpsdk.NewClient(&mcpsdk.Implementation{Name: "schema-test", Version: "1"}, nil)
			session, err := client.Connect(t.Context(), &mcpsdk.StreamableClientTransport{Endpoint: httpServer.URL}, &mcpsdk.ClientSessionOptions{ProtocolVersion: version})
			if err != nil {
				t.Fatal(err)
			}
			defer session.Close()
			if session.InitializeResult().ProtocolVersion != version {
				t.Fatalf("unexpected protocol %s", session.InitializeResult().ProtocolVersion)
			}
			got := map[string]any{}
			for tool, err := range session.Tools(t.Context(), nil) {
				if err != nil {
					t.Fatal(err)
				}
				if _, duplicate := got[tool.Name]; duplicate {
					t.Errorf("duplicate MCP tool %q", tool.Name)
				}
				got[tool.Name] = tool.InputSchema
			}
			tooltest.CheckNativeToolInputs(t, "mcp", want, got)
		})
	}
}
