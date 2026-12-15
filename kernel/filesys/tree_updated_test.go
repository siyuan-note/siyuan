// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package filesys

import (
	"strings"
	"testing"
)

func TestParseDocRootPropertiesStopsBeforeChildren(t *testing.T) {
	// Children 故意截断，Properties 位于其前，证明解析在正文前停止。
	data := `{"ID":"20231116221400-93ebpks","Spec":"2","Type":"NodeDocument",` +
		`"Properties":{"id":"20231116221400-93ebpks","updated":"20231116221400","title":"a &amp; b"},"Children":[{"broken":`

	properties, err := parseDocRootProperties(strings.NewReader(data))
	if err != nil {
		t.Fatalf("unexpected error: %s", err)
	}
	if "20231116221400" != properties["updated"] {
		t.Fatalf("unexpected updated: %q", properties["updated"])
	}
	// 属性值保持 JSON 中的转义形式，与落盘源一致，便于和索引中的 IAL 直接比较。
	if "a &amp; b" != properties["title"] {
		t.Fatalf("unexpected title: %q", properties["title"])
	}
}

func TestParseDocRootPropertiesBOM(t *testing.T) {
	data := "\xef\xbb\xbf" + `{"ID":"20231116221400-93ebpks","Spec":"2","Properties":{"updated":"20231116221400"},"Children":[]}`

	properties, err := parseDocRootProperties(strings.NewReader(data))
	if err != nil {
		t.Fatalf("unexpected error: %s", err)
	}
	if "20231116221400" != properties["updated"] {
		t.Fatalf("unexpected updated: %q", properties["updated"])
	}
}

func TestParseDocRootPropertiesWithoutProperties(t *testing.T) {
	properties, err := parseDocRootProperties(strings.NewReader(`{"ID":"20231116221400-93ebpks","Children":[]}`))
	if err != nil {
		t.Fatalf("unexpected error: %s", err)
	}
	if 0 != len(properties) {
		t.Fatalf("unexpected properties: %#v", properties)
	}
}
