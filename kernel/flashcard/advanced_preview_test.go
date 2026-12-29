// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"reflect"
	"testing"
)

func TestPreviewAdvancedSourceWithoutStore(t *testing.T) {
	for _, mode := range []string{AdvancedModeCloze, AdvancedModeOrderedSingle, AdvancedModeOrderedCards, AdvancedModeChoiceSingle, AdvancedModeChoiceMultiple, AdvancedModeMultiLineAll, AdvancedModeMultiLineSteps, AdvancedModeTypedAnswer} {
		t.Run(mode, func(t *testing.T) {
			request := AdvancedSourceRequest{SourceID: "draft-source", Mode: mode, BlockIDs: []string{"question", "answer-a", "answer-b"}}
			if mode == AdvancedModeChoiceSingle || mode == AdvancedModeChoiceMultiple {
				request.CorrectOptionIndexes = []int{0}
			}
			before, _ := CanonicalJSON(request)
			models, err := PreviewAdvancedSource(request)
			if err != nil || len(models) == 0 {
				t.Fatalf("preview: %v", err)
			}
			again, err := PreviewAdvancedSource(request)
			if err != nil || !reflect.DeepEqual(models, again) {
				t.Fatalf("unstable preview: %v", err)
			}
			after, _ := CanonicalJSON(request)
			if string(before) != string(after) {
				t.Fatal("input mutated")
			}
			if request.validate() == nil {
				t.Fatal("save accepted missing operation/time")
			}
			for _, model := range models {
				if model.Schema.ID == "" || model.Card.ID == "" || model.Source.ID != request.SourceID || model.ReviewState.State != "new" {
					t.Fatalf("incomplete model: %+v", model)
				}
			}
		})
	}
}

func TestPreviewOrderedInlineSteps(t *testing.T) {
	for _, mode := range []string{AdvancedModeOrderedSingle, AdvancedModeOrderedCards} {
		request := AdvancedSourceRequest{SourceID: "draft", Mode: mode, BlockIDs: []string{"a", "b"},
			InlineOcclusions: []AdvancedInlineOcclusion{
				{ID: "red", BlockID: "a"}, {ID: "bold", BlockID: "a", DisplayOrder: 1, JoinPrevious: true},
				{ID: "plain", BlockID: "a", DisplayOrder: 2, JoinPrevious: true}, {ID: "next", BlockID: "b", DisplayOrder: 3},
			}}
		models, err := PreviewAdvancedSource(request)
		if err != nil || len(models) != 1 && mode == AdvancedModeOrderedSingle || len(models) != 2 && mode == AdvancedModeOrderedCards {
			t.Fatalf("unexpected %s cards: %d %v", mode, len(models), err)
		}
		var config OrderedGenerationConfig
		if err = decodeStrictJSON(models[0].Source.GenerationConfig, &config); err != nil || len(config.Steps) != 2 ||
			!reflect.DeepEqual(config.Steps[0].OcclusionIDs, []string{"red", "bold", "plain"}) ||
			config.Steps[0].ID != DeterministicID("advanced-ordered-step", request.SourceID, "red") {
			t.Fatalf("unexpected steps: %+v %v", config, err)
		}
		for _, index := range []int{0, 3} {
			request.InlineOcclusions[index].JoinPrevious = true
			if _, err = PreviewAdvancedSource(request); err == nil {
				t.Fatalf("invalid join at %d", index)
			}
			request.InlineOcclusions[index].JoinPrevious = false
		}
		request.Mode = AdvancedModeCloze
		request.ClozeGroups = []AdvancedClozeGroup{{ID: "g", OcclusionIDs: []string{"red", "bold", "plain", "next"}}}
		if _, err = PreviewAdvancedSource(request); err == nil {
			t.Fatal("grouped cloze accepted ordered joins")
		}
	}
}

func TestPreviewAdvancedSourceRejectsUnsupportedDrafts(t *testing.T) {
	base := AdvancedSourceRequest{SourceID: "draft", Mode: AdvancedModeCloze, BlockIDs: []string{"a"}}
	cases := []AdvancedSourceRequest{base, base, base, base, base}
	cases[0].DynamicDistractors = 1
	cases[1].DistractorQuery = &QueryAST{}
	cases[2].Mode = "plugin"
	cases[3].BlockIDs = make([]string, 1001)
	cases[4].SourceID = ""
	for _, request := range cases {
		if _, err := PreviewAdvancedSource(request); err == nil {
			t.Fatalf("accepted unsupported draft: %+v", request)
		}
	}
}
