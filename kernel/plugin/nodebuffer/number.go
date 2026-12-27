// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package nodebuffer

import (
	"math"
	"math/big"
	"strings"

	"github.com/dop251/goja"
	"github.com/dop251/goja_nodejs/errors"
	"github.com/samber/lo"
)

type numberKind int

const (
	unsignedNumber numberKind = iota
	signedNumber
	floatNumber
	unsignedBigInt
	signedBigInt
)

// numberFormat 描述一组 read*/write* 方法读写的数值。
type numberFormat struct {
	name string
	kind numberKind
	size int // 字节数，0 表示由参数 byteLength 指定
}

var numberFormats = []numberFormat{
	{"UInt8", unsignedNumber, 1}, {"UInt16", unsignedNumber, 2}, {"UInt32", unsignedNumber, 4}, {"UInt", unsignedNumber, 0},
	{"Int8", signedNumber, 1}, {"Int16", signedNumber, 2}, {"Int32", signedNumber, 4}, {"Int", signedNumber, 0},
	{"Float", floatNumber, 4}, {"Double", floatNumber, 8},
	{"BigUInt64", unsignedBigInt, 8}, {"BigInt64", signedBigInt, 8},
}

// defineNumberMethods 在原型上定义各种数值的读写方法，名称中的 UInt 都有别名 Uint。
func (b *bindings) defineNumberMethods(prototype *goja.Object) {
	for _, format := range numberFormats {
		orders := []string{"LE", "BE"}
		if format.size == 1 {
			orders = []string{""}
		}
		for _, order := range orders {
			for prefix, method := range map[string]goja.Value{
				"read":  b.rt.ToValue(b.numberReader(format, order == "BE")),
				"write": b.rt.ToValue(b.numberWriter(format, order == "BE")),
			} {
				name := prefix + format.name + order
				lo.Must0(prototype.Set(name, method))
				if alias := strings.Replace(name, "UInt", "Uint", 1); alias != name {
					lo.Must0(prototype.Set(alias, method))
				}
			}
		}
	}
}

func (b *bindings) numberReader(format numberFormat, bigEndian bool) func(goja.FunctionCall) goja.Value {
	return func(call goja.FunctionCall) goja.Value {
		data := b.bytesOf(call.This, "this")
		size, offset := b.numberRange(format, call.Argument(0), call.Argument(1), len(data))
		var bits uint64
		for i := range size {
			if bigEndian {
				bits = bits<<8 | uint64(data[offset+i])
			} else {
				bits |= uint64(data[offset+i]) << (8 * i)
			}
		}

		switch format.kind {
		case signedNumber:
			unused := 64 - 8*size
			return b.rt.ToValue(int64(bits<<unused) >> unused)
		case floatNumber:
			if size == 4 {
				return b.rt.ToValue(float64(math.Float32frombits(uint32(bits))))
			}
			return b.rt.ToValue(math.Float64frombits(bits))
		case unsignedBigInt:
			return b.rt.ToValue(new(big.Int).SetUint64(bits))
		case signedBigInt:
			return b.rt.ToValue(big.NewInt(int64(bits)))
		}
		return b.rt.ToValue(int64(bits)) // 最多 6 字节，不会溢出
	}
}

func (b *bindings) numberWriter(format numberFormat, bigEndian bool) func(goja.FunctionCall) goja.Value {
	return func(call goja.FunctionCall) goja.Value {
		data := b.bytesOf(call.This, "this")
		value := call.Argument(0)
		var bits uint64
		var number float64
		switch format.kind {
		case unsignedBigInt, signedBigInt:
			integer, ok := value.Export().(*big.Int)
			if !ok {
				panic(errors.NewArgumentNotBigIntTypeError(b.rt, "value"))
			}
			if format.kind == signedBigInt && !integer.IsInt64() || format.kind == unsignedBigInt && !integer.IsUint64() {
				panic(errors.NewArgumentOutOfRangeError(b.rt, "value", integer))
			}
			bits = integer.Uint64()
			if integer.Sign() < 0 {
				bits = uint64(integer.Int64())
			}
		case floatNumber:
			if number = value.ToFloat(); format.size == 4 {
				bits = uint64(math.Float32bits(float32(number)))
			} else if bits = math.Float64bits(number); math.IsNaN(number) {
				bits = 0x7ff8 << 48 // 与 math.NaN 的位模式不同
			}
		default:
			if number = value.ToFloat(); !math.IsNaN(number) { // NaN 写为 0
				bits = uint64(int64(number))
			}
		}

		size, offset := b.numberRange(format, call.Argument(1), call.Argument(2), len(data))
		if format.kind == unsignedNumber || format.kind == signedNumber {
			lowest, limit := 0.0, math.Ldexp(1, 8*size)
			if format.kind == signedNumber {
				lowest, limit = -limit/2, limit/2
			}
			if number < lowest || number > limit-1 {
				panic(errors.NewArgumentOutOfRangeError(b.rt, "value", number))
			}
		}
		for i := range size {
			shift := 8 * i
			if bigEndian {
				shift = 8 * (size - 1 - i)
			}
			data[offset+i] = byte(bits >> shift)
		}
		return b.rt.ToValue(offset + size)
	}
}

// numberRange 检查数值的字节数与偏移量，保证读写范围不超出 length。
func (b *bindings) numberRange(format numberFormat, offset, byteLength goja.Value, length int) (size, start int) {
	if size = format.size; size == 0 {
		if goja.IsUndefined(offset) {
			panic(errors.NewArgumentNotNumberTypeError(b.rt, "offset"))
		}
		size = b.integerArgument(byteLength, "byteLength", 1, 6)
	}
	if goja.IsUndefined(offset) {
		offset = b.rt.ToValue(0)
	}
	if length < size && goja.IsNumber(offset) {
		panic(errors.NewRangeError(b.rt, "ERR_BUFFER_OUT_OF_BOUNDS", "Attempt to access memory outside buffer bounds"))
	}
	return size, b.integerArgument(offset, "offset", 0, int64(length-size))
}
