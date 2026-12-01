// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import "testing"

func TestEscapeCSVFormula(t *testing.T) {
	for in, want := range map[string]string{
		"":                        "",
		"plain":                   "plain",
		"=HYPERLINK(\"x\",\"y\")": "'=HYPERLINK(\"x\",\"y\")",
		"+1+cmd":                  "'+1+cmd",
		"-2+3":                    "'-2+3",
		"@SUM(A1)":                "'@SUM(A1)",
		"\t=1":                    "'\t=1",
		"-42":                     "-42",
		"+3.5":                    "+3.5",
		"a=b":                     "a=b",
	} {
		if got := escapeCSVFormula(in); got != want {
			t.Errorf("escapeCSVFormula(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestTemplateUsesQueryFuncs(t *testing.T) {
	for content, want := range map[string]bool{
		`.action{range querySQL "select content from blocks"}.action{end}`: true,
		`.action{(queryBlocks "select * from blocks").Content}`:            true,
		`.action{(getBlock .id).Content}`:                                  true,
		`.action{querySpans "select * from spans"}`:                        true,
		`.action{.name} .action{upper .name}`:                              false,
		`.action{.querySQLCount}`:                                          false,
	} {
		if got := templateUsesQueryFuncs(content); got != want {
			t.Errorf("templateUsesQueryFuncs(%q) = %v, want %v", content, got, want)
		}
	}
}
