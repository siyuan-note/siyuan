// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package sql

import (
	"strings"
	"testing"
)

func TestTemplateFieldOutputLimit(t *testing.T) {
	for _, source := range []string{
		`.action{repeat 2000000 "a"}`,
		`.action{range until 5000000}x.action{end}`,
		`.action{range untilStep 0 5000000 1}x.action{end}`,
		`.action{range until 400000}abcd.action{end}`,
	} {
		tpl, err := compileTemplateField(source)
		if err != nil {
			t.Fatalf("compile %q: %v", source, err)
		}
		if _, err = executeTemplateData(tpl, map[string]any{}); err == nil || !strings.Contains(err.Error(), "template output exceeds") {
			t.Errorf("execute %q: err = %v, want output limit error", source, err)
		}
	}

	tpl, err := compileTemplateField(`.action{repeat 3 "ab"}-.action{range until 3}.action{.}.action{end}-.action{range untilStep 0 6 2}.action{.}.action{end}`)
	if err != nil {
		t.Fatal(err)
	}
	got, err := executeTemplateData(tpl, map[string]any{})
	if err != nil || got != "ababab-012-024" {
		t.Errorf("small template = %q, %v", got, err)
	}
}
