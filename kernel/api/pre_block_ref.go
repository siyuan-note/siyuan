// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/model"
)

var listPreBlockRefs = contractHandler(apicontract.ListPreBlockRefs, func(c *gin.Context, _ apicontract.EmptyRequest) apicontract.Response[[]apicontract.PreBlockRefGroup] {
	groups, err := model.ListPreBlockRefs()
	if err != nil {
		return apicontract.Failure[[]apicontract.PreBlockRefGroup](-1, err.Error())
	}
	return apicontract.Success(groups)
})

var getPreBlockRef = contractHandler(apicontract.GetPreBlockRef, func(c *gin.Context, request apicontract.GetPreBlockRefRequest) apicontract.Response[*apicontract.PreBlockRefInfo] {
	if err := holdEncryptedBoxRequest(c, request.Notebook); err != nil {
		return apicontract.Failure[*apicontract.PreBlockRefInfo](-1, model.Conf.Language(314))
	}
	info, err := model.GetPreBlockRef(request)
	if err != nil {
		return apicontract.Failure[*apicontract.PreBlockRefInfo](-1, err.Error())
	}
	return apicontract.Success(info)
})

var insertPreBlockRef = contractHandler(apicontract.InsertPreBlockRef, func(c *gin.Context, request apicontract.InsertPreBlockRefRequest) apicontract.Response[*apicontract.PreBlockRefResult] {
	if err := holdEncryptedBoxRequest(c, request.Notebook); err != nil {
		return apicontract.Failure[*apicontract.PreBlockRefResult](-1, model.Conf.Language(314))
	}
	result, err := model.InsertPreBlockRef(request)
	if err != nil {
		return apicontract.Failure[*apicontract.PreBlockRefResult](-1, err.Error())
	}
	return apicontract.Success(result)
})

var resolvePreBlockRef = contractHandler(apicontract.ResolvePreBlockRef, func(c *gin.Context, request apicontract.ResolvePreBlockRefRequest) apicontract.Response[*apicontract.PreBlockRefResult] {
	if err := holdEncryptedBoxRequest(c, request.Notebook); err != nil {
		return apicontract.Failure[*apicontract.PreBlockRefResult](-1, model.Conf.Language(314))
	}
	result, err := model.ResolvePreBlockRef(request)
	if err != nil {
		return apicontract.Failure[*apicontract.PreBlockRefResult](-1, err.Error())
	}
	return apicontract.Success(result)
})
