// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/google/uuid"
	"github.com/siyuan-note/filelock"
)

const (
	migrationSegmentVersion  = 1
	migrationSegmentPartSize = 8 << 20
)

// 超限迁移的准备和激活批次共享一个封存分段。旧客户端遇到描述文件会停止加载。
type migrationSegmentDescriptor struct {
	Version   int    `json:"migrationSegmentVersion"`
	SegmentID string `json:"segmentID"`
	Size      int    `json:"size"`
	PartSize  int    `json:"partSize"`
	Digest    string `json:"digest"`
}

func (journal *Journal) appendMigration(plan LegacyMigrationPlan, activationID string, activation Change) (OperationBatch, OperationBatch, error) {
	journal.mu.Lock()
	defer journal.mu.Unlock()
	if journal.closed {
		return OperationBatch{}, OperationBatch{}, errors.New("flashcard journal is closed")
	}
	if _, found := journal.operations[plan.OperationID]; found {
		return OperationBatch{}, OperationBatch{}, ErrOperationConflict
	}
	if _, found := journal.operations[activationID]; found {
		return OperationBatch{}, OperationBatch{}, ErrOperationConflict
	}
	if err := journal.sealActive(); err != nil {
		return OperationBatch{}, OperationBatch{}, err
	}
	prepared, preparedJSON, err := journal.encodeMigrationBatch(journal.nextSequence+1, plan.OperationID, plan.Changes)
	if err != nil {
		return OperationBatch{}, OperationBatch{}, err
	}
	activated, activatedJSON, err := journal.encodeMigrationBatch(prepared.Sequence+1, activationID, []Change{activation})
	if err != nil {
		return OperationBatch{}, OperationBatch{}, err
	}
	segment := Segment{
		FormatVersion: FormatVersion, SegmentID: NewID(), WriterID: journal.writerID,
		StartSequence: prepared.Sequence, EndSequence: activated.Sequence, Sealed: true,
		Batches: []OperationBatch{prepared, activated},
	}
	data, _, err := encodeSegment(&segment, []json.RawMessage{preparedJSON, activatedJSON})
	if err != nil {
		return OperationBatch{}, OperationBatch{}, err
	}
	path := journal.sealedSegmentPath(&segment)
	if len(data) <= journal.maxSegmentBytes {
		if err = filelock.WriteFile(path, data); err != nil {
			return OperationBatch{}, OperationBatch{}, fmt.Errorf("publish flashcard migration segment: %w", err)
		}
	} else {
		partSize := min(migrationSegmentPartSize, journal.maxSegmentBytes)
		if err = writeMigrationSegment(path, segment.SegmentID, data, partSize); err != nil {
			return OperationBatch{}, OperationBatch{}, err
		}
	}
	journal.nextSequence = activated.Sequence
	journal.registerBatch(prepared)
	journal.registerBatch(activated)
	return prepared, activated, nil
}

func (journal *Journal) encodeMigrationBatch(sequence uint64, operationID string, changes []Change) (OperationBatch, json.RawMessage, error) {
	normalized, err := normalizeChanges(changes)
	if err != nil {
		return OperationBatch{}, nil, err
	}
	encodedChanges, err := json.Marshal(normalized)
	if err != nil {
		return OperationBatch{}, nil, err
	}
	return journal.encodeBatch(sequence, operationID, normalized, encodedChanges)
}

// 全部分片写完后才发布描述文件。崩溃遗留的孤立分片不会参与重放。
func writeMigrationSegment(path, segmentID string, data []byte, partSize int) error {
	descriptor := migrationSegmentDescriptor{
		Version: migrationSegmentVersion, SegmentID: segmentID, Size: len(data),
		PartSize: partSize, Digest: checksumBytes(data),
	}
	for index, offset := 0, 0; offset < len(data); index++ {
		end := offset + min(partSize, len(data)-offset)
		if err := filelock.WriteFile(migrationSegmentPartPath(path, segmentID, index), data[offset:end]); err != nil {
			for written := 0; written < index; written++ {
				_ = os.Remove(migrationSegmentPartPath(path, segmentID, written))
			}
			return fmt.Errorf("write flashcard migration segment part [%d]: %w", index, err)
		}
		offset = end
	}
	encoded, err := json.Marshal(descriptor)
	if err != nil {
		return err
	}
	if err = filelock.WriteFile(path, append(encoded, '\n')); err != nil {
		return fmt.Errorf("publish flashcard migration segment: %w", err)
	}
	return nil
}

func readMigrationSegment(path string, descriptor migrationSegmentDescriptor, unchanged bool) (Segment, error) {
	if _, err := uuid.Parse(descriptor.SegmentID); err != nil || descriptor.Version != migrationSegmentVersion ||
		descriptor.PartSize <= 0 || descriptor.PartSize > migrationSegmentPartSize ||
		descriptor.Size <= descriptor.PartSize || len(descriptor.Digest) != sha256.Size*2 ||
		!strings.HasSuffix(filepath.Base(path), "-"+descriptor.SegmentID+".json") {
		return Segment{}, errors.New("invalid flashcard migration segment descriptor")
	}
	var data bytes.Buffer
	hash := sha256.New()
	for index, remaining := 0, descriptor.Size; remaining > 0; index++ {
		size := min(descriptor.PartSize, remaining)
		partPath := migrationSegmentPartPath(path, descriptor.SegmentID, index)
		info, err := os.Lstat(partPath)
		if err != nil {
			return Segment{}, fmt.Errorf("inspect flashcard migration segment part [%d]: %w", index, err)
		}
		if !info.Mode().IsRegular() || info.Size() != int64(size) {
			return Segment{}, fmt.Errorf("invalid flashcard migration segment part [%d]", index)
		}
		part, err := filelock.ReadFile(partPath)
		if err != nil {
			return Segment{}, fmt.Errorf("read flashcard migration segment part [%d]: %w", index, err)
		}
		if len(part) != size {
			return Segment{}, fmt.Errorf("invalid flashcard migration segment part size [%d]", index)
		}
		if !unchanged {
			data.Write(part)
		}
		hash.Write(part)
		remaining -= size
	}
	if hex.EncodeToString(hash.Sum(nil)) != descriptor.Digest {
		return Segment{}, errors.New("flashcard migration segment digest does not match its parts")
	}
	if unchanged {
		return Segment{}, nil
	}
	var segment Segment
	if err := decodeStrictJSON(data.Bytes(), &segment); err != nil {
		return Segment{}, err
	}
	if segment.SegmentID != descriptor.SegmentID || !segment.Sealed || len(segment.Batches) != 2 {
		return Segment{}, errors.New("invalid flashcard migration segment")
	}
	prepared, activated := segment.Batches[0], segment.Batches[1]
	if len(prepared.Changes) < 1 || len(activated.Changes) != 1 ||
		!strings.HasPrefix(prepared.OperationID, "legacy-migration:") || !strings.HasSuffix(prepared.OperationID, ":prepare") ||
		activated.OperationID != strings.TrimSuffix(prepared.OperationID, ":prepare")+":activate" {
		return Segment{}, errors.New("invalid batches in flashcard migration segment")
	}
	preparedEvent, activatedEvent := prepared.Changes[len(prepared.Changes)-1].Event, activated.Changes[0].Event
	if preparedEvent == nil || preparedEvent.EventType != EventMigrationPrepared ||
		activatedEvent == nil || activatedEvent.EventType != EventMigrationActivated {
		return Segment{}, errors.New("invalid events in flashcard migration segment")
	}
	var preparedPayload MigrationPreparedPayload
	if err := decodeStrictJSON(preparedEvent.Payload, &preparedPayload); err != nil {
		return Segment{}, err
	}
	var activatedPayload MigrationActivatedPayload
	if err := decodeStrictJSON(activatedEvent.Payload, &activatedPayload); err != nil {
		return Segment{}, err
	}
	if activatedPayload.PreparedEventID != preparedEvent.EventID ||
		activatedPayload.MigrationID != preparedPayload.MigrationID ||
		activatedPayload.RecordDigest != preparedPayload.RecordDigest ||
		!sameLegacyFingerprints(activatedPayload.InputFiles, preparedPayload.InputFiles) {
		return Segment{}, errors.New("flashcard migration activation does not match its preparation")
	}
	records := prepared.Changes[:len(prepared.Changes)-1]
	allowEmpty := len(records) == 0 && isIncrementalLegacyPreparation(prepared.OperationID, preparedPayload.MigrationID, preparedEvent)
	if err := validateLegacyReplayPreparation(records, &preparedPayload, allowEmpty); err != nil {
		return Segment{}, err
	}
	return segment, nil
}

func migrationSegmentPartPath(path, segmentID string, index int) string {
	return filepath.Join(filepath.Dir(path), fmt.Sprintf("%s-%08d.flashcard-migration", segmentID, index))
}
