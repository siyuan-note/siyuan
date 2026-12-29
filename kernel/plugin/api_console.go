// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"fmt"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/dop251/goja"
	"github.com/samber/lo"
	"github.com/siyuan-note/siyuan/kernel/plugin/gojaext"
	"golang.org/x/text/width"
)

const (
	consoleMaxIndent     = 20  // console.group 的最大缩进层数，忘记调用 groupEnd 时日志仍然可读
	consoleTableMaxWidth = 100 // console.table 单元格的最大字符数
)

// pluginConsole 是脚本中 console 对象的状态，只能在事件循环上使用。
type pluginConsole struct {
	plugin *KernelPlugin
	rt     *goja.Runtime

	groups int
	counts map[string]int
	timers map[string]time.Time
}

// newConsole 创建 console 对象，全局变量与 require 返回同一个对象。格式与 Node.js 相同，log、info 与 debug 都写为 info 级别。
func newConsole(p *KernelPlugin, rt *goja.Runtime) *goja.Object {
	c := &pluginConsole{plugin: p, rt: rt, counts: map[string]int{}, timers: map[string]time.Time{}}
	object := rt.NewObject()
	set := func(name string, method func(args []goja.Value)) {
		lo.Must0(object.Set(name, func(call goja.FunctionCall) goja.Value {
			method(call.Arguments)
			return goja.Undefined()
		}))
	}
	printer := func(level logLevel) func(args []goja.Value) {
		return func(args []goja.Value) { c.print(level, c.format(args)) }
	}

	set("log", printer(logInfo))
	set("info", printer(logInfo))
	set("debug", printer(logInfo))
	set("warn", printer(logWarn))
	set("error", printer(logError))
	set("assert", c.assert)
	set("trace", c.trace)
	set("dir", c.dir)
	set("table", c.table)
	set("count", c.count)
	set("countReset", c.countReset)
	set("time", c.time)
	set("timeLog", func(args []goja.Value) { c.elapsed("timeLog", args) })
	set("timeEnd", func(args []goja.Value) { c.elapsed("timeEnd", args) })
	set("group", c.group)
	set("groupCollapsed", c.group)
	set("groupEnd", func([]goja.Value) { c.groups = max(c.groups-1, 0) })
	return object
}

func (c *pluginConsole) format(args []goja.Value) string {
	return c.plugin.formatter.formatArguments(args, consoleFormat)
}

func (c *pluginConsole) print(level logLevel, text string) {
	if c.groups > 0 {
		indent := strings.Repeat("  ", min(c.groups, consoleMaxIndent))
		text = indent + strings.ReplaceAll(text, "\n", "\n"+indent)
	}
	c.plugin.log(level, text)
}

func (c *pluginConsole) assert(args []goja.Value) {
	if len(args) > 0 && args[0].ToBoolean() {
		return
	}
	message := "Assertion failed"
	if len(args) > 1 {
		separator := " "
		if goja.IsString(args[1]) {
			separator = ": "
		}
		message += separator + c.format(args[1:])
	}
	c.print(logWarn, message)
}

func (c *pluginConsole) trace(args []goja.Value) {
	message := "Trace"
	if len(args) > 0 {
		message += ": " + c.format(args)
	}
	frames := c.rt.CaptureCallStack(logMaxStackFrames+1, nil)
	c.print(logError, message+c.plugin.formatter.formatStack(frames[1:])) // 第一个位置是 console.trace 自身
}

func (c *pluginConsole) dir(args []goja.Value) {
	if len(args) == 0 {
		args = []goja.Value{goja.Undefined()}
	}
	format := consoleFormat
	if len(args) > 1 {
		c.plugin.formatter.try(func() {
			options, ok := args[1].(*goja.Object)
			if !ok {
				return
			}
			if depth := options.Get("depth"); goja.IsNull(depth) || goja.IsInfinity(depth) {
				format.depth = logPlainDataDepth
			} else if goja.IsNumber(depth) {
				format.depth = int(min(depth.ToInteger(), logPlainDataDepth))
			}
		})
	}
	c.print(logInfo, c.plugin.formatter.formatArguments([]goja.Value{c.rt.ToValue("%O"), args[0]}, format)) // 字符串也加引号
}

func (c *pluginConsole) label(args []goja.Value) (label string) {
	if len(args) == 0 || goja.IsUndefined(args[0]) {
		return "default"
	}
	if !c.plugin.formatter.try(func() { label = args[0].String() }) {
		label = c.plugin.formatter.formatValue(args[0], consoleFormat)
	}
	return strings.Clone(limitLogText(label)) // 作为 map 的键保留，不引用它所截取的长文本
}

func (c *pluginConsole) count(args []goja.Value) {
	label := c.label(args)
	c.counts[label]++
	c.print(logInfo, fmt.Sprintf("%s: %d", label, c.counts[label]))
}

func (c *pluginConsole) countReset(args []goja.Value) {
	label := c.label(args)
	if _, ok := c.counts[label]; !ok {
		c.print(logWarn, fmt.Sprintf("Count for '%s' does not exist", label))
	}
	delete(c.counts, label)
}

func (c *pluginConsole) time(args []goja.Value) {
	label := c.label(args)
	if _, ok := c.timers[label]; ok {
		c.print(logWarn, fmt.Sprintf("Label '%s' already exists for console.time()", label))
		return
	}
	c.timers[label] = time.Now()
}

func (c *pluginConsole) elapsed(method string, args []goja.Value) {
	label := c.label(args)
	start, ok := c.timers[label]
	if !ok {
		c.print(logWarn, fmt.Sprintf("No such label '%s' for console.%s()", label, method))
		return
	}

	text := fmt.Sprintf("%.3fms", float64(time.Since(start).Microseconds())/1000)
	if elapsed := time.Since(start); elapsed >= time.Second {
		text = fmt.Sprintf("%.3fs", elapsed.Seconds())
	}
	if method == "timeEnd" {
		delete(c.timers, label)
	} else if len(args) > 1 {
		text += " " + c.format(args[1:])
	}
	c.print(logInfo, label+": "+text)
}

func (c *pluginConsole) group(args []goja.Value) {
	if len(args) > 0 {
		c.print(logInfo, c.format(args))
	}
	c.groups++
}

// table 以对齐的表格显示数组或对象，每个元素一行，它的每个属性一列；其他值与 console.log 相同。
func (c *pluginConsole) table(args []goja.Value) {
	text, ok := "", false
	if len(args) > 0 {
		var columns []string
		if len(args) > 1 && gojaext.IsArray(c.rt, args[1]) {
			c.plugin.formatter.try(func() {
				names := args[1].ToObject(c.rt)
				for i := range min(names.Get("length").ToInteger(), logMaxItems) {
					columns = append(columns, names.Get(strconv.FormatInt(i, 10)).String())
				}
			})
		}
		text, ok = c.plugin.formatter.formatTable(args[0], columns)
	}
	if !ok {
		text = c.format(args)
	}
	c.print(logInfo, text)
}

// formatTable 返回数组或普通对象的表格，columns 为空时显示各行的所有属性。
func (f *valueFormatter) formatTable(value goja.Value, columns []string) (text string, ok bool) {
	object, isObject := value.(*goja.Object)
	if !isObject {
		return
	}
	const indexColumn, valueColumn = "(index)", "Values"
	format := formatOptions{stackFrames: 1}
	s := &valueFormatting{valueFormatter: f, formatOptions: format, remaining: logTextMaxSize}
	limit := func(text string) string {
		text = strings.ReplaceAll(text, "\n", " ")
		if utf8.RuneCountInString(text) > consoleTableMaxWidth {
			text = string([]rune(text)[:consoleTableMaxWidth]) + "..."
		}
		return text
	}
	cell := func(property ownProperty) string {
		depth := 0
		if _, callable := goja.AssertFunction(property.value); callable {
			depth-- // 函数有属性时也显示名称，不缩写为 [Function]
		}
		return limit(s.property(property, depth))
	}

	var rows []map[string]string
	header := slices.Clone(columns)
	omitted, hasValues := 0, false
	completed := f.try(func() {
		if isProxy(object) || object.ClassName() != "Array" && s.constructorName(object) != "Object" {
			return
		}
		ok = true
		var keys []string
		if length := s.arrayLength(object); object.ClassName() == "Array" && length > logMaxItems {
			for i := range logMaxItems {
				keys = append(keys, strconv.Itoa(i)) // 不为很长的数组列出全部下标
			}
			omitted = length - logMaxItems
		} else {
			keys = object.Keys()
			omitted = max(len(keys)-logMaxItems, 0)
			keys = keys[:len(keys)-omitted]
		}
		for i, key := range keys {
			if s.remaining <= 0 {
				omitted += len(keys) - i
				break
			}
			element, _ := s.own(object, key)
			row := map[string]string{indexColumn: limit(key)}
			rows = append(rows, row)
			record, isRecord := element.value.(*goja.Object)
			if _, callable := goja.AssertFunction(element.value); !isRecord || callable || isProxy(record) || element.accessor != "" {
				row[valueColumn], hasValues = cell(element), true
				continue
			}
			fields := columns
			if len(fields) == 0 {
				if fields = record.Keys(); len(fields) > logMaxItems {
					fields = fields[:logMaxItems]
				}
			}
			for _, field := range fields {
				property, found := s.own(record, field)
				if !found {
					continue
				}
				if !slices.Contains(header, field) {
					if len(header) == logMaxItems {
						continue
					}
					header = append(header, field)
				}
				row[" "+field] = cell(property) // 加空格以区别于上面两列
			}
		}
	})
	if !ok || !completed {
		return "", false
	}

	ids := []string{indexColumn}
	for _, field := range header {
		ids = append(ids, " "+field)
	}
	if hasValues {
		ids = append(ids, valueColumn)
	}
	widths := make([]int, len(ids))
	line := func(cells func(i int, id string) string) string {
		builder := strings.Builder{}
		for i, id := range ids {
			text := cells(i, id)
			builder.WriteString("│ " + text + strings.Repeat(" ", widths[i]-textWidth(text)+1))
		}
		return builder.String() + "│"
	}
	border := func(left, middle, right string) string {
		parts := make([]string, len(widths))
		for i, columnWidth := range widths {
			parts[i] = strings.Repeat("─", columnWidth+2)
		}
		return left + strings.Join(parts, middle) + right
	}
	title := func(_ int, id string) string { return limit(strings.TrimPrefix(id, " ")) }
	for i, id := range ids {
		widths[i] = textWidth(title(i, id))
		for _, row := range rows {
			widths[i] = max(widths[i], textWidth(row[id]))
		}
	}

	lines := []string{border("┌", "┬", "┐"), line(title), border("├", "┼", "┤")}
	for _, row := range rows {
		lines = append(lines, line(func(_ int, id string) string { return row[id] }))
	}
	lines = append(lines, border("└", "┴", "┘"))
	if omitted > 0 {
		lines = append(lines, "..."+moreItems(omitted, "item"))
	}
	return limitLogText(strings.Join(lines, "\n")), true
}

// textWidth 返回文本以等宽字体显示的宽度，中文等全角字符占两列。
func textWidth(text string) (columns int) {
	for _, char := range text {
		columns++
		if kind := width.LookupRune(char).Kind(); kind == width.EastAsianWide || kind == width.EastAsianFullwidth {
			columns++
		}
	}
	return
}
