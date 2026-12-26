// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	flashcardv2 "github.com/siyuan-note/siyuan/kernel/flashcard"
	"github.com/siyuan-note/siyuan/kernel/model"
	"strings"
	"testing"
)

func TestAPIContractFlashcardContextPreview(t *testing.T) {
	input, err := apicontract.PreviewAdvancedFlashcardSource.Decode(strings.NewReader(
		`{"sourceID":"draft","mode":"cloze","blockIDs":["heading","formula","note"],"contextBlockIDs":["heading","note"],
		"clozeGroups":[{"id":"only","displayOrder":0,"blockIDs":["formula"]}]}`))
	if err != nil {
		t.Fatal(err)
	}
	request, err := convertFlashcardPayload[flashcardv2.AdvancedSourceRequest](input)
	if err != nil {
		t.Fatal(err)
	}
	models, err := flashcardv2.PreviewAdvancedSource(request)
	if err != nil || len(models) != 1 || len(models[0].References) != 3 {
		t.Fatalf("unexpected context preview: %+v, %v", models, err)
	}
	compareFlashcardResponse[apicontract.FlashcardV2AdvancedPreviewData](t, "/api/flashcard/previewAdvancedSource",
		model.FlashcardV2AdvancedPreview{Models: models, DOMs: map[string]string{"heading": "H", "formula": "x", "note": "N"}})
}

func TestAPIContractFlashcardPendingOrderedMarks(t *testing.T) {
	input, err := apicontract.PreviewAdvancedFlashcardSource.Decode(strings.NewReader(
		`{"sourceID":"draft","mode":"orderedCards","blockIDs":["a"],"pendingInlineOcclusionIDs":["x","y"],
		"inlineOcclusions":[{"id":"x","blockID":"a","displayOrder":0},{"id":"y","blockID":"a","displayOrder":1,"joinPrevious":true}]}`))
	if err != nil || len(input.PendingInlineOcclusionIDs) != 2 {
		t.Fatalf("pending marks not decoded: %+v %v", input, err)
	}
	request, err := convertFlashcardPayload[flashcardv2.AdvancedSourceRequest](input)
	if err != nil {
		t.Fatal(err)
	}
	models, err := flashcardv2.PreviewAdvancedSource(request)
	if err != nil || len(models) != 1 {
		t.Fatalf("expected one shared step: %+v %v", models, err)
	}
	compareFlashcardResponse[apicontract.FlashcardV2AdvancedPreviewData](t, "/api/flashcard/previewAdvancedSource",
		model.FlashcardV2AdvancedPreview{Models: models, DOMs: map[string]string{"a": "<div>xy</div>"}})
}

func TestAPIContractFlashcardDraftPreview(t *testing.T) {
	endpoint := apicontract.PreviewAdvancedFlashcardSource.Definition()
	if endpoint.Authorization != apicontract.AuthenticatedAccess|apicontract.AdminAccess {
		t.Fatal("preview permissions changed")
	}
	models, err := flashcardv2.PreviewAdvancedSource(flashcardv2.AdvancedSourceRequest{SourceID: "draft", Mode: flashcardv2.AdvancedModeCloze, BlockIDs: []string{"a"}})
	if err != nil {
		t.Fatal(err)
	}
	compareFlashcardResponse[apicontract.FlashcardV2AdvancedPreviewData](t, "/api/flashcard/previewAdvancedSource", model.FlashcardV2AdvancedPreview{Models: models, DOMs: map[string]string{"a": "<div>draft</div>"}})
}
