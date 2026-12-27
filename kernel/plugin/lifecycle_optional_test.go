// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/dop251/goja"
	"github.com/dop251/goja_nodejs/eventloop"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestOptionalLifecycleHooks(t *testing.T) {
	logPath := filepath.Join(t.TempDir(), "lifecycle.log")
	logging.SetLogPath(logPath)
	t.Cleanup(func() { logging.SetLogPath(util.LogPath) })
	for _, test := range []struct {
		name, hook string
		wantError  bool
	}{
		{"null", "null", false},
		{"undefined", "undefined", false},
		{"function", "function () {}", false},
		{"promise", "function () { return Promise.resolve(); }", false},
		{"invalid", "42", true},
		{"throws", "function () { throw new Error('hook-failed'); }", true},
	} {
		t.Run(test.name, func(t *testing.T) {
			loop := eventloop.NewEventLoop()
			loop.Start()
			defer loop.Terminate()
			plugin := &KernelPlugin{Petal: &model.Petal{Name: test.name}}
			plugin.worker.Start(loop)
			if _, err := plugin.worker.RunSync(func(rt *goja.Runtime) (any, error) {
				return rt.RunString("globalThis.siyuan = {plugin: {lifecycle: {onrunning: " + test.hook + "}}};")
			}); err != nil {
				t.Fatal(err)
			}
			done := make(chan struct{})
			go func() { plugin.invokeHook("onrunning"); close(done) }()
			select {
			case <-done:
			case <-time.After(5 * time.Second):
				t.Fatal("lifecycle invocation did not complete")
			}
			data, err := os.ReadFile(logPath)
			if err != nil && !os.IsNotExist(err) {
				t.Fatal(err)
			}
			if found := strings.Contains(string(data), "[plugin:"+test.name+"] lifecycle hook"); found != test.wantError {
				t.Fatalf("lifecycle error logged=%v, want %v", found, test.wantError)
			}
		})
	}
}

// 运行期间只保留内核需要的代码；传入的 petal 还用于接口响应，不能修改。
func TestNewKernelPluginDropsFrontendCode(t *testing.T) {
	petal := &model.Petal{Name: "example", JS: "index", CSS: "style", I18n: map[string]any{"key": "text", "group": map[string]any{"key": "nested"}},
		Kernel: model.KernelPetal{JS: "kernel", Existed: true}}
	p := NewKernelPlugin(context.Background(), petal)
	if p.JS != "" || p.CSS != "" {
		t.Error("frontend code is still referenced")
	}
	if p.Name != "example" || p.Kernel != petal.Kernel || p.I18n["key"] != "text" {
		t.Errorf("kernel plugin = %+v", p.Petal)
	}
	if petal.JS != "index" || petal.CSS != "style" {
		t.Errorf("the caller's petal was changed: %+v", petal)
	}
}

func TestPluginI18nIsPlainData(t *testing.T) {
	setRuntimeTestWorkspace(t)
	petal := &model.Petal{Name: "i18n-test", I18n: map[string]any{"b": "text", "a": map[string]any{"list": []any{"nested"}}}, Kernel: model.KernelPetal{
		JS: plainDataTestScript + `
			const i18n = siyuan.plugin.i18n;
			i18n.b = "changed";
			i18n.a.list.push("added");
			globalThis.result = JSON.stringify([i18n, plainDataProblems(i18n)]);
		`, Existed: true}}
	for _, want := range []string{`[{"a":{"list":["nested","added"]},"b":"changed"},""]`, "null"} {
		p := NewKernelPlugin(context.Background(), petal)
		if err := p.start(); err != nil {
			t.Fatal(err)
		}
		if got := evalRuntimeTest(t, p, "result"); got != want {
			t.Errorf("i18n = %s, want %s", got, want)
		}
		p.stop()
		if petal.I18n["b"] != nil && (petal.I18n["b"] != "text" || len(petal.I18n["a"].(map[string]any)["list"].([]any)) != 1) {
			t.Errorf("the caller's petal was changed: %+v", petal.I18n)
		}
		petal = &model.Petal{Name: petal.Name, Kernel: model.KernelPetal{JS: `globalThis.result = String(siyuan.plugin.i18n);`, Existed: true}}
	}
}
