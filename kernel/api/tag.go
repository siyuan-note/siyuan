// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func tagContracts(tags model.Tags) []*apicontract.TagData {
	if tags == nil {
		return nil
	}
	ret := make([]*apicontract.TagData, len(tags))
	for i, tag := range tags {
		if tag != nil {
			// 模型层的 Name/Label 为 HTML 转义形态，前端负责按上下文转义，这里还原为纯文本
			ret[i] = &apicontract.TagData{Name: util.UnescapeHTML(tag.Name), Label: tag.Label, Children: tagContracts(tag.Children),
				Type: tag.Type, Depth: tag.Depth, Count: tag.Count}
		}
	}
	return ret
}

var getTag = contractHandler(apicontract.GetTag, func(c *gin.Context, request apicontract.GetTagRequest) apicontract.Response[[]*apicontract.TagData] {
	if model.IsAdminRoleContext(c) && !model.IsReadOnlyRoleContext(c) {
		model.UpdateTagConf(func(s *conf.Tag) { s.Sort = int(request.Sort) })
	}
	var visible func(string, string) bool
	if model.IsReadOnlyRoleContext(c) {
		visible = model.TagPublishVisibility(c, model.GetPublishAccess())
	}
	tags := model.BuildTags(request.IgnoreMaxListHint, request.App, int(request.Sort), visible)
	if tags == nil {
		return apicontract.Success[[]*apicontract.TagData](nil)
	}
	return apicontract.Success(tagContracts(*tags))
})

var getTagReference = contractHandler(apicontract.GetTagReference, func(_ *gin.Context, request apicontract.TagReferenceRequest) apicontract.Response[apicontract.TagReferenceInfo] {
	info, err := model.GetTagReference(request.Label, request.DirectOnly)
	if err != nil {
		return apicontract.Failure[apicontract.TagReferenceInfo](-1, err.Error())
	}
	return apicontract.Success(info)
})

var renameTag = contractHandler(apicontract.RenameTag, func(c *gin.Context, request apicontract.RenameTagRequest) apicontract.Response[apicontract.Null] {
	tx, err := model.RenameTagWithPreview(request.OldLabel, request.NewLabel, request.Documents, request.TargetIDs)
	if err == model.ErrTagPreviewChanged {
		return apicontract.FailureWithTimeout[apicontract.Null](-1, model.Conf.Language(258), 5000)
	}
	if err != nil {
		return apicontract.FailureWithTimeout[apicontract.Null](-1, err.Error(), 5000)
	}
	if len(tx.DoOperations) > 0 {
		pushTransactions("", "", []*model.Transaction{tx})
	}
	return apicontract.Success(apicontract.Null{})
})

var reorderTag = contractHandler(apicontract.ReorderTag, func(_ *gin.Context, request apicontract.ReorderTagRequest) apicontract.Response[apicontract.Null] {
	if err := model.ReorderTag(request.Label, request.Target, request.Position); err != nil {
		logging.LogWarnf("reorder tag failed: %s", err)
		return apicontract.FailureWithTimeout[apicontract.Null](-1, model.Conf.Language(258), 5000)
	}
	return apicontract.Success(apicontract.Null{})
})

var removeTag = contractHandler(apicontract.RemoveTag, func(c *gin.Context, request apicontract.RemoveTagRequest) apicontract.Response[apicontract.Null] {
	if err := model.RemoveTag(request.Label); err != nil {
		return apicontract.FailureWithTimeout[apicontract.Null](-1, err.Error(), 5000)
	}
	return apicontract.Success(apicontract.Null{})
})
