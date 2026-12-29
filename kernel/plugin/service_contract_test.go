// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"bytes"
	stdgzip "compress/gzip"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/dop251/goja"
	"github.com/dop251/goja_nodejs/eventloop"
	"github.com/gin-contrib/gzip"
	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/plugin/formdata"
	"github.com/siyuan-note/siyuan/kernel/plugin/streams"
	"github.com/siyuan-note/siyuan/kernel/util"
	"google.golang.org/protobuf/types/known/wrapperspb"
)

func serviceTestWrite(c *gin.Context, response apicontract.Response[apicontract.PluginServiceContent]) {
	_ = apicontract.PluginPrivateService.Status(response)
	response.Stream()(c.Writer, c.Request)
}
func serviceTestHandler(c *gin.Context) {
	serviceTestWrite(c, PreparePrivateService(c, apicontract.EmptyRequest{}))
}

// newPluginServiceWorkspace 把工作空间指向临时目录，插件私有服务的文件响应以此为边界。
func newPluginServiceWorkspace(t *testing.T) (ret string) {
	t.Helper()
	oldWorkspaceDir := util.WorkspaceDir
	ret = t.TempDir()
	util.WorkspaceDir = ret
	t.Cleanup(func() { util.WorkspaceDir = oldWorkspaceDir })
	return
}

func newServiceTestPlugin(t *testing.T, script string) (*KernelPlugin, context.CancelFunc) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	p := &KernelPlugin{Petal: &model.Petal{Name: "contract-service"}, context: ctx}
	p.state.Store(int64(PluginStateRunning))
	loop := eventloop.NewEventLoop()
	p.worker.Start(loop)
	var runErr error
	loop.Run(func(rt *goja.Runtime) {
		rt.SetFieldNameMapper(goja.TagFieldNameMapper("json", true))
		p.formDataHost = formdata.Enable(rt)
		p.streamsHost = streams.Enable(rt)
		_, runErr = rt.RunString(script)
	})
	if runErr != nil {
		cancel()
		t.Fatal(runErr)
	}
	loop.Start()
	GetManager().plugins.Store(p.Name, p)
	t.Cleanup(func() { cancel(); loop.Terminate(); GetManager().plugins.Delete(p.Name) })
	return p, cancel
}

func TestPluginServiceHTTPBranches(t *testing.T) {
	bundle, err := apicontract.BuildBundle()
	if err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(newPluginServiceWorkspace(t), "content.txt")
	if err = os.WriteFile(file, []byte("file content"), 0600); err != nil {
		t.Fatal(err)
	}
	for _, tt := range []struct {
		name string
		mode apicontract.PluginServiceMode
		body *ResponseBody
		want string
	}{
		{"JSON", apicontract.PluginServiceJSON, &ResponseBody{Data: &ResponseSerializedData{Type: SerializedTypeJSON, Data: map[string]any{"extension": []any{nil, true, 1}}}}, `{"extension":[null,true,1]}`},
		{"JSONP", apicontract.PluginServiceJSONP, &ResponseBody{Data: &ResponseSerializedData{Type: SerializedTypeJSONP, Data: 1}}, `callback(1);`},
		{"ASCII", apicontract.PluginServiceASCIIJSON, &ResponseBody{Data: &ResponseSerializedData{Type: SerializedTypeAsciiJSON, Data: "A"}}, `"A"`},
		{"Indented", apicontract.PluginServiceIndentedJSON, &ResponseBody{Data: &ResponseSerializedData{Type: SerializedTypeIndentedJSON, Data: []int{1}}}, "[\n    1\n]"},
		{"Pure", apicontract.PluginServicePureJSON, &ResponseBody{Data: &ResponseSerializedData{Type: SerializedTypePureJSON, Data: "<tag>"}}, "\"<tag>\"\n"},
		{"Secure", apicontract.PluginServiceSecureJSON, &ResponseBody{Data: &ResponseSerializedData{Type: SerializedTypeSecureJSON, Data: []int{1}}}, "while(1);[1]"},
		{"XML", apicontract.PluginServiceXML, &ResponseBody{Data: &ResponseSerializedData{Type: SerializedTypeXML, Data: "value"}}, "<string>value</string>"},
		{"YAML", apicontract.PluginServiceYAML, &ResponseBody{Data: &ResponseSerializedData{Type: SerializedTypeYAML, Data: map[string]string{"key": "value"}}}, "key: value\n"},
		{"TOML", apicontract.PluginServiceTOML, &ResponseBody{Data: &ResponseSerializedData{Type: SerializedTypeTOML, Data: map[string]string{"key": "value"}}}, "key = 'value'\n"},
		{"ProtoBuf", apicontract.PluginServiceProtoBuf, &ResponseBody{Data: &ResponseSerializedData{Type: SerializedTypeProtoBuf, Data: wrapperspb.String("x")}}, "\n\x01x"},
		{"file", apicontract.PluginServiceFile, &ResponseBody{File: &ResponseFile{Path: file, Name: "download.txt"}}, "file content"},
		{"string", apicontract.PluginServiceString, &ResponseBody{String: &ResponseString{Format: "value=%d", Values: []any{7}}}, "value=7"},
		{"raw", apicontract.PluginServiceRaw, &ResponseBody{Raw: &ResponseRawData{ContentType: "application/custom", Data: []byte{0, 255}}}, string([]byte{0, 255})},
		{"empty", apicontract.PluginServiceEmpty, nil, ""},
	} {
		t.Run(tt.name, func(t *testing.T) {
			engine := gin.New()
			engine.GET("/plugin/private/:name/*path", func(c *gin.Context) {
				serviceTestWrite(c, pluginServiceHTTPResponse(nil, c, "test", &HttpResponse{StatusCode: 200, Headers: map[string][]string{"X-Value": {"first", "last"}, "Set-Cookie": {"c=3", "d=4"}}, Cookies: []*http.Cookie{{Name: "a", Value: "1"}, {Name: "b", Value: "2"}}, Body: tt.body}))
			})
			recorder := httptest.NewRecorder()
			engine.ServeHTTP(recorder, httptest.NewRequest("GET", "/plugin/private/test/value?callback=callback", nil))
			if recorder.Body.String() != tt.want {
				t.Fatalf("body changed: %q want %q", recorder.Body.String(), tt.want)
			}
			if values := recorder.Header().Values("X-Value"); !slices.Equal(values, []string{"first", "last"}) {
				t.Fatalf("repeated plugin header = %q", values)
			}
			if values := recorder.Header().Values("Set-Cookie"); !slices.Equal(values, []string{"c=3", "d=4", "a=1", "b=2"}) {
				t.Fatalf("plugin cookies = %q", values)
			}
			if err := bundle.ValidatePluginServiceResponse("GET", "/plugin/private/:name/*path", tt.mode, recorder.Code, recorder.Header().Get("Content-Type"), recorder.Body.Bytes()); err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestPluginServiceAdmissionAndDispatch(t *testing.T) {
	p, _ := newServiceTestPlugin(t, `globalThis.siyuan={server:{private:{http:{handler:(r)=>({statusCode:207,headers:{"X-Path":[r.context.path]},body:{data:{type:"JSON",data:{method:r.request.method,cookie:r.request.cookies.test,session:r.request.cookies.siyuan,authorization:r.request.headers.Authorization,path:r.context.path}}}})}}}};`)
	engine := gin.New()
	engine.Any("/plugin/private/:name/*path", serviceTestHandler)
	request := httptest.NewRequest("POST", "/plugin/private/"+p.Name+"/value", strings.NewReader("raw body"))
	request.Header.Set("Authorization", "secret")
	request.AddCookie(&http.Cookie{Name: "test", Value: "cookie"})
	request.AddCookie(&http.Cookie{Name: util.SessionCookieName, Value: "kernel-session"})
	recorder := httptest.NewRecorder()
	engine.ServeHTTP(recorder, request)
	if recorder.Code != 207 || recorder.Header().Get("X-Path") != "/value" {
		t.Fatalf("dispatch failed: %d %s", recorder.Code, recorder.Body.String())
	}
	var data struct {
		Method        string          `json:"method"`
		Cookie        []string        `json:"cookie"`
		Session       json.RawMessage `json:"session"`
		Authorization json.RawMessage `json:"authorization"`
	}
	if err := json.Unmarshal(recorder.Body.Bytes(), &data); err != nil {
		t.Fatal(err)
	}
	if data.Method != "POST" || len(data.Cookie) != 1 || len(data.Session) != 0 || len(data.Authorization) != 0 {
		t.Fatalf("request filtering changed: %s", recorder.Body.String())
	}
	for _, tt := range []struct {
		name  string
		state PluginState
		want  int
	}{{"missing", PluginStateRunning, 404}, {p.Name, PluginStateStopped, 503}} {
		p.state.Store(int64(tt.state))
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, httptest.NewRequest("GET", "/plugin/private/"+tt.name+"/value", nil))
		if recorder.Code != tt.want || !strings.HasPrefix(recorder.Header().Get("Content-Type"), "text/plain") {
			t.Fatalf("admission changed: %d %s", recorder.Code, recorder.Body.String())
		}
	}
}

func TestPluginServiceCancelledHTTPResponse(t *testing.T) {
	p, _ := newServiceTestPlugin(t, `globalThis.siyuan={server:{private:{http:{handler:()=>new Promise(()=>{})}}}};`)
	engine := gin.New()
	engine.Use(gin.Recovery())
	engine.Any("/plugin/private/:name/*path", serviceTestHandler)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	request := httptest.NewRequest("GET", "/plugin/private/"+p.Name+"/cancelled", nil).WithContext(ctx)
	recorder := httptest.NewRecorder()
	engine.ServeHTTP(recorder, request)
	if recorder.Code != 500 || recorder.Body.Len() != 0 {
		t.Fatalf("cancelled HTTP response changed: %d %q", recorder.Code, recorder.Body.String())
	}
}

func TestPluginServiceProxyAndFiles(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/custom")
		w.Header().Set("Set-Cookie", "upstream=secret")
		w.Header().Set("Connection", "X-Hop")
		w.Header().Set("X-Hop", "secret")
		w.WriteHeader(206)
		_, _ = w.Write([]byte{0, 255})
	}))
	defer upstream.Close()
	engine := gin.New()
	engine.Any("/plugin/private/:name/*path", func(c *gin.Context) {
		serviceTestWrite(c, pluginServiceHTTPResponse(nil, c, "test", &HttpResponse{StatusCode: 202, Body: &ResponseBody{Proxy: &ResponseProxy{URL: upstream.URL}}}))
	})
	for _, method := range []string{"GET", "HEAD", "POST"} {
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, httptest.NewRequest(method, "/plugin/private/test/proxy", nil))
		if method == "POST" {
			if recorder.Code != 400 {
				t.Fatal("proxy method restriction changed")
			}
			continue
		}
		if recorder.Code != 206 || recorder.Header().Get("Set-Cookie") != "" || recorder.Header().Get("X-Hop") != "" {
			t.Fatal("proxy upstream status/header filtering changed")
		}
		if method == "HEAD" {
			if recorder.Body.Len() != 0 {
				t.Fatal("HEAD body changed")
			}
		} else if !bytes.Equal(recorder.Body.Bytes(), []byte{0, 255}) {
			t.Fatal("proxy bytes changed")
		}
	}
}

func TestPluginServiceFileRangesRedirectAndPriority(t *testing.T) {
	file := filepath.Join(newPluginServiceWorkspace(t), "range.txt")
	if err := os.WriteFile(file, []byte("0123456789"), 0600); err != nil {
		t.Fatal(err)
	}
	engine := gin.New()
	engine.Any("/plugin/private/:name/*path", func(c *gin.Context) {
		body := &ResponseBody{File: &ResponseFile{Path: file}}
		status := 599
		switch c.Param("path") {
		case "/redirect":
			status = 302
			body = &ResponseBody{Redirect: &ResponseRedirect{Location: "/next"}}
		case "/priority":
			status = 200
			body = &ResponseBody{Data: &ResponseSerializedData{Type: SerializedTypeJSON, Data: 1}, Raw: &ResponseRawData{Data: []byte("ignored")}}
		}
		serviceTestWrite(c, pluginServiceHTTPResponse(nil, c, "test", &HttpResponse{StatusCode: status, Body: body}))
	})
	request := httptest.NewRequest("GET", "/plugin/private/test/range", nil)
	request.Header.Set("Range", "bytes=2-4")
	recorder := httptest.NewRecorder()
	engine.ServeHTTP(recorder, request)
	if recorder.Code != 206 || recorder.Body.String() != "234" || recorder.Header().Get("Content-Range") != "bytes 2-4/10" {
		t.Fatalf("file range changed: %d %s", recorder.Code, recorder.Body.String())
	}
	recorder = httptest.NewRecorder()
	engine.ServeHTTP(recorder, httptest.NewRequest("GET", "/plugin/private/test/redirect", nil))
	if recorder.Code != 302 || recorder.Header().Get("Location") != "/next" {
		t.Fatal("redirect changed")
	}
	recorder = httptest.NewRecorder()
	engine.ServeHTTP(recorder, httptest.NewRequest("GET", "/plugin/private/test/priority", nil))
	if recorder.Body.String() != "1" {
		t.Fatal("response body branch priority changed")
	}
}

func TestPluginServiceStreamingLifecycle(t *testing.T) {
	p, cancel := newServiceTestPlugin(t, `globalThis.siyuan={server:{private:{es:{handler:(r)=>{r.port.onopen=()=>{r.port.send({event:"custom",id:"7",data:{extension:[true,null,1]}});};}},ws:{handler:(r)=>{r.port.onmessage=(e)=>{r.port.send(e.data==="state"?String(r.port.readyState===1):e.data);};}}}}};`)
	engine := gin.New()
	engine.Use(func(c *gin.Context) { c.Set(model.RoleContextKey, model.RoleAdministrator) }, model.CheckReadonly)
	engine.Any("/plugin/private/:name/*path", serviceTestHandler)
	server := httptest.NewServer(engine)
	defer server.Close()
	request, _ := http.NewRequest("GET", server.URL+"/plugin/private/"+p.Name+"/events", nil)
	request.Header.Set("Accept", "text/event-stream")
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	expected := "id:7\nevent:custom\ndata:{\"extension\":[true,null,1]}\n\n"
	payload := make([]byte, len(expected))
	if _, err = io.ReadFull(response.Body, payload); err != nil || string(payload) != expected {
		t.Fatalf("SSE changed: %q %v", payload, err)
	}
	conn, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http")+"/plugin/private/"+p.Name+"/socket", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	_ = conn.SetReadDeadline(time.Now().Add(3 * time.Second))
	if err = conn.WriteMessage(websocket.TextMessage, []byte("hello")); err != nil {
		t.Fatal(err)
	}
	kind, data, err := conn.ReadMessage()
	if err != nil || kind != websocket.TextMessage || string(data) != "hello" {
		t.Fatalf("plugin frame changed: %d %s %v", kind, data, err)
	}
	if err = conn.WriteMessage(websocket.TextMessage, []byte("state")); err != nil {
		t.Fatal(err)
	}
	if _, data, err = conn.ReadMessage(); err != nil || string(data) != "true" {
		t.Fatalf("port.readyState === 1 is %s, %v", data, err)
	}
	foreign, denied, denialErr := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http")+"/plugin/private/"+p.Name+"/socket", http.Header{"Origin": []string{"https://foreign.invalid"}, "Sec-Fetch-Site": []string{"cross-site"}})
	if foreign != nil {
		foreign.Close()
	}
	if denied != nil {
		denied.Body.Close()
	}
	if denialErr == nil || denied == nil || denied.StatusCode != 400 {
		t.Fatalf("service origin admission changed: %+v %v", denied, denialErr)
	}
	cancel()
	_ = conn.SetReadDeadline(time.Now().Add(3 * time.Second))
	if _, _, err = conn.ReadMessage(); err == nil {
		t.Fatal("plugin cancellation did not close websocket")
	}
	done := make(chan error, 1)
	go func() { _, err := io.ReadAll(response.Body); done <- err }()
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("plugin cancellation did not close SSE")
	}
}

// TestPluginServiceStreamResponse 验证 response.body.stream：第一块数据到达时响应已经在传输（没有等整个流
// 读完才一次性写出），第二块要等插件自己（通过一个暴露给脚本的 Promise）决定产出才会出现。
func TestPluginServiceStreamResponse(t *testing.T) {
	p, cancel := newServiceTestPlugin(t, `globalThis.siyuan={server:{private:{http:{handler:(r)=>{
		let pulled = false;
		const stream = new ReadableStream({
			start(controller) { controller.enqueue(new Uint8Array([102,105,114,115,116,45])); },
			pull(controller) {
				if (!pulled) { pulled = true; return; }
				return __secondChunkReady().then(() => {
					controller.enqueue(new Uint8Array([115,101,99,111,110,100]));
					controller.close();
				});
			},
		});
		return {statusCode: 200, headers: {"X-Stream": ["yes"]}, body: {stream: {contentType: "text/plain", stream}}};
	}}}}};`)
	defer cancel()

	var resolveSecondChunk func(any) error
	if _, err := p.worker.RunSync(func(rt *goja.Runtime) (any, error) {
		return nil, rt.Set("__secondChunkReady", func(goja.FunctionCall) goja.Value {
			promise, resolve, _ := rt.NewPromise()
			resolveSecondChunk = resolve
			return rt.ToValue(promise)
		})
	}); err != nil {
		t.Fatalf("expose __secondChunkReady: %v", err)
	}

	engine := gin.New()
	engine.Any("/plugin/private/:name/*path", serviceTestHandler)
	server := httptest.NewServer(engine)
	defer server.Close()

	response, err := http.Get(server.URL + "/plugin/private/" + p.Name + "/chunks")
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	if response.StatusCode != 200 || response.Header.Get("X-Stream") != "yes" || response.Header.Get("Content-Type") != "text/plain" {
		t.Fatalf("stream response headers changed: %d %v", response.StatusCode, response.Header)
	}

	first := make([]byte, 6)
	if _, err = io.ReadFull(response.Body, first); err != nil || string(first) != "first-" {
		t.Fatalf("first chunk changed: %q %v", first, err)
	}

	// 这时候第二块还没有被放行；用一个短超时确认连接仍然卡在第一块之后，证明不是整体缓冲后一次性写出的。
	readSecond := make(chan []byte, 1)
	go func() {
		buf := make([]byte, 6)
		if _, readErr := io.ReadFull(response.Body, buf); readErr == nil {
			readSecond <- buf
		}
	}()
	select {
	case <-readSecond:
		t.Fatal("second chunk arrived before the plugin produced it")
	case <-time.After(100 * time.Millisecond):
	}

	if _, err := p.worker.RunSync(func(rt *goja.Runtime) (any, error) {
		return nil, resolveSecondChunk(goja.Undefined())
	}); err != nil {
		t.Fatalf("resolve __secondChunkReady: %v", err)
	}

	select {
	case second := <-readSecond:
		if string(second) != "second" {
			t.Fatalf("second chunk changed: %q", second)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("timed out waiting for the second chunk after it was produced")
	}

	rest, err := io.ReadAll(response.Body)
	if err != nil || len(rest) != 0 {
		t.Fatalf("stream response did not end after close(): %q %v", rest, err)
	}
}

// serviceTestEval 在插件的事件循环上求值 script 并导出结果；3 秒内没有完成说明事件循环被阻塞。
func serviceTestEval(t *testing.T, p *KernelPlugin, script string) any {
	t.Helper()
	result := make(chan any, 1)
	go func() {
		value, err := p.worker.RunSync(func(rt *goja.Runtime) (any, error) {
			value, err := rt.RunString(script)
			if err != nil {
				return nil, err
			}
			return value.Export(), nil
		})
		if err != nil {
			value = err
		}
		result <- value
	}()
	select {
	case value := <-result:
		if err, ok := value.(error); ok {
			t.Fatalf("evaluate %q: %v", script, err)
		}
		return value
	case <-time.After(3 * time.Second):
		t.Fatalf("plugin event loop did not respond while evaluating %q", script)
	}
	return nil
}

// TestPluginServiceStreamResponseQueuedChunksAndStatus 验证插件在 start() 中一次性入队多块数据时，响应既不会卡住
// 请求，也不会卡住插件的事件循环，并且使用插件指定的状态码，没有任何数据块的空流也不例外。
func TestPluginServiceStreamResponseQueuedChunksAndStatus(t *testing.T) {
	p, cancel := newServiceTestPlugin(t, `globalThis.siyuan={server:{private:{http:{handler:(r)=>{
		const count = Number(r.context.path.slice(1));
		const stream = new ReadableStream({
			start(controller) {
				for (let i = 0; i < count; i++) controller.enqueue(new Uint8Array([48 + i]));
				controller.close();
			},
		});
		return {statusCode: 201, body: {stream: {contentType: "text/plain", stream}}};
	}}}}};`)
	defer cancel()

	engine := gin.New()
	engine.Any("/plugin/private/:name/*path", serviceTestHandler)
	server := httptest.NewServer(engine)
	defer server.Close()
	client := &http.Client{Timeout: 5 * time.Second}

	for _, tt := range []struct{ path, want string }{{"/8", "01234567"}, {"/0", ""}} {
		response, err := client.Get(server.URL + "/plugin/private/" + p.Name + tt.path)
		if err != nil {
			t.Fatalf("GET %s: %v", tt.path, err)
		}
		data, err := io.ReadAll(response.Body)
		response.Body.Close()
		if err != nil || response.StatusCode != http.StatusCreated || string(data) != tt.want {
			t.Fatalf("GET %s = %d %q %v, want %d %q", tt.path, response.StatusCode, data, err, http.StatusCreated, tt.want)
		}
		serviceTestEval(t, p, "0")
	}
}

// TestPluginServiceStreamResponseBackpressure 验证客户端不读取响应体时，内核只按写出进度向流拉取数据，插件的
// 事件循环保持可用；客户端断开连接后流被取消。每块 1 MiB，写满连接缓冲区后写出被阻塞，拉取次数随之停止增长。
func TestPluginServiceStreamResponseBackpressure(t *testing.T) {
	p, cancel := newServiceTestPlugin(t, `globalThis.__pulls = 0; globalThis.__cancelled = false;
	globalThis.siyuan={server:{private:{http:{handler:()=>({statusCode: 200, body: {stream: {stream: new ReadableStream({
		pull(controller) { globalThis.__pulls++; controller.enqueue(new Uint8Array(1 << 20)); },
		cancel() { globalThis.__cancelled = true; },
	})}}})}}}};`)
	defer cancel()

	engine := gin.New()
	engine.Any("/plugin/private/:name/*path", serviceTestHandler)
	server := httptest.NewServer(engine)
	defer server.Close()
	client := &http.Client{Timeout: 5 * time.Second}

	response, err := client.Get(server.URL + "/plugin/private/" + p.Name + "/endless")
	if err != nil {
		t.Fatal(err)
	}

	pulls := func() int64 { return serviceTestEval(t, p, "globalThis.__pulls").(int64) }
	deadline := time.Now().Add(3 * time.Second)
	previous := pulls()
	for {
		time.Sleep(200 * time.Millisecond)
		current := pulls()
		if current == previous {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("stream kept being pulled while the client was not reading: %d pulls", current)
		}
		previous = current
	}
	if previous > 64 {
		t.Fatalf("stream was pulled far ahead of the client: %d pulls", previous)
	}

	response.Body.Close()
	for !serviceTestEval(t, p, "globalThis.__cancelled").(bool) {
		if time.Now().After(deadline.Add(3 * time.Second)) {
			t.Fatal("stream was not cancelled after the client disconnected")
		}
		time.Sleep(20 * time.Millisecond)
	}
}

// 插件上下文取消后，等待下一块数据的流式请求必须退出，不依赖客户端断开连接。
func TestPluginServiceStreamResponsePluginStopped(t *testing.T) {
	p, cancel := newServiceTestPlugin(t, `globalThis.siyuan={server:{private:{http:{handler:()=>({
		statusCode: 200,
		body: {stream: {stream: new ReadableStream({
			start(c) { c.enqueue("ready"); },
			pull() { return new Promise(() => {}); },
		}, {highWaterMark: 0})}},
	})}}}};`)
	defer cancel()

	engine := gin.New()
	engine.Any("/plugin/private/:name/*path", serviceTestHandler)
	server := httptest.NewServer(engine)
	defer server.Close()
	client := &http.Client{Timeout: 5 * time.Second}
	response, err := client.Get(server.URL + "/plugin/private/" + p.Name + "/pending")
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	first := make([]byte, 5)
	if _, err = io.ReadFull(response.Body, first); err != nil || string(first) != "ready" {
		t.Fatalf("initial chunk = %q %v", first, err)
	}
	finished := make(chan error, 1)
	go func() {
		_, readErr := io.Copy(io.Discard, response.Body)
		finished <- readErr
	}()
	cancel()
	select {
	case err = <-finished:
		if err == nil {
			t.Fatal("the interrupted response looked complete to the client")
		}
	case <-time.After(time.Second):
		t.Fatal("response remained open after the plugin stopped")
	}
}

// TestPluginServiceFileConfinedToWorkspace 校验插件私有服务只能服务工作空间内的文件。
// https://github.com/siyuan-note/siyuan/security/advisories/GHSA-phmw-4rgv-r4xv
func TestPluginServiceFileConfinedToWorkspace(t *testing.T) {
	root := newPluginServiceWorkspace(t)
	const secret = "PLUGIN-FILE-DISCLOSURE-SECRET"

	outsideDir := t.TempDir()
	outside := filepath.Join(outsideDir, "secret.txt")
	if err := os.WriteFile(outside, []byte(secret), 0600); err != nil {
		t.Fatal(err)
	}
	inside := filepath.Join(root, "inside.txt")
	if err := os.WriteFile(inside, []byte("inside content"), 0600); err != nil {
		t.Fatal(err)
	}

	request := func(path string) *httptest.ResponseRecorder {
		engine := gin.New()
		engine.Any("/plugin/private/:name/*path", func(c *gin.Context) {
			serviceTestWrite(c, pluginServiceHTTPResponse(nil, c, "test", &HttpResponse{
				StatusCode: 200,
				Body:       &ResponseBody{File: &ResponseFile{Path: path}},
			}))
		})
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, httptest.NewRequest("GET", "/plugin/private/test/file", nil))
		return recorder
	}

	// 控制组：工作空间内的文件照常服务
	recorder := request(inside)
	if "inside content" != recorder.Body.String() || http.StatusOK != recorder.Code {
		t.Fatalf("in-workspace file was not served: %d %q", recorder.Code, recorder.Body.String())
	}

	// 控制组：ResponseFile.Path 的文档示例形式（以工作空间根为基准、带前导斜杠）照常服务
	example := filepath.Join(root, "data", "plugins", "sample", "app", "index.html")
	if err := os.MkdirAll(filepath.Dir(example), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(example, []byte("plugin page"), 0600); err != nil {
		t.Fatal(err)
	}
	recorder = request("/data/plugins/sample/app/index.html")
	if "plugin page" != recorder.Body.String() || http.StatusOK != recorder.Code {
		t.Fatalf("documented leading-slash path was not served: %d %q", recorder.Code, recorder.Body.String())
	}

	for _, tt := range []struct {
		name string
		path string
	}{
		{"absolute path outside the workspace", outside},
		{"relative traversal outside the workspace", strings.Repeat("../", 16) + "etc/hosts"},
		{"workspace escaped by ..", filepath.Join(root, "..", "..", filepath.Base(outsideDir), "secret.txt")},
	} {
		t.Run(tt.name, func(t *testing.T) {
			recorder := request(tt.path)
			if strings.Contains(recorder.Body.String(), secret) {
				t.Fatalf("plugin service served a file outside the workspace: %q", recorder.Body.String())
			}
			if http.StatusNotFound != recorder.Code {
				t.Fatalf("unexpected status %d: %q", recorder.Code, recorder.Body.String())
			}
		})
	}

	// 工作空间内的符号链接指向工作空间外时同样拒绝
	t.Run("symlink pointing outside the workspace", func(t *testing.T) {
		link := filepath.Join(root, "link.txt")
		if err := os.Symlink(outside, link); err != nil {
			// Windows 未开启开发者模式时创建符号链接需要特权，链接解析本身由 model 的用例覆盖
			t.Skipf("symlink is unavailable: %s", err)
		}
		recorder := request(link)
		if strings.Contains(recorder.Body.String(), secret) {
			t.Fatalf("plugin service followed a symlink outside the workspace: %q", recorder.Body.String())
		}
		if http.StatusNotFound != recorder.Code {
			t.Fatalf("unexpected status %d: %q", recorder.Code, recorder.Body.String())
		}
	})
}

func TestPluginServiceInvalidResponseFormat(t *testing.T) {
	p, cancel := newServiceTestPlugin(t, `globalThis.siyuan={server:{private:{http:{handler:()=>({statusCode: "200"})}}}};`)
	defer cancel()
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest("GET", "/plugin/private/"+p.Name+"/value", nil)
	request, err := parseRequest(c)
	if err != nil {
		t.Fatal(err)
	}
	if response, err := p.handleHttpRequest(c, request, AccessScopePrivate); response != nil || err == nil || !strings.Contains(err.Error(), "invalid response format") {
		t.Fatalf("response = %+v, error = %v", response, err)
	}
}

// 流还没有产生数据时，客户端应已收到响应头。
func TestPluginServiceStreamResponseSendsHeadersFirst(t *testing.T) {
	p, cancel := newServiceTestPlugin(t, `globalThis.siyuan={server:{private:{http:{handler:()=>({
		statusCode: 201, body: {stream: {contentType: "text/event-stream", stream: new ReadableStream({})}},
	})}}}};`)
	defer cancel()
	engine := gin.New()
	engine.Any("/plugin/private/:name/*path", serviceTestHandler)
	server := httptest.NewServer(engine)
	defer server.Close()

	ctx, stop := context.WithTimeout(context.Background(), 3*time.Second)
	defer stop()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, server.URL+"/plugin/private/"+p.Name+"/events", nil)
	if err != nil {
		t.Fatal(err)
	}
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatalf("headers did not arrive before the first chunk: %v", err)
	}
	defer response.Body.Close()
	if response.StatusCode != 201 || response.Header.Get("Content-Type") != "text/event-stream" {
		t.Fatalf("stream response headers = %d %v", response.StatusCode, response.Header)
	}
}

// startProxyTest 启动把全部请求代理到 upstream 的服务。
func startProxyTest(t *testing.T, upstream string) (url string) {
	t.Helper()
	engine := gin.New()
	engine.GET("/plugin/private/:name/*path", func(c *gin.Context) {
		serviceTestWrite(c, pluginServiceHTTPResponse(nil, c, "test", &HttpResponse{StatusCode: 200, Body: &ResponseBody{Proxy: &ResponseProxy{URL: upstream}}}))
	})
	server := httptest.NewServer(engine)
	t.Cleanup(server.Close)
	return server.URL + "/plugin/private/test/proxy"
}

// 上游逐步产生的数据应立即转发，不能等到缓冲区写满或响应结束。
func TestPluginServiceProxyForwardsChunksImmediately(t *testing.T) {
	next := make(chan string)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		w.(http.Flusher).Flush()
		for chunk := range next {
			io.WriteString(w, chunk)
			w.(http.Flusher).Flush()
		}
	}))
	defer upstream.Close()
	stopUpstream := sync.OnceFunc(func() { close(next) })
	defer stopUpstream()

	ctx, stop := context.WithTimeout(context.Background(), 5*time.Second)
	defer stop()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, startProxyTest(t, upstream.URL), nil)
	if err != nil {
		t.Fatal(err)
	}
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatalf("headers did not arrive before the first chunk: %v", err)
	}
	defer response.Body.Close()
	for _, chunk := range []string{"data: 1\n\n", "data: 2\n\n"} {
		next <- chunk
		received := make([]byte, len(chunk))
		if _, err = io.ReadFull(response.Body, received); err != nil || string(received) != chunk {
			t.Fatalf("received %q, %v, want %q before the next chunk", received, err, chunk)
		}
	}
	stopUpstream()
	if rest, err := io.ReadAll(response.Body); err != nil || len(rest) != 0 {
		t.Fatalf("proxied response ended with %q, %v", rest, err)
	}
}

// 处理函数把客户端的请求头交给代理时，客户端得到的内容只压缩一次；内核不压缩响应时，上游的压缩结果原样转发。
func TestPluginServiceProxyCompressesOnce(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Accept-Encoding") != "gzip" {
			io.WriteString(w, "content")
			return
		}
		w.Header().Set("Content-Encoding", "gzip")
		writer := stdgzip.NewWriter(w)
		io.WriteString(writer, "content")
		writer.Close()
	}))
	defer upstream.Close()
	for _, compress := range []bool{true, false} {
		engine := gin.New()
		if compress {
			engine.Use(gzip.Gzip(gzip.DefaultCompression))
		}
		engine.GET("/", func(c *gin.Context) {
			writeProxyResponse(c, &ResponseProxy{URL: upstream.URL, Headers: c.Request.Header})
		})
		server := httptest.NewServer(engine)
		response, err := http.Get(server.URL) // 发送 Accept-Encoding: gzip 并解压一次
		if err != nil {
			t.Fatal(err)
		}
		content, err := io.ReadAll(response.Body)
		response.Body.Close()
		server.Close()
		if err != nil || string(content) != "content" || !response.Uncompressed {
			t.Errorf("kernel compression %v: received %q, %v, compressed %v", compress, content, err, response.Uncompressed)
		}
	}
}

func TestPluginServiceProxyReusesConnections(t *testing.T) {
	var connections sync.Map
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		connections.Store(r.RemoteAddr, true)
		io.WriteString(w, "done")
	}))
	defer upstream.Close()
	defer proxyHTTPClient.CloseIdleConnections()
	target := startProxyTest(t, upstream.URL)
	for range 10 {
		response, err := http.Get(target)
		if err != nil {
			t.Fatal(err)
		}
		body, err := io.ReadAll(response.Body)
		response.Body.Close()
		if err != nil || string(body) != "done" {
			t.Fatalf("proxied response = %q, %v", body, err)
		}
		time.Sleep(5 * time.Millisecond) // 读完响应体之后，连接稍后才放回空闲池
	}
	count := 0
	connections.Range(func(any, any) bool { count++; return true })
	if count > 3 {
		t.Fatalf("10 sequential requests used %d upstream connections", count)
	}
}

// HEAD 的响应头到达后上游可能仍在处理该请求，它的连接不能交给后续的请求。
func TestPluginServiceProxyHeadDoesNotDelayNextRequest(t *testing.T) {
	finished := make(chan struct{})
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodHead {
			w.(http.Flusher).Flush()
			<-finished
			return
		}
		io.WriteString(w, "done")
	}))
	defer upstream.Close()
	defer proxyHTTPClient.CloseIdleConnections()
	engine := gin.New()
	engine.Any("/proxy", func(c *gin.Context) {
		writeProxyResponse(c, &ResponseProxy{URL: upstream.URL})
	})
	server := httptest.NewServer(engine)
	defer server.Close()
	defer close(finished) // 先结束仍在处理的请求，否则 Close 不会返回

	client := &http.Client{Timeout: 3 * time.Second}
	for range 3 {
		response, err := client.Head(server.URL + "/proxy")
		if err != nil {
			t.Fatal(err)
		}
		response.Body.Close()
		if response, err = client.Get(server.URL + "/proxy"); err != nil {
			t.Fatalf("request after HEAD: %v", err)
		}
		body, err := io.ReadAll(response.Body)
		response.Body.Close()
		if err != nil || string(body) != "done" {
			t.Fatalf("request after HEAD = %q, %v", body, err)
		}
	}
}

// HEAD 没有响应体，流应被取消，处理函数应立即返回，同一连接上的下一个请求不必等待。
func TestPluginServiceHeadCancelsStream(t *testing.T) {
	p, cancel := newServiceTestPlugin(t, `
		globalThis.cancelled = 0;
		globalThis.siyuan={server:{private:{http:{handler:()=>({statusCode: 200, body: {stream: {
			contentType: "text/event-stream", stream: new ReadableStream({cancel() { cancelled++; }}),
		}}})}}}};`)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		w.(http.Flusher).Flush()
		<-r.Context().Done()
	}))
	defer upstream.Close()
	engine := gin.New()
	engine.Any("/plugin/private/:name/*path", serviceTestHandler)
	engine.Any("/proxy", func(c *gin.Context) {
		writeProxyResponse(c, &ResponseProxy{URL: upstream.URL, Method: http.MethodGet})
	})
	server := httptest.NewServer(engine)
	defer server.Close()
	defer upstream.CloseClientConnections() // 失败时先结束仍在等待的请求，否则 Close 不会返回
	defer cancel()

	client := &http.Client{Timeout: 3 * time.Second, Transport: &http.Transport{MaxConnsPerHost: 1}}
	defer client.CloseIdleConnections()
	for _, path := range []string{"/plugin/private/" + p.Name + "/events", "/proxy"} {
		for i := range 3 {
			response, err := client.Head(server.URL + path)
			if err != nil {
				t.Fatalf("%s request %d: %v", path, i, err)
			}
			response.Body.Close()
			if response.StatusCode != 200 || response.Header.Get("Content-Type") != "text/event-stream" {
				t.Fatalf("%s response = %d %v", path, response.StatusCode, response.Header)
			}
		}
	}
	if cancelled := serviceTestEval(t, p, `cancelled`); cancelled != int64(3) {
		t.Fatalf("%v of 3 streams were cancelled", cancelled)
	}
}

// 没有声明 Content-Type 时仍由标准库根据第一块数据判断。
func TestPluginServiceDetectsUndeclaredContentType(t *testing.T) {
	p, cancel := newServiceTestPlugin(t, `globalThis.siyuan={server:{private:{http:{handler:()=>({statusCode: 200, body: {stream: {
		stream: new ReadableStream({start(controller) { controller.enqueue("<!DOCTYPE html><p>text</p>"); controller.close(); }}),
	}}})}}}};`)
	defer cancel()
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header()["Content-Type"] = nil
		w.(http.Flusher).Flush() // 长度未知
		io.WriteString(w, "\x89PNG\x0D\x0A\x1A\x0A")
	}))
	defer upstream.Close()
	engine := gin.New()
	engine.Any("/plugin/private/:name/*path", serviceTestHandler)
	server := httptest.NewServer(engine)
	defer server.Close()
	for url, want := range map[string]string{
		server.URL + "/plugin/private/" + p.Name + "/page": "text/html; charset=utf-8",
		startProxyTest(t, upstream.URL):                    "image/png",
	} {
		response, err := http.Get(url)
		if err != nil {
			t.Fatal(err)
		}
		response.Body.Close()
		if got := response.Header.Get("Content-Type"); got != want {
			t.Errorf("%s Content-Type = %q, want %q", url, got, want)
		}
	}
}

// startServiceRuntimeTest 按正式流程启动插件并注册到管理器，返回插件与其私有服务的地址。
func startServiceRuntimeTest(t *testing.T, script string) (p *KernelPlugin, url string) {
	t.Helper()
	setRuntimeTestWorkspace(t)
	p = startRuntimeTestPlugin(t, script)
	GetManager().plugins.Store(p.Name, p)
	t.Cleanup(func() { GetManager().plugins.Delete(p.Name) })
	engine := gin.New()
	engine.Any("/plugin/private/:name/*path", serviceTestHandler)
	server := httptest.NewServer(engine)
	t.Cleanup(func() {
		server.CloseClientConnections()
		server.Close()
	})
	return p, server.URL + "/plugin/private/" + p.Name
}

func TestPluginServiceSocketSendTypes(t *testing.T) {
	p, url := startServiceRuntimeTest(t, `
		globalThis.outcome = new Promise((resolve) => {
			siyuan.server.private.ws.handler = (r) => { r.port.onopen = () => resolve((`+webSocketSendScript+`)(r.port)); };
		});
	`)
	conn, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(url, "http")+"/socket", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	received := make(chan string, 64)
	go func() {
		for {
			kind, data, readErr := conn.ReadMessage()
			if readErr != nil {
				received <- readErr.Error()
				return
			}
			received <- fmt.Sprintf("%d %q", kind, data)
		}
	}()
	checkWebSocketSends(t, evalRuntimeTestAsync(t, p, `outcome`), received)
}

func TestPluginServiceSocketControlFramesUseCallArguments(t *testing.T) {
	_, url := startServiceRuntimeTest(t, `
		siyuan.server.private.ws.handler = (r) => { r.port.onopen = () => {
			r.port.ping("ping 1"); r.port.ping("ping 2"); r.port.pong("pong 1"); r.port.pong("pong 2");
			r.port.close(3001, "bye");
			// 参数所在的栈位置在方法返回后会被之后的调用覆盖。
			((...values) => values.join())("x", "y", "z");
		}; };
	`)
	conn, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(url, "http")+"/socket", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	var received []string
	record := func(data string) error {
		received = append(received, data)
		return nil
	}
	conn.SetPingHandler(record)
	conn.SetPongHandler(record)
	_ = conn.SetReadDeadline(time.Now().Add(5 * time.Second))
	_, _, err = conn.ReadMessage()
	if got := strings.Join(received, ","); got != "ping 1,ping 2,pong 1,pong 2" {
		t.Errorf("control frames = %s", got)
	}
	if !websocket.IsCloseError(err, 3001) || !strings.HasSuffix(err.Error(), "bye") {
		t.Errorf("close = %v, want code 3001 and reason bye", err)
	}
}

func TestPluginServiceRawDataTypes(t *testing.T) {
	_, url := startServiceRuntimeTest(t, `
		const bytes = new Uint8Array([0, 1, 127, 128, 200, 255]);
		const values = {
			subarray: () => bytes.subarray(3, 5), uint16: () => new Uint16Array(bytes.buffer, 2, 2),
			view: () => new DataView(bytes.buffer, 4, 2), buffer: () => Buffer.from(bytes.buffer, 1, 3),
			arrayBuffer: () => bytes.buffer, blob: () => new Blob([bytes.subarray(4)]), string: () => "é",
			numbers: () => [0, 200], empty: () => new Uint8Array(0),
			changed: () => { const data = bytes.slice(); setTimeout(() => data.fill(9), 0); return data; },
		};
		const reused = {statusCode: 200, body: {raw: {contentType: "a/b", data: bytes.subarray(3)}}};
		siyuan.server.private.http.handler = (r) => {
			const name = r.context.path.slice(1);
			return name === "reused" ? reused : {statusCode: 200, body: {raw: {contentType: "a/b", data: values[name]()}}};
		};
	`)
	for _, test := range []struct{ name, want string }{
		{"subarray", "\x80\xc8"}, {"uint16", "\x7f\x80\xc8\xff"}, {"view", "\xc8\xff"}, {"buffer", "\x01\x7f\x80"},
		{"arrayBuffer", "\x00\x01\x7f\x80\xc8\xff"}, {"blob", "\xc8\xff"}, {"string", "é"}, {"numbers", "\x00\xc8"}, {"empty", ""},
		{"changed", "\x00\x01\x7f\x80\xc8\xff"}, {"reused", "\x80\xc8\xff"}, {"reused", "\x80\xc8\xff"},
	} {
		response, err := http.Get(url + "/" + test.name)
		if err != nil {
			t.Fatal(err)
		}
		body, err := io.ReadAll(response.Body)
		response.Body.Close()
		if err != nil || response.StatusCode != 200 || string(body) != test.want {
			t.Errorf("%s = %d %q, %v, want %q", test.name, response.StatusCode, body, err, test.want)
		}
	}
}

// startServiceTestServer 以与内核相同的异常恢复与压缩中间件启动插件私有服务，返回插件的服务地址。
func startServiceTestServer(t *testing.T, p *KernelPlugin) (url string) {
	t.Helper()
	engine := gin.New()
	engine.Use(model.Recover, gzip.Gzip(gzip.DefaultCompression))
	engine.Any("/plugin/private/:name/*path", serviceTestHandler)
	server := httptest.NewServer(engine)
	t.Cleanup(func() {
		server.CloseClientConnections()
		server.Close()
	})
	return server.URL + "/plugin/private/" + p.Name
}

// 处理函数发送事件后立即关闭连接时，客户端应收到全部事件，响应正常结束。
func TestPluginServiceEventStreamCloseOverHTTP(t *testing.T) {
	p, cancel := newServiceTestPlugin(t, `globalThis.siyuan={server:{private:{es:{handler:(r)=>{
		for (let i = 0; i < 200; i++) r.port.send({data: i});
		r.port.close();
	}}}}};`)
	defer cancel()
	service := startServiceTestServer(t, p)
	var want strings.Builder
	for i := range 200 {
		want.WriteString("data:" + strconv.Itoa(i) + "\n\n")
	}
	for _, compressed := range []bool{false, true} {
		client := &http.Client{Timeout: 5 * time.Second, Transport: &http.Transport{DisableCompression: !compressed}}
		request, err := http.NewRequest(http.MethodGet, service+"/events", nil)
		if err != nil {
			t.Fatal(err)
		}
		request.Header.Set("Accept", "text/event-stream")
		response, err := client.Do(request)
		if err != nil {
			t.Fatal(err)
		}
		body, err := io.ReadAll(response.Body)
		response.Body.Close()
		client.CloseIdleConnections()
		if err != nil || string(body) != want.String() {
			t.Fatalf("compressed %t: received %d bytes, want %d, %v", compressed, len(body), want.Len(), err)
		}
	}
}

// 处理函数成功后立即发送响应头，在此之前失败时以错误状态回应；已经写出部分响应后中断时，客户端收到此前的事件，随后读取失败。
func TestPluginServiceEventStreamEndings(t *testing.T) {
	const script = `globalThis.siyuan={server:{private:{es:{handler:({port, context})=>{
		const events = () => { for (let i = 0; i < 3; i++) port.send({data: i}); };
		const later = () => new Promise((resolve) => setTimeout(resolve, 20));
		const pending = () => { globalThis.waiting = true; return new Promise(() => {}); };
		const fail = () => { throw new Error("denied"); };
		return {
			"idle": () => {}, "events": events, "close": () => port.close(),
			"throw": fail, "wait, throw": () => later().then(fail),
			"events, throw": () => { events(); fail(); },
			"wait, events, throw": async () => { await later(); events(); await later(); fail(); },
			"events, close, throw": () => { events(); port.close(); fail(); },
			"close, throw": () => { port.close(); fail(); },
			"pending": pending, "close, pending": () => { port.close(); return pending(); },
		}[context.path.slice(1)]();
	}}}}};`
	const events = "data:0\n\ndata:1\n\ndata:2\n\n"
	for _, tt := range []struct {
		handler     string
		stop        bool // 收到 body 后停止插件；没有响应头时在处理函数开始等待后停止
		status      int
		body        string
		interrupted bool
	}{
		{"close", false, 200, "", false},
		{"throw", false, 500, "", false},
		{"wait, throw", false, 500, "", false},
		{"events, throw", false, 200, events, true},
		{"wait, events, throw", false, 200, events, true},
		{"events, close, throw", false, 200, events, false},
		{"close, throw", false, 500, "", false},
		{"idle", true, 200, "", true},
		{"events", true, 200, events, true},
		{"pending", true, 503, "", false},
		{"close, pending", false, 200, "", false},
	} {
		for _, compressed := range []bool{false, true} {
			t.Run(fmt.Sprintf("%s, stop %t, compressed %t", tt.handler, tt.stop, compressed), func(t *testing.T) {
				p, stop := newServiceTestPlugin(t, script)
				service := startServiceTestServer(t, p)
				client := &http.Client{Timeout: 5 * time.Second, Transport: &http.Transport{DisableCompression: !compressed}}
				defer client.CloseIdleConnections()
				request, err := http.NewRequest(http.MethodGet, service+"/"+url.PathEscape(tt.handler), nil)
				if err != nil {
					t.Fatal(err)
				}
				request.Header.Set("Accept", "text/event-stream")
				if tt.status == 503 {
					go func() {
						waitRuntimeTest(t, "handler", func() bool { return serviceTestEval(t, p, "globalThis.waiting === true") == true })
						stop()
					}()
				}
				response, err := client.Do(request)
				if err != nil {
					t.Fatal(err)
				}
				defer response.Body.Close()
				contentType := "text/event-stream;charset=utf-8"
				if tt.status != 200 {
					contentType = "text/plain; charset=utf-8"
				}
				if got := response.Header.Get("Content-Type"); response.StatusCode != tt.status || got != contentType {
					t.Errorf("response = %d %q, want %d %q", response.StatusCode, got, tt.status, contentType)
				}
				if tt.status != 200 {
					body, err := io.ReadAll(response.Body)
					if err != nil || !strings.HasPrefix(string(body), "[plugin:"+p.Name+"] ") {
						t.Errorf("body = %q, %v", body, err)
					}
					return
				}
				body := make([]byte, len(tt.body))
				if _, err = io.ReadFull(response.Body, body); err != nil || string(body) != tt.body {
					t.Fatalf("body = %q, %v, want %q", body, err, tt.body)
				}
				if tt.stop {
					stop()
				}
				if rest, err := io.ReadAll(response.Body); len(rest) != 0 || (err != nil) != tt.interrupted || os.IsTimeout(err) {
					t.Errorf("the events were followed by %q, %v, want interrupted %t", rest, err, tt.interrupted)
				}
			})
		}
	}
}

// serviceTestSlowListener 模拟接收缓慢的客户端：超过 512 字节的写入在 resume 关闭或连接断开前阻塞，握手响应不受影响。
type serviceTestSlowListener struct {
	net.Listener
	blocked chan struct{} // 有写入被阻塞时可接收
	resume  chan struct{}
}

type serviceTestSlowConn struct {
	net.Conn
	listener *serviceTestSlowListener
	closed   chan struct{}
	once     sync.Once
}

func (l *serviceTestSlowListener) Accept() (net.Conn, error) {
	conn, err := l.Listener.Accept()
	if err != nil {
		return nil, err
	}
	return &serviceTestSlowConn{Conn: conn, listener: l, closed: make(chan struct{})}, nil
}

func (c *serviceTestSlowConn) Write(data []byte) (int, error) {
	if len(data) > 512 {
		select {
		case c.listener.blocked <- struct{}{}:
		default:
		}
		select {
		case <-c.listener.resume:
		case <-c.closed:
		}
	}
	return c.Conn.Write(data)
}

func (c *serviceTestSlowConn) Close() error {
	c.once.Do(func() { close(c.closed) })
	return c.Conn.Close()
}

// port.close() 之前发送的消息应按顺序全部送达，随后才是关闭帧；客户端接收缓慢时不阻塞事件循环，插件随即停止时也不丢失。
func TestPluginServiceWebSocketCloseDeliversQueuedMessages(t *testing.T) {
	const count = 50
	for _, stop := range []bool{false, true} {
		t.Run(map[bool]string{false: "running", true: "plugin_stopped"}[stop], func(t *testing.T) {
			p, cancel := newServiceTestPlugin(t, `globalThis.settled = []; globalThis.siyuan={server:{private:{ws:{handler:(r)=>{
				globalThis.port = r.port;
				port.onopen = () => {
					for (let i = 0; i < 50; i++) port.send(i + "-".repeat(1024)).then(() => settled.push(i));
				};
			}}}}};`)
			defer cancel()
			engine := gin.New()
			engine.Any("/plugin/private/:name/*path", serviceTestHandler)
			server := httptest.NewUnstartedServer(engine)
			listener := &serviceTestSlowListener{Listener: server.Listener, blocked: make(chan struct{}, 1), resume: make(chan struct{})}
			server.Listener = listener
			server.Start()
			defer server.Close()
			resume := sync.OnceFunc(func() { close(listener.resume) })
			defer resume()

			conn, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http")+"/plugin/private/"+p.Name+"/socket", nil)
			if err != nil {
				t.Fatal(err)
			}
			defer conn.Close()
			_ = conn.SetReadDeadline(time.Now().Add(5 * time.Second))
			sseTestWait(t, listener.blocked, "blocked write")
			// 发送队列被阻塞时，控制帧与关闭都不能占用事件循环。
			serviceTestEval(t, p, `port.ping("p").then(() => settled.push("ping")); port.pong(""); port.close(4001, "bye").then(() => settled.push("close"));
				port.send("late").catch(() => settled.push("rejected")); 0`)
			if state := serviceTestEval(t, p, "port.readyState + ' ' + settled"); state != "2 rejected" {
				t.Fatalf("state after close = %q", state)
			}
			if stop {
				cancel()
			}
			resume()

			pinged := false
			conn.SetPingHandler(func(data string) error { pinged = data == "p"; return nil })
			for i := range count {
				kind, data, err := conn.ReadMessage()
				if want := strconv.Itoa(i) + strings.Repeat("-", 1024); err != nil || kind != websocket.TextMessage || string(data) != want {
					t.Fatalf("message %d = %d %.10q (%d bytes), %v", i, kind, data, len(data), err)
				}
			}
			if _, _, err := conn.ReadMessage(); !websocket.IsCloseError(err, 4001) || !strings.Contains(err.Error(), "bye") || !pinged {
				t.Fatalf("connection ended with %v, pinged %t", err, pinged)
			}
			want := "rejected"
			for i := range count {
				want += "," + strconv.Itoa(i)
			}
			want += ",ping,close"
			for deadline := time.Now().Add(3 * time.Second); ; time.Sleep(5 * time.Millisecond) {
				got := serviceTestEval(t, p, "settled.join()")
				if got == want {
					break
				}
				if time.Now().After(deadline) {
					t.Fatalf("promises settled as %v, want %s", got, want)
				}
			}
		})
	}
}

// dialServiceTestSocket 连接插件服务的 WebSocket，测试结束时断开。
func dialServiceTestSocket(t *testing.T, url string) *websocket.Conn {
	t.Helper()
	conn, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(url, "http"), nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	_ = conn.SetReadDeadline(time.Now().Add(10 * time.Second))
	return conn
}

// waitServiceTestSocketsEnded 等待插件服务的 WebSocket 连接全部结束，不留下 goroutine。
func waitServiceTestSocketsEnded(t *testing.T) {
	t.Helper()
	waitRuntimeTest(t, "the connection to end", func() bool {
		stacks := make([]byte, 4<<20)
		stacks = stacks[:runtime.Stack(stacks, true)]
		return !bytes.Contains(stacks, []byte("handleWebSocketRequest")) && !bytes.Contains(stacks, []byte("gws.(*workerQueue)"))
	})
}

// port.close() 之前的消息与关闭帧都应送达，无论客户端是否仍在发送，也无论处理函数随后是否失败。
func TestPluginServiceSocketCloseReachesClient(t *testing.T) {
	p, url := startServiceRuntimeTest(t, `
		globalThis.received = [];
		siyuan.server.private.ws.handler = ({port, url}) => {
			const end = (count, reason) => {
				for (let i = 0; i < count; i++) port.send("x".repeat(10000));
				port.close(4000, reason);
			};
			switch (url.search) {
				case "sending": port.onmessage = () => { received.push(port.readyState); end(1, "bye"); }; break;
				case "throw": end(100, "bye"); throw new Error("denied");
				case "reject": return Promise.resolve().then(() => { end(100, "bye"); throw new Error("denied"); });
				case "reason": port.onopen = () => end(1, "a" + "多".repeat(60));
			}
		};
	`)
	for _, tt := range []struct {
		name, reason string
		count        int
	}{{"sending", "bye", 1}, {"throw", "bye", 100}, {"reject", "bye", 100}, {"reason", "a" + strings.Repeat("多", 40), 1}} {
		t.Run(tt.name, func(t *testing.T) {
			conn := dialServiceTestSocket(t, url+"/socket?"+tt.name)
			if tt.name == "sending" {
				// 写入量超过连接的缓冲区，服务端立即断开时写入必然失败，已经到达的数据随之丢失。
				for data := make([]byte, 1000); len(data) < 4000; data = append(data, 0) {
					if err := conn.WriteMessage(websocket.BinaryMessage, data); err != nil {
						t.Errorf("write: %v", err)
						break
					}
				}
			}
			messages, err := readWebSocket(conn)
			if want := "websocket: close 4000: " + tt.reason; len(messages) != tt.count || err.Error() != want {
				t.Errorf("received %d messages, %v; want %d, %s", len(messages), err, tt.count, want)
			}
		})
	}
	if got := evalRuntimeTest(t, p, `received.join()`); got != "1" {
		t.Errorf("readyState of the messages received = %s, want no message after close()", got)
	}
}

// 调用 port.close() 之后不能再发送，重复关闭或在连接结束后关闭没有效果，每个 Promise 只完成一次。
func TestPluginServiceSocketCloseIsFinal(t *testing.T) {
	p, url := startServiceRuntimeTest(t, `
		globalThis.log = [];
		siyuan.server.private.ws.handler = ({port}) => {
			const settle = (name, promise) => promise.then(() => log.push(name + " resolved"), (e) => log.push(name + " " + e.message));
			port.onopen = () => {
				settle("send", port.send("last"));
				settle("close", port.close(4000, "bye"));
				log.push("state " + port.readyState);
				settle("ping", port.ping(""));
				settle("pong", port.pong(""));
				settle("send again", port.send("late"));
				settle("close again", port.close(4001));
			};
			port.onerror = () => log.push("error");
			port.onclose = async (e) => {
				log.push(["ended", port.readyState, e.code, e.wasClean].join(" "));
				await settle("close ended", port.close(4002));
				setTimeout(() => log.push("final state " + port.readyState), 0);
			};
		};
	`)
	conn := dialServiceTestSocket(t, url+"/socket")
	if messages, err := readWebSocket(conn); !slices.Equal(messages, []string{"last"}) || !websocket.IsCloseError(err, 4000) {
		t.Errorf("client received %q, %v", messages, err)
	}
	// 客户端已经回应关闭帧，此后只应断开连接：Chromium 把再次收到的关闭帧视为错误。
	if rest, err := io.ReadAll(conn.NetConn()); err != nil || len(rest) != 0 {
		t.Errorf("the close frame was followed by %x, %v", rest, err)
	}
	waitRuntimeTest(t, "onclose", func() bool { return evalRuntimeTest(t, p, `String(log.some((s) => s.startsWith("final")))`) == "true" })
	const closing = " WebSocket is not open (state: 2)"
	want := []string{"close again resolved", "close ended resolved", "close resolved", "ended 3 4000 true", "final state 3", "ping" + closing,
		"pong" + closing, "send again" + closing, "send resolved", "state 2"}
	if got := strings.Split(evalRuntimeTest(t, p, `log.sort().join("\n")`), "\n"); !slices.Equal(got, want) {
		t.Errorf("events = %q\nwant %q", got, want)
	}
}

// 客户端不回应关闭帧或不再接收时，连接在 webSocketCloseTimeout 内断开；插件停止后不超过 servicePortDrainLimit。
func TestPluginServiceSocketCloseWithoutAnswer(t *testing.T) {
	originalTimeout, originalLimit := webSocketCloseTimeout, servicePortDrainLimit
	t.Cleanup(func() { webSocketCloseTimeout, servicePortDrainLimit = originalTimeout, originalLimit })
	for _, name := range []string{"silent", "unread", "stopped"} {
		t.Run(name, func(t *testing.T) {
			webSocketCloseTimeout, servicePortDrainLimit = 100*time.Millisecond, time.Minute
			if name == "stopped" {
				webSocketCloseTimeout, servicePortDrainLimit = time.Minute, 100*time.Millisecond
			}
			p, url := startServiceRuntimeTest(t, `
				globalThis.log = [];
				siyuan.server.private.ws.handler = ({port, url}) => {
					port.onopen = () => {
						port.send(url.search === "unread" ? "x".repeat(16 << 20) : "last").then(() => log.push("sent"), () => log.push("not sent"));
						port.close(4000, "bye").then(() => log.push("closed"));
					};
					port.onerror = () => log.push("error");
					port.onclose = (e) => { log.push(["ended", port.readyState, e.code, e.wasClean].join(" ")); };
				};
			`)
			conn := dialServiceTestSocket(t, url+"/socket?"+name)
			sent := "sent"
			if name == "unread" {
				sent = "not sent"
			} else {
				conn.SetCloseHandler(func(int, string) error { return nil })
				if messages, err := readWebSocket(conn); len(messages) != 1 || !websocket.IsCloseError(err, 4000) {
					t.Errorf("client received %q, %v", messages, err)
				}
			}
			if name == "stopped" {
				p.stop()
			}
			waitServiceTestSocketsEnded(t)
			if name == "stopped" {
				return
			}
			want := []string{"closed", "ended 3 1006 false", "error", sent}
			waitRuntimeTest(t, "events", func() bool { return evalRuntimeTest(t, p, `String(log.length)`) == strconv.Itoa(len(want)) })
			if got := strings.Split(evalRuntimeTest(t, p, `log.sort().join("\n")`), "\n"); !slices.Equal(got, want) {
				t.Errorf("events = %q, want %q", got, want)
			}
		})
	}
}

// port.close() 之后，只要客户端仍在接收就不断开连接，即使总时间超过 webSocketCloseTimeout。
func TestPluginServiceSocketCloseWaitsForSlowClient(t *testing.T) {
	original := webSocketCloseTimeout
	webSocketCloseTimeout = 400 * time.Millisecond
	t.Cleanup(func() { webSocketCloseTimeout = original })
	client, server := net.Pipe()
	defer client.Close()
	conn := &webSocketServerConn{Conn: server}
	conn.beginClose()
	data := bytes.Repeat([]byte("x"), 3<<20)
	start := time.Now()
	received := make(chan int64, 1)
	go func() {
		var total int64
		for total < int64(len(data)) {
			time.Sleep(10 * time.Millisecond)
			n, err := io.CopyN(io.Discard, client, 64*1024)
			total += n
			if err != nil {
				break
			}
		}
		received <- total
	}()
	if n, err := conn.Write(data); n != len(data) || err != nil {
		t.Fatalf("wrote %d of %d bytes, %v", n, len(data), err)
	}
	if elapsed := time.Since(start); elapsed < webSocketCloseTimeout {
		t.Errorf("the client received everything within %s, too fast for this test", elapsed)
	}
	if n := <-received; n != int64(len(data)) {
		t.Errorf("received %d of %d bytes", n, len(data))
	}
	if n, err := conn.Write(data); n != 0 || !os.IsTimeout(err) {
		t.Errorf("wrote %d bytes to a client that no longer reads, %v", n, err)
	}
}

// 调用 port.close() 之前就因客户端不再接收而阻塞的写入，也在时限内结束。
func TestPluginServiceSocketCloseLimitsBlockedWrite(t *testing.T) {
	original := webSocketCloseTimeout
	webSocketCloseTimeout = 50 * time.Millisecond
	t.Cleanup(func() { webSocketCloseTimeout = original })
	client, server := net.Pipe()
	defer client.Close()
	conn := &webSocketServerConn{Conn: server}
	result := make(chan error, 1)
	go func() {
		_, err := conn.Write(make([]byte, 1024))
		result <- err
	}()
	if _, err := io.ReadFull(client, make([]byte, 1)); err != nil {
		t.Fatal(err)
	}
	conn.beginClose()
	select {
	case err := <-result:
		if !os.IsTimeout(err) {
			t.Errorf("write: %v, want a timeout", err)
		}
	case <-time.After(5 * time.Second):
		t.Error("the write is still blocked")
	}
}

// 表单、文件与原始请求体在处理函数中的形态。
func TestPluginServiceRequestBodies(t *testing.T) {
	p, cancel := newServiceTestPlugin(t, `globalThis.siyuan={server:{private:{http:{handler:async (r)=>{
		const {form, data} = r.request.body;
		const result = {data: data && await data.text(), form};
		if (form) {
			for (const files of Object.values(form.files)) {
				for (const file of files) file.data = {text: await file.data.text(), bytes: (await file.data.bytes()).length, buffer: (await file.data.arrayBuffer()).byteLength};
			}
		}
		return {statusCode: 200, body: {string: {format: "%s", values: [JSON.stringify(result)]}}};
	}}}}};`)
	defer cancel()

	var upload bytes.Buffer
	writer := multipart.NewWriter(&upload)
	for _, field := range [][2]string{{"a", "1"}, {"a", "2"}, {"b", ""}} {
		if err := writer.WriteField(field[0], field[1]); err != nil {
			t.Fatal(err)
		}
	}
	for _, content := range []string{"", "text"} {
		part, err := writer.CreateFormFile("f", "f.txt")
		if err != nil {
			t.Fatal(err)
		}
		io.WriteString(part, content)
	}
	writer.Close()
	file := func(content, data string) string {
		return `{"filename":"f.txt","headers":{"Content-Disposition":["form-data; name=\"f\"; filename=\"f.txt\""],"Content-Type":["application/octet-stream"]},"size":` + content + `,"data":` + data + `}`
	}

	const formType = "application/x-www-form-urlencoded"
	multipartForm := `{"data":null,"form":{"values":{"a":["1","2"],"b":[""]},"files":{"f":[` +
		file("0", `{"text":"","bytes":0,"buffer":0}`) + `,` + file("4", `{"text":"text","bytes":4,"buffer":4}`) + `]}}}`
	for _, tt := range []struct{ name, method, contentType, body, want string }{
		{"urlencoded", "POST", formType, "a=1&a=2&b=&c&&d+e=%E6%80%9D+%26", `{"data":"a=1&a=2&b=&c&&d+e=%E6%80%9D+%26","form":{"values":{"a":["1","2"],"b":[""],"c":[""],"d e":["思 &"]},"files":{}}}`},
		{"urlencoded with charset", "PUT", "Application/X-WWW-Form-Urlencoded; charset=UTF-8", "a=1", `{"data":"a=1","form":{"values":{"a":["1"]},"files":{}}}`},
		{"urlencoded delete", "DELETE", formType, "a=1", `{"data":"a=1","form":{"values":{"a":["1"]},"files":{}}}`},
		{"urlencoded malformed", "POST", formType, "a=100%&b=%zz;c=%4&=%41", `{"data":"a=100%&b=%zz;c=%4&=%41","form":{"values":{"":["A"],"a":["100%"],"b":["%zz;c=%4"]},"files":{}}}`},
		{"urlencoded empty", "POST", formType, "", `{"data":"","form":{"values":{},"files":{}}}`},
		{"JSON", "POST", "application/json", `{"a":1}`, `{"data":"{\"a\":1}","form":null}`},
		{"text", "POST", "text/plain", "a=1", `{"data":"a=1","form":null}`},
		{"no type", "POST", "", "a=1", `{"data":"a=1","form":null}`},
		{"empty", "GET", "", "", `{"data":"","form":null}`},
		{"multipart", "POST", writer.FormDataContentType(), upload.String(), multipartForm},
		{"multipart with percent sign in query", "POST", writer.FormDataContentType(), upload.String(), multipartForm},
		{"multipart with semicolon in query", "POST", writer.FormDataContentType(), upload.String(), multipartForm},
	} {
		t.Run(tt.name, func(t *testing.T) {
			query := "q=1"
			if strings.Contains(tt.name, "percent sign") {
				query = "name=100%"
			} else if strings.Contains(tt.name, "semicolon") {
				query = "a=1;b=2"
			}
			engine := gin.New()
			engine.Any("/plugin/private/:name/*path", serviceTestHandler)
			request := httptest.NewRequest(tt.method, "/plugin/private/"+p.Name+"/body", strings.NewReader(tt.body))
			request.URL.RawQuery = query
			if tt.contentType != "" {
				request.Header.Set("Content-Type", tt.contentType)
			}
			recorder := httptest.NewRecorder()
			engine.ServeHTTP(recorder, request)
			var got, want any
			if err := json.Unmarshal(recorder.Body.Bytes(), &got); err != nil {
				t.Fatalf("response %d %s: %v", recorder.Code, recorder.Body, err)
			}
			if err := json.Unmarshal([]byte(tt.want), &want); err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(got, want) {
				t.Fatalf("handler received %s\nwant %s", recorder.Body, tt.want)
			}
		})
	}
}

// 响应体中途失败时，客户端应收到已写出的数据，随后读取失败，而不是正常结束；请求只处理一次。
func TestPluginServiceInterruptedResponse(t *testing.T) {
	p, cancel := newServiceTestPlugin(t, `
		globalThis.calls = 0;
		globalThis.siyuan={server:{private:{http:{handler:(r)=>{
			calls++;
			const url = r.url.query.upstream;
			if (url) return {statusCode: 200, body: {proxy: {url: url[0]}}};
			const contentType = r.context.path === "/early" ? "" : "text/plain";
			let started = r.context.path === "/early";
			return {statusCode: 201, body: {stream: {contentType, stream: new ReadableStream({
				pull(controller) {
					if (!started) { started = true; controller.enqueue("partial"); return; }
					if (r.context.path === "/type") controller.enqueue(1); else controller.error(new Error("broken"));
				},
			})}}};
		}}}}};`)
	defer cancel()
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/plain")
		if r.URL.Path == "/sized" {
			w.Header().Set("Content-Length", "100")
		}
		io.WriteString(w, "partial")
		w.(http.Flusher).Flush()
		panic(http.ErrAbortHandler)
	}))
	defer upstream.Close()
	defer proxyHTTPClient.CloseIdleConnections()
	service := startServiceTestServer(t, p)

	for i, tt := range []struct{ path, body string }{
		{"/error", "partial"}, {"/type", "partial"}, {"/early", ""},
		{"/proxy?upstream=" + upstream.URL + "/chunked", "partial"}, {"/proxy?upstream=" + upstream.URL + "/sized", "partial"},
	} {
		for j, compressed := range []bool{false, true} {
			client := &http.Client{Timeout: 5 * time.Second, Transport: &http.Transport{DisableCompression: !compressed}}
			response, err := client.Get(service + tt.path)
			if err != nil {
				t.Fatalf("GET %s (compressed %t): %v", tt.path, compressed, err)
			}
			body, err := io.ReadAll(response.Body)
			response.Body.Close()
			client.CloseIdleConnections()
			if err == nil || string(body) != tt.body {
				t.Errorf("GET %s (compressed %t) = %d %q, %v", tt.path, compressed, response.StatusCode, body, err)
			}
			if calls, want := serviceTestEval(t, p, "calls"), int64(2*i+j+1); calls != want {
				t.Fatalf("GET %s (compressed %t): handler calls = %v, want %d", tt.path, compressed, calls, want)
			}
		}
	}
}

// 连接提前断开时，siyuan.client.fetch 读取响应体的各种方式都应失败。
func TestClientFetchRejectsInterruptedServiceResponse(t *testing.T) {
	service, cancel := newServiceTestPlugin(t, `globalThis.siyuan={server:{private:{http:{handler:()=>({statusCode: 201, body: {stream: {stream: new ReadableStream({
		pull(controller) {
			if (this.started) controller.error(new Error("broken")); else controller.enqueue("partial");
			this.started = true;
		},
	})}}})}}}};`)
	defer cancel()
	engine := gin.New()
	engine.Use(model.Recover)
	engine.Any("/plugin/private/:name/*path", serviceTestHandler)
	p := startClientFetchTest(t, engine.ServeHTTP)
	settled := runClientFetchScript(t, p, `(async () => {
		const results = [];
		const outcome = async (read) => { try { return "resolved " + await read(); } catch (e) { return "rejected"; } };
		for (const name of ["text", "blob", "arrayBuffer"]) {
			const response = await siyuan.client.fetch("/plugin/private/`+service.Name+`/stream");
			results.push(response.status, await outcome(() => response[name]()));
		}
		const reader = (await siyuan.client.fetch("/plugin/private/`+service.Name+`/stream")).body.getReader();
		results.push(await outcome(async () => (await reader.read()).value.length), await outcome(() => reader.read()));
		return results.join();
	})().then(settle, (e) => settle(String(e)));`)
	if got, want := waitClientFetchSettled(t, settled), "201,rejected,201,rejected,201,rejected,resolved 7,rejected"; got != want {
		t.Fatalf("results = %s, want %s", got, want)
	}
}

// 无法产生响应体时应返回错误，而不是以插件指定的成功状态返回空的响应体。
func TestPluginServiceUnavailableResponseBody(t *testing.T) {
	p, cancel := newServiceTestPlugin(t, `globalThis.siyuan={server:{private:{http:{handler:(r)=>{
		const locked = new ReadableStream({});
		locked.getReader();
		const headers = {"Content-Type": ["application/custom"], "Content-Length": ["3"], "Content-Disposition": ["attachment"]};
		const bodies = {
			"/locked": {stream: {contentType: "text/event-stream", stream: locked}},
			"/missing": {stream: {contentType: "text/event-stream"}},
			"/xml": {data: {type: "XML", data: {a: 1}}},
			"/toml": {data: {type: "TOML", data: [1]}},
		};
		return {statusCode: 201, headers, body: bodies[r.context.path]};
	}}}}};`)
	defer cancel()
	service := startServiceTestServer(t, p)
	for _, path := range []string{"/locked", "/missing", "/xml", "/toml"} {
		response, err := http.Get(service + path)
		if err != nil {
			t.Fatal(err)
		}
		body, err := io.ReadAll(response.Body)
		response.Body.Close()
		if err != nil || response.StatusCode != 500 || !strings.HasPrefix(string(body), "[plugin:"+p.Name+"]") ||
			response.Header.Get("Content-Type") != "text/plain; charset=utf-8" || response.Header.Get("Content-Disposition") != "" {
			t.Errorf("GET %s = %d %v %q, %v", path, response.StatusCode, response.Header, body, err)
		}
	}

	serviceTestEval(t, p, `siyuan.server.private.http.handler = () => ({statusCode: 201, body: {data: {type: "ProtoBuf", data: {a: 1}}}}); 0`)
	response, err := http.Get(service + "/protobuf")
	if err != nil {
		t.Fatal(err)
	}
	body, _ := io.ReadAll(response.Body)
	response.Body.Close()
	if response.StatusCode != 500 || !strings.Contains(string(body), "ProtoBuf") {
		t.Errorf("GET /protobuf = %d %q", response.StatusCode, body)
	}
}
