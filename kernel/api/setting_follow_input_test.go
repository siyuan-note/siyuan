// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	"encoding/json"
	"testing"

	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestFollowSettingInputKeepsLegacyClientsAndRestoresDefault(t *testing.T) {
	for _, tc := range []struct {
		name, patch string
		expected    any // nil 表示不应写入跟随开关
	}{
		{"explicit value pins choice", `{"lang":"fr"}`, false},
		{"explicit follow wins", `{"lang":"fr","langOS":true}`, true},
		{"explicit fixed kept", `{"lang":"fr","langOS":false}`, false},
		{"null follow restores default", `{"langOS":null}`, true},
		{"null value is not a choice", `{"lang":null}`, nil},
		{"unrelated fields untouched", `{"mode":1}`, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			migrated, err := migrateFollowSettingPatch([]byte(tc.patch), "lang", "langOS")
			if err != nil {
				t.Fatal(err)
			}
			var fields map[string]any
			if err = json.Unmarshal(migrated, &fields); err != nil {
				t.Fatal(err)
			}
			actual, ok := fields["langOS"]
			if nil == tc.expected {
				if ok {
					t.Fatalf("patch %s unexpectedly set langOS to %v", tc.patch, actual)
				}
				return
			}
			if actual != tc.expected {
				t.Fatalf("patch %s migrated langOS to %v, expected %v", tc.patch, actual, tc.expected)
			}
		})
	}
}

func TestAPIContractFollowEditorDirection(t *testing.T) {
	for _, endpoint := range []string{"setEditor", "patch"} {
		t.Run(endpoint, func(t *testing.T) {
			importedPreferencesFixture(t)
			util.ReadOnly = true
			model.Conf.Lang = "en"
			for _, tc := range []struct {
				body        string
				rtl, follow bool
			}{
				{`{"RTL":true}`, true, false},
				{`{"RTLFollowLang":null}`, false, true},
				{`{"rtl":true}`, true, false},
				{`{"rtl":true,"RTLFollowLang":true}`, false, true},
				{`{"RTL":true,"rtl":false}`, false, false},
				{`{"rtlFollowLang":null}`, false, true},
			} {
				body, handler := tc.body, setEditor
				if endpoint == "patch" {
					body, handler = `{"editor":`+body+`}`, patchSetting
				}
				code, msg, _ := settingContractRequest(t, endpoint, handler, body)
				editor := model.Conf.Editor.Load()
				if code != 0 || editor.RTL != tc.rtl || editor.RTLFollowLang == nil || *editor.RTLFollowLang != tc.follow {
					t.Fatalf("%s: code=%d msg=%s rtl=%t follow=%v", body, code, msg, editor.RTL, editor.RTLFollowLang)
				}
			}
		})
	}
}

func TestAPIContractFollowLanguageRevisions(t *testing.T) {
	for _, endpoint := range []string{"setAppearance", "patch"} {
		t.Run(endpoint, func(t *testing.T) {
			prepareAppearanceSetting(t)
			systemLang := model.ResolveSystemLang()
			model.Conf.Lang, util.Lang = "en", "en"
			readEditor := func() (bool, uint64) {
				data := requestSettingSection(t, model.RoleAdministrator, `{"namespace":"editor"}`)
				return data.Conf.Editor.RTL, data.Revision
			}
			for _, tc := range []struct {
				body, lang  string
				rtl, follow bool
			}{
				{`{"Lang":"ar"}`, "ar", true, false},
				{`{"lang":"he"}`, "he", true, false},
				{`{"lang":"fr"}`, "fr", false, false},
				{`{"lang":"ar","LangOS":true}`, systemLang, util.IsRTLLang(systemLang), true},
				{`{"lang":"ar","langOS":false}`, "ar", true, false},
				{`{"LangOS":null}`, systemLang, util.IsRTLLang(systemLang), true},
			} {
				body, handler := tc.body, setAppearance
				if endpoint == "patch" {
					body, handler = `{"appearance":`+body+`}`, patchSetting
				}
				before, revision := readEditor()
				code, msg, _ := settingContractRequest(t, endpoint, handler, body)
				model.CloseWatchThemes()
				appearance := model.Conf.Appearance.Load()
				if code != 0 || appearance.Lang != tc.lang || appearance.LangOS != tc.follow || util.Lang != tc.lang {
					t.Fatalf("%s: code=%d msg=%s lang=%s follow=%t", body, code, msg, appearance.Lang, appearance.LangOS)
				}
				after, nextRevision := readEditor()
				if after != tc.rtl || (before != after) != (nextRevision > revision) {
					t.Fatalf("%s: rtl %t -> %t, revision %d -> %d", body, before, after, revision, nextRevision)
				}
			}
		})
	}
}

func TestAPIContractImportLanguageAndDirection(t *testing.T) {
	importedPreferencesFixture(t)
	util.Lang = "en"
	systemLang := model.ResolveSystemLang()
	for _, tc := range []struct {
		raw, lang string
		rtl       bool
	}{
		{`{"appearance":{"lang":"ar"},"editor":{"rtl":false}}`, "ar", false},
		{`{"appearance":{"lang":"en"},"editor":{"rtl":true}}`, "en", true},
		{`{"appearance":{"lang":"he"},"editor":{"rtlFollowLang":true}}`, "he", true},
		{`{"appearance":{"langOS":true},"editor":{"rtlFollowLang":true}}`, systemLang, util.IsRTLLang(systemLang)},
	} {
		if code := importPreferencesRequest(t, "language.json", []byte(tc.raw)); code != 0 {
			t.Fatalf("import failed: %d", code)
		}
		if util.Lang != tc.lang || model.Conf.Lang != tc.lang || model.Conf.Appearance.Load().Lang != tc.lang ||
			model.Conf.Editor.Load().RTL != tc.rtl {
			t.Fatalf("import %s: runtime=%s config=%s rtl=%t", tc.raw, util.Lang, model.Conf.Lang, model.Conf.Editor.Load().RTL)
		}
	}
}
