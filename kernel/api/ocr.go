// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	"context"
	"mime/multipart"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/model"
)

var aiOCR = contractHandler(apicontract.AIOCR, aiOCRContract)

func aiOCRContract(c *gin.Context, request apicontract.AIOCRAssetRequest) apicontract.Response[apicontract.AssetTextData] {
	ctx, cancel := context.WithTimeout(c.Request.Context(), 2*time.Minute)
	defer cancel()
	var text string
	var err error
	if request.ModelID == model.BuiltinAIModelID {
		image, loadErr := model.BuiltinAIOCRImage(ctx, request.Path)
		if loadErr != nil {
			return apicontract.FailureWithTimeout[apicontract.AssetTextData](-1, loadErr.Error(), 7000)
		}
		round, scopeErr := consumeBuiltinAISnapshot(c, request.BuiltinSnapshotID, request.BuiltinRequestKey, "ocr",
			builtinAIOCRDigest(request.Path, image))
		if scopeErr != nil {
			return apicontract.FailureWithTimeout[apicontract.AssetTextData](-1, scopeErr.Error(), 7000)
		}
		text, err = model.AIOCRBuiltinAsset(ctx, request.Path, image, round)
	} else if request.ModelID == "" {
		text, err = model.AIOCRAsset(ctx, request.Path)
	} else {
		return apicontract.FailureWithTimeout[apicontract.AssetTextData](-1, "MODEL_UNAVAILABLE", 7000)
	}
	if err != nil {
		return apicontract.FailureWithTimeout[apicontract.AssetTextData](-1, err.Error(), 7000)
	}
	return apicontract.Success(apicontract.AssetTextData{Text: text})
}

var getOCRConfig = contractHandler(apicontract.GetOCRConfig, func(c *gin.Context, request apicontract.EmptyRequest) apicontract.Response[apicontract.OCRConfigData] {
	value := model.Conf.GetOCR()
	if value.AIModelID == model.BuiltinAIModelID {
		visible, automatic := model.BuiltinOCRAvailability(c.Request.Context(), value.ReasoningEffort)
		if !visible {
			value.AIModelID = ""
		}
		if !automatic {
			value.Auto = false
		}
	}
	models := []apicontract.OCRModel{}
	for _, id := range model.OCRModels() {
		models = append(models, ocrModelPayload(id))
	}
	providers := []apicontract.OCRProviderState{}
	for _, id := range []string{"tesseract", "paddleocr"} {
		providers = append(providers, apicontract.OCRProviderState{ID: id, Available: model.OCRProviderAvailable(id)})
	}
	aiModels := []apicontract.OCRAIModel{}
	for _, model := range model.OCRAIModels() {
		aiModels = append(aiModels, apicontract.OCRAIModel{ID: model.ID, Name: model.Name, Provider: model.Provider})
	}
	if len(aiModels) > 0 || value.Provider == "ai" {
		providers = append(providers, apicontract.OCRProviderState{ID: "ai", Available: model.OCRProviderAvailable("ai")})
	}
	return apicontract.Success(apicontract.OCRConfigData{Config: ocrConfigPayload(value), Providers: providers, Models: models, AIModels: aiModels})
})

func ocrConfigPayload(value conf.OCR) apicontract.SettingOCR {
	if nil == value.ShowText {
		value.ShowText = new(true)
	}
	return apicontract.SettingOCR{Provider: value.Provider, Model: value.Model, Auto: value.Auto, ShowText: value.ShowText,
		ShowEmpty: value.ShowEmpty, ShowError: value.ShowError, AIModelID: value.AIModelID,
		ReasoningEffort: value.ReasoningEffort, Thresholds: apicontract.OCRThresholds(value.Thresholds)}
}

func ocrModelPayload(id string) apicontract.OCRModel {
	name := id
	if id == "tiny" {
		name = "PP-OCRv6 Tiny"
	} else {
		name = "PP-OCRv6 " + strings.ToUpper(id[:8])
	}
	return apicontract.OCRModel{ID: id, Name: name, BuiltIn: id == "tiny"}
}

var setOCRConfig = contractHandler(apicontract.SetOCRConfig, applyOCRSetting)

func applyOCRSetting(c *gin.Context, request apicontract.SettingOCR) apicontract.Response[apicontract.SettingOCR] {
	value := conf.OCR{Provider: request.Provider, Model: request.Model, Auto: request.Auto, ShowText: request.ShowText,
		ShowEmpty: request.ShowEmpty, ShowError: request.ShowError, AIModelID: request.AIModelID,
		ReasoningEffort: request.ReasoningEffort, Thresholds: conf.OCRThresholds(request.Thresholds)}
	if err := model.Conf.SetOCR(value); err != nil {
		return apicontract.Failure[apicontract.SettingOCR](-1, err.Error())
	}
	return apicontract.Success(ocrConfigPayload(model.Conf.GetOCR()))
}

var importOCRModels = contractHandler(apicontract.ImportOCRModels, func(c *gin.Context, request apicontract.ImportOCRModelsRequest) apicontract.Response[apicontract.OCRModel] {
	ctx, cancel := context.WithTimeout(c.Request.Context(), 2*time.Minute)
	defer cancel()
	id, err := model.ImportOCRModels(ctx, []*multipart.FileHeader{request.Detector, request.DetectorConfig, request.Recognizer, request.RecognizerConfig})
	if err != nil {
		return apicontract.Failure[apicontract.OCRModel](-1, err.Error())
	}
	return apicontract.Success(ocrModelPayload(id))
})
