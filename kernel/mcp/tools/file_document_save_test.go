// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package tools

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestFileOperationsWaitForDocumentSave(t *testing.T) {
	const notebook = "data/20261201000000-aaaaaaa"
	const document = notebook + "/20261201000001-bbbbbbb.sy"
	const oldContent = `{"Type":"NodeDocument","Properties":{"title":"old title"}}`
	const newContent = `{"Type":"NodeDocument","Properties":{"title":"committed title"}}`

	for _, tc := range []struct {
		name       string
		args       map[string]any
		copiedFile string
	}{
		{"read", map[string]any{"action": "read", "path": document}, ""},
		{"read with metadata", map[string]any{"action": "read", "path": document, "withMetadata": true}, ""},
		{"grep notebook", map[string]any{"action": "grep", "path": notebook, "pattern": "committed title"}, ""},
		{"copy notebook", map[string]any{"action": "copy", "src": notebook, "dst": "temp/copy"}, "temp/copy/20261201000001-bbbbbbb.sy"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			workspace := setupProbeWorkspace(t)
			filename := filepath.Join(workspace, document)
			writeProbeFile(t, filename, oldContent)

			var result CallToolResult
			var readErr error
			done := make(chan struct{})
			err := util.WriteFileWithPreflight(filename, []byte(newContent), false, func([]byte) error {
				started := make(chan struct{})
				go func() {
					close(started)
					result, readErr = fileHandler(tc.args)
					close(done)
				}()
				<-started
				select {
				case <-done:
					t.Error("file operation completed while the document writer held the lock")
				case <-time.After(400 * time.Millisecond):
				}
				return nil
			})
			if err != nil {
				t.Fatal(err)
			}
			select {
			case <-done:
			case <-time.After(5 * time.Second):
				t.Fatal("file operation did not finish after the save")
			}
			if readErr != nil || result.IsError {
				t.Fatalf("file operation failed: %v, %s", readErr, probeText(result))
			}
			if tc.copiedFile != "" {
				data, err := os.ReadFile(filepath.Join(workspace, tc.copiedFile))
				if err != nil || string(data) != newContent {
					t.Fatalf("copied document = %q, error = %v", data, err)
				}
			} else if !strings.Contains(probeText(result), "committed title") {
				t.Fatalf("file operation did not read committed content: %s", probeText(result))
			}
		})
	}
}
