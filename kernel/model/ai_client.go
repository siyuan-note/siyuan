// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/util"
)

// BuiltinAIProviderModel 返回内置提供商的运行时描述，凭据由账户适配器提供。
func BuiltinAIProviderModel() (*conf.Provider, *conf.Model) {
	model := &conf.Model{
		ID: BuiltinAIModelID, Name: BuiltinAIModel, Enabled: true,
		ContextLength: 1_048_576, // https://api-docs.deepseek.com/zh-cn/api/list-models/
	}
	provider := &conf.Provider{
		ID: BuiltinAIProvider, Enabled: true, BaseURL: util.DeepSeekBaseURL,
		Protocol: util.OpenAIProtocolChatCompletions, Models: []*conf.Model{model},
	}
	return provider, model
}

// NewAIProviderClient 按认证方式创建生成客户端，账户凭证不进入提供商配置。
func NewAIProviderClient(provider *conf.Provider, model string) *util.AIClient {
	return newAIProviderClientWithHeaders(provider, model, ResolveAIProviderHeaders(provider))
}

func newAIProviderClientWithHeaders(provider *conf.Provider, model string, headers map[string]string) *util.AIClient {
	if provider.AuthType == "chatgpt" {
		return util.NewChatGPTClient(provider.AccountID)
	}
	return util.NewAIClientWithModel(provider.APIKey, provider.BaseURL, model, headers)
}
