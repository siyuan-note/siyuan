// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package util

import (
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime/debug"
	"time"
)

const (
	KernelCrashLogName = "kernel.crash.log"
	kernelCrashPending = "kernel.crash.pending"
	kernelCrashLimit   = 8 << 20
)

// 桌面端忽略内核标准错误，额外接收 Go 运行时的致命错误，不改变原有退出行为。
// 仅在持有工作空间锁时启用，正常重启保留最近一次崩溃现场。
func startKernelCrashLog(dir string) error {
	pending := filepath.Join(dir, kernelCrashPending)
	info, err := os.Lstat(pending)
	if err == nil {
		if !info.Mode().IsRegular() {
			return fmt.Errorf("invalid kernel crash log: %s", pending)
		}
		if info.Size() > 0 {
			if err = saveKernelCrashLog(dir, pending, info); err != nil {
				return err
			}
		}
		if err = os.Remove(pending); err != nil {
			return err
		}
	} else if !os.IsNotExist(err) {
		return err
	}

	file, err := os.OpenFile(pending, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	defer file.Close()
	return debug.SetCrashOutput(file, debug.CrashOptions{})
}

func stopKernelCrashLog() {
	_ = debug.SetCrashOutput(nil, debug.CrashOptions{})
}

// 保留开头的异常原因和出错协程，快照完整写入后再替换上次的日志。
func saveKernelCrashLog(dir, pending string, info os.FileInfo) error {
	input, err := os.Open(pending)
	if err != nil {
		return err
	}
	defer input.Close()
	output, err := os.CreateTemp(filepath.Join(dir, "os"), "kernel-crash-*")
	if err != nil {
		return err
	}
	defer os.Remove(output.Name())
	_, err = fmt.Fprintf(output, "time: %s\ntruncated: %t\n\n", info.ModTime().Format(time.RFC3339), info.Size() > kernelCrashLimit)
	if err == nil {
		_, err = io.CopyN(output, input, min(info.Size(), kernelCrashLimit))
	}
	if closeErr := output.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	return os.Rename(output.Name(), filepath.Join(dir, KernelCrashLogName))
}
