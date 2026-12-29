// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"time"

	"github.com/siyuan-note/dejavu"
	"github.com/siyuan-note/dejavu/cloud"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/util"
)

// syncSourceIdentity excludes encryption keys, credentials and transport options.
func syncSourceIdentity(provider int, c *cloud.Conf) string {
	dir := c.Dir
	if provider == conf.ProviderS3 {
		dir = ""
	}
	identity := []string{fmt.Sprint(provider), dir}
	switch provider {
	case conf.ProviderSiYuan:
		identity = append(identity, c.Server, c.UserID)
	case conf.ProviderS3:
		if c.S3 != nil {
			identity = append(identity, c.S3.Endpoint, c.S3.Bucket)
		}
	case conf.ProviderWebDAV:
		if c.WebDAV != nil {
			identity = append(identity, c.WebDAV.Endpoint, c.WebDAV.Username)
		}
	case conf.ProviderLocal:
		if c.Local != nil {
			identity = append(identity, filepath.Clean(c.Local.Endpoint))
		}
	}
	data, _ := json.Marshal(identity)
	return fmt.Sprintf("%x", sha256.Sum256(data))
}

// prepareSyncSourceChange runs with the sync and asset-source locks held.
// Enroll the old identity before its configuration is replaced, including legacy workspaces.
func prepareSyncSourceChange() (err error) {
	if _, err = os.Stat(filepath.Join(util.RepoDir, "refs", "latest-sync")); errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	repo, err := newRepositoryWithAssetSourceLocked()
	if err != nil {
		return err
	}
	if err = repo.BindLegacySyncSource(); err != nil {
		return err
	}
	checkout, err := prepareRepoCheckout(repo)
	if err != nil {
		return err
	}
	defer checkout.finish(repo, &err)
	ctx := repoProgressContext(repo, newSyncContext())
	_, err = repo.IndexWithOptions("Backup before changing sync source", false, ctx, dejavu.IndexOptions{FullCheck: true})
	return
}

// 切换服务或预览时，已有写请求可能持有工作空间读锁，正在等待同步锁或资源来源锁。
// 只在取得写保护前失败时让出两把锁，等已有写请求结束后从头检查一次，不复用旧的窗口确认或快照。
func withSyncSourceRetry(attempt func() error) error {
	release := lockAssetSourceChange()
	defer release()
	err := attempt()
	if err != errSyncWorkspaceBusy {
		return err
	}
	settings, repo, user := Conf.Sync.Load(), Conf.Repo.Load(), Conf.GetUser()
	server := util.GetCloudServer()
	release()
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if lockAssetRelink(ctx, &dataImportAccess) != nil {
		return err
	}
	dataImportAccess.Unlock()

	// 重试不排在其他同步操作后面，也不覆盖等待期间用户改选的来源。
	if !syncLock.TryLock() {
		return err
	}
	isSyncing.Store(true)
	defer unlockSync()
	if !assetDownloadSourceMu.TryLock() {
		return err
	}
	defer assetDownloadSourceMu.Unlock()
	if util.IsExiting.Load() || util.ReadOnly || user != Conf.GetUser() || server != util.GetCloudServer() ||
		repo != Conf.Repo.Load() || !reflect.DeepEqual(settings, Conf.Sync.Load()) {
		return err
	}
	if recoveryErr := checkDataImportRecovery(); recoveryErr != nil {
		return recoveryErr
	}
	return attempt()
}

// SyncSourceErrorMessage 预览与切换来源时也可能遇到写保护冲突，向用户显示与同步相同的重试提示。
func SyncSourceErrorMessage(err error) string {
	if isSyncCheckoutBusy(err) {
		return Conf.Language(239)
	}
	return err.Error()
}

func GetSyncSourceState() (ret apicontract.SyncSourceState, err error) {
	err = withSyncSourceRetry(func() error {
		state, attemptErr := getSyncSourceStateLocked()
		ret = state
		return attemptErr
	})
	return
}

func getSyncSourceStateLocked() (ret apicontract.SyncSourceState, err error) {
	repo, err := newRepositoryWithAssetSourceLocked()
	if err != nil {
		return ret, err
	}
	sourceChanged, err := repo.SyncSourceChanged()
	if err != nil || !sourceChanged && Conf.Sync.Load().Mode != 3 {
		return ret, err
	}
	// 空目录会返回空索引。已有引用指向的快照缺失时，不能据此预览单向上传。
	remote, err := repo.GetCloudLatest(newSyncContext())
	if err != nil {
		return ret, err
	}
	checkout, err := prepareRepoCheckout(repo)
	if err != nil {
		return ret, err
	}
	defer checkout.finish(repo, &err)
	// 换源前的备份已经完整读取本地文件，预览复用未变化的文件记录。确认任一方向时仍完整校验，
	// 即使外部编辑保留了大小和修改时间，也会在写入前拒绝过期预览。
	if _, err = repo.Index("Preview one-way sync", false, repoProgressContext(repo, newSyncContext())); err != nil {
		return ret, err
	}
	preview, err := repo.PreviewSyncSource(remote, newSyncContext())
	if err != nil {
		return ret, err
	}
	c, err := buildCloudConf()
	if err != nil {
		return ret, err
	}
	ret = apicontract.SyncSourceState{Pending: sourceChanged && remote.ID != "", Source: syncSourceIdentity(Conf.Sync.Load().Provider, c),
		LocalID: preview.LocalID, CloudID: remote.ID, LocalFiles: preview.LocalFiles, CloudFiles: len(remote.Files),
		CloudCreated: remote.Created, CloudDevice: remote.SystemName, UploadFiles: preview.UploadFiles,
		OverwriteFiles: preview.OverwriteFiles, RemoveFiles: preview.RemoveFiles}
	if remote.ID == "" {
		ret.RemoveFiles = 0
	}
	if ret.CloudDevice == "" {
		ret.CloudDevice = remote.SystemID
	}
	return
}

// SyncSourceDecision pins an explicit choice to the source and snapshots shown in the preview.
type SyncSourceDecision struct{ Source, LocalID, CloudID string }

// The caller already saved editors, drained transactions and holds the write guard.
// Do not wait for a transaction worker which may itself be waiting for that guard.
func indexRepoForSourceDecision(repo *dejavu.Repo, upload bool) (err error) {
	if upload {
		if err = checkRepositoryPasswordMigration(); err != nil {
			return
		}
	}
	if err = processAssetDownloadRecovery(repo, true); err != nil {
		return
	}
	_, err = repo.IndexWithOptions("[Sync] Confirm one-way sync", true, repoProgressContext(repo, newSyncContext()), dejavu.IndexOptions{FullCheck: true})
	return
}

func applySyncSourceDecision(context map[string]interface{}, decisions []SyncSourceDecision) error {
	if len(decisions) == 0 {
		return nil
	}
	d := decisions[0]
	c, err := buildCloudConf()
	if err != nil {
		return err
	}
	if d.Source != syncSourceIdentity(Conf.Sync.Load().Provider, c) || d.LocalID == "" {
		return dejavu.ErrSyncSourcePreviewChanged
	}
	context[dejavu.CtxExpectedSyncLocal] = d.LocalID
	context[dejavu.CtxExpectedSyncCloud] = d.CloudID
	return nil
}

// 预览失效由方向对话框就地处理，通知记录插件写入数据会使刚刷新的预览再次失效。
func pushSyncSourceDecisionError(msg string, err error) error {
	if errors.Is(err, dejavu.ErrSyncSourcePreviewChanged) {
		return err
	}
	return pushSyncError(msg, err)
}
