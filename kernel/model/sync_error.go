// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"

	"github.com/aws/smithy-go"
	smithyhttp "github.com/aws/smithy-go/transport/http"
	"github.com/siyuan-note/dejavu"
	"github.com/siyuan-note/dejavu/cloud"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/studio-b12/gowebdav"
)

// 状态栏和 API 使用简短的本地化原因，通知另附操作建议。路径、对象 ID 和原始错误只写日志。
var repoFailureReasons = []struct {
	cause     error
	key       int
	folderKey int
	advice    string
}{
	{dejavu.ErrInvalidSnapshotRef, 487, 0, "local"},
	{dejavu.ErrMissingSnapshotIndex, 488, 0, "local"},
	{dejavu.ErrMissingLatestIndex, 489, 503, "all"},
	{dejavu.ErrMissingSyncIndex, 490, 504, "all"},
	{dejavu.ErrSnapshotIndexMismatch, 491, 0, "local"},
	{dejavu.ErrInvalidSnapshotIndex, 492, 0, "local"},
	{dejavu.ErrMissingSnapshotFile, 493, 0, "local"},
	{dejavu.ErrMissingSnapshotChunk, 494, 0, "local"},
	{dejavu.ErrRepoReadPermission, 495, 0, "permission"},
	{dejavu.ErrSnapshotFileRead, 496, 0, "local"},
	{dejavu.ErrInconsistentIndexedFile, 497, 0, "local"},
	{dejavu.ErrCloudFileMismatch, 498, 505, "retry"},
	{dejavu.ErrCloudChunkMismatch, 499, 506, "retry"},
	{dejavu.ErrCloudHistoryMismatch, 500, 507, "history"},
	{dejavu.ErrMissingSyncData, 501, 0, "all"},
	{dejavu.ErrMissingBackupData, 502, 0, "local"},
}

func repoFailureReason(err error, provider int) (int, string) {
	for _, reason := range repoFailureReasons {
		if errors.Is(err, reason.cause) {
			if provider == conf.ProviderLocal && reason.folderKey != 0 {
				return reason.folderKey, reason.advice
			}
			return reason.key, reason.advice
		}
	}
	return 23, "all"
}

// RepoFailureNotice 为 HTTP 和 WebSocket 提供相同的通知元数据。仅传递内置标识，按钮由前端按宿主能力生成。
func RepoFailureNotice(err error, backup bool) (message, notice string) {
	if !errors.Is(err, dejavu.ErrRepoFatal) {
		return "", ""
	}
	storage := Conf.Sync.Load().Provider
	key, advice := repoFailureReason(err, storage)
	title := 80
	if backup {
		title = 84
	}
	provider := conf.ProviderToStr(storage)
	message = fmt.Sprintf(Conf.Language(title), Conf.Language(key)+" (Provider: "+provider+")")
	notice = fmt.Sprintf("%d;%d;%s;%s", title, key, advice, provider)
	return
}

// cloudLockErrorDetail 仅展示本地化的错误类别和主机名，不展示请求地址、凭据或响应正文。
func cloudLockErrorDetail(err error, language func(int) string) string {
	if detail := cloudHTTPErrorDetail(err, language); detail != "" {
		return detail
	}
	var dnsErr *net.DNSError
	var networkErr net.Error
	var requestErr *url.Error
	number := 0
	host := ""
	switch {
	case errors.As(err, &dnsErr):
		number = 408
		host = dnsErr.Name
	case errors.Is(err, context.DeadlineExceeded):
		number = 24
	case errors.As(err, &networkErr):
		if networkErr.Timeout() {
			number = 24
		} else {
			number = 409
		}
	case errors.Is(err, io.EOF), errors.Is(err, io.ErrUnexpectedEOF):
		number = 409
	case errors.Is(err, os.ErrPermission):
		number = 33
	}
	if 0 == number {
		return ""
	}
	if "" == host && errors.As(err, &requestErr) {
		if address, parseErr := url.Parse(requestErr.URL); nil == parseErr {
			host = address.Hostname()
		}
	}
	detail := language(number)
	if safeCloudErrorHost(host) {
		detail += " [" + host + "]"
	}
	return detail
}

// S3 网关可能返回 HTML 错误页，优先使用响应状态码，避免将 XML 解析错误中的 closed 误判为连接中断。
func cloudHTTPErrorDetail(err error, language func(int) string) string {
	var response *smithyhttp.ResponseError
	if !errors.As(err, &response) {
		return webDAVErrorDetail(err, language)
	}
	status := response.HTTPStatusCode()
	var number int
	switch status {
	case http.StatusTooManyRequests:
		number = 511
	case http.StatusServiceUnavailable:
		number = 219
		var apiErr smithy.APIError
		if errors.As(response, &apiErr) && apiErr.ErrorCode() == "SlowDown" {
			number = 511
		}
	default:
		return ""
	}
	return fmt.Sprintf("%s (HTTP %d)", language(number), status)
}

// webDAVErrorDetail 仅从类型化错误提取状态码，避免将地址、凭据和响应正文带入提示。
func webDAVErrorDetail(err error, language func(int) string) string {
	if errors.Is(err, cloud.ErrWebDAVInvalidResponse) {
		return language(430)
	}
	var status gowebdav.StatusError
	if !errors.As(err, &status) {
		var pathErr *os.PathError
		if errors.As(err, &pathErr) && pathErr.Op == "Mkdir" && errors.Is(err, os.ErrExist) {
			return language(429)
		}
		return ""
	}
	number := 249
	switch status.Status {
	case http.StatusBadRequest:
		number = 425
	case http.StatusUnauthorized:
		number = 426
	case http.StatusForbidden:
		number = 427
	case http.StatusMethodNotAllowed:
		number = 428
	case http.StatusConflict:
		number = 429
	case http.StatusTooManyRequests:
		number = 250
	default:
		if status.Status >= 500 {
			number = 219
		}
	}
	return fmt.Sprintf("%s (HTTP %d)", language(number), status.Status)
}

// safeCloudErrorHost 限制主机名字符，防止异常字段携带 HTML、路径或查询参数。
func safeCloudErrorHost(host string) bool {
	if "" == host || 253 < len(host) {
		return false
	}
	if nil != net.ParseIP(host) {
		return true
	}
	for label := range strings.SplitSeq(strings.TrimSuffix(host, "."), ".") {
		if "" == label || 63 < len(label) || '-' == label[0] || '-' == label[len(label)-1] {
			return false
		}
		for _, ch := range label {
			if !('a' <= ch && ch <= 'z' || 'A' <= ch && ch <= 'Z' || '0' <= ch && ch <= '9' || '-' == ch) {
				return false
			}
		}
	}
	return true
}

// safeWebDAVEndpoint 仅保留协议和主机端口，不记录用户信息、路径、查询或片段。
func safeWebDAVEndpoint(endpoint string) string {
	address, err := url.Parse(endpoint)
	if err != nil || (address.Scheme != "http" && address.Scheme != "https") || !safeCloudErrorHost(address.Hostname()) {
		return ""
	}
	return address.Scheme + "://" + address.Host
}
