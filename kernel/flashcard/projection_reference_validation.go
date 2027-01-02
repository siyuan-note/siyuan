// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
)

type referenceCheck struct {
	name  string
	query string
	// 指定实体类型时，只校验本批次写入或删除的 ID。
	scope    EntityType
	onDelete bool
}

var businessReferenceChecks = []referenceCheck{
	{name: "study policy scheduler preset", query: `SELECT s.id FROM study_policies s
		LEFT JOIN scheduler_presets p ON p.id = s.default_preset_id
		WHERE s.default_preset_id <> '' AND p.id IS NULL LIMIT 1`},
	{name: "card template schema", query: `SELECT t.id FROM card_templates t
		LEFT JOIN card_schemas s ON s.id = t.schema_id WHERE s.id IS NULL LIMIT 1`},
	{name: "card source reference", query: `SELECT r.id FROM card_source_refs r
		LEFT JOIN card_sources s ON s.id = r.source_id WHERE s.id IS NULL LIMIT 1`},
	{name: "card scheduler preset", query: `SELECT c.id FROM cards c
		LEFT JOIN scheduler_presets p ON p.id = c.preset_override_id
		WHERE c.preset_override_id <> '' AND p.id IS NULL LIMIT 1`},
	{name: "card source scheduler preset", query: `SELECT s.id FROM card_sources s
		LEFT JOIN scheduler_presets p ON p.id = s.default_preset_id
		WHERE s.default_preset_id <> '' AND p.id IS NULL LIMIT 1`},
	{name: "card source scheduler override", query: `SELECT s.id FROM card_sources s
		JOIN entities e ON e.entity_type = 'cardSource' AND e.entity_id = s.id
		LEFT JOIN scheduler_presets p ON p.id = json_extract(e.payload, '$.presetOverrideID')
		WHERE NULLIF(json_extract(e.payload, '$.presetOverrideID'), '') IS NOT NULL AND p.id IS NULL LIMIT 1`},
	{name: "flashcard tag parent", query: `SELECT t.id FROM tags t
		LEFT JOIN tags p ON p.id = t.parent_id WHERE t.parent_id <> '' AND p.id IS NULL LIMIT 1`},
	{name: "flashcard tag assignment", query: `SELECT a.id FROM tag_assignments a
		LEFT JOIN tags t ON t.id = a.tag_id
		LEFT JOIN cards c ON a.target_type = 'card' AND c.id = a.target_id
		LEFT JOIN card_sources s ON a.target_type = 'source' AND s.id = a.target_id
		WHERE t.id IS NULL OR (a.target_type = 'card' AND c.id IS NULL) OR
		(a.target_type = 'source' AND s.id IS NULL) LIMIT 1`},
	// 同步时会话、队列项和引用的实体可能分批到达。只检查新写入的引用和本次删除可能破坏的引用。
	{name: "study session review set", scope: EntityStudySession, query: `SELECT ss.id FROM study_sessions ss
		LEFT JOIN review_sets rs ON rs.id = ss.review_set_id
		WHERE ss.id IN (SELECT value FROM json_each(?)) AND ss.status = 'active' AND ss.review_set_id <> ''
		AND rs.id IS NULL LIMIT 1`},
	{name: "study session review set", scope: EntityReviewSet, onDelete: true, query: `SELECT ss.id FROM study_sessions ss
		LEFT JOIN review_sets rs ON rs.id = ss.review_set_id
		WHERE ss.review_set_id IN (SELECT value FROM json_each(?)) AND ss.status = 'active' AND rs.id IS NULL LIMIT 1`},
	{name: "study session card", scope: EntitySessionCard, query: `SELECT sc.id FROM session_cards sc
		LEFT JOIN study_sessions ss ON ss.id = sc.session_id LEFT JOIN cards c ON c.id = sc.card_id
		WHERE sc.id IN (SELECT value FROM json_each(?)) AND (ss.id IS NULL OR c.id IS NULL) LIMIT 1`},
	{name: "study session card", scope: EntityStudySession, onDelete: true, query: `SELECT sc.id FROM session_cards sc
		LEFT JOIN study_sessions ss ON ss.id = sc.session_id
		WHERE sc.session_id IN (SELECT value FROM json_each(?)) AND ss.id IS NULL LIMIT 1`},
	{name: "study session card", scope: EntityCard, onDelete: true, query: `SELECT sc.id FROM session_cards sc
		LEFT JOIN cards c ON c.id = sc.card_id
		WHERE sc.card_id IN (SELECT value FROM json_each(?)) AND c.id IS NULL LIMIT 1`},
	{name: "legacy card alias", query: `SELECT a.id FROM legacy_card_aliases a
		LEFT JOIN cards c ON c.id = a.card_id WHERE c.id IS NULL LIMIT 1`},
}

// 同步中的卡源可能暂时缺少卡型或主引用。保留原记录，等引用完整后再参与复习。
const sourceReferencesReadySQL = `EXISTS (SELECT 1 FROM card_source_refs r
	JOIN card_schemas cs ON cs.id = s.schema_id
	WHERE r.id = s.primary_ref_id AND r.source_id = s.id)`

// 同步期间卡片可能先于卡源或模板到达，模板还必须属于卡源的卡型。
const cardTemplateReadySQL = `EXISTS (SELECT 1 FROM card_templates t
	WHERE t.id = c.template_id AND t.schema_id = s.schema_id)`

const cardReviewStateReadySQL = `EXISTS (SELECT 1 FROM review_states rs WHERE rs.card_id = c.id)`

// 同步时卡片和复习状态可能先后到达。只校验本次写入或删除涉及的配对，保留其他卡片的原始排期。
func validateReviewStateReferences(ctx context.Context, tx *sql.Tx, changes []Change) error {
	var cardIDs []string
	for _, change := range changes {
		r := change.Revision
		if r != nil && (r.EntityType == EntityCard || r.EntityType == EntityReviewState) {
			cardIDs = append(cardIDs, r.EntityID)
		}
	}
	if len(cardIDs) == 0 {
		return nil
	}
	ids, err := CanonicalJSON(cardIDs)
	if err != nil {
		return err
	}
	var cardID string
	var missingCard bool
	err = tx.QueryRowContext(ctx, `SELECT affected.value, c.id IS NULL FROM json_each(?) affected
		LEFT JOIN cards c ON c.id = affected.value
		LEFT JOIN review_states rs ON rs.card_id = affected.value
		WHERE (c.id IS NULL AND rs.card_id IS NOT NULL)
			OR (c.generation_status <> 'deleted' AND rs.card_id IS NULL) LIMIT 1`, string(ids)).Scan(&cardID, &missingCard)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("validate card review state: %w", err)
	}
	if missingCard {
		return fmt.Errorf("flashcard card review state reference is invalid for entity [%s]", cardID)
	}
	return fmt.Errorf("flashcard card missing review state reference is invalid for entity [%s]", cardID)
}

// 只校验本次写入的卡片和涉及的卡源、模板，避免已有的缺失引用阻塞其他卡片复习。
func validateGeneratedCardReferences(ctx context.Context, tx *sql.Tx, changes []Change) error {
	affected := make(map[EntityType][]string)
	for _, change := range changes {
		r := change.Revision
		if r == nil {
			continue
		}
		if (r.EntityType == EntityCard && !r.Deleted) || r.EntityType == EntityCardSource || r.EntityType == EntityCardTemplate {
			affected[r.EntityType] = append(affected[r.EntityType], r.EntityID)
		}
	}
	if len(affected) == 0 {
		return nil
	}
	ids, err := CanonicalJSON(affected)
	if err != nil {
		return err
	}
	var cardID string
	err = tx.QueryRowContext(ctx, `SELECT c.id FROM cards c
		LEFT JOIN card_sources s ON s.id = c.source_id
		WHERE (c.id IN (SELECT value FROM json_each(?1, '$.card'))
			OR c.source_id IN (SELECT value FROM json_each(?1, '$.cardSource'))
			OR c.template_id IN (SELECT value FROM json_each(?1, '$.cardTemplate')))
		AND (s.id IS NULL OR NOT `+cardTemplateReadySQL+`) LIMIT 1`, string(ids)).Scan(&cardID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("validate generated card references: %w", err)
	}
	return fmt.Errorf("flashcard generated card source or template reference is invalid for entity [%s]", cardID)
}

// 只检查本次写入的卡源，以及删除卡型、删除或转移主引用可能影响的卡源。
func validateSourceReferences(ctx context.Context, tx *sql.Tx, changes []Change) error {
	affected := make(map[EntityType][]string)
	for _, change := range changes {
		r := change.Revision
		if r == nil {
			continue
		}
		if (r.EntityType == EntityCardSource && !r.Deleted) || r.EntityType == EntityCardSourceRef ||
			(r.EntityType == EntityCardSchema && r.Deleted) {
			affected[r.EntityType] = append(affected[r.EntityType], r.EntityID)
		}
	}
	if len(affected) == 0 {
		return nil
	}
	ids, err := CanonicalJSON(affected)
	if err != nil {
		return err
	}
	var sourceID string
	err = tx.QueryRowContext(ctx, `SELECT s.id FROM card_sources s
		WHERE (s.id IN (SELECT value FROM json_each(?1, '$.cardSource'))
			OR s.primary_ref_id IN (SELECT value FROM json_each(?1, '$.cardSourceRef'))
			OR s.schema_id IN (SELECT value FROM json_each(?1, '$.cardSchema')))
		AND NOT `+sourceReferencesReadySQL+` LIMIT 1`, string(ids)).Scan(&sourceID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("validate card source references: %w", err)
	}
	return fmt.Errorf("flashcard source schema or primary reference is invalid for entity [%s]", sourceID)
}

// 同步时卡包或卡片可能晚于成员关系到达，也可能已在另一端删除。保留这些关系，
// 只校验本批次写入的成员关系及删除卡包或卡片后可能失效的关系。
func validateMembershipReferences(ctx context.Context, tx *sql.Tx, changes []Change) error {
	affected := make(map[EntityType][]string)
	for _, change := range changes {
		r := change.Revision
		if r == nil {
			continue
		}
		if (r.EntityType == EntityReviewSetMembership && !r.Deleted) ||
			((r.EntityType == EntityReviewSet || r.EntityType == EntityCard) && r.Deleted) {
			affected[r.EntityType] = append(affected[r.EntityType], r.EntityID)
		}
	}
	if len(affected) == 0 {
		return nil
	}
	ids, err := CanonicalJSON(affected)
	if err != nil {
		return err
	}
	var membershipID string
	var missingSet bool
	err = tx.QueryRowContext(ctx, `SELECT m.id, s.id IS NULL FROM review_set_memberships m
		LEFT JOIN review_sets s ON s.id = m.review_set_id LEFT JOIN cards c ON c.id = m.card_id
		WHERE (m.id IN (SELECT value FROM json_each(?1, '$.reviewSetMembership'))
			OR m.review_set_id IN (SELECT value FROM json_each(?1, '$.reviewSet'))
			OR m.card_id IN (SELECT value FROM json_each(?1, '$.card')))
		AND (s.id IS NULL OR c.id IS NULL) LIMIT 1`, string(ids)).Scan(&membershipID, &missingSet)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("validate review set membership: %w", err)
	}
	if missingSet {
		return fmt.Errorf("%w: membership [%s]", ErrReviewSetNotFound, membershipID)
	}
	return fmt.Errorf("flashcard review set membership reference is invalid for entity [%s]", membershipID)
}

func validateBusinessReferences(ctx context.Context, tx *sql.Tx, changes []Change) error {
	// 冲突窗口逐条保存引用。主引用的删除和转移已由 validateSourceReferences 校验，
	// 单条引用只需再核对它指向的卡源，避免每次都遍历全库的卡片、预设和标签。
	if len(changes) == 1 && changes[0].Revision != nil && changes[0].Revision.EntityType == EntityCardSourceRef {
		id := changes[0].Revision.EntityID
		var missing bool
		err := tx.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM card_source_refs r
			LEFT JOIN card_sources s ON s.id = r.source_id WHERE r.id = ? AND s.id IS NULL)`, id).Scan(&missing)
		if err != nil {
			return fmt.Errorf("validate card source reference: %w", err)
		}
		if missing {
			return fmt.Errorf("flashcard card source reference is invalid for entity [%s]", id)
		}
		return nil
	}
	for _, check := range businessReferenceChecks {
		var args []any
		if check.scope != "" {
			var ids []string
			for _, change := range changes {
				if r := change.Revision; r != nil && r.EntityType == check.scope && r.Deleted == check.onDelete {
					ids = append(ids, r.EntityID)
				}
			}
			if len(ids) == 0 {
				continue
			}
			encoded, err := CanonicalJSON(ids)
			if err != nil {
				return err
			}
			args = append(args, string(encoded))
		}
		var entityID string
		err := tx.QueryRowContext(ctx, check.query, args...).Scan(&entityID)
		if errors.Is(err, sql.ErrNoRows) {
			continue
		}
		if err != nil {
			return fmt.Errorf("validate %s: %w", check.name, err)
		}
		return fmt.Errorf("flashcard %s reference is invalid for entity [%s]", check.name, entityID)
	}
	var duplicateTagID string
	err := tx.QueryRowContext(ctx, `SELECT MIN(id) FROM tags
		GROUP BY parent_id, normalized_name HAVING COUNT(*) > 1 LIMIT 1`).Scan(&duplicateTagID)
	if err == nil {
		return fmt.Errorf("flashcard tag sibling name is duplicated at [%s]", duplicateTagID)
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("validate flashcard tag sibling names: %w", err)
	}
	var cycleID string
	err = tx.QueryRowContext(ctx, `WITH RECURSIVE ancestry(start_id, id, parent_id) AS (
		SELECT id, id, parent_id FROM tags
		UNION
		SELECT a.start_id, t.id, t.parent_id FROM ancestry a JOIN tags t ON t.id = a.parent_id
		WHERE a.parent_id <> ''
	) SELECT start_id FROM ancestry WHERE parent_id = start_id LIMIT 1`).Scan(&cycleID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("validate flashcard tag hierarchy: %w", err)
	}
	return fmt.Errorf("flashcard tag hierarchy contains a cycle at [%s]", cycleID)
}
