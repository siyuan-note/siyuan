// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/asaskevich/EventBus"
)

type panicEventBus struct {
	EventBus.Bus
	topic string
	value any
}

func (b *panicEventBus) Subscribe(topic string, _ any) error {
	if topic == b.topic {
		panic(b.value)
	}
	return nil
}

func (b *panicEventBus) Unsubscribe(topic string, _ any) error {
	if topic == b.topic {
		panic(b.value)
	}
	return nil
}

func TestPluginEventHandlersRecoverPanicValues(t *testing.T) {
	for _, operation := range []struct {
		name string
		call func(*KernelPlugin) error
	}{
		{"subscribe", (*KernelPlugin).subscribeEventHandlers},
		{"unsubscribe", (*KernelPlugin).unsubscribeEventHandlers},
	} {
		for _, topic := range []string{EventBusTopicRuntime, EventBusTopicPlugin} {
			for _, value := range []any{errors.New("event bus failure"), "event bus panic", 42, struct{ Reason string }{"failure"}} {
				t.Run(fmt.Sprintf("%s/%s/%T", operation.name, topic, value), func(t *testing.T) {
					defer func() {
						if recovered := recover(); recovered != nil {
							t.Fatalf("event handler recovery panicked: %v", recovered)
						}
					}()
					p := &KernelPlugin{bus: &panicEventBus{topic: topic, value: value}}
					err := operation.call(p)
					if err == nil || err.Error() != fmt.Sprint(value) {
						t.Fatalf("got %v, want panic value %v", err, value)
					}
					if original, ok := value.(error); ok && err != original {
						t.Fatalf("original error identity was lost: %v", err)
					}
				})
			}
		}
	}
}

func TestPluginEventHandlersLifecycle(t *testing.T) {
	p := &KernelPlugin{bus: EventBus.New()}
	if err := p.subscribeEventHandlers(); err != nil {
		t.Fatal(err)
	}
	for _, topic := range []string{EventBusTopicRuntime, EventBusTopicPlugin} {
		if !p.bus.HasCallback(topic) {
			t.Fatalf("missing subscription: %s", topic)
		}
	}
	if err := p.unsubscribeEventHandlers(); err != nil {
		t.Fatal(err)
	}
	for _, topic := range []string{EventBusTopicRuntime, EventBusTopicPlugin} {
		if p.bus.HasCallback(topic) {
			t.Fatalf("subscription remains: %s", topic)
		}
	}
	if err := p.unsubscribeEventHandlers(); err == nil {
		t.Fatal("missing subscription error was lost")
	}
}

// 事件对象的 getter 抛出的错误由调用 emit 的脚本得到，不作为内核的错误记录。
func TestEmitReportsEventGetterErrors(t *testing.T) {
	readLog := setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, ``)
	got := evalRuntimeTestAsync(t, p, `(async () => {
		const reason = new Error("from getter"), results = [];
		const descriptor = {enumerable: true, get() { throw reason; }};
		class Item {}
		for (const [topic, event] of [["runtime", {}], ["plugin", {}], ["plugin", new Item()], ["plugin", [new Item()]]]) {
			Object.defineProperty(Array.isArray(event) ? event[0] : event, "value", descriptor);
			try { await siyuan.event.emit(topic, event); results.push("emitted"); } catch (error) { results.push(error === reason); }
		}
		return results.join();
	})()`)
	if got != "true,true,true,true" {
		t.Errorf("reported errors = %s", got)
	}
	p.flushLogs()
	if log := readLog(); strings.Contains(log, "panicked") || strings.Contains(log, "goroutine") {
		t.Errorf("the error was logged as a failure of the kernel:\n%s", log)
	}
}

func TestEventsArePlainData(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, plainDataTestScript+`
		globalThis.events = [];
		siyuan.event.handler = (event) => { events.push(event); };
	`)
	p.bus.Publish(EventBusTopicRuntime, createEventMessage("fs-notify", R{"path": "a.json", "operations": []string{"write"}}))
	waitRuntimeTest(t, "event", func() bool { return evalRuntimeTest(t, p, `events.at(-1)?.type`) == "fs-notify" })
	if got := evalRuntimeTest(t, p, `JSON.stringify([Object.keys(events.at(-1)), events.at(-1).detail, plainDataProblems(events.at(-1))])`); got !=
		`[["detail","id","type"],{"operations":["write"],"path":"a.json"},""]` {
		t.Errorf("event = %s", got)
	}

	// 处理函数得到调用 emit 时的内容；不能复制的对象保持原样，循环引用不会使内核退出。
	evalRuntimeTest(t, p, `
		globalThis.item = new (class Item { value = 1; })();
		globalThis.data = {type: "custom", b: [1, , {c: 1}, ,], a: Object.create(null), date: new Date(0), map: new Map(), item, fn() {}};
		data.self = data;
		data.again = data.b;
		siyuan.event.emit("runtime", data);
		data.b.push(2);
		data.b[2].c = 2;
		data.added = true;
		0`)
	waitRuntimeTest(t, "emitted event", func() bool { return evalRuntimeTest(t, p, `events.at(-1).type`) == "custom" })
	got := evalRuntimeTest(t, p, `
		const event = events.at(-1);
		JSON.stringify([
			Object.keys(event).join(), event.b, 1 in event.b, event.b.length, event !== data, event.self === event, event.again === event.b,
			event.date === data.date, event.map === data.map, event.item === item, event.fn === data.fn,
		])`)
	if want := `["type,b,a,date,map,item,fn,self,again",[1,null,{"c":1},null],false,4,true,true,true,true,true,true,true]`; got != want {
		t.Errorf("emitted event = %s, want %s", got, want)
	}
}
