// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package apicontract

// AVChartSettings 是图表视图保存的完整配置。字段绑定使用稳定 ID，空值或失效绑定需重新选择。
// 按内核本地日期分组，多选字段的每个选项独立统计，求和及平均值忽略空数值。
type AVChartSettings struct {
	Type        string `json:"type" api:"enum=bar|line|pie"`
	GroupKeyID  string `json:"groupKeyID"`
	DateUnit    string `json:"dateUnit" api:"enum=day|month|year"`
	Aggregate   string `json:"aggregate" api:"enum=count|sum|average"`
	NumberKeyID string `json:"numberKeyID"`
}

// AVChartPoint 属于当前视图筛选后的聚合结果，独立于条目分页；空分类的名称为空字符串。
type AVChartPoint struct {
	Name  string  `json:"name"`
	Value float64 `json:"value"`
	// 仅平均值返回计入该分组的非空数值数量，便于合并分组。
	Samples int64 `json:"samples,omitempty" api:"optional"`
}
