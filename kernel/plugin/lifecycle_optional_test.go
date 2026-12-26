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
	// 脚本可以修改 siyuan.plugin.i18n。
	p.I18n["key"] = "changed"
	p.I18n["group"].(map[string]any)["key"] = "changed"
	if petal.JS != "index" || petal.CSS != "style" || petal.I18n["key"] != "text" || petal.I18n["group"].(map[string]any)["key"] != "nested" {
		t.Errorf("the caller's petal was changed: %+v", petal)
	}
	if p = NewKernelPlugin(context.Background(), &model.Petal{Name: "example"}); p.I18n != nil {
		t.Errorf("missing i18n = %v", p.I18n)
	}
}
