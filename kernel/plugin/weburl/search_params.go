// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package weburl

import (
	"slices"
	"strings"
	"unicode/utf16"

	"github.com/dop251/goja"
	"github.com/dop251/goja_nodejs/errors"
	"github.com/samber/lo"
	"github.com/siyuan-note/siyuan/kernel/plugin/gojaext"
)

// searchParams 是 URLSearchParams 实例的宿主状态，pairs 的各项为参数的名称与值。
type searchParams struct {
	pairs   [][2]string
	changed bool // 自所属 URL 上次同步后是否修改过
}

// parsePairs 按 application/x-www-form-urlencoded 解析查询字符串。
func parsePairs(query string) (pairs [][2]string) {
	for part := range strings.SplitSeq(query, "&") {
		if part == "" {
			continue
		}
		name, value, _ := strings.Cut(strings.ReplaceAll(part, "+", " "), "=")
		pairs = append(pairs, [2]string{percentDecode(name), percentDecode(value)})
	}
	return
}

// String 按 application/x-www-form-urlencoded 序列化全部参数。
func (p *searchParams) String() string {
	encode := func(s string) string {
		return strings.ReplaceAll(percentEncode(s, formSet), " ", "+")
	}
	var query strings.Builder
	for i, pair := range p.pairs {
		if i > 0 {
			query.WriteByte('&')
		}
		query.WriteString(encode(pair[0]))
		query.WriteByte('=')
		query.WriteString(encode(pair[1]))
	}
	return query.String()
}

// IsSearchParams 判断 value 是否为 URLSearchParams 实例。
func IsSearchParams(value goja.Value) bool {
	if object, ok := value.(*goja.Object); ok {
		if state := object.GetSymbol(stateSymbol); state != nil {
			_, ok = state.Export().(*searchParams)
			return ok
		}
	}
	return false
}

func (b *bindings) newParamsObject(params *searchParams) *goja.Object {
	object := b.rt.CreateObject(b.paramsPrototype)
	b.setState(object, params)
	return object
}

func (b *bindings) newParamsConstructor() *goja.Object {
	b.iteratorPrototype = b.newIteratorPrototype()
	b.paramsPrototype = b.newParamsPrototype()
	return b.newConstructor("URLSearchParams", b.paramsPrototype, func(instance *goja.Object, args []goja.Value) {
		params := &searchParams{}
		if len(args) > 0 && !goja.IsUndefined(args[0]) {
			if object, ok := args[0].(*goja.Object); ok {
				params.pairs = b.pairsOf(object)
			} else {
				params.pairs = parsePairs(strings.TrimPrefix(b.stringOf(args[0]), "?"))
			}
		}
		b.setState(instance, params)
	})
}

// pairsOf 从可迭代的 [名称, 值] 序列或普通对象读取参数。
func (b *bindings) pairsOf(init *goja.Object) (pairs [][2]string) {
	iterator := init.GetSymbol(goja.SymIterator)
	if iterator == nil || goja.IsUndefined(iterator) || goja.IsNull(iterator) {
		for _, name := range init.Keys() {
			pairs = append(pairs, [2]string{name, b.stringOf(init.Get(name))})
		}
		return
	}

	b.rt.ForOf(init, func(item goja.Value) bool {
		var pair []string
		if object, ok := item.(*goja.Object); ok && object.GetSymbol(goja.SymIterator) != nil {
			b.rt.ForOf(object, func(element goja.Value) bool {
				pair = append(pair, b.stringOf(element))
				return len(pair) <= 2
			})
		}
		if len(pair) != 2 {
			panic(errors.NewTypeError(b.rt, "ERR_INVALID_TUPLE", "Each query pair must be an iterable [name, value] tuple"))
		}
		pairs = append(pairs, [2]string(pair))
		return true
	})
	return
}

func (b *bindings) newParamsPrototype() *goja.Object {
	prototype := b.rt.NewObject()
	// method 定义方法，前 required 个参数必须提供，参数在调用 fn 之前转换为字符串。
	method := func(name string, required, count int, fn func(params *searchParams, args []string) goja.Value) {
		message := `The "name" argument must be specified`
		if required == 2 {
			message = `The "name" and "value" arguments must be specified`
		}
		lo.Must0(prototype.Set(name, func(call goja.FunctionCall) goja.Value {
			params := stateOf[searchParams](b, call.This, "URLSearchParams")
			b.requireArguments(call.Arguments, required, message)
			args := make([]string, 0, count)
			for i, arg := range call.Arguments[:min(len(call.Arguments), count)] {
				if i >= required && goja.IsUndefined(arg) {
					break // 可选的 value 为 undefined 时视为省略
				}
				args = append(args, b.stringOf(arg))
			}
			return fn(params, args)
		}))
	}
	matches := func(pair [2]string, args []string) bool {
		return pair[0] == args[0] && (len(args) < 2 || pair[1] == args[1])
	}

	method("append", 2, 2, func(params *searchParams, args []string) goja.Value {
		params.pairs = append(params.pairs, [2]string(args))
		params.changed = true
		return goja.Undefined()
	})
	method("delete", 1, 2, func(params *searchParams, args []string) goja.Value {
		params.pairs = slices.DeleteFunc(params.pairs, func(pair [2]string) bool { return matches(pair, args) })
		params.changed = true
		return goja.Undefined()
	})
	method("get", 1, 1, func(params *searchParams, args []string) goja.Value {
		for _, pair := range params.pairs {
			if pair[0] == args[0] {
				return b.rt.ToValue(pair[1])
			}
		}
		return goja.Null()
	})
	method("getAll", 1, 1, func(params *searchParams, args []string) goja.Value {
		values := []any{}
		for _, pair := range params.pairs {
			if pair[0] == args[0] {
				values = append(values, pair[1])
			}
		}
		return b.rt.NewArray(values...)
	})
	method("has", 1, 2, func(params *searchParams, args []string) goja.Value {
		return b.rt.ToValue(slices.ContainsFunc(params.pairs, func(pair [2]string) bool { return matches(pair, args) }))
	})
	method("set", 2, 2, func(params *searchParams, args []string) goja.Value {
		index := slices.IndexFunc(params.pairs, func(pair [2]string) bool { return pair[0] == args[0] })
		if index < 0 {
			params.pairs = append(params.pairs, [2]string(args))
		} else {
			params.pairs[index][1] = args[1]
			rest := slices.DeleteFunc(params.pairs[index+1:], func(pair [2]string) bool { return pair[0] == args[0] })
			params.pairs = params.pairs[:index+1+len(rest)]
		}
		params.changed = true
		return goja.Undefined()
	})
	method("sort", 0, 0, func(params *searchParams, _ []string) goja.Value {
		slices.SortStableFunc(params.pairs, func(x, y [2]string) int {
			return slices.Compare(utf16.Encode([]rune(x[0])), utf16.Encode([]rune(y[0])))
		})
		params.changed = true
		return goja.Undefined()
	})
	method("toString", 0, 0, func(params *searchParams, _ []string) goja.Value {
		return b.rt.ToValue(params.String())
	})

	lo.Must0(prototype.Set("forEach", func(call goja.FunctionCall) goja.Value {
		params := stateOf[searchParams](b, call.This, "URLSearchParams")
		callback, ok := gojaext.AssertCallback(b.rt, call.Argument(0))
		if !ok {
			panic(errors.NewNotCorrectTypeError(b.rt, "callback", "function"))
		}
		for i := 0; i < len(params.pairs); i++ { // 回调可能修改参数
			pair := params.pairs[i]
			if _, err := callback(call.Argument(1), b.rt.ToValue(pair[1]), b.rt.ToValue(pair[0]), call.This); err != nil {
				panic(err)
			}
		}
		return goja.Undefined()
	}))
	lo.Must0(prototype.DefineAccessorProperty("size", b.rt.ToValue(func(call goja.FunctionCall) goja.Value {
		return b.rt.ToValue(len(stateOf[searchParams](b, call.This, "URLSearchParams").pairs))
	}), nil, goja.FLAG_TRUE, goja.FLAG_TRUE))

	iterate := func(name string, item func(pair [2]string) any) {
		lo.Must0(prototype.Set(name, func(call goja.FunctionCall) goja.Value {
			iterator := b.rt.CreateObject(b.iteratorPrototype)
			b.setState(iterator, &paramsIterator{params: stateOf[searchParams](b, call.This, "URLSearchParams"), item: item})
			return iterator
		}))
	}
	iterate("entries", func(pair [2]string) any { return b.rt.NewArray(pair[0], pair[1]) })
	iterate("keys", func(pair [2]string) any { return pair[0] })
	iterate("values", func(pair [2]string) any { return pair[1] })
	lo.Must0(prototype.DefineDataPropertySymbol(goja.SymIterator, prototype.Get("entries"), goja.FLAG_TRUE, goja.FLAG_TRUE, goja.FLAG_FALSE))
	return prototype
}

// paramsIterator 是迭代器的宿主状态，每次都按下标读取当前的参数，因此能反映迭代期间的修改。
type paramsIterator struct {
	params *searchParams
	index  int
	item   func(pair [2]string) any
}

func (b *bindings) newIteratorPrototype() *goja.Object {
	array := b.rt.NewArray()
	values, _ := goja.AssertFunction(array.GetSymbol(goja.SymIterator))
	prototype := b.rt.CreateObject(lo.Must(values(array)).ToObject(b.rt).Prototype().Prototype()) // %IteratorPrototype%
	lo.Must0(prototype.Set("next", func(call goja.FunctionCall) goja.Value {
		iterator := stateOf[paramsIterator](b, call.This, "URLSearchParamsIterator")
		result := b.rt.NewObject()
		done := iterator.index >= len(iterator.params.pairs)
		value := any(goja.Undefined())
		if !done {
			value = iterator.item(iterator.params.pairs[iterator.index])
			iterator.index++
		}
		lo.Must0(result.Set("value", value))
		lo.Must0(result.Set("done", done))
		return result
	}))
	lo.Must0(prototype.DefineDataPropertySymbol(goja.SymToStringTag, b.rt.ToValue("URLSearchParams Iterator"), goja.FLAG_FALSE, goja.FLAG_TRUE, goja.FLAG_FALSE))
	return prototype
}
