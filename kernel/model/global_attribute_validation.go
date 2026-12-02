// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"encoding/json"
	"errors"
	"slices"
	"strings"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/av"
)

type globalAttributeDefinitions struct {
	byID   map[string]*apicontract.GlobalAttributeField
	byName map[string]*apicontract.GlobalAttributeField
	types  map[string]bool
}

func (tx *Transaction) globalAttributeDefinitions(boxID string) (*globalAttributeDefinitions, error) {
	if !IsEncryptedBox(boxID) {
		boxID = ""
	}
	// 加密属性定义的复用期不能超过当前事务持有的笔记本租约。
	cacheable := tx != nil && (boxID == "" || tx.sourceLeases[boxID])
	if cacheable && tx.globalAttributes[boxID] != nil {
		return tx.globalAttributes[boxID], nil
	}
	catalog, err := av.ReadGlobalAttributeCatalog(boxID)
	if err != nil {
		return nil, err
	}
	defs := &globalAttributeDefinitions{byID: make(map[string]*apicontract.GlobalAttributeField, len(catalog.Fields)),
		byName: make(map[string]*apicontract.GlobalAttributeField, len(catalog.Fields)), types: make(map[string]bool, len(catalog.Types))}
	for i := range catalog.Fields {
		field := &catalog.Fields[i]
		defs.byID[field.ID] = field
		defs.byName[av.GlobalAttributeName(field)] = field
	}
	for _, typ := range catalog.Types {
		defs.types[typ.ID] = true
	}
	if cacheable {
		if tx.globalAttributes == nil {
			tx.globalAttributes = map[string]*globalAttributeDefinitions{}
		}
		tx.globalAttributes[boxID] = defs
	}
	return defs, nil
}

func (tx *Transaction) validateGlobalBlockAttrs(attrs map[string]string, boxID string) error {
	var defs *globalAttributeDefinitions
	for name, raw := range attrs {
		name = strings.ToLower(name)
		if raw == "" || !strings.HasPrefix(name, av.GlobalAttributePrefix) {
			continue
		}
		if defs == nil {
			var err error
			defs, err = tx.globalAttributeDefinitions(boxID)
			if err != nil {
				return err
			}
		}
		if name == av.GlobalAttributeTypes {
			for id := range strings.SplitSeq(raw, ",") {
				if !defs.types[id] {
					return errors.New("unknown global attribute type")
				}
			}
			continue
		}
		if id, pin := strings.CutPrefix(name, av.GlobalAttributePrefix+"pin-"); pin {
			if raw != "1" || defs.byID[id] == nil {
				return errors.New("invalid global attribute pin")
			}
			continue
		}
		field := defs.byName[name]
		if field == nil {
			return errors.New("unknown global attribute field")
		}
		if av.GlobalAttributeComputed(av.KeyType(field.Type)) {
			return errors.New("computed global attribute is read-only")
		}
		if field.Type == "select" || field.Type == "mSelect" {
			var ids []string
			if err := json.Unmarshal([]byte(raw), &ids); err != nil {
				return err
			}
			if field.Type == "select" && len(ids) > 1 {
				return errors.New("single select accepts one option")
			}
			for _, id := range ids {
				if !slices.ContainsFunc(field.Options, func(o apicontract.GlobalAttributeOption) bool { return o.ID == id }) {
					return errors.New("unknown global attribute option")
				}
			}
		}
		value, err := av.DecodeGlobalAttribute(field, raw)
		if err != nil {
			return err
		}
		if value.Text != nil {
			if err = value.Text.NormalizeRichContent(); err != nil {
				return err
			}
		}
		if _, err = av.EncodeGlobalAttribute(field, value); err != nil {
			return err
		}
	}
	return nil
}

func (tx *Transaction) validateGlobalFieldTarget(id string, attrs map[string]string, node *ast.Node, boxID string) error {
	defs, err := tx.globalAttributeDefinitions(boxID)
	if err != nil {
		return err
	}
	field := defs.byID[id]
	if field == nil {
		return errors.New("global attribute is unavailable in this notebook")
	}
	if _, ok := attrs[av.GlobalAttributeName(field)]; len(attrs) != 1 || !ok {
		return errors.New("global attribute target changed")
	}
	if field.Attribute == "title-img" && node.Type != ast.NodeDocument {
		return errors.New("title image requires a document")
	}
	return nil
}
