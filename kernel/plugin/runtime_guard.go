// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"errors"
	"fmt"
	"reflect"
	"runtime/debug"
	"slices"
	"strings"

	"github.com/dop251/goja"
	"github.com/dop251/goja_nodejs/eventloop"
	"github.com/samber/lo"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/plugin/gojaext"
)

const (
	// runtimeMaxCallStackSize 是脚本的最大调用深度，与 Node.js 默认栈大小下的深度相当。goja 默认不限制深度，无限递归会
	// 一直占用事件循环并耗尽内存；超出限制时抛出脚本无法捕获的 StackOverflowError，结束当前任务并丢弃其中尚未执行的
	// Promise 回调，在异步函数或嵌套的生成器中则使插件停止，见 detectBrokenRuntime。生成器通过 yield* 的无限委托由 Go 代码递归执行，不受此限制。
	runtimeMaxCallStackSize = 10000

	// scriptErrorMaxLines 是单个脚本错误写入日志的最大行数，深层递归中抛出的错误可能带有上万行调用栈。
	scriptErrorMaxLines = 12
)

// guardRuntime 限制脚本的调用深度，并使定时器回调与未处理的 Promise 拒绝不会静默失败或使内核崩溃。
func guardRuntime(p *KernelPlugin, rt *goja.Runtime) {
	rt.SetMaxCallStackSize(runtimeMaxCallStackSize)
	guardTimers(p, rt)
	trackPromiseRejections(p, rt)
	detectBrokenRuntime(p, rt)
}

// guardTimers 替换事件循环提供的定时器全局函数。原实现丢弃回调抛出的错误，回调中的 Go panic 发生在事件循环的 goroutine 上，
// 没有恢复机会；clearTimeout、clearInterval 与 clearImmediate 收到其他种类的句柄时也会 panic。
func guardTimers(p *KernelPlugin, rt *goja.Runtime) {
	for _, name := range []string{"setTimeout", "setInterval", "setImmediate"} {
		schedule, _ := goja.AssertFunction(rt.Get(name))
		lo.Must0(rt.Set(name, func(call goja.FunctionCall) goja.Value {
			callback, ok := goja.AssertFunction(call.Argument(0))
			if !ok {
				return goja.Undefined()
			}
			args := slices.Clone(call.Arguments)
			args[0] = rt.ToValue(guardTimerCallback(p, name, callback))
			handle, err := schedule(goja.Undefined(), args...)
			if err != nil {
				panic(err)
			}
			return handle
		}))
	}

	clears := map[reflect.Type]goja.Callable{}
	for name, handleType := range map[string]reflect.Type{
		"clearTimeout":   reflect.TypeFor[*eventloop.Timer](),
		"clearInterval":  reflect.TypeFor[*eventloop.Interval](),
		"clearImmediate": reflect.TypeFor[*eventloop.Immediate](),
	} {
		clears[handleType], _ = goja.AssertFunction(rt.Get(name))
		// 与浏览器和 Node.js 一致：各种句柄可以混用，其他值直接忽略。
		lo.Must0(rt.Set(name, func(call goja.FunctionCall) goja.Value {
			handle := call.Argument(0)
			if clearHandle, ok := clears[handle.ExportType()]; ok {
				_, _ = clearHandle(goja.Undefined(), handle)
			}
			return goja.Undefined()
		}))
	}
}

// guardTimerCallback 包装定时器回调：恢复 Go panic，并记录未捕获的错误。
func guardTimerCallback(p *KernelPlugin, name string, callback goja.Callable) func(goja.FunctionCall) goja.Value {
	var reported string
	// setInterval 可能以很高的频率重复同一个错误，每个定时器只记录一次，避免挤掉其他日志。
	report := func(message string, stack []byte) {
		if message != reported {
			reported = message
			logging.LogErrorf("[plugin:%s] uncaught error in %s callback: %s%s", p.Name, name, message, stack)
		}
	}
	return func(call goja.FunctionCall) goja.Value {
		defer func() {
			if r := recover(); r != nil {
				report(fmt.Sprintf("panic: %v", r), append([]byte("\n"), debug.Stack()...))
			}
			p.worker.afterTask()
			if p.stopped() {
				// 运行时损坏时，goja 在本函数返回后清理栈会 panic，此处已无法恢复；以脚本无法捕获的错误结束时不清理。
				panic(&goja.StackOverflowError{})
			}
		}()
		if _, err := callback(goja.Undefined(), call.Arguments...); err != nil {
			report(scriptErrorText(err), nil)
		}
		return goja.Undefined()
	}
}

// trackPromiseRejections 记录直到当前任务及其微任务结束都没有处理函数的 Promise 拒绝，例如异步事件处理函数与未等待的调用。
func trackPromiseRejections(p *KernelPlugin, rt *goja.Runtime) {
	unhandled := map[*goja.Promise]struct{}{}
	rt.SetPromiseRejectionTracker(func(promise *goja.Promise, operation goja.PromiseRejectionOperation) {
		if operation == goja.PromiseRejectionHandle {
			delete(unhandled, promise)
			return
		}
		unhandled[promise] = struct{}{}
		if len(unhandled) > 1 {
			return // 已经安排了检查
		}
		_ = p.worker.Run(func(*goja.Runtime) (_ any, _ error) {
			defer clear(unhandled)
			if p.stopped() {
				return // 停止插件会关闭连接并取消请求，由此产生的拒绝不视为脚本错误
			}
			for promise := range unhandled {
				logging.LogErrorf("[plugin:%s] unhandled promise rejection: %s", p.Name, scriptValueText(promise.Result()))
			}
			return
		}, nil)
	})
}

// detectBrokenRuntime 在每个任务结束后检查微任务是否仍会执行，否则使插件转入错误状态。StackOverflowError 穿过异步函数或嵌套的生成器时，goja 不会
// 清理该函数的调用帧，运行时从此认为始终有脚本在执行，不再处理任何 Promise：异步的 RPC 调用一直占用工作空间的写入租约，等待
// onunload 的停用插件与退出内核也不会完成。goja 没有提供恢复的方法。
func detectBrokenRuntime(p *KernelPlugin, rt *goja.Runtime) {
	settled, resolve, _ := rt.NewPromise()
	lo.Must0(resolve(nil))
	promise := rt.ToValue(settled)
	then, _ := goja.AssertFunction(promise.ToObject(rt).Get("then"))
	alive := false
	mark := rt.ToValue(func(goja.FunctionCall) goja.Value {
		alive = true
		return goja.Undefined()
	})

	p.worker.afterTask = func() {
		if p.stopped() {
			return
		}
		alive = false
		var err error
		func() {
			// 流等 Go 代码把 StackOverflowError 当作普通错误处理后，goja 释放了栈却仍保留调用帧，此后的每次调用都会 panic。
			defer func() { _ = recover() }()
			_, err = then(promise, mark)
		}()
		if err != nil {
			logging.LogErrorf("[plugin:%s] uncaught error in promise callback: %s", p.Name, scriptErrorText(err))
			return
		}
		if alive {
			return
		}
		logging.LogErrorf("[plugin:%s] plugin stopped: the maximum call stack size was exceeded in an async function or nested generators", p.Name)
		p.cancel()
		go GetManager().failPlugin(p)
	}
}

// describeScriptError 为调用深度超限的错误补充说明，goja 提供的错误文本只有调用位置。
func describeScriptError(err error) error {
	if _, ok := errors.AsType[*goja.StackOverflowError](err); ok {
		return fmt.Errorf("maximum call stack size exceeded%w", err)
	}
	return err
}

// scriptErrorText 返回脚本未捕获的错误写入日志的文本。
func scriptErrorText(err error) string {
	if exception, ok := errors.AsType[*goja.Exception](err); ok && exception.Value() != nil {
		return scriptValueText(exception.Value())
	}
	return describeScriptError(err).Error()
}

// scriptValueText 返回脚本抛出的值写入日志的文本，Error 对象使用包含调用位置的 stack。
func scriptValueText(value goja.Value) (text string) {
	defer func() {
		// 读取属性与转换字符串都可能执行脚本代码并抛出错误。
		if r := recover(); r != nil {
			text = fmt.Sprintf("failed to describe the error: %v", r)
		}
	}()

	if object, ok := value.(*goja.Object); ok && object.ClassName() == "Error" {
		if stack := object.Get("stack"); gojaext.IsValueNotNull(stack) {
			value = stack
		}
	}
	lines := strings.Split(strings.TrimSpace(value.String()), "\n")
	if len(lines) > scriptErrorMaxLines {
		lines = append(lines[:scriptErrorMaxLines], "\t...")
	}
	return strings.Join(lines, "\n")
}
