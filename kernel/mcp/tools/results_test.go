// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package tools

import (
	"archive/zip"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/siyuan-note/siyuan/kernel/model"
)

func TestNativeToolDryRunScope(t *testing.T) {
	for _, tc := range []struct {
		name, action string
		allowed      bool
	}{
		{"block", "delete", true}, {"document", "move", true}, {"import", "sy", true}, {"asset", "clean", true}, {"database", "clean", true}, {"file", "edit", true},
		{"document", "create", false}, {"block", "insert", false}, {"asset", "upload", false}, {"database", "item_remove", false}, {"notebook", "remove", false},
	} {
		_, validator := LookupToolWithValidator(tc.name)
		err := validator.ValidateInput(map[string]any{"action": tc.action, "dryRun": true})
		if (err == nil) != tc.allowed {
			t.Errorf("%s.%s: %v", tc.name, tc.action, err)
		}
	}
	for _, path := range []string{"", " "} {
		result, err := assetHandler(map[string]any{"action": "clean", "path": path, "dryRun": true})
		if err != nil || !result.IsError {
			t.Fatalf("unsafe cleanup preview: %+v %v", result, err)
		}
	}
}

func TestImportBackupPreview(t *testing.T) {
	source := filepath.Join(t.TempDir(), "backup.zip")
	f, err := os.Create(source)
	if err != nil {
		t.Fatal(err)
	}
	archive := zip.NewWriter(f)
	if _, err = archive.Create("note.md"); err != nil {
		t.Fatal(err)
	}
	if err = archive.Close(); err != nil {
		t.Fatal(err)
	}
	if err = f.Close(); err != nil {
		t.Fatal(err)
	}
	result, err := importHandler(map[string]any{"action": "data", "path": source, "dryRun": true})
	if err != nil || result.IsError {
		t.Fatal(result, err)
	}
	data := result.StructuredContent.(map[string]any)
	if data["archiveEntries"] != 1 || data["dryRun"] != true || data["overwriteMatchingFiles"] != true {
		t.Fatal(data)
	}
	if _, err = importTargetPath("", map[string]any{"targetPath": "/", "parentID": ""}); err == nil {
		t.Fatal("conflicting selectors were accepted")
	}
}

func TestSearchStructuredPagesAndLists(t *testing.T) {
	for _, value := range []any{[]any{"a,b", " c "}, []string{"a,b", " c "}} {
		if got := parseStringSlice(value); !reflect.DeepEqual(got, []string{"a,b", "c"}) {
			t.Fatal(got)
		}
	}
	if got := parseStringSlice("a, b"); !reflect.DeepEqual(got, []string{"a", "b"}) {
		t.Fatal(got)
	}
	for _, name := range []string{"asset", "search"} {
		action, key := "upload", "files"
		if name == "search" {
			action, key = "fulltext", "notebook"
		}
		_, validator := LookupToolWithValidator(name)
		if validator.ValidateInput(map[string]any{"action": action, key: []any{"a", 1}}) == nil {
			t.Fatalf("invalid %s list accepted", name)
		}
	}
	grouped, err := searchBlocksResult([]*model.Block{{ID: "root", Children: []*model.Block{{ID: "child", Markdown: "matched"}}}}, 1, 1, 1, 1, 32, true, false)
	if err != nil {
		t.Fatal(err)
	}
	root := grouped.StructuredContent.(map[string]any)["blocks"].([]map[string]any)[0]
	if child := root["children"].([]map[string]any)[0]; child["id"] != "child" || child["content"] != "matched" {
		t.Fatal(child)
	}

	for _, semantic := range []bool{true, false} {
		for _, total := range []int{0, 2} {
			var blocks []*model.Block
			if total != 0 {
				blocks = []*model.Block{{ID: "match", Content: strings.Repeat("x", 300)}}
			}
			result, err := searchBlocksResult(blocks, total, total, total, 1, 1, false, semantic)
			if err != nil || result.IsError || result.Content[0].Text == "" {
				t.Fatal(result, err)
			}
			data := result.StructuredContent.(map[string]any)
			items := data["blocks"].([]map[string]any)
			if data["hasMore"] != (total > 1) || data["total"] != total || len(items) != len(blocks) || total != 0 && (items[0]["id"] != "match" || items[0]["content"] != truncateText(blocks[0].Content, 200)) {
				t.Fatal(data)
			}
		}
	}
}
