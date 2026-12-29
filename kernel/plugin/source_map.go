// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/url"
	"path/filepath"
	"strings"

	"github.com/dop251/goja_nodejs/require"
)

// inlineSourceMap 是内联源映射的注释，引擎只识别脚本末尾单独一行的注释。
const inlineSourceMap = "//# sourceMappingURL=data:application/json"

// pluginModuleLoader 返回 require 的加载器，引擎也用它读取模块的源映射。
func pluginModuleLoader(p *KernelPlugin) require.SourceLoader {
	loadSource, loadSourceMap := pluginSourceLoader(p), pluginSourceMapLoader(p)
	return func(name string) ([]byte, error) {
		if filepath.Ext(name) == ".map" {
			return loadSourceMap(name)
		}
		source, err := loadSource(name)
		p.modules.Store(name, moduleSignature(source, err))
		if err != nil {
			return nil, err
		}
		return []byte(dropBrokenSourceMap(string(source))), nil
	}
}

// moduleSignature 返回模块文件内容的摘要，文件不存在或无法读取时为零值。
func moduleSignature(source []byte, err error) (signature [sha256.Size]byte) {
	if err == nil {
		signature = sha256.Sum256(source)
	}
	return
}

// modulesChanged 返回 require 读取过的文件是否已经变化，包括当时不存在的文件。文件暂时无法读取时视为没有变化。
func (p *KernelPlugin) modulesChanged() (changed bool) {
	load := pluginSourceLoader(p)
	p.modules.Range(func(name, signature any) bool {
		source, err := load(name.(string))
		changed = (err == nil || errors.Is(err, require.ModuleFileDoesNotExistError)) && moduleSignature(source, err) != signature
		return !changed
	})
	return
}

// pluginSourceMapLoader 返回源映射的加载器。源映射只能从插件目录加载，引擎忽略此处返回的所有错误。
// name 是 sourceMappingURL 以脚本名为基准解析后的 URL，路径中的特殊字符经过转义。
func pluginSourceMapLoader(p *KernelPlugin) require.SourceLoader {
	load := pluginSourceLoader(p)
	return func(name string) ([]byte, error) {
		path, err := url.PathUnescape(name)
		if err != nil {
			return nil, err
		}
		data, err := load(filepath.FromSlash(path))
		if err != nil {
			return nil, err
		}
		if isBrokenSourceMap(data) {
			return nil, require.ModuleFileDoesNotExistError
		}
		return data, nil
	}
}

// dropBrokenSourceMap 使脚本末尾有误的内联源映射不生效。在末尾加一行注释而不删除它，否则引擎会改用前面的另一个源映射。
func dropBrokenSourceMap(source string) string {
	start := strings.LastIndex(source, inlineSourceMap)
	if start < 0 || start > 0 && source[start-1] != '\n' {
		return source
	}
	line, rest, _ := strings.Cut(source[start:], "\n")
	if strings.Trim(rest, "\n})") != "" {
		return source
	}
	_, encoded, _ := strings.Cut(line, ",")
	if data, err := base64.StdEncoding.DecodeString(encoded); err != nil || !isBrokenSourceMap(data) {
		return source
	}
	return source + "\n//"
}

// isBrokenSourceMap 判断源映射是否引用了不存在的来源。引擎会忽略不能解析的源映射，但不检查引用，编译脚本或读取调用位置时会 panic。
func isBrokenSourceMap(data []byte) bool {
	type sourceMap struct {
		Sources  []string `json:"sources"`
		Mappings string   `json:"mappings"`
	}
	var parsed struct {
		sourceMap
		Sections []struct {
			Map *sourceMap `json:"map"`
		} `json:"sections"`
	}
	if err := json.Unmarshal(data, &parsed); err != nil {
		return false
	}
	if len(parsed.Sections) == 0 {
		return hasInvalidSource(parsed.Mappings, len(parsed.Sources))
	}
	for _, section := range parsed.Sections {
		if section.Map == nil || hasInvalidSource(section.Map.Mappings, len(section.Map.Sources)) {
			return true
		}
	}
	return false
}

// hasInvalidSource 按引擎的规则解码 mappings 中各段的来源序号：每五个字段中的第二个，是相对于前一个序号的 Base64 VLQ；没有该字段的段
// 沿用前一段的序号。
func hasInvalidSource(mappings string, sources int) bool {
	const digits = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
	source, field := int32(0), 0
	for i := 0; i < len(mappings); {
		if mappings[i] == ',' || mappings[i] == ';' {
			field = 0
			i++
			continue
		}
		value := int32(0)
		for shift, more := uint(0), true; more && i < len(mappings); i++ {
			digit := int32(max(strings.IndexByte(digits, mappings[i]), 0))
			value += (digit & 31) << shift
			shift += 5
			more = digit&32 != 0
		}
		if field++; field%5 == 2 {
			if value&1 != 0 {
				source -= value >> 1
			} else {
				source += value >> 1
			}
		}
		if next := i == len(mappings) || mappings[i] == ',' || mappings[i] == ';'; next && int(source) >= sources {
			return true
		}
	}
	return false
}
