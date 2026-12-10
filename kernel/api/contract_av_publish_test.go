// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/treenode"
)

func TestAVContractPublishCalculatesWithAuthorizedRelationValues(t *testing.T) {
	fixture := setupAttributeViewContextFilterAPITest(t)
	database := fixture.attrView
	view := database.Views[0]
	view.Table.Columns = []*av.ViewTableColumn{
		{BaseField: &av.BaseField{ID: database.GetBlockKey().ID}},
		{BaseField: &av.BaseField{ID: fixture.relationKeyID}, Calc: &av.FieldCalc{
			Operator: av.CalcOperatorTemplate,
			Template: `.action{range .strings}.action{.}.action{end}`,
			Result:   &av.Value{Type: av.KeyTypeText, Text: &av.ValueText{Content: "stored-statistic"}},
		}},
	}
	privateID := ast.NewNodeID()
	carrier := treenode.GetBlockTree(fixture.databaseID)
	private := treenode.NewTree(carrier.BoxID, "/"+privateID+".sy", "/Private", "private-statistic")
	if _, err := filesys.WriteTree(private); err != nil {
		t.Fatal(err)
	}
	treenode.UpsertBlockTree(private)
	primary := database.GetBlockKeyValues()
	publicItem := ast.NewNodeID()
	primary.Values = []*av.Value{
		{ID: ast.NewNodeID(), BlockID: publicItem, KeyID: primary.Key.ID, Type: av.KeyTypeBlock, IsDetached: true,
			Block: &av.ValueBlock{Content: "public-statistic"}},
		{ID: ast.NewNodeID(), BlockID: privateID, KeyID: primary.Key.ID, Type: av.KeyTypeBlock,
			Block: &av.ValueBlock{ID: privateID, Content: "private-statistic"}},
	}
	for _, field := range database.KeyValues {
		if field.Key.ID == fixture.relationKeyID {
			field.Values = []*av.Value{{ID: ast.NewNodeID(), BlockID: publicItem, KeyID: field.Key.ID, Type: av.KeyTypeRelation,
				Relation: &av.ValueRelation{BlockIDs: []string{privateID, publicItem}}}}
		}
	}
	view.ItemIDs = []string{publicItem, privateID}
	if err := av.SaveAttributeView(database); err != nil {
		t.Fatal(err)
	}
	av.UpsertBlockRel(database.ID, fixture.databaseID)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/api/av/renderAttributeView", nil)
	access := model.PublishAccess{{ID: privateID, Visible: true, Password: "private"}}
	filter := func(view av.Viewable) av.Viewable {
		return model.FilterAttributeViewByPublishAccess(c, access, database.ID, "", view)
	}

	for _, ignoreRows := range []bool{false, true} {
		response := renderAttrView("", database.ID, view.ID, "", 1, 10, nil, av.LayoutTypeTable,
			false, ignoreRows, "", "", filter, true)
		data, err := json.Marshal(response)
		if err != nil {
			t.Fatal(err)
		}
		if response.Code() != 0 || strings.Contains(string(data), "private-statistic") ||
			strings.Contains(string(data), "stored-statistic") {
			t.Fatalf("unexpected published rendering: %s", data)
		}
		if !ignoreRows {
			var result struct {
				Data struct {
					View av.Table
				}
			}
			if err = json.Unmarshal(data, &result); err != nil {
				t.Fatal(err)
			}
			column := result.Data.View.GetColumn(fixture.relationKeyID)
			if column == nil || column.GetCalc() == nil || column.GetCalc().Result == nil ||
				column.GetCalc().Result.Text == nil || column.GetCalc().Result.Text.Content != "public-statistic" {
				t.Fatalf("authorized calculation missing: %s", data)
			}
		}
	}
}

func TestAVContractPublishHidesDatabasesWithOnlyUnlistedCarriers(t *testing.T) {
	fixture := setupAttributeViewContextFilterAPITest(t)
	av.UpsertBlockRel(fixture.attrView.ID, fixture.databaseID)
	carrier := treenode.GetBlockTree(fixture.databaseID)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/api/filetree/getDoc", nil)
	for _, visible := range []bool{true, false} {
		access := model.PublishAccess{{ID: carrier.RootID, Visible: visible}}
		info := model.FilterBlockInfoByPublishAccess(c, access, &model.BlockInfo{
			IAL:       map[string]string{av.NodeAttrNameAvs: fixture.attrView.ID},
			AttrViews: []*model.AttrView{{ID: fixture.attrView.ID}},
		})
		if (len(info.AttrViews) != 0) != visible || (info.IAL[av.NodeAttrNameAvs] != "") != visible {
			t.Fatalf("visibility %v: unexpected database metadata: %+v", visible, info)
		}
		if model.CheckAttributeViewBlockAccessableByPublishAccess(c, access, fixture.attrView.ID, "") != visible {
			t.Fatalf("visibility %v: unexpected database access without a carrier", visible)
		}
	}
}

func TestAVContractPublishTargetRespectsItemAccess(t *testing.T) {
	fixture := setupAttributeViewContextFilterAPITest(t)
	database := fixture.attrView
	carrier := treenode.GetBlockTree(fixture.databaseID)
	disabledID, publicID, unknownID := ast.NewNodeID(), ast.NewNodeID(), ast.NewNodeID()
	disabled := treenode.NewTree(carrier.BoxID, "/"+disabledID+".sy", "/Disabled", "Disabled")
	if _, err := filesys.WriteTree(disabled); err != nil {
		t.Fatal(err)
	}
	treenode.UpsertBlockTree(disabled)
	primary := database.GetBlockKeyValues()
	primary.Values = []*av.Value{
		{ID: ast.NewNodeID(), BlockID: disabledID, KeyID: primary.Key.ID, Type: av.KeyTypeBlock,
			Block: &av.ValueBlock{ID: disabledID, Content: "Disabled"}},
		{ID: ast.NewNodeID(), BlockID: publicID, KeyID: primary.Key.ID, Type: av.KeyTypeBlock,
			IsDetached: true, Block: &av.ValueBlock{Content: "Public"}},
	}
	database.Views[0].ItemIDs = []string{disabledID, publicID}
	if err := av.SaveAttributeView(database); err != nil {
		t.Fatal(err)
	}
	av.UpsertBlockRel(database.ID, fixture.databaseID)
	previous := model.GetPublishAccess()
	t.Cleanup(func() {
		if err := model.SetPublishAccess(previous); err != nil {
			t.Error(err)
		}
	})
	if err := model.SetPublishAccess(model.PublishAccess{{ID: disabledID, Visible: true, Disable: true}}); err != nil {
		t.Fatal(err)
	}

	for _, test := range []struct {
		id, query, status string
	}{
		{disabledID, "", "itemNotFound"},
		{unknownID, "", "itemNotFound"},
		{publicID, "", "visible"},
		{publicID, "non-matching search", "filtered"},
	} {
		path := "/api/av/renderAttributeView"
		response := callAttributeViewContextFilterAPIWithRole(t, path, map[string]any{
			"id": database.ID, "targetItemID": test.id, "query": test.query, "pageSize": 10,
		}, renderAttributeView, model.RoleReader)
		var body struct {
			Code int
			Data struct {
				Target apicontract.AVAttributeViewRenderTarget
			}
		}
		if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil || body.Code != 0 ||
			body.Data.Target.ItemID != test.id || body.Data.Target.Status != test.status {
			t.Fatalf("expected target status %q: %s, %v", test.status, response.Body, err)
		}
		if test.status == "itemNotFound" && (body.Data.Target.Index != 0 || body.Data.Target.Offset != 0 ||
			body.Data.Target.PageSize != 0 || body.Data.Target.GroupID != "" || len(body.Data.Target.AncestorIDs) != 0) {
			t.Fatalf("missing target returned positioning metadata: %+v", body.Data.Target)
		}
	}
}
