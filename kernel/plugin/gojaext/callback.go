// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package gojaext

import (
	"bytes"
	"errors"
	"fmt"
	"reflect"
	"runtime/debug"
	"slices"
	"strings"

	"github.com/dop251/goja"
	"github.com/siyuan-note/logging"
)

// stackOverflowMaxFrames 是超出调用深度的错误中保留的调用位置数量，与 Node.js 的默认值相同。
const stackOverflowMaxFrames = 10

// IsUncatchable 判断 err 是否为脚本无法捕获的错误：超出调用深度或被中断。脚本调用的 Go 代码不能忽略它，必须以 panic 继续向外传递，结束当前的脚本。
func IsUncatchable(err error) bool {
	_, overflow := errors.AsType[*goja.StackOverflowError](err)
	_, interrupted := errors.AsType[*goja.InterruptedError](err)
	return overflow || interrupted
}

// ErrorText 返回 err 的文本。脚本抛出 Error 对象时返回它的 stack，因为 err 只包含抛出异常的位置，由 GuardCallback 抛出的异常不包含脚本中的位置。
// 生成文本可能执行脚本代码，例如 toString 与 getter，其中的错误不影响调用者。
func ErrorText(rt *goja.Runtime, err error) (text string) {
	text = "failed to describe the error"
	describe := GuardCallback(rt, rt.ToValue(func(goja.FunctionCall) goja.Value {
		text = err.Error()
		if exception, ok := errors.AsType[*goja.Exception](err); ok {
			if object, isObject := exception.Value().(*goja.Object); isObject {
				if stack := object.Get("stack"); goja.IsString(stack) && stack.String() != "" {
					text = limitStackFrames(stack.String())
				}
			}
		}
		return goja.Undefined()
	})).Export().(func(goja.FunctionCall) goja.Value)
	_ = rt.Try(func() { describe(goja.FunctionCall{}) })
	return
}

// limitStackFrames 只保留 stack 中靠前的调用位置，错误消息保持完整。
func limitStackFrames(stack string) string {
	lines := strings.Split(strings.TrimSpace(stack), "\n")
	if first := slices.IndexFunc(lines, func(line string) bool { return strings.HasPrefix(line, "\tat ") }); first >= 0 {
		lines = lines[:min(len(lines), first+stackOverflowMaxFrames)]
	}
	return strings.Join(lines, "\n")
}

// AssertCallback 与 goja.AssertFunction 相同，但返回的函数按 GuardCallback 处理错误，用于 Go 代码保存或由事件触发的脚本回调。
func AssertCallback(rt *goja.Runtime, value goja.Value) (goja.Callable, bool) {
	return goja.AssertFunction(GuardCallback(rt, value))
}

// GuardCallback 包装脚本函数 value，把其中的 StackOverflowError 与 Go panic 转换为普通的异常；value 不是函数时原样返回。goja 遇到这两种错误时丢弃
// 已排队的 Promise 回调，没有执行完的 then 回调所对应的 Promise 也不会完成，等待它们的代码会一直挂起。这两种错误经过异步函数或生成器时，goja 还会遗留
// 它们的 try 帧，使之后的异常由错误的 catch 处理或使运行时不可用，因此同时清除这些帧。
func GuardCallback(rt *goja.Runtime, value goja.Value) goja.Value {
	type function = func(goja.FunctionCall) goja.Value
	object, ok := value.(*goja.Object)
	if !ok || object.ExportType() != reflect.TypeFor[function]() { // 不对其他对象调用 Export，它会执行其中的 getter
		return value
	}
	// 不通过 goja.AssertFunction 调用：在 Promise 回调中，它返回前会执行其他已排队的回调，改变执行顺序。
	callback, ok := object.Export().(function)
	if !ok {
		return value // 类不能直接调用
	}
	return rt.ToValue(func(call goja.FunctionCall) (result goja.Value) {
		var exception *goja.Exception
		func() {
			defer func() {
				switch r := recover().(type) {
				case nil:
				case *goja.InterruptedError:
					panic(r)
				case *goja.StackOverflowError:
					panic(newStackOverflowException(rt, r))
				default:
					logging.LogErrorf("panic in script callback: %v\n%s", r, debug.Stack())
					panic(rt.NewGoError(fmt.Errorf("internal error: %v", r)))
				}
			}()
			exception = rt.Try(func() {
				// 在 Try 处理错误之前清除，Try 随后按自己的 try 帧恢复调用栈等其他状态，与处理普通的异常相同。
				defer truncateTryStack(rt, tryDepth(rt))
				result = callback(call)
			})
		}()
		if exception != nil {
			panic(exception)
		}
		return
	})
}

// vmField 与 tryStackField 是 goja.Runtime.vm 与其中的 tryStack 字段的序号。goja 没有公开它们，更新 goja 后字段不存在时 tryStackField 为 -1，
// 不再清除遗留的 try 帧，超出调用深度的部分插件会停止，见 plugin.detectBrokenRuntime。
var vmField, tryStackField = func() (int, int) {
	if vm, ok := reflect.TypeFor[goja.Runtime]().FieldByName("vm"); ok && vm.Type.Kind() == reflect.Pointer && vm.Type.Elem().Kind() == reflect.Struct {
		if stack, ok := vm.Type.Elem().FieldByName("tryStack"); ok && stack.Type.Kind() == reflect.Slice {
			return vm.Index[0], stack.Index[0]
		}
	}
	return -1, -1
}()

// tryDepth 返回 goja 当前的 try 帧数量，包括每一层异步函数与生成器的帧。
func tryDepth(rt *goja.Runtime) int {
	if tryStackField < 0 {
		return 0
	}
	return reflect.ValueOf(rt).Elem().Field(vmField).Elem().Field(tryStackField).Len()
}

// truncateTryStack 清除第 depth 个之后的 try 帧。
func truncateTryStack(rt *goja.Runtime, depth int) {
	if tryStackField < 0 {
		return
	}
	stack := reflect.ValueOf(rt).Elem().Field(vmField).Elem().Field(tryStackField)
	if stack.Len() > depth {
		reflect.NewAt(stack.Type(), stack.Addr().UnsafePointer()).Elem().SetLen(depth) // 未公开的字段只能通过指针修改
	}
}

// NewRangeError 返回 RangeError；脚本改变了全局的 RangeError 时返回 GoError。
func NewRangeError(rt *goja.Runtime, message string) *goja.Object {
	object, err := rt.New(rt.Get("RangeError"), rt.ToValue(message))
	if err != nil {
		return rt.NewGoError(errors.New(message))
	}
	return object
}

// newStackOverflowException 返回与 Node.js 相同的 RangeError。
func newStackOverflowException(rt *goja.Runtime, overflow *goja.StackOverflowError) goja.Value {
	const message = "Maximum call stack size exceeded"
	object := NewRangeError(rt, message)
	stack := bytes.NewBufferString("RangeError: " + message + "\n")
	frames := overflow.Stack()
	for i := range frames[:min(len(frames), stackOverflowMaxFrames)] {
		stack.WriteString("\tat ")
		frames[i].Write(stack)
		stack.WriteByte('\n')
	}
	_ = object.Set("stack", stack.String())
	return object
}
