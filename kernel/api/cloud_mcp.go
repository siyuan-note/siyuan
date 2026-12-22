// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/mcp"
)

var mcpCloudGet = contractHandler(apicontract.MCPCloudGet, mcpCloudGetContract)
var mcpCloudUpdate = contractHandler(apicontract.MCPCloudUpdate, mcpCloudUpdateContract)

func mcpCloudGetContract(c *gin.Context, _ apicontract.EmptyRequest) apicontract.Response[apicontract.CloudMCPStatus] {
	mcpOAuthHeaders(c)
	return apicontract.Success(mcp.CloudStatus())
}

func mcpCloudUpdateContract(c *gin.Context, req apicontract.CloudMCPRequest) apicontract.Response[apicontract.CloudMCPStatus] {
	mcpOAuthHeaders(c)
	if err := mcp.UpdateCloud(req); err != nil {
		return apicontract.Failure[apicontract.CloudMCPStatus](-1, mcpOAuthLanguage("confirmActionFailed"))
	}
	return apicontract.Success(mcp.CloudStatus())
}
