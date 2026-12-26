// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/dop251/goja"
	"github.com/siyuan-note/filelock"
)

func TestStoragePutDrainsBeforeRuntimeClose(t *testing.T) {
	p := newRPCCancellationTestPlugin(t)
	p.storageDir = t.TempDir()
	path := filepath.Join(p.storageDir, "state.json")
	filelock.Lock(path)
	locked := true
	defer func() {
		if locked {
			filelock.Unlock(path)
		}
	}()
	rpcCancellationTestRun(t, p, func(rt *goja.Runtime) (any, error) {
		siyuan := rt.NewObject()
		if err := injectStorage(p, rt, siyuan); err != nil {
			return nil, err
		}
		if err := rt.Set("siyuan", siyuan); err != nil {
			return nil, err
		}
		_, err := rt.RunString(`siyuan.storage.put("state.json", "old").catch(() => {});`)
		return nil, err
	})
	// The put executor is ahead of this barrier and registers I/O before launch.
	rpcCancellationTestRun(t, p, func(*goja.Runtime) (any, error) { return nil, nil })
	closed := make(chan error, 1)
	go func() { closed <- p.close() }()
	select {
	case err := <-closed:
		t.Fatalf("runtime close returned while storage.put was still blocked: %v", err)
	case <-time.After(100 * time.Millisecond):
	}
	filelock.Unlock(path)
	locked = false
	select {
	case err := <-closed:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("runtime close did not drain storage.put")
	}
	if data, err := os.ReadFile(path); err != nil || string(data) != "old" {
		t.Fatalf("admitted mutation was not completed before close: %q, %v", data, err)
	}
	if done, err := p.beginStorageWrite(); err == nil {
		done()
		t.Fatal("closed plugin admitted a new storage mutation")
	}
}

func TestStorageRemoveAndWriteFailureReleaseAdmission(t *testing.T) {
	p, r := newDataObjectTestPlugin(t)
	p.storageDir = t.TempDir()
	r.withRuntime(func(rt *goja.Runtime) {
		siyuan := rt.NewObject()
		if err := injectStorage(p, rt, siyuan); err != nil {
			t.Fatal(err)
		}
		if err := rt.Set("siyuan", siyuan); err != nil {
			t.Fatal(err)
		}
	})
	if got := r.await(`(async () => {
		await siyuan.storage.put("state", "value");
		try { await siyuan.storage.put("state/blocked", "fail"); } catch (_) {}
		await siyuan.storage.remove("state");
		return "done";
	})()`); got != "done" {
		t.Fatal(got)
	}
	if err := p.close(); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(p.storageDir, "state")); !os.IsNotExist(err) {
		t.Fatalf("remove did not finish: %v", err)
	}
}

func TestStorageGetResolvesFileContents(t *testing.T) {
	p, r := newDataObjectTestPlugin(t)
	p.storageDir = t.TempDir()
	if err := os.WriteFile(filepath.Join(p.storageDir, "icon.png"), []byte("png"), 0644); err != nil {
		t.Fatal(err)
	}

	var err error
	r.withRuntime(func(rt *goja.Runtime) {
		siyuan := rt.NewObject()
		if err = injectStorage(p, rt, siyuan); err == nil {
			err = rt.Set("siyuan", siyuan)
		}
	})
	if err != nil {
		t.Fatalf("inject storage: %v", err)
	}

	// 存储文件没有媒体类型：即使扩展名对应某种类型，blob() 的 type 也为空串。
	got := r.await(`(async () => {
		const data = await siyuan.storage.get("icon.png");
		const blob = await data.blob();
		return JSON.stringify([await data.text(), Array.from(await data.bytes()), blob.type, await blob.text()]);
	})()`)
	if want := `["png",[112,110,103],"","png"]`; got != want {
		t.Fatalf("storage data = %s, want %s", got, want)
	}
}

// 这些路径曾使 filelock 以“拒绝访问”退出整个内核进程，应当只拒绝对应的 Promise。
func TestStorageFileErrorsRejectPromise(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, `
		globalThis.results = {};
		globalThis.attempt = (name, promise) => promise.then(() => { results[name] = "resolved"; }, (error) => { results[name] = String(error); });
	`)
	if err := os.MkdirAll(filepath.Join(p.storageDir, "folder", "child"), 0755); err != nil {
		t.Fatal(err)
	}
	readOnly := filepath.Join(p.storageDir, "read-only.json")
	if err := os.WriteFile(readOnly, []byte("kept"), 0444); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.Chmod(readOnly, 0644) })

	evalRuntimeTest(t, p, `
		for (const path of ["", ".", "/", "folder", "folder/child", "folder/", "../escape"]) {
			attempt("put " + path, siyuan.storage.put(path, "x"));
			attempt("get " + path, siyuan.storage.get(path));
		}
		attempt("get missing", siyuan.storage.get("missing.json"));
		attempt("put read-only", siyuan.storage.put("read-only.json", "x"));
		attempt("put new", siyuan.storage.put("new/deep/file.json", "content"));
		attempt("put long", siyuan.storage.put("n".repeat(244), "content"));
		0`)
	const total = 18
	waitRuntimeTest(t, "storage promises", func() bool {
		return evalRuntimeTest(t, p, `String(Object.keys(results).length)`) == fmt.Sprint(total)
	})
	for name, want := range map[string]string{
		"put ": "cannot write to storage root", "put .": "cannot write to storage root", "put /": "cannot write to storage root",
		"put folder": "is a directory", "put folder/child": "is a directory", "put folder/": "is a directory",
		"put ../escape": "path traversal not allowed", "get ../escape": "path traversal not allowed", "put new": "resolved", "put long": "resolved",
	} {
		if got := evalRuntimeTest(t, p, fmt.Sprintf(`results[%q]`, name)); !strings.Contains(got, want) {
			t.Errorf("%s = %s, want %s", name, got, want)
		}
	}
	for _, name := range []string{"get ", "get .", "get /", "get folder", "get folder/child", "get folder/", "get missing"} {
		if got := evalRuntimeTest(t, p, fmt.Sprintf(`results[%q]`, name)); got == "resolved" {
			t.Errorf("%s resolved", name)
		}
	}
	entries, err := os.ReadDir(p.storageDir)
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range entries {
		if strings.HasSuffix(entry.Name(), ".tmp") {
			t.Errorf("temporary file left behind: %s", entry.Name())
		}
	}
}

func TestStorageLastPutWins(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, ``)
	for round := range 10 {
		// 内容由长到短，先调用的写入更可能后完成。
		evalRuntimeTest(t, p, `
			globalThis.settled = [];
			for (let i = 0; i < 20; i++) {
				siyuan.storage.put(i % 2 ? "state.json" : "STATE.json".toLowerCase(), "x".repeat((20 - i) * 20000) + i).then(() => settled.push(i));
			}
			0`)
		waitRuntimeTest(t, "storage writes", func() bool { return evalRuntimeTest(t, p, `String(settled.length)`) == "20" })
		if got := evalRuntimeTest(t, p, `settled.join()`); got != "0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19" {
			t.Fatalf("round %d settled in order %s", round, got)
		}
		data, err := os.ReadFile(filepath.Join(p.storageDir, "state.json"))
		if err != nil || strings.TrimLeft(string(data), "x") != "19" {
			t.Fatalf("round %d kept an earlier write: %.10q, %v", round, strings.TrimLeft(string(data), "x"), err)
		}
	}
	if len(p.storageChanges) != 0 {
		t.Fatalf("%d finished changes are still tracked", len(p.storageChanges))
	}
}

func TestStorageRemoveAndPutKeepCallOrder(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, `globalThis.outcome = "";`)
	for range 10 {
		evalRuntimeTest(t, p, `
			outcome = "";
			Promise.all([
				...Array.from({length: 10}, (_, i) => siyuan.storage.put("folder/old-" + i, "old".repeat(20000))),
				siyuan.storage.remove("folder"),
				...Array.from({length: 10}, (_, i) => siyuan.storage.put("folder/new-" + i, "new")),
			]).then(() => { outcome = "done"; }, (error) => { outcome = String(error); });
			0`)
		waitRuntimeTest(t, "storage changes", func() bool { return evalRuntimeTest(t, p, `outcome`) != "" })
		if got := evalRuntimeTest(t, p, `outcome`); got != "done" {
			t.Fatal(got)
		}
		entries, err := os.ReadDir(filepath.Join(p.storageDir, "folder"))
		if err != nil || len(entries) != 10 || slices.ContainsFunc(entries, func(entry os.DirEntry) bool { return !strings.HasPrefix(entry.Name(), "new-") }) {
			t.Fatalf("entries after remove = %v, %v", entries, err)
		}
	}
}

func TestStorageChangesOnUnrelatedPathsRunInParallel(t *testing.T) {
	p := &KernelPlugin{storageDir: t.TempDir()}
	var mu sync.Mutex
	var order []string
	gates := map[string]chan struct{}{}
	register := func(name string, tree bool) {
		gate := make(chan struct{})
		gates[name+fmt.Sprint(len(gates))] = gate
		label := name
		if err := p.changeStorage(filepath.Join(p.storageDir, filepath.FromSlash(name)), tree, func() error {
			mu.Lock()
			order = append(order, label)
			mu.Unlock()
			<-gate
			return nil
		}, func(error) {}); err != nil {
			t.Fatal(err)
		}
	}
	started := func() string {
		mu.Lock()
		defer mu.Unlock()
		sorted := slices.Sorted(slices.Values(order))
		return strings.Join(sorted, " ")
	}
	register("dir/a", false)     // 0
	register("other", false)     // 1
	register("dir", true)        // 2：等待 dir/a
	register("dir/b", false)     // 3：等待 dir
	register("directory", false) // 4：与 dir 只有相同的名称前缀
	waitRuntimeTest(t, "unrelated changes", func() bool { return started() == "dir/a directory other" })
	time.Sleep(20 * time.Millisecond)
	if got := started(); got != "dir/a directory other" {
		t.Fatalf("dependent change started early: %s", got)
	}
	close(gates["dir/a0"])
	waitRuntimeTest(t, "remove", func() bool { return started() == "dir dir/a directory other" })
	close(gates["dir2"])
	waitRuntimeTest(t, "write after remove", func() bool { return started() == "dir dir/a dir/b directory other" })
	close(gates["other1"])
	close(gates["dir/b3"])
	close(gates["directory4"])
	p.storageWrites.Wait()
}
