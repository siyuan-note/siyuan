// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"archive/zip"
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

func setupDocxExportTest(t *testing.T) *fileOperationTestFixture {
	t.Helper()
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
	return fixture
}

func TestExportDocxParagraphIndent(t *testing.T) {
	fixture := setupDocxExportTest(t)
	tree := addFileOperationTestDoc(t, fixture, "20261219000000-abcdefg", "Indent", false)
	const text = "\u3000正文"
	tree.Root.FirstChild.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(text)})
	if _, err := filesys.WriteTree(tree); err != nil {
		t.Fatal(err)
	}

	export := conf.NewExport()
	export.ParagraphBeginningSpace = true
	Conf.Export.Store(export)
	for _, docx := range []bool{true, false} {
		_, content, err := exportMarkdownHTML(tree.ID, t.TempDir(), docx, false)
		if err != nil {
			t.Fatal(err)
		}
		want := text
		if !docx {
			want = "\u3000\u3000" + text
		}
		if !strings.Contains(content, ">"+want+"</p>") {
			t.Errorf("unexpected paragraph indentation for docx=%v: %q", docx, content)
		}
	}
}

func TestPandocDocxTemplateIndent(t *testing.T) {
	template := filepath.Join("..", "..", "app", "pandoc", "pandoc-resources", "pandoc-template.docx")
	dir := t.TempDir()
	for _, indent := range []bool{false, true} {
		args, err := appendPandocDocxTemplate(nil, dir, template, indent)
		if err != nil {
			t.Fatal(err)
		}
		if len(args) != 2 || args[0] != "--reference-doc" || (args[1] == template) != indent {
			t.Fatalf("unexpected template for indent=%v: %v", indent, args)
		}
		archive, err := zip.OpenReader(args[1])
		if err != nil {
			t.Fatal(err)
		}
		styles := readNestedArchiveFile(t, &archive.Reader, "word/styles.xml")
		archive.Close()
		first := regexp.MustCompile(`(?s)w:styleId="FirstParagraph".*?</w:style>`).FindString(styles)
		if first == "" || strings.Contains(first, `w:firstLineChars="200"`) != indent || strings.Contains(first, `w:firstLine="480"`) != indent {
			t.Errorf("unexpected First Paragraph style for indent=%v: %s", indent, first)
		}
		if !strings.Contains(styles, `w:hangingChars="200"`) {
			t.Error("lost bibliography hanging indent")
		}

		const custom = "--reference-doc=custom.docx"
		args, err = appendPandocDocxTemplate([]string{custom}, dir, template, indent)
		if err != nil || len(args) != 1 || args[0] != custom {
			t.Fatalf("custom template changed: %v, %v", args, err)
		}
	}
}

func TestExportDocxEmptyParagraphs(t *testing.T) {
	fixture := setupDocxExportTest(t)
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

func TestExportDocxImageBoundarySpaces(t *testing.T) {
	fixture := setupDocxExportTest(t)
	tree := addFileOperationTestDoc(t, fixture, "20261218000000-abcdefg", "Image boundaries", false)
	const asset = "assets/image-20261218000001-abcdefg.png"
	writeAppearanceTestFile(t, filepath.Join(util.DataDir, asset), "image")
	const text = "left\u200bright"
	tree.Root.FirstChild.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(text)})
	for _, styled := range []bool{false, true} {
		paragraph := parse.Parse("", []byte("![photo]("+asset+")"), NewLute().ParseOptions).Root.FirstChild
		paragraph.PrependChild(&ast.Node{Type: ast.NodeText, Tokens: []byte("\u200b")})
		if styled {
			image := paragraph.ChildByType(ast.NodeImage)
			image.SetIALAttr("style", "width: 50%;")
			paragraph.AppendChild(&ast.Node{Type: ast.NodeKramdownSpanIAL, Tokens: parse.IAL2Tokens(image.KramdownIAL)})
		}
		paragraph.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte("\u200b")})
		tree.Root.AppendChild(paragraph)
	}
	if _, err := filesys.WriteTree(tree); err != nil {
		t.Fatal(err)
	}

	_, content, err := exportMarkdownHTML(tree.ID, t.TempDir(), true, false)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Count(content, "<figure>") != 2 || !strings.Contains(content, "width: 50%;") {
		t.Fatalf("DOCX export lost an image or its width: %s", content)
	}
	if !strings.Contains(content, text) || strings.Count(content, "\u200b") != 1 {
		t.Fatalf("expected only the zero-width space in the body text: %q", content)
	}
}
