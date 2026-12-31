// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"
)

const maxCardSearchLimit = 1000000

var (
	// ErrReviewSetNotFound 表示指定的卡包不存在或已删除。
	ErrReviewSetNotFound = errors.New("flashcard review set was not found")
	errReviewSetConflict = errors.New("flashcard review set has an unresolved conflict")
)

// CardSearchOptions 控制管理查询是否包含不可复习状态。
type CardSearchOptions struct {
	// 学习入口排除待编辑卡片；管理查询仍能查看和修复这些卡片。
	ForStudy            bool     `json:"-"`
	Now                 int64    `json:"now"`
	IncludeInactive     bool     `json:"includeInactive"`
	IncludeSuspended    bool     `json:"includeSuspended"`
	IncludeBuried       bool     `json:"includeBuried"`
	IncludePaused       bool     `json:"includePaused"`
	IncludeConflicts    bool     `json:"includeConflicts"`
	IncludeReviewSetIDs bool     `json:"includeReviewSetIDs,omitempty"`
	GroupBySource       bool     `json:"groupBySource"`
	ReturnCards         bool     `json:"returnCards"`
	SortBy              string   `json:"sortBy,omitempty"`
	SortDescending      bool     `json:"sortDescending,omitempty"`
	OrderedCardIDs      []string `json:"orderedCardIDs,omitempty"`
	Limit               int      `json:"limit"`
	Offset              int      `json:"offset"`
	// 将内部查询限制在当前会话或管理页的卡片范围内。
	scopedCardIDsJSON string
	// 卡包摘要使用复习入口的冲突规则，同时保留待编辑卡的统计。
	reviewSummary bool
}

// CardSearchResult 返回卡片、共享复习状态和当前卡源配置。
type CardSearchResult struct {
	Card                  Card        `json:"card"`
	ReviewState           ReviewState `json:"reviewState"`
	SourceType            string      `json:"sourceType"`
	SourceStatus          string      `json:"sourceStatus"`
	SourcePriority        string      `json:"sourcePriority"`
	InheritedPriority     string      `json:"inheritedPriority"`
	DefaultPresetID       string      `json:"defaultPresetID"`
	ReviewSetIDs          []string    `json:"reviewSetIDs,omitempty"`
	CardTagIDs            []string    `json:"cardTagIDs"`
	SourceTagIDs          []string    `json:"sourceTagIDs"`
	EffectiveTagIDs       []string    `json:"effectiveTagIDs"`
	EffectivePriority     string      `json:"effectivePriority"`
	EffectivePresetID     string      `json:"effectivePresetID"`
	SourceNotebookID      string      `json:"sourceNotebookID,omitempty"`
	SourceRootID          string      `json:"sourceRootID,omitempty"`
	SourcePath            string      `json:"sourcePath,omitempty"`
	SourceAvailable       bool        `json:"sourceAvailable"`
	HasUnresolvedConflict *bool       `json:"hasUnresolvedConflict,omitempty"`
}

// ReviewSetCardPage 返回复习集合并成员后的稳定分页和未分页总数。
type ReviewSetCardPage struct {
	CardTotal *int               `json:"cardTotal,omitempty"`
	CardIDs   []string           `json:"cardIDs"`
	Cards     []CardSearchResult `json:"cards,omitempty"`
	Total     int                `json:"total"`
}

// ReviewSetSummary 返回复习集列表所需的成员和到期摘要。
type ReviewSetSummary struct {
	ReviewSetID string `json:"reviewSetID"`
	Cards       int    `json:"cards"`
	Due         int    `json:"due"`
	Included    int    `json:"included"`
	Excluded    int    `json:"excluded"`
}

type compiledQuery struct {
	sql  string
	args []any
}

const (
	primaryBlockNotebookSQL = `(SELECT metadata.notebook_id FROM card_source_refs primary_ref
		JOIN block_metadata metadata ON metadata.block_id = primary_ref.entity_id
		WHERE primary_ref.id = s.primary_ref_id AND primary_ref.entity_type = 'block' LIMIT 1)`
	primaryBlockRootSQL = `(SELECT metadata.root_id FROM card_source_refs primary_ref
		JOIN block_metadata metadata ON metadata.block_id = primary_ref.entity_id
		WHERE primary_ref.id = s.primary_ref_id AND primary_ref.entity_type = 'block' LIMIT 1)`
	primaryBlockPathSQL = `(SELECT metadata.path FROM card_source_refs primary_ref
		JOIN block_metadata metadata ON metadata.block_id = primary_ref.entity_id
		WHERE primary_ref.id = s.primary_ref_id AND primary_ref.entity_type = 'block' LIMIT 1)`
	documentPolicyPrioritySQL = `(SELECT policy.priority FROM card_source_refs primary_ref
		JOIN block_metadata source_metadata ON source_metadata.block_id = primary_ref.entity_id
		JOIN study_policies policy ON policy.scope_type = 'document' AND policy.priority <> ''
		WHERE primary_ref.id = s.primary_ref_id AND primary_ref.entity_type = 'block'
		AND (source_metadata.root_id = policy.scope_id OR
			source_metadata.path LIKE '%/' || policy.scope_id || '/%')
		ORDER BY CASE WHEN source_metadata.root_id = policy.scope_id THEN 2147483647
			ELSE instr(source_metadata.path, '/' || policy.scope_id || '/') END DESC LIMIT 1)`
	notebookPolicyPrioritySQL = `(SELECT policy.priority FROM card_source_refs primary_ref
		JOIN block_metadata source_metadata ON source_metadata.block_id = primary_ref.entity_id
		JOIN study_policies policy ON policy.scope_type = 'notebook' AND policy.scope_id = source_metadata.notebook_id
		WHERE primary_ref.id = s.primary_ref_id AND primary_ref.entity_type = 'block' LIMIT 1)`
	inheritedPrioritySQL = `COALESCE(NULLIF(s.priority, ''), NULLIF(` + documentPolicyPrioritySQL + `, ''),
		NULLIF(` + notebookPolicyPrioritySQL + `, ''), 'unset')`
	effectivePrioritySQL = `COALESCE(NULLIF(c.priority_override, ''), ` + inheritedPrioritySQL + `)`
	// 重新打开笔记本后，卡源和卡片可能仍保留上次复习时的缺失状态。只有本地已确认原文可用时才恢复显示。
	sourceAvailableSQL = `(` + cardTemplateReadySQL + ` AND ` + sourceReferencesReadySQL + ` AND COALESCE((SELECT availability.available FROM source_availability availability
		WHERE availability.source_id = c.source_id), c.generation_status <> 'orphaned' AND s.status <> 'orphaned'))`
	effectiveGenerationStatusSQL = `CASE WHEN s.status = 'deleted' THEN 'deleted'
		WHEN c.generation_status IN ('active', 'orphaned') THEN CASE WHEN ` + sourceAvailableSQL +
		` THEN 'active' ELSE 'orphaned' END ELSE c.generation_status END`
	sourceContentSQL = `COALESCE((SELECT group_concat(search_content.content, char(10))
		FROM card_source_refs content_ref
		JOIN block_search_content search_content ON search_content.block_id = content_ref.entity_id
		WHERE content_ref.source_id = c.source_id AND content_ref.entity_type = 'block'), '')`
	// SQLite 先按业务条件缩小范围，再按实体 ID 取修订，避免从实体类型开始遍历所有卡片和排期。
	cardSearchFromSQL = `FROM cards c
		CROSS JOIN entities ce ON ce.entity_type = ? AND ce.entity_id = c.id AND ce.deleted = 0
		JOIN review_states rs ON rs.card_id = c.id
		CROSS JOIN entities se ON se.entity_type = ? AND se.entity_id = rs.card_id AND se.deleted = 0
		JOIN card_sources s ON s.id = c.source_id`
)

var leechQuerySQL = fmt.Sprintf(`COALESCE((SELECT preset.leech_threshold > 0 AND rs.lapses >= preset.leech_threshold
	FROM scheduler_presets preset WHERE preset.id = %s), rs.lapses >= %d)`, effectivePresetSQL, defaultLeechThreshold)

var querySQLFields = map[string]string{
	"cardID":           "c.id",
	"sourceID":         "c.source_id",
	"templateID":       "c.template_id",
	"schemaID":         "s.schema_id",
	"sourceType":       "s.source_type",
	"generationStatus": effectiveGenerationStatusSQL,
	"reviewState":      "rs.state",
	"due":              "rs.due",
	"lastReview":       "COALESCE(rs.last_review, 0)",
	"createdAt":        "c.created_at",
	"updatedAt":        "c.updated_at",
	"reps":             "rs.reps",
	"lapses":           "rs.lapses",
	"leech":            leechQuerySQL,
	"stability":        "rs.stability",
	"difficulty":       "rs.difficulty",
	"suspended":        "rs.suspended",
	"editLater":        "(json_extract(ce.payload, '$.editLater') IS NOT NULL)",
	"flag":             "c.flag",
	"priority":         effectivePrioritySQL,
	"presetID":         effectivePresetSQL,
	"notebookID":       primaryBlockNotebookSQL,
	"rootID":           primaryBlockRootSQL,
	"path":             primaryBlockPathSQL,
	"content":          sourceContentSQL,
}

var numericQueryFields = map[string]struct{}{
	"due": {}, "lastReview": {}, "createdAt": {}, "updatedAt": {}, "reps": {}, "lapses": {}, "stability": {},
	"difficulty": {}, "flag": {},
}

var flashcardSearchSortColumns = map[string]string{
	"due": "rs.due", "reps": "rs.reps", "interval": "rs.scheduled_days",
	"difficulty": "rs.difficulty", "stability": "rs.stability", "createdAt": "c.created_at",
	"priority": "CASE " + effectivePrioritySQL + " WHEN 'paused' THEN 0 WHEN 'retaining' THEN 2 WHEN 'learning' THEN 3 WHEN 'exam' THEN 4 ELSE 1 END",
}

func cardSearchOrder(options CardSearchOptions) (string, error) {
	if options.SortBy == "" {
		if options.OrderedCardIDs != nil && !options.GroupBySource {
			return "card_order.position", nil
		}
		return "c.id", nil
	}
	column, valid := flashcardSearchSortColumns[options.SortBy]
	if !valid || options.GroupBySource {
		return "", errors.New("unsupported flashcard card sort")
	}
	if options.SortDescending {
		column += " DESC"
	}
	return column + ", c.id", nil
}

// SearchCards 使用受限 AST 查询业务投影，不接受调用方提供 SQL。
func (projection *Projection) SearchCards(ctx context.Context, query *QueryAST,
	options CardSearchOptions) ([]CardSearchResult, error) {
	if options.Now < 0 || options.Offset < 0 || options.Limit < 0 || options.Limit > maxCardSearchLimit ||
		len(options.OrderedCardIDs) > maxCardSearchLimit {
		return nil, errors.New("flashcard search options are invalid")
	}
	limit := options.Limit
	if limit == 0 {
		limit = maxCardSearchLimit
	}
	filterOptions := options
	var orderedCardIDs []string
	if options.SortBy == "" && !options.GroupBySource {
		orderedCardIDs = options.OrderedCardIDs
		filterOptions.OrderedCardIDs = nil
	}
	where, args, err := compileCardSearchFilter(query, filterOptions)
	if err != nil {
		return nil, err
	}
	order, err := cardSearchOrder(options)
	if err != nil {
		return nil, err
	}
	offset := options.Offset
	if options.GroupBySource {
		sourceIDs, sourceErr := projection.searchCardSourcePage(ctx, where, args, limit, offset)
		if sourceErr != nil {
			return nil, sourceErr
		}
		if len(sourceIDs) == 0 {
			return []CardSearchResult{}, nil
		}
		placeholders := make([]string, len(sourceIDs))
		for index, sourceID := range sourceIDs {
			placeholders[index] = "?"
			args = append(args, sourceID)
		}
		where = append(where, "c.source_id IN ("+strings.Join(placeholders, ", ")+")")
		limit = maxCardSearchLimit
		offset = 0
		order = "c.source_id, c.id"
	}
	cards, err := projection.searchCardsWithFilter(ctx, where, args, order, limit, offset, options.IncludeConflicts, orderedCardIDs)
	if err == nil && options.IncludeReviewSetIDs {
		err = projection.fillReviewSetIDs(ctx, cards, options)
	}
	return cards, err
}

// CountMatchingCards 使用卡片查询的同一组条件统计分页前的卡片数。
func (projection *Projection) CountMatchingCards(ctx context.Context, query *QueryAST, options CardSearchOptions) (int, []string, error) {
	where, args, err := compileCardSearchFilter(query, options)
	if err != nil {
		return 0, nil, err
	}
	rows, err := projection.db.QueryContext(ctx, `SELECT c.source_id, COUNT(*), MAX(`+effectiveGenerationStatusSQL+` = 'active') `+
		cardSearchFromSQL+` WHERE `+strings.Join(where, " AND ")+` GROUP BY c.source_id`,
		append([]any{EntityCard, EntityReviewState}, args...)...)
	if err != nil {
		return 0, nil, err
	}
	defer rows.Close()
	var total int
	var activeSources []string
	for rows.Next() {
		var sourceID string
		var count int
		var active bool
		if err = rows.Scan(&sourceID, &count, &active); err != nil {
			return 0, nil, err
		}
		total += count
		if active {
			activeSources = append(activeSources, sourceID)
		}
	}
	return total, activeSources, rows.Err()
}

func compileCardSearchFilter(query *QueryAST, options CardSearchOptions) ([]string, []any, error) {
	compiled := compiledQuery{sql: "1 = 1"}
	if query != nil {
		if err := query.Validate(); err != nil {
			return nil, nil, err
		}
		var err error
		compiled, err = compileQueryExpression(&query.Root, options.Now)
		if err != nil {
			return nil, nil, err
		}
	}
	where := []string{"(" + compiled.sql + ")"}
	args := append([]any(nil), compiled.args...)
	if options.scopedCardIDsJSON != "" {
		where = append(where, "c.id IN (SELECT value FROM json_each(?))")
		args = append(args, options.scopedCardIDsJSON)
	}
	if options.OrderedCardIDs != nil {
		if len(options.OrderedCardIDs) > maxCardSearchLimit {
			return nil, nil, errors.New("too many ordered flashcard IDs")
		}
		ids, err := json.Marshal(options.OrderedCardIDs)
		if err != nil {
			return nil, nil, err
		}
		where = append(where, "c.id IN (SELECT value FROM json_each(?))")
		args = append(args, string(ids))
	}
	if options.ForStudy {
		// 复习前会协调卡源修订，未成功恢复的卡片不能仅凭本地显示状态进入队列。
		where = append(where, "json_extract(ce.payload, '$.editLater') IS NULL", "s.status = 'active'", "c.generation_status = 'active'")
	}
	if !options.IncludeInactive {
		where = append(where, effectiveGenerationStatusSQL+" = ?")
		args = append(args, GenerationActive)
	}
	if !options.IncludeSuspended {
		where = append(where, "rs.suspended = 0")
	}
	if !options.IncludeBuried {
		where = append(where, "COALESCE(rs.buried_until, 0) <= ?")
		args = append(args, options.Now)
	}
	if !options.IncludePaused {
		where = append(where, effectivePrioritySQL+" <> 'paused'")
	}
	if !options.IncludeConflicts {
		conflict := unresolvedCardConflict(options.ForStudy || options.reviewSummary)
		eligible := "NOT " + conflict.sql
		if options.ForStudy {
			// 卡包冲突由卡包成员查询处理。只有此类冲突时，避免每张候选卡都遍历全部冲突记录。
			eligible = "(NOT EXISTS (SELECT 1 FROM entity_conflicts WHERE resolved = 0 AND entity_type <> 'reviewSet') OR " + eligible + ")"
		}
		where = append(where, eligible)
		args = append(args, conflict.args...)
	}
	return where, args, nil
}

func unresolvedCardConflict(forStudy bool) compiledQuery {
	presetFilter := ""
	if forStudy {
		presetFilter = " AND ec.entity_id NOT IN (SELECT entity_id FROM legacy_limit_conflicts WHERE entity_type = 'schedulerPreset')"
	}
	return compiledQuery{sql: `EXISTS (SELECT 1 FROM entity_conflicts ec
			WHERE ec.resolved = 0 AND (
				(ec.entity_type IN (?, ?) AND ec.entity_id = c.id) OR
				(ec.entity_type = ? AND ec.entity_id = c.source_id) OR
				(ec.entity_type = ? AND ec.entity_id = c.template_id) OR
				(ec.entity_type = ? AND ec.entity_id = s.schema_id) OR
				(ec.entity_type = ? AND ec.entity_id IN (
					SELECT ref.id FROM card_source_refs ref WHERE ref.source_id = c.source_id
				)) OR
				(ec.entity_type = ? AND ec.entity_id =
					` + effectivePresetSQL + presetFilter + `) OR
				(ec.entity_type = ? AND ec.entity_id IN (
					SELECT policy.id FROM study_policies policy
					JOIN card_source_refs primary_ref ON primary_ref.id = s.primary_ref_id
					LEFT JOIN block_metadata metadata ON metadata.block_id = primary_ref.entity_id
					WHERE (policy.scope_type = 'document' AND (policy.scope_id = metadata.root_id OR
						metadata.path LIKE '%/' || policy.scope_id || '/%')) OR
						(policy.scope_type = 'notebook' AND policy.scope_id = metadata.notebook_id)
				)) OR
				(ec.entity_type = ? AND ec.entity_id IN (
					SELECT assignment.id FROM tag_assignments assignment
					WHERE (assignment.target_type = 'card' AND assignment.target_id = c.id) OR
						(assignment.target_type = 'source' AND assignment.target_id = c.source_id)
				)) OR
				(ec.entity_type = ? AND ec.entity_id IN (
					WITH RECURSIVE assigned_tags(id) AS (
						SELECT assignment.tag_id FROM tag_assignments assignment
						WHERE (assignment.target_type = 'card' AND assignment.target_id = c.id) OR
							(assignment.target_type = 'source' AND assignment.target_id = c.source_id)
						UNION
						SELECT tag.parent_id FROM tags tag JOIN assigned_tags child ON tag.id = child.id
						WHERE tag.parent_id <> ''
					) SELECT id FROM assigned_tags
				))
			))`, args: []any{EntityCard, EntityReviewState, EntityCardSource, EntityCardTemplate, EntityCardSchema,
		EntityCardSourceRef, EntitySchedulerPreset, EntityStudyPolicy, EntityTagAssignment, EntityTag}}
}

func (projection *Projection) searchCardSourcePage(ctx context.Context, where []string, args []any,
	limit, offset int) ([]string, error) {
	statement := `SELECT DISTINCT c.source_id ` + cardSearchFromSQL + ` WHERE ` + strings.Join(where, " AND ") +
		` ORDER BY c.source_id LIMIT ? OFFSET ?`
	queryArgs := append([]any{EntityCard, EntityReviewState}, args...)
	queryArgs = append(queryArgs, limit, offset)
	rows, err := projection.db.QueryContext(ctx, statement, queryArgs...)
	if err != nil {
		return nil, fmt.Errorf("search flashcard source groups: %w", err)
	}
	defer rows.Close()
	ret := []string{}
	for rows.Next() {
		var sourceID string
		if err = rows.Scan(&sourceID); err != nil {
			return nil, fmt.Errorf("scan flashcard source group: %w", err)
		}
		ret = append(ret, sourceID)
	}
	if err = rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate flashcard source groups: %w", err)
	}
	return ret, nil
}

func cardSearchFrom(orderedCardIDs []string) (string, []any, error) {
	from := cardSearchFromSQL
	args := []any{EntityCard, EntityReviewState}
	if orderedCardIDs != nil {
		ids, err := json.Marshal(orderedCardIDs)
		if err != nil {
			return "", nil, err
		}
		from += ` JOIN (SELECT value AS card_id, MIN(key) AS position FROM json_each(?) GROUP BY value) card_order
			ON card_order.card_id = c.id`
		args = append(args, string(ids))
	}
	return from, args, nil
}

func (projection *Projection) searchCardsWithFilter(ctx context.Context, where []string, args []any, order string,
	limit, offset int, includeConflicts bool, orderedCardIDs []string) ([]CardSearchResult, error) {
	conflict := compiledQuery{sql: "NULL"}
	if includeConflicts {
		conflict = unresolvedCardConflict(false)
	}
	from, fromArgs, err := cardSearchFrom(orderedCardIDs)
	if err != nil {
		return nil, err
	}
	queryArgs := append(conflict.args, fromArgs...)
	statement := `SELECT ce.payload, se.payload, s.source_type, s.status, s.priority, ` + inheritedPrioritySQL +
		`, ` + sourcePresetSQL + `, ` + effectivePrioritySQL + `, COALESCE(` + primaryBlockNotebookSQL +
		`, ''), COALESCE(` + primaryBlockPathSQL + `, ''), COALESCE(` + primaryBlockRootSQL + `, ''), ` +
		sourceAvailableSQL + ", " + conflict.sql + `,
		COALESCE((SELECT json_group_array(tag_id) FROM (
			SELECT ta.tag_id FROM tag_assignments ta WHERE ta.target_type = 'card' AND ta.target_id = c.id
			ORDER BY ta.tag_id
		)), '[]'),
		COALESCE((SELECT json_group_array(tag_id) FROM (
			SELECT ta.tag_id FROM tag_assignments ta WHERE ta.target_type = 'source' AND ta.target_id = c.source_id
			ORDER BY ta.tag_id
		)), '[]')
		` + from + ` WHERE ` + strings.Join(where, " AND ") + ` ORDER BY ` + order + ` LIMIT ? OFFSET ?`
	queryArgs = append(queryArgs, args...)
	queryArgs = append(queryArgs, limit, offset)
	rows, err := projection.db.QueryContext(ctx, statement, queryArgs...)
	if err != nil {
		return nil, fmt.Errorf("search flashcards: %w", err)
	}
	defer rows.Close()
	var ret []CardSearchResult
	for rows.Next() {
		var cardPayload, statePayload []byte
		var cardTagIDs, sourceTagIDs []byte
		var result CardSearchResult
		if err = rows.Scan(&cardPayload, &statePayload, &result.SourceType, &result.SourceStatus, &result.SourcePriority,
			&result.InheritedPriority, &result.DefaultPresetID, &result.EffectivePriority,
			&result.SourceNotebookID, &result.SourcePath, &result.SourceRootID, &result.SourceAvailable,
			&result.HasUnresolvedConflict, &cardTagIDs, &sourceTagIDs); err != nil {
			return nil, fmt.Errorf("scan flashcard search result: %w", err)
		}
		if err = decodeStrictJSON(cardPayload, &result.Card); err != nil {
			return nil, err
		}
		if err = decodeStrictJSON(statePayload, &result.ReviewState); err != nil {
			return nil, err
		}
		if result.SourceStatus == "deleted" {
			result.Card.GenerationStatus = GenerationDeleted
		} else if result.SourceAvailable {
			if result.SourceStatus == "orphaned" {
				result.SourceStatus = "active"
			}
			if result.Card.GenerationStatus == GenerationOrphaned {
				result.Card.GenerationStatus = GenerationActive
			}
		} else if result.Card.GenerationStatus == GenerationActive {
			result.Card.GenerationStatus = GenerationOrphaned
		}
		if err = decodeStrictJSON(cardTagIDs, &result.CardTagIDs); err != nil {
			return nil, err
		}
		if err = decodeStrictJSON(sourceTagIDs, &result.SourceTagIDs); err != nil {
			return nil, err
		}
		result.EffectiveTagIDs = mergeSortedStringSets(result.CardTagIDs, result.SourceTagIDs)
		result.EffectivePresetID = result.Card.PresetOverrideID
		if result.EffectivePresetID == "" {
			result.EffectivePresetID = result.DefaultPresetID
		}
		ret = append(ret, result)
	}
	if err = rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate flashcard search results: %w", err)
	}
	return ret, nil
}

func mergeSortedStringSets(sets ...[]string) []string {
	values := map[string]struct{}{}
	for _, set := range sets {
		for _, value := range set {
			values[value] = struct{}{}
		}
	}
	ret := make([]string, 0, len(values))
	for value := range values {
		ret = append(ret, value)
	}
	sort.Strings(ret)
	return ret
}

// ReviewSetCardIDs 计算动态命中与手动成员，并始终让排除项优先。
func (projection *Projection) ReviewSetCardIDs(ctx context.Context, reviewSetID string,
	options CardSearchOptions) ([]string, error) {
	page, err := projection.ReviewSetCardPage(ctx, reviewSetID, options)
	return page.CardIDs, err
}

func (result CardSearchResult) isStudyEligible(now int64) bool {
	return result.Card.GenerationStatus == GenerationActive && result.Card.EditLater == nil &&
		!result.ReviewState.Suspended && result.ReviewState.BuriedUntil <= now && result.EffectivePriority != "paused"
}

// 仅对当前页解析卡包归属，动态查询和手动排除沿用卡包预览规则。
func (projection *Projection) fillReviewSetIDs(ctx context.Context, cards []CardSearchResult, options CardSearchOptions) error {
	if len(cards) == 0 {
		return nil
	}
	ids := make([]string, len(cards))
	byID := make(map[string]*CardSearchResult, len(cards))
	for i := range cards {
		ids[i] = cards[i].Card.ID
		byID[ids[i]] = &cards[i]
	}
	encoded, err := json.Marshal(ids)
	if err != nil {
		return err
	}
	options.scopedCardIDsJSON = string(encoded)
	options.IncludeReviewSetIDs = false
	options.GroupBySource, options.ReturnCards = false, false
	options.Limit, options.Offset = 0, 0
	options.SortBy, options.SortDescending, options.OrderedCardIDs = "", false, nil
	rows, err := projection.db.QueryContext(ctx, `SELECT id FROM review_sets
		WHERE length(query_ast) > 0 OR id IN (SELECT review_set_id FROM review_set_memberships
			WHERE card_id IN (SELECT value FROM json_each(?)) AND mode = ?)
		ORDER BY name, id`, options.scopedCardIDsJSON, MembershipInclude)
	if err != nil {
		return err
	}
	defer rows.Close()
	var sets []string
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			return err
		}
		sets = append(sets, id)
	}
	if err = rows.Err(); err != nil {
		return err
	}
	eligible := reviewSetCandidates(cards)
	for _, id := range sets {
		page, err := projection.reviewSetCardPageWithEligible(ctx, id, nil, options, eligible)
		if errors.Is(err, errReviewSetConflict) || errors.Is(err, ErrReviewSetNotFound) {
			continue
		}
		if err != nil {
			return err
		}
		for _, cardID := range page.CardIDs {
			card := byID[cardID]
			card.ReviewSetIDs = append(card.ReviewSetIDs, id)
		}
	}
	return nil
}

type reviewSetCandidate struct {
	cardID   string
	sourceID string
	due      bool
}

func reviewSetCandidates(cards []CardSearchResult) []reviewSetCandidate {
	items := make([]reviewSetCandidate, len(cards))
	for i := range cards {
		items[i] = reviewSetCandidate{cardID: cards[i].Card.ID, sourceID: cards[i].Card.SourceID}
	}
	return items
}

// 先按管理查询相同的条件和顺序选出 ID。计算集合、计数和分组时无需解码卡片内容和标签。
func (projection *Projection) queryReviewSetCandidates(ctx context.Context, query *QueryAST,
	options CardSearchOptions, countDue bool) ([]reviewSetCandidate, error) {
	if options.Now < 0 || len(options.OrderedCardIDs) > maxCardSearchLimit {
		return nil, errors.New("flashcard search options are invalid")
	}
	order, err := cardSearchOrder(options)
	if err != nil {
		return nil, err
	}
	var ordered []string
	if options.SortBy == "" && !options.GroupBySource {
		ordered, options.OrderedCardIDs = options.OrderedCardIDs, nil
	}
	where, args, err := compileCardSearchFilter(query, options)
	if err != nil {
		return nil, err
	}
	from, queryArgs, err := cardSearchFrom(ordered)
	if err != nil {
		return nil, err
	}
	due := "0"
	if countDue {
		// 摘要只查询活跃卡，暂停、搁置和待编辑卡仍计入成员总数。
		due = `rs.due <= ? AND rs.suspended = 0 AND COALESCE(rs.buried_until, 0) <= ? AND ` +
			effectivePrioritySQL + ` <> 'paused' AND json_extract(ce.payload, '$.editLater') IS NULL`
		queryArgs = append([]any{options.Now, options.Now}, queryArgs...)
	}
	statement := "SELECT c.id, c.source_id, " + due + " " + from + " WHERE " + strings.Join(where, " AND ") +
		" ORDER BY " + order + " LIMIT ?"
	queryArgs = append(queryArgs, args...)
	rows, err := projection.db.QueryContext(ctx, statement, append(queryArgs, maxCardSearchLimit)...)
	if err != nil {
		return nil, fmt.Errorf("query flashcard review set candidates: %w", err)
	}
	defer rows.Close()
	items := []reviewSetCandidate{}
	for rows.Next() {
		var item reviewSetCandidate
		if err = rows.Scan(&item.cardID, &item.sourceID, &item.due); err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

// ReviewSetSummaries 批量计算复习集列表摘要，跳过因冲突无法复习的复习集。
func (projection *Projection) ReviewSetSummaries(ctx context.Context, reviewSetIDs []string,
	now int64) (map[string]ReviewSetSummary, error) {
	if now <= 0 || len(reviewSetIDs) > 1000 {
		return nil, errors.New("flashcard review set summary request is invalid")
	}
	seen := make(map[string]struct{}, len(reviewSetIDs))
	for _, reviewSetID := range reviewSetIDs {
		if strings.TrimSpace(reviewSetID) == "" {
			return nil, errors.New("flashcard review set ID is required")
		}
		if _, duplicate := seen[reviewSetID]; duplicate {
			return nil, fmt.Errorf("duplicate flashcard review set [%s]", reviewSetID)
		}
		seen[reviewSetID] = struct{}{}
	}
	options := CardSearchOptions{Now: now, IncludeSuspended: true, IncludeBuried: true, IncludePaused: true, reviewSummary: true}
	eligibleResults, err := projection.queryReviewSetCandidates(ctx, nil, options, true)
	if err != nil {
		return nil, err
	}
	dueCardIDs := make(map[string]struct{}, len(eligibleResults))
	for _, result := range eligibleResults {
		if result.due {
			dueCardIDs[result.cardID] = struct{}{}
		}
	}
	ret := make(map[string]ReviewSetSummary, len(reviewSetIDs))
	for _, reviewSetID := range reviewSetIDs {
		page, pageErr := projection.reviewSetCardPageWithEligible(ctx, reviewSetID, nil, options,
			eligibleResults)
		if errors.Is(pageErr, errReviewSetConflict) {
			continue
		}
		if pageErr != nil {
			return nil, pageErr
		}
		summary := ReviewSetSummary{ReviewSetID: reviewSetID, Cards: page.Total}
		for _, cardID := range page.CardIDs {
			if _, due := dueCardIDs[cardID]; due {
				summary.Due++
			}
		}
		if err = projection.db.QueryRowContext(ctx, `SELECT
			COALESCE(SUM(CASE WHEN membership.mode = ? THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN membership.mode = ? THEN 1 ELSE 0 END), 0)
			FROM review_set_memberships membership JOIN cards c ON c.id = membership.card_id
			WHERE membership.review_set_id = ?
			AND NOT EXISTS (SELECT 1 FROM entity_conflicts conflict WHERE conflict.entity_type = ?
				AND conflict.entity_id = membership.id AND conflict.resolved = 0)`, MembershipInclude,
			MembershipExclude, reviewSetID, EntityReviewSetMembership).Scan(&summary.Included, &summary.Excluded); err != nil {
			return nil, fmt.Errorf("summarize flashcard review set memberships: %w", err)
		}
		ret[reviewSetID] = summary
	}
	return ret, nil
}

// ReviewSetCardPage 计算动态命中和手动关系后再分页，保证偏移不会改变集合语义。
func (projection *Projection) ReviewSetCardPage(ctx context.Context, reviewSetID string,
	options CardSearchOptions) (ReviewSetCardPage, error) {
	return projection.ReviewSetCardPageWithQuery(ctx, reviewSetID, nil, options)
}

// ReviewSetCardPageWithQuery 先计算复习集成员，再应用管理查询并分页。
func (projection *Projection) ReviewSetCardPageWithQuery(ctx context.Context, reviewSetID string, query *QueryAST,
	options CardSearchOptions) (ReviewSetCardPage, error) {
	page, err := projection.reviewSetCardPageWithEligible(ctx, reviewSetID, query, options, nil)
	if err != nil || !options.ReturnCards || len(page.CardIDs) == 0 {
		return page, err
	}
	// 仅为当前页加载完整卡片，保留分组、多条件排序和显式卡片顺序。
	options.GroupBySource, options.SortBy, options.SortDescending = false, "", false
	options.OrderedCardIDs = page.CardIDs
	options.Limit, options.Offset = 0, 0
	page.Cards, err = projection.SearchCards(ctx, nil, options)
	return page, err
}

func (projection *Projection) reviewSetCardPageWithEligible(ctx context.Context, reviewSetID string, query *QueryAST,
	options CardSearchOptions, eligibleResults []reviewSetCandidate) (ReviewSetCardPage, error) {
	if options.Offset < 0 || options.Limit < 0 || options.Limit > maxCardSearchLimit {
		return ReviewSetCardPage{}, errors.New("flashcard review set page options are invalid")
	}
	revision, found, err := projection.CurrentEntity(ctx, EntityReviewSet, reviewSetID)
	if err != nil {
		return ReviewSetCardPage{}, err
	}
	if !found || revision.Deleted {
		return ReviewSetCardPage{}, ErrReviewSetNotFound
	}
	if !options.IncludeConflicts {
		conflicted, conflictErr := projection.entityHasUnresolvedConflict(ctx, EntityReviewSet, reviewSetID)
		if conflictErr != nil {
			return ReviewSetCardPage{}, conflictErr
		}
		if conflicted && (options.ForStudy || options.reviewSummary) {
			var limitsOnly bool
			if err = projection.db.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM legacy_limit_conflicts
				WHERE entity_type = ? AND entity_id = ?)`, EntityReviewSet, reviewSetID).Scan(&limitsOnly); err != nil {
				return ReviewSetCardPage{}, err
			}
			conflicted = !limitsOnly
		}
		if conflicted {
			return ReviewSetCardPage{}, errReviewSetConflict
		}
	}
	var reviewSet ReviewSet
	if err = decodeStrictJSON(revision.Payload, &reviewSet); err != nil {
		return ReviewSetCardPage{}, err
	}
	if _, err = cardSearchOrder(options); err != nil {
		return ReviewSetCardPage{}, err
	}
	setOptions := options
	setOptions.GroupBySource = false
	setOptions.Limit = 0
	setOptions.Offset = 0
	filterOptions := setOptions
	filterOptions.SortBy = ""
	filterOptions.SortDescending = false
	if eligibleResults == nil || options.SortBy != "" || options.OrderedCardIDs != nil {
		eligibleResults, err = projection.queryReviewSetCandidates(ctx, nil, setOptions, false)
		if err != nil {
			return ReviewSetCardPage{}, err
		}
	}
	eligible := make(map[string]struct{}, len(eligibleResults))
	for _, result := range eligibleResults {
		eligible[result.cardID] = struct{}{}
	}
	selected := map[string]struct{}{}
	if len(reviewSet.QueryAST) != 0 {
		query, parseErr := ParseQueryAST(reviewSet.QueryAST)
		if parseErr != nil {
			return ReviewSetCardPage{}, parseErr
		}
		dynamicResults, searchErr := projection.queryReviewSetCandidates(ctx, &query, filterOptions, false)
		if searchErr != nil {
			return ReviewSetCardPage{}, searchErr
		}
		for _, result := range dynamicResults {
			selected[result.cardID] = struct{}{}
		}
	}
	membershipSQL := `SELECT membership.card_id, membership.mode,
		EXISTS(SELECT 1 FROM entity_conflicts conflict WHERE conflict.entity_type = ?
			AND conflict.entity_id = membership.id AND conflict.resolved = 0)
		FROM review_set_memberships membership WHERE membership.review_set_id = ?`
	membershipArgs := []any{EntityReviewSetMembership, reviewSetID}
	if options.scopedCardIDsJSON != "" {
		membershipSQL += " AND membership.card_id IN (SELECT value FROM json_each(?))"
		membershipArgs = append(membershipArgs, options.scopedCardIDsJSON)
	}
	rows, err := projection.db.QueryContext(ctx, membershipSQL+" ORDER BY membership.card_id", membershipArgs...)
	if err != nil {
		return ReviewSetCardPage{}, fmt.Errorf("query review set memberships: %w", err)
	}
	excluded := map[string]struct{}{}
	conflictedMemberships := map[string]struct{}{}
	for rows.Next() {
		var cardID string
		var mode MembershipMode
		var conflicted bool
		if err = rows.Scan(&cardID, &mode, &conflicted); err != nil {
			_ = rows.Close()
			return ReviewSetCardPage{}, fmt.Errorf("scan review set membership: %w", err)
		}
		if conflicted && !options.IncludeConflicts {
			conflictedMemberships[cardID] = struct{}{}
			delete(selected, cardID)
			continue
		}
		if mode == MembershipExclude {
			excluded[cardID] = struct{}{}
			delete(selected, cardID)
		} else if _, available := eligible[cardID]; available {
			selected[cardID] = struct{}{}
		}
	}
	if err = rows.Close(); err != nil {
		return ReviewSetCardPage{}, err
	}
	for cardID := range excluded {
		delete(selected, cardID)
	}
	for cardID := range conflictedMemberships {
		delete(selected, cardID)
	}
	if query != nil {
		filteredResults, searchErr := projection.queryReviewSetCandidates(ctx, query, filterOptions, false)
		if searchErr != nil {
			return ReviewSetCardPage{}, searchErr
		}
		filtered := make(map[string]struct{}, len(filteredResults))
		for _, result := range filteredResults {
			filtered[result.cardID] = struct{}{}
		}
		for cardID := range selected {
			if _, matched := filtered[cardID]; !matched {
				delete(selected, cardID)
			}
		}
	}
	ret := make([]string, 0, len(selected))
	if options.SortBy != "" || options.OrderedCardIDs != nil && !options.GroupBySource {
		for _, card := range eligibleResults {
			if _, included := selected[card.cardID]; included {
				ret = append(ret, card.cardID)
			}
		}
	} else {
		for cardID := range selected {
			if _, available := eligible[cardID]; available {
				ret = append(ret, cardID)
			}
		}
		sort.Strings(ret)
	}
	if options.GroupBySource {
		cardsBySource := map[string][]string{}
		sourceByCard := make(map[string]string, len(eligibleResults))
		for _, result := range eligibleResults {
			sourceByCard[result.cardID] = result.sourceID
		}
		for _, cardID := range ret {
			sourceID := sourceByCard[cardID]
			if sourceID != "" {
				cardsBySource[sourceID] = append(cardsBySource[sourceID], cardID)
			}
		}
		sourceIDs := make([]string, 0, len(cardsBySource))
		for sourceID := range cardsBySource {
			sourceIDs = append(sourceIDs, sourceID)
		}
		sort.Strings(sourceIDs)
		total := len(sourceIDs)
		start := min(options.Offset, total)
		end := total
		if options.Limit > 0 {
			end = min(start+options.Limit, total)
		}
		var page []string
		for _, sourceID := range sourceIDs[start:end] {
			page = append(page, cardsBySource[sourceID]...)
		}
		cardTotal := len(ret)
		return ReviewSetCardPage{CardIDs: page, Total: total, CardTotal: &cardTotal}, nil
	}
	total := len(ret)
	start := min(options.Offset, total)
	end := total
	if options.Limit > 0 {
		end = min(start+options.Limit, total)
	}
	return ReviewSetCardPage{CardIDs: append([]string(nil), ret[start:end]...), Total: total}, nil
}

func compileQueryExpression(expression *QueryExpression, now int64) (compiledQuery, error) {
	switch expression.Operator {
	case QueryMatchAll:
		return compiledQuery{sql: "1 = 1"}, nil
	case QueryAnd, QueryOr:
		operator := " AND "
		if expression.Operator == QueryOr {
			operator = " OR "
		}
		parts := make([]string, 0, len(expression.Children))
		var args []any
		for index := range expression.Children {
			child, err := compileQueryExpression(&expression.Children[index], now)
			if err != nil {
				return compiledQuery{}, err
			}
			parts = append(parts, "("+child.sql+")")
			args = append(args, child.args...)
		}
		return compiledQuery{sql: strings.Join(parts, operator), args: args}, nil
	case QueryNot:
		child, err := compileQueryExpression(&expression.Children[0], now)
		if err != nil {
			return compiledQuery{}, err
		}
		return compiledQuery{sql: "NOT (" + child.sql + ")", args: child.args}, nil
	case QueryPredicate:
		return compileQueryPredicate(expression, now)
	default:
		return compiledQuery{}, fmt.Errorf("unsupported flashcard query operator [%s]", expression.Operator)
	}
}

func compileQueryPredicate(expression *QueryExpression, now int64) (compiledQuery, error) {
	if expression.Field == "tagID" {
		return compileTagPredicate(expression)
	}
	if expression.Field == "blockID" || expression.Field == "primaryBlockID" {
		return compileBlockPredicate(expression)
	}
	if expression.Field == "content" {
		return compileContentPredicate(expression)
	}
	if expression.Field == "retrievability" {
		return compileRetrievabilityPredicate(expression, now)
	}
	if expression.Field == "buried" {
		value, err := decodeQueryBool(expression.Value)
		if err != nil {
			return compiledQuery{}, err
		}
		if expression.Comparator == QueryNotEqual {
			value = !value
		}
		operator := ">"
		if !value {
			operator = "<="
		}
		return compiledQuery{sql: "COALESCE(rs.buried_until, 0) " + operator + " ?", args: []any{now}}, nil
	}
	column, found := querySQLFields[expression.Field]
	if !found {
		return compiledQuery{}, fmt.Errorf("unsupported projected flashcard query field [%s]", expression.Field)
	}
	if expression.Comparator == QueryExists {
		empty := "''"
		if expression.Field == "priority" {
			empty = "'unset'"
		}
		return compiledQuery{sql: column + " <> " + empty}, nil
	}
	values, err := decodeQueryValues(expression.Value, expression.Comparator == QueryIn ||
		expression.Comparator == QueryNotIn)
	if err != nil {
		return compiledQuery{}, err
	}
	for index, value := range values {
		if _, numeric := numericQueryFields[expression.Field]; numeric {
			number, numberErr := queryNumber(value)
			if numberErr != nil {
				return compiledQuery{}, fmt.Errorf("flashcard query field [%s] requires a number", expression.Field)
			}
			values[index] = number
		} else if expression.Field == "suspended" || expression.Field == "editLater" || expression.Field == "leech" {
			boolean, booleanErr := queryBool(value)
			if booleanErr != nil {
				return compiledQuery{}, fmt.Errorf("flashcard %s query requires a boolean", expression.Field)
			}
			values[index] = boolean
		} else {
			text, textOK := value.(string)
			if !textOK {
				return compiledQuery{}, fmt.Errorf("flashcard query field [%s] requires text", expression.Field)
			}
			values[index] = text
		}
	}
	// 多个卡包合并后的卡片 ID 可能超过 SQLite 的绑定参数上限，校验类型后将整个数组作为一个参数传入。
	if expression.Field == "cardID" && expression.Comparator == QueryIn {
		return compiledQuery{sql: "c.id IN (SELECT value FROM json_each(?))", args: []any{string(expression.Value)}}, nil
	}
	// 文档管理先按根块定位主引用，避免逐卡查询位置。否定条件保留原有的空位置语义。
	if expression.Field == "rootID" && (expression.Comparator == QueryEqual || expression.Comparator == QueryIn) {
		comparison, err := compileColumnComparison("metadata.root_id", expression.Comparator, values)
		if err != nil {
			return compiledQuery{}, err
		}
		return compiledQuery{sql: `c.source_id IN (SELECT src.id FROM block_metadata metadata
			CROSS JOIN card_source_refs ref ON ref.entity_type = 'block' AND ref.entity_id = metadata.block_id
			JOIN card_sources src ON src.primary_ref_id = ref.id
			WHERE ` + comparison.sql + ")", args: comparison.args}, nil
	}
	return compileColumnComparison(column, expression.Comparator, values)
}

func compileContentPredicate(expression *QueryExpression) (compiledQuery, error) {
	values, err := decodeQueryValues(expression.Value, false)
	if err != nil {
		return compiledQuery{}, err
	}
	text, ok := values[0].(string)
	if !ok {
		return compiledQuery{}, errors.New("flashcard content query requires text")
	}
	if !flashcardFTSAvailable || len([]rune(text)) < 3 {
		return compileColumnComparison(sourceContentSQL, QueryContains, values)
	}
	phrase := `"` + strings.ReplaceAll(text, `"`, `""`) + `"`
	return compiledQuery{sql: `EXISTS (SELECT 1 FROM card_source_refs content_ref
		JOIN block_search_fts ON block_search_fts.block_id = content_ref.entity_id
		WHERE content_ref.source_id = c.source_id AND content_ref.entity_type = 'block'
		AND block_search_fts MATCH ?)`, args: []any{phrase}}, nil
}

func compileRetrievabilityPredicate(expression *QueryExpression, now int64) (compiledQuery, error) {
	values, err := decodeQueryValues(expression.Value, false)
	if err != nil {
		return compiledQuery{}, err
	}
	number, err := queryNumber(values[0])
	if err != nil {
		return compiledQuery{}, errors.New("flashcard retrievability query requires a number")
	}
	comparison, err := compileColumnComparison(
		"flashcard_retrievability(rs.state, COALESCE(rs.last_review, 0), rs.stability, ?)",
		expression.Comparator, []any{number})
	if err != nil {
		return compiledQuery{}, err
	}
	comparison.args = append([]any{now}, comparison.args...)
	return comparison, nil
}

func projectedRetrievability(state string, lastReview int64, stability float64, now int64) float64 {
	if state == "new" || stability <= 0 || lastReview <= 0 {
		return 0
	}
	elapsedDays := math.Max(0, float64(now-lastReview)/86400000)
	decay := -0.5
	factor := math.Pow(0.9, 1/decay) - 1
	return math.Pow(1+factor*elapsedDays/stability, decay)
}

func compileTagPredicate(expression *QueryExpression) (compiledQuery, error) {
	values, err := decodeQueryValues(expression.Value, expression.Comparator == QueryIn ||
		expression.Comparator == QueryNotIn)
	if err != nil {
		return compiledQuery{}, err
	}
	for _, value := range values {
		if _, ok := value.(string); !ok {
			return compiledQuery{}, errors.New("flashcard tag query requires text IDs")
		}
	}
	targetMatch := `((ta.target_type = 'card' AND ta.target_id = c.id) OR
		(ta.target_type = 'source' AND ta.target_id = c.source_id))`
	if expression.Comparator == QueryDescendantOf {
		return compiledQuery{
			sql: `EXISTS (WITH RECURSIVE tag_tree(id) AS (
				SELECT ? UNION SELECT t.id FROM tags t JOIN tag_tree p ON t.parent_id = p.id
			) SELECT 1 FROM tag_assignments ta JOIN tag_tree tt ON tt.id = ta.tag_id WHERE ` + targetMatch + `)`,
			args: values,
		}, nil
	}
	comparator := expression.Comparator
	negated := comparator == QueryNotEqual || comparator == QueryNotIn
	if comparator == QueryNotEqual {
		comparator = QueryEqual
	} else if comparator == QueryNotIn {
		comparator = QueryIn
	}
	comparison, err := compileColumnComparison("ta.tag_id", comparator, values)
	if err != nil {
		return compiledQuery{}, err
	}
	exists := "EXISTS"
	if negated {
		exists = "NOT EXISTS"
	}
	return compiledQuery{
		sql:  exists + " (SELECT 1 FROM tag_assignments ta WHERE " + targetMatch + " AND " + comparison.sql + ")",
		args: comparison.args,
	}, nil
}

func compileBlockPredicate(expression *QueryExpression) (compiledQuery, error) {
	values, err := decodeQueryValues(expression.Value, expression.Comparator == QueryIn ||
		expression.Comparator == QueryNotIn)
	if err != nil {
		return compiledQuery{}, err
	}
	for _, value := range values {
		if _, ok := value.(string); !ok {
			return compiledQuery{}, errors.New("flashcard block query requires text IDs")
		}
	}
	comparator := expression.Comparator
	negated := comparator == QueryNotEqual || comparator == QueryNotIn
	if comparator == QueryNotEqual {
		comparator = QueryEqual
	} else if comparator == QueryNotIn {
		comparator = QueryIn
	}
	comparison, err := compileColumnComparison("ref.entity_id", comparator, values)
	if err != nil {
		return compiledQuery{}, err
	}
	operator := " IN "
	if negated {
		operator = " NOT IN "
	}
	if expression.Field == "primaryBlockID" {
		return compiledQuery{sql: "c.source_id" + operator + `(SELECT src.id FROM card_source_refs ref
			JOIN card_sources src ON src.primary_ref_id = ref.id AND src.id = ref.source_id
			WHERE ref.entity_type = 'block' AND ` + comparison.sql + ")", args: comparison.args}, nil
	}
	return compiledQuery{
		sql: "c.source_id" + operator + `(SELECT ref.source_id FROM card_source_refs ref
			WHERE ref.entity_type = 'block' AND ` + comparison.sql + `)`,
		args: comparison.args,
	}, nil
}

func compileColumnComparison(column string, comparator QueryComparator, values []any) (compiledQuery, error) {
	switch comparator {
	case QueryEqual, QueryNotEqual, QueryLess, QueryLessOrEqual, QueryGreater, QueryGreaterEqual:
		operators := map[QueryComparator]string{
			QueryEqual: "=", QueryNotEqual: "<>", QueryLess: "<", QueryLessOrEqual: "<=",
			QueryGreater: ">", QueryGreaterEqual: ">=",
		}
		return compiledQuery{sql: column + " " + operators[comparator] + " ?", args: values}, nil
	case QueryIn, QueryNotIn:
		placeholders := strings.TrimSuffix(strings.Repeat("?,", len(values)), ",")
		operator := "IN"
		if comparator == QueryNotIn {
			operator = "NOT IN"
		}
		return compiledQuery{sql: column + " " + operator + " (" + placeholders + ")", args: values}, nil
	case QueryContains, QueryStartsWith:
		text, ok := values[0].(string)
		if !ok {
			return compiledQuery{}, errors.New("flashcard text query requires a string")
		}
		pattern := "%" + escapeLike(text) + "%"
		if comparator == QueryStartsWith {
			pattern = escapeLike(text) + "%"
		}
		return compiledQuery{sql: column + ` LIKE ? ESCAPE '\'`, args: []any{pattern}}, nil
	default:
		return compiledQuery{}, fmt.Errorf("unsupported flashcard query comparator [%s]", comparator)
	}
}

func decodeQueryValues(raw json.RawMessage, array bool) ([]any, error) {
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	var value any
	if err := decoder.Decode(&value); err != nil {
		return nil, err
	}
	if array {
		values, ok := value.([]any)
		if !ok || len(values) == 0 {
			return nil, errors.New("flashcard query requires a nonempty value array")
		}
		return values, nil
	}
	return []any{value}, nil
}

func decodeQueryBool(raw json.RawMessage) (bool, error) {
	values, err := decodeQueryValues(raw, false)
	if err != nil {
		return false, err
	}
	return queryBool(values[0])
}

func queryBool(value any) (bool, error) {
	boolean, ok := value.(bool)
	if !ok {
		return false, errors.New("flashcard query value is not a boolean")
	}
	return boolean, nil
}

func queryNumber(value any) (any, error) {
	number, ok := value.(json.Number)
	if !ok {
		return nil, errors.New("flashcard query value is not a number")
	}
	if integer, err := number.Int64(); err == nil {
		return integer, nil
	}
	decimal, err := number.Float64()
	if err != nil {
		return nil, err
	}
	return decimal, nil
}

func escapeLike(value string) string {
	value = strings.ReplaceAll(value, `\`, `\\`)
	value = strings.ReplaceAll(value, `%`, `\%`)
	return strings.ReplaceAll(value, `_`, `\_`)
}
