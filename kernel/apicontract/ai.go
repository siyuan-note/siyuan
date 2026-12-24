// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package apicontract

import "strings"

// RequiresAI 标识受 AI 功能开关控制的接口，包含配置保存和 OAuth 回调。
func RequiresAI(path string) bool {
	return strings.HasPrefix(path, "/api/ai/") || path == "/api/setting/setAI"
}

type AIEditorChatRequest struct {
	BuiltinRequestKey string            `json:"builtinRequestKey,omitempty" api:"optional"`
	ModelID           string            `json:"modelId" api:"optional,nullable"`
	ReasoningEffort   *string           `json:"reasoningEffort" api:"optional,nullable"`
	TaskID            string            `json:"taskID" api:"optional,nullable"`
	IDs               []string          `json:"ids" api:"optional,nullable"`
	Input             string            `json:"input" api:"optional,nullable"`
	Action            string            `json:"action" api:"optional,nullable"`
	History           []AIEditorMessage `json:"history" api:"optional,nullable"`
}

type AIConfirmRequest struct {
	ConfirmID string `json:"confirmID" api:"optional,nullable"`
	Approved  bool   `json:"approved" api:"optional,nullable"`
	Always    bool   `json:"always" api:"optional,nullable"`
}

type AIPermissionRequest struct {
	SessionID      string `json:"sessionID" api:"optional,nullable"`
	PermissionMode string `json:"permissionMode" api:"optional,nullable"`
}

type AIQuestionRequest struct {
	QuestionID string   `json:"questionID" api:"optional,nullable"`
	Answers    []string `json:"answers" api:"optional,nullable"`
}

type AITitleRequest struct {
	BuiltinSnapshotID string `json:"snapshotId,omitempty" api:"optional"`
	BuiltinRequestKey string `json:"builtinRequestKey,omitempty" api:"optional"`
	Message           string `json:"message" api:"optional,nullable"`
	Model             string `json:"model" api:"optional,nullable"`
	Language          string `json:"language" api:"optional,nullable"`
}

type AISessionsRequest struct {
	Page     int    `json:"page" api:"optional,nullable"`
	PageSize int    `json:"pageSize" api:"optional,nullable"`
	Keyword  string `json:"keyword" api:"optional,nullable"`
}

type AISessionIDRequest struct {
	ID string `json:"id" api:"optional,nullable"`
}

type AIRemoveSessionsRequest struct {
	IDs []string `json:"ids" api:"nonnullable"`
}

type AIRemoveSessionsData struct {
	Deleted []string `json:"deleted" api:"nonnullable"`
	Running []string `json:"running" api:"nonnullable"`
	Failed  []string `json:"failed" api:"nonnullable"`
}

type AISessionPinnedRequest struct {
	ID     string `json:"id"`
	Pinned bool   `json:"pinned"`
}

type AISessionPinnedData struct {
	PinnedAt int64 `json:"pinnedAt"`
}

type AISkillNameRequest struct {
	Name string `json:"name" api:"optional,nullable"`
	// Source 省略时保持工作空间和用户技能解析；显式内置来源拒绝由普通 HTTP 读取或修改。
	Source string `json:"source" api:"optional,nullable"`
}

type AISkillSaveRequest struct {
	Name    string `json:"name" api:"optional,nullable"`
	Content string `json:"content" api:"optional,nullable"`
	Source  string `json:"source" api:"optional,nullable"`
}

type AISkillRenameRequest struct {
	OldName string `json:"oldName" api:"optional,nullable"`
	NewName string `json:"newName" api:"optional,nullable"`
	Source  string `json:"source" api:"optional,nullable"`
}

type AIBrowserCapabilityResultRequest struct {
	CallID               string    `json:"callID" api:"optional,nullable"`
	Result               string    `json:"result" api:"optional,nullable"`
	StructuredContent    JSONValue `json:"structuredContent" api:"optional,nullable"`
	StructuredContentSet bool      `json:"structuredContentSet" api:"optional,nullable"`
	IsError              bool      `json:"isError" api:"optional,nullable"`
}

type AIEditorMessage struct {
	Role    string `json:"role" api:"optional,nullable"`
	Content string `json:"content" api:"optional,nullable"`
}

type AIEditorAction struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	Action string `json:"action"`
}

type AIEmbeddingStat struct {
	Total           int  `json:"total"`
	Indexed         int  `json:"indexed"`
	Pending         int  `json:"pending"`
	Failed          int  `json:"failed"`
	IgnoredByLen    int  `json:"ignoredByLen"`
	IgnoredByConfig int  `json:"ignoredByConfig"`
	Enabled         bool `json:"enabled"`
}

type AIMCPStatus struct {
	ID               string `json:"id"`
	Name             string `json:"name"`
	Status           string `json:"status"`
	Tools            int    `json:"tools"`
	Error            string `json:"error,omitempty"`
	AuthorizationURL string `json:"authorizationURL,omitempty"`
	Authorized       bool   `json:"authorized"`
}

type AISkillInfo struct {
	Name        string `json:"name"`
	Description string `json:"description"`
}

// AIBuiltinSkillInfo 仅提供官方技能的发现信息；正文加载另由可信任务选择授权，不能通过 getSkill 读取。
type AIBuiltinSkillInfo struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description"`
	Source      string `json:"source"`
	Version     string `json:"version"`
	Digest      string `json:"digest"`
	Enabled     bool   `json:"enabled"`
}

type AIUserSkillInfo struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description"`
	Enabled     bool   `json:"enabled"`
	Shadowed    bool   `json:"shadowed"`
}

type AISessionIndex struct {
	ID           string `json:"id"`
	Title        string `json:"title"`
	CreatedAt    int64  `json:"createdAt"`
	UpdatedAt    int64  `json:"updatedAt"`
	PinnedAt     int64  `json:"pinnedAt,omitempty"`
	AgentRunning bool   `json:"agentRunning,omitempty"`
}

type AISessionList struct {
	Sessions []*AISessionIndex `json:"sessions"`
	Total    int               `json:"total"`
	Page     int               `json:"page"`
	PageSize int               `json:"pageSize"`
}

type AIToolEffects struct {
	LocalRead    bool `json:"localRead,omitempty" api:"optional,nullable"`
	LocalWrite   bool `json:"localWrite,omitempty" api:"optional,nullable"`
	DataEgress   bool `json:"dataEgress,omitempty" api:"optional,nullable"`
	ExternalCost bool `json:"externalCost,omitempty" api:"optional,nullable"`
}

type AICapabilityManifest struct {
	ID          string               `json:"id"`
	Name        string               `json:"name"`
	Title       string               `json:"title,omitempty"`
	Description string               `json:"description"`
	Source      string               `json:"source"`
	OwnerID     string               `json:"ownerId,omitempty"`
	OwnerName   string               `json:"ownerName,omitempty"`
	Runtime     string               `json:"runtime"`
	AgentOnly   bool                 `json:"agentOnly,omitempty"`
	Effects     AIToolEffects        `json:"effects"`
	Available   bool                 `json:"available"`
	Actions     []AICapabilityAction `json:"actions,omitempty"`
}

type AICapabilityAction struct {
	Name    string        `json:"name"`
	Effects AIToolEffects `json:"effects"`
}

type AIMessageRequest struct {
	AIBuiltinSelection
	Msg string `json:"msg" api:"trim"`
}
type AIActionRequest struct {
	AIBuiltinSelection
	IDs        []string `json:"ids"`
	Action     string   `json:"action"`
	Background bool     `json:"background" api:"optional,nullable"`
}
type AIEditorActionSaveRequest struct {
	ID     string `json:"id" api:"optional,nullable"`
	Name   string `json:"name"`
	Action string `json:"action"`
}
type AIEditorActionIDRequest struct {
	ID string `json:"id" api:"trim"`
}

// AIProviderRequest 按配置协议列出模型；Gemini Interactions 使用原生模型清单并去除 models/ 前缀。
type AIProviderRequest struct {
	Provider       string           `json:"provider" api:"optional,nullable,ignoretype"`
	ProviderConfig *SettingProvider `json:"providerConfig" api:"optional,nullable,legacyobject"`
	providerError  error
}

// AIModelRequest 在列出模型后执行所选协议的最小生成请求，清单包含模型本身不代表测试成功。
// 明确选择内置模型时提交 modelTest 的授权快照和稳定请求键，model 须为 deepseek-flash。
// Gemini Interactions 测试使用 store=false、流式响应及有限输出预算，必须收到已校验的终止事件。
// 测试允许无上游错误且不含工具调用的 incomplete 响应，避免思考耗尽测试预算导致误判；正常生成仍报错。
type AIModelRequest struct {
	Model string `json:"model" api:"trim"`
	AIProviderRequest
	AIBuiltinSelection
}
type AIModelTestData struct {
	Available []string `json:"available"`
	Matched   bool     `json:"matched"`
	Msg       *string  `json:"msg,omitempty"`
}
type AIEmbeddingTestData struct {
	Matched    bool    `json:"matched"`
	Dimensions *int    `json:"dimensions,omitempty"`
	Msg        *string `json:"msg,omitempty"`
}
type AIRerankTestData struct {
	Matched bool    `json:"matched"`
	Msg     *string `json:"msg,omitempty"`
}

type AIDecisionTestData struct {
	Matched bool    `json:"matched"`
	Msg     *string `json:"msg,omitempty"`
}
type AIModelsData struct {
	DisplayNames   map[string]string `json:"displayNames,omitempty"`
	Models         []string          `json:"models"`
	ContextLengths map[string]int    `json:"contextLengths"`
	Msg            *string           `json:"msg,omitempty"`
}
type AIMCPEnvironmentData struct {
	Names    []string `json:"names"`
	Defaults []string `json:"defaults"`
}
type AIMCPIDRequest struct {
	ID string `json:"id" api:"optional,nullable,ignoretype"`
}
type AIPermissionData struct {
	PermissionMode string `json:"permissionMode"`
}
type AISkillData struct {
	Name    string `json:"name"`
	Content string `json:"content"`
}

// AIDecisionTestRequest 使用固定三类问题测试完整草稿，不保存、不读笔记，也不借用已保存的凭证。
// 空请求或未提供草稿字段的对象测试已保存配置；提供任一草稿字段即要求完整配置。
// 损坏的 JSON 和尾随内容返回错误，不回退到已保存配置，测试可能产生供应商费用。
type AIDecisionTestRequest struct {
	Provider string                  `json:"provider" api:"optional"`
	Profile  *SettingDecisionProfile `json:"profile" api:"optional"`
	draft    bool
}

func (request AIDecisionTestRequest) HasDraft() bool {
	return request.draft || request.Provider != "" || request.Profile != nil
}
