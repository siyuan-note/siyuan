// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package apicontract

// PreBlockRefTarget 按完整标题或绝对日期定位。Notebook 默认为来源笔记本，不能跨加密边界。
// Kind 默认 document，必须提供 title。dailyNote 仅接受 YYYY-MM-DD 格式的 date，不重新解释相对日期。
type PreBlockRefTarget struct {
	Notebook string `json:"notebook" api:"optional"`
	Kind     string `json:"kind" api:"optional"`
	Title    string `json:"title" api:"optional"`
	Date     string `json:"date" api:"optional"`
}

type GetPreBlockRefRequest struct {
	Notebook string            `json:"notebook"`
	Target   PreBlockRefTarget `json:"target"`
}

type InsertPreBlockRefRequest struct {
	Notebook string            `json:"notebook"`
	ID       string            `json:"id"`
	Target   PreBlockRefTarget `json:"target"`
	Anchor   string            `json:"anchor" api:"optional"`
}

// ResolvePreBlockRefRequest 将指定来源块中的同组标记绑定到选定文档。处理整组必须显式设置 all。
type ResolvePreBlockRefRequest struct {
	Notebook string            `json:"notebook"`
	Target   PreBlockRefTarget `json:"target"`
	ID       string            `json:"id"`
	BlockIDs []string          `json:"blockIDs" api:"optional"`
	All      bool              `json:"all" api:"optional"`
}

type PreBlockRefCandidate struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	Path  string `json:"path"`
}

type PreBlockRefSource struct {
	Notebook string `json:"notebook"`
	ID       string `json:"id"`
	RootID   string `json:"rootID"`
	Path     string `json:"path"`
	Anchor   string `json:"anchor"`
}

// PreBlockRefInfo 中每处预引用保留一行来源。同一来源块可重复出现，返回的是查询或写入前的快照。
type PreBlockRefInfo struct {
	Candidates []PreBlockRefCandidate `json:"candidates"`
	Sources    []PreBlockRefSource    `json:"sources"`
}

// PreBlockRefResult 的 Type 为 pre-block-ref 或 block-ref，只有正式引用返回非空 ID。
// Converted 与 Failed 统计本次批量转换成功、失败的处数。单次追加不重复计入。
type PreBlockRefResult struct {
	Type      string           `json:"type"`
	ID        string           `json:"id"`
	Converted int              `json:"converted"`
	Failed    int              `json:"failed"`
	Info      *PreBlockRefInfo `json:"info"`
}
