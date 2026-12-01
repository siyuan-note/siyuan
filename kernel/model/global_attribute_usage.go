// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func GetGlobalAttributeUsage(boxID, id string) (usage apicontract.GlobalAttributeUsage, err error) {
	catalog, err := av.ReadGlobalAttributeCatalog(boxID)
	if err != nil {
		return
	}
	field := av.GlobalAttributeFieldByID(&catalog, id)
	affected := map[string]bool{}
	valueName, pinName := "", ""
	if field != nil {
		valueName, pinName = av.GlobalAttributeName(field), av.GlobalAttributePrefix+"pin-"+id
		for _, typ := range catalog.Types {
			if slices.Contains(typ.Fields, id) {
				affected[typ.ID] = true
			}
		}
		entries, readErr := os.ReadDir(filepath.Join(util.DataDir, boxID, "storage", "av"))
		if readErr != nil && !os.IsNotExist(readErr) {
			return usage, readErr
		}
		for _, entry := range entries {
			avID, ok := strings.CutSuffix(entry.Name(), ".json")
			if entry.IsDir() || !ok || !ast.IsNodeIDPattern(avID) {
				continue
			}
			view, parseErr := av.ParseAttributeViewWithStorageContext(avID, boxID)
			if parseErr != nil {
				return usage, parseErr
			}
			if slices.ContainsFunc(view.KeyValues, func(kv *av.KeyValues) bool { return kv != nil && kv.Key != nil && kv.Key.GlobalID == id }) {
				usage.Databases++
			}
		}
	} else {
		if !slices.ContainsFunc(catalog.Types, func(t apicontract.GlobalAttributeType) bool { return t.ID == id }) {
			return usage, errors.New("unknown global attribute definition")
		}
		affected[id] = true
	}
	for {
		count := len(affected)
		for _, typ := range catalog.Types {
			if slices.ContainsFunc(typ.Parents, func(parent string) bool { return affected[parent] }) {
				affected[typ.ID] = true
			}
		}
		if count == len(affected) {
			break
		}
	}
	typeIDs := []string{}
	for _, typ := range catalog.Types {
		if affected[typ.ID] {
			typeIDs = append(typeIDs, typ.ID)
		}
	}
	usage.Types = len(typeIDs)
	if field == nil {
		usage.Types--
	}
	types, err := json.Marshal(typeIDs)
	if err != nil {
		return usage, err
	}
	usage.Blocks, err = sql.CountGlobalAttributeBlocks(boxID, valueName, pinName, av.GlobalAttributeTypes, string(types))
	return
}
