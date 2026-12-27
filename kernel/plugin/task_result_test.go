// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"reflect"
	"runtime/debug"
	"strings"
	"testing"
	"time"

	"github.com/dop251/goja"
	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/mcp/tools"
)

func TestRPCResultIsDetachedFromScript(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, `
		siyuan.rpc.bind("echo", (params) => { globalThis.held = params; return params; });
		siyuan.rpc.bind("cyclic", () => { const value = {}; value.self = value; return value; });
		siyuan.rpc.bind("getter", () => ({get value() { throw new Error("getter-failed"); }}));
		siyuan.rpc.bind("getterAsync", async () => ({get value() { throw new Error("getter-failed"); }}));
		siyuan.rpc.bind("scalars", (value) => value);
	`)
	params := map[string]any{"list": []any{float64(1)}, "nested": map[string]any{"value": "old"}}
	result, rpcError := p.callRpcMethod(context.Background(), "echo", params)
	if rpcError != nil {
		t.Fatalf("%+v", rpcError)
	}
	// 返回值在其他 goroutine 中使用，必须与脚本仍持有的对象无关。
	evalRuntimeTest(t, p, `held.nested.value = "new"; held.added = true; 0`)
	if data, err := json.Marshal(result); err != nil || string(data) != `{"list":[1],"nested":{"value":"old"}}` {
		t.Fatalf("result = %s, %v", data, err)
	}

	for method, want := range map[string]string{"cyclic": "cycle", "getter": "getter-failed", "getterAsync": "getter-failed"} {
		var rpcError *JsonRpcError
		runtimeTestWithin(t, 5*time.Second, method, func() {
			_, rpcError = p.callRpcMethod(context.Background(), method, nil)
		})
		if rpcError == nil || !strings.Contains(fmt.Sprint(rpcError.Data), want) {
			t.Fatalf("%s error = %+v", method, rpcError)
		}
	}
	for _, value := range []any{nil, true, "text", int64(42)} {
		if result, rpcError := p.callRpcMethod(context.Background(), "scalars", []any{value}); rpcError != nil || result != value {
			t.Fatalf("scalar %#v = %#v, %+v", value, result, rpcError)
		}
	}
}

func TestRPCNumbersOutsideJSONFailOnlyTheirOwnCall(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, `
		siyuan.rpc.bind("value", (name) => ({fraction: 1.5, zero: -0, large: 1e21, big: 12345678901234567890n, nan: NaN, infinity: -Infinity})[name]);
	`)
	var calls []string
	for i, name := range []string{"fraction", "nan", "zero", "infinity", "large", "big"} {
		calls = append(calls, fmt.Sprintf(`{"jsonrpc":"2.0","method":"value","params":[%q],"id":%d}`, name, i))
	}
	request, err := apicontract.DecodePluginRPC(strings.NewReader("[" + strings.Join(calls, ",") + "]"))
	if err != nil {
		t.Fatal(err)
	}
	reply, err := p.dispatchRPCContract(context.Background(), request)
	if err != nil {
		t.Fatal(err)
	}
	data, err := json.Marshal(reply)
	if err != nil {
		t.Fatal(err)
	}
	var replies []struct {
		ID     int             `json:"id"`
		Result json.RawMessage `json:"result"`
		Error  json.RawMessage `json:"error"`
	}
	if err = json.Unmarshal(data, &replies); err != nil {
		t.Fatalf("%s, %v", data, err)
	}
	for i, want := range []string{"1.5", "", "-0", "", "1e+21", "12345678901234567890"} {
		if replies[i].ID != i || string(replies[i].Result) != want || (len(replies[i].Error) == 0) != (want != "") {
			t.Fatalf("reply %d = %s, want result %q", i, data, want)
		}
	}
}

// fmt 格式化含循环引用的 map 或切片时无限递归，Go 的栈溢出会直接结束内核进程。
func TestCyclicObjectsDoNotExitKernel(t *testing.T) {
	defer debug.SetMaxStack(debug.SetMaxStack(64 << 20)) // 出错时尽快结束测试进程
	readLog := setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, `
		globalThis.cyclic = {status: 500, list: []};
		cyclic.self = cyclic;
		cyclic.list.push(cyclic.list);
		siyuan.plugin.lifecycle.onload = async () => { throw cyclic; };
		siyuan.rpc.bind("object", async () => { throw cyclic; });
		siyuan.rpc.bind("array", () => Promise.reject(cyclic.list));
		siyuan.rpc.bind("plain", () => Promise.reject({code: 1, response: {status: 500}}));
		try { siyuan.client.socket("/ws/missing", ["a", cyclic]).catch(() => {}); } catch {}
	`)
	for method, want := range map[string]string{"object": "[object Object]", "array": "promise rejected", "plain": "map[code:1 response:map[status:500]]"} {
		if _, rpcError := p.callRpcMethod(context.Background(), method, nil); rpcError == nil || !strings.Contains(fmt.Sprint(rpcError.Data), want) {
			t.Errorf("%s error = %+v, want %q", method, rpcError, want)
		}
	}
	evalRuntimeTest(t, p, `siyuan.event.emit("plugin", cyclic); siyuan.event.emit("plugin", {code: 1}); 0`)
	waitRuntimeTest(t, "event log", func() bool { return strings.Contains(readLog(), `receive event: {"code":1}`) })
}

// goja 在调用 Error() 时才读取抛出的对象，不能把它留到事件循环之外。
func TestThrownValueIsDetachedFromScript(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, `globalThis.held = new Error("old");`)
	var results []*CallResult
	rpcCancellationTestRun(t, p, func(rt *goja.Runtime) (any, error) {
		for _, script := range []string{`() => { throw held; }`, `() => { throw {toString() { return "text-" + held.message; }}; }`} {
			value, err := rt.RunString("(" + script + ")")
			if err != nil {
				return nil, err
			}
			fn, _ := goja.AssertFunction(value)
			invokeFunction(func(_ *goja.Runtime, result *CallResult) { results = append(results, result) }, rt, true, fn, goja.Undefined())
		}
		return rt.RunString(`held.message = "new"; held.stack = "new"; 0`)
	})
	for i, want := range []string{"Error: old", "text-old"} {
		if got := results[i].Error.Error(); !strings.HasPrefix(got, want) {
			t.Errorf("error %d = %q, want %q", i, got, want)
		}
	}
}

func TestAgentCapabilityDoesNotShareObjectsWithScript(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, `
		const config = {description: "test", inputSchema: {type: "object"}};
		siyuan.agent.registerCapability("echo", config, (input) => { globalThis.held = input; return input; });
		siyuan.agent.registerCapability("getter", config, () => ({get value() { throw new Error("getter-failed"); }}));
		siyuan.agent.registerCapability("nothing", config, () => null);
		siyuan.agent.registerCapability("big", config, () => ({value: 12345678901234567890n}));
	`)
	call := func(name string, args map[string]any) (result tools.CallToolResult) {
		t.Helper()
		tool := tools.GetTool(pluginCapabilityModelName(p.Name, name))
		if tool == nil {
			t.Fatalf("capability %s is not registered", name)
		}
		runtimeTestWithin(t, 5*time.Second, name, func() { result, _ = tool.Handler(args) })
		return
	}

	args := map[string]any{"nested": map[string]any{"value": "old"}}
	result := call("echo", args)
	evalRuntimeTest(t, p, `held.nested.value = "new"; held.added = true; 0`)
	want := map[string]any{"nested": map[string]any{"value": "old"}}
	if !reflect.DeepEqual(args, want) {
		t.Fatalf("caller arguments changed: %v", args)
	}
	const wantJSON = `{"nested":{"value":"old"}}`
	if data, err := json.Marshal(result.StructuredContent); err != nil || string(data) != wantJSON || result.Content[0].Text != wantJSON {
		t.Fatalf("result = %+v, %v", result, err)
	}
	if result = call("big", nil); string(result.StructuredContent.(json.RawMessage)) != `{"value":12345678901234567890}` {
		t.Fatalf("large integer = %+v", result)
	}
	if result = call("getter", nil); !result.IsError || !strings.Contains(result.Content[0].Text, "getter-failed") {
		t.Fatalf("getter result = %+v", result)
	}
	if result = call("nothing", nil); result.IsError || !result.StructuredContentSet || result.StructuredContent != nil || result.Content[0].Text != "null" {
		t.Fatalf("null result = %+v", result)
	}
}

func TestSSEEventDataIsDetachedFromScript(t *testing.T) {
	p, opened, closed := newSSETestPlugin(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	const count = 9
	recorder := &sseTestRecorder{ResponseRecorder: httptest.NewRecorder(), remaining: count, flushed: make(chan struct{})}
	done := startSSETestRequest(t, p, ctx, recorder)
	sseTestWait(t, opened, "onopen")
	rpcCancellationTestRun(t, p, func(rt *goja.Runtime) (any, error) {
		return nil, rt.Set("shared", map[string]any{"value": "old"})
	})
	sseTestRun(t, p, `
		port.send({data: shared});
		shared.value = "new";
		port.send({data: ["<tag>", 1.5, null]});
		port.send({data: "text"});
		port.send({data: 42});
		port.send({data: true});
		port.send({data: null});
		port.send({data: ""});
		port.send({data: "a\r\nb\rc\n"});
		port.send({data: "\r\n"});
		const cyclic = {};
		cyclic.self = cyclic;
		globalThis.failure = "";
		try { port.send({data: cyclic}); } catch (error) { failure = String(error); }
	`)
	sseTestWait(t, recorder.flushed, "all events flushed")
	rpcCancellationTestRun(t, p, func(rt *goja.Runtime) (any, error) {
		if failure := rt.Get("failure").String(); !strings.Contains(failure, "cycle") {
			return nil, fmt.Errorf("cyclic data error = %q", failure)
		}
		return nil, nil
	})
	cancel()
	sseTestWait(t, done, "SSE request completion")
	sseTestWait(t, closed, "onclose")
	want := "data:{\"value\":\"old\"}\n\ndata:[\"\\u003ctag\\u003e\",1.5,null]\n\ndata:text\n\ndata:42\n\ndata:true\n\ndata:<nil>\n\ndata:\n\ndata:a\ndata:b\ndata:c\ndata:\n\ndata:\ndata:\n\n"
	if got := recorder.Body.String(); got != want {
		t.Fatalf("SSE events = %q, want %q", got, want)
	}
}

func TestStopFinishesPendingHTTPRequest(t *testing.T) {
	p, stop := newServiceTestPlugin(t, `globalThis.siyuan = {server: {private: {http: {handler: () => new Promise(() => {})}}}};`)
	engine := gin.New()
	engine.GET("/plugin/private/:name/*path", serviceTestHandler)
	recorder := httptest.NewRecorder()
	done := make(chan struct{})
	go func() {
		defer close(done)
		engine.ServeHTTP(recorder, httptest.NewRequest("GET", "/plugin/private/"+p.Name+"/value", nil))
	}()
	select {
	case <-done:
		t.Fatalf("request finished before the plugin stopped: %d", recorder.Code)
	case <-time.After(50 * time.Millisecond):
	}
	stop()
	rpcCancellationTestWait(t, done, "pending request after stop")
	if recorder.Code != 500 {
		t.Fatalf("status = %d %s", recorder.Code, recorder.Body.String())
	}
}

// 判断返回值是否为 Promise 时不能导出它，否则较大的结果会被多复制一次，getter 也会多执行一次。
func TestResultIsExportedOnce(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, `
		globalThis.reads = 0;
		const result = () => ({get value() { return ++reads; }});
		siyuan.rpc.bind("sync", result);
		siyuan.rpc.bind("async", async () => result());
	`)
	for i, method := range []string{"sync", "async"} {
		result, rpcError := p.callRpcMethod(context.Background(), method, nil)
		if data, err := json.Marshal(result); rpcError != nil || err != nil || string(data) != fmt.Sprintf(`{"value":%d}`, i+1) {
			t.Errorf("%s result = %s, %v, %+v", method, data, err, rpcError)
		}
	}
	if reads := evalRuntimeTest(t, p, `String(reads)`); reads != "2" {
		t.Errorf("getter ran %s times for 2 calls", reads)
	}
}

func TestRPCParamsArePlainData(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, plainDataTestScript+`
		siyuan.rpc.bind("order", (...args) => JSON.stringify(args));
		siyuan.rpc.bind("check", (params) => plainDataProblems(params));
		siyuan.rpc.bind("echo", (params) => params);
		siyuan.rpc.bind("change", async (params) => {
			params.list.push({added: true});
			params.nested.list.length = 1;
			await null;
			delete params.removed;
			return params;
		});
		siyuan.rpc.bind("keep", (params) => { globalThis.held = params; });
		siyuan.rpc.bind("held", () => { held.list.push(2); return held; });
	`)
	call := func(method, params, id string) string {
		return fmt.Sprintf(`{"jsonrpc":"2.0","method":%q,"params":%s%s}`, method, params, id)
	}
	dispatch := func(body string) string {
		t.Helper()
		request, err := apicontract.DecodePluginRPC(strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		reply, err := p.dispatchRPCContract(context.Background(), request)
		if err != nil {
			t.Fatal(err)
		}
		data, err := json.Marshal(reply)
		if err != nil {
			t.Fatal(err)
		}
		return string(data)
	}

	object := `{"list":[1],"nested":{"list":[1,2],"b":1,"a":2},"removed":null}`
	for _, test := range []struct{ method, params, want string }{
		{"order", `{"b":[{"z":1,"y":2}],"a":1,"__proto__":{"x":1}}`, `"[{\"b\":[{\"z\":1,\"y\":2}],\"a\":1,\"__proto__\":{\"x\":1}}]"`},
		{"order", `[{"b":1,"a":2},[3,{"d":4,"c":5}],"text",null,9007199254740993]`,
			`"[{\"b\":1,\"a\":2},[3,{\"d\":4,\"c\":5}],\"text\",null,9007199254740992]"`},
		{"check", object, `""`},
		{"echo", object, `{"list":[1],"nested":{"a":2,"b":1,"list":[1,2]},"removed":null}`},
		{"change", object, `{"list":[1,{"added":true}],"nested":{"a":2,"b":1,"list":[1]}}`},
	} {
		if got, want := dispatch(call(test.method, test.params, `,"id":1`)), `{"jsonrpc":"2.0","result":`+test.want+`,"id":1}`; got != want {
			t.Errorf("%s(%s) = %s, want %s", test.method, test.params, got, want)
		}
	}

	// 批量调用中的通知不返回结果，参数在调用结束后仍可使用。
	got := dispatch("[" + call("keep", `{"list":[1],"b":1,"a":2}`, "") + "," + call("order", `{"b":1,"a":2}`, `,"id":"x"`) + "]")
	if want := `[{"jsonrpc":"2.0","result":"[{\"b\":1,\"a\":2}]","id":"x"}]`; got != want {
		t.Errorf("batch = %s, want %s", got, want)
	}
	waitRuntimeTest(t, "notification", func() bool { return evalRuntimeTest(t, p, `typeof held`) == "object" })
	dispatch(call("held", "[]", `,"id":2`))
	if got := dispatch(call("held", "[]", `,"id":2`)); got != `{"jsonrpc":"2.0","result":{"a":2,"b":1,"list":[1,2,2]},"id":2}` {
		t.Errorf("held params = %s", got)
	}
}
