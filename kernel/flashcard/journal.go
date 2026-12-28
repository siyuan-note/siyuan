// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/siyuan-note/filelock"
)

const (
	defaultMaxBatchesPerSegment = 256
	// 追加评分要安全重写活动分段，限制单次写入量，不改变旧分段的读取上限。
	targetSegmentBatchBytes = 256 << 10
	maxSegmentBytes         = 64 * 1024 * 1024
)

var (
	// ErrOperationConflict 表示同一幂等操作 ID 对应了不同内容。
	ErrOperationConflict = errors.New("flashcard operation ID has conflicting content")

	// ErrCorruptSegment 表示权威分段无法通过结构或校验和验证。
	ErrCorruptSegment = errors.New("flashcard journal segment is corrupt")

	errSegmentTooLarge = errors.New("flashcard segment exceeds the maximum size")
)

// OperationBatch 是一次用户操作的原子持久化单位。
type OperationBatch struct {
	FormatVersion   int      `json:"formatVersion"`
	BatchID         string   `json:"batchID"`
	OperationID     string   `json:"operationID"`
	OperationDigest string   `json:"operationDigest"`
	DeviceID        string   `json:"deviceID"`
	WriterID        string   `json:"writerID"`
	Sequence        uint64   `json:"sequence"`
	RecordedAt      int64    `json:"recordedAt"`
	Changes         []Change `json:"changes"`
	Checksum        string   `json:"checksum"`
}

// Segment 保存一个写入者的连续操作批次。
type Segment struct {
	FormatVersion int              `json:"formatVersion"`
	SegmentID     string           `json:"segmentID"`
	WriterID      string           `json:"writerID"`
	StartSequence uint64           `json:"startSequence"`
	EndSequence   uint64           `json:"endSequence"`
	Sealed        bool             `json:"sealed"`
	Batches       []OperationBatch `json:"batches"`
	Checksum      string           `json:"checksum"`
}

// JournalOptions 控制日志写入者和测试所需的确定性行为。
type JournalOptions struct {
	WriterID             string
	MaxBatchesPerSegment int
	MaxSegmentBytes      int
	Now                  func() time.Time
}

type operationEntry struct {
	batch  OperationBatch
	digest string
}

type segmentRead struct {
	segment   Segment
	digest    [sha256.Size]byte
	multipart bool
}

// Journal 管理 v2 权威操作分段。
type Journal struct {
	root                 string
	deviceID             string
	writerID             string
	maxBatchesPerSegment int
	maxSegmentBytes      int
	now                  func() time.Time
	nextSequence         uint64
	active               *Segment
	activePath           string
	activeBatchJSON      []json.RawMessage
	activeBatchBytes     int
	rawBatches           []OperationBatch
	batches              []OperationBatch
	operations           map[string]operationEntry
	batchChecksums       map[string]string
	writerSequences      map[string]string
	legacyChecksums      map[string]string
	activationAliases    map[string]string
	segmentReads         map[string]segmentRead
	mu                   sync.Mutex
	closed               bool
}

// OpenJournal 打开权威日志并为当前内核运行实例创建写入者。
func OpenJournal(root, deviceID string, options *JournalOptions) (*Journal, error) {
	defer StartStartupPhase("open_journal")()
	if strings.TrimSpace(deviceID) == "" {
		return nil, errors.New("device ID is required")
	}
	if err := EnsureManifest(root); err != nil {
		return nil, err
	}
	writerID := ""
	maxBatches := defaultMaxBatchesPerSegment
	segmentBytes := maxSegmentBytes
	now := time.Now
	if options != nil {
		writerID = options.WriterID
		if options.MaxBatchesPerSegment > 0 {
			maxBatches = options.MaxBatchesPerSegment
		}
		if options.MaxSegmentBytes > 0 {
			segmentBytes = options.MaxSegmentBytes
		}
		if options.Now != nil {
			now = options.Now
		}
	}
	if segmentBytes > maxSegmentBytes {
		segmentBytes = maxSegmentBytes
	}
	if writerID == "" {
		writerID = uuid.NewSHA1(uuid.NameSpaceOID, []byte(deviceID+"\x00"+uuid.NewString())).String()
	}
	if _, err := uuid.Parse(writerID); err != nil {
		return nil, fmt.Errorf("invalid writer ID: %w", err)
	}
	journal := &Journal{
		root:                 root,
		deviceID:             deviceID,
		writerID:             writerID,
		maxBatchesPerSegment: maxBatches,
		maxSegmentBytes:      segmentBytes,
		now:                  now,
		operations:           map[string]operationEntry{},
		batchChecksums:       map[string]string{},
		writerSequences:      map[string]string{},
	}
	if err := journal.loadSegments(); err != nil {
		return nil, err
	}
	segmentsDir := journal.segmentsDir()
	if err := os.MkdirAll(segmentsDir, 0755); err != nil {
		return nil, fmt.Errorf("create flashcard writer directory: %w", err)
	}
	return journal, nil
}

// WriterID 返回当前运行实例的唯一写入者 ID。
func (journal *Journal) WriterID() string {
	return journal.writerID
}

func (journal *Journal) abort() {
	journal.mu.Lock()
	defer journal.mu.Unlock()
	journal.closed = true
	journal.active, journal.activePath, journal.activeBatchJSON, journal.activeBatchBytes = nil, "", nil, 0
}

// Batches 返回从已校验分段派生的投影重放批次。
func (journal *Journal) Batches() []OperationBatch {
	journal.mu.Lock()
	defer journal.mu.Unlock()
	ret := make([]OperationBatch, 0, len(journal.batches))
	for _, batch := range journal.batches {
		ret = append(ret, cloneBatch(batch))
	}
	sortBatches(ret)
	return ret
}

// FindOperation 查找已经持久化的幂等操作。
func (journal *Journal) FindOperation(operationID string) (OperationBatch, bool) {
	journal.mu.Lock()
	defer journal.mu.Unlock()
	entry, ok := journal.operations[operationID]
	if !ok {
		return OperationBatch{}, false
	}
	return cloneBatch(entry.batch), true
}

// Reload 重新扫描同步到 v2 目录的分段，并把新批次加入内存索引。
func (journal *Journal) Reload() error {
	journal.mu.Lock()
	defer journal.mu.Unlock()
	if journal.closed {
		return errors.New("flashcard journal is closed")
	}
	if err := journal.loadSegments(); err != nil {
		return err
	}
	return nil
}

// Append 将一个操作批次先写入权威分段。
func (journal *Journal) Append(operationID string, changes []Change) (OperationBatch, bool, error) {
	journal.mu.Lock()
	defer journal.mu.Unlock()
	if journal.closed {
		return OperationBatch{}, false, errors.New("flashcard journal is closed")
	}
	if journal.active != nil && journal.active.Sealed {
		if err := journal.sealActive(); err != nil {
			return OperationBatch{}, false, err
		}
	}
	if strings.TrimSpace(operationID) == "" {
		return OperationBatch{}, false, errors.New("operation ID is required")
	}
	if len(operationID) > 512 {
		return OperationBatch{}, false, errors.New("operation ID is too long")
	}
	normalizedChanges, err := normalizeChanges(changes)
	if err != nil {
		return OperationBatch{}, false, err
	}
	encodedChanges, err := json.Marshal(normalizedChanges)
	if err != nil {
		return OperationBatch{}, false, fmt.Errorf("encode operation changes: %w", err)
	}
	digest := checksumBytes(encodedChanges)
	if existing, ok := journal.operations[operationID]; ok {
		if existing.digest != digest {
			return OperationBatch{}, false, ErrOperationConflict
		}
		return cloneBatch(existing.batch), false, nil
	}

	batch, encoded, err := journal.encodeBatch(journal.nextSequence+1, operationID, normalizedChanges, encodedChanges)
	if err != nil {
		return OperationBatch{}, false, err
	}
	if err = journal.appendBatch(batch, encoded); err != nil {
		return OperationBatch{}, false, err
	}
	journal.nextSequence = batch.Sequence
	journal.registerBatch(batch)
	if journal.active != nil && (len(journal.active.Batches) >= journal.maxBatchesPerSegment ||
		journal.activeBatchBytes >= targetSegmentBatchBytes) {
		if err = journal.sealActive(); err != nil {
			return cloneBatch(batch), true, err
		}
	}
	return cloneBatch(batch), true, nil
}

func (journal *Journal) encodeBatch(sequence uint64, operationID string, changes []Change, encodedChanges json.RawMessage) (OperationBatch, json.RawMessage, error) {
	batch := OperationBatch{
		FormatVersion:   FormatVersion,
		BatchID:         NewID(),
		OperationID:     operationID,
		OperationDigest: checksumBytes(encodedChanges),
		DeviceID:        journal.deviceID,
		WriterID:        journal.writerID,
		Sequence:        sequence,
		RecordedAt:      journal.now().UnixMilli(),
		Changes:         changes,
	}
	fields := batchChecksumFields(&batch, encodedChanges)
	encoded, err := json.Marshal(fields)
	if err != nil {
		return OperationBatch{}, nil, err
	}
	batch.Checksum = checksumBytes(encoded)
	if err = validateBatch(&batch); err != nil {
		return OperationBatch{}, nil, err
	}
	fields["checksum"] = batch.Checksum
	encoded, err = json.Marshal(fields)
	return batch, encoded, err
}

// Close 封存当前活动分段。
func (journal *Journal) Close() error {
	journal.mu.Lock()
	defer journal.mu.Unlock()
	if journal.closed {
		return nil
	}
	if journal.active == nil {
		journal.closed = true
		return nil
	}
	if err := journal.sealActive(); err != nil {
		return err
	}
	journal.closed = true
	return nil
}

func (journal *Journal) appendBatch(batch OperationBatch, data json.RawMessage) error {
	if len(data) >= journal.maxSegmentBytes {
		return errSegmentTooLarge
	}
	// 单个大批次仍使用分段硬上限，独占一个分段。
	if journal.active != nil && journal.activeBatchBytes+len(data) > min(targetSegmentBatchBytes, journal.maxSegmentBytes) {
		if err := journal.sealActive(); err != nil {
			return err
		}
	}
	segment := journal.active
	if segment != nil {
		candidate := *segment
		candidate.Batches = append(candidate.Batches, batch)
		candidate.EndSequence = batch.Sequence
		encoded := append(journal.activeBatchJSON, data)
		err := journal.writeSegment(journal.activePath, &candidate, encoded)
		if err == nil {
			journal.active = &candidate
			journal.activeBatchJSON = encoded
			journal.activeBatchBytes += len(data)
			return nil
		}
		if !errors.Is(err, errSegmentTooLarge) {
			return err
		}
		if err = journal.sealActive(); err != nil {
			return err
		}
	}

	segment = &Segment{
		FormatVersion: FormatVersion,
		SegmentID:     NewID(),
		WriterID:      journal.writerID,
		StartSequence: batch.Sequence,
		EndSequence:   batch.Sequence,
		Batches:       []OperationBatch{batch},
	}
	encoded := []json.RawMessage{data}
	// 独占分段的大批次直接以封存状态安全写入，避免先写活动分段再将相同内容写一遍。
	if len(data) >= targetSegmentBatchBytes {
		segment.Sealed = true
		return journal.writeSegment(journal.sealedSegmentPath(segment), segment, encoded)
	}
	path := journal.openSegmentPath(segment)
	if err := journal.writeSegment(path, segment, encoded); err != nil {
		return err
	}
	journal.active, journal.activePath, journal.activeBatchJSON, journal.activeBatchBytes = segment, path, encoded, len(data)
	return nil
}

func (journal *Journal) sealActive() error {
	if journal.active == nil {
		return nil
	}
	journal.active.Sealed = true
	if err := journal.writeSegment(journal.activePath, journal.active, journal.activeBatchJSON); err != nil {
		return err
	}
	finalPath := journal.sealedSegmentPath(journal.active)
	if err := os.Rename(journal.activePath, finalPath); err != nil {
		return fmt.Errorf("seal flashcard segment: %w", err)
	}
	journal.active, journal.activePath, journal.activeBatchJSON, journal.activeBatchBytes = nil, "", nil, 0
	return nil
}

func (journal *Journal) registerBatch(batch OperationBatch) {
	journal.registerRawBatch(batch)
	journal.batches = append(journal.batches, batch)
	journal.operations[batch.OperationID] = operationEntry{batch: batch, digest: batch.OperationDigest}
}

func (journal *Journal) registerRawBatch(batch OperationBatch) {
	journal.rawBatches = append(journal.rawBatches, batch)
	journal.batchChecksums[batch.BatchID] = batch.Checksum
	journal.writerSequences[writerSequenceKey(batch.WriterID, batch.Sequence)] = batch.Checksum
}

func (journal *Journal) loadSegments() (err error) {
	var timing *journalScanTiming
	if startupTimingEnabled {
		timing = &journalScanTiming{}
		defer timing.log()
	}
	stopScan := StartStartupPhase("journal_segment_scan")
	writersDir := filepath.Join(journal.root, "writers")
	writersInfo, err := os.Lstat(writersDir)
	if os.IsNotExist(err) {
		stopScan()
		journal.segmentReads = nil
		return nil
	}
	if err != nil {
		return fmt.Errorf("read flashcard writers info: %w", err)
	}
	if writersInfo.Mode()&fs.ModeSymlink != 0 || !writersInfo.IsDir() {
		return fmt.Errorf("%w: writers path is not a regular directory", ErrCorruptSegment)
	}
	writerEntries, err := os.ReadDir(writersDir)
	if err != nil {
		return fmt.Errorf("read flashcard writers: %w", err)
	}
	segmentChecksums := map[string]string{}
	segmentReads := make(map[string]segmentRead, len(journal.segmentReads))
	previousCount := len(journal.rawBatches)
	defer func() {
		if err == nil {
			journal.segmentReads = segmentReads
			return
		}
		for _, batch := range journal.rawBatches[previousCount:] {
			delete(journal.batchChecksums, batch.BatchID)
			delete(journal.writerSequences, writerSequenceKey(batch.WriterID, batch.Sequence))
		}
		journal.rawBatches = journal.rawBatches[:previousCount]
	}()
	for _, writerEntry := range writerEntries {
		if writerEntry.Type()&os.ModeSymlink != 0 {
			return fmt.Errorf("%w: writer directory is a symbolic link", ErrCorruptSegment)
		}
		if !writerEntry.IsDir() {
			continue
		}
		writerID := writerEntry.Name()
		if _, parseErr := uuid.Parse(writerID); parseErr != nil {
			continue
		}
		segmentsDir := filepath.Join(writersDir, writerID, "segments")
		segmentsInfo, infoErr := os.Lstat(segmentsDir)
		if os.IsNotExist(infoErr) {
			continue
		}
		if infoErr != nil {
			return fmt.Errorf("read flashcard segments info: %w", infoErr)
		}
		if segmentsInfo.Mode()&fs.ModeSymlink != 0 || !segmentsInfo.IsDir() {
			return fmt.Errorf("%w: segments path is not a regular directory", ErrCorruptSegment)
		}
		entries, readErr := os.ReadDir(segmentsDir)
		if readErr != nil {
			return fmt.Errorf("read flashcard segments: %w", readErr)
		}
		for _, entry := range entries {
			if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".json") {
				continue
			}
			if entry.Type()&os.ModeSymlink != 0 {
				return fmt.Errorf("%w: segment is a symbolic link", ErrCorruptSegment)
			}
			path := filepath.Join(segmentsDir, entry.Name())
			read, loadErr := loadSegment(path, journal.segmentReads[path], timing)
			if loadErr != nil {
				return loadErr
			}
			segment := read.segment
			if segment.WriterID != writerID {
				return fmt.Errorf("%w: writer path and segment writer differ", ErrCorruptSegment)
			}
			read.segment.Batches = nil
			segmentReads[path] = read
			if previous, ok := segmentChecksums[segment.SegmentID]; ok {
				if previous != segment.Checksum {
					return fmt.Errorf("%w: duplicate segment ID has different content", ErrCorruptSegment)
				}
				continue
			}
			segmentChecksums[segment.SegmentID] = segment.Checksum
			for _, batch := range segment.Batches {
				if err = journal.loadBatch(batch); err != nil {
					return fmt.Errorf("%w: %v", ErrCorruptSegment, err)
				}
			}
		}
	}
	stopScan()
	if len(journal.rawBatches) == previousCount {
		return nil
	}
	if err = journal.buildReplayBatches(); err != nil {
		return fmt.Errorf("%w: %w", ErrCorruptSegment, err)
	}
	for _, batch := range journal.rawBatches[previousCount:] {
		if batch.WriterID == journal.writerID && batch.Sequence > journal.nextSequence {
			journal.nextSequence = batch.Sequence
		}
	}
	return nil
}

func (journal *Journal) loadBatch(batch OperationBatch) error {
	if previous, ok := journal.batchChecksums[batch.BatchID]; ok {
		if previous != batch.Checksum {
			return errors.New("duplicate batch ID has different content")
		}
		return nil
	}
	sequenceKey := writerSequenceKey(batch.WriterID, batch.Sequence)
	if previous, ok := journal.writerSequences[sequenceKey]; ok && previous != batch.Checksum {
		return errors.New("writer sequence has different batches")
	}
	journal.registerRawBatch(batch)
	return nil
}

func (journal *Journal) buildReplayBatches() error {
	defer StartStartupPhase("journal_build_replay")()
	batches := slices.Clone(journal.rawBatches)
	prepared := map[legacyMigrationVariant]legacyMigrationReplay{}
	stop := StartStartupPhase("journal_replay_legacy_prepare")
	for index := range batches {
		variant, replay, err := replayLegacyPreparation(&batches[index])
		if err != nil {
			stop()
			return err
		}
		if replay.digest != "" {
			prepared[variant] = replay
		}
	}
	stop()
	stop = StartStartupPhase("journal_replay_legacy_collisions")
	err := replayLegacyMigrationCollisions(batches, prepared)
	if err == nil {
		err = replayCollidingLegacyIncrements(batches)
	}
	stop()
	if err != nil {
		return err
	}
	operations := make(map[string]operationEntry, len(batches))
	legacyChecksums := map[string]string{}
	activationAliases := map[string]string{}
	for index := range batches {
		batch := &batches[index]
		original, canonical, err := replayLegacyActivation(batch, prepared)
		if err != nil {
			return err
		}
		if original != "" {
			activationAliases[original] = canonical
		}
		if previous, found := operations[batch.OperationID]; found && previous.digest != batch.OperationDigest {
			return fmt.Errorf("%w [%s]", ErrOperationConflict, batch.OperationID)
		}
		operations[batch.OperationID] = operationEntry{batch: *batch, digest: batch.OperationDigest}
		if originalChecksum := journal.batchChecksums[batch.BatchID]; originalChecksum != batch.Checksum {
			legacyChecksums[batch.BatchID] = batch.Checksum
		}
	}
	journal.batches = batches
	journal.operations = operations
	journal.legacyChecksums = legacyChecksums
	journal.activationAliases = activationAliases
	return nil
}

func (journal *Journal) legacyProjectionChecksums() map[string]string {
	journal.mu.Lock()
	defer journal.mu.Unlock()
	return maps.Clone(journal.legacyChecksums)
}

func (journal *Journal) canonicalLegacyActivationID(eventID string) string {
	journal.mu.Lock()
	defer journal.mu.Unlock()
	if canonical, found := journal.activationAliases[eventID]; found {
		return canonical
	}
	return eventID
}

func loadSegment(path string, previous segmentRead, timing *journalScanTiming) (segmentRead, error) {
	info, err := os.Lstat(path)
	if err != nil {
		return segmentRead{}, fmt.Errorf("read flashcard segment info: %w", err)
	}
	if info.Mode()&fs.ModeSymlink != 0 || !info.Mode().IsRegular() {
		return segmentRead{}, fmt.Errorf("%w: segment is not a regular file", ErrCorruptSegment)
	}
	if info.Size() <= 0 || info.Size() > maxSegmentBytes {
		return segmentRead{}, fmt.Errorf("%w: invalid segment size [%d]", ErrCorruptSegment, info.Size())
	}
	var started time.Time
	if timing != nil {
		started = time.Now()
	}
	data, err := filelock.ReadFile(path)
	if timing != nil {
		timing.read += time.Since(started)
	}
	if err != nil {
		return segmentRead{}, fmt.Errorf("read flashcard segment: %w", err)
	}
	digest := sha256.Sum256(data)
	// 已读批次仍在日志索引中。只有原始字节一致时才复用分段元数据。
	unchanged := previous.segment.SegmentID != "" && previous.digest == digest
	if unchanged && !previous.multipart {
		return previous, nil
	}
	var segment Segment
	if timing != nil {
		started = time.Now()
	}
	err = decodeStrictJSON(data, &segment)
	multipart := err != nil
	if multipart {
		var descriptor migrationSegmentDescriptor
		if decodeStrictJSON(data, &descriptor) == nil {
			segment, err = readMigrationSegment(path, descriptor, unchanged)
		}
	}
	if timing != nil {
		timing.decode += time.Since(started)
	}
	if err != nil {
		return segmentRead{}, fmt.Errorf("%w: decode segment [%s]: %w", ErrCorruptSegment, path, err)
	}
	if unchanged {
		return previous, nil
	}
	if timing != nil {
		started = time.Now()
	}
	err = validateSegment(&segment)
	if timing != nil {
		timing.validate += time.Since(started)
	}
	if err != nil {
		return segmentRead{}, fmt.Errorf("%w: validate segment [%s]: %v", ErrCorruptSegment, path, err)
	}
	return segmentRead{segment: segment, digest: digest, multipart: multipart}, nil
}

func validateSegment(segment *Segment) error {
	if segment.FormatVersion != FormatVersion {
		return fmt.Errorf("unsupported format version [%d]", segment.FormatVersion)
	}
	if _, err := uuid.Parse(segment.SegmentID); err != nil {
		return errors.New("invalid segment ID")
	}
	if _, err := uuid.Parse(segment.WriterID); err != nil {
		return errors.New("invalid writer ID")
	}
	if len(segment.Batches) == 0 {
		return errors.New("segment has no batches")
	}
	if segment.StartSequence == 0 || segment.EndSequence < segment.StartSequence {
		return errors.New("invalid segment sequence range")
	}
	encodedBatches := make([]json.RawMessage, len(segment.Batches))
	for index := range segment.Batches {
		batch := &segment.Batches[index]
		fields, err := validateBatchFields(batch)
		if err != nil {
			return err
		}
		expectedSequence := segment.StartSequence + uint64(index)
		if batch.WriterID != segment.WriterID || batch.Sequence != expectedSequence {
			return errors.New("segment batches are not a contiguous writer sequence")
		}
		fields["checksum"] = batch.Checksum
		if encodedBatches[index], err = json.Marshal(fields); err != nil {
			return err
		}
	}
	if segment.Batches[len(segment.Batches)-1].Sequence != segment.EndSequence {
		return errors.New("segment end sequence does not match its batches")
	}
	encoded, err := json.Marshal(segmentChecksumFields(segment, encodedBatches))
	if err != nil {
		return err
	}
	return validateEncodedChecksum(segment.Checksum, encoded)
}

func validateBatch(batch *OperationBatch) error {
	_, err := validateBatchFields(batch)
	return err
}

// validateBatchFields 校验批次并返回可复用于分段校验的规范 JSON 字段，校验和字段留空。
func validateBatchFields(batch *OperationBatch) (map[string]any, error) {
	if batch.FormatVersion != FormatVersion {
		return nil, fmt.Errorf("unsupported batch format version [%d]", batch.FormatVersion)
	}
	if _, err := uuid.Parse(batch.BatchID); err != nil {
		return nil, errors.New("invalid batch ID")
	}
	if _, err := uuid.Parse(batch.WriterID); err != nil {
		return nil, errors.New("invalid batch writer ID")
	}
	if batch.OperationID == "" || len(batch.OperationID) > 512 || batch.OperationDigest == "" || batch.DeviceID == "" ||
		batch.Sequence == 0 || batch.RecordedAt < 0 {
		return nil, errors.New("batch identity is incomplete")
	}
	if len(batch.Changes) == 0 {
		return nil, errors.New("batch has no changes")
	}
	for index := range batch.Changes {
		if err := batch.Changes[index].Validate(); err != nil {
			return nil, err
		}
	}
	changes, err := json.Marshal(batch.Changes)
	if err != nil {
		return nil, err
	}
	if checksumBytes(changes) != batch.OperationDigest {
		return nil, errors.New("operation digest does not match changes")
	}
	fields := batchChecksumFields(batch, changes)
	encoded, err := json.Marshal(fields)
	if err != nil {
		return nil, err
	}
	if err = validateEncodedChecksum(batch.Checksum, encoded); err != nil {
		return nil, err
	}
	return fields, nil
}

func batchChecksumFields(batch *OperationBatch, changes json.RawMessage) map[string]any {
	return map[string]any{
		"batchID":         batch.BatchID,
		"changes":         changes,
		"checksum":        "",
		"deviceID":        batch.DeviceID,
		"formatVersion":   batch.FormatVersion,
		"operationDigest": batch.OperationDigest,
		"operationID":     batch.OperationID,
		"recordedAt":      batch.RecordedAt,
		"sequence":        batch.Sequence,
		"writerID":        batch.WriterID,
	}
}

func normalizeChanges(changes []Change) ([]Change, error) {
	if len(changes) == 0 {
		return nil, errors.New("operation must contain at least one change")
	}
	ret := make([]Change, len(changes))
	for index, change := range changes {
		ret[index] = change
		switch change.Kind {
		case RecordEntityRevision:
			if change.Revision == nil {
				return nil, errors.New("entity revision is required")
			}
			revision := *change.Revision
			revision.ParentRevisionIDs = append([]string(nil), revision.ParentRevisionIDs...)
			sort.Strings(revision.ParentRevisionIDs)
			payload, err := canonicalRawMessage(revision.Payload)
			if err != nil {
				return nil, fmt.Errorf("canonicalize entity payload: %w", err)
			}
			revision.Payload = payload
			ret[index].Revision = &revision
			ret[index].Event = nil
		case RecordEvent:
			if change.Event == nil {
				return nil, errors.New("event is required")
			}
			event := *change.Event
			payload, err := canonicalRawMessage(event.Payload)
			if err != nil {
				return nil, fmt.Errorf("canonicalize event payload: %w", err)
			}
			event.Payload = payload
			ret[index].Event = &event
			ret[index].Revision = nil
		default:
			return nil, fmt.Errorf("unsupported record kind [%s]", change.Kind)
		}
		if err := ret[index].Validate(); err != nil {
			return nil, err
		}
	}
	return ret, nil
}

func segmentChecksumFields(segment *Segment, batches []json.RawMessage) map[string]any {
	return map[string]any{
		"batches":       batches,
		"checksum":      "",
		"endSequence":   segment.EndSequence,
		"formatVersion": segment.FormatVersion,
		"sealed":        segment.Sealed,
		"segmentID":     segment.SegmentID,
		"startSequence": segment.StartSequence,
		"writerID":      segment.WriterID,
	}
}

// 已验证的批次按规范 JSON 保存，追加时只重新编码分段外层和校验和。
func (journal *Journal) writeSegment(path string, segment *Segment, batches []json.RawMessage) error {
	data, checksum, err := encodeSegment(segment, batches)
	if err != nil {
		return err
	}
	if len(data) > journal.maxSegmentBytes {
		return errSegmentTooLarge
	}
	if err = filelock.WriteFile(path, data); err != nil {
		return fmt.Errorf("write flashcard segment: %w", err)
	}
	segment.Checksum = checksum
	return nil
}

func encodeSegment(segment *Segment, batches []json.RawMessage) ([]byte, string, error) {
	fields := segmentChecksumFields(segment, batches)
	data, err := json.Marshal(fields)
	if err != nil {
		return nil, "", fmt.Errorf("encode flashcard segment checksum: %w", err)
	}
	checksum := checksumBytes(data)
	fields["checksum"] = checksum
	data, err = json.Marshal(fields)
	if err != nil {
		return nil, "", fmt.Errorf("encode flashcard segment: %w", err)
	}
	return append(data, '\n'), checksum, nil
}

func (journal *Journal) segmentsDir() string {
	return filepath.Join(journal.root, "writers", journal.writerID, "segments")
}

func (journal *Journal) openSegmentPath(segment *Segment) string {
	name := fmt.Sprintf("%020d-open-%s.json", segment.StartSequence, segment.SegmentID)
	return filepath.Join(journal.segmentsDir(), name)
}

func (journal *Journal) sealedSegmentPath(segment *Segment) string {
	name := fmt.Sprintf("%020d-%020d-%s.json", segment.StartSequence, segment.EndSequence, segment.SegmentID)
	return filepath.Join(journal.segmentsDir(), name)
}

func sortBatches(batches []OperationBatch) {
	sort.Slice(batches, func(i, j int) bool {
		if batches[i].WriterID != batches[j].WriterID {
			return batches[i].WriterID < batches[j].WriterID
		}
		if batches[i].Sequence != batches[j].Sequence {
			return batches[i].Sequence < batches[j].Sequence
		}
		if batches[i].RecordedAt != batches[j].RecordedAt {
			return batches[i].RecordedAt < batches[j].RecordedAt
		}
		return batches[i].BatchID < batches[j].BatchID
	})
}

func cloneBatch(batch OperationBatch) OperationBatch {
	data, err := json.Marshal(batch)
	if err != nil {
		panic(err)
	}
	var cloned OperationBatch
	if err = json.Unmarshal(data, &cloned); err != nil {
		panic(err)
	}
	return cloned
}

func writerSequenceKey(writerID string, sequence uint64) string {
	return fmt.Sprintf("%s:%020d", writerID, sequence)
}
