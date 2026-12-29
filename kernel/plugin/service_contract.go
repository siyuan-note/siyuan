// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/88250/gulu"
	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/filelock"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
	"google.golang.org/protobuf/proto"
)

func PreparePrivateService(c *gin.Context, _ apicontract.EmptyRequest) apicontract.Response[apicontract.PluginServiceContent] {
	return preparePluginService(c, AccessScopePrivate)
}

func pluginServiceStream(mode apicontract.PluginServiceMode, status int, write func()) apicontract.Response[apicontract.PluginServiceContent] {
	return apicontract.StreamPluginService(mode, status, func(http.ResponseWriter, *http.Request) { write() })
}

func pluginServiceError(c *gin.Context, status int, message string) apicontract.Response[apicontract.PluginServiceContent] {
	return pluginServiceStream(apicontract.PluginServiceAdmission, status, func() { writePluginServiceError(c, status, message) })
}

func writePluginServiceError(c *gin.Context, status int, message string) {
	c.String(status, "%s", message)
}

// replaceServiceResponse 在没有写出任何内容时将响应改为 500，并移除描述原响应体的响应头。
func replaceServiceResponse(c *gin.Context, message string) {
	for _, header := range []string{"Content-Disposition", "Content-Type", "Content-Length"} {
		c.Writer.Header().Del(header)
	}
	writePluginServiceError(c, http.StatusInternalServerError, message)
}

func preparePluginService(c *gin.Context, scope AccessScope) apicontract.Response[apicontract.PluginServiceContent] {
	name := c.Param("name")

	p := GetManager().GetPlugin(name)
	if p == nil {
		return pluginServiceError(c, http.StatusNotFound, fmt.Sprintf("[plugin:%s] not found", name))
	}
	if p.State() != PluginStateRunning {
		return pluginServiceError(c, http.StatusServiceUnavailable, fmt.Sprintf("[plugin:%s] is not running", name))
	}

	request, parseErr := parseRequest(c)
	if parseErr != nil {
		return pluginServiceError(c, http.StatusBadRequest, fmt.Sprintf("[plugin:%s] Error occurred while parsing HTTP request: %s", name, parseErr))
	}

	if request.Context.IsWebsocket {
		return pluginServiceStream(apicontract.PluginServiceWebSocket, 101, func() {
			handleErr := p.handleWebSocketRequest(c, request, scope)
			if handleErr != nil {
				msg := fmt.Sprintf("[plugin:%s] Error occurred while handling WebSocket request: %s", name, handleErr)
				logging.LogWarn(msg)
				c.String(http.StatusInternalServerError, msg)
			}
		})
	}

	if request.Context.IsSse {
		return pluginServiceStream(apicontract.PluginServiceSSE, 200, func() {
			handleErr := p.handleServerSentEventRequest(c, request, scope)
			if handleErr == nil {
				return
			}
			msg := fmt.Sprintf("[plugin:%s] Error occurred while handling SSE request: %s", name, handleErr)
			status := http.StatusServiceUnavailable
			if !p.stopped() {
				status = http.StatusInternalServerError
				logging.LogWarn(msg)
			}
			if c.Writer.Written() {
				abortServiceResponse(c) // 正常结束的事件流不会使客户端重新连接
			}
			writePluginServiceError(c, status, msg)
		})
	}

	response, handleErr := p.handleHttpRequest(c, request, scope)
	if handleErr != nil {
		msg := fmt.Sprintf("[plugin:%s] Error occurred while handling HTTP request: %s", name, handleErr)
		logging.LogWarn(msg)
		return pluginServiceError(c, http.StatusInternalServerError, msg)
	}

	if response == nil {
		return pluginServiceStream(apicontract.PluginServiceEmpty, 500, func() { c.Status(500) })
	}
	return pluginServiceHTTPResponse(p, c, name, response)
}

func pluginServiceHTTPResponse(p *KernelPlugin, c *gin.Context, name string, response *HttpResponse) apicontract.Response[apicontract.PluginServiceContent] {

	// 插件头覆盖中间件设置的同名响应头，同一响应头的多个值与 Cookie 逐个追加。
	for headerKey, headerValues := range response.Headers {
		for i, headerValue := range headerValues {
			if i == 0 {
				c.Header(headerKey, headerValue)
			} else {
				c.Writer.Header().Add(headerKey, headerValue)
			}
		}
	}

	for _, cookie := range response.Cookies {
		http.SetCookie(c.Writer, cookie)
	}

	// 按声明优先级选择唯一响应模式，流执行时使用对应序列化器。
	if response.Body != nil {
		if response.Body.Data != nil {
			switch response.Body.Data.Type {
			case SerializedTypeJSON:
				return pluginServiceStream(apicontract.PluginServiceJSON, response.StatusCode, func() { c.JSON(response.StatusCode, response.Body.Data.Data) })
			case SerializedTypeJSONP:
				return pluginServiceStream(apicontract.PluginServiceJSONP, response.StatusCode, func() { c.JSONP(response.StatusCode, response.Body.Data.Data) })
			case SerializedTypeAsciiJSON:
				return pluginServiceStream(apicontract.PluginServiceASCIIJSON, response.StatusCode, func() { c.AsciiJSON(response.StatusCode, response.Body.Data.Data) })
			case SerializedTypeIndentedJSON:
				return pluginServiceStream(apicontract.PluginServiceIndentedJSON, response.StatusCode, func() { c.IndentedJSON(response.StatusCode, response.Body.Data.Data) })
			case SerializedTypePureJSON:
				return pluginServiceStream(apicontract.PluginServicePureJSON, response.StatusCode, func() { c.PureJSON(response.StatusCode, response.Body.Data.Data) })
			case SerializedTypeSecureJSON:
				return pluginServiceStream(apicontract.PluginServiceSecureJSON, response.StatusCode, func() { c.SecureJSON(response.StatusCode, response.Body.Data.Data) })

			case SerializedTypeXML:
				return pluginServiceStream(apicontract.PluginServiceXML, response.StatusCode, func() {
					writeSerializedServiceData(c, name, func() { c.XML(response.StatusCode, response.Body.Data.Data) })
				})
			case SerializedTypeYAML:
				return pluginServiceStream(apicontract.PluginServiceYAML, response.StatusCode, func() {
					writeSerializedServiceData(c, name, func() { c.YAML(response.StatusCode, response.Body.Data.Data) })
				})
			case SerializedTypeTOML:
				return pluginServiceStream(apicontract.PluginServiceTOML, response.StatusCode, func() {
					writeSerializedServiceData(c, name, func() { c.TOML(response.StatusCode, response.Body.Data.Data) })
				})
			case SerializedTypeProtoBuf:
				if _, ok := response.Body.Data.Data.(proto.Message); !ok {
					// 脚本返回的数据没有消息定义，无法编码。
					return pluginServiceError(c, http.StatusInternalServerError, fmt.Sprintf("[plugin:%s] ProtoBuf data must be encoded by the plugin and returned as raw data", name))
				}
				return pluginServiceStream(apicontract.PluginServiceProtoBuf, response.StatusCode, func() { c.ProtoBuf(response.StatusCode, response.Body.Data.Data) })

			default:
				return pluginServiceError(c, http.StatusInternalServerError, fmt.Sprintf("[plugin:%s] Unsupported serialized data type [%s] in response", name, response.Body.Data.Type))
			}
		} else if response.Body.File != nil {
			// 文件由 HTTP 文件服务处理范围请求和条件读取，不预先加载文件内容。
			fileAbsPath, pathErr := pluginServiceFileAbsPath(response.Body.File.Path)
			if nil != pathErr {
				if errors.Is(pathErr, errPluginServiceFilePathOutsideWorkspace) {
					logging.LogWarnf("[plugin:%s] Rejected file response path [%s] outside the workspace", name, response.Body.File.Path)
				}
				// 越界与文件缺失返回同样的响应，插件无法借状态差异探测工作空间外的文件
				return pluginServiceError(c, http.StatusNotFound, fmt.Sprintf("[plugin:%s] file not found", name))
			}
			return pluginServiceStream(apicontract.PluginServiceFile, 200, func() {
				servePluginServiceFile(c, name, fileAbsPath, response.Body.File.Name)
			})
		} else if response.Body.String != nil {
			return pluginServiceStream(apicontract.PluginServiceString, response.StatusCode, func() { c.String(response.StatusCode, response.Body.String.Format, response.Body.String.Values...) })
		} else if response.Body.Raw != nil {
			return pluginServiceStream(apicontract.PluginServiceRaw, response.StatusCode, func() { c.Data(response.StatusCode, response.Body.Raw.ContentType, response.Body.Raw.Data) })
		} else if response.Body.Redirect != nil {
			return pluginServiceStream(apicontract.PluginServiceRedirect, response.StatusCode, func() { c.Redirect(response.StatusCode, response.Body.Redirect.Location) })
		} else if response.Body.Proxy != nil {
			return pluginServiceStream(apicontract.PluginServiceProxy, 200, func() { writeProxyResponse(c, response.Body.Proxy) })
		} else if response.Body.Stream != nil {
			return pluginServiceStream(apicontract.PluginServiceStream, response.StatusCode, func() { p.writeStreamResponse(c, response.StatusCode, response.Body.Stream) })
		}
	}
	return pluginServiceStream(apicontract.PluginServiceEmpty, response.StatusCode, func() { c.Status(response.StatusCode) })
}

// writeSerializedServiceData 写出由 render 序列化的数据。数据无法用所选格式表示时 gin 只登记错误，这里改为返回错误响应，而不是以成功的状态
// 返回空的响应体。
func writeSerializedServiceData(c *gin.Context, name string, render func()) {
	errorCount := len(c.Errors)
	render()
	if len(c.Errors) == errorCount {
		return
	}
	logging.LogWarnf("[plugin:%s] serialize response data failed: %s", name, c.Errors.Last())
	if c.Writer.Written() {
		abortServiceResponse(c)
	}
	replaceServiceResponse(c, fmt.Sprintf("[plugin:%s] could not serialize response data: %s", name, c.Errors.Last()))
}

func servePluginServiceFile(c *gin.Context, name, filename, downloadName string) {
	if strings.EqualFold(filepath.Ext(filename), ".sy") {
		// 文档快照在短文件锁内完成，网络发送不持有原文档句柄或阻塞后续保存。
		snapshot, snapshotErr := snapshotPluginDocument(filename)
		if snapshotErr != nil {
			status, message := http.StatusInternalServerError, "could not prepare document response"
			if !errors.Is(snapshotErr, errPluginDocumentSnapshot) && errors.Is(snapshotErr, os.ErrNotExist) {
				status, message = http.StatusNotFound, "file not found"
			} else if !errors.Is(snapshotErr, errPluginDocumentSnapshot) && errors.Is(snapshotErr, os.ErrPermission) {
				status, message = http.StatusForbidden, "file access denied"
			}
			if status == http.StatusInternalServerError {
				logging.LogWarnf("[plugin:%s] Could not prepare document response: %s", name, snapshotErr)
			}
			for _, header := range []string{"Content-Disposition", "Content-Type", "Content-Length", "Content-Range", "Content-Encoding", "Accept-Ranges", "Last-Modified", "ETag"} {
				c.Writer.Header().Del(header)
			}
			writePluginServiceError(c, status, fmt.Sprintf("[plugin:%s] %s", name, message))
			return
		}
		if snapshot != "" {
			defer os.Remove(snapshot)
			filename = snapshot
		}
	}
	if downloadName != "" {
		c.FileAttachment(filename, downloadName)
	} else {
		c.File(filename)
	}
}

var errPluginDocumentSnapshot = errors.New("prepare plugin document snapshot")

func snapshotPluginDocument(filename string) (snapshot string, err error) {
	filelock.Lock(filename)
	defer filelock.Unlock(filename)
	source, err := os.Open(filename)
	if err != nil {
		return "", err
	}
	preparingSnapshot := false
	defer func() {
		err = errors.Join(err, source.Close())
		if err != nil && snapshot != "" {
			os.Remove(snapshot)
		}
		if err != nil && preparingSnapshot {
			err = fmt.Errorf("%w: %w", errPluginDocumentSnapshot, err)
		}
	}()
	info, err := source.Stat()
	if err != nil {
		return "", err
	}
	if info.IsDir() {
		return "", nil
	}
	if !info.Mode().IsRegular() {
		return "", os.ErrInvalid
	}
	preparingSnapshot = true
	// 临时盘不可写时返回错误，直接发送原文档会让慢连接阻塞保存。
	directory := os.TempDir()
	if util.TempDir != "" {
		directory = filepath.Join(util.TempDir, "os")
	}
	if err = os.MkdirAll(directory, 0700); err != nil {
		return "", err
	}
	target, err := os.CreateTemp(directory, ".plugin-document-*.sy")
	if err != nil {
		return "", err
	}
	snapshot = target.Name()
	_, err = io.Copy(target, source)
	err = errors.Join(err, target.Close())
	if err == nil {
		err = os.Chtimes(snapshot, info.ModTime(), info.ModTime())
	}
	return snapshot, err
}

// errPluginServiceFilePathOutsideWorkspace 表示插件响应请求的文件落在工作空间之外。
var errPluginServiceFilePathOutsideWorkspace = errors.New("plugin service file path is outside the workspace")

// pluginServiceFileAbsPath 校验插件私有服务返回的文件路径，只允许服务工作空间内的文件。
// 插件与管理员 API 的能力边界必须一致：/api/file/getFile 依赖工作空间边界阻挡工作空间外的读取，
// 插件私有服务若不做同样的限制，插件就能借内核读取宿主机上的任意文件
// https://github.com/siyuan-note/siyuan/security/advisories/GHSA-phmw-4rgv-r4xv
func pluginServiceFileAbsPath(p string) (ret string, err error) {
	p = strings.TrimSpace(p)
	if "" == p {
		return "", os.ErrNotExist
	}
	if "" == util.WorkspaceDir {
		return "", errPluginServiceFilePathOutsideWorkspace
	}

	// 插件可以传工作空间内的绝对路径，也可以传工作空间相对路径（相对路径允许带前导斜杠，
	// 与 ResponseFile.Path 的文档示例 "/data/plugins/<plugin-name>/app/index.html" 一致）。
	// 工作空间外的绝对路径按相对路径解释，落到工作空间内不存在的文件上，与文件不存在不可区分
	cleanPath := filepath.Clean(p)
	candidates := []string{cleanPath}
	if !util.IsAbsPathInWorkspace(cleanPath) {
		candidates = append(candidates, filepath.Join(util.WorkspaceDir, cleanPath))
	}

	for _, candidate := range candidates {
		if !util.IsAbsPathInWorkspace(candidate) {
			continue
		}

		// 符号链接与目录联接可能指向工作空间外，解析后必须仍在工作空间内。这里不沿用
		// /api/file/getFile 对管理员的豁免，因为插件私有服务的调用方还包括浏览器发起的请求
		// https://github.com/siyuan-note/siyuan/security/advisories/GHSA-g7gf-v79m-jwrm
		resolved, resolveErr := model.ResolveAssetPathWithMissingLeaf(candidate)
		if nil != resolveErr {
			continue
		}
		if !gulu.File.IsSubPath(util.NormalizeAndResolve(util.WorkspaceDir), util.NormalizeAndResolve(resolved)) {
			continue
		}
		return resolved, nil
	}
	return "", errPluginServiceFilePathOutsideWorkspace
}
