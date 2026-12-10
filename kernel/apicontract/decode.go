// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package apicontract

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"reflect"
	"strings"
)

const (
	maxRequestDecodeDepth = 32
	maxRequestDecodeBytes = 128 << 20
)

var errRequestDecodeBudget = errors.New("request JSON exceeds the decoding limit")

type requestDecoder struct {
	remainingBytes int
}

// Decode 按精确的 JSON 字段名绑定请求，缺失、null 和兼容转换由字段声明控制。
func (e Endpoint[Request, Data]) Decode(reader io.Reader) (request Request, err error) {
	if e.definition.Body == NoBody || e.definition.Body == RawBody {
		return
	}
	if reader == nil {
		reader = bytes.NewReader(nil)
	}
	if e.decodeRequest != nil {
		return e.decodeRequest(reader)
	}
	if e.definition.Body == StructJSONBody {
		err = decodeSingleJSON(reader, &request)
		if err != nil {
			err = fmt.Errorf("Parses request [%s] failed: %s", e.definition.Path, err)
		}
		return
	}
	var fields map[string]json.RawMessage
	decoder := json.NewDecoder(reader)
	err = decoder.Decode(&fields)
	if err != nil {
		if e.definition.Body == LegacyOptionalBody {
			return request, nil
		}
		if errors.Is(err, io.EOF) {
			err = errors.New("the request body is empty or truncated (EOF)")
		}
		err = legacyJSONObjectError(err)
		return request, fmt.Errorf("Parses request [%s] failed: %s", e.definition.Path, err)
	}
	if err = requireJSONEnd(decoder); err != nil {
		return request, fmt.Errorf("Parses request [%s] failed: %s", e.definition.Path, err)
	}
	value := reflect.ValueOf(&request).Elem()
	if value.Kind() != reflect.Struct {
		return request, fmt.Errorf("request contract must be a struct")
	}
	err = decodeRequestFields(value, fields)
	return request, err
}

func decodeSingleJSON(reader io.Reader, value any) error {
	decoder := json.NewDecoder(reader)
	if err := decoder.Decode(value); err != nil {
		return err
	}
	return requireJSONEnd(decoder)
}

func requireJSONEnd(decoder *json.Decoder) error {
	if _, err := decoder.Token(); err != io.EOF {
		return errors.New("unexpected data after the JSON value")
	}
	return nil
}

// 原始字段映射的类型错误沿用历史解析目标，避免内部原始值类型进入接口文案。
func legacyJSONObjectError(err error) error {
	var typeError *json.UnmarshalTypeError
	if errors.As(err, &typeError) && typeError.Type.Kind() == reflect.Map &&
		typeError.Type.Key().Kind() == reflect.String && typeError.Type.Elem() == reflect.TypeFor[json.RawMessage]() {
		legacyError := *typeError
		legacyError.Type = reflect.TypeFor[map[string]any]()
		return &legacyError
	}
	return err
}

func decodeRequestFields(value reflect.Value, fields map[string]json.RawMessage) error {
	decoder := requestDecoder{remainingBytes: maxRequestDecodeBytes}
	return decoder.fields(value, fields, 0)
}

func (decoder *requestDecoder) fields(value reflect.Value, fields map[string]json.RawMessage, depth int) error {
	for i := 0; i < value.NumField(); i++ {
		field := value.Type().Field(i)
		name, _, _ := strings.Cut(field.Tag.Get("json"), ",")
		if (!field.IsExported() && !field.Anonymous) || name == "-" {
			continue
		}
		if field.Anonymous && name == "" {
			if field.Type.Kind() != reflect.Struct {
				return fmt.Errorf("unsupported embedded request field: %s", field.Name)
			}
			if err := decoder.fields(value.Field(i), fields, depth); err != nil {
				return err
			}
			continue
		}
		options := "," + field.Tag.Get("api") + ","
		has := func(option string) bool { return strings.Contains(options, ","+option+",") }
		raw, present := fields[name]
		if !present {
			if has("optional") {
				continue
			}
			return fmt.Errorf("Field [%s] is required", name)
		}
		isNull := bytes.Equal(bytes.TrimSpace(raw), []byte("null"))
		if isNull && !has("nullable") && field.Type.Kind() != reflect.Pointer && !has("filterstrings") {
			return fmt.Errorf("Field [%s] must not be null", name)
		}
		if has("filterstrings") {
			var entries []json.RawMessage
			if json.Unmarshal(raw, &entries) == nil {
				var ids []string
				for _, entry := range entries {
					var id string
					if !bytes.Equal(bytes.TrimSpace(entry), []byte("null")) && json.Unmarshal(entry, &id) == nil {
						ids = append(ids, id)
					}
				}
				value.Field(i).Set(reflect.ValueOf(ids))
			}
			continue
		}
		var decodeErr error
		if isNull && has("nullable") {
			value.Field(i).SetZero()
		} else if has("legacyobject") {
			// 配置补丁先按 JSON 数字语义归一化，再按结构体字段名兼容绑定。
			var normalized any
			decodeErr = json.Unmarshal(raw, &normalized)
			if decodeErr == nil {
				var data []byte
				data, decodeErr = json.Marshal(normalized)
				if decodeErr == nil {
					decodeErr = json.Unmarshal(data, value.Field(i).Addr().Interface())
				}
			}
		} else {
			decodeErr = decoder.value(raw, value.Field(i), depth)
		}
		if decodeErr != nil {
			if has("ignoretype") && !errors.Is(decodeErr, errRequestDecodeBudget) {
				continue
			}
			return fmt.Errorf("Field [%s] has an invalid type: %w", name, decodeErr)
		}
		if has("trim") {
			trimmed := strings.TrimSpace(value.Field(i).String())
			if trimmed == "" {
				return fmt.Errorf("Field [%s] must not be empty", name)
			}
			value.Field(i).SetString(trimmed)
		}
		for option := range strings.SplitSeq(field.Tag.Get("api"), ",") {
			if strings.HasPrefix(option, "enum=") {
				if field.Type.Kind() != reflect.String {
					return fmt.Errorf("unsupported enum field: %s", name)
				}
				found := false
				for choice := range strings.SplitSeq(strings.TrimPrefix(option, "enum="), "|") {
					if value.Field(i).String() == choice {
						found = true
						break
					}
				}
				if !found {
					return fmt.Errorf("Field [%s] has an invalid value", name)
				}
			}
			if strings.HasPrefix(option, "const=") {
				var expected, actual any
				if err := json.Unmarshal([]byte(strings.TrimPrefix(option, "const=")), &expected); err != nil {
					return err
				}
				data, err := json.Marshal(value.Field(i).Interface())
				if err != nil {
					return err
				}
				if err := json.Unmarshal(data, &actual); err != nil {
					return err
				}
				if !reflect.DeepEqual(expected, actual) {
					return fmt.Errorf("Field [%s] has an invalid constant", name)
				}
			}
		}
	}
	return nil
}

func decodeRequestValue(raw json.RawMessage, value reflect.Value) error {
	decoder := requestDecoder{remainingBytes: maxRequestDecodeBytes}
	return decoder.value(raw, value, 0)
}

// value 递归绑定复合参数，每次重读子对象或数组前扣除本次解析字节数。
func (decoder *requestDecoder) value(raw json.RawMessage, value reflect.Value, depth int) error {
	if value.Type() == reflect.TypeFor[JSONValue]() || value.Type() == reflect.TypeFor[PublishDataValue]() {
		return json.Unmarshal(raw, value.Addr().Interface())
	}
	if bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		switch value.Kind() {
		case reflect.Pointer, reflect.Map, reflect.Slice:
			value.SetZero()
			return nil
		default:
			return fmt.Errorf("value must not be null")
		}
	}
	switch value.Kind() {
	case reflect.Pointer:
		value.Set(reflect.New(value.Type().Elem()))
		return decoder.value(raw, value.Elem(), depth)
	case reflect.Struct:
		if err := decoder.take(len(raw), depth); err != nil {
			return err
		}
		var fields map[string]json.RawMessage
		if err := json.Unmarshal(raw, &fields); err != nil {
			return err
		}
		return decoder.fields(value, fields, depth+1)
	case reflect.Slice:
		if err := decoder.take(len(raw), depth); err != nil {
			return err
		}
		var entries []json.RawMessage
		if err := json.Unmarshal(raw, &entries); err != nil {
			return err
		}
		value.Set(reflect.MakeSlice(value.Type(), len(entries), len(entries)))
		for i, entry := range entries {
			if err := decoder.value(entry, value.Index(i), depth+1); err != nil {
				return fmt.Errorf("element [%d]: %w", i, err)
			}
		}
		return nil
	case reflect.Map:
		if err := decoder.take(len(raw), depth); err != nil {
			return err
		}
		var entries map[string]json.RawMessage
		if err := json.Unmarshal(raw, &entries); err != nil {
			return err
		}
		value.Set(reflect.MakeMapWithSize(value.Type(), len(entries)))
		for key, entry := range entries {
			child := reflect.New(value.Type().Elem()).Elem()
			if err := decoder.value(entry, child, depth+1); err != nil {
				return fmt.Errorf("entry [%s]: %w", key, err)
			}
			value.SetMapIndex(reflect.ValueOf(key).Convert(value.Type().Key()), child)
		}
		return nil
	default:
		return json.Unmarshal(raw, value.Addr().Interface())
	}
}

func (decoder *requestDecoder) take(size, depth int) error {
	if depth >= maxRequestDecodeDepth || size > decoder.remainingBytes {
		return errRequestDecodeBudget
	}
	decoder.remainingBytes -= size
	return nil
}
