// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package apicontract

type CloudMCPEntry struct {
	ID     string `json:"id"`
	App    string `json:"app"`
	Time   int64  `json:"time"`
	Method string `json:"method"`
}

type CloudMCPStatus struct {
	Supported bool            `json:"supported"`
	Enabled   bool            `json:"enabled"`
	Endpoint  string          `json:"endpoint"`
	State     string          `json:"state"`
	Pending   []CloudMCPEntry `json:"pending"`
	Grants    []CloudMCPEntry `json:"grants"`
	History   []CloudMCPEntry `json:"history"`
}

type CloudMCPRequest struct {
	Action string `json:"action"`
	ID     string `json:"id" api:"optional"`
}
