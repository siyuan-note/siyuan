// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"context"
	"errors"
	"testing"
)

func TestManageSources(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	const now int64 = 1786431600000
	setupLegacyCompatibilityBuiltins(t, ctx, store, now)
	created, err := store.CreateQuickSources(ctx, QuickSourceRequest{OperationID: "create", BlockIDs: []string{"one", "two", "keep"}, CreatedAt: now})
	if err != nil {
		t.Fatal(err)
	}
	ids := created.SourceIDs[:2]
	for _, invalid := range [][]string{nil, {" "}, {ids[0], ids[0]}, make([]string, 101)} {
		if _, err = store.ManageSources(ctx, SourceBatchRequest{SourceIDs: invalid, Action: "previewDelete"}); err == nil {
			t.Fatal(invalid)
		}
	}
	preview := func(action string, reviews int) string {
		t.Helper()
		before := len(store.journal.Batches())
		plan, err := store.ManageSources(ctx, SourceBatchRequest{SourceIDs: []string{ids[1], ids[0]}, Action: action})
		if err != nil || plan.SourceCount != 2 || plan.Preview == nil || plan.Preview.CardCount != 2 || plan.Preview.ReviewCount != reviews || plan.Preview.Token == "" || before != len(store.journal.Batches()) {
			t.Fatal(plan, err)
		}
		return plan.Preview.Token
	}
	if _, err = store.ManageSources(ctx, SourceBatchRequest{SourceIDs: ids, Action: "previewPurge"}); !errors.Is(err, ErrRevisionConflict) {
		t.Fatal(err)
	}
	remove := SourceBatchRequest{SourceIDs: ids, Action: "delete", ChangedAt: now + 2}
	if _, err = store.ManageSources(ctx, remove); err == nil {
		t.Fatal("removed without confirmation")
	}
	remove.Token = preview("previewDelete", 0)
	for _, id := range created.CardIDs {
		if _, err = store.ReviewCard(ctx, ReviewRequest{OperationID: "review-" + id, CardID: id, Rating: ReviewGood, ReviewMode: "normal", ReviewedAt: now + 1}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err = store.ManageSources(ctx, remove); !errors.Is(err, ErrRevisionConflict) {
		t.Fatal("stale count", err)
	}
	remove.Token = preview("previewDelete", 2)
	commit := func(req SourceBatchRequest) {
		t.Helper()
		done, err := store.ManageSources(ctx, req)
		if err != nil || done.SourceCount != 2 || done.Preview != nil {
			t.Fatal(done, err)
		}
	}
	commit(remove)
	purge := SourceBatchRequest{SourceIDs: ids, Action: "purge", ChangedAt: now + 5, Token: preview("previewPurge", 2)}
	if _, err = store.ManageSourceLifecycle(ctx, SourceLifecycleRequest{OperationID: "restore", SourceID: ids[1], Action: "restore", ChangedAt: now + 3}); err != nil {
		t.Fatal(err)
	}
	commit(remove)
	before := len(store.journal.Batches())
	if _, err = store.ManageSources(ctx, purge); !errors.Is(err, ErrRevisionConflict) || before != len(store.journal.Batches()) {
		t.Fatal("purged after restore", err)
	}
	if _, err = store.ManageSourceLifecycle(ctx, SourceLifecycleRequest{OperationID: "remove-again", SourceID: ids[1], Action: "delete", ChangedAt: now + 4}); err != nil {
		t.Fatal(err)
	}
	if _, err = store.ManageSources(ctx, purge); !errors.Is(err, ErrRevisionConflict) {
		t.Fatal("stale revisions", err)
	}
	purge.Token = preview("previewPurge", 2)
	commit(purge)
	if err = store.RebuildProjection(ctx); err != nil {
		t.Fatal(err)
	}
	commit(purge)
	cards, err := store.projection.SearchCards(ctx, nil, CardSearchOptions{Now: now + 6, IncludeInactive: true})
	if err != nil || len(cards) != 1 || cards[0].Card.ID != created.CardIDs[2] {
		t.Fatal(cards, err)
	}
	var only string
	if err = store.projection.db.QueryRowContext(ctx, "SELECT card_id FROM review_events GROUP BY 1 HAVING (SELECT COUNT(*) FROM review_events)=1").Scan(&only); err != nil || only != created.CardIDs[2] {
		t.Fatal(only, err)
	}
}
