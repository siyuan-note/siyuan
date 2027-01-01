// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package tools

import (
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/treenode"
)

type databaseBinding struct {
	InputID string `json:"inputID"`
	Status  string `json:"status"`
	ItemID  string `json:"itemID,omitempty"`
	BlockID string `json:"blockID,omitempty"`
}

func databaseReadItems(action string, args map[string]any) (CallToolResult, error) {
	_, byBlock := args["blockIDs"]
	_, byItem := args["itemIDs"]
	if action == "rows" && (!byItem || byBlock) {
		return blockToolError("rows requires itemIDs and does not accept blockIDs")
	}
	if byBlock == byItem {
		return blockToolError("supply exactly one of blockIDs and itemIDs")
	}
	key := "itemIDs"
	if byBlock {
		key = "blockIDs"
	}
	ids, err := readBatchIDs(args, key)
	if err != nil {
		return blockToolError(err.Error())
	}
	id, _ := args["id"].(string)
	boxID, release, err := beginBlockToolScope(args, false)
	if err != nil {
		return blockToolError(err.Error())
	}
	defer release()
	db, err := av.ParseAttributeViewWithStorageContext(id, boxID)
	if err != nil {
		return blockToolError("database unavailable")
	}
	bindings := resolveDatabaseBindings(db, ids, byBlock)
	if action == "rows" {
		return databaseRows(args, db, bindings)
	}
	return databaseSuccess("bindings", map[string]any{"id": id, "bindings": bindings})
}

// 只查主键。行 ID 是 Value.BlockID，绑定块 ID 是 Value.Block.ID，不能用行 ID 代替不可访问的绑定块。
func resolveDatabaseBindings(db *av.AttributeView, ids []string, byBlock bool) []databaseBinding {
	matches := make(map[string]*av.Value, len(ids))
	for _, id := range ids {
		matches[id] = nil
	}
	if primary := db.GetBlockKeyValues(); primary != nil {
		for _, value := range primary.Values {
			if !value.HasItemIdentity() || value.BlockID == "" {
				continue
			}
			key := value.BlockID
			if byBlock {
				if value.IsDetached {
					continue
				}
				key = value.Block.ID
			}
			if _, requested := matches[key]; requested {
				matches[key] = value
			}
		}
	}
	blockIDs := make([]string, 0, len(matches))
	for _, value := range matches {
		if value != nil && !value.IsDetached {
			blockIDs = append(blockIDs, value.Block.ID)
		}
	}
	boxID, _ := db.StorageContext()
	blocks := treenode.GetBlockTreesInBox(blockIDs, boxID)
	result := make([]databaseBinding, len(ids))
	for i, id := range ids {
		result[i] = databaseBinding{InputID: id, Status: "unresolved"}
		value := matches[id]
		if value == nil {
			continue
		}
		if value.IsDetached {
			result[i].Status, result[i].ItemID = "detached", value.BlockID
		} else if blocks[value.Block.ID] != nil {
			result[i].Status, result[i].ItemID, result[i].BlockID = "bound", value.BlockID, value.Block.ID
		}
	}
	return result
}
