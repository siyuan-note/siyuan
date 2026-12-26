// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"
)

func isolateAutoPurge(t *testing.T) {
	t.Helper()
	started, last := autoPurgeRepoAfterFirstSync, lastAutoPurgeRepo
	autoPurgeRepoAfterFirstSync = false
	lastAutoPurgeRepo = time.Time{}
	t.Cleanup(func() {
		purgeCancelMu.Lock()
		defer purgeCancelMu.Unlock()
		if purgeCancel != nil {
			purgeCancel()
			purgeCancel = nil
		}
		autoPurgeRepoAfterFirstSync = started
		lastAutoPurgeRepo = last
	})
}

func TestSyncAutoPurgeRetention(t *testing.T) {
	for _, mode := range []string{"expired first", "last of day"} {
		t.Run(mode, func(t *testing.T) {
			_, repo, _ := prepareAssetDownloadRepoTest(t)
			isolateAutoPurge(t)
			Conf.Repo.Load().RetentionIndexesDaily = 1
			day := time.Now().AddDate(0, 0, -2)
			noon := time.Date(day.Year(), day.Month(), day.Day(), 12, 0, 0, 0, day.Location())
			base, err := repo.Latest()
			if err != nil {
				t.Fatal(err)
			}
			seq := 0
			put := func(created, mtime time.Time) string {
				t.Helper()
				seq++
				index := *base
				index.ID = fmt.Sprintf("%040x", seq)
				index.Created = created.UnixMilli()
				if err := repo.PutIndex(&index); err != nil {
					t.Fatal(err)
				}
				file := filepath.Join(repo.Path, "indexes", index.ID)
				if err := os.Chtimes(file, mtime, mtime); err != nil {
					t.Fatal(err)
				}
				return file
			}
			// 同步或恢复旧快照后，文件修改时间可能与实际快照时间不同。
			want := put(noon, noon)
			var drop string
			if mode == "expired first" {
				drop = put(noon.AddDate(-1, 0, 0), noon.Add(2*time.Hour))
			} else {
				drop = put(noon.Add(-time.Hour), noon.Add(2*time.Hour))
			}
			for range 3 {
				put(time.Now(), time.Now())
			}
			autoPurgeRepo(false)
			if _, err := os.Stat(want); err != nil {
				t.Errorf("recent snapshot lost: %v", err)
			}
			if _, err := os.Stat(drop); !os.IsNotExist(err) {
				t.Errorf("did not drop stale index: %v", err)
			}
		})
	}
}

func TestSyncAutoPurgeConcurrent(t *testing.T) {
	prepareAssetDownloadRepoTest(t)
	isolateAutoPurge(t)
	Conf.Repo.Load().Key = nil
	var wg sync.WaitGroup
	started := make(chan struct{})
	for i := range 12 {
		wg.Go(func() { <-started; autoPurgeRepo(i%2 == 0) })
	}
	close(started)
	wg.Wait()
	if !autoPurgeRepoAfterFirstSync || lastAutoPurgeRepo.IsZero() {
		t.Fatal("automatic purge was not recorded")
	}
}

func TestSyncAutoPurgeCancellation(t *testing.T) {
	isolateAutoPurge(t)
	if beginAutoPurge(true) != nil {
		t.Fatal("cron ran before the first sync")
	}
	exitLock.Lock()
	ctx := beginAutoPurge(false)
	exitLock.Unlock()
	if ctx != nil {
		t.Fatal("purge started during shutdown")
	}
	ctx = beginAutoPurge(false)
	if ctx == nil {
		t.Fatal("first sync did not start a purge")
	}
	cancelPurge()
	if ctx.Err() == nil {
		t.Error("shutdown did not cancel the active purge")
	}
	if beginAutoPurge(true) != nil || beginAutoPurge(false) != nil {
		t.Error("second purge started before the canceled task finished")
	}
}
