// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package av

import "fmt"

func (base *BaseLayout) EffectiveShowRelationIcon() bool {
	// 旧版布局使用 showIcon 同时控制主键和关联、汇总内容中的图标。
	if base.ShowRelationIcon == nil {
		return base.ShowIcon
	}
	return *base.ShowRelationIcon
}

func (base *BaseLayout) SetShowIcon(show bool) {
	// 独立修改主键开关前固定旧版关联图标设置，避免回退值随主键开关变化。
	if base.ShowRelationIcon == nil {
		base.ShowRelationIcon = new(base.ShowIcon)
	}
	base.ShowIcon = show
}

// MissingLayoutError 标识布局类型已保存、布局配置缺失的数据。
type MissingLayoutError struct {
	Type   LayoutType
	ViewID string
}

func (err *MissingLayoutError) Error() string {
	return fmt.Sprintf("%s layout missing in view [%s]", err.Type, err.ViewID)
}

// ValidateLayouts 统一校验布局，拒绝损坏数据并保留原始文件。
func (attrView *AttributeView) ValidateLayouts() error {
	return attrView.validateLayouts(false)
}

func (attrView *AttributeView) validateLayouts(recovery bool) error {
	attrView.restoreLegacyMapColumns()
	if err := attrView.validateCalendarLayouts(recovery); err != nil {
		return err
	}
	if err := attrView.validateTimelineLayouts(recovery); err != nil {
		return err
	}
	for _, view := range attrView.Views {
		if err := view.validateChartLayout(); err != nil {
			return err
		}
	}
	return attrView.validateListLayouts(recovery)
}

// BaseLayout 描述了布局的基础结构。
type BaseLayout struct {
	Spec int    `json:"spec"` // 布局格式版本
	ID   string `json:"id"`   // 布局 ID

	ShowRelationIcon *bool `json:"showRelationIcon,omitempty"` // 是否显示关联、汇总条目图标；缺失或为 null 时沿用 showIcon
	ShowIcon         bool  `json:"showIcon"`                   // 是否显示主键条目图标
	WrapField        bool  `json:"wrapField"`                  // 是否换行字段内容

	// Deprecated: 仅用于读取和升级旧版布局，过滤规则由 View.Filters 维护。
	Filters []*ViewFilter `json:"filters,omitempty"` // 过滤规则
	// Deprecated: 仅用于读取和升级旧版布局，排序规则由 View.Sorts 维护。
	Sorts []*ViewSort `json:"sorts,omitempty"` // 排序规则
	// Deprecated: 仅用于读取和升级旧版布局，分页大小由 View.PageSize 维护。
	PageSize int `json:"pageSize,omitempty"` // 每页条目数
}

// BaseField 描述了字段的基础结构。
type BaseField struct {
	ID     string     `json:"id"`             // 字段 ID
	Wrap   bool       `json:"wrap"`           // 是否换行
	Hidden bool       `json:"hidden"`         // 是否隐藏
	Desc   string     `json:"desc,omitempty"` // 字段描述
	Calc   *FieldCalc `json:"calc,omitempty"` // 计算规则
}

// BaseValue 描述了字段值的基础结构。
type BaseValue struct {
	ID        string  `json:"id"`        // 字段值 ID
	Value     *Value  `json:"value"`     // 字段值
	ValueType KeyType `json:"valueType"` // 字段值类型
}

// BaseInstance 描述了实例的基础结构。
type BaseInstance struct {
	ConditionalColors []*ConditionalColorRule `json:"conditionalColors"`
	ID                string                  `json:"id"`               // ID
	Icon              string                  `json:"icon"`             // 图标
	Name              string                  `json:"name"`             // 名称
	Desc              string                  `json:"desc"`             // 描述
	HideAttrViewName  bool                    `json:"hideAttrViewName"` // 是否隐藏属性视图名称
	Filters           []*ViewFilter           `json:"filters"`          // 过滤规则
	Sorts             []*ViewSort             `json:"sorts"`            // 排序规则
	Group             *ViewGroup              `json:"group"`            // 分组规则
	PageSize          int                     `json:"pageSize"`         // 每页项目数
	ShowRelationIcon  bool                    `json:"showRelationIcon"` // 是否显示关联、汇总条目图标，已解析旧版布局的 showIcon 回退值
	ShowIcon          bool                    `json:"showIcon"`         // 是否显示主键条目图标
	WrapField         bool                    `json:"wrapField"`        // 是否换行字段内容

	GroupKey    *Key       `json:"groupKey,omitempty"`   // 分组字段
	GroupValue  *Value     `json:"groupValue,omitempty"` // 分组值
	Groups      []Viewable `json:"groups,omitempty"`     // 分组实例列表
	GroupCalc   *GroupCalc `json:"groupCalc,omitempty"`  // 分组计算规则和结果
	GroupFolded bool       `json:"groupFolded"`          // 分组是否折叠
	GroupHidden int        `json:"groupHidden"`          // 分组是否隐藏，0：显示，1：空白隐藏，2：手动隐藏
}

// GetBaseLayout 返回当前布局的基础设置，布局缺失时返回 nil。
// 表格、列表和日历共用表格布局的基础设置。
func (view *View) GetBaseLayout() *BaseLayout {
	switch view.LayoutType {
	case LayoutTypeTable, LayoutTypeList, LayoutTypeCalendar, LayoutTypeTimeline, LayoutTypeChart:
		if table := view.GetTableLayout(); nil != table {
			return table.BaseLayout
		}
	case LayoutTypeGallery:
		if nil != view.Gallery {
			return view.Gallery.BaseLayout
		}
	case LayoutTypeKanban:
		if nil != view.Kanban {
			return view.Kanban.BaseLayout
		}
	}
	return nil
}

// GetCardSettings 返回卡片类布局共有的卡片设置，其他布局返回 nil。
func (view *View) GetCardSettings() *CardSettings {
	switch view.LayoutType {
	case LayoutTypeGallery:
		if nil != view.Gallery {
			return &view.Gallery.CardSettings
		}
	case LayoutTypeKanban:
		if nil != view.Kanban {
			return &view.Kanban.CardSettings
		}
	}
	return nil
}

func NewViewBaseInstance(view *View) *BaseInstance {
	showIcon, showRelationIcon, wrapField := true, true, false
	if base := view.GetBaseLayout(); nil != base {
		showIcon, showRelationIcon, wrapField = base.ShowIcon, base.EffectiveShowRelationIcon(), base.WrapField
	}
	return &BaseInstance{
		ConditionalColors: view.EffectiveConditionalColors(),
		ID:                view.ID,
		Icon:              view.Icon,
		Name:              view.Name,
		Desc:              view.Desc,
		HideAttrViewName:  view.HideAttrViewName,
		Filters:           view.Filters,
		Sorts:             view.Sorts,
		Group:             view.Group,
		GroupKey:          view.GroupKey,
		GroupValue:        view.GroupVal,
		GroupCalc:         view.GroupCalc,
		GroupFolded:       view.GroupFolded,
		GroupHidden:       view.GroupHidden,
		PageSize:          view.PageSize,
		ShowIcon:          showIcon,
		ShowRelationIcon:  showRelationIcon,
		WrapField:         wrapField,
	}
}

func (baseInstance *BaseInstance) GetSorts() []*ViewSort {
	return baseInstance.Sorts
}

func (baseInstance *BaseInstance) GetFilters() []*ViewFilter {
	return baseInstance.Filters
}

func (baseInstance *BaseInstance) SetGroups(viewables []Viewable) {
	baseInstance.Groups = viewables
}

func (baseInstance *BaseInstance) SetGroupCalc(group *GroupCalc) {
	baseInstance.GroupCalc = group
}

func (baseInstance *BaseInstance) GetGroupCalc() *GroupCalc {
	return baseInstance.GroupCalc
}

func (baseInstance *BaseInstance) SetGroupFolded(folded bool) {
	baseInstance.GroupFolded = folded
}

func (baseInstance *BaseInstance) GetGroupHidden() int {
	return baseInstance.GroupHidden
}

func (baseInstance *BaseInstance) SetGroupHidden(hidden int) {
	baseInstance.GroupHidden = hidden
}

func (baseInstance *BaseInstance) GetID() string {
	return baseInstance.ID
}

// BaseInstanceField 描述了实例字段的基础结构。
type BaseInstanceField struct {
	ID     string     `json:"id"`     // ID
	Name   string     `json:"name"`   // 名称
	Type   KeyType    `json:"type"`   // 类型
	Icon   string     `json:"icon"`   // 图标
	Wrap   bool       `json:"wrap"`   // 是否换行
	Hidden bool       `json:"hidden"` // 是否隐藏
	Desc   string     `json:"desc"`   // 描述
	Calc   *FieldCalc `json:"calc"`   // 计算规则和结果

	// 以下是某些字段类型的特有属性

	Options        []*SelectOption   `json:"options,omitempty"`        // 选项列表
	NumberFormat   NumberFormat      `json:"numberFormat"`             // 数字字段格式化
	DateFormat     DateDisplayFormat `json:"dateFormat,omitempty"`     // 日期显示格式
	Template       string            `json:"template"`                 // 模板字段内容
	RenderTemplate string            `json:"renderTemplate,omitempty"` // 显示模板内容
	Relation       *Relation         `json:"relation,omitempty"`       // 关联字段
	Rollup         *Rollup           `json:"rollup,omitempty"`         // 汇总字段
	Date           *Date             `json:"date,omitempty"`           // 日期设置
	Created        *Created          `json:"created,omitempty"`        // 创建时间设置
	Updated        *Updated          `json:"updated,omitempty"`        // 更新时间设置
}

func (baseInstanceField *BaseInstanceField) GetID() string {
	return baseInstanceField.ID
}

func (baseInstanceField *BaseInstanceField) GetCalc() *FieldCalc {
	return baseInstanceField.Calc
}

func (baseInstanceField *BaseInstanceField) SetCalc(calc *FieldCalc) {
	baseInstanceField.Calc = calc
}

func (baseInstanceField *BaseInstanceField) GetType() KeyType {
	return baseInstanceField.Type
}

func (baseInstanceField *BaseInstanceField) GetNumberFormat() NumberFormat {
	return baseInstanceField.NumberFormat
}

func (baseInstanceField *BaseInstanceField) GetDateFormat() DateDisplayFormat {
	return baseInstanceField.DateFormat
}

// Collection 描述了一个集合的接口。
// 集合可以是表格、卡片等，包含多个项目。
type Collection interface {

	// GetItems 返回集合中的所有项目。
	GetItems() (ret []Item)

	// SetItems 设置集合中的项目。
	SetItems(items []Item)

	// CountItems 返回集合中的项目数量。
	CountItems() int

	// GetFields 返回集合的所有字段。
	GetFields() []Field

	// GetField 返回指定 ID 的字段。
	GetField(id string) (ret Field, fieldIndex int)

	// GetValue 返回指定项目 ID 和键 ID 的字段值。
	GetValue(itemID, keyID string) (ret *Value)

	// GetSorts 返回集合的排序规则。
	GetSorts() []*ViewSort

	// GetFilters 返回集合的过滤规则。
	GetFilters() []*ViewFilter
}

// Field 描述了一个字段的接口。
type Field interface {

	// GetID 返回字段的 ID。
	GetID() string

	// GetType 返回字段的类型。
	GetType() KeyType

	// GetCalc 返回字段的计算规则和结果。
	GetCalc() *FieldCalc

	// SetCalc 设置字段的计算规则和结果。
	SetCalc(*FieldCalc)

	// GetNumberFormat 返回数字字段的格式化设置。
	GetNumberFormat() NumberFormat

	// GetDateFormat 返回日期字段的显示格式。
	GetDateFormat() DateDisplayFormat
}

// Item 描述了一个项目的接口。
// 项目可以是表格行、卡片等。
type Item interface {

	// GetBlockValue 返回主键的值。
	GetBlockValue() *Value

	// GetValues 返回项目的所有字段值。
	GetValues() []*Value

	// GetValue 返回指定键 ID 的字段值。
	GetValue(keyID string) (ret *Value)

	// GetID 返回项目的 ID。
	GetID() string
}
