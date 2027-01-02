// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package cmd

import (
	"path/filepath"
	"strings"
	"testing"

	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
	"github.com/spf13/cobra"
)

func TestRefCommandsRejectMissingBlock(t *testing.T) {
	previousDB, previousDryRun := util.BlockTreeDBPath, dryRun
	util.BlockTreeDBPath = filepath.Join(t.TempDir(), "blocktree.db")
	treenode.InitBlockTree(true)
	t.Cleanup(func() {
		treenode.CloseDatabase()
		util.BlockTreeDBPath, dryRun = previousDB, previousDryRun
		if previousDB != "" {
			treenode.InitBlockTree(false)
		}
	})
	// 预演模式可以避免未修复时的刷新命令访问未初始化的全局状态。
	dryRun = true
	for _, source := range []*cobra.Command{refRefreshCmd, refBacklinksCmd, refMentionsCmd} {
		command := &cobra.Command{}
		command.Flags().String("id", "20260913000000-missing", "")
		if err := source.RunE(command, nil); err == nil || !strings.Contains(err.Error(), "block not found") {
			t.Fatalf("%s accepted a missing block: %v", source.Name(), err)
		}
	}
}
