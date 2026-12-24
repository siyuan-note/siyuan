// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func BenchmarkStartupLanguages(b *testing.B) {
	useBundledLanguages(b)
	b.ReportAllocs()
	for b.Loop() {
		initLang()
	}
}

func BenchmarkAppearanceResources(b *testing.B) {
	source := filepath.Join("..", "..", "app", "appearance")
	// 可指定安装包的资源目录，模拟安装目录和工作空间分属不同磁盘的情况。
	if dir := os.Getenv("SIYUAN_BENCH_APPEARANCE"); dir != "" {
		source = dir
	}
	for _, upgrade := range []bool{false, true} {
		label := "unchanged"
		if upgrade {
			label = "retimed"
		}
		b.Run(label, func(b *testing.B) {
			target := b.TempDir()
			cachePath := filepath.Join(b.TempDir(), "verified.json")
			for range 2 {
				if _, err := installAppearanceResources(source, target, cachePath); err != nil {
					b.Fatal(err)
				}
			}
			b.ReportAllocs()
			var copied, reused int
			for b.Loop() {
				if upgrade {
					b.StopTimer()
					stamp := time.Unix(999999999, 0)
					if err := filepath.WalkDir(target, func(path string, d os.DirEntry, err error) error {
						if err != nil || d.IsDir() {
							return err
						}
						return os.Chtimes(path, stamp, stamp)
					}); err != nil {
						b.Fatal(err)
					}
					b.StartTimer()
				}
				stats, err := installAppearanceResources(source, target, cachePath)
				if err != nil {
					b.Fatal(err)
				}
				copied += stats.copied
				reused += stats.reused
			}
			b.ReportMetric(float64(copied)/float64(b.N), "copies/op")
			b.ReportMetric(float64(reused)/float64(b.N), "reused/op")
		})
	}
}
