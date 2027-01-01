// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/88250/lute/parse"
	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/cache"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestAPIContractSearchPermissions(t *testing.T) {
	previousConf, previousReadOnly := model.Conf, util.ReadOnly
	model.Conf = model.NewAppConf()
	t.Cleanup(func() { model.Conf, util.ReadOnly = previousConf, previousReadOnly })
	for _, entry := range []struct {
		path, body string
		role       model.Role
		readOnly   bool
		code       int
		data       string
	}{
		{"fullTextSearchBlock", `{"method":2}`, model.RoleEditor, false, -1, `null`},
		{"fullTextSearchAssetContent", `{"method":2}`, model.RoleReader, false, -1, `null`},
		{"fullTextSearchBlock", `{"method":2}`, model.RoleAdministrator, true, -1, `{"closeTimeout":5000}`},
		{"fullTextSearchAssetContent", `{"method":2}`, model.RoleAdministrator, true, -1, `{"closeTimeout":5000}`},
		{"updateEmbedBlock", `invalid JSON`, model.RoleReader, false, 0, `null`},
		{"searchRefBlock", `{"reqId":{"sequence":12},"rootID":false}`, model.RoleEditor, false, 0, `{"reqId":{"sequence":12}}`},
	} {
		util.ReadOnly = entry.readOnly
		engine := gin.New()
		engine.Use(func(c *gin.Context) { c.Set(model.RoleContextKey, entry.role) })
		engine.POST("/api/search/fullTextSearchBlock", fullTextSearchBlock)
		engine.POST("/api/search/fullTextSearchAssetContent", fullTextSearchAssetContent)
		engine.POST("/api/search/updateEmbedBlock", updateEmbedBlock)
		engine.POST("/api/search/searchRefBlock", searchRefBlock)
		path := "/api/search/" + entry.path
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, httptest.NewRequest("POST", path, strings.NewReader(entry.body)))
		requireAPIContract(t, "POST", path, recorder)
		var response struct {
			Code int             `json:"code"`
			Data json.RawMessage `json:"data"`
		}
		if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil || response.Code != entry.code || string(response.Data) != entry.data {
			t.Fatalf("search permission response changed: %s: %s, %v", path, recorder.Body.String(), err)
		}
	}
}

func TestAPIContractSearchAssetFilters(t *testing.T) {
	assetsDir := setupAssetContractWorkspace(t)
	model.Conf.Search.Store(conf.NewSearch())
	files := []string{"alpha-cover.png", "alpha-note.txt", "beta-cover.PNG", "covers/gamma-cover.webp"}
	for _, name := range files {
		path := filepath.Join(assetsDir, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte("asset"), 0644); err != nil {
			t.Fatal(err)
		}
	}
	cache.LoadAssets()
	t.Cleanup(func() {
		for _, name := range files {
			_ = os.Remove(filepath.Join(assetsDir, filepath.FromSlash(name)))
		}
		cache.LoadAssets()
	})
	engine := gin.New()
	engine.Use(func(c *gin.Context) { c.Set(model.RoleContextKey, model.RoleAdministrator) })
	engine.POST("/api/search/searchAsset", model.CheckAuth, model.CheckAdminRole, model.CheckReadonly, searchAsset)
	search := func(body string) (int, []string) {
		t.Helper()
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, httptest.NewRequest("POST", "/api/search/searchAsset", strings.NewReader(body)))
		requireAPIContract(t, "POST", "/api/search/searchAsset", recorder)
		var response struct {
			Code int                        `json:"code"`
			Data []*apicontract.SearchAsset `json:"data"`
		}
		if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil {
			t.Fatalf("asset search response: %s, %v", recorder.Body.String(), err)
		}
		var paths []string
		for _, asset := range response.Data {
			paths = append(paths, asset.Path)
		}
		return response.Code, paths
	}
	for _, entry := range []struct {
		body string
		want []string
	}{
		{`{"k":"","exts":[".png"]}`, []string{"assets/alpha-cover.png", "assets/beta-cover.PNG"}},
		{`{"k":"","exts":["png"],"match":{"mode":"suffix","value":"PHA-COVER.png"}}`, []string{"assets/alpha-cover.png"}},
		{`{"k":"","match":{"mode":"prefix","value":"ALPHA"},"page":1,"pageSize":2}`, []string{"assets/alpha-cover.png", "assets/alpha-note.txt"}},
		{`{"k":"","match":{"field":"path","mode":"prefix","value":"ASSETS/COVERS/"}}`, []string{"assets/covers/gamma-cover.webp"}},
		{`{"k":"","match":{"mode":"regex","value":"(?i)^beta-.*\\.png$"}}`, []string{"assets/beta-cover.PNG"}},
		{`{"k":"","match":{"field":"path","mode":"regex","value":"^assets/covers/.*\\.webp$"}}`, []string{"assets/covers/gamma-cover.webp"}},
	} {
		code, paths := search(entry.body)
		if code != 0 || !reflect.DeepEqual(paths, entry.want) {
			t.Fatalf("asset search %s: code=%d paths=%v", entry.body, code, paths)
		}
	}
	firstCode, first := search(`{"k":"","page":1,"pageSize":2}`)
	secondCode, second := search(`{"k":"","page":2,"pageSize":2}`)
	thirdCode, third := search(`{"k":"","page":3,"pageSize":2}`)
	_, repeated := search(`{"k":"","page":1,"pageSize":2}`)
	seen := map[string]bool{}
	for _, path := range append(first, second...) {
		seen[path] = true
	}
	if firstCode != 0 || secondCode != 0 || thirdCode != 0 || len(first) != 2 || len(second) != 2 ||
		len(third) != 0 || len(seen) != len(files) || !reflect.DeepEqual(first, repeated) {
		t.Fatalf("asset pagination changed: first=%v second=%v third=%v repeated=%v", first, second, third, repeated)
	}
	for _, body := range []string{
		`{"k":"","match":{"mode":"regex","value":"["}}`,
		`{"k":"","page":0,"pageSize":2}`,
	} {
		if code, _ := search(body); code != -1 {
			t.Fatalf("invalid asset search accepted: %s", body)
		}
	}
}

func TestAPIContractSearchLockedNotebook(t *testing.T) {
	_, boxID := setupArchiveWorkspace(t)
	previous := model.Conf
	model.Conf = model.NewAppConf()
	t.Cleanup(func() { model.Conf = previous })
	engine := gin.New()
	engine.Use(func(c *gin.Context) { c.Set(model.RoleContextKey, model.RoleAdministrator) })
	engine.POST("/api/search/searchRefBlock", searchRefBlock)
	for _, extra := range []string{"", `,"exactDocTitle":true`} {
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, httptest.NewRequest("POST", "/api/search/searchRefBlock", strings.NewReader(`{"id":false,"notebook":"`+boxID+`","reqId":7`+extra+`}`)))
		requireAPIContract(t, "POST", "/api/search/searchRefBlock", recorder)
		var response struct {
			Code int             `json:"code"`
			Msg  string          `json:"msg"`
			Data json.RawMessage `json:"data"`
		}
		if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil || response.Code != -1 || response.Msg != "encrypted notebook is locked, please unlock it first" || string(response.Data) != `{"reqId":7}` {
			t.Fatalf("locked ref search order changed: %s, %v", recorder.Body.String(), err)
		}
	}
}

func TestAPIContractSearchEmbedConversion(t *testing.T) {
	for _, blocks := range [][]*model.EmbedBlock{nil, {}, {nil, {}, {Block: &model.Block{ID: "block", Children: []*model.Block{}}, BlockPaths: []*model.BlockPath{}, AllowChildOperation: true}}} {
		expected, err := json.Marshal(blocks)
		if err != nil {
			t.Fatal(err)
		}
		actual, err := json.Marshal(embedBlockContracts(blocks, nil))
		if err != nil || string(actual) != string(expected) {
			t.Fatalf("embed serialization changed: %s != %s, %v", actual, expected, err)
		}
	}
	value := []*model.EmbedBlock{{Block: &model.Block{ID: "child", RootID: "document"},
		BlockPaths: []*model.BlockPath{{ID: "document", Name: "Notebook/Parent/Title / Section", DocumentTitle: "Title / Section"}}}}
	converted := embedBlockContracts(value, nil)
	if converted[0].BlockPaths[0].DocumentTitle != "Title / Section" || converted[0].BlockPaths[0].Name != value[0].BlockPaths[0].Name {
		t.Fatalf("embed document title conversion lost data: %+v", converted[0].BlockPaths[0])
	}
}

func TestAPIContractSearchPathAndSubtypeCompatibility(t *testing.T) {
	body := `{"paths":["20260101000000-abcdefg/20260101000000-hijklmn.sy","20260101000000-abcdefg/20260101000000-hijklmn.sy","bad'box/doc.sy"],"subTypes":{"heading":{"h1":true,"h2":"true"},"list":{"t":true}}}`
	request, err := apicontract.SemanticSearchBlock.Decode(strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	_, _, _, paths, boxes, _, subtypes, _, _, _ := parseSearchBlockRequest(request)
	if !reflect.DeepEqual(paths, []string{"/20260101000000-hijklmn.sy"}) || !reflect.DeepEqual(boxes, []string{"20260101000000-abcdefg"}) || !reflect.DeepEqual(subtypes, map[string]bool{"h1": true, "list:t": true}) {
		t.Fatalf("search path filtering changed: %v, %v, %v", paths, boxes, subtypes)
	}
}

// 搜索查询在契约测试的独立进程内访问临时数据库。
func testSearchQueryContracts(t *testing.T, docID string) {
	t.Helper()
	testAssetContentPreviewContract(t)
	testSearchAssetMetadataContract(t)
	testExactRefDocTitleContract(t, docID)
	for _, entry := range []struct {
		path, body string
		handler    gin.HandlerFunc
	}{
		{"searchAsset", `{"k":"missing","exts":[]}`, searchAsset},
		{"searchWidget", `{"k":" missing "}`, searchWidget},
		{"searchTemplate", `{"k":" missing "}`, searchTemplate},
		{"getAssetContent", `{"id":"missing","query":"","queryMethod":0}`, getAssetContent},
		{"getAssetContentByPath", `{"path":"assets/missing"}`, getAssetContentByPath},
		{"fullTextSearchAssetContent", `{"query":"missing","page":2}`, fullTextSearchAssetContent},
		{"listInvalidBlockRefs", `{}`, listInvalidBlockRefs},
		{"fullTextSearchBlock", `{"query":"missing"}`, fullTextSearchBlock},
		{"getEmbedBlock", `{"embedBlockID":"` + docID + `","includeIDs":[]}`, getEmbedBlock},
		{"searchEmbedBlock", `{"embedBlockID":"` + docID + `","stmt":"select * from blocks where id = 'missing'","excludeIDs":[null]}`, searchEmbedBlock},
		{"searchRefBlock", `{"id":"` + docID + `","rootID":"` + docID + `","k":"missing","beforeLen":32,"reqId":12}`, searchRefBlock},
	} {
		engine := gin.New()
		engine.Use(boxLeaseMiddleware, func(c *gin.Context) { c.Set(model.RoleContextKey, model.RoleAdministrator) })
		path := "/api/search/" + entry.path
		engine.POST(path, entry.handler)
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, httptest.NewRequest("POST", path, strings.NewReader(entry.body)))
		requireAPIContract(t, "POST", path, recorder)
		var response struct {
			Code int             `json:"code"`
			Data json.RawMessage `json:"data"`
		}
		if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil || response.Code != 0 {
			t.Fatalf("search query failed: %s: %s, %v", path, recorder.Body.String(), err)
		}
	}
}

func testAssetContentPreviewContract(t *testing.T) {
	t.Helper()
	const id = "20261026000001-preview"
	sql.IndexAssetContentsQueue([]*sql.AssetContent{{ID: id, Name: "preview.txt", Path: "assets/preview.txt", Ext: ".txt", Content: "PTFE <oxide>\nnext"}})
	if err := sql.FlushAssetContentQueue(); err != nil {
		t.Fatal(err)
	}
	engine := gin.New()
	engine.Use(boxLeaseMiddleware, func(c *gin.Context) { c.Set(model.RoleContextKey, model.RoleAdministrator) })
	engine.POST("/api/search/getAssetContent", getAssetContent)
	for _, test := range []struct {
		query, want string
		method      int
	}{
		{"PTFE.*oxide", "<mark>PTFE &lt;oxide</mark>&gt;<br>next", 3},
		{"SELECT * FROM asset_contents_fts_case_insensitive", "PTFE &lt;oxide&gt;<br>next", 2},
		{"PTFE", "<mark>PTFE</mark> &lt;oxide&gt;<br>next", 0},
	} {
		body, err := json.Marshal(map[string]any{"id": id, "query": test.query, "queryMethod": test.method})
		if err != nil {
			t.Fatal(err)
		}
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, httptest.NewRequest("POST", "/api/search/getAssetContent", strings.NewReader(string(body))))
		requireAPIContract(t, "POST", "/api/search/getAssetContent", recorder)
		var response struct {
			Code int                          `json:"code"`
			Data apicontract.AssetContentData `json:"data"`
		}
		if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil || response.Code != 0 || response.Data.AssetContent == nil || response.Data.AssetContent.Content != test.want {
			t.Fatalf("method=%d: unexpected preview contract: %s, err=%v", test.method, recorder.Body.String(), err)
		}
	}
	sql.DeleteAssetContentsByPathQueue("assets/preview.txt")
	if err := sql.FlushAssetContentQueue(); err != nil {
		t.Fatal(err)
	}
}

// 精确标题解析在独立契约测试进程中读取真实文档，覆盖搜索过滤和块命名干扰。
func testExactRefDocTitleContract(t *testing.T, sourceID string) {
	t.Helper()
	previousSearch := model.Conf.Search.Load()
	search := conf.NewSearch()
	search.Limit, search.Document, search.Name, search.Alias = 1, false, true, true
	model.Conf.Search.Store(search)
	defer model.Conf.Search.Store(previousSearch)
	for _, item := range []struct{ id, title, name string }{
		{"20261014000001-refttl1", "target", ""},
		{"20261014000002-refttl2", "Another document", "Target"},
		{"20261014000003-refttl3", "Target", ""},
		{"20261014000004-refttl4", "Äpfel", ""},
	} {
		tree := treenode.NewTree("20260912000000-boxapi1", "/"+item.id+".sy", "/"+item.title, item.title)
		tree.Root.SetIALAttr("name", item.name)
		if _, err := filesys.WriteTree(tree); err != nil {
			t.Fatal(err)
		}
		treenode.UpsertBlockTree(tree)
		sql.UpsertTreeQueue(tree)
	}
	sql.FlushQueue()
	engine := gin.New()
	engine.Use(boxLeaseMiddleware, func(c *gin.Context) { c.Set(model.RoleContextKey, model.RoleAdministrator) })
	engine.POST("/api/search/searchRefBlock", searchRefBlock)
	for _, item := range []struct{ title, want string }{
		{"Target", "20261014000003-refttl3"},
		{"TARGET", "20261014000001-refttl1"},
		{"äpfel", "20261014000004-refttl4"},
		{"missing", ""},
		{"", ""},
	} {
		body, err := json.Marshal(map[string]string{"id": sourceID, "rootID": sourceID, "k": item.title})
		if err != nil {
			t.Fatal(err)
		}
		body = append(body[:len(body)-1], []byte(`,"beforeLen":0,"exactDocTitle":true,"reqId":12}`)...)
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, httptest.NewRequest("POST", "/api/search/searchRefBlock", strings.NewReader(string(body))))
		requireAPIContract(t, "POST", "/api/search/searchRefBlock", recorder)
		var response struct {
			Code int `json:"code"`
			Data struct {
				Blocks []*apicontract.SearchBlock `json:"blocks"`
				NewDoc bool                       `json:"newDoc"`
			} `json:"data"`
		}
		if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil || response.Code != 0 {
			t.Fatalf("exact title request failed: %s, %v", recorder.Body.String(), err)
		}
		if item.want == "" {
			if len(response.Data.Blocks) != 0 || response.Data.NewDoc != (item.title != "") {
				t.Fatalf("absent title response changed: %s", recorder.Body.String())
			}
		} else if len(response.Data.Blocks) != 1 || response.Data.Blocks[0].ID != item.want || response.Data.NewDoc {
			t.Fatalf("wrong title target: %s", recorder.Body.String())
		}
	}
}

// testSearchAssetMetadataContract 在独立数据库中验证图片元数据、文件筛选和分页。
func testSearchAssetMetadataContract(t *testing.T) {
	t.Helper()
	assetsDir := filepath.Join(util.DataDir, "assets")
	if err := os.MkdirAll(assetsDir, 0755); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"metadata-a.png", "metadata-b.webp", "metadata-c.png", "metadata-orphan.png"} {
		if err := os.WriteFile(filepath.Join(assetsDir, name), []byte("image"), 0644); err != nil {
			t.Fatal(err)
		}
	}
	cache.LoadAssets()
	lute := util.NewLute()
	tree := parse.Parse("", []byte(`![metadata hint](assets/metadata-a.png "metadata caption") ![other hint](assets/metadata-b.webp "other caption")`), lute.ParseOptions)
	tree.ID, tree.Box, tree.Path, tree.HPath = tree.Root.ID, "20260912000000-boxapi1", "/"+tree.Root.ID+".sy", "/Images"
	sql.UpsertTreeQueue(tree)
	sql.FlushQueue()
	util.SetAssetText("assets/metadata-c.png", "metadata recognized text")
	util.SetAssetText("assets/metadata-orphan.png", "metadata orphan text")
	t.Cleanup(func() {
		util.SetAssetText("assets/metadata-c.png", "")
		util.SetAssetText("assets/metadata-orphan.png", "")
	})
	engine := gin.New()
	engine.POST("/api/search/searchAsset", searchAsset)
	for _, tc := range []struct {
		body string
		want []string
	}{
		{`{"k":"caption"}`, nil},
		{`{"k":"caption","includeMetadata":false}`, nil},
		{`{"k":"caption","includeMetadata":true}`, []string{"assets/metadata-a.png", "assets/metadata-b.webp"}},
		{`{"k":"other","includeMetadata":true}`, []string{"assets/metadata-b.webp"}},
		{`{"k":"recognized","includeMetadata":true}`, []string{"assets/metadata-c.png"}},
		{`{"k":"orphan text","includeMetadata":true,"exts":["webp"]}`, nil},
		{`{"k":"caption","includeMetadata":true,"exts":["png"],"match":{"mode":"suffix","value":"-a.png"}}`, []string{"assets/metadata-a.png"}},
		{`{"k":"recognized","includeMetadata":true,"pageSize":1,"page":2}`, nil},
		{`{"k":"%_'; --","includeMetadata":true}`, nil},
	} {
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, httptest.NewRequest("POST", "/api/search/searchAsset", strings.NewReader(tc.body)))
		requireAPIContract(t, "POST", "/api/search/searchAsset", recorder)
		var response struct {
			Code int                        `json:"code"`
			Data []*apicontract.SearchAsset `json:"data"`
		}
		if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil || response.Code != 0 {
			t.Fatalf("metadata search failed: %s, %v", recorder.Body.String(), err)
		}
		var paths []string
		for _, asset := range response.Data {
			paths = append(paths, asset.Path)
		}
		if !reflect.DeepEqual(paths, tc.want) {
			t.Fatalf("metadata search %s: got %v, want %v", tc.body, paths, tc.want)
		}
	}
}

// TestReaderSearchBlockContractsRedactMemo 校验读者响应剔除块备注字段和 IAL 中的备注，管理员保持原样。
func TestReaderSearchBlockContractsRedactMemo(t *testing.T) {
	blocks := []*model.Block{{
		ID: "block", Memo: "PRIVATE_MEMO_CANARY",
		IAL:      map[string]string{"id": "block", "memo": "PRIVATE_MEMO_CANARY", "custom-key": "value"},
		Refs:     []*model.Block{{ID: "ref", Memo: "REF_MEMO_CANARY", IAL: map[string]string{"memo": "REF_MEMO_CANARY"}}},
		Children: []*model.Block{{ID: "child", Memo: "CHILD_MEMO_CANARY", IAL: map[string]string{"memo": "CHILD_MEMO_CANARY"}}},
	}}
	reader := searchBlockContractsWithReader(blocks, &searchReader{})
	if 1 != len(reader) || "" != reader[0].Memo || "" != reader[0].IAL["memo"] {
		t.Fatalf("reader received block memo: %#v", reader)
	}
	if "value" != reader[0].IAL["custom-key"] {
		t.Fatal("reader lost non-editor block attributes")
	}
	if 1 != len(reader[0].Refs) || "" != reader[0].Refs[0].Memo || "" != reader[0].Refs[0].IAL["memo"] {
		t.Fatalf("reader received referenced block memo: %#v", reader[0].Refs)
	}
	if 1 != len(reader[0].Children) || "" != reader[0].Children[0].Memo || "" != reader[0].Children[0].IAL["memo"] {
		t.Fatalf("reader received child block memo: %#v", reader[0].Children)
	}
	if "PRIVATE_MEMO_CANARY" != blocks[0].Memo || "PRIVATE_MEMO_CANARY" != blocks[0].IAL["memo"] {
		t.Fatal("reader serialization mutated the model block")
	}
	admin := searchBlockContracts(blocks)
	if "PRIVATE_MEMO_CANARY" != admin[0].Memo || "PRIVATE_MEMO_CANARY" != admin[0].IAL["memo"] {
		t.Fatalf("administrator lost block memo: %#v", admin)
	}

	paths := []*model.Path{{
		Blocks:   []*model.Block{{ID: "heading", Memo: "PATH_MEMO_CANARY", IAL: map[string]string{"memo": "PATH_MEMO_CANARY"}}},
		Children: []*model.Path{{Blocks: []*model.Block{{ID: "child-heading", Memo: "CHILD_PATH_MEMO_CANARY"}}}},
	}}
	readerPaths := searchPathContractsWithReader(paths, &searchReader{})
	if "" != readerPaths[0].Blocks[0].Memo || "" != readerPaths[0].Blocks[0].IAL["memo"] ||
		"" != readerPaths[0].Children[0].Blocks[0].Memo {
		t.Fatalf("reader received outline block memo: %#v", readerPaths)
	}
	if "PATH_MEMO_CANARY" != searchPathContracts(paths)[0].Blocks[0].Memo {
		t.Fatal("administrator lost outline block memo")
	}
}
