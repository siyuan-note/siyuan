// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	"encoding/json"
	"testing"

	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/model"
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

func TestEditorDirectionInputThroughMerge(t *testing.T) {
	previousConf := model.Conf
	t.Cleanup(func() { model.Conf = previousConf })
	model.Conf = model.NewAppConf()
	model.Conf.Lang = "en"
	editor := conf.NewEditor()
	editor.RTL = true
	editor.RTLFollowLang = new(false)
	model.Conf.Editor.Store(editor)

	decode := func(patch string) *conf.Editor {
		t.Helper()
		merged, err := mergeSettingPatch("editor", []byte(patch))
		if err != nil {
			t.Fatal(err)
		}
		next := conf.NewEditor()
		if err = json.Unmarshal(merged, next); err != nil {
			t.Fatal(err)
		}
		return conf.NormalizeEditor(next)
	}

	// null 还原为跟随界面语言，不能被规范化当作旧配置迁移为固定 RTL
	if next := decode(`{"rtlFollowLang":null}`); nil == next.RTLFollowLang || !*next.RTLFollowLang {
		t.Fatalf("null rtlFollowLang merged to %v", next.RTLFollowLang)
	}

	// 跟随界面语言时，旧客户端只提交 rtl 也应生效
	model.Conf.Editor.Load().RTL = false
	model.Conf.Editor.Load().RTLFollowLang = new(true)
	if next := decode(`{"rtl":true}`); !next.RTL || nil == next.RTLFollowLang || *next.RTLFollowLang {
		t.Fatalf("legacy rtl patch merged to rtl [%t] rtlFollowLang [%v]", next.RTL, next.RTLFollowLang)
	}
}
