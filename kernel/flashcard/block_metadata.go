// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"
)

// BlockMetadata 是可从块树重建的卡源位置投影，不属于权威闪卡记录。
type BlockMetadata struct {
	BlockID    string `json:"blockID"`
	NotebookID string `json:"notebookID"`
	RootID     string `json:"rootID"`
	Path       string `json:"path"`
	HPath      string `json:"hPath"`
	Content    string `json:"content,omitempty"`
}

// SourceBlockDependency 汇总一个卡源必须持续存在的普通块引用。
type SourceBlockDependency struct {
	SourceID         string   `json:"sourceID"`
	SourceStatus     string   `json:"sourceStatus"`
	SourceRevisionID string   `json:"sourceRevisionID"`
	BlockIDs         []string `json:"blockIDs"`
}

type blockMetadataSnapshot struct {
	metadata     []BlockMetadata
	availability map[string]bool
}

type blockMetadataInputs struct {
	blockIDs     []string
	dependencies []SourceBlockDependency
}

// SourceValidationBlock 即使允许字段缺失，仍须校验该块的笔记本边界。
type SourceValidationBlock struct {
	ID                string
	OptionalAnkiField bool
}

// CardValidationSourceIDs 只校验活动卡片所属的活动卡源。软删除保留卡片原状态，恢复卡源时仍需独立校验原文。
func (projection *Projection) CardValidationSourceIDs(ctx context.Context, cardIDs []string) ([]string, error) {
	if len(cardIDs) == 0 {
		return nil, nil
	}
	ids, err := CanonicalJSON(cardIDs)
	if err != nil {
		return nil, err
	}
	rows, err := projection.db.QueryContext(ctx, `SELECT DISTINCT COALESCE(s.id, '')
		FROM json_each(?) ids LEFT JOIN cards c ON c.id = ids.value
		LEFT JOIN card_sources s ON s.id = c.source_id
		WHERE c.id IS NULL OR (c.generation_status = ? AND (s.id IS NULL OR s.status = 'active'))`,
		string(ids), GenerationActive)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var sourceIDs []string
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			return nil, err
		}
		if id == "" {
			return nil, ErrEntityNotFound
		}
		sourceIDs = append(sourceIDs, id)
	}
	return sourceIDs, rows.Err()
}

// SourceValidationBlocks 检查卡源和主引用，并收集需要检查笔记本边界的全部块引用。
func (projection *Projection) SourceValidationBlocks(ctx context.Context, sourceIDs []string) ([]SourceValidationBlock, error) {
	if len(sourceIDs) == 0 {
		return nil, nil
	}
	ids, err := CanonicalJSON(sourceIDs)
	if err != nil {
		return nil, err
	}
	// 用卡源索引定位引用，避免对每个卡源遍历全部普通块引用。
	rows, err := projection.db.QueryContext(ctx, `SELECT source.id IS NOT NULL, primary_ref.id IS NOT NULL, COALESCE(ref.entity_id, ''),
		COALESCE(source.source_type = 'anki' AND ref.role = 'field' AND ref.field_id <> ''
			AND ref.required = 0 AND ref.id <> source.primary_ref_id, 0)
		FROM json_each(?) ids
		LEFT JOIN card_sources source ON source.id = ids.value
		LEFT JOIN card_source_refs primary_ref ON primary_ref.id = source.primary_ref_id AND primary_ref.source_id = source.id
		LEFT JOIN card_source_refs ref INDEXED BY idx_card_source_refs_source
			ON ref.source_id = source.id AND ref.entity_type = 'block'
			AND (source.status <> 'orphaned' OR EXISTS (SELECT 1 FROM source_availability a
				WHERE a.source_id = source.id AND a.available = 1))`,
		string(ids))
	if err != nil {
		return nil, fmt.Errorf("query flashcard source references for validation: %w", err)
	}
	defer rows.Close()
	var blocks []SourceValidationBlock
	seen := make(map[string]int)
	for rows.Next() {
		var sourceFound, primaryFound bool
		var block SourceValidationBlock
		if err = rows.Scan(&sourceFound, &primaryFound, &block.ID, &block.OptionalAnkiField); err != nil {
			return nil, err
		}
		if !sourceFound {
			return nil, ErrEntityNotFound
		}
		if !primaryFound {
			return nil, errors.New("flashcard source primary reference was not found")
		}
		if block.ID == "" {
			continue
		}
		if index, found := seen[block.ID]; found {
			// 同一块还被其他卡源用作必需引用时，不能因可选字段而跳过缺失检查。
			blocks[index].OptionalAnkiField = blocks[index].OptionalAnkiField && block.OptionalAnkiField
			continue
		}
		seen[block.ID] = len(blocks)
		blocks = append(blocks, block)
	}
	return blocks, rows.Err()
}

func validateBlockMetadata(values []BlockMetadata) error {
	seen := make(map[string]struct{}, len(values))
	for _, value := range values {
		if strings.TrimSpace(value.BlockID) == "" || strings.TrimSpace(value.NotebookID) == "" ||
			strings.TrimSpace(value.RootID) == "" || strings.TrimSpace(value.Path) == "" {
			return errors.New("flashcard block metadata is incomplete")
		}
		if _, found := seen[value.BlockID]; found {
			return fmt.Errorf("duplicate flashcard block metadata [%s]", value.BlockID)
		}
		seen[value.BlockID] = struct{}{}
	}
	return nil
}

// ReviewBlockMetadata 只取当前评分卡或会话成员引用的块。卡源不可用或缺少投影时返回空结果，交由完整刷新处理。
func (projection *Projection) ReviewBlockMetadata(ctx context.Context, cardID, sessionID string) ([]BlockMetadata, error) {
	if sessionID != "" {
		return projection.reviewBlockMetadata(ctx, "c.id IN (SELECT card_id FROM session_cards WHERE session_id = ?)", sessionID)
	}
	return projection.reviewBlockMetadata(ctx, "c.id = ?", cardID)
}

// DueReviewBlockMetadata 返回全局普通复习可能用到的块。空切片表示没有到期卡，nil 表示需要完整刷新。
// 选择题的动态干扰项可能来自未到期卡。候选范围超过一批时也直接走完整刷新，避免重复读取大量块。
func (projection *Projection) DueReviewBlockMetadata(ctx context.Context, now int64) ([]BlockMetadata, error) {
	const maxCandidates = 500
	rows, err := projection.db.QueryContext(ctx, `SELECT rs.card_id, s.source_type FROM review_states rs
		JOIN cards c ON c.id = rs.card_id
		JOIN card_sources s ON s.id = c.source_id
		WHERE rs.suspended = 0 AND rs.due <= ? AND COALESCE(rs.buried_until, 0) <= ?
		  AND c.generation_status IN ('active', 'orphaned') AND s.status IN ('active', 'orphaned')
		LIMIT ?`, now, now, maxCandidates+1)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var cardID, sourceType string
		if err = rows.Scan(&cardID, &sourceType); err != nil {
			return nil, err
		}
		if sourceType == "choice" || len(ids) >= maxCandidates {
			return nil, nil
		}
		ids = append(ids, cardID)
	}
	if err = rows.Err(); err != nil {
		return nil, err
	}
	if len(ids) == 0 {
		return []BlockMetadata{}, nil
	}
	data, err := json.Marshal(ids)
	if err != nil {
		return nil, err
	}
	return projection.reviewBlockMetadata(ctx, "c.id IN (SELECT value FROM json_each(?))", string(data))
}

func (projection *Projection) reviewBlockMetadata(ctx context.Context, scope, id string) ([]BlockMetadata, error) {
	rows, err := projection.db.QueryContext(ctx, `SELECT ref.entity_id, COALESCE(m.notebook_id, ''), COALESCE(m.root_id, ''),
		COALESCE(m.path, ''), COALESCE(m.h_path, ''), COALESCE(content.content, ''),
		s.status = 'active' AND c.generation_status = 'active' AND COALESCE(a.available, 0) = 1
			AND NOT EXISTS (SELECT 1 FROM cards sibling WHERE sibling.source_id = c.source_id AND sibling.generation_status = 'orphaned')
		FROM cards c
		JOIN card_sources s ON s.id = c.source_id
		JOIN card_source_refs ref INDEXED BY idx_card_source_refs_source ON ref.source_id = s.id AND ref.entity_type = 'block'
		LEFT JOIN block_metadata m ON m.block_id = ref.entity_id
		LEFT JOIN block_search_content content ON content.block_id = ref.entity_id
		LEFT JOIN source_availability a ON a.source_id = s.id
		WHERE `+scope, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var metadata []BlockMetadata
	seen := make(map[string]bool)
	for rows.Next() {
		var value BlockMetadata
		var available bool
		if err = rows.Scan(&value.BlockID, &value.NotebookID, &value.RootID, &value.Path, &value.HPath, &value.Content, &available); err != nil {
			return nil, err
		}
		if !available || value.NotebookID == "" {
			return nil, nil
		}
		if !seen[value.BlockID] {
			seen[value.BlockID] = true
			metadata = append(metadata, value)
		}
	}
	return metadata, rows.Err()
}

// BlockMetadataInputs 返回同一投影状态下的块引用和卡源依赖。
func (projection *Projection) BlockMetadataInputs(ctx context.Context) ([]string, []SourceBlockDependency, error) {
	projection.mu.Lock()
	defer projection.mu.Unlock()
	if projection.closed {
		return nil, nil, errors.New("flashcard projection is closed")
	}
	if err := ctx.Err(); err != nil {
		return nil, nil, err
	}
	inputs := projection.blockMetadataInputs
	if inputs == nil {
		blockIDs, err := projection.requiredBlockMetadataIDs(ctx)
		if err != nil {
			return nil, nil, err
		}
		dependencies, err := projection.SourceBlockDependencies(ctx)
		if err != nil {
			return nil, nil, err
		}
		inputs = &blockMetadataInputs{blockIDs: blockIDs, dependencies: dependencies}
		projection.blockMetadataInputs = inputs
	}
	dependencies := slices.Clone(inputs.dependencies)
	for index := range dependencies {
		dependencies[index].BlockIDs = slices.Clone(dependencies[index].BlockIDs)
	}
	return slices.Clone(inputs.blockIDs), dependencies, nil
}

func (projection *Projection) requiredBlockMetadataIDs(ctx context.Context) ([]string, error) {
	rows, err := projection.db.QueryContext(ctx, `SELECT DISTINCT ref.entity_id
		FROM card_sources source
		JOIN card_source_refs ref ON ref.source_id = source.id
		WHERE ref.entity_type = 'block'
		ORDER BY ref.entity_id`)
	if err != nil {
		return nil, fmt.Errorf("query required flashcard block metadata: %w", err)
	}
	defer rows.Close()
	var ret []string
	for rows.Next() {
		var blockID string
		if err = rows.Scan(&blockID); err != nil {
			return nil, fmt.Errorf("scan required flashcard block metadata: %w", err)
		}
		ret = append(ret, blockID)
	}
	if err = rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate required flashcard block metadata: %w", err)
	}
	return ret, nil
}

// SourceBlockDependencies 返回活动或孤立卡源的主引用和必需普通块引用。
func (projection *Projection) SourceBlockDependencies(ctx context.Context) ([]SourceBlockDependency, error) {
	rows, err := projection.db.QueryContext(ctx, `SELECT s.id, s.status, s.revision_id, ref.entity_id
		FROM card_sources s
		JOIN card_source_refs ref ON ref.source_id = s.id AND ref.entity_type = 'block'
			AND (ref.required = 1 OR ref.id = s.primary_ref_id)
		WHERE s.status IN ('active', 'orphaned') AND `+sourceReferencesReadySQL+`
		ORDER BY s.id, ref.entity_id`)
	if err != nil {
		return nil, fmt.Errorf("query flashcard source block dependencies: %w", err)
	}
	defer rows.Close()
	var ret []SourceBlockDependency
	for rows.Next() {
		var sourceID, status, revisionID, blockID string
		if err = rows.Scan(&sourceID, &status, &revisionID, &blockID); err != nil {
			return nil, fmt.Errorf("scan flashcard source block dependency: %w", err)
		}
		if len(ret) == 0 || ret[len(ret)-1].SourceID != sourceID {
			ret = append(ret, SourceBlockDependency{SourceID: sourceID, SourceStatus: status, SourceRevisionID: revisionID})
		}
		ret[len(ret)-1].BlockIDs = append(ret[len(ret)-1].BlockIDs, blockID)
	}
	if err = rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate flashcard source block dependencies: %w", err)
	}
	return ret, nil
}

// ReplaceBlockMetadata 原子替换可删除的位置缓存；缺失块不会保留过期位置。
func (projection *Projection) ReplaceBlockMetadata(ctx context.Context, values []BlockMetadata) error {
	projection.mu.Lock()
	defer projection.mu.Unlock()
	if projection.closed {
		return errors.New("flashcard projection is closed")
	}
	if err := validateBlockMetadata(values); err != nil {
		return err
	}
	tx, err := projection.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin flashcard block metadata transaction: %w", err)
	}
	defer func() { _ = tx.Rollback() }()
	if _, err = tx.ExecContext(ctx, "DELETE FROM block_metadata"); err != nil {
		return fmt.Errorf("clear flashcard block metadata: %w", err)
	}
	if _, err = tx.ExecContext(ctx, "DELETE FROM block_search_content"); err != nil {
		return fmt.Errorf("clear flashcard block search content: %w", err)
	}
	if flashcardFTSAvailable {
		if _, err = tx.ExecContext(ctx, "DELETE FROM block_search_fts"); err != nil {
			return fmt.Errorf("clear flashcard block search index: %w", err)
		}
	}
	for _, value := range values {
		if _, err = tx.ExecContext(ctx, `INSERT INTO block_metadata
			(block_id, notebook_id, root_id, path, h_path) VALUES (?, ?, ?, ?, ?)`, value.BlockID,
			value.NotebookID, value.RootID, value.Path, value.HPath); err != nil {
			return fmt.Errorf("insert flashcard block metadata [%s]: %w", value.BlockID, err)
		}
		if _, err = tx.ExecContext(ctx, `INSERT INTO block_search_content(block_id, content) VALUES (?, ?)`,
			value.BlockID, value.Content); err != nil {
			return fmt.Errorf("insert flashcard block search content [%s]: %w", value.BlockID, err)
		}
		if flashcardFTSAvailable {
			if _, err = tx.ExecContext(ctx, `INSERT INTO block_search_fts(block_id, content) VALUES (?, ?)`,
				value.BlockID, value.Content); err != nil {
				return fmt.Errorf("index flashcard block search content [%s]: %w", value.BlockID, err)
			}
		}
	}
	if err = tx.Commit(); err != nil {
		return fmt.Errorf("commit flashcard block metadata: %w", err)
	}
	projection.blockMetadataSnapshot = nil
	return nil
}

// ReplaceBlockMetadataAndSourceAvailability 在同一事务中切换位置与可用性缓存。
func (projection *Projection) ReplaceBlockMetadataAndSourceAvailability(ctx context.Context,
	metadata []BlockMetadata, availability map[string]bool) error {
	projection.mu.Lock()
	defer projection.mu.Unlock()
	if projection.closed {
		return errors.New("flashcard projection is closed")
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if snapshot := projection.blockMetadataSnapshot; snapshot != nil &&
		slices.Equal(snapshot.metadata, metadata) && maps.Equal(snapshot.availability, availability) {
		return nil
	}
	if err := validateBlockMetadata(metadata); err != nil {
		return err
	}
	for sourceID := range availability {
		if strings.TrimSpace(sourceID) == "" {
			return errors.New("flashcard source availability identity is incomplete")
		}
	}
	tx, err := projection.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin flashcard location cache transaction: %w", err)
	}
	defer func() { _ = tx.Rollback() }()
	changedMetadata, changedAvailability := metadata, availability
	clear := projection.blockMetadataSnapshot == nil
	var removedBlocks, removedSources []string
	if snapshot := projection.blockMetadataSnapshot; snapshot != nil {
		changedMetadata, removedBlocks = diffFlashcardBlockMetadata(snapshot.metadata, metadata)
		changedAvailability = make(map[string]bool)
		for sourceID, available := range availability {
			if previous, found := snapshot.availability[sourceID]; !found || available != previous {
				changedAvailability[sourceID] = available
			}
		}
		for sourceID := range snapshot.availability {
			if _, found := availability[sourceID]; !found {
				removedSources = append(removedSources, sourceID)
			}
		}
	}
	blockTables := []string{"block_metadata", "block_search_content"}
	if flashcardFTSAvailable {
		blockTables = append(blockTables, "block_search_fts")
	}
	if err = deleteFlashcardMetadataRows(ctx, tx, blockTables, "block_id", removedBlocks, clear); err != nil {
		return err
	}
	if err = deleteFlashcardMetadataRows(ctx, tx, []string{"source_availability"}, "source_id", removedSources, clear); err != nil {
		return err
	}
	for _, value := range changedMetadata {
		if _, err = tx.ExecContext(ctx, `INSERT INTO block_metadata
			(block_id, notebook_id, root_id, path, h_path) VALUES (?, ?, ?, ?, ?)`, value.BlockID,
			value.NotebookID, value.RootID, value.Path, value.HPath); err != nil {
			return fmt.Errorf("insert flashcard block metadata [%s]: %w", value.BlockID, err)
		}
		if _, err = tx.ExecContext(ctx, `INSERT INTO block_search_content(block_id, content) VALUES (?, ?)`,
			value.BlockID, value.Content); err != nil {
			return fmt.Errorf("insert flashcard block search content [%s]: %w", value.BlockID, err)
		}
		if flashcardFTSAvailable {
			if _, err = tx.ExecContext(ctx, `INSERT INTO block_search_fts(block_id, content) VALUES (?, ?)`,
				value.BlockID, value.Content); err != nil {
				return fmt.Errorf("index flashcard block search content [%s]: %w", value.BlockID, err)
			}
		}
	}
	for sourceID, available := range changedAvailability {
		if _, err = tx.ExecContext(ctx, `INSERT INTO source_availability(source_id, available) VALUES (?, ?)
			ON CONFLICT(source_id) DO UPDATE SET available = excluded.available`,
			sourceID, available); err != nil {
			return fmt.Errorf("insert flashcard source availability [%s]: %w", sourceID, err)
		}
	}
	if err = tx.Commit(); err != nil {
		return fmt.Errorf("commit flashcard location cache: %w", err)
	}
	projection.blockMetadataSnapshot = &blockMetadataSnapshot{
		metadata: slices.Clone(metadata), availability: maps.Clone(availability),
	}
	return nil
}

func diffFlashcardBlockMetadata(previous, next []BlockMetadata) (changed []BlockMetadata, removed []string) {
	byID := make(map[string]BlockMetadata, len(previous))
	for _, block := range previous {
		byID[block.BlockID] = block
	}
	for _, block := range next {
		before, found := byID[block.BlockID]
		delete(byID, block.BlockID)
		if !found || before != block {
			changed = append(changed, block)
			if found {
				removed = append(removed, block.BlockID)
			}
		}
	}
	return changed, slices.AppendSeq(removed, maps.Keys(byID))
}

// 批量删除变更块的旧记录，全文索引只需扫描一次。
func deleteFlashcardMetadataRows(ctx context.Context, tx *sql.Tx, tables []string, idColumn string,
	ids []string, clear bool) error {
	if !clear && len(ids) == 0 {
		return nil
	}
	var where string
	var args []any
	if !clear {
		payload, err := json.Marshal(ids)
		if err != nil {
			return err
		}
		where = " WHERE " + idColumn + " IN (SELECT value FROM json_each(?))"
		args = append(args, string(payload))
	}
	for _, table := range tables {
		if _, err := tx.ExecContext(ctx, "DELETE FROM "+table+where, args...); err != nil {
			return fmt.Errorf("delete flashcard metadata rows from %s: %w", table, err)
		}
	}
	return nil
}

// ReplaceSourceAvailability 原子替换从必需块引用计算出的卡源可用性缓存。
func (projection *Projection) ReplaceSourceAvailability(ctx context.Context,
	values map[string]bool) error {
	projection.mu.Lock()
	defer projection.mu.Unlock()
	if projection.closed {
		return errors.New("flashcard projection is closed")
	}
	tx, err := projection.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin flashcard source availability transaction: %w", err)
	}
	defer func() { _ = tx.Rollback() }()
	if _, err = tx.ExecContext(ctx, "DELETE FROM source_availability"); err != nil {
		return fmt.Errorf("clear flashcard source availability: %w", err)
	}
	for sourceID, available := range values {
		if strings.TrimSpace(sourceID) == "" {
			return errors.New("flashcard source availability identity is incomplete")
		}
		if _, err = tx.ExecContext(ctx, `INSERT INTO source_availability(source_id, available) VALUES (?, ?)`,
			sourceID, available); err != nil {
			return fmt.Errorf("insert flashcard source availability [%s]: %w", sourceID, err)
		}
	}
	if err = tx.Commit(); err != nil {
		return fmt.Errorf("commit flashcard source availability: %w", err)
	}
	projection.blockMetadataSnapshot = nil
	return nil
}
