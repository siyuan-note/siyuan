// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"bytes"
	"fmt"
	"strings"
	"sync"

	"github.com/siyuan-note/siyuan/kernel/plugin/gojaext"

	"github.com/dop251/goja"
	"github.com/samber/lo"
	"github.com/siyuan-note/logging"
)

// logQueueMaxSize 是一个插件等待写入的日志的最大字节数，超出时记录日志的脚本等待写入。
const logQueueMaxSize = 1 << 20

// logLevel 是日志级别：write 写入日志文件，format 以相同格式把一行写入 Logger。
type logLevel struct {
	write  func(format string, v ...any)
	format func(logger *logging.Logger, format string, v ...any)
}

var (
	logTrace = logLevel{logging.LogTracef, (*logging.Logger).Tracef}
	logDebug = logLevel{logging.LogDebugf, (*logging.Logger).Debugf}
	logInfo  = logLevel{logging.LogInfof, (*logging.Logger).Infof}
	logWarn  = logLevel{logging.LogWarnf, (*logging.Logger).Warnf}
	logError = logLevel{logging.LogErrorf, (*logging.Logger).Errorf}
)

type logEntry struct {
	level logLevel
	text  string
}

// size 是日志占用的队列长度，包括空日志也有的固定开销。
func (e *logEntry) size() int {
	return len(e.text) + 64
}

// logQueue 按调用顺序写入一个插件的日志。脚本不等待磁盘，除非积压过多；有日志时才运行写入用的 goroutine。
type logQueue struct {
	mu      sync.Mutex
	changed sync.Cond // 写入一批日志后通知，首次使用时设置 L
	entries []logEntry
	size    int // 尚未写入的日志的总大小，包括正在写入的
	running bool

	pushed, written int // 累计条数，flush 据此只等待调用之前的日志
}

// log 把一条日志加入队列，text 可以包含多行。
func (p *KernelPlugin) log(level logLevel, text string) {
	q := &p.logs
	entry := logEntry{level: level, text: text}

	q.mu.Lock()
	defer q.mu.Unlock()
	if q.changed.L == nil {
		q.changed.L = &q.mu
	}
	for q.size > 0 && q.size+entry.size() > logQueueMaxSize {
		q.changed.Wait()
	}
	q.entries = append(q.entries, entry)
	q.size += entry.size()
	q.pushed++
	if !q.running {
		q.running = true
		go q.write("[plugin:" + p.Name + "] ")
	}
}

// flushLogs 等待此前的日志写入。直接调用 logging 记录脚本错误之前需要先调用，使错误排在脚本已输出的日志之后。
func (p *KernelPlugin) flushLogs() {
	q := &p.logs
	q.mu.Lock()
	defer q.mu.Unlock()
	for target := q.pushed; q.written < target; {
		q.changed.Wait()
	}
}

// write 写入日志直到队列为空。
func (q *logQueue) write(prefix string) {
	q.mu.Lock()
	defer q.mu.Unlock()
	for len(q.entries) > 0 {
		entries := q.entries
		q.entries = nil

		q.mu.Unlock()
		writeLogEntries(prefix, entries)
		q.mu.Lock()

		for _, entry := range entries {
			q.size -= entry.size()
		}
		q.written += len(entries)
		q.changed.Broadcast()
	}
	q.running = false
}

// writeLogEntries 为每一行加上级别、时间与 prefix 后写入。logging 的每次调用都重新打开并锁定日志文件，在 Windows 上需要约 1 毫秒，
// 因此合并为一次调用：logging 只为首行添加级别与时间，其余各行先用同样格式的 Logger 添加。
func writeLogEntries(prefix string, entries []logEntry) {
	var write func(format string, v ...any)
	var first string
	var others bytes.Buffer
	logger := logging.NewLogger(&others)
	flush := func() {
		if write != nil {
			write("%s\n%s", first, others.String())
		}
		write = nil
		others.Reset()
	}
	// Logger 记录的源码位置是调用方的调用方，因此经过一层函数，使各行都显示本文件。
	appendRow := func(level logLevel, row string) { level.format(logger, "%s%s", prefix, row) }

	for _, entry := range entries {
		for _, row := range strings.Split(entry.text, "\n") {
			size := others.Len()
			if appendRow(entry.level, row); others.Len() == size {
				break // 没有启用该级别
			}
			if write == nil {
				write, first = entry.level.write, prefix+row
				others.Reset()
			} else if others.Len() > logQueueMaxSize {
				flush()
			}
		}
	}
	flush()
}

// injectLogger adds siyuan.logger to the goja context.
func injectLogger(p *KernelPlugin, rt *goja.Runtime, siyuan *goja.Object) (err error) {
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("injectLogger: %v", r)
		}
	}()

	logger := rt.NewObject()

	lo.Must0(logger.Set("trace", loggerWrapper(p, logTrace)))
	lo.Must0(logger.Set("debug", loggerWrapper(p, logDebug)))
	lo.Must0(logger.Set("info", loggerWrapper(p, logInfo)))
	lo.Must0(logger.Set("warn", loggerWrapper(p, logWarn)))
	lo.Must0(logger.Set("error", loggerWrapper(p, logError)))

	lo.Must0(gojaext.Freeze(rt, logger))

	lo.Must0(siyuan.Set("logger", logger))
	return
}

// loggerWrapper returns a JS-callable function that logs a message at the given level.
func loggerWrapper(p *KernelPlugin, level logLevel) func(goja.FunctionCall) goja.Value {
	return func(call goja.FunctionCall) goja.Value {
		p.log(level, p.formatter.formatArguments(call.Arguments, loggerFormat))
		return goja.Undefined()
	}
}
