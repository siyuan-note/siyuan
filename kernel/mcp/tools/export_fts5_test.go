// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5

package tools

import (
	"maps"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestExportMarkdownToolOptions(t *testing.T) {
	const childEnv = "SIYUAN_TEST_MCP_EXPORT_MARKDOWN"
	if os.Getenv(childEnv) != "1" {
		cmd := exec.Command(os.Args[0], "-test.run=^TestExportMarkdownToolOptions$")
		cmd.Env = append(os.Environ(), childEnv+"=1")
		if output, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("markdown export subprocess: %v\n%s", err, output)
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
	model.Conf.FileTree.Store(conf.NewFileTree())
	model.Conf.NotebookCrypto = conf.NewNotebookCrypto()
	model.Conf.Sync.Store(conf.NewSync())
	model.Conf.Editor.Store(conf.NewEditor())
	model.Conf.Search.Store(conf.NewSearch())
	config := conf.NewExport()
	config.BlockRefMode = 2
	model.Conf.Export.Store(config)
	sql.InitDatabase(true)
	sql.InitHistoryDatabase(true)
	sql.InitAssetContentDatabase(true)
	defer sql.CloseDatabase()
	defer treenode.CloseDatabase()

	box := &model.Box{ID: ast.NewNodeID()}
	boxConf := conf.NewBoxConf()
	boxConf.Name, boxConf.Closed = "Markdown export", false
	if err := box.SaveConf(boxConf); err != nil {
		t.Fatal(err)
	}
	source := treenode.NewTree(box.ID, "/"+ast.NewNodeID()+".sy", "/Source", "Source")
	target := treenode.NewTree(box.ID, "/"+ast.NewNodeID()+".sy", "/Target", "Target")
	target.Root.FirstChild.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte("Footnote content")})
	embedded := treenode.NewTree(box.ID, "/"+ast.NewNodeID()+".sy", "/Embedded", "Embedded")
	embedded.Root.FirstChild.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte("Embedded content")})
	source.Root.FirstChild.AppendChild(&ast.Node{
		Type: ast.NodeTextMark, TextMarkType: "block-ref", TextMarkBlockRefID: target.Root.FirstChild.ID,
		TextMarkBlockRefSubtype: "s", TextMarkTextContent: "Anchor text",
	})
	embed := &ast.Node{Type: ast.NodeBlockQueryEmbed, ID: ast.NewNodeID()}
	embed.SetIALAttr("id", embed.ID)
	embed.AppendChild(&ast.Node{
		Type:   ast.NodeBlockQueryEmbedScript,
		Tokens: []byte("select * from blocks where id='" + embedded.Root.FirstChild.ID + "'"),
	})
	source.Root.AppendChild(embed)
	for _, tree := range []*parse.Tree{target, embedded, source} {
		if _, err := filesys.WriteTree(tree); err != nil {
			t.Fatal(err)
		}
		treenode.UpsertBlockTree(tree)
		sql.IndexTreeQueue(tree)
	}
	sql.FlushQueue()

	validator, err := CompileToolValidator(ExportTool)
	if err != nil {
		t.Fatal(err)
	}
	call := func(options map[string]any, wantError bool) string {
		t.Helper()
		args := map[string]any{"action": "md", "id": source.ID}
		maps.Copy(args, options)
		if err := validator.ValidateInput(args); err != nil {
			t.Fatalf("validate %v: %v", options, err)
		}
		result, err := ExportTool.Handler(args)
		if err != nil || result.IsError != wantError || len(result.Content) != 1 {
			t.Fatalf("export %v: %+v, %v", options, result, err)
		}
		return result.Content[0].Text
	}
	defaultOutput := call(nil, false)
	if !strings.HasPrefix(defaultOutput, "# /Source\n\n---\n") || !strings.Contains(defaultOutput, "[^") ||
		!strings.Contains(defaultOutput, "Footnote content") || !strings.Contains(defaultOutput, "\nEmbedded content") {
		t.Fatalf("unexpected default output: %s", defaultOutput)
	}
	if explicit := call(map[string]any{"refMode": 4.0, "embedMode": 0.0, "yfm": true}, false); explicit != defaultOutput {
		t.Fatalf("explicit defaults changed the output: %s", explicit)
	}
	compact := call(map[string]any{"refMode": 3.0, "embedMode": 1.0, "yfm": false}, false)
	if !strings.HasPrefix(compact, "# /Source\n\nAnchor text") || !strings.Contains(compact, "\n> Embedded content") ||
		strings.Contains(compact, "Footnote content") || strings.Contains(compact, "[^") {
		t.Fatalf("unexpected compact output: %s", compact)
	}
	linked := call(map[string]any{"refMode": 2.0}, false)
	if !strings.Contains(linked, "[Anchor text](siyuan://blocks/"+target.Root.FirstChild.ID+")") {
		t.Fatalf("block link missing from output: %s", linked)
	}
	for option, invalid := range map[string]float64{"refMode": 5, "embedMode": 2} {
		if message := call(map[string]any{option: invalid}, true); !strings.Contains(message, option) {
			t.Fatalf("error for %s: %s", option, message)
		}
	}
	if after := call(nil, false); after != defaultOutput {
		t.Fatalf("export options changed subsequent calls: %s", after)
	}
}
