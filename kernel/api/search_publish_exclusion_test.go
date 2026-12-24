// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5

package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

const publishSearchCountExclusionEnv = "SIYUAN_TEST_PUBLISH_SEARCH_COUNT_EXCLUSION"

// TestPublishSearchCountExclusion 验证发布模式下读者搜索不可见文档时不会通过计数泄露其存在性。
// 覆盖隐藏、禁止发布以及密码保护三种不可见级别，GHSA-g45v-hxvm-wccj。
// 测试在子进程中运行，避免 SQLite 文件句柄影响临时目录回收。
func TestPublishSearchCountExclusion(t *testing.T) {
	if "1" != os.Getenv(publishSearchCountExclusionEnv) {
		cmd := exec.Command(os.Args[0], "-test.run=^TestPublishSearchCountExclusion$", "-test.v")
		cmd.Env = append(os.Environ(), publishSearchCountExclusionEnv+"=1")
		output, err := cmd.CombinedOutput()
		if nil != err {
			t.Fatalf("publish search count exclusion subprocess failed: %v\n%s", err, output)
		}
		return
	}

	gin.SetMode(gin.TestMode)

	oldConf := model.Conf
	oldWorkspaceDir, oldConfDir, oldDataDir := util.WorkspaceDir, util.ConfDir, util.DataDir
	oldHistoryDir, oldTempDir, oldQueueDir := util.HistoryDir, util.TempDir, util.QueueDir
	oldDBPath, oldHistoryDBPath := util.DBPath, util.HistoryDBPath
	oldAssetDBPath, oldBlockTreeDBPath := util.AssetContentDBPath, util.BlockTreeDBPath

	root := t.TempDir()
	t.Cleanup(func() {
		sql.CloseDatabase()
		model.Conf = oldConf
		util.WorkspaceDir, util.ConfDir, util.DataDir = oldWorkspaceDir, oldConfDir, oldDataDir
		util.HistoryDir, util.TempDir, util.QueueDir = oldHistoryDir, oldTempDir, oldQueueDir
		util.DBPath, util.HistoryDBPath = oldDBPath, oldHistoryDBPath
		util.AssetContentDBPath, util.BlockTreeDBPath = oldAssetDBPath, oldBlockTreeDBPath
	})

	util.WorkspaceDir = root
	util.ConfDir = filepath.Join(root, "conf")
	util.DataDir = filepath.Join(root, "data")
	util.HistoryDir = filepath.Join(root, "history")
	util.TempDir = filepath.Join(root, "temp")
	util.QueueDir = filepath.Join(util.TempDir, "queue")
	util.DBPath = filepath.Join(util.TempDir, util.DBName)
	util.HistoryDBPath = filepath.Join(util.TempDir, "history.db")
	util.AssetContentDBPath = filepath.Join(util.TempDir, "asset_content.db")
	util.BlockTreeDBPath = filepath.Join(util.TempDir, "blocktree.db")
	for _, dir := range []string{util.ConfDir, util.DataDir, util.HistoryDir, util.TempDir, util.QueueDir} {
		if err := os.MkdirAll(dir, 0755); err != nil {
			t.Fatal(err)
		}
	}

	model.Conf = model.NewAppConf()
	model.Conf.Lang = "en"
	model.Conf.FileTree.Store(conf.NewFileTree())
	model.Conf.Editor.Store(conf.NewEditor())
	model.Conf.Export.Store(conf.NewExport())
	searchSettings := conf.NewSearch()
	searchSettings.DatabaseBlock = true
	searchSettings.EmbedBlock = true
	model.Conf.Search.Store(searchSettings)
	model.Conf.NotebookCrypto = conf.NewNotebookCrypto()
	model.Conf.Sync.Store(conf.NewSync())

	const boxID = "20260823000000-b0xb0x1"
	const publicID = "20260823000001-aabbccd"
	const hiddenID = "20260823000002-aabbccd"
	const disabledID = "20260823000003-aabbccd"
	const passwordID = "20260823000004-aabbccd"
	const carrierID = "20260823000005-dbblock"
	const databaseID = "20260823000006-dbvalue"
	const cellText = "restrictedcellvalue"
	const restrictedBlockID = "20260823000007-hiddenp"
	const restrictedHeadingID = "20260823000008-hiddenh"
	const headingChildID = "20260823000009-hiddenk"
	box := &model.Box{ID: boxID}
	boxConf := conf.NewBoxConf()
	boxConf.Name = "Publish search count exclusion"
	boxConf.Closed = false
	if err := box.SaveConf(boxConf); err != nil {
		t.Fatal(err)
	}

	sql.InitDatabase(true)
	sql.InitHistoryDatabase(true)
	sql.InitAssetContentDatabase(true)
	treenode.InitBlockTree(true)

	addDoc := func(id, title, term string, extra ...*ast.Node) {
		tree := treenode.NewTree(boxID, "/"+id+".sy", "/"+title, title)
		tree.Root.FirstChild.Unlink()
		node := &ast.Node{Type: ast.NodeParagraph, ID: id + "-child"}
		node.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(term)})
		tree.Root.AppendChild(node)
		for _, child := range extra {
			tree.Root.AppendChild(child)
		}
		treenode.IndexBlockTree(tree)
		if _, err := filesys.WriteTree(tree); err != nil {
			t.Fatal(err)
		}
		sql.IndexTreeQueue(tree)
	}
	util.Lang = "en"
	util.AttrViewLangs = map[string]map[string]any{"en": {"key": "Key", "select": "Select", "table": "Table"}}
	database := av.NewAttributeView(databaseID)
	database.Name = "Contacts"
	row := ast.NewNodeID()
	database.KeyValues[0].Values = []*av.Value{{ID: ast.NewNodeID(), KeyID: database.KeyValues[0].Key.ID, BlockID: row, Type: av.KeyTypeBlock,
		Block: &av.ValueBlock{ID: passwordID, Content: "Password"}}}
	column := av.NewKey(ast.NewNodeID(), "Notes", "", av.KeyTypeText)
	database.KeyValues = append(database.KeyValues, &av.KeyValues{Key: column, Values: []*av.Value{{ID: ast.NewNodeID(), KeyID: column.ID,
		BlockID: row, Type: av.KeyTypeText, Text: &av.ValueText{Content: cellText}}}})
	if err := av.SaveAttributeView(database); err != nil {
		t.Fatal(err)
	}
	newTextBlock := func(id, text string, kind ast.NodeType) *ast.Node {
		node := &ast.Node{ID: id, Type: kind}
		if kind == ast.NodeHeading {
			node.HeadingLevel = 1
		}
		node.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(text)})
		return node
	}
	embed := &ast.Node{Type: ast.NodeBlockQueryEmbed, ID: ast.NewNodeID()}
	embed.AppendChild(&ast.Node{Type: ast.NodeBlockQueryEmbedScript})
	section := newTextBlock(ast.NewNodeID(), "Published section", ast.NodeHeading)
	addDoc(publicID, "Public", "publiccanary", section, embed, &ast.Node{Type: ast.NodeAttributeView, ID: carrierID, AttributeViewID: databaseID},
		newTextBlock(restrictedBlockID, "unpublishedparagraph", ast.NodeParagraph),
		newTextBlock(restrictedHeadingID, "unpublishedheading", ast.NodeHeading),
		newTextBlock(headingChildID, "unpublishedchild", ast.NodeParagraph))
	addDoc(hiddenID, "Hidden", "hiddencanary")
	addDoc(disabledID, "Disabled", "disabledcanary")
	addDoc(passwordID, "Password", "passwordcanary")
	sql.FlushQueue()
	const embedText = "derivedembedtext"
	if err := model.UpdateEmbedBlock(embed.ID, embedText); err != nil {
		t.Fatal(err)
	}
	sql.FlushQueue()

	if err := model.SetPublishAccess(model.PublishAccess{
		{ID: hiddenID, Visible: false},
		{ID: disabledID, Disable: true},
		{ID: passwordID, Password: "secret123"},
		{ID: restrictedBlockID, Visible: true, Disable: true},
		{ID: restrictedHeadingID, Visible: true, Disable: true},
	}); err != nil {
		t.Fatal(err)
	}

	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	ctx.Request = httptest.NewRequest(http.MethodGet, "/", nil)
	access := model.GetPublishAccess()
	for _, id := range []string{restrictedBlockID, restrictedHeadingID, headingChildID} {
		if model.CheckBlockIdAccessableByPublishAccess(ctx, access, id) {
			t.Fatalf("restricted block %s was accessible", id)
		}
	}
	results := model.GetEmbedBlockForPublish(ctx, access, embed.ID, []string{carrierID, restrictedBlockID, restrictedHeadingID, headingChildID}, 0, false)
	if len(results) != 1 || results[0].Block.ID != carrierID {
		t.Fatalf("unexpected published embed results: %+v", results)
	}

	results = model.GetEmbedBlockForPublish(ctx, access, embed.ID, []string{section.ID}, 0, false)
	if len(results) != 1 || !strings.Contains(results[0].Block.Content, "Published section") || strings.Contains(results[0].Block.Content, "unpublishedparagraph") {
		t.Fatal("published section did not preserve the allowed heading and exclude its disabled child")
	}

	post := func(role model.Role, payload string, handler gin.HandlerFunc) *httptest.ResponseRecorder {
		t.Helper()
		recorder := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(recorder)
		c.Request = httptest.NewRequest(http.MethodPost, "/api/search/fullTextSearchBlock", strings.NewReader(payload))
		c.Request.Header.Set("Content-Type", "application/json")
		c.Set(model.RoleContextKey, role)
		handler(c)
		return recorder
	}
	search := func(role model.Role, query string, method int) (blocksLen, matchedBlockCount, matchedRootCount, pageCount int, body string) {
		t.Helper()
		payload := fmt.Sprintf(`{"query":%q,"method":%d,"types":{"document":true,"heading":true,"paragraph":true,"databaseBlock":true,"embedBlock":true},"page":1,"pageSize":32}`, query, method)
		recorder := post(role, payload, fullTextSearchBlock)

		var response struct {
			Code int `json:"code"`
			Data struct {
				Blocks            []json.RawMessage `json:"blocks"`
				MatchedBlockCount int               `json:"matchedBlockCount"`
				MatchedRootCount  int               `json:"matchedRootCount"`
				PageCount         int               `json:"pageCount"`
			} `json:"data"`
		}
		if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil {
			t.Fatalf("invalid handler response: %v\n%s", err, recorder.Body.String())
		}
		if response.Code != 0 {
			t.Fatalf("search failed: %s", recorder.Body.String())
		}
		return len(response.Data.Blocks), response.Data.MatchedBlockCount, response.Data.MatchedRootCount, response.Data.PageCount, recorder.Body.String()
	}

	if blocksLen, matchedBlockCount, matchedRootCount, pageCount, body := search(model.RoleReader, "publiccanary", 0); 0 >= blocksLen || 0 >= matchedBlockCount || 0 >= matchedRootCount || 0 >= pageCount {
		t.Fatalf("public doc should remain searchable: %s", body)
	}

	for _, term := range []string{"hiddencanary", "disabledcanary", "passwordcanary"} {
		blocksLen, matchedBlockCount, matchedRootCount, pageCount, body := search(model.RoleReader, term, 0)
		if 0 != blocksLen || 0 != matchedBlockCount || 0 != matchedRootCount || 0 != pageCount {
			t.Fatalf("search [%s] disclosed counts for invisible doc: %s", term, body)
		}
	}
	for _, term := range []string{"unpublishedparagraph", "unpublishedheading", "unpublishedchild", restrictedBlockID, restrictedHeadingID, headingChildID} {
		for _, method := range []int{0, 1, 3} {
			if method == 3 && ast.IsNodeIDPattern(term) {
				continue
			}
			blocks, matches, roots, pages, body := search(model.RoleReader, term, method)
			if blocks != 0 || matches != 0 || roots != 0 || pages != 0 {
				t.Fatalf("reader matched a block excluded from publishing: %s", body)
			}
			if blocks, _, _, _, body = search(model.RoleAdministrator, term, method); blocks != 1 {
				t.Fatalf("administrator lost the block search result: %s", body)
			}
		}
	}
	for _, test := range []struct {
		name, query, adminResultID string
		method                     int
	}{
		{"embed content", embedText, embed.ID, 0},
		{"embed ID", embed.ID, embed.ID, 0},
		{"keyword", cellText, carrierID, 0},
		{"query syntax", cellText, carrierID, 1},
		{"regular expression", cellText, carrierID, 3},
		{"document search", cellText + " publiccanary", publicID, 0},
		{"block ID", carrierID, carrierID, 0},
	} {
		t.Run(test.name, func(t *testing.T) {
			blocks, matches, roots, pages, body := search(model.RoleReader, test.query, test.method)
			if blocks != 0 || matches != 0 || roots != 0 || pages != 0 || strings.Contains(body, cellText) || strings.Contains(body, carrierID) {
				t.Fatalf("reader search returned derived index data: %s", body)
			}
			blocks, matches, roots, pages, body = search(model.RoleAdministrator, test.query, test.method)
			if blocks == 0 || matches == 0 || roots == 0 || pages == 0 || !strings.Contains(body, test.adminResultID) {
				t.Fatalf("administrator search lost the index match: %s", body)
			}
		})
	}
	for term, wantID := range map[string]string{cellText: carrierID, carrierID: carrierID, "unpublishedparagraph": restrictedBlockID,
		"unpublishedchild": headingChildID, restrictedBlockID: restrictedBlockID, headingChildID: headingChildID} {
		payload := fmt.Sprintf(`{"id":%q,"rootID":%q,"k":%q,"beforeLen":48}`, passwordID, passwordID, term)
		for _, role := range []model.Role{model.RoleReader, model.RoleAdministrator} {
			recorder := post(role, payload, searchRefBlock)
			var result struct {
				Code int `json:"code"`
				Data struct {
					Blocks []struct {
						ID string `json:"id"`
					} `json:"blocks"`
				} `json:"data"`
			}
			if err := json.Unmarshal(recorder.Body.Bytes(), &result); err != nil || result.Code != 0 {
				t.Fatalf("reference search failed: %v, %s", err, recorder.Body.String())
			}
			found := false
			for _, block := range result.Data.Blocks {
				found = found || block.ID == wantID
			}
			if found != (role == model.RoleAdministrator) {
				t.Fatalf("unexpected reference search database result for role %v: %s", role, recorder.Body.String())
			}
		}
	}
}
