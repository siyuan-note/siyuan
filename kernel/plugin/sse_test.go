// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/dop251/goja"
	"github.com/dop251/goja_nodejs/eventloop"
	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/siyuan/kernel/model"
)

func newSSETestPlugin(t *testing.T) (*KernelPlugin, <-chan struct{}, <-chan struct{}) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	loop := eventloop.NewEventLoop()
	p := &KernelPlugin{Petal: &model.Petal{Name: "sse-test"}, context: ctx, cancel: cancel, runtime: loop}
	p.worker.Start(loop)
	opened, closed := make(chan struct{}), make(chan struct{})
	loop.Run(func(rt *goja.Runtime) {
		rt.SetFieldNameMapper(goja.TagFieldNameMapper("json", true))
		if err := rt.Set("notifyOpen", func() { close(opened) }); err != nil {
			t.Fatal(err)
		}
		if err := rt.Set("notifyClose", func() { close(closed) }); err != nil {
			t.Fatal(err)
		}
		if _, err := rt.RunString(`globalThis.siyuan = {server: {private: {es: {handler(request) {
			globalThis.port = request.port;
			port.onopen = notifyOpen;
			port.onclose = notifyClose;
		}}}}};`); err != nil {
			t.Fatal(err)
		}
	})
	loop.Start()
	t.Cleanup(func() {
		cancel()
		stopped := make(chan struct{})
		go func() {
			loop.Terminate()
			close(stopped)
		}()
		sseTestWait(t, stopped, "event loop termination")
	})
	return p, opened, closed
}

func sseTestWait(t *testing.T, done <-chan struct{}, label string) {
	t.Helper()
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatalf("timed out waiting for %s", label)
	}
}

func sseTestRun(t *testing.T, p *KernelPlugin, script string) {
	t.Helper()
	done := make(chan struct{})
	var runErr error
	if err := p.worker.Run(func(rt *goja.Runtime) (any, error) {
		return rt.RunString(script)
	}, func(_ *goja.Runtime, _ any, err error) {
		runErr = err
		close(done)
	}); err != nil {
		t.Fatal(err)
	}
	sseTestWait(t, done, "script completion")
	if runErr != nil {
		t.Fatal(runErr)
	}
}

func startSSETestRequest(t *testing.T, p *KernelPlugin, ctx context.Context, recorder http.ResponseWriter) <-chan struct{} {
	t.Helper()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest("GET", "/events", nil).WithContext(ctx)
	done := make(chan struct{})
	go func() {
		defer close(done)
		if err := p.handleServerSentEventRequest(c, &Request{}, AccessScopePrivate); err != nil && !(err == errPluginStopped && p.stopped()) {
			t.Errorf("SSE request failed: %v", err)
		}
	}()
	return done
}

func TestSSESendAfterStreamClosed(t *testing.T) {
	for _, reason := range []string{"port_close", "client_disconnect", "plugin_stop"} {
		t.Run(reason, func(t *testing.T) {
			p, opened, closed := newSSETestPlugin(t)
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			done := startSSETestRequest(t, p, ctx, httptest.NewRecorder())
			sseTestWait(t, opened, "onopen")
			switch reason {
			case "port_close":
				sseTestRun(t, p, "port.close();")
			case "client_disconnect":
				cancel()
			case "plugin_stop":
				p.cancel()
			}
			sseTestWait(t, done, "SSE request completion")
			sseTestWait(t, closed, "onclose")
			// 连续发送超过通道容量的事件，随后仍应能执行其他脚本。
			sseTestRun(t, p, `for (let i = 0; i < 1024; i++) { port.send({data: "late"}); }`)
			sseTestRun(t, p, "1 + 1;")
		})
	}
}

func TestSSESendBurstPreservesEvents(t *testing.T) {
	p, opened, closed := newSSETestPlugin(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	const count = 64
	recorder := &sseTestRecorder{ResponseRecorder: httptest.NewRecorder(), remaining: count + 1, flushed: make(chan struct{})} // 包括响应头
	done := startSSETestRequest(t, p, ctx, recorder)
	sseTestWait(t, opened, "onopen")
	sseTestRun(t, p, `for (let i = 0; i < 64; i++) {
		port.send({event: "item", id: String(i), retry: 1000, data: "value-" + i});
	}`)

	sseTestWait(t, recorder.flushed, "all events flushed")
	cancel()
	sseTestWait(t, done, "SSE request completion")
	sseTestWait(t, closed, "onclose")
	var expected strings.Builder
	for i := range count {
		fmt.Fprintf(&expected, "id:%d\nevent:item\nretry:1000\ndata:value-%d\n\n", i, i)
	}
	if got := recorder.Body.String(); got != expected.String() {
		t.Fatalf("SSE burst changed: %q, want %q", got, expected.String())
	}
}

// sseTestBurst 返回发送 count 个事件后关闭连接的脚本，以及客户端应收到的响应体。
func sseTestBurst(count int) (script, body string) {
	var expected strings.Builder
	for i := range count {
		fmt.Fprintf(&expected, "data:%d\n\n", i)
	}
	return fmt.Sprintf(`for (let i = 0; i < %d; i++) { port.send({data: i}); } port.close(); port.send({data: "late"}); port.close();`, count), expected.String()
}

// port.close() 之前发送的事件应按顺序全部送达，无论在处理函数中还是在连接打开之后关闭；随后插件立即停止也不例外。
func TestSSECloseDeliversQueuedEvents(t *testing.T) {
	for _, name := range []string{"after_open", "in_handler", "plugin_stop"} {
		t.Run(name, func(t *testing.T) {
			p, opened, closed := newSSETestPlugin(t)
			script, expected := sseTestBurst(500)
			if name == "in_handler" {
				sseTestRun(t, p, fmt.Sprintf(`{
					const handler = siyuan.server.private.es.handler;
					siyuan.server.private.es.handler = (request) => { handler(request); %s };
				}`, script))
			}
			recorder := httptest.NewRecorder()
			done := startSSETestRequest(t, p, context.Background(), recorder)
			sseTestWait(t, opened, "onopen")
			if name != "in_handler" {
				sseTestRun(t, p, script)
			}
			if name == "plugin_stop" {
				p.cancel()
			}
			sseTestWait(t, done, "SSE request completion")
			sseTestWait(t, closed, "onclose")
			if got := recorder.Body.String(); got != expected {
				t.Fatalf("received %d bytes, want %d: %.200q", len(got), len(expected), got)
			}
		})
	}
}

// sseTestSlowWriter 模拟接收缓慢的客户端：写入在 resume 关闭前阻塞。
type sseTestSlowWriter struct {
	*httptest.ResponseRecorder
	blocked chan struct{} // 首次写入时关闭
	resume  chan struct{}
	once    sync.Once
}

func (w *sseTestSlowWriter) Write(data []byte) (int, error) {
	w.once.Do(func() { close(w.blocked) })
	<-w.resume
	return w.ResponseRecorder.Write(data)
}

func (w *sseTestSlowWriter) WriteString(data string) (int, error) {
	return w.Write([]byte(data))
}

// 客户端接收缓慢时，关闭连接不阻塞事件循环，剩余事件在客户端恢复接收后送达；客户端断开后不再保留请求与队列的 goroutine。
func TestSSECloseWithSlowClient(t *testing.T) {
	for _, disconnect := range []bool{false, true} {
		t.Run(fmt.Sprintf("disconnect_%t", disconnect), func(t *testing.T) {
			p, opened, closed := newSSETestPlugin(t)
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			writer := &sseTestSlowWriter{ResponseRecorder: httptest.NewRecorder(), blocked: make(chan struct{}), resume: make(chan struct{})}
			resume := sync.OnceFunc(func() { close(writer.resume) })
			defer resume()
			done := startSSETestRequest(t, p, ctx, writer)
			sseTestWait(t, opened, "onopen")
			script, expected := sseTestBurst(500)
			sseTestRun(t, p, script)
			sseTestWait(t, writer.blocked, "blocked write")
			sseTestRun(t, p, "1 + 1;")
			select {
			case <-closed:
				t.Fatal("onclose ran before the queued events were written")
			case <-done:
				t.Fatal("SSE request ended before the queued events were written")
			default:
			}

			if disconnect {
				cancel()
			}
			resume()
			sseTestWait(t, done, "SSE request completion")
			sseTestWait(t, closed, "onclose")
			if got := writer.Body.String(); !disconnect && got != expected {
				t.Fatalf("received %d bytes, want %d", len(got), len(expected))
			}
			stacks := make([]byte, 1<<20)
			for deadline := time.Now().Add(3 * time.Second); strings.Contains(string(stacks[:runtime.Stack(stacks, true)]), "chanx.process"); {
				if time.Now().After(deadline) {
					t.Fatal("the event queue goroutine is still running")
				}
				time.Sleep(5 * time.Millisecond)
			}
		})
	}
}

// 插件停止后未能在时限内写出 port.close() 之前的全部事件时，响应不完整，不能正常结束。
func TestSSECloseAbortsAfterDrainLimit(t *testing.T) {
	original := servicePortDrainLimit
	servicePortDrainLimit = -time.Second // 停止时已经超过时限
	t.Cleanup(func() { servicePortDrainLimit = original })
	p, opened, closed := newSSETestPlugin(t)
	writer := &sseTestSlowWriter{ResponseRecorder: httptest.NewRecorder(), blocked: make(chan struct{}), resume: make(chan struct{})}
	resume := sync.OnceFunc(func() { close(writer.resume) })
	defer resume()
	c, _ := gin.CreateTestContext(writer)
	c.Request = httptest.NewRequest("GET", "/events", nil)
	done := make(chan struct{})
	var err error
	go func() {
		defer close(done)
		err = p.handleServerSentEventRequest(c, &Request{}, AccessScopePrivate)
	}()
	sseTestWait(t, opened, "onopen")
	script, expected := sseTestBurst(500)
	sseTestRun(t, p, script)
	sseTestWait(t, writer.blocked, "blocked write")
	p.cancel()
	resume()
	sseTestWait(t, done, "SSE request completion")
	sseTestWait(t, closed, "onclose")
	if got := writer.Body.String(); err != errPluginStopped || len(got) >= len(expected) || !strings.HasPrefix(expected, got) {
		t.Fatalf("received %d of %d bytes, %v; want an incomplete response and %v", len(got), len(expected), err, errPluginStopped)
	}
}

type sseTestRecorder struct {
	*httptest.ResponseRecorder
	remaining int
	flushed   chan struct{}
}

func (r *sseTestRecorder) Flush() {
	r.ResponseRecorder.Flush()
	r.remaining--
	if r.remaining == 0 {
		close(r.flushed)
	}
}
