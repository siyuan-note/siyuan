// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	"context"
	"crypto/sha256"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/88250/gulu"
	"github.com/gin-gonic/gin"
	"github.com/sashabaranov/go-openai"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/chatgpt"
	"github.com/siyuan-note/siyuan/kernel/conf"
	mcpclient "github.com/siyuan-note/siyuan/kernel/mcp/client"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

type aiEditorChatReq struct {
	Options model.AIEditorChatOptions
	TaskID  string                  `json:"taskID"`
	IDs     []string                `json:"ids"`
	Input   string                  `json:"input"`
	Action  string                  `json:"action"`
	History []model.AIEditorMessage `json:"history"`
}

func validateAIProviderHeaders(ai *conf.AI) error {
	if ai != nil {
		for _, provider := range ai.Providers {
			if provider != nil {
				if err := util.ValidateAIProviderHeaders(provider.Headers); err != nil {
					return err
				}
			}
		}
	}
	return nil
}

func resolveAIProvider(request apicontract.AIProviderRequest) (*conf.Provider, error) {
	if err := request.ProviderError(); err != nil {
		return nil, err
	}
	if providerConfig := request.ProviderConfig; providerConfig != nil {
		data, err := gulu.JSON.MarshalJSON(providerConfig)
		if err != nil {
			return nil, err
		}
		provider := &conf.Provider{}
		if err = gulu.JSON.UnmarshalJSON(data, provider); err != nil {
			return nil, err
		}
		if strings.TrimSpace(provider.BaseURL) == "" {
			return nil, errors.New("provider base URL is required")
		}
		if err = util.ValidateAIProviderHeaders(provider.Headers); err != nil {
			return nil, err
		}
		ai := &conf.AI{Providers: []*conf.Provider{provider}}
		ai.Normalize()
		if len(ai.Providers) != 1 {
			return nil, errors.New("invalid provider config")
		}
		return ai.Providers[0], nil
	}

	providerID := request.Provider
	for _, provider := range model.Conf.AI.Load().Providers {
		if provider != nil && provider.ID == providerID {
			return provider, nil
		}
	}
	return nil, errors.New("provider not found")
}

var aiChat = contractHandler(apicontract.AIChat, aiChatContract)

func aiChatContract(c *gin.Context, req apicontract.AIMessageRequest) apicontract.Response[string] {
	if req.ModelID == model.BuiltinAIModelID {
		if req.Msg == "Clear context" {
			return apicontract.Success("")
		}
		return builtinAILegacyCompletion(c, req.AIBuiltinSelection, "legacyMessage", req.Msg, sha256.Sum256([]byte(req.Msg)), false)
	}
	return apicontract.Success(model.ChatGPT(req.Msg))
}

var aiChatWithAction = contractHandler(apicontract.AIChatWithAction, aiChatWithActionContract)

func aiChatWithActionContract(c *gin.Context, req apicontract.AIActionRequest) apicontract.Response[string] {
	if req.ModelID == model.BuiltinAIModelID {
		if req.Action == "Clear context" {
			return apicontract.Success("")
		}
		digest, prompt, err := builtinAILegacyAction(c, req)
		if err != nil {
			return apicontract.Failure[string](-1, model.BuiltinAIErrorReason(err))
		}
		return builtinAILegacyCompletion(c, req.AIBuiltinSelection, "legacyAction", prompt, digest, req.Background)
	}
	return apicontract.Success(model.ChatGPTWithAction(req.IDs, req.Action, req.Background))
}

func builtinAILegacyCompletion(c *gin.Context, selection apicontract.AIBuiltinSelection, scene, prompt string, digest [32]byte, background bool) apicontract.Response[string] {
	round, err := consumeBuiltinAISnapshot(c, selection.BuiltinSnapshotID, selection.BuiltinRequestKey, scene, digest)
	if err != nil {
		return apicontract.Failure[string](-1, model.BuiltinAIErrorReason(err))
	}
	response, err := model.ChatGPTWithBuiltinRound(c.Request.Context(), prompt, round, background)
	if err != nil {
		return apicontract.Failure[string](-1, model.BuiltinAIErrorReason(err))
	}
	return apicontract.Success(response)
}

var aiEditorChat = contractHandler(apicontract.AIEditorChat, aiEditorChatContract, aiProviderAdmission)

func aiEditorChatContract(c *gin.Context, request apicontract.AIEditorChatRequest) apicontract.Response[apicontract.Null] {
	req := aiEditorRequest(request)
	if request.ModelID == model.BuiltinAIModelID {
		digest, prompt, err := builtinAIEditorMaterial(c, request)
		if err != nil {
			return apicontract.Failure[apicontract.Null](-1, err.Error())
		}
		round, err := consumeBuiltinAISnapshot(c, request.BuiltinSnapshotID, request.BuiltinRequestKey, "editor", digest)
		if err != nil {
			return apicontract.Failure[apicontract.Null](-1, err.Error())
		}
		req.Options.Builtin = &model.AIEditorBuiltinMaterial{Prompt: prompt, Round: round}
	}
	stream, err := model.NewAIEditorChatStream(c.Request.Context(), req.IDs, req.Input, req.Action, req.History, req.Options)
	if nil != err {
		return apicontract.Failure[apicontract.Null](-1, err.Error())
	}
	return apicontract.StreamSSE[apicontract.Null](func(_ http.ResponseWriter, _ *http.Request) {
		defer stream.Close()

		flusher, ok := c.Writer.(http.Flusher)
		if !ok {
			return
		}
		c.Header("Content-Type", "text/event-stream")
		c.Header("Cache-Control", "no-cache")
		c.Header("Connection", "keep-alive")
		c.Header("X-Accel-Buffering", "no")
		start := apicontract.AISSEStart{TaskID: req.TaskID}
		if len(req.IDs) > 0 {
			start.Prompt = stream.Prompt
		}
		if err = writeSSEEvent(c, "start", start); nil != err {
			return
		}
		flusher.Flush()

		finishReason := "stop"
		for {
			response, recvErr := stream.Recv()
			if nil != recvErr {
				if model.IsAIEditorStreamDone(recvErr) {
					writeSSEEvent(c, "done", apicontract.AISSEFinish{FinishReason: finishReason})
					flusher.Flush()
					return
				}
				if nil != c.Request.Context().Err() {
					return
				}
				logging.LogErrorf("receive AI editor stream failed: %s", recvErr)
				writeSSEError(c, recvErr.Error())
				flusher.Flush()
				return
			}
			for _, choice := range response.Choices {
				if "" != choice.Delta.ReasoningContent {
					if err = writeSSEEvent(c, "reasoning", apicontract.AISSEToken{Token: choice.Delta.ReasoningContent}); nil != err {
						return
					}
					flusher.Flush()
				}
				if "" != choice.Delta.Content {
					if err = writeSSEEvent(c, "content", apicontract.AISSEToken{Token: choice.Delta.Content}); nil != err {
						return
					}
					flusher.Flush()
				}
				if "" == choice.FinishReason {
					continue
				}
				finishReason = string(choice.FinishReason)
				if "length" == finishReason {
					writeSSEEvent(c, "truncated", apicontract.AISSEMessage{Message: model.Conf.Language(297)})
					flusher.Flush()
				}
				writeSSEEvent(c, "done", apicontract.AISSEFinish{FinishReason: finishReason})
				flusher.Flush()
				return
			}
		}
	})
}

var lsAIEditorActions = contractHandler(apicontract.AIListEditorActions, lsAIEditorActionsContract)

func lsAIEditorActionsContract(c *gin.Context, req apicontract.EmptyRequest) apicontract.Response[[]*apicontract.AIEditorAction] {

	actions, err := model.GetAIEditorActions()
	if err != nil {
		return apicontract.Failure[[]*apicontract.AIEditorAction](-1, err.Error())
	}
	return apicontract.Success(aiEditorActionsContract(actions))
}

var saveAIEditorAction = contractHandler(apicontract.AISaveEditorAction, saveAIEditorActionContract)

func saveAIEditorActionContract(c *gin.Context, req apicontract.AIEditorActionSaveRequest) apicontract.Response[*apicontract.AIEditorAction] {

	saved, err := model.SaveAIEditorAction(&model.AIEditorAction{
		ID:     req.ID,
		Name:   req.Name,
		Action: req.Action,
	})
	if err != nil {
		return apicontract.Failure[*apicontract.AIEditorAction](-1, err.Error())
	}
	return apicontract.Success((*apicontract.AIEditorAction)(saved))
}

var removeAIEditorAction = contractHandler(apicontract.AIRemoveEditorAction, removeAIEditorActionContract)

func removeAIEditorActionContract(c *gin.Context, req apicontract.AIEditorActionIDRequest) apicontract.Response[apicontract.Null] {
	if err := model.RemoveAIEditorAction(req.ID); err != nil {
		return apicontract.Failure[apicontract.Null](-1, err.Error())
	}
	return apicontract.Success(apicontract.Null{})
}

// testModel 测试 AI 模型可用性。使用已保存的 Provider 或详情页草稿中的 baseURL/APIKey/超时，
// 校验指定模型是否可用。先通过 ListModels 拉取可用模型清单，再按 Provider 协议发送极简生成请求。
var testModel = contractHandler(apicontract.AITestModel, testModelContract)

func testModelContract(c *gin.Context, req apicontract.AIModelRequest) apicontract.Response[apicontract.AIModelTestData] {
	var available []string
	var matched bool
	var err error
	if req.ModelID == model.BuiltinAIModelID {
		available, matched, err = testBuiltinAIModel(c, req)
	} else {
		// 限制渠道仅允许明确授权的内置检测，拒绝在本入口执行自配检测。
		if util.CurrentAIModelPolicy() != util.AIModelsFull {
			return apicontract.Failure[apicontract.AIModelTestData](-1, util.I18nTerm(model.Conf.Lang, "agentCapabilitiesUnavailable"))
		}
		// 支持已保存的 Provider ID 和详情页尚未保存的草稿配置。
		provider, resolveErr := resolveAIProvider(req.AIProviderRequest)
		if resolveErr != nil {
			return apicontract.Failure[apicontract.AIModelTestData](-1, resolveErr.Error())
		}
		if provider.AuthType == "chatgpt" {
			available, matched, err = testChatGPTModel(c.Request.Context(), provider, req.Model)
		} else {
			available, matched, err = util.TestModel(
				provider.APIKey, provider.BaseURL, provider.Protocol, req.Model, provider.RequestTimeout, model.ResolveAIProviderHeaders(provider))
		}
	}
	// 可用模型清单裁剪到前 50 条，避免响应体过大
	if 50 < len(available) {
		available = available[:50]
	}
	// 测试结果统一以 code=0 返回，具体成败信息放在 data 中由前端控制展示，
	// 避免触发统一的错误消息提示导致按钮状态无法恢复
	result := apicontract.AIModelTestData{Available: available, Matched: matched}
	if nil != err {
		message := err.Error()
		result.Msg = &message
		logging.LogErrorf("test model [%s] failed: %s", req.Model, err)
	} else if !matched {
		message := "model not in available list"
		result.Msg = &message
	}
	return apicontract.Success(result)
}

func testBuiltinAIModel(c *gin.Context, req apicontract.AIModelRequest) ([]string, bool, error) {
	available := []string{}
	if util.ReadOnly {
		return available, false, &model.BuiltinAICloudError{Reason: "FORBIDDEN"}
	}
	if req.Model != model.BuiltinAIModel || req.Provider != "" || req.ProviderConfig != nil || req.ProviderError() != nil {
		return available, false, &model.BuiltinAICloudError{Reason: "INVALID_REQUEST"}
	}
	round, err := consumeBuiltinAISnapshot(c, req.BuiltinSnapshotID, req.BuiltinRequestKey, "modelTest", [32]byte{})
	if err != nil {
		return available, false, &model.BuiltinAICloudError{Reason: model.BuiltinAIErrorReason(err)}
	}
	provider, selection := model.BuiltinAIProviderModel()
	client := model.NewBuiltinAIProviderClient(func(context.Context, openai.ChatCompletionRequest) (model.BuiltinAIRound, error) {
		return round, nil
	})
	response, err := util.CreateOpenAICompletion(c.Request.Context(), client, provider.Protocol, openai.ChatCompletionRequest{
		Model: selection.Name, MaxCompletionTokens: 256,
		Messages: []openai.ChatCompletionMessage{{Role: openai.ChatMessageRoleUser, Content: builtinAIModelTestPrompt}},
	}, nil)
	if err != nil {
		return available, false, &model.BuiltinAICloudError{Reason: model.BuiltinAIErrorReason(err)}
	}
	if len(response.Choices) != 1 || len(response.Choices[0].Message.ToolCalls) != 0 ||
		(response.Choices[0].FinishReason != openai.FinishReasonStop && response.Choices[0].FinishReason != openai.FinishReasonLength) {
		return available, false, &model.BuiltinAICloudError{Reason: "INVALID_STREAM"}
	}
	return []string{selection.Name}, true, nil
}

// testEmbeddingModel 测试嵌入模型可用性。直接读取已保存的 Embedding 配置，
// 发送极简文本 embedding 请求验证连通性与鉴权，并返回向量维度便于核对。
var testEmbeddingModel = contractHandler(apicontract.AITestEmbeddingModel, testEmbeddingModelContract)

func testEmbeddingModelContract(c *gin.Context, req apicontract.EmptyRequest) apicontract.Response[apicontract.AIEmbeddingTestData] {

	embedding := model.Conf.AI.Load().Embedding
	if nil == embedding || "" == embedding.APIKey || "" == embedding.BaseURL || "" == embedding.Name {
		// 配置不完整时统一以 code=0 返回，把信息放在 data 中由前端控制展示，
		// 避免返回 code=-1 触发统一错误提示且令前端按钮无法恢复
		message := "embedding model not configured"
		return apicontract.Success(apicontract.AIEmbeddingTestData{Matched: false, Msg: &message})
	}

	matched, dims, err := util.TestEmbeddingModel(embedding.APIKey, embedding.BaseURL, embedding.Name, embedding.Dimensions, embedding.Timeout)
	// 测试结果统一以 code=0 返回，具体成败信息放在 data 中由前端控制展示，
	// 避免触发统一的错误消息提示导致按钮状态无法恢复
	result := apicontract.AIEmbeddingTestData{Matched: matched, Dimensions: &dims}
	if nil != err {
		message := err.Error()
		result.Msg = &message
		logging.LogErrorf("test embedding model [%s] failed: %s", embedding.Name, err)
	}
	return apicontract.Success(result)
}

// testRerankModel 测试重排模型可用性。直接读取已保存的 Rerank 配置，
// 用极简 query+documents 发一次重排请求验证连通性与鉴权。
var testRerankModel = contractHandler(apicontract.AITestRerankModel, testRerankModelContract)

func testRerankModelContract(c *gin.Context, req apicontract.EmptyRequest) apicontract.Response[apicontract.AIRerankTestData] {

	rerank := model.Conf.AI.Load().Rerank
	if nil == rerank || "" == rerank.APIKey || "" == rerank.Endpoint || "" == rerank.Name {
		// 配置不完整时统一以 code=0 返回，把信息放在 data 中由前端控制展示，
		// 避免返回 code=-1 触发统一错误提示且令前端按钮无法恢复
		message := "rerank model not configured"
		return apicontract.Success(apicontract.AIRerankTestData{Matched: false, Msg: &message})
	}

	matched, err := util.TestRerankModel(util.RerankOptions{
		APIKey:        rerank.APIKey,
		Endpoint:      rerank.Endpoint,
		Model:         rerank.Name,
		RequestFormat: rerank.RequestFormat,
		Timeout:       rerank.Timeout,
	})
	// 测试结果统一以 code=0 返回，具体成败信息放在 data 中由前端控制展示
	result := apicontract.AIRerankTestData{Matched: matched}
	if nil != err {
		message := err.Error()
		result.Msg = &message
		logging.LogErrorf("test rerank model [%s] failed: %s", rerank.Name, err)
	}
	return apicontract.Success(result)
}

// listModels 拉取指定 Provider 的可用模型清单（GET /v1/models），用于填充前端模型名称下拉框。
// 不支持该端点的服务会返回错误，由前端回退为手动输入。
var listModels = contractHandler(apicontract.AIListModels, listModelsContract)

func listModelsContract(c *gin.Context, req apicontract.AIProviderRequest) apicontract.Response[apicontract.AIModelsData] {

	provider, err := resolveAIProvider(req)
	if err != nil {
		return apicontract.Failure[apicontract.AIModelsData](-1, err.Error())
	}

	var metadata []util.AvailableModel
	displayNames := map[string]string{}
	if provider.AuthType == "chatgpt" {
		var catalog []chatgpt.Model
		ctx, cancel := context.WithTimeout(c.Request.Context(), time.Duration(provider.RequestTimeout)*time.Second)
		defer cancel()
		catalog, err = util.ChatGPTService().Models(ctx, provider.AccountID)
		for _, item := range catalog {
			metadata = append(metadata, util.AvailableModel{ID: item.ID})
			displayNames[item.ID] = item.DisplayName
		}
	} else {
		metadata, err = util.ListProviderModels(provider.APIKey, provider.BaseURL, provider.Protocol, provider.RequestTimeout, model.ResolveAIProviderHeaders(provider))
	}
	models := make([]string, 0, len(metadata))
	contextLengths := map[string]int{}
	for _, item := range metadata {
		models = append(models, item.ID)
		if 0 < item.ContextLength {
			if current := contextLengths[item.ID]; current < item.ContextLength {
				contextLengths[item.ID] = item.ContextLength
			}
		}
	}
	result := apicontract.AIModelsData{Models: models, ContextLengths: contextLengths, DisplayNames: displayNames}
	if nil != err {
		message := err.Error()
		result.Msg = &message
	}
	return apicontract.Success(result)
}

// embeddingStat 返回嵌入索引进度统计，供设置页展示进度条与各项计数。
var embeddingStat = contractHandler(apicontract.AIGetEmbeddingStat, embeddingStatContract)

func embeddingStatContract(c *gin.Context, req apicontract.EmptyRequest) apicontract.Response[*apicontract.AIEmbeddingStat] {
	return apicontract.Success((*apicontract.AIEmbeddingStat)(model.GetEmbeddingStat()))
}

// mcpStatus 返回所有已配置 MCP server 的连接状态，供设置页轮询展示。
var mcpStatus = contractHandler(apicontract.AIGetMCPStatus, mcpStatusContract)

func mcpStatusContract(c *gin.Context, req apicontract.EmptyRequest) apicontract.Response[[]apicontract.AIMCPStatus] {
	return apicontract.Success(aiMCPStatusContract(mcpclient.MCPStatus()))
}

// mcpEnvironmentVariables 返回当前内核拥有的环境变量名称，供 stdio MCP 设置选择。
var mcpEnvironmentVariables = contractHandler(apicontract.AIGetMCPEnvironment, mcpEnvironmentVariablesContract)

func mcpEnvironmentVariablesContract(c *gin.Context, req apicontract.EmptyRequest) apicontract.Response[apicontract.AIMCPEnvironmentData] {
	names, defaults := mcpclient.MCPEnvironmentVariables()
	return apicontract.Success(apicontract.AIMCPEnvironmentData{Names: names, Defaults: defaults})
}

var mcpOAuthAuthorize = contractHandler(apicontract.AIMCPOAuthAuthorize, mcpOAuthAuthorizeContract)

func mcpOAuthAuthorizeContract(c *gin.Context, req apicontract.AIMCPIDRequest) apicontract.Response[apicontract.Null] {
	confAISnapshot := model.Conf.LoadAI()

	serverID := req.ID
	if confAISnapshot == nil || confAISnapshot.MCP == nil {
		return apicontract.Failure[apicontract.Null](-1, "MCP server not found")
	}
	for _, server := range confAISnapshot.MCP.Servers {
		if server.ID == serverID && server.Enabled && server.Type == "http" {
			mcpclient.ReconnectMCPAsync(confAISnapshot.MCP.Servers, []string{serverID}, []string{serverID})
			return apicontract.SuccessWithoutData[apicontract.Null]()
		}
	}
	return apicontract.Failure[apicontract.Null](-1, "MCP server not found")
}

var mcpOAuthDisconnect = contractHandler(apicontract.AIMCPOAuthDisconnect, mcpOAuthDisconnectContract)

func mcpOAuthDisconnectContract(c *gin.Context, req apicontract.AIMCPIDRequest) apicontract.Response[apicontract.Null] {
	confAISnapshot := model.Conf.LoadAI()

	serverID := req.ID
	// 断开失败不阻止重连，但要在重连后把错误报给调用方。
	disconnectErr := mcpclient.DisconnectMCPOAuth(serverID)
	if confAISnapshot != nil && confAISnapshot.MCP != nil {
		mcpclient.ReconnectMCPAsync(confAISnapshot.MCP.Servers, []string{serverID}, nil)
	}
	if disconnectErr != nil {
		return apicontract.Failure[apicontract.Null](-1, disconnectErr.Error())
	}
	return apicontract.SuccessWithoutData[apicontract.Null]()
}

var mcpOAuthCallback = contractHandler(apicontract.AIMCPOAuthCallback, mcpOAuthCallbackContract)

func mcpOAuthCallbackContract(c *gin.Context, request apicontract.EmptyRequest) apicontract.Response[apicontract.BinaryContent] {
	if !model.IsLocalRequest(c) {
		return apicontract.SuccessHTTPContent(http.StatusForbidden, "text/plain; charset=utf-8", []byte("Forbidden"))
	}
	c.Header("Cache-Control", "no-store")
	c.Header("Referrer-Policy", "no-referrer")
	c.Header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'")
	callbackError := c.Query("error")
	if err := mcpclient.CompleteMCPOAuth(c.Param("flowID"), c.Query("code"), c.Query("state"), callbackError, c.Query("iss")); err != nil {
		return apicontract.SuccessHTTPContent(http.StatusBadRequest, "text/html; charset=utf-8", util.RenderOAuthCallbackPage(
			util.LangToBCP47(model.Conf.Lang), model.Conf.Language(327), model.Conf.Language(328), false))
	}
	if callbackError != "" {
		return apicontract.SuccessHTTPContent(http.StatusOK, "text/html; charset=utf-8", util.RenderOAuthCallbackPage(
			util.LangToBCP47(model.Conf.Lang), model.Conf.Language(327), model.Conf.Language(328), false))
	}
	return apicontract.SuccessHTTPContent(http.StatusOK, "text/html; charset=utf-8", util.RenderOAuthCallbackPage(
		util.LangToBCP47(model.Conf.Lang), model.Conf.Language(325), model.Conf.Language(326), true))
}

// reindexEmbedding 清空嵌入向量表并触发后台索引器重新计算所有块，异步执行。
var reindexEmbedding = contractHandler(apicontract.AIReindexEmbedding, reindexEmbeddingContract)

func reindexEmbeddingContract(c *gin.Context, req apicontract.EmptyRequest) apicontract.Response[apicontract.Null] {
	model.ReindexEmbedding()
	return apicontract.SuccessWithoutData[apicontract.Null]()
}

// retryFailedEmbedding 删除失败块的行，使其立即回到主循环重嵌，已成功向量不动，异步执行。
var retryFailedEmbedding = contractHandler(apicontract.AIRetryFailedEmbedding, retryFailedEmbeddingContract)

func retryFailedEmbeddingContract(c *gin.Context, req apicontract.EmptyRequest) apicontract.Response[apicontract.Null] {
	model.RetryFailedEmbedding()
	return apicontract.SuccessWithoutData[apicontract.Null]()
}
