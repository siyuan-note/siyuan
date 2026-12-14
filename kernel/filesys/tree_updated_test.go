// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package filesys

import (
	"strings"
	"testing"
)

func TestParseDocumentUpdatedStopsBeforeChildren(t *testing.T) {
	// Children 故意截断，Properties 位于其前，证明解析在正文前停止。
	data := `{"ID":"20231116221400-93ebpks","Spec":"2","Type":"NodeDocument",` +
		`"Properties":{"id":"20231116221400-93ebpks","updated":"20231116221400"},"Children":[{"broken":`

	updated, err := parseDocumentUpdated(strings.NewReader(data))
	if err != nil {
		t.Fatalf("unexpected error: %s", err)
	}
	if "20231116221400" != updated {
		t.Fatalf("unexpected updated: %q", updated)
	}
}

func TestParseDocumentUpdatedBOM(t *testing.T) {
	data := "\xef\xbb\xbf" + `{"ID":"20231116221400-93ebpks","Spec":"2","Properties":{"updated":"20231116221400"},"Children":[]}`

	updated, err := parseDocumentUpdated(strings.NewReader(data))
	if err != nil {
		t.Fatalf("unexpected error: %s", err)
	}
	if "20231116221400" != updated {
		t.Fatalf("unexpected updated: %q", updated)
	}
}

func TestParseDocumentUpdatedWithoutProperties(t *testing.T) {
	updated, err := parseDocumentUpdated(strings.NewReader(`{"ID":"20231116221400-93ebpks","Children":[]}`))
	if err != nil {
		t.Fatalf("unexpected error: %s", err)
	}
	if "" != updated {
		t.Fatalf("unexpected updated: %q", updated)
	}
}
