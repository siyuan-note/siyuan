// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"testing"
	"time"

	"github.com/siyuan-note/filelock"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func settingsResetTestEnvironment(t *testing.T) {
	t.Helper()
	previousConf, previousConfDir, previousDataDir, previousReadonly := Conf, util.ConfDir, util.DataDir, util.ReadOnly
	previousMarkdown, previousSingleLine, previousWarning := util.MarkdownSettings.Load(), util.UseSingleLineSave.Load(), util.LargeFileWarningSize.Load()
	t.Cleanup(func() {
		Conf, util.ConfDir, util.DataDir, util.ReadOnly = previousConf, previousConfDir, previousDataDir, previousReadonly
		{
			derivedValue0, derivedValue1, derivedValue2 := previousMarkdown, previousSingleLine, previousWarning
			util.MarkdownSettings.Store(derivedValue0)
			util.UseSingleLineSave.Store(derivedValue1)
			util.LargeFileWarningSize.Store(derivedValue2)
		}
	})
	root := t.TempDir()
	useTestLocalDir(t, filepath.Join(root, "local"))
	util.ConfDir, util.DataDir, util.ReadOnly = filepath.Join(root, "conf"), filepath.Join(root, "data"), false
	for _, dir := range []string{util.ConfDir, util.DataDir, util.LocalDir} {
		if err := os.MkdirAll(dir, 0755); err != nil {
			t.Fatal(err)
		}
	}
	Conf = NewAppConf()
	Conf.Lang = "ja"
	Conf.System.Store(conf.NewSystem())
	Conf.Editor.Store(conf.NewEditor())
	Conf.NotebookCrypto = conf.NewNotebookCrypto()
	Conf.NotebookCrypto.MasterSalt = []byte("retained-salt")
	Conf.NotebookCrypto.HistoryKEKs = [][]byte{[]byte("retained-history-key")}
	Conf.AccessAuthCode = "screen-lock"
	Conf.CookieKey = "cookie-signing-key"
	Conf.MCPOAuth = "encrypted-oauth"
	Conf.UserData = "encrypted-account"
	Conf.Api.Store(conf.NewAPI())
	Conf.Api.Load().Token = "preserved-token"
	Conf.AI.Store(conf.NewAI())
	Conf.AI.Load().Providers = []*conf.Provider{{APIKey: "retained-provider-key"}}
	Conf.OIDC.ClientSecret = "retained-oidc-secret"
	Conf.Secrets.Store(&conf.Secrets{Items: []*conf.Secret{{Name: "secret", Value: "retained-secret"}}})
	Conf.Sync.Store(conf.NewSync())
	Conf.Repo.Store(conf.NewRepo())
	Conf.Snippet.Store(conf.NewSnpt())
	Conf.Bazaar.Store(conf.NewBazaar())
	Conf.Bazaar.Load().PetalDisabled = true
	Conf.Save()
}

func TestSettingsResetPreservesDataAndProtectedConfiguration(t *testing.T) {
	settingsResetTestEnvironment(t)
	Conf.Editor.Load().FontSize = 31
	Conf.Editor.Load().HistoryRetentionDays = 3650
	Conf.System.Load().AutoLaunch2 = 2
	Conf.System.Load().NetworkServe = true
	Conf.System.Load().NetworkServeTLS = true
	Conf.System.Load().NetworkProxy = &conf.NetworkProxy{Host: "proxy"}
	Conf.System.Load().LockScreenMode = 1
	Conf.System.Load().EncryptedNotebookFollowSystemLock = true
	Conf.System.Load().DownloadInstallPkg = false
	Conf.System.Load().SettingsWindow = true
	util.MarkdownSettings.Store(util.NewMarkdown())
	util.MarkdownSettings.Load().InlineMath = false
	{
		derivedValue0, derivedValue1 := false, 64
		util.UseSingleLineSave.Store(derivedValue0)
		util.LargeFileWarningSize.Store(derivedValue1)
	}
	keymap := conf.Keymap{"general": map[string]any{"test": "custom"}, "editor": map[string]any{}, "plugin": map[string]any{"kept": true}}
	Conf.Keymap.Store(&keymap)
	Conf.Save()
	protected := *Conf
	storage := []byte(`{"local-zoom":2,"local-mobile-bars":{"autoHide":false},"local-layouts":[{"name":"saved"}],"plugin-unknown":{"key":"value"}}`)
	if err := filelock.WriteFile(settingsResetPaths()[1], storage); err != nil {
		t.Fatal(err)
	}
	document := filepath.Join(util.DataDir, "original.sy")
	ciphertext := []byte("existing encrypted document bytes")
	if err := os.WriteFile(document, ciphertext, 0600); err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := ResetSettings(); err != nil {
			t.Fatal(err)
		}
		if Conf.Editor.Load().FontSize != 16 || !Conf.Editor.Load().Markdown.InlineMath || !Conf.FileTree.Load().UseSingleLineSave || Conf.FileTree.Load().LargeFileWarningSize != 8 {
			t.Fatal("reset must not inherit mutable runtime defaults")
		}
		if Conf.Editor.Load().HistoryRetentionDays != 3650 || Conf.Lang != "ja" || Conf.Appearance.Load().Lang != "ja" {
			t.Fatal("retention and language must be preserved")
		}
		if Conf.NotebookCrypto != protected.NotebookCrypto || Conf.Api.Load() != protected.Api.Load() || Conf.AccessAuthCode != protected.AccessAuthCode ||
			Conf.CookieKey != protected.CookieKey || Conf.MCPOAuth != protected.MCPOAuth || Conf.UserData != protected.UserData ||
			Conf.Snippet.Load() != protected.Snippet.Load() || Conf.AI.Load() != protected.AI.Load() ||
			Conf.Bazaar.Load().Trust != protected.Bazaar.Load().Trust || Conf.Bazaar.Load().PetalDisabled != protected.Bazaar.Load().PetalDisabled ||
			Conf.OIDC != protected.OIDC || Conf.Secrets.Load() != protected.Secrets.Load() || Conf.Sync.Load() != protected.Sync.Load() || Conf.Repo.Load() != protected.Repo.Load() {
			t.Fatal("protected configuration changed")
		}
		if Conf.System.Load().AutoLaunch2 != 2 || !Conf.System.Load().NetworkServe || !Conf.System.Load().NetworkServeTLS ||
			Conf.System.Load().NetworkProxy.Host != "proxy" || Conf.System.Load().LockScreenMode != 1 || !Conf.System.Load().EncryptedNotebookFollowSystemLock {
			t.Fatal("host, networking and authentication settings changed")
		}
		if Conf.System.Load().SettingsWindow {
			t.Fatal("desktop settings window preference must be reset to its default")
		}
		if !reflect.DeepEqual((*Conf.Keymap.Load())["plugin"], keymap["plugin"]) || (*Conf.Keymap.Load())["general"] != nil {
			t.Fatal("only built-in shortcuts should be reset")
		}
	}
	data, err := os.ReadFile(document)
	if err != nil || !bytes.Equal(data, ciphertext) {
		t.Fatal("document bytes changed")
	}
	data, err = os.ReadFile(settingsResetPaths()[1])
	if err != nil {
		t.Fatal(err)
	}
	var stored map[string]json.RawMessage
	if err = json.Unmarshal(data, &stored); err != nil {
		t.Fatal(err)
	}
	if stored["local-zoom"] != nil || stored["local-mobile-bars"] == nil || stored["local-layouts"] == nil || stored["plugin-unknown"] == nil {
		t.Fatal("local storage whitelist was not respected")
	}
	data, err = os.ReadFile(settingsResetPaths()[0])
	if err != nil {
		t.Fatal(err)
	}
	var reloaded AppConf
	if err = json.Unmarshal(data, &reloaded); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(reloaded.NotebookCrypto, protected.NotebookCrypto) {
		t.Fatal("persisted recovery material changed")
	}
	if bytes.Contains(data, []byte("retained-provider-key")) || bytes.Contains(data, []byte("retained-oidc-secret")) ||
		bytes.Contains(data, []byte("retained-secret")) {
		t.Fatal("reset persisted plaintext credentials")
	}
	reloaded.AI.Load().DecryptAPIKeys()
	reloaded.OIDC.DecryptClientSecret()
	reloaded.Secrets.Load().Decrypt()
	if reloaded.AI.Load().Providers[0].APIKey != Conf.AI.Load().Providers[0].APIKey ||
		reloaded.OIDC.ClientSecret != Conf.OIDC.ClientSecret || reloaded.Secrets.Load().Items[0].Value != Conf.Secrets.Load().Items[0].Value {
		t.Fatal("credentials no longer decrypt after reset")
	}
}

func TestSettingsResetFailureAndRecovery(t *testing.T) {
	for _, interrupted := range []bool{false, true} {
		t.Run(map[bool]string{false: "write failure", true: "interruption"}[interrupted], func(t *testing.T) {
			settingsResetTestEnvironment(t)
			paths := settingsResetPaths()
			original, err := os.ReadFile(paths[0])
			if err != nil {
				t.Fatal(err)
			}
			calls := 0
			func() {
				defer func() {
					if r := recover(); r != nil && !interrupted {
						t.Fatal(r)
					}
				}()
				err = writeSettingsReset([][]byte{[]byte(`{"replacement":true}`), []byte(`{}`), []byte(`{}`)}, func(path string, data []byte) error {
					calls++
					if calls == 2 {
						if interrupted {
							panic("simulated process interruption")
						}
						return errors.New("simulated disk failure")
					}
					return filelock.WriteFile(path, data)
				})
			}()
			if !interrupted && err == nil {
				t.Fatal("write failure must be reported")
			}
			if err = recoverSettingsReset(); err != nil {
				t.Fatal(err)
			}
			data, err := os.ReadFile(paths[0])
			if err != nil || !bytes.Equal(data, original) {
				t.Fatal("original configuration was not restored")
			}
			for _, path := range append(paths[1:], settingsResetJournalPath()) {
				if _, err = os.Stat(path); !os.IsNotExist(err) {
					t.Fatalf("unexpected file after rollback: %s", path)
				}
			}
		})
	}
}

func TestSettingsResetRejectsCorruptionAndReadonly(t *testing.T) {
	settingsResetTestEnvironment(t)
	before := Conf.Editor.Load()
	util.ReadOnly = true
	if ResetSettings() == nil {
		t.Fatal("readonly reset accepted")
	}
	util.ReadOnly = false
	if err := os.WriteFile(settingsResetPaths()[1], []byte("invalid json"), 0600); err != nil {
		t.Fatal(err)
	}
	if ResetSettings() == nil || Conf.Editor.Load() != before {
		t.Fatal("corrupt storage reset must preserve configuration")
	}
	if err := os.WriteFile(settingsResetJournalPath(), []byte(`{"version":99,"files":[]}`), 0600); err != nil {
		t.Fatal(err)
	}
	if recoverSettingsReset() == nil {
		t.Fatal("unknown recovery format accepted")
	}
	if _, err := os.Stat(settingsResetJournalPath()); err != nil {
		t.Fatal("unknown recovery material was removed")
	}
	original, err := os.ReadFile(settingsResetPaths()[0])
	if err != nil {
		t.Fatal(err)
	}
	journal, err := json.Marshal(settingsResetJournal{Version: 2, Files: []settingsResetFile{
		{Exists: true, Data: original}, {Exists: true, Data: []byte("corrupt")}, {},
	}})
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(settingsResetJournalPath(), journal, 0600); err != nil {
		t.Fatal(err)
	}
	if recoverSettingsReset() == nil {
		t.Fatal("corrupt recovery data accepted")
	}
	after, err := os.ReadFile(settingsResetPaths()[1])
	if err != nil || !bytes.Equal(after, []byte("invalid json")) {
		t.Fatal("corrupt recovery must not overwrite existing files")
	}
}

func TestSettingsResetRollbackFailureStopsWrites(t *testing.T) {
	const rootEnv = "SIYUAN_TEST_SETTINGS_RESET_ROOT"
	const modeEnv = "SIYUAN_TEST_SETTINGS_RESET_MODE"
	if root := os.Getenv(rootEnv); root != "" {
		util.ConfDir, util.DataDir, util.LocalDir = filepath.Join(root, "conf"), filepath.Join(root, "data"), filepath.Join(root, "local")
		Conf = NewAppConf()
		paths := settingsResetPaths()
		if os.Getenv(modeEnv) == "pending" {
			journal := settingsResetJournal{Version: 2}
			for _, path := range paths {
				data, err := os.ReadFile(path)
				if err != nil {
					t.Fatal(err)
				}
				journal.Files = append(journal.Files, settingsResetFile{Exists: true, Data: data})
			}
			data, err := json.Marshal(journal)
			if err != nil {
				t.Fatal(err)
			}
			if err = os.WriteFile(settingsResetJournalPath(), data, 0600); err != nil {
				t.Fatal(err)
			}
		}
		blockRollback := func() {
			if err := os.Remove(paths[1]); err != nil {
				t.Fatal(err)
			}
			if err := os.Mkdir(paths[1], 0755); err != nil {
				t.Fatal(err)
			}
		}
		if os.Getenv(modeEnv) == "pending" {
			blockRollback()
			_ = ResetSettings()
		} else {
			_ = writeSettingsReset([][]byte{[]byte(`{}`), []byte(`{}`), []byte(`{}`)}, func(path string, data []byte) error {
				if path == paths[1] {
					blockRollback()
					return errors.New("simulated disk failure")
				}
				return filelock.WriteFile(path, data)
			})
		}
		t.Fatal("failed recovery allowed further writes")
	}
	for _, mode := range []string{"rollback", "pending"} {
		t.Run(mode, func(t *testing.T) {
			settingsResetTestEnvironment(t)
			paths := settingsResetPaths()
			original, err := os.ReadFile(paths[0])
			if err != nil {
				t.Fatal(err)
			}
			originals := [][]byte{original, []byte(`{"plugin":"retained"}`), []byte(`{}`)}
			for i, path := range paths {
				if err = filelock.WriteFile(path, originals[i]); err != nil {
					t.Fatal(err)
				}
			}
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			defer cancel()
			cmd := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestSettingsResetRollbackFailureStopsWrites$")
			cmd.Env = append(os.Environ(), rootEnv+"="+filepath.Dir(util.ConfDir), modeEnv+"="+mode)
			output, err := cmd.CombinedOutput()
			var exitErr *exec.ExitError
			if !errors.As(err, &exitErr) || exitErr.ExitCode() != logging.ExitCodeFileSysErr {
				t.Fatalf("expected fatal file-system exit, got %v\n%s", err, output)
			}
			if _, err = os.Stat(settingsResetJournalPath()); err != nil {
				t.Fatalf("recovery journal was not preserved: %v", err)
			}
			if err = os.Remove(paths[1]); err != nil {
				t.Fatal(err)
			}
			if err = recoverSettingsReset(); err != nil {
				t.Fatal(err)
			}
			for i, path := range paths {
				data, readErr := os.ReadFile(path)
				if readErr != nil || !bytes.Equal(data, originals[i]) {
					t.Fatalf("original configuration was not recovered: %s, %v", path, readErr)
				}
			}
			Conf.Api.Load().Token = "token-after-successful-recovery"
			Conf.Save()
			if err = recoverSettingsReset(); err != nil {
				t.Fatal(err)
			}
			data, err := os.ReadFile(paths[0])
			if err != nil || !bytes.Contains(data, []byte(Conf.Api.Load().Token)) {
				t.Fatal("recovery reverted a later configuration save")
			}
		})
	}
}

func TestConfPreferencesPersistPatchAndReset(t *testing.T) {
	prepareConfConsistencyTest(t)
	settingsResetTestEnvironment(t)
	Conf.AI.Load().Agent.StreamingMarkdown = true
	oldStorage := []byte(`{"local-compact-mode":true,"local-menu-mouse-scroll":true,"local-outline":{"keepCurrentExpand":true},"local-pdftheme":{"light":"dark"},"local-mobile-bars":{"autoHide":false},"local-recent-docs":{"type":"updated"},"siyuan-agent-streaming-markdown":true}`)
	if err := os.WriteFile(settingsResetPaths()[1], oldStorage, 0600); err != nil {
		t.Fatal(err)
	}
	for _, item := range []struct{ namespace, patch string }{
		{"appearance", `{"compactMode":true,"menuMouseScroll":true,"outlineKeepCurrentExpand":true,"pdfTheme":{"light":"dark","annoColor":"red"},"mobileBars":{"autoHide":false,"sidebarSwipe":false}}`},
		{"fileTree", `{"recentDocsSort":"updated"}`},
		{"ai", `{"agent":{"streamingMarkdown":true}}`},
		{"appearance", `{"pdfTheme":{"dark":"light"},"mobileBars":{"sidebarButtons":false}}`},
	} {
		if _, err := ApplyConfPatch(item.namespace, []byte(item.patch)); err != nil {
			t.Fatal(err)
		}
	}
	data, err := os.ReadFile(filepath.Join(util.ConfDir, "conf.json"))
	if err != nil {
		t.Fatal(err)
	}
	reloaded := NewAppConf()
	if err = json.Unmarshal(data, reloaded); err != nil {
		t.Fatal(err)
	}
	appearance := reloaded.Appearance.Load()
	if !appearance.CompactMode || !appearance.MenuMouseScroll || !appearance.OutlineKeepCurrentExpand ||
		appearance.PDFTheme.Light != "dark" || appearance.PDFTheme.Dark != "light" || appearance.PDFTheme.AnnoColor != "red" ||
		*appearance.MobileBars.AutoHide || *appearance.MobileBars.SidebarSwipe || !*appearance.MobileBars.SidebarButtons ||
		reloaded.FileTree.Load().RecentDocsSort != "updated" || !reloaded.AI.Load().Agent.StreamingMarkdown {
		t.Fatal("persisted preferences or partial update preservation changed")
	}
	if err = ResetSettings(); err != nil {
		t.Fatal(err)
	}
	appearance = Conf.Appearance.Load()
	if appearance.CompactMode || !appearance.MenuMouseScroll || appearance.OutlineKeepCurrentExpand ||
		appearance.PDFTheme.Light != "light" || appearance.PDFTheme.Dark != "dark" ||
		!*appearance.MobileBars.AutoHide || !*appearance.MobileBars.SidebarSwipe || !*appearance.MobileBars.SidebarButtons ||
		Conf.FileTree.Load().RecentDocsSort != "viewedAt" || !Conf.AI.Load().Agent.StreamingMarkdown {
		t.Fatal("reset must restore appearance and file tree preferences while preserving AI")
	}
	if data, err = os.ReadFile(settingsResetPaths()[1]); err != nil {
		t.Fatal(err)
	}
	var old, stored map[string]any
	if err = json.Unmarshal(oldStorage, &old); err != nil {
		t.Fatal(err)
	}
	if err = json.Unmarshal(data, &stored); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(old, stored) {
		t.Fatal("retired KV keys must not be maintained by settings reset")
	}
}
