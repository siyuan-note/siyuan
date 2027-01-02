// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5

package model

import (
	"slices"
	"testing"
)

func TestBookmarkLabelsIncludePendingChanges(t *testing.T) {
	fixture := setupStructureTransactionTest(t)
	setupFoldTransactionDatabase(t, fixture)
	for _, test := range []struct {
		label    string
		expected []string
	}{{"fresh", []string{"fresh"}}, {"renamed", []string{"renamed"}}, {"", []string{}}} {
		if err := SetBlockAttrs(fixture.sourceID, map[string]string{"bookmark": test.label}); err != nil {
			t.Fatal(err)
		}
		if actual := BookmarkLabels(); !slices.Equal(actual, test.expected) {
			t.Fatalf("labels after setting %q: %q, want %q", test.label, actual, test.expected)
		}
	}
}
