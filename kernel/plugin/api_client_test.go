// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/http/httptest"
	"net/url"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/dop251/goja"
	"github.com/dop251/goja_nodejs/eventloop"
	"github.com/gorilla/websocket"
	"github.com/imroc/req/v3"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/plugin/abort"
	"github.com/siyuan-note/siyuan/kernel/plugin/formdata"
	"github.com/siyuan-note/siyuan/kernel/plugin/streams"
	"github.com/siyuan-note/siyuan/kernel/util"
)

// startClientFetchTest 启动由 handler 处理请求的内核替身，并返回事件循环已启动的测试插件。
func startClientFetchTest(t *testing.T, handler http.HandlerFunc) *KernelPlugin {
	t.Helper()

	server := httptest.NewServer(handler)
	// 先断开连接，使仍在等待请求上下文的处理函数返回；否则请求未被取消时 Close 会一直等待。
	t.Cleanup(func() {
		server.CloseClientConnections()
		server.Close()
	})

	serverURL, err := url.Parse(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	originalPort := util.ServerPort
	util.ServerPort = serverURL.Port()
	t.Cleanup(func() { util.ServerPort = originalPort })

	ctx, cancel := context.WithCancel(context.Background())
	p := &KernelPlugin{Petal: &model.Petal{Name: "test-client-fetch"}, context: ctx, cancel: cancel}
	loop := eventloop.NewEventLoop()
	p.worker.Start(loop)
	loop.Start()
	t.Cleanup(func() {
		cancel()
		loop.Stop()
	})
	return p
}

// runClientFetchScript 在插件运行时中执行脚本；脚本调用 settle(reason) 报告结果，空字符串表示成功。
func runClientFetchScript(t *testing.T, p *KernelPlugin, script string) <-chan string {
	t.Helper()

	settled := make(chan string, 1)
	_, err := p.worker.RunSync(func(rt *goja.Runtime) (any, error) {
		// 与生产环境一致先启用 AbortController、FormData、Streams 等全局，供脚本中的 init.signal、init.body、
		// response.body 使用。
		abort.Enable(rt)
		p.formDataHost = formdata.Enable(rt)
		p.streamsHost = streams.Enable(rt)

		siyuan := rt.NewObject()
		if injectErr := injectClient(p, rt, siyuan); injectErr != nil {
			return nil, injectErr
		}
		if setErr := rt.Set("siyuan", siyuan); setErr != nil {
			return nil, setErr
		}
		if setErr := rt.Set("settle", func(call goja.FunctionCall) goja.Value {
			settled <- call.Argument(0).String()
			return goja.Undefined()
		}); setErr != nil {
			return nil, setErr
		}
		_, runErr := rt.RunString(script)
		return nil, runErr
	})
	if err != nil {
		t.Fatalf("run fetch script failed: %v", err)
	}
	return settled
}

// waitClientFetchSettled 等待脚本报告结果。
func waitClientFetchSettled(t *testing.T, settled <-chan string) string {
	t.Helper()

	select {
	case reason := <-settled:
		return reason
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for fetch promise")
		return ""
	}
}

// fetchAndSettle 返回以 init 请求 path 并报告结果的脚本。
func fetchAndSettle(path, init string) string {
	return fmt.Sprintf(`siyuan.client.fetch(%q, %s).then(() => settle(""), (e) => settle(String(e)));`, path, init)
}

// setClientFetchDefaultTimeout 在测试期间替换 siyuan.client.fetch 的默认时限。
func setClientFetchDefaultTimeout(t *testing.T, timeout time.Duration) {
	t.Helper()

	original := fetchDefaultTimeout
	fetchDefaultTimeout = timeout
	t.Cleanup(func() { fetchDefaultTimeout = original })
}

// waitForClientGone 在客户端放弃请求前不返回，模拟迟迟不响应的接口。
func waitForClientGone(_ http.ResponseWriter, r *http.Request) {
	<-r.Context().Done()
}

// respondAfter 在 delay 之后才响应；客户端提前放弃时立即返回。
func respondAfter(delay time.Duration) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		select {
		case <-time.After(delay):
			io.WriteString(w, "done")
		case <-r.Context().Done():
		}
	}
}

func TestClientFetchCopiesArrayBufferBody(t *testing.T) {
	received := make(chan []byte, 1)
	p := startClientFetchTest(t, func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		received <- body
	})

	// 请求在脚本修改缓冲区之后才发出，使共享 ArrayBuffer 内存的实现必然发送被修改的内容。
	mutated := make(chan struct{})
	var releaseOnce sync.Once
	release := func() { releaseOnce.Do(func() { close(mutated) }) }
	t.Cleanup(release)
	originalClient := httpClient
	httpClient = req.C().SetTimeout(5 * time.Second).OnBeforeRequest(func(*req.Client, *req.Request) error {
		<-mutated
		return nil
	})
	t.Cleanup(func() { httpClient = originalClient })

	settled := runClientFetchScript(t, p, `
		const body = new Uint8Array([1, 2, 3, 4]);
		siyuan.client.fetch("/echo", {method: "POST", body: body.buffer})
			.then(() => settle(""), (e) => settle(String(e)));
		body.fill(0);
	`)
	release()

	select {
	case body := <-received:
		if !bytes.Equal(body, []byte{1, 2, 3, 4}) {
			t.Fatalf("request body = %v, want the ArrayBuffer content at call time [1 2 3 4]", body)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for fetch request")
	}

	if reason := waitClientFetchSettled(t, settled); reason != "" {
		t.Fatalf("fetch rejected: %s", reason)
	}
}

// multipartRequest 是内核替身收到的 multipart 请求：Content-Type 头与按 Go 的 mime/multipart 解析出的表单。
type multipartRequest struct {
	contentTypes []string
	values       string              // 按字段名排序的 fmt 格式输出
	files        map[string][]string // 同名文件按请求中的顺序排列
	err          error
}

// receiveMultipart 返回解析 multipart 请求并把结果发到 requests 的处理函数；文件以 "文件名|类型|内容" 记录。
func receiveMultipart(requests chan<- multipartRequest) http.HandlerFunc {
	return func(_ http.ResponseWriter, r *http.Request) {
		received := multipartRequest{contentTypes: r.Header.Values("Content-Type")}
		if received.err = r.ParseMultipartForm(1 << 20); received.err == nil {
			received.values = fmt.Sprint(r.MultipartForm.Value)
			received.files = map[string][]string{}
			for name, headers := range r.MultipartForm.File {
				for _, header := range headers {
					file, err := header.Open()
					if err != nil {
						received.err = err
						break
					}
					content, err := io.ReadAll(file)
					file.Close()
					if err != nil {
						received.err = err
						break
					}
					received.files[name] = append(received.files[name],
						header.Filename+"|"+header.Header.Get("Content-Type")+"|"+string(content))
				}
			}
		}
		requests <- received
	}
}

// waitMultipartRequest 等待内核替身收到请求。
func waitMultipartRequest(t *testing.T, requests <-chan multipartRequest) multipartRequest {
	t.Helper()

	select {
	case received := <-requests:
		return received
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for fetch request")
		return multipartRequest{}
	}
}

func TestClientFetchSendsFormDataAsMultipart(t *testing.T) {
	requests := make(chan multipartRequest, 1)
	p := startClientFetchTest(t, receiveMultipart(requests))

	settled := runClientFetchScript(t, p, `
		const body = new FormData();
		body.append("assetsDirPath", "/assets/");
		body.append("file[]", new File(["hello"], "hello.txt", {type: "text/plain"}));
		body.append("file[]", new Blob([new Uint8Array([0, 255])]), "raw.bin");
		siyuan.client.fetch("/api/asset/upload", {method: "POST", body})
			.then(() => settle(""), (e) => settle(String(e)));
	`)

	received := waitMultipartRequest(t, requests)
	if received.err != nil {
		t.Fatalf("parse multipart request: %v (Content-Type %q)", received.err, received.contentTypes)
	}
	if len(received.contentTypes) != 1 || !strings.HasPrefix(received.contentTypes[0], "multipart/form-data; boundary=") {
		t.Fatalf("Content-Type = %q, want a single multipart/form-data type with the generated boundary",
			received.contentTypes)
	}
	if want := "map[assetsDirPath:[/assets/]]"; received.values != want {
		t.Fatalf("form values = %s, want %s", received.values, want)
	}
	want := []string{"hello.txt|text/plain|hello", "raw.bin|application/octet-stream|\x00\xff"}
	if got := received.files["file[]"]; !slices.Equal(got, want) {
		t.Fatalf("form files = %q, want %q", got, want)
	}
	if reason := waitClientFetchSettled(t, settled); reason != "" {
		t.Fatalf("fetch rejected: %s", reason)
	}
}

func TestClientFetchKeepsExplicitContentTypeForFormData(t *testing.T) {
	contentTypes := make(chan []string, 1)
	p := startClientFetchTest(t, func(_ http.ResponseWriter, r *http.Request) {
		contentTypes <- r.Header.Values("Content-Type")
	})

	settled := runClientFetchScript(t, p, `
		const body = new FormData();
		body.append("a", "1");
		const headers = {"content-type": "multipart/form-data; boundary=caller"};
		siyuan.client.fetch("/", {method: "POST", body, headers}).then(() => settle(""), (e) => settle(String(e)));
	`)

	select {
	case got := <-contentTypes:
		if len(got) != 1 || got[0] != "multipart/form-data; boundary=caller" {
			t.Fatalf("Content-Type = %q, want only the caller's value", got)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for fetch request")
	}
	if reason := waitClientFetchSettled(t, settled); reason != "" {
		t.Fatalf("fetch rejected: %s", reason)
	}
}

func TestClientFetchEncodesFormDataAtCallTime(t *testing.T) {
	requests := make(chan multipartRequest, 1)
	p := startClientFetchTest(t, receiveMultipart(requests))

	// fetch 之后的修改与 fetch 位于同一段同步脚本中，请求任务只能在脚本结束后执行，
	// 因此推迟到请求任务里才编码的实现必然发送修改后的内容。
	settled := runClientFetchScript(t, p, `
		const body = new FormData();
		body.append("a", "1");
		siyuan.client.fetch("/", {method: "POST", body}).then(() => settle(""), (e) => settle(String(e)));
		body.set("a", "changed");
		body.append("late", "x");
	`)

	received := waitMultipartRequest(t, requests)
	if received.err != nil {
		t.Fatalf("parse multipart request: %v", received.err)
	}
	if want := "map[a:[1]]"; received.values != want {
		t.Fatalf("form values = %s, want the entries at call time %s", received.values, want)
	}
	if reason := waitClientFetchSettled(t, settled); reason != "" {
		t.Fatalf("fetch rejected: %s", reason)
	}
}

func TestClientFetchResponseBytesAndBlob(t *testing.T) {
	p := startClientFetchTest(t, func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "Image/PNG")
		w.Write([]byte{0x89, 'P', 'N', 'G'})
	})

	// response.blob() 整体读完响应体并认领它；blob 本身不是一次性的，可以反复调用其方法；
	// 响应体被认领后，response 上的另一个数据方法（这里用 bytes()）必须按 bodyUsed 语义拒绝。
	got := waitClientFetchSettled(t, runClientFetchScript(t, p, `
		siyuan.client.fetch("/image").then(async (response) => {
			const blob = await response.blob();
			const bytesFromBlob = Array.from(await blob.bytes());
			const bytesFromBlobAgain = Array.from(new Uint8Array(await blob.arrayBuffer()));
			let secondCallRejected = false;
			try { await response.bytes(); } catch (e) { secondCallRejected = e instanceof TypeError; }
			settle(JSON.stringify([blob.type, bytesFromBlob, bytesFromBlobAgain, secondCallRejected]));
		}).catch((e) => settle(String(e)));
	`))
	if want := `["image/png",[137,80,78,71],[137,80,78,71],true]`; got != want {
		t.Fatalf("response bytes() and blob() = %s, want %s", got, want)
	}
}

// TestClientFetchResponseBodyStreamsChunks 验证 response.body 是真正边到边读的流：第一块数据到达时
// fetch() 已经 resolve，第二块数据要等服务端继续写入才会出现，不是构造响应对象时就已经整体读完。
func TestClientFetchResponseBodyStreamsChunks(t *testing.T) {
	secondChunk := make(chan struct{})
	p := startClientFetchTest(t, func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, "first-")
		w.(http.Flusher).Flush()
		select {
		case <-secondChunk:
		case <-r.Context().Done():
			return
		}
		io.WriteString(w, "second")
	})

	// 必须在运行主脚本之前就把这个 Go 回调挂到 globalThis 上：主脚本是异步的（先等 fetch 的 Promise resolve
	// 再读 body），调用它时才去设置回调会有时间窗口竞争，脚本可能在回调还没挂上去之前就先调用到它。
	// p.worker 的事件循环只有一个 goja.Runtime，这里设置的全局在后续 runClientFetchScript 里仍然可见。
	if _, err := p.worker.RunSync(func(rt *goja.Runtime) (any, error) {
		return nil, rt.Set("__unblockSecondChunk", func(goja.FunctionCall) goja.Value {
			close(secondChunk)
			return goja.Undefined()
		})
	}); err != nil {
		t.Fatalf("expose __unblockSecondChunk: %v", err)
	}

	settled := runClientFetchScript(t, p, `
		siyuan.client.fetch("/chunks").then(async (response) => {
			const reader = response.body.getReader();
			const first = await reader.read();
			const firstBytes = Array.from(first.value);
			__unblockSecondChunk();
			const second = await reader.read();
			const third = await reader.read();
			settle(JSON.stringify([firstBytes, Array.from(second.value), third.done]));
		}, (e) => settle("fetch-rejected:" + String(e))).catch((e) => settle("script-threw:" + String(e)));
	`)

	reason := waitClientFetchSettled(t, settled)
	if want := `[[102,105,114,115,116,45],[115,101,99,111,110,100],true]`; reason != want {
		t.Fatalf("response.body chunks = %s, want %s", reason, want)
	}
}

// TestClientFetchResponseBodyCancelReleasesConnection 验证取消 response.body 的 reader 会关闭底层连接，
// 不需要把响应体读完。
func TestClientFetchResponseBodyCancelReleasesConnection(t *testing.T) {
	serverSawCancellation := make(chan struct{})
	p := startClientFetchTest(t, func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, "first-")
		w.(http.Flusher).Flush()
		<-r.Context().Done() // reader.cancel() 关闭连接后，服务端的请求 context 会被取消
		close(serverSawCancellation)
	})

	settled := runClientFetchScript(t, p, `
		siyuan.client.fetch("/cancel-me").then(async (response) => {
			const reader = response.body.getReader();
			await reader.read();
			await reader.cancel("not interested");
			settle("cancelled");
		}, (e) => settle("fetch-rejected:" + String(e)));
	`)
	if reason := waitClientFetchSettled(t, settled); reason != "cancelled" {
		t.Fatalf("fetch settled with %q, want \"cancelled\"", reason)
	}
	select {
	case <-serverSawCancellation:
	case <-time.After(5 * time.Second):
		t.Fatal("server did not observe the connection closing after reader.cancel()")
	}
}

func TestClientFetchAppliesDefaultTimeout(t *testing.T) {
	setClientFetchDefaultTimeout(t, 50*time.Millisecond)

	for _, init := range []string{"undefined", "{}", "{timeout: undefined}", "{timeout: null}"} {
		t.Run(init, func(t *testing.T) {
			p := startClientFetchTest(t, waitForClientGone)
			reason := waitClientFetchSettled(t, runClientFetchScript(t, p, fetchAndSettle("/pending", init)))
			if !strings.Contains(reason, "timed out after 50ms") {
				t.Fatalf("fetch settled with %q, want the default timeout", reason)
			}
		})
	}
}

func TestClientFetchTimeoutOverridesDefault(t *testing.T) {
	t.Run("shorter", func(t *testing.T) {
		p := startClientFetchTest(t, waitForClientGone)
		reason := waitClientFetchSettled(t, runClientFetchScript(t, p, fetchAndSettle("/pending", "{timeout: 50}")))
		if !strings.Contains(reason, "timed out after 50ms") {
			t.Fatalf("fetch settled with %q, want the request timeout", reason)
		}
	})

	for _, test := range []struct{ name, init string }{
		{"longer", "{timeout: 5000}"},
		{"disabled", "{timeout: 0}"},
	} {
		t.Run(test.name, func(t *testing.T) {
			setClientFetchDefaultTimeout(t, 50*time.Millisecond)
			p := startClientFetchTest(t, respondAfter(200*time.Millisecond))
			if reason := waitClientFetchSettled(t, runClientFetchScript(t, p, fetchAndSettle("/delayed", test.init))); reason != "" {
				t.Fatalf("fetch rejected: %s", reason)
			}
		})
	}
}

// timeout 现在只约束到收到响应头为止：响应头已经到达后，即便响应体一直不来，fetch() 本身也必须 resolve，
// 之后读取响应体不再受这个已经停掉的计时器约束，与浏览器 fetch 的 timeout/AbortSignal 分离语义一致。
func TestClientFetchTimeoutCoversOnlyHeadersNotResponseBody(t *testing.T) {
	p := startClientFetchTest(t, func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, "partial")
		w.(http.Flusher).Flush()
		<-r.Context().Done()
	})

	settled := runClientFetchScript(t, p, `
		siyuan.client.fetch("/stalled", {timeout: 50}).then((response) => {
			const textPromise = response.text();
			const stillPending = new Promise((resolve) => setTimeout(() => resolve("still-pending"), 150));
			Promise.race([textPromise, stillPending]).then(
				(result) => settle("resolved:" + response.status + ":" + result),
				(e) => settle("text-rejected:" + String(e)),
			);
		}, (e) => settle("fetch-rejected:" + String(e)));
	`)
	reason := waitClientFetchSettled(t, settled)
	if want := "resolved:200:still-pending"; reason != want {
		t.Fatalf("fetch settled with %q, want %q (fetch() resolves at headers, and reading the body is not bounded "+
			"by the already-expired timeout)", reason, want)
	}
}

func TestClientFetchRejectsImmediatelyWhenSignalAlreadyAborted(t *testing.T) {
	p := startClientFetchTest(t, func(http.ResponseWriter, *http.Request) {
		t.Error("fetch sent a request although its signal was already aborted")
	})

	reason := waitClientFetchSettled(t, runClientFetchScript(t, p, `
		const controller = new AbortController();
		controller.abort("already gone");
		siyuan.client.fetch("/", {signal: controller.signal}).then(() => settle(""), (e) => settle(String(e)));
	`))
	if reason != "already gone" {
		t.Fatalf("fetch settled with %q, want the signal's reason", reason)
	}
}

func TestClientFetchRejectsWithSignalReasonWhenAbortedMidFlight(t *testing.T) {
	started := make(chan struct{})
	cancelled := make(chan struct{})
	p := startClientFetchTest(t, func(_ http.ResponseWriter, r *http.Request) {
		close(started)
		<-r.Context().Done()
		close(cancelled)
	})

	settled := runClientFetchScript(t, p, `
		const controller = new AbortController();
		siyuan.client.fetch("/pending", {signal: controller.signal, timeout: 0})
			.then(() => settle(""), (e) => settle(String(e)));
		globalThis.__controller = controller;
	`)
	select {
	case <-started:
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for fetch request")
	}

	if _, err := p.worker.RunSync(func(rt *goja.Runtime) (any, error) {
		controller := rt.GlobalObject().Get("__controller")
		fn, _ := goja.AssertFunction(controller.ToObject(rt).Get("abort"))
		_, callErr := fn(controller, rt.ToValue("mid-flight abort"))
		return nil, callErr
	}); err != nil {
		t.Fatalf("controller.abort(): %v", err)
	}

	select {
	case <-cancelled:
	case <-time.After(5 * time.Second):
		t.Fatal("pending request was not cancelled by the signal")
	}
	if reason := waitClientFetchSettled(t, settled); reason != "mid-flight abort" {
		t.Fatalf("fetch settled with %q, want the signal's reason", reason)
	}
}

func TestClientFetchSignalAbortDoesNotMaskUnrelatedCancellation(t *testing.T) {
	// 插件停止（父上下文取消）与 signal 中止是不同的取消来源，前者仍应保留原有的 "context canceled" 行为。
	started := make(chan struct{})
	cancelled := make(chan struct{})
	p := startClientFetchTest(t, func(_ http.ResponseWriter, r *http.Request) {
		close(started)
		<-r.Context().Done()
		close(cancelled)
	})

	settled := runClientFetchScript(t, p, `
		const controller = new AbortController();
		siyuan.client.fetch("/pending", {signal: controller.signal, timeout: 0})
			.then(() => settle(""), (e) => settle(String(e)));
	`)
	select {
	case <-started:
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for fetch request")
	}

	p.cancel()
	select {
	case <-cancelled:
	case <-time.After(5 * time.Second):
		t.Fatal("pending request was not cancelled with the plugin context")
	}
	if reason := waitClientFetchSettled(t, settled); !strings.Contains(reason, "context canceled") {
		t.Fatalf("fetch settled with %q, want cancellation unrelated to the signal", reason)
	}
}

func TestClientFetchRejectsNonAbortSignalInit(t *testing.T) {
	p := startClientFetchTest(t, func(http.ResponseWriter, *http.Request) {
		t.Error("fetch sent a request with an invalid signal")
	})

	for _, signal := range []string{"{}", `"not a signal"`, "123"} {
		reason := waitClientFetchSettled(t, runClientFetchScript(t, p, fetchAndSettle("/", "{signal: "+signal+"}")))
		if !strings.Contains(reason, "signal must be an AbortSignal") {
			t.Errorf("signal %s: fetch settled with %q", signal, reason)
		}
	}
}

func TestClientFetchRejectsInvalidTimeout(t *testing.T) {
	p := startClientFetchTest(t, func(http.ResponseWriter, *http.Request) {
		t.Error("fetch sent a request with an invalid timeout")
	})

	for _, timeout := range []string{"-1", "NaN", "Infinity", "-Infinity", `"1000"`, "true", "{valueOf: () => 1000}", "1000n"} {
		reason := waitClientFetchSettled(t, runClientFetchScript(t, p, fetchAndSettle("/", "{timeout: "+timeout+"}")))
		if !strings.Contains(reason, "timeout must be a non-negative finite number") {
			t.Errorf("timeout %s: fetch settled with %q", timeout, reason)
		}
	}
}

func TestFetchTimeoutOf(t *testing.T) {
	rt := goja.New()
	for _, test := range []struct {
		expression string
		want       time.Duration
	}{
		{"0", 0},
		{"-0", 0},
		{"1500", 1500 * time.Millisecond},
		{"1.5", 1500 * time.Microsecond},
		// 不足 1 纳秒的正数不能变成表示不限时的 0。
		{"1e-9", time.Nanosecond},
		{"1e300", math.MaxInt64},
	} {
		value, err := rt.RunString(test.expression)
		if err != nil {
			t.Fatal(err)
		}
		if got, err := fetchTimeoutOf(value); err != nil || got != test.want {
			t.Errorf("fetchTimeoutOf(%s) = %v, %v; want %v", test.expression, got, err, test.want)
		}
	}
}

func TestClientFetchCancelsPendingRequestWithPluginContext(t *testing.T) {
	started := make(chan struct{})
	cancelled := make(chan struct{})
	p := startClientFetchTest(t, func(_ http.ResponseWriter, r *http.Request) {
		close(started)
		<-r.Context().Done()
		close(cancelled)
	})

	settled := runClientFetchScript(t, p, fetchAndSettle("/pending", "{timeout: 0}"))
	select {
	case <-started:
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for fetch request")
	}

	p.cancel()
	select {
	case <-cancelled:
	case <-time.After(5 * time.Second):
		t.Fatal("pending request was not cancelled with the plugin context")
	}
	if reason := waitClientFetchSettled(t, settled); !strings.Contains(reason, "context canceled") {
		t.Fatalf("fetch settled with %q, want cancellation", reason)
	}
}

func TestClientFetchSharedClientHasNoTimeout(t *testing.T) {
	// 共享客户端的整体超时会截断比它更长的请求时限。
	if timeout := httpClient.GetClient().Timeout; timeout != 0 {
		t.Fatalf("shared client timeout = %v, want 0", timeout)
	}
}

func TestClientFetchReleasesConnectionWhenBodyIsNotRead(t *testing.T) {
	const count = 10
	var handled, released atomic.Int64
	p := startClientFetchTest(t, func(w http.ResponseWriter, r *http.Request) {
		handled.Add(1)
		w.WriteHeader(http.StatusOK)
		w.(http.Flusher).Flush()
		<-r.Context().Done() // 响应体一直没有结束，只有客户端放弃连接才会返回
		released.Add(1)
	})
	settled := runClientFetchScript(t, p, fmt.Sprintf(`
		(async () => {
			for (let i = 0; i < %d; i++) {
				const response = await siyuan.client.fetch("/", {});
				if (!response.ok) { throw new Error("status " + response.status); }
			}
			// 仍被引用的响应不能提前释放。
			globalThis.kept = await siyuan.client.fetch("/", {});
		})().then(() => settle(""), (e) => settle(String(e)));
	`, count))
	if reason := waitClientFetchSettled(t, settled); reason != "" {
		t.Fatal(reason)
	}
	for deadline := time.Now().Add(5 * time.Second); released.Load() < count; time.Sleep(5 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatalf("%d of %d unread responses released", released.Load(), count)
		}
		runtime.GC()
	}
	for range 5 {
		runtime.GC()
		time.Sleep(5 * time.Millisecond)
	}
	if got := released.Load(); got != count || handled.Load() != count+1 {
		t.Fatalf("%d responses released, want only the %d unreachable ones", got, count)
	}
}

// 并发请求结束后保留的空闲连接应足以供下一批同样数量的请求复用；本机请求不协商压缩。
func TestClientFetchReusesConnections(t *testing.T) {
	const parallel, rounds = 20, 5
	var connections, encodings sync.Map
	var batch sync.WaitGroup
	p := startClientFetchTest(t, func(w http.ResponseWriter, r *http.Request) {
		connections.Store(r.RemoteAddr, true)
		encodings.Store(r.Header.Get("Accept-Encoding"), true)
		// 等待同一批请求全部到达，使它们同时占用各自的连接。测试已经失败时不再等待，否则服务器无法关闭。
		arrived := make(chan struct{})
		go func() { batch.Done(); batch.Wait(); close(arrived) }()
		select {
		case <-arrived:
			io.WriteString(w, "done")
		case <-r.Context().Done():
		}
	})
	for range rounds {
		batch.Add(parallel)
		settled := runClientFetchScript(t, p, fmt.Sprintf(`
			Promise.all(Array.from({length: %d}, async () => (await siyuan.client.fetch("/", {})).text()))
				.then(() => settle(""), (e) => settle(String(e)));
		`, parallel))
		if reason := waitClientFetchSettled(t, settled); reason != "" {
			t.Fatal(reason)
		}
		time.Sleep(20 * time.Millisecond) // 读完响应体之后，连接稍后才放回空闲池
	}
	count := func(m *sync.Map) (n int) {
		m.Range(func(any, any) bool { n++; return true })
		return
	}
	if got := count(&connections); got < parallel || got >= 2*parallel {
		t.Fatalf("%d batches of %d requests used %d connections", rounds, parallel, got)
	}
	if _, identity := encodings.Load(""); !identity || count(&encodings) != 1 {
		t.Fatal("loopback requests must not negotiate compression")
	}
}

func TestClientFetchReturnsPlainData(t *testing.T) {
	p := startClientFetchTest(t, func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("X-B", "b")
		w.Header().Set("X-A", "a")
		io.WriteString(w, `{"b":{"d":1,"c":2},"a":[1]}`)
	})
	settled := runClientFetchScript(t, p, plainDataTestScript+`
		siyuan.client.fetch("/").then(async (response) => {
			const data = await response.json();
			const names = Object.keys(response.headers);
			settle(JSON.stringify([names.join() === names.toSorted().join(), names.filter((name) => name.toLowerCase().startsWith("x-")),
				data, plainDataProblems(response.headers), plainDataProblems(data)]));
		}).catch((e) => settle(String(e)));
	`)
	got := strings.ToLower(waitClientFetchSettled(t, settled))
	if want := `[true,["x-a","x-b"],{"b":{"d":1,"c":2},"a":[1]},"",""]`; got != want {
		t.Fatalf("response = %s, want %s", got, want)
	}
}

// receivedBody 是内核替身收到的请求体与 Content-Type。
type receivedBody struct {
	contentType string
	hasType     bool
	body        string
}

// startClientBodyTest 启动记录请求体的内核替身，返回按正式流程启动的插件与执行请求的函数：init 是传给 fetch 的第二个参数，请求被拒绝时
// 返回错误文本。
func startClientBodyTest(t *testing.T, script string) func(init string) (receivedBody, string) {
	t.Helper()

	received := make(chan receivedBody, 1)
	startClientFetchTest(t, func(_ http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		_, hasType := r.Header["Content-Type"]
		received <- receivedBody{contentType: r.Header.Get("Content-Type"), hasType: hasType, body: string(body)}
	})
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, script)
	if _, err := p.worker.RunSync(func(rt *goja.Runtime) (any, error) {
		return nil, rt.Set("detach", func(buffer goja.ArrayBuffer) { buffer.Detach() })
	}); err != nil {
		t.Fatal(err)
	}
	return func(init string) (request receivedBody, rejection string) {
		t.Helper()
		evalRuntimeTest(t, p, fmt.Sprintf(`globalThis.outcome = "";
			siyuan.client.fetch("/echo", %s).then(() => { outcome = "sent"; }, (e) => { outcome = String(e); }); ""`, init))
		waitRuntimeTest(t, "fetch", func() bool { return evalRuntimeTest(t, p, `outcome`) != "" })
		if rejection = evalRuntimeTest(t, p, `outcome`); rejection != "sent" {
			return
		}
		return <-received, ""
	}
}

func TestClientFetchBodyTypes(t *testing.T) {
	fetch := startClientBodyTest(t, `
		const bytes = new Uint8Array([0, 1, 127, 128, 200, 254, 255, 9]);
		const send = (body, headers) => ({method: "POST", body, headers});
		const detached = new Uint8Array([1, 2]);
	`)
	const form = "application/x-www-form-urlencoded;charset=UTF-8"
	for _, test := range []struct {
		name, init, body string
		contentType      string // 空字符串表示不检查：未声明类型时由 HTTP 客户端按内容推断
	}{
		{"Uint8Array", `send(bytes)`, "\x00\x01\x7f\x80\xc8\xfe\xff\x09", ""},
		{"subarray", `send(bytes.subarray(3, 6))`, "\x80\xc8\xfe", ""},
		{"Uint16Array with offset", `send(new Uint16Array(bytes.buffer, 2, 2))`, "\x7f\x80\xc8\xfe", ""},
		{"DataView with offset", `send(new DataView(bytes.buffer, 4, 3))`, "\xc8\xfe\xff", ""},
		{"Buffer", `send(Buffer.from([255, 0, 128]))`, "\xff\x00\x80", ""},
		{"ArrayBuffer", `send(bytes.buffer)`, "\x00\x01\x7f\x80\xc8\xfe\xff\x09", ""},
		{"detached buffer", `(detach(detached.buffer), send(detached))`, "", ""},
		{"empty Uint8Array", `send(new Uint8Array(0))`, "", ""},
		{"Blob", `send(new Blob([bytes.subarray(4, 6), "é"], {type: "Image/PNG"}))`, "\xc8\xfeé", "image/png"},
		{"Blob without type", `send(new Blob(["x"]))`, "x", ""},
		{"File", `send(new File(["f"], "a.csv", {type: "text/csv"}))`, "f", "text/csv"},
		{"Blob with explicit type", `send(new Blob(["x"], {type: "image/png"}), {"content-type": "a/b"})`, "x", "a/b"},
		{"URLSearchParams", `send(new URLSearchParams([["a", "1 2"], ["b", "é&="]]))`, "a=1+2&b=%C3%A9%26%3D", form},
		{"URLSearchParams with explicit type", `send(new URLSearchParams("a=1"), {"Content-Type": "a/b"})`, "a=1", "a/b"},
		{"string", `send("é")`, "é", "text/plain; charset=utf-8"},
		{"empty string", `send("")`, "", ""},
		{"zero", `send(0)`, "0", ""},
		{"false", `send(false)`, "false", ""},
		{"BigInt", `send(12n)`, "12", ""},
		{"array", `send([1, 2])`, "1,2", ""},
		{"object", `send({a: 1})`, "[object Object]", ""},
		{"object with toString", `send({toString: () => "custom"})`, "custom", ""},
	} {
		t.Run(test.name, func(t *testing.T) {
			request, rejection := fetch(test.init)
			if rejection != "" {
				t.Fatalf("fetch rejected: %s", rejection)
			}
			if request.body != test.body {
				t.Errorf("body = %q, want %q", request.body, test.body)
			}
			if test.contentType != "" && request.contentType != test.contentType {
				t.Errorf("Content-Type = %q, want %q", request.contentType, test.contentType)
			}
		})
	}

	for _, body := range []string{"null", "undefined"} {
		if request, rejection := fetch(`send(` + body + `)`); rejection != "" || request.body != "" || request.hasType {
			t.Errorf("body: %s sent %+v, rejection %q, want no body and no Content-Type", body, request, rejection)
		}
	}
}

func TestClientFetchRejectsUnusableBody(t *testing.T) {
	fetch := startClientBodyTest(t, `const send = (body) => ({method: "POST", body});`)
	for _, test := range []struct{ name, init, want string }{
		{"ReadableStream", `send(new ReadableStream())`, "TypeError: a ReadableStream cannot be used as the request body"},
		{"Symbol", `send(Symbol("s"))`, "TypeError: Cannot convert a Symbol value to a string"},
		{"throwing toString", `send({toString() { throw new RangeError("no"); }})`, "RangeError: no"},
	} {
		t.Run(test.name, func(t *testing.T) {
			if _, rejection := fetch(test.init); !strings.HasPrefix(rejection, test.want) {
				t.Fatalf("rejection = %q, want prefix %q", rejection, test.want)
			}
		})
	}
}

func TestClientFetchReadsViewAtCallTime(t *testing.T) {
	fetch := startClientBodyTest(t, `
		const view = new Uint8Array([1, 2, 3]);
		// signal 在请求体之后读取，此时的修改不应影响已经取得的请求体。
		const init = {method: "POST", body: view, get signal() { view.fill(0); return undefined; }};
	`)
	if request, rejection := fetch(`init`); rejection != "" || request.body != "\x01\x02\x03" {
		t.Fatalf("body = %q, rejection %q, want the content at call time", request.body, rejection)
	}
}

// redirectHop 是重定向测试中一台服务器收到的请求。
type redirectHop struct {
	server, method, token, authorization, cookie, proxyAuthorization, referer, custom, body string
}

// credentials 返回请求携带的全部凭据。
func (h redirectHop) credentials() string {
	return h.token + h.authorization + h.cookie + h.proxyAuthorization
}

// startRedirectTest 启动内核替身与另一来源的服务器。请求路径形如 /307/other/302/kernel/end：依次以给定状态码重定向到 other、kernel，
// 最后由 end 处理。hops 返回并清空已收到的请求。
func startRedirectTest(t *testing.T, end http.HandlerFunc) (hops func() []redirectHop) {
	t.Helper()

	var mutex sync.Mutex
	var received []redirectHop
	bases := map[string]string{"kernel": ""}
	handler := func(server string) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			body, _ := io.ReadAll(r.Body)
			mutex.Lock()
			received = append(received, redirectHop{server: server, method: r.Method, token: r.Header.Get(model.XAuthTokenKey),
				authorization: r.Header.Get("Authorization"), cookie: r.Header.Get("Cookie"),
				proxyAuthorization: r.Header.Get("Proxy-Authorization"), referer: r.Header.Get("Referer"),
				custom: r.Header.Get("X-Custom"), body: string(body)})
			mutex.Unlock()

			parts := strings.SplitN(strings.TrimPrefix(r.URL.Path, "/"), "/", 3)
			if len(parts) < 3 {
				end(w, r)
				return
			}
			status, err := strconv.Atoi(parts[0])
			if err != nil {
				t.Errorf("unexpected path %s", r.URL.Path)
				return
			}
			w.Header().Set("Set-Cookie", "session=stored")
			http.Redirect(w, r, bases[parts[1]]+"/"+parts[2], status)
		}
	}
	other := httptest.NewServer(handler("other"))
	t.Cleanup(other.Close)
	bases["other"] = other.URL
	startClientFetchTest(t, handler("kernel"))
	bases["kernel"] = "http://127.0.0.1:" + util.ServerPort

	originalClient := httpClient
	httpClient = newLoopbackHTTPClient()
	t.Cleanup(func() {
		httpClient.GetTransport().CloseIdleConnections()
		httpClient = originalClient
	})
	return func() []redirectHop {
		mutex.Lock()
		defer mutex.Unlock()
		result := received
		received = nil
		return result
	}
}

func TestClientFetchRedirectsWithoutCredentialsToOtherOrigins(t *testing.T) {
	hops := startRedirectTest(t, func(w http.ResponseWriter, _ *http.Request) { io.WriteString(w, "end") })
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, ``)
	for _, test := range []struct {
		path, servers string
		method, body  string // 最后一个请求的方法与请求体
		trusted       int    // 携带凭据的请求数量，这些请求都在最前面
	}{
		{"/301/other/end", "kernel,other", "GET", "", 1},
		{"/302/other/end", "kernel,other", "GET", "", 1},
		{"/303/other/end", "kernel,other", "GET", "", 1},
		{"/307/other/end", "kernel,other", "POST", "data", 1},
		{"/308/other/end", "kernel,other", "POST", "data", 1},
		{"/307/kernel/307/other/end", "kernel,kernel,other", "POST", "data", 2},
		{"/307/other/308/other/end", "kernel,other,other", "POST", "data", 1},
		{"/307/other/302/kernel/end", "kernel,other,kernel", "GET", "", 1},
		{"/307/other/307/kernel/307/kernel/end", "kernel,other,kernel,kernel", "POST", "data", 1},
		{"/302/kernel/end", "kernel,kernel", "GET", "", 2},
		{"/308/kernel/end", "kernel,kernel", "POST", "data", 2},
	} {
		t.Run(test.path, func(t *testing.T) {
			got := evalRuntimeTestAsync(t, p, fmt.Sprintf(`siyuan.client.fetch(%q, {method: "POST", body: "data", headers: {
				Authorization: "Basic YTpi", Cookie: "own=1", "Proxy-Authorization": "Basic Yzpk", "X-Custom": "kept",
			}}).then((r) => r.text())`, test.path+"?query=private"))
			if got != "end" {
				t.Fatalf("fetch = %q, want the final response", got)
			}

			var servers []string
			requests := hops()
			for i, hop := range requests {
				servers = append(servers, hop.server)
				if hop.custom != "kept" {
					t.Errorf("request %d lost the custom header", i)
				}
				if i < test.trusted {
					if hop.token != p.token || hop.authorization == "" || !strings.Contains(hop.cookie, "own=1") {
						t.Errorf("request %d to the kernel lost its credentials: %+v", i, hop)
					}
				} else if hop.credentials() != "" || hop.referer != "" {
					t.Errorf("request %d carries credentials: %+v", i, hop)
				}
			}
			if strings.Join(servers, ",") != test.servers {
				t.Fatalf("requests went to %v, want %s", servers, test.servers)
			}
			if last := requests[len(requests)-1]; last.method != test.method || last.body != test.body {
				t.Errorf("last request = %s %q, want %s %q", last.method, last.body, test.method, test.body)
			}
		})
	}
}

func TestClientEventAndSocketKeepTokenWithinOrigin(t *testing.T) {
	hops := startRedirectTest(t, func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		io.WriteString(w, "data: hello\n\n")
	})
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, ``)
	for _, path := range []string{"/302/other/end", "/307/other/307/kernel/end"} {
		got := evalRuntimeTestAsync(t, p, fmt.Sprintf(`siyuan.client.event(%q).then((es) => new Promise((resolve) => {
			es.onmessage = (e) => { es.close(); resolve(String(e.data)); };
		}))`, path))
		if got != "hello" {
			t.Fatalf("event = %q", got)
		}
		requests := hops()
		if len(requests) < 2 || requests[0].token != p.token {
			t.Fatalf("event requests to %s = %+v", path, requests)
		}
		for i, hop := range requests[1 : strings.Count(path, "30")+1] {
			if hop.credentials() != "" || hop.referer != "" {
				t.Errorf("event request %d for %s carries credentials: %+v", i+1, path, hop)
			}
		}
	}

	// WebSocket 握手不跟随重定向，凭据只发给内核。
	got := evalRuntimeTestAsync(t, p, `siyuan.client.socket("/307/other/end").then((ws) => ws.open()).then(() => "opened", () => "rejected")`)
	if requests := hops(); got != "rejected" || len(requests) != 1 || requests[0].server != "kernel" {
		t.Fatalf("socket = %s, requests %+v", got, requests)
	}
}

func TestURLOrigin(t *testing.T) {
	for _, test := range []struct {
		a, b string
		same bool
	}{
		{"http://127.0.0.1/a", "http://127.0.0.1:80/b", true},
		{"https://Example.com/a", "https://example.com:443/", true},
		{"http://[::1]:6806/", "http://[::1]:6806/x", true},
		{"http://127.0.0.1:6806/", "http://127.0.0.1:6807/", false},
		{"http://127.0.0.1:6806/", "https://127.0.0.1:6806/", false},
		{"http://127.0.0.1:6806/", "http://localhost:6806/", false},
	} {
		a, errA := url.Parse(test.a)
		b, errB := url.Parse(test.b)
		if errA != nil || errB != nil {
			t.Fatal(errA, errB)
		}
		if got := urlOrigin(a) == urlOrigin(b); got != test.same {
			t.Errorf("%s and %s: same origin = %v, want %v", test.a, test.b, got, test.same)
		}
	}
}

func TestClientSocketSendTypes(t *testing.T) {
	received := make(chan string, 64)
	upgrader := websocket.Upgrader{}
	startClientFetchTest(t, func(w http.ResponseWriter, r *http.Request) {
		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			t.Error(err)
			return
		}
		defer conn.Close()
		for {
			kind, data, readErr := conn.ReadMessage()
			if readErr != nil {
				received <- readErr.Error()
				return
			}
			received <- fmt.Sprintf("%d %q", kind, data)
		}
	})
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, ``)
	got := evalRuntimeTestAsync(t, p, `siyuan.client.socket("/ws").then(async (ws) => {
		await ws.open();
		return (`+webSocketSendScript+`)(ws);
	})`)
	checkWebSocketSends(t, got, received)
}

// webSocketSendScript 是用 port 或 socket 的 send() 依次发送各类数据的函数，返回被拒绝的调用的错误。
const webSocketSendScript = `async (target) => {
	const bytes = new Uint8Array([0, 1, 127, 128, 200, 255]);
	const reused = new Uint8Array([1, 2]);
	const pending = [
		target.send("a"), target.send("é"), target.send(""),
		target.send(bytes), target.send(bytes.subarray(3, 5)), target.send(new Uint16Array(bytes.buffer, 2, 1)),
		target.send(new DataView(bytes.buffer, 4, 2)), target.send(Buffer.from([255, 0])), target.send(bytes.buffer),
		target.send(new Blob([bytes.subarray(3)])), target.send(new File(["f"], "f")), target.send(new Uint8Array(0)),
		target.send(reused), target.send(reused.buffer),
	];
	reused.fill(0);
	pending.push(target.send(null), target.send(undefined), target.send(1), target.send(false), target.send([1, 2]),
		target.send({a: 1}), target.send({toString: () => "custom"}));
	const failures = [target.send(), target.send(Symbol("s")), target.send({toString() { throw new RangeError("no"); }})]
		.map((p) => p.then(() => "sent", String));
	await Promise.all(pending);
	const errors = await Promise.all(failures);
	await target.close(3001, "bye");
	return errors.join("\n");
}`

// checkWebSocketSends 核对 webSocketSendScript 的错误与对端收到的消息。
func checkWebSocketSends(t *testing.T, errors string, received <-chan string) {
	t.Helper()
	if want := "TypeError: send() requires the data to be sent\nTypeError: Cannot convert a Symbol value to a string\nRangeError: no"; errors != want {
		t.Errorf("send errors = %q, want %q", errors, want)
	}
	for i, want := range []string{
		`1 "a"`, `1 "é"`, `1 ""`,
		`2 "\x00\x01\x7f\x80\xc8\xff"`, `2 "\x80\xc8"`, `2 "\x7f\x80"`,
		`2 "\xc8\xff"`, `2 "\xff\x00"`, `2 "\x00\x01\x7f\x80\xc8\xff"`,
		`2 "\x80\xc8\xff"`, `2 "f"`, `2 ""`,
		`2 "\x01\x02"`, `2 "\x01\x02"`,
		`1 "null"`, `1 "undefined"`, `1 "1"`, `1 "false"`, `1 "1,2"`,
		`1 "[object Object]"`, `1 "custom"`,
		"websocket: close 3001: bye",
	} {
		select {
		case got := <-received:
			if got != want {
				t.Fatalf("message %d = %s, want %s", i, got, want)
			}
		case <-time.After(5 * time.Second):
			t.Fatalf("timed out waiting for message %d", i)
		}
	}
}

// evalRuntimeTestAsync 在事件循环上执行结果为 Promise 的脚本，返回其完成值或拒绝原因的字符串形式。
func evalRuntimeTestAsync(t *testing.T, p *KernelPlugin, script string) string {
	t.Helper()
	evalRuntimeTest(t, p, `globalThis.settledValue = undefined; (`+script+`).then(
		(value) => { settledValue = [String(value)]; }, (reason) => { settledValue = [String(reason)]; }); ""`)
	waitRuntimeTest(t, "promise", func() bool { return evalRuntimeTest(t, p, `String(settledValue !== undefined)`) == "true" })
	return evalRuntimeTest(t, p, `settledValue[0]`)
}
