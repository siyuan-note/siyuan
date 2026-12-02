// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package av

import (
	"encoding/json"
	"errors"
	"fmt"
	"slices"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
)

func GlobalAttributeComputed(typ KeyType) bool {
	switch typ {
	case KeyTypeTemplate, KeyTypeRollup, KeyTypeCreated, KeyTypeUpdated:
		return true
	}
	return false
}

func ApplyGlobalAttributeDefinition(key *Key, field *apicontract.GlobalAttributeField) {
	if key.Name == "" {
		key.Name = field.Name
	}
	key.Type = KeyType(field.Type)
	switch key.Type {
	case KeyTypeSelect, KeyTypeMSelect:
		key.Options = make([]*SelectOption, 0, len(field.Options))
		for _, opt := range field.Options {
			key.Options = append(key.Options, &SelectOption{Name: opt.Name, Color: opt.Color})
		}
	case KeyTypeTemplate:
		key.Template = field.Template
	case KeyTypeRelation:
		if key.Relation == nil {
			key.Relation = &Relation{}
		}
		key.Relation.AvID = field.TargetAVID
	case KeyTypeRollup:
		key.Rollup = &Rollup{RelationKeyID: field.RelationFieldID, KeyID: field.TargetKeyID,
			Calc: &RollupCalc{Operator: CalcOperator(field.Calculation)}}
	}
}

func DecodeGlobalAttribute(field *apicontract.GlobalAttributeField, raw string) (*Value, error) {
	typ := KeyType(field.Type)
	value := &Value{Type: typ}
	if raw == "" {
		return value, nil
	}
	if field.Attribute != "" {
		value.Text = &ValueText{Content: raw}
		return value, nil
	}
	if typ == KeyTypeSelect || typ == KeyTypeMSelect {
		var ids []string
		if err := json.Unmarshal([]byte(raw), &ids); err != nil {
			return nil, err
		}
		for _, id := range ids {
			opt := slices.IndexFunc(field.Options, func(o apicontract.GlobalAttributeOption) bool { return o.ID == id })
			if opt >= 0 {
				o := field.Options[opt]
				value.MSelect = append(value.MSelect, &ValueSelect{GlobalOptionID: o.ID, Content: o.Name, Color: o.Color})
			}
		}
		return value, nil
	}
	if GlobalAttributeComputed(typ) {
		return value, nil
	}
	if !json.Valid([]byte(raw)) {
		return nil, errors.New("invalid global attribute value")
	}
	if err := json.Unmarshal([]byte(`{"`+string(typ)+`":`+raw+`}`), value); err != nil {
		return nil, err
	}
	if typ == KeyTypeLocation {
		return value, value.Location.Normalize()
	}
	return value, nil
}

// 新写入的游离值由当前名称解析；旧值优先查找改名前的名称。已有身份不依赖名称或颜色。
func ResolveGlobalOption(field *apicontract.GlobalAttributeField, selected *ValueSelect, legacy bool) bool {
	if selected == nil {
		return false
	}
	id := selected.GlobalOptionID
	if id == "" && legacy {
		id = field.LegacyOptions[selected.Content]
	}
	index := slices.IndexFunc(field.Options, func(o apicontract.GlobalAttributeOption) bool {
		if id != "" {
			return id == o.ID
		}
		return o.Name == selected.Content
	})
	if index < 0 {
		return false
	}
	o := field.Options[index]
	selected.GlobalOptionID, selected.Content, selected.Color = o.ID, o.Name, o.Color
	return true
}

func (view *AttributeView) ResolveGlobalFilterOptions(catalog *apicontract.GlobalAttributeCatalog, filters []*ViewFilter, legacy bool) {
	for _, filter := range filters {
		if filter == nil {
			continue
		}
		view.ResolveGlobalFilterOptions(catalog, filter.Filters, legacy)
		if filter.Value == nil || len(filter.Value.MSelect) == 0 {
			continue
		}
		key, _ := view.GetKey(filter.Column)
		if key == nil || key.GlobalID == "" {
			continue
		}
		if field := GlobalAttributeFieldByID(catalog, key.GlobalID); field != nil {
			for _, selected := range filter.Value.MSelect {
				ResolveGlobalOption(field, selected, legacy)
			}
		}
	}
}

func ResolveGlobalOptions(field *apicontract.GlobalAttributeField, value *Value, legacy bool) error {
	if value == nil || value.Type != KeyTypeSelect && value.Type != KeyTypeMSelect {
		return nil
	}
	for _, selected := range value.MSelect {
		if selected == nil {
			return errors.New("invalid empty option")
		}
		if !ResolveGlobalOption(field, selected, legacy) {
			return fmt.Errorf("unknown global attribute option %q", selected.Content)
		}
	}
	return nil
}

func EncodeGlobalAttribute(field *apicontract.GlobalAttributeField, value *Value) (string, error) {
	typ := KeyType(field.Type)
	if GlobalAttributeComputed(typ) {
		return "", errors.New("computed global attributes are read-only")
	}
	if value == nil {
		return "", nil
	}
	if value.Type != typ {
		return "", errors.New("global attribute type mismatch")
	}
	for _, asset := range value.MAsset {
		if asset == nil || asset.Content == "" {
			return "", errors.New("invalid global attribute asset")
		}
	}
	if typ == KeyTypeRelation {
		if value.Relation == nil || len(value.Relation.BlockIDs) == 0 {
			return "", nil
		}
		for _, id := range value.Relation.BlockIDs {
			if !ast.IsNodeIDPattern(id) {
				return "", errors.New("invalid related item ID")
			}
		}
		data, err := json.Marshal(&ValueRelation{BlockIDs: value.Relation.BlockIDs})
		return string(data), err
	}
	if value.IsEmpty() {
		return "", nil
	}
	if field.Attribute != "" {
		return value.Text.Content, nil
	}
	var data []byte
	var err error
	switch typ {
	case KeyTypeSelect, KeyTypeMSelect:
		ids := []string{}
		for _, option := range value.MSelect {
			if option == nil {
				return "", errors.New("invalid empty option")
			}
			opt := slices.IndexFunc(field.Options, func(o apicontract.GlobalAttributeOption) bool {
				if option.GlobalOptionID != "" {
					return o.ID == option.GlobalOptionID
				}
				return o.Name == option.Content
			})
			if opt < 0 {
				return "", fmt.Errorf("unknown global attribute option %q", option.Content)
			}
			id := field.Options[opt].ID
			if !slices.Contains(ids, id) {
				ids = append(ids, id)
			}
		}
		if typ == KeyTypeSelect && len(ids) > 1 {
			return "", errors.New("single select accepts one option")
		}
		data, err = json.Marshal(ids)
	case KeyTypeLocation:
		if err = value.Location.Normalize(); err == nil {
			data, err = json.Marshal(value.Location)
		}
	default:
		data, err = json.Marshal(value.GetValByType(typ))
	}
	return string(data), err
}
