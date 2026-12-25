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

// PreBlockRefHints 仅查询紧凑计数。Additional 为同批附加目标，Related 允许按标题关键词复用已有分组。
// 关键词仅用于建议，不改变自动转换使用的完整标题。无权访问或尚未就绪的附加目标不返回。
type PreBlockRefHints struct {
	Additional []PreBlockRefTarget `json:"additional" api:"optional"`
	Related    bool                `json:"related" api:"optional"`
}

type PreBlockRefHint struct {
	Notebook string `json:"notebook"`
	Kind     string `json:"kind"`
	Value    string `json:"value"`
	Count    int    `json:"count"`
	Matches  int    `json:"matches"`
	UniqueID string `json:"uniqueID"`
}

// PreBlockRefGroup 是普通笔记本中按目标笔记本、类别和完整标题或日期汇总的预引用。
// Count 按出现次数统计，同一来源块内的重复标记分别计数。
type PreBlockRefGroup struct {
	Notebook string `json:"notebook"`
	Kind     string `json:"kind"`
	Value    string `json:"value"`
	Count    int    `json:"count"`
}

type GetPreBlockRefRequest struct {
	Hints    *PreBlockRefHints `json:"hints,omitempty" api:"optional"`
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
// ReferenceKind 省略时按原范围处理所有类型，block 仅处理普通预引用，tag 仅处理标签式预引用。选择同名文档时 tag 必须显式指定 all。
// 跨普通笔记本新建后仅可通过 all 和 destination 显式改向整组，目标必须是新笔记本内同名的文档。
// ExistingBlock 默认为 false。显式选择已有块时只转换指定 blockIDs 中的同组标记，
// 目标必须在打开的普通笔记本中，跨普通笔记本时用 destination 指定目标笔记本。
type ResolvePreBlockRefRequest struct {
	ReferenceKind string            `json:"referenceKind" api:"optional"`
	ExistingBlock bool              `json:"existingBlock" api:"optional"`
	Destination   string            `json:"destination" api:"optional"`
	Notebook      string            `json:"notebook"`
	Target        PreBlockRefTarget `json:"target"`
	ID            string            `json:"id"`
	BlockIDs      []string          `json:"blockIDs" api:"optional"`
	All           bool              `json:"all" api:"optional"`
}

type PreBlockRefCandidate struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	Path  string `json:"path"`
}

// Context 为来源块中锚文本附近的纯文本，缺少正文时为空。
type PreBlockRefSource struct {
	// Tag 标识标签式预引用，旧版响应省略时按普通预引用处理。
	Tag      bool   `json:"tag,omitempty" api:"optional"`
	Context  string `json:"context"`
	Notebook string `json:"notebook"`
	ID       string `json:"id"`
	RootID   string `json:"rootID"`
	Path     string `json:"path"`
	Anchor   string `json:"anchor"`
}

// PreBlockRefInfo 中每处预引用保留一行来源。同一来源块可重复出现，返回的是查询或写入前的快照。
type PreBlockRefInfo struct {
	Hints      []PreBlockRefHint      `json:"hints,omitempty"`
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
