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
	"strconv"
	"strings"
)

// MarkReview 保存正文标记的稳定身份；原挖空分组继续用于匹配已有卡片。
type MarkReview struct {
	Mode            string          `json:"mode"`
	MarkIDs         []string        `json:"markIDs"`
	OriginalMarkSet string          `json:"originalMarkSet,omitempty"`
	OriginalConfig  json.RawMessage `json:"originalConfig,omitempty"`
}

type MarkReviewRequest struct {
	SourceID string `json:"sourceID"`
	BlockID  string `json:"blockID"`
	MarkReview
	Confirmation string `json:"confirmation,omitempty"`
	UpdatedAt    int64  `json:"updatedAt"`
}

type MarkReviewResult struct {
	Kept         int    `json:"kept"`
	Created      int    `json:"created"`
	Retired      int    `json:"retired"`
	Confirmation string `json:"confirmation,omitempty"`
	Applied      bool   `json:"applied"`
}

func (review MarkReview) validate() error {
	if review.Mode != "together" && review.Mode != "individual" || len(review.MarkIDs) == 0 {
		return errors.New("mark review requires a mode and at least one marked passage")
	}
	seen := map[string]bool{}
	for _, id := range review.MarkIDs {
		if strings.TrimSpace(id) == "" || seen[id] {
			return errors.New("mark review requires unique mark IDs")
		}
		seen[id] = true
	}
	return nil
}

func markSetKey(ids []string) string {
	sorted := slices.Clone(ids)
	slices.Sort(sorted)
	return DeterministicID("mark-review-set", sorted...)
}

// 仅在实际遮住的标记集合唯一对应时沿用分组卡的 ID，保留其排期和复习事件。
func (review MarkReview) variants(original []GeneratedVariant, config *ClozeGenerationConfig) ([]GeneratedVariant, error) {
	if err := review.validate(); err != nil {
		return nil, err
	}
	existing := map[string]string{}
	if config != nil {
		for _, variant := range original {
			var data struct {
				GroupIDs []string `json:"groupIDs"`
				Mode     string   `json:"mode"`
			}
			if err := json.Unmarshal(variant.Data, &data); err != nil {
				return nil, err
			}
			var hidden []string
			for _, occ := range config.Occlusions {
				selected := slices.ContainsFunc(occ.GroupIDs, func(id string) bool { return slices.Contains(data.GroupIDs, id) })
				if selected != (data.Mode == "showGroups") {
					hidden = append(hidden, occ.ID)
				}
			}
			key := markSetKey(hidden)
			if _, found := existing[key]; found {
				existing[key] = ""
			} else {
				existing[key] = variant.Key
			}
		}
	}
	groups := [][]string{review.MarkIDs}
	if review.Mode == "individual" {
		groups = make([][]string, 0, len(review.MarkIDs))
		for _, id := range review.MarkIDs {
			groups = append(groups, []string{id})
		}
	}
	variants := make([]GeneratedVariant, 0, len(groups))
	for _, ids := range groups {
		set := markSetKey(ids)
		key := existing[set]
		if config == nil && set == review.OriginalMarkSet && (review.Mode == "together" || len(review.MarkIDs) == 1) {
			key = original[0].Key
		}
		if key == "" {
			key = "marks:" + set
		}
		data, err := CanonicalJSON(map[string]any{"mode": "reviewMarks", "reviewMode": review.Mode, "occlusionIDs": ids})
		if err != nil {
			return nil, err
		}
		variants = append(variants, GeneratedVariant{Key: key, Data: data})
	}
	return variants, nil
}

func (store *Store) ChangeMarkReview(ctx context.Context, request MarkReviewRequest, prepare func() error) (MarkReviewResult, error) {
	result, err := store.markReviewPlan(ctx, request, false)
	if err != nil || request.Confirmation == "" || result.Applied || result.Confirmation == "" {
		return result, err
	}
	if prepare != nil {
		if err = prepare(); err != nil {
			return result, err
		}
	}
	// 正文事务可能同时触发卡源更新，因此在它完成后重新验证并原子提交。
	return store.markReviewPlan(ctx, request, true)
}

func (store *Store) markReviewPlan(ctx context.Context, request MarkReviewRequest, apply bool) (MarkReviewResult, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	var result MarkReviewResult
	if store.closed {
		return result, errors.New("flashcard store is closed")
	}
	if request.Mode != "together" || len(request.MarkIDs) > 0 {
		if err := request.MarkReview.validate(); err != nil {
			return result, err
		}
	}
	if request.UpdatedAt <= 0 || request.BlockID == "" || request.SourceID == "" {
		return result, errors.New("invalid mark review request")
	}
	signature, err := CanonicalJSON(request)
	if err != nil {
		return result, err
	}
	operationID := DeterministicID("change-mark-review", string(signature))
	if request.Confirmation != "" {
		if _, found, err := store.findAppliedOperationLocked(ctx, operationID); err != nil {
			return result, err
		} else if found {
			return MarkReviewResult{Applied: true}, nil
		}
	}
	revision, found, err := store.projection.CurrentEntity(ctx, EntityCardSource, request.SourceID)
	if err != nil {
		return result, err
	}
	if !found || revision.Deleted {
		return result, ErrEntityNotFound
	}
	var source CardSource
	if err = decodeStrictJSON(revision.Payload, &source); err != nil {
		return result, err
	}
	refs, err := store.projection.CardSourceReferences(ctx, source.ID)
	if err != nil {
		return result, err
	}
	if source.Status != "active" || len(refs) != 1 || refs[0].ID != source.PrimaryRefID ||
		refs[0].EntityID != request.BlockID || refs[0].EntityType != "block" || refs[0].Role != "content" {
		return result, nil
	}
	templateID := legacyQuickTemplateID
	switch {
	case source.SchemaID == legacyQuickSchemaID && source.SourceType == "block":
	case source.SchemaID == advancedSchemaID && source.SourceType == "cloze":
		templateID = advancedClozeTemplateID
	default:
		return result, nil
	}
	templateRev, found, err := store.projection.CurrentEntity(ctx, EntityCardTemplate, templateID)
	if err != nil {
		return result, err
	}
	if !found || templateRev.Deleted {
		return result, ErrEntityNotFound
	}
	var template CardTemplate
	if err = decodeStrictJSON(templateRev.Payload, &template); err != nil {
		return result, err
	}
	previousConfig := source.GenerationConfig
	source.GenerationConfig, err = updatedMarkReviewConfig(source, request.MarkReview)
	if err != nil || source.GenerationConfig == nil {
		return result, err
	}
	update := AdvancedSourceUpdateRequest{SourceID: source.ID, OperationID: operationID, UpdatedAt: request.UpdatedAt}
	mutations, cards, err := store.advancedCardMutations(ctx, update, source, template)
	if err != nil {
		return result, err
	}
	current, err := store.projection.cardRevisionsBySource(ctx, source.ID)
	if err != nil {
		return result, err
	}
	active := map[string]bool{}
	tokenParts := []string{revision.RevisionID, templateRev.RevisionID, request.BlockID, request.Mode, strconv.FormatInt(request.UpdatedAt, 10)}
	tokenParts = append(tokenParts, request.MarkIDs...)
	for _, rev := range current {
		var card Card
		if err = decodeStrictJSON(rev.Payload, &card); err != nil {
			return result, err
		}
		conflict, err := store.projection.CardHasUnresolvedConflict(ctx, card.ID)
		if err != nil {
			return result, err
		}
		if conflict {
			return result, ErrRevisionConflict
		}
		active[card.ID] = card.GenerationStatus == GenerationActive
		tokenParts = append(tokenParts, rev.RevisionID)
	}
	for _, id := range cards.Unchanged {
		if active[id] {
			result.Kept++
		}
	}
	var entering []string
	for _, m := range mutations {
		if m.EntityType != EntityCard {
			continue
		}
		var card Card
		if err = decodeStrictJSON(m.Payload, &card); err != nil {
			return result, err
		}
		if !active[card.ID] && card.GenerationStatus == GenerationActive {
			entering = append(entering, card.ID)
		}
		switch {
		case card.GenerationStatus == GenerationActive && m.RequireAbsent:
			result.Created++
		case card.GenerationStatus == GenerationActive:
			result.Kept++
		case active[card.ID]:
			result.Retired++
		}
	}
	token := DeterministicID("mark-review-confirmation", tokenParts...)
	if request.Confirmation == "" {
		result.Confirmation = token
		return result, nil
	}
	if token != request.Confirmation {
		return result, ErrRevisionConflict
	}
	if !apply {
		result.Confirmation = token
		return result, nil
	}
	if len(mutations) == 0 && bytes.Equal(previousConfig, source.GenerationConfig) {
		result.Applied = true
		return result, nil
	}
	payload, err := CanonicalJSON(source)
	if err != nil {
		return result, err
	}
	mutations = append(mutations, EntityMutation{EntityType: EntityCardSource, EntityID: source.ID,
		ExpectedRevisionID: revision.RevisionID, UpdatedAt: request.UpdatedAt, Payload: payload})
	memberships, err := store.markReviewMemberships(ctx, source.ID, entering, request.UpdatedAt)
	if err != nil {
		return result, err
	}
	if _, err = store.mutateEntitiesLocked(ctx, operationID, append(mutations, memberships...)); err != nil {
		return result, err
	}
	result.Applied = true
	return result, nil
}

// 新题进入原有活动卡共同加入的卡包。复用旧卡时保留其已有的单卡包含或排除设置。
func (store *Store) markReviewMemberships(ctx context.Context, sourceID string, entering []string, updatedAt int64) ([]EntityMutation, error) {
	if len(entering) == 0 {
		return nil, nil
	}
	rows, err := store.projection.db.QueryContext(ctx, `WITH active AS (
		SELECT id FROM cards WHERE source_id = ? AND generation_status = ?
	) SELECT m.review_set_id, s.legacy_deck_id <> '' FROM review_set_memberships m
		JOIN active ON active.id = m.card_id JOIN review_sets s ON s.id = m.review_set_id
		WHERE m.mode = ? AND NOT EXISTS (SELECT 1 FROM review_set_memberships ex
			WHERE ex.review_set_id = m.review_set_id AND ex.card_id = m.card_id AND ex.mode = ?)
		AND NOT EXISTS (SELECT 1 FROM entity_conflicts ec WHERE ec.resolved = 0 AND
			((ec.entity_type = ? AND ec.entity_id = m.id) OR (ec.entity_type = ? AND ec.entity_id = s.id)))
		GROUP BY m.review_set_id HAVING COUNT(DISTINCT m.card_id) = (SELECT COUNT(*) FROM active)
		ORDER BY m.review_set_id`, sourceID, GenerationActive, MembershipInclude, MembershipExclude, EntityReviewSetMembership, EntityReviewSet)
	if err != nil {
		return nil, err
	}
	type sharedSet struct {
		id     string
		legacy bool
	}
	var sets []sharedSet
	for rows.Next() {
		var set sharedSet
		if err = rows.Scan(&set.id, &set.legacy); err != nil {
			rows.Close()
			return nil, err
		}
		sets = append(sets, set)
	}
	rows.Close()
	if err = rows.Err(); err != nil {
		return nil, err
	}
	var mutations []EntityMutation
	for _, set := range sets {
		for _, cardID := range entering {
			_, revision, err := store.projection.currentReviewSetMembership(ctx, set.id, cardID)
			if err != nil {
				return nil, err
			}
			if revision != "" {
				continue
			}
			id := DeterministicID("review-set-membership", set.id, cardID)
			if set.legacy {
				id = DeterministicID("legacy-review-set-membership", set.id, cardID)
				if _, found, err := store.projection.CurrentEntity(ctx, EntityReviewSetMembership, id); err != nil {
					return nil, err
				} else if found {
					continue
				}
			}
			payload, err := CanonicalJSON(ReviewSetMembership{ID: id, ReviewSetID: set.id, CardID: cardID, Mode: MembershipInclude})
			if err != nil {
				return nil, err
			}
			mutations = append(mutations, EntityMutation{EntityType: EntityReviewSetMembership, EntityID: id,
				UpdatedAt: updatedAt, RequireAbsent: true, Payload: payload})
		}
	}
	return mutations, nil
}

func updatedMarkReviewConfig(source CardSource, review MarkReview) (json.RawMessage, error) {
	config := map[string]json.RawMessage{}
	raw := source.GenerationConfig
	if source.SourceType == "block" && !strings.HasPrefix(strings.TrimSpace(string(raw)), "{") {
		// 旧块卡还接受非对象配置，临时托管原值，以便移除标记后原样恢复。
		review.OriginalConfig = raw
	} else if err := json.Unmarshal(raw, &config); err != nil {
		return nil, err
	}
	if source.SourceType == "block" {
		previous, err := quickMarkReview(raw)
		if err != nil {
			return nil, err
		}
		if len(review.MarkIDs) == 0 {
			if previous == nil {
				return nil, nil
			}
			if len(previous.OriginalConfig) > 0 {
				return previous.OriginalConfig, nil
			}
			delete(config, "markReview")
			return CanonicalJSON(config)
		}
		review.OriginalMarkSet = markSetKey(review.MarkIDs)
		if previous != nil {
			review.OriginalConfig = previous.OriginalConfig
			if previous.OriginalMarkSet != "" {
				review.OriginalMarkSet = previous.OriginalMarkSet
			}
		}
	} else if len(review.MarkIDs) == 0 {
		return nil, nil
	}
	value, err := CanonicalJSON(review)
	if err != nil {
		return nil, err
	}
	config["markReview"] = value
	return CanonicalJSON(config)
}

func quickMarkReview(raw json.RawMessage) (*MarkReview, error) {
	var config struct {
		MarkReview *MarkReview `json:"markReview"`
	}
	// 旧块闪卡不使用生成配置的内容，也接受非对象的 JSON 值。
	if !strings.HasPrefix(strings.TrimSpace(string(raw)), "{") {
		return nil, nil
	}
	if err := json.Unmarshal(raw, &config); err != nil {
		return nil, err
	}
	return config.MarkReview, nil
}

// 已转换的块闪卡使用当前生成卡的卡包关系和排期。
func (p *Projection) markReviewQuickCards(ctx context.Context, sourceID string) ([]string, bool, error) {
	rev, found, err := p.CurrentEntity(ctx, EntityCardSource, sourceID)
	if err != nil || !found || rev.Deleted {
		return nil, false, err
	}
	var source CardSource
	if err = decodeStrictJSON(rev.Payload, &source); err != nil {
		return nil, false, err
	}
	review, err := quickMarkReview(source.GenerationConfig)
	if err != nil {
		return nil, false, err
	}
	if review == nil {
		return nil, false, nil
	}
	rows, err := p.db.QueryContext(ctx, "SELECT id FROM cards WHERE source_id=? AND generation_status=? ORDER BY id", sourceID, GenerationActive)
	if err != nil {
		return nil, false, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			return nil, false, err
		}
		ids = append(ids, id)
	}
	return ids, true, rows.Err()
}
