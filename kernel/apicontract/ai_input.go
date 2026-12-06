// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package apicontract

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"reflect"
	"strings"
)

func aiStructDecoder[Request, Data any](endpoint *Endpoint[Request, Data], legacyName string) {
	endpoint.decodeRequest = func(reader io.Reader) (value Request, err error) {
		err = json.NewDecoder(reader).Decode(&value)
		if err != nil {
			message := strings.ReplaceAll(err.Error(), reflect.TypeFor[Request]().Name()+".", legacyName+".")
			for _, name := range []string{"Reference", "EditorContext", "FrontendCapability", "ToolEffects"} {
				message = strings.ReplaceAll(message, "AI"+name+".", name+".")
			}
			err = fmt.Errorf("invalid request: %s", message)
		}
		return
	}
}

func (r AIProviderRequest) ProviderError() error { return r.providerError }

func aiLegacyString(fields fileTreeFields, key string, required, trim bool) (value string, err error) {
	value, err = legacyField[string](fields, key, "String", required)
	if err == nil && trim {
		value = strings.TrimSpace(value)
		if value == "" {
			err = fmt.Errorf("Field [%s] must not be empty", key)
		}
	}
	return
}

func aiJSONDecoder[Request, Data any](endpoint *Endpoint[Request, Data], bind func(fileTreeFields) (Request, error)) {
	endpoint.decodeRequest = func(reader io.Reader) (value Request, err error) {
		fields, err := fileTreeRequestFields(reader, endpoint.definition.Path)
		if err == nil {
			value, err = bind(fields)
		}
		return
	}
}

func aiChatFields(fields fileTreeFields) (value AIMessageRequest, err error) {
	if value.Msg, err = aiLegacyString(fields, "msg", true, true); err != nil {
		return
	}
	value.AIBuiltinSelection, err = fileTreeBind[AIBuiltinSelection](fields)
	return
}

func aiChatActionFields(fields fileTreeFields) (AIActionRequest, error) {
	// background 在旧请求中是未知字段，兼容非布尔值。
	background := bytes.Equal(bytes.TrimSpace(fields["background"]), []byte("true"))
	delete(fields, "background")
	value, err := fileTreeBind[AIActionRequest](fields)
	value.Background = background
	return value, err
}

func aiProviderFields(fields fileTreeFields) AIProviderRequest {
	request := AIProviderRequest{}
	_ = json.Unmarshal(fields["provider"], &request.Provider)
	if raw := fields["providerConfig"]; len(raw) > 0 && !bytes.Equal(raw, []byte("null")) {
		value, err := legacyJSONValue[SettingProvider](raw)
		if err != nil {
			err = fmt.Errorf("%s", strings.NewReplacer("SettingProvider.", "Provider.", "SettingModel.", "Model.", "apicontract.SettingProvider", "conf.Provider", "apicontract.SettingModel", "conf.Model").Replace(err.Error()))
		}
		request.ProviderConfig = &value
		request.providerError = err
	}
	return request
}

func init() {
	// 空请求兼容已保存配置测试；草稿仍使用契约字段校验，不能吞掉损坏的 JSON。
	AITestDecisionModel.decodeRequest = func(reader io.Reader) (request AIDecisionTestRequest, err error) {
		var fields map[string]json.RawMessage
		decoder := json.NewDecoder(reader)
		if err = decoder.Decode(&fields); err != nil {
			if errors.Is(err, io.EOF) {
				return request, nil
			}
			return request, err
		}
		var trailing json.RawMessage
		if err = decoder.Decode(&trailing); !errors.Is(err, io.EOF) {
			return request, errors.New("decision test requires a single JSON object")
		}
		_, providerPresent := fields["provider"]
		_, profilePresent := fields["profile"]
		request.draft = providerPresent || profilePresent
		err = decodeRequestFields(reflect.ValueOf(&request).Elem(), fields)
		return
	}
	aiStructDecoder(&AIEditorChat, "aiEditorChatReq")
	aiStructDecoder(&AIAgentChat, "agentChatReq")
	aiStructDecoder(&AIGetSession, "agentSessionGetReq")
	AISaveSession.decodeRequest = func(reader io.Reader) (value AISession, err error) {
		value.raw, err = io.ReadAll(reader)
		if err != nil {
			err = fmt.Errorf("failed to read body: %s", err)
		}
		return
	}
	aiStructDecoder(&AIAgentConfirm, "agentConfirmReq")
	aiStructDecoder(&AIAgentSetPermission, "agentPermissionReq")
	aiStructDecoder(&AIAgentQuestion, "agentQuestionReq")
	aiStructDecoder(&AIAgentBrowserCapabilityResult, "agentBrowserCapabilityResultReq")
	aiStructDecoder(&AIAgentTitle, "agentTitleReq")
	aiStructDecoder(&AIListSessions, "agentSessionsReq")
	aiStructDecoder(&AIRemoveSession, "agentSessionDeleteReq")
	aiStructDecoder(&AIGetSkill, "skillGetReq")
	aiStructDecoder(&AISaveSkill, "skillSaveReq")
	aiStructDecoder(&AIRemoveSkill, "skillRemoveReq")
	aiStructDecoder(&AIRenameSkill, "skillRenameReq")
	aiJSONDecoder(&AIChat, aiChatFields)
	aiJSONDecoder(&AIChatWithAction, aiChatActionFields)
	aiJSONDecoder(&AISaveEditorAction, func(fields fileTreeFields) (value AIEditorActionSaveRequest, err error) {
		if value.ID, err = aiLegacyString(fields, "id", false, false); err != nil {
			return
		}
		if value.Name, err = aiLegacyString(fields, "name", true, false); err != nil {
			return
		}
		value.Action, err = aiLegacyString(fields, "action", true, false)
		return
	})
	aiJSONDecoder(&AIRemoveEditorAction, func(fields fileTreeFields) (value AIEditorActionIDRequest, err error) {
		value.ID, err = aiLegacyString(fields, "id", true, true)
		return
	})
	fileTreeJSONDecoder(&AIMCPOAuthAuthorize)
	fileTreeJSONDecoder(&AIMCPOAuthDisconnect)
	AIListModels.decodeRequest = func(reader io.Reader) (value AIProviderRequest, err error) {
		fields, err := fileTreeRequestFields(reader, AIListModels.definition.Path)
		if err == nil {
			value = aiProviderFields(fields)
		}
		return
	}
	AITestModel.decodeRequest = func(reader io.Reader) (value AIModelRequest, err error) {
		fields, err := fileTreeRequestFields(reader, AITestModel.definition.Path)
		if err != nil {
			return
		}
		model, err := aiLegacyString(fields, "model", true, true)
		if err == nil {
			value.Model = model
			value.AIProviderRequest = aiProviderFields(fields)
			// 保留旧调用忽略扩展字段的行为。内置模式仍需有效的模型标识、快照和原请求键。
			_ = json.Unmarshal(fields["modelId"], &value.ModelID)
			_ = json.Unmarshal(fields["snapshotId"], &value.BuiltinSnapshotID)
			_ = json.Unmarshal(fields["builtinRequestKey"], &value.BuiltinRequestKey)
		}
		return
	}
}
