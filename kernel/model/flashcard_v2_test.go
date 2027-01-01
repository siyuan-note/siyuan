// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"archive/zip"
	"context"
	"encoding/json"
	"io/fs"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/88250/lute/ast"
	flashcardv2 "github.com/siyuan-note/siyuan/kernel/flashcard"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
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

func TestFlashcardV2GlobalReviewRefreshesDueSources(t *testing.T) {
	box, _ := setupAnkiWorkspaceTest(t)
	if box == nil {
		return
	}
	ctx := context.Background()
	due := treenode.NewTree(box.ID, "/"+ast.NewNodeID()+".sy", "/Due", "Due")
	future := treenode.NewTree(box.ID, "/"+ast.NewNodeID()+".sy", "/Future", "Future")
	treenode.UpsertBlockTree(due)
	treenode.UpsertBlockTree(future)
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
	create := func(block string, createdAt int64) string {
		t.Helper()
		result, err := store.CreateQuickSources(ctx, flashcardv2.QuickSourceRequest{OperationID: "create-" + block, BlockIDs: []string{block}, CreatedAt: createdAt})
		if err != nil {
			t.Fatal(err)
		}
		return result.CardIDs[0]
	}
	first := create(due.Root.ID, now)
	second := create(future.Root.ID, now+10000)
	if err = refreshFlashcardV2BlockMetadata(ctx, store, true); err != nil {
		t.Fatal(err)
	}
	future.HPath = "/Renamed"
	treenode.UpsertBlockTree(future)
	start := func(id string, at int64) []flashcardv2.SessionCard {
		t.Helper()
		result, err := StartFlashcardV2Session(ctx, flashcardv2.StudyQueueRequest{OperationID: id, SessionID: id, Now: at, ReviewMode: "normal", NewLimit: 100, ReviewLimit: 100})
		if err != nil {
			t.Fatal(err)
		}
		return result.SessionCards
	}
	checkPath := func(want string) {
		t.Helper()
		got, err := store.Projection().ReviewBlockMetadata(ctx, second, "")
		if err != nil || len(got) != 1 || got[0].HPath != want {
			t.Fatalf("expected %s, got %+v, err %v", want, got, err)
		}
	}
	if cards := start("first", now); len(cards) != 1 || cards[0].CardID != first {
		t.Fatalf("unexpected due cards: %+v", cards)
	}
	// 未到期的卡源不应在此次启动时重新读取，进入复习范围后必须检测位置变化。
	checkPath("/Future")
	if cards := start("both", now+10000); len(cards) != 2 || cards[1].CardID != second {
		t.Fatalf("unexpected cards: %+v", cards)
	}
	checkPath("/Renamed")
}

func TestFlashcardV2DocumentReappearsBeforeNextReview(t *testing.T) {
	box, _ := setupAnkiWorkspaceTest(t)
	if box == nil {
		return
	}
	ctx := context.Background()
	tree := treenode.NewTree(box.ID, "/"+ast.NewNodeID()+".sy", "/Document", "Document")
	id := tree.Root.ID
	writeExportRelatedTestTree(t, tree)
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
	quick, err := store.CreateQuickSources(ctx, flashcardv2.QuickSourceRequest{OperationID: "document",
		BlockIDs: []string{id}, CreatedAt: now})
	if err != nil {
		t.Fatal(err)
	}
	treenode.RemoveBlockTree(box.ID, id)
	session, err := StartFlashcardV2Session(ctx, flashcardv2.StudyQueueRequest{OperationID: "start", SessionID: "closed", Now: now + 1})
	if err != nil || len(session.SessionCards) != 0 {
		t.Fatalf("review included a missing document: %+v, %v", session.SessionCards, err)
	}
	sourceRevision := func() string {
		t.Helper()
		revision, found, err := store.Projection().CurrentEntity(ctx, flashcardv2.EntityCardSource, quick.SourceIDs[0])
		if err != nil || !found {
			t.Fatalf("source not found: %v", err)
		}
		return revision.RevisionID
	}
	before := sourceRevision()
	treenode.UpsertBlockTree(tree)
	if ids := FlashcardSourceBlockIDs(ctx, []string{id}); len(ids) != 1 || ids[0] != id {
		t.Errorf("missing document marker: %v", ids)
	}
	markers, err := ResolveFlashcardSourceBlockMarkers(ctx, []string{id})
	if _, found := markers[id]; err != nil || !found {
		t.Errorf("missing deferred document marker: %v, %v", markers, err)
	}
	zipURI := ExportSYs([]string{id})
	archive, err := zip.OpenReader(filepath.Join(util.TempDir, filepath.FromSlash(strings.TrimPrefix(zipURI, "/"))))
	if err != nil {
		t.Fatal(err)
	}
	defer archive.Close()
	if _, err = fs.Stat(&archive.Reader, "Document/storage/riff/"+builtinDeckID+".cards"); err != nil {
		t.Errorf("missing restored document card in export: %v", err)
	}
	value, _ := json.Marshal(id)
	query := &flashcardv2.QueryAST{Version: flashcardv2.QueryVersion, Root: flashcardv2.QueryExpression{
		Operator: flashcardv2.QueryPredicate, Field: "rootID", Comparator: flashcardv2.QueryEqual, Value: value}}
	cards, err := QueryFlashcardV2Cards(ctx, query, flashcardv2.CardSearchOptions{IncludeInactive: true, Now: now + 2})
	if err != nil || len(cards) != 1 || cards[0].Card.GenerationStatus != flashcardv2.GenerationActive ||
		cards[0].SourceStatus != "active" || cards[0].Card.ID != quick.CardIDs[0] {
		t.Fatalf("document still missing in management: %+v, %v", cards, err)
	}
	if total, err := CountFlashcardV2Cards(ctx, query, flashcardv2.CardSearchOptions{Now: now + 2}); err != nil || total != 1 {
		t.Fatalf("document not counted: %d, %v", total, err)
	}
	if sourceRevision() != before {
		t.Fatal("viewing the document rewrote its source")
	}
	session, err = StartFlashcardV2Session(ctx, flashcardv2.StudyQueueRequest{OperationID: "resume", SessionID: "opened", Now: now + 3})
	if err != nil || len(session.SessionCards) != 1 || session.SessionCards[0].CardID != quick.CardIDs[0] {
		t.Fatalf("document not restored for review: %+v, %v", session.SessionCards, err)
	}
}

func TestFlashcardV2SessionSkipsDeletedSourceWithMissingBlock(t *testing.T) {
	box, _ := setupAnkiWorkspaceTest(t)
	if box == nil {
		return
	}
	ctx := context.Background()
	tree := treenode.NewTree(box.ID, "/"+ast.NewNodeID()+".sy", "/Cards", "Cards")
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
	create := func(id string) flashcardv2.QuickSourceResult {
		t.Helper()
		result, err := store.CreateQuickSources(ctx, flashcardv2.QuickSourceRequest{
			OperationID: "create-" + id, BlockIDs: []string{id}, CreatedAt: now})
		if err != nil {
			t.Fatal(err)
		}
		return result
	}
	kept, removed := create(tree.Root.ID), create(tree.Root.FirstChild.ID)
	lifecycle := flashcardv2.SourceLifecycleRequest{OperationID: "delete", SourceID: removed.SourceIDs[0],
		Action: flashcardv2.SourceActionDelete, ChangedAt: now + 1}
	if _, err = ManageFlashcardV2SourceLifecycle(ctx, lifecycle); err != nil {
		t.Fatal(err)
	}
	treenode.RemoveBlockTree(box.ID, tree.Root.FirstChild.ID)
	if err = validateFlashcardV2Card(ctx, store, removed.CardIDs[0]); err != nil {
		t.Errorf("validated a deleted source block: %v", err)
	}
	result, err := StartFlashcardV2Session(ctx, flashcardv2.StudyQueueRequest{OperationID: "start",
		SessionID: "session", CardIDs: []string{removed.CardIDs[0], kept.CardIDs[0]}, Now: now + 2})
	if err != nil || len(result.SessionCards) != 1 || result.SessionCards[0].CardID != kept.CardIDs[0] {
		t.Fatalf("expected only the active card: %+v, %v", result.SessionCards, err)
	}
	lifecycle.OperationID, lifecycle.Action, lifecycle.ChangedAt = "restore", flashcardv2.SourceActionRestore, now+3
	if _, err = ManageFlashcardV2SourceLifecycle(ctx, lifecycle); err == nil {
		t.Fatal("restored a source without validating its missing block")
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

func TestFlashcardV2AnkiMissingOptionalField(t *testing.T) {
	box, _ := setupAnkiWorkspaceTest(t)
	if box == nil {
		return
	}
	util.Langs = map[string]map[int]string{"en": {180: "missing", 313: "encrypted"}}
	ctx := context.Background()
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
	if _, err = store.CreateAnkiConnectDeck(ctx, "Words", now); err != nil {
		t.Fatal(err)
	}
	writer := &flashcardV2AnkiContentWriter{notebookID: box.ID, importedAt: now, packageTitle: "Words"}
	if _, err = store.UpsertAnkiConnectNote(ctx, flashcardv2.AnkiConnectNoteInput{
		DeckName: "Words", ModelName: "Basic", Fields: map[string]string{"Front": "tea", "Back": "茶"},
	}, nil, writer, now); err != nil {
		t.Fatal(err)
	}
	notes, err := store.AnkiConnectNotes(ctx)
	if err != nil || len(notes) != 1 {
		t.Fatalf("notes: %v, %v", notes, err)
	}
	note := notes[0].Content
	field := note.ExistingFieldIDs[1]
	if field == "" || note.ExistingContainerID == "" {
		t.Fatalf("missing blocks: %+v", note)
	}
	treenode.RemoveBlockTree(box.ID, field)
	options := flashcardv2.CardSearchOptions{Now: now + 1}
	cards, err := QueryFlashcardV2Cards(ctx, nil, options)
	if err != nil || len(cards) != 1 {
		t.Fatalf("query: %v, %v", cards, err)
	}
	if n, err := CountFlashcardV2Cards(ctx, nil, options); err != nil || n != 1 {
		t.Fatalf("count: %d, %v", n, err)
	}
	id := cards[0].Card.ID
	model, err := GetFlashcardV2RenderModel(ctx, id, false)
	if err != nil || len(model.References) != 2 {
		t.Fatalf("render references: %v, %v", model.References, err)
	}
	for _, ref := range model.References {
		if ref.EntityID == field {
			t.Fatalf("render still requests deleted field %s", field)
		}
	}
	if _, err = StartFlashcardV2Session(ctx, flashcardv2.StudyQueueRequest{OperationID: "start", SessionID: "session", Now: now + 2}); err != nil {
		t.Fatal(err)
	}
	queue, err := GetFlashcardV2SessionQueue(ctx, "session", flashcardv2.StudyDayOptions{Now: now + 3})
	if err != nil || len(queue) != 1 || queue[0].Card.ID != id {
		t.Fatalf("queue: %v, %v", queue, err)
	}
	if _, err = ReviewFlashcardV2Card(ctx, flashcardv2.ReviewRequest{OperationID: "rate", SessionID: "session", ReviewMode: "normal", CardID: id,
		StateRevisionID: queue[0].ReviewState.StateRevisionID, Rating: flashcardv2.ReviewEasy, ReviewedAt: now + 4}); err != nil {
		t.Fatal(err)
	}
	const encryptedBoxID = "20261211000000-enctest"
	tree := treenode.NewTree(encryptedBoxID, "/"+field+".sy", "/Private", "Private")
	treenode.UpsertBlockTree(tree)
	markRuntimeEncryptedBox(encryptedBoxID)
	defer forgetRuntimeEncryptedBox(encryptedBoxID)
	if _, err = GetFlashcardV2RenderModel(ctx, id, false); err == nil || err.Error() != "encrypted" {
		t.Fatalf("encrypted field: %v", err)
	}
	treenode.RemoveBlockTree(encryptedBoxID, field)
	treenode.RemoveBlockTree(box.ID, note.ExistingContainerID)
	if _, err = GetFlashcardV2RenderModel(ctx, id, false); err == nil || err.Error() != "missing" {
		t.Fatalf("missing container: %v", err)
	}
}
