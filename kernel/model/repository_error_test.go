// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"errors"
	"fmt"
	"html"
	"sync"
	"testing"

	"github.com/siyuan-note/dejavu"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestRepoFailureNotice(t *testing.T) {
	previousConf, previousLangs := Conf, util.Langs
	t.Cleanup(func() { Conf, util.Langs = previousConf, previousLangs })
	terms := map[int]string{80: "Sync failed: %s", 84: "Backup failed: %s"}
	util.Langs = map[string]map[int]string{"en": terms}
	for _, tc := range []struct {
		cause          error
		key, folderKey int
		advice         string
	}{
		{dejavu.ErrInvalidSnapshotRef, 487, 487, "local"},
		{dejavu.ErrMissingSnapshotIndex, 488, 488, "local"},
		{dejavu.ErrMissingLatestIndex, 489, 503, "all"},
		{dejavu.ErrMissingSyncIndex, 490, 504, "all"},
		{dejavu.ErrSnapshotIndexMismatch, 491, 491, "local"},
		{dejavu.ErrInvalidSnapshotIndex, 492, 492, "local"},
		{dejavu.ErrMissingSnapshotFile, 493, 493, "local"},
		{dejavu.ErrMissingSnapshotChunk, 494, 494, "local"},
		{dejavu.ErrRepoReadPermission, 495, 495, "permission"},
		{dejavu.ErrSnapshotFileRead, 496, 496, "local"},
		{dejavu.ErrInconsistentIndexedFile, 497, 497, "local"},
		{dejavu.ErrCloudFileMismatch, 498, 505, "retry"},
		{dejavu.ErrCloudChunkMismatch, 499, 506, "retry"},
		{dejavu.ErrCloudHistoryMismatch, 500, 507, "history"},
		{dejavu.ErrMissingSyncData, 501, 501, "all"},
		{dejavu.ErrMissingBackupData, 502, 502, "local"},
		{dejavu.ErrRepoFatal, 23, 23, "all"},
	} {
		for _, provider := range []int{conf.ProviderSiYuan, conf.ProviderLocal, conf.ProviderS3, conf.ProviderWebDAV} {
			Conf = &AppConf{Lang: "en", Sync: NewConfSection(&conf.Sync{Provider: provider})}
			key := tc.key
			if provider == conf.ProviderLocal {
				key = tc.folderKey
			}
			terms[key] = fmt.Sprintf("reason %d", key)
			err := fmt.Errorf("private/path: %w", tc.cause)
			for _, title := range []int{80, 84} {
				msg, notice := RepoFailureNotice(err, title == 84)
				want := fmt.Sprintf(terms[title], terms[key]+" (Provider: "+conf.ProviderToStr(provider)+")")
				if msg != want || notice != fmt.Sprintf("%d;%d;%s;%s", title, key, tc.advice, conf.ProviderToStr(provider)) {
					t.Fatalf("%v: got %q, %q, want %q and advice %q", tc.cause, msg, notice, want, tc.advice)
				}
				if title == 80 && msg != formatSyncRepoErrorMsg(err) {
					t.Fatalf("status and notification disagree for %v", err)
				}
			}
		}
	}
	if msg, notice := RepoFailureNotice(dejavu.ErrCloudLocked, false); msg != "" || notice != "" {
		t.Fatalf("unexpected notice for unrelated failure: %q, %q", msg, notice)
	}
}

func TestFormatSyncRepoErrorMsg(t *testing.T) {
	previousConf := Conf
	const lang = "sync-error-test"
	previousLang, hadLang := util.Langs[lang]
	util.Langs[lang] = map[int]string{
		43: "Cloud quota exceeded [%s]",
		68: "Subscribe to upgrade cloud quota [%s]",
		80: "Sync failed: %s",
	}
	t.Cleanup(func() {
		Conf = previousConf
		if hadLang {
			util.Langs[lang] = previousLang
		} else {
			delete(util.Langs, lang)
		}
	})

	for _, provider := range []int{conf.ProviderSiYuan, conf.ProviderLocal, conf.ProviderS3, conf.ProviderWebDAV} {
		for _, plan := range []float64{-1, 0, 2} {
			for _, repoErr := range []error{
				dejavu.ErrCloudStorageSizeExceeded,
				fmt.Errorf("wrapped: %w", dejavu.ErrCloudStorageSizeExceeded),
				errors.New("unexpected <error>"),
			} {
				t.Run(fmt.Sprintf("%d/%g/%s", provider, plan, repoErr), func(t *testing.T) {
					Conf = &AppConf{
						userLock: &sync.RWMutex{},
						Lang:     lang,
						Sync:     NewConfSection(&conf.Sync{Provider: provider}),
						User:     &conf.User{UserSiYuanRepoSize: 8 * 1000 * 1000 * 1000, UserSiYuanSubscriptionPlan: plan},
					}
					want := "Sync failed: " + html.EscapeString(repoErr.Error()) + " (Provider: " + conf.ProviderToStr(provider) + ")"
					if provider == conf.ProviderSiYuan && errors.Is(repoErr, dejavu.ErrCloudStorageSizeExceeded) {
						want = "Cloud quota exceeded [8 GB]"
						if plan == 2 {
							want = "Subscribe to upgrade cloud quota [8 GB]"
						}
					}
					if got := formatSyncRepoErrorMsg(repoErr); got != want {
						t.Fatalf("got %q, want %q", got, want)
					}
				})
			}
		}
	}
}
