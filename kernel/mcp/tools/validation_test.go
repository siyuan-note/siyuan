// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package tools

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"
)

func TestToolValidatorValidatesInputAndOutput(t *testing.T) {
	validator, err := CompileToolValidator(&Tool{
		Name: "validated",
		InputSchema: ToolSchema{Raw: map[string]any{
			"type":     "object",
			"required": []any{"value"},
			"properties": map[string]any{
				"value": map[string]any{"type": "string"},
			},
		}},
		OutputSchema: &ToolSchema{Raw: map[string]any{
			"type": "array",
			"items": map[string]any{
				"type": "string",
			},
		}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err = validator.ValidateInput(map[string]any{}); err == nil {
		t.Fatal("expected missing required input to fail")
	}
	if err = validator.ValidateInput(map[string]any{"value": "ok"}); err != nil {
		t.Fatal(err)
	}
	if err = validator.ValidateOutput(CallToolResult{}); err == nil {
		t.Fatal("expected missing structured content to fail")
	}
	if err = validator.ValidateOutput(CallToolResult{
		StructuredContent:    []any{"ok"},
		StructuredContentSet: true,
	}); err != nil {
		t.Fatal(err)
	}
	if err = validator.ValidateOutput(CallToolResult{
		StructuredContent:    map[string]any{"value": "wrong"},
		StructuredContentSet: true,
	}); err == nil {
		t.Fatal("expected invalid structured content to fail")
	}
}

func TestNativeToolRejectsUnknownParameters(t *testing.T) {
	for _, tc := range []struct {
		tool, unknown string
		args          map[string]any
	}{
		{"document", "dry_run", map[string]any{"action": "delete", "id": "20270101172831-dvsrec2", "dry_run": true}},
		{"document", "parentId", map[string]any{"action": "list", "notebook": "20270101172831-9o342bl", "parentId": "20270101172831-dvsrec2"}},
		{"file", "glob", map[string]any{"action": "find", "path": "data/public", "glob": "*.txt"}},
		{"asset", "file", map[string]any{"action": "clean", "file": "assets/a.png"}},
	} {
		tool, validator := LookupToolWithValidator(tc.tool)
		schema, ok := tool.MCPInputSchema().(map[string]any)
		if !ok || schema["additionalProperties"] != false {
			t.Errorf("%s does not advertise its parameter name restriction", tc.tool)
		}
		err := validator.ValidateInput(tc.args)
		if want := `unknown parameter "` + tc.unknown + `" for ` + tc.tool + `, expected one of: [action, `; err == nil || !strings.HasPrefix(err.Error(), want) {
			t.Errorf("%s with %s: %v", tc.tool, tc.unknown, err)
		}
		delete(tc.args, tc.unknown)
		tc.args["_sessionID"], tc.args["_toolCallID"] = "session", "call"
		if err = validator.ValidateInput(tc.args); err != nil {
			t.Errorf("%s without %s: %v", tc.tool, tc.unknown, err)
		}
	}

	// 插件和外部 MCP 工具的参数仍由其自身的 schema 决定。
	schema := ToolSchema{Type: "object", Properties: map[string]Property{"id": {Type: "string"}}}
	for _, source := range []string{"plugin", "mcp"} {
		tool := &Tool{Name: "external", Source: source, InputSchema: schema}
		if _, ok := tool.MCPInputSchema().(ToolSchema); !ok {
			t.Fatalf("%s tool schema was rewritten", source)
		}
		validator, err := CompileToolValidator(tool)
		if err != nil {
			t.Fatal(err)
		}
		if err = validator.ValidateInput(map[string]any{"id": "a", "extra": true}); err != nil {
			t.Errorf("%s tool: %v", source, err)
		}
	}
}

func TestToolValidatorAcceptsExplicitNullOutput(t *testing.T) {
	validator, err := CompileToolValidator(&Tool{
		Name:         "null",
		InputSchema:  ToolSchema{Type: "object"},
		OutputSchema: &ToolSchema{Type: "null"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if err = validator.ValidateOutput(CallToolResult{StructuredContentSet: true}); err != nil {
		t.Fatal(err)
	}
}

func TestCompileToolValidatorRejectsInvalidParamHeader(t *testing.T) {
	_, err := CompileToolValidator(&Tool{
		Name: "invalid_header",
		InputSchema: ToolSchema{Raw: map[string]any{
			"type": "object",
			"properties": map[string]any{
				"items": map[string]any{
					"type":         "array",
					"x-mcp-header": "Items",
				},
			},
		}},
	})
	if err == nil {
		t.Fatal("expected invalid x-mcp-header annotation to fail")
	}
}

func TestCompileToolValidatorRejectsExcessiveSchemaDepth(t *testing.T) {
	var nested any = true
	for range maxToolSchemaDepth + 1 {
		nested = []any{nested}
	}
	_, err := CompileToolValidator(&Tool{
		Name: "deep_schema",
		InputSchema: ToolSchema{Raw: map[string]any{
			"type": "object",
			"x":    nested,
		}},
	})
	if err == nil {
		t.Fatal("expected excessive schema depth to fail")
	}
}

func TestToolValidatorRejectsExcessiveValueDepth(t *testing.T) {
	validator, err := CompileToolValidator(&Tool{
		Name:         "deep_value",
		InputSchema:  ToolSchema{Type: "object"},
		OutputSchema: &ToolSchema{},
	})
	if err != nil {
		t.Fatal(err)
	}
	var nested any = true
	for range maxToolValueDepth + 1 {
		nested = []any{nested}
	}
	if err = validator.ValidateOutput(CallToolResult{
		StructuredContent:    nested,
		StructuredContentSet: true,
	}); err == nil {
		t.Fatal("expected excessive value depth to fail")
	}
}

func TestToolValidatorTimeoutIsIsolatedPerTool(t *testing.T) {
	blocked, err := CompileToolValidator(&Tool{
		Name:        "blocked",
		InputSchema: ToolSchema{Type: "object"},
	})
	if err != nil {
		t.Fatal(err)
	}
	healthy, err := CompileToolValidator(&Tool{
		Name:        "healthy",
		InputSchema: ToolSchema{Type: "object"},
	})
	if err != nil {
		t.Fatal(err)
	}
	for range cap(blocked.validationSlots) {
		blocked.validationSlots <- struct{}{}
	}
	t.Cleanup(func() {
		for range cap(blocked.validationSlots) {
			<-blocked.validationSlots
		}
	})

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Millisecond)
	defer cancel()
	if err = blocked.ValidateInputContext(ctx, map[string]any{}); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("unexpected blocked validation result: %v", err)
	}
	if err = healthy.ValidateInput(map[string]any{}); err != nil {
		t.Fatalf("blocked validator affected another tool: %v", err)
	}
}
