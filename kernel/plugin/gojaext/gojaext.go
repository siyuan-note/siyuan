// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

// Package gojaext 提供插件沙箱与 abort polyfill 共用的 goja 值判定与对象操作。
// 本包不依赖 kernel/plugin，供它与 abort、streams 等子包同时引用，避免各复制一份。
package gojaext

import (
	"fmt"
	"reflect"
	"slices"
	"strings"

	"github.com/dop251/goja"
)

// IsValueNotUndefined 判断 jsValue 既不为 Go 的 nil，也不是脚本意义上的 undefined。
func IsValueNotUndefined(jsValue goja.Value) bool {
	return jsValue != nil && !goja.IsUndefined(jsValue)
}

// IsValueNotNull 判断 jsValue 既不为 Go 的 nil，也不是 undefined 或 null。
func IsValueNotNull(jsValue goja.Value) bool {
	return IsValueNotUndefined(jsValue) && !goja.IsNull(jsValue)
}

// IsArray 判断 jsValue 是否为 JavaScript Array。
func IsArray(rt *goja.Runtime, jsValue goja.Value) bool {
	if jsValue == nil {
		return false
	}

	if goja.IsUndefined(jsValue) || goja.IsNull(jsValue) {
		return false
	}

	return IsObjectArray(jsValue.ToObject(rt))
}

// IsObjectArray 按类名判断 goja.Object 是否为 JavaScript Array。
func IsObjectArray(jsObject *goja.Object) bool {
	if jsObject == nil {
		return false
	}
	return "Array" == jsObject.ClassName()
}

// Freeze 调用脚本环境的 Object.freeze()。
func Freeze(rt *goja.Runtime, obj *goja.Object) error {
	object := rt.GlobalObject().Get("Object").ToObject(rt)
	if object == nil {
		return fmt.Errorf("globalThis.Object is not an object")
	}

	freeze, ok := goja.AssertFunction(object.Get("freeze"))
	if !ok {
		return fmt.Errorf("globalThis.Object.freeze is not a function")
	}

	_, err := freeze(object, obj)
	return err
}

// FromGo 把 Go 数据转换为脚本的普通对象与数组。Runtime.ToValue 返回的是 map、切片与结构体的包装：键的顺序随机，对嵌套数组的 push
// 会丢失，存入的 Date 等对象会改变类型，也不能冻结。map 的键必须是字符串，按键名排序；结构体按声明顺序使用 json 标签中的名称，没有
// 名称的字段不提供给脚本，字段中为 nil 的 map 与切片转换为空对象与空数组；goja.Value 与其他值按 ToValue 转换，其中 nil 转换为 null。
// value 不能包含循环引用。
func FromGo(rt *goja.Runtime, value any) goja.Value {
	if _, ok := value.(goja.Value); ok {
		return rt.ToValue(value)
	}

	v := reflect.ValueOf(value)
	switch v.Kind() {
	case reflect.Pointer:
		if !v.IsNil() {
			return FromGo(rt, v.Elem().Interface())
		}
	case reflect.Map:
		if !v.IsNil() {
			object := rt.NewObject()
			keys := v.MapKeys()
			slices.SortFunc(keys, func(a, b reflect.Value) int { return strings.Compare(a.String(), b.String()) })
			for _, key := range keys {
				setOwn(object, key.String(), FromGo(rt, v.MapIndex(key).Interface()))
			}
			return object
		}
	case reflect.Slice:
		if !v.IsNil() {
			items := make([]any, v.Len())
			for i := range items {
				items[i] = FromGo(rt, v.Index(i).Interface())
			}
			return rt.NewArray(items...)
		}
	case reflect.Struct:
		object := rt.NewObject()
		for i := range v.NumField() {
			name, _, _ := strings.Cut(v.Type().Field(i).Tag.Get("json"), ",")
			if name == "" || name == "-" {
				continue
			}
			field := v.Field(i)
			if field.Kind() == reflect.Map && field.IsNil() {
				field = reflect.MakeMap(field.Type())
			} else if field.Kind() == reflect.Slice && field.IsNil() {
				field = reflect.MakeSlice(field.Type(), 0, 0)
			}
			setOwn(object, name, FromGo(rt, field.Interface()))
		}
		return object
	}
	return rt.ToValue(value)
}

// CopyData 复制脚本的普通对象与数组，包括其中嵌套的普通对象与数组，之后对原对象的修改不影响副本。函数、Date、Map 与类的实例等其他
// 对象不复制，仍引用原对象。
func CopyData(rt *goja.Runtime, value goja.Value) goja.Value {
	objectPrototype, arrayPrototype := rt.NewObject().Prototype(), rt.NewArray().Prototype()
	copies := map[*goja.Object]*goja.Object{} // 保留重复引用与循环引用
	var copyValue func(goja.Value) goja.Value
	copyValue = func(value goja.Value) goja.Value {
		source, ok := value.(*goja.Object)
		if !ok {
			return value
		}
		if target, ok := copies[source]; ok {
			return target
		}

		var target *goja.Object
		switch exportType := source.ExportType(); {
		case exportType == reflect.TypeFor[[]any]() && source.Prototype() == arrayPrototype:
			target = rt.NewArray()
			_ = target.Set("length", source.Get("length")) // 空位不是属性，不随下面的属性复制
		case exportType == reflect.TypeFor[map[string]any]() && source.ClassName() == "Object" &&
			(source.Prototype() == nil || source.Prototype() == objectPrototype):
			target = rt.NewObject()
		default:
			return source
		}
		copies[source] = target
		for _, key := range source.Keys() {
			setOwn(target, key, copyValue(source.Get(key)))
		}
		return target
	}
	return copyValue(value)
}

// setOwn 设置 object 自身的属性。Object.Set 会执行原型上的 setter，名为 __proto__ 的键会改变对象的原型。
func setOwn(object *goja.Object, name string, value goja.Value) {
	if err := object.DefineDataProperty(name, value, goja.FLAG_TRUE, goja.FLAG_TRUE, goja.FLAG_TRUE); err != nil {
		panic(err)
	}
}
