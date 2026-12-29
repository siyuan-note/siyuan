// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/88250/lute/ast"
	ignore "github.com/sabhiram/go-gitignore"
	"github.com/siyuan-note/dejavu"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func mustSyncIgnoreRules(t testing.TB) ([]string, *ignore.GitIgnore) {
	t.Helper()
	lines, matcher, err := getSyncIgnoreRules()
	if err != nil {
		t.Fatal(err)
	}
	return lines, matcher
}

func mustSyncIgnoreLines(t testing.TB) []string {
	t.Helper()
	lines, _ := mustSyncIgnoreRules(t)
	return lines
}

func TestSyncIgnoreRemovesRestoredAppearanceIsolation(t *testing.T) {
	setupAppearancePackagesTest(t)
	oldWorking := util.WorkingDir
	util.WorkingDir = t.TempDir()
	t.Cleanup(func() { util.WorkingDir = oldWorking })
	t.Cleanup(CloseWatchThemes)
	block := "# siyuan-appearance-isolation:v1:begin\n/themes/\n/icons/\n/storage/bazaar/themes/\n/storage/bazaar/icons/\n# siyuan-appearance-isolation:v1:end\n"
	userRules := "# local packages\n/themes/local/\n/icons/local/\n"
	rule := filepath.Join(util.DataDir, syncIgnoreRulePath)
	writeAppearanceTestFile(t, rule, userRules+block)
	oldTime := time.Unix(1700000000, 0)
	if err := os.Chtimes(rule, oldTime, oldTime); err != nil {
		t.Fatal(err)
	}
	base := t.TempDir()
	options := dejavu.Options{
		DataPath: util.DataDir, RepoPath: filepath.Join(base, "repo"), HistoryPath: filepath.Join(base, "history"), TempPath: filepath.Join(base, "temp"),
		DeviceID: "device", DeviceName: "device", DeviceOS: "windows", AESKey: []byte("0123456789abcdef0123456789abcdef"),
		IgnoreLines: strings.Split(userRules+block, "\n"), IgnoreRulePath: syncIgnoreRulePath, HiddenDirectoryNames: []string{".siyuan"},
		PathFilter: func(info os.FileInfo, path string) (bool, error) {
			return syncPathFilter(util.DataDir, info, path)
		},
	}
	repo, err := dejavu.NewRepoWithOptions(options)
	if err != nil {
		t.Fatal(err)
	}
	before, err := repo.Index("before migration", true, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err = MigrateAppearancePackages(); err != nil {
		t.Fatal(err)
	}
	options.IgnoreLines = mustSyncIgnoreLines(t)
	repo, err = dejavu.NewRepoWithOptions(options)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = repo.Index("after migration", true, nil); err != nil {
		t.Fatal(err)
	}
	if err = checkoutRepoSnapshot(repo, before.ID, func(error) {}); err != nil {
		t.Fatal(err)
	}
	if data, err := os.ReadFile(rule); err != nil || string(data) != userRules+block {
		t.Fatalf("snapshot did not restore the isolation block: %q, %v", data, err)
	}
	_, matcher := mustSyncIgnoreRules(t)
	for _, path := range []string{"/themes/custom/theme.css", "/icons/custom/icon.js"} {
		if matcher.MatchesPath(path) {
			t.Fatalf("restored isolation block excludes package: %s", path)
		}
	}
	for _, path := range []string{"/themes/local/theme.css", "/icons/local/icon.js"} {
		if !matcher.MatchesPath(path) {
			t.Fatalf("user rule was removed: %s", path)
		}
	}
	if data, err := os.ReadFile(rule); err != nil || string(data) != userRules {
		t.Fatalf("restored isolation block not removed cleanly: %q, %v", data, err)
	}
	_, cached := mustSyncIgnoreRules(t)
	_, reused := mustSyncIgnoreRules(t)
	if cached != reused {
		t.Fatal("cleaned rules were not cached")
	}
}

func TestSyncIgnoreRejectsModifiedAppearanceIsolation(t *testing.T) {
	oldData, oldWorking := util.DataDir, util.WorkingDir
	util.DataDir, util.WorkingDir = t.TempDir(), t.TempDir()
	t.Cleanup(func() { util.DataDir, util.WorkingDir = oldData, oldWorking })
	mustSyncIgnoreRules(t)
	rule := filepath.Join(util.DataDir, syncIgnoreRulePath)
	original := "# siyuan-appearance-isolation:v1:begin\n/custom/\n"
	writeAppearanceTestFile(t, rule, original)
	if _, matcher, err := getSyncIgnoreRules(); err == nil || matcher != nil {
		t.Fatal("modified isolation block produced usable rules")
	}
	if data, err := os.ReadFile(rule); err != nil || string(data) != original {
		t.Fatalf("modified rules were not preserved: %q, %v", data, err)
	}
	writeAppearanceTestFile(t, rule, "/custom/\n")
	_, matcher := mustSyncIgnoreRules(t)
	if !matcher.MatchesPath("/custom/file") {
		t.Fatal("rule loading did not recover after correction")
	}
}

func TestSyncIgnoreGuideReadFailureRecovers(t *testing.T) {
	oldData, oldWorking := util.DataDir, util.WorkingDir
	util.DataDir, util.WorkingDir = t.TempDir(), t.TempDir()
	t.Cleanup(func() { util.DataDir, util.WorkingDir = oldData, oldWorking })
	guide := filepath.Join(util.WorkingDir, "guide")
	writeSyncPathTestFile(t, guide)
	if _, matcher, err := getSyncIgnoreRules(); err == nil || matcher != nil {
		t.Fatal("guide read failure must not produce usable rules")
	}
	if err := os.Remove(guide); err != nil {
		t.Fatal(err)
	}
	mustSyncIgnoreRules(t)
}

func TestSyncIgnoreRepositoryRejectsUnreadableRules(t *testing.T) {
	prepareAssetDownloadRepoTest(t)
	p := filepath.Join(util.DataDir, syncIgnoreRulePath)
	if err := os.Remove(p); err != nil && !os.IsNotExist(err) {
		t.Fatal(err)
	}
	if err := os.MkdirAll(p, 0755); err != nil {
		t.Fatal(err)
	}
	if repo, err := newRepository(); err == nil || repo != nil {
		t.Fatal("repository creation continued with unreadable rules")
	}
	if err := os.Remove(p); err != nil {
		t.Fatal(err)
	}
	if _, err := newRepository(); err != nil {
		t.Fatalf("repository creation did not recover: %v", err)
	}
}

func TestSyncPathFilterUsesBoundRoot(t *testing.T) {
	oldData := util.DataDir
	util.DataDir = t.TempDir()
	t.Cleanup(func() { util.DataDir = oldData })
	root := t.TempDir()
	for _, tc := range []struct {
		path    string
		ignored bool
	}{{"assets/tracked.txt", false}, {"storage/local.json", false}, {"themes/daylight/theme.css", true}} {
		p := filepath.Join(root, tc.path)
		writeSyncPathTestFile(t, p)
		info, err := os.Stat(p)
		if err != nil {
			t.Fatal(err)
		}
		if ignored, err := syncPathFilter(root, info, p); err != nil || ignored != tc.ignored {
			t.Fatalf("bound root was not used for %s: %v %v", tc.path, ignored, err)
		}
	}
}

func TestPathsAffectSyncLinkedDataRoot(t *testing.T) {
	oldData := util.DataDir
	t.Cleanup(func() { util.DataDir = oldData })
	root := t.TempDir()
	util.DataDir = filepath.Join(t.TempDir(), "data")
	if err := os.Symlink(root, util.DataDir); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}
	p := filepath.Join(util.DataDir, "assets", "tracked.txt")
	writeSyncPathTestFile(t, p)
	if !PathsAffectSync(p) {
		t.Fatal("linked data root lost a tracked change")
	}
}

func TestSyncIgnoreCache(t *testing.T) {
	oldData, oldWorking := util.DataDir, util.WorkingDir
	util.DataDir, util.WorkingDir = t.TempDir(), t.TempDir()
	t.Cleanup(func() { util.DataDir, util.WorkingDir = oldData, oldWorking })
	rule := filepath.Join(util.DataDir, syncIgnoreRulePath)
	writeSyncPathTestFile(t, rule)
	if err := os.WriteFile(rule, []byte("/one.txt"), 0644); err != nil {
		t.Fatal(err)
	}
	lines, first := mustSyncIgnoreRules(t)
	lines[0] = "/wrong.txt"
	_, second := mustSyncIgnoreRules(t)
	if first != second || !second.MatchesPath("/one.txt") {
		t.Fatal("unchanged rules were not reused")
	}
	info, err := os.Stat(rule)
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(rule, []byte("/two.txt"), 0644); err != nil {
		t.Fatal(err)
	}
	if err = os.Chtimes(rule, info.ModTime(), info.ModTime()); err != nil {
		t.Fatal(err)
	}
	invalidateSyncIgnoreRules(rule)
	_, third := mustSyncIgnoreRules(t)
	if third == second || !third.MatchesPath("/two.txt") || third.MatchesPath("/one.txt") {
		t.Fatal("explicit invalidation did not reload same-size rules")
	}
	if err = os.WriteFile(rule, []byte("/external.txt"), 0644); err != nil {
		t.Fatal(err)
	}
	_, fourth := mustSyncIgnoreRules(t)
	if !fourth.MatchesPath("/external.txt") {
		t.Fatal("external change was not detected")
	}
	avName := "20260913123456-abcdefg.json"
	avPath := filepath.Join(util.WorkingDir, "guide", "20210808180117-6v0mkxr", "storage", "av", avName)
	writeSyncPathTestFile(t, avPath)
	_, fifth := mustSyncIgnoreRules(t)
	if !fifth.MatchesPath("/storage/av/" + avName) {
		t.Fatal("guide directory change was not detected")
	}
	if err = os.Remove(avPath); err != nil {
		t.Fatal(err)
	}
	_, sixth := mustSyncIgnoreRules(t)
	if sixth.MatchesPath("/storage/av/" + avName) {
		t.Fatal("removed guide file remains ignored")
	}
}

func TestSyncIgnoreMissingRuleAfterSync(t *testing.T) {
	full, _, _ := prepareAssetDownloadRepoTest(t)
	path := filepath.Join(util.DataDir, syncIgnoreRulePath)
	for range 2 {
		repo, err := newRepository()
		if err != nil {
			t.Fatal(err)
		}
		if _, err = repo.Index("reopen", false, nil); err != nil {
			t.Fatal(err)
		}
		if merge, tr, err := repo.Sync(nil); err != nil || merge.DataChanged() || tr.APIPut != 0 {
			t.Fatalf("reopening published a default rule: %+v %+v %v", merge, tr, err)
		}
		if _, err = os.Stat(path); !os.IsNotExist(err) {
			t.Fatalf("missing rule recreated: %v", err)
		}
	}
	// 用户新建、随后清空已有规则，另一个设备应正常收到两次修改。
	for _, text := range []string{"/excluded", ""} {
		if err := os.WriteFile(path, []byte(text), 0644); err != nil {
			t.Fatal(err)
		}
		repo, err := newRepository()
		if err != nil {
			t.Fatal(err)
		}
		if _, err = repo.Index("edit", false, nil); err != nil {
			t.Fatal(err)
		}
		if _, _, err = repo.Sync(nil); err != nil {
			t.Fatal(err)
		}
		if _, _, err = full.Sync(nil); err != nil {
			t.Fatal(err)
		}
		if data, err := os.ReadFile(filepath.Join(full.DataPath, syncIgnoreRulePath)); err != nil || string(data) != text {
			t.Fatalf("user rule = %q, want %q: %v", data, text, err)
		}
	}
}

func TestSyncIgnoreRemovedNotebookHistory(t *testing.T) {
	writer, reader, fullData := prepareAssetDownloadRepoTest(t)
	// 让历史目录的上级路径带有通配符元字符，覆盖这类工作空间内的列表和实际恢复。
	util.HistoryDir = filepath.Join(util.WorkspaceDir, "[同步]", "history")
	Conf.NotebookCrypto = conf.NewNotebookCrypto()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	const boxID = "20260807000000-abcdefg"
	const docName = "20260807000001-abcdefg.sy"
	const doc = `{"ID":"20260807000001-abcdefg","Type":"NodeDocument","Properties":{"id":"20260807000001-abcdefg","title":"Original"},"Children":[{"ID":"20260807000002-abcdefg","Type":"NodeParagraph","Children":[{"Type":"NodeText","Data":"original body"}]}]}`
	paths := map[string]string{
		syncIgnoreRulePath:           "/unrelated",
		boxID + "/.siyuan/conf.json": `{"name":"Recovered","closed":true}`,
		boxID + "/" + docName:        doc,
	}
	for p, text := range paths {
		path := filepath.Join(fullData, p)
		must(os.MkdirAll(filepath.Dir(path), 0755))
		must(os.WriteFile(path, []byte(text), 0644))
	}
	publish := func() {
		_, err := writer.Index("publish", true, nil)
		must(err)
		_, _, err = writer.Sync(nil)
		must(err)
	}
	publish()
	_, _, err := reader.Sync(nil)
	must(err)
	id, _, err := reader.AssetDownloadChanges()
	must(err)
	must(reader.AcknowledgeAssetDownloadChanges(id))
	for p := range paths {
		data, err := os.ReadFile(filepath.Join(util.DataDir, p))
		must(err)
		if string(data) != paths[p] {
			t.Fatalf("initial content mismatch for %s", p)
		}
		must(os.Remove(filepath.Join(fullData, p)))
	}
	publish()
	reader, err = newRepository()
	must(err)
	_, err = reader.Index("before removal", true, nil)
	must(err)
	merge, _, err := reader.Sync(nil)
	must(err)
	if !merge.HasHistory() || merge.ConflictCount() != 0 {
		t.Fatalf("missing sync history: %+v", merge)
	}
	// 普通同步冲突也可能包含配置文件，但不能当成完整的笔记本恢复。
	partial := filepath.Join(util.HistoryDir, "2026-08-07-120000-sync", boxID)
	must(os.MkdirAll(filepath.Join(partial, ".siyuan"), 0755))
	must(os.WriteFile(filepath.Join(partial, ".siyuan", "conf.json"), []byte("{}"), 0644))
	if _, err = validateNotebookHistoryPath(partial); err == nil {
		t.Fatal("incomplete sync history was accepted")
	}
	deleted := filepath.Join(util.HistoryDir, "2020-08-07-120000-delete", boxID, ".siyuan")
	must(os.MkdirAll(deleted, 0755))
	must(os.WriteFile(filepath.Join(deleted, "conf.json"), []byte(`{"name":"Deleted"}`), 0644))
	history, err := GetNotebookHistory()
	must(err)
	if len(history) != 2 || len(history[0].Items) != 1 || history[0].Items[0].Title != "Recovered" ||
		history[0].Items[0].Op != HistoryOpSync || len(history[1].Items) != 1 || history[1].Items[0].Title != "Deleted" ||
		history[1].Items[0].Op != HistoryOpDelete {
		t.Fatalf("unexpected recovery candidates: %+v", history)
	}
	item := history[0].Items[0]
	must(RollbackNotebookHistory(item.Path))
	if err = RollbackNotebookHistory(item.Path); err == nil {
		t.Fatal("rollback overwrote an existing notebook")
	}
	data, err := os.ReadFile(filepath.Join(util.DataDir, boxID, docName))
	must(err)
	if string(data) != doc || !(&Box{ID: boxID}).GetConf().Closed {
		t.Fatalf("notebook not restored faithfully: %s", data)
	}
}

func TestSyncIgnoreSnapshotSameStamp(t *testing.T) {
	prepareAssetDownloadRepoTest(t)
	rule := filepath.Join(util.DataDir, syncIgnoreRulePath)
	if err := os.MkdirAll(filepath.Dir(rule), 0755); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"one.txt", "two.txt"} {
		writeSyncPathTestFile(t, filepath.Join(util.DataDir, name))
	}
	stamp := time.Unix(1700000000, 0)
	for _, ignored := range []string{"/one.txt", "/two.txt"} {
		// 下载、回滚或外部替换可能保留文件大小和修改时间。
		if err := os.WriteFile(rule, []byte(ignored), 0644); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(rule, stamp, stamp); err != nil {
			t.Fatal(err)
		}
		repo, err := newRepository()
		if err != nil {
			t.Fatal(err)
		}
		head, err := repo.Index("verify syncignore", true, nil)
		if err != nil {
			t.Fatal(err)
		}
		files, err := repo.GetFiles(head)
		if err != nil {
			t.Fatal(err)
		}
		var savedRule string
		seen := map[string]bool{}
		for _, file := range files {
			seen[file.Path] = true
			if file.Path == "/"+syncIgnoreRulePath {
				content, err := repo.OpenFile(file)
				if err != nil {
					t.Fatal(err)
				}
				savedRule = string(content)
			}
		}
		if savedRule != ignored || seen["/one.txt"] == seen["/two.txt"] || seen[ignored] {
			t.Fatalf("rule %q stored as %q with files %v", ignored, savedRule, seen)
		}
	}
}

func TestSyncIgnoreReloadBeforeIndex(t *testing.T) {
	for _, stage := range []string{"local", "recovery"} {
		t.Run(stage, func(t *testing.T) {
			writer, _, fullData := prepareAssetDownloadRepoTest(t)
			Conf.NotebookCrypto = conf.NewNotebookCrypto()
			must := func(err error) {
				t.Helper()
				if err != nil {
					t.Fatal(err)
				}
			}
			_, _, err := writer.Sync(nil)
			must(err)
			const ignored = "/seed.txt"
			if stage == "recovery" {
				// 已持久化下载计划，但规则文件要等下一轮打开仓库后才会写入工作区。
				must(os.MkdirAll(filepath.Dir(filepath.Join(fullData, syncIgnoreRulePath)), 0755))
				must(os.WriteFile(filepath.Join(fullData, syncIgnoreRulePath), []byte(ignored), 0644))
				writer.IgnoreLines = []string{ignored}
				must(os.WriteFile(filepath.Join(fullData, "news.txt"), []byte("received"), 0644))
				_, err = writer.Index("new rules", true, nil)
				must(err)
				_, _, err = writer.Sync(nil)
				must(err)
				reader, openErr := newRepository()
				must(openErr)
				_, err = reader.Index("before transfer", true, nil)
				must(err)
				stop := errors.New("stop after saving plan")
				reader.SetCheckoutHooks(dejavu.CheckoutHooks{Preflight: func(*dejavu.CheckoutPlan) error { return stop }})
				if _, _, err = reader.Sync(nil); !errors.Is(err, stop) {
					t.Fatalf("expected interruption before checkout: %v", err)
				}
			}
			repo, err := newRepository()
			must(err)
			if stage == "local" {
				must(os.WriteFile(filepath.Join(util.DataDir, syncIgnoreRulePath), []byte(ignored), 0644))
			}
			checkout := startSyncCheckout(repo)
			if checkout == nil {
				t.Fatal("missing checkout")
			}
			defer checkout.finish(repo, &err)
			_, err = indexRepoBeforeCloudSync0(context.Background(), repo, nil)
			must(err)
			_, _, err = repo.Sync(nil)
			must(err)
			for name, want := range map[string]string{"seed.txt": "seed", syncIgnoreRulePath: ignored} {
				data, readErr := os.ReadFile(filepath.Join(util.DataDir, name))
				if readErr != nil || string(data) != want {
					t.Fatalf("unexpected %s: %q %v", name, data, readErr)
				}
			}
			head, err := repo.GetCloudLatest(nil)
			must(err)
			files, err := repo.GetFiles(head)
			must(err)
			for _, file := range files {
				if file.Path == ignored {
					t.Fatal("published ignored file after reopening")
				}
			}
		})
	}
}

func TestSyncIgnoreReloadBeforeApply(t *testing.T) {
	writer, _, fullData := prepareAssetDownloadRepoTest(t)
	Conf.NotebookCrypto = conf.NewNotebookCrypto()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	_, _, err := writer.Sync(nil)
	must(err)
	must(os.Remove(filepath.Join(fullData, "seed.txt")))
	must(os.WriteFile(filepath.Join(fullData, "incoming.txt"), []byte("remote"), 0644))
	_, err = writer.Index("remove", true, nil)
	must(err)
	_, _, err = writer.Sync(nil)
	must(err)

	repo, err := newRepository()
	must(err)
	_, err = repo.Index("before transfer", true, nil)
	must(err)
	// 首次扫描已结束，此时修改规则不能让旧清单中的云端删除覆盖本机文件。
	must(os.WriteFile(filepath.Join(util.DataDir, syncIgnoreRulePath), []byte("/seed.txt"), 0644))
	checkout := startSyncCheckout(repo)
	if checkout == nil {
		t.Fatal("missing checkout")
	}
	merged, _, err := repo.Sync(nil)
	checkout.finish(repo, &err)
	must(err)
	if len(merged.Removes) != 0 || merged.ConflictCount() != 0 {
		t.Fatalf("unexpected merge: %+v", merged)
	}
	for name, want := range map[string]string{"seed.txt": "seed", "incoming.txt": "remote"} {
		data, readErr := os.ReadFile(filepath.Join(util.DataDir, name))
		if readErr != nil || string(data) != want {
			t.Fatalf("unexpected %s: %q %v", name, data, readErr)
		}
	}
	head, err := repo.GetCloudLatest(nil)
	must(err)
	files, err := repo.GetFiles(head)
	must(err)
	for _, file := range files {
		if file.Path == "/seed.txt" {
			t.Fatal("published ignored file")
		}
	}
}

func TestSyncIgnoreCacheDetectsGuideEntriesWithUnchangedMetadata(t *testing.T) {
	for _, operation := range []string{"remove", "rename", "add"} {
		t.Run(operation, func(t *testing.T) {
			oldData, oldWorking := util.DataDir, util.WorkingDir
			util.DataDir, util.WorkingDir = t.TempDir(), t.TempDir()
			t.Cleanup(func() { util.DataDir, util.WorkingDir = oldData, oldWorking })
			const oldName = "20260913123456-abcdefg.json"
			const newName = "20260913123457-abcdefg.json"
			avDir := filepath.Join(util.WorkingDir, "guide", userGuideIDs[0], "storage", "av")
			oldPath, newPath := filepath.Join(avDir, oldName), filepath.Join(avDir, newName)
			writeSyncPathTestFile(t, oldPath)
			mustSyncIgnoreRules(t)
			_, before := mustSyncIgnoreRules(t)
			if !before.MatchesPath("/storage/av/" + oldName) {
				t.Fatal("guide fixture was not ignored")
			}
			switch operation {
			case "remove":
				if err := os.Remove(oldPath); err != nil {
					t.Fatal(err)
				}
			case "rename":
				if err := os.Rename(oldPath, newPath); err != nil {
					t.Fatal(err)
				}
			case "add":
				writeSyncPathTestFile(t, newPath)
			}
			// 模拟目录变更后大小和时间戳没有变化，保留缓存中的旧文件列表与规则。
			current, valid := syncIgnoreStamps()
			if !valid {
				t.Fatal("guide fixture metadata could not be read")
			}
			syncIgnoreCache.Lock()
			for i := range syncIgnoreCache.stamps {
				syncIgnoreCache.stamps[i].size = current[i].size
				syncIgnoreCache.stamps[i].modified = current[i].modified
			}
			syncIgnoreCache.Unlock()
			_, after := mustSyncIgnoreRules(t)
			if after == before {
				t.Fatal("guide entry change reused stale rules when directory metadata matched")
			}
			if got, want := after.MatchesPath("/storage/av/"+oldName), operation == "add"; got != want {
				t.Fatalf("old guide file ignored = %v, want %v", got, want)
			}
			if got, want := after.MatchesPath("/storage/av/"+newName), operation != "remove"; got != want {
				t.Fatalf("new guide file ignored = %v, want %v", got, want)
			}
			_, reused := mustSyncIgnoreRules(t)
			if reused != after {
				t.Fatal("unchanged guide entries did not reuse the refreshed rules")
			}
		})
	}
}

func TestSyncIgnoreGuideFingerprintUsesRuleNames(t *testing.T) {
	oldData, oldWorking := util.DataDir, util.WorkingDir
	util.DataDir, util.WorkingDir = t.TempDir(), t.TempDir()
	t.Cleanup(func() { util.DataDir, util.WorkingDir = oldData, oldWorking })
	const first = "20260913123456-abcdefg.json"
	const second = "20260913123457-abcdefg.json"
	for _, id := range userGuideIDs[:2] {
		avDir := filepath.Join(util.WorkingDir, "guide", id, "storage", "av")
		for _, name := range []string{second, "unrelated.txt", "invalid.json", first} {
			writeSyncPathTestFile(t, filepath.Join(avDir, name))
		}
	}
	stamps, valid := syncIgnoreStamps()
	if !valid {
		t.Fatal("guide fixture could not be read")
	}
	for _, stamp := range stamps {
		if stamp.path == filepath.Join(util.WorkingDir, "guide") {
			if want := first + "\x00" + second; stamp.entries != want {
				t.Fatalf("guide fingerprint = %q, want sorted unique rule names %q", stamp.entries, want)
			}
			return
		}
	}
	t.Fatal("guide fingerprint missing")
}

func TestSyncIgnoreCachedGuideReadFailureRecovers(t *testing.T) {
	oldData, oldWorking := util.DataDir, util.WorkingDir
	util.DataDir, util.WorkingDir = t.TempDir(), t.TempDir()
	t.Cleanup(func() { util.DataDir, util.WorkingDir = oldData, oldWorking })
	avDir := filepath.Join(util.WorkingDir, "guide", userGuideIDs[0], "storage", "av")
	if err := os.MkdirAll(avDir, 0755); err != nil {
		t.Fatal(err)
	}
	mustSyncIgnoreRules(t)
	_, cached := mustSyncIgnoreRules(t)
	_, reused := mustSyncIgnoreRules(t)
	if cached != reused {
		t.Fatal("guide fixture did not cache its rules")
	}
	if err := os.Remove(avDir); err != nil {
		t.Fatal(err)
	}
	writeSyncPathTestFile(t, avDir)
	if _, matcher, err := getSyncIgnoreRules(); err == nil || matcher != nil {
		t.Fatalf("unreadable guide returned cached rules: error=%v, matcher=%v", err, matcher)
	}
	if err := os.Remove(avDir); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(avDir, 0755); err != nil {
		t.Fatal(err)
	}
	mustSyncIgnoreRules(t)
}

func BenchmarkSyncIgnoreRules(b *testing.B) {
	for _, fixture := range []string{"empty", "bundled-guides"} {
		b.Run(fixture, func(b *testing.B) {
			oldData, oldWorking := util.DataDir, util.WorkingDir
			util.DataDir, util.WorkingDir = b.TempDir(), b.TempDir()
			b.Cleanup(func() { util.DataDir, util.WorkingDir = oldData, oldWorking })
			guideFiles := 0
			if fixture == "bundled-guides" {
				for _, id := range userGuideIDs {
					source := filepath.Join("..", "..", "app", "guide", id, "storage", "av")
					entries, err := os.ReadDir(source)
					if err != nil {
						b.Fatal(err)
					}
					destination := filepath.Join(util.WorkingDir, "guide", id, "storage", "av")
					if err = os.MkdirAll(destination, 0755); err != nil {
						b.Fatal(err)
					}
					for _, entry := range entries {
						name := entry.Name()
						if entry.IsDir() || !strings.HasSuffix(name, ".json") || !ast.IsNodeIDPattern(strings.TrimSuffix(name, ".json")) {
							continue
						}
						// 只复用随包指南的文件名与目录规模，不读取或复制文档内容。
						if err = os.WriteFile(filepath.Join(destination, name), nil, 0644); err != nil {
							b.Fatal(err)
						}
						guideFiles++
					}
				}
			}
			mustSyncIgnoreRules(b)
			_, cached := mustSyncIgnoreRules(b)
			b.Run("cached", func(b *testing.B) {
				b.ReportAllocs()
				for b.Loop() {
					_, matcher := mustSyncIgnoreRules(b)
					if matcher != cached {
						b.Fatal("unchanged benchmark fixture did not hit the cache")
					}
				}
				b.ReportMetric(float64(guideFiles), "guide-files")
			})
			b.Run("uncached", func(b *testing.B) {
				b.ReportAllocs()
				for b.Loop() {
					lines, _, err := loadSyncIgnoreLines()
					if err != nil {
						b.Fatal(err)
					}
					ignore.CompileIgnoreLines(lines...)
				}
				b.ReportMetric(float64(guideFiles), "guide-files")
			})
		})
	}
}

func TestSyncIgnoreRepoCompatibility(t *testing.T) {
	oldConf := Conf
	Conf = &AppConf{Lang: "en"}
	t.Cleanup(func() { Conf = oldConf })
	oldData := util.DataDir
	base := t.TempDir()
	util.DataDir = filepath.Join(base, "data")
	t.Cleanup(func() { util.DataDir = oldData })
	// 旧仓库内置忽略前三类文件和同后缀的嵌套文件，视图状态由旧版内核的规则排除。
	newlyTracked := []string{
		"storage/local.json", "storage/recent-doc.json", "storage/ref-used.json", "storage/view-state.json",
		"storage/view-state-corrupted-20260913000000.json", "nested/data/storage/local.json",
	}
	paths := []string{
		".siyuan/searchignore", ".siyuan/embeddingignore", ".siyuan/indexignore", ".siyuan/refsearchignore",
		".siyuan/data-crypto-backup.json", ".siyuan/conf.json", "box/.siyuan/conf.json",
		".hidden/file", "box/.hidden/file", "assets/file.tmp", "assets/tracked.txt",
		"filesys_status_check/file", ".siyuan/filesys_status_check/file", "20210808180117-6v0mkxr/file.sy",
	}
	paths = append(paths, newlyTracked...)
	for _, path := range paths {
		writeSyncPathTestFile(t, filepath.Join(util.DataDir, path))
		if err := os.WriteFile(filepath.Join(util.DataDir, path), []byte(path), 0644); err != nil {
			t.Fatal(err)
		}
	}
	key := []byte("0123456789abcdef0123456789abcdef")
	lines := mustSyncIgnoreLines(t)
	legacyLines := append(lines, "/storage/view-state.json", "/storage/view-state-corrupted-*.json")
	legacy, err := dejavu.NewRepo(util.DataDir, filepath.Join(base, "repo"), filepath.Join(base, "history"), filepath.Join(base, "temp"), "device", "device", "windows", key, legacyLines, nil)
	if err != nil {
		t.Fatal(err)
	}
	before, err := legacy.Index("legacy", false, nil)
	if err != nil {
		t.Fatal(err)
	}
	previous, err := legacy.GetFiles(before)
	if err != nil {
		t.Fatal(err)
	}
	repo, err := dejavu.NewRepoWithOptions(dejavu.Options{
		DataPath: util.DataDir, RepoPath: filepath.Join(base, "repo"), HistoryPath: filepath.Join(base, "history"), TempPath: filepath.Join(base, "temp"),
		DeviceID: "device", DeviceName: "device", DeviceOS: "windows", AESKey: key,
		IgnoreLines: lines, IgnoreRulePath: syncIgnoreRulePath, HiddenDirectoryNames: []string{".siyuan"},
		PathFilter: func(info os.FileInfo, absPath string) (bool, error) {
			return syncPathFilter(util.DataDir, info, absPath)
		},
	})
	if err != nil {
		t.Fatal(err)
	}
	after, err := repo.Index("options", false, nil)
	if err != nil {
		t.Fatal(err)
	}
	current, err := repo.GetFiles(after)
	if err != nil {
		t.Fatal(err)
	}
	var wantPaths, newPaths []string
	tracked := map[string]bool{}
	for _, file := range previous {
		wantPaths = append(wantPaths, file.Path)
	}
	for _, path := range newlyTracked {
		wantPaths = append(wantPaths, "/"+path)
	}
	for _, file := range current {
		newPaths = append(newPaths, file.Path)
		tracked[file.Path] = true
	}
	sort.Strings(wantPaths)
	sort.Strings(newPaths)
	if !reflect.DeepEqual(wantPaths, newPaths) {
		t.Fatalf("expected index %v, got %v", wantPaths, newPaths)
	}
	for _, path := range paths {
		if got := PathsAffectSync(filepath.Join(util.DataDir, path)); got != tracked["/"+path] {
			t.Fatalf("scheduling differs from index: %s", path)
		}
	}
	if _, _, err = repo.Checkout(before.ID, nil); err != nil {
		t.Fatal(err)
	}
	for _, path := range paths {
		if slices.Contains(newlyTracked, path) {
			checkLocalStateAbsent(t, filepath.Join(util.DataDir, path))
			continue
		}
		data, readErr := os.ReadFile(filepath.Join(util.DataDir, path))
		if readErr != nil || string(data) != path {
			t.Fatalf("checkout changed %s: %q %v", path, data, readErr)
		}
	}
}
