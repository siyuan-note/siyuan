// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/internal/testutil"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func setupPluginPublishTest(t *testing.T) func(string) {
	t.Helper()
	originalData, originalConfDir, originalConf := util.DataDir, util.ConfDir, Conf
	root := testutil.PublicDataDir(t)
	util.DataDir, util.ConfDir = filepath.Join(root, "data"), filepath.Join(root, "conf")
	Conf = NewAppConf()
	Conf.Sync.Store(conf.NewSync())
	Conf.Bazaar.Store(&conf.Bazaar{Trust: true})
	Conf.Lang = "en"
	t.Cleanup(func() { util.DataDir, util.ConfDir, Conf = originalData, originalConfDir, originalConf })
	write := func(declaration string) {
		t.Helper()
		dir := filepath.Join(util.DataDir, "plugins", "example")
		if err := os.MkdirAll(dir, 0755); err != nil {
			t.Fatal(err)
		}
		manifest := `{"name":"example","version":"1.0.0","minAppVersion":"0.0.1","kernels":["all"],"publish":` + declaration + `}`
		if err := os.WriteFile(filepath.Join(dir, "plugin.json"), []byte(manifest), 0644); err != nil {
			t.Fatal(err)
		}
	}
	write(`{"resources":["image.png"],"data":["theme","showAuthor"]}`)
	for name, value := range map[string]string{"index.js": "frontend", "kernel.js": "private kernel", "index.css": "body {}", "image.png": "image", "private.json": "secret"} {
		if err := os.WriteFile(filepath.Join(util.DataDir, "plugins", "example", name), []byte(value), 0644); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := SetPetalEnabled("example", true); err != nil {
		t.Fatal(err)
	}
	return write
}

func TestPluginPublishDataLifecycle(t *testing.T) {
	write := setupPluginPublishTest(t)
	data := map[string]json.RawMessage{"theme": json.RawMessage(`"dark"`), "showAuthor": json.RawMessage(`true`)}
	if err := SavePluginPublishData("example", data); !errors.Is(err, ErrPluginPublishDenied) {
		t.Fatalf("ungranted write: %v", err)
	}
	if err := SetPluginPublishDataGrant("example", []string{"theme"}, true); !errors.Is(err, ErrPluginPublishInvalid) {
		t.Fatalf("stale grant: %v", err)
	}
	grant := func() {
		t.Helper()
		if err := SetPluginPublishDataGrant("example", []string{"showAuthor", "theme"}, true); err != nil {
			t.Fatal(err)
		}
	}
	grant()
	if _, err := LoadPluginPublishData("example"); !errors.Is(err, ErrPluginPublishMissing) {
		t.Fatalf("missing snapshot: %v", err)
	}
	if err := SavePluginPublishData("example", data); err != nil {
		t.Fatal(err)
	}
	if err := SavePluginPublishData("example", map[string]json.RawMessage{"theme": json.RawMessage(`"light"`)}); err != nil {
		t.Fatal(err)
	}
	actual, err := LoadPluginPublishData("example")
	if err != nil || len(actual) != 1 || string(actual["theme"]) != `"light"` {
		t.Fatalf("snapshot replacement: %s %v", actual, err)
	}
	for _, invalid := range []map[string]json.RawMessage{
		{"token": json.RawMessage(`"secret"`)}, {"theme": json.RawMessage(`{"token":"secret"}`)}, {"theme": json.RawMessage(`[]`)}, {"theme": json.RawMessage(`invalid`)},
	} {
		if err := SavePluginPublishData("example", invalid); !errors.Is(err, ErrPluginPublishInvalid) {
			t.Fatalf("invalid snapshot accepted: %v", err)
		}
	}
	if actual, err = LoadPluginPublishData("example"); err != nil || string(actual["theme"]) != `"light"` {
		t.Fatalf("failed write damaged snapshot: %v", err)
	}
	if _, err = SetPetalPublishEnabled("example", false); err != nil {
		t.Fatal(err)
	}
	if _, err = LoadPluginPublishData("example"); !errors.Is(err, ErrPluginPublishDenied) {
		t.Fatalf("disabled publish read: %v", err)
	}
	if _, err = SetPetalPublishEnabled("example", true); err != nil {
		t.Fatal(err)
	}
	Conf.Bazaar.Load().PetalDisabled = true
	if _, err = LoadPluginPublishData("example"); !errors.Is(err, ErrPluginPublishDenied) {
		t.Fatalf("global disable read: %v", err)
	}
	Conf.Bazaar.Load().PetalDisabled = false
	if _, err = SetPetalEnabled("example", false); err != nil {
		t.Fatal(err)
	}
	if _, err = LoadPluginPublishData("example"); !errors.Is(err, ErrPluginPublishDenied) {
		t.Fatalf("disabled plugin read: %v", err)
	}
	if _, err = SetPetalEnabled("example", true); err != nil {
		t.Fatal(err)
	}
	write(`{"data":["theme","showAuthor","newField"]}`)
	if _, err = LoadPluginPublishData("example"); !errors.Is(err, ErrPluginPublishDenied) {
		t.Fatalf("expanded scope read: %v", err)
	}
	write(`{"data":["showAuthor"]}`)
	if actual, err = LoadPluginPublishData("example"); err != nil || len(actual) != 0 {
		t.Fatalf("removed field still exposed: %v %v", actual, err)
	}
	write(`{"data":["theme","showAuthor"]}`)
	if _, err = LoadPluginPublishData("example"); !errors.Is(err, ErrPluginPublishDenied) {
		t.Fatalf("restored field inherited removed authorization: %v", err)
	}
	if err = SetPluginPublishDataGrant("example", nil, false); err != nil {
		t.Fatal(err)
	}
	if _, err = LoadPluginPublishData("example"); !errors.Is(err, ErrPluginPublishDenied) {
		t.Fatalf("revoked read: %v", err)
	}
	grant()
	if _, err = LoadPluginPublishData("example"); !errors.Is(err, ErrPluginPublishMissing) {
		t.Fatalf("regrant resurrected snapshot: %v", err)
	}
	if err = SavePluginPublishData("example", data); err != nil {
		t.Fatal(err)
	}
	if err = UninstallPackage("plugins", "example"); err != nil {
		t.Fatal(err)
	}
	if _, err = os.Stat(pluginPublishStatePath("example")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("uninstall retained data: %v", err)
	}
	write(`{"data":["theme","showAuthor"]}`)
	if _, err = SetPetalEnabled("example", true); err != nil {
		t.Fatal(err)
	}
	if _, err = LoadPluginPublishData("example"); !errors.Is(err, ErrPluginPublishDenied) {
		t.Fatalf("reinstall inherited grant: %v", err)
	}
}

// 卸载前停止内核插件，此时插件目录仍然存在，并且 onunload 可以调用使用 pluginPublishLock 的接口。
func TestUninstallPluginStopsKernelPlugin(t *testing.T) {
	setupPluginPublishTest(t)
	previous := OnKernelPluginStop
	t.Cleanup(func() { OnKernelPluginStop = previous })
	var stopped []string
	OnKernelPluginStop = func(petal *Petal) {
		_, err := os.Stat(filepath.Join(util.DataDir, "plugins", petal.Name))
		stopped = append(stopped, fmt.Sprintf("%s installed=%v listed=%v", petal.Name, err == nil, GetPetalByName(petal.Name) != nil))
		if !pluginPublishLock.TryLock() {
			t.Error("the kernel plugin is stopped while pluginPublishLock is held")
		} else {
			pluginPublishLock.Unlock()
		}
	}
	if err := UninstallPackage("plugins", "example"); err != nil {
		t.Fatal(err)
	}
	// 第一次停止时 onunload 仍可使用插件的文件；启动全部插件时可能又启动了它，因此从列表中移除之后再次停止。
	want := []string{"example installed=true listed=true", "example installed=false listed=false"}
	if !slices.Equal(stopped, want) {
		t.Fatalf("stopped kernel plugins = %q, want %q", stopped, want)
	}
}

// 卸载在删除任何内容之前失败时，已启用的内核插件恢复运行，并且不等待它启动完成，不撤销用户同时进行的停用。
func TestFailedUninstallRestartsKernelPlugin(t *testing.T) {
	setupPluginPublishTest(t)
	start, stop := OnKernelPluginStart, OnKernelPluginStop
	t.Cleanup(func() { OnKernelPluginStart, OnKernelPluginStop = start, stop })
	events := make(chan string, 10)
	loaded := make(chan struct{})
	OnKernelPluginStart = func(petal *Petal) {
		events <- "start " + petal.Name + " " + petal.Kernel.JS
		<-loaded
	}
	OnKernelPluginStop = func(petal *Petal) { events <- "stop " + petal.Name }
	expect := func(want string) {
		t.Helper()
		select {
		case got := <-events:
			if got != want {
				t.Fatalf("event = %q, want %q", got, want)
			}
		case <-time.After(5 * time.Second):
			t.Fatalf("no event, want %q", want)
		}
	}
	// 状态文件的位置是非空目录，无法删除。
	if err := os.MkdirAll(filepath.Join(pluginPublishStatePath("example"), "blocker"), 0755); err != nil {
		t.Fatal(err)
	}
	if err := UninstallPackage("plugins", "example"); err == nil {
		t.Fatal("uninstall succeeded")
	}
	expect("stop example")
	expect("start example private kernel")
	// 插件仍在启动时停用它。
	if _, err := SetPetalEnabled("example", false); err != nil {
		t.Fatal(err)
	}
	expect("stop example")
	close(loaded)
	expect("stop example")
	if petal := GetPetalByName("example"); petal == nil || petal.Enabled {
		t.Errorf("the plugin was enabled again: %+v", petal)
	}
	if err := UninstallPackage("plugins", "example"); err == nil {
		t.Fatal("uninstall succeeded")
	}
	expect("stop example")
	select {
	case event := <-events:
		t.Errorf("event of the disabled plugin: %q", event)
	case <-time.After(100 * time.Millisecond):
	}
}

func TestPluginPublishCorruptionPreserved(t *testing.T) {
	setupPluginPublishTest(t)
	if err := os.MkdirAll(filepath.Dir(pluginPublishStatePath("example")), 0700); err != nil {
		t.Fatal(err)
	}
	for _, content := range []string{`{"version":99}`, `{broken`, `{}`, `{"version":1,"granted":["theme"],"data":{"theme":{"secret":1}}}`} {
		if err := os.WriteFile(pluginPublishStatePath("example"), []byte(content), 0600); err != nil {
			t.Fatal(err)
		}
		if _, err := LoadPluginPublishData("example"); err == nil {
			t.Fatal("corrupt data accepted")
		}
		if err := SetPluginPublishDataGrant("example", []string{"theme", "showAuthor"}, true); err == nil {
			t.Fatal("corrupt state overwritten")
		}
		actual, err := os.ReadFile(pluginPublishStatePath("example"))
		if err != nil || string(actual) != content {
			t.Fatalf("original not preserved: %v", err)
		}
	}
}

func TestPluginPublishResources(t *testing.T) {
	write := setupPluginPublishTest(t)
	for _, resource := range []string{"index.js", "index.css", "image.png"} {
		file, err := OpenPluginPublishResource("example", resource)
		if err != nil {
			t.Fatalf("%s: %v", resource, err)
		}
		file.Close()
	}
	for _, resource := range []string{"kernel.js", "private.json", "plugin.json", "../example/private.json", "%2e%2e/private.json", "image.png:secret"} {
		file, err := OpenPluginPublishResource("example", resource)
		if err == nil {
			file.Close()
			t.Fatalf("unauthorized resource %s", resource)
		}
	}
	petals := LoadPetals("browser-desktop", true, nil)
	if len(petals) != 1 || petals[0].JS != "frontend" || petals[0].Kernel.JS != "" {
		t.Fatalf("unexpected publish payload: %+v", petals)
	}
	if err := os.Remove(filepath.Join(util.DataDir, "plugins", "example", "image.png")); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(filepath.Join(util.DataDir, "plugins", "example", "private.json"), filepath.Join(util.DataDir, "plugins", "example", "image.png")); err == nil {
		if file, err := OpenPluginPublishResource("example", "image.png"); err == nil {
			file.Close()
			t.Fatal("link exposed private resource")
		}
	} else {
		t.Logf("symlink creation unavailable: %v", err)
	}
	write(`{"resources":["kernel.js"]}`)
	if file, err := OpenPluginPublishResource("example", "kernel.js"); err == nil {
		file.Close()
		t.Fatal("kernel code can be declared public")
	}
	write(`null`)
	file, err := OpenPluginPublishResource("example", "index.js")
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	data, err := io.ReadAll(file)
	if err != nil || string(data) != "frontend" {
		t.Fatal("legacy entry unavailable")
	}
}

func TestPluginPublishResourceDirectories(t *testing.T) {
	write := setupPluginPublishTest(t)
	root := filepath.Join(util.DataDir, "plugins", "example")
	for _, name := range []string{"fonts/main.ttf", "fonts/nested/bold.ttf", "fonts-private/secret.ttf"} {
		filePath := filepath.Join(root, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(filePath), 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filePath, []byte(name), 0644); err != nil {
			t.Fatal(err)
		}
	}
	write(`{"resources":["fonts/","image.png"]}`)
	info, err := GetPluginPublishInfo("example")
	if err != nil || len(info.Resources) != 2 || info.Resources[0] != "fonts/" {
		t.Fatalf("directory declaration changed: %+v, %v", info, err)
	}
	for _, name := range []string{"fonts/main.ttf", "fonts/nested/bold.ttf", "image.png"} {
		file, err := OpenPluginPublishResource("example", name)
		if err != nil {
			t.Fatalf("declared resource %s: %v", name, err)
		}
		file.Close()
	}
	for _, name := range []string{"fonts", "fonts/", "fonts-private/secret.ttf", "fonts/../private.json",
		"fonts/%2e%2e/private.json", "fonts\\..\\private.json", "plugin.json", "kernel.js"} {
		if file, err := OpenPluginPublishResource("example", name); err == nil {
			file.Close()
			t.Fatalf("undeclared resource %s", name)
		}
	}
	link := filepath.Join(root, "fonts", "linked.ttf")
	if err := os.Symlink(filepath.Join(root, "private.json"), link); err == nil {
		if file, err := OpenPluginPublishResource("example", "fonts/linked.ttf"); err == nil {
			file.Close()
			t.Fatal("directory declaration exposed linked private data")
		}
	}
	for _, declaration := range []string{"/", "../", "fonts//", "fonts/../", "fonts/%2e%2e/"} {
		content, _ := json.Marshal(PluginPublishDeclaration{Resources: []string{declaration}})
		write(string(content))
		if _, err := pluginPublishDeclaration("example"); !errors.Is(err, ErrPluginPublishInvalid) {
			t.Fatalf("invalid directory %q: %v", declaration, err)
		}
	}
	write(`{"resources":["fonts"]}`)
	if file, err := OpenPluginPublishResource("example", "fonts/main.ttf"); err == nil {
		file.Close()
		t.Fatal("exact filename treated as directory")
	}
}
