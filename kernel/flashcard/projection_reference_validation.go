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
	{name: "card review state", query: `SELECT rs.card_id FROM review_states rs
		LEFT JOIN cards c ON c.id = rs.card_id WHERE c.id IS NULL LIMIT 1`},
	{name: "card missing review state", query: `SELECT c.id FROM cards c
		LEFT JOIN review_states rs ON rs.card_id = c.id
		WHERE c.generation_status <> 'deleted' AND rs.card_id IS NULL LIMIT 1`},
	{name: "flashcard tag parent", query: `SELECT t.id FROM tags t
		LEFT JOIN tags p ON p.id = t.parent_id WHERE t.parent_id <> '' AND p.id IS NULL LIMIT 1`},
	{name: "flashcard tag assignment", query: `SELECT a.id FROM tag_assignments a
		LEFT JOIN tags t ON t.id = a.tag_id
		LEFT JOIN cards c ON a.target_type = 'card' AND c.id = a.target_id
		LEFT JOIN card_sources s ON a.target_type = 'source' AND s.id = a.target_id
		WHERE t.id IS NULL OR (a.target_type = 'card' AND c.id IS NULL) OR
		(a.target_type = 'source' AND s.id IS NULL) LIMIT 1`},
	{name: "study session review set", query: `SELECT ss.id FROM study_sessions ss
		LEFT JOIN review_sets rs ON rs.id = ss.review_set_id
		WHERE ss.status = 'active' AND ss.review_set_id <> '' AND rs.id IS NULL LIMIT 1`},
	{name: "study session card", query: `SELECT sc.id FROM session_cards sc
		LEFT JOIN study_sessions ss ON ss.id = sc.session_id LEFT JOIN cards c ON c.id = sc.card_id
		WHERE ss.id IS NULL OR c.id IS NULL LIMIT 1`},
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

func validateBusinessReferences(ctx context.Context, tx *sql.Tx) error {
	for _, check := range businessReferenceChecks {
		var entityID string
		err := tx.QueryRowContext(ctx, check.query).Scan(&entityID)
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
