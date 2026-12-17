// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"github.com/88250/lute/ast"
	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/cache"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

type attributeViewContextFilterAPIFixture struct {
	attrView      *av.AttributeView
	databaseID    string
	paragraphID   string
	relationKeyID string
	textKeyID     string
}

func TestAPIContractSearchAttributeViewExcludeBoundBlocks(t *testing.T) {
	fixture := setupAttributeViewContextFilterAPITest(t)
	db := fixture.attrView
	tree, err := model.LoadTreeByBlockIDInExactBox(fixture.paragraphID, "")
	if err != nil {
		t.Fatal(err)
	}
	box := &model.Box{ID: tree.Box}
	if err = box.SaveConf(conf.NewBoxConf()); err != nil {
		t.Fatal(err)
	}
	// 文档与段落都带有数据库属性，只有段落实际绑定。
	tree.Root.SetIALAttr(av.NodeAttrNameAvs, db.ID)
	treenode.GetNodeInTree(tree, fixture.paragraphID).SetIALAttr(av.NodeAttrNameAvs, db.ID)
	if _, err = filesys.WriteTree(tree); err != nil {
		t.Fatal(err)
	}
	db.Name = "Projects"
	db.Views[0].Name = "Overview"
	primary := db.GetBlockKeyValues()
	itemID := ast.NewNodeID()
	primary.Values = []*av.Value{{ID: ast.NewNodeID(), KeyID: primary.Key.ID, BlockID: itemID,
		Type: av.KeyTypeBlock, Block: &av.ValueBlock{ID: fixture.paragraphID, Content: "Context filter"}}}
	db.Views[0].ItemIDs = []string{itemID}
	db.Views[0].Filters = []*av.ViewFilter{{Column: primary.Key.ID, Operator: av.FilterOperatorContains,
		Value: &av.Value{Type: av.KeyTypeBlock, Block: &av.ValueBlock{Content: "hidden"}}}}
	if err = av.SaveAttributeView(db); err != nil {
		t.Fatal(err)
	}
	av.UpsertBlockRel(db.ID, fixture.databaseID)
	const path = "/api/av/searchAttributeView"
	check := func(keyword string, ids []string, want int) {
		t.Helper()
		payload := map[string]any{"keyword": keyword, "includeViewMatches": true}
		if len(ids) > 0 {
			payload["blockID"] = ids[0]
			payload["excludeBoundBlockIDs"] = ids
		}
		recorder := callAttributeViewContextFilterAPI(t, path, payload, searchAttributeView)
		requireAPIContract(t, http.MethodPost, path, recorder)
		var response struct {
			Code int                       `json:"code"`
			Data *apicontract.AVSearchData `json:"data"`
		}
		decodeAttributeViewContextFilterAPIResponse(t, recorder, &response)
		if response.Code != 0 || response.Data == nil || len(response.Data.Results) != want {
			t.Fatalf("search %q for %v expected %d results: %s", keyword, ids, want, recorder.Body.String())
		}
		if want == 1 {
			result := response.Data.Results[0]
			if result.AvID != db.ID || len(result.Children) != 1 || keyword == "Overview" && !result.Children[0].Matched {
				t.Fatalf("unexpected database or view: %s", recorder.Body.String())
			}
		}
	}
	for _, keyword := range []string{"", "Projects", "Overview"} {
		check(keyword, nil, 1)
		check(keyword, []string{fixture.paragraphID}, 0)
		check(keyword, []string{tree.Root.ID}, 1)
		check(keyword, []string{fixture.paragraphID, tree.Root.ID}, 1)
	}
	primary.Values[0].Block.ID = tree.Root.ID
	if err = av.SaveAttributeView(db); err != nil {
		t.Fatal(err)
	}
	check("Overview", []string{fixture.paragraphID}, 1)
	check("Projects", []string{tree.Root.ID}, 0)
}

func TestSetAttrViewContextFilterHandler(t *testing.T) {
	fixture := setupAttributeViewContextFilterAPITest(t)

	success := callAttributeViewContextFilterAPI(t, "/api/av/setAttrViewContextFilter", map[string]any{
		"avID": fixture.attrView.ID, "blockID": fixture.databaseID, "keyID": fixture.relationKeyID,
	}, setAttrViewContextFilter)
	var successResponse struct {
		Code int `json:"code"`
		Data struct {
			ContextFilter *av.AttributeViewContextFilter `json:"contextFilter"`
		} `json:"data"`
	}
	decodeAttributeViewContextFilterAPIResponse(t, success, &successResponse)
	if 0 != successResponse.Code || nil == successResponse.Data.ContextFilter ||
		fixture.relationKeyID != successResponse.Data.ContextFilter.KeyID {
		t.Fatalf("unexpected successful setter response: %s", success.Body.String())
	}

	for _, test := range []struct {
		name    string
		blockID string
		keyID   string
	}{
		{name: "non relation key", blockID: fixture.databaseID, keyID: fixture.textKeyID},
		{name: "non database carrier", blockID: fixture.paragraphID, keyID: fixture.relationKeyID},
	} {
		t.Run(test.name, func(t *testing.T) {
			response := callAttributeViewContextFilterAPI(t, "/api/av/setAttrViewContextFilter", map[string]any{
				"avID": fixture.attrView.ID, "blockID": test.blockID, "keyID": test.keyID,
			}, setAttrViewContextFilter)
			var result struct {
				Code int `json:"code"`
			}
			decodeAttributeViewContextFilterAPIResponse(t, response, &result)
			if -1 != result.Code {
				t.Fatalf("invalid setter request was accepted: %s", response.Body.String())
			}
		})
	}
}

func TestAPIContractAVRelationRollupContextFilter(t *testing.T) {
	if os.Getenv("SIYUAN_TEST_API_RELATION_ROLLUP") != "1" {
		// 写入数据库块需要进程级索引队列，使用独立进程初始化，避免污染其他 API 测试。
		ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
		defer cancel()
		command := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestAPIContractAVRelationRollupContextFilter$", "-test.v")
		command.Env = append(os.Environ(), "SIYUAN_TEST_API_RELATION_ROLLUP=1")
		if output, err := command.CombinedOutput(); nil != err {
			t.Fatalf("relation rollup API subprocess failed: %v\n%s", err, output)
		}
		return
	}
	root := t.TempDir()
	util.DataDir, util.TempDir, util.ConfDir = root, root, root
	util.QueueDir = filepath.Join(root, "queue")
	util.DBPath, util.HistoryDBPath = filepath.Join(root, "siyuan.db"), filepath.Join(root, "history.db")
	util.AssetContentDBPath, util.BlockTreeDBPath = filepath.Join(root, "asset_content.db"), filepath.Join(root, "blocktree.db")
	sql.InitDatabase(true)
	sql.InitHistoryDatabase(true)
	sql.InitAssetContentDatabase(true)
	t.Cleanup(sql.CloseDatabase)
	fixture := setupAttributeViewContextFilterAPITest(t)
	util.TimeLangs["en"] = map[string]any{}
	for _, key := range []string{"albl", "blbl", "now", "1s", "xs", "1m", "xm", "1h", "xh", "1d", "xd", "1w", "xw", "1M", "xM", "1y", "2y", "xy", "max"} {
		util.TimeLangs["en"][key] = "time"
	}
	rollup := &av.Key{ID: "rollup-employees", Name: "Employees", Type: av.KeyTypeRollup,
		Rollup: &av.Rollup{RelationKeyID: fixture.relationKeyID, KeyID: fixture.relationKeyID}}
	fixture.attrView.KeyValues = append(fixture.attrView.KeyValues, &av.KeyValues{Key: rollup})
	if err := av.SaveAttributeView(fixture.attrView); nil != err {
		t.Fatal(err)
	}
	response := callAttributeViewContextFilterAPI(t, "/api/av/setAttrViewContextFilter", map[string]any{
		"avID": fixture.attrView.ID, "blockID": fixture.databaseID, "keyID": rollup.ID,
	}, setAttrViewContextFilter)
	var result struct {
		Code int `json:"code"`
		Data struct {
			ContextFilter *av.AttributeViewContextFilter `json:"contextFilter"`
		} `json:"data"`
	}
	decodeAttributeViewContextFilterAPIResponse(t, response, &result)
	if result.Code != 0 || nil == result.Data.ContextFilter || result.Data.ContextFilter.KeyID != rollup.ID {
		t.Fatalf("valid relation rollup rejected: %s", response.Body.String())
	}
	rollup.Rollup.Calc = &av.RollupCalc{Operator: av.CalcOperatorCountAll}
	if err := av.SaveAttributeView(fixture.attrView); nil != err {
		t.Fatal(err)
	}
	response = callAttributeViewContextFilterAPI(t, "/api/av/setAttrViewContextFilter", map[string]any{
		"avID": fixture.attrView.ID, "blockID": fixture.databaseID, "keyID": rollup.ID,
	}, setAttrViewContextFilter)
	decodeAttributeViewContextFilterAPIResponse(t, response, &result)
	if result.Code != -1 {
		t.Fatalf("numeric rollup accepted as a relation: %s", response.Body.String())
	}
}

func TestRenderAttributeViewReturnsContextFilterMetadata(t *testing.T) {
	fixture := setupAttributeViewContextFilterAPITest(t)
	payload := map[string]any{
		"id": fixture.attrView.ID, "blockID": fixture.databaseID, "viewID": fixture.attrView.Views[0].ID,
		"page": 1, "pageSize": -1, "createIfNotExist": false, "ignoreRows": true,
	}
	response := callAttributeViewContextFilterAPI(t, "/api/av/renderAttributeView", payload, renderAttributeView)
	var result struct {
		Code int `json:"code"`
		Data struct {
			ContextFilter       *av.AttributeViewContextFilter        `json:"contextFilter"`
			ContextFilterFields []*av.AttributeViewContextFilterField `json:"contextFilterFields"`
		} `json:"data"`
	}
	decodeAttributeViewContextFilterAPIResponse(t, response, &result)
	if 0 != result.Code || nil == result.Data.ContextFilter ||
		fixture.relationKeyID != result.Data.ContextFilter.KeyID {
		t.Fatalf("render response omitted the instance context filter: %s", response.Body.String())
	}
	if 1 != len(result.Data.ContextFilterFields) {
		t.Fatalf("unexpected render context filter fields: %s", response.Body.String())
	}
	field := result.Data.ContextFilterFields[0]
	if fixture.relationKeyID != field.ID || "Project" != field.Name || "1f4c1" != field.Icon ||
		fixture.attrView.ID != field.TargetAvID {
		t.Fatalf("unexpected render context filter field: %#v", field)
	}

	readOnlyResponse := callAttributeViewContextFilterAPIWithRole(t, "/api/av/renderAttributeView", payload,
		renderAttributeView, model.RoleReader)
	var readOnlyResult struct {
		Code int `json:"code"`
		Data struct {
			ContextFilter       *av.AttributeViewContextFilter        `json:"contextFilter"`
			ContextFilterFields []*av.AttributeViewContextFilterField `json:"contextFilterFields"`
		} `json:"data"`
	}
	decodeAttributeViewContextFilterAPIResponse(t, readOnlyResponse, &readOnlyResult)
	if 0 != readOnlyResult.Code || nil != readOnlyResult.Data.ContextFilter ||
		0 != len(readOnlyResult.Data.ContextFilterFields) {
		t.Fatalf("read-only render leaked context filter metadata: %s", readOnlyResponse.Body.String())
	}
}

func setupAttributeViewContextFilterAPITest(t *testing.T) *attributeViewContextFilterAPIFixture {
	t.Helper()
	gin.SetMode(gin.TestMode)

	oldDataDir, oldBlockTreeDBPath := util.DataDir, util.BlockTreeDBPath
	oldLang, oldLangs, oldAttrViewLangs := util.Lang, util.Langs, util.AttrViewLangs
	oldConf := model.Conf
	util.DataDir = t.TempDir()
	util.BlockTreeDBPath = filepath.Join(util.DataDir, "blocktree.db")
	util.Lang = "en"
	util.Langs = map[string]map[int]string{"en": {105: "Database", 314: "Database is unavailable"}}
	util.AttrViewLangs = map[string]map[string]any{
		"en": {"key": "Key", "select": "Select", "table": "Table"},
	}
	model.Conf = model.NewAppConf()
	model.Conf.Lang = "en"
	model.Conf.FileTree.Store(conf.NewFileTree())
	model.Conf.Sync.Store(conf.NewSync())
	cache.ClearAVCache()
	treenode.InitBlockTree(true)
	t.Cleanup(func() {
		cache.ClearAVCache()
		treenode.CloseDatabase()
		util.DataDir, util.BlockTreeDBPath = oldDataDir, oldBlockTreeDBPath
		util.Lang, util.Langs, util.AttrViewLangs = oldLang, oldLangs, oldAttrViewLangs
		model.Conf = oldConf
		if "" != oldBlockTreeDBPath {
			treenode.InitBlockTree(false)
		}
	})

	const (
		boxID           = "20260904002000-ctxbox0"
		documentID      = "20260904002001-ctxdoc0"
		databaseID      = "20260904002002-ctxav00"
		paragraphID     = "20260904002003-ctxpara"
		attributeViewID = "20260904002004-ctxdata"
		relationKeyID   = "20260904002005-ctxrel0"
		textKeyID       = "20260904002006-ctxtext"
	)
	attrView := av.NewAttributeView(attributeViewID)
	attrView.KeyValues = append(attrView.KeyValues,
		&av.KeyValues{Key: &av.Key{
			ID: relationKeyID, Name: "Project", Icon: "1f4c1", Type: av.KeyTypeRelation,
			Relation: &av.Relation{AvID: attributeViewID},
		}},
		&av.KeyValues{Key: &av.Key{ID: textKeyID, Name: "Text", Type: av.KeyTypeText}},
	)
	if err := av.SaveAttributeView(attrView); nil != err {
		t.Fatal(err)
	}
	t.Cleanup(func() { av.SetAVBoxID(attributeViewID, "") })

	contextFilter := &av.AttributeViewContextFilter{
		Spec: av.AttributeViewContextFilterSpec, KeyID: relationKeyID,
	}
	raw, err := contextFilter.Marshal()
	if nil != err {
		t.Fatal(err)
	}
	tree := treenode.NewTree(boxID, "/"+documentID+".sy", "/Context filter", "Context filter")
	for nil != tree.Root.FirstChild {
		tree.Root.FirstChild.Unlink()
	}
	database := &ast.Node{
		Type: ast.NodeAttributeView, ID: databaseID, AttributeViewID: attributeViewID,
		AttributeViewType: string(av.LayoutTypeTable),
	}
	database.SetIALAttr("id", databaseID)
	database.SetIALAttr(av.NodeAttrView, attrView.Views[0].ID)
	database.SetIALAttr(av.NodeAttrContextFilter, raw)
	paragraph := &ast.Node{Type: ast.NodeParagraph, ID: paragraphID}
	paragraph.SetIALAttr("id", paragraphID)
	paragraph.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte("not a database")})
	tree.Root.AppendChild(database)
	tree.Root.AppendChild(paragraph)
	if _, err = filesys.WriteTree(tree); nil != err {
		t.Fatal(err)
	}
	treenode.UpsertBlockTree(tree)

	return &attributeViewContextFilterAPIFixture{
		attrView: attrView, databaseID: databaseID, paragraphID: paragraphID,
		relationKeyID: relationKeyID, textKeyID: textKeyID,
	}
}

func callAttributeViewContextFilterAPI(t *testing.T, path string, payload map[string]any,
	handler gin.HandlerFunc) *httptest.ResponseRecorder {
	return callAttributeViewContextFilterAPIWithRole(t, path, payload, handler, model.RoleAdministrator)
}

func callAttributeViewContextFilterAPIWithRole(t *testing.T, path string, payload map[string]any,
	handler gin.HandlerFunc, role model.Role) *httptest.ResponseRecorder {
	t.Helper()
	body, err := json.Marshal(payload)
	if nil != err {
		t.Fatal(err)
	}
	recorder := httptest.NewRecorder()
	context, _ := gin.CreateTestContext(recorder)
	context.Request = httptest.NewRequest(http.MethodPost, path, bytes.NewReader(body))
	context.Request.Header.Set("Content-Type", "application/json")
	context.Set(model.RoleContextKey, role)
	handler(context)
	return recorder
}

func decodeAttributeViewContextFilterAPIResponse(t *testing.T, recorder *httptest.ResponseRecorder, target any) {
	t.Helper()
	if err := json.Unmarshal(recorder.Body.Bytes(), target); nil != err {
		t.Fatalf("decode API response failed: %v\n%s", err, recorder.Body.String())
	}
}
