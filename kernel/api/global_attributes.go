// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	"errors"

	"github.com/88250/lute/ast"
	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func globalAttributeScope(c *gin.Context, request apicontract.GlobalAttributeScope) (string, error) {
	boxID := request.Box
	if boxID != "" && !ast.IsNodeIDPattern(boxID) {
		return "", errors.New("invalid notebook ID")
	}
	if request.BlockID != "" {
		if !ast.IsNodeIDPattern(request.BlockID) {
			return "", errors.New("invalid block ID")
		}
		bt, err := model.ResolveGlobalAttributeBlock(request.BlockID, boxID)
		if err != nil {
			return "", err
		}
		boxID = bt.BoxID
	}
	if boxID != "" && model.IsEncryptedBox(boxID) {
		return boxID, holdEncryptedBoxRequest(c, boxID)
	}
	return "", nil
}

var getGlobalAttributeCatalog = contractHandler(apicontract.GetGlobalAttributeCatalog, func(c *gin.Context, request apicontract.GlobalAttributeScope) apicontract.Response[apicontract.GlobalAttributeCatalog] {
	boxID, err := globalAttributeScope(c, request)
	if err != nil {
		return apicontract.FailureFrom[apicontract.GlobalAttributeCatalog](err)
	}
	catalog, err := av.ReadGlobalAttributeCatalog(boxID)
	if err != nil {
		return apicontract.FailureFrom[apicontract.GlobalAttributeCatalog](err)
	}
	return apicontract.Success(catalog)
})

var setGlobalAttributeCatalog = contractHandler(apicontract.SetGlobalAttributeCatalog, func(c *gin.Context, request apicontract.SetGlobalAttributeCatalogRequest) apicontract.Response[apicontract.GlobalAttributeCatalog] {
	boxID, err := globalAttributeScope(c, request.GlobalAttributeScope)
	if err != nil {
		return apicontract.FailureFrom[apicontract.GlobalAttributeCatalog](err)
	}
	previous, err := av.ReadGlobalAttributeCatalog(boxID)
	if err != nil {
		return apicontract.FailureFrom[apicontract.GlobalAttributeCatalog](err)
	}
	catalog, err := av.SaveGlobalAttributeCatalog(boxID, request.Catalog)
	if err != nil {
		return apicontract.FailureFrom[apicontract.GlobalAttributeCatalog](err)
	}
	model.IncSync()
	refreshDOM := false
	for _, field := range catalog.Fields {
		if field.Attribute != "" {
			continue
		}
		old := av.GlobalAttributeFieldByID(&previous, field.ID)
		if field.ShowInDOM != (old != nil && old.ShowInDOM) {
			refreshDOM = true
			break
		}
	}
	util.BroadcastByType("protyle", "globalAttributeCatalogChanged", 0, "", map[string]any{"box": boxID, "refreshDOM": refreshDOM})
	return apicontract.Success(catalog)
})

var getGlobalAttributeBindingConflicts = contractHandler(apicontract.GetGlobalAttributeBindingConflicts, func(c *gin.Context, request apicontract.GlobalAttributeBindingRequest) apicontract.Response[[]apicontract.GlobalAttributeConflict] {
	box, err := globalAttributeScope(c, apicontract.GlobalAttributeScope{BlockID: request.BlockID, Box: request.Box})
	if err != nil {
		return apicontract.FailureFrom[[]apicontract.GlobalAttributeConflict](err)
	}
	conflicts, err := model.GlobalAttributeBindingConflicts(request, box)
	if err != nil {
		return apicontract.FailureFrom[[]apicontract.GlobalAttributeConflict](err)
	}
	return apicontract.Success(conflicts)
})

var getGlobalAttributeUsage = contractHandler(apicontract.GetGlobalAttributeUsage, func(c *gin.Context, request apicontract.GlobalAttributeUsageRequest) apicontract.Response[apicontract.GlobalAttributeUsage] {
	box, err := globalAttributeScope(c, request.GlobalAttributeScope)
	if err != nil {
		return apicontract.FailureFrom[apicontract.GlobalAttributeUsage](err)
	}
	usage, err := model.GetGlobalAttributeUsage(box, request.ID)
	if err != nil {
		return apicontract.FailureFrom[apicontract.GlobalAttributeUsage](err)
	}
	return apicontract.Success(usage)
})
