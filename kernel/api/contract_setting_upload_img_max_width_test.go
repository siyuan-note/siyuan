// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	"encoding/json"
	"testing"

	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestAPIContractSettingUploadImgMaxWidthPercent(t *testing.T) {
	compareSettingConfig(t, apicontract.SetEditor, conf.NewEditor, []string{
		`{}`, `{"uploadImgMaxWidthPercent":0}`, `{"uploadImgMaxWidthPercent":37}`,
		`{"uploadImgMaxWidthPercent":100}`, `{"uploadImgMaxWidthPercent":null}`,
		`{"UploadImgMaxWidthPercent":37}`, `{"uploadImgMaxWidthPercent":"bad"}`,
		`{"uploadImgMaxWidthPercent":true}`, `{"uploadImgMaxWidthPercent":-1}`,
		`{"uploadImgMaxWidthPercent":101}`, `{"uploadImgMaxWidthPercent":37.5}`,
	})
	previousConf, previousReadOnly, previousMarkdown := model.Conf, util.ReadOnly, util.MarkdownSettings.Load()
	model.Conf = model.NewAppConf()
	model.Conf.Editor.Store(conf.NewEditor())
	util.ReadOnly = true
	t.Cleanup(func() {
		model.Conf = previousConf
		util.ReadOnly = previousReadOnly
		util.MarkdownSettings.Store(previousMarkdown)
	})
	for _, entry := range []struct {
		body string
		want int
	}{
		{`{}`, 50},
		{`{"uploadImgMaxWidthPercent":0}`, 0},
		{`{}`, 0},
		{`{"uploadImgMaxWidthPercent":37}`, 37},
		{`{"uploadImgMaxWidthPercent":100}`, 100},
		{`{"uploadImgMaxWidthPercent":null}`, 50},
		{`{"UploadImgMaxWidthPercent":37}`, 37},
		{`{"uploadImgMaxWidthPercent":-1}`, 50},
		{`{"uploadImgMaxWidthPercent":101}`, 50},
	} {
		code, message, data := settingContractRequest(t, "setEditor", setEditor, entry.body)
		var response apicontract.SettingEditor
		if err := json.Unmarshal(data, &response); err != nil {
			t.Fatal(err)
		}
		stored := model.Conf.Editor.Load().UploadImgMaxWidthPercent
		if code != 0 || response.UploadImgMaxWidthPercent == nil ||
			*response.UploadImgMaxWidthPercent != entry.want || stored == nil || *stored != entry.want {
			t.Fatalf("upload image maximum width update %s: code=%d message=%s data=%s", entry.body, code, message, data)
		}
	}
	for _, entry := range []struct {
		body string
		want int
	}{
		{`{"editor":{"uploadImgMaxWidthPercent":0}}`, 0},
		{`{"editor":{"fontSize":18}}`, 0},
		{`{"editor":{"uploadImgMaxWidthPercent":80}}`, 80},
		{`{"editor":{"uploadImgMaxWidthPercent":null}}`, 50},
		{`{"editor":{"uploadImgMaxWidthPercent":-5}}`, 50},
		{`{"editor":{"uploadImgMaxWidthPercent":105}}`, 50},
	} {
		code, message, _ := settingContractRequest(t, "patch", patchSetting, entry.body)
		if code != 0 || *model.Conf.Editor.Load().UploadImgMaxWidthPercent != entry.want {
			t.Fatalf("upload image maximum width patch %s: code=%d message=%s", entry.body, code, message)
		}
	}
	current := model.Conf.Editor.Load()
	payload := settingEditorPayload(current)
	if payload.UploadImgMaxWidthPercent == current.UploadImgMaxWidthPercent {
		t.Fatal("setting payload shares the configuration pointer")
	}
	*payload.UploadImgMaxWidthPercent = 5
	if *current.UploadImgMaxWidthPercent != 50 {
		t.Fatal("changing the setting payload modified the configuration")
	}
}
