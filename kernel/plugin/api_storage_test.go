// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
	"weak"

	"github.com/dop251/goja"
	"github.com/siyuan-note/filelock"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestStorageWriteRechecksWorkspaceAdmission(t *testing.T) {
	previousConf, previousReadonly := model.Conf, util.ReadOnly
	t.Cleanup(func() { model.Conf, util.ReadOnly = previousConf, previousReadonly })
	model.Conf = model.NewAppConf()
	p := &KernelPlugin{}
	util.ReadOnly = true
	if done, err := p.beginStorageWrite(); err == nil {
		done()
		t.Fatal("plugin admitted a storage write after the workspace became read-only")
	}
	util.ReadOnly = false
	done, err := p.beginStorageWrite()
	if err != nil {
		t.Fatal(err)
	}
	done()
}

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

// 同一任务在保存之后陷入死循环或使运行时不可用时插件会停止，已经调用的保存与删除仍然完成。
func TestStorageChangesSurviveStuckTask(t *testing.T) {
	for name, stuck := range map[string]string{
		"loop":                 `while (true) {}`,
		"recursion after wait": `await null; recurse(0);`,
	} {
		t.Run(name, func(t *testing.T) {
			setRuntimeTestWorkspace(t)
			setLifecycleTestLimits(t)
			p := startRuntimeTestPluginOnce(t, recursionTestHelpers+`siyuan.rpc.bind("save", async () => {
				siyuan.storage.put("state.json", "new");
				siyuan.storage.remove("old.json");
				`+stuck+`
			});`)
			for _, file := range []string{"state.json", "old.json"} {
				if err := writeStorageFile(filepath.Join(p.storageDir, file), []byte("old")); err != nil {
					t.Fatal(err)
				}
			}
			go p.callRpcMethod(context.Background(), "save", nil)
			state := func() string {
				data, _ := os.ReadFile(filepath.Join(p.storageDir, "state.json"))
				_, err := os.Stat(filepath.Join(p.storageDir, "old.json"))
				return fmt.Sprintf("%s, removed %v", data, os.IsNotExist(err))
			}
			waitRuntimeTest(t, "storage changes", func() bool { return state() == "new, removed true" })
			runtimeTestWithin(t, 10*time.Second, "stop", func() { p.stop() })
			if got := state(); got != "new, removed true" {
				t.Errorf("after stop: %s", got)
			}
		})
	}
}

// 取消插件的操作时正在执行的任务仍可以保存。
func TestStorageWriteWhileStopping(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPluginOnce(t, `siyuan.plugin.lifecycle.onunload = () => {
		setImmediate(() => setImmediate(() => { // 在 onunload 完成之后执行
			for (const end = Date.now() + 50; Date.now() < end;) {}
			siyuan.storage.put("state.json", "saved");
		}));
	};`)
	runtimeTestWithin(t, 10*time.Second, "stop", func() {
		if ok, err := p.stop(); !ok || err != nil {
			t.Errorf("stop = %v, %v", ok, err)
		}
	})
	if data, err := os.ReadFile(filepath.Join(p.storageDir, "state.json")); err != nil || string(data) != "saved" {
		t.Errorf("save = %q, %v", data, err)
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

// 同时执行的修改过多时，每个修改占用的系统线程会使内核进程退出。
func TestStorageChangesLimitParallelism(t *testing.T) {
	p := &KernelPlugin{storageDir: t.TempDir()}
	var running, highest, finished atomic.Int64
	for i := range 4 * storageParallelism {
		dir := filepath.Join(p.storageDir, fmt.Sprint(i))
		change := func() error {
			highest.Store(max(highest.Load(), running.Add(1)))
			time.Sleep(time.Millisecond)
			running.Add(-1)
			return nil
		}
		// 每个删除都等待先前对同一目录的写入，等待者不能占用执行写入所需的位置。
		for _, tree := range []bool{false, true} {
			if err := p.changeStorage(dir, tree, change, func(error) { finished.Add(1) }); err != nil {
				t.Fatal(err)
			}
		}
	}
	runtimeTestWithin(t, 10*time.Second, "storage changes", p.storageWrites.Wait)
	if finished.Load() != 8*storageParallelism || highest.Load() > storageParallelism {
		t.Errorf("finished %d changes, at most %d at the same time", finished.Load(), highest.Load())
	}
}

// 等待文件锁的读取再多，也不推迟对其他文件的写入。
func TestStorageReadsDoNotBlockWrites(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, "")
	locked := filepath.Join(p.storageDir, "locked")
	filelock.Lock(locked)
	unlock := sync.OnceFunc(func() { filelock.Unlock(locked) })
	t.Cleanup(unlock) // 在停止插件之前执行
	if got := evalRuntimeTestAsync(t, p, fmt.Sprintf(`(async () => {
		globalThis.reads = [];
		for (let i = 0; i < %d; i++) { reads.push(siyuan.storage.get("locked").catch(() => "missing")); }
		await siyuan.storage.put("free", "x");
		return "written";
	})()`, 2*storageParallelism)); got != "written" {
		t.Fatal(got)
	}
	unlock()
	if got := evalRuntimeTestAsync(t, p, `Promise.all(reads).then((all) => all.every((result) => result === "missing"))`); got != "true" {
		t.Errorf("reads = %s", got)
	}
}

// 读取得到先调用的修改之后的状态，不需要等待那些修改返回的 Promise。
func TestStorageReadsFollowEarlierChanges(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, "")
	if got := evalRuntimeTestAsync(t, p, `(async () => {
		const {get, put, remove, list} = siyuan.storage, names = (entries) => entries.map((entry) => entry.name).sort().join();
		const results = [];
		for (let i = 0; i < 10; i++) {
			put("dir/a", "1");
			put("dir/a", "2" + i);
			put("dir/b", "x");
			const written = await Promise.all([get("dir/a").then((file) => file.text()), list("dir").then(names)]);
			remove("dir/a");
			const removed = await Promise.all([get("dir/a").catch(() => "missing"), list("dir").then(names)]);
			remove("dir");
			results.push([written[0] === "2" + i, written[1], removed.join(" "), await list("dir").catch(() => "missing")].join(" "));
		}
		return [...new Set(results)].join("; ");
	})()`); got != "true a,b missing b missing" {
		t.Errorf("results = %s", got)
	}
}

// 对同一文件尚未开始的写入由之后的写入替换，每次调用仍按顺序得到结果；中间有删除时不能提前到删除之前。
func TestStorageWritesReplaceWaitingWrites(t *testing.T) {
	p := &KernelPlugin{storageDir: t.TempDir()}
	var mu sync.Mutex
	var ran, settled []string
	failure := errors.New("write failed")
	register := func(name string, tree bool, label string, change func() error) {
		t.Helper()
		if err := p.changeStorage(filepath.Join(p.storageDir, filepath.FromSlash(name)), tree, func() error {
			mu.Lock()
			ran = append(ran, label)
			mu.Unlock()
			if change != nil {
				return change()
			}
			return nil
		}, func(err error) {
			if err != nil {
				label += "!"
			}
			mu.Lock()
			settled = append(settled, label)
			mu.Unlock()
		}); err != nil {
			t.Fatal(err)
		}
	}
	started, gate := make(chan struct{}), make(chan struct{})
	register("dir/a", false, "1", func() error { close(started); <-gate; return nil })
	<-started // 已经开始的写入不能替换
	register("dir/a", false, "2", nil)
	register("dir/a", false, "3", nil)
	register("dir/a", false, "4", func() error { return failure })
	register("dir", true, "remove", nil)
	register("dir/a", false, "5", nil)
	register("dir/a", false, "6", nil)
	register("dir/a", true, "remove file", nil)
	register("dir/a", false, "7", nil)
	register("dir/A", false, "other case", nil) // 区分大小写时是另一个文件
	register("dir/a", false, "8", nil)
	close(gate)
	p.storageWrites.Wait()

	if got, want := strings.Join(ran, ","), "1,4,remove,6,remove file,7,other case,8"; got != want {
		t.Errorf("ran %s, want %s", got, want)
	}
	if got, want := strings.Join(settled, ","), "1,2!,3!,4!,remove,5,6,remove file,7,other case,8"; got != want {
		t.Errorf("settled %s, want %s", got, want)
	}
	if len(p.storageChanges) != 0 {
		t.Errorf("%d finished changes are still tracked", len(p.storageChanges))
	}
}

// 等待中的修改不能使已经完成的写入继续占用内存。
func TestFinishedStorageWritesReleaseContent(t *testing.T) {
	p := &KernelPlugin{storageDir: t.TempDir()}
	gate := make(chan struct{})
	register := func(name string, tree bool, change func() error) <-chan struct{} {
		t.Helper()
		settled := make(chan struct{})
		if err := p.changeStorage(filepath.Join(p.storageDir, "dir", name), tree, change, func(error) { close(settled) }); err != nil {
			t.Fatal(err)
		}
		return settled
	}
	register("slow", false, func() error { <-gate; return nil })
	var released weak.Pointer[[1 << 16]byte]
	write := func() func() error {
		content := new([1 << 16]byte)
		released = weak.Make(content)
		return func() error { content[0]++; return nil }
	}
	written := register("finished", false, write())
	register("", true, func() error { return nil }) // 等待上面两次写入
	<-written
	waitRuntimeTest(t, "content of the finished write", func() bool { runtime.GC(); return released.Value() == nil })
	close(gate)
	p.storageWrites.Wait()
}

func TestStorageListReturnsPlainData(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, plainDataTestScript)
	if err := os.WriteFile(filepath.Join(p.storageDir, "a.json"), []byte(`{"b":1,"a":2}`), 0600); err != nil {
		t.Fatal(err)
	}
	evalRuntimeTest(t, p, `
		Promise.all([siyuan.storage.list(""), siyuan.storage.get("a.json").then((data) => data.json())]).then(([list, data]) => {
			globalThis.result = JSON.stringify([Object.keys(list[0]), list[0].name, list[0].isDir, data, plainDataProblems(list), plainDataProblems(data)]);
		}, (e) => { globalThis.result = String(e); });
		0`)
	waitRuntimeTest(t, "storage.list", func() bool { return evalRuntimeTest(t, p, `typeof result`) == "string" })
	want := `[["isDir","isSymlink","name","updated"],"a.json",false,{"b":1,"a":2},"",""]`
	if got := evalRuntimeTest(t, p, "result"); got != want {
		t.Fatalf("storage.list = %s, want %s", got, want)
	}
}

func TestStoragePutContentTypes(t *testing.T) {
	setRuntimeTestWorkspace(t)
	p := startRuntimeTestPlugin(t, `
		const bytes = new Uint8Array([0, 1, 127, 128, 200, 255]);
		const put = (content) => siyuan.storage.put("state", content).then(() => "stored");
	`)
	path := filepath.Join(p.storageDir, "state")
	for _, test := range []struct{ name, content, want string }{
		{"Uint8Array", `bytes`, "\x00\x01\x7f\x80\xc8\xff"},
		{"subarray", `bytes.subarray(3, 5)`, "\x80\xc8"},
		{"Uint16Array with offset", `new Uint16Array(bytes.buffer, 2, 2)`, "\x7f\x80\xc8\xff"},
		{"DataView with offset", `new DataView(bytes.buffer, 4, 2)`, "\xc8\xff"},
		{"Buffer", `Buffer.from([255, 0, 128])`, "\xff\x00\x80"},
		{"ArrayBuffer", `bytes.buffer`, "\x00\x01\x7f\x80\xc8\xff"},
		{"Blob", `new Blob([bytes.subarray(4), "é"])`, "\xc8\xffé"},
		{"File", `new File(["f"], "name")`, "f"},
		{"empty Uint8Array", `new Uint8Array(0)`, ""},
		{"string", `"é"`, "é"},
		{"text of a former failure", `"[object Object]"`, "[object Object]"},
		{"number", `1`, "1"},
		{"null", `null`, "null"},
		{"array", `[1, 2]`, "1,2"},
		{"object with toString", `({toString: () => "custom"})`, "custom"},
		{"changed after the call", `(() => { const data = bytes.slice(); Promise.resolve().then(() => data.fill(9)); return data; })()`,
			"\x00\x01\x7f\x80\xc8\xff"},
	} {
		if got := evalRuntimeTestAsync(t, p, `put(`+test.content+`)`); got != "stored" {
			t.Errorf("%s: put rejected: %s", test.name, got)
		} else if data, err := os.ReadFile(path); err != nil || string(data) != test.want {
			t.Errorf("%s: stored %q, %v, want %q", test.name, data, err, test.want)
		}
	}

	// 得不到内容的值不能覆盖原有文件。
	if got := evalRuntimeTestAsync(t, p, `put("kept")`); got != "stored" {
		t.Fatal(got)
	}
	for _, test := range []struct{ content, want string }{
		{`{a: 1}`, "TypeError: the content must be a string"},
		{`new Map()`, "TypeError: the content must be a string"},
		{`Promise.resolve("text")`, "TypeError: the content must be a string"},
		{`Symbol("s")`, "TypeError: Cannot convert a Symbol value to a string"},
		{`{toString() { throw new RangeError("no"); }}`, "RangeError: no"},
	} {
		if got := evalRuntimeTestAsync(t, p, `put(`+test.content+`)`); !strings.HasPrefix(got, test.want) {
			t.Errorf("put(%s) = %q, want prefix %q", test.content, got, test.want)
		}
	}
	if data, err := os.ReadFile(path); err != nil || string(data) != "kept" {
		t.Errorf("rejected put changed the file: %q, %v", data, err)
	}
}
