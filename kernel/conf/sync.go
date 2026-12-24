// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package conf

import "strings"

const SyncResultCloudPending = 3

type Sync struct {
	Configured          bool     `json:"configured"`
	CloudName           string   `json:"cloudName"`           // 云端同步目录名称
	Enabled             bool     `json:"enabled"`             // 是否开启同步
	Perception          bool     `json:"perception"`          // 是否开启感知
	Mode                int      `json:"mode"`                // 同步模式，0：未设置（为兼容已有配置，initConf 函数中会转换为 1），1：自动，2：手动 https://github.com/siyuan-note/siyuan/issues/5089，3：完全手动 https://github.com/siyuan-note/siyuan/issues/7295
	Interval            int      `json:"interval"`            // 自动同步间隔，单位：秒
	Synced              int64    `json:"synced"`              // 最近同步时间
	Stat                string   `json:"stat"`                // 最近同步统计信息
	LastResult          int      `json:"lastResult"`          // 最近同步结果：0 未知，1 成功，2 失败，3 等待云端确认
	GenerateConflictDoc bool     `json:"generateConflictDoc"` // 云端同步冲突时是否生成冲突文档
	AssetDownloadMode   int      `json:"assetDownloadMode"`   // 当前设备的资源下载模式，0：全部下载，1：按需下载
	Provider            int      `json:"provider"`            // 云端存储服务提供者
	S3                  *S3      `json:"s3"`                  // S3 对象存储服务配置
	WebDAV              *WebDAV  `json:"webdav"`              // WebDAV 服务配置
	Local               *Local   `json:"local"`               // 本地文件系统服务配置
	LAN                 *LANSync `json:"lan"`                 // 局域网同步加速配置
}

func NewSync() *Sync {
	return &Sync{
		CloudName:           "main",
		Enabled:             false,
		Perception:          false,
		Mode:                1,
		GenerateConflictDoc: false,
		Provider:            ProviderSiYuan,
		Interval:            30,
		LAN:                 &LANSync{MaxConcurrentReqs: 16},
	}
}

type LANSync struct {
	Enabled           bool `json:"enabled"`           // 是否启用局域网同步加速
	MaxConcurrentReqs int  `json:"maxConcurrentReqs"` // 最大并发请求数
}

type S3 struct {
	Endpoint       string `json:"endpoint"`       // 服务端点
	AccessKey      string `json:"accessKey"`      // Access Key
	SecretKey      string `json:"secretKey"`      // Secret Key
	Bucket         string `json:"bucket"`         // 存储空间
	Region         string `json:"region"`         // 存储区域
	PathStyle      bool   `json:"pathStyle"`      // 是否使用路径风格
	SkipTlsVerify  bool   `json:"skipTlsVerify"`  // 是否跳过 TLS 验证
	Timeout        int    `json:"timeout"`        // 超时时间，单位：秒
	ConcurrentReqs int    `json:"concurrentReqs"` // 并发请求数
}

type WebDAV struct {
	Endpoint       string `json:"endpoint"`       // 服务端点
	Username       string `json:"username"`       // 用户名
	Password       string `json:"password"`       // 密码
	SkipTlsVerify  bool   `json:"skipTlsVerify"`  // 是否跳过 TLS 验证
	Timeout        int    `json:"timeout"`        // 超时时间，单位：秒
	ConcurrentReqs int    `json:"concurrentReqs"` // 并发请求数
}

type Local struct {
	Endpoint       string `json:"endpoint"`       // 服务端点 (本地文件系统目录)
	Timeout        int    `json:"timeout"`        // 超时时间，单位：秒
	ConcurrentReqs int    `json:"concurrentReqs"` // 并发请求数
}

const (
	ProviderSiYuan = 0 // ProviderSiYuan 为思源官方提供的云端存储服务
	ProviderS3     = 2 // ProviderS3 为 S3 协议对象存储提供的云端存储服务
	ProviderWebDAV = 3 // ProviderWebDAV 为 WebDAV 协议提供的云端存储服务
	ProviderLocal  = 4 // ProviderLocal 为本地文件系统提供的存储服务
)

func ProviderToStr(provider int) string {
	switch provider {
	case ProviderSiYuan:
		return "SiYuan"
	case ProviderS3:
		return "S3"
	case ProviderWebDAV:
		return "WebDAV"
	case ProviderLocal:
		return "Local File System"
	}
	return "Unknown"
}

func (s *Sync) HasConfiguredSync() bool {
	if s == nil {
		return false
	}
	if s.Configured || s.Enabled || s.Synced != 0 || s.LastResult != 0 {
		return true
	}
	if name := strings.TrimSpace(s.CloudName); name != "" && name != "main" {
		return true
	}
	return (s.S3 != nil && strings.TrimSpace(s.S3.Endpoint) != "" && strings.TrimSpace(s.S3.Bucket) != "") ||
		(s.WebDAV != nil && strings.TrimSpace(s.WebDAV.Endpoint) != "") ||
		(s.Local != nil && strings.TrimSpace(s.Local.Endpoint) != "")
}
