// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/treenode"
)

func TestAVContractChartPublishScope(t *testing.T) {
	fixture := setupAttributeViewContextFilterAPITest(t)
	db := fixture.attrView
	boxID := treenode.GetBlockTree(fixture.databaseID).BoxID
	hostID, privateID, carrierID := ast.NewNodeID(), ast.NewNodeID(), ast.NewNodeID()
	host := treenode.NewTree(boxID, "/"+hostID+".sy", "/Chart", "Chart")
	view := db.Views[0]
	carrier := &ast.Node{Type: ast.NodeAttributeView, ID: carrierID, AttributeViewID: db.ID, AttributeViewType: "chart"}
	carrier.SetIALAttr("id", carrierID)
	carrier.SetIALAttr(av.NodeAttrView, view.ID)
	host.Root.AppendChild(carrier)
	private := treenode.NewTree(boxID, "/"+privateID+".sy", "/Private", "Private")
	if _, err := filesys.WriteTree(host); err != nil {
		t.Fatal(err)
	}
	if _, err := filesys.WriteTree(private); err != nil {
		t.Fatal(err)
	}
	treenode.UpsertBlockTree(host)
	treenode.UpsertBlockTree(private)

	view.LayoutType = av.LayoutTypeChart
	view.Chart = av.NewChartSettings()
	view.Chart.GroupKeyID = fixture.textKeyID
	view.Table.Columns = append(view.Table.Columns, &av.ViewTableColumn{BaseField: &av.BaseField{ID: fixture.textKeyID}})
	number := &av.KeyValues{Key: av.NewKey(ast.NewNodeID(), "Amount", "", av.KeyTypeNumber)}
	view.Table.Columns = append(view.Table.Columns, &av.ViewTableColumn{BaseField: &av.BaseField{ID: number.Key.ID}})
	db.KeyValues = append(db.KeyValues, number)
	view.Chart.NumberKeyID = number.Key.ID
	group, _ := db.GetKeyValues(fixture.textKeyID)
	primary := db.GetBlockKeyValues()
	const canary = "private chart category"
	for id, label := range map[string]string{privateID: canary, hostID: "visible"} {
		primary.Values = append(primary.Values, &av.Value{ID: ast.NewNodeID(), BlockID: id, KeyID: primary.Key.ID,
			Type: av.KeyTypeBlock, Block: &av.ValueBlock{ID: id, Content: label}})
		amount := 2.0
		if id == privateID {
			amount = 829192
		}
		number.Values = append(number.Values, &av.Value{ID: ast.NewNodeID(), BlockID: id, KeyID: number.Key.ID,
			Type: av.KeyTypeNumber, Number: &av.ValueNumber{Content: amount, IsNotEmpty: true}})
		group.Values = append(group.Values, &av.Value{ID: ast.NewNodeID(), BlockID: id, KeyID: group.Key.ID,
			Type: av.KeyTypeText, Text: &av.ValueText{Content: label}})
	}
	previous := model.GetPublishAccess()
	t.Cleanup(func() { _ = model.SetPublishAccess(previous) })
	if err := model.SetPublishAccess(model.PublishAccess{{ID: privateID, Disable: true}}); err != nil {
		t.Fatal(err)
	}
	const path = "/api/av/renderAttributeView"
	for _, metric := range []string{"count", "sum", "average"} {
		view.Chart.Aggregate = metric
		if err := av.SaveAttributeView(db); err != nil {
			t.Fatal(err)
		}
		for _, test := range []struct {
			role model.Role
			rows int
		}{{model.RoleReader, 1}, {model.RoleAdministrator, 2}} {
			response := callAttributeViewContextFilterAPIWithRole(t, path, map[string]any{
				"id": db.ID, "blockID": carrierID, "viewID": view.ID, "page": 2, "pageSize": 1,
			}, renderAttributeView, test.role)
			requireAPIContract(t, http.MethodPost, path, response)
			var result struct {
				Code int
				Data struct {
					View struct {
						ChartPoints []av.ChartPoint
						RowCount    int
						Rows        []any
					}
				}
			}
			if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
				t.Fatal(err)
			}
			v := result.Data.View
			if result.Code != 0 || v.RowCount != test.rows || len(v.ChartPoints) != test.rows || len(v.Rows) != 0 ||
				(bytes.Contains(response.Body.Bytes(), []byte(canary)) != (test.role == model.RoleAdministrator)) {
				t.Fatalf("unexpected %s chart response for %v: %s", metric, test.role, response.Body)
			}
			for _, point := range v.ChartPoints {
				want := 1.0
				if metric != "count" {
					want = 2
					if point.Name == canary {
						want = 829192
					}
				}
				if point.Value != want || (point.Samples == 1) != (metric == "average") {
					t.Fatalf("unexpected %s result %+v for %v", metric, point, test.role)
				}
			}
		}
	}
}
