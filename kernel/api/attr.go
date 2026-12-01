// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

var getBookmarkLabels = contractHandler(apicontract.GetBookmarkLabels, func(c *gin.Context, request apicontract.EmptyRequest) apicontract.Response[[]string] {
	if model.IsReadOnlyRoleContext(c) {
		return apicontract.Success(model.BookmarkLabelsByPublishAccess(c, model.GetPublishAccess()))
	}
	return apicontract.Success(model.BookmarkLabels())
})

var batchGetBlockAttrs = contractHandler(apicontract.BatchGetBlockAttrs, func(c *gin.Context, request apicontract.BatchBlockAttributeRequest) apicontract.Response[map[string]map[string]string] {
	ids := filterBlockIDsByPublishAccess(c, request.IDs, request.Box)
	var attrs map[string]map[string]string
	if request.Box == "" {
		attrs = sql.BatchGetBlockAttrs(ids)
	} else {
		if _, err := globalAttributeScope(c, apicontract.GlobalAttributeScope{Box: request.Box}); err != nil {
			return apicontract.FailureFrom[map[string]map[string]string](err)
		}
		var err error
		if attrs, err = model.BlockAttributesInNotebook(ids, request.Box); err != nil {
			return apicontract.FailureFrom[map[string]map[string]string](err)
		}
	}
	if model.IsReadOnlyRoleContext(c) {
		publishAccess := model.GetPublishAccess()
		for id, ial := range attrs {
			attrs[id] = model.FilterBlockAttrsByPublishAccess(c, publishAccess, ial)
		}
	}
	return apicontract.Success(attrs)
})

var getBlockAttrs = contractHandler(apicontract.GetBlockAttrs, func(c *gin.Context, request apicontract.BlockAttributeRequest) apicontract.Response[map[string]string] {
	id := request.ID
	if err := util.ValidateID(id); err != nil {
		return apicontract.FailureFrom[map[string]string](err)
	}
	if err := checkBlockPublishAccessInBox(c, id, request.Box); err != nil {
		return apicontract.FailureFrom[map[string]string](err)
	}

	var attrs map[string]string
	if request.Box == "" {
		attrs = sql.GetBlockAttrs(id)
	} else {
		if _, err := globalAttributeScope(c, apicontract.GlobalAttributeScope{Box: request.Box}); err != nil {
			return apicontract.FailureFrom[map[string]string](err)
		}
		scoped, err := model.BlockAttributesInNotebook([]string{id}, request.Box)
		if err != nil {
			return apicontract.FailureFrom[map[string]string](err)
		}
		attrs = scoped[id]
	}
	if model.IsReadOnlyRoleContext(c) {
		attrs = model.FilterBlockAttrsByPublishAccess(c, model.GetPublishAccess(), attrs)
	}
	return apicontract.Success(attrs)
})

var setBlockAttrs = contractHandler(apicontract.SetBlockAttrs, func(c *gin.Context, request apicontract.SetBlockAttrsRequest) apicontract.Response[apicontract.Null] {
	id := request.ID
	if err := util.ValidateID(id); err != nil {
		return apicontract.FailureFrom[apicontract.Null](err)
	}

	attrs := request.Attrs
	scroll := attrs["scroll"]
	if 1 == len(attrs) && (scroll == nil || *scroll != "") {
		// 不记录用户指南滚动位置
		if b := treenode.GetBlockTree(id); nil != b && (model.IsUserGuide(b.BoxID)) {
			empty := ""
			attrs["scroll"] = &empty
		}
	}

	nameValues := map[string]string{}
	for name, value := range attrs {
		if nil == value { // API `setBlockAttrs` 中如果存在属性值设置为 `null` 时移除该属性 https://github.com/siyuan-note/siyuan/issues/5577
			nameValues[name] = ""
		} else {
			nameValues[name] = *value
		}
	}
	err := model.SetBlockAttrs(id, nameValues)
	if err != nil {
		return apicontract.Failure[apicontract.Null](-1, err.Error())
	}
	return apicontract.Success(apicontract.Null{})
})

var batchSetBlockAttrs = contractHandler(apicontract.BatchSetBlockAttrs, func(c *gin.Context, request apicontract.BatchSetBlockAttrsRequest) apicontract.Response[apicontract.Null] {
	var blockAttrs []map[string]any
	for _, block := range request.BlockAttrs {
		if err := util.ValidateID(block.ID); err != nil {
			return apicontract.FailureFrom[apicontract.Null](err)
		}
		attrs := map[string]string{}
		for name, value := range block.Attrs {
			attrs[name] = ""
			if value != nil {
				attrs[name] = *value
			}
		}
		blockAttrs = append(blockAttrs, map[string]any{"id": block.ID, "attrs": attrs})
	}
	if err := model.BatchSetBlockAttrs(blockAttrs); err != nil {
		return apicontract.Failure[apicontract.Null](-1, err.Error())
	}
	return apicontract.Success(apicontract.Null{})
})
