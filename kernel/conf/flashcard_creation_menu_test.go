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
			!slices.Equal(profile.Orders["gutter.single"], expectedOrder) || !slices.Equal(profile.Orders["gutter.multi"], expectedOrder) {
			t.Fatalf("unexpected menu profile: %+v", profile)
		}
	}
}
