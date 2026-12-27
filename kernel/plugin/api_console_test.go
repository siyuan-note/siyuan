// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"regexp"
	"runtime"
	"slices"
	"strings"
	"testing"
	"unsafe"
	"weak"

	"github.com/dop251/goja"
)

func TestConsoleMethods(t *testing.T) {
	readLog := setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, ``)
	written := 0
	rows := func(script string) []string {
		t.Helper()
		if got := evalRuntimeTest(t, p, script+"; 0"); got != "0" {
			t.Fatalf("%s = %s", script, got)
		}
		p.flushLogs()
		log := readLog()
		rows := pluginLogRows(t, log[written:])
		written = len(log)
		return rows
	}
	rows(``)

	duration := regexp.MustCompile(`\d+\.\d{3}ms`)
	position := regexp.MustCompile(`<eval>:\d+:\d+\(\d+\)`)
	for _, test := range []struct {
		script string
		want   []string
	}{
		{`console.log()`, []string{"I "}},
		{`console.assert(true, "no"); console.assert(1)`, nil},
		{`console.assert(false); console.assert(0, "msg %s", "x"); console.assert(null, {a: 1}); console.assert()`,
			[]string{"W Assertion failed", "W Assertion failed: msg x", "W Assertion failed { a: 1 }", "W Assertion failed"}},
		{`(function outer() { console.trace("tr", 1); })()`, []string{"E Trace: tr 1", "E     at outer (<>)", "E     at <>"}},
		{`console.trace()`, []string{"E Trace", "E     at <>"}},
		{`console.dir("s"); console.dir({a: {b: 1}}, {depth: 0}); console.dir({a: {b: {c: {d: {}}}}}, {depth: null})`,
			[]string{"I 's'", "I { a: [Object] }", "I { a: { b: { c: { d: {} } } } }"}},
		{`console.count(); console.count(); console.count("x"); console.countReset(); console.count(); console.countReset("nope")`,
			[]string{"I default: 1", "I default: 2", "I x: 1", "I default: 1", "W Count for 'nope' does not exist"}},
		{`console.time(); console.time(); console.timeLog("default", {a: 1}); console.timeEnd(); console.timeEnd(); console.timeLog("t")`,
			[]string{"W Label 'default' already exists for console.time()", "I default: <ms> { a: 1 }", "I default: <ms>",
				"W No such label 'default' for console.timeEnd()", "W No such label 't' for console.timeLog()"}},
		{`console.group("G", 1); console.warn("a\nb"); console.groupCollapsed(); siyuan.logger.info("same"); console.log({x: 1});
			console.groupEnd(); console.log("c"); console.groupEnd(); console.groupEnd(); console.log("d")`,
			[]string{"I G 1", "W   a", "W   b", "I same", "I     { x: 1 }", "I   c", "I d"}},
		{`console.table([{a: 1, b: "x"}, {a: 22, c: {d: 1}}, 5])`, []string{
			"I ┌─────────┬────┬─────┬──────────┬────────┐",
			"I │ (index) │ a  │ b   │ c        │ Values │",
			"I ├─────────┼────┼─────┼──────────┼────────┤",
			"I │ 0       │ 1  │ 'x' │          │        │",
			"I │ 1       │ 22 │     │ [Object] │        │",
			"I │ 2       │    │     │          │ 5      │",
			"I └─────────┴────┴─────┴──────────┴────────┘"}},
		{`console.table({r1: {a: "中文", b: 1}, r2: {a: "ab", b: 2}}, ["a"])`, []string{
			"I ┌─────────┬────────┐",
			"I │ (index) │ a      │",
			"I ├─────────┼────────┤",
			"I │ r1      │ '中文' │",
			"I │ r2      │ 'ab'   │",
			"I └─────────┴────────┘"}},
		{`console.table([Object.assign(function f() {}, {x: 1}), {a: class A { static f = Object.assign(() => {}, {y: 1}); }}])`, []string{
			"I ┌─────────┬─────────────────────────────┬────────────────────────┐",
			"I │ (index) │ a                           │ Values                 │",
			"I ├─────────┼─────────────────────────────┼────────────────────────┤",
			"I │ 0       │                             │ [Function: f] { x: 1 } │",
			"I │ 1       │ [class A] { f: [Function] } │                        │",
			"I └─────────┴─────────────────────────────┴────────────────────────┘"}},
		{`console.table("text"); console.table(null); console.table()`, []string{"I text", "I null", "I "}},
	} {
		got := rows(test.script)
		for i := range got {
			got[i] = position.ReplaceAllString(duration.ReplaceAllString(got[i], "<ms>"), "<>")
		}
		if !slices.Equal(got, test.want) {
			t.Errorf("%s\n got %q\nwant %q", test.script, got, test.want)
		}
	}

	// 很大的表格与忘记结束的分组也有长度限制。
	if got := rows(`console.table(Array.from({length: 1000}, (_, i) => ({i, text: "x".repeat(500)})), Array.from({length: 1000}, (_, i) => i % 2 ? "text" : "i"))`); len(got) > 110 || len(strings.Join(got, "")) > 2*logTextMaxSize {
		t.Errorf("%d rows were written for a large table", len(got))
	}
	if got := rows(`for (let i = 0; i < 1000; i++) { console.group(); } console.log("deep")`); len(got) != 1 || len(got[0]) > 100 {
		t.Errorf("rows in deep groups = %q", got)
	}
}

// console.count 与 console.time 一直保留标签，但不保留标签所截取的长文本。
func TestConsoleLabelsReleaseText(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, ``)
	var released weak.Pointer[byte]
	_, err := p.worker.RunSync(func(rt *goja.Runtime) (any, error) {
		text := strings.Repeat("x", 1<<20)
		released = weak.Make(unsafe.StringData(text))
		return nil, rt.Set("text", text)
	})
	if err != nil {
		t.Fatal(err)
	}
	// 引擎保留最后一个读取过属性的字符串，因此最后读取 "".length。
	evalRuntimeTest(t, p, `console.count(text.slice(0, 5)); console.time(text.slice(0, 6)); text = null; "".length`)
	waitRuntimeTest(t, "the text to be collected", func() bool { runtime.GC(); return released.Value() == nil })
}

func TestConsoleIsShared(t *testing.T) {
	readLog := setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, ``)
	for _, name := range []string{"console", "node:console"} {
		if got := evalRuntimeTest(t, p, `String(require("`+name+`") === console)`); got != "true" {
			t.Errorf("require(%q) is not the global console", name)
		}
		evalRuntimeTest(t, p, `require("`+name+`").warn("from `+name+`"); 0`)
	}
	p.flushLogs()
	for _, want := range []string{"[plugin:runtime-test] from console", "[plugin:runtime-test] from node:console"} {
		if !strings.Contains(readLog(), want) {
			t.Errorf("%q was not logged", want)
		}
	}
}
