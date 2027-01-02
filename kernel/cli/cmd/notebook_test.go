// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package cmd

import (
	"errors"
	"strings"
	"testing"

	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
	"github.com/spf13/cobra"
)

func TestFormatNotebookWriteError(t *testing.T) {
	boxID := "20260803000000-abcdefg"
	closedErr := formatNotebookWriteError(boxID, model.ErrBoxClosed)
	if !strings.Contains(closedErr.Error(), "notebook open --id "+boxID) {
		t.Fatalf("closed notebook error does not include the open command: %v", closedErr)
	}

	notFoundErr := formatNotebookWriteError(boxID, model.ErrBoxNotFound)
	if got, want := notFoundErr.Error(), "notebook ["+boxID+"] not found"; got != want {
		t.Fatalf("unexpected missing notebook error: got %q, want %q", got, want)
	}

	otherErr := errors.New("other error")
	if got := formatNotebookWriteError(boxID, otherErr); got != otherErr {
		t.Fatalf("unexpected unrelated error replacement: got %v, want %v", got, otherErr)
	}
}

func TestNotebookCommandsRejectMissingNotebook(t *testing.T) {
	previousConf, previousData, previousDryRun := model.Conf, util.DataDir, dryRun
	model.Conf, util.DataDir = model.NewAppConf(), t.TempDir()
	model.Conf.FileTree.Store(conf.NewFileTree())
	model.Conf.Sync.Store(conf.NewSync())
	model.Conf.NotebookCrypto = conf.NewNotebookCrypto()
	t.Cleanup(func() { model.Conf, util.DataDir, dryRun = previousConf, previousData, previousDryRun })
	const existing, missing = "20260803000000-abcdefg", "20260803000000-missing"
	boxConf := conf.NewBoxConf()
	boxConf.Name = "Garden"
	if err := (&model.Box{ID: existing}).SaveConf(boxConf); err != nil {
		t.Fatal(err)
	}
	// 预演模式也要校验目标，同时避免修改工作空间。
	dryRun = true
	for _, source := range []*cobra.Command{notebookCloseCmd, notebookRemoveCmd} {
		for _, id := range []string{existing, missing} {
			command := &cobra.Command{}
			command.Flags().String("id", id, "")
			err := source.RunE(command, nil)
			if id == existing && err != nil || id == missing && (err == nil || !strings.Contains(err.Error(), "notebook not found: "+id)) {
				t.Errorf("%s %s: %v", source.Name(), id, err)
			}
		}
	}
}
