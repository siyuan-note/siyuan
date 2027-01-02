// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"slices"
	"testing"
	"time"
)

func TestResolveConflictKeepsProjectionOpenOnRequestCancellation(t *testing.T) {
	ctx := t.Context()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	setupQueryFixtures(t, ctx, store, 1786431600000)
	const id = "set-cancel"
	for i, operation := range []string{"left", "right"} {
		revision, err := NewOperationEntityRevision(operation, EntityReviewSet, id, nil, int64(i+1), false,
			ReviewSet{ID: id, Name: operation, DefaultReviewMode: "normal"})
		if err != nil {
			t.Fatal(err)
		}
		if _, err = store.Apply(ctx, operation, []Change{{Kind: RecordEntityRevision, Revision: &revision}}); err != nil {
			t.Fatal(err)
		}
	}
	request := ConflictResolutionRequest{OperationID: "resolve", EntityType: EntityReviewSet, EntityID: id,
		SelectedRevision: OperationRevisionID("left", EntityReviewSet, id), ResolvedAt: 3}
	projection := store.Projection()
	// 在预检结束、日志写入期间取消请求，模拟前端超时，此时其他请求仍持有原投影。
	save, cancel := context.WithCancel(ctx)
	defer cancel()
	store.journal.now = func() time.Time {
		cancel()
		return time.Now()
	}
	merged, err := store.ResolveEntityConflict(save, request)
	if _, queryErr := projection.SourceValidationBlocks(ctx, []string{"source-query-2"}); queryErr != nil {
		t.Fatalf("source validation failed after cancellation: %v (merge error: %v)", queryErr, err)
	}
	if err != nil || save.Err() == nil {
		t.Fatalf("merge did not finish after cancellation: %v", err)
	}
	if conflicts, err := projection.ListEntityConflicts(ctx, 1, id); err != nil || len(conflicts) != 0 {
		t.Fatalf("conflict still listed: %v, %v", conflicts, err)
	}
	if _, err = store.ResolveEntityConflict(save, request); !errors.Is(err, context.Canceled) {
		t.Fatalf("canceled retry returned %v", err)
	}
	if retry, err := store.ResolveEntityConflict(ctx, request); err != nil || retry.RevisionID != merged.RevisionID {
		t.Fatalf("retry did not return the persisted merge: %v, %v", retry, err)
	}
}

func TestResolveCardSourceReferenceConflictPreservesIdenticalBranches(t *testing.T) {
	for _, tc := range []struct {
		name              string
		changesBranch     bool
		deletesBranch     bool
		changesDescendant bool
	}{
		{name: "identical branches and current descendant"},
		{name: "changed branch", changesBranch: true},
		{name: "deleted branch", deletesBranch: true},
		{name: "changed current descendant", changesDescendant: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx := t.Context()
			store := newGenerationTestStore(t, ctx)
			defer store.Close()
			const now = int64(1786431600000)
			setupQueryFixtures(t, ctx, store, now)
			const refID, sourceID, cardID = "ref-query-2", "source-query-2", "card-query-4"
			projection := store.Projection()
			base, found, err := projection.CurrentEntity(ctx, EntityCardSourceRef, refID)
			if err != nil || !found {
				t.Fatalf("reference revision missing: %v", err)
			}
			state, found, err := projection.CurrentEntity(ctx, EntityReviewState, cardID)
			if err != nil || !found {
				t.Fatalf("review state missing: %v", err)
			}
			var ref CardSourceRef
			if err = decodeStrictJSON(base.Payload, &ref); err != nil {
				t.Fatal(err)
			}
			apply := func(operationID, parent string, at int64, deleted bool, ref CardSourceRef) string {
				t.Helper()
				payload := mustRawJSON(t, ref)
				if deleted {
					payload = json.RawMessage(`{}`)
				}
				revision, err := NewOperationEntityRevision(operationID, EntityCardSourceRef, refID, []string{parent}, at, deleted, payload)
				if err != nil {
					t.Fatal(err)
				}
				if _, err = store.Apply(ctx, operationID, []Change{{Kind: RecordEntityRevision, Revision: &revision}}); err != nil {
					t.Fatal(err)
				}
				return revision.RevisionID
			}
			first := apply("first-reference", base.RevisionID, now+1, false, ref)
			other := ref
			if tc.changesBranch {
				other.EntityID = "other-block"
			}
			second := apply("second-reference", base.RevisionID, now+2, tc.deletesBranch, other)
			third := apply("third-reference", base.RevisionID, now+3, false, ref)
			current := third
			if !tc.deletesBranch {
				latest := ref
				if tc.changesDescendant {
					latest.EntityID = "newer-block"
				}
				current = apply("descendant-reference", third, now+4, false, latest)
			}
			if err = projection.ReplaceBlockMetadataAndSourceAvailability(ctx, nil, map[string]bool{sourceID: false}); err != nil {
				t.Fatal(err)
			}
			missing := errors.New("source block does not exist")
			request := ConflictResolutionRequest{OperationID: "merge-reference", EntityType: EntityCardSourceRef,
				EntityID: refID, SelectedRevision: first, ResolvedAt: now + 5,
				ValidateSelected: func(_ EntityRevision, preservesSourceRef bool) error {
					if !preservesSourceRef {
						return missing
					}
					return nil
				},
			}
			merged, err := store.ResolveEntityConflict(ctx, request)
			if tc.changesBranch || tc.deletesBranch || tc.changesDescendant {
				if !errors.Is(err, missing) {
					t.Fatalf("changed reference bypassed availability checks: %v", err)
				}
				conflicted, err := projection.entityHasUnresolvedConflict(ctx, EntityCardSourceRef, refID)
				if err != nil || !conflicted {
					t.Fatalf("rejected conflict was cleared: conflicted=%v err=%v", conflicted, err)
				}
				return
			}
			wantParents := []string{first, second, third, current}
			slices.Sort(wantParents)
			if err != nil || !slices.Equal(merged.ParentRevisionIDs, wantParents) || !bytes.Equal(merged.Payload, base.Payload) {
				t.Fatalf("identical references did not merge with all parents: merged=%+v err=%v", merged, err)
			}
			retried, err := store.ResolveEntityConflict(ctx, request)
			if err != nil || retried.RevisionID != merged.RevisionID {
				t.Fatalf("retry produced a different merge: %v", err)
			}
			query := predicateQuery("cardID", QueryEqual, json.RawMessage(`"card-query-4"`))
			results, err := projection.SearchCards(ctx, &query, CardSearchOptions{Now: now + 5, IncludeInactive: true})
			if err != nil || len(results) != 1 || results[0].SourceAvailable || results[0].Card.GenerationStatus != GenerationOrphaned {
				t.Fatalf("source availability changed: results=%+v err=%v", results, err)
			}
			after, found, err := projection.CurrentEntity(ctx, EntityReviewState, cardID)
			if err != nil || !found || state.RevisionID != after.RevisionID {
				t.Fatalf("review state changed during reference merge: before=%s after=%s err=%v", state.RevisionID, after.RevisionID, err)
			}
			batch, found, err := store.findAppliedOperation(ctx, request.OperationID)
			if err != nil || !found || len(batch.Changes) != 1 || batch.Changes[0].Kind != RecordEntityRevision {
				t.Fatalf("merge wrote more than one reference revision: changes=%+v err=%v", batch.Changes, err)
			}
		})
	}
}

func TestResolveReferenceValidatesOnlyAffectedSource(t *testing.T) {
	ctx := t.Context()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	setupQueryFixtures(t, ctx, store, 1786431600000)
	// 模拟同步时引用先于卡源到达。无关引用未补齐时仍能保存当前选择。
	var chosen string
	for i, source := range []string{"pending-source", "source-query-2"} {
		ref := CardSourceRef{ID: "extra-ref", SourceID: source, EntityType: "block", EntityID: "block", Role: "content"}
		revision, err := NewOperationEntityRevision(source, EntityCardSourceRef, ref.ID, nil, int64(i+1), false, ref)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = store.Apply(ctx, source, []Change{{Kind: RecordEntityRevision, Revision: &revision}}); err != nil {
			t.Fatal(err)
		}
		chosen = revision.RevisionID
	}
	request := ConflictResolutionRequest{OperationID: "resolve-ref", EntityType: EntityCardSourceRef, EntityID: "extra-ref",
		SelectedRevision: OperationRevisionID("pending-source", EntityCardSourceRef, "extra-ref"), ResolvedAt: 3}
	if _, err := store.ResolveEntityConflict(ctx, request); err == nil {
		t.Fatal("accepted a reference to a missing source")
	}
	unrelated := CardSourceRef{ID: "unrelated", SourceID: "missing", EntityType: "block", EntityID: "another-block", Role: "content"}
	other, err := NewOperationEntityRevision("other", EntityCardSourceRef, unrelated.ID, nil, 4, false, unrelated)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = store.Apply(ctx, "other", []Change{{Kind: RecordEntityRevision, Revision: &other}}); err != nil {
		t.Fatal(err)
	}
	request.SelectedRevision = chosen
	if _, err = store.ResolveEntityConflict(ctx, request); err != nil {
		t.Fatal(err)
	}
}

func TestEntityConflictCanBeListedAndResolvedBySelectedBranch(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	sourceID := "conflict-resolution-source"
	applyGenerationEntities(t, ctx, store, "conflict-resolution-setup", 100,
		testGenerationSchema("conflict-resolution-schema", []string{"conflict-resolution-template"}),
		testGenerationTemplate("conflict-resolution-template", "conflict-resolution-schema", GenerationStatic,
			"forward", true),
		testGenerationSource(sourceID, "conflict-resolution-schema", "qa", json.RawMessage(`{}`)))
	root, found, err := store.Projection().CurrentEntity(ctx, EntityCardSource, sourceID)
	if err != nil || !found {
		t.Fatalf("source root was not found: found=%v err=%v", found, err)
	}
	var source CardSource
	if err = decodeStrictJSON(root.Payload, &source); err != nil {
		t.Fatal(err)
	}
	source.Priority = "exam"
	first, err := NewOperationEntityRevision("conflict-resolution-first", EntityCardSource, sourceID,
		[]string{root.RevisionID}, 200, false, source)
	if err != nil {
		t.Fatal(err)
	}
	source.Priority = "learning"
	second, err := NewOperationEntityRevision("conflict-resolution-second", EntityCardSource, sourceID,
		[]string{root.RevisionID}, 201, false, source)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = store.Apply(ctx, "conflict-resolution-first",
		[]Change{{Kind: RecordEntityRevision, Revision: &first}}); err != nil {
		t.Fatal(err)
	}
	if _, err = store.Apply(ctx, "conflict-resolution-second",
		[]Change{{Kind: RecordEntityRevision, Revision: &second}}); err != nil {
		t.Fatal(err)
	}
	groups, err := store.Projection().ListEntityConflicts(ctx, 10, "")
	if err != nil || len(groups) != 1 || len(groups[0].Revisions) != 2 {
		t.Fatalf("unexpected conflict groups: groups=%+v err=%v", groups, err)
	}
	if groups, err = store.Projection().ListEntityConflicts(ctx, 1, sourceID); err != nil || len(groups) != 0 {
		t.Fatalf("review set filter returned a card source: groups=%+v err=%v", groups, err)
	}
	request := ConflictResolutionRequest{OperationID: "conflict-resolution-merge", EntityType: EntityCardSource,
		EntityID: sourceID, SelectedRevision: first.RevisionID, ResolvedAt: 300}
	merged, err := store.ResolveEntityConflict(ctx, request)
	if err != nil {
		t.Fatal(err)
	}
	if retried, retryErr := store.ResolveEntityConflict(ctx, request); retryErr != nil ||
		retried.RevisionID != merged.RevisionID {
		t.Fatalf("conflict resolution retry failed: revision=%+v err=%v", retried, retryErr)
	}
	changedSelection := request
	changedSelection.SelectedRevision = second.RevisionID
	if _, retryErr := store.ResolveEntityConflict(ctx, changedSelection); !errors.Is(retryErr, ErrOperationConflict) {
		t.Fatalf("conflict resolution retry accepted another branch: %v", retryErr)
	}
	current, found, err := store.Projection().CurrentEntity(ctx, EntityCardSource, sourceID)
	if err != nil || !found || current.RevisionID != merged.RevisionID {
		t.Fatalf("merged source was not selected: current=%+v found=%v err=%v", current, found, err)
	}
	if err = decodeStrictJSON(current.Payload, &source); err != nil || source.Priority != "exam" {
		t.Fatalf("selected branch payload was not preserved: source=%+v err=%v", source, err)
	}
	if conflicts, countErr := store.Projection().ConflictCount(ctx); countErr != nil || conflicts != 0 {
		t.Fatalf("resolved conflict remained open: count=%d err=%v", conflicts, countErr)
	}
}

func TestResolveConflictAfterSourceBranchAdvances(t *testing.T) {
	for _, choice := range []string{"current", "other"} {
		t.Run(choice, func(t *testing.T) {
			ctx := t.Context()
			store := newGenerationTestStore(t, ctx)
			defer store.Close()
			const sourceID = "advanced-source"
			source := testGenerationSource(sourceID, "schema", "qa", json.RawMessage(`{}`))
			applyGenerationEntities(t, ctx, store, "setup", 100, testGenerationSchema("schema", []string{"template"}),
				testGenerationTemplate("template", "schema", GenerationStatic, "forward", true), source)
			root, found, err := store.Projection().CurrentEntity(ctx, EntityCardSource, sourceID)
			if err != nil || !found {
				t.Fatalf("missing source: %v", err)
			}
			apply := func(op, parent, priority string, at int64) string {
				t.Helper()
				source.Priority = priority
				rev, err := NewOperationEntityRevision(op, EntityCardSource, sourceID, []string{parent}, at, false, source)
				if err != nil {
					t.Fatal(err)
				}
				if _, err = store.Apply(ctx, op, []Change{{Kind: RecordEntityRevision, Revision: &rev}}); err != nil {
					t.Fatal(err)
				}
				return rev.RevisionID
			}
			other := apply("other", root.RevisionID, "exam", 200)
			previous := apply("previous", root.RevisionID, "exam", 201)
			current := apply("current", previous, "learning", 202)
			groups, err := store.Projection().ListEntityConflicts(ctx, 10, "")
			if err != nil || len(groups) != 1 || groups[0].SelectedRevisionID != current || len(groups[0].Revisions) != 2 {
				t.Fatalf("expected the current branch and its alternative: %+v, %v", groups, err)
			}
			request := ConflictResolutionRequest{OperationID: "merge", EntityType: EntityCardSource,
				EntityID: sourceID, SelectedRevision: previous, ResolvedAt: 300}
			if _, err = store.ResolveEntityConflict(ctx, request); err == nil {
				t.Fatal("accepted an obsolete selection after the source advanced")
			}
			request.SelectedRevision = OperationRevisionID(choice, EntityCardSource, sourceID)
			merged, err := store.ResolveEntityConflict(ctx, request)
			if err != nil || !slices.Contains(merged.ParentRevisionIDs, current) || !slices.Contains(merged.ParentRevisionIDs, other) {
				t.Fatalf("merge missed a branch: %+v, %v", merged, err)
			}
			if err = store.RebuildProjection(ctx); err != nil {
				t.Fatal(err)
			}
			if groups, err = store.Projection().ListEntityConflicts(ctx, 10, ""); err != nil || len(groups) != 0 {
				t.Fatalf("conflict returned after replay: %+v, %v", groups, err)
			}
			retry, err := store.ResolveEntityConflict(ctx, request)
			if err != nil || retry.RevisionID != merged.RevisionID {
				t.Fatalf("retry after replay did not return the same merge: %+v, %v", retry, err)
			}
		})
	}
}

func TestListEntityConflictsPrioritizesReviewSetsBeforeLimit(t *testing.T) {
	ctx := t.Context()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	projection := store.Projection()
	for _, fixture := range []struct {
		entityType EntityType
		entityID   string
		payload    any
		detectedAt int64
	}{
		{EntityTag, "tag-newer", Tag{ID: "tag-newer", Name: "tag-newer", NormalizedName: "tag-newer"}, 20},
		{EntityTag, "tag-older", Tag{ID: "tag-older", Name: "tag-older", NormalizedName: "tag-older"}, 10},
		{EntityReviewSet, "set-newer", ReviewSet{ID: "set-newer", Name: "Newer", DefaultReviewMode: "normal"}, 40},
		{EntityReviewSet, "set-older", ReviewSet{ID: "set-older", Name: "Older", DefaultReviewMode: "normal"}, 30},
	} {
		for index, branch := range []string{"-first", "-second"} {
			operationID := fixture.entityID + branch
			revision, err := NewOperationEntityRevision(operationID, fixture.entityType, fixture.entityID,
				nil, int64(index+1), false, fixture.payload)
			if err != nil {
				t.Fatal(err)
			}
			if _, err = store.Apply(ctx, operationID, []Change{{Kind: RecordEntityRevision, Revision: &revision}}); err != nil {
				t.Fatal(err)
			}
		}
		if _, err := projection.db.ExecContext(ctx, `UPDATE entity_conflicts SET detected_at = ?
			WHERE entity_type = ? AND entity_id = ?`, fixture.detectedAt, fixture.entityType, fixture.entityID); err != nil {
			t.Fatal(err)
		}
	}
	for _, tc := range []struct {
		name, reviewSetID string
		limit             int
		want              []string
	}{
		{name: "review sets survive truncation", limit: 1, want: []string{"set-older"}},
		{name: "each group keeps discovery order", limit: 4, want: []string{"set-older", "set-newer", "tag-older", "tag-newer"}},
		{name: "single deck filter", reviewSetID: "set-newer", limit: 1, want: []string{"set-newer"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			groups, err := projection.ListEntityConflicts(ctx, tc.limit, tc.reviewSetID)
			if err != nil {
				t.Fatal(err)
			}
			var got []string
			for _, group := range groups {
				got = append(got, group.EntityID)
			}
			if !slices.Equal(got, tc.want) {
				t.Fatalf("conflict groups: got %v, want %v", got, tc.want)
			}
		})
	}
}

func TestReviewStateConflictResolutionRewritesStateRevisionID(t *testing.T) {
	ctx := context.Background()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	const (
		schemaID   = "conflict-review-state-schema"
		templateID = "conflict-review-state-template"
		sourceID   = "conflict-review-state-source"
	)
	preset := testSchedulerPreset("conflict-review-state-preset", false, false)
	source := testGenerationSource(sourceID, schemaID, "qa", json.RawMessage(`{}`))
	source.DefaultPresetID = preset.ID
	applyGenerationEntities(t, ctx, store, "conflict-review-state-setup", 100,
		testGenerationSchema(schemaID, []string{templateID}),
		testGenerationTemplate(templateID, schemaID, GenerationStatic, "forward", true), source, preset)
	if _, err := store.ReconcileSourceCards(ctx, "conflict-review-state-reconcile", sourceID, 101); err != nil {
		t.Fatal(err)
	}
	cardID := GeneratedCardID(sourceID, templateID, "forward")
	root, found, err := store.Projection().CurrentEntity(ctx, EntityReviewState, cardID)
	if err != nil || !found {
		t.Fatalf("review state root was not found: found=%v err=%v", found, err)
	}
	var state ReviewState
	if err = decodeStrictJSON(root.Payload, &state); err != nil {
		t.Fatal(err)
	}
	state.Due = 200
	state.StateRevisionID = OperationRevisionID("conflict-review-state-first", EntityReviewState, cardID)
	first, err := NewOperationEntityRevision("conflict-review-state-first", EntityReviewState, cardID,
		[]string{root.RevisionID}, 200, false, state)
	if err != nil {
		t.Fatal(err)
	}
	state.Due = 201
	state.StateRevisionID = OperationRevisionID("conflict-review-state-second", EntityReviewState, cardID)
	second, err := NewOperationEntityRevision("conflict-review-state-second", EntityReviewState, cardID,
		[]string{root.RevisionID}, 201, false, state)
	if err != nil {
		t.Fatal(err)
	}
	for _, branch := range []struct {
		operationID string
		revision    EntityRevision
	}{
		{operationID: "conflict-review-state-first", revision: first},
		{operationID: "conflict-review-state-second", revision: second},
	} {
		if _, err = store.Apply(ctx, branch.operationID,
			[]Change{{Kind: RecordEntityRevision, Revision: &branch.revision}}); err != nil {
			t.Fatal(err)
		}
	}
	request := ConflictResolutionRequest{OperationID: "conflict-review-state-merge", EntityType: EntityReviewState,
		EntityID: cardID, SelectedRevision: first.RevisionID, ResolvedAt: 300}
	merged, err := store.ResolveEntityConflict(ctx, request)
	if err != nil {
		t.Fatal(err)
	}
	var mergedState ReviewState
	if err = decodeStrictJSON(merged.Payload, &mergedState); err != nil {
		t.Fatal(err)
	}
	if mergedState.Due != 200 || mergedState.StateRevisionID != merged.RevisionID {
		t.Fatalf("merged review state did not preserve the branch with its new revision identity: %+v", mergedState)
	}
	retry, err := store.ResolveEntityConflict(ctx, request)
	if err != nil || retry.RevisionID != merged.RevisionID {
		t.Fatalf("review state conflict resolution retry failed: revision=%+v err=%v", retry, err)
	}
	changedSelection := request
	changedSelection.SelectedRevision = second.RevisionID
	if _, err = store.ResolveEntityConflict(ctx, changedSelection); !errors.Is(err, ErrOperationConflict) {
		t.Fatalf("review state conflict retry accepted another branch: %v", err)
	}
}

func TestSourceConflictClearsWhenMissingParentArrives(t *testing.T) {
	for _, tc := range []struct {
		name   string
		rootAt int64
	}{
		{"current tip", 100},
		{"older tip timestamp", 400},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx := t.Context()
			store := newGenerationTestStore(t, ctx)
			defer store.Close()
			const id = "one-device"
			source := testGenerationSource(id, "schema", "qa", json.RawMessage(`{}`))
			apply := func(op, parent, priority string, at int64) {
				t.Helper()
				var parents []string
				if parent != "" {
					parents = []string{OperationRevisionID(parent, EntityCardSource, id)}
				}
				source.Priority = priority
				rev, err := NewOperationEntityRevision(op, EntityCardSource, id, parents, at, false, source)
				if err != nil {
					t.Fatal(err)
				}
				if _, err = store.Apply(ctx, op, []Change{{Kind: RecordEntityRevision, Revision: &rev}}); err != nil {
					t.Fatal(err)
				}
			}
			apply("root", "", "exam", tc.rootAt)
			apply("tip", "middle", "learning", 300)
			if n, err := store.Projection().ConflictCount(ctx); err != nil || n != 2 {
				t.Fatalf("missing parent must keep the conflict pending: %d, %v", n, err)
			}
			apply("middle", "root", "exam", 200)
			check := func() {
				t.Helper()
				if n, err := store.Projection().ConflictCount(ctx); err != nil || n != 0 {
					t.Fatalf("linear source history reported a conflict: %d, %v", n, err)
				}
				current, found, err := store.Projection().CurrentEntity(ctx, EntityCardSource, id)
				if err != nil || !found || current.RevisionID != OperationRevisionID("tip", EntityCardSource, id) {
					t.Fatalf("expected the tip regardless of timestamps: %s, %v", current.RevisionID, err)
				}
				var priority string
				if err = store.Projection().db.QueryRow("SELECT priority FROM card_sources WHERE id = ?", id).Scan(&priority); err != nil || priority != "learning" {
					t.Fatalf("wrong projected source priority: %s, %v", priority, err)
				}
			}
			check()
			if err := store.RebuildProjection(ctx); err != nil {
				t.Fatal(err)
			}
			check()
		})
	}
}

func TestOpenProjectionRepairsOnlyConvergedConflicts(t *testing.T) {
	ctx := t.Context()
	store := newGenerationTestStore(t, ctx)
	defer store.Close()
	apply := func(id, op string, parents ...string) EntityRevision {
		t.Helper()
		rev, err := NewOperationEntityRevision(op, EntityReviewSet, id, parents, 100, false,
			ReviewSet{ID: id, Name: id, DefaultReviewMode: "normal"})
		if err != nil {
			t.Fatal(err)
		}
		if _, err = store.Apply(ctx, op, []Change{{Kind: RecordEntityRevision, Revision: &rev}}); err != nil {
			t.Fatal(err)
		}
		return rev
	}
	root := apply("linear", "root")
	middle := apply("linear", "middle", root.RevisionID)
	tip := apply("linear", "tip", middle.RevisionID)
	base := apply("fork", "base")
	left := apply("fork", "left", base.RevisionID)
	right := apply("fork", "right", base.RevisionID)
	// 推进当前分支，使真正的冲突也包含已有后继的修订，触发打开投影时的复查。
	if left.RevisionID < right.RevisionID {
		left, right = right, left
	}
	left = apply("fork", "advanced", left.RevisionID)
	// 模拟旧投影中已补齐父链但仍保留冲突标记和过时选中版本的情况。
	tx, err := store.Projection().db.BeginTx(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	if err = upsertCurrentRevision(ctx, tx, &root); err != nil {
		t.Fatal(err)
	}
	if err = recordEntityConflicts(ctx, tx, &root, root.RevisionID, []string{root.RevisionID, tip.RevisionID}); err != nil {
		t.Fatal(err)
	}
	if err = tx.Commit(); err != nil {
		t.Fatal(err)
	}
	path := store.projectionPath
	if err = store.Close(); err != nil {
		t.Fatal(err)
	}
	for _, stage := range []string{"repair", "reopen"} {
		t.Run(stage, func(t *testing.T) {
			projection, openErr := OpenProjection(path)
			if openErr != nil {
				t.Fatal(openErr)
			}
			defer projection.Close()
			current, found, err := projection.CurrentEntity(ctx, EntityReviewSet, root.EntityID)
			if err != nil || !found || current.RevisionID != tip.RevisionID {
				t.Fatalf("stale current revision after reopening: %s, %v", current.RevisionID, err)
			}
			groups, err := projection.ListEntityConflicts(ctx, 10, "")
			if err != nil || len(groups) != 1 || groups[0].EntityID != base.EntityID || len(groups[0].Revisions) != 2 {
				t.Fatalf("only the real fork should remain: %+v, %v", groups, err)
			}
			for _, rev := range groups[0].Revisions {
				if rev.RevisionID != left.RevisionID && rev.RevisionID != right.RevisionID {
					t.Fatalf("unexpected branch %s", rev.RevisionID)
				}
			}
		})
	}
}
