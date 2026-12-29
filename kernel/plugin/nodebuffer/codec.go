// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package nodebuffer

import (
	"encoding/base64"
	"encoding/hex"
	"strings"
	"unicode/utf8"

	"github.com/dop251/goja"
	"golang.org/x/text/encoding/unicode"
)

// codec 是一种字符串编码。decode 与 Node.js 一致地忽略或截断无效的输入，encode 总是成功。
type codec struct {
	decode     func(text goja.String) []byte
	encode     func(rt *goja.Runtime, data []byte) goja.Value
	byteLength func(text goja.String) int
	unit       int // 一个字符至少占用的字节数，写入与查找时不能拆开
}

var utf8Codec = &codec{
	decode: func(text goja.String) []byte { return []byte(text.String()) },
	encode: func(rt *goja.Runtime, data []byte) goja.Value {
		if !utf8.Valid(data) {
			data, _ = unicode.UTF8.NewDecoder().Bytes(data)
		}
		return rt.ToValue(string(data))
	},
	byteLength: func(text goja.String) int { return len(text.String()) },
	unit:       1,
}

var codecs = func() map[string]*codec {
	latin1 := &codec{
		decode: decodeLatin1,
		encode: func(rt *goja.Runtime, data []byte) goja.Value {
			units := make([]uint16, len(data))
			for i, c := range data {
				units[i] = uint16(c)
			}
			return goja.StringFromUTF16(units)
		},
		byteLength: goja.String.Length,
		unit:       1,
	}
	ascii := &codec{
		decode: decodeLatin1,
		encode: func(rt *goja.Runtime, data []byte) goja.Value {
			text := make([]byte, len(data))
			for i, c := range data {
				text[i] = c & 0x7f
			}
			return rt.ToValue(string(text))
		},
		byteLength: goja.String.Length,
		unit:       1,
	}
	utf16le := &codec{
		decode: func(text goja.String) []byte {
			data := make([]byte, 0, 2*text.Length())
			for i := range text.Length() {
				unit := text.CharAt(i)
				data = append(data, byte(unit), byte(unit>>8))
			}
			return data
		},
		encode: func(_ *goja.Runtime, data []byte) goja.Value {
			units := make([]uint16, len(data)/2)
			for i := range units {
				units[i] = uint16(data[2*i]) | uint16(data[2*i+1])<<8
			}
			return goja.StringFromUTF16(units)
		},
		byteLength: func(text goja.String) int { return 2 * text.Length() },
		unit:       2,
	}
	hexadecimal := &codec{
		decode: func(text goja.String) []byte {
			data := make([]byte, text.Length()/2)
			n, _ := hex.Decode(data, []byte(text.String())[:2*len(data)]) // 遇到无效字符时保留之前的字节
			return data[:n]
		},
		encode:     func(rt *goja.Runtime, data []byte) goja.Value { return rt.ToValue(hex.EncodeToString(data)) },
		byteLength: func(text goja.String) int { return text.Length() / 2 },
		unit:       1,
	}
	newBase64 := func(encoding *base64.Encoding) *codec {
		return &codec{
			decode: func(text goja.String) []byte { return decodeBase64(text.String()) },
			encode: func(rt *goja.Runtime, data []byte) goja.Value { return rt.ToValue(encoding.EncodeToString(data)) },
			// 与 Node.js 一致地按长度估算，不检查内容。
			byteLength: func(text goja.String) int {
				length := text.Length()
				for i := 0; i < 2 && length > i && text.CharAt(length-1) == '='; i++ {
					length--
				}
				return length * 3 / 4
			},
			unit: 1,
		}
	}
	return map[string]*codec{
		"utf8": utf8Codec, "utf-8": utf8Codec,
		"latin1": latin1, "binary": latin1, "ascii": ascii,
		"ucs2": utf16le, "ucs-2": utf16le, "utf16le": utf16le, "utf-16le": utf16le,
		"hex": hexadecimal, "base64": newBase64(base64.StdEncoding), "base64url": newBase64(base64.RawURLEncoding),
	}
}()

func codecByName(name string) (*codec, bool) {
	c, ok := codecs[strings.ToLower(name)]
	return c, ok
}

// decodeLatin1 取每个 UTF-16 码元的低 8 位。
func decodeLatin1(text goja.String) []byte {
	data := make([]byte, text.Length())
	for i := range data {
		data[i] = byte(text.CharAt(i))
	}
	return data
}

// base64Values 是两种 Base64 字母表中各字符的值，其他字节为 -1。
var base64Values = func() (values [256]int8) {
	for i := range values {
		values[i] = -1
	}
	for i, c := range "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/" {
		values[c] = int8(i)
	}
	values['-'], values['_'] = 62, 63
	return
}()

// decodeBase64 同时接受两种字母表，忽略其他字符，遇到 "=" 时结束。
func decodeBase64(text string) []byte {
	data := make([]byte, 0, len(text)/4*3+2)
	bits, count := uint32(0), 0
	for i := 0; i < len(text) && text[i] != '='; i++ {
		value := base64Values[text[i]]
		if value < 0 {
			continue
		}
		bits = bits<<6 | uint32(value)
		if count++; count == 4 {
			data = append(data, byte(bits>>16), byte(bits>>8), byte(bits))
			bits, count = 0, 0
		}
	}
	switch count {
	case 2:
		data = append(data, byte(bits>>4))
	case 3:
		data = append(data, byte(bits>>10), byte(bits>>2))
	}
	return data
}

// truncate 返回不超过 limit 字节的前缀，不拆开字符。
func (c *codec) truncate(data []byte, limit int) []byte {
	if len(data) <= limit {
		return data
	}
	limit -= limit % c.unit
	if c == utf8Codec {
		for limit > 0 && !utf8.RuneStart(data[limit]) {
			limit--
		}
	}
	return data[:limit]
}
