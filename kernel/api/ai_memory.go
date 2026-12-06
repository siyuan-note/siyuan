// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	"context"

	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func memoryResponse[T any](value T, err error) apicontract.Response[T] {
	if err != nil {
		return apicontract.Failure[T](-1, util.EscapeHTML(err.Error()))
	}
	return apicontract.Success(value)
}

var listAIMemory = contractHandler(apicontract.AIMemoryList, listAIMemoryContract)

func listAIMemoryContract(c *gin.Context, q apicontract.AIMemoryListRequest) apicontract.Response[apicontract.AIMemoryListData] {
	return memoryResponse(model.ListAIMemory(c.Request.Context(), q))
}

var getAIMemory = contractHandler(apicontract.AIMemoryGet, getAIMemoryContract)

func getAIMemoryContract(c *gin.Context, q apicontract.AIMemoryGetRequest) apicontract.Response[apicontract.AIMemoryGetData] {
	return memoryResponse(model.GetAIMemory(c.Request.Context(), q.ID))
}

var saveAIMemory = contractHandler(apicontract.AIMemorySave, saveAIMemoryContract)

func saveAIMemoryContract(c *gin.Context, q apicontract.AIMemorySaveRequest) apicontract.Response[apicontract.AIMemorySaveData] {
	r, err := model.SaveAIMemory(c.Request.Context(), q)
	if err == nil {
		model.ScheduleAIMemoryOverview()
	}
	return memoryResponse(r, err)
}

var forgetAIMemory = contractHandler(apicontract.AIMemoryForget, forgetAIMemoryContract)

var clearAIMemory = contractHandler(apicontract.AIMemoryClear, clearAIMemoryContract)

func clearAIMemoryContract(c *gin.Context, q apicontract.EmptyRequest) apicontract.Response[apicontract.AIMemoryClearData] {
	return withSettingLock("ai", func() apicontract.Response[apicontract.AIMemoryClearData] {
		return memoryResponse(model.ClearAIMemory(c.Request.Context()))
	})
}

func forgetAIMemoryContract(c *gin.Context, q apicontract.AIMemoryForgetRequest) apicontract.Response[apicontract.AIMemoryForgetData] {
	r, err := model.ForgetAIMemory(c.Request.Context(), q)
	if err == nil {
		model.ScheduleAIMemoryOverview()
	}
	return memoryResponse(r, err)
}

var overviewAIMemory = contractHandler(apicontract.AIMemoryOverview, overviewAIMemoryContract)

func overviewAIMemoryContract(c *gin.Context, q apicontract.EmptyRequest) apicontract.Response[apicontract.AIMemoryOverviewData] {
	return memoryResponse(model.ReadAIMemoryOverview(c.Request.Context()))
}

var translateAIMemory = contractHandler(apicontract.AIMemoryTranslate, translateAIMemoryContract)

func translateAIMemoryContract(c *gin.Context, q apicontract.AIMemoryTranslateRequest) apicontract.Response[apicontract.AIMemoryTranslateData] {
	ctx, err := withBuiltinMemoryConsent(c, "memoryTranslate", q.AIBuiltinMemoryConsent, func() ([32]byte, error) {
		digest, _, _, err := model.PreviewBuiltinMemoryTranslate(c.Request.Context(), q)
		return digest, err
	})
	if err != nil {
		return memoryResponse(apicontract.AIMemoryTranslateData{}, err)
	}
	return memoryResponse(model.TranslateAIMemoryOverview(ctx, q))
}

var maintainAIMemory = contractHandler(apicontract.AIMemoryMaintain, maintainAIMemoryContract)

func maintainAIMemoryContract(c *gin.Context, q apicontract.AIMemoryMaintainRequest) apicontract.Response[apicontract.AIMemoryTaskStarted] {
	ctx, err := withBuiltinMemoryConsent(c, "memoryMaintain", q.AIBuiltinMemoryConsent, func() ([32]byte, error) {
		digest, _, _, err := model.PreviewBuiltinMemoryMaintain(c.Request.Context(), q)
		return digest, err
	})
	if err != nil {
		return memoryResponse(apicontract.AIMemoryTaskStarted{}, err)
	}
	return memoryResponse(model.StartAIMemory(ctx, q, false))
}

func withBuiltinMemoryConsent(c *gin.Context, scene string, consent apicontract.AIBuiltinMemoryConsent,
	material func() ([32]byte, error)) (context.Context, error) {
	ctx := c.Request.Context()
	if !model.UsesBuiltinMemoryModel(model.Conf.LoadAI()) {
		if consent.SnapshotID != "" || consent.BuiltinRequestKey != "" {
			return ctx, &model.BuiltinAICloudError{Reason: "STATUS_CHANGED"}
		}
		return ctx, nil
	}
	if consent.SnapshotID == "" || consent.BuiltinRequestKey == "" {
		return ctx, &model.BuiltinAICloudError{Reason: "FORBIDDEN"}
	}
	digest, err := material()
	if err != nil {
		return ctx, err
	}
	round, err := consumeBuiltinAISnapshot(c, consent.SnapshotID, consent.BuiltinRequestKey, scene, digest)
	if err != nil {
		return ctx, err
	}
	return model.ContextWithBuiltinMemoryConsent(ctx, round, digest), nil
}

var builtinAIAuthorizeMemory = contractHandler(apicontract.AIBuiltinAuthorizeMemory, builtinAIAuthorizeMemoryContract)

func builtinAIAuthorizeMemoryContract(c *gin.Context, req apicontract.AIBuiltinStreamRequest) apicontract.Response[apicontract.Null] {
	round, err := consumeBuiltinAISnapshot(c, req.SnapshotID, req.RequestKey, "automaticMemory", [32]byte{})
	if err == nil {
		err = model.SaveBuiltinAutomaticMemoryScope(round)
	}
	return memoryResponse(apicontract.Null{}, err)
}

var taskAIMemory = contractHandler(apicontract.AIMemoryTask, taskAIMemoryContract)

func taskAIMemoryContract(c *gin.Context, q apicontract.AIMemoryTaskRequest) apicontract.Response[apicontract.AIMemoryTaskData] {
	return memoryResponse(model.GetAIMemoryTask(q.TaskID))
}

var cancelAIMemory = contractHandler(apicontract.AIMemoryCancel, cancelAIMemoryContract)

func cancelAIMemoryContract(c *gin.Context, q apicontract.AIMemoryTaskRequest) apicontract.Response[apicontract.EmptyRequest] {
	return memoryResponse(apicontract.EmptyRequest{}, model.CancelAIMemory(q.TaskID))
}

var capabilitiesAIMemory = contractHandler(apicontract.AIMemoryCapabilities, capabilitiesAIMemoryContract)

func capabilitiesAIMemoryContract(c *gin.Context, q apicontract.EmptyRequest) apicontract.Response[apicontract.AIMemoryCapabilitiesData] {
	efforts := []string{}
	cfg := model.Conf.LoadAI()
	if model.UsesBuiltinMemoryModel(cfg) {
		if _, err := model.CurrentBuiltinAICloudSession(); err == nil {
			efforts = append(efforts, "none", "low", "high", "max")
		}
	} else if cfg != nil {
		p, m, err := cfg.GetMemoryModel()
		if err == nil {
			efforts = append(efforts, conf.MemoryReasoningEfforts(p, m)...)
		}
	}
	return apicontract.Success(apicontract.AIMemoryCapabilitiesData{Efforts: efforts})
}
