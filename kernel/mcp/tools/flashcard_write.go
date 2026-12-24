// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package tools

import (
	"context"
	"errors"
	"strings"

	"github.com/siyuan-note/siyuan/kernel/flashcard"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

type flashcardWriteInput struct {
	OperationID string `json:"operationID"`
	ChangedAt   int64  `json:"changedAt"`
}

type flashcardUpdateInput struct {
	flashcardWriteInput
	CardID   string `json:"cardID"`
	Action   string `json:"action"`
	Flag     *int   `json:"flag"`
	Priority string `json:"priority"`
}

type flashcardRemoveInput struct {
	flashcardWriteInput
	CardIDs []string `json:"cardIDs"`
}

func init() {
	operationID := Property{Type: "string", Description: "Unique identifier for this write (up to 128 bytes). Reuse it with the same inputs when retrying."}
	changedAt := Property{Type: "integer", Description: "Time of this write in Unix milliseconds. Reuse it when retrying."}
	registerFlashcardTool("flashcard_add_cards",
		"Create 1 to 30 forward flashcards in an existing review set. Store plain-text questions and answers as blocks in the AI Flashcards notebook. Results are per card. Identical question/answer pairs created by this tool in the same set reuse their card.",
		map[string]Property{
			"operationID": operationID,
			"reviewSetID": {Type: "string", Description: "Target review set ID from flashcard_list_review_sets"},
			"cards": {Type: "array", Items: &Property{Type: "object", Required: []string{"front", "back"},
				Properties: map[string]Property{
					"front": {Type: "string", Description: "Question in plain text (up to 16000 bytes)"},
					"back":  {Type: "string", Description: "Answer in plain text (up to 16000 bytes)"},
				}}},
		}, []string{"operationID", "reviewSetID", "cards"}, true, func(ctx context.Context, input model.FlashcardMCPAddRequest) (any, error) {
			return model.AddFlashcardMCPCards(ctx, input)
		})
	registerFlashcardTool("flashcard_update_card",
		"Update a card's flag, priority or suspension status. Use the source blocks to edit the question or answer.",
		map[string]Property{
			"operationID": operationID,
			"changedAt":   changedAt,
			"cardID":      {Type: "string", Description: "Flashcard ID from flashcard_query_cards"},
			"action": {Type: "string", Enum: []string{flashcard.CardActionSuspend, flashcard.CardActionResume,
				flashcard.CardActionSetFlag, flashcard.CardActionSetPriority}, Description: "Card property to update"},
			"flag":     {Type: "integer", Description: "Flag from 0 through 7 for setFlag. Use 0 to clear."},
			"priority": {Type: "string", Enum: []string{"", "exam", "learning", "retaining", "paused", "unset"}, Description: "Priority for setPriority. Use an empty string to inherit."},
		}, []string{"operationID", "changedAt", "cardID", "action"}, true, flashcardUpdateCard)
	registerFlashcardTool("flashcard_remove_cards",
		"Soft-delete up to 30 selected flashcards, retaining their source blocks and review history.",
		map[string]Property{
			"operationID": operationID,
			"changedAt":   changedAt,
			"cardIDs":     {Type: "array", Items: &Property{Type: "string"}, Description: "Flashcard IDs from flashcard_query_cards"},
		}, []string{"operationID", "changedAt", "cardIDs"}, true, flashcardRemoveCards)
}

func flashcardUpdateCard(ctx context.Context, input flashcardUpdateInput) (any, error) {
	request, err := flashcardManagementRequest(input.flashcardWriteInput, []string{input.CardID}, input.Action)
	if err != nil {
		return nil, err
	}
	switch input.Action {
	case flashcard.CardActionSetFlag:
		if input.Flag == nil {
			return nil, errors.New("flag is required for setFlag")
		}
		request.Flag = *input.Flag
	case flashcard.CardActionSetPriority:
		request.Priority = input.Priority
	case flashcard.CardActionSuspend, flashcard.CardActionResume:
	default:
		return nil, errors.New("unsupported flashcard update action")
	}
	return applyFlashcardManagement(ctx, request)
}

func flashcardRemoveCards(ctx context.Context, input flashcardRemoveInput) (any, error) {
	request, err := flashcardManagementRequest(input.flashcardWriteInput, input.CardIDs, flashcard.CardActionRemove)
	if err != nil {
		return nil, err
	}
	return applyFlashcardManagement(ctx, request)
}

func flashcardManagementRequest(input flashcardWriteInput, cardIDs []string, action string) (flashcard.CardManagementRequest, error) {
	operationID := strings.TrimSpace(input.OperationID)
	if util.ReadOnly || operationID == "" || len(operationID) > 128 || input.ChangedAt <= 0 ||
		len(cardIDs) < 1 || len(cardIDs) > 30 {
		return flashcard.CardManagementRequest{}, errors.New("an editable workspace, operationID, changedAt and 1 to 30 card IDs are required")
	}
	return flashcard.CardManagementRequest{OperationID: flashcard.DeterministicID("mcp-flashcard-manage", operationID),
		CardIDs: cardIDs, ChangedAt: input.ChangedAt, Action: action}, nil
}

func applyFlashcardManagement(ctx context.Context, request flashcard.CardManagementRequest) (any, error) {
	result, err := model.ManageFlashcardV2Cards(ctx, request)
	if err != nil {
		return nil, err
	}
	return map[string]any{"batchID": result.Batch.BatchID, "cardIDs": request.CardIDs}, nil
}
