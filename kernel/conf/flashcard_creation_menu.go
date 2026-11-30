// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package conf

import (
	"slices"
	"strings"
)

// 将块闪卡移入制卡菜单，沿用旧入口的显隐及同级菜单顺序。
func migrateFlashcardCreationMenu(profile *EntryVisibilityProfile) {
	for _, parent := range []string{"gutter.single", "gutter.multi", "docTree.document.riffCard", "docTree.multi.riffCard", "document.title.riffCard"} {
		legacy := parent + ".quickMakeCard"
		target := parent + ".addToDeck"
		blockCard := target + ".quickMakeCard"
		defaultVisible := profile.Defaults != EntryVisibilityProfileSimple || strings.HasPrefix(parent, "docTree.")
		blockVisible, configured := profile.Entries[legacy]
		if configured {
			if _, exists := profile.Entries[blockCard]; !exists {
				profile.Entries[blockCard] = blockVisible
			}
			delete(profile.Entries, legacy)
		} else {
			blockVisible = defaultVisible
		}
		creationVisible, configured := profile.Entries[target]
		if !configured {
			creationVisible = defaultVisible
		}
		if !creationVisible && blockVisible {
			profile.Entries[target] = true
			profile.Entries[target+".basic"] = false
			profile.Entries[target+".advanced"] = false
		}
		order := profile.Orders[parent]
		if !slices.Contains(order, "quickMakeCard") {
			continue
		}
		creationListed := slices.Contains(order, "addToDeck")
		reordered := make([]string, 0, len(order))
		for _, key := range order {
			if key != "quickMakeCard" {
				reordered = append(reordered, key)
			} else if !creationListed {
				reordered = append(reordered, "addToDeck")
				creationListed = true
			}
		}
		profile.Orders[parent] = reordered
	}
}
