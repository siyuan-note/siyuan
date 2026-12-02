// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package av

import (
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/filelock"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/util"
)

const (
	GlobalAttributePrefix = "custom-sy-global-"
	GlobalAttributeTypes  = "custom-sy-global-types"
	globalCatalogSpec     = 1
	globalCatalogName     = "global-attributes.json"
)

var customGlobalAttribute = regexp.MustCompile(`^custom-[a-z0-9][a-z0-9_-]*$`)

func GlobalAttributeName(field *apicontract.GlobalAttributeField) string {
	if field.Attribute != "" {
		return field.Attribute
	}
	switch KeyType(field.Type) {
	case KeyTypeText, KeyTypeURL, KeyTypeMAsset:
		return GlobalAttributePrefix + strings.ToLower(field.Type) + "-" + field.ID
	}
	return GlobalAttributePrefix + field.ID
}

func GlobalAttributeFieldByID(catalog *apicontract.GlobalAttributeCatalog, id string) *apicontract.GlobalAttributeField {
	for i := range catalog.Fields {
		if catalog.Fields[i].ID == id {
			return &catalog.Fields[i]
		}
	}
	return nil
}

func ValidateGlobalAttributeCatalog(catalog *apicontract.GlobalAttributeCatalog) error {
	if catalog.Spec != globalCatalogSpec || catalog.Fields == nil || catalog.Types == nil {
		return errors.New("unsupported global attribute catalog")
	}
	ids := map[string]bool{}
	bindings := map[string]bool{}
	for _, field := range catalog.Fields {
		typ := KeyType(field.Type)
		if !ast.IsNodeIDPattern(field.ID) || ids[field.ID] || strings.TrimSpace(field.Name) == "" ||
			!IsKnownKeyType(typ) || typ == KeyTypeBlock || typ == KeyTypeLineNumber {
			return fmt.Errorf("invalid global attribute %q", field.ID)
		}
		ids[field.ID] = true
		if attr := field.Attribute; attr != "" {
			native := attr == "name" || attr == "alias" || attr == "memo" || attr == "title-img"
			if typ != KeyTypeText || bindings[attr] || !native && (!customGlobalAttribute.MatchString(attr) ||
				strings.HasPrefix(attr, "custom-sy-") || strings.HasPrefix(attr, "custom-av") || attr == "custom-riff-decks") {
				return fmt.Errorf("invalid global attribute binding %q", attr)
			}
			bindings[attr] = true
		}
		options, names := map[string]bool{}, map[string]bool{}
		for _, opt := range field.Options {
			if (typ != KeyTypeSelect && typ != KeyTypeMSelect) || !ast.IsNodeIDPattern(opt.ID) || options[opt.ID] ||
				strings.TrimSpace(opt.Name) == "" || names[opt.Name] || FilterColorValue(opt.Color) != opt.Color {
				return errors.New("invalid global attribute option")
			}
			options[opt.ID], names[opt.Name] = true, true
		}
		if typ == KeyTypeRelation && !ast.IsNodeIDPattern(field.TargetAVID) {
			return errors.New("relation requires a target database")
		}
	}
	for _, field := range catalog.Fields {
		if KeyType(field.Type) == KeyTypeRollup {
			relation := GlobalAttributeFieldByID(catalog, field.RelationFieldID)
			if relation == nil || relation.Type != string(KeyTypeRelation) || !ast.IsNodeIDPattern(field.TargetKeyID) {
				return errors.New("rollup requires a relation and target field")
			}
		}
	}
	parents := map[string][]string{}
	for i := range catalog.Types {
		typ := &catalog.Types[i]
		if typ.Parents == nil {
			typ.Parents = []string{}
		}
		if typ.Fields == nil {
			typ.Fields = []string{}
		}
		if !ast.IsNodeIDPattern(typ.ID) || ids[typ.ID] || strings.TrimSpace(typ.Name) == "" {
			return errors.New("invalid global attribute type")
		}
		for _, id := range typ.Fields {
			if GlobalAttributeFieldByID(catalog, id) == nil {
				return fmt.Errorf("unknown global attribute %q", id)
			}
		}
		ids[typ.ID], parents[typ.ID] = true, typ.Parents
	}
	visited, visiting := map[string]bool{}, map[string]bool{}
	var visit func(string) error
	visit = func(id string) error {
		if visited[id] {
			return nil
		}
		p, exists := parents[id]
		if !exists || visiting[id] {
			return fmt.Errorf("unknown or cyclic parent type %q", id)
		}
		visiting[id] = true
		for _, parent := range p {
			if err := visit(parent); err != nil {
				return err
			}
		}
		delete(visiting, id)
		visited[id] = true
		return nil
	}
	for id := range parents {
		if err := visit(id); err != nil {
			return err
		}
	}
	return nil
}

// 在持有笔记本读锁时取得密钥；即使加密身份暂时不可用，也不能把密文当作空目录或写入明文。
func globalCatalogKey(boxID string) (key []byte, release func(), err error) {
	if boxID == "" {
		return nil, func() {}, nil
	}
	if !ast.IsNodeIDPattern(boxID) || AVIsEncryptedBox == nil || !AVIsEncryptedBox(boxID) || AVDEKProvider == nil {
		return nil, nil, errors.New("invalid encrypted notebook scope")
	}
	release, err = holdAVBoxReadLock(boxID)
	if err != nil {
		return
	}
	dek, err := AVDEKProvider(boxID)
	if err != nil || len(dek) == 0 {
		release()
		if err == nil {
			err = errors.New("encrypted notebook is locked")
		}
		return nil, nil, err
	}
	key = util.DeriveSubKey(dek, "siyuan/global-attributes/v1")
	clear(dek)
	return key, release, nil
}

func readGlobalAttributeCatalog(boxID string, key []byte) (apicontract.GlobalAttributeCatalog, []byte, error) {
	catalog := apicontract.GlobalAttributeCatalog{Spec: globalCatalogSpec, Fields: []apicontract.GlobalAttributeField{}, Types: []apicontract.GlobalAttributeType{}}
	path := filepath.Join(util.DataDir, boxID, "storage", globalCatalogName)
	disk, err := filelock.ReadFile(path)
	if os.IsNotExist(err) {
		return catalog, nil, nil
	}
	if err != nil {
		return catalog, nil, err
	}
	data := disk
	if boxID != "" {
		data, err = util.DecryptWithAAD(key, disk, []byte("siyuan:global-attributes:v1:"+boxID))
		if err != nil {
			return catalog, nil, err
		}
	}
	var stored apicontract.GlobalAttributeCatalog
	if err = json.Unmarshal(data, &stored); err != nil {
		return catalog, nil, err
	}
	return stored, disk, ValidateGlobalAttributeCatalog(&stored)
}

func ReadGlobalAttributeCatalog(boxID string) (catalog apicontract.GlobalAttributeCatalog, err error) {
	key, release, err := globalCatalogKey(boxID)
	if err != nil {
		return
	}
	defer release()
	defer clear(key)
	catalog, _, err = readGlobalAttributeCatalog(boxID, key)
	return
}

func SaveGlobalAttributeCatalog(boxID string, next apicontract.GlobalAttributeCatalog) (apicontract.GlobalAttributeCatalog, error) {
	return saveGlobalAttributeCatalog(boxID, next, false)
}

// 原生归档可能包含旧版允许的名称。保留原定义，以便仍可读取、导出或归档。
func ImportGlobalAttributeCatalog(boxID string, next apicontract.GlobalAttributeCatalog) (apicontract.GlobalAttributeCatalog, error) {
	return saveGlobalAttributeCatalog(boxID, next, true)
}

func saveGlobalAttributeCatalog(boxID string, next apicontract.GlobalAttributeCatalog, importing bool) (apicontract.GlobalAttributeCatalog, error) {
	key, release, err := globalCatalogKey(boxID)
	if err != nil {
		return next, err
	}
	defer release()
	defer clear(key)
	current, disk, err := readGlobalAttributeCatalog(boxID, key)
	if err != nil {
		return next, err
	}
	if next.Revision != current.Revision {
		return current, util.ErrFileChanged
	}
	for _, field := range current.Fields {
		if GlobalAttributeFieldByID(&next, field.ID) == nil {
			field.Archived = true
			next.Fields = append(next.Fields, field)
		}
	}
	if err = ValidateGlobalAttributeCatalog(&next); err != nil {
		return current, err
	}
	for i := range next.Fields {
		field := &next.Fields[i]
		old := GlobalAttributeFieldByID(&current, field.ID)
		if !importing && old == nil && strings.HasPrefix(field.Attribute, "custom-") && !util.IsValidCustomAttributeName(field.Attribute) {
			return current, fmt.Errorf("invalid global attribute binding %q", field.Attribute)
		}
		if old != nil && (field.Type == string(KeyTypeSelect) || field.Type == string(KeyTypeMSelect)) {
			history := maps.Clone(old.LegacyOptions)
			for _, previous := range old.Options {
				if slices.ContainsFunc(field.Options, func(o apicontract.GlobalAttributeOption) bool { return o.ID == previous.ID && o.Name != previous.Name }) {
					if history == nil {
						history = map[string]string{}
					}
					if _, known := history[previous.Name]; !known {
						history[previous.Name] = previous.ID
					}
				}
			}
			field.LegacyOptions = history
		}
		if old != nil && (old.Type != field.Type || old.Attribute != field.Attribute || old.TargetAVID != field.TargetAVID) {
			return current, errors.New("changing the storage or type of an existing global attribute requires a new field")
		}
	}
	next.Revision = ast.NewNodeID()
	data, err := json.MarshalIndent(next, "", "\t")
	if err != nil {
		return current, err
	}
	if boxID != "" {
		data, err = util.EncryptWithAAD(key, data, []byte("siyuan:global-attributes:v1:"+boxID))
		if err != nil {
			return current, err
		}
	}
	path := filepath.Join(util.DataDir, boxID, "storage", globalCatalogName)
	if err = os.MkdirAll(filepath.Dir(path), 0755); err != nil {
		return current, err
	}
	return next, util.WriteFileIfUnchanged(path, disk, data)
}

func (view *AttributeView) HasGlobalAttributes() bool {
	return slices.ContainsFunc(view.KeyValues, func(kv *KeyValues) bool {
		return kv != nil && kv.Key != nil && kv.Key.GlobalID != ""
	})
}

func (view *AttributeView) GlobalAttributeStorageBox() string {
	if boxID, known := view.StorageContext(); known {
		return boxID
	}
	_, boxID := view.StoragePath()
	return boxID
}
