// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package tools

import (
	"testing"

	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestNotebookRejectsMissingNotebook(t *testing.T) {
	previousConf, previousData := model.Conf, util.DataDir
	model.Conf, util.DataDir = model.NewAppConf(), t.TempDir()
	model.Conf.FileTree.Store(conf.NewFileTree())
	model.Conf.Sync.Store(conf.NewSync())
	model.Conf.NotebookCrypto = conf.NewNotebookCrypto()
	t.Cleanup(func() { model.Conf, util.DataDir = previousConf, previousData })
	for _, id := range []string{"20260803000000-missing", "invalid-id"} {
		for _, action := range []string{"close", "remove", "set_icon", "random_icon"} {
			result, err := notebookHandler(map[string]any{"action": action, "id": id})
			if err != nil || !result.IsError || probeText(result) != "notebook not found: "+id {
				t.Errorf("%s %s: %+v, %v", action, id, result, err)
			}
		}
	}
}
