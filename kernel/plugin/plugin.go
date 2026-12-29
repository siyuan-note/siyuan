// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/asaskevich/EventBus"
	"github.com/dop251/goja"
	"github.com/dop251/goja_nodejs/eventloop"
	"github.com/fsnotify/fsnotify"
	"github.com/gin-contrib/sse"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/lxzan/gws"
	"github.com/samber/lo"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/mcp/tools"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/plugin/formdata"
	"github.com/siyuan-note/siyuan/kernel/plugin/gojaext"
	"github.com/siyuan-note/siyuan/kernel/plugin/streams"
	"github.com/siyuan-note/siyuan/kernel/util"
	"github.com/smallnest/chanx"
)

type PluginState int64

type RpcMethod struct {
	Name         string
	Descriptions []string
	Method       goja.Callable
}

type RpcMethodInfo struct {
	Name         string   `json:"name"`
	Descriptions []string `json:"descriptions"`
}

type R map[string]any

const (
	EventBusTopicPlugin  = "plugin"  // Topic to kernel plugin
	EventBusTopicRuntime = "runtime" // Topic to javascript runtime
)

const (
	PluginStateReady PluginState = iota
	PluginStateLoading
	PluginStateRunning
	PluginStateStopping
	PluginStateStopped
	PluginStateError
)

func (s PluginState) String() string {
	switch s {
	case PluginStateReady:
		return "ready"
	case PluginStateLoading:
		return "loading"
	case PluginStateRunning:
		return "running"
	case PluginStateStopping:
		return "stopping"
	case PluginStateStopped:
		return "stopped"
	case PluginStateError:
		return "error"
	default:
		return "unknown"
	}
}

// 停止插件时各个阶段的时限，保证停用、重新加载插件与退出内核在有限的时间内完成。测试会缩短这些时限。
var (
	// pluginUnloadTimeout 是 onunload 开始执行后等待其完成的最长时间，其中的最后一次保存需要在此期间结束。
	pluginUnloadTimeout = 10 * time.Second

	// pluginTaskTimeout 是等待事件循环执行完当前任务的最长时间，超过后视为脚本陷入循环并中断它。
	pluginTaskTimeout = 5 * time.Second

	// pluginInterruptTimeout 是中断脚本后等待事件循环结束的最长时间。阻塞在 Go 函数中的脚本无法中断，超过后由后台 goroutine 继续等待。
	pluginInterruptTimeout = 2 * time.Second

	// pluginStorageTimeout 是等待已开始的存储写入结束的最长时间。
	pluginStorageTimeout = 10 * time.Second
)

// KernelPlugin represents a single kernel-side plugin instance.
type KernelPlugin struct {
	*model.Petal
	token string // JWT for this plugin
	file  string // kernel.js file path named in js runtime (e.g. "plugin-name/kernel.js")

	pluginDir  string // Base directory for this plugin (e.g. /path/to/workspace/data/plugins/plugin-name)
	storageDir string // Base directory for this plugin's storage (e.g. /path/to/workspace/data/storage/petal/plugin-name)

	worker  Worker               // Worker for serializing plugin js-call-go (e.g. logger) and go-call-js (e.g. RPC calls) tasks on a single goroutine
	runtime *eventloop.EventLoop // goja event loop runtime for this plugin
	timers  *timerQueue          // 当前 runtime 中的定时器，由 EnableExtendModules 设置

	formDataHost *formdata.Host // 当前 runtime 中 Blob、File 与 FormData 的宿主状态，由 EnableExtendModules 设置
	streamsHost  *streams.Host  // 当前 runtime 中 ReadableStream/WritableStream/TransformStream 的宿主状态，由 EnableExtendModules 设置
	jsonParse    goja.Callable  // 当前 runtime 的 JSON.parse，由 parseJSON 设置
	modules      sync.Map       // require 查找过的文件路径 -> 内容的摘要，见 modulesChanged

	formatter *valueFormatter // 当前 runtime 中把脚本的值转换为日志文本，由 EnableExtendModules 设置
	logs      logQueue        // 等待写入的 console 与 siyuan.logger 日志

	watcherMu    sync.Mutex
	watcher      *fsnotify.Watcher // watcher for kernel plugin storage file changes
	watcherDone  chan struct{}
	watchedPaths sync.Map // 脚本监听的路径，见 removeStorageWatch；不受 watcherMu 保护，因为 Add 期间也需要读取

	storageWritesMu     sync.Mutex
	storageWrites       sync.WaitGroup
	storageWritesClosed bool

	// 读取与修改分别限制数量：数量很多或等待文件锁的读取不能推迟保存。
	storageReadSlots   storageSlots
	storageChangeSlots storageSlots

	storageChangesMu sync.Mutex
	storageReload    storageReload             // 由 storageChangesMu 保护，仅属于当前实例
	storageChanges   map[string]*storageChange // 存储路径（小写） -> 该路径上最后登记的修改，见 changeStorage

	state atomic.Int64 //  PluginState

	context context.Context    // Context for managing plugin lifecycle and cancellation
	cancel  context.CancelFunc // Cancel function for managing plugin lifecycle and cancellation

	stopRequested chan struct{} // 关闭后启动过程不再等待脚本，见 requestStop
	stopOnce      sync.Once

	bus EventBus.Bus // Event bus for plugin events and RPC request/response dispatch

	rpcMethods        sync.Map // string -> *RpcMethod, registered JSON-RPC methods
	rpcWriteLeases    sync.Map // *rpcWriteLease -> struct{}, pending RPC executions
	agentCapabilities sync.Map // string -> *tools.Tool, Agent capabilities registered by this plugin

	socketsMu sync.RWMutex             // mutex for sockets map
	sockets   map[*gws.Conn]*rpcSocket // tracked inbound RPC WebSocket connections
}

func NewKernelPlugin(ctx context.Context, petal *model.Petal) *KernelPlugin {
	// 插件运行期间一直持有 petal，去掉只供前端使用的代码以释放内存。传入的 petal 还可能用于接口响应，因此修改副本。
	kernelPetal := *petal
	kernelPetal.JS, kernelPetal.CSS = "", ""
	petal = &kernelPetal

	token, err := model.CreatePluginJWT(petal.Name)
	if err != nil {
		logging.LogErrorf("Failed to create plugin JWT for [%s]: %v", petal.Name, err)
	}

	context, cancel := context.WithCancel(ctx)

	plugin := &KernelPlugin{
		Petal: petal,
		token: token,
		file:  fmt.Sprintf("%s/kernel.js", petal.Name),

		pluginDir:  filepath.Join(util.DataDir, "plugins", petal.Name),
		storageDir: filepath.Join(util.DataDir, "storage", "petal", petal.Name),

		context: context,
		cancel:  cancel,

		stopRequested: make(chan struct{}),

		bus: EventBus.New(),

		sockets: make(map[*gws.Conn]*rpcSocket),
	}

	plugin.updateState(PluginStateReady)
	return plugin
}

// createEventMessage creates a standardized event message with a unique ID, type, and detail payload.
func createEventMessage(eventType string, detail any) R {
	return R{
		"id":     uuid.NewString(),
		"type":   eventType,
		"detail": detail,
	}
}

// State returns the current plugin state (safe for concurrent reads).
func (p *KernelPlugin) State() PluginState {
	return PluginState(p.state.Load())
}

// loadedFrom 返回插件是否由与 petal 相同的内容启动，只比较 petal 中脚本能够直接读取的内容，见 EnableSiyuanModule。
func (p *KernelPlugin) loadedFrom(petal *model.Petal) bool {
	return p.Version == petal.Version && p.DisplayName == petal.DisplayName && p.Kernel.JS == petal.Kernel.JS &&
		reflect.DeepEqual(p.I18n, petal.I18n)
}

// upToDate 返回插件是否由与 petal 相同的内容启动，并且它通过 require 读取的文件也没有变化。
func (p *KernelPlugin) upToDate(petal *model.Petal) bool {
	return p.loadedFrom(petal) && !p.modulesChanged()
}

// stopped 返回插件是否已开始关闭连接并取消未完成的操作。
func (p *KernelPlugin) stopped() bool {
	return p.context != nil && p.context.Err() != nil
}

// requestStop 使尚未完成的启动过程不再等待顶层代码、onload 与 onrunning，对已完成启动的插件没有影响。
func (p *KernelPlugin) requestStop() {
	if p.stopRequested != nil {
		p.stopOnce.Do(func() { close(p.stopRequested) })
	}
}

// checkStopRequested 在启动过程中请求停止后返回 errPluginStopped。
func (p *KernelPlugin) checkStopRequested() error {
	select {
	case <-p.stopRequested:
		return errPluginStopped
	default:
		return nil
	}
}

// Clear 移除插件注册的所有 Agent 能力和 RPC 方法，避免插件停止后在全局注册表中残留。
func (p *KernelPlugin) Clear() {
	p.rpcMethods.Clear()

	p.agentCapabilities.Range(func(_, value any) bool {
		if tool, ok := value.(*tools.Tool); ok {
			tools.RemoveToolIf(tool.Name, tool)
		}
		return true
	})
	p.agentCapabilities.Clear()
}

// updateState updates the plugin state atomically and pushes the new state to the frontend via util.PushKernelPluginState.
func (p *KernelPlugin) updateState(state PluginState) {
	p.state.Store(int64(state))
	util.PushKernelPluginState(p.Name, int(state))
}

// InitRuntime 创建 goja 运行时并求值 kernel.js，顶层代码执行完毕即返回，不等待它创建的定时器。
func (p *KernelPlugin) InitRuntime() (err error) {
	p.runtime = eventloop.NewEventLoop(eventloop.EnableConsole(true))
	p.worker.Start(p.runtime)
	p.runtime.Start()

	// 不能用 EventLoop.Run 求值：它在没有待执行的定时器时才返回，顶层的 setTimeout 会推迟启动，setInterval 会使启动永不完成，
	// 使插件一直停留在加载状态。
	_, err = p.worker.RunSyncUntil(p.stopRequested, func(rt *goja.Runtime) (_ any, err error) {
		// Use JSON struct tags for field name mapping, with fallback to original names if "json" tag is absent.
		rt.SetFieldNameMapper(goja.TagFieldNameMapper("json", true))

		if enableErr := EnableExtendModules(p, rt); enableErr != nil {
			err = fmt.Errorf("EnableExtendModules: %v", enableErr)
			return
		}

		if enableErr := EnableSiyuanModule(p, rt); enableErr != nil {
			err = fmt.Errorf("EnableSiyuanModule: %v", enableErr)
			return
		}

		if _, runErr := rt.RunScript(p.file, dropBrokenSourceMap(p.Kernel.JS)); runErr != nil {
			err = fmt.Errorf("RunScript: %s", scriptErrorText(p, runErr))
			return
		}
		return
	})
	if err == nil {
		// 等待顶层代码已排队的任务执行完毕，使 await siyuan.rpc.bind() 之后才设置的 onload 等钩子先于钩子的调用生效。
		_, _ = p.worker.RunSyncUntil(p.stopRequested, func(*goja.Runtime) (_ any, _ error) { return })
	}
	return
}

// Eval evaluates JavaScript code in the plugin's goja runtime, returning the result or error.
func (p *KernelPlugin) Eval(rt *goja.Runtime, code string) (goja.Value, error) {
	return rt.RunScript(p.file, code)
}

// close 在有限的时间内结束事件循环，必要时中断脚本，并释放插件的注册项与工作空间写入租约。
func (p *KernelPlugin) close() (err error) {
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("goja panic during close runtime: %v", r)
		}
	}()

	p.storageWritesMu.Lock()
	p.storageWritesClosed = true
	p.storageWritesMu.Unlock()

	runtime := p.runtime
	p.runtime = nil
	if runtime != nil {
		p.terminate(runtime)
	}
	// 停止前已经排队的任务仍可能注册 RPC 方法或 Agent 能力。
	p.Clear()
	// Detached file I/O can continue after the event loop stops. Keep the stop
	// boundary (and pending RPC leases) until every admitted mutation has ended.
	written := make(chan struct{})
	go func() {
		p.storageWrites.Wait()
		// Promise 可能永不完成；运行时停止后已无法继续写入，释放其剩余租约。
		p.releaseRPCWrites()
		close(written)
	}()
	select {
	case <-written:
	case <-time.After(pluginStorageTimeout):
		logging.LogErrorf("[plugin:%s] storage writes did not finish within %s after the plugin was stopped", p.Name, pluginStorageTimeout)
	}
	p.flushLogs()
	return
}

// terminate 结束事件循环。正在执行的任务迟迟不结束时中断其中的脚本；脚本阻塞在 Go 函数中时不再等待，由后台 goroutine 在它返回后释放剩余的
// 资源，不影响重新启动插件。
func (p *KernelPlugin) terminate(loop *eventloop.EventLoop) {
	terminated := make(chan struct{})
	go func() {
		defer close(terminated)
		defer func() {
			if r := recover(); r != nil {
				logging.LogErrorf("[plugin:%s] goja panic during close runtime: %v", p.Name, r)
			}
		}()
		// Terminate 等待正在执行的任务结束，执行已经排队的任务，取消全部定时器，并拒绝此后提交的任务。只调用 Stop 时，未取消的
		// setInterval 与停止后才提交的 RunSync（例如连接关闭回调）会永久占用 goroutine，并保留整个运行时。
		loop.Terminate()
		p.timers.stop()
	}()

	if !p.worker.interrupted.Load() {
		select {
		case <-terminated:
			return
		case <-time.After(pluginTaskTimeout):
			logging.LogErrorf("[plugin:%s] the script is still running %s after the plugin was stopped, interrupting it", p.Name, pluginTaskTimeout)
		}
	}
	interruptUntil := func(timeout <-chan time.Time) bool {
		for {
			p.worker.interrupt()
			select {
			case <-terminated:
				return true
			case <-timeout:
				return false
			case <-time.After(10 * time.Millisecond):
			}
		}
	}
	if interruptUntil(time.After(pluginInterruptTimeout)) {
		return
	}
	logging.LogErrorf("[plugin:%s] the script could not be interrupted within %s, its runtime is abandoned", p.Name, pluginInterruptTimeout)
	go func() {
		interruptUntil(nil)
		p.Clear()
		p.releaseRPCWrites()
	}()
}

func (p *KernelPlugin) beginStorageWrite() (func(), error) {
	p.storageWritesMu.Lock()
	defer p.storageWritesMu.Unlock()
	if p.storageWritesClosed || (p.context != nil && p.context.Err() != nil) {
		return nil, fmt.Errorf("plugin storage is stopping")
	}
	release, err := model.AcquirePluginStorageWrite()
	if err != nil {
		return nil, err
	}
	p.storageWrites.Add(1)
	return func() {
		release()
		p.storageWrites.Done()
	}, nil
}

// error sets the plugin state to errored and frees the goja runtime.
func (p *KernelPlugin) error() {
	p.release()
	p.updateState(PluginStateError)
}

// release 取消未完成的操作并释放运行时，不调用 onunload。
func (p *KernelPlugin) release() {
	if p.cancel != nil {
		p.cancel()
	}
	p.closeStorageWatcher()
	p.Clear()

	if err := p.close(); err != nil {
		logging.LogErrorf("[plugin:%s] failed to close runtime during error handling: %v", p.Name, err)
	}
}

// start creates the goja runtime, injects sandbox globals, and evaluates kernel.js.
func (p *KernelPlugin) start() (err error) {
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("goja panic during start: %v", r)
		}
		if err == errPluginStopped {
			// 脚本可能仍在执行顶层代码或 onload，不再等待它。
			p.cancel()
			p.worker.interrupt()
			p.release()
			p.updateState(PluginStateStopped)
		} else if err != nil {
			p.error()
		}
	}()

	if err = p.checkStopRequested(); err != nil {
		return
	}
	p.updateState(PluginStateLoading)

	baseDir := filepath.Join(util.DataDir, "storage", "petal", p.Name)
	if err := os.MkdirAll(baseDir, 0755); err != nil {
		return fmt.Errorf("create plugin dir [%s] failed: %s", baseDir, err)
	}

	runtimeErr := p.InitRuntime()
	if err = p.checkStopRequested(); err != nil {
		return
	}
	if runtimeErr != nil {
		return fmt.Errorf("start runtime: %v", runtimeErr)
	}

	if subscribeErr := p.subscribeEventHandlers(); subscribeErr != nil {
		return fmt.Errorf("subscribe plugin events: %v", subscribeErr)
	}

	p.onLoad()
	if err = p.checkStopRequested(); err != nil {
		return
	}
	if p.stopped() {
		return fmt.Errorf("plugin stopped while loading")
	}
	p.updateState(PluginStateRunning)
	p.onRunning()

	p.bus.Publish(EventBusTopicRuntime, createEventMessage("start", nil))

	logging.LogDebugf("[plugin:%s] started", p.Name)
	return
}

// stop cleanly shuts down the plugin: closes sockets, frees goja runtime.
func (p *KernelPlugin) stop() (ok bool, err error) {
	defer func() {
		if r := recover(); r != nil {
			p.error()
			ok = false
			err = fmt.Errorf("panic during plugin stop: %v", r)
		}
	}()

	if p.State() != PluginStateRunning {
		ok = false
		return
	}

	p.bus.Publish(EventBusTopicRuntime, createEventMessage("stop", nil))

	p.updateState(PluginStateStopping)

	finished := p.onUnload()

	p.Clear()

	if finished {
		// 在两个任务之间取消，使正在执行的任务中调用的 siyuan.storage.put 等操作不会被拒绝。
		timeout, release := context.WithTimeout(context.Background(), pluginTaskTimeout)
		_, cancelErr := p.worker.RunSyncUntil(timeout.Done(), func(*goja.Runtime) (_ any, _ error) { p.cancel(); return })
		release()
		if finished = cancelErr != errPluginStopped; !finished {
			logging.LogErrorf("[plugin:%s] the script is still running %s after onunload, interrupting it", p.Name, pluginTaskTimeout)
		}
	}
	p.cancel()
	if !finished {
		p.worker.interrupt()
	}
	p.closeStorageWatcher()

	p.socketsMu.Lock()
	for c := range p.sockets {
		delete(p.sockets, c)
	}
	p.socketsMu.Unlock()

	p.unsubscribeEventHandlers()

	p.close()
	p.updateState(PluginStateStopped)

	logging.LogDebugf("[plugin:%s] stopped", p.Name)

	ok = true
	return
}

// onLoad is called before plugin loaded.
func (p *KernelPlugin) onLoad() {
	if p.State() == PluginStateLoading {
		p.invokeHook("onload")
	}
}

// onRunning is called after plugin running.
func (p *KernelPlugin) onRunning() {
	if p.State() == PluginStateRunning {
		p.invokeHook("onrunning")
	}
}

// onUnload is called before plugin stop. 返回 false 表示脚本没有在时限内完成 onunload。
func (p *KernelPlugin) onUnload() bool {
	return p.State() != PluginStateStopping || p.invokeHook("onunload")
}

// bindRpcMethod add or updates a JS function as a named RPC method.
func (p *KernelPlugin) bindRpcMethod(name string, method goja.Callable, descriptions ...string) error {
	p.rpcMethods.Store(name, &RpcMethod{
		Name:         name,
		Descriptions: descriptions,
		Method:       method,
	})
	return nil
}

// unbindRpcMethod removes a registered RPC method
func (p *KernelPlugin) unbindRpcMethod(name string) error {
	_, ok := p.rpcMethods.LoadAndDelete(name)
	if !ok {
		return nil
	}
	return nil
}

// registerAgentCapability 在共享注册表中注册能力，并跟踪该能力以便插件停止时清理。
func (p *KernelPlugin) registerAgentCapability(name string, tool *tools.Tool) error {
	if err := tools.SetTool(tool.Name, tool); err != nil {
		return err
	}
	p.agentCapabilities.Store(name, tool)
	return nil
}

// unregisterAgentCapability 从共享注册表和插件跟踪表中移除能力。
func (p *KernelPlugin) unregisterAgentCapability(name string) error {
	if value, loaded := p.agentCapabilities.LoadAndDelete(name); loaded {
		if tool, ok := value.(*tools.Tool); ok {
			tools.RemoveToolIf(tool.Name, tool)
		}
	}
	return nil
}

// invokeAgentCapability 调用通过 siyuan.agent.registerCapability 注册的 JS 处理函数并返回结果。
func (p *KernelPlugin) invokeAgentCapability(handler goja.Callable, args map[string]any) (tools.CallToolResult, error) {
	if p.State() != PluginStateRunning {
		return tools.CallToolResult{
			IsError: true,
			Content: []tools.ContentItem{{Type: "text", Text: fmt.Sprintf("plugin [%s] is not running (state: %s)", p.Name, p.State().String())}},
		}, nil
	}

	argsJson, err := json.Marshal(args)
	if err != nil {
		return tools.CallToolResult{
			IsError: true,
			Content: []tools.ContentItem{{Type: "text", Text: fmt.Sprintf("error copying Agent capability arguments: %v", err)}},
		}, nil
	}

	done := make(chan *TaskResult, 1)

	runErr := p.worker.Run(func(rt *goja.Runtime) (_ any, err error) {
		jsArgs, err := p.parseJSON(rt, argsJson)
		if err != nil {
			return
		}
		invokeFunction(func(_ *goja.Runtime, result *CallResult) {
			done <- result.TaskResult()
		}, rt, true, handler, rt.GlobalObject(), jsArgs)
		return
	}, func(_ *goja.Runtime, _ any, err error) {
		// 导出结果时抛出的错误只在这里可见，不交回时调用方会一直等待到插件停止。
		if err != nil {
			done <- &TaskResult{err: err}
		}
	})
	if runErr != nil {
		return tools.CallToolResult{
			IsError: true,
			Content: []tools.ContentItem{{Type: "text", Text: fmt.Sprintf("error running plugin runtime worker: %v", runErr)}},
		}, nil
	}

	select {
	case taskResult := <-done:
		if taskResult.err != nil {
			return tools.CallToolResult{
				IsError: true,
				Content: []tools.ContentItem{{Type: "text", Text: fmt.Sprintf("error invoking Agent capability handler: %v", taskResult.err)}},
			}, nil
		}

		if taskResult.value == nil {
			return tools.CallToolResult{
				Content:              []tools.ContentItem{{Type: "text", Text: "null"}},
				StructuredContentSet: true,
			}, nil
		}

		jsonBytes, marshalErr := json.Marshal(taskResult.value)
		if marshalErr != nil {
			return tools.CallToolResult{
				IsError: true,
				Content: []tools.ContentItem{{Type: "text", Text: fmt.Sprintf("error marshaling Agent capability result: %v", marshalErr)}},
			}, nil
		}

		return tools.CallToolResult{
			Content:              []tools.ContentItem{{Type: "text", Text: string(jsonBytes)}},
			StructuredContent:    json.RawMessage(jsonBytes),
			StructuredContentSet: true,
		}, nil

	case <-p.context.Done():
		return tools.CallToolResult{
			IsError: true,
			Content: []tools.ContentItem{{Type: "text", Text: "plugin stopped while invoking Agent capability handler"}},
		}, nil
	}
}

// runtimeEventHandler dispatches an event to the plugin's goja runtime
func (p *KernelPlugin) runtimeEventHandler(event any) {
	p.worker.Run(func(rt *goja.Runtime) (result any, err error) {
		return dispatchEvent(p, rt, event)
	}, func(_ *goja.Runtime, _ any, err error) {
		if err != nil && err != errPluginStopped {
			p.flushLogs()
			logging.LogErrorf("[plugin:%s] uncaught error in event handler: %s", p.Name, scriptErrorText(p, err))
		}
	})
}

// pluginEventHandler handles events sent to the plugin
func (p *KernelPlugin) pluginEventHandler(event any) {
	data, err := json.Marshal(event) // fmt 格式化含循环引用的 map 或切片时无限递归，使内核退出
	if err != nil {
		data = []byte(err.Error())
	}
	logging.LogDebugf("[plugin:%s] receive event: %s", p.Name, data)
}

// subscribeEventHandlers subscribes to plugin lifecycle and RPC events, dispatching them to the plugin's JS runtime.
func (p *KernelPlugin) subscribeEventHandlers() (err error) {
	defer func() {
		if r := recover(); r != nil {
			if recoveredErr, ok := r.(error); ok {
				err = recoveredErr
			} else {
				err = fmt.Errorf("%v", r)
			}
		}
	}()

	lo.Must0(p.bus.Subscribe(EventBusTopicRuntime, p.runtimeEventHandler))
	lo.Must0(p.bus.Subscribe(EventBusTopicPlugin, p.pluginEventHandler))
	return
}

// unsubscribeEventHandlers unsubscribes from plugin events.
func (p *KernelPlugin) unsubscribeEventHandlers() (err error) {
	defer func() {
		if r := recover(); r != nil {
			if recoveredErr, ok := r.(error); ok {
				err = recoveredErr
			} else {
				err = fmt.Errorf("%v", r)
			}
		}
	}()

	lo.Must0(p.bus.Unsubscribe(EventBusTopicRuntime, p.runtimeEventHandler))
	lo.Must0(p.bus.Unsubscribe(EventBusTopicPlugin, p.pluginEventHandler))
	return
}

// GetRpcMethodsInfo returns a list of registered RPC methods with their descriptions.
func (p *KernelPlugin) GetRpcMethodsInfo() (methods []*RpcMethodInfo) {
	p.rpcMethods.Range(func(name any, value any) bool {
		if method, ok := value.(*RpcMethod); ok {
			methods = append(methods, &RpcMethodInfo{
				Name:         method.Name,
				Descriptions: method.Descriptions,
			})
		}
		return true
	})
	return
}

// startRpcRequests 按顺序启动一条消息中的 JSON-RPC 请求并立即返回，不等待它们完成。返回的 wait 等待全部结果，结果的顺序与请求相同，
// 通知的结果为 nil。
func (p *KernelPlugin) startRpcRequests(ctx context.Context, requests []*JsonRpcProcessingRequest) (wait func() []*JsonRpcProcessingResponse) {
	waits := make([]func() *JsonRpcProcessingResponse, len(requests))
	for i, request := range requests {
		// For requests that failed JSON parsing or validation, return the error immediately without dispatching.
		if request.Error != nil {
			waits[i] = func() *JsonRpcProcessingResponse { return &JsonRpcProcessingResponse{Error: request.Error} }
		} else if request.Request != nil {
			waits[i] = p.startRpcRequest(ctx, request.Request)
		}
	}

	return func() []*JsonRpcProcessingResponse {
		responses := make([]*JsonRpcProcessingResponse, len(waits))
		for i, waitResponse := range waits {
			if waitResponse != nil {
				responses[i] = waitResponse()
			}
		}
		return responses
	}
}

// startRpcRequest 启动对脚本方法的单次调用并立即返回，返回的 wait 等待它的响应；通知没有响应，wait 为 nil。
func (p *KernelPlugin) startRpcRequest(ctx context.Context, request *JsonRpcRequest) (wait func() *JsonRpcProcessingResponse) {
	params := request.Params.Value
	if request.rawParams != nil {
		params = request.rawParams
	}

	rpcError := request.Validate()
	if request.IsNotification() {
		if rpcError == nil {
			// 通知由插件生命周期管理，HTTP 返回后仍可继续执行。
			p.startRpcMethod(p.context, request.Method, params, true)
		}
		return nil
	}

	waitMethod := func() (any, *JsonRpcError) { return nil, rpcError }
	if rpcError == nil {
		waitMethod = p.startRpcMethod(ctx, request.Method, params, false)
	}
	id := request.ID // 等待期间不引用 request，参数交给脚本后即可释放
	return func() *JsonRpcProcessingResponse {
		rpcResult, rpcError := waitMethod()
		if rpcError != nil {
			return &JsonRpcProcessingResponse{
				Error: &JsonRpcErrorResponse{
					JsonRpc: JsonRpcVersion,
					Error:   rpcError,
					ID:      id,
				},
			}
		}
		return &JsonRpcProcessingResponse{
			Response: &JsonRpcRequestResponse{
				JsonRpc: JsonRpcVersion,
				Result:  rpcResult,
				ID:      id,
			},
		}
	}
}

// startRpcMethod 将 RPC 方法的调用放入事件循环并立即返回，依次启动的调用按相同的顺序开始执行。返回的 wait 等待结果、请求取消或插件停止，
// 最多调用一次。params 以 JSON 交给脚本，已编码的用 json.RawMessage 传入。notification 表示调用没有回复。
func (p *KernelPlugin) startRpcMethod(ctx context.Context, method string, params any, notification bool) (wait func() (any, *JsonRpcError)) {
	var rpcError *JsonRpcError // 调用没有启动时的错误
	wait = func() (any, *JsonRpcError) { return nil, rpcError }
	defer func() {
		if r := recover(); r != nil {
			logging.LogDebugf("[plugin:%s] panic in RPC method [%s]: %v", p.Name, method, r)
			rpcError = &JsonRpcError{
				Code:    JsonRpcErrorCodeInternalError,
				Message: JsonRpcErrorInternalError.Message,
				Data:    fmt.Sprintf("goja panic in RPC method [%s]: %v", method, r),
			}
		}
	}()

	if p.State() != PluginStateRunning {
		rpcError = &JsonRpcError{
			Code:    JsonRpcErrorCodeInternalError,
			Message: JsonRpcErrorInternalError.Message,
			Data:    fmt.Sprintf("plugin [%s] not running (state: [%s])", p.Name, p.State()),
		}
		return
	}

	value, ok := p.rpcMethods.Load(method)
	if !ok {
		rpcError = &JsonRpcError{
			Code:    JsonRpcErrorCodeMethodNotFound,
			Message: JsonRpcErrorMethodNotFound.Message,
			Data:    fmt.Sprintf("method [%s] not found in plugin [%s]", method, p.Name),
		}
		return
	}

	rpcMethod, ok := value.(*RpcMethod)
	if !ok {
		rpcError = &JsonRpcError{
			Code:    JsonRpcErrorCodeInternalError,
			Message: JsonRpcErrorInternalError.Message,
			Data:    fmt.Sprintf("invalid method type for [%s]", method),
		}
		return
	}

	var paramsErr error
	paramsJson, ok := params.(json.RawMessage)
	if !ok {
		paramsJson, paramsErr = json.Marshal(params)
	}

	done := make(chan *TaskResult, 1)
	var lease *rpcWriteLease
	var completeOnce sync.Once
	complete := func(result *TaskResult) {
		// 仅接收首次结果，等待者退出后的回调也不会阻塞事件循环。
		completeOnce.Do(func() {
			if lease != nil {
				lease.release()
			}
			done <- result
		})
	}

	runErr := p.worker.Run(func(rt *goja.Runtime) (result any, err error) {
		// 排队期间取消的调用不再进入脚本，已执行的脚本不会被强制中断。
		select {
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-p.context.Done():
			return nil, p.context.Err()
		default:
		}
		// 插件开始停止后，排队的调用以错误回复而不再执行，否则会推迟甚至错过 onunload。通知无法回复错误，仍然执行。
		if state := p.State(); !notification && state != PluginStateRunning {
			return nil, fmt.Errorf("plugin [%s] not running (state: [%s])", p.Name, state)
		}
		var admissionErr error
		lease, admissionErr = p.acquireRPCWrite()
		if admissionErr != nil {
			return nil, admissionErr
		}

		if paramsErr != nil {
			return nil, paramsErr
		}

		rpcParams := []goja.Value{}
		jsParams, err := p.parseJSON(rt, paramsJson)
		if err != nil {
			return
		}
		if gojaext.IsArray(rt, jsParams) {
			// If params is an array, convert to []goja.Value for variadic JS function calls.
			rt.ForOf(jsParams, func(cur goja.Value) bool {
				rpcParams = append(rpcParams, cur)
				return true
			})
		} else if !goja.IsUndefined(jsParams) && !goja.IsNull(jsParams) {
			// If params is not an array but is defined, pass as single argument.
			rpcParams = append(rpcParams, jsParams)
		} else {
			// If params is undefined or null, pass no arguments.
		}

		invokeFunction(func(_ *goja.Runtime, result *CallResult) {
			taskResult := result.TaskResult()
			failed := taskResult.err != nil && ctx.Err() == nil && !p.stopped()
			complete(taskResult)
			if failed { // 调用方收到的错误不包含调用位置
				p.log(logError, fmt.Sprintf("RPC method [%s] failed: %s", method, scriptErrorText(p, taskResult.err)))
			}
		}, rt, true, rpcMethod.Method, rt.GlobalObject(), rpcParams...)
		return
	}, func(_ *goja.Runtime, _ any, err error) {
		if err != nil {
			complete(&TaskResult{err: err})
		}
	})
	if runErr != nil {
		complete(&TaskResult{err: runErr})
	}

	return func() (any, *JsonRpcError) {
		var result *TaskResult
		var canceled error
		select {
		case result = <-done:
		case <-ctx.Done():
			canceled = ctx.Err()
		case <-p.context.Done():
			canceled = p.context.Err()
		}
		if result == nil {
			select {
			case result = <-done: // 方法出错并使插件停止时返回它的错误，见 detectBrokenRuntime
			default:
				result = &TaskResult{err: canceled}
			}
		}
		if result.err != nil {
			return nil, &JsonRpcError{
				Code:    JsonRpcErrorCodeInternalError,
				Message: JsonRpcErrorInternalError.Message,
				Data:    fmt.Sprintf("error invoking method %q: %v", method, result.err),
			}
		}
		return result.value, nil
	}
}

// TrackRpcSocket adds a RPC WebSocket connection to the plugin's tracked list.
func (p *KernelPlugin) TrackRpcSocket(socket *rpcSocket) {
	p.socketsMu.Lock()
	defer p.socketsMu.Unlock()
	p.sockets[socket.conn] = socket
}

// UntrackRpcSocket removes a gws WebSocket connection from the plugin's tracked list.
func (p *KernelPlugin) UntrackRpcSocket(conn *gws.Conn) {
	if conn == nil {
		return
	}
	p.socketsMu.Lock()
	defer p.socketsMu.Unlock()
	delete(p.sockets, conn)
}

// startStorageWatch starts a goroutine to watch for file changes in the plugin's storage directory and dispatches events to the plugin.
func (p *KernelPlugin) startStorageWatch(watcher *fsnotify.Watcher, done chan struct{}) {
	defer close(done)

	// 只在 closeStorageWatcher 关闭监听器后退出：事件无人接收时 fsnotify 不再应答 Add，而 Add 期间持有 watcherMu。
	for {
		select {
		case event, ok := <-watcher.Events:
			if !ok {
				return
			}
			_, watched := p.watchedPaths.Load(event.Name)
			if _, parentWatched := p.watchedPaths.Load(filepath.Dir(event.Name)); !watched && !parentWatched {
				continue
			}

			for _, operation := range storageWatchOperations(event) {
				path, relErr := filepath.Rel(p.storageDir, event.Name)
				if relErr != nil {
					logging.LogErrorf("[plugin:%s] failed to get relative storage path for [%s]: %v", p.Name, event.Name, relErr)
					continue
				}
				p.bus.Publish(EventBusTopicRuntime, createEventMessage("fs-notify", R{
					"operation": operation,
					"path":      path,
				}))
			}
		case err, ok := <-watcher.Errors:
			if !ok {
				return
			}
			logging.LogErrorf("[plugin:%s] storage watcher error: %s", p.Name, err)
		}
	}
}

// addStorageWatch adds a path to the fsnotify watcher to watch for storage file/directory changes.
func (p *KernelPlugin) addStorageWatch(path string) (err error) {
	if !isPluginFileWatchSupported() {
		return errPluginFileWatchUnsupported
	}
	if strings.ContainsRune(path, 0) {
		return fmt.Errorf("invalid path") // Windows 上 fsnotify 在自己的 goroutine 中 panic，会使内核退出
	}

	p.watcherMu.Lock()
	defer p.watcherMu.Unlock()

	if contextErr := p.context.Err(); contextErr != nil {
		return fmt.Errorf("plugin stopped: %w", contextErr)
	}
	if p.watcher == nil {
		p.watcher, err = fsnotify.NewWatcher()
		if err != nil {
			return fmt.Errorf("initialize fsnotify watcher: %w", err)
		}
		p.watcherDone = make(chan struct{})
		go p.startStorageWatch(p.watcher, p.watcherDone)
	}

	_, watched := p.watchedPaths.LoadOrStore(path, struct{}{})
	if err = p.watcher.Add(path); err != nil && !watched {
		p.watchedPaths.Delete(path)
	}
	return
}

// removeStorageWatch 停止向脚本通知 path 的变更，系统资源在关闭监听器时释放。不调用 fsnotify 的 Remove：在 Windows 上，如果此时有
// 尚未处理的变更，它会重复关闭目录句柄，可能误关进程中的其他句柄，并使之后的 Close 永远等不到应答，插件无法停用，内核无法退出。
func (p *KernelPlugin) removeStorageWatch(path string) (err error) {
	if !isPluginFileWatchSupported() {
		return errPluginFileWatchUnsupported
	}

	p.watcherMu.Lock()
	defer p.watcherMu.Unlock()

	if p.watcher == nil {
		err = fmt.Errorf("fsnotify watcher not initialized")
		return
	}

	if _, watched := p.watchedPaths.LoadAndDelete(path); !watched {
		err = fmt.Errorf("%w: %s", fsnotify.ErrNonExistentWatch, path)
	}
	return
}

func (p *KernelPlugin) closeStorageWatcher() {
	p.watcherMu.Lock()
	watcher := p.watcher
	done := p.watcherDone
	p.watcher = nil
	p.watcherDone = nil
	if watcher != nil {
		watcher.Close() // 持有 watcherMu 时关闭：与 Add 同时进行时，Add 可能永远等不到应答
	}
	p.watcherMu.Unlock()

	if done != nil {
		<-done
	}
}

func storageWatchOperations(event fsnotify.Event) (ret []string) {
	for _, operation := range []fsnotify.Op{fsnotify.Create, fsnotify.Write, fsnotify.Rename, fsnotify.Remove} {
		if event.Has(operation) {
			ret = append(ret, operation.String())
		}
	}
	return
}

// invokeHook 调用已绑定的生命周期钩子，等待其返回的 Promise；未实现的可选钩子直接跳过。onload 与 onrunning 可以执行任意长的时间，直到请求停止
// 插件；onunload 有时限，超过时返回 false。
func (p *KernelPlugin) invokeHook(name string) (finished bool) {
	var err error
	finished = true
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("panic during lifecycle hook invocation: %v", r)
		}

		if err != nil {
			p.flushLogs()
			logging.LogErrorf("[plugin:%s] lifecycle hook [%q] error: %v", p.Name, name, err)
		}
	}()

	unloading := name == "onunload"
	entered := make(chan struct{})
	done := make(chan TaskResult, 1)
	finish := func(hookErr error) {
		report := func(*goja.Runtime, any, error) { done <- TaskResult{err: hookErr} }
		// onunload 与 stop 事件的处理函数中没有等待的异步操作可能已经排队，但尚未开始，停止插件之前先执行它们。
		if !unloading || p.worker.Run(func(*goja.Runtime) (_ any, _ error) { return }, report) != nil {
			report(nil, nil, nil)
		}
	}

	runErr := p.worker.Run(func(rt *goja.Runtime) (_ any, err error) {
		close(entered)
		lifecycle, err := getJsContextValue(rt, []any{"siyuan", "plugin", "lifecycle"})
		if err != nil {
			return
		}
		if lifecycle == nil {
			err = fmt.Errorf("globalThis.siyuan.plugin.lifecycle not found")
			return
		}

		pluginObj := lifecycle.ToObject(rt)
		if pluginObj == nil {
			err = fmt.Errorf("globalThis.siyuan.plugin.lifecycle is not an object")
			return
		}

		hookValue := pluginObj.Get(name)
		if hookValue == nil || goja.IsNull(hookValue) || goja.IsUndefined(hookValue) {
			finish(nil)
			return
		}
		hook, ok := gojaext.AssertCallback(rt, hookValue)
		if !ok {
			err = fmt.Errorf("globalThis.siyuan.plugin.lifecycle.%s not bound to a function", name)
			return
		}

		invokeFunction(func(_ *goja.Runtime, result *CallResult) {
			var hookErr error
			if result.Error != nil {
				hookErr = errors.New(scriptErrorText(p, result.Error))
			}
			finish(hookErr)
		}, rt, true, hook, lifecycle)
		return
	}, func(_ *goja.Runtime, _ any, err error) {
		if err != nil {
			finish(err)
		}
	})
	if runErr != nil {
		close(entered)
		done <- TaskResult{err: runErr}
	}

	var stopped <-chan struct{}
	if p.context != nil {
		stopped = p.context.Done()
	}
	stopRequested := p.stopRequested
	var timeout <-chan time.Time
	if unloading {
		stopRequested = nil
		select {
		case <-entered:
			timeout = time.After(pluginUnloadTimeout)
		case <-stopped:
		case <-time.After(pluginTaskTimeout):
			err = fmt.Errorf("not called because the script has been busy for %s, the plugin is stopped without it", pluginTaskTimeout)
			return false
		}
	}
	select {
	case result := <-done:
		err = result.err
	case <-stopped: // 运行时已不可用，见 detectBrokenRuntime
		select {
		case result := <-done:
			err = result.err
		default:
			err = p.context.Err()
		}
	case <-stopRequested:
	case <-timeout:
		err = fmt.Errorf("did not finish within %s, the script is interrupted", pluginUnloadTimeout)
		return false
	}
	return
}

// rawResponseDataOf 取得 response.body.raw.data 的字节副本，响应写出前脚本对数据的修改不影响响应；其他类型的值（如数值数组）
// 返回 false，仍按 JSON 转换。
func rawResponseDataOf(p *KernelPlugin, rt *goja.Runtime, value goja.Value) ([]byte, bool) {
	if data, _, ok := p.formDataHost.BytesOf(rt, value); ok {
		return data, true
	}
	if text, ok := value.Export().(string); ok {
		return []byte(text), true
	}
	return nil, false
}

// handleHttpRequest dispatches an HTTP request to the plugin's JS handler and returns the response.
func (p *KernelPlugin) handleHttpRequest(c *gin.Context, request *Request, scope AccessScope) (response *HttpResponse, err error) {
	type handleResult struct {
		encoded []byte       // 响应对象的 JSON
		raw     *[]byte      // response.body.raw.data，不经过 JSON
		stream  *goja.Object // response.body.stream.stream，不经过 JSON
		Error   error
	}
	done := make(chan *handleResult, 1)

	runErr := p.worker.Run(func(rt *goja.Runtime) (_ any, err error) {
		handler, handlerObj, getHandlerErr := getRequestHandler(rt, scope, RequestTypeHTTP)
		if getHandlerErr != nil {
			err = getHandlerErr
			return
		}

		jsRequest, convertErr := requestGoToJs(p, rt, request)
		if convertErr != nil {
			err = convertErr
			return
		}

		invokeFunction(func(rt *goja.Runtime, result *CallResult) {
			if result.Error != nil {
				done <- &handleResult{Error: result.Error}
				return
			}

			responseObj := result.Value.ToObject(rt)
			if responseObj == nil {
				done <- &handleResult{Error: fmt.Errorf("handler did not return an object")}
				return
			}

			// convert response.body?.raw?.data from (string | BufferSource | Blob) to []byte, and pull out
			// response.body?.stream?.stream (a ReadableStream instance) before the JSON round trip below:
			// 两者都不能走 JSON 编解码，前者要转换成 []byte，后者是活的流对象，序列化不出有意义的结果。
			var raw *[]byte
			var stream *goja.Object
			if bodyValue := responseObj.Get("body"); gojaext.IsValueNotNull(bodyValue) {
				// response.body
				if bodyObj := bodyValue.ToObject(rt); bodyObj != nil {
					if rawValue := bodyObj.Get("raw"); gojaext.IsValueNotNull(rawValue) {
						// response.body.raw
						if rawObj := rawValue.ToObject(rt); rawObj != nil {
							if dataValue := rawObj.Get("data"); gojaext.IsValueNotNull(dataValue) {
								// response.body.raw.data
								if dataBytes, ok := rawResponseDataOf(p, rt, dataValue); ok {
									raw = &dataBytes
									if rawObj.Set("data", goja.Null()) == nil {
										// 处理函数可能重复返回同一个响应对象，编码后需恢复，否则之后的响应体为空。
										defer rawObj.Set("data", dataValue)
									}
								}
							}
						}
					}
					if streamValue := bodyObj.Get("stream"); gojaext.IsValueNotNull(streamValue) {
						// response.body.stream
						if streamObj := streamValue.ToObject(rt); streamObj != nil {
							if innerValue := streamObj.Get("stream"); gojaext.IsValueNotNull(innerValue) {
								// response.body.stream.stream
								if innerObj := innerValue.ToObject(rt); innerObj != nil && p.streamsHost.IsReadableStream(innerObj) {
									stream = innerObj
									streamObj.Set("stream", goja.Null())
								}
							}
						}
					}
				}
			}

			// ❌ panic: invalid memory address or nil pointer dereference
			// response := HttpResponse{}
			// if err := rt.ExportTo(responseObj, &response); err != nil {
			// 	done <- &ServerHandlerResult{Error: fmt.Errorf("invalid response format: %v", err)}
			// 	return
			// }

			resultJson, marshalErr := responseObj.MarshalJSON()
			if marshalErr != nil {
				done <- &handleResult{Error: fmt.Errorf("%v", marshalErr)} // 在事件循环上取得错误文本，见 invokeFunction
				return
			}

			done <- &handleResult{encoded: resultJson, raw: raw, stream: stream}
		}, rt, true, handler, handlerObj, jsRequest)
		return
	}, func(_ *goja.Runtime, _ any, err error) {
		if err != nil {
			done <- &handleResult{Error: err}
		}
	})
	if runErr != nil {
		done <- &handleResult{Error: runErr}
	}

	select {
	case result := <-done:
		if result.Error != nil {
			err = result.Error
			return
		}
		// 在请求的 goroutine 中解码，较大的响应不会在此期间占用事件循环。
		decoded := &HttpResponse{}
		if unmarshalErr := json.Unmarshal(result.encoded, decoded); unmarshalErr != nil {
			err = fmt.Errorf("invalid response format: %v", unmarshalErr)
			return
		}
		if result.raw != nil && decoded.Body != nil && decoded.Body.Raw != nil {
			decoded.Body.Raw.Data = *result.raw
		}
		if result.stream != nil && decoded.Body != nil && decoded.Body.Stream != nil {
			decoded.Body.Stream.Stream = result.stream
		}
		response = decoded
	case <-c.Request.Context().Done():
		// err = c.Request.Context().Err()
	case <-p.context.Done():
		// 插件停止后处理函数返回的 Promise 不会再完成，不能一直等到客户端断开连接。
		err = fmt.Errorf("plugin stopped while handling the request")
	}
	return
}

// servicePortDrainLimit 是插件停止后继续发送 port.close() 之前的消息或事件的最长时间，到期后断开连接。
var servicePortDrainLimit = 5 * time.Second

func (p *KernelPlugin) handleWebSocketRequest(c *gin.Context, request *Request, scope AccessScope) (err error) {
	done := make(chan error, 1)
	h := &WsEventHandler{p: p}
	upgrader := gws.NewUpgrader(h, &gws.ServerOption{
		// 校验 Origin，防止跨站 WebSocket 劫持（CSWSH） https://github.com/siyuan-note/siyuan/security/advisories/GHSA-3cc2-h3v6-rqpq
		Authorize: func(r *http.Request, _ gws.SessionStorage) bool {
			return util.IsSessionOriginAllowedRequest(r)
		},
	})

	netConn, _, hijackErr := c.Writer.Hijack()
	if hijackErr != nil {
		err = hijackErr
		return
	}
	conn := &webSocketServerConn{Conn: netConn}
	socket, upgradeErr := upgrader.UpgradeFromConn(conn, bufio.NewReader(conn), c.Request)
	if upgradeErr != nil {
		err = upgradeErr
		return
	}

	ctx, cancel := context.WithCancel(p.context)

	var openOnce sync.Once
	var closeOnce sync.Once

	ended := make(chan struct{}) // 读取循环已结束
	doOpen := func() {
		openOnce.Do(func() {
			go func() {
				socket.ReadLoop()
				close(ended)
				cancel()
			}()
		})
	}

	doClose := func() {
		closeOnce.Do(func() {
			conn.Close()
			cancel()
		})
	}
	defer doClose()

	var readyState atomic.Int64
	var bufferedAmount atomic.Int64
	readyState.Store(int64(WebSocketReadyStateConnecting))

	runErr := p.worker.Run(func(rt *goja.Runtime) (_ any, err error) {
		handler, handlerObj, getHandlerErr := getRequestHandler(rt, scope, RequestTypeWS)
		if getHandlerErr != nil {
			err = getHandlerErr
			return
		}

		jsRequest, convertErr := requestGoToJs(p, rt, request)
		if convertErr != nil {
			err = convertErr
			return
		}

		jsRequestObj := jsRequest.ToObject(rt)
		if jsRequestObj == nil {
			err = fmt.Errorf("failed to convert request value to object")
			return
		}

		port := rt.NewObject()

		invokePortHook := func(_ *goja.Runtime, name string, args ...goja.Value) {
			// port.close() 之后只报告连接结束，此时状态已经是 CLOSED。
			if readyState.Load() == WebSocketReadyStateClosing {
				return
			}
			hook := port.Get(name)
			if fn, ok := gojaext.AssertCallback(rt, hook); ok {
				if _, callErr := fn(port, args...); callErr != nil {
					p.flushLogs()
					logging.LogErrorf("[plugin:%s] ws server port hook %q: %s", p.Name, name, scriptErrorText(p, callErr))
				}
			}
		}

		setProtocol := func(rt *goja.Runtime, protocol string) {
			port.Set("protocol", rt.ToValue(protocol))
		}

		setPortReadyState := func(rt *goja.Runtime, state WebSocketState) {
			readyState.Store(int64(state))
			port.Set("readyState", rt.ToValue(int64(state)))
		}

		updatePortBufferedAmount := func(rt *goja.Runtime, delta int) {
			bufferedAmount.Add(int64(delta))
			port.Set("bufferedAmount", rt.ToValue(bufferedAmount.Load()))
		}

		manager := &WsManager{
			ReadyState: &readyState,

			InvokeHook:    invokePortHook,
			SetProtocol:   setProtocol,
			SetReadyState: setPortReadyState,
		}

		h.BindOnOpen(manager)
		h.BindOnClose(manager)
		h.BindOnPing(manager)
		h.BindOnPong(manager)
		h.BindOnMessage(manager)

		port_open := rt.ToValue(func(openCall goja.FunctionCall, rt *goja.Runtime) goja.Value {
			openPromise, openResolve, openReject := rt.NewPromise()

			openRunErr := p.worker.Run(func(rt *goja.Runtime) (_ any, _ error) {
				doOpen()
				return
			}, func(rt *goja.Runtime, result any, err error) {
				if lo.IsNil(err) {
					if resolveErr := openResolve(result); resolveErr != nil {
						logging.LogErrorf("[plugin:%s] ws server port.open resolve: %v", p.Name, resolveErr)
					}
				} else {
					if rejectErr := openReject(rt.NewGoError(err)); rejectErr != nil {
						logging.LogErrorf("[plugin:%s] ws server port.open reject: %v", p.Name, rejectErr)
					}
				}
			})
			if openRunErr != nil {
				logging.LogErrorf("[plugin:%s] ws server port.open worker run: %v", p.Name, openRunErr)
			}

			return rt.ToValue(openPromise)
		})

		port_send := rt.ToValue(func(sendCall goja.FunctionCall, rt *goja.Runtime) goja.Value {
			sendPromise, sendResolve, sendReject := rt.NewPromise()
			state := readyState.Load() // 以调用时为准，紧接着调用 close() 不影响已经发送的消息

			opcode, messageData, messageErr := webSocketMessageOf(p, rt, sendCall)

			sendRunErr := p.worker.Run(func(rt *goja.Runtime) (_ any, err error) {
				if messageErr != nil {
					err = messageErr
					return
				}

				if err = webSocketStateError(state); err != nil {
					return
				}

				updatePortBufferedAmount(rt, len(messageData))
				socket.WriteAsync(opcode, messageData, func(writeErr error) {
					p.worker.Run(func(rt *goja.Runtime) (_ any, err error) {
						if writeErr == nil {
							updatePortBufferedAmount(rt, -len(messageData))
						} else {
							err = writeErr
						}
						return
					}, func(rt *goja.Runtime, result any, err error) {
						if lo.IsNil(err) {
							if resolveErr := sendResolve(result); resolveErr != nil {
								logging.LogErrorf("[plugin:%s] ws server port.send resolve: %v", p.Name, resolveErr)
							}
						} else {
							if rejectErr := sendReject(rt.NewGoError(err)); rejectErr != nil {
								logging.LogErrorf("[plugin:%s] ws server port.send reject: %v", p.Name, rejectErr)
							}
						}
					})
				})
				return
			}, func(rt *goja.Runtime, _ any, err error) {
				if !lo.IsNil(err) {
					if rejectErr := sendReject(rejectionReasonOf(rt, err)); rejectErr != nil {
						logging.LogErrorf("[plugin:%s] ws server port.send reject: %v", p.Name, rejectErr)
					}
				}
			})
			if sendRunErr != nil {
				logging.LogErrorf("[plugin:%s] ws server port.send worker run: %v", p.Name, sendRunErr)
			}

			return rt.ToValue(sendPromise)
		})

		port_ping := rt.ToValue(func(pingCall goja.FunctionCall, rt *goja.Runtime) goja.Value {
			pingPromise, pingResolve, pingReject := rt.NewPromise()
			state := readyState.Load()

			var pingData string
			if len(pingCall.Arguments) > 0 && !goja.IsUndefined(pingCall.Argument(0)) {
				pingData = pingCall.Argument(0).String()
			}

			pingRunErr := p.worker.Run(func(rt *goja.Runtime) (_ any, err error) {
				if err = webSocketStateError(state); err == nil {
					enqueueWebSocketWrite(p, socket, "ws server port.ping", func() error { return socket.WritePing([]byte(pingData)) }, pingResolve, pingReject)
				}
				return
			}, func(rt *goja.Runtime, _ any, err error) {
				if !lo.IsNil(err) {
					if rejectErr := pingReject(rt.NewGoError(err)); rejectErr != nil {
						logging.LogErrorf("[plugin:%s] ws server port.ping reject: %v", p.Name, rejectErr)
					}
				}
			})
			if pingRunErr != nil {
				logging.LogErrorf("[plugin:%s] ws server port.ping worker run: %v", p.Name, pingRunErr)
			}

			return rt.ToValue(pingPromise)
		})

		port_pong := rt.ToValue(func(pongCall goja.FunctionCall, rt *goja.Runtime) goja.Value {
			pongPromise, pongResolve, pongReject := rt.NewPromise()
			state := readyState.Load()

			var pongData string
			if len(pongCall.Arguments) > 0 && !goja.IsUndefined(pongCall.Argument(0)) {
				pongData = pongCall.Argument(0).String()
			}

			pongRunErr := p.worker.Run(func(rt *goja.Runtime) (_ any, err error) {
				if err = webSocketStateError(state); err == nil {
					enqueueWebSocketWrite(p, socket, "ws server port.pong", func() error { return socket.WritePong([]byte(pongData)) }, pongResolve, pongReject)
				}
				return
			}, func(rt *goja.Runtime, _ any, err error) {
				if !lo.IsNil(err) {
					if rejectErr := pongReject(rt.NewGoError(err)); rejectErr != nil {
						logging.LogErrorf("[plugin:%s] ws server port.pong reject: %v", p.Name, rejectErr)
					}
				}
			})
			if pongRunErr != nil {
				logging.LogErrorf("[plugin:%s] ws server port.pong worker run: %v", p.Name, pongRunErr)
			}

			return rt.ToValue(pongPromise)
		})

		port_close := rt.ToValue(func(closeCall goja.FunctionCall, rt *goja.Runtime) goja.Value {
			closePromise, closeResolve, closeReject := rt.NewPromise()

			code := uint16(1000)
			var reason string
			if gojaext.IsValueNotNull(closeCall.Argument(0)) {
				code = uint16(closeCall.Argument(0).ToInteger())
			}
			if gojaext.IsValueNotNull(closeCall.Argument(1)) {
				reason = closeCall.Argument(1).String()
			}

			if readyState.Load() >= WebSocketReadyStateClosing {
				if resolveErr := closeResolve(nil); resolveErr != nil {
					logging.LogErrorf("[plugin:%s] ws server port.close resolve: %v", p.Name, resolveErr)
				}
				return rt.ToValue(closePromise)
			}

			setPortReadyState(rt, WebSocketReadyStateClosing)
			// 只发送关闭帧，由读取循环在收到对方的关闭帧或超时后断开并触发 onclose：客户端仍在发送时立即断开，会使它丢弃尚未读取的
			// 消息与关闭帧。
			doOpen()
			closeRunErr := p.worker.Run(func(rt *goja.Runtime) (_ any, _ error) {
				conn.beginClose()
				enqueueWebSocketWrite(p, socket, "ws server port.close", func() error {
					socket.WriteMessage(gws.OpcodeCloseConnection, webSocketClosePayload(code, reason))
					return nil // 连接已经结束时由 onclose 报告
				}, closeResolve, closeReject)
				return
			}, func(_ *goja.Runtime, _ any, err error) {
				if !lo.IsNil(err) {
					doClose()
				}
			})
			if closeRunErr != nil {
				doClose()
				logging.LogErrorf("[plugin:%s] ws server port.close worker run: %v", p.Name, closeRunErr)
			}

			return rt.ToValue(closePromise)
		})

		lo.Must0(port.Set("binaryType", rt.ToValue("arraybuffer")))
		lo.Must0(port.Set("bufferedAmount", rt.ToValue(bufferedAmount.Load())))
		lo.Must0(port.Set("protocol", rt.ToValue("")))
		lo.Must0(port.Set("readyState", rt.ToValue(readyState.Load())))

		lo.Must0(port.Set("onopen", goja.Null()))
		lo.Must0(port.Set("onmessage", goja.Null()))
		lo.Must0(port.Set("onping", goja.Null()))
		lo.Must0(port.Set("onpong", goja.Null()))
		lo.Must0(port.Set("onclose", goja.Null()))
		lo.Must0(port.Set("onerror", goja.Null()))

		lo.Must0(port.Set("open", port_open))
		lo.Must0(port.Set("send", port_send))
		lo.Must0(port.Set("ping", port_ping))
		lo.Must0(port.Set("pong", port_pong))
		lo.Must0(port.Set("close", port_close))

		lo.Must0(ObjectSeal(rt, port))
		lo.Must0(jsRequestObj.Set("port", port))

		invokeFunction(func(_ *goja.Runtime, result *CallResult) {
			if result.Error != nil {
				// If the handler throws an error, close the connection and return the error.
				select {
				case done <- result.Error:
				case <-ctx.Done():
				}
				return
			}
			// Auto-open if the handler did not call port.open() explicitly.
			doOpen()
		}, rt, true, handler, handlerObj, jsRequest)

		return
	}, func(_ *goja.Runtime, _ any, err error) {
		if err != nil {
			// If there is an error during the worker run (e.g. runtime panic), close the connection and return the error.
			select {
			case done <- err:
			case <-ctx.Done():
			}
		}
	})
	if runErr != nil {
		select {
		case done <- runErr:
		case <-ctx.Done():
		}
	}

	select {
	case err = <-done:
	case <-ctx.Done():
	}
	if readyState.Load() == WebSocketReadyStateClosing {
		// 处理函数可能在 port.close() 之后抛出异常，插件也可能随即停止，此前发送的消息与关闭帧仍需送达。
		select {
		case <-ended:
		case <-p.context.Done():
			select {
			case <-ended:
			case <-time.After(servicePortDrainLimit):
			}
		}
	}
	return
}

// handleServerSentEventRequest dispatches an SSE request to the plugin's JS handler and streams events until completion or client disconnect.
// 返回错误时，如果已经写出部分响应，则响应不完整，应当断开连接。插件停止使事件流中断时返回 errPluginStopped。
func (p *KernelPlugin) handleServerSentEventRequest(c *gin.Context, request *Request, scope AccessScope) (err error) {
	ctx, cancel := context.WithCancel(p.context)

	var closeOnce sync.Once
	doClose := func() {
		closeOnce.Do(func() {
			cancel()
		})
	}
	defer doClose()

	// 队列不随插件停止而关闭，port.close() 之前发送的事件仍可写出。
	queueCtx, stopQueue := context.WithCancel(context.Background())
	defer stopQueue()
	events := chanx.NewUnboundedChan[sse.Event](queueCtx, 16)
	var closing atomic.Bool     // events.In 已关闭
	var sent bool               // 已发送过事件，只在事件循环上使用
	var reported atomic.Bool    // 结果已写入 done
	done := make(chan error, 1) // using to receive handler error or close signal

	// endQueue 停止接收新的事件，写入循环写完已排队的事件后结束响应。port.send() 同在事件循环上执行，不会向已关闭的通道发送。
	endQueue := func() {
		if closing.CompareAndSwap(false, true) {
			close(events.In)
		}
	}
	// finish 报告处理函数的结果。失败时先报告错误再结束队列，写入循环据此区分中断与 port.close() 之后的正常结束。
	finish := func(err error) {
		if !reported.CompareAndSwap(false, true) {
			if err != nil {
				// port.close() 已经结束了事件流，响应可能已经写完，不受此错误影响。
				logging.LogWarnf("[plugin:%s] sse handler failed after port.close(): %s", p.Name, err)
			}
			return
		}
		done <- err
		if err != nil {
			endQueue()
		}
	}

	runErr := p.worker.Run(func(rt *goja.Runtime) (_ any, err error) {
		handler, handlerObj, getHandlerErr := getRequestHandler(rt, scope, RequestTypeSSE)
		if getHandlerErr != nil {
			err = getHandlerErr
			return
		}

		jsRequest, convertErr := requestGoToJs(p, rt, request)
		if convertErr != nil {
			err = convertErr
			return
		}

		jsRequestObj := jsRequest.ToObject(rt)
		if jsRequestObj == nil {
			err = fmt.Errorf("failed to convert request value to object")
			return
		}

		port := rt.NewObject()

		invokePortHook := func(name string, args ...goja.Value) {
			hook := port.Get(name)
			if fn, ok := gojaext.AssertCallback(rt, hook); ok {
				if _, callErr := fn(port, args...); callErr != nil {
					p.flushLogs()
					logging.LogErrorf("[plugin:%s] sse server port hook %q: %s", p.Name, name, scriptErrorText(p, callErr))
				}
			}
		}

		port_send := rt.ToValue(func(call goja.FunctionCall, rt *goja.Runtime) goja.Value {
			if eventJs := call.Argument(0); gojaext.IsValueNotNull(eventJs) {
				if eventObj := eventJs.ToObject(rt); eventObj != nil {
					e := sse.Event{}

					if data := eventObj.Get("data"); gojaext.IsValueNotUndefined(data) {
						encoded, encodeErr := detachEventData(data.Export())
						if encodeErr != nil {
							panic(rt.NewGoError(encodeErr))
						}
						e.Data = encoded
					} else {
						panic(rt.NewGoError(fmt.Errorf("event.data is required")))
					}

					if event := eventObj.Get("event"); goja.IsString(event) {
						e.Event = event.String()
					}

					if id := eventObj.Get("id"); goja.IsString(id) {
						e.Id = id.String()
					}

					if retry := eventObj.Get("retry"); goja.IsNumber(retry) {
						e.Retry = uint(retry.ToInteger())
					}

					if closing.Load() {
						return goja.Undefined()
					}
					sent = true
					select {
					case events.In <- e:
					case <-queueCtx.Done():
					}
					return goja.Undefined()
				}
			}
			panic(rt.NewGoError(fmt.Errorf("invalid event object")))
		})

		port_close := rt.ToValue(func(call goja.FunctionCall, rt *goja.Runtime) goja.Value {
			endQueue()
			if sent {
				finish(nil)
				return goja.Undefined()
			}
			// 没有发送过事件时，在同一任务中随后抛出的错误仍以错误状态回应。此后不再等待处理函数，它可能一直不结束。
			p.worker.Run(func(*goja.Runtime) (_ any, _ error) {
				finish(nil)
				return
			}, nil)
			return goja.Undefined()
		})

		lo.Must0(port.Set("onopen", goja.Null()))
		lo.Must0(port.Set("onclose", goja.Null()))

		lo.Must0(port.Set("send", port_send))
		lo.Must0(port.Set("close", port_close))

		lo.Must0(ObjectSeal(rt, port))

		lo.Must0(jsRequestObj.Set("port", port))

		invokeFunction(func(_ *goja.Runtime, result *CallResult) {
			if result.Error != nil {
				finish(result.Error)
				return
			}

			// Fire onopen first; signal done only after onopen has executed so that
			// any port.send() calls inside onopen are enqueued before streaming begins.
			p.worker.Run(func(rt *goja.Runtime) (_ any, _ error) {
				event := rt.NewObject()
				event.Set("type", rt.ToValue("open"))
				invokePortHook("onopen", event)
				return
			}, func(_ *goja.Runtime, _ any, err error) {
				finish(err)
			})
			// Only start the onclose goroutine when the handler succeeds, so that
			// onclose is never dispatched without a prior onopen.
			go func() {
				<-ctx.Done()
				p.worker.Run(func(rt *goja.Runtime) (_ any, _ error) {
					event := rt.NewObject()
					event.Set("type", rt.ToValue("close"))
					invokePortHook("onclose", event)
					return
				}, nil)
			}()
		}, rt, true, handler, handlerObj, jsRequest)

		return
	}, func(_ *goja.Runtime, _ any, err error) {
		if err != nil {
			finish(err)
		}
	})
	if runErr != nil {
		finish(runErr)
	}

	// 处理函数成功后立即发出响应头，使客户端在第一个事件之前就能得知连接已经建立；在此之前处理函数仍可以失败并返回错误状态。
	writeHeader := func() {
		sse.Event{}.WriteContentType(c.Writer)
		c.Writer.Flush()
	}
	stopped := p.context.Done()
	var deadline time.Time // 插件停止后写出剩余事件的时限
	for {
		select {
		case e, ok := <-events.Out:
			if ok {
				if stopped == nil && time.Now().After(deadline) {
					return errPluginStopped
				}
				// c.SSEvent(e.Event, e.Data)
				c.Render(-1, e)
				c.Writer.Flush()
				continue
			}
			if c.Writer.Written() || err != nil {
				// 此前发送的事件已全部写出。队列因处理函数失败而结束时，错误已经在 done 中。
				select {
				case err = <-done:
				default:
				}
				return
			}
			// 没有发送事件就调用了 port.close()，响应的状态取决于处理函数是否随即失败。
			select {
			case err = <-done:
				if err == nil {
					writeHeader()
				}
				return
			case <-p.context.Done():
				return errPluginStopped
			case <-c.Request.Context().Done():
				return
			}
		case <-stopped:
			if !closing.Load() {
				return errPluginStopped
			}
			stopped, deadline = nil, time.Now().Add(servicePortDrainLimit)
		case <-c.Request.Context().Done():
			// err = c.Request.Context().Err()
			return nil
		case err = <-done:
			if err == nil {
				writeHeader()
			}
			// 成功时持续发送，直到 port.close() 或客户端断开连接；失败时发送此前的事件后结束。
		}
	}
}
