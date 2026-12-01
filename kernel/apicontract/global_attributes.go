// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package apicontract

// GlobalAttributeScope 的 box 可固定加密笔记本边界，省略 blockID 和 box 表示普通工作空间。
type GlobalAttributeScope struct {
	BlockID string `json:"blockID,omitempty" api:"optional"`
	Box     string `json:"box,omitempty" api:"optional"`
}

type GlobalAttributeOption struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Color string `json:"color,omitempty" api:"optional"`
}

type GlobalAttributeField struct {
	// 已移出属性库的字段保留定义，以便继续读取现有块值和数据库引用。
	Archived  bool   `json:"archived,omitempty" api:"optional"`
	ShowInDOM bool   `json:"showInDOM,omitempty" api:"optional"`
	ID        string `json:"id"`
	Name      string `json:"name"`
	Type      string `json:"type" api:"enum=text|number|date|select|mSelect|url|email|phone|location|mAsset|template|created|updated|checkbox|relation|rollup"`
	// attribute 将文本字段映射到原有块属性。空值使用字段 ID 对应的块属性。
	Attribute string `json:"attribute,omitempty" api:"optional"`
	// LegacyOptions 记录旧版游离行曾使用的选项名称，以便从旧数据恢复稳定 ID。
	LegacyOptions   map[string]string       `json:"legacyOptions,omitempty" api:"optional"`
	Options         []GlobalAttributeOption `json:"options,omitempty" api:"optional"`
	Template        string                  `json:"template,omitempty" api:"optional"`
	TargetAVID      string                  `json:"targetAVID,omitempty" api:"optional"`
	RelationFieldID string                  `json:"relationFieldID,omitempty" api:"optional"`
	TargetKeyID     string                  `json:"targetKeyID,omitempty" api:"optional"`
	Calculation     string                  `json:"calculation,omitempty" api:"optional"`
}

type GlobalAttributeType struct {
	ID      string   `json:"id"`
	Name    string   `json:"name"`
	Parents []string `json:"parents"`
	Fields  []string `json:"fields"`
}

type GlobalAttributeCatalog struct {
	Spec     int                    `json:"spec"`
	Revision string                 `json:"revision"`
	Fields   []GlobalAttributeField `json:"fields"`
	Types    []GlobalAttributeType  `json:"types"`
}

type SetGlobalAttributeCatalogRequest struct {
	GlobalAttributeScope
	Catalog GlobalAttributeCatalog `json:"catalog"`
}

type GlobalAttributeBindingRequest struct {
	Box     string `json:"box,omitempty" api:"optional"`
	BlockID string `json:"blockID"`
	AvID    string `json:"avID"`
	ItemID  string `json:"itemID"`
	NextID  string `json:"nextID"`
}

type GlobalAttributeConflict struct {
	Name       string `json:"name"`
	Token      string `json:"token"`
	BlockValue string `json:"blockValue"`
	RowValue   string `json:"rowValue"`
}

type GlobalAttributeUsageRequest struct {
	GlobalAttributeScope
	ID string `json:"id"`
}

type GlobalAttributeUsage struct {
	Blocks    int `json:"blocks"`
	Databases int `json:"databases"`
	Types     int `json:"types"`
}
