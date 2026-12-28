// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/siyuan-note/dejavu"
	"github.com/siyuan-note/dejavu/cloud"
	"github.com/siyuan-note/dejavu/entity"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/util"
)

// 资源下载不持有同步锁，避免调用方的笔记本读锁与同步后的笔记本更新互相等待。
var assetDownloadSourceMu sync.RWMutex

func assetDownloadStatePath() string {
	return filepath.Join(util.ConfDir, "asset-downloads.json")
}

func assetDownloadStateExists() (bool, error) {
	return dejavu.AssetDownloadStateExists(assetDownloadStatePath(), util.RepoDir)
}

// assetDownloadScope 只绑定资源来源，不将令牌、超时或并发等连接选项作为仓库身份。
func assetDownloadScope(provider int, c *cloud.Conf, key []byte) string {
	dir := c.Dir
	if provider == conf.ProviderS3 {
		dir = ""
	}
	identity := []string{fmt.Sprint(provider), dir, fmt.Sprintf("%x", sha256.Sum256(key))}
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

// DeferredSyncAssets 仅读取逻辑清单，不发起下载。
func DeferredSyncAssets() ([]*entity.File, error) {
	return deferredSyncAssets()
}

func deferredSyncAssets() ([]*entity.File, error) {
	confRepoSnapshot := Conf.LoadRepo()

	exists, err := assetDownloadStateExists()
	if err != nil || !exists {
		return nil, err
	}
	if confRepoSnapshot == nil || len(confRepoSnapshot.Key) == 0 {
		return nil, errors.New(Conf.Language(377))
	}
	return dejavu.ReadDeferredAssets(assetDownloadStatePath(), confRepoSnapshot.Key)
}

// validateAssetDownloadSourceScope 在公布新的账号身份前保留未完成的资源与历史恢复来源。
func validateAssetDownloadSourceScope(scope string) error {
	confRepoSnapshot := Conf.LoadRepo()

	exists, err := assetDownloadStateExists()
	if err != nil || !exists {
		return err
	}
	if confRepoSnapshot == nil || len(confRepoSnapshot.Key) == 0 {
		return errors.New(Conf.Language(377))
	}
	stored, err := dejavu.ReadAssetDownloadScope(assetDownloadStatePath(), confRepoSnapshot.Key)
	if err != nil || stored == scope {
		return err
	}
	return requireCompleteAssetDownloads()
}

func checkAssetDownloadAccess() error {
	confSyncSnapshot := Conf.LoadSync()

	if confSyncSnapshot == nil || !confSyncSnapshot.Enabled || Conf.GetUser() == nil {
		return errors.New(Conf.Language(376))
	}
	switch confSyncSnapshot.Provider {
	case conf.ProviderSiYuan:
		if !IsSubscriber() {
			return errors.New(Conf.Language(376))
		}
	case conf.ProviderS3, conf.ProviderWebDAV, conf.ProviderLocal:
		if !IsPaidUser() {
			return errors.New(Conf.Language(376))
		}
	}
	return nil
}

func dataRelativeAssetPath(absPath string) (string, error) {
	if !filepath.IsAbs(absPath) {
		return "", fmt.Errorf("asset path must be absolute")
	}
	rel, err := filepath.Rel(util.DataDir, filepath.Clean(absPath))
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return "", fmt.Errorf("asset path is outside data directory")
	}
	if rel == "." {
		return "/", nil
	}
	return "/" + filepath.ToSlash(rel), nil
}

// EnsureAssetLocal 在调用方完成访问校验后补齐资源，下载内容仍由原有读取流程认证。
func EnsureAssetLocal(absPath string) error {
	if _, err := os.Stat(absPath); err == nil {
		return nil
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	assetDownloadSourceMu.RLock()
	defer assetDownloadSourceMu.RUnlock()
	rel, err := dataRelativeAssetPath(absPath)
	if err != nil {
		return err
	}
	files, err := deferredSyncAssets()
	if err != nil {
		return err
	}
	for _, file := range files {
		if file.Path == rel {
			if repoFileNeedsDownload(file) {
				if err = checkAssetDownloadAccess(); err != nil {
					return err
				}
			}
			repo, repoErr := newSyncRepositoryWithAssetSourceLocked()
			if repoErr != nil {
				return repoErr
			}
			var downloaded bool
			handleCloudError := cloudRepoErrorHandler()
			if downloaded, err = repo.EnsureAsset(rel, newSyncContext()); err != nil {
				handleCloudError(err)
				return fmt.Errorf("%s: %w", Conf.Language(376), err)
			}
			if downloaded {
				HandleAssetsChangeEvent(absPath)
			}
			return nil
		}
	}
	return &os.PathError{Op: "open", Path: absPath, Err: os.ErrNotExist}
}

// EnsureAssetPrefixLocal 补齐逻辑清单中的目录内容，不能仅遍历本地磁盘。
func EnsureAssetPrefixLocal(absPrefix string) error {
	return ensureAssetPrefixesLocal(absPrefix)
}

func ensureAssetPrefixesLocal(absPrefixes ...string) error {
	dirs := make([]string, 0, len(absPrefixes))
	for _, abs := range absPrefixes {
		prefix, err := dataRelativeAssetPath(abs)
		if err != nil {
			return err
		}
		dirs = append(dirs, strings.TrimSuffix(prefix, "/")+"/")
	}
	return ensureMatchingAssetsLocal(func(p string) (bool, error) {
		for _, dir := range dirs {
			if p == dir[:len(dir)-1] || strings.HasPrefix(p, dir) {
				return true, nil
			}
		}
		return false, nil
	})
}

func ensureMatchingAssetsLocal(match func(string) (bool, error)) error {
	files, err := deferredSyncAssets()
	if err != nil || len(files) == 0 {
		return err
	}
	hasDeferred := false
	for _, file := range files {
		if hit, matchErr := match(file.Path); matchErr != nil {
			return matchErr
		} else if hit {
			hasDeferred = true
			break
		}
	}
	if !hasDeferred {
		return nil
	}
	assetDownloadSourceMu.RLock()
	defer assetDownloadSourceMu.RUnlock()
	files, err = deferredSyncAssets()
	if err != nil {
		return err
	}
	var paths []string
	accessChecked := false
	for _, file := range files {
		if hit, matchErr := match(file.Path); matchErr != nil {
			return matchErr
		} else if !hit {
			continue
		}
		if !accessChecked && repoFileNeedsDownload(file) {
			if err = checkAssetDownloadAccess(); err != nil {
				return err
			}
			accessChecked = true
		}
		paths = append(paths, file.Path)
	}
	if len(paths) == 0 {
		return nil
	}
	repo, err := newSyncRepositoryWithAssetSourceLocked()
	if err != nil {
		return err
	}
	handleCloudError := cloudRepoErrorHandler()
	completed, err := repo.EnsureAssets(paths, newSyncContext())
	// 中途失败时仍需处理已经落盘的资源。
	for _, p := range completed {
		HandleAssetsChangeEvent(filepath.Join(util.DataDir, filepath.FromSlash(strings.TrimPrefix(p, "/"))))
	}
	if err != nil {
		handleCloudError(err)
		return fmt.Errorf("%s: %w", Conf.Language(376), err)
	}
	return nil
}

// EnsureAllSyncAssets 用于完整导出和退出按需模式，不改变资源的逻辑版本。
func EnsureAllSyncAssets() error {
	assetDownloadSourceMu.RLock()
	defer assetDownloadSourceMu.RUnlock()
	return ensureAllSyncAssets()
}

func ensureAllSyncAssets() error {
	files, err := deferredSyncAssets()
	if err != nil || len(files) == 0 {
		return err
	}
	for _, file := range files {
		if repoFileNeedsDownload(file) {
			if err = checkAssetDownloadAccess(); err != nil {
				return err
			}
			break
		}
	}
	repo, err := newSyncRepositoryWithAssetSourceLocked()
	if err != nil {
		return err
	}
	handleCloudError := cloudRepoErrorHandler()
	if err = repo.EnsureAllAssets(newSyncContext()); err != nil {
		handleCloudError(err)
		return fmt.Errorf("%s: %w", Conf.Language(376), err)
	}
	return nil
}

type incompleteAssetDownloadsError struct {
	message string
}

func (err *incompleteAssetDownloadsError) Error() string {
	return err.message
}

func requireCompleteAssetDownloads() error {
	files, err := deferredSyncAssets()
	if err != nil {
		return err
	}
	if len(files) != 0 {
		return &incompleteAssetDownloadsError{message: Conf.Language(377)}
	}
	exists, err := assetDownloadStateExists()
	if err != nil || !exists {
		return err
	}
	repo, err := newRepositoryWithAssetSourceLocked()
	if err != nil {
		return err
	}
	incomplete, err := repo.HasIncompleteSnapshots()
	if err != nil {
		return err
	}
	if incomplete {
		return &incompleteAssetDownloadsError{message: Conf.Language(377)}
	}
	return nil
}

// clearAssetDownloadState 在旧密钥仍可认证且全部恢复内容齐全时清除设备状态。
func clearAssetDownloadState() error {
	exists, err := assetDownloadStateExists()
	if err != nil || !exists {
		return err
	}
	repo, err := newRepositoryWithAssetSourceLocked()
	if err != nil {
		return err
	}
	return repo.ClearAssetDownloadState()
}

// ensureCompleteSyncAssets 在调用方持有来源锁时补齐当前资源和历史快照，不改变下载模式或来源。
func ensureCompleteSyncAssets(onIncomplete func()) error {
	files, err := deferredSyncAssets()
	if err != nil {
		return err
	}
	if len(files) != 0 {
		if onIncomplete != nil {
			logging.LogInfof("complete deferred sync assets before changing provider [count=%d]", len(files))
			onIncomplete()
		}
		if err = ensureAllSyncAssets(); err != nil {
			return err
		}
	}
	exists, err := assetDownloadStateExists()
	if err != nil || !exists {
		return err
	}
	repo, err := newRepositoryWithAssetSourceLocked()
	if err != nil {
		return err
	}
	incomplete, err := repo.HasIncompleteSnapshots()
	if err != nil || !incomplete {
		return err
	}
	if onIncomplete != nil {
		onIncomplete()
	}
	if err = checkAssetDownloadAccess(); err != nil {
		return err
	}
	handleCloudError := cloudRepoErrorHandler()
	if err = repo.EnsureAllSnapshotChunks(newSyncContext()); err != nil {
		handleCloudError(err)
		if onIncomplete != nil {
			logIncompleteSyncSnapshot(repo)
		}
		return fmt.Errorf("%s: %w", Conf.Language(376), err)
	}
	return nil
}

// logIncompleteSyncSnapshot 在补齐失败后记录首个缺失的历史文件，便于定位恢复来源，不读取云端。
func logIncompleteSyncSnapshot(repo *dejavu.Repo) {
	entries, err := os.ReadDir(filepath.Join(util.RepoDir, "indexes"))
	if err != nil {
		logging.LogWarnf("list incomplete sync snapshots failed: %s", err)
		return
	}
	for _, entry := range entries {
		if entry.IsDir() || len(entry.Name()) != 40 {
			continue
		}
		index, err := repo.GetIndex(entry.Name())
		if err != nil {
			logging.LogWarnf("read sync snapshot [%s] failed: %s", entry.Name(), err)
			return
		}
		files, err := repo.GetFiles(index)
		if err != nil {
			logging.LogWarnf("read sync snapshot files [%s] failed: %s", index.ID, err)
			return
		}
		for _, file := range files {
			if repoFileNeedsDownload(file) {
				logging.LogWarnf("incomplete sync snapshot [index=%s, file=%s, path=%s]", index.ID, file.ID, file.Path)
				return
			}
		}
	}
}

func SetSyncAssetDownloadMode(mode int) error {
	if mode != 0 && mode != 1 {
		return errors.New("invalid asset download mode")
	}
	lockSync()
	defer unlockSync()
	assetDownloadSourceMu.Lock()
	defer assetDownloadSourceMu.Unlock()
	if mode == 0 {
		if err := ensureCompleteSyncAssets(nil); err != nil {
			return err
		}
	}
	UpdateSyncConf(func(s *conf.Sync) { s.AssetDownloadMode = mode })
	return nil
}

// lockAssetSourceChange 与同步、首次下载串行化来源切换；释放函数可重复调用。
func lockAssetSourceChange() func() {
	lockSync()
	assetDownloadSourceMu.Lock()
	var once sync.Once
	return func() {
		once.Do(func() {
			assetDownloadSourceMu.Unlock()
			unlockSync()
		})
	}
}

func openRepoFileWithAssets(repo *dejavu.Repo, file *entity.File) ([]byte, error) {
	data, err := repo.OpenFile(file)
	if err == nil || !errors.Is(err, os.ErrNotExist) {
		return data, err
	}
	if err = checkAssetDownloadAccess(); err != nil {
		return nil, err
	}
	handleCloudError := cloudRepoErrorHandler()
	if err = repo.EnsureFileChunks(file, newSyncContext()); err != nil {
		handleCloudError(err)
		return nil, fmt.Errorf("%s: %w", Conf.Language(376), err)
	}
	return repo.OpenFile(file)
}

// readRepoFileWithAssets 将仓库实例的创建和历史分块补齐纳入来源读锁。
func readRepoFileWithAssets(fileID string) ([]byte, *entity.File, error) {
	confRepoSnapshot := Conf.LoadRepo()

	assetDownloadSourceMu.RLock()
	defer assetDownloadSourceMu.RUnlock()
	if confRepoSnapshot == nil || len(confRepoSnapshot.Key) == 0 {
		return nil, nil, errors.New(Conf.Language(26))
	}
	repo, err := newRepositoryWithAssetSourceLocked()
	if err != nil {
		return nil, nil, err
	}
	file, err := repo.GetFile(fileID)
	if err != nil {
		return nil, nil, err
	}
	if boxID := encryptedBoxIDFromRepoPath(file.Path); boxID != "" && !IsBoxUnlocked(boxID) {
		return nil, nil, errors.New(Conf.Language(314))
	}
	data, err := openRepoFileWithAssets(repo, file)
	return data, file, err
}

func ensureRepoSnapshotComplete(repo *dejavu.Repo, indexID string) error {
	index, err := repo.GetIndex(indexID)
	if err != nil {
		return err
	}
	return repo.GetFilesIter(index, func(file *entity.File) error {
		if !repoFileNeedsDownload(file) {
			return nil
		}
		if err := checkAssetDownloadAccess(); err != nil {
			return err
		}
		handleCloudError := cloudRepoErrorHandler()
		err := repo.EnsureFileChunks(file, newSyncContext())
		handleCloudError(err)
		return err
	})
}

func repoFileNeedsDownload(file *entity.File) bool {
	return repoFileNeedsDownloadWithCache(file, nil)
}

func repoFileNeedsDownloadWithCache(file *entity.File, chunkAvailability map[string]bool) bool {
	for _, chunkID := range file.Chunks {
		if len(chunkID) != 40 {
			return true
		}
		available, checked := chunkAvailability[chunkID]
		if !checked {
			_, err := os.Stat(filepath.Join(util.RepoDir, "objects", chunkID[:2], chunkID[2:]))
			available = err == nil
			if chunkAvailability != nil {
				chunkAvailability[chunkID] = available
			}
		}
		if !available {
			return true
		}
	}
	return false
}
