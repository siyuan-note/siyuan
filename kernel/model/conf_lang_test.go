// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"strings"
	"testing"

	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func useBundledLanguages(t testing.TB) {
	t.Helper()
	dir, langs, times := util.WorkingDir, util.Langs, util.TimeLangs
	actions, tray, attrs := util.TaskActionLangs, util.TrayMenuLangs, util.AttrViewLangs
	t.Cleanup(func() {
		util.WorkingDir, util.Langs, util.TimeLangs = dir, langs, times
		util.TaskActionLangs, util.TrayMenuLangs, util.AttrViewLangs = actions, tray, attrs
	})
	util.WorkingDir = filepath.Join("..", "..", "app")
	util.Langs = map[string]map[int]string{}
	util.TimeLangs = map[string]map[string]any{}
	util.TaskActionLangs = map[string]map[string]any{}
	util.TrayMenuLangs = map[string]map[string]any{}
	util.AttrViewLangs = map[string]map[string]any{}
}

func TestStartupLanguagesMatchBundledTranslations(t *testing.T) {
	useBundledLanguages(t)
	initLang()
	paths, err := filepath.Glob(filepath.Join(util.WorkingDir, "appearance", "langs", "*.json"))
	if err != nil || len(paths) == 0 || len(paths) != len(util.Langs) {
		t.Fatalf("loaded %d of %d languages: %v", len(util.Langs), len(paths), err)
	}
	for _, path := range paths {
		name := strings.TrimSuffix(filepath.Base(path), ".json")
		data, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		var full map[string]any
		if err = json.Unmarshal(bytes.TrimPrefix(data, []byte("\xef\xbb\xbf")), &full); err != nil {
			t.Fatal(err)
		}
		messages := map[string]any{}
		for key, value := range util.Langs[name] {
			if key != -1 {
				messages[strconv.Itoa(key)] = value
			}
		}
		for key, got := range map[string]any{
			"_label": util.Langs[name][-1], "_kernel": messages, "_time": util.TimeLangs[name],
			"_taskAction": util.TaskActionLangs[name], "_trayMenu": util.TrayMenuLangs[name], "_attrView": util.AttrViewLangs[name],
		} {
			if !reflect.DeepEqual(full[key], got) {
				t.Errorf("%s: different translations for %s", name, key)
			}
		}
	}
}

// langTestEnvironment 使用移动端宿主传入的系统语言，避免测试结果依赖运行机器的系统语言。
func langTestEnvironment(t *testing.T, deviceLang string) {
	t.Helper()
	previousContainer, previousDeviceLang, previousLangs := util.Container, mobileDeviceLang, util.Langs
	t.Cleanup(func() {
		util.Container, mobileDeviceLang, util.Langs = previousContainer, previousDeviceLang, previousLangs
	})
	util.Container = util.ContainerAndroid
	mobileDeviceLang = deviceLang
	util.Langs = map[string]map[int]string{"en": {}, "fr": {}, "ja": {}, "sv": {}, "zh-CN": {}, "zh-TW": {}}
}

func TestResolveSystemLangMatchesSupportedLanguage(t *testing.T) {
	for deviceLang, expected := range map[string]string{
		"ja":    "ja",
		"zh_CN": "zh-CN",
		"zh-TW": "zh-TW",
		"fr-CA": "fr",
		"sv-SE": "sv",
		"sv_SE": "sv",
		"xx-YY": "en",
		"%%":    "en",
	} {
		langTestEnvironment(t, deviceLang)
		if actual := ResolveSystemLang(); actual != expected {
			t.Errorf("device language [%s] resolved to [%s], expected [%s]", deviceLang, actual, expected)
		}
	}
}

func TestAppearanceLangFollowsSystemOnlyWhenEnabled(t *testing.T) {
	langTestEnvironment(t, "ja")
	previousConf := Conf
	t.Cleanup(func() { Conf = previousConf })
	Conf = NewAppConf()
	spec := appearanceSectionSpec(false)

	following := conf.NewAppearance()
	following.Lang = "fr"
	following.LangOS = true
	if normalized := spec.Normalize(following); normalized.Lang != "ja" || !normalized.LangOS {
		t.Fatalf("following appearance normalized to lang [%s] langOS [%t]", normalized.Lang, normalized.LangOS)
	}

	fixed := conf.NewAppearance()
	fixed.Lang = "fr"
	fixed.LangOS = false
	if normalized := spec.Normalize(fixed); normalized.Lang != "fr" || normalized.LangOS {
		t.Fatalf("fixed appearance normalized to lang [%s] langOS [%t]", normalized.Lang, normalized.LangOS)
	}
}

func TestSettingsResetPreservesLanguageSelection(t *testing.T) {
	for _, langOS := range []bool{true, false} {
		current := NewAppConf()
		current.Lang = "ja"
		current.Appearance.Store(conf.NewAppearance())
		current.Appearance.Load().Lang = "ja"
		current.Appearance.Load().LangOS = langOS
		next := defaultWorkspaceSettings(current).Appearance.Load()
		if next.Lang != "ja" || next.LangOS != langOS {
			t.Fatalf("reset appearance got lang [%s] langOS [%t], expected [ja] [%t]", next.Lang, next.LangOS, langOS)
		}
	}
}

func TestEditorDirectionMigratesLegacyRTLSwitch(t *testing.T) {
	for _, tc := range []struct {
		raw         string
		rtl, follow bool
	}{
		{`{}`, false, false},
		{`{"confVersion":8}`, false, false},
		{`{"editor":{}}`, false, false},
		{`{"editor":{"rtl":false}}`, false, false},
		{`{"editor":{"rtl":true}}`, true, false},
		{`{"editor":{"rtl":false,"rtlFollowLang":true}}`, true, true},
		{`{"editor":{"rtl":false,"rtlFollowLang":false}}`, false, false},
	} {
		saved := NewAppConf()
		raw := []byte(tc.raw)
		if err := json.Unmarshal(raw, saved); err != nil {
			t.Fatal(err)
		}
		ApplySavedConfMigrations(saved, raw)
		editor := conf.NormalizeEditor(saved.Editor.Load())
		ResolveEditorDirection(editor, "ar")
		if editor.RTLFollowLang == nil || *editor.RTLFollowLang != tc.follow || editor.RTL != tc.rtl {
			t.Fatalf("loaded %s with rtl [%t] rtlFollowLang [%v]", tc.raw, editor.RTL, editor.RTLFollowLang)
		}
	}
}

func TestEditorDirectionFollowsInterfaceLanguage(t *testing.T) {
	previousConf := Conf
	t.Cleanup(func() { Conf = previousConf })
	Conf = NewAppConf()
	Conf.Appearance.Store(conf.NewAppearance())
	spec := editorSectionSpec()

	for lang, expected := range map[string]bool{"ar": true, "he": true, "ar_SA": true, "en": false, "zh-CN": false} {
		Conf.Appearance.Load().Lang = lang
		following := conf.NewEditor()
		following.RTL = !expected
		if normalized := spec.Normalize(following); normalized.RTL != expected {
			t.Errorf("following editor with lang [%s] normalized to rtl [%t]", lang, normalized.RTL)
		}
	}

	Conf.Appearance.Load().Lang = "ar"
	for _, rtl := range []bool{true, false} {
		fixed := conf.NewEditor()
		fixed.RTL = rtl
		fixed.RTLFollowLang = new(false)
		if normalized := spec.Normalize(fixed); normalized.RTL != rtl {
			t.Errorf("fixed editor rtl [%t] normalized to [%t]", rtl, normalized.RTL)
		}
	}
}

func TestSettingsResetResolvesEditorDirection(t *testing.T) {
	current := NewAppConf()
	current.Lang = "he"
	editor := defaultWorkspaceSettings(current).Editor.Load()
	if !editor.RTL || editor.RTLFollowLang == nil || !*editor.RTLFollowLang {
		t.Fatalf("reset editor with lang [he] got rtl [%t] rtlFollowLang [%v]", editor.RTL, editor.RTLFollowLang)
	}
}

func TestAppearanceLanguageChangeUpdatesFollowingEditorDirection(t *testing.T) {
	previousConf, previousLang := Conf, util.Lang
	t.Cleanup(func() { Conf, util.Lang = previousConf, previousLang })
	Conf = NewAppConf()
	Conf.Editor.Store(conf.NewEditor())
	before := Conf.Editor.Load()

	appearance := conf.NewAppearance()
	appearance.Lang = "ar"
	appearanceSectionSpec(false).Store(appearance)
	if !Conf.Editor.Load().RTL || before.RTL {
		t.Fatalf("switching to [ar] got rtl [%t], previous snapshot rtl [%t]", Conf.Editor.Load().RTL, before.RTL)
	}

	fixed := conf.NewEditor()
	fixed.RTLFollowLang = new(false)
	Conf.Editor.Store(fixed)
	appearanceSectionSpec(false).Store(appearance)
	if Conf.Editor.Load().RTL {
		t.Fatal("fixed left-to-right editor changed direction with the interface language")
	}
}

func TestEditorStoreResolvesDirectionAgainstCommittedLanguage(t *testing.T) {
	previousConf := Conf
	t.Cleanup(func() { Conf = previousConf })
	Conf = NewAppConf()
	Conf.Editor.Store(conf.NewEditor())
	// 模拟编辑器提交在语言切换前完成规范化：解析结果仍是从左到右，而语言已在配置锁内切换为阿拉伯语
	stale := conf.NewEditor()
	stale.RTL = false
	Conf.Lang = "ar"
	editorSectionSpec().Store(stale)
	if !Conf.Editor.Load().RTL {
		t.Fatal("editor store published a direction resolved against the previous language")
	}
}
