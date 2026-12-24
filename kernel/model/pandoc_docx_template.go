// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"archive/zip"
	"bytes"
	"io/fs"
	"os"
)

func appendPandocDocxTemplate(args []string, dir, template string, indent bool) ([]string, error) {
	if "" == template || hasPandocOption(args, "--reference-doc") {
		return args, nil
	}
	if !indent {
		var err error
		template, err = unindentedDocxTemplate(dir, template)
		if err != nil {
			return nil, err
		}
	}
	return append(args, "--reference-doc", template), nil
}

func unindentedDocxTemplate(dir, template string) (string, error) {
	src, err := zip.OpenReader(template)
	if err != nil {
		return "", err
	}
	defer src.Close()

	// 内置模板的 Body Text 继承 First Paragraph 的首行缩进，只在本次导出的副本中去掉它。
	const styles = "word/styles.xml"
	xml, err := fs.ReadFile(&src.Reader, styles)
	if err != nil {
		return "", err
	}
	xml = bytes.Replace(xml, []byte(`<w:ind w:firstLineChars="200" w:firstLine="480"/>`), nil, 1)

	dst, err := os.CreateTemp(dir, "reference-*.docx")
	if err != nil {
		return "", err
	}
	defer dst.Close()
	writer := zip.NewWriter(dst)
	for _, file := range src.File {
		if styles != file.Name {
			if err = writer.Copy(file); err != nil {
				return "", err
			}
		}
	}
	entry, err := writer.Create(styles)
	if err != nil {
		return "", err
	}
	if _, err = entry.Write(xml); err != nil {
		return "", err
	}
	if err = writer.Close(); err != nil {
		return "", err
	}
	return dst.Name(), nil
}
