// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/av"
)

const portableGlobalAttributes = "global-attributes.json"

// 归档只包含导出的块和数据库实际使用的定义，递归补齐父类型和汇总关系。
func exportGlobalAttributeCatalog(boxID, dir string, trees map[string]*parse.Tree) error {
	if !IsEncryptedBox(boxID) {
		boxID = ""
	}
	catalog, err := av.ReadGlobalAttributeCatalog(boxID)
	if err != nil || len(catalog.Fields)+len(catalog.Types) == 0 {
		return err
	}
	fields, types := map[string]bool{}, map[string]bool{}
	names := map[string]string{}
	for _, field := range catalog.Fields {
		names[av.GlobalAttributeName(&field)] = field.ID
		names[av.GlobalAttributePrefix+"pin-"+field.ID] = field.ID
	}
	for _, tree := range trees {
		ast.Walk(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
			if !entering {
				return ast.WalkContinue
			}
			for _, pair := range n.KramdownIAL {
				if len(pair) != 2 {
					continue
				}
				if id := names[pair[0]]; id != "" {
					fields[id] = true
				}
				if pair[0] == av.GlobalAttributeTypes {
					for id := range strings.SplitSeq(n.IALAttr(pair[0]), ",") {
						types[id] = true
					}
				}
			}
			return ast.WalkContinue
		})
	}
	viewDir := filepath.Join(dir, "storage", "av")
	entries, err := os.ReadDir(viewDir)
	if err != nil && !os.IsNotExist(err) {
		return err
	}
	for _, e := range entries {
		id, ok := strings.CutSuffix(e.Name(), ".json")
		if !ok || !ast.IsNodeIDPattern(id) {
			continue
		}
		data, err := os.ReadFile(filepath.Join(viewDir, e.Name()))
		if err != nil {
			return err
		}
		view, err := av.ParseAttributeViewData(id, data)
		if err != nil {
			return err
		}
		for _, kv := range view.KeyValues {
			if kv.Key.GlobalID != "" {
				fields[kv.Key.GlobalID] = true
			}
		}
	}
	for {
		before := len(types)
		for _, t := range catalog.Types {
			if types[t.ID] {
				for _, parent := range t.Parents {
					types[parent] = true
				}
				for _, field := range t.Fields {
					fields[field] = true
				}
			}
		}
		if len(types) == before {
			break
		}
	}
	for _, f := range catalog.Fields {
		if fields[f.ID] && f.RelationFieldID != "" {
			fields[f.RelationFieldID] = true
		}
	}
	catalog.Fields = slices.DeleteFunc(catalog.Fields, func(f apicontract.GlobalAttributeField) bool { return !fields[f.ID] })
	catalog.Types = slices.DeleteFunc(catalog.Types, func(t apicontract.GlobalAttributeType) bool { return !types[t.ID] })
	catalog.Revision = ""
	if len(catalog.Fields)+len(catalog.Types) == 0 {
		return nil
	}
	if err := av.ValidateGlobalAttributeCatalog(&catalog); err != nil {
		return err
	}
	data, err := json.Marshal(catalog)
	if err != nil {
		return err
	}
	if err = os.MkdirAll(filepath.Join(dir, "storage"), 0755); err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(dir, "storage", portableGlobalAttributes), data, 0600)
}

func readImportedGlobalAttributes(storage string) (*apicontract.GlobalAttributeCatalog, error) {
	data, err := os.ReadFile(filepath.Join(storage, portableGlobalAttributes))
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var catalog apicontract.GlobalAttributeCatalog
	if err = json.Unmarshal(data, &catalog); err != nil {
		return nil, err
	}
	return &catalog, av.ValidateGlobalAttributeCatalog(&catalog)
}

func importGlobalAttributeCatalog(portable *apicontract.GlobalAttributeCatalog, boxID string, databaseIDs map[string]string, identities map[string]map[string]string, trees map[string]*parse.Tree) error {
	if portable == nil {
		return nil
	}
	if !IsEncryptedBox(boxID) {
		boxID = ""
	}
	local, err := av.ReadGlobalAttributeCatalog(boxID)
	if err != nil {
		return err
	}
	relationSources := map[string]string{}
	for _, f := range portable.Fields {
		if f.Type == string(av.KeyTypeRelation) {
			relationSources[f.ID] = f.TargetAVID
		}
	}
	for _, f := range portable.Fields {
		if mapped := databaseIDs[f.TargetAVID]; mapped != "" {
			f.TargetAVID = mapped
		}
		if mapped := identities[relationSources[f.RelationFieldID]][f.TargetKeyID]; mapped != "" {
			f.TargetKeyID = mapped
		}
		if existing := av.GlobalAttributeFieldByID(&local, f.ID); existing != nil {
			if existing.Type != f.Type || existing.Attribute != f.Attribute || existing.TargetAVID != f.TargetAVID {
				return fmt.Errorf("conflicting imported global attribute: %s", f.Name)
			}
			for _, opt := range f.Options {
				if !slices.ContainsFunc(existing.Options, func(o apicontract.GlobalAttributeOption) bool { return o.ID == opt.ID }) {
					existing.Options = append(existing.Options, opt)
				}
			}
			continue
		}
		local.Fields = append(local.Fields, f)
	}
	for _, t := range portable.Types {
		if !slices.ContainsFunc(local.Types, func(existing apicontract.GlobalAttributeType) bool { return existing.ID == t.ID }) {
			local.Types = append(local.Types, t)
		}
	}
	for _, tree := range trees {
		var valueErr error
		ast.Walk(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
			if !entering {
				return ast.WalkContinue
			}
			for id, target := range relationSources {
				if len(identities[target]) == 0 {
					continue
				}
				name := av.GlobalAttributePrefix + id
				raw := n.IALAttr(name)
				if raw == "" {
					continue
				}
				var v av.ValueRelation
				if json.Unmarshal([]byte(raw), &v) != nil {
					valueErr = errors.New("invalid imported global relation")
					return ast.WalkStop
				}
				for i, row := range v.BlockIDs {
					if mapped := identities[target][row]; mapped != "" {
						v.BlockIDs[i] = mapped
					}
				}
				data, err := json.Marshal(&av.ValueRelation{BlockIDs: v.BlockIDs})
				if err != nil {
					valueErr = err
					return ast.WalkStop
				}
				n.SetIALAttr(name, string(data))
			}
			return ast.WalkContinue
		})
		if valueErr != nil {
			return valueErr
		}
	}
	_, err = av.SaveGlobalAttributeCatalog(boxID, local)
	return err
}
