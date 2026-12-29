// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"context"
	"encoding/base64"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

// testSourceMap 把脚本前四行的所有位置映射到 source 的开头，new Function 的函数体从第三行开始。
func testSourceMap(source string) string {
	return fmt.Sprintf(`{"version":3,"sources":[%q],"names":[],"mappings":"AAAA;AAAA;AAAA;AAAA"}`, source)
}

func inlineTestSourceMap(data string) string {
	return "data:application/json;base64," + base64.StdEncoding.EncodeToString([]byte(data))
}

// stacksWithSourceMap 以四种方式编译末尾引用 url 的脚本，返回其中创建的错误的 stack。
func stacksWithSourceMap(t *testing.T, url string) map[string]string {
	t.Helper()
	const stack = `new Error("position").stack`
	comment := "\n//# sourceMappingURL=" + url
	pluginDir := filepath.Join(util.DataDir, "plugins", "runtime-test")
	writeRequireTestFiles(t, pluginDir, map[string]string{"module.js": "module.exports = " + stack + ";" + comment})
	p := startRuntimeTestPlugin(t, "globalThis.kernelStacks = ["+stack+", require('./module.js')];"+comment)
	defer p.stop()
	stacks := map[string]string{}
	for kind, script := range map[string]string{
		"kernel.js": `kernelStacks[0]`,
		"require":   `kernelStacks[1]`,
		"eval":      fmt.Sprintf(`(0, eval)(%q)`, stack+";"+comment),
		"Function":  fmt.Sprintf(`new Function(%q)()`, "return "+stack+";"+comment),
	} {
		stacks[kind] = evalRuntimeTest(t, p, script)
		if !strings.HasPrefix(stacks[kind], "Error: position\n\tat ") {
			t.Fatalf("%s with source map %s: stack = %q", kind, url, stacks[kind])
		}
	}
	return stacks
}

func TestSourceMapsAreLoadedFromPluginDirOnly(t *testing.T) {
	setRuntimeTestWorkspace(t)
	pluginDir := filepath.Join(util.DataDir, "plugins", "runtime-test")
	outside := filepath.Join(util.DataDir, "outside.map")
	files := map[string]string{
		"outside.map":                         testSourceMap("SECRET.ts"),
		"plugins/runtime-test/kernel.map":     testSourceMap("inside.ts"),
		"plugins/runtime-test/maps/a b 中.map": testSourceMap("inside.ts"),
	}
	writeRequireTestFiles(t, util.DataDir, files)
	t.Chdir(util.DataDir) // 相对于工作目录的路径也不能读取

	for _, url := range []string{"kernel.map", "./maps/../kernel.map", "maps/a%20b%20中.map", inlineTestSourceMap(testSourceMap("inside.ts"))} {
		t.Run(fmt.Sprintf("%.40s", url), func(t *testing.T) {
			for kind, stack := range stacksWithSourceMap(t, url) {
				// eval 与 new Function 的脚本没有路径，它们的相对路径不对应插件目录。
				if want := !strings.HasPrefix(url, "data:") && (kind == "eval" || kind == "Function"); strings.Contains(stack, "inside.ts:1:0") == want {
					t.Errorf("%s: stack = %q", kind, stack)
				}
			}
		})
	}

	rooted := filepath.ToSlash(strings.TrimPrefix(outside, filepath.VolumeName(outside)))
	urls := []string{"outside.map", "../outside.map", "../../outside.map", "..%2F..%2Foutside.map", "..\\..\\outside.map", rooted, filepath.ToSlash(outside),
		"file://" + rooted, "file:///" + filepath.ToSlash(outside), "//localhost" + rooted, "/runtime-test/../outside.map", "runtime-test/../outside.map", "http://127.0.0.1:1/outside.map"}
	if err := os.Symlink(outside, filepath.Join(pluginDir, "link.map")); err == nil { // Windows 未开启开发者模式时创建符号链接需要特权
		urls = append(urls, "link.map", "runtime-test/link.map")
	}
	for _, url := range urls {
		t.Run(url, func(t *testing.T) {
			for kind, stack := range stacksWithSourceMap(t, url) {
				if strings.Contains(stack, "SECRET") {
					t.Errorf("%s read a file outside the plugin directory: stack = %q", kind, stack)
				}
			}
		})
	}
}

// 有误的源映射只是不生效，不影响插件启动、模块加载与读取错误的 stack。
func TestInvalidSourceMapsAreIgnored(t *testing.T) {
	setRuntimeTestWorkspace(t)
	for name, data := range map[string]string{
		"missing":              "",
		"empty":                " ",
		"syntax":               `{"version":3,`,
		"version":              `{"version":9,"sources":["a.ts"],"names":[],"mappings":"AAAA"}`,
		"empty section":        `{"version":3,"sections":[{}]}`,
		"source out of range":  `{"version":3,"sources":[],"names":[],"mappings":"AAAA"}`,
		"later source":         `{"version":3,"sources":["a.ts"],"names":[],"mappings":"AAAA;ACAA"}`,
		"section source":       `{"version":3,"sections":[{"offset":{"line":0,"column":0},"map":{"version":3,"sources":[],"mappings":"AAAA"}}]}`,
		"repeated field group": `{"version":3,"sources":["a.ts"],"names":["n"],"mappings":"AAAAAACAA"}`,
	} {
		pluginDir := filepath.Join(util.DataDir, "plugins", "runtime-test")
		urls := []string{"broken.map"}
		if data != "" {
			writeRequireTestFiles(t, pluginDir, map[string]string{"broken.map": data})
			inline := inlineTestSourceMap(data)
			urls = append(urls, inline, inline+"\n\n", inline+"\n//# sourceMappingURL="+inline)
		}
		for _, url := range urls {
			t.Run(name, func(t *testing.T) {
				writeRequireTestFiles(t, pluginDir, map[string]string{"module.js": "module.exports = new Error('module').stack;\n//# sourceMappingURL=" + url})
				p := NewKernelPlugin(context.Background(), &model.Petal{Name: "runtime-test", Kernel: model.KernelPetal{Existed: true,
					JS: "globalThis.stacks = [new Error('kernel').stack, require('./module.js')].join();\n//# sourceMappingURL=" + url}})
				runtimeTestWithin(t, 5*time.Second, "plugin start", func() {
					if err := p.start(); err != nil {
						t.Errorf("start: %v", err)
					}
				})
				if t.Failed() {
					return
				}
				defer p.stop()
				if got := evalRuntimeTest(t, p, `stacks`); !strings.Contains(got, "kernel.js:1:") || !strings.Contains(got, "module.js:1:") {
					t.Errorf("stacks = %q", got)
				}
			})
		}
	}
}
