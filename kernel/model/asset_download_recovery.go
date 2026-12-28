// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"errors"
	"time"

	"github.com/siyuan-note/dejavu"
)

// processAssetDownloadRecovery 仅在同步流程中恢复，并在确认变更前更新内核状态
func processAssetDownloadRecovery(repo *dejavu.Repo, recoverFiles bool) error {
	var id string
	var changes *dejavu.MergeResult
	var err error
	var beforePetals []*Petal
	if recoverFiles {
		// 只在有待恢复的下载时读取：读取会新建 petals.json，新设备首次同步时本机的空列表可能因此胜出。
		if pending, _, pendingErr := repo.AssetDownloadChanges(); pendingErr == nil && pending != "" {
			beforePetals = getPetals()
		}
		keepPetalsDuringCheckout(func() bool {
			id, changes, err = repo.RecoverAssetDownloads(newSyncContext())
			// 没有需要恢复的下载时也会成功，但 id 为空，不表示之前中断的仓库操作已写入全部文件。
			return err == nil && id != ""
		})
	} else {
		id, changes, err = repo.AssetDownloadChanges()
	}
	if changes != nil && changes.DataChanged() {
		changes = syncCheckoutUnindexed(changes)
		if handled, prepareErr := reconcileSyncCheckoutChanges(changes); prepareErr != nil {
			return errors.Join(err, prepareErr)
		} else if !handled {
			mode := "c"
			if recoverFiles {
				mode = "a"
				calcPetalDiff(beforePetals, changes)
			}
			processSyncMergeResult(false, false, changes, &dejavu.TrafficStat{}, mode, 0, true, nil)
		}
	}
	if id != "" && err == nil {
		err = repo.AcknowledgeAssetDownloadChanges(id)
	}
	return err
}

func processAssetSyncMergeResult(repo *dejavu.Repo, exit, byHand bool, changes *dejavu.MergeResult,
	traffic *dejavu.TrafficStat, mode string, elapsed time.Duration) error {
	id, _, err := repo.AssetDownloadChanges()
	if err != nil {
		return err
	}
	processSyncMergeResult(exit, byHand, syncCheckoutUnindexed(changes), traffic, mode, elapsed, id != "" || IsSyncCheckoutApplying(), nil)
	if exit || id == "" {
		return nil
	}
	return repo.AcknowledgeAssetDownloadChanges(id)
}

// finishAssetDownloadRecovery 处理同步失败前已经落盘的变更，未完成的恢复记录继续保留
func finishAssetDownloadRecovery(repo *dejavu.Repo, syncErr *error) {
	*syncErr = errors.Join(*syncErr, processAssetDownloadRecovery(repo, false))
}
