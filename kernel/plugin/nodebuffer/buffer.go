// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

// Package nodebuffer 使 Buffer 与 buffer 模块的行为与 Node.js 一致。goja_nodejs 的实现缺少大部分编码与查找、比较等方法，也不接受数值作为
// 构造函数的参数，因此继承自 TypedArray 的 slice、map 与 filter 都会抛出错误。
package nodebuffer

import (
	"bytes"
	"math"
	"reflect"
	"slices"
	"strconv"

	"github.com/dop251/goja"
	"github.com/dop251/goja_nodejs/buffer"
	"github.com/dop251/goja_nodejs/errors"
	"github.com/dop251/goja_nodejs/require"
	"github.com/samber/lo"
	"github.com/siyuan-note/siyuan/kernel/plugin/formdata"
	"github.com/siyuan-note/siyuan/kernel/plugin/gojaext"
)

const (
	// maxLength 是 Buffer 的最大长度（1 GB）。Go 无法恢复内存不足的错误，过大的长度必须在分配之前拒绝，否则会使内核退出。
	maxLength = 1 << 30
	// maxStringLength 是 Node.js 的字符串长度上限，仅用于 buffer.constants。
	maxStringLength = 1<<29 - 24
	// maxSafeInteger 即 Number.MAX_SAFE_INTEGER。
	maxSafeInteger = 1<<53 - 1
)

var (
	bytesType       = reflect.TypeFor[[]byte]()
	arrayBufferType = reflect.TypeFor[goja.ArrayBuffer]()
)

// bindings 保存当前 runtime 中创建 Buffer 所需的内建对象。
type bindings struct {
	rt         *goja.Runtime
	host       *formdata.Host
	uint8Array goja.Constructor
	fastBuffer *goja.Object // 直接按 Uint8Array 的参数创建 Buffer 的构造函数，即 Buffer[Symbol.species]
}

// Enable 设置全局的 Buffer，并补全 buffer 模块，node:buffer 是同一个模块。原型沿用 goja_nodejs 创建的对象，由 Go 代码创建的 Buffer 因此
// 也具有这里的方法。必须在执行插件脚本之前、注册 Blob 与 File 之后调用，失败时 panic。
func Enable(rt *goja.Runtime, host *formdata.Host) {
	exports := require.Require(rt, buffer.ModuleName).ToObject(rt)
	original := exports.Get("Buffer").ToObject(rt)
	prototype := original.Get("prototype").ToObject(rt)
	uint8Array := rt.Get("Uint8Array").ToObject(rt)

	b := &bindings{rt: rt, host: host}
	b.uint8Array, _ = goja.AssertConstructor(uint8Array)
	b.fastBuffer = rt.ToValue(func(call goja.ConstructorCall) *goja.Object {
		return b.construct(call.Arguments...)
	}).(*goja.Object)
	lo.Must0(b.fastBuffer.Set("prototype", prototype))

	constructor := b.newConstructor(original, uint8Array)
	lo.Must0(constructor.Set("prototype", prototype))
	lo.Must0(prototype.DefineDataProperty("constructor", constructor, goja.FLAG_TRUE, goja.FLAG_TRUE, goja.FLAG_FALSE))
	b.defineNumberMethods(prototype)
	b.definePrototypeMethods(prototype)
	// Buffer 的 slice 与 subarray 相同，共享内存而不复制。
	lo.Must0(prototype.Set("slice", prototype.Get("subarray")))

	constants := rt.NewObject()
	lo.Must0(constants.Set("MAX_LENGTH", maxLength))
	lo.Must0(constants.Set("MAX_STRING_LENGTH", maxStringLength))
	for name, value := range map[string]any{
		"Buffer":           constructor,
		"Blob":             rt.Get("Blob"),
		"File":             rt.Get("File"),
		"atob":             b.atob,
		"btoa":             b.btoa,
		"constants":        constants,
		"kMaxLength":       maxLength,
		"kStringMaxLength": maxStringLength,
	} {
		lo.Must0(exports.Set(name, value))
	}
	lo.Must0(rt.Set("Buffer", constructor))
}

func (b *bindings) newConstructor(original, uint8Array *goja.Object) *goja.Object {
	constructor := b.rt.ToValue(func(call goja.ConstructorCall) *goja.Object {
		if size := call.Argument(0); goja.IsNumber(size) {
			if goja.IsString(call.Argument(1)) {
				panic(errors.NewArgumentNotStringTypeError(b.rt, "string"))
			}
			return b.wrap(make([]byte, b.sizeArgument(size)))
		}
		return b.from(call.Arguments)
	}).(*goja.Object)
	lo.Must0(constructor.DefineDataProperty("name", b.rt.ToValue("Buffer"), goja.FLAG_FALSE, goja.FLAG_TRUE, goja.FLAG_FALSE))
	lo.Must0(constructor.SetPrototype(uint8Array))
	for _, key := range original.Keys() {
		lo.Must0(constructor.Set(key, original.Get(key)))
	}
	// goja_nodejs 的 buffer.WrapBytes 等函数通过全局 Buffer 上的 Symbol 属性取得 Go 实现。
	getSymbols, _ := goja.AssertFunction(b.rt.Get("Object").ToObject(b.rt).Get("getOwnPropertySymbols"))
	symbols := lo.Must(getSymbols(goja.Undefined(), original)).ToObject(b.rt)
	for i := range symbols.Get("length").ToInteger() {
		symbol := symbols.Get(strconv.FormatInt(i, 10)).(*goja.Symbol)
		lo.Must0(constructor.DefineDataPropertySymbol(symbol, original.GetSymbol(symbol), goja.FLAG_FALSE, goja.FLAG_FALSE, goja.FLAG_FALSE))
	}
	lo.Must0(constructor.DefineAccessorPropertySymbol(goja.SymSpecies, b.rt.ToValue(func(goja.FunctionCall) goja.Value {
		return b.fastBuffer
	}), nil, goja.FLAG_TRUE, goja.FLAG_FALSE))

	allocUnsafe := b.rt.ToValue(func(call goja.FunctionCall) goja.Value {
		return b.wrap(make([]byte, b.sizeArgument(call.Argument(0))))
	})
	for name, method := range map[string]any{
		"from":            func(call goja.FunctionCall) goja.Value { return b.from(call.Arguments) },
		"alloc":           b.alloc,
		"allocUnsafe":     allocUnsafe,
		"allocUnsafeSlow": allocUnsafe,
		"concat":          b.concat,
		"byteLength":      b.byteLength,
		"compare":         b.compareBuffers,
		"isEncoding":      b.isEncoding,
		"isBuffer": func(call goja.FunctionCall) goja.Value {
			return b.rt.ToValue(b.rt.InstanceOf(call.Argument(0), constructor))
		},
	} {
		lo.Must0(constructor.Set(name, method))
	}
	return constructor
}

// construct 以 Uint8Array 构造函数的参数创建 Buffer。
func (b *bindings) construct(args ...goja.Value) *goja.Object {
	object, err := b.uint8Array(b.fastBuffer, args...)
	if err != nil {
		panic(err)
	}
	return object
}

// wrap 创建直接以 data 为内存的 Buffer。
func (b *bindings) wrap(data []byte) *goja.Object {
	return b.construct(b.rt.ToValue(b.rt.NewArrayBuffer(data)))
}

// bytesOf 返回 TypedArray、DataView 或 ArrayBuffer 与引擎共享内存的字节，其他值抛出 TypeError。
func (b *bindings) bytesOf(value goja.Value, name string) []byte {
	if !b.host.IsBufferSource(value) {
		panic(errors.NewTypeError(b.rt, errors.ErrCodeInvalidArgType, `The "%s" argument must be an instance of Buffer or Uint8Array.`, name))
	}
	return b.host.BufferSourceBytes(b.rt, value.(*goja.Object))
}

// uint8ArrayArgument 返回参数的字节，参数不是 Buffer 或 Uint8Array 时抛出 TypeError。
func (b *bindings) uint8ArrayArgument(value goja.Value, name string) []byte {
	if value.ExportType() != bytesType {
		value = goja.Undefined()
	}
	return b.bytesOf(value, name)
}

// integerArgument 返回指定范围内的整数参数，不是数值时抛出 TypeError，不是整数或超出范围时抛出 RangeError。highest 可以超出 32 位平台的 int，
// 此时返回值不超过 math.MaxInt，仍大于任何 Buffer 的长度。
func (b *bindings) integerArgument(value goja.Value, name string, lowest int, highest int64) int {
	if !goja.IsNumber(value) {
		panic(errors.NewArgumentNotNumberTypeError(b.rt, name))
	}
	number := value.ToFloat()
	if number != math.Trunc(number) || number < float64(lowest) || number > float64(highest) {
		panic(errors.NewRangeError(b.rt, errors.ErrCodeOutOfRange, `The value of "%s" is out of range. It must be an integer >= %d && <= %d. Received %v`,
			name, lowest, highest, number))
	}
	return int(min(number, math.MaxInt))
}

// sizeArgument 返回要分配的长度，小数部分被忽略。
func (b *bindings) sizeArgument(value goja.Value) int {
	if goja.IsNumber(value) {
		if number := value.ToFloat(); number >= 0 {
			value = b.rt.ToValue(math.Trunc(number))
		}
	}
	return b.integerArgument(value, "size", 0, maxLength)
}

// codecArgument 返回参数指定的编码，参数为 undefined 时使用 UTF-8，未知的编码抛出 TypeError。
func (b *bindings) codecArgument(value goja.Value) *codec {
	if goja.IsUndefined(value) {
		return utf8Codec
	}
	c, ok := codecByName(value.String())
	if !ok {
		panic(errors.NewTypeError(b.rt, "ERR_UNKNOWN_ENCODING", "Unknown encoding: %s", value.String()))
	}
	return c
}

// optionalCodecArgument 与 codecArgument 相同，但 null 与空字符串等假值也表示 UTF-8。
func (b *bindings) optionalCodecArgument(value goja.Value) *codec {
	if !value.ToBoolean() {
		return utf8Codec
	}
	return b.codecArgument(value)
}

// from 实现 Buffer.from。
func (b *bindings) from(args []goja.Value) *goja.Object {
	args = append(slices.Clone(args), goja.Undefined(), goja.Undefined(), goja.Undefined())
	value := args[0]
	fromString := func(text goja.String) *goja.Object {
		encoding := args[1]
		if !goja.IsString(encoding) {
			encoding = goja.Undefined()
		}
		return b.wrap(b.optionalCodecArgument(encoding).decode(text))
	}

	// 限制 valueOf 返回新对象的次数，避免无限循环。
	for range 1000 {
		if text, ok := value.(goja.String); ok {
			return fromString(text)
		}
		object, ok := value.(*goja.Object)
		if _, isFunction := goja.AssertFunction(value); !ok || isFunction {
			break
		}
		switch object.ExportType() {
		case arrayBufferType:
			return b.fromArrayBuffer(object, args[1], args[2])
		case bytesType:
			return b.wrap(bytes.Clone(b.exportBytes(object)))
		}

		if valueOf, ok := gojaext.AssertCallback(b.rt, object.Get("valueOf")); ok {
			primitive, err := valueOf(object)
			if err != nil {
				panic(err)
			}
			_, isObject := primitive.(*goja.Object)
			if (isObject || goja.IsString(primitive)) && !primitive.SameAs(object) {
				value = primitive
				continue
			}
		}
		if result := b.fromArrayLike(object); result != nil {
			return result
		}
		if toPrimitive, ok := gojaext.AssertCallback(b.rt, object.GetSymbol(goja.SymToPrimitive)); ok {
			primitive, err := toPrimitive(object, b.rt.ToValue("string"))
			if err != nil {
				panic(err)
			}
			if text, ok := primitive.(goja.String); ok {
				return fromString(text)
			}
		}
		break
	}

	received := value.String()
	if object, ok := value.(*goja.Object); ok {
		received = "an instance of " + object.ClassName()
	}
	panic(errors.NewTypeError(b.rt, errors.ErrCodeInvalidArgType, "The first argument must be of type string or an instance of Buffer, "+
		"ArrayBuffer, or Array or an Array-like Object. Received %s", received))
}

// exportBytes 返回导出类型为 []byte 的对象的字节，除 Uint8Array 外还包括 Go 代码传给脚本的字节切片。
func (b *bindings) exportBytes(object *goja.Object) []byte {
	if b.host.IsBufferSource(object) {
		return b.host.BufferSourceBytes(b.rt, object)
	}
	return object.Export().([]byte)
}

// fromArrayBuffer 创建与 ArrayBuffer 共享内存的 Buffer。
func (b *bindings) fromArrayBuffer(object *goja.Object, byteOffset, length goja.Value) *goja.Object {
	size := float64(len(object.Export().(goja.ArrayBuffer).Bytes()))
	offset := 0.0
	if !goja.IsUndefined(byteOffset) {
		if offset = math.Trunc(byteOffset.ToFloat()); math.IsNaN(offset) {
			offset = 0
		}
	}
	if offset < 0 || offset > size {
		panic(errors.NewRangeError(b.rt, "ERR_BUFFER_OUT_OF_BOUNDS", `"offset" is outside of buffer bounds`))
	}
	count := size - offset
	if !goja.IsUndefined(length) {
		if count = math.Trunc(length.ToFloat()); !(count > 0) {
			count = 0
		} else if count > size-offset {
			panic(errors.NewRangeError(b.rt, "ERR_BUFFER_OUT_OF_BOUNDS", `"length" is outside of buffer bounds`))
		}
	}
	return b.construct(object, b.rt.ToValue(int64(offset)), b.rt.ToValue(int64(count)))
}

// fromArrayLike 复制带有 length 的对象，或 Buffer.prototype.toJSON 返回的对象，其他对象返回 nil。
func (b *bindings) fromArrayLike(object *goja.Object) *goja.Object {
	length := object.Get("length")
	if !gojaext.IsValueNotUndefined(length) {
		if source := object.Get("buffer"); source != nil && source.ExportType() == arrayBufferType {
			return b.wrap(nil)
		}
		data := object.Get("data")
		if kind := object.Get("type"); kind == nil || kind.String() != "Buffer" || !gojaext.IsArray(b.rt, data) {
			return nil
		}
		object = data.(*goja.Object)
		length = object.Get("length")
	}
	if !goja.IsNumber(length) || !(length.ToFloat() > 0) {
		return b.wrap(nil)
	}
	// 按下标读取比 Uint8Array 构造函数使用的迭代器快数倍。
	data := make([]byte, b.sizeArgument(length))
	for i := range data {
		if item := object.Get(strconv.Itoa(i)); item != nil {
			data[i] = byteOf(item)
		}
	}
	return b.wrap(data)
}

// alloc 实现 Buffer.alloc。
func (b *bindings) alloc(call goja.FunctionCall) goja.Value {
	data := make([]byte, b.sizeArgument(call.Argument(0)))
	if value := call.Argument(1); !goja.IsUndefined(value) && len(data) > 0 {
		b.fillBytes(data, value, call.Argument(2))
	}
	return b.wrap(data)
}

// concat 实现 Buffer.concat。
func (b *bindings) concat(call goja.FunctionCall) goja.Value {
	if !gojaext.IsArray(b.rt, call.Argument(0)) {
		panic(errors.NewNotCorrectTypeError(b.rt, "list", "Array"))
	}
	list := call.Argument(0).(*goja.Object)
	var parts [][]byte
	total := 0
	for i := range list.Get("length").ToInteger() {
		item := list.Get(strconv.FormatInt(i, 10))
		if item == nil || item.ExportType() != bytesType {
			panic(errors.NewTypeError(b.rt, errors.ErrCodeInvalidArgType, `The "list[%d]" argument must be an instance of Buffer or Uint8Array.`, i))
		}
		part := b.bytesOf(item, "list")
		parts = append(parts, part)
		total += len(part)
	}
	if length := call.Argument(1); len(parts) > 0 && !goja.IsUndefined(length) {
		total = b.integerArgument(length, "length", 0, maxLength)
	} else {
		b.sizeArgument(b.rt.ToValue(total))
	}

	data := make([]byte, total)
	rest := data
	for _, part := range parts {
		rest = rest[copy(rest, part):]
	}
	return b.wrap(data)
}

// byteLength 实现 Buffer.byteLength，未知的编码按 UTF-8 计算。
func (b *bindings) byteLength(call goja.FunctionCall) goja.Value {
	value := call.Argument(0)
	text, ok := value.(goja.String)
	if !ok {
		if !b.host.IsBufferSource(value) {
			panic(errors.NewTypeError(b.rt, errors.ErrCodeInvalidArgType, `The "string" argument must be of type string or an instance of Buffer or ArrayBuffer.`))
		}
		return b.rt.ToValue(len(b.bytesOf(value, "string")))
	}
	c, ok := codecByName(call.Argument(1).String())
	if !ok {
		c = utf8Codec
	}
	return b.rt.ToValue(c.byteLength(text))
}

func (b *bindings) isEncoding(call goja.FunctionCall) goja.Value {
	_, ok := codecByName(call.Argument(0).String())
	return b.rt.ToValue(ok && goja.IsString(call.Argument(0)))
}

// compareBuffers 实现静态方法 Buffer.compare。
func (b *bindings) compareBuffers(call goja.FunctionCall) goja.Value {
	return b.rt.ToValue(bytes.Compare(b.uint8ArrayArgument(call.Argument(0), "buf1"), b.uint8ArrayArgument(call.Argument(1), "buf2")))
}

// atob 解码 Base64，返回由 0 到 255 的字符组成的字符串。只由 buffer 模块导出，不设为全局函数。
func (b *bindings) atob(call goja.FunctionCall) goja.Value {
	b.requireInput(call)
	text := make([]byte, 0, len(call.Argument(0).String()))
	for _, c := range []byte(call.Argument(0).String()) {
		if c != ' ' && c != '\t' && c != '\n' && c != '\f' && c != '\r' {
			text = append(text, c)
		}
	}
	if len(text)%4 == 0 {
		text = bytes.TrimSuffix(bytes.TrimSuffix(text, []byte("=")), []byte("="))
	}
	invalid := func(c byte) bool { return base64Values[c] < 0 || c == '-' || c == '_' }
	if len(text)%4 == 1 || slices.ContainsFunc(text, invalid) {
		panic(b.newInvalidCharacterError("The string to be decoded is not correctly encoded."))
	}
	return codecs["latin1"].encode(b.rt, decodeBase64(string(text)))
}

// btoa 把由 0 到 255 的字符组成的字符串编码为 Base64。只由 buffer 模块导出，不设为全局函数。
func (b *bindings) btoa(call goja.FunctionCall) goja.Value {
	b.requireInput(call)
	text := b.rt.ToValue(call.Argument(0).String()).(goja.String)
	for i := range text.Length() {
		if text.CharAt(i) > 0xff {
			panic(b.newInvalidCharacterError("Invalid character"))
		}
	}
	return codecs["base64"].encode(b.rt, decodeLatin1(text))
}

func (b *bindings) requireInput(call goja.FunctionCall) {
	if len(call.Arguments) == 0 {
		panic(errors.NewTypeError(b.rt, errors.ErrCodeMissingArgs, `The "input" argument must be specified`))
	}
}

// newInvalidCharacterError 以普通 Error 代替沙箱没有提供的 DOMException。
func (b *bindings) newInvalidCharacterError(message string) *goja.Object {
	err := lo.Must(b.rt.New(b.rt.Get("Error"), b.rt.ToValue(message)))
	lo.Must0(err.Set("name", "InvalidCharacterError"))
	lo.Must0(err.Set("code", 5))
	return err
}
