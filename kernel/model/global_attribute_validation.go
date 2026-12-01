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

func validateGlobalBlockAttrs(attrs map[string]string, boxID string) error {
	var catalog *apicontract.GlobalAttributeCatalog
	for name, raw := range attrs {
		name = strings.ToLower(name)
		if raw == "" || !strings.HasPrefix(name, av.GlobalAttributePrefix) {
			continue
		}
		if catalog == nil {
			if !IsEncryptedBox(boxID) {
				boxID = ""
			}
			stored, err := av.ReadGlobalAttributeCatalog(boxID)
			if err != nil {
				return err
			}
			catalog = &stored
		}
		if name == av.GlobalAttributeTypes {
			for id := range strings.SplitSeq(raw, ",") {
				if !slices.ContainsFunc(catalog.Types, func(t apicontract.GlobalAttributeType) bool { return t.ID == id }) {
					return errors.New("unknown global attribute type")
				}
			}
			continue
		}
		if id, pin := strings.CutPrefix(name, av.GlobalAttributePrefix+"pin-"); pin {
			if raw != "1" || av.GlobalAttributeFieldByID(catalog, id) == nil {
				return errors.New("invalid global attribute pin")
			}
			continue
		}
		fieldIndex := slices.IndexFunc(catalog.Fields, func(f apicontract.GlobalAttributeField) bool { return av.GlobalAttributeName(&f) == name })
		if fieldIndex < 0 {
			return errors.New("unknown global attribute field")
		}
		field := &catalog.Fields[fieldIndex]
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

func validateGlobalFieldTarget(id string, attrs map[string]string, node *ast.Node, boxID string) error {
	if !IsEncryptedBox(boxID) {
		boxID = ""
	}
	catalog, err := av.ReadGlobalAttributeCatalog(boxID)
	if err != nil {
		return err
	}
	field := av.GlobalAttributeFieldByID(&catalog, id)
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
