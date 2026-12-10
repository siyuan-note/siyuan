// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package apicontract

import "encoding/json"

// TransactionListConversion 转换完整列表或选中的列表项，保留首块 ID 和数据库条目身份。
// 必须作为单笔、单操作事务提交；数据库绑定无法唯一迁移时整批拒绝，不改动文档或数据库。
// type 为 heading、paragraph 或 remove，heading 的 level 为 1 至 6；recursively 仅展开同类型子列表。
// blockIDs 为选中块，撤销快照由内核生成；兼容已有 .sy、数据库和加密笔记本格式。
type TransactionListConversion struct {
	Type        string `json:"type" api:"enum=heading|paragraph|remove"`
	Level       int    `json:"level"`
	Recursively bool   `json:"recursively"`
}

type TransactionListConversionResult struct {
	RootIDs    []string `json:"rootIDs"`
	RemovedIDs []string `json:"removedIDs"`
	FocusID    string   `json:"focusID"`
}

type TransactionBlockSwap struct {
	IncludeChildren bool `json:"includeChildren"`
	OriginalToEmbed bool `json:"originalToEmbed"`
}

type TransactionSourceFields struct {
	ID         *string `json:"id,omitempty" api:"optional"`
	ItemID     *string `json:"itemID,omitempty" api:"optional"`
	Content    *string `json:"content,omitempty" api:"optional"`
	IsDetached *bool   `json:"isDetached,omitempty" api:"optional"`
}

type TransactionSource struct{ TransactionOperationData }

// TransactionContext 携带操作专用选项。removeAttrViewBlock 的 cascadeSubItems 为 true 时，删除选中条目的所有后代，
// 并要求提供选中条目的撤销操作。该选项仅对启用了父子条目的数据库生效。省略时保留未选中的子条目。
type TransactionContext map[string]JSONValue

type TransactionCellUpdate struct {
	KeyID string                   `json:"keyID" api:"optional,nullable"`
	RowID string                   `json:"rowID" api:"optional,nullable"`
	Data  TransactionOperationData `json:"data" api:"optional,nullable"`
}

// TransactionOperationData 保留操作数据的字段省略、显式空值及模型层验证时序。
type TransactionOperationData struct{ raw json.RawMessage }

func (value *TransactionOperationData) UnmarshalJSON(data []byte) error {
	value.raw = append(value.raw[:0], data...)
	return nil
}

func (value TransactionOperationData) MarshalJSON() ([]byte, error) {
	if len(value.raw) == 0 {
		return []byte("null"), nil
	}
	return value.raw, nil
}

type TransactionOperationFields struct {
	// globalID 在 addAttrViewCol 中引用当前边界的全局定义，id 应等于 globalID。
	GlobalID string `json:"globalID,omitempty" api:"optional"`
	// 关联明细中的目标单元格修改必须携带上下文；内核重新校验条目仍属于该关系。
	RelationContext *AVRelationContext `json:"relationContext,omitempty" api:"optional,nullable"`
	Action          string             `json:"action" api:"optional,nullable"`
	ID              string             `json:"id" api:"optional,nullable"`
	RootID          string             `json:"rootID" api:"optional,nullable"`
	ParentID        string             `json:"parentID" api:"optional,nullable"`
	PreviousID      string             `json:"previousID" api:"optional,nullable"`
	// NextID 用于 insert、move 的前置同级锚点，优先于 previousID 和 parentID。
	// move 保留源块及折叠标题下辖块的顺序，不将整列表自动解包为列表项。
	NextID            string                   `json:"nextID" api:"optional,nullable"`
	BlockIDs          []string                 `json:"blockIDs" api:"optional,nullable"`
	BlockID           string                   `json:"blockID" api:"optional,nullable"`
	DeckID            string                   `json:"deckID" api:"optional,nullable"`
	AvID              string                   `json:"avID" api:"optional,nullable"`
	SrcIDs            []string                 `json:"srcIDs" api:"optional,nullable"`
	Srcs              []*TransactionSource     `json:"srcs" api:"optional,nullable"`
	IsDetached        bool                     `json:"isDetached" api:"optional,nullable"`
	Name              string                   `json:"name" api:"optional,nullable"`
	Typ               string                   `json:"type" api:"optional,nullable,enum=|block|text|number|date|select|mSelect|url|email|phone|location|mAsset|template|created|updated|checkbox|relation|rollup|lineNumber"`
	Format            string                   `json:"format" api:"optional,nullable"`
	KeyID             string                   `json:"keyID" api:"optional,nullable"`
	RowID             string                   `json:"rowID" api:"optional,nullable"`
	IsTwoWay          bool                     `json:"isTwoWay" api:"optional,nullable"`
	BackRelationKeyID string                   `json:"backRelationKeyID" api:"optional,nullable"`
	RemoveDest        bool                     `json:"removeDest" api:"optional,nullable"`
	Layout            string                   `json:"layout" api:"optional,nullable"`
	GroupID           string                   `json:"groupID" api:"optional,nullable"`
	TargetGroupID     string                   `json:"targetGroupID" api:"optional,nullable"`
	ViewID            string                   `json:"viewID" api:"optional,nullable"`
	ViewIDs           []string                 `json:"viewIDs,omitempty" api:"optional,nullable"`
	IgnoreDefaultFill bool                     `json:"ignoreDefaultFill" api:"optional,nullable"`
	Context           TransactionContext       `json:"context" api:"optional,nullable"`
	CellUpdates       []*TransactionCellUpdate `json:"cellUpdates,omitempty" api:"optional,nullable"`
}

type TransactionOperation struct {
	TransactionOperationFields
	Data    TransactionOperationData `json:"data" api:"optional,nullable"`
	RetData TransactionOperationData `json:"retData" api:"optional,nullable"`
}

type Transaction struct {
	// 仅响应返回的单次联网任务；输入中的同名字段不参与执行，任务绑定提交窗口且五分钟内有效。
	HTTPAutomationJobs []*AVHTTPAutomationJob `json:"httpAutomationJobs,omitempty" api:"optional"`
	// 来源删除预览的认证字节摘要，包含仅删除来源及未选择移出条目的分支；过期时拒绝整笔编辑。
	CollectionRemovalSourceVersions map[string]string       `json:"collectionRemovalSourceVersions,omitempty" api:"optional"`
	Timestamp                       int64                   `json:"timestamp" api:"optional,nullable"`
	DoOperations                    []*TransactionOperation `json:"doOperations" api:"optional,nullable"`
	UndoOperations                  []*TransactionOperation `json:"undoOperations" api:"optional,nullable"`
	TemplateDocTreePlanID           string                  `json:"templateDocTreePlanID,omitempty" api:"optional,nullable"`
}

type AVHTTPAutomationJob struct {
	BoxID    string `json:"boxID,omitempty" api:"optional"`
	ID       string `json:"id"`
	AVID     string `json:"avID"`
	BlockID  string `json:"blockID"`
	Sequence int64  `json:"sequence"`
}

type PerformTransactionsRequest struct {
	Transactions    []*Transaction `json:"transactions"`
	ReqID           float64        `json:"reqId"`
	App             string         `json:"app" api:"optional"`
	Session         string         `json:"session" api:"optional"`
	DecodeError     error          `json:"-"`
	TransactionJSON []byte         `json:"-"`
}

type TransactionHistoryRequest struct {
	RootID  string `json:"rootID"`
	App     string `json:"app" api:"optional"`
	Session string `json:"session" api:"optional"`
}

type TransactionUndoStateRequest struct {
	RootID string `json:"rootID"`
}
type TransactionClearHistoryRequest struct {
	RootID string `json:"rootID" api:"optional"`
}
type TransactionUndoState struct {
	CanUndo            bool     `json:"canUndo"`
	CanRedo            bool     `json:"canRedo"`
	PeekMutatedRootIDs []string `json:"peekMutatedRootIDs"`
}
type TransactionHistoryEmpty struct {
	CanUndo bool `json:"canUndo" api:"const=false"`
	CanRedo bool `json:"canRedo" api:"const=false"`
}
type TransactionHistoryFailure struct {
	Failed bool   `json:"failed" api:"const=true"`
	Msg    string `json:"msg"`
}
type TransactionHistoryApplied struct {
	DoOperations   []*TransactionOperation `json:"doOperations"`
	UndoOperations []*TransactionOperation `json:"undoOperations"`
	MutatedRootIDs []string                `json:"mutatedRootIDs"`
	CanUndo        bool                    `json:"canUndo"`
	CanRedo        bool                    `json:"canRedo"`
	IsUndo         bool                    `json:"isUndo"`
}
type TransactionHistoryResult struct {
	empty   *TransactionHistoryEmpty
	failure *TransactionHistoryFailure
	applied *TransactionHistoryApplied
}

func EmptyTransactionHistory() TransactionHistoryResult {
	return TransactionHistoryResult{empty: &TransactionHistoryEmpty{}}
}
func FailedTransactionHistory(msg string) TransactionHistoryResult {
	return TransactionHistoryResult{failure: &TransactionHistoryFailure{Failed: true, Msg: msg}}
}
func AppliedTransactionHistory(data TransactionHistoryApplied) TransactionHistoryResult {
	return TransactionHistoryResult{applied: &data}
}
func (value TransactionHistoryResult) MarshalJSON() ([]byte, error) {
	if value.empty != nil {
		return json.Marshal(value.empty)
	}
	if value.failure != nil {
		return json.Marshal(value.failure)
	}
	return json.Marshal(value.applied)
}

type TransactionNewItemTemplates struct {
	Templates         []*AVNewItemTemplate `json:"templates" api:"optional,nullable"`
	DefaultTemplateID string               `json:"defaultTemplateID,omitempty" api:"optional,nullable"`
}

// TransactionSubItems 启用双向自身关联字段，省略字段 ID 时创建新字段。
// 停用保留关联值；结构变更保证原子性并支持撤销，parentID 为空表示顶层条目。
type TransactionSubItems struct {
	Enabled       bool   `json:"enabled"`
	ParentKeyID   string `json:"parentKeyID" api:"optional"`
	ChildrenKeyID string `json:"childrenKeyID" api:"optional"`
	ParentName    string `json:"parentName" api:"optional"`
	ChildrenName  string `json:"childrenName" api:"optional"`
}
type TransactionRollup struct {
	Calc *AVRollupCalc `json:"calc" api:"optional"`
}

type TransactionAttributeChange struct {
	Old        map[string]string `json:"old" api:"optional,nullable"`
	New        map[string]string `json:"new" api:"optional,nullable"`
	DataAVType *string           `json:"data-av-type,omitempty" api:"optional"`
}
type TransactionOptionChange struct {
	OldName  string  `json:"oldName"`
	OldColor *string `json:"oldColor,omitempty" api:"optional"`
	NewName  string  `json:"newName"`
	NewDesc  string  `json:"newDesc"`
	NewColor string  `json:"newColor"`
}
type TransactionOptionDescription struct {
	Name string `json:"name"`
	Desc string `json:"desc"`
}
type TransactionCustomColors struct {
	Colors []*AVAttributeViewCustomColor `json:"colors" api:"optional,nullable"`
	Order  []string                      `json:"order" api:"optional,nullable"`
}
type TransactionCardCoverPosition struct {
	Source   string               `json:"source" api:"optional,nullable"`
	Position *AVCardCoverPosition `json:"position" api:"optional"`
}
type TransactionInsertedItems struct {
	InsertedItemIDs []string `json:"insertedItemIDs"`
	ExistingItemIDs []string `json:"existingItemIDs"`
}
type TransactionReplacedItem struct {
	TargetItemID string `json:"targetItemID"`
	Duplicate    bool   `json:"duplicate"`
}
