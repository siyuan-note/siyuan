// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"

	"github.com/gorilla/websocket"
	"github.com/olahol/melody"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func addBootSyncSession(t *testing.T, id string) *melody.Session {
	t.Helper()
	session := &melody.Session{Request: httptest.NewRequest("GET", "/ws?app=boot-sync-test&id="+id+"&type=main&ready=false", nil)}
	util.AddPushChan(session)
	t.Cleanup(func() { util.RemovePushChan(session) })
	return session
}

func TestBootSyncUnreachableCloudDoesNotBlockLocalStartup(t *testing.T) {
	const childEnv = "SIYUAN_TEST_OFFLINE_BOOT"
	if os.Getenv(childEnv) == "" {
		cmd := exec.Command(os.Args[0], "-test.run=^TestBootSyncUnreachableCloudDoesNotBlockLocalStartup$", "-test.timeout=30s")
		cmd.Env = append(os.Environ(), childEnv+"=1")
		if output, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("isolated offline startup failed: %v\n%s", err, output)
		}
		return
	}
	prepareSyncDirectoryTest(t)
	util.StatusBarCfg.Store(&util.StatusBar{MsgDataSyncDisabled: true})
	util.AttachUI = true
	Conf.Sync.Load().Enabled = true
	Conf.Sync.Load().Perception = false
	Conf.Sync.Load().CloudName = "main"
	Conf.SetUser(&conf.User{UserId: "offline-test", UserSiYuanOneTimePayStatus: 1})
	requested := make(chan struct{}, 1)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !util.IsBooted() {
			t.Error("network request blocked local startup")
		}
		select {
		case requested <- struct{}{}:
		default:
		}
		<-r.Context().Done()
	}))
	t.Cleanup(func() { server.CloseClientConnections(); server.Close() })
	Conf.Sync.Load().S3.Endpoint = server.URL
	BootSyncData()
	if !bootSyncScheduled.Load() || isSyncingStorages() {
		t.Fatal("offline boot did not defer synchronization")
	}
	select {
	case <-requested:
		t.Fatal("cloud request started before local startup")
	default:
	}
	util.SetBooted()
	acknowledgeBootSyncClient(t, "offline-ready")
	select {
	case <-requested:
	case <-time.After(5 * time.Second):
		t.Fatal("background synchronization did not start")
	}
	snapshot := GetSyncCheckout("", "")
	if snapshot.Task == nil || !CancelSyncCheckout(snapshot.Task.TaskID) {
		t.Fatal("offline background sync could not be canceled")
	}
	deadline := time.Now().Add(5 * time.Second)
	for bootSyncScheduled.Load() && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	if bootSyncScheduled.Load() || BootSyncSucc.Load() != 1 {
		t.Fatal("canceled offline boot sync did not finish as unsuccessful")
	}
}

func TestBootSyncUIWaitSurvivesSlowStartupAndRefresh(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		first := addBootSyncSession(t, "first")
		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		done := make(chan error, 1)
		go func() { done <- waitForSyncUI(ctx, true, false) }()
		time.Sleep(20 * time.Second)
		synctest.Wait()
		select {
		case err := <-done:
			t.Fatalf("slow initialization ended the readiness wait: %v", err)
		default:
		}
		for _, id := range []string{"first", "refresh-1", "refresh-2", "refresh-3"} {
			previous := first
			first = addBootSyncSession(t, id)
			util.RemovePushChan(previous)
			time.Sleep(time.Second)
			if syncUIReady(false) {
				t.Fatal("late disconnect hid the loading replacement connection")
			}
		}
		first.Set("uiReady", true)
		time.Sleep(time.Second)
		if err := <-done; err != nil {
			t.Fatal(err)
		}
	})
}

func TestBootSyncUIWaitHeadlessAndCancellation(t *testing.T) {
	if err := waitForSyncUI(context.Background(), false, false); err != nil {
		t.Fatal(err)
	}
	synctest.Test(t, func(t *testing.T) {
		addBootSyncSession(t, "loading")
		ctx, cancel := context.WithCancel(context.Background())
		done := make(chan error, 1)
		go func() { done <- waitForSyncUI(ctx, false, false) }()
		synctest.Wait()
		cancel()
		if err := <-done; !errors.Is(err, context.Canceled) {
			t.Fatalf("cancellation did not interrupt initialization wait: %v", err)
		}
	})
}

func acknowledgeBootSyncClient(t *testing.T, id string) *atomic.Int32 {
	var attempts atomic.Int32
	var lastTask string
	t.Helper()
	connection := connectSyncCheckoutClient(t, id)
	done := make(chan struct{})
	go func() {
		defer close(done)
		for {
			var event struct {
				Cmd  string
				Data json.RawMessage
			}
			if connection.ReadJSON(&event) != nil {
				return
			}
			if event.Cmd == "syncProgress" {
				var state apicontract.SyncCheckoutState
				if json.Unmarshal(event.Data, &state) == nil && state.Phase == "preparing" {
					if state.TaskID != lastTask {
						lastTask = state.TaskID
						attempts.Add(1)
					}
					ConfirmSyncCheckout(state.TaskID, state.Token, true)
				}
			}
		}
	}()
	t.Cleanup(func() { connection.Close(); <-done })
	return &attempts
}

func TestBootSyncCheckoutBusyCauses(t *testing.T) {
	busy := fmt.Errorf("apply: %w", errSyncCheckoutBusy)
	if !isSyncCheckoutBusy(busy) || isSyncCheckoutBusy(errors.Join(busy, context.Canceled)) ||
		isSyncCheckoutBusy(errSyncCheckoutUnsaved) || isSyncCheckoutBusy(nil) {
		t.Fatal("only isolated checkout contention should retry")
	}
}

func TestBootSyncStartupLifecycle(t *testing.T) {
	const childEnv = "SIYUAN_TEST_BOOT_SYNC_STARTUP"
	mode := os.Getenv(childEnv)
	if mode == "" {
		for _, mode := range []string{"desktop", "android", "ios", "harmony", "headless", "headless-cached", "headless-missing-index",
			"disabled", "source-changed", "reopen-failed",
			"busy", "busy-manual", "busy-disabled", "busy-source", "busy-exhausted"} {
			t.Run(mode, func(t *testing.T) {
				// 子进程还要创建并同步测试仓库，给准备阶段预留时间。同步本身仍受下方的等待期限约束。
				cmd := exec.Command(os.Args[0], "-test.run=^TestBootSyncStartupLifecycle$", "-test.timeout=1m")
				cmd.Env = append(os.Environ(), childEnv+"="+mode)
				if output, err := cmd.CombinedOutput(); err != nil {
					t.Fatalf("boot sync subprocess failed: %v\n%s", err, output)
				}
			})
		}
		return
	}
	full, partial, fullData := prepareAssetDownloadRepoTest(t)
	Conf.NotebookCrypto = conf.NewNotebookCrypto()
	Conf.Sync.Load().Perception = false
	lastAutoPurgeRepo = time.Now()
	getPetals()
	if err := os.MkdirAll(filepath.Join(fullData, "storage"), 0755); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"remote.txt", "storage/boot-test.json"} {
		if err := os.WriteFile(filepath.Join(fullData, filepath.FromSlash(name)), []byte(`{"synced":true}`), 0644); err != nil {
			t.Fatal(err)
		}
	}
	if mode == "headless-cached" {
		if err := os.Remove(filepath.Join(fullData, "seed.txt")); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := full.Index("remote startup changes", true, nil); err != nil {
		t.Fatal(err)
	}
	if _, _, err := full.Sync(nil); err != nil {
		t.Fatal(err)
	}
	if mode == "headless-cached" || mode == "headless-missing-index" {
		head, err := full.GetCloudLatest(nil)
		if err != nil {
			t.Fatal(err)
		}
		if mode == "headless-missing-index" {
			// 保留最新引用，模拟其对应的云端索引缺失。
			if err = os.Remove(filepath.Join(Conf.Sync.Load().Local.Endpoint, "main", "indexes", head.ID)); err != nil {
				t.Fatal(err)
			}
		} else {
			// 模拟上次启动已预取文件记录，尚未应用更新和删除就退出。
			if _, err = partial.GetSyncCloudFiles(head, nil); err != nil {
				t.Fatal(err)
			}
		}
	}
	busy := strings.HasPrefix(mode, "busy")
	util.AttachUI = mode == "desktop" || busy
	native := util.AttachUI || mode == "android" || mode == "ios" || mode == "harmony"
	if native && !util.AttachUI {
		util.Container = mode
	}
	var loading *melody.Session
	if native {
		loading = addBootSyncSession(t, "loading")
	}
	BootSyncData()
	if mode == "headless-missing-index" {
		if BootSyncSucc.Load() != 1 || Conf.Sync.Load().LastResult != 2 {
			t.Fatal("missing index was treated as an empty cloud")
		}
		if data, err := os.ReadFile(filepath.Join(util.DataDir, "seed.txt")); err != nil || string(data) != "seed" {
			t.Fatalf("missing cloud index changed local data: %q %v", data, err)
		}
		return
	}
	if native {
		BootSyncData()
		if !bootSyncScheduled.Load() || checkSync(false, false, false) {
			t.Fatal("startup was not deferred or automatic sync bypassed readiness")
		}
	}
	if BootSyncSucc.Load() != -1 || isSyncingStorages() {
		t.Fatal("pending startup reported success or blocked storage initialization")
	}
	if _, err := os.Stat(filepath.Join(util.DataDir, "remote.txt")); !os.IsNotExist(err) {
		t.Fatalf("cloud changes applied before local boot: %v", err)
	}
	if mode == "disabled" {
		Conf.Sync.Load().Enabled = false
	} else if mode == "source-changed" {
		Conf.Sync.Load().CloudName = "different"
	} else if mode == "reopen-failed" {
		// 保留同步源身份，只破坏仓库目录，覆盖重开失败后的任务收尾。
		if err := os.RemoveAll(util.RepoDir); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(util.RepoDir, []byte("not a directory"), 0644); err != nil {
			t.Fatal(err)
		}
	}
	var attempts *atomic.Int32
	util.SetBooted()
	if native {
		for i := range 3 {
			util.RemovePushChan(loading)
			loading = addBootSyncSession(t, fmt.Sprintf("refresh-%d", i))
			time.Sleep(120 * time.Millisecond)
			if BootSyncSucc.Load() != -1 || isSyncingStorages() {
				t.Fatal("loading-page refresh started sync or blocked storage reads")
			}
		}
		if busy {
			dataImportAccess.RLock()
		}
		attempts = acknowledgeBootSyncClient(t, "ready")
		util.RemovePushChan(loading)
	}
	if busy {
		// 等首次同步进入写保护后取得同步锁，确保退避期间允许写请求和手动同步继续执行。
		deadline := time.Now().Add(5 * time.Second)
		for attempts.Load() == 0 && time.Now().Before(deadline) {
			time.Sleep(10 * time.Millisecond)
		}
		lockSync()
		if mode == "busy-exhausted" {
			defer dataImportAccess.RUnlock()
		} else {
			dataImportAccess.RUnlock()
		}
		if attempts.Load() != 1 || BootSyncSucc.Load() != -1 || Conf.Sync.Load().LastResult == 2 || !bootSyncScheduled.Load() {
			unlockSync()
			t.Fatal("transient write contention ended startup synchronization")
		}
		switch mode {
		case "busy-disabled":
			UpdateSyncConf(func(s *conf.Sync) { s.Enabled = false })
		case "busy-source":
			UpdateSyncConf(func(s *conf.Sync) { s.CloudName = "other" })
		}
		unlockSync()
		if mode == "busy-manual" {
			if err := SyncData(true); err != nil {
				t.Fatal(err)
			}
		}
	}
	deadline := time.Now().Add(25 * time.Second)
	for (BootSyncSucc.Load() == -1 || bootSyncScheduled.Load()) && time.Now().Before(deadline) {
		time.Sleep(20 * time.Millisecond)
	}
	want := int32(0)
	if mode == "busy-disabled" || mode == "busy-source" || mode == "busy-exhausted" {
		if _, err := os.Stat(filepath.Join(util.DataDir, "remote.txt")); !os.IsNotExist(err) {
			t.Fatalf("unexpected checkout after blocked retry: %v", err)
		}
		want = 1
	}
	if busy {
		wantAttempts := map[string]int32{"busy": 2, "busy-manual": 2, "busy-disabled": 1, "busy-source": 1, "busy-exhausted": 4}
		if attempts.Load() != wantAttempts[mode] || syncResultRevision.Load() != 1 {
			t.Fatalf("unexpected checkout attempts=%d, results=%d", attempts.Load(), syncResultRevision.Load())
		}
	}
	if mode == "disabled" || mode == "source-changed" || mode == "reopen-failed" {
		want = 1
	}
	if BootSyncSucc.Load() != want || bootSyncScheduled.Load() || isSyncingStorages() {
		t.Fatalf("startup did not finish cleanly: result=%d scheduled=%t storage=%t", BootSyncSucc.Load(), bootSyncScheduled.Load(), isSyncingStorages())
	}
	// BootSyncSucc is published before finishBootSync persists the result. The
	// prepared headless path does not set bootSyncScheduled, so join its sync
	// critical section before reading the result or removing the fixture.
	syncLock.Lock()
	syncLock.Unlock()
	wantLastResult := 1
	if want != 0 {
		wantLastResult = 2
	}
	if got := Conf.Sync.Load().LastResult; got != wantLastResult {
		t.Fatalf("startup result was not persisted: got %d, want %d", got, wantLastResult)
	}
	if want == 0 {
		data, err := os.ReadFile(filepath.Join(util.DataDir, "remote.txt"))
		if err != nil || string(data) != `{"synced":true}` {
			t.Fatalf("ready startup failed to apply cloud changes: %q %v", data, err)
		}
		if mode == "headless-cached" {
			if _, err := os.Stat(filepath.Join(util.DataDir, "seed.txt")); !os.IsNotExist(err) {
				t.Fatalf("cached startup missed a remote deletion: %v", err)
			}
		}
	}
}

func TestIOSBootSyncPerception(t *testing.T) {
	testBootSyncPerception(t, false)
}

func TestHeadlessBootSyncPerception(t *testing.T) {
	testBootSyncPerception(t, true)
}

func testBootSyncPerception(t *testing.T, headless bool) {
	// 启动状态和同步后的后台任务属于进程状态，使用子进程隔离其他测试。
	const childEnv = "SIYUAN_TEST_BOOT_SYNC_PERCEPTION"
	if os.Getenv(childEnv) == "" {
		cmd := exec.Command(os.Args[0], "-test.run=^"+t.Name()+"$", "-test.timeout=90s")
		cmd.Env = append(os.Environ(), childEnv+"=1")
		if output, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("boot sync subprocess failed: %v\n%s", err, output)
		}
		return
	}

	full, _, _ := prepareAssetDownloadRepoTest(t)
	if headless {
		Conf.NotebookCrypto = conf.NewNotebookCrypto()
		util.AttachUI = false
		Conf.Sync.Load().Enabled = true
		Conf.Sync.Load().Mode = 1
	} else {
		util.Container = util.ContainerIOS
		util.SetBooted()
		util.IsUILoaded.Store(true)
		acknowledgeBootSyncClient(t, "ios-ready")
	}
	lastAutoPurgeRepo = time.Now()
	Conf.Sync.Load().Perception = true
	getPetals()

	// 使用本地仓库和独立感知连接，验证完整启动同步流程而不访问云服务。
	type syncMessage struct {
		Cmd    string `json:"cmd"`
		Synced int64  `json:"synced"`
	}
	messages := make(chan syncMessage, 16)
	readerDone := make(chan struct{})
	upgrader := websocket.Upgrader{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer close(readerDone)
		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer conn.Close()
		for {
			var msg syncMessage
			if err = conn.ReadJSON(&msg); err != nil {
				return
			}
			messages <- msg
		}
	}))
	defer server.Close()
	conn, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(server.URL, "http"), nil)
	if err != nil {
		t.Fatal(err)
	}
	webSocketConn = conn
	defer func() {
		conn.Close()
		<-readerDone
		webSocketConn = nil
	}()

	assertNotifications := func(want int) {
		t.Helper()
		// 同一连接中的结束标记排在同步通知之后，避免靠等待时间判断没有通知。
		if err := conn.WriteJSON(syncMessage{Cmd: "testMarker"}); err != nil {
			t.Fatal(err)
		}
		count := 0
		timeout := time.NewTimer(5 * time.Second)
		defer timeout.Stop()
		for {
			select {
			case msg := <-messages:
				if msg.Cmd == "testMarker" {
					if count != want {
						t.Fatalf("got %d sync notifications, want %d", count, want)
					}
					return
				}
				if msg.Cmd != "synced" || msg.Synced != Conf.Sync.Load().Synced {
					t.Fatalf("unexpected sync notification: %+v", msg)
				}
				count++
			case <-timeout.C:
				t.Fatal("sync notification marker was not received")
			}
		}
	}
	writeLocal := func(name string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(util.DataDir, name), []byte(name), 0644); err != nil {
			t.Fatal(err)
		}
	}
	assertResult := func(want int32) {
		t.Helper()
		if result := BootSyncSucc.Load(); result != want {
			t.Fatalf("boot sync result = %d, want %d: %s", result, want, Conf.Sync.Load().Stat)
		}
	}
	assertPublished := func(name string) {
		t.Helper()
		if _, _, err := full.Sync(nil); err != nil {
			t.Fatal(err)
		}
		data, err := os.ReadFile(filepath.Join(full.DataPath, name))
		if err != nil || string(data) != name {
			t.Fatalf("local edit was not published: %q %v", data, err)
		}
	}

	if headless {
		writeLocal("headless-upload.txt")
		BootSyncData()
		assertResult(-1)
		util.SetBooted()
		deadline := time.Now().Add(45 * time.Second)
		for BootSyncSucc.Load() == -1 && time.Now().Before(deadline) {
			time.Sleep(20 * time.Millisecond)
		}
		lockSync()
		unlockSync()
		assertResult(0)
		assertPublished("headless-upload.txt")
		assertNotifications(1)
		return
	}

	writeLocal("ios-local-edit.txt")
	Conf.Sync.Load().Enabled = false
	BootSyncData()
	assertResult(-1)
	assertNotifications(0)
	Conf.Sync.Load().Enabled = true
	Conf.Sync.Load().Mode = 3
	BootSyncData()
	assertResult(-1)
	assertNotifications(0)
	Conf.Sync.Load().Mode = 1

	key := Conf.Repo.Load().Key
	Conf.Repo.Load().Key = nil
	BootSyncData()
	assertResult(1)
	assertNotifications(0)
	Conf.Repo.Load().Key = key
	BootSyncData()
	assertResult(0)
	assertNotifications(1)
	assertPublished("ios-local-edit.txt")

	BootSyncData()
	assertResult(0)
	assertNotifications(0)

	Conf.Sync.Load().Mode = 2
	writeLocal("manual-mode-edit.txt")
	BootSyncData()
	assertResult(0)
	assertNotifications(0)
	assertPublished("manual-mode-edit.txt")

	Conf.Sync.Load().Mode = 1
	writeLocal("normal-sync-edit.txt")
	BootSyncSucc.Store(1)
	SyncData(false)
	assertResult(0)
	assertNotifications(1)
}
