// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"context"
	"encoding/json"
	"path/filepath"
	"testing"
	"time"

	"github.com/88250/lute/ast"
	flashcardv2 "github.com/siyuan-note/siyuan/kernel/flashcard"
	"github.com/siyuan-note/siyuan/kernel/treenode"
)

func TestFlashcardV2ReviewRefreshesChangedBlocks(t *testing.T) {
	box, _ := setupAnkiWorkspaceTest(t)
	if box == nil {
		return
	}
	ctx := context.Background()
	tree := treenode.NewTree(box.ID, "/"+ast.NewNodeID()+".sy", "/Initial", "Initial")
	blockID := tree.Root.FirstChild.ID
	treenode.UpsertBlockTree(tree)
	preview, err := PreviewLegacyFlashcardMigration(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = ActivateLegacyFlashcardMigration(ctx, preview.MigrationID, preview.RecordDigest); err != nil {
		t.Fatal(err)
	}
	store, err := requireFlashcardV2Store(ctx, true)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now().UnixMilli()
	created, err := store.CreateQuickSources(ctx, flashcardv2.QuickSourceRequest{OperationID: "create", BlockIDs: []string{blockID}, CreatedAt: now})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = StartFlashcardV2Session(ctx, flashcardv2.StudyQueueRequest{OperationID: "start", SessionID: "session", Now: now + 1}); err != nil {
		t.Fatal(err)
	}
	check := func(status flashcardv2.GenerationStatus) flashcardv2.SessionQueueCard {
		t.Helper()
		queue, err := GetFlashcardV2SessionQueue(ctx, "session", flashcardv2.StudyDayOptions{Now: now + 2})
		if err != nil || len(queue) != 1 || queue[0].Card.GenerationStatus != status {
			t.Fatalf("expected %s, got %+v: %v", status, queue, err)
		}
		return queue[0]
	}
	tree.HPath = "/Renamed"
	treenode.UpsertBlockTree(tree)
	item := check(flashcardv2.GenerationActive)
	metadata, err := store.Projection().ReviewBlockMetadata(ctx, created.CardIDs[0], "")
	if err != nil || len(metadata) != 1 || metadata[0].HPath != tree.HPath {
		t.Fatalf("stale metadata: %+v, %v", metadata, err)
	}
	treenode.RemoveBlockTree(box.ID, blockID)
	check(flashcardv2.GenerationOrphaned)
	request := flashcardv2.ReviewRequest{OperationID: "review", SessionID: "session", ReviewMode: "normal", CardID: item.Card.ID,
		StateRevisionID: item.ReviewState.StateRevisionID, Rating: flashcardv2.ReviewEasy, ReviewedAt: now + 3}
	if _, err = ReviewFlashcardV2Card(ctx, request); err == nil {
		t.Fatal("accepted a review after its source disappeared")
	}
	treenode.UpsertBlockTree(tree)
	if _, err = ReviewFlashcardV2Card(ctx, request); err != nil {
		t.Fatalf("rating after source recovery: %v", err)
	}
	if got := check(flashcardv2.GenerationActive).SessionCard.Status; got != "reviewed" {
		t.Fatalf("session status: %s", got)
	}
}

func TestReconcileFlashcardV2SourceAvailabilityOnlyVersionsChangedSources(t *testing.T) {
	ctx := context.Background()
	workspace := t.TempDir()
	store, err := flashcardv2.OpenStore(ctx, filepath.Join(workspace, "v2"),
		filepath.Join(workspace, "flashcards.db"), "test-device", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()
	const sourceID = "source"
	created, err := store.CreateBasicSource(ctx, flashcardv2.BasicSourceRequest{
		OperationID: "create-source", SourceID: sourceID, BlockIDs: []string{"question", "answer"},
		Direction: flashcardv2.BasicDirectionForward, CreatedAt: 1786431600000,
	})
	if err != nil {
		t.Fatal(err)
	}
	previousRevision := created.SourceRevision.RevisionID
	for _, desired := range []string{"active", "orphaned", "orphaned", "active"} {
		dependencies, err := store.Projection().SourceBlockDependencies(ctx)
		if err != nil || len(dependencies) != 1 || len(dependencies[0].BlockIDs) != 2 {
			t.Fatalf("unexpected source dependencies: %+v, %v", dependencies, err)
		}
		changed := dependencies[0].SourceStatus != desired
		if err = store.ReconcileSourceAvailability(ctx, dependencies,
			map[string]bool{sourceID: desired == "active"}); err != nil {
			t.Fatal(err)
		}
		revision, found, err := store.Projection().CurrentEntity(ctx, flashcardv2.EntityCardSource, sourceID)
		if err != nil || !found {
			t.Fatalf("missing source revision: %+v, %v", revision, err)
		}
		var source flashcardv2.CardSource
		if err = json.Unmarshal(revision.Payload, &source); err != nil || source.Status != desired {
			t.Fatalf("source status = %q, error = %v, want %q", source.Status, err, desired)
		}
		if (revision.RevisionID != previousRevision) != changed {
			t.Fatalf("revision changed for status %q: got %q from %q", desired, revision.RevisionID, previousRevision)
		}
		previousRevision = revision.RevisionID
	}
}

func TestValidateFlashcardV2MutationsRejectsDedicatedEntityDeletion(t *testing.T) {
	protected := []flashcardv2.EntityType{
		flashcardv2.EntityCard,
		flashcardv2.EntityReviewState,
		flashcardv2.EntityReviewSetMembership,
		flashcardv2.EntityTagAssignment,
		flashcardv2.EntityStudySession,
		flashcardv2.EntitySessionCard,
		flashcardv2.EntityLegacyCardAlias,
	}
	for _, entityType := range protected {
		t.Run(string(entityType), func(t *testing.T) {
			if err := validateFlashcardV2Mutations([]flashcardv2.EntityMutation{{
				EntityType: entityType,
				EntityID:   "entity-id",
				Deleted:    true,
			}}); err == nil {
				t.Fatalf("deleting protected flashcard entity type [%s] through the generic API was accepted", entityType)
			}
		})
	}
}

func TestValidateFlashcardV2MutationsAllowsPublicEntityDeletion(t *testing.T) {
	if err := validateFlashcardV2Mutations([]flashcardv2.EntityMutation{{
		EntityType: flashcardv2.EntityCardTemplate,
		EntityID:   "template-id",
		Deleted:    true,
	}}); err != nil {
		t.Fatalf("deleting a public flashcard entity through the generic API failed: %v", err)
	}
}

func TestApplyFlashcardV2SessionDefaultsUsesWorkspaceLimitsOnlyWithoutReviewSet(t *testing.T) {
	request := applyFlashcardV2SessionDefaults(flashcardv2.StudyQueueRequest{}, 23, 234)
	if request.NewLimit != 23 || request.ReviewLimit != 234 {
		t.Fatalf("global flashcard session did not use workspace limits: %+v", request)
	}
	explicit := applyFlashcardV2SessionDefaults(flashcardv2.StudyQueueRequest{NewLimit: 4, ReviewLimit: 5}, 23, 234)
	if explicit.NewLimit != 4 || explicit.ReviewLimit != 5 {
		t.Fatalf("explicit flashcard session limits were overwritten: %+v", explicit)
	}
	reviewSet := applyFlashcardV2SessionDefaults(flashcardv2.StudyQueueRequest{ReviewSetID: "review-set"}, 23, 234)
	if reviewSet.NewLimit != 0 || reviewSet.ReviewLimit != 0 {
		t.Fatalf("review set limits were replaced before loading the review set: %+v", reviewSet)
	}
}

func TestFlashcardV2AuthorityStateBlocksLegacyFallback(t *testing.T) {
	for state, expected := range map[string]bool{
		"":                                       false,
		flashcardv2.MigrationStateLegacy:         false,
		flashcardv2.MigrationStatePreparing:      true,
		flashcardv2.MigrationStateActive:         true,
		flashcardv2.MigrationStateLegacyDiverged: true,
	} {
		if actual := isFlashcardV2AuthorityState(state); actual != expected {
			t.Fatalf("unexpected V2 authority decision for state [%s]: got=%v want=%v", state, actual, expected)
		}
	}
}

func TestLegacyFlashcardV2QueueCountsOnlySelectedUnreviewedCards(t *testing.T) {
	card := func(id, state string, due int64) flashcardv2.LegacyQuickCard {
		return flashcardv2.LegacyQuickCard{Card: flashcardv2.Card{ID: id},
			ReviewState: flashcardv2.ReviewState{ReviewStateSnapshot: flashcardv2.ReviewStateSnapshot{State: state, Due: due}}}
	}
	cards := []flashcardv2.LegacyQuickCard{card("reviewed", "review", 1), card("old", "review", 2),
		card("new-a", "new", 3), card("new-b", "new", 4)}
	reviewed := map[string]struct{}{"reviewed": {}}
	selected, total, newCount, oldCount := selectLegacyFlashcardV2DueCards(cards, reviewed, 1, 1, 0)
	if len(selected) != 2 || selected[0].Card.ID != "reviewed" || selected[1].Card.ID != "new-a" ||
		total != 3 || newCount != 1 || oldCount != 0 {
		t.Fatalf("legacy queue counters include cards outside this round: selected=%+v total=%d new=%d old=%d",
			selected, total, newCount, oldCount)
	}
	selected, total, newCount, oldCount = selectLegacyFlashcardV2DueCards(cards, reviewed, 0, 0, 1)
	if len(selected) != 0 || total != 0 || newCount != 0 || oldCount != 0 {
		t.Fatalf("disabled queue limits retained pending counts: selected=%+v total=%d new=%d old=%d",
			selected, total, newCount, oldCount)
	}
}
