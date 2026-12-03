// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package apicontract

type FlashcardMarkReviewRequest struct {
	SourceID     string `json:"sourceID"`
	BlockID      string `json:"blockID"`
	Mode         string `json:"mode"`
	UpdatedAt    int64  `json:"updatedAt"`
	Confirmation string `json:"confirmation,omitempty" api:"optional"`
}

type FlashcardMarkReviewResult struct {
	Kept         int    `json:"kept"`
	Created      int    `json:"created"`
	Retired      int    `json:"retired"`
	Confirmation string `json:"confirmation,omitempty" api:"optional"`
	Applied      bool   `json:"applied"`
}
