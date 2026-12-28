// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package conf

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestNormalizeEditorRefCloseAction(t *testing.T) {
	for _, entry := range []struct{ input, want int }{{-1, 0}, {0, 0}, {1, 1}, {2, 0}} {
		editor := NewEditor()
		editor.RefCloseAction = entry.input
		if got := NormalizeEditor(editor).RefCloseAction; got != entry.want {
			t.Fatalf("refCloseAction %d: got %d, want %d", entry.input, got, entry.want)
		}
	}
}

func TestNormalizeSettingsEditorCompatibility(t *testing.T) {
	for _, entry := range []struct{ input, want int }{{-1, 64}, {0, 64}, {1, 1}, {63, 63}, {64, 64}, {95, 95}, {5120, 5120}, {5121, 5120}} {
		editor := NewEditor()
		editor.BlockRefDynamicAnchorTextMaxLen = entry.input
		editor.FontSize = 100
		editor.HistoryRetentionDays = 5000
		editor.FloatWindowDelay = new(-1)
		editor.DatabaseAttrShow = new(false)
		editor = NormalizeEditor(editor)
		if editor.BlockRefDynamicAnchorTextMaxLen != entry.want || editor.FontSize != 16 ||
			editor.HistoryRetentionDays != 3650 || *editor.FloatWindowDelay != 0 || *editor.DatabaseAttrShow {
			t.Fatalf("unexpected editor normalization for %d: %+v", entry.input, editor)
		}
		before, _ := json.Marshal(editor)
		after, _ := json.Marshal(NormalizeEditor(editor))
		if string(before) != string(after) {
			t.Fatal("editor normalization is not idempotent")
		}
	}
	if NormalizeEditor(nil).Markdown == nil {
		t.Fatal("missing editor defaults")
	}
}

func TestNormalizeSettingsDatabaseAttrLayout(t *testing.T) {
	for _, entry := range []struct {
		input string
		want  int
	}{
		{`{}`, 1}, {`{"databaseAttrLayout":null}`, 1}, {`{"databaseAttrLayout":0}`, 0},
		{`{"databaseAttrLayout":1}`, 1}, {`{"databaseAttrLayout":2}`, 2},
		{`{"databaseAttrLayout":-1}`, 1}, {`{"databaseAttrLayout":3}`, 1},
	} {
		var editor Editor
		if err := json.Unmarshal([]byte(entry.input), &editor); err != nil {
			t.Fatal(err)
		}
		got := NormalizeEditor(&editor)
		if got.DatabaseAttrLayout == nil || *got.DatabaseAttrLayout != entry.want {
			t.Fatalf("%s: unexpected database field layout: %+v", entry.input, got)
		}
		encoded, err := json.Marshal(got)
		if err != nil {
			t.Fatal(err)
		}
		var saved Editor
		if err = json.Unmarshal(encoded, &saved); err != nil {
			t.Fatal(err)
		}
		if *NormalizeEditor(&saved).DatabaseAttrLayout != entry.want {
			t.Fatal("normalization changed the saved preference")
		}
	}
	if *NewEditor().DatabaseAttrLayout != 1 || *NormalizeEditor(nil).DatabaseAttrLayout != 1 {
		t.Fatal("new and missing editor settings must use row-first two columns")
	}
}

func TestNormalizeSettingsMindmapNodeShape(t *testing.T) {
	for _, entry := range []struct {
		input string
		want  string
	}{
		{`{}`, "theme"},
		{`{"mindmapDefaultNodeShape":null}`, "theme"},
		{`{"mindmapDefaultNodeShape":"future"}`, "theme"},
		{`{"mindmapDefaultNodeShape":"underline"}`, "underline"},
		{`{"mindmapDefaultNodeShape":"rectangle"}`, "rectangle"},
		{`{"mindmapDefaultNodeShape":"capsule"}`, "capsule"},
	} {
		var editor Editor
		if err := json.Unmarshal([]byte(entry.input), &editor); err != nil {
			t.Fatal(err)
		}
		if got := NormalizeEditor(&editor).MindmapDefaultNodeShape; got != entry.want {
			t.Errorf("%s: shape = %q, want %q", entry.input, got, entry.want)
		}
	}
}

func TestNormalizeSettingsFileTreeAndSearch(t *testing.T) {
	fileTree := NormalizeFileTree(&FileTree{CloseTabsOnStart: true, ShorthandSavePath: "notes", MaxOpenTabCount: 99})
	if *fileTree.TabStartupMode != 2 || !fileTree.CloseTabsOnStart || fileTree.ShorthandSavePath != "/notes" ||
		fileTree.MaxOpenTabCount != 32 || fileTree.MaxListCount != 512 || fileTree.LargeFileWarningSize != 8 ||
		!*fileTree.CreateDocAtTop || fileTree.BoxDocEnabled {
		t.Fatalf("unexpected file tree normalization: %+v", fileTree)
	}
	for _, entry := range []struct{ input, want int }{{-1, 64}, {0, 64}, {1, 32}, {31, 32}, {32, 32}, {128, 128}} {
		search := NormalizeSearch(&Search{Limit: entry.input, HanSensitive: new(false), CustomBlock: new(false)})
		if search.Limit != entry.want || search.BacklinkMentionKeywordsLimit != 512 ||
			search.HanSensitiveVal() || search.CustomBlockEnabled() || !search.MindmapEnabled() || search.MindmapItemEnabled() {
			t.Fatalf("unexpected search normalization for %d: %+v", entry.input, search)
		}
		before, _ := json.Marshal(search)
		after, _ := json.Marshal(NormalizeSearch(search))
		if string(before) != string(after) {
			t.Fatal("search normalization is not idempotent")
		}
	}
}

func TestNormalizeSettingsCloseWindowOnLastTab(t *testing.T) {
	for _, input := range []string{`{}`, `{"closeWindowOnLastTabClosed":null}`, `{"closeWindowOnLastTabClosed":true}`, `{"closeWindowOnLastTabClosed":false}`} {
		var fileTree FileTree
		if err := json.Unmarshal([]byte(input), &fileTree); err != nil {
			t.Fatal(err)
		}
		got := NormalizeFileTree(&fileTree)
		want := !strings.Contains(input, "false")
		if got.CloseWindowOnLastTabClosed == nil || *got.CloseWindowOnLastTabClosed != want {
			t.Fatalf("%s: unexpected last-tab close preference: %+v", input, got)
		}
		if *NormalizeFileTree(got).CloseWindowOnLastTabClosed != want {
			t.Fatal("normalization changed the saved preference")
		}
	}
	if !*NewFileTree().CloseWindowOnLastTabClosed || !*NormalizeFileTree(nil).CloseWindowOnLastTabClosed {
		t.Fatal("new and missing settings must enable last-tab closing")
	}
}

func TestNormalizeSettingsRestoreDocPosition(t *testing.T) {
	for _, input := range []string{`{}`, `{"restoreDocPosition":null}`, `{"restoreDocPosition":true}`, `{"restoreDocPosition":false}`} {
		var fileTree FileTree
		if err := json.Unmarshal([]byte(input), &fileTree); err != nil {
			t.Fatal(err)
		}
		got := NormalizeFileTree(&fileTree)
		want := !strings.Contains(input, "false")
		if got.RestoreDocPosition == nil || *got.RestoreDocPosition != want {
			t.Fatalf("%s: unexpected document position preference: %+v", input, got)
		}
		if *NormalizeFileTree(got).RestoreDocPosition != want {
			t.Fatal("normalization changed the saved preference")
		}
	}
	if !*NewFileTree().RestoreDocPosition || !*NormalizeFileTree(nil).RestoreDocPosition {
		t.Fatal("new and missing settings must enable document position restoration")
	}
}

func TestNormalizeSettingsFlashcard(t *testing.T) {
	for _, entry := range []struct{ input, want int }{{-1, 0}, {0, 0}, {1, 1}, {2, 2}, {3, 0}} {
		flashcard := NewFlashcard()
		flashcard.RatingButtonSize = entry.input
		flashcard, warning := NormalizeFlashcard(flashcard)
		if flashcard.RatingButtonSize != entry.want || warning != "" {
			t.Fatalf("unexpected rating button size for %d: %+v, %s", entry.input, flashcard, warning)
		}
	}
	for _, entry := range []struct{ input, want int }{{-1, 0}, {0, 0}, {1, 1}, {2, 2}, {3, 3}, {4, 0}} {
		flashcard := NewFlashcard()
		flashcard.OpenMode = entry.input
		flashcard, warning := NormalizeFlashcard(flashcard)
		if flashcard.OpenMode != entry.want || warning != "" {
			t.Fatalf("unexpected flashcard open mode for %d: %+v, %s", entry.input, flashcard, warning)
		}
	}
	for _, weight := range []string{"bad", "NaN", "+Inf"} {
		weights := strings.Split(DefaultFSRSWeights(), ",")
		weights[0] = weight
		flashcard, warning := NormalizeFlashcard(&Flashcard{Weights: strings.Join(weights, ","), RequestRetention: 2, MaximumInterval: -1})
		if warning == "" || flashcard.Weights != DefaultFSRSWeights() || flashcard.RequestRetention != NewFlashcard().RequestRetention ||
			flashcard.MaximumInterval != NewFlashcard().MaximumInterval || flashcard.NewCardLimit != 0 || flashcard.ReviewCardLimit != 0 {
			t.Fatalf("unexpected flashcard normalization: %+v, %s", flashcard, warning)
		}
		if _, warning = NormalizeFlashcard(flashcard); warning != "" {
			t.Fatal("normalized weights remain invalid")
		}
	}
	flashcard, warning := NormalizeFlashcard(NewFlashcard())
	if warning != "" || flashcard.Weights != DefaultFSRSWeights() {
		t.Fatal("valid weights changed")
	}
}

func TestNormalizeSettingsFixedPinnedDocs(t *testing.T) {
	for _, tree := range []*FileTree{NewFileTree(), NormalizeFileTree(nil), NormalizeFileTree(&FileTree{})} {
		if !*tree.FixedPinnedDocs || !*tree.MobileFixedPinnedDocs {
			t.Fatal("pinned documents should be fixed by default on both platforms")
		}
	}
	tree := NormalizeFileTree(&FileTree{FixedPinnedDocs: new(false), MobileFixedPinnedDocs: new(false)})
	if *tree.FixedPinnedDocs || *tree.MobileFixedPinnedDocs {
		t.Fatal("explicit preferences should survive normalization")
	}
}
