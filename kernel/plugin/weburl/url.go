// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

// Package weburl 按 WHATWG URL 标准实现 URL 与 URLSearchParams。goja_nodejs 的 url 模块基于 net/url，相对引用、属性同步与编码规则都与
// 标准不同，因此只保留其中的 domainToASCII 与 domainToUnicode。
package weburl

import (
	"github.com/dop251/goja"
	"github.com/dop251/goja_nodejs/errors"
	"github.com/dop251/goja_nodejs/require"
	"github.com/dop251/goja_nodejs/url"
	"github.com/samber/lo"
)

// stateSymbol 是实例上保存宿主状态（*urlState、*searchParams 或 *paramsIterator）的隐藏属性。
var stateSymbol = goja.NewSymbol("state")

// urlState 是 URL 实例的宿主状态。
type urlState struct {
	*record

	params       *searchParams
	paramsObject *goja.Object // searchParams 返回的对象，首次读取时创建
}

// bindings 保存当前 runtime 中各接口的原型。
type bindings struct {
	rt *goja.Runtime

	urlPrototype      *goja.Object
	paramsPrototype   *goja.Object
	iteratorPrototype *goja.Object
}

// Enable 设置全局的 URL 与 URLSearchParams，并替换 url 模块的同名导出，node:url 是同一个模块。必须在执行插件脚本之前调用，失败时 panic。
func Enable(rt *goja.Runtime) {
	b := &bindings{rt: rt}
	exports := require.Require(rt, url.ModuleName).ToObject(rt)
	for name, constructor := range map[string]*goja.Object{
		"URL":             b.newURLConstructor(),
		"URLSearchParams": b.newParamsConstructor(),
	} {
		lo.Must0(exports.Set(name, constructor))
		lo.Must0(rt.Set(name, constructor))
	}
}

// newConstructor 创建接口的构造函数，init 在新实例上设置宿主状态。goja_nodejs 的构造函数可以省略 new，这里保持相同的行为。
func (b *bindings) newConstructor(name string, prototype *goja.Object, init func(instance *goja.Object, args []goja.Value)) *goja.Object {
	constructor := b.rt.ToValue(func(call goja.ConstructorCall) *goja.Object {
		instance := call.This
		if call.NewTarget == nil {
			instance = b.rt.CreateObject(prototype)
		}
		init(instance, call.Arguments)
		return instance
	}).(*goja.Object)
	lo.Must0(constructor.DefineDataProperty("name", b.rt.ToValue(name), goja.FLAG_FALSE, goja.FLAG_TRUE, goja.FLAG_FALSE))
	lo.Must0(constructor.DefineDataProperty("prototype", prototype, goja.FLAG_FALSE, goja.FLAG_FALSE, goja.FLAG_FALSE))
	lo.Must0(prototype.DefineDataProperty("constructor", constructor, goja.FLAG_TRUE, goja.FLAG_TRUE, goja.FLAG_FALSE))
	lo.Must0(prototype.DefineDataPropertySymbol(goja.SymToStringTag, b.rt.ToValue(name), goja.FLAG_FALSE, goja.FLAG_TRUE, goja.FLAG_FALSE))
	return constructor
}

func (b *bindings) setState(object *goja.Object, state any) {
	lo.Must0(object.DefineDataPropertySymbol(stateSymbol, b.rt.ToValue(state), goja.FLAG_FALSE, goja.FLAG_FALSE, goja.FLAG_FALSE))
}

// stateOf 取出 this 的宿主状态，this 不是该接口的实例时抛出 TypeError。
func stateOf[T any](b *bindings, this goja.Value, name string) *T {
	if object, ok := this.(*goja.Object); ok {
		if value := object.GetSymbol(stateSymbol); value != nil {
			if state, ok := value.Export().(*T); ok {
				return state
			}
		}
	}
	panic(errors.NewTypeError(b.rt, errors.ErrCodeInvalidThis, `Value of "this" must be of type %s`, name))
}

// stringOf 按 WebIDL 把值转换为 USVString，未配对的代理项替换为 U+FFFD。
func (b *bindings) stringOf(value goja.Value) string {
	text := value.ToString()
	if _, ok := text.(*goja.Symbol); ok {
		panic(b.rt.NewTypeError("Cannot convert a Symbol value to a string"))
	}
	return text.String()
}

func (b *bindings) requireArguments(args []goja.Value, count int, message string) {
	if len(args) < count {
		panic(errors.NewTypeError(b.rt, errors.ErrCodeMissingArgs, message))
	}
}

func (b *bindings) urlOf(this goja.Value) *urlState {
	state := stateOf[urlState](b, this, "URL")
	// searchParams 的修改在下次访问 URL 时才写回，避免每次修改都序列化全部参数。
	if state.params != nil && state.params.changed {
		state.params.changed = false
		state.setSearch(state.params.String())
	}
	return state
}

// parseArguments 解析 URL 构造函数、URL.parse 与 URL.canParse 的参数，无效时返回 nil。
func (b *bindings) parseArguments(args []goja.Value) *record {
	b.requireArguments(args, 1, `The "url" argument must be specified`)
	input := b.stringOf(args[0])
	if len(args) < 2 || goja.IsUndefined(args[1]) {
		return parse(input, nil)
	}
	base := parse(b.stringOf(args[1]), nil)
	if base == nil {
		return nil
	}
	return parse(input, base)
}

func (b *bindings) newInvalidURLError(args ...goja.Value) *goja.Object {
	err := errors.NewTypeError(b.rt, "ERR_INVALID_URL", url.InvalidURL)
	lo.Must0(err.Set("input", args[0].String()))
	if len(args) > 1 && !goja.IsUndefined(args[1]) {
		lo.Must0(err.Set("base", args[1].String()))
	}
	return err
}

func (b *bindings) newURLConstructor() *goja.Object {
	b.urlPrototype = b.newURLPrototype()
	constructor := b.newConstructor("URL", b.urlPrototype, func(instance *goja.Object, args []goja.Value) {
		parsed := b.parseArguments(args)
		if parsed == nil {
			panic(b.newInvalidURLError(args...))
		}
		b.setState(instance, &urlState{record: parsed})
	})
	lo.Must0(constructor.Set("canParse", func(call goja.FunctionCall) goja.Value {
		return b.rt.ToValue(b.parseArguments(call.Arguments) != nil)
	}))
	lo.Must0(constructor.Set("parse", func(call goja.FunctionCall) goja.Value {
		parsed := b.parseArguments(call.Arguments)
		if parsed == nil {
			return goja.Null()
		}
		instance := b.rt.CreateObject(b.urlPrototype)
		b.setState(instance, &urlState{record: parsed})
		return instance
	}))
	return constructor
}

func (b *bindings) newURLPrototype() *goja.Object {
	prototype := b.rt.NewObject()
	accessor := func(name string, get func(*urlState) string, set func(*record, string)) {
		getter := b.rt.ToValue(func(call goja.FunctionCall) goja.Value {
			return b.rt.ToValue(get(b.urlOf(call.This)))
		})
		var setter goja.Value
		if set != nil {
			setter = b.rt.ToValue(func(call goja.FunctionCall) goja.Value {
				state := b.urlOf(call.This)
				set(state.record, b.stringOf(call.Argument(0)))
				return goja.Undefined()
			})
		}
		lo.Must0(prototype.DefineAccessorProperty(name, getter, setter, goja.FLAG_TRUE, goja.FLAG_TRUE))
	}
	// prefixed 返回带前缀的查询或片段，内容为空时返回空字符串。
	prefixed := func(prefix, text string) string {
		if text == "" {
			return ""
		}
		return prefix + text
	}

	accessor("origin", func(u *urlState) string { return u.origin() }, nil)
	accessor("protocol", func(u *urlState) string { return u.scheme + ":" }, (*record).setProtocol)
	accessor("username", func(u *urlState) string { return u.username }, (*record).setUsername)
	accessor("password", func(u *urlState) string { return u.password }, (*record).setPassword)
	accessor("host", func(u *urlState) string { return u.hostAndPort() }, (*record).setHost)
	accessor("hostname", func(u *urlState) string { return u.host }, (*record).setHostname)
	accessor("port", func(u *urlState) string { return u.port }, (*record).setPort)
	accessor("pathname", func(u *urlState) string { return u.path }, (*record).setPathname)
	accessor("hash", func(u *urlState) string { return prefixed("#", u.fragment) }, (*record).setHash)

	// href 与 search 会替换全部查询参数。
	replaceQuery := func(name string, get func(*urlState) string, set func(*urlState, goja.Value)) {
		getter := b.rt.ToValue(func(call goja.FunctionCall) goja.Value {
			return b.rt.ToValue(get(b.urlOf(call.This)))
		})
		setter := b.rt.ToValue(func(call goja.FunctionCall) goja.Value {
			state := b.urlOf(call.This)
			set(state, call.Argument(0))
			if state.params != nil {
				state.params.pairs = parsePairs(state.query)
			}
			return goja.Undefined()
		})
		lo.Must0(prototype.DefineAccessorProperty(name, getter, setter, goja.FLAG_TRUE, goja.FLAG_TRUE))
	}
	replaceQuery("href", func(u *urlState) string { return u.href() }, func(u *urlState, value goja.Value) {
		parsed := parse(b.stringOf(value), nil)
		if parsed == nil {
			panic(b.newInvalidURLError(value))
		}
		u.record = parsed
	})
	replaceQuery("search", func(u *urlState) string { return prefixed("?", u.query) }, func(u *urlState, value goja.Value) {
		u.setSearch(b.stringOf(value))
	})

	lo.Must0(prototype.DefineAccessorProperty("searchParams", b.rt.ToValue(func(call goja.FunctionCall) goja.Value {
		state := b.urlOf(call.This)
		if state.paramsObject == nil {
			state.params = &searchParams{pairs: parsePairs(state.query)}
			state.paramsObject = b.newParamsObject(state.params)
		}
		return state.paramsObject
	}), nil, goja.FLAG_TRUE, goja.FLAG_TRUE))

	for _, name := range []string{"toString", "toJSON"} {
		lo.Must0(prototype.Set(name, func(call goja.FunctionCall) goja.Value {
			return b.rt.ToValue(b.urlOf(call.This).href())
		}))
	}
	return prototype
}
