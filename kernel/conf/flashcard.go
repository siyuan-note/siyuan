// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package conf

import (
	"bytes"
	"fmt"

	"github.com/open-spaced-repetition/go-fsrs/v3"
)

type Flashcard struct {
	AnkiConnectEnabled         bool   `json:"ankiConnectEnabled"`         // 是否接收 AnkiConnect 制卡请求
	AnkiConnectLocalWithoutKey bool   `json:"ankiConnectLocalWithoutKey"` // 是否允许可信本机客户端免密制卡
	AnkiConnectNotebook        string `json:"ankiConnectNotebook"`        // 第三方卡片正文的普通笔记本
	ShowOtherImageMasks        bool   `json:"showOtherImageMasks"`        // 新建图片卡复习时显示其他遮挡区域
	PreferredReviewSetID       string `json:"preferredReviewSetID"`       // 顶栏左键直接复习的卡包 ID
	DocumentReviewMode         string `json:"documentReviewMode"`         // 文档树自定义复习上次确认的模式
	DocumentNormalOrder        string `json:"documentNormalOrder"`        // 文档树自定义复习的间隔复习排序
	DocumentReinforcementOrder string `json:"documentReinforcementOrder"` // 文档树自定义复习的强化练习排序
	OpenMode                   int    `json:"openMode"`                   // 复习打开方式，0：弹窗，1：页签，2：右侧分屏，3：新窗口
	ManagementOpenMode         int    `json:"managementOpenMode"`         // 管理闪卡打开方式，0：弹窗，1：新页签
	RatingButtonSize           int    `json:"ratingButtonSize"`           // 复习评分按钮大小，0：大，1：中，2：紧凑
	AutoRead                   bool   `json:"autoRead"`                   // 复习时自动朗读卡片正面
	SpeechRate                 int    `json:"speechRate"`                 // 朗读速度百分比，0 表示使用卡片模板的速度
	NewCardLimit               int    `json:"newCardLimit"`               // 新卡上限 https://github.com/siyuan-note/siyuan/issues/7695
	ReviewCardLimit            int    `json:"reviewCardLimit"`            // 复习卡上限 https://github.com/siyuan-note/siyuan/issues/7703
	Mark                       bool   `json:"mark"`                       // 是否启用标记制卡 https://github.com/siyuan-note/siyuan/issues/7794
	List                       bool   `json:"list"`                       // 是否启用列表块制卡 https://github.com/siyuan-note/siyuan/issues/7701
	Blockquote                 bool   `json:"blockquote"`                 // 是否启用引述块制卡 https://github.com/siyuan-note/siyuan/issues/11728
	Callout                    bool   `json:"callout"`                    // 是否启用提示块制卡 https://github.com/siyuan-note/siyuan/issues/18333
	SuperBlock                 bool   `json:"superBlock"`                 // 是否启用超级块制卡 https://github.com/siyuan-note/siyuan/issues/7702
	Heading                    bool   `json:"heading"`                    // 是否启用标题块制卡 https://github.com/siyuan-note/siyuan/issues/9005
	Deck                       bool   `json:"deck"`                       // 是否启用卡包制卡 https://github.com/siyuan-note/siyuan/issues/7724
	ReviewMode                 int    `json:"reviewMode"`                 // 复习模式，0：新旧混合，1：新卡优先，2：旧卡优先 https://github.com/siyuan-note/siyuan/issues/10303

	// Apply result optimized by FSRS optimizer https://github.com/siyuan-note/siyuan/issues/9309
	RequestRetention float64 `json:"requestRetention"`
	MaximumInterval  int     `json:"maximumInterval"`
	Weights          string  `json:"weights"`
}

func NewFlashcard() *Flashcard {
	param := fsrs.DefaultParam()
	return &Flashcard{
		RatingButtonSize:           0,
		AutoRead:                   false,
		SpeechRate:                 0,
		DocumentReviewMode:         "normal",
		DocumentNormalOrder:        "default",
		DocumentReinforcementOrder: "default",
		NewCardLimit:               20,
		ReviewCardLimit:            200,
		Mark:                       true,
		List:                       true,
		Blockquote:                 true,
		Callout:                    true,
		SuperBlock:                 true,
		Heading:                    true,
		Deck:                       false,
		ReviewMode:                 0,
		RequestRetention:           param.RequestRetention,
		MaximumInterval:            int(param.MaximumInterval),
		Weights:                    DefaultFSRSWeights(),
	}
}

func DefaultFSRSWeights() string {
	buf := bytes.Buffer{}
	defaultWs := fsrs.DefaultWeights()
	for i, w := range defaultWs {
		fmt.Fprintf(&buf, "%v", w)
		if i < len(defaultWs)-1 {
			buf.WriteString(", ")
		}
	}
	return buf.String()
}
