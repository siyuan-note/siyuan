// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package tooltest

import (
	"encoding/json"
	"fmt"
	"maps"
	"os"
	"slices"
	"strings"
	"testing"

	"github.com/google/jsonschema-go/jsonschema"
	"github.com/sashabaranov/go-openai"
	"github.com/siyuan-note/siyuan/kernel/mcp/tools"
	"github.com/siyuan-note/siyuan/kernel/util"
)

// KernelInputs 从注册表独立构造预期集合，避免因可用性检查跳过尚未配置的工具。
func KernelInputs(mcp bool) map[string]tools.ToolSchema {
	inputs := map[string]tools.ToolSchema{}
	for _, tool := range tools.GetAllTools() {
		if tool.Source == "native" && (!mcp || !tool.AgentOnly) {
			inputs[tool.Name] = tool.InputSchema
		}
	}
	return inputs
}

// FrontendInputs 读取与桌面、浏览器及移动端实际注册参数核对过的夹具。
func FrontendInputs(t *testing.T) map[string]tools.ToolSchema {
	t.Helper()
	data, err := os.ReadFile("../agent/testdata/native_frontend_tools.json")
	if err != nil {
		t.Fatal(err)
	}
	var frontend []struct {
		ID    string           `json:"id"`
		Input tools.ToolSchema `json:"inputSchema"`
	}
	if err = json.Unmarshal(data, &frontend); err != nil {
		t.Fatal(err)
	}
	ret := map[string]tools.ToolSchema{}
	for _, tool := range frontend {
		ret[tool.ID] = tool.Input
	}
	if len(ret) == 0 || len(ret) != len(frontend) {
		t.Fatal("empty or duplicate frontend tool fixture")
	}
	return ret
}

// TransportTools 用全量参数检查传输层封装前后声明是否一致，前端在此只需唯一的测试名称。
func TransportTools(t *testing.T) ([]openai.Tool, map[string]tools.ToolSchema) {
	t.Helper()
	inputs := KernelInputs(false)
	for id, input := range FrontendInputs(t) {
		inputs[strings.ReplaceAll(id, "/", "_")] = input
	}
	var definitions []openai.Tool
	for _, name := range slices.Sorted(maps.Keys(inputs)) {
		definitions = append(definitions, openai.Tool{Type: openai.ToolTypeFunction,
			Function: &openai.FunctionDefinition{Name: name, Description: name, Parameters: tools.NativeModelSchema(inputs[name])}})
	}
	return definitions, inputs
}

// CheckModelRequest 从各协议的请求体中提取工具名和输入声明。ChatGPT 使用命名空间内的 Responses 工具列表。
func CheckModelRequest(t *testing.T, protocol string, body []byte, want map[string]tools.ToolSchema) {
	t.Helper()
	var payload struct {
		Tools []struct {
			Type        string          `json:"type"`
			Name        string          `json:"name"`
			Parameters  json.RawMessage `json:"parameters"`
			InputSchema json.RawMessage `json:"input_schema"`
			Function    struct {
				Name       string          `json:"name"`
				Parameters json.RawMessage `json:"parameters"`
			} `json:"function"`
		} `json:"tools"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		t.Fatal(err)
	}
	got := map[string]any{}
	for _, tool := range payload.Tools {
		name, input := tool.Name, tool.Parameters
		switch protocol {
		case util.OpenAIProtocolChatCompletions, "builtin":
			name, input = tool.Function.Name, tool.Function.Parameters
		case util.AnthropicProtocolMessages:
			input = tool.InputSchema
		}
		if protocol != util.AnthropicProtocolMessages && tool.Type != "function" {
			t.Errorf("%s: unexpected tool type %q", name, tool.Type)
		}
		if _, duplicate := got[name]; duplicate {
			t.Errorf("duplicate tool %q", name)
		}
		got[name] = input
	}
	CheckNativeToolInputs(t, protocol, want, got)
}

// CheckNativeToolInputs 对照注册表核对实际发出的工具，错误中保留渠道、工具名和参数路径。
func CheckNativeToolInputs(t *testing.T, channel string, want map[string]tools.ToolSchema, got map[string]any) {
	t.Helper()
	if len(want) == 0 {
		t.Fatal("empty native tool registry")
	}
	for name := range got {
		if _, ok := want[name]; !ok {
			t.Errorf("%s: unexpected tool %q", channel, name)
		}
	}
	for _, name := range slices.Sorted(maps.Keys(want)) {
		t.Run(name, func(t *testing.T) {
			if _, found := got[name]; !found {
				t.Fatalf("%s: missing tool or input schema", channel)
			}
			source, schema := decodeInput(t, want[name]), decodeInput(t, got[name])
			if schema.Type != "object" {
				t.Errorf("%s: input root must be an object", channel)
			}
			if _, err := schema.Resolve(nil); err != nil {
				t.Errorf("%s: invalid input schema: %v", channel, err)
			}
			if !slices.Equal(slices.Sorted(maps.Keys(source.Properties)), slices.Sorted(maps.Keys(schema.Properties))) ||
				!slices.Equal(slices.Sorted(slices.Values(source.Required)), slices.Sorted(slices.Values(schema.Required))) {
				t.Errorf("%s: top-level parameters or required fields changed", channel)
			}
			openAI := channel == util.OpenAIProtocolChatCompletions || channel == util.OpenAIProtocolResponses || channel == "chatgpt"
			if (openAI || channel == util.AnthropicProtocolMessages) && (schema.AnyOf != nil || schema.OneOf != nil || schema.AllOf != nil) {
				t.Errorf("%s: unsupported root oneOf, anyOf or allOf", channel)
			}
			if openAI && (schema.Not != nil || schema.Enum != nil || schema.Const != nil) {
				t.Errorf("%s: unsupported root not, enum or const", channel)
			}
			checkSchemaNode(t, channel+"."+name, schema, channel == "mcp")
		})
	}
	t.Logf("%s: checked %d native tool inputs", channel, len(want))
}

func decodeInput(t *testing.T, input any) *jsonschema.Schema {
	t.Helper()
	data, err := json.Marshal(input)
	if err != nil {
		t.Fatal(err)
	}
	var schema jsonschema.Schema
	if err = json.Unmarshal(data, &schema); err != nil {
		t.Fatal(err)
	}
	return &schema
}

// MCP 保留本地引用；发给模型的声明需要先展开引用，尤其是数组元素的类型。
func checkSchemaNode(t *testing.T, path string, s *jsonschema.Schema, mcp bool) {
	if s == nil {
		return
	}
	if !mcp && (s.Ref != "" || len(s.Defs) != 0) {
		t.Errorf("%s: unresolved model reference or definitions", path)
	}
	for i, value := range s.Enum {
		if value == "" {
			t.Errorf("%s.enum[%d]: empty string", path, i)
		}
	}
	if (s.Type == "array" || slices.Contains(s.Types, "array")) && (s.Items == nil || s.Items.Type == "" && (!mcp || s.Items.Ref == "")) {
		t.Errorf("%s.items: missing element type", path)
	}
	for key, fields := range map[string]map[string]*jsonschema.Schema{
		"properties": s.Properties, "$defs": s.Defs, "patternProperties": s.PatternProperties, "dependentSchemas": s.DependentSchemas,
	} {
		for name, field := range fields {
			checkSchemaNode(t, path+"."+key+"."+name, field, mcp)
		}
	}
	for key, list := range map[string][]*jsonschema.Schema{
		"oneOf": s.OneOf, "anyOf": s.AnyOf, "allOf": s.AllOf, "prefixItems": s.PrefixItems,
	} {
		for i, child := range list {
			checkSchemaNode(t, fmt.Sprintf("%s.%s[%d]", path, key, i), child, mcp)
		}
	}
	for key, child := range map[string]*jsonschema.Schema{
		"items": s.Items, "additionalProperties": s.AdditionalProperties, "contains": s.Contains,
		"if": s.If, "then": s.Then, "else": s.Else, "not": s.Not,
	} {
		checkSchemaNode(t, path+"."+key, child, mcp)
	}
}
