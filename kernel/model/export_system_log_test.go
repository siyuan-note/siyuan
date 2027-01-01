// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"archive/zip"
	"errors"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestBlockedTransactionWaitSavesDiagnostic(t *testing.T) {
	// 在独立进程中验证诊断，隔离全局限流状态及其他用例的后台任务。
	const childEnv = "SIYUAN_TEST_BLOCKED_TRANSACTION_DIAGNOSTIC"
	if os.Getenv(childEnv) != "1" {
		command := exec.Command(os.Args[0], "-test.run=^TestBlockedTransactionWaitSavesDiagnostic$", "-test.timeout=30s")
		command.Env = append(os.Environ(), childEnv+"=1")
		if output, err := command.CombinedOutput(); err != nil {
			t.Fatalf("blocked transaction diagnostic subprocess failed: %v\n%s", err, output)
		}
		return
	}
	oldTemp := util.TempDir
	util.TempDir = t.TempDir()
	t.Cleanup(func() { util.TempDir = oldTemp })
	flushLock.Lock()
	isFlushing.Store(true)
	finished := make(chan struct{})
	go func() { FlushTxQueue(); close(finished) }()
	defer func() {
		isFlushing.Store(false)
		flushLock.Unlock()
		<-finished
	}()
	deadline := time.Now().Add(20 * time.Second)
	for {
		data, err := os.ReadFile(filepath.Join(util.TempDir, util.OperationStallLogName))
		if err == nil {
			for _, want := range []string{"flush editing transactions", "wait for transaction queue", "model.FlushTxQueue"} {
				if !strings.Contains(string(data), want) {
					t.Fatalf("diagnostic missing %q", want)
				}
			}
			select {
			case <-finished:
				t.Fatal("transaction wait was bypassed")
			default:
			}
			return
		}
		// Windows 上快照文件可能暂时被占用，继续在既有超时范围内等待可读取状态。
		sharingViolation := runtime.GOOS == "windows" && errors.Is(err, syscall.Errno(32))
		if !os.IsNotExist(err) && !sharingViolation {
			t.Fatal(err)
		}
		if time.Now().After(deadline) {
			t.Fatal("blocked transaction did not save a diagnostic")
		}
		time.Sleep(20 * time.Millisecond)
	}
}

func TestExportSystemLogIncludesStallWhileTransactionsBlocked(t *testing.T) {
	oldTemp, oldHome, oldSystemTemp := util.TempDir, util.HomeDir, util.SystemTempDir
	util.TempDir, util.HomeDir, util.SystemTempDir = t.TempDir(), t.TempDir(), t.TempDir()
	t.Cleanup(func() {
		util.TempDir, util.HomeDir, util.SystemTempDir = oldTemp, oldHome, oldSystemTemp
	})
	expected := map[string]string{
		util.OperationStallLogName: "operation: remove document\nstage: index document history\n",
		util.KernelCrashLogName:    "panic: test kernel crash\n",
	}
	for name, content := range expected {
		if err := os.WriteFile(filepath.Join(util.TempDir, name), []byte(content), 0600); err != nil {
			t.Fatal(err)
		}
	}
	// 持有事务执行锁并标记正在刷新，验证导出不依赖编辑事务完成。
	flushLock.Lock()
	isFlushing.Store(true)
	defer func() { isFlushing.Store(false); flushLock.Unlock() }()
	if exported := ExportSystemLog(); exported == "" {
		t.Fatal("export failed")
	}
	archive, err := zip.OpenReader(filepath.Join(util.TempDir, "export", "system-log.zip"))
	if err != nil {
		t.Fatal(err)
	}
	defer archive.Close()
	for _, entry := range archive.File {
		name := filepath.Base(entry.Name)
		want, ok := expected[name]
		if !ok {
			continue
		}
		reader, err := entry.Open()
		if err != nil {
			t.Fatal(err)
		}
		data, err := io.ReadAll(reader)
		reader.Close()
		if err != nil || string(data) != want {
			t.Fatalf("unexpected %s: %q, %v", name, data, err)
		}
		delete(expected, name)
	}
	if len(expected) != 0 {
		t.Fatalf("missing diagnostics: %v", expected)
	}
}

func TestWriteSystemGoroutineLog(t *testing.T) {
	started, release := make(chan struct{}), make(chan struct{})
	go waitForSystemLogTest(started, release)
	defer close(release)
	<-started

	exportFolder := t.TempDir()
	if err := writeSystemGoroutineLog(exportFolder); err != nil {
		t.Fatal(err)
	}
	content, err := os.ReadFile(filepath.Join(exportFolder, "goroutine.log"))
	if err != nil {
		t.Fatal(err)
	}
	// 除导出请求自身外，也必须包含正在等待的其他协程。
	for _, want := range []string{"goroutine ", "writeSystemGoroutineLog", "waitForSystemLogTest"} {
		if !strings.Contains(string(content), want) {
			t.Fatalf("goroutine log does not contain %q", want)
		}
	}
	if err := writeSystemGoroutineLog(filepath.Join(exportFolder, "missing")); err == nil {
		t.Fatal("expected error for missing export directory")
	}
}

func waitForSystemLogTest(started, release chan struct{}) {
	close(started)
	<-release
}

func TestCollectOptionalSystemLogs(t *testing.T) {
	crashDir, systemTempDir := t.TempDir(), t.TempDir()
	archiveDir := filepath.Join(crashDir, "crash-history")
	if err := os.Mkdir(archiveDir, 0700); err != nil {
		t.Fatal(err)
	}
	for file, content := range map[string]string{
		filepath.Join(crashDir, "app.crash.log"):           "current",
		filepath.Join(archiveDir, "app.crash.log"):         "previous",
		filepath.Join(archiveDir, "app.crash.json"):        "{}",
		filepath.Join(systemTempDir, "SiYuan-install.log"): "installed",
	} {
		if err := os.WriteFile(file, []byte(content), 0600); err != nil {
			t.Fatal(err)
		}
	}
	// 导出使用保存的目录，不依赖已经重定向的临时环境变量。
	t.Setenv("TEMP", t.TempDir())
	t.Setenv("TMP", t.TempDir())
	t.Setenv("TMPDIR", t.TempDir())
	for _, windows := range []bool{false, true} {
		exportFolder := t.TempDir()
		collectOptionalSystemLogs(crashDir, systemTempDir, exportFolder, windows)
		for name, want := range map[string]string{"app.crash.log": "current", "app.crash.json": "{}"} {
			got, err := os.ReadFile(filepath.Join(exportFolder, name))
			if err != nil || string(got) != want {
				t.Fatalf("%s: got %q, err %v", name, got, err)
			}
		}
		got, err := os.ReadFile(filepath.Join(exportFolder, "SiYuan-install.log"))
		if windows && (err != nil || string(got) != "installed") {
			t.Fatalf("installer log: %q, %v", got, err)
		}
		if !windows && !os.IsNotExist(err) {
			t.Fatalf("unexpected installer log: %q, %v", got, err)
		}
	}
}

func TestCopyOptionalSystemLog(t *testing.T) {
	dir := t.TempDir()
	source, target := filepath.Join(dir, "source"), filepath.Join(dir, "target")
	content := "old install\r\nlatest install\r\n"
	if err := os.WriteFile(source, []byte(content), 0600); err != nil {
		t.Fatal(err)
	}
	for _, limit := range []int64{0, 16, 1024} {
		copyOptionalSystemLog(source, target, limit)
		got, err := os.ReadFile(target)
		want := content
		if limit > 0 && int64(len(want)) > limit {
			want = want[int64(len(want))-limit:]
		}
		if err != nil || string(got) != want {
			t.Fatalf("limit %d: got %q, err %v, want %q", limit, got, err, want)
		}
	}
	if err := os.Remove(target); err != nil {
		t.Fatal(err)
	}
	for _, unavailable := range []string{filepath.Join(dir, "missing"), dir} {
		copyOptionalSystemLog(unavailable, target, 1024)
		if _, err := os.Stat(target); !os.IsNotExist(err) {
			t.Fatalf("unexpected output for %s: %v", unavailable, err)
		}
	}
	got, err := os.ReadFile(source)
	if err != nil || string(got) != content {
		t.Fatalf("source changed: %q, %v", got, err)
	}
}
