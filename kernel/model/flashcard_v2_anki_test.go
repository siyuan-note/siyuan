// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"context"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"github.com/88250/lute/ast"
	flashcardv2 "github.com/siyuan-note/siyuan/kernel/flashcard"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestAnkiMediaUsesGlobalAssets(t *testing.T) {
	originalDataDir := util.DataDir
	util.DataDir = t.TempDir()
	t.Cleanup(func() {
		util.DataDir = originalDataDir
	})

	writer := &flashcardV2AnkiContentWriter{notebookID: "20260812000003-ankibox"}
	assetPath, err := writer.StoreMedia(context.Background(), "Image.PNG", []byte("image data"))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(assetPath, "?box=") {
		t.Fatalf("ordinary Anki media path contains notebook query: %q", assetPath)
	}
	diskName := strings.TrimPrefix(assetPath, "assets/")
	if data, readErr := os.ReadFile(filepath.Join(util.DataDir, "assets", diskName)); readErr != nil {
		t.Fatal(readErr)
	} else if string(data) != "image data" {
		t.Fatalf("Anki media content = %q, want %q", data, "image data")
	}
	if _, statErr := os.Stat(filepath.Join(util.DataDir, writer.notebookID, "assets", diskName)); !os.IsNotExist(statErr) {
		t.Fatalf("Anki media unexpectedly exists in notebook assets: %v", statErr)
	}
}

func TestSafeAnkiHTMLToMarkdownRemovesExecutableContent(t *testing.T) {
	markdown, err := safeAnkiHTMLToMarkdown(`<b>Question</b><script>alert(1)</script>` +
		`<a href="javascript:alert(2)">unsafe</a><img src="assets/anki-image.png?box=box-id" onerror="alert(3)">`)
	if err != nil {
		t.Fatal(err)
	}
	for _, unsafe := range []string{"script", "javascript:", "onerror", "alert("} {
		if strings.Contains(strings.ToLower(markdown), unsafe) {
			t.Fatalf("unsafe Anki content survived conversion: %q", markdown)
		}
	}
	if !strings.Contains(markdown, "Question") || !strings.Contains(markdown, "assets/anki-image.png") {
		t.Fatalf("safe Anki content was lost: %q", markdown)
	}
}

func TestAnkiSuperBlockDOMKeepsContainerAndFieldIDs(t *testing.T) {
	const (
		containerID = "20260811000000-contain"
		fieldID     = "20260811000001-field00"
	)
	engine := util.NewLute()
	fieldDOM := ankiSuperBlockDOM(fieldID, "col", engine.Md2BlockDOM("Answer", false), "")
	tree := engine.BlockDOM2Tree(ankiSuperBlockDOM(containerID, "row", fieldDOM, ` custom-anki-note-id="1"`))
	container := treenode.GetNodeInTree(tree, containerID)
	field := treenode.GetNodeInTree(tree, fieldID)
	if container == nil || container.Type != ast.NodeSuperBlock || field == nil || field.Type != ast.NodeSuperBlock {
		t.Fatalf("Anki container DOM lost stable block IDs: container=%v field=%v", container, field)
	}
	if field.Parent != container {
		t.Fatal("Anki field must remain inside its note container")
	}
}

func TestAnkiDescendantRejectsSiblingContainer(t *testing.T) {
	const (
		firstContainerID  = "20260811000000-contain"
		secondContainerID = "20260811000001-contain"
		fieldID           = "20260811000002-field00"
	)
	engine := util.NewLute()
	tree := engine.BlockDOM2Tree(ankiSuperBlockDOM(firstContainerID, "row",
		ankiSuperBlockDOM(fieldID, "col", engine.Md2BlockDOM("Answer", false), ""), "") +
		ankiSuperBlockDOM(secondContainerID, "row", engine.Md2BlockDOM("Other", false), ""))
	first := treenode.GetNodeInTree(tree, firstContainerID)
	second := treenode.GetNodeInTree(tree, secondContainerID)
	field := treenode.GetNodeInTree(tree, fieldID)
	if !isAnkiDescendant(field, first) {
		t.Fatal("Anki field should be recognized inside its container")
	}
	if isAnkiDescendant(field, second) {
		t.Fatal("Anki field must not be recovered from a sibling container")
	}
}

func TestAnkiPackageDocumentLocation(t *testing.T) {
	rootID := ast.NewNodeID()
	writer := &flashcardV2AnkiContentWriter{packageTitle: ankiPackageTitle(filepath.Join("upload", "词汇.A1.apkg"))}
	for _, part := range []int{1, 2} {
		p, title := writer.documentLocation(rootID, part)
		if !strings.HasPrefix(p, "/"+rootID+"/") || title != "词汇.A1 "+strconv.Itoa(part) {
			t.Fatalf("child document: %q %q", p, title)
		}
	}
	if title := ankiPackageTitle(".apkg"); title != "Anki" {
		t.Fatalf("empty package title: %q", title)
	}
	writer.packageTitle = ""
	if p, title := writer.documentLocation(rootID, 2); strings.Count(p, "/") != 1 || !strings.HasPrefix(title, "Anki ") {
		t.Fatalf("AnkiConnect document: %q %q", p, title)
	}
}

func TestAnkiPackageNumberedChildren(t *testing.T) {
	box, _ := setupAnkiWorkspaceTest(t)
	if box == nil {
		return
	}
	writer := &flashcardV2AnkiContentWriter{notebookID: box.ID, packageTitle: "词汇"}
	for index, count := range []int{1, 101} {
		batch := make([]flashcardv2.AnkiContentNote, count)
		for i := range batch {
			batch[i] = flashcardv2.AnkiContentNote{SourceID: ast.NewNodeID(), NoteID: int64(i + 1), ModelName: "Basic",
				Fields: []flashcardv2.AnkiContentField{{Name: "Front", Value: "question"}}}
		}
		written, err := writer.WriteNotes(t.Context(), batch)
		if err != nil {
			t.Fatal(err)
		}
		var parentID string
		for i, note := range batch {
			tree, err := LoadTreeByBlockIDInExactBox(written[note.SourceID].ContainerID, box.ID)
			if err != nil {
				t.Fatal(err)
			}
			want := "/词汇/词汇 " + strconv.Itoa(i/100+1)
			if tree.HPath != want {
				t.Fatalf("note %d: got %q, want %q", i+1, tree.HPath, want)
			}
			if i == 0 {
				parentID = filepath.Base(filepath.Dir(tree.Path))
			}
			if tree.Path != "/"+parentID+"/"+tree.ID+".sy" {
				t.Fatalf("unexpected child path: %q", tree.Path)
			}
		}
		parent, err := LoadTreeByBlockIDInExactBox(parentID, box.ID)
		if err != nil {
			t.Fatal(err)
		}
		if parent.HPath != "/词汇" || parent.Root.FirstChild == nil || parent.Root.FirstChild.Type != ast.NodeParagraph ||
			parent.Root.FirstChild.Next != nil || parent.Root.FirstChild.Text() != "" {
			t.Fatalf("expected an empty package parent at /词汇, got %q", parent.HPath)
		}

		first := batch[0]
		original := written[first.SourceID]
		first.ExistingContainerID, first.ExistingFieldIDs = original.ContainerID, original.FieldIDs
		first.Fields[0].Value = "updated"
		updated, err := writer.WriteNotes(t.Context(), []flashcardv2.AnkiContentNote{first})
		if err != nil {
			t.Fatal(err)
		}
		if result := updated[first.SourceID]; result.ContainerID != original.ContainerID || result.FieldIDs[0] != original.FieldIDs[0] {
			t.Fatalf("reimport replaced existing blocks: %+v", result)
		}
		roots, err := filepath.Glob(filepath.Join(util.DataDir, box.ID, "*.sy"))
		if err != nil || len(roots) != index+1 {
			t.Fatalf("unexpected package parents after reimport: %v, %v", roots, err)
		}
	}
}

func TestAnkiImportedQueries(t *testing.T) {
	note, err := prepareAnkiContentNote(flashcardv2.AnkiContentNote{
		Fields: []flashcardv2.AnkiContentField{{Value: "{{//!js Notes}}"}, {Value: "{{select 1}}"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	script, query := note.fields[0].dom, note.fields[1].dom
	if !strings.Contains(script, `data-type="NodeCodeBlock"`) || !strings.Contains(script, "Notes") || strings.Contains(script, "NodeBlockQueryEmbed") {
		t.Fatalf("expected a plain code block, got %s", script)
	}
	if !strings.Contains(query, "NodeBlockQueryEmbed") || !strings.Contains(query, "select 1") {
		t.Fatalf("ordinary query was lost: %s", query)
	}
	if name := escapeAnkiMarkdownText("Type\r\nField\nName\rTitle"); name != "Type Field Name Title" {
		t.Fatalf("expected a single heading, got %q", name)
	}
}
