// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/render"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func primaryRichTestDOM(content string) string {
	return `<div data-type="NodeParagraph" data-node-id="20000101000000-primary"><div contenteditable="true">` + content + `</div></div>`
}

func TestPrimaryRichEditingRejectsLegacyProjectionAndInvalidBlocks(t *testing.T) {
	value := &av.Value{Type: av.KeyTypeBlock, IsDetached: true, Block: &av.ValueBlock{Content: "**literal**"}}
	data, _ := json.Marshal(map[string]any{"block": map[string]any{"richBlockDOM": primaryRichTestDOM(`<span data-type="strong">rich</span>`)}})
	if err := prepareAttributeViewPrimaryRich(nil, value, nil, data, ""); err != nil {
		t.Fatal(err)
	}
	if value.Block.Content != "rich" || value.Block.Rich == nil {
		t.Fatal("missing source", value.Block)
	}
	before := value.Clone()
	canonical, _ := json.Marshal(map[string]any{"block": map[string]any{"rich": value.Block.Rich, "richBlockDOM": value.Block.RichBlockDOM}})
	if err := prepareAttributeViewPrimaryRich(nil, value.Clone(), before, canonical, ""); err != nil {
		t.Fatal("canonical response cannot be submitted", err)
	}
	mismatch, _ := json.Marshal(map[string]any{"block": map[string]any{"rich": value.Block.Rich, "richBlockDOM": primaryRichTestDOM("different")}})
	if err := prepareAttributeViewPrimaryRich(nil, value.Clone(), before, mismatch, ""); err == nil {
		t.Fatal("inconsistent source and DOM accepted")
	}
	updated := value.Clone()
	updated.Block.Content = "replacement"
	if err := prepareAttributeViewPrimaryRich(nil, updated, before, []byte(`{"block":{"content":"replacement"}}`), ""); err == nil {
		t.Fatal("legacy summary overwrote source")
	}
	if !reflect.DeepEqual(value.Block.Rich, before.Block.Rich) {
		t.Fatal("source mutated after rejection")
	}
	updated = value.Clone()
	invalid, _ := json.Marshal(map[string]any{"block": map[string]any{"richBlockDOM": `<div data-type="NodeTable"></div>`}})
	if err := prepareAttributeViewPrimaryRich(nil, updated, before, invalid, ""); err == nil {
		t.Fatal("unsupported table accepted")
	}
	updated = value.Clone()
	updated.Block.Rich = nil
	updated.Block.Content = "replacement"
	if err := prepareAttributeViewPrimaryRich(nil, updated, before, []byte(`{"block":{"content":"replacement","rich": null ,"richBlockDOM":null}}`), ""); err != nil || updated.Block.Rich != nil {
		t.Fatal("explicit plain replacement failed", err)
	}
}

func TestPrimaryRichCellUpdatePreservesIdentityAndRejectedSource(t *testing.T) {
	value := &av.Value{ID: "20261110000000-value00", KeyID: "20261110000000-key0000", BlockID: "20261110000000-row0000",
		Type: av.KeyTypeBlock, IsDetached: true, Block: &av.ValueBlock{Content: "original", Icon: "1f600"}}
	database := &av.AttributeView{ID: "20261110000000-av00000", KeyValues: []*av.KeyValues{{
		Key: &av.Key{ID: value.KeyID, Type: av.KeyTypeBlock}, Values: []*av.Value{value},
	}}}
	updated, err := updateAttributeViewValue(nil, database, value.KeyID, value.BlockID, map[string]any{
		"id": "other", "blockID": "other", "block": map[string]any{"richBlockDOM": primaryRichTestDOM(`<span data-type="strong">rich</span>`)},
	}, false)
	if err != nil || updated != value || value.ID != "20261110000000-value00" || value.BlockID != "20261110000000-row0000" ||
		value.Block.Rich == nil || value.Block.Content != "rich" || value.Block.Icon != "1f600" || !value.IsDetached {
		t.Fatal("rich update changed row identity or lost content", updated, err)
	}
	before, _ := json.Marshal(value)
	for _, block := range []map[string]any{
		{"content": "lossy replacement"},
		{"richBlockDOM": `<div data-type="NodeTable"></div>`},
		{"rich": map[string]any{"spec": 99, "format": "inline-ast", "content": "[]"}},
	} {
		if _, err = updateAttributeViewValue(nil, database, value.KeyID, value.BlockID, map[string]any{"block": block}, false); err == nil {
			t.Fatal("invalid update accepted", block)
		}
		after, _ := json.Marshal(value)
		if string(before) != string(after) {
			t.Fatal("rejected update mutated the stored value")
		}
	}
	if _, err = updateAttributeViewValue(nil, database, value.KeyID, value.BlockID,
		map[string]any{"block": map[string]any{"icon": "1f680"}}, false); err != nil || value.Block.Rich == nil || value.Block.Content != "rich" {
		t.Fatal("partial icon update lost source", err)
	}
	if _, err = updateAttributeViewValue(nil, database, value.KeyID, value.BlockID,
		map[string]any{"block": map[string]any{"content": "**literal**", "rich": nil}}, false); err != nil ||
		value.Block.Rich != nil || value.Block.Content != "**literal**" || value.Block.RichBlockDOM != "" {
		t.Fatal("explicit plain replacement failed", err)
	}
}

func TestPrimaryRichCanonicalResponseCanBeRestoredForTitleInlineElements(t *testing.T) {
	for _, html := range []string{
		`<span data-type="strong em">Styled</span><span data-type="code">code</span>`,
		`<span data-type="inline-math" data-subtype="math" data-content="x^2"></span>`,
		`<span class="img"><span><img src="assets/a.png" alt="image"></span></span>`,
		`<span data-type="a" data-href="assets/a.pdf">file</span>`,
		`<span data-type="block-ref" data-id="20261110000000-target0" data-subtype="d">Target</span>`,
	} {
		value := &av.Value{Type: av.KeyTypeBlock, IsDetached: true, Block: &av.ValueBlock{}}
		data, _ := json.Marshal(map[string]any{"block": map[string]any{"richBlockDOM": primaryRichTestDOM(html)}})
		if err := prepareAttributeViewPrimaryRich(nil, value, nil, data, ""); err != nil {
			t.Fatal(html, err)
		}
		canonical, _ := json.Marshal(value)
		if err := prepareAttributeViewPrimaryRich(nil, value.Clone(), value, canonical, ""); err != nil {
			t.Fatal("canonical source failed restoration", html, err)
		}
	}
}

func TestPrimaryRichCustomEmoji(t *testing.T) {
	const image = `<span class="img" data-type="img" contenteditable="false"><span><img src="/emojis/1/b3log.png" data-src="/emojis/1/b3log.png" alt="1/b3log" title="1/b3log"></span></span>`
	value := &av.Value{Type: av.KeyTypeBlock, IsDetached: true, Block: &av.ValueBlock{}}
	data, _ := json.Marshal(map[string]any{"block": map[string]any{"richBlockDOM": primaryRichTestDOM(image)}})
	if err := prepareAttributeViewPrimaryRich(nil, value, nil, data, ""); err != nil {
		t.Fatal(err)
	}
	if value.Block.Rich == nil || value.Block.Rich.Content != `![1/b3log](/emojis/1/b3log.png "1/b3log")` {
		t.Fatalf("unexpected emoji source: %+v", value.Block.Rich)
	}
	text := &av.ValueText{Rich: &av.ValueTextRich{Spec: av.ValueTextRichSpec, Format: av.ValueTextRichFormatKramdown, Content: value.Block.Rich.Content}}
	if err := text.NormalizeRichContent(); err != nil {
		t.Fatal(err)
	}
	if text.Rich.Content != value.Block.Rich.Content || text.Content != value.Block.Content {
		t.Fatalf("text and primary emoji projections differ: %+v, %+v", text, value.Block)
	}
}

func TestPrimaryRichDynamicStylesRefreshAndStaticContentSurvives(t *testing.T) {
	engine := util.NewLute()
	paragraph := engine.BlockDOM2Tree(primaryRichTestDOM(`<span data-type="strong">same</span>`)).Root.FirstChild
	paragraph.ID = "20261110000000-source0"
	value := &av.Value{Type: av.KeyTypeBlock, Block: &av.ValueBlock{ID: paragraph.ID, Content: "same", RefSubtype: av.BlockRefSubtypeDynamic}}
	if !refreshAttributeViewPrimarySource(value, paragraph, "database") || value.Block.Rich == nil {
		t.Fatal("dynamic source missing")
	}
	first := value.Block.Rich.Content
	second := engine.BlockDOM2Tree(primaryRichTestDOM(`<span data-type="em">same</span>`)).Root.FirstChild
	second.ID = paragraph.ID
	if !refreshAttributeViewPrimarySource(value, second, "database") || value.Block.Content != "same" || first == value.Block.Rich.Content {
		t.Fatal("style-only change ignored")
	}
	value.Block.RefSubtype = av.BlockRefSubtypeStatic
	paragraph.SetIALAttr(av.NodeAttrViewStaticText+"-database", "same")
	static := value.Block.Rich.Content
	if refreshAttributeViewPrimarySource(value, paragraph, "database") {
		t.Fatal("static source changed through a source update")
	}
	if value.Block.Rich.Content != static {
		t.Fatal("static source overwritten")
	}
	value.Block.Rich = nil
	value.Block.RefSubtype = av.BlockRefSubtypeDynamic
	paragraph.RemoveIALAttr(av.NodeAttrViewStaticText + "-database")
	if !refreshAttributeViewPrimarySource(value, paragraph, "database") {
		t.Fatal("dynamic source not restored")
	}
}

func TestPrimaryRichStaticSoftBreakSurvivesRepeatedRefresh(t *testing.T) {
	for _, ending := range []string{"<br>next", "<br>next<br>", "\nnext\n"} {
		t.Run(ending, func(t *testing.T) {
			html := `<span data-type="strong">bold</span> <span data-type="a" data-href="https://example.com">link</span> <span data-type="code">code</span>` + ending
			value := &av.Value{Type: av.KeyTypeBlock, Block: &av.ValueBlock{ID: "20261110000000-source0", RefSubtype: av.BlockRefSubtypeStatic}}
			data, _ := json.Marshal(map[string]any{"block": map[string]any{"rich": nil, "richBlockDOM": primaryRichTestDOM(html)}})
			if err := prepareAttributeViewPrimaryRich(nil, value, nil, data, ""); err != nil {
				t.Fatal(err)
			}
			if value.Block.Rich == nil {
				t.Fatal("fixture lost rich source")
			}
			source := *value.Block.Rich
			content := value.Block.Content
			paragraph := util.NewLute().BlockDOM2Tree(primaryRichTestDOM("original")).Root.FirstChild
			paragraph.ID = value.Block.ID
			value.Block.Content = strings.TrimSpace(value.Block.Content)
			paragraph.SetIALAttr(av.NodeAttrViewStaticText+"-database", util.EscapeHTML(value.Block.Content))
			for i := 0; i < 2; i++ {
				refreshAttributeViewPrimarySource(value, paragraph, "database")
				if !reflect.DeepEqual(value.Block.Rich, &source) || value.Block.Content != content || value.Block.RichBlockDOM == "" {
					t.Fatalf("refresh %d lost rich source: content=%q, expected=%q, rich=%+v", i+1, value.Block.Content, content, value.Block.Rich)
				}
			}
			paragraph.SetIALAttr(av.NodeAttrViewStaticText+"-database", "external replacement")
			refreshAttributeViewPrimarySource(value, paragraph, "database")
			if value.Block.Rich != nil || value.Block.RichBlockDOM != "" || value.Block.Content != "external replacement" {
				t.Fatal("external static text replacement did not clear stale rich source")
			}
		})
	}
}

func TestPrimaryRichAssetsReferencesExportAndHistory(t *testing.T) {
	engine := util.NewLute()
	tree := engine.BlockDOM2Tree(primaryRichTestDOM(`<span data-type="a" data-href="assets/a.pdf">file</span><span data-type="block-ref" data-id="20261110000000-target0" data-subtype="d">Target</span>`))
	source, err := render.NewDocumentTitle(tree.Root.FirstChild)
	if err != nil {
		t.Fatal(err)
	}
	value := &av.Value{Type: av.KeyTypeBlock, BlockID: "row", Block: &av.ValueBlock{Rich: av.PrimaryRichFromTitle(source)}}
	if err = value.Block.NormalizeRichContent(); err != nil {
		t.Fatal(err)
	}
	assets := getAttributeViewValueAssetsLinkDests(value, false)
	if len(assets) != 1 || assets[0] != "assets/a.pdf" {
		t.Fatal(assets)
	}
	database := &av.AttributeView{KeyValues: []*av.KeyValues{{Key: &av.Key{Type: av.KeyTypeBlock}, Values: []*av.Value{value}}}}
	if ids := attributeViewRichTextRefDefIDs(database); len(ids) != 1 || ids[0] != "20261110000000-target0" {
		t.Fatal(ids)
	}
	cell := &ast.Node{Type: ast.NodeTableCell}
	if err = appendAttributeViewPrimaryRichExport(cell, value, false); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(cell.FirstChild.Tokens), "assets/a.pdf") {
		t.Fatal("export lost asset link")
	}
	before, _ := json.Marshal(database)
	value.Block.Rich = &av.ValuePrimaryRich{Spec: source.Spec, Format: "inline-ast", Content: strings.ReplaceAll(source.Content, "file", "changed")}
	after, _ := json.Marshal(database)
	if docDiffAttributeViewSignature(before) == docDiffAttributeViewSignature(after) {
		t.Fatal("history omitted primary source")
	}
}

func TestPrimaryRichAutomationPatchesRetainCanonicalSourceAndExplicitPlainReplacement(t *testing.T) {
	paragraph := util.NewLute().BlockDOM2Tree(primaryRichTestDOM(`<span data-type="strong">Rich</span>`)).Root.FirstChild
	value := &av.Value{Type: av.KeyTypeBlock, IsDetached: true, Block: &av.ValueBlock{Rich: attributeViewNodePrimaryRich(paragraph)}}
	if err := value.Block.NormalizeRichContent(); err != nil {
		t.Fatal(err)
	}
	patch := automationValuePatch(value)
	data, _ := json.Marshal(patch)
	if strings.Contains(string(data), "richBlockDOM") || !strings.Contains(string(data), "inline-ast") {
		t.Fatal("automation undo omitted source or included runtime DOM", string(data))
	}
	updated := value.Clone()
	if err := prepareAttributeViewPrimaryRich(nil, updated, value, data, ""); err != nil || updated.Block.Rich == nil {
		t.Fatal("automation undo source rejected", err)
	}
	value.Block.Rich, value.Block.RichBlockDOM, value.Block.Content = nil, "", "plain"
	data, _ = json.Marshal(automationValuePatch(value))
	if !strings.Contains(string(data), `"rich":null`) {
		t.Fatal("automation plain replacement omitted explicit source clearing", string(data))
	}
}

func TestPrimaryBlockRichEditingStaticBindingAndExport(t *testing.T) {
	const refID = "20261110000000-target0"
	dom := primaryRichTestDOM("first") + primaryRichTestDOM("") + primaryRichTestDOM(`<span data-type="a" data-href="assets/a.pdf">file</span><span data-type="block-ref" data-id="`+refID+`" data-subtype="d">Target</span>`)
	for _, detached := range []bool{false, true} {
		value := &av.Value{Type: av.KeyTypeBlock, IsDetached: detached, Block: &av.ValueBlock{ID: "20261110000000-source0", RefSubtype: av.BlockRefSubtypeStatic}}
		data, _ := json.Marshal(map[string]any{"block": map[string]any{"richBlockDOM": dom}})
		if err := prepareAttributeViewPrimaryRich(nil, value, nil, data, ""); err != nil {
			t.Fatal(err)
		}
		if value.Block.Rich == nil || value.Block.Rich.Format != "kramdown" || !strings.Contains(value.Block.Content, "first\n\nfileTarget") {
			t.Fatal("multiple paragraphs lost", value.Block)
		}
		before, _ := json.Marshal(value.Block.Rich)
		canonical, _ := json.Marshal(value)
		if err := prepareAttributeViewPrimaryRich(nil, value.Clone(), value, canonical, ""); err != nil {
			t.Fatal("canonical multi-block response rejected", err)
		}
		origin := util.NewLute().BlockDOM2Tree(primaryRichTestDOM("original document")).Root.FirstChild
		origin.ID = value.Block.ID
		origin.SetIALAttr(av.NodeAttrViewStaticText+"-database", util.EscapeHTML(value.Block.Content))
		refreshAttributeViewPrimarySource(value, origin, "database")
		after, _ := json.Marshal(value.Block.Rich)
		if string(before) != string(after) || origin.Content() != "original document" {
			t.Fatal("static binding changed source or document")
		}
		assets := getAttributeViewValueAssetsLinkDests(value, false)
		if len(assets) != 1 || assets[0] != "assets/a.pdf" {
			t.Fatal("later block resource missing", assets)
		}
		database := &av.AttributeView{KeyValues: []*av.KeyValues{{Key: &av.Key{Type: av.KeyTypeBlock}, Values: []*av.Value{value}}}}
		if ids := attributeViewRichTextRefDefIDs(database); len(ids) != 1 || ids[0] != refID {
			t.Fatal("later block reference missing", ids)
		}
		for _, richCells := range []bool{false, true} {
			cell := &ast.Node{Type: ast.NodeTableCell}
			if err := appendAttributeViewPrimaryRichExport(cell, value, richCells); err != nil {
				t.Fatal(err)
			}
			if richCells {
				if cell.FirstChild == cell.LastChild {
					t.Fatal("export dropped later paragraphs")
				}
			} else if !strings.Contains(string(cell.FirstChild.Tokens), "assets/a.pdf") || !strings.Contains(string(cell.FirstChild.Tokens), "first") {
				t.Fatal("markdown export omitted content")
			}
		}
	}
}
