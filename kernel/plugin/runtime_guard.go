// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"container/heap"
	"errors"
	"fmt"
	"reflect"
	"slices"
	"strings"
	"sync/atomic"
	"time"

	"github.com/dop251/goja"
	"github.com/samber/lo"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/plugin/gojaext"
)

const (
	// runtimeMaxCallStackSize 是脚本的最大调用深度，与 Node.js 默认栈大小下的深度相当。goja 默认不限制深度，无限递归会
	// 一直占用事件循环并耗尽内存；超出限制时抛出脚本无法捕获的 StackOverflowError，结束当前的回调，见 gojaext.GuardCallback。在 await 之后超出限制时
	// 使插件停止，见 detectBrokenRuntime。通过 yield* 的递归由 guardGenerators 限制。
	runtimeMaxCallStackSize = 10000

	// scriptErrorMaxLines 是单个脚本错误写入日志的最大行数，深层递归中抛出的错误可能带有上万行调用栈。
	scriptErrorMaxLines = 12
)

// guardRuntime 限制脚本的调用深度，并使定时器回调与未处理的 Promise 拒绝不会静默失败或使内核崩溃。
func guardRuntime(p *KernelPlugin, rt *goja.Runtime) {
	rt.SetMaxCallStackSize(runtimeMaxCallStackSize)
	guardTimers(p, rt)
	reportRejections := trackPromiseRejections(p, rt)
	detectBrokenRuntime(p, rt, reportRejections)
	guardPromiseCallbacks(rt)
	guardGenerators(rt)
}

// guardTimers 替换事件循环提供的定时器全局函数。原实现丢弃回调抛出的错误，回调中的 Go panic 发生在事件循环的 goroutine 上，
// 没有恢复机会；clearTimeout、clearInterval 与 clearImmediate 收到其他种类的句柄时也会 panic。原实现的每个定时器还各自向事件循环提交
// 任务，同时到期的回调以任意顺序执行，因此 setTimeout 与 setInterval 改由 timerQueue 调度，setImmediate 改为提交普通的任务。
func guardTimers(p *KernelPlugin, rt *goja.Runtime) {
	queue := &timerQueue{p: p}
	p.timers = queue
	for _, name := range []string{"setTimeout", "setInterval"} {
		lo.Must0(rt.Set(name, func(call goja.FunctionCall) goja.Value {
			callback, ok := gojaext.AssertCallback(rt, call.Argument(0))
			if !ok {
				return goja.Undefined()
			}
			delay := max(0, time.Duration(call.Argument(1).ToInteger())*time.Millisecond)
			timer := &scriptTimer{run: guardTimerCallback(p, name, callback)}
			if len(call.Arguments) > 2 {
				timer.args = slices.Clone(call.Arguments[2:])
			}
			if name == "setInterval" {
				delay = max(delay, time.Millisecond)
				timer.period = delay
			}
			queue.add(timer, delay)
			return rt.ToValue(timer)
		}))
	}

	lo.Must0(rt.Set("setImmediate", func(call goja.FunctionCall) goja.Value {
		callback, ok := gojaext.AssertCallback(rt, call.Argument(0))
		if !ok {
			return goja.Undefined()
		}
		timer := &scriptTimer{run: guardTimerCallback(p, "setImmediate", callback), args: slices.Clone(call.Arguments[1:]), index: -1}
		_ = p.worker.Run(func(*goja.Runtime) (_ any, _ error) {
			if !timer.ended && !p.stopped() {
				timer.run(timer.args)
			}
			return
		}, nil)
		return rt.ToValue(timer)
	}))

	for _, name := range []string{"clearTimeout", "clearInterval", "clearImmediate"} {
		// 与浏览器和 Node.js 一致：各种句柄可以混用，其他值直接忽略。先比较类型，避免 Export 执行其他对象的 getter。
		lo.Must0(rt.Set(name, func(call goja.FunctionCall) goja.Value {
			if handle := call.Argument(0); handle.ExportType() == reflect.TypeFor[*scriptTimer]() {
				queue.remove(handle.Export().(*scriptTimer))
			}
			return goja.Undefined()
		}))
	}
}

// guardTimerCallback 包装定时器回调，记录未捕获的错误。
func guardTimerCallback(p *KernelPlugin, name string, callback goja.Callable) func(args []goja.Value) {
	var reported string
	return func(args []goja.Value) {
		_, err := callback(goja.Undefined(), args...)
		if err == nil {
			return
		}
		// setInterval 可能以很高的频率重复同一个错误，每个定时器只记录一次，避免挤掉其他日志。
		if message := scriptErrorText(p, err); message != reported {
			reported = message
			p.flushLogs()
			logging.LogErrorf("[plugin:%s] uncaught error in %s callback: %s", p.Name, name, message)
		}
	}
}

// scriptTimer 是 setTimeout、setInterval 或 setImmediate 创建的定时器，也是返回给脚本的句柄。
type scriptTimer struct {
	run    func(args []goja.Value)
	args   []goja.Value
	due    time.Time
	period time.Duration // setInterval 的间隔，setTimeout 为 0
	seq    uint64        // 创建顺序
	index  int           // 在 timerQueue 中的位置，-1 表示不在其中
	ended  bool          // 已被清除，正在执行的 setInterval 回调结束后不再继续
}

// timerQueue 按到期时间、创建顺序执行 setTimeout 与 setInterval 的回调。每个回调是事件循环上单独的任务，积压时其他任务也能执行。除 wake 的
// 回调外只在事件循环上使用。
type timerQueue struct {
	p      *KernelPlugin
	timers []*scriptTimer // 最小堆
	seq    uint64
	wake   *time.Timer // 在最早的定时器到期时提交任务
	posted atomic.Bool // 已提交而尚未开始执行任务，避免任务不断增加
}

func (q *timerQueue) Len() int { return len(q.timers) }

func (q *timerQueue) Less(i, j int) bool {
	if order := q.timers[i].due.Compare(q.timers[j].due); order != 0 {
		return order < 0
	}
	return q.timers[i].seq < q.timers[j].seq
}

func (q *timerQueue) Swap(i, j int) {
	q.timers[i], q.timers[j] = q.timers[j], q.timers[i]
	q.timers[i].index, q.timers[j].index = i, j
}

func (q *timerQueue) Push(timer any) {
	timer.(*scriptTimer).index = len(q.timers)
	q.timers = append(q.timers, timer.(*scriptTimer))
}

func (q *timerQueue) Pop() any {
	last := len(q.timers) - 1
	timer := q.timers[last]
	q.timers[last] = nil
	q.timers = q.timers[:last]
	timer.index = -1
	return timer
}

func (q *timerQueue) add(timer *scriptTimer, delay time.Duration) {
	q.seq++
	timer.seq, timer.due = q.seq, time.Now().Add(delay)
	heap.Push(q, timer)
	if timer.index == 0 {
		q.arm()
	}
}

func (q *timerQueue) remove(timer *scriptTimer) {
	timer.ended = true
	if timer.index >= 0 {
		heap.Remove(q, timer.index)
	}
}

// arm 安排在最早的定时器到期时执行 runDue。
func (q *timerQueue) arm() {
	if len(q.timers) == 0 {
		return
	}
	delay := time.Until(q.timers[0].due)
	if q.wake != nil {
		q.wake.Reset(delay)
		return
	}
	q.wake = time.AfterFunc(delay, q.post)
}

// post 提交执行 runDue 的任务。
func (q *timerQueue) post() {
	if q.posted.CompareAndSwap(false, true) {
		_ = q.p.worker.Run(func(*goja.Runtime) (_ any, _ error) {
			q.posted.Store(false)
			q.runDue()
			return
		}, nil)
	}
}

// runDue 执行最早的一个已到期的定时器。系统定时器可能提前触发，此时重新等待剩余的时间。
func (q *timerQueue) runDue() {
	if q.p.stopped() || len(q.timers) == 0 {
		return
	}
	if timer := q.timers[0]; !timer.due.After(time.Now()) {
		heap.Pop(q)
		timer.run(timer.args)
		if timer.period > 0 && !timer.ended {
			// 按固定的间隔执行；回调耗时超过间隔时跳过错过的次数，只补一次。
			timer.due = timer.due.Add(timer.period)
			if now := time.Now(); timer.due.Before(now) {
				timer.due = now
			}
			heap.Push(q, timer)
		}
		if len(q.timers) > 0 && !q.timers[0].due.After(time.Now()) {
			q.post() // 下一个定时器也已到期，不必再经过系统定时器
			return
		}
	}
	q.arm()
}

// stop 取消全部定时器，在事件循环结束后调用。
func (q *timerQueue) stop() {
	if q != nil && q.wake != nil {
		q.wake.Stop()
	}
}

// trackPromiseRejections 记录直到当前任务及其微任务结束都没有处理函数的 Promise 拒绝，例如异步事件处理函数与未等待的调用。返回的函数立即记录
// 目前的拒绝，只能在事件循环上调用。
func trackPromiseRejections(p *KernelPlugin, rt *goja.Runtime) (report func()) {
	unhandled := map[*goja.Promise]struct{}{}
	report = func() {
		defer clear(unhandled)
		if len(unhandled) == 0 || p.stopped() {
			return // 停止插件会关闭连接并取消请求，由此产生的拒绝不视为脚本错误
		}
		p.flushLogs()
		for promise := range unhandled {
			logging.LogErrorf("[plugin:%s] unhandled promise rejection: %s", p.Name, scriptValueText(p, promise.Result()))
		}
	}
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
			report()
			return
		}, nil)
	})
	return
}

// guardPromiseCallbacks 替换 Promise.prototype.then，使 then、catch 与 finally 的回调按 gojaext.GuardCallback 处理错误。await 不调用它。
func guardPromiseCallbacks(rt *goja.Runtime) {
	prototype := rt.Get("Promise").ToObject(rt).Get("prototype").ToObject(rt)
	then := prototype.Get("then").Export().(func(goja.FunctionCall) goja.Value)
	guarded := rt.ToValue(func(call goja.FunctionCall) goja.Value {
		return then(goja.FunctionCall{This: call.This, Arguments: []goja.Value{
			gojaext.GuardCallback(rt, call.Argument(0)), gojaext.GuardCallback(rt, call.Argument(1))}})
	}).ToObject(rt)
	lo.Must0(guarded.DefineDataProperty("name", rt.ToValue("then"), goja.FLAG_FALSE, goja.FLAG_TRUE, goja.FLAG_FALSE))
	lo.Must0(guarded.DefineDataProperty("length", rt.ToValue(2), goja.FLAG_FALSE, goja.FLAG_TRUE, goja.FLAG_FALSE))
	lo.Must0(prototype.DefineDataProperty("then", guarded, goja.FLAG_TRUE, goja.FLAG_TRUE, goja.FLAG_FALSE))
}

// guardGenerators 替换生成器的 next，限制 yield* 的嵌套深度。goja 通过 Go 函数的递归执行 yield*，不计入脚本的调用深度，无限的递归会耗尽
// Go 的栈，这种错误无法恢复，会使内核退出。goja 连续执行多个没有产生任何值的 yield* 时也会递归，例如 while (true) { yield* []; }，
// 它们不是嵌套的，无法在此限制，达到数百万个时内核仍会退出。
func guardGenerators(rt *goja.Runtime) {
	prototype := lo.Must(rt.RunString("Object.getPrototypeOf(function* () {}).prototype")).ToObject(rt)
	next := prototype.Get("next").Export().(func(goja.FunctionCall) goja.Value)
	depth := 0
	guarded := rt.ToValue(func(call goja.FunctionCall) goja.Value {
		if depth >= runtimeMaxCallStackSize {
			panic(gojaext.NewRangeError(rt, "Maximum call stack size exceeded"))
		}
		depth++
		defer func() { depth-- }()
		return next(call)
	}).ToObject(rt)
	lo.Must0(guarded.DefineDataProperty("name", rt.ToValue("next"), goja.FLAG_FALSE, goja.FLAG_TRUE, goja.FLAG_FALSE))
	lo.Must0(guarded.DefineDataProperty("length", rt.ToValue(1), goja.FLAG_FALSE, goja.FLAG_TRUE, goja.FLAG_FALSE))
	lo.Must0(prototype.DefineDataProperty("next", guarded, goja.FLAG_TRUE, goja.FLAG_TRUE, goja.FLAG_FALSE))
}

// detectBrokenRuntime 在每个任务结束后检查运行时是否仍能执行 Promise 回调，不能时使插件转入错误状态。goja 直接执行 await 之后的代码，StackOverflowError
// 或 Go panic 不经过 gojaext.GuardCallback，会遗留 goja 的调用帧，此后不再执行任何 Promise 回调，或每次调用都会 panic。即使运行时恢复正常，该异步函数的
// Promise 也不会完成，同时排队的其他回调会丢失，等待它们的调用会一直挂起，因此有回调没有执行完时同样停止插件。
func detectBrokenRuntime(p *KernelPlugin, rt *goja.Runtime, reportRejections func()) {
	callbacks := &promiseCallbackTracker{}
	rt.SetAsyncContextTracker(callbacks)
	settled, resolve, _ := rt.NewPromise()
	lo.Must0(resolve(nil))
	promise := rt.ToValue(settled)
	then, _ := goja.AssertFunction(promise.ToObject(rt).Get("then"))
	alive := false
	mark := rt.ToValue(func(goja.FunctionCall) goja.Value {
		alive = true
		return goja.Undefined()
	})
	// goja 只在调用函数后执行 Promise 回调，由 Go 代码直接设置属性、构造对象等操作产生的回调在此执行，不会延迟到下一个任务。
	probe := func() (err error) {
		defer func() {
			if r := recover(); r != nil {
				err = fmt.Errorf("panic: %v", r)
			}
		}()
		alive = false
		_, err = then(promise, mark)
		return
	}

	p.worker.afterTask = func() {
		if p.stopped() {
			return
		}
		if err := probe(); err != nil {
			p.flushLogs()
			logging.LogErrorf("[plugin:%s] uncaught error in promise callback: %s", p.Name, scriptErrorText(p, err))
			_ = probe() // 出错的回调可能在 mark 之后执行
		}
		if alive && callbacks.unfinished == 0 || p.stopped() {
			return
		}
		reportRejections() // 停止之后不再记录，其中可能有使回调中止的错误及其位置
		p.flushLogs()
		logging.LogErrorf("[plugin:%s] plugin stopped: the script can no longer run after the maximum call stack size was exceeded "+
			"or an internal error occurred in an async function or nested generators", p.Name)
		p.cancel()
		go GetManager().failPlugin(p)
	}
}

// promiseCallbackTracker 记录没有执行完的 Promise 回调数量，包括 await 之后的代码。goja 在每个回调执行之前调用 Resumed，正常结束或抛出普通的异常
// 之后调用 Exited，回调因 StackOverflowError 或 Go panic 中止时不调用 Exited。
type promiseCallbackTracker struct {
	unfinished int
}

func (t *promiseCallbackTracker) Grab() any   { return nil }
func (t *promiseCallbackTracker) Resumed(any) { t.unfinished++ }
func (t *promiseCallbackTracker) Exited()     { t.unfinished-- }

// describeScriptError 为调用深度超限的错误补充说明，goja 提供的错误文本只有调用位置。
func describeScriptError(err error) error {
	if _, ok := errors.AsType[*goja.StackOverflowError](err); ok {
		return fmt.Errorf("maximum call stack size exceeded%w", err)
	}
	return err
}

// scriptErrorText 返回脚本未捕获的错误写入日志的文本，只能在事件循环上调用。
func scriptErrorText(p *KernelPlugin, err error) string {
	if failure, ok := errors.AsType[*scriptError](err); ok {
		if failure.cause == nil {
			return scriptValueText(p, failure.reason)
		}
		err = failure.cause
	}
	exception, ok := errors.AsType[*goja.Exception](err)
	if !ok || exception.Value() == nil {
		return limitErrorLines(describeScriptError(err).Error())
	}
	text := scriptValueText(p, exception.Value())
	if object, isObject := exception.Value().(*goja.Object); p.formatter != nil && (!isObject || object.ClassName() != "Error") {
		text += p.formatter.formatStack(exception.Stack()) // 抛出的不是 Error 对象时，调用位置只在异常中
	}
	return limitErrorLines(text)
}

// scriptValueText 返回脚本抛出的值写入日志的文本，包括 Error 对象的调用位置、原因与内部错误。只能在事件循环上调用。
func scriptValueText(p *KernelPlugin, value goja.Value) (text string) {
	defer func() {
		// 生成错误的 stack 可能执行脚本代码，超出调用深度时在此结束。
		if r := recover(); r != nil {
			text = fmt.Sprintf("failed to describe the error: %v", r)
		}
	}()

	if p.formatter == nil {
		return value.String()
	}
	format := consoleFormat
	if text = p.formatter.formatValue(value, format); strings.Count(text, "\n") >= scriptErrorMaxLines {
		format.stackFrames = 2 // 减少每个错误的调用位置，留出原因与内部错误的位置
		text = p.formatter.formatValue(value, format)
	}
	return limitErrorLines(text)
}

// limitErrorLines 限制一个错误的行数与长度，脚本抛出的错误消息可能很长。
func limitErrorLines(text string) string {
	lines := strings.Split(limitLogText(text), "\n")
	if len(lines) > scriptErrorMaxLines {
		lines = append(lines[:scriptErrorMaxLines], "    ...")
	}
	return strings.Join(lines, "\n")
}
