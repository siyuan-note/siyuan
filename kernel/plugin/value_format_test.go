// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"net/http"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"weak"

	"github.com/dop251/goja"
)

// formatRuntimeTest 执行返回参数数组的脚本，返回 console 与 siyuan.logger 对这些参数的文本。
func formatRuntimeTest(t *testing.T, p *KernelPlugin, script string) (console, logger string) {
	t.Helper()
	_, err := p.worker.RunSync(func(rt *goja.Runtime) (any, error) {
		value, err := rt.RunString("(" + script + ")")
		if err != nil {
			return nil, err
		}
		var args []goja.Value
		for i := range value.ToObject(rt).Get("length").ToInteger() {
			args = append(args, value.ToObject(rt).Get(strconv.FormatInt(i, 10)))
		}
		console = p.formatter.formatArguments(args, consoleFormat)
		logger = p.formatter.formatArguments(args, loggerFormat)
		return nil, nil
	})
	if err != nil {
		t.Fatalf("%s: %v", script, err)
	}
	return
}

// 除注明的以外，console 的期望值与 Node.js 的输出一致；logger 为空时与 console 相同。
func TestLogValueFormat(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, `
		class Foo { constructor() { this.a = 1; } }
		class Bar extends Map {}
		function named() {}
		globalThis.make = { Foo, Bar, named };
	`)
	for _, test := range []struct{ script, console, logger string }{
		{`["text", 1, -0, 10n, true, null, undefined, Symbol("a")]`, `text 1 -0 10n true null undefined Symbol(a)`, ``},
		{`[{a: 1, b: "x", "c-d": [1, 2]}]`, `{ a: 1, b: 'x', 'c-d': [ 1, 2 ] }`, `{"a":1,"b":"x","c-d":[1,2]}`},
		{`[{a: {b: {c: {d: 1}}}}]`, `{ a: { b: { c: [Object] } } }`, `{"a":{"b":{"c":{"d":1}}}}`},
		{`[[[[[1]]]]]`, `[ [ [ [Array] ] ] ]`, `[[[[1]]]]`},
		{`[[undefined, null, , 3], new Array(5)]`, `[ undefined, null, <1 empty item>, 3 ] [ <5 empty items> ]`, ``},
		{`[{}, [], {u: undefined}]`, `{} [] { u: undefined }`, `{} [] { u: undefined }`},
		// goja 中 input 在 index 之前。
		{`[Object.assign([1, 2], {x: 1}), /b/.exec("abc")]`, `[ 1, 2, x: 1 ] [ 'b', input: 'abc', index: 1, groups: undefined ]`, ``},
		{`[{[Symbol("k")]: 1, $x: 3}]`, `{ '$x': 3, Symbol(k): 1 }`, ``},
		{`[["it's", "a\nb", "\u0001"]]`, `[ "it's", 'a\nb', '\x01' ]`, `["it's","a\nb","\u0001"]`},
		{`[new Map([["a", 1], [{k: 1}, "v"]]), new Set([1, "a"]), new Map(), new Set()]`,
			`Map(2) { 'a' => 1, { k: 1 } => 'v' } Set(2) { 1, 'a' } Map(0) {} Set(0) {}`, ``},
		{`[new Date(0), new Date(NaN), {at: new Date(0)}]`, `1970-01-01T00:00:00.000Z Invalid Date { at: 1970-01-01T00:00:00.000Z }`, ``},
		{`[/a\/b/gi]`, `/a\/b/gi`, ``},
		{`[new Uint8Array([1, 2]), new Float64Array(0)]`, `Uint8Array(2) [ 1, 2 ] Float64Array(0) []`, ``},
		{`[Buffer.from("hello"), Buffer.alloc(0)]`, `<Buffer 68 65 6c 6c 6f> <Buffer>`, ``},
		{`[Buffer.alloc(52)]`, `<Buffer ` + strings.Repeat("00 ", 50) + `... 2 more bytes>`, ``},
		{`[Promise.resolve(1), new Promise(() => {}), (() => { const p = Promise.reject(2); p.catch(() => {}); return p; })()]`,
			`Promise { 1 } Promise { <pending> } Promise { <rejected> 2 }`, ``},
		{`[make.named, () => {}, make.Foo, make.Bar, async () => {}, function* g() {}, Object.assign(function f() {}, {x: 1})]`,
			`[Function: named] [Function (anonymous)] [class Foo] [class Bar extends Map] [AsyncFunction (anonymous)] [GeneratorFunction: g] [Function: f] { x: 1 }`, ``},
		{`(f => [f, [[f]], [[[f]]]])(Object.assign(function f() {}, {x: 1}))`,
			`[Function: f] { x: 1 } [ [ [Function: f] { x: 1 } ] ] [ [ [ [Function] ] ] ]`,
			`[Function: f] { x: 1 } [ [ [Function: f] { x: 1 } ] ] [ [ [ [Function: f] { x: 1 } ] ] ]`},
		{`[[[[() => {}, class A {}, class B { static x = 1; }]]]]`,
			`[ [ [ [Function (anonymous)], [class A], [Function] ] ] ]`, `[ [ [ [Function (anonymous)], [class A], [class B] { x: 1 } ] ] ]`},
		{`[[["a", "b", "c", "d", "e", "f"].reduce((next, name) => Object.assign({[name]() {}}[name], {next}), null)]]`,
			`[ [Function: f] { next: [Function: e] { next: [Function] } } ]`,
			`[ [Function: f] { next: [Function: e] { next: [Function: d] { next: [Function: c] { next: [Function] } } } } ]`},
		{`(f => [new Map([[1, new Map([[f, new Set([f])]])]])])(Object.assign(async () => {}, {[Symbol("k")]: 1}))`,
			`Map(1) { 1 => Map(1) { [AsyncFunction (anonymous)] { Symbol(k): 1 } => Set(1) { [AsyncFunction] } } }`,
			`Map(1) { 1 => Map(1) { [AsyncFunction (anonymous)] { Symbol(k): 1 } => Set(1) { [AsyncFunction (anonymous)] { Symbol(k): 1 } } } }`},
		{`[new make.Foo(), new make.Bar([[1, 2]])]`, `Foo { a: 1 } Bar(1) [Map] { 1 => 2 }`, ``},
		{`[Object.assign(Object.create(null), {a: 1})]`, `[Object: null prototype] { a: 1 }`, `{"a":1}`},
		{`[(() => { const o = {n: 1}; o.self = o; return o; })()]`, `<ref *1> { n: 1, self: [Circular *1] }`, ``},
		{`[{get a() { throw 1; }, set a(v) {}, get b() { throw 1; }, set c(v) {}}]`, `{ a: [Getter/Setter], b: [Getter], c: [Setter] }`, ``},
		{`[new Proxy({a: 1}, {get() { throw 1; }, ownKeys() { throw 1; }}), new Proxy(function f() {}, {})]`, `Proxy({ a: 1 }) Proxy([Function: f])`, ``},
		{`[(() => { const r = Proxy.revocable({}, {}); r.revoke(); return r.proxy; })()]`, `<Revoked Proxy>`, ``},
		{`[new Number(3), new String("abc"), new Boolean(false)]`, `[Number: 3] [String: 'abc'] [Boolean: false]`, ``},
		{`[new URL("http://a/b")]`, `URL { 'http://a/b' }`, ``}, // 由 Go 实现的类没有可读取的属性，显示它的文本

		{`["%s|%s|%s|%s", "a", 1, null, {a: 1}]`, `a|1|null|{ a: 1 }`, ``},
		{`["%s", {toString() { return "custom"; }}]`, `custom`, ``},
		{`["%s", [1, [2]]]`, `[ 1, [Array] ]`, ``},
		{`["%d %d %d %d", "42", 1.5, {}, 5n]`, `42 1.5 NaN 5n`, ``},
		{`["%i %i %f %f", 42.9, "12px", "1.50x", Symbol("s")]`, `42 12 1.5 NaN`, ``},
		{`["%j %j", {a: [1]}, undefined]`, `{"a":[1]} undefined`, ``},
		{`["%j", (() => { const o = {}; o.o = o; return o; })()]`, `[Circular]`, ``},
		{`["%o %O", "q", {a: {b: {}}}]`, `'q' { a: { b: {} } }`, ``},
		{`["%cred%c plain", "color: red", ""]`, `red plain`, ``},
		{`["100%"]`, `100%`, ``}, {`["100%", 1]`, `100% 1`, ``}, {`["%%"]`, `%%`, ``}, {`["%%", 1]`, `% 1`, ``}, {`["%x", 1]`, `%x 1`, ``},
		{`["%s %s", "a"]`, `a %s`, ``}, {`["%s"]`, `%s`, ``}, {`["%s", "a", "b", 3]`, `a b 3`, ``}, {`[1, "%s", "x"]`, `1 %s x`, ``},
	} {
		console, logger := formatRuntimeTest(t, p, test.script)
		if console != test.console {
			t.Errorf("console: %s\n got %s\nwant %s", test.script, console, test.console)
		}
		if want := test.logger; logger != want && (want != "" || logger != test.console) {
			t.Errorf("logger: %s\n got %s\nwant %s", test.script, logger, want)
		}
	}
}

func TestLogErrorFormat(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, ``)
	const at = `\n    at \S+`
	for _, test := range []struct{ script, want string }{
		{`(() => { const e = new Error("outer", {cause: new TypeError("inner")}); e.code = "E1"; return [e]; })()`,
			"Error: outer\n    at <>\n    at <> {\n  code: 'E1',\n  [cause]: TypeError: inner\n      at <>\n      at <>\n}"},
		{`[new AggregateError([new Error("a1"), "a2"], "all")]`,
			"AggregateError: all\n    at <> {\n  [errors]: [\n    Error: a1\n        at <>,\n    'a2'\n  ]\n}"},
		{`(type => [{type}, {a: {type}}].map(details => Object.assign(new Error("e"), {stack: "Error: e", details})))(class A { static x = 1; })`,
			"Error: e { details: { type: [class A] { x: 1 } } } Error: e { details: { a: { type: [Function] } } }"},
		{`["failed:", new RangeError("r")]`, "failed: RangeError: r\n    at <>"},
		{`["%s", new Error("r")]`, "Error: r\n    at <>"},
		{`[(() => { const e = new Error("gone"); e.stack = undefined; return e; })()]`, "[Error: gone]"},
		{`[(() => { const e = new Error("loop"); e.stack = "Error: loop"; e.cause = e; return e; })()]`, "<ref *1> Error: loop { cause: [Circular *1] }"},
	} {
		got, _ := formatRuntimeTest(t, p, test.script)
		lines := strings.Split(got, "\n")
		for i, line := range lines {
			if before, position, ok := strings.Cut(line, "at <eval>:"); ok {
				lines[i] = before + "at <>" + strings.TrimLeft(position, "0123456789:()")
			}
		}
		if got = strings.Join(lines, "\n"); got != test.want {
			t.Errorf("%s\n got %s\nwant %s", test.script, got, test.want)
		}
	}
}

func TestLoggingNeverThrows(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, `globalThis.bad = () => { throw new Error("nested"); };`)
	for _, test := range []struct{ value, want string }{
		{`{toString: bad, valueOf: bad, toJSON: bad}`, "toString: [Function"},
		{`{get a() { return bad(); }}`, "[Getter]"},
		{`new Proxy({}, {get: bad, ownKeys: bad, getPrototypeOf: bad, getOwnPropertyDescriptor: bad})`, "Proxy({})"},
		{`new (class extends Error { get message() { bad(); } })()`, "Error"},
		{`Object.create({get constructor() { return bad(); }, get [Symbol.toStringTag]() { return bad(); }})`, "{}"},
		{`Object.defineProperty(new Error("m"), "stack", {get: bad})`, "Error: m"},
		{`Object.assign(Object.create(null), {n: null})`, "null prototype"},
	} {
		for _, format := range []string{`""`, `"%s"`, `"%d"`, `"%i"`, `"%f"`, `"%j"`, `"%o"`, `"%O"`} {
			args := format + ", " + test.value + `, "last"`
			evalRuntimeTest(t, p, `console.log(`+args+`); console.table(`+test.value+`); console.dir(`+test.value+`);
				console.count(`+test.value+`); siyuan.logger.info(`+args+`); 0`)
			if format == `""` || format == `"%O"` {
				if got, _ := formatRuntimeTest(t, p, "["+args+"]"); !strings.Contains(got, test.want) || !strings.HasSuffix(got, " last") {
					t.Errorf("[%s] = %s, want it to contain %q", args, got, test.want)
				}
			}
		}
	}
}

func TestLogTextIsBounded(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, ``)
	const limit = logTextMaxSize + 100
	for _, test := range []struct{ script, want string }{
		{`["x".repeat(1e6)]`, "(truncated)"},
		{`["中".repeat(1e5)]`, "(truncated)"},
		{`["%s", "x".repeat(1e6)]`, "(truncated)"},
		{`[{text: "x".repeat(20000)}, 1]`, "xxx'... 10000 more characters\n} 1"},
		{`[Array.from({length: 120}, () => 1)]`, "... 20 more items"},
		{`[new Array(4e9).fill(0, 0, 200)]`, "more items"},
		{`[new Uint8Array(1e6)]`, "... 999900 more items"},
		{`[new Map(Array.from({length: 150}, (_, i) => [i, i]))]`, "... 50 more items"},
		{`[Object.fromEntries(Array.from({length: 5000}, (_, i) => ["key" + i, i]))]`, "... 4900 more items"},
		{`[Array.from({length: 100}, () => Array.from({length: 100}, () => "x".repeat(1000)))]`, "(truncated)"},
		{`[Object.assign(new Error("m".repeat(1e6)), {input: "x".repeat(1e6)})]`, "more characters"},
		{`Array.from({length: 1000}, () => "x".repeat(1000))`, "..."},
	} {
		console, logger := formatRuntimeTest(t, p, test.script)
		if !strings.Contains(console, test.want) {
			t.Errorf("%s does not contain %q: %.200s", test.script, test.want, console)
		}
		if len(console) > limit || len(logger) > limit {
			t.Errorf("%s: %d and %d bytes", test.script, len(console), len(logger))
		}
	}
}

// 记录过日志的对象不再使用后仍可以释放：其中由 Go 实现的方法引用着文件的内容、响应体或连接。
func TestLoggedObjectsAreReleased(t *testing.T) {
	setRuntimeTestWorkspace(t)
	var released atomic.Int64
	startClientFetchTest(t, func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		w.(http.Flusher).Flush()
		<-r.Context().Done() // 响应体一直没有结束，只有客户端放弃连接才会返回
		released.Add(1)
	})
	p := startRuntimeTestPlugin(t, ``)
	statements := []string{
		`console.log(object)`, `siyuan.logger.info(object)`, `console.log("%s %o", object, object)`, `console.table(object)`, `console.log(object.text)`,
		`console.error(Object.assign(new Error("failed"), {object}))`, `globalThis.read = object.text; console.log(object); globalThis.read = null`,
	}
	var contents []weak.Pointer[[1 << 16]byte]
	for _, statement := range statements {
		evalRuntimeTestAsync(t, p, `(async () => { const object = await siyuan.client.fetch("/", {}); `+statement+` })()`)
		_, err := p.worker.RunSync(func(rt *goja.Runtime) (any, error) {
			content := new([1 << 16]byte)
			contents = append(contents, weak.Make(content))
			object, err := NewDataObject(p, rt, content[:], "")
			if err != nil {
				return nil, err
			}
			return nil, rt.Set("object", object)
		})
		if err != nil {
			t.Fatal(err)
		}
		evalRuntimeTest(t, p, statement+`; object = null; 0`)
	}
	waitRuntimeTest(t, "the logged objects to be collected", func() bool {
		runtime.GC()
		return released.Load() == int64(len(statements)) &&
			!slices.ContainsFunc(contents, func(content weak.Pointer[[1 << 16]byte]) bool { return content.Value() != nil })
	})
}
