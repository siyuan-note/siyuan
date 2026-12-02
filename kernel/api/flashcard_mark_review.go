// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/model"
)

var changeFlashcardMarkReview = contractHandler(apicontract.ChangeFlashcardMarkReview, func(c *gin.Context, input apicontract.FlashcardMarkReviewRequest) apicontract.Response[apicontract.FlashcardMarkReviewResult] {
	result, err := model.ChangeFlashcardMarkReview(c.Request.Context(), input.SourceID, input.BlockID, input.Mode, input.UpdatedAt, input.Confirmation)
	if err != nil {
		return apicontract.Failure[apicontract.FlashcardMarkReviewResult](-1, err.Error())
	}
	return flashcardPayloadResponse[apicontract.FlashcardMarkReviewResult](result)
})
