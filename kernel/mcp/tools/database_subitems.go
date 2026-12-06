// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package tools

import (
	"bytes"
	"encoding/json"
	"errors"

	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/model"
)

var databaseNestedProperty = Property{
	Type: "object", Description: "Opt in to hierarchical rows for a nested table/list. Use {} for roots only. Expanded IDs and child paging use database item IDs.",
	Properties: map[string]Property{
		"expandedIDs":      {Type: "array", Items: &Property{Type: "string"}},
		"groupExpandedIDs": {Type: "object", Description: "Group ID to array of expanded item IDs"},
		"childPaging":      {Type: "object", Description: "Item ID to {page, pageSize}"},
	},
}

func parseDatabaseNestedRequest(raw any) (*av.NestedRequest, error) {
	data, err := json.Marshal(raw)
	if err != nil {
		return nil, err
	}
	var request *av.NestedRequest
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if err = decoder.Decode(&request); err != nil {
		return nil, err
	}
	if request == nil {
		return nil, errors.New("nested must be an object")
	}
	return request, nil
}

func databaseSubItemsAction(action string, args map[string]any) (CallToolResult, error) {
	id, _ := args["id"].(string)
	viewID, _ := args["viewID"].(string)
	if id == "" {
		return blockToolError("id is required")
	}
	operation := &model.Operation{AvID: id, ViewID: viewID}
	switch action {
	case "sub_items_set":
		enabled, ok := args["subItemsEnabled"].(bool)
		if !ok {
			return blockToolError("subItemsEnabled is required")
		}
		operation.Action = "setAttrViewSubItems"
		operation.Data = map[string]any{"enabled": enabled}
	case "sub_items_display_set":
		display, _ := args["subItemsDisplay"].(string)
		if viewID == "" || (display != "flat" && display != "nested") {
			return blockToolError("viewID and subItemsDisplay (flat or nested) are required")
		}
		operation.Action = "setAttrViewSubItemsDisplay"
		operation.Data = display
	case "items_reparent":
		itemIDs := databaseStringArray(args["itemIDs"])
		parentItemID, ok := args["parentItemID"].(string)
		if !ok || len(itemIDs) == 0 {
			return blockToolError("itemIDs and parentItemID are required; pass an empty parentItemID for the root")
		}
		operation.Action = "reparentAttrViewItems"
		operation.SrcIDs = itemIDs
		operation.ParentID = parentItemID
	}
	if err := model.PerformAttributeViewOperations([]*model.Operation{operation}); err != nil {
		return blockToolError(action + " failed: " + err.Error())
	}
	model.ReloadAttrView(id)
	return databaseSuccess(action, map[string]any{"id": id})
}
