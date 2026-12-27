// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	neturl "net/url"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"time"

	"github.com/dop251/goja"
	"github.com/dop251/goja/parser"
	"github.com/dop251/goja_nodejs/buffer"
	"github.com/dop251/goja_nodejs/require"
	"github.com/dop251/goja_nodejs/url"
	"github.com/imroc/req/v3"
	"github.com/samber/lo"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/plugin/abort"
	"github.com/siyuan-note/siyuan/kernel/plugin/encoding"
	"github.com/siyuan-note/siyuan/kernel/plugin/formdata"
	"github.com/siyuan-note/siyuan/kernel/plugin/gojaext"
	"github.com/siyuan-note/siyuan/kernel/plugin/nodebuffer"
	"github.com/siyuan-note/siyuan/kernel/plugin/streams"
	"github.com/siyuan-note/siyuan/kernel/plugin/weburl"
)

// WebSocketState 与 EventSourceState 是 int64 的别名：goja 把自定义整数类型的值包装为对象，会使脚本中的 readyState === 1 永远不成立。
type WebSocketState = int64

const (
	WebSocketReadyStateConnecting WebSocketState = iota
	WebSocketReadyStateOpen
	WebSocketReadyStateClosing
	WebSocketReadyStateClosed
)

type EventSourceState = int64

const (
	EventSourceConnecting EventSourceState = iota
	EventSourceOpen
	EventSourceClosed
)

var (
	httpClient *req.Client = newLoopbackHTTPClient()

	// fetchDefaultTimeout 是 siyuan.client.fetch 未指定 timeout 时的请求时限。
	fetchDefaultTimeout = time.Minute
)

// newLoopbackHTTPClient 创建 siyuan.client.fetch 访问内核自身 API 所用的客户端。
func newLoopbackHTTPClient() *req.Client {
	// 请求时限由 siyuan.client.fetch 按请求设置；req.C() 默认 2 分钟的整体超时会截断更长的时限，因此关闭。
	// 本机请求不需要压缩，否则内核先压缩、插件运行时再解压同一份数据。
	client := req.C().SetTimeout(0).DisableCompression()
	// 默认每个主机只保留 2 个空闲连接，并发请求结束后其余连接都被关闭，下一批请求又要重新建立。
	client.GetTransport().MaxIdleConnsPerHost = 32
	// 必须短于内核服务关闭连接的时限：尚未发出请求的连接为 10 秒，空闲连接为 60 秒。两端同时关闭连接时，刚发出的 POST 请求会失败且
	// 不会自动重试。
	client.GetTransport().IdleConnTimeout = 5 * time.Second
	client.GetTransport().WrapRoundTrip(func(next http.RoundTripper) http.RoundTripper {
		return sameOriginCredentials{next: next}
	})
	return client
}

// sameOriginCredentials 是访问内核自身 API 的客户端所用的传输层，重定向到其他来源时不携带凭据。
type sameOriginCredentials struct {
	next http.RoundTripper
}

// RoundTrip 在请求曾经被重定向到其他来源时去除凭据，之后重定向回内核也不恢复，与 fetch 规范一致。http.Client 每次重定向都从首个请求
// 重新复制头部并加上 Cookie 与 Referer，因此必须在发出每个请求时处理。
func (t sameOriginCredentials) RoundTrip(request *http.Request) (*http.Response, error) {
	if redirectedAcrossOrigins(request) {
		request = request.Clone(request.Context()) // 传输层不能修改传入的请求
		for _, name := range []string{model.XAuthTokenKey, "Authorization", "Proxy-Authorization", "Cookie", "Referer"} {
			request.Header.Del(name)
		}
	}
	return t.next.RoundTrip(request)
}

// redirectedAcrossOrigins 判断从首个请求重定向到 request 的过程中来源（协议、主机与端口）是否改变过。
func redirectedAcrossOrigins(request *http.Request) bool {
	for request.Response != nil && request.Response.Request != nil {
		previous := request.Response.Request
		if urlOrigin(previous.URL) != urlOrigin(request.URL) {
			return true
		}
		request = previous
	}
	return false
}

// urlOrigin 返回 HTTP 地址的来源，省略的端口按协议补全。
func urlOrigin(u *neturl.URL) string {
	port := u.Port()
	if port == "" {
		port = lo.Ternary(u.Scheme == "https", "443", "80")
	}
	return u.Scheme + "://" + net.JoinHostPort(strings.ToLower(u.Hostname()), port)
}

type Promise struct {
	Resolve func(reason any) error
	Reject  func(reason any) error
}

type FunctionResult[T any] struct {
	Value T
	Error error
}

type CallResult FunctionResult[goja.Value]

// scriptError 是函数抛出的错误或 Promise 的拒绝原因。文本在事件循环上生成，因此它可以交给其他 goroutine；cause 与 reason 只能在事件循环上
// 读取，供 scriptErrorText 生成包含调用位置的日志。
type scriptError struct {
	text   string
	cause  error      // 抛出的错误
	reason goja.Value // 拒绝原因，cause 为 nil 时有效
}

func (e *scriptError) Error() string {
	return e.text
}

// TaskResult 把脚本的返回值转换为可以交给其他 goroutine 的结果：简单的值保持原样，其余编码为 json.RawMessage，必须在事件循环上
// 调用。导出的值中可能仍有脚本的对象，例如函数，Uint8Array 则与脚本共享内存，不能在事件循环之外读取。浮点数可能是 JSON 不支持的 NaN
// 或 Infinity，同样在此编码以便单独报告错误。
func (r *CallResult) TaskResult() *TaskResult {
	if r.Error != nil {
		return &TaskResult{err: r.Error}
	}
	value := r.Value.Export()
	switch value.(type) {
	case nil, bool, string, int64:
		return &TaskResult{value: value}
	}
	data, err := json.Marshal(value)
	if err != nil {
		return &TaskResult{err: fmt.Errorf("failed to serialize the result: %w", err)}
	}
	return &TaskResult{value: json.RawMessage(data)}
}

// detachEventData 在事件循环上完成 SSE 事件数据的编码，原因同 CallResult.TaskResult。gin 在请求的 goroutine 中渲染事件：结构体、
// 切片与 map 写为 JSON，[]byte 与其他值写为文本，这里保持相同的输出。事件流以换行符分隔各行，文本中的回车符会被 gin 写为 `\r` 两个字符，
// 因此统一为换行符。
func detachEventData(value any) (any, error) {
	switch data := value.(type) {
	case []byte:
		return eventLineBreaks.Replace(string(data)), nil
	case string:
		return eventLineBreaks.Replace(data), nil
	}
	switch reflect.Indirect(reflect.ValueOf(value)).Kind() {
	case reflect.Struct, reflect.Slice, reflect.Map:
		data, err := json.Marshal(value)
		if err != nil {
			return nil, fmt.Errorf("failed to serialize event.data: %w", err)
		}
		return string(data), nil
	}
	return value, nil
}

var eventLineBreaks = strings.NewReplacer("\r\n", "\n", "\r", "\n")

// EnableExtendModules registers extended modules (e.g. url, buffer) to the plugin's goja runtime.
func EnableExtendModules(p *KernelPlugin, rt *goja.Runtime) (err error) {
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("failed to enable extend modules: %v", r)
		}
	}()

	// 对 kernel.js、eval 与 new Function 生效；模块的源映射由 require 的加载器读取。
	rt.SetParserOptions(parser.WithSourceMapLoader(pluginSourceMapLoader(p)))
	registry := require.NewRegistry(require.WithLoader(pluginModuleLoader(p)))

	registry.Enable(rt)
	p.formatter = newValueFormatter(rt)
	consoleObject := newConsole(p, rt)
	for _, name := range []string{"console", "node:console"} {
		registry.RegisterNativeModule(name, func(_ *goja.Runtime, module *goja.Object) {
			lo.Must0(module.Set("exports", consoleObject))
		})
	}
	lo.Must0(rt.Set("console", consoleObject))

	url.Enable(rt)
	buffer.Enable(rt)
	encoding.Enable(rt)
	abort.Enable(rt)
	p.formDataHost = formdata.Enable(rt)
	weburl.Enable(rt)
	nodebuffer.Enable(rt, p.formDataHost)
	p.streamsHost = streams.Enable(rt)
	if _, err = p.parseJSON(rt, []byte("null")); err != nil { // 取得 JSON.parse
		return
	}
	guardRuntime(p, rt)
	nameGlobalFunctions(rt)
	return
}

// nameGlobalFunctions 设置由 Go 实现的全局函数的 name，它们默认以 Go 的包路径为名称。其余的全局类创建时已经设置。
func nameGlobalFunctions(rt *goja.Runtime) {
	for _, name := range []string{"require", "setTimeout", "setInterval", "setImmediate", "clearTimeout", "clearInterval", "clearImmediate",
		"AbortController", "AbortSignal", "TextDecoder", "TextEncoder"} {
		function := rt.Get(name).ToObject(rt)
		lo.Must0(function.DefineDataProperty("name", rt.ToValue(name), goja.FLAG_FALSE, goja.FLAG_TRUE, goja.FLAG_FALSE))
	}
}

// parseJSON 把 JSON 文本转换为脚本的普通对象与数组，只能在事件循环上调用。使用首次调用时取得的 JSON.parse：EnableExtendModules 在执行
// 插件代码之前调用一次，因此不受插件改写全局 JSON 的影响。文本无效时返回值为 SyntaxError 的 *goja.Exception。
func (p *KernelPlugin) parseJSON(rt *goja.Runtime, data []byte) (goja.Value, error) {
	if p.jsonParse == nil {
		parse, ok := goja.AssertFunction(rt.Get("JSON").ToObject(rt).Get("parse"))
		if !ok {
			return nil, errors.New("JSON.parse is not a function")
		}
		p.jsonParse = parse
	}
	value, err := p.jsonParse(goja.Undefined(), rt.ToValue(string(data)))
	if exception, ok := errors.AsType[*goja.Exception](err); ok {
		// JSON 之后还有其他内容时，goja 的错误消息不包含有用的信息。
		if invalid := json.Unmarshal(data, new(json.RawMessage)); invalid != nil {
			_ = exception.Value().ToObject(rt).Set("message", invalid.Error())
		}
	}
	return value, err
}

// pluginSourceLoader 返回 require 的源码加载器，只读取插件目录（kernel.js 所在目录）内的普通文件。
// require 以调用方脚本名为基准解析相对路径，kernel.js 的脚本名是 p.file，因此 p.file 所在目录对应插件目录；
// 绝对路径、越出插件目录的路径以及向上查找到的 node_modules 都视为模块文件不存在，解析器会继续尝试其他候选路径。
// 文件经插件目录句柄打开，指向插件目录之外的符号链接无法读取。
func pluginSourceLoader(p *KernelPlugin) require.SourceLoader {
	prefix := filepath.Dir(p.file) + string(filepath.Separator)
	return func(name string) ([]byte, error) {
		rel, ok := strings.CutPrefix(name, prefix)
		if !ok || !filepath.IsLocal(rel) {
			return nil, require.ModuleFileDoesNotExistError
		}

		root, err := os.OpenRoot(p.pluginDir)
		if err != nil {
			if errors.Is(err, fs.ErrNotExist) {
				return nil, require.ModuleFileDoesNotExistError
			}
			return nil, err
		}
		defer root.Close()

		file, err := root.Open(rel)
		if err != nil {
			if errors.Is(err, fs.ErrNotExist) {
				return nil, require.ModuleFileDoesNotExistError
			}
			return nil, err
		}
		defer file.Close()

		info, err := file.Stat()
		if err != nil {
			return nil, err
		}
		if !info.Mode().IsRegular() {
			return nil, require.ModuleFileDoesNotExistError
		}
		return io.ReadAll(file)
	}
}

// EnableSiyuanModule injects all siyuan.* APIs into the plugin's goja global context.
func EnableSiyuanModule(p *KernelPlugin, rt *goja.Runtime) (err error) {
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("failed to inject global context: %v", r)
		}
	}()

	siyuan := rt.NewObject()

	lo.Must0(injectPlugin(p, rt, siyuan))
	lo.Must0(injectEvent(p, rt, siyuan))
	lo.Must0(injectLogger(p, rt, siyuan))
	lo.Must0(injectStorage(p, rt, siyuan))
	lo.Must0(injectRpc(p, rt, siyuan))
	lo.Must0(injectAgent(p, rt, siyuan))
	lo.Must0(injectClient(p, rt, siyuan))
	lo.Must0(injectServer(p, rt, siyuan))
	lo.Must0(injectSecretsVars(p, rt, siyuan))
	lo.Must0(injectCrypto(p, rt))

	lo.Must0(gojaext.Freeze(rt, siyuan))

	lo.Must0(rt.GlobalObject().Set("siyuan", siyuan))
	return
}

// ObjectSeal calls Object.seal() on the given goja object.
func ObjectSeal(rt *goja.Runtime, obj *goja.Object) error {
	Object := rt.GlobalObject().Get("Object").ToObject(rt)
	if Object == nil {
		return fmt.Errorf("globalThis.Object is not an object")
	}

	seal, ok := goja.AssertFunction(Object.Get("seal"))
	if !ok {
		return fmt.Errorf("globalThis.Object.seal is not a function")
	}

	_, err := seal(Object, obj)
	return err
}

// ObjectSetDataMethods 给 JS 对象添加 text()、json()、buffer()、arrayBuffer()、bytes() 与 blob() 方法，各方法返回以
// data 的相应形式完成的 Promise。buffer()、arrayBuffer() 与 bytes() 的结果直接引用 data，不做复制；blob()
// 返回 data 的副本，脚本修改其他方法的结果不会改变 Blob 的内容，Blob 的 type 是按 Blob 构造函数的 type 选项
// 规范化后的 contentType（不按 MIME 类型解析）。
func ObjectSetDataMethods(p *KernelPlugin, rt *goja.Runtime, object *goja.Object, data []byte, contentType string) (err error) {
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("ObjectSetDataMethods: %v", r)
		}
	}()

	// 使用注册时捕获的 Blob 原型与 Uint8Array 构造函数，插件脚本改写同名全局不影响返回的对象。
	host := p.formDataHost

	lo.Must0(object.Set("text", rt.ToValue(func(call goja.FunctionCall, rt *goja.Runtime) goja.Value {
		promise, resolve, reject := rt.NewPromise()

		runErr := p.worker.Run(func(rt *goja.Runtime) (result any, err error) {
			result = string(data)
			return
		}, func(rt *goja.Runtime, result any, err error) {
			if lo.IsNil(err) {
				if resolveErr := resolve(result); resolveErr != nil {
					logging.LogErrorf("[plugin:%s] data.text() resolve: %v", p.Name, resolveErr)
				}
			} else {
				if rejectErr := reject(rt.NewGoError(err)); rejectErr != nil {
					logging.LogErrorf("[plugin:%s] data.text() reject: %v", p.Name, rejectErr)
				}
			}
		})
		if runErr != nil {
			logging.LogErrorf("[plugin:%s] text worker run: %v", p.Name, runErr)
			if rejectErr := reject(rt.NewGoError(runErr)); rejectErr != nil {
				logging.LogErrorf("[plugin:%s] data.text() reject: %v", p.Name, rejectErr)
			}
		}

		return rt.ToValue(promise)
	})))
	lo.Must0(object.Set("json", rt.ToValue(func(call goja.FunctionCall, rt *goja.Runtime) goja.Value {
		promise, resolve, reject := rt.NewPromise()

		runErr := p.worker.Run(func(rt *goja.Runtime) (result any, err error) {
			return p.parseJSON(rt, bytes.TrimPrefix(data, []byte("\ufeff")))
		}, func(rt *goja.Runtime, result any, err error) {
			if lo.IsNil(err) {
				if resolveErr := resolve(result); resolveErr != nil {
					logging.LogErrorf("[plugin:%s] data.json() resolve: %v", p.Name, resolveErr)
				}
			} else {
				var reason any
				if exception, ok := errors.AsType[*goja.Exception](err); ok {
					reason = exception.Value()
				} else {
					reason = rt.NewGoError(err)
				}
				if rejectErr := reject(reason); rejectErr != nil {
					logging.LogErrorf("[plugin:%s] data.json() reject: %v", p.Name, rejectErr)
				}
			}
		})
		if runErr != nil {
			logging.LogErrorf("[plugin:%s] json worker run: %v", p.Name, runErr)
			if rejectErr := reject(rt.NewGoError(runErr)); rejectErr != nil {
				logging.LogErrorf("[plugin:%s] data.json() reject: %v", p.Name, rejectErr)
			}
		}

		return rt.ToValue(promise)
	})))
	lo.Must0(object.Set("buffer", rt.ToValue(func(call goja.FunctionCall, rt *goja.Runtime) goja.Value {
		promise, resolve, reject := rt.NewPromise()

		runErr := p.worker.Run(func(rt *goja.Runtime) (result any, err error) {
			result = buffer.WrapBytes(rt, data)
			return
		}, func(rt *goja.Runtime, result any, err error) {
			if lo.IsNil(err) {
				if resolveErr := resolve(rt.ToValue(result)); resolveErr != nil {
					logging.LogErrorf("[plugin:%s] data.buffer() resolve: %v", p.Name, resolveErr)
				}
			} else {
				if rejectErr := reject(rt.NewGoError(err)); rejectErr != nil {
					logging.LogErrorf("[plugin:%s] data.buffer() reject: %v", p.Name, rejectErr)
				}
			}
		})
		if runErr != nil {
			logging.LogErrorf("[plugin:%s] buffer worker run: %v", p.Name, runErr)
			if rejectErr := reject(rt.NewGoError(runErr)); rejectErr != nil {
				logging.LogErrorf("[plugin:%s] data.buffer() reject: %v", p.Name, rejectErr)
			}
		}

		return rt.ToValue(promise)
	})))
	lo.Must0(object.Set("arrayBuffer", rt.ToValue(func(call goja.FunctionCall, rt *goja.Runtime) goja.Value {
		promise, resolve, reject := rt.NewPromise()

		runErr := p.worker.Run(func(rt *goja.Runtime) (result any, err error) {
			result = rt.NewArrayBuffer(data)
			return
		}, func(rt *goja.Runtime, result any, err error) {
			if lo.IsNil(err) {
				if resolveErr := resolve(rt.ToValue(result)); resolveErr != nil {
					logging.LogErrorf("[plugin:%s] data.arrayBuffer() resolve: %v", p.Name, resolveErr)
				}
			} else {
				if rejectErr := reject(rt.NewGoError(err)); rejectErr != nil {
					logging.LogErrorf("[plugin:%s] data.arrayBuffer() reject: %v", p.Name, rejectErr)
				}
			}
		})
		if runErr != nil {
			logging.LogErrorf("[plugin:%s] arrayBuffer worker run: %v", p.Name, runErr)
			if rejectErr := reject(rt.NewGoError(runErr)); rejectErr != nil {
				logging.LogErrorf("[plugin:%s] data.arrayBuffer() reject: %v", p.Name, rejectErr)
			}
		}

		return rt.ToValue(promise)
	})))
	lo.Must0(object.Set("bytes", rt.ToValue(func(call goja.FunctionCall, rt *goja.Runtime) goja.Value {
		promise, resolve, reject := rt.NewPromise()

		runErr := p.worker.Run(func(rt *goja.Runtime) (result any, err error) {
			result, err = host.NewUint8Array(rt, data)
			return
		}, func(rt *goja.Runtime, result any, err error) {
			if lo.IsNil(err) {
				if resolveErr := resolve(rt.ToValue(result)); resolveErr != nil {
					logging.LogErrorf("[plugin:%s] data.bytes() resolve: %v", p.Name, resolveErr)
				}
			} else {
				if rejectErr := reject(rt.NewGoError(err)); rejectErr != nil {
					logging.LogErrorf("[plugin:%s] data.bytes() reject: %v", p.Name, rejectErr)
				}
			}
		})
		if runErr != nil {
			logging.LogErrorf("[plugin:%s] bytes worker run: %v", p.Name, runErr)
			if rejectErr := reject(rt.NewGoError(runErr)); rejectErr != nil {
				logging.LogErrorf("[plugin:%s] data.bytes() reject: %v", p.Name, rejectErr)
			}
		}

		return rt.ToValue(promise)
	})))
	lo.Must0(object.Set("blob", rt.ToValue(func(call goja.FunctionCall, rt *goja.Runtime) goja.Value {
		promise, resolve, reject := rt.NewPromise()

		runErr := p.worker.Run(func(rt *goja.Runtime) (result any, err error) {
			result = host.NewBlob(rt, data, contentType)
			return
		}, func(rt *goja.Runtime, result any, err error) {
			if lo.IsNil(err) {
				if resolveErr := resolve(rt.ToValue(result)); resolveErr != nil {
					logging.LogErrorf("[plugin:%s] data.blob() resolve: %v", p.Name, resolveErr)
				}
			} else {
				if rejectErr := reject(rt.NewGoError(err)); rejectErr != nil {
					logging.LogErrorf("[plugin:%s] data.blob() reject: %v", p.Name, rejectErr)
				}
			}
		})
		if runErr != nil {
			logging.LogErrorf("[plugin:%s] blob worker run: %v", p.Name, runErr)
			if rejectErr := reject(rt.NewGoError(runErr)); rejectErr != nil {
				logging.LogErrorf("[plugin:%s] data.blob() reject: %v", p.Name, rejectErr)
			}
		}

		return rt.ToValue(promise)
	})))
	return
}

// NewDataObject 创建带有 ObjectSetDataMethods 所述数据方法的 JS 对象，contentType 为 blob() 返回的 Blob 的媒体类型。
func NewDataObject(p *KernelPlugin, rt *goja.Runtime, data []byte, contentType string) (*goja.Object, error) {
	obj := rt.NewObject()
	if err := ObjectSetDataMethods(p, rt, obj, data, contentType); err != nil {
		return nil, err
	}
	return obj, nil
}

// getJsContextValue safely retrieves a nested value from the plugin's JS context, returning nil if any step fails.
func getJsContextValue(rt *goja.Runtime, paths []any) (value goja.Value, err error) {
	var cursor goja.Value = rt.GlobalObject()
	var path string = "globalThis"

	for _, key := range paths {
		if cursor == nil {
			err = fmt.Errorf("path %v: value is nil", key)
			return
		}

		if goja.IsUndefined(cursor) || goja.IsNull(cursor) {
			err = fmt.Errorf("path %v: value is %s", key, cursor.String())
			return
		}

		obj := cursor.ToObject(rt)
		if obj == nil {
			err = fmt.Errorf("path %v: expected object, got %T", key, cursor)
			return
		}

		switch k := key.(type) {
		case string:
			cursor = obj.Get(k)
			path = fmt.Sprintf("%s.%s", path, k)
		case int:
			cursor = obj.Get(strconv.Itoa(k))
			path = fmt.Sprintf("%s[%d]", path, k)
		default:
			err = fmt.Errorf("unsupported path type: %T", key)
			return
		}
	}
	value = cursor
	return
}

// dispatchEvent calls the globalThis.siyuan.event.on hook with the given event object.
func dispatchEvent(_ *KernelPlugin, rt *goja.Runtime, e any) (async bool, err error) {
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("goja panic during dispatchEvent: %v", r)
		}
	}()

	event, err := getJsContextValue(rt, []any{"siyuan", "event"})
	if err != nil {
		return
	}
	if event == nil {
		err = fmt.Errorf("globalThis.siyuan.event not found")
		return
	}
	if goja.IsUndefined(event) || goja.IsNull(event) {
		err = fmt.Errorf("globalThis.siyuan.event is %s", event.String())
		return
	}

	eventObj := event.ToObject(rt)
	if eventObj == nil {
		err = fmt.Errorf("globalThis.siyuan.event is not an object")
		return
	}

	handlerValue := eventObj.Get("handler")
	handler, ok := gojaext.AssertCallback(rt, handlerValue)
	if !ok {
		return
	}

	eventJs := gojaext.FromGo(rt, e)
	invokeResult, invokeErr := handler(event, eventJs)
	if invokeErr != nil {
		err = invokeErr
		return
	}

	async = isJsPromise(invokeResult)
	return
}

// invokeFunction calls a goja.Callable with the given this and arguments, handling both synchronous return values and Promises.
func invokeFunction(callback func(rt *goja.Runtime, result *CallResult), rt *goja.Runtime, async bool, fn goja.Callable, this goja.Value, args ...goja.Value) {
	resultJs, invokeErr := fn(this, args...)
	if callback == nil {
		return
	}

	if invokeErr != nil {
		// goja 在调用 Error() 时才读取抛出的对象并执行它的 toString，因此在事件循环上取得文本后再交给其他 goroutine。
		callback(rt, &CallResult{Error: &scriptError{text: fmt.Sprintf("%v", describeScriptError(invokeErr)), cause: invokeErr}})
		return
	}

	if isJsPromise(resultJs) {
		if !async {
			panic(fmt.Errorf("synchronous function returned a Promise"))
		}
		resultObj := resultJs.ToObject(rt)
		if resultObj == nil {
			callback(rt, &CallResult{Error: fmt.Errorf("expected promise object, got %T", resultJs)})
			return
		}

		thenValue := resultObj.Get("then")
		then, ok := goja.AssertFunction(thenValue)
		if !ok {
			callback(rt, &CallResult{Error: fmt.Errorf("'promise.then property is not a function")})
			return
		}

		// 在 Promise 吸收回调异常前，将转换错误交回调用方。
		runCallback := func(fn func()) {
			defer func() {
				if r := recover(); r != nil {
					callback(rt, &CallResult{Error: fmt.Errorf("promise callback panicked: %v", r)})
				}
			}()
			fn()
		}

		// 使用 Goja 原生函数签名接收 Promise 的完成值和拒绝原因。
		_, thenErr := then(resultObj, rt.ToValue(func(call goja.FunctionCall) goja.Value {
			runCallback(func() {
				callback(rt, &CallResult{Value: call.Argument(0)})
			})
			return goja.Undefined()
		}), rt.ToValue(func(call goja.FunctionCall) goja.Value {
			runCallback(func() {
				reason := call.Argument(0).Export()
				// Error 的 message 通常不可枚举，导出对象时需保留其错误文本。
				if object, ok := call.Argument(0).(*goja.Object); ok && object.ClassName() == "Error" {
					reason = object.String()
				} else if _, err := json.Marshal(reason); err != nil {
					reason = call.Argument(0).String() // fmt 格式化含循环引用的 map 或切片时无限递归，使内核退出
				}
				callback(rt, &CallResult{Error: &scriptError{text: fmt.Sprintf("promise rejected: %v", reason), reason: call.Argument(0)}})
			})
			return goja.Undefined()
		}))
		if thenErr != nil {
			callback(rt, &CallResult{Error: &scriptError{text: fmt.Sprintf("%v", describeScriptError(thenErr)), cause: thenErr}})
		}
	} else {
		callback(rt, &CallResult{Value: resultJs})
	}
}

// isJsPromise 判断 jsValue 是否为 Promise。只比较导出类型而不调用 Export：后者会深拷贝整个对象并执行其中的 getter。
func isJsPromise(jsValue goja.Value) bool {
	return jsValue != nil && jsValue.ExportType() == reflect.TypeFor[*goja.Promise]()
}

// scriptData 是脚本交给内核 API 发送或保存的数据，字节不随脚本之后的修改变化，只能读取。
type scriptData struct {
	bytes       []byte
	contentType string // Blob 与 File 的 type，其他类型为空
	binary      bool   // 数据来自 ArrayBuffer、TypedArray、DataView、Buffer、Blob 或 File，而不是由字符串转换
}

// scriptDataOf 取得 value 的数据：二进制对象取其字节，其他值按 String(value) 转换为文本。转换可能执行脚本代码，必须在 API 被调用时
// 进行；转换时抛出的异常作为 err 返回。
func scriptDataOf(p *KernelPlugin, rt *goja.Runtime, value goja.Value) (data scriptData, err error) {
	if exception := rt.Try(func() {
		if data.bytes, data.contentType, data.binary = p.formDataHost.BytesOf(rt, value); !data.binary {
			data.bytes = []byte(formdata.StringOf(rt, value))
		}
	}); exception != nil {
		err = exception
	}
	return
}

// rejectionReasonOf 返回以 err 拒绝 Promise 时的原因：脚本抛出的异常保持原值，其他错误包装为 GoError。
func rejectionReasonOf(rt *goja.Runtime, err error) goja.Value {
	if exception, ok := errors.AsType[*goja.Exception](err); ok && exception.Value() != nil {
		return exception.Value()
	}
	return rt.NewGoError(err)
}

// getRequestHandler retrieves the handler function and its containing object for a given scope and request type from the plugin's JS context.
func getRequestHandler(rt *goja.Runtime, scope AccessScope, requestType RequestType) (handler goja.Callable, handlerObj *goja.Object, err error) {
	// Get handler object: siyuan.server[scope][requestType]
	handlerObjValue, getObjErr := getJsContextValue(rt, []any{"siyuan", "server", string(scope), string(requestType)})
	if getObjErr != nil {
		err = getObjErr
		return
	}

	handlerObj = handlerObjValue.ToObject(rt)
	if handlerObj == nil {
		err = fmt.Errorf("globalThis.siyuan.server[%s][%s] is not an object", scope, requestType)
		return
	}

	// Get handler: siyuan.server[scope][requestType].handler
	handlerValue := handlerObj.Get("handler")
	if !gojaext.IsValueNotNull(handlerValue) {
		err = fmt.Errorf("siyuan.server[%s][%s].handler is not set", scope, requestType)
		return
	}

	handler, ok := gojaext.AssertCallback(rt, handlerValue)
	if !ok {
		err = fmt.Errorf("siyuan.server[%s][%s].handler is not a function", scope, requestType)
		return
	}

	return
}

// requestGoToJs converts a Go Request to a JavaScript value.
func requestGoToJs(p *KernelPlugin, rt *goja.Runtime, request *Request) (jsRequest goja.Value, err error) {
	// convert body raw data to js object
	if data, ok := request.Request.Body.Data.(*[]byte); ok && data != nil {
		contentType := http.Header(request.Request.Headers).Get("Content-Type")
		request.Request.Body.Data, err = NewDataObject(p, rt, *data, contentType)
		if err != nil {
			return
		}
	}

	// convert body form files data to js object
	if request.Request.Body.Form != nil {
		for _, fileList := range request.Request.Body.Form.File {
			for _, file := range fileList {
				if data, ok := file.Data.(*[]byte); ok && data != nil {
					contentType := http.Header(file.Headers).Get("Content-Type")
					file.Data, err = NewDataObject(p, rt, *data, contentType)
					if err != nil {
						return
					}
				}
			}
		}
	}

	jsRequest = gojaext.FromGo(rt, request)
	return
}
