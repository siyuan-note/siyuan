// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package filesys

import (
	"strings"
	"testing"

	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestParseRequestBlockDOM(t *testing.T) {
	engine := util.NewLute()
	validate := func(content string) error {
		_, err := ParseRequestBlockDOM(content, engine)
		return err
	}
	if err := validate(strings.Repeat("x", 1<<20)); nil != err {
		t.Fatalf("flat text within the limit was rejected: %v", err)
	}

	if err := validate(strings.Repeat("x", maxBlockDOMBytes+1)); errBlockDOMTooLarge != err {
		t.Fatalf("oversized content was not rejected: %v", err)
	}

	nested := strings.Repeat("<div>", maxBlockDOMDepth+1) + strings.Repeat("</div>", maxBlockDOMDepth+1)
	if err := validate(nested); errBlockDOMTooDeep != err {
		t.Fatalf("deeply nested content was not rejected: %v", err)
	}

	balanced := strings.Repeat("<div>", maxBlockDOMDepth) + "x" + strings.Repeat("</div>", maxBlockDOMDepth)
	if err := validate(balanced); nil != err {
		t.Fatalf("nesting at the limit was rejected: %v", err)
	}

	if err := validate(strings.Repeat("<br>", maxBlockDOMDepth*4)); nil != err {
		t.Fatalf("void elements were counted as nesting: %v", err)
	}

	if err := validate(strings.Repeat("<div/>", maxBlockDOMDepth+1)); errBlockDOMTooDeep != err {
		t.Fatalf("non-void HTML elements should count towards nesting: %v", err)
	}

	comment := "<!--" + strings.Repeat("<div>", maxBlockDOMDepth*4) + "-->"
	if err := validate(comment); nil != err {
		t.Fatalf("comment content was counted as nesting: %v", err)
	}

	document := "<div><p>text</p><p><span>inline</span></p></div>"
	if err := validate(document); nil != err {
		t.Fatalf("ordinary BlockDOM was rejected: %v", err)
	}
}
