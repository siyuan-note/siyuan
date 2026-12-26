// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package conf

import (
	"maps"
	"slices"
	"testing"
)

func TestFlashcardCreationMenuMigration(t *testing.T) {
	profile := &EntryVisibilityProfile{
		ID: "custom", Name: "Custom", Defaults: "full",
		Entries: map[string]bool{"gutter.single.quickMakeCard": true, "gutter.single.addToDeck": false, "gutter.multi.quickMakeCard": false},
		Orders: map[string][]string{
			"gutter.single": {"plugin:before", "quickMakeCard", "addToDeck", "removeCard"},
			"gutter.multi":  {"plugin:before", "quickMakeCard", "removeCard"},
		},
	}
	config := &EntryVisibility{Version: 7, Active: profile.ID, Profiles: []*EntryVisibilityProfile{profile}}
	for i := 0; i < 2; i++ {
		config = NormalizeEntryVisibility(config, EntryVisibilityProfileFull)
		profile = config.Profiles[0]
		expectedEntries := map[string]bool{"gutter.single.addToDeck": true, "gutter.single.addToDeck.quickMakeCard": true,
			"gutter.single.addToDeck.basic": false, "gutter.single.addToDeck.advanced": false, "gutter.multi.addToDeck.quickMakeCard": false}
		expectedOrder := []string{"plugin:before", "addToDeck", "removeCard"}
		if config.Version != EntryVisibilityVersion || !maps.Equal(profile.Entries, expectedEntries) ||
			!slices.Equal(profile.Orders["gutter.single"], []string{"plugin:before", "addToDeck", "flashcardManagement"}) ||
			!slices.Equal(profile.Orders["gutter.single.flashcardManagement"], []string{"removeCard"}) || !slices.Equal(profile.Orders["gutter.multi"], expectedOrder) {
			t.Fatalf("unexpected menu profile: %+v", profile)
		}
	}
}

func TestFlashcardManagementMenuMigration(t *testing.T) {
	const target = "gutter.single.flashcardManagement"
	profile := &EntryVisibilityProfile{ID: "custom", Name: "Custom", Defaults: "simple",
		Entries: map[string]bool{"gutter.single.removeCard": false, "gutter.single.flashcardReviewSubtree": true},
		Orders:  map[string][]string{"gutter.single": {"removeCard", "plugin:missing", "flashcardReviewSubtree", "addToDeck", "flashcardManageSubtree"}}}
	config := &EntryVisibility{Version: 8, Active: profile.ID, Profiles: []*EntryVisibilityProfile{profile}}
	for i := 0; i < 2; i++ {
		config = NormalizeEntryVisibility(config, EntryVisibilityProfileFull)
		profile = config.Profiles[0]
		if !maps.Equal(profile.Entries, map[string]bool{target: true, target + ".removeCard": false, target + ".flashcardReviewSubtree": true}) ||
			!slices.Equal(profile.Orders["gutter.single"], []string{"flashcardManagement", "plugin:missing", "addToDeck"}) ||
			!slices.Equal(profile.Orders[target], []string{"removeCard", "flashcardReviewSubtree", "flashcardManageSubtree"}) {
			t.Fatalf("unexpected menu profile: %+v", profile)
		}
	}
}
