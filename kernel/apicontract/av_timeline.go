// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package apicontract

// AVTimelineSettings 是 setAttrViewTimeline 事务的完整设置数据，也是时间线布局的持久化字段和显示设置。
// 缩放级别、浏览窗口和滚动位置由各编辑器独立维护，不写入共享设置。
// 切换布局保留其他布局及分组设置；时间线渲染不应用分组。
type AVTimelineSettings struct {
	// 绑定一个 date、created 或 updated 字段；后两者不支持通过时间线拖动修改。
	// date 字段有显示模板时，以模板输出的纯文本日期排布，保留原始 date 值，不允许通过时间线改期。
	// 其他规则与 AVCalendarSettings.DateKeyID 一致；空字符串表示未绑定，字段缺失或类型变化时保留绑定。
	DateKeyID string `json:"dateKeyID"`
	// 可选结束日期字段，支持与开始字段相同的日期类型和显示模板规则。
	// 省略、空字符串或同一个字段沿用开始字段单元格中的区间。使用不同字段时只取两列的主日期。
	// 只填写一列时在该日期显示条目。结束绑定失效时保留绑定，按开始字段的主日期显示。
	EndDateKeyID string `json:"endDateKeyID,omitempty" api:"optional"`
	// 可选单选字段，使用已有选项颜色；空字符串表示不使用字段颜色。
	ColorKeyID string `json:"colorKeyID"`
	// 是否在时间线条目中显示非主键字段的名称；省略时关闭，按视图保存，支持撤销和重做。
	DisplayFieldName bool `json:"displayFieldName,omitempty" api:"optional"`
}

// AVTimelineRange 是本次渲染的毫秒时间戳半开区间 [start, end)，不持久化。
// 必须满足 start < end，跨度不超过 3660 * 24 小时，timeZone 必须是有效的 IANA 时区。
// 日期按该时区解释：全天结束日期包含当天，带时间的结束端点不包含在区间内。
// 日期缺少一个端点时按单点处理；反向区间按开始端点显示，原值保持不变；无日期条目不显示。
// 时间线在筛选和排序后按区间交集取行，不应用行分页；定位目标可额外包含区间外的匹配条目。
// 渲染请求省略此参数或传 null 时不限制日期范围，保留完整渲染及导出的调用兼容性。
type AVTimelineRange struct {
	Start    int64  `json:"start"`
	End      int64  `json:"end"`
	TimeZone string `json:"timeZone"`
}

type AVLayoutTimeline struct {
	*AVBaseLayout
	Columns []*AVViewTableColumn `json:"columns" api:"optional,nullable"`
	// 兼容旧版行顺序；空列表与底层布局一致省略，非空列表保持原有顺序。
	RowIDs   []string           `json:"rowIds,omitempty" api:"optional,nullable"`
	Settings AVTimelineSettings `json:"settings"`
}

// AVTimelineUndatedData 返回当前时间线视图中待安排条目的单页数据。
// total 在视图筛选、上下文筛选、全局搜索及本列表标题搜索之后计算；日期范围不影响结果。
type AVTimelineUndatedData struct {
	Rows  []*AVTableRow `json:"rows" api:"optional,nullable"`
	Total int           `json:"total"`
}
