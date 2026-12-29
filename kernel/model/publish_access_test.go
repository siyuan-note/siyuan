// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestFilterLocalStorageByPublishAccess(t *testing.T) {
	localStorage := map[string]any{
		"local-closed-tabs": []any{
			map[string]any{
				"title": "private-document-title",
				"children": map[string]any{
					"rootId": "20260729000000-private",
				},
			},
		},
		"local-searchkeys": map[string]any{
			"keys":        []any{"private-search-term"},
			"replaceKeys": []any{"private-replace-term"},
		},
		"future-private-key": "future-private-value",
	}

	filtered := FilterLocalStorageByPublishAccess(localStorage)
	if len(filtered) != 0 {
		t.Fatalf("publish reader received local storage data: %#v", filtered)
	}
	if len(localStorage) != 3 {
		t.Fatalf("filter modified the input local storage: %#v", localStorage)
	}
	searchKeys := localStorage["local-searchkeys"].(map[string]any)
	if len(searchKeys["keys"].([]any)) != 1 || len(searchKeys["replaceKeys"].([]any)) != 1 {
		t.Fatalf("filter modified nested input local storage: %#v", searchKeys)
	}
}

func TestPublishAccessClearsRenderedContentWithInaccessibleDependencies(t *testing.T) {
	const itemID = "20260828000000-item001"
	templates := []string{
		".action{.Secret_raw}",
		`.action{index .id_mod "secret"}`,
		`.action{index .id_mod_raw "secret"}`,
		`.action{index .id_mod (printf "%s" "secret")}`,
	}
	for _, renderTemplate := range templates {
		t.Run(renderTemplate, func(t *testing.T) {
			secretKey := &av.Key{ID: "secret", Name: "Secret", Type: av.KeyTypeRelation}
			visibleKey := &av.Key{
				ID: "visible", Name: "Visible", Type: av.KeyTypeText, RenderTemplate: renderTemplate,
			}
			attrView := &av.AttributeView{ID: "attribute-view", KeyValues: []*av.KeyValues{
				{Key: secretKey},
				{Key: visibleKey},
			}}
			original := &av.Value{
				KeyID: visibleKey.ID, BlockID: itemID, Type: av.KeyTypeText,
				Text: &av.ValueText{Content: "stored"}, RenderedContent: "private rendered content",
			}
			baseValue := &av.BaseValue{Value: original}
			filter := &attributeViewPublishAccessFilter{}

			filter.filterBaseValue(attrView, itemID, baseValue)

			if "" != baseValue.Value.RenderedContent {
				t.Fatalf("published value exposed inaccessible rendered content: %+v", baseValue.Value)
			}
			if "private rendered content" != original.RenderedContent {
				t.Fatal("publish filtering changed the cached source value")
			}
		})
	}
}

func TestAssetPathFromDataRelativePath(t *testing.T) {
	const boxID = "20260806000000-box0001"
	tests := []struct {
		name          string
		relativePath  string
		wantAssetPath string
		wantBoxID     string
		wantOK        bool
	}{
		{name: "global asset", relativePath: "assets/image.png", wantAssetPath: "assets/image.png", wantOK: true},
		{name: "global nested asset", relativePath: "assets/images/image.png", wantAssetPath: "assets/images/image.png", wantOK: true},
		{name: "notebook asset", relativePath: boxID + "/assets/image.png", wantAssetPath: "assets/image.png", wantBoxID: boxID, wantOK: true},
		{name: "document asset", relativePath: boxID + "/20260806000001-doc0001/assets/image.png", wantAssetPath: "assets/image.png", wantBoxID: boxID, wantOK: true},
		{name: "nested document asset", relativePath: boxID + "/20260806000001-doc0001/20260806000002-doc0002/assets/images/image.png", wantAssetPath: "assets/images/image.png", wantBoxID: boxID, wantOK: true},
		{name: "nested assets directory", relativePath: boxID + "/20260806000001-doc0001/assets/images/assets/image.png", wantAssetPath: "assets/images/assets/image.png", wantBoxID: boxID, wantOK: true},
		{name: "notebook directory", relativePath: boxID + "/assets"},
		{name: "document", relativePath: boxID + "/20260806000001-doc0001.sy"},
		{name: "non-notebook asset", relativePath: "storage/assets/image.png"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			assetPath, actualBoxID, ok := AssetPathFromDataRelativePath(test.relativePath)
			if assetPath != test.wantAssetPath || actualBoxID != test.wantBoxID || ok != test.wantOK {
				t.Fatalf("AssetPathFromDataRelativePath(%q) = [%q, %q, %v], want [%q, %q, %v]",
					test.relativePath, assetPath, actualBoxID, ok, test.wantAssetPath, test.wantBoxID, test.wantOK)
			}
		})
	}
}

func TestCheckBlockTreeAccessableByPublishAccess(t *testing.T) {
	const (
		boxID             = "20260721000000-boxid01"
		docID             = "20260721000001-docid01"
		protectedPassword = "password"
	)
	bt := &treenode.BlockTree{
		ID:    docID,
		BoxID: boxID,
		Path:  "/" + docID + ".sy",
	}
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/", nil)

	if status := GetBlockTreePublishAccessStatus(c, PublishAccess{{ID: docID, Disable: true}}, bt); status != PublishAccessDenied {
		t.Fatalf("publish-disabled document status = %d, want denied", status)
	}
	if checkBlockTreeAccessableByPublishAccess(c, PublishAccess{{ID: docID, Disable: true}}, bt) {
		t.Fatal("publish-disabled document should not be accessible")
	}

	protectedAccess := PublishAccess{{ID: docID, Visible: true, Password: protectedPassword}}
	if status := GetBlockTreePublishAccessStatus(c, protectedAccess, bt); status != PublishAccessPasswordRequired {
		t.Fatalf("password-protected document status = %d, want password required", status)
	}
	if checkBlockTreeAccessableByPublishAccess(c, protectedAccess, bt) {
		t.Fatal("password-protected document should not be accessible without authorization")
	}

	c.Request.AddCookie(&http.Cookie{
		Name:  "publish-auth-" + docID,
		Value: PublishAuthCookieValue(docID, protectedPassword),
	})
	if status := GetBlockTreePublishAccessStatus(c, protectedAccess, bt); status != PublishAccessAllowed {
		t.Fatalf("authorized document status = %d, want allowed", status)
	}
	if !checkBlockTreeAccessableByPublishAccess(c, protectedAccess, bt) {
		t.Fatal("password-protected document should be accessible after authorization")
	}

	if !checkBlockTreeAccessableByPublishAccess(c, PublishAccess{{ID: docID, Visible: false}}, bt) {
		t.Fatal("hidden document should remain directly accessible")
	}
}

func TestFilterContentByPublishAccessWithStatus(t *testing.T) {
	const (
		boxID    = "20260806000010-box0010"
		docID    = "20260806000011-doc0010"
		password = "password"
		content  = `<div data-node-id="20260806000012-block10">private content</div>`
	)

	oldConf := Conf
	Conf = NewAppConf()
	t.Cleanup(func() {
		Conf = oldConf
	})

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/", nil)
	protectedAccess := PublishAccess{{ID: docID, Visible: true, Password: password}}
	filtered, status := FilterContentByPublishAccessWithStatus(c, protectedAccess, boxID, "/"+docID+".sy", content, false)
	if status != PublishAccessPasswordRequired || filtered == content || strings.Contains(filtered, "private content") {
		t.Fatalf("unexpected protected content filter result: status=%d, content=%q", status, filtered)
	}

	c.Request.AddCookie(&http.Cookie{
		Name:  "publish-auth-" + docID,
		Value: PublishAuthCookieValue(docID, password),
	})
	filtered, status = FilterContentByPublishAccessWithStatus(c, protectedAccess, boxID, "/"+docID+".sy", content, false)
	if status != PublishAccessAllowed || filtered != content {
		t.Fatalf("unexpected authorized content filter result: status=%d, content=%q", status, filtered)
	}

	filtered, status = FilterContentByPublishAccessWithStatus(c, PublishAccess{{ID: docID, Disable: true}}, boxID,
		"/"+docID+".sy", content, false)
	if status != PublishAccessDenied || strings.Contains(filtered, "private content") {
		t.Fatalf("unexpected disabled content filter result: status=%d, content=%q", status, filtered)
	}
}

func TestFilterBlockTreesByPublishAccess(t *testing.T) {
	const (
		boxID             = "20260729000000-boxid01"
		publicID          = "20260729000001-public1"
		protectedID       = "20260729000002-protect"
		hiddenID          = "20260729000003-hidden1"
		privateID         = "20260729000004-private"
		forbiddenID       = "20260729000005-forbid"
		inconsistentID    = "20260729000006-invalid"
		protectedParentID = "20260729000007-parent1"
		protectedChildID  = "20260729000008-child01"
		protectedPassword = "protected-password"
		privatePassword   = "private-password"
	)

	oldDataDir := util.DataDir
	util.DataDir = t.TempDir()
	invalidateEncryptedPublishAccessCache()
	t.Cleanup(func() {
		util.DataDir = oldDataDir
		invalidateEncryptedPublishAccessCache()
	})

	newBlockTree := func(id, blockPath string) *treenode.BlockTree {
		return &treenode.BlockTree{
			ID:    id,
			BoxID: boxID,
			Path:  blockPath,
		}
	}
	blockTrees := map[string]*treenode.BlockTree{
		publicID:           newBlockTree(publicID, "/"+publicID+".sy"),
		protectedID:        newBlockTree(protectedID, "/"+protectedID+".sy"),
		hiddenID:           newBlockTree(hiddenID, "/"+hiddenID+".sy"),
		privateID:          newBlockTree(privateID, "/"+privateID+".sy"),
		forbiddenID:        newBlockTree(forbiddenID, "/"+forbiddenID+".sy"),
		inconsistentID:     newBlockTree(inconsistentID, "/"+inconsistentID+".sy"),
		protectedChildID:   newBlockTree(protectedChildID, "/"+protectedParentID+"/"+protectedChildID+".sy"),
		"missing-block-id": nil,
	}
	publishAccess := PublishAccess{
		{ID: protectedID, Visible: true, Password: protectedPassword},
		{ID: hiddenID, Visible: false},
		{ID: privateID, Visible: false, Password: privatePassword},
		{ID: forbiddenID, Visible: false, Disable: true},
		{ID: inconsistentID, Visible: true, Disable: true},
		{ID: protectedParentID, Visible: true, Password: protectedPassword},
	}
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/", nil)

	filtered := filterBlockTreesByPublishAccess(c, publishAccess, blockTrees)
	if len(filtered) != 1 || filtered[publicID] == nil {
		t.Fatalf("unauthorized publish reader received unexpected block trees: %+v", filtered)
	}

	c.Request.AddCookie(&http.Cookie{
		Name:  "publish-auth-" + protectedID,
		Value: PublishAuthCookieValue(protectedID, protectedPassword),
	})
	c.Request.AddCookie(&http.Cookie{
		Name:  "publish-auth-" + protectedParentID,
		Value: PublishAuthCookieValue(protectedParentID, protectedPassword),
	})
	c.Request.AddCookie(&http.Cookie{
		Name:  "publish-auth-" + privateID,
		Value: PublishAuthCookieValue(privateID, privatePassword),
	})

	filtered = filterBlockTreesByPublishAccess(c, publishAccess, blockTrees)
	if len(filtered) != 3 || filtered[publicID] == nil || filtered[protectedID] == nil || filtered[protectedChildID] == nil {
		t.Fatalf("authorized publish reader received unexpected block trees: %+v", filtered)
	}
}

func TestFilterAttributeViewBacklinksByPublishAccess(t *testing.T) {
	const (
		boxID         = "20260730140000-box0001"
		targetDocID   = "20260730140001-target1"
		sourceDocID   = "20260730140002-source1"
		targetAvID    = "20260730140003-targeta"
		sourceAvID    = "20260730140004-sourcea"
		sourceItemID  = "20260730140005-sourcei"
		targetItemID  = "20260730140006-targeti"
		relationKeyID = "20260730140007-relkey1"
		mirrorID      = "20260730140008-mirror1"
	)

	oldDataDir := util.DataDir
	oldBlockTreeDBPath := util.BlockTreeDBPath
	util.DataDir = t.TempDir()
	util.BlockTreeDBPath = filepath.Join(util.DataDir, "blocktree.db")
	treenode.InitBlockTree(true)
	invalidateEncryptedPublishAccessCache()
	t.Cleanup(func() {
		treenode.CloseDatabase()
		util.DataDir = oldDataDir
		util.BlockTreeDBPath = oldBlockTreeDBPath
		invalidateEncryptedPublishAccessCache()
		if "" != oldBlockTreeDBPath {
			treenode.InitBlockTree(false)
		}
	})

	targetTree := treenode.NewTree(boxID, "/"+targetDocID+".sy", "/Target", "Target")
	sourceTree := treenode.NewTree(boxID, "/"+sourceDocID+".sy", "/Source", "Source")
	mirror := &ast.Node{Type: ast.NodeAttributeView, ID: mirrorID}
	sourceTree.Root.AppendChild(mirror)
	treenode.UpsertBlockTree(targetTree)
	treenode.UpsertBlockTree(sourceTree)
	av.UpsertBlockRel(targetAvID, targetDocID)

	newBacklinks := func() *AttributeViewBacklinks {
		return &AttributeViewBacklinks{
			Total: 1,
			Items: []*AttributeViewBacklink{{
				AvID:       sourceAvID,
				BlockIDs:   []string{sourceDocID},
				ItemID:     sourceItemID,
				IsDetached: true,
				Relations: []*AttributeViewBacklinkRelation{{
					KeyID:        relationKeyID,
					TargetAvID:   targetAvID,
					TargetItemID: targetItemID,
				}},
			}},
		}
	}
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/", nil)

	tests := []struct {
		name          string
		publishAccess PublishAccess
		expectedTotal int
	}{
		{
			name:          "public source",
			expectedTotal: 1,
		},
		{
			name:          "hidden source",
			publishAccess: PublishAccess{{ID: sourceDocID, Visible: false}},
			expectedTotal: 0,
		},
		{
			name:          "disabled source with inconsistent visibility",
			publishAccess: PublishAccess{{ID: sourceDocID, Visible: true, Disable: true}},
			expectedTotal: 0,
		},
		{
			name:          "hidden target filtered from backlink relations",
			publishAccess: PublishAccess{{ID: targetDocID, Visible: false}},
			expectedTotal: 0,
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			filtered := FilterAttributeViewBacklinksByPublishAccess(c, test.publishAccess, newBacklinks())
			if filtered.Total != test.expectedTotal || len(filtered.Items) != test.expectedTotal {
				t.Fatalf("unexpected attribute view backlinks: %+v", filtered)
			}
		})
	}
	t.Run("only readable mirror IDs are returned", func(t *testing.T) {
		backlinks := newBacklinks()
		backlink := backlinks.Items[0]
		backlink.BlockIDs = []string{mirrorID, sourceDocID}
		backlink.DatabaseBlockID = mirrorID
		for _, access := range []PublishAccess{
			{{ID: mirrorID, Visible: true, Disable: true}},
			{{ID: mirrorID, Visible: true, Password: "mirror password"}},
		} {
			filtered := FilterAttributeViewBacklinksByPublishAccess(c, access, backlinks)
			if filtered.Total != 1 || len(filtered.Items) != 1 {
				t.Fatalf("visible mirror was lost: %+v", filtered)
			}
			item := filtered.Items[0]
			if item.DatabaseBlockID != sourceDocID || len(item.BlockIDs) != 1 || item.BlockIDs[0] != sourceDocID || item.DatabasePath != sourceTree.HPath {
				t.Fatalf("unexpected filtered mirrors: %+v", item)
			}
		}
		if backlink.DatabaseBlockID != mirrorID || len(backlink.BlockIDs) != 2 {
			t.Fatalf("source backlinks were mutated: %+v", backlink)
		}
	})
}

func TestFilterBlockAttributeViewKeysByPublishAccess(t *testing.T) {
	const (
		boxID      = "20260730150000-box0002"
		publicID   = "20260730150001-public2"
		hiddenID   = "20260730150002-hidden2"
		disabledID = "20260730150003-disable"
	)

	oldBlockTreeDBPath := util.BlockTreeDBPath
	setupAttributeViewValidationTest(t)
	util.DataDir = t.TempDir()
	util.BlockTreeDBPath = filepath.Join(util.DataDir, "blocktree.db")
	treenode.InitBlockTree(true)
	invalidateEncryptedPublishAccessCache()
	t.Cleanup(func() {
		treenode.CloseDatabase()
		util.BlockTreeDBPath = oldBlockTreeDBPath
		invalidateEncryptedPublishAccessCache()
		if "" != oldBlockTreeDBPath {
			treenode.InitBlockTree(false)
		}
	})

	for _, id := range []string{publicID, hiddenID, disabledID} {
		tree := treenode.NewTree(boxID, "/"+id+".sy", "/"+id, id)
		treenode.UpsertBlockTree(tree)
	}

	newKeys := func(avID, blockID string) *BlockAttributeViewKeys {
		attrView := av.NewAttributeView(avID)
		attrView.Name = avID
		blockKey := attrView.GetBlockKey()
		textKey := av.NewKey(ast.NewNodeID(), "Text", "", av.KeyTypeText)
		rowID := ast.NewNodeID()
		attrView.GetBlockKeyValues().Values = []*av.Value{{
			ID: ast.NewNodeID(), KeyID: blockKey.ID, BlockID: rowID, Type: av.KeyTypeBlock,
			Block: &av.ValueBlock{ID: blockID, Content: "row"},
		}}
		attrView.KeyValues = append(attrView.KeyValues, &av.KeyValues{
			Key: textKey,
			Values: []*av.Value{{
				ID: ast.NewNodeID(), KeyID: textKey.ID, BlockID: rowID, Type: av.KeyTypeText,
				Text: &av.ValueText{Content: "text-" + blockID},
			}},
		})
		if err := av.SaveAttributeView(attrView); nil != err {
			t.Fatal(err)
		}
		return newTestBlockAttributeViewKeys(attrView, []string{blockID}, rowID)
	}

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/", nil)

	tests := []struct {
		name          string
		publishAccess PublishAccess
		expectedAvIDs []string
	}{
		{
			name:          "public only",
			expectedAvIDs: []string{"20260730150004-aav0002", "20260730150006-aav0003", "20260730150008-aav0004"},
		},
		{
			name:          "hidden filtered",
			publishAccess: PublishAccess{{ID: hiddenID, Visible: false}},
			expectedAvIDs: []string{"20260730150004-aav0002", "20260730150008-aav0004"},
		},
		{
			name:          "disabled filtered",
			publishAccess: PublishAccess{{ID: disabledID, Visible: true, Disable: true}},
			expectedAvIDs: []string{"20260730150004-aav0002", "20260730150006-aav0003"},
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			input := []*BlockAttributeViewKeys{
				newKeys("20260730150004-aav0002", publicID),
				newKeys("20260730150006-aav0003", hiddenID),
				newKeys("20260730150008-aav0004", disabledID),
			}
			filtered := FilterBlockAttributeViewKeysByPublishAccess(c, test.publishAccess, input)
			if len(filtered) != len(test.expectedAvIDs) {
				t.Fatalf("unexpected block attribute view keys: %+v", filtered)
			}
			for i, blockAttributeViewKey := range filtered {
				if blockAttributeViewKey.AvID != test.expectedAvIDs[i] {
					t.Fatalf("unexpected block attribute view keys: %+v", filtered)
				}
				if 2 != len(blockAttributeViewKey.KeyValues) {
					t.Fatalf("unexpected block attribute view key values: %+v", blockAttributeViewKey.KeyValues)
				}
				if 1 != len(blockAttributeViewKey.CustomColors) || 15 != blockAttributeViewKey.CustomColors[0].Index {
					t.Fatalf("attribute view custom colors were not preserved: %+v", blockAttributeViewKey.CustomColors)
				}
				for _, keyValues := range blockAttributeViewKey.KeyValues {
					if 1 != len(keyValues.Values) {
						t.Fatalf("unexpected block attribute view key value count: %+v", keyValues)
					}
				}
			}
		})
	}
}

func newTestBlockAttributeViewKeys(attrView *av.AttributeView, blockIDs []string, itemID string) *BlockAttributeViewKeys {
	keyValues := []*av.KeyValues{}
	for _, sourceKeyValues := range attrView.KeyValues {
		itemKeyValues := &av.KeyValues{Key: sourceKeyValues.Key}
		for _, value := range sourceKeyValues.Values {
			if value.BlockID == itemID {
				itemKeyValues.Values = append(itemKeyValues.Values, value)
			}
		}
		if 0 < len(itemKeyValues.Values) {
			keyValues = append(keyValues, itemKeyValues)
		}
	}
	return &BlockAttributeViewKeys{
		AvID:   attrView.ID,
		AvName: attrView.Name,
		CustomColors: []*av.AttributeViewCustomColor{{
			Index: 15,
			AttributeViewColor: av.AttributeViewColor{
				Light: av.AttributeViewColorTheme{Color: "#010203", BackgroundColor: "#040506"},
				Dark:  av.AttributeViewColorTheme{Color: "#070809", BackgroundColor: "#0a0b0c"},
			},
		}},
		BlockIDs:  blockIDs,
		KeyValues: keyValues,
	}
}

func TestFilterBlockAttributeViewKeysByPublishAccessRemovesForbiddenRowValues(t *testing.T) {
	const (
		boxID                = "20260821000000-box0001"
		avBlockID            = "20260821000001-avblock"
		publicDocID          = "20260821000002-publicd"
		forbiddenDocID       = "20260821000003-forbidd"
		targetAvBlockID      = "20260821000004-tavbloc"
		targetPublicDocID    = "20260821000005-tpubdoc"
		targetForbiddenDocID = "20260821000006-tforbid"
		sourceAvID           = "20260821000007-sourcea"
		targetAvID           = "20260821000008-targeta"
	)

	oldBlockTreeDBPath := util.BlockTreeDBPath
	setupAttributeViewValidationTest(t)
	util.DataDir = t.TempDir()
	util.BlockTreeDBPath = filepath.Join(util.DataDir, "blocktree.db")
	treenode.InitBlockTree(true)
	invalidateEncryptedPublishAccessCache()
	t.Cleanup(func() {
		treenode.CloseDatabase()
		util.BlockTreeDBPath = oldBlockTreeDBPath
		invalidateEncryptedPublishAccessCache()
		if "" != oldBlockTreeDBPath {
			treenode.InitBlockTree(false)
		}
	})

	for _, id := range []string{avBlockID, publicDocID, forbiddenDocID, targetAvBlockID, targetPublicDocID, targetForbiddenDocID} {
		tree := treenode.NewTree(boxID, "/"+id+".sy", "/"+id, id)
		treenode.UpsertBlockTree(tree)
	}

	publicRowID := ast.NewNodeID()
	forbiddenRowID := ast.NewNodeID()
	detachedRowID := ast.NewNodeID()
	targetPublicRowID := ast.NewNodeID()
	targetForbiddenRowID := ast.NewNodeID()

	// 目标数据库：包含公开行和禁止访问行
	targetAttrView := av.NewAttributeView(targetAvID)
	targetAttrView.Name = targetAvID
	targetBlockKeyID := targetAttrView.GetBlockKey().ID
	targetTextKeyID := ast.NewNodeID()
	targetAttrView.GetBlockKeyValues().Values = []*av.Value{
		{ID: ast.NewNodeID(), KeyID: targetBlockKeyID, BlockID: targetPublicRowID, Type: av.KeyTypeBlock,
			Block: &av.ValueBlock{ID: targetPublicDocID, Content: "target public"}},
		{ID: ast.NewNodeID(), KeyID: targetBlockKeyID, BlockID: targetForbiddenRowID, Type: av.KeyTypeBlock,
			Block: &av.ValueBlock{ID: targetForbiddenDocID, Content: "target forbidden"}},
	}
	targetAttrView.KeyValues = append(targetAttrView.KeyValues, &av.KeyValues{
		Key: av.NewKey(targetTextKeyID, "Target Text", "", av.KeyTypeText),
		Values: []*av.Value{
			{ID: ast.NewNodeID(), KeyID: targetTextKeyID, BlockID: targetPublicRowID, Type: av.KeyTypeText,
				Text: &av.ValueText{Content: "target public text"}},
			{ID: ast.NewNodeID(), KeyID: targetTextKeyID, BlockID: targetForbiddenRowID, Type: av.KeyTypeText,
				Text: &av.ValueText{Content: "PRIVATE_TARGET_TEXT_CANARY"}},
		},
	})
	if err := av.SaveAttributeView(targetAttrView); nil != err {
		t.Fatal(err)
	}
	av.UpsertBlockRel(targetAvID, targetAvBlockID)

	// 源数据库：公开行、禁止访问行和游离行，覆盖文本、数字、日期、URL、资源、关联和汇总等单元格类型
	attrView := av.NewAttributeView(sourceAvID)
	attrView.Name = sourceAvID
	blockKeyID := attrView.GetBlockKey().ID
	textKeyID := ast.NewNodeID()
	numberKeyID := ast.NewNodeID()
	dateKeyID := ast.NewNodeID()
	urlKeyID := ast.NewNodeID()
	assetKeyID := ast.NewNodeID()
	relationKeyID := ast.NewNodeID()
	rollupKeyID := ast.NewNodeID()
	attrView.GetBlockKeyValues().Values = []*av.Value{
		{ID: ast.NewNodeID(), KeyID: blockKeyID, BlockID: publicRowID, Type: av.KeyTypeBlock,
			Block: &av.ValueBlock{ID: publicDocID, Content: "public row"}},
		{ID: ast.NewNodeID(), KeyID: blockKeyID, BlockID: forbiddenRowID, Type: av.KeyTypeBlock,
			Block: &av.ValueBlock{ID: forbiddenDocID, Content: "forbidden row"}},
		{ID: ast.NewNodeID(), KeyID: blockKeyID, BlockID: detachedRowID, Type: av.KeyTypeBlock, IsDetached: true,
			Block: &av.ValueBlock{Content: "detached row"}},
	}
	attrView.KeyValues = append(attrView.KeyValues,
		&av.KeyValues{
			Key: av.NewKey(textKeyID, "Text", "", av.KeyTypeText),
			Values: []*av.Value{
				{ID: ast.NewNodeID(), KeyID: textKeyID, BlockID: publicRowID, Type: av.KeyTypeText,
					Text: &av.ValueText{Content: "PUBLIC_TEXT_CANARY"}},
				{ID: ast.NewNodeID(), KeyID: textKeyID, BlockID: forbiddenRowID, Type: av.KeyTypeText,
					Text: &av.ValueText{Content: "PRIVATE_TEXT_CANARY"}},
				{ID: ast.NewNodeID(), KeyID: textKeyID, BlockID: detachedRowID, Type: av.KeyTypeText,
					Text: &av.ValueText{Content: "DETACHED_TEXT_CANARY"}},
			},
		},
		&av.KeyValues{
			Key: av.NewKey(numberKeyID, "Number", "", av.KeyTypeNumber),
			Values: []*av.Value{
				{ID: ast.NewNodeID(), KeyID: numberKeyID, BlockID: publicRowID, Type: av.KeyTypeNumber,
					Number: &av.ValueNumber{Content: 1}},
				{ID: ast.NewNodeID(), KeyID: numberKeyID, BlockID: forbiddenRowID, Type: av.KeyTypeNumber,
					Number: &av.ValueNumber{Content: 2}},
				{ID: ast.NewNodeID(), KeyID: numberKeyID, BlockID: detachedRowID, Type: av.KeyTypeNumber,
					Number: &av.ValueNumber{Content: 3}},
			},
		},
		&av.KeyValues{
			Key: av.NewKey(dateKeyID, "Date", "", av.KeyTypeDate),
			Values: []*av.Value{
				{ID: ast.NewNodeID(), KeyID: dateKeyID, BlockID: publicRowID, Type: av.KeyTypeDate,
					Date: &av.ValueDate{Content: 1700000000000}},
				{ID: ast.NewNodeID(), KeyID: dateKeyID, BlockID: forbiddenRowID, Type: av.KeyTypeDate,
					Date: &av.ValueDate{Content: 1800000000000}},
				{ID: ast.NewNodeID(), KeyID: dateKeyID, BlockID: detachedRowID, Type: av.KeyTypeDate,
					Date: &av.ValueDate{Content: 1900000000000}},
			},
		},
		&av.KeyValues{
			Key: av.NewKey(urlKeyID, "URL", "", av.KeyTypeURL),
			Values: []*av.Value{
				{ID: ast.NewNodeID(), KeyID: urlKeyID, BlockID: publicRowID, Type: av.KeyTypeURL,
					URL: &av.ValueURL{Content: "https://example.com/public"}},
				{ID: ast.NewNodeID(), KeyID: urlKeyID, BlockID: forbiddenRowID, Type: av.KeyTypeURL,
					URL: &av.ValueURL{Content: "https://example.com/PRIVATE_URL_CANARY"}},
				{ID: ast.NewNodeID(), KeyID: urlKeyID, BlockID: detachedRowID, Type: av.KeyTypeURL,
					URL: &av.ValueURL{Content: "https://example.com/detached"}},
			},
		},
		&av.KeyValues{
			Key: av.NewKey(assetKeyID, "Asset", "", av.KeyTypeMAsset),
			Values: []*av.Value{
				{ID: ast.NewNodeID(), KeyID: assetKeyID, BlockID: publicRowID, Type: av.KeyTypeMAsset,
					MAsset: []*av.ValueAsset{{Type: av.AssetTypeImage, Name: "public.png", Content: "assets/public.png"}}},
				{ID: ast.NewNodeID(), KeyID: assetKeyID, BlockID: forbiddenRowID, Type: av.KeyTypeMAsset,
					MAsset: []*av.ValueAsset{{Type: av.AssetTypeImage, Name: "private.png", Content: "assets/PRIVATE_ASSET_CANARY.png"}}},
				{ID: ast.NewNodeID(), KeyID: assetKeyID, BlockID: detachedRowID, Type: av.KeyTypeMAsset,
					MAsset: []*av.ValueAsset{{Type: av.AssetTypeImage, Name: "detached.png", Content: "assets/detached.png"}}},
			},
		},
		&av.KeyValues{
			Key: &av.Key{ID: relationKeyID, Name: "Relation", Type: av.KeyTypeRelation, Relation: &av.Relation{AvID: targetAvID}},
			Values: []*av.Value{
				{ID: ast.NewNodeID(), KeyID: relationKeyID, BlockID: publicRowID, Type: av.KeyTypeRelation,
					Relation: &av.ValueRelation{
						BlockIDs: []string{targetPublicRowID, targetForbiddenRowID},
						Contents: []*av.Value{
							{KeyID: targetBlockKeyID, BlockID: targetPublicRowID, Type: av.KeyTypeBlock,
								Block: &av.ValueBlock{ID: targetPublicDocID, Content: "target public"}},
							{KeyID: targetBlockKeyID, BlockID: targetForbiddenRowID, Type: av.KeyTypeBlock,
								Block: &av.ValueBlock{ID: targetForbiddenDocID, Content: "target forbidden"}},
						},
					}},
				{ID: ast.NewNodeID(), KeyID: relationKeyID, BlockID: forbiddenRowID, Type: av.KeyTypeRelation,
					Relation: &av.ValueRelation{
						BlockIDs: []string{targetForbiddenRowID},
						Contents: []*av.Value{
							{KeyID: targetBlockKeyID, BlockID: targetForbiddenRowID, Type: av.KeyTypeBlock,
								Block: &av.ValueBlock{ID: targetForbiddenDocID, Content: "target forbidden"}},
						},
					}},
			},
		},
		&av.KeyValues{
			Key: &av.Key{ID: rollupKeyID, Name: "Rollup", Type: av.KeyTypeRollup, Rollup: &av.Rollup{
				RelationKeyID: relationKeyID, KeyID: targetTextKeyID,
			}},
			Values: []*av.Value{
				{ID: ast.NewNodeID(), KeyID: rollupKeyID, BlockID: publicRowID, Type: av.KeyTypeRollup,
					Rollup: &av.ValueRollup{Contents: []*av.Value{
						{KeyID: targetTextKeyID, BlockID: targetPublicRowID, Type: av.KeyTypeText,
							Text: &av.ValueText{Content: "target public text"}},
						{KeyID: targetTextKeyID, BlockID: targetForbiddenRowID, Type: av.KeyTypeText,
							Text: &av.ValueText{Content: "PRIVATE_TARGET_TEXT_CANARY"}},
					}}},
			},
		},
	)
	if err := av.SaveAttributeView(attrView); nil != err {
		t.Fatal(err)
	}

	publicKeys := newTestBlockAttributeViewKeys(attrView, []string{avBlockID}, publicRowID)
	for _, values := range publicKeys.KeyValues {
		if values.Key.ID == textKeyID {
			values.Key.RenderTemplate = ".action{.Rollup}"
			values.Values[0].RenderedContent = "PRIVATE_RENDERED_CANARY"
		}
	}
	templateID := ast.NewNodeID()
	publicKeys.KeyValues = append(publicKeys.KeyValues, &av.KeyValues{
		Key:    &av.Key{ID: templateID, Type: av.KeyTypeTemplate, Template: ".action{.Relation}"},
		Values: []*av.Value{{KeyID: templateID, BlockID: publicRowID, Type: av.KeyTypeTemplate, Template: &av.ValueTemplate{Content: "PRIVATE_TEMPLATE_CANARY"}}},
	})
	forbiddenKeys := newTestBlockAttributeViewKeys(attrView, []string{avBlockID}, forbiddenRowID)
	detachedKeys := newTestBlockAttributeViewKeys(attrView, []string{avBlockID}, detachedRowID)
	input := []*BlockAttributeViewKeys{forbiddenKeys, publicKeys, detachedKeys}

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/", nil)
	publishAccess := PublishAccess{
		{ID: forbiddenDocID, Visible: true, Disable: true},
		{ID: targetForbiddenDocID, Visible: true, Disable: true},
	}

	filtered := FilterBlockAttributeViewKeysByPublishAccess(c, publishAccess, input)
	if 2 != len(filtered) {
		t.Fatalf("unexpected block attribute view keys: %+v", filtered)
	}
	data, err := json.Marshal(filtered)
	if nil != err {
		t.Fatal(err)
	}
	if strings.Contains(string(data), "PRIVATE_") {
		t.Fatalf("forbidden row values leaked to publish reader: %s", data)
	}
	if !strings.Contains(string(data), "PUBLIC_TEXT_CANARY") || !strings.Contains(string(data), "DETACHED_TEXT_CANARY") {
		t.Fatalf("accessible row values should be kept: %s", data)
	}

	publicFiltered := filtered[0]
	var relationValue, rollupValue *av.Value
	for _, keyValues := range publicFiltered.KeyValues {
		if av.KeyTypeRelation == keyValues.Key.Type {
			relationValue = keyValues.Values[0]
		}
		if av.KeyTypeRollup == keyValues.Key.Type {
			rollupValue = keyValues.Values[0]
		}
	}
	if nil == relationValue || 1 != len(relationValue.Relation.BlockIDs) ||
		targetPublicRowID != relationValue.Relation.BlockIDs[0] ||
		1 != len(relationValue.Relation.Contents) {
		t.Fatalf("unexpected filtered relation value: %+v", relationValue)
	}
	if nil == rollupValue || 0 != len(rollupValue.Rollup.Contents) {
		t.Fatalf("rollup containing forbidden target rows should be cleared: %+v", rollupValue)
	}
	if 1 != len(filtered[1].KeyValues[0].Values) || !filtered[1].KeyValues[0].Values[0].IsDetached {
		t.Fatalf("detached row should be kept: %+v", filtered[1])
	}

	// 过滤不修改输入，且禁止访问行的值不因过滤而丢失
	if 3 != len(input) {
		t.Fatalf("filter should not mutate the input: %+v", input)
	}
	originData, err := json.Marshal(input)
	if nil != err {
		t.Fatal(err)
	}
	if !strings.Contains(string(originData), "PRIVATE_TEXT_CANARY") ||
		!strings.Contains(string(originData), "PRIVATE_TARGET_TEXT_CANARY") {
		t.Fatalf("filter should not mutate the input: %s", originData)
	}
}

func TestEncryptedNotebookDeniedByPublishAccess(t *testing.T) {
	const (
		boxID = "20260726000000-encrypt"
		docID = "20260726000001-encrypt"
	)
	oldDataDir := util.DataDir
	util.DataDir = t.TempDir()
	t.Cleanup(func() {
		util.DataDir = oldDataDir
		invalidateEncryptedPublishAccessCache()
	})

	boxConf := conf.NewBoxConf()
	boxConf.Encrypted = true
	if err := (&Box{ID: boxID}).SaveConf(boxConf); err != nil {
		t.Fatal(err)
	}

	bt := &treenode.BlockTree{
		ID:    docID,
		BoxID: boxID,
		Path:  "/" + docID + ".sy",
	}
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/", nil)
	publishAccess := PublishAccess{{ID: boxID, Visible: true, Password: "password"}}

	if CheckPathAccessableByPublishIgnore(boxID, bt.Path, GetInvisiblePublishAccess(publishAccess)) {
		t.Fatal("encrypted notebook should be invisible to publish readers")
	}
	if CheckPathAccessableByPublishIgnore(boxID, bt.Path, GetDisablePublishAccess(publishAccess)) {
		t.Fatal("encrypted notebook should be disabled for publish access")
	}
	if checkBlockTreeAccessableByPublishAccess(c, publishAccess, bt) {
		t.Fatal("encrypted notebook content should not be accessible through publish")
	}
	if CheckBlockTreeMetadataAccessableByPublishAccess(c, publishAccess, bt) {
		t.Fatal("encrypted notebook metadata should not be accessible through publish")
	}
	if CheckBlockTreeDiscoverableByPublishAccess(publishAccess, bt) {
		t.Fatal("encrypted notebook should not be discoverable through publish")
	}
}

func TestEncryptedPublishAccessCacheInvalidation(t *testing.T) {
	const boxID = "20260726000002-encrypt"
	oldDataDir := util.DataDir
	util.DataDir = t.TempDir()
	invalidateEncryptedPublishAccessCache()
	t.Cleanup(func() {
		forgetRuntimeEncryptedBox(boxID)
		util.DataDir = oldDataDir
		invalidateEncryptedPublishAccessCache()
	})

	boxConf := conf.NewBoxConf()
	boxConf.Encrypted = true
	box := &Box{ID: boxID}
	if err := box.SaveConf(boxConf); err != nil {
		t.Fatal(err)
	}
	if !IsEncryptedBoxDeniedByPublishAccess(boxID) {
		t.Fatal("encrypted notebook should be present in publish access cache")
	}

	boxConf.Encrypted = false
	data, err := json.MarshalIndent(boxConf, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(util.DataDir, boxID, ".siyuan", "conf.json"), data, 0644); err != nil {
		t.Fatal(err)
	}
	forgetRuntimeEncryptedBox(boxID)
	if !IsEncryptedBoxDeniedByPublishAccess(boxID) {
		t.Fatal("publish access should reuse its cached encrypted notebook snapshot")
	}

	invalidateEncryptedPublishAccessCache()
	if IsEncryptedBoxDeniedByPublishAccess(boxID) {
		t.Fatal("invalidated publish access cache should reload notebook encryption state")
	}
}

func TestCheckBlockTreeMetadataAccessableByPublishAccess(t *testing.T) {
	const (
		boxID          = "20260725000000-boxid01"
		docID          = "20260725000001-docid01"
		parentID       = "20260725000002-parent1"
		privateID      = "20260725000003-private"
		privatePass    = "password"
		protectedID    = "20260725000004-protect"
		protectedPass  = "protected-password"
		inconsistentID = "20260725000005-invalid"
		childID        = "20260725000006-child01"
	)
	newBlockTree := func(id, blockPath string) *treenode.BlockTree {
		return &treenode.BlockTree{
			ID:    id,
			BoxID: boxID,
			Path:  blockPath,
		}
	}
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/", nil)

	tests := []struct {
		name          string
		publishAccess PublishAccess
		blockTree     *treenode.BlockTree
		metadata      bool
		discoverable  bool
	}{
		{
			name:         "missing",
			blockTree:    nil,
			metadata:     false,
			discoverable: false,
		},
		{
			name:         "public",
			blockTree:    newBlockTree(docID, "/"+docID+".sy"),
			metadata:     true,
			discoverable: true,
		},
		{
			name:          "protected",
			publishAccess: PublishAccess{{ID: protectedID, Visible: true, Password: protectedPass}},
			blockTree:     newBlockTree(protectedID, "/"+protectedID+".sy"),
			metadata:      true,
			discoverable:  true,
		},
		{
			name:          "hidden",
			publishAccess: PublishAccess{{ID: docID, Visible: false}},
			blockTree:     newBlockTree(docID, "/"+docID+".sy"),
			metadata:      true,
			discoverable:  false,
		},
		{
			name:          "private",
			publishAccess: PublishAccess{{ID: privateID, Visible: false, Password: privatePass}},
			blockTree:     newBlockTree(privateID, "/"+privateID+".sy"),
			metadata:      false,
			discoverable:  false,
		},
		{
			name:          "forbidden",
			publishAccess: PublishAccess{{ID: docID, Visible: false, Disable: true}},
			blockTree:     newBlockTree(docID, "/"+docID+".sy"),
			metadata:      false,
			discoverable:  false,
		},
		{
			name:          "hidden parent",
			publishAccess: PublishAccess{{ID: parentID, Visible: false}},
			blockTree:     newBlockTree(docID, "/"+parentID+"/"+docID+".sy"),
			metadata:      true,
			discoverable:  false,
		},
		{
			name:          "private parent",
			publishAccess: PublishAccess{{ID: privateID, Visible: false, Password: privatePass}},
			blockTree:     newBlockTree(docID, "/"+privateID+"/"+docID+".sy"),
			metadata:      false,
			discoverable:  false,
		},
		{
			name:          "hidden notebook",
			publishAccess: PublishAccess{{ID: boxID, Visible: false}},
			blockTree:     newBlockTree(docID, "/"+docID+".sy"),
			metadata:      true,
			discoverable:  false,
		},
		{
			name:          "inconsistent visible forbidden",
			publishAccess: PublishAccess{{ID: inconsistentID, Visible: true, Disable: true}},
			blockTree:     newBlockTree(inconsistentID, "/"+inconsistentID+".sy"),
			metadata:      false,
			discoverable:  false,
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if actual := CheckBlockTreeMetadataAccessableByPublishAccess(c, test.publishAccess, test.blockTree); actual != test.metadata {
				t.Fatalf("metadata access = %v, want %v", actual, test.metadata)
			}
			if actual := CheckBlockTreeDiscoverableByPublishAccess(test.publishAccess, test.blockTree); actual != test.discoverable {
				t.Fatalf("discoverable = %v, want %v", actual, test.discoverable)
			}
		})
	}

	privateTree := newBlockTree(privateID, "/"+privateID+".sy")
	privateAccess := PublishAccess{{ID: privateID, Visible: false, Password: privatePass}}
	c.Request.AddCookie(&http.Cookie{
		Name:  "publish-auth-" + privateID,
		Value: PublishAuthCookieValue(privateID, privatePass),
	})
	if !CheckBlockTreeMetadataAccessableByPublishAccess(c, privateAccess, privateTree) {
		t.Fatal("private document metadata should be accessible after authorization")
	}
	if CheckBlockTreeDiscoverableByPublishAccess(privateAccess, privateTree) {
		t.Fatal("private document should remain undiscoverable after authorization")
	}

	protectedChildTree := newBlockTree(childID, "/"+parentID+"/"+protectedID+"/"+childID+".sy")
	inheritedAccess := PublishAccess{
		{ID: parentID, Visible: false},
		{ID: protectedID, Visible: true, Password: protectedPass},
	}
	if CheckBlockTreeMetadataAccessableByPublishAccess(c, inheritedAccess, protectedChildTree) {
		t.Fatal("protected child metadata under a hidden parent should require authorization")
	}
	c.Request.AddCookie(&http.Cookie{
		Name:  "publish-auth-" + protectedID,
		Value: PublishAuthCookieValue(protectedID, protectedPass),
	})
	if !CheckBlockTreeMetadataAccessableByPublishAccess(c, inheritedAccess, protectedChildTree) {
		t.Fatal("protected child metadata under a hidden parent should be accessible after authorization")
	}
	if CheckBlockTreeDiscoverableByPublishAccess(inheritedAccess, protectedChildTree) {
		t.Fatal("protected child under a hidden parent should remain undiscoverable")
	}
}

func TestCheckAttributeViewItemIDAccessableByPublishAccess(t *testing.T) {
	attrView := &av.AttributeView{
		KeyValues: []*av.KeyValues{
			{
				Key: &av.Key{Type: av.KeyTypeBlock},
				Values: []*av.Value{
					{BlockID: "detached-item", Type: av.KeyTypeBlock, IsDetached: true},
				},
			},
		},
	}
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/", nil)

	if !CheckAttributeViewItemIDAccessableByPublishAccess(c, PublishAccess{}, attrView, "detached-item") {
		t.Fatal("detached attribute view item should remain accessible")
	}
	if CheckAttributeViewItemIDAccessableByPublishAccess(c, PublishAccess{}, attrView, "missing-item") {
		t.Fatal("attribute view item without a primary value should not expose assets")
	}

	detachedRow := &av.TableRow{Cells: []*av.TableCell{{
		BaseValue: &av.BaseValue{
			ValueType: av.KeyTypeBlock,
			Value:     &av.Value{Type: av.KeyTypeBlock, IsDetached: true},
		},
	}}}
	if !checkAttributeViewItemAccessableByPublishAccess(c, PublishAccess{}, detachedRow) {
		t.Fatal("detached attribute view row should remain accessible")
	}

	missingPrimaryRow := &av.TableRow{Cells: []*av.TableCell{{
		BaseValue: &av.BaseValue{
			ValueType: av.KeyTypeText,
			Value:     &av.Value{Type: av.KeyTypeText, Text: &av.ValueText{Content: "text"}},
		},
	}}}
	if checkAttributeViewItemAccessableByPublishAccess(c, PublishAccess{}, missingPrimaryRow) {
		t.Fatal("attribute view row without a primary value should not be accessible")
	}

	malformedPrimaryRow := &av.TableRow{Cells: []*av.TableCell{{
		BaseValue: &av.BaseValue{
			ValueType: av.KeyTypeBlock,
			Value:     &av.Value{Type: av.KeyTypeBlock},
		},
	}}}
	if checkAttributeViewItemAccessableByPublishAccess(c, PublishAccess{}, malformedPrimaryRow) {
		t.Fatal("non-detached attribute view row without a block should not be accessible")
	}
}

func TestCheckAttributeViewBlockTreesAccessableByPublishAccess(t *testing.T) {
	const (
		boxID             = "20260726000000-boxid01"
		publicID          = "20260726000001-public1"
		forbiddenID       = "20260726000002-forbid1"
		protectedID       = "20260726000003-protect"
		protectedPassword = "password"
	)
	newBlockTree := func(id string) *treenode.BlockTree {
		return &treenode.BlockTree{
			ID:    id,
			BoxID: boxID,
			Path:  "/" + id + ".sy",
		}
	}
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/", nil)

	if checkAttributeViewBlockTreesAccessableByPublishAccess(c, PublishAccess{}, nil) {
		t.Fatal("attribute view without a mirror should not be accessible")
	}
	if !checkAttributeViewBlockTreesAccessableByPublishAccess(c, PublishAccess{}, map[string]*treenode.BlockTree{
		publicID: newBlockTree(publicID),
	}) {
		t.Fatal("attribute view with a public mirror should be accessible")
	}
	if checkAttributeViewBlockTreesAccessableByPublishAccess(c, PublishAccess{{ID: forbiddenID, Disable: true}}, map[string]*treenode.BlockTree{
		forbiddenID: newBlockTree(forbiddenID),
	}) {
		t.Fatal("attribute view with only a forbidden mirror should not be accessible")
	}
	if !checkAttributeViewBlockTreesAccessableByPublishAccess(c, PublishAccess{{ID: forbiddenID, Disable: true}}, map[string]*treenode.BlockTree{
		forbiddenID: newBlockTree(forbiddenID),
		publicID:    newBlockTree(publicID),
	}) {
		t.Fatal("attribute view should be accessible when any mirror is public")
	}

	protectedAccess := PublishAccess{{ID: protectedID, Visible: true, Password: protectedPassword}}
	protectedTrees := map[string]*treenode.BlockTree{protectedID: newBlockTree(protectedID)}
	if checkAttributeViewBlockTreesAccessableByPublishAccess(c, PublishAccess{{ID: protectedID, Visible: false}}, protectedTrees) {
		t.Fatal("attribute view with only an unlisted mirror should not be discoverable")
	}
	if checkAttributeViewBlockTreesAccessableByPublishAccess(c, protectedAccess, protectedTrees) {
		t.Fatal("attribute view with only a protected mirror should require authorization")
	}
	c.Request.AddCookie(&http.Cookie{
		Name:  "publish-auth-" + protectedID,
		Value: PublishAuthCookieValue(protectedID, protectedPassword),
	})
	if !checkAttributeViewBlockTreesAccessableByPublishAccess(c, protectedAccess, protectedTrees) {
		t.Fatal("attribute view with a protected mirror should be accessible after authorization")
	}
}

func TestFilterAttributeViewRelatedValuesByPublishAccess(t *testing.T) {
	t.Run("table", func(t *testing.T) { testFilterAttributeViewRelatedValuesByPublishAccess(t) })
}

func testFilterAttributeViewRelatedValuesByPublishAccess(t *testing.T) {
	const (
		sourceAvID       = "20260726000100-source1"
		targetAvID       = "20260726000101-target1"
		sourceItemID     = "20260726000102-sourcei"
		publicItemID     = "20260726000103-publici"
		privateItemID    = "20260726000104-private"
		blockKeyID       = "20260726000105-blockky"
		relationKeyID    = "20260726000106-relkey1"
		rollupKeyID      = "20260726000107-rollkey"
		targetBlockKeyID = "20260726000108-tblockk"
		targetTextKeyID  = "20260726000109-ttextk"
	)
	publicBlock := &av.Value{
		KeyID:      targetBlockKeyID,
		BlockID:    publicItemID,
		Type:       av.KeyTypeBlock,
		IsDetached: true,
		Block:      &av.ValueBlock{Content: "public"},
	}
	privateBlock := &av.Value{
		KeyID:      targetBlockKeyID,
		BlockID:    privateItemID,
		Type:       av.KeyTypeBlock,
		IsDetached: true,
		Block:      &av.ValueBlock{Content: "private"},
	}
	relationValue := &av.Value{
		KeyID:   relationKeyID,
		BlockID: sourceItemID,
		Type:    av.KeyTypeRelation,
		Relation: &av.ValueRelation{
			BlockIDs: []string{publicItemID, privateItemID},
			Contents: []*av.Value{publicBlock, privateBlock},
		},
	}
	rollupValue := &av.Value{
		KeyID:   rollupKeyID,
		BlockID: sourceItemID,
		Type:    av.KeyTypeRollup,
		Rollup: &av.ValueRollup{Contents: []*av.Value{
			{KeyID: targetTextKeyID, BlockID: publicItemID, Type: av.KeyTypeText, Text: &av.ValueText{Content: "public rollup"}},
			{KeyID: targetTextKeyID, BlockID: privateItemID, Type: av.KeyTypeText, Text: &av.ValueText{Content: "private rollup"}},
		}},
	}
	groupValue := relationValue.Clone()

	relationKey := &av.Key{
		ID:       relationKeyID,
		Type:     av.KeyTypeRelation,
		Relation: &av.Relation{AvID: targetAvID},
	}
	rollupKey := &av.Key{
		ID:   rollupKeyID,
		Type: av.KeyTypeRollup,
		Rollup: &av.Rollup{
			RelationKeyID: relationKeyID,
			KeyID:         targetTextKeyID,
		},
	}
	sourceAttrView := &av.AttributeView{
		ID: sourceAvID,
		KeyValues: []*av.KeyValues{
			{Key: &av.Key{ID: blockKeyID, Type: av.KeyTypeBlock}},
			{Key: relationKey, Values: []*av.Value{relationValue}},
			{Key: rollupKey, Values: []*av.Value{rollupValue}},
		},
	}
	targetAttrView := &av.AttributeView{
		ID: targetAvID,
		KeyValues: []*av.KeyValues{
			{Key: &av.Key{ID: targetBlockKeyID, Type: av.KeyTypeBlock}, Values: []*av.Value{publicBlock, privateBlock}},
			{Key: &av.Key{ID: targetTextKeyID, Type: av.KeyTypeText}, Values: []*av.Value{
				{KeyID: targetTextKeyID, BlockID: publicItemID, Type: av.KeyTypeText, Text: &av.ValueText{Content: "public rollup"}},
				{KeyID: targetTextKeyID, BlockID: privateItemID, Type: av.KeyTypeText, Text: &av.ValueText{Content: "private rollup"}},
			}},
		},
	}
	table := &av.Table{
		BaseInstance: &av.BaseInstance{GroupKey: relationKey, GroupValue: groupValue},
		Rows: []*av.TableRow{{
			ID: sourceItemID,
			Cells: []*av.TableCell{
				{BaseValue: &av.BaseValue{Value: relationValue, ValueType: av.KeyTypeRelation}},
				{BaseValue: &av.BaseValue{Value: rollupValue, ValueType: av.KeyTypeRollup}},
			},
		}},
	}
	filter := &attributeViewPublishAccessFilter{
		attributeViews: map[string]*av.AttributeView{
			sourceAvID: sourceAttrView,
			targetAvID: targetAttrView,
		},
		attributeAccess: map[string]bool{
			sourceAvID: true,
			targetAvID: true,
		},
		itemAccess: map[string]map[string]bool{
			targetAvID: {
				publicItemID:  true,
				privateItemID: false,
			},
		},
	}

	filter.filterViewable(sourceAttrView, table)

	filteredRelation := table.Rows[0].Cells[0].Value
	if filteredRelation == relationValue {
		t.Fatal("filtered relation should use a response-only clone")
	}
	if 1 != len(filteredRelation.Relation.BlockIDs) || publicItemID != filteredRelation.Relation.BlockIDs[0] {
		t.Fatalf("unexpected filtered relation IDs: %v", filteredRelation.Relation.BlockIDs)
	}
	if 1 != len(filteredRelation.Relation.Contents) || publicItemID != filteredRelation.Relation.Contents[0].BlockID {
		t.Fatalf("unexpected filtered relation contents: %v", filteredRelation.Relation.Contents)
	}
	if 2 != len(relationValue.Relation.BlockIDs) || 2 != len(relationValue.Relation.Contents) {
		t.Fatal("filtering the response should not mutate the source relation")
	}

	filteredRollup := table.Rows[0].Cells[1].Value
	if filteredRollup == rollupValue || 0 != len(filteredRollup.Rollup.Contents) {
		t.Fatal("rollup containing an inaccessible target should be cleared on a response-only clone")
	}
	if 2 != len(rollupValue.Rollup.Contents) {
		t.Fatal("filtering the response should not mutate the source rollup")
	}

	if table.GroupValue == groupValue || 1 != len(table.GroupValue.Relation.BlockIDs) ||
		publicItemID != table.GroupValue.Relation.BlockIDs[0] {
		t.Fatal("relation group value should be filtered on a response-only clone")
	}
	if 2 != len(groupValue.Relation.BlockIDs) {
		t.Fatal("filtering the group value should not mutate the source value")
	}
}

func TestFilterAttributeViewRelatedValuesKeepsPublicResponse(t *testing.T) {
	const (
		sourceAvID    = "20260726000200-source1"
		targetAvID    = "20260726000201-target1"
		sourceItemID  = "20260726000202-sourcei"
		targetItemID  = "20260726000203-targeti"
		relationKeyID = "20260726000204-relkey1"
		targetKeyID   = "20260726000205-blockky"
		rollupKeyID   = "20260726000206-rollkey"
		targetTextID  = "20260726000207-textkey"
	)
	targetBlock := &av.Value{
		KeyID:      targetKeyID,
		BlockID:    targetItemID,
		Type:       av.KeyTypeBlock,
		IsDetached: true,
		Block:      &av.ValueBlock{Content: "public"},
	}
	relationValue := &av.Value{
		KeyID:   relationKeyID,
		BlockID: sourceItemID,
		Type:    av.KeyTypeRelation,
		Relation: &av.ValueRelation{
			BlockIDs: []string{targetItemID},
			Contents: []*av.Value{targetBlock},
		},
	}
	rollupValue := &av.Value{
		KeyID:   rollupKeyID,
		BlockID: sourceItemID,
		Type:    av.KeyTypeRollup,
		Rollup: &av.ValueRollup{Contents: []*av.Value{{
			KeyID: targetTextID, BlockID: targetItemID, Type: av.KeyTypeText, Text: &av.ValueText{Content: "public rollup"},
		}}},
	}
	relationKey := &av.Key{ID: relationKeyID, Type: av.KeyTypeRelation, Relation: &av.Relation{AvID: targetAvID}}
	rollupKey := &av.Key{
		ID:   rollupKeyID,
		Type: av.KeyTypeRollup,
		Rollup: &av.Rollup{
			RelationKeyID: relationKeyID,
			KeyID:         targetTextID,
		},
	}
	sourceAttrView := &av.AttributeView{
		ID: sourceAvID,
		KeyValues: []*av.KeyValues{
			{Key: relationKey, Values: []*av.Value{relationValue}},
			{Key: rollupKey, Values: []*av.Value{rollupValue}},
		},
	}
	targetAttrView := &av.AttributeView{
		ID: targetAvID,
		KeyValues: []*av.KeyValues{
			{
				Key:    &av.Key{ID: targetKeyID, Type: av.KeyTypeBlock},
				Values: []*av.Value{targetBlock},
			},
			{
				Key: &av.Key{ID: targetTextID, Type: av.KeyTypeText},
				Values: []*av.Value{{
					KeyID: targetTextID, BlockID: targetItemID, Type: av.KeyTypeText, Text: &av.ValueText{Content: "public rollup"},
				}},
			},
		},
	}
	table := &av.Table{
		BaseInstance: &av.BaseInstance{},
		Rows: []*av.TableRow{{
			ID: sourceItemID,
			Cells: []*av.TableCell{
				{BaseValue: &av.BaseValue{Value: relationValue, ValueType: av.KeyTypeRelation}},
				{BaseValue: &av.BaseValue{Value: rollupValue, ValueType: av.KeyTypeRollup}},
			},
		}},
	}
	filter := &attributeViewPublishAccessFilter{
		attributeViews: map[string]*av.AttributeView{
			sourceAvID: sourceAttrView,
			targetAvID: targetAttrView,
		},
		attributeAccess: map[string]bool{sourceAvID: true, targetAvID: true},
		itemAccess: map[string]map[string]bool{
			targetAvID: {targetItemID: true},
		},
	}

	filter.filterViewable(sourceAttrView, table)
	if table.Rows[0].Cells[0].Value != relationValue {
		t.Fatal("fully accessible relation should remain unchanged")
	}
	if table.Rows[0].Cells[1].Value != rollupValue {
		t.Fatal("fully accessible rollup should remain unchanged")
	}

	filter.attributeAccess[targetAvID] = false
	filter.filterViewable(sourceAttrView, table)
	if table.Rows[0].Cells[0].Value == relationValue || 0 != len(table.Rows[0].Cells[0].Value.Relation.BlockIDs) {
		t.Fatal("relation to an inaccessible attribute view should be cleared on a response-only clone")
	}
	if 1 != len(relationValue.Relation.BlockIDs) {
		t.Fatal("clearing the response should not mutate the source relation")
	}
}

func TestFilterSearchDocsByPublishAccess(t *testing.T) {
	const (
		boxID             = "20260720000000-boxid01"
		hiddenBoxID       = "20260720000001-boxid02"
		hiddenDocID       = "20260720000002-hiddend"
		protectedDocID    = "20260720000003-protect"
		disabledDocID     = "20260720000006-disable"
		protectedPassword = "password"
	)
	publishAccess := PublishAccess{
		{ID: hiddenBoxID, Visible: false},
		{ID: hiddenDocID, Visible: false},
		{ID: protectedDocID, Visible: true, Password: protectedPassword},
		{ID: disabledDocID, Visible: true, Disable: true},
	}
	docs := []map[string]string{
		{"box": boxID, "path": "/20260720000004-public1.sy"},
		{"box": hiddenBoxID, "path": "/"},
		{"box": boxID, "path": "/" + hiddenDocID + "/20260720000005-child01.sy"},
		{"box": boxID, "path": "/" + protectedDocID + ".sy"},
		{"box": boxID, "path": "/" + disabledDocID + ".sy"},
		{"box": boxID, "path": ""},
	}

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/", nil)
	filtered := FilterSearchDocsByPublishAccess(c, publishAccess, docs)
	if len(filtered) != 1 || filtered[0]["path"] != docs[0]["path"] {
		t.Fatalf("unexpected unauthenticated search docs: %v", filtered)
	}

	c.Request.AddCookie(&http.Cookie{
		Name:  "publish-auth-" + protectedDocID,
		Value: PublishAuthCookieValue(protectedDocID, protectedPassword),
	})
	filtered = FilterSearchDocsByPublishAccess(c, publishAccess, docs)
	if len(filtered) != 2 || filtered[1]["path"] != docs[3]["path"] {
		t.Fatalf("unexpected authenticated search docs: %v", filtered)
	}
}

func TestFilterGraphByPublishAccess(t *testing.T) {
	const (
		boxID             = "20260724000000-boxid01"
		publicDocID       = "20260724000001-public1"
		protectedDocID    = "20260724000002-protect"
		protectedBlockID  = "20260724000003-block01"
		hiddenDocID       = "20260724000004-hidden1"
		disabledDocID     = "20260724000005-disable"
		protectedPassword = "password"
		sharedTagID       = "shared"
		protectedTagID    = "protected"
	)
	publishAccess := PublishAccess{
		{ID: protectedDocID, Visible: true, Password: protectedPassword},
		{ID: hiddenDocID, Visible: false},
		{ID: disabledDocID, Visible: true, Disable: true},
	}
	newGraph := func() ([]*GraphNode, []*GraphLink) {
		return []*GraphNode{
			{ID: publicDocID, Box: boxID, Path: "/" + publicDocID + ".sy", Size: 10, Type: "NodeDocument"},
			{ID: protectedBlockID, Box: boxID, Path: "/" + protectedDocID + "/" + protectedBlockID + ".sy", Size: 10, Type: "NodeParagraph"},
			{ID: hiddenDocID, Box: boxID, Path: "/" + hiddenDocID + ".sy", Size: 10, Type: "NodeDocument"},
			{ID: disabledDocID, Box: boxID, Path: "/" + disabledDocID + ".sy", Size: 10, Type: "NodeDocument"},
			{ID: sharedTagID, Label: sharedTagID, Size: 10, Type: "NodeTag"},
			{ID: protectedTagID, Label: protectedTagID, Size: 10, Type: "NodeTag"},
		}, []*GraphLink{
			{From: sharedTagID, To: publicDocID},
			{From: sharedTagID, To: protectedBlockID},
			{From: protectedTagID, To: protectedBlockID},
			{From: publicDocID, To: protectedBlockID, Ref: true},
			{From: publicDocID, To: hiddenDocID, Ref: true},
			{From: publicDocID, To: disabledDocID, Ref: true},
		}
	}

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/", nil)
	nodes, links := newGraph()
	filteredNodes, filteredLinks := FilterGraphByPublishAccess(c, publishAccess, nodes, links)
	if len(filteredNodes) != 2 || filteredNodes[0].ID != publicDocID || filteredNodes[1].ID != sharedTagID {
		t.Fatalf("unexpected unauthenticated graph nodes: %+v", filteredNodes)
	}
	if len(filteredLinks) != 1 || filteredLinks[0].From != sharedTagID || filteredLinks[0].To != publicDocID {
		t.Fatalf("unexpected unauthenticated graph links: %+v", filteredLinks)
	}
	if filteredNodes[0].Refs != 0 || filteredNodes[0].Defs != 0 || filteredNodes[1].Refs != 1 {
		t.Fatalf("unexpected unauthenticated graph counts: %+v", filteredNodes)
	}

	c.Request.AddCookie(&http.Cookie{
		Name:  "publish-auth-" + protectedDocID,
		Value: PublishAuthCookieValue(protectedDocID, protectedPassword),
	})
	nodes, links = newGraph()
	filteredNodes, filteredLinks = FilterGraphByPublishAccess(c, publishAccess, nodes, links)
	if len(filteredNodes) != 4 || filteredNodes[1].ID != protectedBlockID || filteredNodes[3].ID != protectedTagID {
		t.Fatalf("unexpected authenticated graph nodes: %+v", filteredNodes)
	}
	if len(filteredLinks) != 4 {
		t.Fatalf("unexpected authenticated graph links: %+v", filteredLinks)
	}
	if filteredNodes[0].Refs != 1 || filteredNodes[1].Defs != 1 || filteredNodes[1].Size != 10 {
		t.Fatalf("unexpected authenticated graph counts: %+v", filteredNodes)
	}
}

func TestTagPublishVisibility(t *testing.T) {
	const (
		boxID             = "20260726000000-boxid01"
		publicDocID       = "20260726000001-public1"
		protectedDocID    = "20260726000002-protect"
		hiddenDocID       = "20260726000003-hidden1"
		disabledDocID     = "20260726000004-disable"
		protectedPassword = "password"
	)
	publishAccess := PublishAccess{
		{ID: protectedDocID, Visible: true, Password: protectedPassword},
		{ID: hiddenDocID, Visible: false},
		{ID: disabledDocID, Visible: true, Disable: true},
	}
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/", nil)
	visible := TagPublishVisibility(c, publishAccess)
	if !visible(boxID, "/"+publicDocID+".sy") {
		t.Fatal("public document did not contribute tags")
	}
	for _, id := range []string{protectedDocID, hiddenDocID, disabledDocID} {
		if visible(boxID, "/"+id+".sy") {
			t.Fatalf("inaccessible document %s contributed tags", id)
		}
	}

	c.Request.AddCookie(&http.Cookie{
		Name:  "publish-auth-" + protectedDocID,
		Value: PublishAuthCookieValue(protectedDocID, protectedPassword),
	})
	visible = TagPublishVisibility(c, publishAccess)
	if !visible(boxID, "/"+protectedDocID+".sy") ||
		visible(boxID, "/"+hiddenDocID+".sy") || visible(boxID, "/"+disabledDocID+".sy") {
		t.Fatal("unlocking the protected document changed the wrong tag sources")
	}
}

func TestFilterEmbedBlocksByPublishAccessRemovesInternalFields(t *testing.T) {
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/", nil)
	embedBlocks := []*EmbedBlock{{
		Block: &Block{
			Box:      "20260720000000-boxid01",
			Path:     "/20260720000004-public1.sy",
			HPath:    "/private/path",
			ID:       "20260720000005-block01",
			Content:  "<div>visible</div>",
			Markdown: "sensitive markdown",
			IAL:      map[string]string{"custom-secret": "sensitive ial"},
		},
		BlockPaths:          []*BlockPath{{ID: "20260720000004-public1", Name: "Public"}},
		AllowChildOperation: true,
	}}

	filtered := FilterEmbedBlocksByPublishAccess(c, PublishAccess{}, embedBlocks)
	if 1 != len(filtered) {
		t.Fatalf("unexpected filtered embed block count: %d", len(filtered))
	}
	block := filtered[0].Block
	if "20260720000005-block01" != block.ID || "<div>visible</div>" != block.Content {
		t.Fatalf("required embed block fields were not preserved: %+v", block)
	}
	if "" != block.Box || "" != block.Path || "" != block.HPath || "" != block.Markdown || nil != block.IAL {
		t.Fatalf("internal embed block fields were not removed: %+v", block)
	}
	if 1 != len(filtered[0].BlockPaths) || !filtered[0].AllowChildOperation {
		t.Fatalf("embed rendering metadata was not preserved: %+v", filtered[0])
	}
}

func TestFilterEmbedBlocksByPublishAccessDropsInaccessibleResults(t *testing.T) {
	const (
		boxID             = "20260720000000-boxid01"
		unlistedDocID     = "20260720000001-unliste"
		hiddenDocID       = "20260720000002-hiddend"
		protectedDocID    = "20260720000003-protect"
		protectedPassword = "password"
	)
	publishAccess := PublishAccess{
		{ID: unlistedDocID, Visible: false},
		{ID: hiddenDocID, Disable: true},
		{ID: protectedDocID, Visible: true, Password: protectedPassword},
	}
	embedBlocks := []*EmbedBlock{
		{Block: &Block{ID: "20260720000004-unliste", Box: boxID, Path: "/" + unlistedDocID + ".sy", Content: "unlisted"}},
		{Block: &Block{ID: "20260720000004-hidden1", Box: boxID, Path: "/" + hiddenDocID + ".sy", Content: "hidden"}},
		{Block: &Block{ID: "20260720000005-protect", Box: boxID, Path: "/" + protectedDocID + ".sy", Content: "protected"}},
	}

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/", nil)
	if filtered := FilterEmbedBlocksByPublishAccess(c, publishAccess, embedBlocks); 0 != len(filtered) {
		t.Fatalf("不可访问的嵌入块结果不应返回：%+v", filtered)
	}

	c.Request.AddCookie(&http.Cookie{
		Name:  "publish-auth-" + protectedDocID,
		Value: PublishAuthCookieValue(protectedDocID, protectedPassword),
	})
	filtered := FilterEmbedBlocksByPublishAccess(c, publishAccess, embedBlocks)
	if 1 != len(filtered) || "20260720000005-protect" != filtered[0].Block.ID {
		t.Fatalf("密码验证后应仅返回已授权结果：%+v", filtered)
	}
}

func TestFilterPathsByPublishAccess(t *testing.T) {
	const (
		boxID             = "20260804000000-boxid01"
		publicID          = "20260804000001-public1"
		protectedID       = "20260804000002-protect"
		hiddenID          = "20260804000003-hidden1"
		disabledID        = "20260804000004-disable"
		protectedPassword = "password"
	)

	oldDataDir := util.DataDir
	oldBlockTreeDBPath := util.BlockTreeDBPath
	util.DataDir = t.TempDir()
	util.BlockTreeDBPath = filepath.Join(util.DataDir, "blocktree.db")
	treenode.InitBlockTree(true)
	invalidateEncryptedPublishAccessCache()
	t.Cleanup(func() {
		treenode.CloseDatabase()
		util.DataDir = oldDataDir
		util.BlockTreeDBPath = oldBlockTreeDBPath
		invalidateEncryptedPublishAccessCache()
		if "" != oldBlockTreeDBPath {
			treenode.InitBlockTree(false)
		}
	})

	for _, id := range []string{publicID, protectedID, hiddenID, disabledID} {
		tree := treenode.NewTree(boxID, "/"+id+".sy", "/"+id, id)
		treenode.UpsertBlockTree(tree)
	}

	newPaths := func() []*Path {
		return []*Path{
			{ID: protectedID, Name: "/" + protectedID + ".sy", HPath: "/protected", Type: "path", NodeType: "NodeDocument"},
			{ID: publicID, Name: "/" + publicID + ".sy", HPath: "/public", Type: "path", NodeType: "NodeDocument"},
			{ID: hiddenID, Name: "/" + hiddenID + ".sy", HPath: "/hidden", Type: "path", NodeType: "NodeDocument"},
			{ID: disabledID, Name: "/" + disabledID + ".sy", HPath: "/disabled", Type: "path", NodeType: "NodeDocument"},
		}
	}
	publishAccess := PublishAccess{
		{ID: protectedID, Visible: true, Password: protectedPassword},
		{ID: hiddenID, Visible: false},
		{ID: disabledID, Visible: true, Disable: true},
	}

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/", nil)
	filtered := FilterPathsByPublishAccess(c, publishAccess, newPaths())
	if len(filtered) != 1 || filtered[0].ID != publicID {
		t.Fatalf("unexpected unauthenticated backlink paths: %+v", filtered)
	}

	c.Request.AddCookie(&http.Cookie{
		Name:  "publish-auth-" + protectedID,
		Value: PublishAuthCookieValue(protectedID, protectedPassword),
	})
	filtered = FilterPathsByPublishAccess(c, publishAccess, newPaths())
	if len(filtered) != 2 || filtered[0].ID != protectedID || filtered[1].ID != publicID {
		t.Fatalf("unexpected authenticated backlink paths: %+v", filtered)
	}
}

func TestFilterRecentDocsByPublishAccess(t *testing.T) {
	const (
		boxID             = "20260804010000-boxid01"
		publicID          = "20260804010001-public1"
		protectedID       = "20260804010002-protect"
		hiddenID          = "20260804010003-hidden1"
		disabledID        = "20260804010004-disable"
		protectedPassword = "password"
	)

	oldDataDir := util.DataDir
	oldBlockTreeDBPath := util.BlockTreeDBPath
	util.DataDir = t.TempDir()
	util.BlockTreeDBPath = filepath.Join(util.DataDir, "blocktree.db")
	treenode.InitBlockTree(true)
	invalidateEncryptedPublishAccessCache()
	t.Cleanup(func() {
		treenode.CloseDatabase()
		util.DataDir = oldDataDir
		util.BlockTreeDBPath = oldBlockTreeDBPath
		invalidateEncryptedPublishAccessCache()
		if "" != oldBlockTreeDBPath {
			treenode.InitBlockTree(false)
		}
	})

	for _, id := range []string{publicID, protectedID, hiddenID, disabledID} {
		tree := treenode.NewTree(boxID, "/"+id+".sy", "/"+id, id)
		treenode.UpsertBlockTree(tree)
	}

	newRecentDocs := func() []*RecentDoc {
		return []*RecentDoc{
			{RootID: publicID, Title: "Public"},
			{RootID: protectedID, Title: "Protected"},
			{RootID: hiddenID, Title: "Hidden"},
			{RootID: disabledID, Title: "Disabled"},
		}
	}
	publishAccess := PublishAccess{
		{ID: protectedID, Visible: true, Password: protectedPassword},
		{ID: hiddenID, Visible: false},
		{ID: disabledID, Visible: true, Disable: true},
	}

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/", nil)
	filtered := FilterRecentDocsByPublishAccess(c, publishAccess, newRecentDocs())
	if len(filtered) != 1 || filtered[0].RootID != publicID {
		t.Fatalf("unexpected unauthenticated recent docs: %+v", filtered)
	}

	c.Request.AddCookie(&http.Cookie{
		Name:  "publish-auth-" + protectedID,
		Value: PublishAuthCookieValue(protectedID, protectedPassword),
	})
	filtered = FilterRecentDocsByPublishAccess(c, publishAccess, newRecentDocs())
	if len(filtered) != 2 || filtered[0].RootID != publicID || filtered[1].RootID != protectedID {
		t.Fatalf("unexpected authenticated recent docs: %+v", filtered)
	}
}

func TestFilterCriteriaByPublishAccess(t *testing.T) {
	const (
		boxID             = "20260804020000-boxid01"
		publicID          = "20260804020001-public1"
		protectedID       = "20260804020002-protect"
		hiddenID          = "20260804020003-hidden1"
		disabledID        = "20260804020004-disable"
		protectedPassword = "password"
	)

	oldDataDir := util.DataDir
	oldBlockTreeDBPath := util.BlockTreeDBPath
	util.DataDir = t.TempDir()
	util.BlockTreeDBPath = filepath.Join(util.DataDir, "blocktree.db")
	treenode.InitBlockTree(true)
	invalidateEncryptedPublishAccessCache()
	t.Cleanup(func() {
		treenode.CloseDatabase()
		util.DataDir = oldDataDir
		util.BlockTreeDBPath = oldBlockTreeDBPath
		invalidateEncryptedPublishAccessCache()
		if "" != oldBlockTreeDBPath {
			treenode.InitBlockTree(false)
		}
	})

	for _, id := range []string{publicID, protectedID, hiddenID, disabledID} {
		tree := treenode.NewTree(boxID, "/"+id+".sy", "/"+id, id)
		treenode.UpsertBlockTree(tree)
	}

	newCriteria := func() []*Criterion {
		return []*Criterion{
			{Name: "public", HPath: "/public", IDPath: []string{publicID}},
			{Name: "protected", HPath: "/protected", IDPath: []string{protectedID}},
			{Name: "hidden", HPath: "/hidden", IDPath: []string{hiddenID}},
			{Name: "disabled", HPath: "/disabled", IDPath: []string{disabledID}},
		}
	}
	publishAccess := PublishAccess{
		{ID: protectedID, Visible: true, Password: protectedPassword},
		{ID: hiddenID, Visible: false},
		{ID: disabledID, Visible: true, Disable: true},
	}

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/", nil)
	filtered := FilterCriteriaByPublishAccess(c, publishAccess, newCriteria())
	if len(filtered) != 1 || filtered[0].Name != "public" {
		t.Fatalf("unexpected unauthenticated criteria: %+v", filtered)
	}

	c.Request.AddCookie(&http.Cookie{
		Name:  "publish-auth-" + protectedID,
		Value: PublishAuthCookieValue(protectedID, protectedPassword),
	})
	filtered = FilterCriteriaByPublishAccess(c, publishAccess, newCriteria())
	if len(filtered) != 2 || filtered[0].Name != "public" || filtered[1].Name != "protected" {
		t.Fatalf("unexpected authenticated criteria: %+v", filtered)
	}
}

// TestCheckAbsPathAccessableByPublishAccessKeepsHiddenNotebookAccessible 验证原始文件通道
// 保持「仅隐藏」语义：显式隐藏（Visible:false）的笔记本不构成机密边界，
// 普通文件与 .sy 文档仍可直接访问，禁用与密码保护照常生效。
func TestCheckAbsPathAccessableByPublishAccessKeepsHiddenNotebookAccessible(t *testing.T) {
	const (
		boxID    = "20260821000005-visboxa"
		docID    = "20260821000006-visdoca"
		password = "password"
	)
	oldDataDir := util.DataDir
	util.DataDir = t.TempDir()
	invalidateEncryptedPublishAccessCache()
	t.Cleanup(func() {
		util.DataDir = oldDataDir
		invalidateEncryptedPublishAccessCache()
	})

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/", nil)
	fileAbs := filepath.Join(util.DataDir, boxID, "private.txt")
	docAbs := filepath.Join(util.DataDir, boxID, docID+".sy")

	// 显式隐藏的笔记本保持可直接访问语义（与文档内容 API 一致）
	if !CheckAbsPathAccessableByPublishAccess(c, fileAbs, PublishAccess{{ID: boxID, Visible: false}}) {
		t.Fatal("hidden notebook file should remain directly accessible")
	}
	if !CheckAbsPathAccessableByPublishAccess(c, docAbs, PublishAccess{{ID: boxID, Visible: false}}) {
		t.Fatal("hidden notebook doc should remain directly accessible")
	}

	// 可见与未配置场景不受影响
	if !CheckAbsPathAccessableByPublishAccess(c, fileAbs, PublishAccess{{ID: boxID, Visible: true}}) {
		t.Fatal("visible notebook file should be accessible")
	}
	if !CheckAbsPathAccessableByPublishAccess(c, fileAbs, PublishAccess{}) {
		t.Fatal("unconfigured notebook file should be accessible")
	}

	// 禁用与密码保护仍构成访问控制
	if CheckAbsPathAccessableByPublishAccess(c, fileAbs, PublishAccess{{ID: boxID, Visible: true, Disable: true}}) {
		t.Fatal("disabled notebook should be denied")
	}
	if CheckAbsPathAccessableByPublishAccess(c, fileAbs, PublishAccess{{ID: boxID, Visible: true, Password: password}}) {
		t.Fatal("password protected notebook should be denied without auth cookie")
	}
	c.Request.AddCookie(&http.Cookie{
		Name:  "publish-auth-" + boxID,
		Value: PublishAuthCookieValue(boxID, password),
	})
	if !CheckAbsPathAccessableByPublishAccess(c, fileAbs, PublishAccess{{ID: boxID, Visible: true, Password: password}}) {
		t.Fatal("password protected notebook should be accessible after authorization")
	}
}

// TestFilterBlockInfoByPublishAccessFiltersSubFileCount 验证读者拿到的下级文档数
// 只统计发布可见的文档，避免据此推断被排除文档的数量。
func TestFilterBlockInfoByPublishAccessFiltersSubFileCount(t *testing.T) {
	const (
		boxID       = "20260726000000-boxid01"
		parentID    = "20260726000001-parent1"
		publicID    = "20260726000002-public1"
		hiddenID    = "20260726000003-hidden1"
		forbiddenID = "20260726000004-forbid1"
	)

	previousDataDir, previousBlockTreeDBPath, previousConf := util.DataDir, util.BlockTreeDBPath, Conf
	util.DataDir = t.TempDir()
	util.BlockTreeDBPath = filepath.Join(util.DataDir, "blocktree.db")
	Conf = NewAppConf()
	Conf.FileTree.Store(conf.NewFileTree())
	treenode.InitBlockTree(true)
	t.Cleanup(func() {
		treenode.CloseDatabase()
		util.DataDir, util.BlockTreeDBPath, Conf = previousDataDir, previousBlockTreeDBPath, previousConf
	})

	boxDir := filepath.Join(util.DataDir, boxID)
	if err := os.MkdirAll(filepath.Join(boxDir, parentID), 0755); err != nil {
		t.Fatal(err)
	}
	for _, target := range []struct{ dir, id string }{
		{".", parentID}, {parentID, publicID}, {parentID, hiddenID}, {parentID, forbiddenID},
	} {
		if err := os.WriteFile(filepath.Join(boxDir, target.dir, target.id+".sy"), []byte(`{"Properties":{}}`), 0644); err != nil {
			t.Fatal(err)
		}
	}

	parentPath := "/" + parentID + ".sy"
	treenode.IndexBlockTree(&parse.Tree{
		ID:    parentID,
		Box:   boxID,
		Path:  parentPath,
		HPath: "/" + parentID,
		Root:  &ast.Node{ID: parentID, Type: ast.NodeDocument},
	})

	publishAccess := PublishAccess{
		{ID: hiddenID, Visible: false},
		{ID: forbiddenID, Visible: false, Disable: true},
	}
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/", nil)
	c.Set(RoleContextKey, RoleReader)

	// SubFileCount 模拟 blockinfo 已按未过滤口径统计出的下级文档数
	filtered := FilterBlockInfoByPublishAccess(c, publishAccess, &BlockInfo{RootID: parentID, SubFileCount: 3, IAL: map[string]string{}})
	if 1 != filtered.SubFileCount {
		t.Fatalf("reader subfile count = %d, want only the published one", filtered.SubFileCount)
	}

	// 无法定位文档路径时不下发下级文档数
	missing := FilterBlockInfoByPublishAccess(c, publishAccess, &BlockInfo{RootID: "20260726000005-missing", SubFileCount: 5, IAL: map[string]string{}})
	if 0 != missing.SubFileCount {
		t.Fatalf("missing document subfile count = %d, want 0", missing.SubFileCount)
	}
}

// TestFilterBlockInfoByPublishAccessFiltersRefIDs 验证读者拿到的反链块 ID 与引用数
// 不包含禁止发布、密码保护文档中的引用块，同时保留发布可见的反链。
// https://github.com/siyuan-note/siyuan/security/advisories/GHSA-v758-8w88-pfr2
func TestFilterBlockInfoByPublishAccessFiltersRefIDs(t *testing.T) {
	const (
		boxID             = "20260919000000-boxid01"
		publicID          = "20260919000001-public1"
		visibleRefID      = "20260919000002-visref1"
		hiddenRefID       = "20260919000003-hidref1"
		disabledRefID     = "20260919000004-disref1"
		protectedRefID    = "20260919000005-protref1"
		disabledDocID     = "20260919000006-disable"
		protectedDocID    = "20260919000007-protect"
		protectedPassword = "protected-password"
	)

	previousDataDir, previousBlockTreeDBPath, previousConf := util.DataDir, util.BlockTreeDBPath, Conf
	util.DataDir = t.TempDir()
	util.BlockTreeDBPath = filepath.Join(util.DataDir, "blocktree.db")
	Conf = NewAppConf()
	Conf.FileTree.Store(conf.NewFileTree())
	treenode.InitBlockTree(true)
	t.Cleanup(func() {
		treenode.CloseDatabase()
		util.DataDir, util.BlockTreeDBPath, Conf = previousDataDir, previousBlockTreeDBPath, previousConf
	})

	boxDir := filepath.Join(util.DataDir, boxID)
	if err := os.MkdirAll(boxDir, 0755); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{publicID, visibleRefID, hiddenRefID, disabledRefID, protectedRefID, disabledDocID, protectedDocID} {
		if err := os.WriteFile(filepath.Join(boxDir, id+".sy"), []byte(`{"Properties":{}}`), 0644); err != nil {
			t.Fatal(err)
		}
	}

	// 禁止发布、密码保护文档中的引用块位于这两个文档路径下
	for _, target := range []struct{ id, path string }{
		{publicID, "/" + publicID + ".sy"},
		{visibleRefID, "/" + visibleRefID + ".sy"},
		{hiddenRefID, "/" + hiddenRefID + ".sy"},
		{disabledRefID, "/" + disabledDocID + "/" + disabledRefID + ".sy"},
		{protectedRefID, "/" + protectedDocID + "/" + protectedRefID + ".sy"},
		{disabledDocID, "/" + disabledDocID + ".sy"},
		{protectedDocID, "/" + protectedDocID + ".sy"},
	} {
		treenode.IndexBlockTree(&parse.Tree{
			ID:    target.id,
			Box:   boxID,
			Path:  target.path,
			HPath: "/" + target.id,
			Root:  &ast.Node{ID: target.id, Type: ast.NodeDocument},
		})
	}

	publishAccess := PublishAccess{
		{ID: disabledDocID, Visible: true, Disable: true},
		{ID: protectedDocID, Visible: true, Password: protectedPassword},
	}
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/", nil)
	c.Set(RoleContextKey, RoleReader)

	// RefIDs 模拟 blockinfo 已按未过滤口径查出的反链块 ID
	info := &BlockInfo{
		ID:       publicID,
		RootID:   publicID,
		RefIDs:   []string{visibleRefID, hiddenRefID, disabledRefID, protectedRefID},
		RefCount: 4,
		IAL:      map[string]string{},
	}
	filtered := FilterBlockInfoByPublishAccess(c, publishAccess, info)
	if 2 != len(filtered.RefIDs) || visibleRefID != filtered.RefIDs[0] || hiddenRefID != filtered.RefIDs[1] {
		t.Fatalf("reader reference IDs = %v, want the published and invisible backlinks", filtered.RefIDs)
	}
	if 2 != filtered.RefCount {
		t.Fatalf("reader reference count = %d, want the filtered count", filtered.RefCount)
	}

	// 授权后密码保护文档的反链可见，禁止发布文档的反链仍不可见
	c.Request.AddCookie(&http.Cookie{
		Name:  "publish-auth-" + protectedDocID,
		Value: PublishAuthCookieValue(protectedDocID, protectedPassword),
	})
	filtered = FilterBlockInfoByPublishAccess(c, publishAccess, &BlockInfo{
		ID:       publicID,
		RootID:   publicID,
		RefIDs:   []string{visibleRefID, hiddenRefID, disabledRefID, protectedRefID},
		RefCount: 4,
		IAL:      map[string]string{},
	})
	if 3 != len(filtered.RefIDs) || 3 != filtered.RefCount {
		t.Fatalf("authorized reader reference IDs = %v, count = %d, want the password protected backlink added",
			filtered.RefIDs, filtered.RefCount)
	}

	// 文档路径无法定位时不下发下级文档数，反链块 ID 仍按逐元素过滤结果给出
	missing := FilterBlockInfoByPublishAccess(c, publishAccess, &BlockInfo{
		ID:           "20260919000008-missing",
		RootID:       "20260919000008-missing",
		SubFileCount: 5,
		RefIDs:       []string{visibleRefID, disabledRefID},
		RefCount:     2,
		IAL:          map[string]string{},
	})
	if 0 != missing.SubFileCount {
		t.Fatalf("missing document subfile count = %d, want 0", missing.SubFileCount)
	}
	if 1 != len(missing.RefIDs) || visibleRefID != missing.RefIDs[0] || 1 != missing.RefCount {
		t.Fatalf("missing document reference IDs = %v, count = %d, want only the published backlink",
			missing.RefIDs, missing.RefCount)
	}

	// 原始未过滤反链在 API 层无 RefIDs 时仍给出空数组而不是 null
	empty := FilterBlockInfoByPublishAccess(c, publishAccess, &BlockInfo{ID: publicID, RootID: publicID, IAL: map[string]string{}})
	if nil == empty.RefIDs || 0 != len(empty.RefIDs) || 0 != empty.RefCount {
		t.Fatalf("document without references reference IDs = %v, count = %d, want empty slice", empty.RefIDs, empty.RefCount)
	}
}

func TestPublishIndividualBlockAccess(t *testing.T) {
	const blockID = "20261224000000-block01"
	bt := &treenode.BlockTree{ID: blockID, BoxID: "box", Path: "/document.sy"}
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/", nil)
	access := PublishAccess{{ID: blockID, Visible: true, Password: "password"}}
	check := func(want PublishAccessStatus, count int) {
		t.Helper()
		if got := GetBlockTreePublishAccessStatus(c, access, bt); got != want {
			t.Fatalf("status = %v, want %v", got, want)
		}
		blocks := FilterEmbedBlocksByPublishAccess(c, access, []*EmbedBlock{{Block: &Block{ID: blockID, Box: bt.BoxID, Path: bt.Path}}})
		nodes, _ := FilterGraphByPublishAccess(c, access, []*GraphNode{{ID: blockID, Box: bt.BoxID, Path: bt.Path}}, nil)
		if len(blocks) != count || len(nodes) != count {
			t.Fatalf("blocks = %d, graph nodes = %d, want %d", len(blocks), len(nodes), count)
		}
	}
	check(PublishAccessPasswordRequired, 0)
	c.Request.AddCookie(&http.Cookie{Name: "publish-auth-" + blockID, Value: PublishAuthCookieValue(blockID, "password")})
	check(PublishAccessAllowed, 1)
	access[0].Disable = true
	check(PublishAccessDenied, 0)
}

func TestPublishTemplateDependenciesAndSearch(t *testing.T) {
	relation := &av.Key{ID: "rel", Name: "Related", Type: av.KeyTypeRelation, Relation: &av.Relation{AvID: "target"}}
	rollup := &av.Key{ID: "sum", Name: "Total", Type: av.KeyTypeRollup, Rollup: &av.Rollup{RelationKeyID: "rel", KeyID: "amount"}}
	template := &av.Key{ID: "display", Name: "Display", Type: av.KeyTypeTemplate}
	source := &av.AttributeView{ID: "source", KeyValues: []*av.KeyValues{
		{Key: relation, Values: []*av.Value{{BlockID: "row", Type: av.KeyTypeRelation, Relation: &av.ValueRelation{BlockIDs: []string{"item"}}}}},
		{Key: rollup}, {Key: template},
	}}
	target := &av.AttributeView{ID: "target", KeyValues: []*av.KeyValues{{Key: &av.Key{ID: "amount", Type: av.KeyTypeNumber}}}}
	filter := &attributeViewPublishAccessFilter{attributeViews: map[string]*av.AttributeView{"target": target},
		attributeAccess: map[string]bool{"target": true}, itemAccess: map[string]map[string]bool{"target": {"item": true}}}
	original := &av.Value{KeyID: template.ID, BlockID: "row", Type: av.KeyTypeTemplate, Template: &av.ValueTemplate{Content: "derived"}}
	for _, expression := range []string{".action{.Related}", ".action{.Total}"} {
		template.Template = expression
		for _, test := range []struct {
			database, row bool
			matches       int
		}{{false, true, 0}, {true, false, 0}, {true, true, 1}} {
			filter.attributeAccess["target"] = test.database
			filter.itemAccess["target"]["item"] = test.row
			table := &av.Table{Rows: []*av.TableRow{{ID: "row", Cells: []*av.TableCell{{BaseValue: &av.BaseValue{Value: original, ValueType: av.KeyTypeTemplate}}}}}}
			filter.filterViewable(source, table)
			sql.FilterAttributeViewByQuery("derived", table)
			if len(table.Rows) != test.matches || original.Template.Content != "derived" {
				t.Fatalf("unexpected template filtering for %s, %+v", expression, test)
			}
		}
	}
}

func TestPublishGroupMetadataUsesStoredMembership(t *testing.T) {
	view := &av.View{ID: "view", Group: &av.ViewGroup{Field: "text"}, Groups: []*av.View{
		{ID: "restricted", GroupItemIDs: []string{"private"}},
		{ID: "shared", GroupItemIDs: []string{"private", "public"}},
		{ID: "empty"},
	}}
	source := &av.AttributeView{ID: "source", Views: []*av.View{view}, KeyValues: []*av.KeyValues{{Key: &av.Key{ID: "text", Type: av.KeyTypeText}}}}
	filter := &attributeViewPublishAccessFilter{itemAccess: map[string]map[string]bool{"source": {"private": false, "public": true}}}
	for _, layout := range []av.LayoutType{av.LayoutTypeTable, av.LayoutTypeGallery, av.LayoutTypeKanban} {
		instance := &av.BaseInstance{ID: view.ID}
		for _, group := range view.Groups {
			instance.Groups = append(instance.Groups, &av.Table{BaseInstance: &av.BaseInstance{ID: group.ID, Name: group.ID, GroupValue: &av.Value{Type: av.KeyTypeText, Text: &av.ValueText{Content: group.ID}}}})
		}
		var result av.Viewable = &av.Table{BaseInstance: instance}
		if layout == av.LayoutTypeGallery {
			result = &av.Gallery{BaseInstance: instance}
		}
		if layout == av.LayoutTypeKanban {
			result = &av.Kanban{BaseInstance: instance}
		}
		filter.filterViewable(source, result)
		if len(instance.Groups) != 2 || instance.Groups[0].GetID() != "shared" || instance.Groups[1].GetID() != "empty" {
			t.Fatalf("unexpected groups in %s: %+v", layout, instance.Groups)
		}
	}
}

func TestPublishGroupRenderingWithAndWithoutRows(t *testing.T) {
	_, db, _, ids := relationDetailFixture(t)
	restricted := db.GetBlockValue(ids[1])
	restricted.IsDetached = false
	restricted.Block.ID = ast.NewNodeID()
	view := db.Views[0]
	view.Group = &av.ViewGroup{Field: db.GetBlockKey().ID, Method: av.GroupMethodValue, Order: av.GroupOrderAsc}
	regenAttrViewGroups(db)
	if err := av.SaveAttributeView(db); err != nil {
		t.Fatal(err)
	}
	access := PublishAccess{{ID: restricted.Block.ID, Disable: true}}
	filter := func(v av.Viewable) av.Viewable {
		return FilterAttributeViewByPublishAccess(nil, access, db.ID, "", v)
	}
	for _, metadataOnly := range []bool{true, false} {
		result, _, _, err := RenderAttributeViewWithTargetOptions("", db.ID, view.ID, "", 1, 50, nil, "", false, metadataOnly, "", "",
			AttributeViewRenderOptions{ReadOnly: true, ScopeFilter: filter})
		if err != nil {
			t.Fatal(err)
		}
		data, err := json.Marshal(filter(result))
		if err != nil {
			t.Fatal(err)
		}
		if strings.Contains(string(data), "Target 1") || !strings.Contains(string(data), "Target 2") {
			t.Fatalf("incorrect group visibility with ignoreRows=%v: %s", metadataOnly, data)
		}
	}
}
