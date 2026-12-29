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
		expectedEntries := map[string]bool{"gutter.single.riffCard.quickMakeCard": true,
			"gutter.single.riffCard.basic": false, "gutter.single.riffCard.advanced": false, "gutter.multi.riffCard.quickMakeCard": false}
		expectedOrder := []string{"plugin:before", "riffCard"}
		if config.Version != EntryVisibilityVersion || !maps.Equal(profile.Entries, expectedEntries) ||
			!slices.Equal(profile.Orders["gutter.single"], expectedOrder) || !slices.Equal(profile.Orders["gutter.multi"], expectedOrder) ||
			!slices.Equal(profile.Orders["gutter.single.riffCard"], []string{"removeCard"}) ||
			!slices.Equal(profile.Orders["gutter.multi.riffCard"], []string{"removeCard"}) {
			t.Fatalf("unexpected menu profile: %+v", profile)
		}
	}
}

func TestFlashcardManagementMenuMigration(t *testing.T) {
	const target = "gutter.single.riffCard"
	profile := &EntryVisibilityProfile{ID: "custom", Name: "Custom", Defaults: "simple",
		Entries: map[string]bool{"gutter.single.removeCard": false, "gutter.single.flashcardReviewSubtree": true},
		Orders:  map[string][]string{"gutter.single": {"removeCard", "plugin:missing", "flashcardReviewSubtree", "addToDeck", "flashcardManageSubtree"}}}
	config := &EntryVisibility{Version: 8, Active: profile.ID, Profiles: []*EntryVisibilityProfile{profile}}
	for i := 0; i < 2; i++ {
		config = NormalizeEntryVisibility(config, EntryVisibilityProfileFull)
		profile = config.Profiles[0]
		if !maps.Equal(profile.Entries, map[string]bool{target: true, target + ".removeCard": false, target + ".flashcardReviewSubtree": true}) ||
			!slices.Equal(profile.Orders["gutter.single"], []string{"riffCard", "plugin:missing"}) ||
			!slices.Equal(profile.Orders[target], []string{"removeCard", "flashcardReviewSubtree", "flashcardManageSubtree"}) {
			t.Fatalf("unexpected menu profile: %+v", profile)
		}
	}
}

func TestBlockFlashcardMenuMigration(t *testing.T) {
	profile := &EntryVisibilityProfile{ID: "custom", Name: "Custom", Defaults: "full",
		Entries: map[string]bool{"gutter.single.flashcardManagement": false, "gutter.single.flashcardManagement.removeCard": true, "gutter.multi.addToDeck": false, "gutter.multi.removeCard": false, "document.title.riffCard.addToDeck": false},
		Orders: map[string][]string{"gutter.single": {"addToDeck", "plugin:missing", "flashcardManagement"}, "gutter.single.addToDeck": {"advanced", "quickMakeCard"},
			"gutter.single.flashcardManagement": {"removeCard", "flashcardReviewSubtree"}, "gutter.multi": {"removeCard", "plugin:missing", "addToDeck", "flashcardManageSelectedBlocks"}}}
	config := &EntryVisibility{Version: 9, Active: profile.ID, Profiles: []*EntryVisibilityProfile{profile}}
	for i := 0; i < 2; i++ {
		config = NormalizeEntryVisibility(config, EntryVisibilityProfileFull)
		profile = config.Profiles[0]
		expected := map[string]bool{"gutter.single.riffCard.flashcardReviewSubtree": false, "gutter.single.riffCard.flashcardManageSubtree": false,
			"gutter.single.riffCard.removeCard": false, "gutter.multi.riffCard.quickMakeCard": false, "gutter.multi.riffCard.basic": false,
			"gutter.multi.riffCard.advanced": false, "gutter.multi.riffCard.removeCard": false, "document.title.riffCard.addToDeck": false}
		if !maps.Equal(profile.Entries, expected) || len(profile.Orders) != 4 ||
			!slices.Equal(profile.Orders["gutter.single"], []string{"riffCard", "plugin:missing"}) ||
			!slices.Equal(profile.Orders["gutter.multi"], []string{"riffCard", "plugin:missing"}) ||
			!slices.Equal(profile.Orders["gutter.single.riffCard"], []string{"advanced", "quickMakeCard", "removeCard", "flashcardReviewSubtree"}) ||
			!slices.Equal(profile.Orders["gutter.multi.riffCard"], []string{"removeCard", "flashcardManageSelectedBlocks"}) {
			t.Fatalf("unexpected consolidated menu: %+v", profile)
		}
	}
}
