// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package nodebuffer

import (
	"bytes"
	"encoding/binary"
	"math"
	"slices"

	"github.com/dop251/goja"
	"github.com/dop251/goja_nodejs/errors"
	"github.com/samber/lo"
)

// definePrototypeMethods 在原型上定义数值读写以外的方法。
func (b *bindings) definePrototypeMethods(prototype *goja.Object) {
	method := func(name string, fn func(data []byte, call goja.FunctionCall) goja.Value) {
		lo.Must0(prototype.Set(name, func(call goja.FunctionCall) goja.Value {
			return fn(b.bytesOf(call.This, "this"), call)
		}))
	}

	method("toString", b.toString)
	method("write", b.write)
	method("copy", b.copy)
	method("compare", b.compare)
	method("equals", func(data []byte, call goja.FunctionCall) goja.Value {
		return b.rt.ToValue(bytes.Equal(data, b.uint8ArrayArgument(call.Argument(0), "otherBuffer")))
	})
	method("fill", b.fill)
	method("indexOf", func(data []byte, call goja.FunctionCall) goja.Value {
		return b.rt.ToValue(b.search(data, call, false))
	})
	method("lastIndexOf", func(data []byte, call goja.FunctionCall) goja.Value {
		return b.rt.ToValue(b.search(data, call, true))
	})
	method("includes", func(data []byte, call goja.FunctionCall) goja.Value {
		return b.rt.ToValue(b.search(data, call, false) >= 0)
	})
	method("toJSON", func(data []byte, _ goja.FunctionCall) goja.Value {
		values := make([]any, len(data))
		for i, c := range data {
			values[i] = c
		}
		result := b.rt.NewObject()
		lo.Must0(result.Set("type", "Buffer"))
		lo.Must0(result.Set("data", b.rt.NewArray(values...)))
		return result
	})
	for name, size := range map[string]int{"swap16": 2, "swap32": 4, "swap64": 8} {
		method(name, func(data []byte, call goja.FunctionCall) goja.Value {
			if len(data)%size != 0 {
				panic(errors.NewRangeError(b.rt, "ERR_INVALID_BUFFER_SIZE", "Buffer size must be a multiple of %d-bits", 8*size))
			}
			for group := range slices.Chunk(data, size) {
				slices.Reverse(group)
			}
			return call.This
		})
	}
}

// clampedIndex 按 Node.js 的规则把参数转换为 [0, length] 内的下标：undefined 使用 fallback，其他值取整，无法转换的视为 0。
func clampedIndex(value goja.Value, fallback, length int) int {
	if goja.IsUndefined(value) {
		return fallback
	}
	number := value.ToFloat()
	if math.IsNaN(number) {
		return 0
	}
	return int(min(max(number, 0), float64(length)))
}

func (b *bindings) toString(data []byte, call goja.FunctionCall) goja.Value {
	start := clampedIndex(call.Argument(1), 0, len(data))
	end := clampedIndex(call.Argument(2), len(data), len(data))
	if start >= end {
		return b.rt.ToValue("")
	}
	return b.codecArgument(call.Argument(0)).encode(b.rt, data[start:end])
}

// write 的参数为 (string[, offset[, length]][, encoding])。
func (b *bindings) write(data []byte, call goja.FunctionCall) goja.Value {
	text, ok := call.Argument(0).(goja.String)
	if !ok {
		panic(errors.NewArgumentNotStringTypeError(b.rt, "string"))
	}
	offset, length, encoding := call.Argument(1), call.Argument(2), call.Argument(3)
	if goja.IsString(offset) && goja.IsUndefined(length) {
		offset, encoding = goja.Undefined(), offset
	} else if goja.IsString(length) {
		length, encoding = goja.Undefined(), length
	}

	size := len(data)
	if !goja.IsUndefined(offset) {
		data = data[b.integerArgument(offset, "offset", 0, int64(size)):]
	}
	if !goja.IsUndefined(length) {
		data = data[:min(b.integerArgument(length, "length", 0, int64(size)), len(data))]
	}
	c := b.optionalCodecArgument(encoding)
	return b.rt.ToValue(copy(data, c.truncate(c.decode(text), len(data))))
}

// copy 的参数为 (target[, targetStart[, sourceStart[, sourceEnd]]])。
func (b *bindings) copy(data []byte, call goja.FunctionCall) goja.Value {
	target := b.bytesOf(call.Argument(0), "target")
	index := func(position int, name string, fallback int, highest int64) int {
		value := call.Argument(position)
		if goja.IsUndefined(value) {
			return fallback
		}
		number := math.Floor(value.ToFloat())
		if math.IsNaN(number) || math.Abs(number) > maxSafeInteger {
			number = 0
		}
		return b.integerArgument(b.rt.ToValue(number), name, 0, highest)
	}
	targetStart := index(1, "targetStart", 0, maxSafeInteger)
	sourceStart := index(2, "sourceStart", 0, int64(len(data)))
	sourceEnd := min(index(3, "sourceEnd", len(data), maxSafeInteger), len(data))
	if targetStart >= len(target) || sourceStart >= sourceEnd {
		return b.rt.ToValue(0)
	}
	return b.rt.ToValue(copy(target[targetStart:], data[sourceStart:sourceEnd]))
}

// compare 的参数为 (target[, targetStart[, targetEnd[, sourceStart[, sourceEnd]]]])。
func (b *bindings) compare(data []byte, call goja.FunctionCall) goja.Value {
	target := b.uint8ArrayArgument(call.Argument(0), "target")
	index := func(position int, name string, fallback int, highest int64) int {
		if value := call.Argument(position); !goja.IsUndefined(value) {
			return b.integerArgument(value, name, 0, highest)
		}
		return fallback
	}
	targetStart := index(1, "targetStart", 0, maxSafeInteger)
	targetEnd := index(2, "targetEnd", len(target), int64(len(target)))
	sourceStart := index(3, "sourceStart", 0, maxSafeInteger)
	sourceEnd := index(4, "sourceEnd", len(data), int64(len(data)))
	return b.rt.ToValue(bytes.Compare(data[min(sourceStart, sourceEnd):sourceEnd], target[min(targetStart, targetEnd):targetEnd]))
}

// fill 的参数为 (value[, offset[, end]][, encoding])。
func (b *bindings) fill(data []byte, call goja.FunctionCall) goja.Value {
	value, offset, end, encoding := call.Argument(0), call.Argument(1), call.Argument(2), call.Argument(3)
	if goja.IsString(value) {
		if goja.IsString(offset) {
			offset, end, encoding = goja.Undefined(), goja.Undefined(), offset
		} else if goja.IsString(end) {
			end, encoding = goja.Undefined(), end
		}
	}
	start, stop := 0, len(data)
	if !goja.IsUndefined(offset) {
		start = b.integerArgument(offset, "offset", 0, maxSafeInteger)
		if !goja.IsUndefined(end) {
			stop = b.integerArgument(end, "end", 0, int64(len(data)))
		}
	}
	b.fillBytes(data[min(start, stop):stop], value, encoding)
	return call.This
}

// fillBytes 用 value 重复填充 data，value 可以是字符串、TypedArray、DataView 或数值。空字符串填充 0，其他不含任何字节的值抛出 TypeError。
func (b *bindings) fillBytes(data []byte, value, encoding goja.Value) {
	var pattern []byte
	if text, ok := value.(goja.String); ok {
		if encoding.ToBoolean() && !goja.IsString(encoding) {
			panic(errors.NewArgumentNotStringTypeError(b.rt, "encoding"))
		}
		if pattern = b.optionalCodecArgument(encoding).decode(text); text.Length() == 0 {
			pattern = []byte{0}
		}
	} else if b.host.IsBufferSource(value) && value.ExportType() != arrayBufferType {
		pattern = b.bytesOf(value, "value")
	} else {
		pattern = []byte{byteOf(value)}
	}
	if len(data) == 0 {
		return
	}
	if len(pattern) == 0 {
		panic(errors.NewTypeError(b.rt, errors.ErrCodeInvalidArgValue, "The argument 'value' is invalid"))
	}
	for filled := copy(data, pattern); filled < len(data); {
		filled += copy(data[filled:], data[:filled])
	}
}

// byteOf 按 ToUint8 转换数值。
func byteOf(value goja.Value) byte {
	number := math.Trunc(value.ToFloat())
	if math.IsNaN(number) || math.IsInf(number, 0) {
		return 0
	}
	return byte(int64(math.Mod(number, 256)))
}

// search 实现 indexOf 与 lastIndexOf，参数为 (value[, byteOffset[, end]][, encoding])，找不到时返回 -1。
func (b *bindings) search(data []byte, call goja.FunctionCall, last bool) int {
	value, offset, end, encoding := call.Argument(0), call.Argument(1), call.Argument(2), call.Argument(3)
	if goja.IsString(end) {
		end, encoding = goja.Undefined(), end
	}
	if goja.IsString(offset) {
		offset, encoding = goja.Undefined(), offset
	}

	var pattern []byte
	unit, alignment := 1, 1
	if goja.IsNumber(value) {
		pattern = []byte{byteOf(value)}
	} else if text, ok := value.(goja.String); ok {
		c := b.codecArgument(encoding)
		pattern, unit = c.decode(text), c.unit
	} else {
		pattern = b.uint8ArrayArgument(value, "value")
		if c, ok := codecByName(encoding.String()); ok {
			unit, alignment = c.unit, c.unit // 以字节查找字符时，起点所在的字符也参与比较
		}
	}

	size := len(data) - len(data)%unit
	stop := clampedIndex(end, size, size)
	stop -= stop % unit
	start := math.Trunc(offset.ToFloat()) // 负数从末尾倒数，无法转换时查找全部内容
	if math.IsNaN(start) {
		start = lo.Ternary(last, float64(size), 0)
	} else if start < 0 {
		start += float64(lo.Ternary(alignment > 1, len(data), size)) // 与 Node.js 相同，只在查找字符串时不计末尾不完整的字符
	}
	position := int(min(max(start, 0), float64(size)))
	if len(pattern) == 0 {
		return min(position, stop)
	}
	if len(pattern) < unit || len(pattern) > stop || last && start < 0 || !last && position+len(pattern) > stop {
		return -1
	}
	pattern = pattern[:len(pattern)-len(pattern)%unit]

	find := bytes.Index
	if last {
		end := min(position+len(pattern), stop)
		position, data, find = 0, data[:end-end%unit], bytes.LastIndex
	} else {
		position -= position % alignment
		position += position % unit
		data = data[position:stop]
	}
	i := find(data, pattern)
	if i > 0 && i%unit != 0 {
		i = searchCharacters(data, pattern, last)
	}
	return lo.Ternary(i < 0, -1, position+i)
}

// searchCharacters 在 data 中查找由双字节字符组成的 pattern，两者的长度都是偶数，pattern 不长于 data。
// 重复的内容中可能有很多从字符中间开始的匹配，按字节查找时逐个跳过它们的耗时与长度的平方成正比，因此用 Rabin-Karp 算法逐个字符查找。
func searchCharacters(data, pattern []byte, last bool) int {
	character := func(s []byte, i int) uint32 {
		if last {
			i = len(s)/2 - 1 - i
		}
		return uint32(binary.LittleEndian.Uint16(s[2*i:]))
	}
	const prime = 16777619
	target, hash, power := uint32(0), uint32(0), uint32(1)
	length := len(pattern) / 2
	for i := range length {
		target = target*prime + character(pattern, i)
		hash = hash*prime + character(data, i)
		power *= prime
	}
	for i := 0; ; i++ {
		start := lo.Ternary(last, len(data)-len(pattern)-2*i, 2*i)
		if hash == target && bytes.Equal(data[start:start+len(pattern)], pattern) {
			return start
		}
		if i+length == len(data)/2 {
			return -1
		}
		hash = hash*prime + character(data, i+length) - power*character(data, i)
	}
}
