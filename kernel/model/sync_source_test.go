// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"testing/synctest"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/dejavu"
	"github.com/siyuan-note/dejavu/cloud"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestSyncSourcePreviewDoesNotPushNotifications(t *testing.T) {
	connection := connectSyncCheckoutClient(t, "source-preview-notifications")
	pushSyncSourceDecisionError("stale preview", dejavu.ErrSyncSourcePreviewChanged)
	pushSyncSourceDecisionError("wrapped stale preview", fmt.Errorf("wrapped: %w", dejavu.ErrSyncSourcePreviewChanged))
	pushSyncError("index canceled", fmt.Errorf("index: %w", context.Canceled))
	pushSyncSourceDecisionError("download canceled", context.Canceled)
	if isSyncCanceled(errors.Join(context.Canceled, errors.New("recovery failed"))) {
		t.Fatal("cancellation hid a recovery failure")
	}
	err := pushSyncSourceDecisionError("cloud unavailable", errors.New("cloud unavailable"))
	notice, _ := SyncErrorNoticeFor(err)
	util.BroadcastByType("main", "sourcePreviewBarrier", 0, "", nil)
	_ = connection.SetReadDeadline(time.Now().Add(5 * time.Second))
	notifications := 0
	for {
		var event struct {
			Cmd, Msg string
			Code     int
			Data     struct {
				ID           string
				CloseTimeout int
			}
		}
		if err := connection.ReadJSON(&event); err != nil {
			t.Fatal(err)
		}
		if event.Cmd == "sourcePreviewBarrier" {
			break
		}
		if event.Cmd == "msg" {
			notifications++
			if event.Msg != "cloud unavailable" || event.Msg != notice.Message || event.Code != notice.Code ||
				event.Data.ID == "" || event.Data.ID != notice.ID || event.Data.CloseTimeout != notice.CloseTimeout {
				t.Fatalf("unexpected sync notification: %+v", event)
			}
		}
	}
	if notifications != 1 {
		t.Fatalf("real sync error notification count: %d", notifications)
	}
}

func TestSyncSourcePreviewRejectsMissingPublishedIndex(t *testing.T) {
	_, repo, _ := prepareAssetDownloadRepoTest(t)
	UpdateSyncConf(func(s *conf.Sync) { s.Mode = 3 })
	remote, err := repo.GetCloudLatest(nil)
	if err != nil || remote.ID == "" {
		t.Fatalf("missing cloud fixture: %v", err)
	}
	index := filepath.Join(Conf.Sync.Load().Local.Endpoint, "main", "indexes", remote.ID)
	if err = os.Remove(index); err != nil {
		t.Fatal(err)
	}
	if state, err := GetSyncSourceState(); !errors.Is(err, cloud.ErrCloudObjectNotFound) {
		t.Fatalf("preview treated a missing published snapshot as an empty source: %+v %v", state, err)
	}
}

func TestSyncSourceRetryChecksState(t *testing.T) {
	for _, scenario := range []string{"released", "changed", "recovery", "still-busy", "canceled", "new-window"} {
		t.Run(scenario, func(t *testing.T) {
			synctest.Test(t, func(t *testing.T) {
				prepareSyncDirectoryTest(t)
				previous := dataImportRecoveryRequired.Swap(false)
				defer dataImportRecoveryRequired.Store(previous)
				var writers sync.WaitGroup
				attempts := 0
				err := withSyncSourceRetry(func() error {
					attempts++
					if attempts > 1 {
						return nil
					}
					switch scenario {
					case "canceled":
						return context.Canceled
					case "new-window":
						return fmt.Errorf("%w: main session changed", errSyncCheckoutBusy)
					}
					dataImportAccess.RLock()
					writers.Go(func() {
						defer dataImportAccess.RUnlock()
						time.Sleep(20 * time.Millisecond)
						release := lockAssetSourceChange()
						defer release()
						switch scenario {
						case "changed":
							settings := cloneConfSection(Conf.Sync.Load())
							settings.Local = &conf.Local{Endpoint: "new-target"}
							Conf.Sync.Store(settings)
						case "recovery":
							dataImportRecoveryRequired.Store(true)
						case "still-busy":
							time.Sleep(2 * time.Second)
						}
					})
					return errSyncWorkspaceBusy
				})
				writers.Wait()
				if scenario == "released" {
					if err != nil || attempts != 2 {
						t.Fatalf("retry after release: attempts=%d, err=%v", attempts, err)
					}
				} else if err == nil || attempts != 1 {
					t.Fatalf("unexpected retry: attempts=%d, err=%v", attempts, err)
				}
			})
		})
	}
}

func TestSyncSourceSwitchAndPreviewRetryAfterAssetWrite(t *testing.T) {
	_, repo, _ := prepareAssetDownloadRepoTest(t)
	if err := SetSyncAssetDownloadMode(0); err != nil {
		t.Fatal(err)
	}
	// 模拟已补齐资源、尚未记录来源的旧工作空间，从 S3 切回已有数据的本地目录。
	if err := os.Remove(filepath.Join(repo.Path, "sync-source.json")); err != nil {
		t.Fatal(err)
	}
	UpdateSyncConf(func(s *conf.Sync) {
		s.Mode, s.Provider = 3, conf.ProviderS3
		s.S3 = &conf.S3{Endpoint: "http://127.0.0.1:1", Region: "us-east-1", Bucket: "notes", PathStyle: true, Timeout: 2}
	})
	addBootSyncSession(t, "source").Set("uiReady", true)
	for _, step := range []string{"switch", "preview"} {
		done := make(chan error, 1)
		var previewID string
		go func() {
			if step == "switch" {
				done <- SetSyncProvider(conf.ProviderLocal, true)
				return
			}
			state, err := GetSyncSourceState()
			previewID = state.LocalID
			if err == nil && (!state.Pending || state.CloudID == "") {
				t.Errorf("expected a decision for the changed source: %+v", state)
			}
			done <- err
		}()
		var token string
		confirmations := 0
		content := "edit during " + step
	wait:
		for {
			select {
			case err := <-done:
				if err != nil || confirmations != 2 || Conf.Sync.Load().Provider != conf.ProviderLocal {
					t.Fatalf("%s: confirmations=%d, err=%v", step, confirmations, err)
				}
				break wait
			case <-time.After(10 * time.Millisecond):
				task := GetSyncCheckout("boot-sync-test", "source").Task
				if task == nil || task.Token == "" || task.Token == token {
					continue
				}
				token = task.Token
				confirmations++
				if confirmations == 1 {
					// 已准入的写请求必须等切换流程让出来源锁，第二轮窗口确认后才能取快照。
					dataImportAccess.RLock()
					ConfirmSyncCheckout(task.TaskID, token, true)
					assetDownloadSourceMu.RLock()
					err := os.WriteFile(filepath.Join(util.DataDir, "new.txt"), []byte(content), 0644)
					assetDownloadSourceMu.RUnlock()
					dataImportAccess.RUnlock()
					if err != nil {
						t.Error(err)
					}
				} else {
					ConfirmSyncCheckout(task.TaskID, token, true)
				}
			}
		}
		latest, err := repo.Latest()
		if err != nil {
			t.Fatal(err)
		}
		if step == "switch" && latest.Memo != "Backup before changing sync source" || step == "preview" && latest.ID != previewID {
			t.Fatalf("%s used the wrong snapshot: %s %s", step, latest.ID, latest.Memo)
		}
		if got := repoSnapshotTestContent(t, repo, latest.ID, "/new.txt"); got != content {
			t.Fatalf("%s missed the last edit: %q", step, got)
		}
	}
}

func TestSyncSourcePreviewThroughWriteAdmission(t *testing.T) {
	_, repo, _ := prepareAssetDownloadRepoTest(t)
	if err := repo.EnsureAllAssets(nil); err != nil {
		t.Fatal(err)
	}
	id, _, err := repo.AssetDownloadChanges()
	if err != nil {
		t.Fatal(err)
	}
	if err = repo.AcknowledgeAssetDownloadChanges(id); err != nil {
		t.Fatal(err)
	}
	previousReadonly := util.ReadOnly
	util.ReadOnly = false
	t.Cleanup(func() { util.ReadOnly = previousReadonly })
	engine := gin.New()
	engine.Use(func(c *gin.Context) { c.Set(RoleContextKey, RoleAdministrator) }, CheckReadonly)
	engine.POST("/api/sync/setCloudSyncDir", func(c *gin.Context) {
		if err := SetCloudSyncDir("other"); err != nil {
			t.Errorf("source change failed through write admission: %s", err)
			c.Status(http.StatusInternalServerError)
			return
		}
		c.Status(http.StatusNoContent)
	})
	engine.POST("/api/sync/getSyncSourceState", func(c *gin.Context) {
		state, previewErr := GetSyncSourceState()
		if previewErr != nil {
			t.Errorf("preview failed through write admission: %s", previewErr)
			c.Status(http.StatusInternalServerError)
			return
		}
		if state.Source == "" || state.LocalID == "" || state.LocalFiles == 0 || state.Pending || state.CloudID != "" {
			t.Errorf("unexpected empty-source preview: %+v", state)
		}
		c.Status(http.StatusNoContent)
	})
	for _, path := range []string{"/api/sync/setCloudSyncDir", "/api/sync/getSyncSourceState"} {
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, path, nil))
		if recorder.Code != http.StatusNoContent {
			t.Fatalf("%s response: %d %s", path, recorder.Code, recorder.Body.String())
		}
	}
	if !dataImportAccess.TryLock() {
		t.Fatal("preview retained write admission after completing")
	}
	dataImportAccess.Unlock()
}

func TestSyncSourceWebDAVSettingsSaveBindsLegacySource(t *testing.T) {
	_, repo, _ := prepareAssetDownloadRepoTest(t)
	if err := repo.EnsureAllAssets(nil); err != nil {
		t.Fatal(err)
	}
	id, _, err := repo.AssetDownloadChanges()
	if err != nil {
		t.Fatal(err)
	}
	if err = repo.AcknowledgeAssetDownloadChanges(id); err != nil {
		t.Fatal(err)
	}
	if err = os.Remove(filepath.Join(repo.Path, "sync-source.json")); err != nil {
		t.Fatal(err)
	}
	UpdateSyncConf(func(s *conf.Sync) {
		s.Provider = conf.ProviderWebDAV
		s.WebDAV = &conf.WebDAV{Endpoint: "https://dav.example/old/"}
	})
	if err = os.WriteFile(filepath.Join(util.DataDir, "new.txt"), []byte("local content"), 0644); err != nil {
		t.Fatal(err)
	}
	draft := &conf.WebDAV{Endpoint: "https://dav.example/new/"}
	name := "bad/path"
	if err = SetSyncProviderWebDAVWithDirectory(draft, &name); err == nil {
		t.Fatal("invalid directory was accepted")
	}
	if sync := Conf.Sync.Load(); sync.CloudName != "main" || sync.WebDAV.Endpoint != "https://dav.example/old/" {
		t.Fatalf("invalid directory partially changed configuration: %q, %q", sync.CloudName, sync.WebDAV.Endpoint)
	}
	name = "data-notes"
	if err = SetSyncProviderWebDAVWithDirectory(draft, &name); err != nil {
		t.Fatal(err)
	}
	if sync := Conf.Sync.Load(); sync.CloudName != name || sync.WebDAV.Endpoint != draft.Endpoint {
		t.Fatalf("valid selection was not saved with the endpoint: %q, %q", sync.CloudName, sync.WebDAV.Endpoint)
	}
	backup, err := repo.Latest()
	if err != nil || backup.Memo != "Backup before changing sync source" {
		t.Fatalf("backup missing: %v %v", backup, err)
	}
	if got := repoSnapshotTestContent(t, repo, backup.ID, "/new.txt"); got != "local content" {
		t.Fatalf("backup content %q", got)
	}
	current, err := newRepository()
	if err != nil {
		t.Fatal(err)
	}
	if changed, err := current.SyncSourceChanged(); err != nil || !changed {
		t.Fatalf("legacy WebDAV switch not guarded: %v %v", changed, err)
	}
}

func TestSyncSourceIdentity(t *testing.T) {
	c := &cloud.Conf{Dir: "main", Server: "server", UserID: "user", S3: &cloud.ConfS3{Endpoint: "https://s3", Bucket: "notes"},
		WebDAV: &cloud.ConfWebDAV{Endpoint: "https://dav", Username: "user"}, Local: &cloud.ConfLocal{Endpoint: "/cloud"}}
	for _, provider := range []int{conf.ProviderSiYuan, conf.ProviderS3, conf.ProviderWebDAV, conf.ProviderLocal} {
		before := syncSourceIdentity(provider, c)
		if before != syncSourceIdentity(provider, c) {
			t.Fatal("unstable identity")
		}
		copy := *c
		copy.Dir = "other"
		if (before == syncSourceIdentity(provider, &copy)) != (provider == conf.ProviderS3) {
			t.Fatal("directory identity mismatch")
		}
	}
	before := syncSourceIdentity(conf.ProviderSiYuan, c)
	c.UserID = "other"
	if before == syncSourceIdentity(conf.ProviderSiYuan, c) {
		t.Fatal("account not included")
	}
	before = syncSourceIdentity(conf.ProviderS3, c)
	c.S3.SecretKey, c.S3.AccessKey, c.S3.Timeout = "new", "rotated", 99
	if before != syncSourceIdentity(conf.ProviderS3, c) {
		t.Fatal("credentials or options change source")
	}
}

func TestSyncSourceLegacySwitchBackupAndPreview(t *testing.T) {
	_, repo, _ := prepareAssetDownloadRepoTest(t)
	if err := repo.EnsureAllAssets(nil); err != nil {
		t.Fatal(err)
	}
	id, _, err := repo.AssetDownloadChanges()
	if err != nil {
		t.Fatal(err)
	}
	if err = repo.AcknowledgeAssetDownloadChanges(id); err != nil {
		t.Fatal(err)
	}
	// Simulate a workspace last synchronized by a released version without the binding.
	if err = os.Remove(filepath.Join(repo.Path, "sync-source.json")); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(util.DataDir, "new.txt"), []byte("local content"), 0644); err != nil {
		t.Fatal(err)
	}
	if err = SetCloudSyncDir("other"); err != nil {
		t.Fatal(err)
	}
	backup, err := repo.Latest()
	if err != nil || backup.Memo != "Backup before changing sync source" {
		t.Fatalf("backup missing: %v %v", backup, err)
	}
	if got := repoSnapshotTestContent(t, repo, backup.ID, "/new.txt"); got != "local content" {
		t.Fatalf("backup content %q", got)
	}
	current, err := newRepository()
	if err != nil {
		t.Fatal(err)
	}
	if changed, err := current.SyncSourceChanged(); err != nil || !changed {
		t.Fatalf("legacy switch not guarded: %v %v", changed, err)
	}
	// Empty targets do not need a decision and must preserve local files.
	state, err := GetSyncSourceState()
	if err != nil || state.Pending {
		t.Fatalf("empty preview: %v %v", state, err)
	}
	if state.Source == "" || state.CloudID != "" {
		t.Fatalf("empty target missing pinned upload: %+v", state)
	}
	emptyContext := newSyncContext()
	if err = applySyncSourceDecision(emptyContext, []SyncSourceDecision{{Source: state.Source, LocalID: state.LocalID}}); err != nil {
		t.Fatal(err)
	}
	if _, err = current.SyncUpload(emptyContext); err != nil {
		t.Fatal(err)
	}
	// Return to the original, older nonempty source.
	if err = SetCloudSyncDir("main"); err != nil {
		t.Fatal(err)
	}
	state, err = GetSyncSourceState()
	if err != nil || !state.Pending || state.LocalFiles != len(backup.Files) || state.UploadFiles != state.LocalFiles-state.CloudFiles || state.RemoveFiles != state.UploadFiles || state.RemoveFiles == 0 || state.OverwriteFiles != 0 {
		t.Fatalf("unexpected preview: %+v %v", state, err)
	}
	current, err = newRepository()
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err = current.Sync(nil); !errors.Is(err, dejavu.ErrSyncSourceChanged) {
		t.Fatalf("automatic sync not blocked: %v", err)
	}
	context := newSyncContext()
	if err = applySyncSourceDecision(context, []SyncSourceDecision{{Source: "stale", LocalID: state.LocalID, CloudID: state.CloudID}}); !errors.Is(err, dejavu.ErrSyncSourcePreviewChanged) {
		t.Fatalf("stale source accepted: %v", err)
	}
	if err = applySyncSourceDecision(context, []SyncSourceDecision{{Source: state.Source, LocalID: state.LocalID, CloudID: state.CloudID}}); err != nil {
		t.Fatal(err)
	}
	baseline, err := os.ReadFile(filepath.Join(util.RepoDir, "refs", "latest-sync"))
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(util.DataDir, "notification-history.json"), []byte(`{"message":"sync failed"}`), 0644); err != nil {
		t.Fatal(err)
	}
	decision := []SyncSourceDecision{{Source: state.Source, LocalID: state.LocalID, CloudID: state.CloudID}}
	for _, sync := range []func([]SyncSourceDecision) error{syncRepoUploadWithDecision, syncRepoDownloadWithDecision} {
		if err = sync(decision); !errors.Is(err, dejavu.ErrSyncSourcePreviewChanged) {
			t.Fatalf("changed local preview accepted: %v", err)
		}
		if after, readErr := os.ReadFile(filepath.Join(util.RepoDir, "refs", "latest-sync")); readErr != nil || string(after) != string(baseline) {
			t.Fatalf("rejected preview advanced baseline: %q %v", after, readErr)
		}
		if data, readErr := os.ReadFile(filepath.Join(util.DataDir, "notification-history.json")); readErr != nil || string(data) != `{"message":"sync failed"}` {
			t.Fatalf("rejected preview changed local data: %q %v", data, readErr)
		}
	}
	fresh, err := GetSyncSourceState()
	if err != nil || fresh.LocalID == state.LocalID || fresh.CloudID != state.CloudID || fresh.LocalFiles != state.LocalFiles+1 {
		t.Fatalf("preview did not refresh local changes: %+v %v", fresh, err)
	}
	state = fresh
	if err = syncRepoUploadWithDecision([]SyncSourceDecision{{Source: state.Source, LocalID: state.LocalID, CloudID: state.CloudID}}); err != nil {
		t.Fatal(err)
	}
	state, err = GetSyncSourceState()
	if err != nil || state.Pending {
		t.Fatalf("successful choice did not clear pending state: %v %v", state, err)
	}
}

func TestManualSyncPreviewForUnchangedSource(t *testing.T) {
	full, _, fullData := prepareAssetDownloadRepoTest(t)
	if err := os.WriteFile(filepath.Join(fullData, "seed.txt"), []byte("cloud update"), 0644); err != nil {
		t.Fatal(err)
	}
	if _, err := full.Index("cloud edit", true, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := full.SyncUpload(nil); err != nil {
		t.Fatal(err)
	}
	cloudIndex, err := full.GetCloudLatest(nil)
	if err != nil {
		t.Fatal(err)
	}
	state, err := GetSyncSourceState()
	if err != nil || state.Source != "" {
		t.Fatalf("automatic sync requested a preview for the same source: %+v %v", state, err)
	}
	UpdateSyncConf(func(s *conf.Sync) { s.Mode = 3 })
	before, err := GetSyncSourceState()
	if err != nil || before.OverwriteFiles != 1 {
		t.Fatalf("preview of cloud edit: %+v %v", before, err)
	}
	localOnly := filepath.Join(util.DataDir, "local-only.txt")
	if err = os.WriteFile(localOnly, []byte("local draft"), 0644); err != nil {
		t.Fatal(err)
	}
	state, err = GetSyncSourceState()
	if err != nil || state.Pending || state.Source == "" || state.LocalID == "" || state.CloudID != cloudIndex.ID ||
		state.LocalFiles != before.LocalFiles+1 || state.CloudFiles != len(cloudIndex.Files) ||
		state.OverwriteFiles != 1 || state.RemoveFiles != before.RemoveFiles+1 || state.UploadFiles != before.UploadFiles+1 {
		t.Fatalf("manual sync preview: %+v %v", state, err)
	}
	if data, readErr := os.ReadFile(localOnly); readErr != nil || string(data) != "local draft" {
		t.Fatalf("preview modified local data: %q %v", data, readErr)
	}
	decision := []SyncSourceDecision{{Source: state.Source, LocalID: state.LocalID, CloudID: state.CloudID}}
	if err = os.WriteFile(localOnly, []byte("newer local draft"), 0644); err != nil {
		t.Fatal(err)
	}
	if err = syncRepoDownloadWithDecision(decision); !errors.Is(err, dejavu.ErrSyncSourcePreviewChanged) {
		t.Fatalf("accepted a stale manual sync preview: %v", err)
	}
	if data, readErr := os.ReadFile(localOnly); readErr != nil || string(data) != "newer local draft" {
		t.Fatalf("stale decision modified local data: %q %v", data, readErr)
	}
	state, err = GetSyncSourceState()
	if err != nil || state.LocalID == decision[0].LocalID {
		t.Fatalf("manual preview did not refresh: %+v %v", state, err)
	}
	decision[0].LocalID = state.LocalID
	repo, err := newRepository()
	if err != nil {
		t.Fatal(err)
	}
	context := newSyncContext()
	if err = applySyncSourceDecision(context, decision); err != nil {
		t.Fatal(err)
	}
	if _, _, err = repo.SyncDownload(context); err != nil {
		t.Fatal(err)
	}
	if _, err = os.Stat(localOnly); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("download did not remove the local-only file: %v", err)
	}
	if data, readErr := os.ReadFile(filepath.Join(util.DataDir, "seed.txt")); readErr != nil || string(data) != "cloud update" {
		t.Fatalf("download did not restore the cloud file: %q %v", data, readErr)
	}
}

func TestManualSyncPreviewRechecksContentAtConfirmation(t *testing.T) {
	t.Run("same-source", func(t *testing.T) { testManualSyncPreviewRecheck(t, false, syncRepoDownloadWithDecision) })
	t.Run("switch-upload", func(t *testing.T) { testManualSyncPreviewRecheck(t, true, syncRepoUploadWithDecision) })
	t.Run("switch-download", func(t *testing.T) { testManualSyncPreviewRecheck(t, true, syncRepoDownloadWithDecision) })
}

func testManualSyncPreviewRecheck(t *testing.T, changed bool, confirm func([]SyncSourceDecision) error) {
	prepareAssetDownloadRepoTest(t)
	UpdateSyncConf(func(s *conf.Sync) { s.Mode = 3 })
	if changed {
		if err := SetSyncAssetDownloadMode(0); err != nil {
			t.Fatal(err)
		}
		if err := SetCloudSyncDir("other"); err != nil {
			t.Fatal(err)
		}
		empty, err := GetSyncSourceState()
		if err != nil || empty.CloudID != "" {
			t.Fatalf("expected empty destination: %+v %v", empty, err)
		}
		if err = syncRepoUploadWithDecision([]SyncSourceDecision{{Source: empty.Source, LocalID: empty.LocalID}}); err != nil {
			t.Fatal(err)
		}
		if err = SetCloudSyncDir("main"); err != nil {
			t.Fatal(err)
		}
	}
	before, err := GetSyncSourceState()
	if err != nil || before.Pending != changed || before.Source == "" || before.LocalID == "" || before.CloudID == "" {
		t.Fatalf("manual preview: %+v %v", before, err)
	}

	path := filepath.Join(util.DataDir, "seed.txt")
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	const edited = "EDIT"
	if info.Size() != int64(len(edited)) {
		t.Fatalf("expected a same-size edit, fixture size: %d", info.Size())
	}
	if err = os.WriteFile(path, []byte(edited), 0644); err != nil {
		t.Fatal(err)
	}
	if err = os.Chtimes(path, info.ModTime(), info.ModTime()); err != nil {
		t.Fatal(err)
	}

	preview, err := GetSyncSourceState()
	if err != nil || preview.LocalID != before.LocalID {
		t.Fatalf("preview did not reuse the file observation: %+v %v", preview, err)
	}
	decision := SyncSourceDecision{Source: preview.Source, LocalID: preview.LocalID, CloudID: preview.CloudID}
	if err = confirm([]SyncSourceDecision{decision}); !errors.Is(err, dejavu.ErrSyncSourcePreviewChanged) {
		t.Fatalf("manual sync accepted a stale preview: %v", err)
	}
	if data, err := os.ReadFile(path); err != nil || string(data) != edited {
		t.Fatalf("stale decision changed the edited file: %q %v", data, err)
	}
	refreshed, err := GetSyncSourceState()
	if err != nil || refreshed.LocalID == preview.LocalID || refreshed.OverwriteFiles < 1 {
		t.Fatalf("refreshed preview did not show the edit: %+v %v", refreshed, err)
	}
}

func TestPurgeRepoMigratesSyncSourceBinding(t *testing.T) {
	_, repo, _ := prepareAssetDownloadRepoTest(t)
	if err := repo.EnsureAllAssets(nil); err != nil {
		t.Fatal(err)
	}
	id, _, err := repo.AssetDownloadChanges()
	if err != nil {
		t.Fatal(err)
	}
	if err = repo.AcknowledgeAssetDownloadChanges(id); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(repo.Path, "sync-source.json")
	before, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	legacyPath := filepath.Join(repo.Path, "refs", "latest-sync-source")
	if err = os.Rename(path, legacyPath); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if err = PurgeRepo(); err != nil {
			t.Fatalf("purge after binding migration: %v", err)
		}
	}
	after, err := os.ReadFile(path)
	if err != nil || string(after) != string(before) {
		t.Fatalf("purge changed sync source: %q %v", after, err)
	}
	if _, err = os.Stat(legacyPath); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("legacy sync source remains: %v", err)
	}
	if changed, err := repo.SyncSourceChanged(); err != nil || changed {
		t.Fatalf("migration changed source identity: %v %v", changed, err)
	}
}
