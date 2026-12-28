// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package apicontract

type WorkspaceInfoData struct {
	WorkspaceDir string `json:"workspaceDir"`
	SiyuanVer    string `json:"siyuanVer"`
}

type BootProgressData struct {
	Progress int32  `json:"progress"`
	Details  string `json:"details"`
}

type NetworkProxy struct {
	Scheme string `json:"scheme"`
	Host   string `json:"host"`
	Port   string `json:"port"`
}

type NetworkData struct {
	Proxy *NetworkProxy `json:"proxy"`
}

type LockScreenRequest struct {
	LockScreenMode float64 `json:"lockScreenMode"`
}

type NetworkServeRequest struct {
	NetworkServe bool `json:"networkServe"`
}

type NetworkServeTLSRequest struct {
	NetworkServeTLS bool `json:"networkServeTLS"`
}

type AutoLaunchRequest struct {
	AutoLaunch float64 `json:"autoLaunch"`
}

type DownloadInstallPkgRequest struct {
	DownloadInstallPkg bool `json:"downloadInstallPkg"`
}

// SettingsWindowRequest 更新工作空间的独立设置窗口开关，仅桌面 Electron 客户端使用。
type SettingsWindowRequest struct {
	SettingsWindow bool `json:"settingsWindow"`
}

type UpdateChannelRequest struct {
	UpdateChannel string `json:"updateChannel"`
}

type BlockIDsRequest struct {
	IDs []string `json:"ids"`
}

type DOMTextRequest struct {
	DOM string `json:"dom"`
}

type RemoveBookmarkRequest struct {
	Bookmark string `json:"bookmark"`
}

type RenameBookmarkRequest struct {
	OldBookmark string `json:"oldBookmark"`
	NewBookmark string `json:"newBookmark"`
}

type RemoveTagRequest struct {
	Label string `json:"label"`
}

type TagReferenceRequest struct {
	// DirectOnly 仅检查是否直接使用，跳过重命名预览。
	DirectOnly bool   `json:"directOnly" api:"optional"`
	Label      string `json:"label"`
}
type TagReferenceInfo struct {
	// TargetIDs 为排序后的关联文档集合，Blocked 为无法安全重命名的文档标题。仅检查直接使用时两者为空。
	TargetIDs []string `json:"targetIDs"`
	Blocked   []string `json:"blocked"`
	Direct    bool     `json:"direct"`
	Documents int      `json:"documents"`
}

type RenameTagRequest struct {
	// TargetIDs 可选，传入预览返回的完整有序 ID 列表，集合变化时拒绝写入。
	TargetIDs []string `json:"targetIDs" api:"optional"`
	// Documents 可选，提供后在写入前核对受影响的文档数。
	Documents *int   `json:"documents" api:"optional,nullable"`
	OldLabel  string `json:"oldLabel"`
	NewLabel  string `json:"newLabel" api:"trim"`
}

type BatchSetBlockAttrsRequest struct {
	BlockAttrs []SetBlockAttrsRequest `json:"blockAttrs"`
}

type EditorReadOnlyRequest struct {
	ReadOnly bool `json:"readonly"`
}

type VirtualBlockRefRequest struct {
	Keywords []string `json:"keywords"`
}

type GetTagRequest struct {
	IgnoreMaxListHint bool    `json:"ignoreMaxListHint" api:"optional,nullable"`
	App               string  `json:"app" api:"optional,nullable"`
	Sort              float64 `json:"sort" api:"optional,nullable"`
}

type TagData struct {
	Name     string     `json:"name"`
	Label    string     `json:"label"`
	Children []*TagData `json:"children"`
	Type     string     `json:"type"`
	Depth    int        `json:"depth"`
	Count    int        `json:"count"`
}

type ReorderTagRequest struct {
	Label    string `json:"label"`
	Target   string `json:"target"`
	Position string `json:"position" api:"enum=before|after"`
}
