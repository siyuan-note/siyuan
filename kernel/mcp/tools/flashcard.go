// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package tools

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/siyuan-note/siyuan/kernel/flashcard"
	"github.com/siyuan-note/siyuan/kernel/model"
)

type flashcardPageInput struct {
	Limit  int `json:"limit"`
	Offset int `json:"offset"`
}

func (input *flashcardPageInput) validate() error {
	if input.Limit == 0 {
		input.Limit = 30
	}
	if input.Limit < 1 || input.Limit > 100 || input.Offset < 0 {
		return errors.New("limit must be between 1 and 100 and offset must be non-negative")
	}
	return nil
}

type flashcardReviewSetInput struct {
	flashcardPageInput
	ReviewSetID string `json:"reviewSetID"`
}

type flashcardQueryInput struct {
	flashcardPageInput
	CardID     string `json:"cardID"`
	NotebookID string `json:"notebookID"`
	Text       string `json:"text"`
}

type flashcardStatsInput struct {
	ReviewSetID string `json:"reviewSetID"`
	Days        int    `json:"days"`
}

type flashcardReviewSetSummary struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

func init() {
	reviewSetID := Property{Type: "string", Description: "Review set ID from flashcard_list_review_sets"}
	registerFlashcardTool("flashcard_list_review_sets", "List flashcard review sets with their IDs and names.",
		flashcardPageProperties(), nil, false, flashcardListReviewSets)
	properties := flashcardPageProperties()
	properties["reviewSetID"] = reviewSetID
	registerFlashcardTool("flashcard_get_review_set", "Get a flashcard review set and a page of its cards.",
		properties, []string{"reviewSetID"}, false, flashcardGetReviewSet)
	properties = flashcardPageProperties()
	properties["cardID"] = Property{Type: "string", Description: "Filter by exact flashcard ID"}
	properties["notebookID"] = Property{Type: "string", Description: "Filter by the source notebook ID"}
	properties["text"] = Property{Type: "string", Description: "Match text in the card source"}
	registerFlashcardTool("flashcard_query_cards", "Search flashcards and return source block IDs, source titles and review state. Supplied filters must all match.",
		properties, nil, false, flashcardQueryCards)
	registerFlashcardTool("flashcard_get_stats", "Get current flashcard counts, review history and the next 30 days of scheduled reviews for the workspace or a review set.",
		map[string]Property{
			"reviewSetID": reviewSetID,
			"days":        {Type: "integer", Description: "Days of review history, from 1 to 365 (default 30)"},
		}, nil, false, flashcardGetStats)
}

func flashcardPageProperties() map[string]Property {
	return map[string]Property{
		"limit":  {Type: "integer", Description: "Maximum results, from 1 to 100 (default 30)"},
		"offset": {Type: "integer", Description: "Number of results to skip (default 0)"},
	}
}

func registerFlashcardTool[T any](name, description string, properties map[string]Property, required []string,
	write bool, handler func(context.Context, T) (any, error)) {
	register(&Tool{
		Name: name, Description: description,
		ReadOnlyHint:  !write,
		EffectScope:   EffectScopeLocal,
		ActionEffects: map[string]ToolEffects{"": {LocalRead: true, LocalWrite: write}},
		InputSchema:   ToolSchema{Type: "object", Properties: properties, Required: required},
		ContextHandler: func(ctx context.Context, args map[string]any) (CallToolResult, error) {
			var input T
			raw, err := json.Marshal(args)
			if err == nil {
				err = json.Unmarshal(raw, &input)
			}
			if err != nil {
				return CallToolResult{Content: []ContentItem{{Type: "text", Text: err.Error()}}, IsError: true}, nil
			}
			result, err := handler(ctx, input)
			if err != nil {
				return CallToolResult{Content: []ContentItem{{Type: "text", Text: err.Error()}}, IsError: true}, nil
			}
			data, err := json.Marshal(result)
			if err != nil {
				return CallToolResult{}, err
			}
			return CallToolResult{Content: []ContentItem{{Type: "text", Text: string(data)}},
				StructuredContent: result, StructuredContentSet: true}, nil
		},
	})
}

func flashcardListReviewSets(ctx context.Context, input flashcardPageInput) (any, error) {
	if err := input.validate(); err != nil {
		return nil, err
	}
	page, err := model.ListFlashcardV2Entities(ctx, flashcard.EntityReviewSet,
		flashcard.EntityListOptions{Limit: input.Limit, Offset: input.Offset})
	if err != nil {
		return nil, err
	}
	sets := make([]flashcardReviewSetSummary, 0, len(page.Entities))
	for _, entity := range page.Entities {
		var set flashcard.ReviewSet
		if err = json.Unmarshal(entity.Payload, &set); err != nil {
			return nil, err
		}
		sets = append(sets, flashcardReviewSetSummary{ID: entity.EntityID, Name: set.Name})
	}
	return map[string]any{"reviewSets": sets, "total": page.Total}, nil
}

func flashcardGetReviewSet(ctx context.Context, input flashcardReviewSetInput) (any, error) {
	if err := input.validate(); err != nil {
		return nil, err
	}
	id := strings.TrimSpace(input.ReviewSetID)
	if id == "" {
		return nil, errors.New("reviewSetID is required")
	}
	entity, found, err := model.GetFlashcardV2Entity(ctx, flashcard.EntityReviewSet, id)
	if err != nil {
		return nil, err
	}
	if !found || entity.Deleted {
		return nil, errors.New("flashcard review set was not found")
	}
	page, err := model.PreviewFlashcardV2ReviewSet(ctx, id, nil,
		flashcard.CardSearchOptions{Limit: input.Limit, Offset: input.Offset, Now: time.Now().UnixMilli(), ReturnCards: true})
	if err != nil {
		return nil, err
	}
	return map[string]any{"reviewSet": entity.Payload, "cards": page.Cards, "cardIDs": page.CardIDs, "total": page.Total}, nil
}

func flashcardQueryCards(ctx context.Context, input flashcardQueryInput) (any, error) {
	if err := input.validate(); err != nil {
		return nil, err
	}
	var filters []flashcard.QueryExpression
	for _, filter := range []struct {
		field      string
		value      string
		comparator flashcard.QueryComparator
	}{
		{"cardID", input.CardID, flashcard.QueryEqual},
		{"notebookID", input.NotebookID, flashcard.QueryEqual},
		{"content", input.Text, flashcard.QueryContains},
	} {
		if value := strings.TrimSpace(filter.value); value != "" {
			encoded, _ := json.Marshal(value)
			filters = append(filters, flashcard.QueryExpression{
				Operator: flashcard.QueryPredicate, Field: filter.field, Comparator: filter.comparator, Value: encoded,
			})
		}
	}
	var query *flashcard.QueryAST
	switch len(filters) {
	case 0:
	case 1:
		query = &flashcard.QueryAST{Version: flashcard.QueryVersion, Root: filters[0]}
	default:
		query = &flashcard.QueryAST{Version: flashcard.QueryVersion,
			Root: flashcard.QueryExpression{Operator: flashcard.QueryAnd, Children: filters}}
	}
	cards, err := model.QueryFlashcardV2Cards(ctx, query,
		flashcard.CardSearchOptions{Limit: input.Limit, Offset: input.Offset, Now: time.Now().UnixMilli()})
	return map[string]any{"cards": cards}, err
}

func flashcardGetStats(ctx context.Context, input flashcardStatsInput) (any, error) {
	if input.Days == 0 {
		input.Days = 30
	}
	if input.Days < 1 || input.Days > 365 {
		return nil, errors.New("days must be between 1 and 365")
	}
	now := time.Now()
	_, timezoneOffset := now.Zone()
	return model.GetFlashcardV2Statistics(ctx, flashcard.StatisticsRequest{
		ReviewSetID: strings.TrimSpace(input.ReviewSetID),
		From:        now.AddDate(0, 0, -input.Days).UnixMilli(),
		Now:         now.UnixMilli(), TimezoneOffsetMinutes: timezoneOffset / 60,
	})
}
