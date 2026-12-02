// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"slices"
	"strconv"
	"strings"

	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/av"
)

const globalAttributeQueryPrefix = "global-attributes "

func finiteAttributeNumber(value string) bool {
	n, err := strconv.ParseFloat(value, 64)
	return err == nil && !math.IsNaN(n) && !math.IsInf(n, 0)
}

type globalAttributeQuery struct {
	Type     string `json:"type"`
	Subtypes bool   `json:"subtypes"`
	Filters  []struct {
		Field    string `json:"field"`
		Operator string `json:"operator"`
		Value    string `json:"value"`
		End      string `json:"end"`
	} `json:"filters"`
}

func globalAttributeSearchSQL(input string, catalog *apicontract.GlobalAttributeCatalog) (string, error) {
	var query globalAttributeQuery
	if err := json.Unmarshal([]byte(input), &query); err != nil {
		return "", err
	}
	quote := func(s string) string { return "'" + strings.ReplaceAll(s, "'", "''") + "'" }
	conditions := []string{}
	if query.Type != "" {
		types := map[string]bool{query.Type: true}
		if !slices.ContainsFunc(catalog.Types, func(t apicontract.GlobalAttributeType) bool { return t.ID == query.Type }) {
			return "", errors.New("unknown global attribute type")
		}
		if query.Subtypes {
			for {
				count := len(types)
				for _, typ := range catalog.Types {
					if slices.ContainsFunc(typ.Parents, func(id string) bool { return types[id] }) {
						types[typ.ID] = true
					}
				}
				if count == len(types) {
					break
				}
			}
		}
		var matches []string
		for _, typ := range catalog.Types {
			if types[typ.ID] {
				matches = append(matches, "instr(',' || p.value || ',', "+quote(","+typ.ID+",")+") > 0")
			}
		}
		conditions = append(conditions, "a.id in (select p.block_id from attributes p where p.type='b' and p.name="+quote(av.GlobalAttributeTypes)+" and ("+strings.Join(matches, " or ")+"))")
	}
	for _, filter := range query.Filters {
		field := av.GlobalAttributeFieldByID(catalog, filter.Field)
		if field == nil {
			return "", errors.New("unknown global attribute field")
		}
		typ := av.KeyType(field.Type)
		expr := "p.value"
		attribute := "p.type='b' and p.name=" + quote(av.GlobalAttributeName(field))
		match := "a.id in (select p.block_id from attributes p where " + attribute
		if filter.Operator == "empty" {
			match = "exists (select 1 from attributes p where p.block_id=a.id and " + attribute
		}
		if typ == av.KeyTypeCreated || typ == av.KeyTypeUpdated {
			column := "a." + field.Type
			expr = "strftime('%s', substr(" + column + ",1,4)||'-'||substr(" + column + ",5,2)||'-'||substr(" + column + ",7,2)||' '||substr(" + column + ",9,2)||':'||substr(" + column + ",11,2)||':'||substr(" + column + ",13,2),'utc')*1000"
			match = "exists (select 1 where " + column + " <> ''"
		} else if field.Attribute == "" {
			switch typ {
			case av.KeyTypeLocation:
				expr = "json_extract(p.value, '$.name')"
			case av.KeyTypeCheckbox:
				expr = "json_extract(p.value, '$.checked')"
			case av.KeyTypeNumber, av.KeyTypeDate, av.KeyTypeText, av.KeyTypeEmail, av.KeyTypeURL, av.KeyTypePhone:
				expr = "json_extract(p.value, '$.content')"
			case av.KeyTypeSelect, av.KeyTypeMSelect:
				expr = "o.value"
			case av.KeyTypeMAsset:
				expr = "json_extract(o.value, '$.content')"
			case av.KeyTypeRelation:
				expr = "o.value"
			default:
				return "", errors.New("database context required")
			}
		}
		if filter.Operator == "empty" || filter.Operator == "present" {
			condition := match + ")"
			if filter.Operator == "empty" {
				condition = "not " + condition
			}
			conditions = append(conditions, condition)
			continue
		}
		predicate := ""
		numeric := typ == av.KeyTypeNumber || typ == av.KeyTypeDate || typ == av.KeyTypeCreated || typ == av.KeyTypeUpdated
		switch filter.Operator {
		case "eq", "contains":
			predicate = expr + " = " + quote(filter.Value)
			if numeric && filter.Operator == "eq" {
				if !finiteAttributeNumber(filter.Value) {
					return "", errors.New("invalid numeric value")
				}
				predicate = expr + " = cast(" + quote(filter.Value) + " as real)"
			}
			if filter.Operator == "contains" {
				predicate = "instr(" + expr + ", " + quote(filter.Value) + ") > 0"
			}
			if typ == av.KeyTypeCheckbox {
				value, err := strconv.ParseBool(filter.Value)
				if err != nil {
					return "", err
				}
				predicate = expr + " = 0"
				if value {
					predicate = expr + " = 1"
				}
			}
		case "between", "gte", "lte":
			if !numeric {
				return "", errors.New("range requires a number or date")
			}
			if !finiteAttributeNumber(filter.Value) {
				return "", errors.New("invalid range value")
			}
			predicate = expr + " >= cast(" + quote(filter.Value) + " as real)"
			if filter.Operator == "lte" {
				predicate = expr + " <= cast(" + quote(filter.Value) + " as real)"
			}
			if filter.Operator == "between" {
				if !finiteAttributeNumber(filter.End) {
					return "", errors.New("invalid range end")
				}
				predicate += " and " + expr + " <= cast(" + quote(filter.End) + " as real)"
			}
		default:
			return "", fmt.Errorf("unknown global attribute operator %q", filter.Operator)
		}
		if typ == av.KeyTypeSelect || typ == av.KeyTypeMSelect || typ == av.KeyTypeMAsset || typ == av.KeyTypeRelation {
			path := ""
			if typ == av.KeyTypeRelation {
				path = ", '$.blockIDs'"
			}
			predicate = "exists (select 1 from json_each(p.value" + path + ") o where " + predicate + ")"
		}
		if field.Attribute == "" && typ != av.KeyTypeCreated && typ != av.KeyTypeUpdated {
			predicate = "case when json_valid(p.value) then (" + predicate + ") else 0 end"
		}
		conditions = append(conditions, match+" and "+predicate+")")
	}
	if len(conditions) == 0 {
		return "", errors.New("missing global attribute filters")
	}
	return "select a.* from blocks a where " + strings.Join(conditions, " and "), nil
}
