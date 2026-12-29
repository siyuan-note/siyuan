// 本文件移植自 https://github.com/grafana/sobek-webapi-encoding 的 encoding/text_decoder_test.go（提交 5785852a34），
// 按 Apache License 2.0 使用，许可证全文见同目录 LICENSE。
// 修改：以 github.com/dop251/goja 替换 github.com/grafana/sobek，去掉依赖 WPT 夹具的 TestTextDecoder，增加合法 UTF-8、UTF-16 缓冲区与编码器的测试。

package encoding

import (
	"strings"
	"testing"

	"golang.org/x/text/encoding/unicode"
)

func TestTextDecoderUTF8StreamingStateMachine(t *testing.T) {
	t.Parallel()

	t.Run("IncompleteThenInvalidContinuation", func(t *testing.T) {
		t.Parallel()
		td := &TextDecoder{
			TextDecoderCommon: TextDecoderCommon{
				Encoding: UTF8EncodingFormat,
			},
			decoder: unicode.UTF8,
		}

		out, err := td.Decode([]byte{0xF0, 0x9F}, TextDecodeOptions{Stream: true})
		mustNoError(t, err)
		mustEqual(t, "", out)

		out, err = td.Decode([]byte{0x41}, TextDecodeOptions{Stream: true})
		mustNoError(t, err)
		mustEqual(t, "\uFFFDA", out)

		out, err = td.Decode(nil, TextDecodeOptions{})
		mustNoError(t, err)
		mustEqual(t, "", out)
	})

	t.Run("ImmediateInvalidStartByte", func(t *testing.T) {
		t.Parallel()
		td := &TextDecoder{
			TextDecoderCommon: TextDecoderCommon{
				Encoding: UTF8EncodingFormat,
			},
			decoder: unicode.UTF8,
		}

		out, err := td.Decode([]byte{0xC1}, TextDecodeOptions{Stream: true})
		mustNoError(t, err)
		mustEqual(t, "\uFFFD", out)

		out, err = td.Decode(nil, TextDecodeOptions{})
		mustNoError(t, err)
		mustEqual(t, "", out)
	})

	t.Run("ASCIIStreamingProducesOutput", func(t *testing.T) {
		t.Parallel()
		td := &TextDecoder{
			TextDecoderCommon: TextDecoderCommon{
				Encoding: UTF8EncodingFormat,
			},
			decoder: unicode.UTF8,
		}

		out, err := td.Decode([]byte("A"), TextDecodeOptions{Stream: true})
		mustNoError(t, err)
		mustEqual(t, "A", out)

		out, err = td.Decode([]byte("B"), TextDecodeOptions{Stream: true})
		mustNoError(t, err)
		mustEqual(t, "B", out)

		out, err = td.Decode(nil, TextDecodeOptions{})
		mustNoError(t, err)
		mustEqual(t, "", out)
	})

	t.Run("FatalFlushOnTruncatedSequence", func(t *testing.T) {
		t.Parallel()
		td := &TextDecoder{
			TextDecoderCommon: TextDecoderCommon{
				Encoding: UTF8EncodingFormat,
				Fatal:    true,
			},
			decoder: unicode.UTF8,
		}

		_, err := td.Decode([]byte{0xF0, 0x9F}, TextDecodeOptions{})
		mustError(t, err)
	})
}

func TestTextDecoderUTF16FatalStreaming(t *testing.T) {
	t.Parallel()

	newFatalDecoder := func() *TextDecoder {
		return &TextDecoder{
			TextDecoderCommon: TextDecoderCommon{
				Encoding: UTF16LEEncodingFormat,
				Fatal:    true,
			},
			decoder: unicode.UTF16(unicode.LittleEndian, unicode.UseBOM),
		}
	}

	t.Run("OddFollowedByOddCompletes", func(t *testing.T) {
		t.Parallel()
		td := newFatalDecoder()

		out, err := td.Decode([]byte{0x00}, TextDecodeOptions{Stream: true})
		mustNoError(t, err)
		mustEqual(t, "", out)

		out, err = td.Decode([]byte{0x00}, TextDecodeOptions{})
		mustNoError(t, err)
		mustEqual(t, "\u0000", out)
	})

	t.Run("EvenThenOddThrows", func(t *testing.T) {
		t.Parallel()
		td := newFatalDecoder()

		out, err := td.Decode([]byte{0x00, 0x00}, TextDecodeOptions{Stream: true})
		mustNoError(t, err)
		mustEqual(t, "\u0000", out)

		_, err = td.Decode([]byte{0x00}, TextDecodeOptions{})
		mustError(t, err)
	})

	t.Run("OddThenEvenThrows", func(t *testing.T) {
		t.Parallel()
		td := newFatalDecoder()

		out, err := td.Decode([]byte{0x00}, TextDecodeOptions{Stream: true})
		mustNoError(t, err)
		mustEqual(t, "", out)

		_, err = td.Decode([]byte{0x00, 0x00}, TextDecodeOptions{})
		mustError(t, err)
	})

	t.Run("EvenChunksStreamSuccessfully", func(t *testing.T) {
		t.Parallel()
		td := newFatalDecoder()

		out, err := td.Decode([]byte{0x00, 0x00}, TextDecodeOptions{Stream: true})
		mustNoError(t, err)
		mustEqual(t, "\u0000", out)

		out, err = td.Decode([]byte{0x00, 0x00}, TextDecodeOptions{})
		mustNoError(t, err)
		mustEqual(t, "\u0000", out)
	})

	t.Run("LegitimateReplacementCharacterDoesNotThrow", func(t *testing.T) {
		t.Parallel()
		td := newFatalDecoder()

		// 0xFD, 0xFF little-endian is U+FFFD, a legitimately-encoded
		// character, not a decode failure.
		out, err := td.Decode([]byte{0xFD, 0xFF}, TextDecodeOptions{})
		mustNoError(t, err)
		mustEqual(t, "\uFFFD", out)
	})

	t.Run("LoneHighSurrogateThrows", func(t *testing.T) {
		t.Parallel()
		td := newFatalDecoder()

		// 0x00, 0xD8 little-endian is an unpaired high surrogate.
		_, err := td.Decode([]byte{0x00, 0xD8}, TextDecodeOptions{})
		mustError(t, err)
	})

	t.Run("LoneLowSurrogateThrows", func(t *testing.T) {
		t.Parallel()
		td := newFatalDecoder()

		// 0x00, 0xDC little-endian is an unpaired low surrogate.
		_, err := td.Decode([]byte{0x00, 0xDC}, TextDecodeOptions{})
		mustError(t, err)
	})
}

func TestTextDecoderUTF16LEStreamingSingleByteWindow(t *testing.T) {
	t.Parallel()

	encoded := []byte{
		0x00, 0x00, 0x31, 0x00, 0x32, 0x00, 0x33, 0x00,
		0x41, 0x00, 0x42, 0x00, 0x43, 0x00, 0x61, 0x00,
		0x62, 0x00, 0x63, 0x00, 0x80, 0x00, 0xFF, 0x00,
		0x00, 0x01, 0x00, 0x10, 0xFD, 0xFF, 0x00, 0xD8,
		0x00, 0xDC, 0xFF, 0xDB, 0xFF, 0xDF,
	}
	expected := "\x00123ABCabc\u0080\u00FF\u0100\u1000\uFFFD\U00010000\U0010FFFF"

	td := &TextDecoder{
		TextDecoderCommon: TextDecoderCommon{
			Encoding: UTF16LEEncodingFormat,
		},
		decoder: unicode.UTF16(unicode.LittleEndian, unicode.UseBOM),
	}

	var out strings.Builder
	for _, b := range encoded {
		chunk := []byte{b}
		part, err := td.Decode(chunk, TextDecodeOptions{Stream: true})
		mustNoError(t, err)
		out.WriteString(part)
	}

	part, err := td.Decode(nil, TextDecodeOptions{})
	mustNoError(t, err)
	out.WriteString(part)

	mustEqual(t, expected, out.String())
}

// TestTextDecoderDecodeZeroLengthDataViewAtBufferEnd guards against an
// off-by-one in exportArrayBuffer's byte extraction that rejected a valid
// zero-length DataView placed exactly at the end of its buffer.
func TestTextDecoderDecodeZeroLengthDataViewAtBufferEnd(t *testing.T) {
	t.Parallel()

	ts := newTestSetup(t)

	v, err := ts.rt.RunScript("test.js", `
		const decoder = new TextDecoder();
		decoder.decode(new DataView(new ArrayBuffer(4), 4, 0));
	`)
	mustNoError(t, err)
	mustEqual(t, "", v.String())
}

// TestExportArrayBufferAliasesBuffer guards exportArrayBuffer's documented
// contract that it returns a slice aliasing the live ArrayBuffer's backing
// store, not a copy: mutating the source buffer after the call must be
// visible through the returned slice. Callers that need to retain the data
// past a point where JS code could run must copy it themselves.
func TestExportArrayBufferAliasesBuffer(t *testing.T) {
	t.Parallel()

	ts := newTestSetup(t)

	v, err := ts.rt.RunScript("test.js", `
  var buf = new ArrayBuffer(3);
  var view = new Uint8Array(buf);
  view[0] = 1;
  view[1] = 2;
  view[2] = 3;
  view;
  `)
	mustNoError(t, err)

	data, err := exportArrayBuffer(ts.rt, v)
	mustNoError(t, err)
	mustEqual(t, string([]byte{1, 2, 3}), string(data))

	_, err = ts.rt.RunScript("mutate.js", `view[0] = 0xFF; view[1] = 0xFF; view[2] = 0xFF;`)
	mustNoError(t, err)

	mustEqual(t, string([]byte{0xFF, 0xFF, 0xFF}), string(data))
}

// TestTextDecoderConstructorSymbolLabelThrowsTypeError guards against
// the TextDecoder constructor throwing a RangeError for a Symbol label,
// which per WebIDL USVString conversion rules should be a TypeError since a
// Symbol cannot be coerced to a string at all.
func TestTextDecoderConstructorSymbolLabelThrowsTypeError(t *testing.T) {
	t.Parallel()

	ts := newTestSetup(t)

	_, err := ts.rt.RunScript("test.js", `
		let threw;
		try {
			new TextDecoder(Symbol("x"));
		} catch (e) {
			threw = e;
		}
		if (!(threw instanceof TypeError)) {
			throw new Error("expected a TypeError, got " + threw);
		}
	`)
	mustNoError(t, err)
}

// 合法的 UTF-8 不经过转换器，结果必须与逐步解码相同。
func TestTextDecoderValidUTF8(t *testing.T) {
	t.Parallel()

	const text = "plain 文本 😀\u0000\uFFFD"
	for name, test := range map[string]struct {
		input          string
		stripped, kept string // ignoreBOM 分别为 false 与 true 时的结果
	}{
		"empty":       {"", "", ""},
		"text":        {text, text, text},
		"BOM":         {"\uFEFF" + text, text, "\uFEFF" + text},
		"two BOMs":    {"\uFEFF\uFEFFa", "\uFEFFa", "\uFEFF\uFEFFa"},
		"only BOM":    {"\uFEFF", "", "\uFEFF"},
		"BOM in text": {"a\uFEFF", "a\uFEFF", "a\uFEFF"},
		"long":        {strings.Repeat(text, 5000), strings.Repeat(text, 5000), strings.Repeat(text, 5000)},
	} {
		for _, ignoreBOM := range []bool{false, true} {
			want := test.stripped
			if ignoreBOM {
				want = test.kept
			}
			td, err := NewTextDecoder("utf-8", TextDecoderOptions{Fatal: true, IgnoreBOM: ignoreBOM})
			mustNoError(t, err)
			for range 2 { // 每次完整解码之后重新识别 BOM
				input := []byte(test.input)
				out, err := td.Decode(input, TextDecodeOptions{})
				mustNoError(t, err)
				clear(input)
				if out != want {
					t.Errorf("%s: decoded %.40q, want %.40q (ignoreBOM=%t)", name, out, want, ignoreBOM)
				}
			}
			var streamed strings.Builder
			for _, b := range []byte(test.input) {
				out, err := td.Decode([]byte{b}, TextDecodeOptions{Stream: true})
				mustNoError(t, err)
				streamed.WriteString(out)
			}
			out, err := td.Decode(nil, TextDecodeOptions{})
			mustNoError(t, err)
			if streamed.WriteString(out); streamed.String() != want {
				t.Errorf("%s: streamed %.40q, want %.40q (ignoreBOM=%t)", name, streamed.String(), want, ignoreBOM)
			}
		}
	}
}

func TestTextDecoderUTF16ExpandsIntoBuffer(t *testing.T) {
	t.Parallel()

	// 每个码元（2 字节）解码为 3 字节 UTF-8，是缓冲区需要容纳的最大比例。
	want := strings.Repeat("文", 10000) + "a\uFFFD"
	input, err := unicode.UTF16(unicode.LittleEndian, unicode.IgnoreBOM).NewEncoder().Bytes([]byte(strings.Repeat("文", 10000) + "a"))
	mustNoError(t, err)
	td, err := NewTextDecoder("utf-16le", TextDecoderOptions{})
	mustNoError(t, err)
	out, err := td.Decode(append(input, 0x00, 0xD8), TextDecodeOptions{}) // 末尾是没有配对的高位代理
	mustNoError(t, err)
	if out != want {
		t.Fatalf("decoded %d bytes, want %d", len(out), len(want))
	}
}

func TestTextEncoderReplacesInvalidSequences(t *testing.T) {
	t.Parallel()

	for input, want := range map[string]string{"": "", "文本 😀\uFEFF": "文本 😀\uFEFF", "a\xffb": "a\uFFFDb"} {
		out, err := NewTextEncoder().Encode(input)
		mustNoError(t, err)
		mustEqual(t, want, string(out))
	}
}

// 流式解码之后以非流式调用结束时，不能跳过未完成的字节序列与已处理过的 BOM 位置。
func TestTextDecoderUTF8EndsStream(t *testing.T) {
	t.Parallel()

	for _, test := range []struct {
		name, first, last, want string
		invalid                 bool // fatal 时应抛出 TypeError
	}{
		{"incomplete sequence", "\xF0\x9F", "", "\uFFFD", true},
		{"BOM after text", "abc", "\uFEFFd", "abc\uFEFFd", false},
	} {
		for _, fatal := range []bool{false, true} {
			td, err := NewTextDecoder("utf-8", TextDecoderOptions{Fatal: fatal})
			mustNoError(t, err)
			first, err := td.Decode([]byte(test.first), TextDecodeOptions{Stream: true})
			mustNoError(t, err)
			last, err := td.Decode([]byte(test.last), TextDecodeOptions{})
			if fatal && test.invalid {
				if err == nil {
					t.Errorf("%s: decoded %q, want an error", test.name, first+last)
				}
			} else if err != nil || first+last != test.want {
				t.Errorf("%s: decoded %q, %v, want %q (fatal=%t)", test.name, first+last, err, test.want, fatal)
			}
			// 结束之后重新识别 BOM。
			if out, err := td.Decode([]byte("\uFEFFa"), TextDecodeOptions{}); err != nil || out != "a" {
				t.Errorf("%s: next decode = %q, %v (fatal=%t)", test.name, out, err, fatal)
			}
		}
	}
}
