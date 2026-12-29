// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5

package model

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/88250/lute"
	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
	"github.com/88250/lute/render"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestExportExplicitEmbedHeadingLevels(t *testing.T) {
	const boxID = "20260914010000-box0001"
	const docID = "20260914010001-doc0001"
	const headingID = "20260914010002-heading"
	oldConfDir := util.ConfDir
	util.ConfDir = t.TempDir()
	t.Cleanup(func() { util.ConfDir = oldConfDir })
	setupExportRelatedTest(t, boxID)
	Conf.Editor.Store(conf.NewEditor())
	Conf.Search.Store(conf.NewSearch())
	oldDB, oldQueue := util.DBPath, util.QueueDir
	oldHistoryDB, oldAssetDB := util.HistoryDBPath, util.AssetContentDBPath
	util.DBPath = filepath.Join(util.TempDir, "siyuan.db")
	util.HistoryDBPath = filepath.Join(util.TempDir, "history.db")
	util.AssetContentDBPath = filepath.Join(util.TempDir, "asset_content.db")
	util.QueueDir = filepath.Join(util.TempDir, "queue")
	if err := os.MkdirAll(util.QueueDir, 0755); err != nil {
		t.Fatal(err)
	}
	sql.InitDatabase(true)
	sql.InitHistoryDatabase(true)
	sql.InitAssetContentDatabase(true)
	t.Cleanup(func() {
		closeModelTestDatabases()
		util.DBPath, util.QueueDir = oldDB, oldQueue
		util.HistoryDBPath, util.AssetContentDBPath = oldHistoryDB, oldAssetDB
	})
	tree := treenode.NewTree(boxID, "/"+docID+".sy", "/Source", "Source")
	for tree.Root.FirstChild != nil {
		tree.Root.FirstChild.Unlink()
	}
	for index, level := range []int{2, 3, 5} {
		heading := &ast.Node{Type: ast.NodeHeading, HeadingLevel: level, ID: ast.NewNodeID()}
		if index == 0 {
			heading.ID = headingID
		}
		heading.SetIALAttr("id", heading.ID)
		heading.AppendChild(&ast.Node{Type: ast.NodeHeadingC8hMarker, Tokens: []byte(strings.Repeat("#", level))})
		heading.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte([]string{"A", "B", "C"}[index])})
		tree.Root.AppendChild(heading)
	}
	writeExportRelatedTestTree(t, tree)
	sql.IndexTreeQueue(tree)
	sql.FlushQueue()
	for _, mode := range []int{0, 1} {
		for _, setting := range []struct {
			name        string
			level       string
			headingMode string
			want        []string
		}{
			{"explicit", "5", "2", []string{"##### B", "**C**"}},
			{"preserve children", "", "2", []string{"### B", "##### C"}},
			{"preserve all", "", "0", []string{"## A", "### B", "##### C"}},
			{"preserve title", "", "1", []string{"## A"}},
			{"invalid preserves", "invalid", "2", []string{"### B", "##### C"}},
		} {
			t.Run([]string{"original", "blockquote"}[mode]+"/"+setting.name, func(t *testing.T) {
				root := &ast.Node{Type: ast.NodeDocument}
				parentHeading := &ast.Node{Type: ast.NodeHeading, HeadingLevel: 6}
				parentHeading.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte("Host")})
				root.AppendChild(parentHeading)
				embed := &ast.Node{Type: ast.NodeBlockQueryEmbed, ID: ast.NewNodeID()}
				embed.SetIALAttr("custom-heading-mode", setting.headingMode)
				if setting.level != "" {
					embed.SetIALAttr(embedHeadingLevelAttr, setting.level)
				}
				embed.AppendChild(&ast.Node{Type: ast.NodeBlockQueryEmbedScript, Tokens: []byte("select * from blocks where id='" + headingID + "'")})
				root.AppendChild(embed)
				depth := 0
				engine := lute.New()
				resolveEmbedR(root, mode, engine, &[]string{}, &depth)
				md, _ := lute.FormatNodeSync(root, engine.ParseOptions, engine.RenderOptions)
				normalized := "\n" + strings.ReplaceAll(md, "> ", "") + "\n"
				for _, want := range setting.want {
					if !strings.Contains(normalized, "\n"+want+"\n") {
						t.Fatalf("unexpected export: %s", md)
					}
				}
				if setting.headingMode == "2" && strings.Contains(md, " A") {
					t.Fatalf("hidden heading exported: %s", md)
				}
				if (mode == 1) != (root.LastChild.Type == ast.NodeBlockquote) {
					t.Fatalf("unexpected export container: %s", md)
				}
			})
		}
	}
	t.Run("query result markers", func(t *testing.T) {
		engine := NewLute()
		source := parse.Parse("", []byte("> Ordinary\n\n{{select * from blocks where id='"+headingID+"'}}"), engine.ParseOptions)
		for _, mode := range []int{0, 1} {
			for _, mark := range []bool{true, false} {
				exported, err := exportTree(source, treeExportOptions{
					Config: conf.Export{BlockEmbedMode: mode}, WYSIWYG: true, MarkQueryEmbeds: mark,
				})
				if err != nil {
					t.Fatal(err)
				}
				dom := string(render.NewProtyleExportRenderer(exported, engine.RenderOptions, engine.ParseOptions).Render())
				ordinary, results, found := strings.Cut(dom, "Ordinary")
				const marker = `data-export-query-embed="true"`
				if !found || strings.Contains(ordinary, marker) || strings.Contains(results, marker) != mark ||
					!strings.Contains(results, ">A<") || strings.Contains(dom, "select * from blocks") {
					t.Fatalf("mode %d, mark %t: %s", mode, mark, dom)
				}
			}
		}
	})
	loaded, err := LoadTreeByBlockID(headingID)
	if err != nil || treenode.GetNodeInTree(loaded, headingID).HeadingLevel != 2 {
		t.Fatalf("source heading changed: %v", err)
	}
}
