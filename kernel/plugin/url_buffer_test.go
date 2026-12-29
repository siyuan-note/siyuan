// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"testing"
	"time"

	"github.com/dop251/goja"
	"github.com/dop251/goja_nodejs/buffer"
)

// expressionTest 是一个 JavaScript 表达式与其结果的 JSON，期望值取自 Node.js。
type expressionTest struct {
	expression string
	want       string
}

// expressionTestHelpers 定义表达式测试使用的函数：show 把抛出的异常转换为名称与错误码，text 输出 JSON，其中的字节数组显示为 <十六进制>。
const expressionTestHelpers = `
const show = fn => {
	try {
		return fn();
	} catch (e) {
		return e.name + " " + (e.code || "");
	}
};
const text = value => JSON.stringify(value, function (key, item) {
	const source = this[key];
	return source instanceof Uint8Array ? "<" + Array.from(source, c => c.toString(16).padStart(2, "0")).join("") + ">" : item;
}).replace(/[\u007f-\u00a0\ufffd]/g, c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
`

// testExpressions 在启用扩展模块的 runtime 中依次计算各表达式。
func testExpressions(t *testing.T, tests []expressionTest) {
	t.Helper()

	_, r := newDataObjectTestPlugin(t)
	r.withRuntime(func(rt *goja.Runtime) {
		if _, err := rt.RunString(expressionTestHelpers); err != nil {
			t.Errorf("define helpers: %v", err)
			return
		}
		for _, tt := range tests {
			got, err := rt.RunString("text(" + tt.expression + ")")
			if err != nil {
				t.Errorf("%s: %v", tt.expression, err)
			} else if got.String() != tt.want {
				t.Errorf("%s\n got %s\nwant %s", tt.expression, got, tt.want)
			}
		}
	})
}

func TestPluginURL(t *testing.T) {
	testExpressions(t, []expressionTest{
		{`["b", "../b", "./b/", "?q", "#h", "//h2/p", "/abs", "", "a//b/", "http:c", "https:c"].map(s => new URL(s, "http://e.com/x/y?z#w").href)`, `["http://e.com/x/b","http://e.com/b","http://e.com/x/b/","http://e.com/x/y?q","http://e.com/x/y?z#h","http://h2/p","http://e.com/abs","http://e.com/x/y?z","http://e.com/x/a//b/","http://e.com/x/c","https://c/"]`},
		{`["mailto:a@b.c", "data:text/plain,a b", "blob:https://e.com:81/id", "foo://h/a", "file:///C:/a/../b"].map(s => [new URL(s).href, new URL(s).origin, new URL(s).pathname])`, `[["mailto:a@b.c","null","a@b.c"],["data:text/plain,a b","null","text/plain,a b"],["blob:https://e.com:81/id","https://e.com:81","https://e.com:81/id"],["foo://h/a","null","/a"],["file:///C:/b","null","/C:/b"]]`},
		{`["http://E.com:80/a//b/", "https://e.com:443", "https://e.com:80/", "http://[2001:DB8:0:0::1]:81/x", "http://0x7f.1/", "http://u%20:p@h/", "http://例え.jp/é x?é x#é x"].map(s => new URL(s).href)`, `["http://e.com/a//b/","https://e.com/","https://e.com:80/","http://[2001:db8::1]:81/x","http://127.0.0.1/","http://u%20:p@h/","http://xn--r8jz45g.jp/%C3%A9%20x?%C3%A9%20x#%C3%A9%20x"]`},
		{`(u => [u.origin, u.protocol, u.username, u.password, u.host, u.hostname, u.port, u.pathname, u.search, u.hash])(new URL("http://u:p@e.com:81/a?b=1#c"))`, `["http://e.com:81","http:","u","p","e.com:81","e.com","81","/a","?b=1","#c"]`},
		{`["", "b", "//", "http://", "http://e.com:99999", "http://a b/", "http://[::1", "http://1.2.3.256/"].map(s => show(() => new URL(s)))`, `["TypeError ERR_INVALID_URL","TypeError ERR_INVALID_URL","TypeError ERR_INVALID_URL","TypeError ERR_INVALID_URL","TypeError ERR_INVALID_URL","TypeError ERR_INVALID_URL","TypeError ERR_INVALID_URL","TypeError ERR_INVALID_URL"]`},
		{`["18446744073709551616-255", "0x1ffffffffffffffffg", "1.99999999999999999999z", "18446744073709551616", "1.0x1ffffffffffffffff", "0777777777777777777777778", "1..", "a.0x"].map(s => show(() => new URL("http://" + s).host))`, `["18446744073709551616-255","0x1ffffffffffffffffg","1.99999999999999999999z","TypeError ERR_INVALID_URL","TypeError ERR_INVALID_URL","TypeError ERR_INVALID_URL","1..","TypeError ERR_INVALID_URL"]`},
		{`show(() => new URL("b", "bad"))`, `"TypeError ERR_INVALID_URL"`},
		{`show(() => new URL())`, `"TypeError ERR_MISSING_ARGS"`},
		{`[URL.canParse("b"), URL.canParse("b", "http://e.com"), URL.parse("b"), URL.parse("b", "http://e.com/x/").href]`, `[false,true,null,"http://e.com/x/b"]`},
		{`JSON.stringify({u: new URL("http://e.com")})`, `"{\"u\":\"http://e.com/\"}"`},
		{`String(new URL("http://e.com")) + Object.prototype.toString.call(new URL("http://e.com"))`, `"http://e.com/[object URL]"`},
		{`(u => { u.searchParams.append("c", "é &"); const appended = u.href; u.searchParams.set("a", "2"); u.searchParams.delete("b"); const search = u.search; u.searchParams.sort(); return [appended, search, u.toString()]; })(new URL("http://e.com/?c=1&a=1&b=1&a=3#h"))`, `["http://e.com/?c=1&a=1&b=1&a=3&c=%C3%A9+%26#h","?c=1&a=2&c=%C3%A9+%26","http://e.com/?a=2&c=1&c=%C3%A9+%26#h"]`},
		{`(u => { u.searchParams.delete("a"); return [u.href, u.search, u.searchParams.size]; })(new URL("http://e.com/?a=1"))`, `["http://e.com/","",0]`},
		{`(u => { const p = u.searchParams; u.search = "x=1&y=2"; const first = p.get("x"); u.href = "http://e.com/?z=3"; return [first, p.toString(), p === u.searchParams]; })(new URL("http://e.com/?a=1"))`, `["1","z=3",true]`},
		{`(u => { u.protocol = "https"; u.host = "h.com:8080"; u.pathname = "a b/../c"; u.search = "q=é"; u.hash = "x y"; u.username = "u:"; u.password = "p@"; const href = u.href; u.port = "443"; u.hostname = "i.com"; u.search = ""; u.hash = ""; return [href, u.href]; })(new URL("http://e.com/x?y#z"))`, `["https://u%3A:p%40@h.com:8080/c?q=%C3%A9#x%20y","https://u%3A:p%40@i.com/c"]`},
		{`(u => { u.protocol = "foo"; u.port = "99999"; u.host = "a b"; return u.href; })(new URL("http://e.com/"))`, `"http://e.com/"`},
		{`["a=1+2%2B3&b&=c&&a=%zz%e4", "?a=1", "??a"].map(s => [...new URLSearchParams(s)])`, `[[["a","1 2+3"],["b",""],["","c"],["a","%zz\ufffd"]],[["a","1"]],[["?a",""]]]`},
		{`new URLSearchParams({"a b": "1+2", c: "é*-._~!'()"}).toString()`, `"a+b=1%2B2&c=%C3%A9*-._%7E%21%27%28%29"`},
		{`[new URLSearchParams([["a", 1], ["a", 2]]), new URLSearchParams(new Map([["m", "n"]])), new URLSearchParams(new URLSearchParams("x=y")), new URLSearchParams()].map(String)`, `["a=1&a=2","m=n","x=y",""]`},
		{`show(() => new URLSearchParams([["a"]]))`, `"TypeError ERR_INVALID_TUPLE"`},
		{`(p => { const calls = []; p.forEach(function (value, name, params) { calls.push([value, name, params === p, this.t]); }, {t: 1}); return calls; })(new URLSearchParams("a=1&b=2"))`, `[["1","a",true,1],["2","b",true,1]]`},
		{`(p => [p.has("a", "2"), p.has("a", "9"), p.has("a"), (p.delete("a", "1"), p.toString()), p.size, p.getAll("a"), p.get("z")])(new URLSearchParams("a=1&b=2&a=2"))`, `[true,false,true,"b=2&a=2",2,["2"],null]`},
		{`(p => [[...p.keys()], [...p.values()], [...p.entries()], p[Symbol.iterator] === p.entries])(new URLSearchParams("b=1&a=2&b=3"))`, `[["b","a","b"],["1","2","3"],[["b","1"],["a","2"],["b","3"]],true]`},
		{`(p => (p.sort(), p.toString()))(new URLSearchParams("z=1&a=2&z=0&\ud83d\ude00=3&\uffff=4&a=1"))`, `"a=2&a=1&z=1&z=0&%F0%9F%98%80=3&%EF%BF%BF=4"`},
		{`[require("url").URL === URL, require("node:url").URL === URL, require("node:url").URLSearchParams === URLSearchParams, new URL("http://e.com") instanceof URL, new URL("http://e.com").searchParams instanceof URLSearchParams, URL.name]`, `[true,true,true,true,true,"URL"]`},
	})
}

func TestPluginBuffer(t *testing.T) {
	testExpressions(t, []expressionTest{
		{`(b => { b.slice(1, 3)[0] = 0x7a; return [b, b.slice(-2), b.subarray(1), b.slice(3, 1)]; })(Buffer.from("abcd"))`, `["<617a6364>","<6364>","<7a6364>","<>"]`},
		{`[Buffer.from("abc").map(x => x + 1), Buffer.from("abc").filter(x => x > 97), Buffer.of(1, 2), Uint8Array.prototype.slice.call(Buffer.from("abc"), 1)].map(b => [b, b instanceof Buffer])`, `[["<626364>",true],["<6263>",true],["<0102>",true],["<6263>",true]]`},
		{`[new Buffer(2), Buffer(1), new Buffer("6162", "hex"), new Buffer([1, 257])]`, `["<0000>","<00>","<6162>","<0101>"]`},
		{`["utf8", "UTF-8", "hex", "base64", "base64url", "latin1", "binary", "ascii", "ucs2", "ucs-2", "utf16le", "UTF-16LE"].map(e => Buffer.from([0xe4, 0xbd, 0xa0, 0x61, 0xff, 0]).toString(e))`, `["你a\ufffd\u0000","你a\ufffd\u0000","e4bda061ff00","5L2gYf8A","5L2gYf8A","ä½\u00a0aÿ\u0000","ä½\u00a0aÿ\u0000","d= a\u007f\u0000","뷤憠ÿ","뷤憠ÿ","뷤憠ÿ","뷤憠ÿ"]`},
		{`["utf8", "hex", "base64", "base64url", "latin1", "ascii", "ucs2"].map(e => [Buffer.from("61é_-", e), Buffer.byteLength("61é_-", e)])`, `[["<3631c3a95f2d>",6],["<61>",2],["<eb5ffe>",3],["<eb5ffe>",3],["<3631e95f2d>",5],["<3631e95f2d>",5],["<36003100e9005f002d00>",10]]`},
		{`["YQ==", "YQ", "YWJj\nZA==", "_-8", "/+8=", "YQ==YQ==", "=", "Y"].map(s => Buffer.from(s, "base64"))`, `["<61>","<61>","<61626364>","<ffef>","<ffef>","<61>","<>","<>"]`},
		{`["616", "61zz62", "zz", "6162"].map(s => Buffer.from(s, "hex"))`, `["<61>","<61>","<>","<6162>"]`},
		{`[() => Buffer.from("", "gbk"), () => Buffer.from("a").toString("gbk"), () => Buffer.alloc(2).write("a", 0, 1, "gbk"), () => Buffer.alloc(2).fill("a", "gbk"), () => Buffer.from("a").indexOf("a", 0, "gbk"), () => Buffer.alloc(2, "a", "gbk")].map(show)`, `["TypeError ERR_UNKNOWN_ENCODING","TypeError ERR_UNKNOWN_ENCODING","TypeError ERR_UNKNOWN_ENCODING","TypeError ERR_UNKNOWN_ENCODING","TypeError ERR_UNKNOWN_ENCODING","TypeError ERR_UNKNOWN_ENCODING"]`},
		{`[NaN, -1, Infinity, 2 ** 53, "3", undefined].map(n => [Buffer.alloc, Buffer.allocUnsafe, Buffer.allocUnsafeSlow].map(f => show(() => f(n))))`, `[["RangeError ERR_OUT_OF_RANGE","RangeError ERR_OUT_OF_RANGE","RangeError ERR_OUT_OF_RANGE"],["RangeError ERR_OUT_OF_RANGE","RangeError ERR_OUT_OF_RANGE","RangeError ERR_OUT_OF_RANGE"],["RangeError ERR_OUT_OF_RANGE","RangeError ERR_OUT_OF_RANGE","RangeError ERR_OUT_OF_RANGE"],["RangeError ERR_OUT_OF_RANGE","RangeError ERR_OUT_OF_RANGE","RangeError ERR_OUT_OF_RANGE"],["TypeError ERR_INVALID_ARG_TYPE","TypeError ERR_INVALID_ARG_TYPE","TypeError ERR_INVALID_ARG_TYPE"],["TypeError ERR_INVALID_ARG_TYPE","TypeError ERR_INVALID_ARG_TYPE","TypeError ERR_INVALID_ARG_TYPE"]]`},
		{`[() => new Buffer(-1), () => new Buffer(NaN), () => new Buffer(3, "utf8"), () => Buffer.concat([Buffer.from("a")], -1), () => Buffer.from(new ArrayBuffer(2), 3), () => Buffer.from(5), () => Buffer.from(null), () => Buffer.from({})].map(show)`, `["RangeError ERR_OUT_OF_RANGE","RangeError ERR_OUT_OF_RANGE","TypeError ERR_INVALID_ARG_TYPE","RangeError ERR_OUT_OF_RANGE","RangeError ERR_BUFFER_OUT_OF_BOUNDS","TypeError ERR_INVALID_ARG_TYPE","TypeError ERR_INVALID_ARG_TYPE","TypeError ERR_INVALID_ARG_TYPE"]`},
		{`[Buffer.alloc(3, ""), Buffer.alloc(5, "ab"), Buffer.alloc(5, "6162", "hex"), Buffer.alloc(3, 257), Buffer.alloc(3, Buffer.from("xy")), Buffer.alloc(2.7), Buffer.allocUnsafe(2).length]`, `["<000000>","<6162616261>","<6162616261>","<010101>","<787978>","<0000>",2]`},
		{`[b => b.fill("ab"), b => b.fill("ab", 1, 4), b => b.fill("6162", 1, "hex"), b => b.fill(-1, 3), b => b.fill(new Uint8Array([1, 2])), b => b.fill("é", "latin1"), b => b.fill(""), b => b.fill("zz", "hex"), b => b.fill(1, 0, 6)].map(f => show(() => f(Buffer.alloc(5, 9))))`, `["<6162616261>","<0961626109>","<0961626162>","<090909ffff>","<0102010201>","<e9e9e9e9e9>","<0000000000>","TypeError ERR_INVALID_ARG_VALUE","RangeError ERR_OUT_OF_RANGE"]`},
		{`[b => b.write("abc"), b => b.write("abc", 3), b => b.write("abc", 1, 1), b => b.write("6162", 1, "hex"), b => b.write("中中"), b => b.write("ab", 0, 3, "ucs2"), b => b.write("a", 6), b => b.write(1)].map(f => { const b = Buffer.alloc(5); return [show(() => f(b)), b]; })`, `[[3,"<6162630000>"],[2,"<0000006162>"],[1,"<0061000000>"],[2,"<0061620000>"],[3,"<e4b8ad0000>"],[2,"<6100000000>"],["RangeError ERR_OUT_OF_RANGE","<0000000000>"],["TypeError ERR_INVALID_ARG_TYPE","<0000000000>"]]`},
		{`(b => ["bc", "", 98, 98 + 256, Buffer.from("ca"), new Uint8Array([99]), "zz"].map(v => [b.indexOf(v), b.indexOf(v, 2), b.indexOf(v, -2), b.lastIndexOf(v), b.lastIndexOf(v, 3), b.includes(v)]))(Buffer.from("abcabc"))`, `[[1,4,4,4,1,true],[0,2,4,6,3,true],[1,4,4,4,1,true],[1,4,4,4,1,true],[2,2,-1,2,2,true],[2,2,5,5,2,true],[-1,-1,-1,-1,-1,false]]`},
		{`[Buffer.from("abab", "ucs2").indexOf("b", 3, "ucs2"), Buffer.from("\0a\0b", "latin1").indexOf("a", 0, "ucs2"), Buffer.from("abc").indexOf("6263", "hex"), Buffer.from("abc").includes("c", 0, 2)]`, `[6,-1,1,false]`},
		{`(b => ["a", "慡", Buffer.from("aa"), ""].map(v => [0, 1, 3, -1, -2, -3, -4, -5].map(i => [b.indexOf(v, i, "ucs2"), b.lastIndexOf(v, i, "ucs2")].join())))(Buffer.from("\0aaaa\0a\0a", "latin1"))`, `[["4,-1","4,-1","4,-1","-1,6","6,6","6,4","4,4","4,-1"],["2,-1","2,-1","-1,2","-1,2","-1,2","-1,2","-1,2","-1,2"],["2,-1","2,-1","2,2","-1,2","-1,2","-1,2","-1,2","-1,2"],["0,0","1,1","3,3","7,7","6,6","5,5","4,4","3,3"]]`},
		{`[() => Buffer.from("a").indexOf({}), () => Buffer.from("a").equals("a"), () => Buffer.compare("a", Buffer.from("a")), () => Buffer.concat(["a"]), () => Buffer.concat("a"), () => Buffer.byteLength(1)].map(show)`, `["TypeError ERR_INVALID_ARG_TYPE","TypeError ERR_INVALID_ARG_TYPE","TypeError ERR_INVALID_ARG_TYPE","TypeError ERR_INVALID_ARG_TYPE","TypeError ERR_INVALID_ARG_TYPE","TypeError ERR_INVALID_ARG_TYPE"]`},
		{`[Buffer.from("a").equals(new Uint8Array([97])), Buffer.compare(Buffer.from("a"), Buffer.from("b")), Buffer.from("b").compare(Buffer.from("ab"), 1), Buffer.from("xb").compare(Buffer.from("ab"), 0, 1, 1), show(() => Buffer.from("a").compare(Buffer.from("b"), 0, 9))]`, `[true,-1,0,1,"RangeError ERR_OUT_OF_RANGE"]`},
		{`(d => [Buffer.from("hello").copy(d, 1, 2), d, Buffer.from("hello").copy(d, 9), show(() => Buffer.from("a").copy(d, -1)), show(() => Buffer.from("a").copy(d, 0, 2))])(Buffer.alloc(5))`, `[3,"<006c6c6f00>",0,"RangeError ERR_OUT_OF_RANGE","RangeError ERR_OUT_OF_RANGE"]`},
		{`[Buffer.concat([Buffer.from("ab"), new Uint8Array([1])]), Buffer.concat([Buffer.from("ab"), Buffer.from("cd")], 3), Buffer.concat([Buffer.from("ab")], 4), Buffer.concat([])]`, `["<616201>","<616263>","<61620000>","<>"]`},
		{`["utf8", "UTF-16LE", "base64url", "utf-16", "", undefined].map(e => Buffer.isEncoding(e))`, `[true,true,true,false,false,false]`},
		{`[JSON.stringify(Buffer.from("ab")), Buffer.from(JSON.parse(JSON.stringify(Buffer.from("ab"))))]`, `["{\"type\":\"Buffer\",\"data\":[97,98]}","<6162>"]`},
		{`(b => [Buffer.from(b).swap16(), Buffer.from(b).swap32(), Buffer.from(b).swap64(), show(() => Buffer.alloc(3).swap16())])([1, 2, 3, 4, 5, 6, 7, 8])`, `["<0201040306050807>","<0403020108070605>","<0807060504030201>","RangeError ERR_INVALID_BUFFER_SIZE"]`},
		{`["UInt8", "Int8", "UInt16LE", "Int16BE", "UInt32LE", "Int32BE", "FloatBE", "DoubleLE", "BigInt64BE", "BigUInt64LE", "Uint16BE"].map(n => String(Buffer.from([0x81, 0xfe, 3, 0x7f, 0xc0, 0, 0x90, 0xff])["read" + n]()))`, `["129","-127","65153","-32258","2130968193","-2114059393","-9.330988074502135e-38","-2.809411176438886e+306","-9079815951515348737","18415219703082647169","33278"]`},
		{`[b => b.writeUInt8(255, 1), b => b.writeInt16LE(-2, 1), b => b.writeUInt32BE(0x01020304), b => b.writeFloatLE(1.5), b => b.writeDoubleBE(-0.1), b => b.writeBigInt64LE(-2n), b => b.writeUIntBE(0x010203, 1, 3), b => b.writeIntLE(-5, 2, 6), b => b.writeUint8("7")].map(f => { const b = Buffer.alloc(8); return [f(b), b]; })`, `[[2,"<00ff000000000000>"],[3,"<00feff0000000000>"],[4,"<0102030400000000>"],[4,"<0000c03f00000000>"],[8,"<bfb999999999999a>"],[8,"<feffffffffffffff>"],[4,"<0001020300000000>"],[8,"<0000fbffffffffff>"],[1,"<0700000000000000>"]]`},
		{`[b => b.readUInt8(4), b => b.readUInt8(-1), b => b.readUInt8(1.5), b => b.readUInt8("1"), b => b.readUInt8(Infinity), b => b.readDoubleLE(), b => b.readUIntLE(0, 7), b => b.writeUInt8(256), b => b.writeInt8(-129), b => b.writeUInt16LE(1, 3), b => b.writeUInt32LE(1, 2 ** 53), b => b.writeBigUInt64LE(-1n, 0)].map(f => show(() => f(Buffer.alloc(4))))`, `["RangeError ERR_OUT_OF_RANGE","RangeError ERR_OUT_OF_RANGE","RangeError ERR_OUT_OF_RANGE","TypeError ERR_INVALID_ARG_TYPE","RangeError ERR_OUT_OF_RANGE","RangeError ERR_BUFFER_OUT_OF_BOUNDS","RangeError ERR_OUT_OF_RANGE","RangeError ERR_OUT_OF_RANGE","RangeError ERR_OUT_OF_RANGE","RangeError ERR_OUT_OF_RANGE","RangeError ERR_OUT_OF_RANGE","RangeError ERR_OUT_OF_RANGE"]`},
		{`[Buffer.from(Buffer.from([1])), Buffer.from(new Uint16Array([1, 300])), Buffer.from({length: 2, 0: 7}), Buffer.from(new String("a")), Buffer.from({[Symbol.toPrimitive]: () => "p"}), Buffer.from([-1, "2", 1.9])]`, `["<01>","<012c>","<0700>","<61>","<70>","<ff0201>"]`},
		{`(a => { Buffer.from(a, 1, 2)[0] = 9; return [Buffer.from(a), Buffer.from(a, 1).length, Buffer.from(a).buffer === a]; })(new Uint8Array([1, 2, 3]).buffer)`, `["<010903>",2,true]`},
		{`(B => [B.Buffer === Buffer, require("node:buffer") === B, B.Blob === Blob, B.File === File, typeof B.kMaxLength, B.constants.MAX_LENGTH === B.kMaxLength, B.atob("YW Jj/w"), B.btoa("a\xff"), B.btoa(null)])(require("buffer"))`, `[true,true,true,true,"number",true,"abcÿ","Yf8=","bnVsbA=="]`},
		{`["YQ=", "Y", "_-8", "Y!Q=", "中"].map(s => { try { return require("buffer").atob(s); } catch (e) { return [e.name, e.code]; } })`, `[["InvalidCharacterError",5],["InvalidCharacterError",5],["InvalidCharacterError",5],["InvalidCharacterError",5],["InvalidCharacterError",5]]`},
		{`[Object.getPrototypeOf(Buffer) === Uint8Array, Buffer.from("a").constructor === Buffer, Buffer.name, Buffer.isBuffer(Buffer.from("a").slice()), Buffer.isBuffer(new Uint8Array(1)), Buffer.from("ab") + ""]`, `[true,true,"Buffer",true,false,"ab"]`},
		{`(X => [new X(2) instanceof X, new X(2) instanceof Buffer, new X("ab")])(class X extends Buffer {})`, `[false,true,"<6162>"]`},
		{`(token => { const [header, payload, signature] = token.split("."); return [JSON.parse(Buffer.from(header, "base64url")), JSON.parse(Buffer.from(payload, "base64").toString("utf8")), Buffer.from(signature, "base64url").toString("base64url") === signature]; })("eyJhbGciOiJIUzI1NiJ9.eyJuYW1lIjoi5oCd5rqQIiwiaWF0IjoxfQ.3q2-7wD_")`, `[{"alg":"HS256"},{"name":"思源","iat":1},true]`},
		{`(message => { const frames = []; for (let at = 0; at < message.length;) { const size = message.readUInt32BE(at + 2); frames.push([message.toString("ascii", at, at + 2), message.slice(at + 6, at + 6 + size).toString()]); at += 6 + size; } return frames; })(Buffer.concat([["AB", "思源"], ["CD", ""], ["EF", "x"]].map(([tag, body]) => { const head = Buffer.alloc(6); head.write(tag, 0, 2, "latin1"); head.writeUInt32BE(Buffer.byteLength(body), 2); return Buffer.concat([head, Buffer.from(body)]); })))`, `[["AB","思源"],["CD",""],["EF","x"]]`},
		{`(() => { const table = Buffer.alloc(256, "?"); for (let i = 0; i < 128; i++) table[i] = i; const chars = Buffer.alloc(65536 * 2); for (let i = 0; i < 256; i++) chars.writeUInt16LE(i < 128 ? i : 0xfffd, i * 2); const source = Buffer.from("aé", "latin1"); const out = Buffer.alloc(source.length * 2); for (let i = 0; i < source.length; i++) { out[i * 2] = chars[source[i] * 2]; out[i * 2 + 1] = chars[source[i] * 2 + 1]; } return [out.toString("ucs2"), source.toString("binary"), table.slice(126, 130)]; })()`, `["a\ufffd","aé","<7e7f3f3f>"]`},
	})
}

// TestPluginBufferFromGo 验证 Go 代码创建的 Buffer 与脚本中的 Buffer 相同，并且 atob 与 btoa 只由 buffer 模块提供。
func TestPluginBufferFromGo(t *testing.T) {
	_, r := newDataObjectTestPlugin(t)
	r.withRuntime(func(rt *goja.Runtime) {
		data := []byte("abc")
		if err := rt.Set("wrapped", buffer.WrapBytes(rt, data)); err != nil {
			t.Error(err)
			return
		}
		got, err := rt.RunString(`wrapped[0] = 0x7a;
			[wrapped instanceof Buffer, wrapped.toString("base64url"), wrapped.slice(1).toString(), typeof atob, typeof btoa].join()`)
		if err != nil {
			t.Error(err)
			return
		}
		if want := "true,emJj,bc,undefined,undefined"; got.String() != want || string(data) != "zbc" {
			t.Errorf("got %s, data %q, want %s", got, data, want)
		}
	})
}

// 重复的内容中有很多从双字节字符中间开始的匹配，查找的耗时仍应与长度成正比。
func TestPluginBufferSearchIsLinear(t *testing.T) {
	_, r := newDataObjectTestPlugin(t)
	r.withRuntime(func(rt *goja.Runtime) {
		for _, tt := range []expressionTest{
			{`Buffer.alloc(1 << 20, "a\0").indexOf(Buffer.alloc(1 << 19, "\0a").toString("ucs2"), "ucs2")`, `-1`},
			{`Buffer.alloc(1 << 17, "a\0").lastIndexOf(Buffer.alloc(1 << 16, "\0a").toString("ucs2"), "ucs2")`, `-1`},
			{`Buffer.concat([Buffer.alloc(1 << 20, "a\0"), Buffer.alloc(1 << 19, "\0a")]).indexOf(Buffer.alloc(1 << 19, "\0a").toString("ucs2"), "ucs2")`, `1048576`},
			{`Buffer.concat([Buffer.alloc(1 << 16, "\0a"), Buffer.alloc(1 << 17, "a\0")]).lastIndexOf(Buffer.alloc(1 << 16, "\0a").toString("ucs2"), "ucs2")`, `0`},
		} {
			start := time.Now()
			got, err := rt.RunString(tt.expression)
			if elapsed := time.Since(start); err != nil || got.String() != tt.want || elapsed > time.Second {
				t.Errorf("%s = %v, %v after %s, want %s", tt.expression, got, err, elapsed, tt.want)
			}
		}
	})
}
