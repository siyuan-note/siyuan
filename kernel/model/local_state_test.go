// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"archive/zip"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/gofrs/flock"
	"github.com/siyuan-note/dejavu"
	"github.com/siyuan-note/dejavu/cloud"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func useTestLocalDir(t testing.TB, dir string) {
	t.Helper()
	previous := util.LocalDir
	util.LocalDir = dir
	t.Cleanup(func() { util.LocalDir = previous })
}

var localStateFixtures = map[string]string{
	"local.json":                    `{"plugin-key":"keep"}`,
	"recent-doc.json":               `[{"rootID":"20261021000000-abcdefg","viewedAt":42}]`,
	"ref-used.json":                 `{"block":42}`,
	"view-state.json":               `{"version":1,"views":{"dock":{"data":{"fold":true}}}}`,
	"view-state-corrupted-123.json": "{broken",
}

func writeLocalStateFixture(t *testing.T, path, value string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(value), 0600); err != nil {
		t.Fatal(err)
	}
}

func checkLocalStateFile(t *testing.T, path, want string) {
	t.Helper()
	if data, err := os.ReadFile(path); err != nil || string(data) != want {
		t.Fatalf("%s: got %q, %v, want %q", path, data, err, want)
	}
}

func checkLocalStateAbsent(t *testing.T, path string) {
	t.Helper()
	if _, err := os.Lstat(path); !os.IsNotExist(err) {
		t.Fatalf("%s should be absent: %v", path, err)
	}
}

func TestLocalStateNewWorkspace(t *testing.T) {
	notebookArchiveTestWorkspace(t)
	Conf.FileTree.Store(conf.NewFileTree())
	if err := SetLocalStorage(map[string]any{"key": "value"}); err != nil {
		t.Fatal(err)
	}
	if err := ClearRecentDocs(); err != nil {
		t.Fatal(err)
	}
	TouchRefUsed([]string{"block"})
	if err := setViewStateStorage(&viewStateStorage{Version: viewStateVersion, Views: map[string]*ViewState{}}); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"local.json", "recent-doc.json", "ref-used.json", "view-state.json"} {
		path := filepath.Join(util.LocalDir, name)
		if data, err := os.ReadFile(path); err != nil || !json.Valid(data) {
			t.Fatalf("missing or invalid local state %s: %v", name, err)
		}
		checkLocalStateAbsent(t, filepath.Join(util.DataDir, "storage", name))
		if PathsAffectSync(path) {
			t.Fatalf("local state scheduled sync: %s", name)
		}
	}
}

func TestLocalStateMigration(t *testing.T) {
	notebookArchiveTestWorkspace(t)
	oldReadOnly := util.ReadOnly
	t.Cleanup(func() { util.ReadOnly = oldReadOnly })
	old := filepath.Join(util.DataDir, "storage")
	for name, data := range localStateFixtures {
		writeLocalStateFixture(t, filepath.Join(old, name), data)
	}
	shared := []string{"criteria.json", "outline.json", "av/example.json", "petal/plugin/local.json", "view-state-other.json"}
	for _, name := range shared {
		writeLocalStateFixture(t, filepath.Join(old, name), "shared")
	}
	for _, readOnly := range []bool{true, false, false} {
		util.ReadOnly = readOnly
		if err := migrateLocalState(); err != nil {
			t.Fatal(err)
		}
		if GetLocalStorage()["plugin-key"] != "keep" || GetRefUsed()["block"] != 42 {
			t.Fatal("local storage or reference usage lost")
		}
		if recent, err := loadRecentDocsRaw(); err != nil || len(recent) != 1 || recent[0].ViewedAt != 42 {
			t.Fatalf("recent documents lost: %+v %v", recent, err)
		}
		if state, err := getViewStateStorage(); err != nil || state.Views["dock"] == nil || state.Views["dock"].Data["fold"] != true {
			t.Fatalf("view state lost: %+v %v", state, err)
		}
		for name, data := range localStateFixtures {
			from, to := filepath.Join(old, name), filepath.Join(util.LocalDir, name)
			if readOnly {
				from, to = to, from
			}
			checkLocalStateAbsent(t, from)
			checkLocalStateFile(t, to, data)
		}
	}
	for _, name := range shared {
		checkLocalStateFile(t, filepath.Join(old, name), "shared")
	}

	// 旧版本再次运行后，已存在的新文件优先，完全一致的副本无需备份。
	writeLocalStateFixture(t, filepath.Join(old, "local.json"), "downgrade")
	writeLocalStateFixture(t, filepath.Join(old, "ref-used.json"), localStateFixtures["ref-used.json"])
	if err := migrateLocalState(); err != nil {
		t.Fatal(err)
	}
	checkLocalStateFile(t, filepath.Join(util.LocalDir, "local.json"), localStateFixtures["local.json"])
	checkLocalStateAbsent(t, filepath.Join(old, "local.json"))
	checkLocalStateAbsent(t, filepath.Join(old, "ref-used.json"))
	backups, err := os.ReadDir(filepath.Join(util.LocalDir, "backup"))
	if err != nil || len(backups) != 1 {
		t.Fatalf("expected one backup: %v %v", backups, err)
	}
	checkLocalStateFile(t, filepath.Join(util.LocalDir, "backup", backups[0].Name(), "local.json"), "downgrade")
}

func TestLocalStateMigrationLocked(t *testing.T) {
	notebookArchiveTestWorkspace(t)
	source := filepath.Join(util.DataDir, "storage", "local.json")
	writeLocalStateFixture(t, source, localStateFixtures["local.json"])
	lock := flock.New(filepath.Join(util.WorkspaceDir, ".lock"))
	if err := lock.Lock(); err != nil {
		t.Fatal(err)
	}
	defer lock.Unlock()
	if err := migrateLocalState(); err == nil {
		t.Fatal("migration ran in a locked workspace")
	}
	checkLocalStateFile(t, source, localStateFixtures["local.json"])
	checkLocalStateAbsent(t, util.LocalDir)
}

func TestLocalStateBlockedTarget(t *testing.T) {
	for _, parent := range []bool{false, true} {
		t.Run(map[bool]string{false: "directory-at-file", true: "file-at-directory"}[parent], func(t *testing.T) {
			notebookArchiveTestWorkspace(t)
			source := filepath.Join(util.DataDir, "storage", "local.json")
			target := filepath.Join(util.LocalDir, "local.json")
			writeLocalStateFixture(t, source, localStateFixtures["local.json"])
			blocked := target
			if parent {
				blocked = util.LocalDir
				writeLocalStateFixture(t, blocked, "unrelated")
			} else if err := os.MkdirAll(blocked, 0700); err != nil {
				t.Fatal(err)
			}
			if err := migrateLocalState(); err == nil {
				t.Fatal("migration accepted a blocked destination")
			}
			if storage, err := getLocalStorageWithError(); err != nil || storage["plugin-key"] != "keep" {
				t.Fatalf("legacy storage unavailable: %v %v", storage, err)
			}
			if _, err := SetLocalStorageVals(map[string]any{"new": true}); err == nil {
				t.Fatal("wrote through blocked destination")
			}
			journal, err := json.Marshal(settingsResetJournal{Version: 2, Files: make([]settingsResetFile, 3)})
			if err != nil {
				t.Fatal(err)
			}
			writeLocalStateFixture(t, settingsResetJournalPath(), string(journal))
			if err := recoverSettingsReset(); err == nil {
				t.Fatal("reset recovery removed a blocked destination")
			}
			checkLocalStateFile(t, settingsResetJournalPath(), string(journal))
			checkLocalStateFile(t, source, localStateFixtures["local.json"])
			if parent {
				checkLocalStateFile(t, blocked, "unrelated")
			}
			if err := os.Remove(blocked); err != nil {
				t.Fatal(err)
			}
			if err := recoverSettingsReset(); err != nil {
				t.Fatal(err)
			}
			if err := migrateLocalState(); err != nil {
				t.Fatal(err)
			}
			checkLocalStateFile(t, target, localStateFixtures["local.json"])
			checkLocalStateAbsent(t, source)
		})
	}
}

func TestLocalStateMigrationRetry(t *testing.T) {
	notebookArchiveTestWorkspace(t)
	source := filepath.Join(util.DataDir, "storage", "local.json")
	target := filepath.Join(util.LocalDir, "local.json")
	writeLocalStateFixture(t, source, "old")
	writeLocalStateFixture(t, target, "current")
	blocked := filepath.Join(util.LocalDir, "backup")
	writeLocalStateFixture(t, blocked, "blocked")
	if err := migrateLocalState(); err == nil {
		t.Fatal("accepted blocked backup directory")
	}
	checkLocalStateFile(t, source, "old")
	checkLocalStateFile(t, target, "current")
	if err := os.Remove(blocked); err != nil {
		t.Fatal(err)
	}
	if err := migrateLocalState(); err != nil {
		t.Fatal(err)
	}
	checkLocalStateAbsent(t, source)
	checkLocalStateFile(t, target, "current")

	// 模拟归档已落盘但原件删除失败，下次启动应复用已核验的副本。
	writeLocalStateFixture(t, source, "old")
	if err := migrateLocalState(); err != nil {
		t.Fatal(err)
	}
	backups, err := os.ReadDir(blocked)
	if err != nil || len(backups) != 1 {
		t.Fatalf("duplicate conflict backups: %v %v", backups, err)
	}
	archived := filepath.Join(blocked, backups[0].Name(), "local.json")
	checkLocalStateFile(t, archived, "old")
	checkLocalStateAbsent(t, source)
	writeLocalStateFixture(t, source, "old")
	writeLocalStateFixture(t, archived, "changed")
	if err := migrateLocalState(); err == nil {
		t.Fatal("trusted an altered backup")
	}
	checkLocalStateFile(t, archived, "changed")
	checkLocalStateFile(t, source, "old")
	checkLocalStateFile(t, target, "current")
}

func TestLocalStateSettingsResetRecovery(t *testing.T) {
	for _, version := range []int{1, 2} {
		settingsResetTestEnvironment(t)
		legacy := filepath.Join(util.DataDir, "storage", "local.json")
		current := settingsResetPaths()[1]
		writeLocalStateFixture(t, legacy, "{}")
		writeLocalStateFixture(t, current, "{}")
		data, err := json.Marshal(settingsResetJournal{Version: version, Files: []settingsResetFile{
			{}, {Exists: true, Data: []byte(localStateFixtures["local.json"])}, {},
		}})
		if err != nil {
			t.Fatal(err)
		}
		writeLocalStateFixture(t, settingsResetJournalPath(), string(data))
		if err = recoverSettingsReset(); err != nil {
			t.Fatal(err)
		}
		if version == 1 {
			current, legacy = legacy, current
		}
		checkLocalStateFile(t, current, localStateFixtures["local.json"])
		checkLocalStateFile(t, legacy, "{}")
	}
}

func TestLocalStateDataImport(t *testing.T) {
	for _, mode := range []string{"legacy", "skip", "overwrite"} {
		t.Run(mode, func(t *testing.T) {
			zeroAndClear(dataImportTestWorkspace(t))
			source := t.TempDir()
			for name, data := range localStateFixtures {
				writeLocalStateFixture(t, filepath.Join(source, "storage", name), data)
			}
			writeLocalStateFixture(t, filepath.Join(source, "storage", "petal", "plugin", "local.json"), "shared")
			writeLocalStateFixture(t, filepath.Join(util.LocalDir, "local.json"), "current")
			archive := dataImportTestZip(t, source)
			if mode == "legacy" {
				if err := ImportData(archive); err != nil {
					t.Fatal(err)
				}
			} else {
				plan, err := PrepareDataImport(archive)
				if err != nil {
					t.Fatal(err)
				}
				checkLocalStateAbsent(t, filepath.Join(util.LocalDir, "backup"))
				if _, err = CommitDataImport(plan.ID, mode, ""); err != nil {
					t.Fatal(err)
				}
			}
			if err := migrateLocalState(); err != nil {
				t.Fatal(err)
			}
			backups, err := os.ReadDir(filepath.Join(util.LocalDir, "backup"))
			if err != nil || len(backups) != 1 {
				t.Fatalf("missing import backup: %v %v", backups, err)
			}
			for name, data := range localStateFixtures {
				checkLocalStateFile(t, filepath.Join(util.LocalDir, "backup", backups[0].Name(), name), data)
				checkLocalStateAbsent(t, filepath.Join(util.DataDir, "storage", name))
				if name != "local.json" {
					checkLocalStateAbsent(t, filepath.Join(util.LocalDir, name))
				}
			}
			checkLocalStateFile(t, filepath.Join(util.LocalDir, "local.json"), "current")
			checkLocalStateFile(t, filepath.Join(util.DataDir, "storage", "petal", "plugin", "local.json"), "shared")
		})
	}
}

func TestLocalStateCaseVariants(t *testing.T) {
	zeroAndClear(dataImportTestWorkspace(t))
	source := t.TempDir()
	for name, value := range localStateFixtures {
		writeLocalStateFixture(t, filepath.Join(source, "storage", strings.ToUpper(name)), value)
	}
	// 同一组路径在大小写敏感的卷上是独立用户文件，在不敏感的卷上则是旧版状态。
	_, err := os.Stat(filepath.Join(source, "storage", "local.json"))
	if err != nil && !os.IsNotExist(err) {
		t.Fatal(err)
	}
	aliases := err == nil
	plan, err := PrepareDataImport(dataImportTestZip(t, source))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = CommitDataImport(plan.ID, "skip", ""); err != nil {
		t.Fatal(err)
	}
	if GetLocalStorage()["plugin-key"] != nil {
		t.Error("activated imported local storage")
	}
	if aliases {
		backups, err := os.ReadDir(filepath.Join(util.LocalDir, "backup"))
		if err != nil || len(backups) != 1 {
			t.Fatalf("missing imported backup: %v %v", backups, err)
		}
		for name, value := range localStateFixtures {
			checkLocalStateFile(t, filepath.Join(util.LocalDir, "backup", backups[0].Name(), strings.ToUpper(name)), value)
			checkLocalStateAbsent(t, filepath.Join(util.DataDir, "storage", name))
		}
	}
	for name, value := range localStateFixtures {
		path := filepath.Join(util.DataDir, "storage", strings.ToUpper(name))
		if aliases {
			writeLocalStateFixture(t, path, value)
		} else {
			checkLocalStateFile(t, path, value)
		}
		if PathsAffectSync(path) == aliases {
			t.Errorf("wrong sync decision for %s, aliases=%v", path, aliases)
		}
	}
	archive, err := exportData(filepath.Join(util.TempDir, "export", "case"))
	if err != nil {
		t.Fatal(err)
	}
	reader, err := zip.OpenReader(archive)
	if err != nil {
		t.Fatal(err)
	}
	defer reader.Close()
	exported := map[string]bool{}
	for _, file := range reader.File {
		exported[strings.ToLower(filepath.Base(file.Name))] = true
	}
	if err = migrateLocalState(); err != nil {
		t.Fatal(err)
	}
	for name, value := range localStateFixtures {
		if exported[name] == aliases {
			t.Errorf("wrong export decision for %s, aliases=%v", name, aliases)
		}
		old := filepath.Join(util.DataDir, "storage", strings.ToUpper(name))
		current := filepath.Join(util.LocalDir, name)
		if aliases {
			checkLocalStateFile(t, current, value)
			checkLocalStateAbsent(t, old)
		} else {
			checkLocalStateFile(t, old, value)
			checkLocalStateAbsent(t, current)
		}
	}
}

func TestLocalStateDataExport(t *testing.T) {
	notebookArchiveTestWorkspace(t)
	for name, data := range localStateFixtures {
		writeLocalStateFixture(t, filepath.Join(util.DataDir, "storage", name), data)
		writeLocalStateFixture(t, filepath.Join(util.LocalDir, name), "current")
	}
	writeLocalStateFixture(t, filepath.Join(util.DataDir, "storage", "av", "database.json"), "shared")
	archive, err := exportData(filepath.Join(util.TempDir, "export", "test"))
	if err != nil {
		t.Fatal(err)
	}
	reader, err := zip.OpenReader(archive)
	if err != nil {
		t.Fatal(err)
	}
	defer reader.Close()
	found := false
	for _, file := range reader.File {
		if _, ok := localStateFixtures[filepath.Base(file.Name)]; ok {
			t.Fatalf("exported local state: %s", file.Name)
		}
		if strings.HasSuffix(file.Name, "/storage/av/database.json") {
			found = true
		}
	}
	if !found {
		t.Fatal("export omitted shared database")
	}
	for name, data := range localStateFixtures {
		checkLocalStateFile(t, filepath.Join(util.DataDir, "storage", name), data)
	}
}

func TestLocalStateSyncAndCheckout(t *testing.T) {
	notebookArchiveTestWorkspace(t)
	base := util.WorkspaceDir
	newRepo := func(device string) *dejavu.Repo {
		root := filepath.Join(base, device)
		data := filepath.Join(root, "data")
		util.DataDir = data
		util.LocalDir = filepath.Join(root, "local")
		for name, value := range localStateFixtures {
			writeLocalStateFixture(t, filepath.Join(data, "storage", name), device+value)
		}
		if err := migrateLocalState(); err != nil {
			t.Fatal(err)
		}
		// 在不区分大小写的卷上，让一端的旧版文件使用不同的大小写，另一端使用标准文件名。
		_, aliasErr := os.Stat(filepath.Join(data, "STORAGE"))
		for name := range localStateFixtures {
			if device == "a" && aliasErr == nil {
				name = strings.ToUpper(name)
			}
			writeLocalStateFixture(t, filepath.Join(data, "storage", name), "legacy-"+device)
		}
		repoPath := filepath.Join(root, "repo")
		backend := cloud.NewLocal(&cloud.BaseCloud{Conf: &cloud.Conf{Dir: "main", RepoPath: repoPath, AvailableSize: 1 << 30, Local: &cloud.ConfLocal{Endpoint: filepath.Join(base, "cloud")}}})
		repo, err := dejavu.NewRepoWithOptions(dejavu.Options{
			DataPath: data, RepoPath: repoPath, HistoryPath: filepath.Join(root, "history"), TempPath: filepath.Join(root, "temp"),
			DeviceID: device, DeviceName: device, DeviceOS: "linux", AESKey: []byte("0123456789abcdef0123456789abcdef"), Cloud: backend,
			IgnoreLines: mustSyncIgnoreLines(t), IgnoreRulePath: syncIgnoreRulePath, HiddenDirectoryNames: []string{".siyuan"},
			PathFilter: func(info os.FileInfo, path string) (bool, error) { return syncPathFilter(data, info, path) },
		})
		if err != nil {
			t.Fatal(err)
		}
		return repo
	}
	a, b := newRepo("a"), newRepo("b")
	shared := []string{"storage/av/20261021000000-abcdefg.json", "20261021000000-abcdefg/.siyuan/conf.json"}
	for _, name := range shared {
		writeCheckoutSourceTestFile(t, a, name, []byte("first"), 10)
	}
	before, err := a.Index("first", false, nil)
	if err != nil {
		t.Fatal(err)
	}
	files, err := a.GetFiles(before)
	if err != nil {
		t.Fatal(err)
	}
	for _, file := range files {
		if _, ok := localStateFixtures[strings.ToLower(filepath.Base(file.Path))]; ok {
			t.Fatalf("indexed local state %s", file.Path)
		}
	}
	for _, name := range shared {
		writeCheckoutSourceTestFile(t, a, name, []byte("second"), 20)
	}
	for _, repo := range []*dejavu.Repo{a, b} {
		if _, err = repo.Index("second", false, nil); err != nil {
			t.Fatal(err)
		}
		if _, _, err = repo.Sync(nil); err != nil {
			t.Fatal(err)
		}
	}
	if _, _, err = a.Checkout(before.ID, nil); err != nil {
		t.Fatal(err)
	}
	for _, name := range shared {
		checkLocalStateFile(t, filepath.Join(a.DataPath, name), "first")
		checkLocalStateFile(t, filepath.Join(b.DataPath, name), "second")
	}
	for _, device := range []string{"a", "b"} {
		for name, value := range localStateFixtures {
			checkLocalStateFile(t, filepath.Join(base, device, "local", name), device+value)
			checkLocalStateFile(t, filepath.Join(base, device, "data", "storage", name), "legacy-"+device)
		}
	}
}
