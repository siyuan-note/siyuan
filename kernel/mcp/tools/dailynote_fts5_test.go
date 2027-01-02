// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5

package tools

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestDailynoteRejectsInvalidBlockIDs(t *testing.T) {
	const childEnv = "SIYUAN_TEST_MCP_DAILYNOTE_IDS"
	if os.Getenv(childEnv) != "1" {
		cmd := exec.Command(os.Args[0], "-test.run=^TestDailynoteRejectsInvalidBlockIDs$", "-test.v")
		cmd.Env = append(os.Environ(), childEnv+"=1")
		if output, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("daily note subprocess: %v\n%s", err, output)
		}
		return
	}
	root := t.TempDir()
	util.WorkspaceDir = root
	util.DataDir, util.TempDir = filepath.Join(root, "data"), filepath.Join(root, "temp")
	util.ConfDir, util.HistoryDir = filepath.Join(root, "conf"), filepath.Join(root, "history")
	util.QueueDir = filepath.Join(util.TempDir, "queue")
	util.DBPath, util.BlockTreeDBPath = filepath.Join(util.TempDir, "siyuan.db"), filepath.Join(util.TempDir, "blocktree.db")
	util.HistoryDBPath, util.AssetContentDBPath = filepath.Join(util.TempDir, "history.db"), filepath.Join(util.TempDir, "asset_content.db")
	for _, dir := range []string{util.DataDir, util.TempDir, util.ConfDir, util.HistoryDir, util.QueueDir} {
		if err := os.MkdirAll(dir, 0755); err != nil {
			t.Fatal(err)
		}
	}
	model.Conf = model.NewAppConf()
	model.Conf.Lang = "mcp-dailynote-test"
	util.TimeLangs[model.Conf.Lang] = map[string]any{
		"albl": "ago", "blbl": "from now", "now": "now", "1s": "1 second %s", "xs": "%d seconds %s",
		"1m": "1 minute %s", "xm": "%d minutes %s", "1h": "1 hour %s", "xh": "%d hours %s", "1d": "1 day %s",
		"xd": "%d days %s", "1w": "1 week %s", "xw": "%d weeks %s", "1M": "1 month %s", "xM": "%d months %s",
		"1y": "1 year %s", "2y": "2 years %s", "xy": "%d years %s", "max": "a long while %s",
	}
	model.Conf.FileTree.Store(conf.NewFileTree())
	model.Conf.NotebookCrypto = conf.NewNotebookCrypto()
	model.Conf.Sync.Store(conf.NewSync())
	model.Conf.Editor.Store(conf.NewEditor())
	model.Conf.Export.Store(conf.NewExport())
	model.Conf.Search.Store(conf.NewSearch())
	sql.InitDatabase(true)
	sql.InitHistoryDatabase(true)
	sql.InitAssetContentDatabase(true)
	defer sql.CloseDatabase()
	defer treenode.CloseDatabase()

	box := &model.Box{ID: ast.NewNodeID()}
	boxConf := conf.NewBoxConf()
	boxConf.Name, boxConf.Closed = "Daily notes", false
	if err := box.SaveConf(boxConf); err != nil {
		t.Fatal(err)
	}
	if err := treenode.SetDocumentMetadataState(box.ID, "ready"); err != nil {
		t.Fatal(err)
	}
	source := treenode.NewTree(box.ID, "/"+ast.NewNodeID()+".sy", "/Source", "Source")
	if _, err := filesys.WriteTree(source); err != nil {
		t.Fatal(err)
	}
	treenode.UpsertBlockTree(source)
	sql.UpsertTreeQueue(source)
	sql.FlushQueue()

	paragraph := func(id, text string) string {
		if id != "" {
			id = ` data-node-id="` + id + `"`
		}
		return `<div` + id + ` data-type="NodeParagraph" class="p"><div contenteditable="true">` + text + `</div></div>`
	}
	usedID := source.Root.FirstChild.ID
	for _, action := range []string{"append", "prepend"} {
		write := func(data, dataType string) CallToolResult {
			t.Helper()
			result, err := dailynoteHandler(map[string]any{"action": action, "notebook": box.ID, "data": data, "dataType": dataType})
			if err != nil {
				t.Fatal(err)
			}
			return result
		}
		if result := write(paragraph("invalid", "bad ID"), "dom"); !result.IsError || !strings.Contains(result.Content[0].Text, "invalid ID") {
			t.Fatalf("%s accepted an invalid block ID: %+v", action, result)
		}
		if result := write(paragraph(usedID, "used ID"), "dom"); !result.IsError || !strings.Contains(result.Content[0].Text, "already exists") {
			t.Fatalf("%s accepted the ID of another block: %+v", action, result)
		}
		if owner := treenode.GetBlockTree(usedID); owner == nil || owner.RootID != source.ID {
			t.Fatalf("%s moved the ID of another block to the daily note: %+v", action, owner)
		}
		for dataType, data := range map[string]string{"dom": paragraph("", action+" dom"), "markdown": action + " markdown"} {
			result := write(data, dataType)
			if result.IsError {
				t.Fatalf("%s %s failed: %+v", action, dataType, result)
			}
			fields := strings.Fields(result.Content[0].Text)
			tree, err := model.LoadTreeByBlockID(fields[len(fields)-1])
			if err != nil {
				t.Fatal(err)
			}
			block := tree.Root.FirstChild
			if action == "append" {
				block = tree.Root.LastChild
				for block.Type == ast.NodeKramdownBlockIAL {
					block = block.Previous
				}
			}
			if text := block.Text(); text != action+" "+dataType {
				t.Fatalf("%s %s wrote %q", action, dataType, text)
			}
		}
	}
}
