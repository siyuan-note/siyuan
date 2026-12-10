// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestExportDocxEmptyParagraphs(t *testing.T) {
	setupAppearancePackagesTest(t)
	fixture := setupFileOperationTest(t)
	originalWorkspaceDir := util.WorkspaceDir
	util.WorkspaceDir = filepath.Dir(util.DataDir)
	t.Cleanup(func() { util.WorkspaceDir = originalWorkspaceDir })
	Conf.Editor.Store(conf.NewEditor())
	Conf.Export.Store(conf.NewExport())
	Conf.Appearance.Store(conf.NewAppearance())
	Conf.Search.Store(conf.NewSearch())
	Conf.System.Store(conf.NewSystem())

	tree := addFileOperationTestDoc(t, fixture, "20261201000000-abcdefg", "Empty paragraphs", false)
	tree.Root.FirstChild.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte("Before")})
	for range 2 {
		tree.Root.AppendChild(&ast.Node{Type: ast.NodeParagraph, ID: ast.NewNodeID()})
	}
	const joinedEmoji = "\U0001F469\u200d\U0001F4BB"
	after := &ast.Node{Type: ast.NodeParagraph, ID: ast.NewNodeID()}
	after.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(joinedEmoji)})
	tree.Root.AppendChild(after)
	list := parse.Parse("", []byte("- First paragraph\n\n  List continuation\n"), NewLute().ParseOptions).Root.FirstChild
	list.FirstChild.FirstChild.FirstChild.Unlink()
	tree.Root.AppendChild(list)
	if _, err := filesys.WriteTree(tree); err != nil {
		t.Fatal(err)
	}

	_, content, err := exportMarkdownHTML(tree.ID, t.TempDir(), true, false)
	if err != nil {
		t.Fatal(err)
	}
	const emptyParagraph = `<p\b[^>]*><span></span></p>`
	for _, pattern := range []string{
		`Before</p>\s*` + emptyParagraph + `\s*` + emptyParagraph + `\s*<p\b[^>]*>` + joinedEmoji + `</p>`,
		`<li\b[^>]*>\s*` + emptyParagraph + `\s*<p\b[^>]*>List continuation</p>`,
	} {
		if !regexp.MustCompile(pattern).MatchString(content) {
			t.Errorf("DOCX HTML does not match %q:\n%s", pattern, content)
		}
	}
	if strings.Count(content, "\u200d") != 1 {
		t.Errorf("DOCX HTML must only contain the emoji's zero-width joiner:\n%s", content)
	}
}
