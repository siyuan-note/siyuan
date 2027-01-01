// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
)

// MaxReinforcementSessionCards 限制一次强化会话持久化的卡片数量。
const MaxReinforcementSessionCards = 500

// BlockMissingError 区分可选内容缺失与禁止访问等必须中止的错误。
type BlockMissingError string

func (err BlockMissingError) Error() string { return string(err) }

// StudyQueueRequest 保存启动复习会话时冻结的范围、模式和限制。
type StudyQueueRequest struct {
	OperationID        string                                `json:"operationID"`
	SessionID          string                                `json:"sessionID"`
	ReviewSetID        string                                `json:"reviewSetID,omitempty"`
	ReviewSetIDs       []string                              `json:"reviewSetIDs,omitempty"`
	CardIDs            []string                              `json:"cardIDs,omitempty"`
	Query              *QueryAST                             `json:"query,omitempty"`
	ReviewMode         string                                `json:"reviewMode,omitempty"`
	Seed               string                                `json:"seed,omitempty"`
	Now                int64                                 `json:"now"`
	ReviewDayStart     int64                                 `json:"reviewDayStart,omitempty"`
	ReviewDayEnd       int64                                 `json:"reviewDayEnd,omitempty"`
	NewLimit           int                                   `json:"newLimit"`
	ReviewLimit        int                                   `json:"reviewLimit"`
	IncludeSuspended   bool                                  `json:"includeSuspended"`
	IncludeBuried      bool                                  `json:"includeBuried"`
	IncludePaused      bool                                  `json:"includePaused"`
	NormalOrder        string                                `json:"normalOrder,omitempty"`
	ReinforcementLimit int                                   `json:"reinforcementLimit,omitempty"`
	ReinforcementOrder string                                `json:"reinforcementOrder,omitempty"`
	ValidateCardIDs    func(context.Context, []string) error `json:"-"`
	ValidateBlockIDs   func([]string) error                  `json:"-"`
}

// StudyQueueResult 返回持久化的会话与稳定卡片顺序。
type StudyQueueResult struct {
	Batch                  OperationBatch `json:"batch"`
	Session                StudySession   `json:"session"`
	SessionCards           []SessionCard  `json:"sessionCards"`
	PresetDailyLimited     bool           `json:"presetDailyLimited,omitempty"`
	ConflictBlocked        bool           `json:"conflictBlocked,omitempty"`
	MigrationLimitConflict bool           `json:"migrationLimitConflict,omitempty"`
}

// SessionQueueCard 返回会话位置与当前卡片、排期状态。
type SessionQueueCard struct {
	SessionCard SessionCard `json:"sessionCard"`
	Card        Card        `json:"card"`
	ReviewState ReviewState `json:"reviewState"`
	RepeatDue   int64       `json:"repeatDue,omitempty"`
	UndoBlocked bool        `json:"undoBlocked,omitempty"`
}

// SessionCardUpdateRequest 描述跳过、展示或恢复一张会话卡片。
type SessionCardUpdateRequest struct {
	OperationID string `json:"operationID"`
	SessionID   string `json:"sessionID"`
	CardID      string `json:"cardID"`
	Status      string `json:"status"`
	SkipReason  string `json:"skipReason,omitempty"`
	UpdatedAt   int64  `json:"updatedAt"`
}

// FinishSessionRequest 描述完成或放弃一个复习会话。
type FinishSessionRequest struct {
	OperationID string `json:"operationID"`
	SessionID   string `json:"sessionID"`
	Status      string `json:"status"`
	EndedAt     int64  `json:"endedAt"`
}

// StartStudySession 计算一次稳定队列，并把队列快照与会话放在同一权威批次中。
func (store *Store) StartStudySession(ctx context.Context, request StudyQueueRequest) (StudyQueueResult, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	if store.closed {
		return StudyQueueResult{}, errors.New("flashcard store is closed")
	}
	if err := request.validate(); err != nil {
		return StudyQueueResult{}, err
	}
	if existing, found, err := store.findAppliedOperationLocked(ctx, request.OperationID); err != nil {
		return StudyQueueResult{}, err
	} else if found {
		result, resultErr := studyQueueResultFromBatch(existing, request)
		if resultErr != nil {
			return StudyQueueResult{}, resultErr
		}
		if request.ValidateCardIDs != nil {
			cardIDs := make([]string, len(result.SessionCards))
			for index := range result.SessionCards {
				cardIDs[index] = result.SessionCards[index].CardID
			}
			if resultErr = request.ValidateCardIDs(ctx, cardIDs); resultErr != nil {
				return StudyQueueResult{}, resultErr
			}
		}
		if request.ValidateBlockIDs != nil {
			blockIDs := make([]string, 0)
			for _, sessionCard := range result.SessionCards {
				for _, option := range sessionCard.DynamicOptions {
					blockIDs = append(blockIDs, option.EntityID)
				}
			}
			if resultErr = request.ValidateBlockIDs(blockIDs); resultErr != nil {
				return StudyQueueResult{}, resultErr
			}
		}
		return result, nil
	}
	if _, found, err := store.projection.CurrentEntity(ctx, EntityStudySession, request.SessionID); err != nil {
		return StudyQueueResult{}, err
	} else if found {
		return StudyQueueResult{}, errors.New("flashcard study session already exists")
	}
	// 显式卡片先验证身份和访问边界，避免无效选择被资格筛选静默丢弃。
	for _, cardID := range request.CardIDs {
		if revision, found, err := store.projection.CurrentEntity(ctx, EntityCard, cardID); err != nil {
			return StudyQueueResult{}, err
		} else if !found || revision.Deleted {
			return StudyQueueResult{}, ErrEntityNotFound
		}
	}
	if request.CardIDs != nil && request.ValidateCardIDs != nil {
		if err := request.ValidateCardIDs(ctx, request.CardIDs); err != nil {
			return StudyQueueResult{}, err
		}
	}

	mode := request.ReviewMode
	newLimit := request.NewLimit
	reviewLimit := request.ReviewLimit
	reviewSetOrder := ReviewSetOrder{Mode: ReviewSetOrderPriorityDue}
	var queryJSON json.RawMessage
	if request.Query != nil {
		data, err := CanonicalJSON(request.Query)
		if err != nil {
			return StudyQueueResult{}, err
		}
		queryJSON = data
	}
	if request.ReviewSetID != "" {
		setRevision, found, queryErr := store.projection.CurrentEntity(ctx, EntityReviewSet, request.ReviewSetID)
		if queryErr != nil {
			return StudyQueueResult{}, queryErr
		}
		if !found || setRevision.Deleted {
			return StudyQueueResult{}, errors.New("flashcard review set was not found")
		}
		var reviewSet ReviewSet
		if queryErr = decodeStrictJSON(setRevision.Payload, &reviewSet); queryErr != nil {
			return StudyQueueResult{}, queryErr
		}
		if mode == "" {
			mode = reviewSet.DefaultReviewMode
		}
		reviewSetOrder, queryErr = parseReviewSetOrder(reviewSet.Order)
		if queryErr != nil {
			return StudyQueueResult{}, queryErr
		}
		newLimit = reviewSet.NewLimit
		reviewLimit = reviewSet.ReviewLimit
	}
	if mode == "" {
		mode = "normal"
	}
	if mode != "normal" && mode != "reinforcement" {
		return StudyQueueResult{}, fmt.Errorf("unsupported flashcard review mode [%s]", mode)
	}
	if mode != "reinforcement" && (request.ReinforcementLimit != 0 || request.ReinforcementOrder != "") {
		return StudyQueueResult{}, errors.New("flashcard reinforcement options require reinforcement mode")
	}
	if mode != "normal" && request.NormalOrder != "" {
		return StudyQueueResult{}, errors.New("flashcard normal order requires normal mode")
	}
	if mode == "normal" && (request.IncludeSuspended || request.IncludeBuried || request.IncludePaused) {
		return StudyQueueResult{}, errors.New("normal flashcard review cannot include paused, suspended or buried cards")
	}
	options := CardSearchOptions{Now: request.Now, ForStudy: true}
	if mode == "reinforcement" {
		options.IncludeSuspended = request.IncludeSuspended
		options.IncludeBuried = request.IncludeBuried
		options.IncludePaused = request.IncludePaused
	}
	query := request.Query
	if request.CardIDs != nil {
		value, err := json.Marshal(request.CardIDs)
		if err != nil {
			return StudyQueueResult{}, err
		}
		root := QueryExpression{Operator: QueryPredicate, Field: "cardID", Comparator: QueryIn, Value: value}
		if query != nil {
			root = QueryExpression{Operator: QueryAnd, Children: []QueryExpression{root, query.Root}}
		}
		query = &QueryAST{Version: QueryVersion, Root: root}
	}
	setIDs := request.ReviewSetIDs
	if request.ReviewSetID != "" {
		setIDs = []string{request.ReviewSetID}
	}
	results, err := store.projection.studyCandidates(ctx, query, options, setIDs, mode)
	if err != nil {
		return StudyQueueResult{}, err
	}
	conflictBlocked := false
	if len(results) == 0 {
		// 仅在空队列且有冲突时复查同一范围。诊断结果不进入会话，也不绕过后续评分校验。
		count, countErr := store.projection.ConflictCount(ctx)
		if countErr != nil {
			return StudyQueueResult{}, countErr
		}
		if count > 0 {
			options.IncludeConflicts = true
			candidates, queryErr := store.projection.studyCandidates(ctx, query, options, setIDs, mode)
			if queryErr != nil {
				return StudyQueueResult{}, queryErr
			}
			conflictBlocked = len(candidates) > 0
		}
	}
	seed := request.Seed
	if seed == "" {
		seed = request.SessionID
	}
	if request.CardIDs == nil {
		sortStudyQueue(results, reviewSetOrder, seed, mode == "normal")
	} else {
		positions := make(map[string]int, len(request.CardIDs))
		for index, cardID := range request.CardIDs {
			positions[cardID] = index
		}
		sort.Slice(results, func(i, j int) bool { return positions[results[i].cardID] < positions[results[j].cardID] })
	}
	order := request.NormalOrder
	if mode == "reinforcement" {
		order = request.ReinforcementOrder
	}
	if order != "" {
		sortTemporaryStudyQueue(results, order, seed)
	}
	var eligibleBeforeDailyLimit []studyCandidate
	if mode == "normal" {
		eligibleBeforeDailyLimit = results
		results, err = store.projection.limitStudyQueueByPreset(ctx, results, request.ReviewDayStart, request.ReviewDayEnd, reviewLimit)
		if err != nil {
			return StudyQueueResult{}, err
		}
	}
	var selected []studyCandidate
	reinforcementTotal := 0
	if request.ReinforcementLimit > 0 {
		reinforcementTotal = len(results)
		selected = results[:min(reinforcementTotal, request.ReinforcementLimit)]
	} else {
		selected = limitStudyQueue(results, newLimit, reviewLimit)
	}
	presetDailyLimited := len(eligibleBeforeDailyLimit) > len(results) &&
		len(limitStudyQueue(eligibleBeforeDailyLimit, newLimit, reviewLimit)) > len(selected)
	migrationLimitConflict, err := store.projection.usesConflictingMigrationLimit(ctx, selected, setIDs)
	if err != nil {
		return StudyQueueResult{}, err
	}
	cardIDs := make([]string, len(selected))
	for index := range selected {
		cardIDs[index] = selected[index].cardID
	}
	if request.ValidateCardIDs != nil {
		if err = request.ValidateCardIDs(ctx, cardIDs); err != nil {
			return StudyQueueResult{}, err
		}
	}
	selectionDigest, err := studySelectionDigest(cardIDs, request.NormalOrder)
	if err != nil {
		return StudyQueueResult{}, err
	}
	session := StudySession{
		ID: request.SessionID, ReviewSetID: request.ReviewSetID, ReviewSetIDs: request.ReviewSetIDs, QueryAST: queryJSON, ReviewMode: mode,
		CardIDs: request.CardIDs, Status: "active", Seed: seed, NewLimit: newLimit, ReviewLimit: reviewLimit,
		IncludeSuspended: request.IncludeSuspended, IncludeBuried: request.IncludeBuried,
		IncludePaused: request.IncludePaused, SelectionDigest: selectionDigest, StartedAt: request.Now,
		ReviewDayStart: request.ReviewDayStart, ReviewDayEnd: request.ReviewDayEnd,
		ReinforcementLimit: request.ReinforcementLimit, ReinforcementOrder: request.ReinforcementOrder,
		ReinforcementTotal: reinforcementTotal,
	}
	sessionRevision, err := NewOperationEntityRevision(request.OperationID, EntityStudySession, session.ID, nil,
		request.Now, false, session)
	if err != nil {
		return StudyQueueResult{}, err
	}
	changes := []Change{{Kind: RecordEntityRevision, Revision: &sessionRevision}}
	sessionCards := make([]SessionCard, 0, len(selected))
	for index, result := range selected {
		optionOrder, dynamicOptions, optionErr := store.sessionCardChoiceOptions(ctx, result, seed, request.Now, request.ValidateBlockIDs)
		if optionErr != nil {
			return StudyQueueResult{}, optionErr
		}
		sessionCard := SessionCard{
			ID: DeterministicID("session-card", session.ID, result.cardID), SessionID: session.ID,
			CardID: result.cardID, StateRevisionID: result.stateRevisionID,
			Sort: index, Status: "queued", OptionOrder: optionOrder,
			DynamicOptions: dynamicOptions,
		}
		revision, revisionErr := NewOperationEntityRevision(request.OperationID, EntitySessionCard, sessionCard.ID, nil,
			request.Now, false, sessionCard)
		if revisionErr != nil {
			return StudyQueueResult{}, revisionErr
		}
		changes = append(changes, Change{Kind: RecordEntityRevision, Revision: &revision})
		sessionCards = append(sessionCards, sessionCard)
	}
	if err = store.projection.ValidateBusinessChanges(ctx, changes); err != nil {
		return StudyQueueResult{}, err
	}
	batch, err := store.applyLocked(ctx, request.OperationID, changes)
	if err != nil {
		return StudyQueueResult{}, err
	}
	return StudyQueueResult{Batch: batch, Session: session, SessionCards: sessionCards, PresetDailyLimited: presetDailyLimited,
		ConflictBlocked: conflictBlocked, MigrationLimitConflict: migrationLimitConflict}, nil
}

// studyCandidate 只保存队列排序、额度分配和会话快照需要的字段。
type studyCandidate struct {
	cardID, sourceID, state, stateRevisionID string
	createdAt, due                           int64
	difficulty                               float64
	lapses                                   uint64
	priority, presetID                       string
}

// 沿用管理查询的范围和可用性检查，普通复习在读取候选时就排除未到期卡。
// 不提前截取新旧卡数量，排序、卡包成员和预设剩余额度都可能改变入选结果。
func (projection *Projection) queryStudyCandidates(ctx context.Context, query *QueryAST,
	options CardSearchOptions, mode string) ([]studyCandidate, error) {
	where, args, err := compileCardSearchFilter(query, options)
	if err != nil {
		return nil, err
	}
	if mode == "normal" {
		where = append(where, "rs.due <= ?")
		args = append(args, options.Now)
	}
	statement := `SELECT c.id, c.source_id, c.created_at, rs.state, rs.state_revision_id, rs.due, rs.difficulty, rs.lapses,
		` + effectivePrioritySQL + ", " + effectivePresetSQL + " " + cardSearchFromSQL +
		" WHERE " + strings.Join(where, " AND ") + " ORDER BY c.id LIMIT ?"
	args = append(args, maxCardSearchLimit)
	rows, err := projection.db.QueryContext(ctx, statement, append([]any{EntityCard, EntityReviewState}, args...)...)
	if err != nil {
		return nil, fmt.Errorf("query flashcard study candidates: %w", err)
	}
	defer rows.Close()
	var results []studyCandidate
	for rows.Next() {
		var item studyCandidate
		if err = rows.Scan(&item.cardID, &item.sourceID, &item.createdAt, &item.state, &item.stateRevisionID, &item.due, &item.difficulty,
			&item.lapses, &item.priority, &item.presetID); err != nil {
			return nil, fmt.Errorf("scan flashcard study candidate: %w", err)
		}
		results = append(results, item)
	}
	return results, rows.Err()
}

func (projection *Projection) studyCandidates(ctx context.Context, query *QueryAST, options CardSearchOptions,
	setIDs []string, mode string) ([]studyCandidate, error) {
	results, err := projection.queryStudyCandidates(ctx, query, options, mode)
	if err != nil || len(setIDs) == 0 {
		return results, err
	}
	members := map[string]bool{}
	conflicted := 0
	for _, id := range setIDs {
		ids, setErr := projection.ReviewSetCardIDs(ctx, id, options)
		if errors.Is(setErr, errReviewSetConflict) {
			conflicted++
			continue
		}
		if setErr != nil {
			return nil, setErr
		}
		for _, cardID := range ids {
			members[cardID] = true
		}
	}
	// 多选时只合并无冲突卡包的成员。所选卡包全部冲突时保留原有报错，不能扩大到全局复习。
	if conflicted > 0 && conflicted == len(setIDs) {
		return nil, errReviewSetConflict
	}
	filtered := results[:0]
	for _, result := range results {
		if !members[result.cardID] {
			continue
		}
		filtered = append(filtered, result)
	}
	return filtered, nil
}

func (store *Store) sessionCardChoiceOptions(ctx context.Context, card studyCandidate, seed string,
	now int64, validateBlockIDs func([]string) error) ([]string, []SessionChoiceOption, error) {
	sourceRevision, found, err := store.projection.CurrentEntity(ctx, EntityCardSource, card.sourceID)
	if err != nil {
		return nil, nil, err
	}
	if !found || sourceRevision.Deleted {
		return nil, nil, errors.New("flashcard session source was not found")
	}
	var source CardSource
	if err = decodeStrictJSON(sourceRevision.Payload, &source); err != nil {
		return nil, nil, err
	}
	if source.SourceType != "choice" {
		return nil, nil, nil
	}
	var config ChoiceGenerationConfig
	if err = decodeStrictJSON(source.GenerationConfig, &config); err != nil {
		return nil, nil, err
	}
	if err = config.validate(); err != nil {
		return nil, nil, err
	}
	dynamicOptions, err := store.dynamicChoiceOptions(ctx, card, source, config, seed, now)
	if err != nil {
		return nil, nil, err
	}
	// 候选块可能在刷新后被删除。只在首次冻结顺序前跳过缺失的干扰项，保留访问限制和重试时的快照校验。
	if validateBlockIDs != nil {
		valid := dynamicOptions[:0]
		for _, option := range dynamicOptions {
			if err = validateBlockIDs([]string{option.EntityID}); err != nil {
				var missing BlockMissingError
				if errors.As(err, &missing) {
					continue
				}
				return nil, nil, err
			}
			valid = append(valid, option)
		}
		dynamicOptions = valid
	}
	orderConfig := config
	orderConfig.DistractorQuery = nil
	orderConfig.DynamicDistractorCount = 0
	orderConfig.Options = append([]ChoiceOption(nil), config.Options...)
	for index, option := range dynamicOptions {
		orderConfig.Options = append(orderConfig.Options,
			ChoiceOption{ID: option.ID, DisplayOrder: len(config.Options) + index})
	}
	order, err := ChoiceOptionOrder(orderConfig, seed, card.cardID)
	return order, dynamicOptions, err
}

func (store *Store) dynamicChoiceOptions(ctx context.Context, card studyCandidate, source CardSource,
	config ChoiceGenerationConfig, seed string, now int64) ([]SessionChoiceOption, error) {
	if config.DynamicDistractorCount == 0 {
		return nil, nil
	}
	compiled, err := compileQueryExpression(&config.DistractorQuery.Root, now)
	if err != nil {
		return nil, err
	}
	where := []string{"(" + compiled.sql + ")", "s.status = 'active'", "c.generation_status = ?", "c.source_id <> ?", `NOT EXISTS (
		SELECT 1 FROM entity_conflicts ec WHERE ec.resolved = 0 AND (
			(ec.entity_type IN (?, ?) AND ec.entity_id = c.id) OR
			(ec.entity_type = ? AND ec.entity_id = c.source_id) OR
			(ec.entity_type = ? AND ec.entity_id = c.template_id) OR
			(ec.entity_type = ? AND ec.entity_id = s.schema_id)))`, sourceAvailableSQL + " = 1"}
	args := append([]any(nil), compiled.args...)
	args = append(args, GenerationActive, source.ID, EntityCard, EntityReviewState, EntityCardSource,
		EntityCardTemplate, EntityCardSchema)
	excluded := map[string]struct{}{}
	references, err := store.projection.CardSourceReferences(ctx, source.ID)
	if err != nil {
		return nil, err
	}
	for _, reference := range references {
		if reference.EntityType == "block" {
			excluded[reference.EntityID] = struct{}{}
		}
	}
	rows, err := store.projection.db.QueryContext(ctx, `SELECT MIN(c.id), r.entity_id
		FROM cards c
		JOIN review_states rs ON rs.card_id = c.id
		JOIN card_sources s ON s.id = c.source_id
		JOIN card_source_refs r ON r.id = s.primary_ref_id AND r.entity_type = 'block'
		WHERE `+strings.Join(where, " AND ")+`
		GROUP BY r.entity_id ORDER BY r.entity_id`, args...)
	if err != nil {
		return nil, fmt.Errorf("query dynamic flashcard distractors: %w", err)
	}
	defer rows.Close()
	type candidate struct {
		option SessionChoiceOption
		score  string
	}
	selected := make([]candidate, 0, config.DynamicDistractorCount)
	for rows.Next() {
		var candidateCardID, blockID string
		if err = rows.Scan(&candidateCardID, &blockID); err != nil {
			return nil, fmt.Errorf("scan dynamic flashcard distractor: %w", err)
		}
		if _, found := excluded[blockID]; found {
			continue
		}
		value := candidate{option: SessionChoiceOption{
			ID: DeterministicID("dynamic-choice-option", card.cardID, blockID), EntityType: "block", EntityID: blockID,
		}, score: DeterministicID("dynamic-choice-order", seed, card.cardID, candidateCardID, blockID)}
		if len(selected) < config.DynamicDistractorCount {
			selected = append(selected, value)
			continue
		}
		maximum := 0
		for index := 1; index < len(selected); index++ {
			if selected[index].score > selected[maximum].score {
				maximum = index
			}
		}
		if value.score < selected[maximum].score {
			selected[maximum] = value
		}
	}
	if err = rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate dynamic flashcard distractors: %w", err)
	}
	sort.Slice(selected, func(i, j int) bool {
		if selected[i].score != selected[j].score {
			return selected[i].score < selected[j].score
		}
		return selected[i].option.ID < selected[j].option.ID
	})
	ret := make([]SessionChoiceOption, len(selected))
	for index, value := range selected {
		ret[index] = value.option
	}
	return ret, nil
}

// ChoiceOptionOrder 返回一次会话中稳定的选择题选项顺序。
func ChoiceOptionOrder(config ChoiceGenerationConfig, seed, cardID string) ([]string, error) {
	if err := config.validate(); err != nil {
		return nil, err
	}
	options := append([]ChoiceOption(nil), config.Options...)
	if config.Randomize {
		sort.Slice(options, func(i, j int) bool {
			left := DeterministicID("choice-option-order", seed, cardID, options[i].ID)
			right := DeterministicID("choice-option-order", seed, cardID, options[j].ID)
			if left != right {
				return left < right
			}
			return options[i].ID < options[j].ID
		})
	} else {
		sort.Slice(options, func(i, j int) bool {
			if options[i].DisplayOrder != options[j].DisplayOrder {
				return options[i].DisplayOrder < options[j].DisplayOrder
			}
			return options[i].ID < options[j].ID
		})
	}
	ret := make([]string, len(options))
	for index, option := range options {
		ret[index] = option.ID
	}
	return ret, nil
}

func (request *StudyQueueRequest) validate() error {
	if request.CardIDs != nil {
		if len(request.CardIDs) == 0 {
			return errors.New("flashcard card selection is empty")
		}
		unique := make(map[string]bool, len(request.CardIDs))
		cardIDs := make([]string, 0, len(request.CardIDs))
		for _, cardID := range request.CardIDs {
			if strings.TrimSpace(cardID) == "" {
				return errors.New("flashcard card ID is empty")
			}
			if !unique[cardID] {
				unique[cardID] = true
				cardIDs = append(cardIDs, cardID)
			}
		}
		request.CardIDs = cardIDs
	}
	if strings.TrimSpace(request.OperationID) == "" || strings.TrimSpace(request.SessionID) == "" || request.Now <= 0 ||
		request.NewLimit < 0 || request.ReviewLimit < 0 {
		return errors.New("flashcard study queue identity, time and limits are invalid")
	}
	if request.ReviewSetIDs != nil && len(request.ReviewSetIDs) == 0 {
		return errors.New("flashcard review set selection is empty")
	}
	var err error
	request.ReviewDayStart, request.ReviewDayEnd, err = reviewDayBounds(request.Now, request.ReviewDayStart, request.ReviewDayEnd)
	if err != nil {
		return err
	}
	if len(request.ReviewSetIDs) > 0 {
		if request.ReviewSetID != "" {
			return errors.New("flashcard study queue cannot combine single and multiple review sets")
		}
		unique := map[string]bool{}
		for _, id := range request.ReviewSetIDs {
			if strings.TrimSpace(id) == "" {
				return errors.New("flashcard review set ID is empty")
			}
			unique[id] = true
		}
		request.ReviewSetIDs = make([]string, 0, len(unique))
		for id := range unique {
			request.ReviewSetIDs = append(request.ReviewSetIDs, id)
		}
		sort.Strings(request.ReviewSetIDs)
	} else {
		request.ReviewSetIDs = nil
	}
	if request.Query != nil {
		if request.ReviewSetID != "" {
			return errors.New("flashcard study queue cannot combine a review set with an ad hoc query")
		}
		if err := request.Query.Validate(); err != nil {
			return err
		}
	}
	if request.ReviewMode != "" && request.ReviewMode != "normal" && request.ReviewMode != "reinforcement" {
		return fmt.Errorf("unsupported flashcard review mode [%s]", request.ReviewMode)
	}
	if request.ReinforcementLimit < 0 || request.ReinforcementLimit > MaxReinforcementSessionCards {
		return errors.New("flashcard reinforcement session limit is invalid")
	}
	if !validStudyOrder(request.NormalOrder) {
		return errors.New("flashcard normal session order is invalid")
	}
	if !validStudyOrder(request.ReinforcementOrder) {
		return errors.New("flashcard reinforcement session order is invalid")
	}
	if request.ReviewSetID == "" && request.ReviewMode != "reinforcement" &&
		(request.IncludeSuspended || request.IncludeBuried || request.IncludePaused) {
		return errors.New("normal flashcard review cannot include paused, suspended or buried cards")
	}
	return nil
}

func effectiveQueuePriority(result studyCandidate) int {
	switch result.priority {
	case "exam":
		return 0
	case "learning":
		return 1
	case "retaining":
		return 2
	default:
		return 3
	}
}

func studyQueueStateRank(state string) int {
	switch state {
	case "learning", "relearning":
		return 0
	case "new":
		return 2
	default:
		return 1
	}
}

func sortStudyQueue(results []studyCandidate, order ReviewSetOrder, seed string, spacedReview bool) {
	sort.Slice(results, func(i, j int) bool {
		left := results[i]
		right := results[j]
		switch order.Mode {
		case ReviewSetOrderDue:
			if left.due != right.due {
				return left.due < right.due
			}
		case ReviewSetOrderAdded:
			if left.createdAt != right.createdAt {
				return left.createdAt < right.createdAt
			}
		case ReviewSetOrderRandom:
			leftScore := DeterministicID("study-queue-order", seed, left.cardID)
			rightScore := DeterministicID("study-queue-order", seed, right.cardID)
			if leftScore != rightScore {
				return leftScore < rightScore
			}
		default:
			leftPriority := effectiveQueuePriority(left)
			rightPriority := effectiveQueuePriority(right)
			if leftPriority != rightPriority {
				return leftPriority < rightPriority
			}
			if spacedReview {
				leftState := studyQueueStateRank(left.state)
				rightState := studyQueueStateRank(right.state)
				if leftState != rightState {
					return leftState < rightState
				}
			}
			if left.due != right.due {
				return left.due < right.due
			}
			if spacedReview && left.createdAt != right.createdAt {
				return left.createdAt < right.createdAt
			}
		}
		return left.cardID < right.cardID
	})
}

func validStudyOrder(order string) bool {
	switch order {
	case "", "due", "difficulty", "lapses", "random":
		return true
	}
	return false
}

// sortTemporaryStudyQueue 在应用额度前排序，数值相同的卡片保留原顺序。
func sortTemporaryStudyQueue(results []studyCandidate, order, seed string) {
	if order == "random" {
		sortStudyQueue(results, ReviewSetOrder{Mode: ReviewSetOrderRandom}, seed, false)
		return
	}
	sort.SliceStable(results, func(i, j int) bool {
		left, right := results[i], results[j]
		switch order {
		case "due":
			return left.due < right.due
		case "difficulty":
			return left.difficulty > right.difficulty
		default:
			return left.lapses > right.lapses
		}
	})
}

func limitStudyQueue(results []studyCandidate, newLimit, reviewLimit int) []studyCandidate {
	capacity := min(newLimit, len(results)) + min(reviewLimit, len(results))
	ret := make([]studyCandidate, 0, min(capacity, len(results)))
	newCount := 0
	reviewCount := 0
	for _, result := range results {
		if result.state == "new" {
			if newCount >= newLimit {
				continue
			}
			newCount++
		} else {
			if reviewCount >= reviewLimit {
				continue
			}
			reviewCount++
		}
		ret = append(ret, result)
		if newCount == newLimit && reviewCount == reviewLimit {
			break
		}
	}
	return ret
}

// 间隔复习的临时排序参与幂等校验，避免在严格解码的同步会话中新增字段。未指定时沿用原有摘要。
func studySelectionDigest(cardIDs []string, normalOrder string) (string, error) {
	if normalOrder == "" {
		return checksum(cardIDs)
	}
	return checksum(struct {
		CardIDs     []string `json:"cardIDs"`
		NormalOrder string   `json:"normalOrder"`
	}{cardIDs, normalOrder})
}

func studyQueueResultFromBatch(batch OperationBatch, request StudyQueueRequest) (StudyQueueResult, error) {
	result := StudyQueueResult{Batch: batch}
	for _, change := range batch.Changes {
		if change.Kind != RecordEntityRevision || change.Revision == nil || change.Revision.Deleted {
			return StudyQueueResult{}, ErrOperationConflict
		}
		switch change.Revision.EntityType {
		case EntityStudySession:
			if result.Session.ID != "" || decodeStrictJSON(change.Revision.Payload, &result.Session) != nil {
				return StudyQueueResult{}, ErrOperationConflict
			}
		case EntitySessionCard:
			var sessionCard SessionCard
			if err := decodeStrictJSON(change.Revision.Payload, &sessionCard); err != nil {
				return StudyQueueResult{}, ErrOperationConflict
			}
			result.SessionCards = append(result.SessionCards, sessionCard)
		default:
			return StudyQueueResult{}, ErrOperationConflict
		}
	}
	seed := request.Seed
	if seed == "" {
		seed = request.SessionID
	}
	if result.Session.ID != request.SessionID || result.Session.ReviewSetID != request.ReviewSetID ||
		result.Session.StartedAt != request.Now || result.Session.Seed != seed {
		return StudyQueueResult{}, ErrOperationConflict
	}
	storedCards, _ := CanonicalJSON(result.Session.CardIDs)
	requestedCards, _ := CanonicalJSON(request.CardIDs)
	if string(storedCards) != string(requestedCards) {
		return StudyQueueResult{}, ErrOperationConflict
	}
	storedSets, _ := CanonicalJSON(result.Session.ReviewSetIDs)
	requestedSets, _ := CanonicalJSON(request.ReviewSetIDs)
	if string(storedSets) != string(requestedSets) {
		return StudyQueueResult{}, ErrOperationConflict
	}
	if (result.Session.ReviewDayStart != 0 || result.Session.ReviewDayEnd != 0) && (result.Session.ReviewDayStart != request.ReviewDayStart ||
		result.Session.ReviewDayEnd != request.ReviewDayEnd) {
		return StudyQueueResult{}, ErrOperationConflict
	}
	if result.Session.ReinforcementLimit != request.ReinforcementLimit ||
		result.Session.ReinforcementOrder != request.ReinforcementOrder {
		return StudyQueueResult{}, ErrOperationConflict
	}
	if request.ReviewMode != "" && result.Session.ReviewMode != request.ReviewMode {
		return StudyQueueResult{}, ErrOperationConflict
	}
	if result.Session.IncludeSuspended != request.IncludeSuspended ||
		result.Session.IncludeBuried != request.IncludeBuried || result.Session.IncludePaused != request.IncludePaused {
		return StudyQueueResult{}, ErrOperationConflict
	}
	if request.ReviewSetID == "" &&
		(result.Session.NewLimit != request.NewLimit || result.Session.ReviewLimit != request.ReviewLimit) {
		return StudyQueueResult{}, ErrOperationConflict
	}
	if request.Query != nil {
		queryJSON, err := CanonicalJSON(request.Query)
		if err != nil || string(queryJSON) != string(result.Session.QueryAST) {
			return StudyQueueResult{}, ErrOperationConflict
		}
	} else if len(result.Session.QueryAST) > 0 {
		return StudyQueueResult{}, ErrOperationConflict
	}
	sort.Slice(result.SessionCards, func(i, j int) bool { return result.SessionCards[i].Sort < result.SessionCards[j].Sort })
	cardIDs := make([]string, len(result.SessionCards))
	for index := range result.SessionCards {
		cardIDs[index] = result.SessionCards[index].CardID
	}
	digest, err := studySelectionDigest(cardIDs, request.NormalOrder)
	if err != nil || digest != result.Session.SelectionDigest {
		return StudyQueueResult{}, ErrOperationConflict
	}
	return result, nil
}

// SessionQueue 返回会话被冻结的稳定顺序和卡片当前状态。
func (projection *Projection) SessionQueue(ctx context.Context, sessionID string) ([]SessionQueueCard, error) {
	rows, err := projection.db.QueryContext(ctx, `SELECT sce.payload, ce.payload, rse.payload,
		`+sourceAvailableSQL+`, COALESCE(s.status, '')
		FROM session_cards sc
		JOIN entities sce ON sce.entity_type = ? AND sce.entity_id = sc.id AND sce.deleted = 0
		JOIN entities ce ON ce.entity_type = ? AND ce.entity_id = sc.card_id AND ce.deleted = 0
		JOIN entities rse ON rse.entity_type = ? AND rse.entity_id = sc.card_id AND rse.deleted = 0
		JOIN cards c ON c.id = sc.card_id
		LEFT JOIN card_sources s ON s.id = c.source_id
		WHERE sc.session_id = ? ORDER BY sc.sort, sc.id`, EntitySessionCard, EntityCard, EntityReviewState, sessionID)
	if err != nil {
		return nil, fmt.Errorf("query flashcard study session queue: %w", err)
	}
	defer rows.Close()
	ret := make([]SessionQueueCard, 0)
	for rows.Next() {
		var sessionPayload, cardPayload, statePayload []byte
		var sourceAvailable bool
		var sourceStatus string
		var result SessionQueueCard
		if err = rows.Scan(&sessionPayload, &cardPayload, &statePayload, &sourceAvailable, &sourceStatus); err != nil {
			return nil, fmt.Errorf("scan flashcard study session queue: %w", err)
		}
		if err = decodeStrictJSON(sessionPayload, &result.SessionCard); err != nil {
			return nil, err
		}
		if err = decodeStrictJSON(cardPayload, &result.Card); err != nil {
			return nil, err
		}
		if result.Card.EditLater != nil && (result.SessionCard.Status == "queued" || result.SessionCard.Status == "shown") {
			result.SessionCard.Status = "skipped"
			result.SessionCard.SkipReason = "edit-later"
		}
		if sourceStatus == "deleted" {
			result.Card.GenerationStatus = GenerationDeleted
		} else if !sourceAvailable && result.Card.GenerationStatus == GenerationActive {
			result.Card.GenerationStatus = GenerationOrphaned
		}
		if err = decodeStrictJSON(statePayload, &result.ReviewState); err != nil {
			return nil, err
		}
		ret = append(ret, result)
	}
	return ret, rows.Err()
}

// UpdateSessionCard 更新会话中的展示或跳过状态，不修改正常排期。
func (store *Store) UpdateSessionCard(ctx context.Context, request SessionCardUpdateRequest) (SessionCard, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	if store.closed {
		return SessionCard{}, errors.New("flashcard store is closed")
	}
	if strings.TrimSpace(request.OperationID) == "" || strings.TrimSpace(request.SessionID) == "" ||
		strings.TrimSpace(request.CardID) == "" || request.UpdatedAt <= 0 ||
		(request.Status != "queued" && request.Status != "shown" && request.Status != "skipped") {
		return SessionCard{}, errors.New("flashcard session card update is invalid")
	}
	if request.Status == "skipped" && strings.TrimSpace(request.SkipReason) == "" {
		return SessionCard{}, errors.New("skipped flashcard requires a reason")
	}
	if existing, found, err := store.findAppliedOperationLocked(ctx, request.OperationID); err != nil {
		return SessionCard{}, err
	} else if found {
		return sessionCardFromBatch(existing, request)
	}
	if _, err := store.requireActiveSession(ctx, request.SessionID, "", ""); err != nil {
		return SessionCard{}, err
	}
	entityID := DeterministicID("session-card", request.SessionID, request.CardID)
	current, found, err := store.projection.CurrentEntity(ctx, EntitySessionCard, entityID)
	if err != nil {
		return SessionCard{}, err
	}
	if !found || current.Deleted {
		return SessionCard{}, ErrEntityNotFound
	}
	var sessionCard SessionCard
	if err = decodeStrictJSON(current.Payload, &sessionCard); err != nil {
		return SessionCard{}, err
	}
	if sessionCard.Status == "reviewed" && request.Status != "skipped" {
		return SessionCard{}, errors.New("reviewed flashcard cannot be changed to another session state")
	}
	sessionCard.Status = request.Status
	sessionCard.SkipReason = request.SkipReason
	if request.Status != "skipped" {
		sessionCard.SkipReason = ""
	}
	revision, err := NewOperationEntityRevision(request.OperationID, EntitySessionCard, entityID,
		[]string{current.RevisionID}, request.UpdatedAt, false, sessionCard)
	if err != nil {
		return SessionCard{}, err
	}
	batch, err := store.applyLocked(ctx, request.OperationID,
		[]Change{{Kind: RecordEntityRevision, Revision: &revision}})
	if err != nil {
		return SessionCard{}, err
	}
	return sessionCardFromBatch(batch, request)
}

func sessionCardFromBatch(batch OperationBatch, request SessionCardUpdateRequest) (SessionCard, error) {
	if len(batch.Changes) != 1 || batch.Changes[0].Kind != RecordEntityRevision ||
		batch.Changes[0].Revision == nil || batch.Changes[0].Revision.EntityType != EntitySessionCard ||
		batch.Changes[0].Revision.UpdatedAt != request.UpdatedAt {
		return SessionCard{}, ErrOperationConflict
	}
	var sessionCard SessionCard
	if err := decodeStrictJSON(batch.Changes[0].Revision.Payload, &sessionCard); err != nil {
		return SessionCard{}, ErrOperationConflict
	}
	if sessionCard.SessionID != request.SessionID || sessionCard.CardID != request.CardID ||
		sessionCard.Status != request.Status || sessionCard.SkipReason != request.SkipReason {
		return SessionCard{}, ErrOperationConflict
	}
	return sessionCard, nil
}

// FinishStudySession 将活动会话标记为已完成或已放弃。
func (store *Store) FinishStudySession(ctx context.Context, request FinishSessionRequest) (StudySession, error) {
	store.mu.Lock()
	defer store.mu.Unlock()
	if store.closed {
		return StudySession{}, errors.New("flashcard store is closed")
	}
	if strings.TrimSpace(request.OperationID) == "" || strings.TrimSpace(request.SessionID) == "" ||
		(request.Status != "completed" && request.Status != "abandoned") || request.EndedAt <= 0 {
		return StudySession{}, errors.New("flashcard study session finish request is invalid")
	}
	if existing, found, err := store.findAppliedOperationLocked(ctx, request.OperationID); err != nil {
		return StudySession{}, err
	} else if found {
		return finishedSessionFromBatch(existing, request)
	}
	current, found, err := store.projection.CurrentEntity(ctx, EntityStudySession, request.SessionID)
	if err != nil {
		return StudySession{}, err
	}
	if !found || current.Deleted {
		return StudySession{}, ErrEntityNotFound
	}
	var session StudySession
	if err = decodeStrictJSON(current.Payload, &session); err != nil {
		return StudySession{}, err
	}
	if session.Status != "active" {
		return StudySession{}, errors.New("flashcard study session is not active")
	}
	session.Status = request.Status
	session.EndedAt = &request.EndedAt
	revision, err := NewOperationEntityRevision(request.OperationID, EntityStudySession, session.ID,
		[]string{current.RevisionID}, request.EndedAt, false, session)
	if err != nil {
		return StudySession{}, err
	}
	changes := []Change{{Kind: RecordEntityRevision, Revision: &revision}}
	if request.Status == "completed" {
		pending, pendingErr := store.projection.sessionCardRevisions(ctx, request.SessionID)
		if pendingErr != nil {
			return StudySession{}, pendingErr
		}
		for _, value := range pending {
			if value.Card.Status != "queued" && value.Card.Status != "shown" {
				continue
			}
			value.Card.Status = "skipped"
			value.Card.SkipReason = "session-completed"
			cardRevision, revisionErr := NewOperationEntityRevision(request.OperationID, EntitySessionCard,
				value.Card.ID, []string{value.RevisionID}, request.EndedAt, false, value.Card)
			if revisionErr != nil {
				return StudySession{}, revisionErr
			}
			changes = append(changes, Change{Kind: RecordEntityRevision, Revision: &cardRevision})
		}
	}
	batch, err := store.applyLocked(ctx, request.OperationID, changes)
	if err != nil {
		return StudySession{}, err
	}
	return finishedSessionFromBatch(batch, request)
}

func finishedSessionFromBatch(batch OperationBatch, request FinishSessionRequest) (StudySession, error) {
	var session StudySession
	found := false
	for _, change := range batch.Changes {
		if change.Kind != RecordEntityRevision || change.Revision == nil || change.Revision.Deleted {
			return StudySession{}, ErrOperationConflict
		}
		switch change.Revision.EntityType {
		case EntityStudySession:
			if found || decodeStrictJSON(change.Revision.Payload, &session) != nil {
				return StudySession{}, ErrOperationConflict
			}
			found = true
		case EntitySessionCard:
			var sessionCard SessionCard
			if decodeStrictJSON(change.Revision.Payload, &sessionCard) != nil ||
				sessionCard.SessionID != request.SessionID || sessionCard.Status != "skipped" ||
				sessionCard.SkipReason != "session-completed" {
				return StudySession{}, ErrOperationConflict
			}
		default:
			return StudySession{}, ErrOperationConflict
		}
	}
	if !found || session.ID != request.SessionID || session.Status != request.Status || session.EndedAt == nil ||
		*session.EndedAt != request.EndedAt {
		return StudySession{}, ErrOperationConflict
	}
	return session, nil
}

type sessionCardRevision struct {
	RevisionID string
	Card       SessionCard
}

func (projection *Projection) sessionCardRevisions(ctx context.Context,
	sessionID string) ([]sessionCardRevision, error) {
	rows, err := projection.db.QueryContext(ctx, `SELECT entity.revision_id, entity.payload
		FROM session_cards session_card
		JOIN entities entity ON entity.entity_type = ? AND entity.entity_id = session_card.id AND entity.deleted = 0
		WHERE session_card.session_id = ? ORDER BY session_card.sort, session_card.id`, EntitySessionCard, sessionID)
	if err != nil {
		return nil, fmt.Errorf("query flashcard session card revisions: %w", err)
	}
	defer rows.Close()
	var ret []sessionCardRevision
	for rows.Next() {
		var value sessionCardRevision
		var payload []byte
		if err = rows.Scan(&value.RevisionID, &payload); err != nil {
			return nil, fmt.Errorf("scan flashcard session card revision: %w", err)
		}
		if err = decodeStrictJSON(payload, &value.Card); err != nil {
			return nil, err
		}
		ret = append(ret, value)
	}
	if err = rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate flashcard session card revisions: %w", err)
	}
	return ret, nil
}

func (store *Store) requireActiveSession(ctx context.Context, sessionID, reviewSetID, reviewMode string) (StudySession, error) {
	var session StudySession
	revision, found, err := store.projection.CurrentEntity(ctx, EntityStudySession, sessionID)
	if err != nil {
		return session, err
	}
	if !found || revision.Deleted {
		return session, ErrEntityNotFound
	}
	if err = decodeStrictJSON(revision.Payload, &session); err != nil {
		return session, err
	}
	if session.Status != "active" {
		return session, errors.New("flashcard study session is not active")
	}
	if reviewMode != "" && (session.ReviewMode != reviewMode || session.ReviewSetID != reviewSetID) {
		return session, errors.New("flashcard review scope does not match the study session")
	}
	return session, nil
}
