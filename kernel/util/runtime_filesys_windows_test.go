// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package util

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
	"testing/synctest"
	"time"

	"golang.org/x/sys/windows"
)

func TestFileSysStatusCheckRenameSharingViolation(t *testing.T) {
	for _, temporary := range []bool{true, false} {
		name := "persistent"
		if temporary {
			name = "temporary"
		}
		t.Run(name, func(t *testing.T) {
			target := filepath.Join(t.TempDir(), "check_consistency")
			source := target + "_renamed"
			if err := os.WriteFile(source, []byte("probe"), 0600); err != nil {
				t.Fatal(err)
			}
			// 保持一个未共享删除权限的真实句柄，仅用虚拟时钟控制释放和重试时序。
			f, err := os.Open(source)
			if err != nil {
				t.Fatal(err)
			}
			defer f.Close()
			synctest.Test(t, func(t *testing.T) {
				if temporary {
					time.AfterFunc(50*time.Millisecond, func() { f.Close() })
				}
				start := time.Now()
				err := renameFileSysProbe(source, target)
				elapsed := time.Since(start)
				if temporary {
					if err != nil || elapsed != 100*time.Millisecond {
						t.Fatalf("rename after release took %s: %v", elapsed, err)
					}
					if data, err := os.ReadFile(target); err != nil || string(data) != "probe" {
						t.Fatalf("renamed probe = %q, %v", data, err)
					}
					return
				}
				var linkErr *os.LinkError
				if !errors.Is(err, windows.ERROR_SHARING_VIOLATION) || !errors.As(err, &linkErr) ||
					linkErr.Old != source || linkErr.New != target || elapsed != 250*time.Millisecond {
					t.Fatalf("persistent conflict after %s: %v", elapsed, err)
				}
			})
		})
	}
}

func TestFileSysStatusCheckRenameMissingFileDoesNotRetry(t *testing.T) {
	source := filepath.Join(t.TempDir(), "check_consistency")
	synctest.Test(t, func(t *testing.T) {
		start := time.Now()
		err := renameFileSysProbe(source, source+"_renamed")
		if !errors.Is(err, os.ErrNotExist) || time.Since(start) != 0 {
			t.Fatalf("expected immediate missing file error, got %v after %s", err, time.Since(start))
		}
	})
}
