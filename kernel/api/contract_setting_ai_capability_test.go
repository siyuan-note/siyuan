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

func TestAPIContractSettingAICapabilitiesDisabled(t *testing.T) {
	aiContractConfiguration(t)
	readOnly, confDir := util.ReadOnly, util.ConfDir
	t.Cleanup(func() { util.ReadOnly, util.ConfDir = readOnly, confDir })
	util.ReadOnly, util.ConfDir = true, t.TempDir()
	const id = "native/backend/search"
	ai := model.Conf.AI.Load()
	if ai.Agent.CapabilitiesDisabled {
		t.Fatal("capabilities must remain enabled by default")
	}
	ai.Agent.CapabilityPolicy.Overrides[id] = "deny"
	ai.Agent.ApprovalPolicy.Overrides[id] = &conf.CapabilityApproval{Default: "confirm"}
	code, msg, _ := settingContractRequest(t, "patch", patchSetting, `{"ai":{"agent":{"capabilitiesDisabled":true}}}`)
	if code != 0 || !model.Conf.AI.Load().Agent.CapabilitiesDisabled {
		t.Fatalf("pause capabilities: %d %s", code, msg)
	}
	for _, tc := range []struct {
		body string
		want bool
	}{
		{`{"agent":{"maxRetries":2}}`, true},
		{`{"agent":{"capabilitiesDisabled":false}}`, false},
		{`{"agent":{"capabilitiesDisabled":true}}`, true},
		{`{"agent":{"capabilitiesDisabled":null}}`, false},
	} {
		code, msg, data := settingContractRequest(t, "setAI", setAI, tc.body)
		var result apicontract.SettingAI
		if err := json.Unmarshal(data, &result); code != 0 || err != nil || result.Agent == nil ||
			result.Agent.CapabilitiesDisabled != tc.want {
			t.Fatalf("setAI %s: %d %s %v", tc.body, code, msg, err)
		}
		current := model.Conf.AI.Load()
		if current.Agent.CapabilitiesDisabled != tc.want || current.Agent.CapabilityPolicy.Allows(id) ||
			current.Agent.ApprovalPolicy.Decision(id, "") != "confirm" || !current.MCP.ExposurePolicy.Allows(id) {
			t.Fatalf("unexpected capability, approval or MCP settings after %s", tc.body)
		}
	}
}

// TestAPIContractSettingAICapabilityOverrideClear 验证能力开关的提交协议：前端只提交改动的条目，
// 补丁合并保留其他覆盖项，恢复默认时写入的空决策由规范化清除。
func TestAPIContractSettingAICapabilityOverrideClear(t *testing.T) {
	previousConf, previousReadOnly, previousConfDir := model.Conf, util.ReadOnly, util.ConfDir
	t.Cleanup(func() { model.Conf, util.ReadOnly, util.ConfDir = previousConf, previousReadOnly, previousConfDir })
	util.ReadOnly, util.ConfDir = true, t.TempDir()
	model.Conf = model.NewAppConf()
	model.Conf.AI.Store(conf.NewAI())

	const id, otherID = "native/backend/asset", "native/backend/block"
	patch := func(body string) {
		t.Helper()
		code, message, _ := settingContractRequest(t, "patch", patchSetting, body)
		if code != 0 {
			t.Fatalf("capability patch failed: %d %s", code, message)
		}
	}
	policy := func() *conf.CapabilityPolicy { return model.Conf.AI.Load().Agent.CapabilityPolicy }

	patch(`{"ai":{"agent":{"capabilityPolicy":{"overrides":{"` + id + `":"deny"}}}}}`)
	patch(`{"ai":{"agent":{"capabilityPolicy":{"overrides":{"` + otherID + `":"deny"}}}}}`)
	if policy().Allows(id) || policy().Allows(otherID) {
		t.Fatal("partial patches must disable both capabilities and preserve each other")
	}

	patch(`{"ai":{"agent":{"capabilityPolicy":{"overrides":{"` + id + `":""}}}}}`)
	if !policy().Allows(id) {
		t.Fatal("empty decision did not restore the capability")
	}
	if policy().Allows(otherID) {
		t.Fatal("restoring one capability must not clear another override")
	}
	if policy().Default != "allow" {
		t.Fatalf("partial patch must keep the policy default: %s", policy().Default)
	}
	if _, exists := policy().Overrides[id]; exists {
		t.Fatal("cleared override must be removed from the stored policy")
	}
}
