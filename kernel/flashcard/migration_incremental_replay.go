// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"bytes"
	"errors"
	"fmt"
	"slices"
	"strings"
)

type legacyIncrementalReplayKey struct {
	operationID string
	digest      string
}

type legacyIncrementalReplay struct {
	prepared      MigrationPreparedPayload
	event         Event
	operationID   string
	originalTimes map[int64]bool
}

type legacyIncrementalRevisionKey struct {
	id          string
	cardPayload string
}

type legacyIncrementalCardAliases struct {
	defaultID string
	writers   map[string]string
	devices   map[string]string
}

// 旧增量批次只用迁移 ID 和前一次激活区分身份，设备各自续接时可能写入内容不同的同名批次。
// 重放保留原始日志，合并内容相同的修订父边，并让内容不同的卡片修订继续参与冲突处理。
func replayCollidingLegacyIncrements(batches []OperationBatch) error {
	byOperation := map[string][]int{}
	for index, batch := range batches {
		if strings.HasPrefix(batch.OperationID, "legacy-migration:") &&
			strings.Contains(batch.OperationID, ":incremental:") && strings.HasSuffix(batch.OperationID, ":prepare") {
			byOperation[batch.OperationID] = append(byOperation[batch.OperationID], index)
		}
	}
	groups := map[int]legacyIncrementalReplayKey{}
	variants := map[legacyIncrementalReplayKey]*legacyIncrementalReplay{}
	revisions := map[legacyIncrementalRevisionKey]EntityRevision{}
	cardAliases := map[string]*legacyIncrementalCardAliases{}
	for operationID, indexes := range byOperation {
		if !slices.ContainsFunc(indexes, func(index int) bool {
			return batches[indexes[0]].OperationDigest != batches[index].OperationDigest
		}) {
			continue
		}
		for _, index := range indexes {
			batch := batches[index]
			last := batch.Changes[len(batch.Changes)-1].Event
			var prepared MigrationPreparedPayload
			if last == nil || last.EventType != EventMigrationPrepared {
				return ErrOperationConflict
			}
			if err := decodeStrictJSON(last.Payload, &prepared); err != nil {
				return err
			}
			base, variant, ok := legacyIncrementalPreparationIDs(operationID, prepared.MigrationID)
			if !ok || variant != "" || !isIncrementalLegacyPreparation(operationID, prepared.MigrationID, last) ||
				prepared.LegacyFormat != legacyFormatVersion || prepared.MigrationAlgorithm != "legacy-quick-v1" {
				return ErrOperationConflict
			}
			records := batch.Changes[:len(batch.Changes)-1]
			if err := validateLegacyReplayPreparation(records, &prepared, true); err != nil {
				return err
			}
			key := legacyIncrementalReplayKey{operationID, prepared.RecordDigest}
			replay := variants[key]
			if replay == nil {
				variant = DeterministicID("legacy-migration-replay-variant", prepared.RecordDigest)
				replay = &legacyIncrementalReplay{
					prepared: prepared, event: *last, originalTimes: map[int64]bool{},
					operationID: "legacy-migration:" + prepared.MigrationID + ":incremental:" + base + ":" + variant + ":prepare",
				}
				variants[key] = replay
			}
			if !sameLegacyFingerprints(replay.prepared.InputFiles, prepared.InputFiles) {
				return ErrOperationConflict
			}
			replay.originalTimes[last.OccurredAt] = true
			replay.event.OccurredAt = max(replay.event.OccurredAt, last.OccurredAt)
			groups[index] = key
			for _, record := range records {
				revision := record.Revision
				if revision == nil {
					if record.Event == nil || record.Event.EventType != EventReview {
						return ErrOperationConflict
					}
					continue
				}
				if revision.Deleted || len(revision.ParentRevisionIDs) > 1 ||
					revision.RevisionID != OperationRevisionID(operationID, revision.EntityType, revision.EntityID) {
					return ErrOperationConflict
				}
				revisionKey := legacyReplayRevisionKey(revision)
				if existing, ok := revisions[revisionKey]; ok {
					if existing.EntityType != revision.EntityType || existing.EntityID != revision.EntityID ||
						existing.UpdatedAt != revision.UpdatedAt || !bytes.Equal(existing.Payload, revision.Payload) {
						return ErrProjectionConflict
					}
				} else {
					merged := *revision
					merged.ParentRevisionIDs = nil
					if revisionKey.cardPayload != "" {
						merged.RevisionID = DeterministicID("legacy-migration-card-variant", revisionKey.id, revisionKey.cardPayload)
					}
					revisions[revisionKey] = merged
				}
				if revisionKey.cardPayload != "" {
					aliases := cardAliases[revision.RevisionID]
					if aliases == nil {
						aliases = &legacyIncrementalCardAliases{writers: map[string]string{}, devices: map[string]string{}}
						cardAliases[revision.RevisionID] = aliases
					}
					id := revisions[revisionKey].RevisionID
					aliases.writers[batch.WriterID] = id
					if previous, ok := aliases.devices[batch.DeviceID]; !ok || previous == id {
						aliases.devices[batch.DeviceID] = id
					} else {
						aliases.devices[batch.DeviceID] = ""
					}
					if aliases.defaultID == "" || id < aliases.defaultID {
						aliases.defaultID = id
					}
				}
			}
		}
	}
	if len(groups) == 0 {
		return nil
	}
	for index := range groups {
		batch := batches[index]
		for _, change := range batch.Changes[:len(batch.Changes)-1] {
			if revision := change.Revision; revision != nil {
				key := legacyReplayRevisionKey(revision)
				merged := revisions[key]
				for _, parent := range revision.ParentRevisionIDs {
					merged.ParentRevisionIDs = append(merged.ParentRevisionIDs, legacyReplayCardParent(batch, parent, cardAliases))
				}
				revisions[key] = merged
			}
		}
	}
	for key, revision := range revisions {
		slices.Sort(revision.ParentRevisionIDs)
		revision.ParentRevisionIDs = slices.Compact(revision.ParentRevisionIDs)
		revisions[key] = revision
	}
	for index := range batches {
		batch := &batches[index]
		key, repair := groups[index]
		var rewritten []Change
		if repair {
			rewritten = slices.Clone(batch.Changes)
		}
		for i, change := range batch.Changes {
			if revision := change.Revision; revision != nil {
				if repair {
					merged := revisions[legacyReplayRevisionKey(revision)]
					rewritten[i].Revision = &merged
				} else if slices.ContainsFunc(revision.ParentRevisionIDs, func(id string) bool { return cardAliases[id] != nil }) {
					if rewritten == nil {
						rewritten = slices.Clone(batch.Changes)
					}
					child := *revision
					child.ParentRevisionIDs = slices.Clone(child.ParentRevisionIDs)
					for p, parent := range child.ParentRevisionIDs {
						child.ParentRevisionIDs[p] = legacyReplayCardParent(*batch, parent, cardAliases)
					}
					rewritten[i].Revision = &child
				}
			}
		}
		if repair {
			replay := variants[key]
			if err := replay.updatePreparation(rewritten); err != nil {
				return err
			}
			batch.OperationID = replay.operationID
		} else if rewritten != nil {
			if err := updateDescendantIncrementalPreparation(batch, rewritten, variants); err != nil {
				return err
			}
		}
		if rewritten != nil {
			if err := setLegacyReplayChanges(batch, rewritten); err != nil {
				return err
			}
		}
	}
	for index := range batches {
		if err := replayIncrementalActivation(&batches[index], variants); err != nil {
			return err
		}
	}
	return nil
}

func (replay *legacyIncrementalReplay) updatePreparation(changes []Change) error {
	var err error
	replay.prepared.RecordDigest, err = legacyReplayRecordDigest(changes[:len(changes)-1])
	if err != nil {
		return err
	}
	replay.event.EventID = DeterministicID("migration-prepared-event", replay.operationID)
	replay.event.Payload, err = CanonicalJSON(replay.prepared)
	event := replay.event
	changes[len(changes)-1].Event = &event
	return err
}

// 后续增量可能引用已恢复的卡片父修订。它的批次身份仍然有效，准备和激活摘要应与重放记录一致。
func updateDescendantIncrementalPreparation(batch *OperationBatch, changes []Change,
	variants map[legacyIncrementalReplayKey]*legacyIncrementalReplay) error {
	event := batch.Changes[len(batch.Changes)-1].Event
	if event == nil || !isIncrementalLegacyPreparation(batch.OperationID, event.EntityID, event) {
		return nil
	}
	var payload MigrationPreparedPayload
	if err := decodeStrictJSON(event.Payload, &payload); err != nil {
		return err
	}
	if err := validateLegacyReplayPreparation(batch.Changes[:len(batch.Changes)-1], &payload, false); err != nil {
		return err
	}
	key := legacyIncrementalReplayKey{batch.OperationID, payload.RecordDigest}
	replay := &legacyIncrementalReplay{prepared: payload, event: *event, operationID: batch.OperationID,
		originalTimes: map[int64]bool{event.OccurredAt: true}}
	if err := replay.updatePreparation(changes); err != nil {
		return err
	}
	variants[key] = replay
	return nil
}

func legacyReplayRevisionKey(revision *EntityRevision) legacyIncrementalRevisionKey {
	if revision.EntityType == EntityCard {
		return legacyIncrementalRevisionKey{revision.RevisionID, checksumBytes(revision.Payload)}
	}
	return legacyIncrementalRevisionKey{id: revision.RevisionID}
}

func legacyReplayCardParent(batch OperationBatch, original string, mappings map[string]*legacyIncrementalCardAliases) string {
	aliases := mappings[original]
	if aliases == nil {
		return original
	}
	if id := aliases.writers[batch.WriterID]; id != "" {
		return id
	}
	if id := aliases.devices[batch.DeviceID]; id != "" {
		return id
	}
	return aliases.defaultID
}

func replayIncrementalActivation(batch *OperationBatch, variants map[legacyIncrementalReplayKey]*legacyIncrementalReplay) error {
	operation, ok := strings.CutSuffix(batch.OperationID, ":activate")
	if !ok || !strings.Contains(operation, ":incremental:") || len(batch.Changes) != 1 {
		return nil
	}
	event := batch.Changes[0].Event
	if event == nil || event.EventType != EventMigrationActivated {
		return nil
	}
	var payload MigrationActivatedPayload
	if err := decodeStrictJSON(event.Payload, &payload); err != nil {
		return err
	}
	replay := variants[legacyIncrementalReplayKey{operation + ":prepare", payload.RecordDigest}]
	if replay == nil {
		return nil
	}
	expectedID := DeterministicID("migration-activated-event", payload.MigrationID, payload.RecordDigest)
	_, variant, _ := legacyIncrementalPreparationIDs(operation+":prepare", payload.MigrationID)
	if variant != "" || replay.prepared.EntityCount+replay.prepared.ReviewEventCount == 0 {
		expectedID = DeterministicID("migration-activated-event", payload.MigrationID, payload.RecordDigest, payload.PreparedEventID)
	}
	if event.EntityID != payload.MigrationID || payload.MigrationID != replay.prepared.MigrationID ||
		event.EventID != expectedID ||
		payload.PreparedEventID != DeterministicID("migration-prepared-event", operation+":prepare") ||
		!replay.originalTimes[event.OccurredAt] || !sameLegacyFingerprints(payload.InputFiles, replay.prepared.InputFiles) {
		return errors.New("legacy incremental migration activation does not match its preparation")
	}
	activation := *event
	activation.OccurredAt = replay.event.OccurredAt
	payload.PreparedEventID = replay.event.EventID
	payload.RecordDigest = replay.prepared.RecordDigest
	var err error
	if activation.Payload, err = CanonicalJSON(payload); err != nil {
		return fmt.Errorf("encode legacy incremental migration activation: %w", err)
	}
	batch.OperationID = strings.TrimSuffix(replay.operationID, ":prepare") + ":activate"
	change := batch.Changes[0]
	change.Event = &activation
	return setLegacyReplayChanges(batch, []Change{change})
}
