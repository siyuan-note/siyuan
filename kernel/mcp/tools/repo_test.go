// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package tools

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestRepoCheckoutFailure(t *testing.T) {
	previousConf := model.Conf
	previousLangs := util.Langs
	previousReadOnly := util.ReadOnly
	model.Conf = model.NewAppConf()
	model.Conf.Repo.Store(&conf.Repo{})
	model.Conf.Lang = "en"
	util.Langs = map[string]map[int]string{"en": {26: "repository key is not configured"}}
	util.ReadOnly = false
	t.Cleanup(func() {
		model.Conf, util.Langs, util.ReadOnly = previousConf, previousLangs, previousReadOnly
	})
	result, err := repoHandler(map[string]any{"action": "checkout", "id": "missing-snapshot"})
	if err != nil || !result.IsError {
		t.Fatalf("failed checkout must be a tool error: %+v, %v", result, err)
	}
	text := probeText(result)
	if !strings.Contains(text, "repository key is not configured") || strings.Contains(text, "checkout to snapshot:") {
		t.Fatalf("failed checkout must return its cause without success text: %s", text)
	}
}

func TestRepoListShowsTagNames(t *testing.T) {
	previousConf, previousLangs, previousStatusBar := model.Conf, util.Langs, util.StatusBarCfg.Load()
	previousWorkspace, previousData, previousRepo := util.WorkspaceDir, util.DataDir, util.RepoDir
	previousHistory, previousTemp, previousConfDir := util.HistoryDir, util.TempDir, util.ConfDir
	t.Cleanup(func() {
		model.Conf, util.Langs = previousConf, previousLangs
		util.StatusBarCfg.Store(previousStatusBar)
		util.WorkspaceDir, util.DataDir, util.RepoDir = previousWorkspace, previousData, previousRepo
		util.HistoryDir, util.TempDir, util.ConfDir = previousHistory, previousTemp, previousConfDir
	})
	root := t.TempDir()
	util.WorkspaceDir, util.DataDir, util.RepoDir = root, filepath.Join(root, "data"), filepath.Join(root, "repo")
	util.HistoryDir, util.TempDir, util.ConfDir = filepath.Join(root, "history"), filepath.Join(root, "temp"), filepath.Join(root, "conf")
	if err := os.MkdirAll(util.DataDir, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(util.DataDir, "plan.txt"), []byte("plan"), 0644); err != nil {
		t.Fatal(err)
	}
	util.StatusBarCfg.Store(&util.StatusBar{MsgDataSyncDisabled: true})
	model.Conf = model.NewAppConf()
	model.Conf.Sync.Store(conf.NewSync())
	model.Conf.System.Store(conf.NewSystem())
	model.Conf.Search.Store(conf.NewSearch())
	model.Conf.Repo.Store(conf.NewRepo())
	model.Conf.Repo.Load().Key = []byte("0123456789abcdef0123456789abcdef")
	id, _, err := model.CreateRepoSnapshot("before trip")
	if err != nil {
		t.Fatal(err)
	}
	// 同一快照的每个标记各占一行，untag 需要用到这些名称。
	for _, name := range []string{"first", "second"} {
		if result, err := repoHandler(map[string]any{"action": "tag", "id": id, "name": name}); err != nil || result.IsError {
			t.Fatalf("tag %s: %+v, %v", name, result, err)
		}
	}
	for _, test := range []struct {
		tag      bool
		expected []string
	}{
		{true, []string{"- " + id + " (tag: first, memo: before trip)\n", "- " + id + " (tag: second, memo: before trip)\n"}},
		{false, []string{"- " + id + " (memo: before trip)\n"}},
	} {
		result, err := repoHandler(map[string]any{"action": "list", "tag": test.tag})
		if err != nil || result.IsError {
			t.Fatalf("list tag=%v: %+v, %v", test.tag, result, err)
		}
		text := probeText(result)
		for _, line := range test.expected {
			if strings.Count(text, line) != 1 || strings.Count(text, "- "+id) != len(test.expected) {
				t.Errorf("list tag=%v misses %q:\n%s", test.tag, line, text)
			}
		}
	}
}
