// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"reflect"
	"testing"
)

func TestRemapImportedFlashcardBlocksUsesOnlyImportedBlocks(t *testing.T) {
	got := remapImportedFlashcardBlocks([]string{"old-a", "unrelated-block", "old-b", "old-a", "duplicate-old"},
		map[string]string{"old-a": "new-a", "old-b": "new-b", "duplicate-old": "new-a"})
	if want := []string{"new-a", "new-b"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("imported flashcard block IDs = %v, want %v", got, want)
	}
}
