// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"errors"
	"fmt"
	"runtime/debug"
	"sync/atomic"

	"github.com/dop251/goja"
	"github.com/dop251/goja_nodejs/eventloop"
	"github.com/siyuan-note/logging"
)

// errPluginStopped 是停止插件时被中断的脚本得到的错误。
var errPluginStopped = errors.New("plugin stopped")

type TaskExecutor func(rt *goja.Runtime) (result any, err error)
type TaskCallback func(rt *goja.Runtime, result any, err error)

type Worker struct {
	loop      *eventloop.EventLoop
	afterTask func() // 每个任务结束后在事件循环上调用，见 detectBrokenRuntime

	runtime     atomic.Pointer[goja.Runtime] // 执行第一个任务时设置，供其他 goroutine 中断脚本
	interrupted atomic.Bool
}

// interrupt 中断正在执行的脚本，此后的任务不再执行，只以 errPluginStopped 调用其回调。脚本无法捕获中断，但 goja 在一次调用结束后清除中断标志，
// 同一任务中的 Go 代码可能继续调用脚本，因此需要重复调用本方法，直到事件循环结束。正在执行的 Go 函数不受影响。
func (w *Worker) interrupt() {
	w.interrupted.Store(true)
	if rt := w.runtime.Load(); rt != nil {
		rt.Interrupt(errPluginStopped)
	}
}

type TaskResult struct {
	value any
	err   error
}

func (w *Worker) Start(loop *eventloop.EventLoop) {
	w.loop = loop
}

func (w *Worker) Run(executor TaskExecutor, callback TaskCallback) error {
	if w.loop == nil {
		return fmt.Errorf("worker event loop not initialized")
	}

	success := w.loop.RunOnLoop(func(rt *goja.Runtime) {
		var result any
		var err error

		w.runtime.Store(rt)

		defer func() {
			defer func() {
				// 捕获回调中的 panic 并保留原始调用栈，便于定位 Promise 处理异常。
				if r := recover(); r != nil {
					logging.LogErrorf("task callback panicked: %v\n%s", r, debug.Stack())
				}
				if w.afterTask != nil {
					w.afterTask()
				}
			}()

			// 捕获执行器中的 panic 并保留原始调用栈，同时将错误传给回调。
			if r := recover(); r != nil {
				logging.LogErrorf("task executor panicked: %v\n%s", r, debug.Stack())
				err = fmt.Errorf("task executor panicked: %v", r)
			}
			if callback != nil {
				callback(rt, result, err)
			}
		}()

		if w.interrupted.Load() {
			rt.Interrupt(errPluginStopped) // 回调可能使 Promise 完成并执行脚本
			err = errPluginStopped
			return
		}
		result, err = executor(rt)
	})
	if !success {
		return fmt.Errorf("failed to run task on event loop")
	}
	return nil
}

func (w *Worker) RunSync(fn TaskExecutor) (result any, err error) {
	return w.RunSyncUntil(nil, fn)
}

// RunSyncUntil 与 RunSync 相同，但 stop 关闭后不再等待任务结束，返回 errPluginStopped。
func (w *Worker) RunSyncUntil(stop <-chan struct{}, fn TaskExecutor) (result any, err error) {
	response := make(chan TaskResult, 1)
	err = w.Run(fn, func(rt *goja.Runtime, result any, err error) {
		response <- TaskResult{result, err}
	})

	if err != nil {
		close(response)
		return
	}

	select {
	case r := <-response:
		return r.value, r.err
	case <-stop:
		return nil, errPluginStopped
	}
}
