// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package conf

import (
	"slices"
	"strings"
)

// 将两个文档管理入口合并，优先保留已显示入口的位置。
func migrateFlashcardDocumentManagementMenu(profile *EntryVisibilityProfile) {
	for _, parent := range []string{"docTree.document.riffCard", "document.title.riffCard"} {
		const legacyKey = "flashcardManageDocumentTree"
		legacy := parent + "." + legacyKey
		target := parent + ".manage"
		legacyVisible, legacyConfigured := profile.Entries[legacy]
		manageVisible, manageConfigured := profile.Entries[target]
		legacyFirst := legacyConfigured && legacyVisible && manageConfigured && !manageVisible
		if legacyConfigured {
			if legacyFirst {
				profile.Entries[target] = true
			}
			delete(profile.Entries, legacy)
		}
		if order := profile.Orders[parent]; slices.Contains(order, legacyKey) {
			useLegacyPosition := legacyFirst || !slices.Contains(order, "manage")
			migrated := make([]string, 0, len(order))
			for _, key := range order {
				if key == legacyKey {
					if useLegacyPosition {
						migrated = append(migrated, "manage")
					}
				} else if key != "manage" || !useLegacyPosition {
					migrated = append(migrated, key)
				}
			}
			profile.Orders[parent] = migrated
		}
	}
}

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

// 将三个块标操作移入同一子菜单，保留首个操作的位置和子项的相对顺序。
func migrateFlashcardManagementMenu(profile *EntryVisibilityProfile) {
	const parent = "gutter.single"
	const menu = "flashcardManagement"
	const target = parent + "." + menu
	actions := []string{"flashcardReviewSubtree", "flashcardManageSubtree", "removeCard"}
	for _, key := range actions {
		legacy := parent + "." + key
		if visible, ok := profile.Entries[legacy]; ok {
			profile.Entries[target+"."+key] = visible
			delete(profile.Entries, legacy)
			if visible && profile.Defaults == EntryVisibilityProfileSimple {
				profile.Entries[target] = true
			}
		}
	}
	var children, order []string
	for _, key := range profile.Orders[parent] {
		if !slices.Contains(actions, key) {
			order = append(order, key)
			continue
		}
		if len(children) == 0 {
			order = append(order, menu)
		}
		children = append(children, key)
	}
	if len(children) > 0 {
		profile.Orders[parent] = order
		profile.Orders[target] = children
	}
}
