// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestReaderRenderWithoutMemos(t *testing.T) {
	const helper = "SIYUAN_TEST_READER_DOM_MEMOS"
	if os.Getenv(helper) != "1" {
		ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
		defer cancel()
		command := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestReaderRenderWithoutMemos$", "-test.v")
		command.Env = append(os.Environ(), helper+"=1")
		if output, err := command.CombinedOutput(); err != nil {
			t.Fatalf("reader render subprocess failed: %v\n%s", err, output)
		}
		return
	}

	root := t.TempDir()
	util.WorkspaceDir = root
	util.DataDir = filepath.Join(root, "data")
	util.TempDir = root
	util.ConfDir = root
	util.QueueDir = filepath.Join(root, "queue")
	util.DBPath = filepath.Join(root, "siyuan.db")
	util.HistoryDBPath = filepath.Join(root, "history.db")
	util.AssetContentDBPath = filepath.Join(root, "asset_content.db")
	util.BlockTreeDBPath = filepath.Join(root, "blocktree.db")
	util.ReadOnly = false
	if err := os.MkdirAll(util.DataDir, 0755); err != nil {
		t.Fatal(err)
	}

	model.Conf = model.NewAppConf()
	model.Conf.Lang = "en"
	model.Conf.Appearance.Store(conf.NewAppearance())
	model.Conf.FileTree.Store(conf.NewFileTree())
	model.Conf.Sync.Store(conf.NewSync())
	model.Conf.Search.Store(conf.NewSearch())
	model.Conf.Editor.Store(conf.NewEditor())
	model.Conf.Export.Store(conf.NewExport())
	model.Conf.NotebookCrypto = conf.NewNotebookCrypto()

	sql.InitDatabase(true)
	sql.InitHistoryDatabase(true)
	sql.InitAssetContentDatabase(true)
	treenode.InitBlockTree(true)
	defer treenode.CloseDatabase()
	defer sql.CloseDatabase()

	const (
		boxID        = "20261117000000-boxmemo"
		docID        = "20261117000001-docmemo"
		headingID    = "20261117000002-headmem"
		paragraphID  = "20261117000003-parmemo"
		quoteID      = "20261117000004-bqtmemo"
		embedDocID   = "20261117000005-embdocs"
		embedID      = "20261117000006-embmemo"
		refDocID     = "20261117000007-refmemo"
		mentionDocID = "20261117000008-mentmem"
		visibleText  = "visible paragraph text"
		memoLabel    = "annotated label"
		inlineMemo   = "private inline note"
		blockMemo    = "private paragraph note"
		quoteMemo    = "private blockquote note"
	)

	box := &model.Box{ID: boxID}
	boxConf := conf.NewBoxConf()
	boxConf.Name = "Reader DOM memos"
	if err := box.SaveConf(boxConf); err != nil {
		t.Fatalf("save box conf: %v", err)
	}

	tree := treenode.NewTree(boxID, "/"+docID+".sy", "/"+docID, docID)
	tree.Root.FirstChild.Unlink()
	heading := &ast.Node{Type: ast.NodeHeading, ID: headingID, HeadingLevel: 1}
	heading.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte("heading text")})
	paragraph := treenode.NewParagraph(paragraphID)
	paragraph.SetIALAttr("memo", blockMemo)
	paragraph.SetIALAttr("custom-example", "visible attribute")
	paragraph.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(visibleText)})
	paragraph.AppendChild(&ast.Node{
		Type:                      ast.NodeTextMark,
		TextMarkType:              "inline-memo",
		TextMarkTextContent:       memoLabel,
		TextMarkInlineMemoContent: inlineMemo,
	})
	paragraph.AppendChild(&ast.Node{Type: ast.NodeTextMark, TextMarkType: "block-ref",
		TextMarkBlockRefID: refDocID, TextMarkBlockRefSubtype: "s", TextMarkTextContent: "reference document"})
	quote := &ast.Node{Type: ast.NodeBlockquote, ID: quoteID}
	quote.SetIALAttr("memo", quoteMemo)
	quote.AppendChild(&ast.Node{Type: ast.NodeBlockquoteMarker, Tokens: []byte(">")})
	quote.AppendChild(paragraph)
	tree.Root.AppendChild(heading)
	tree.Root.AppendChild(quote)

	embedTree := treenode.NewTree(boxID, "/"+embedDocID+".sy", "/"+embedDocID, embedDocID)
	embedTree.Root.FirstChild.Unlink()
	embed := &ast.Node{Type: ast.NodeBlockQueryEmbed, ID: embedID}
	embedStmt := fmt.Sprintf("SELECT * FROM blocks WHERE id IN ('%s', '%s', '%s')", docID, headingID, paragraphID)
	embed.AppendChild(&ast.Node{Type: ast.NodeBlockQueryEmbedScript, Tokens: []byte(embedStmt)})
	embedTree.Root.AppendChild(embed)
	refTree := treenode.NewTree(boxID, "/"+refDocID+".sy", "/references", "references")
	refTree.Root.FirstChild.AppendChild(&ast.Node{
		Type: ast.NodeTextMark, TextMarkType: "block-ref", TextMarkBlockRefID: paragraphID,
		TextMarkBlockRefSubtype: "s", TextMarkTextContent: "reference",
	})
	mentionTree := treenode.NewTree(boxID, "/"+mentionDocID+".sy", "/mentions", "mentions")
	mentionParagraph := mentionTree.Root.FirstChild
	mentionParagraph.SetIALAttr("memo", blockMemo)
	mentionParagraph.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte("mentions references in public text")})
	mentionParagraph.AppendChild(&ast.Node{Type: ast.NodeTextMark, TextMarkType: "inline-memo",
		TextMarkTextContent: memoLabel, TextMarkInlineMemoContent: inlineMemo})
	for _, document := range []*parse.Tree{tree, embedTree, refTree, mentionTree} {
		if _, err := filesys.WriteTree(document); err != nil {
			t.Fatalf("write tree: %v", err)
		}
		treenode.IndexBlockTree(document)
		sql.IndexTreeQueue(document)
	}
	sql.FlushQueue()

	if err := model.SetPublishAccess(model.PublishAccess{{ID: docID, Visible: true}, {ID: embedDocID, Visible: true}, {ID: refDocID, Visible: true}, {ID: mentionDocID, Visible: true}}); err != nil {
		t.Fatalf("set publish access: %v", err)
	}

	post := func(role model.Role, path, body string, handler gin.HandlerFunc) map[string]any {
		t.Helper()
		gin.SetMode(gin.TestMode)
		engine := gin.New()
		engine.Use(func(c *gin.Context) {
			c.Set(model.RoleContextKey, role)
			c.Next()
		})
		engine.POST(path, handler)
		recorder := httptest.NewRecorder()
		request := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
		request.Header.Set("Content-Type", "application/json")
		engine.ServeHTTP(recorder, request)
		var response map[string]any
		if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil {
			t.Fatalf("%s: invalid response %q: %v", path, recorder.Body.String(), err)
		}
		return response
	}

	readerCheck := func(name string, response map[string]any, dom string) {
		t.Helper()
		if response["code"] != float64(0) {
			t.Fatalf("%s failed: %v", name, response)
		}
		if strings.Contains(dom, inlineMemo) || strings.Contains(dom, blockMemo) || strings.Contains(dom, quoteMemo) ||
			strings.Contains(dom, ` memo="`) || strings.Contains(dom, "protyle-attr--memo") {
			t.Fatalf("%s retained private memo metadata: %s", name, dom)
		}
		if !strings.Contains(dom, visibleText) || !strings.Contains(dom, memoLabel) ||
			!strings.Contains(dom, `custom-example="visible attribute"`) {
			t.Fatalf("%s dropped visible block data: %s", name, dom)
		}
	}

	docBody := fmt.Sprintf(`{"id":%q}`, docID)
	for _, enabled := range []bool{true, false} {
		export := conf.NewExport()
		export.InlineMemo = enabled
		model.Conf.Export.Store(export)
		for _, tc := range []struct {
			role     model.Role
			wantMemo bool
		}{
			{model.RoleReader, false},
			{model.RoleVisitor, false},
			{model.RoleEditor, enabled},
			{model.RoleAdministrator, enabled},
		} {
			response := post(tc.role, "/api/export/preview", docBody, exportPreview)
			data, _ := response["data"].(map[string]any)
			html, _ := data["html"].(string)
			if response["code"] != float64(0) || !strings.Contains(html, visibleText) || !strings.Contains(html, memoLabel) ||
				strings.Contains(html, inlineMemo) != tc.wantMemo {
				t.Fatalf("unexpected preview for role %v with inline memo export %t: %v", tc.role, enabled, response)
			}
			if model.Conf.LoadExport().InlineMemo != enabled {
				t.Fatal("preview changed the workspace inline memo preference")
			}
		}
	}

	export := conf.NewExport()
	export.InlineMemo = true
	export.BlockRefMode = 4
	model.Conf.Export.Store(export)
	footnoteResponse := post(model.RoleReader, "/api/export/preview", fmt.Sprintf(`{"id":%q}`, refDocID), exportPreview)
	footnoteData, _ := footnoteResponse["data"].(map[string]any)
	footnoteHTML, _ := footnoteData["html"].(string)
	if footnoteResponse["code"] != float64(0) || !strings.Contains(footnoteHTML, memoLabel) || strings.Contains(footnoteHTML, inlineMemo) {
		t.Fatalf("unexpected reader preview of a referenced paragraph in a footnote: %v", footnoteResponse)
	}

	blockBody := fmt.Sprintf(`{"id":%q}`, quoteID)
	blocksBody := fmt.Sprintf(`{"ids":[%q,%q]}`, quoteID, paragraphID)
	headingBody := fmt.Sprintf(`{"id":%q,"removeFoldAttr":true}`, headingID)

	getDocResponse := post(model.RoleReader, "/api/filetree/getDoc", docBody, getDoc)
	docContent, _ := getDocResponse["data"].(map[string]any)["content"].(string)
	readerCheck("getDoc", getDocResponse, docContent)

	getBlockDOMResponse := post(model.RoleReader, "/api/block/getBlockDOM", blockBody, getBlockDOM)
	blockDOM, _ := getBlockDOMResponse["data"].(map[string]any)["dom"].(string)
	readerCheck("getBlockDOM", getBlockDOMResponse, blockDOM)

	getBlockDOMsResponse := post(model.RoleReader, "/api/block/getBlockDOMs", blocksBody, getBlockDOMs)
	blockDOMs, _ := getBlockDOMsResponse["data"].(map[string]any)
	readerCheck("getBlockDOMs (blockquote)", getBlockDOMsResponse, fmt.Sprint(blockDOMs[quoteID]))
	readerCheck("getBlockDOMs", getBlockDOMsResponse, fmt.Sprint(blockDOMs[paragraphID]))

	getBlockDOMWithEmbedResponse := post(model.RoleReader, "/api/block/getBlockDOMWithEmbed", blockBody, getBlockDOMWithEmbed)
	blockDOMWithEmbed, _ := getBlockDOMWithEmbedResponse["data"].(map[string]any)["dom"].(string)
	readerCheck("getBlockDOMWithEmbed", getBlockDOMWithEmbedResponse, blockDOMWithEmbed)

	getBlockDOMsWithEmbedResponse := post(model.RoleReader, "/api/block/getBlockDOMsWithEmbed", blocksBody, getBlockDOMsWithEmbed)
	blockDOMsWithEmbed, _ := getBlockDOMsWithEmbedResponse["data"].(map[string]any)
	readerCheck("getBlockDOMsWithEmbed (blockquote)", getBlockDOMsWithEmbedResponse, fmt.Sprint(blockDOMsWithEmbed[quoteID]))
	readerCheck("getBlockDOMsWithEmbed", getBlockDOMsWithEmbedResponse, fmt.Sprint(blockDOMsWithEmbed[paragraphID]))
	embedBody := fmt.Sprintf(`{"id":%q}`, embedID)
	embedResponse := post(model.RoleReader, "/api/block/getBlockDOMWithEmbed", embedBody, getBlockDOMWithEmbed)
	embedDOM, _ := embedResponse["data"].(map[string]any)["dom"].(string)
	readerCheck("getBlockDOMWithEmbed (query results)", embedResponse, embedDOM)
	if count := strings.Count(embedDOM, visibleText); count != 3 {
		t.Fatalf("expected document, heading and paragraph query results, got %d: %s", count, embedDOM)
	}

	for _, endpoint := range []struct {
		path, body string
		handler    gin.HandlerFunc
	}{
		{"/api/search/searchEmbedBlock", fmt.Sprintf(`{"embedBlockID":%q,"stmt":%q,"excludeIDs":[]}`, embedID, embedStmt), searchEmbedBlock},
		{"/api/search/getEmbedBlock", fmt.Sprintf(`{"embedBlockID":%q,"includeIDs":[%q]}`, embedID, paragraphID), getEmbedBlock},
		{"/api/ref/getBacklinkDoc", fmt.Sprintf(`{"defID":%q,"refTreeID":%q,"keyword":"visible"}`, refDocID, docID), getBacklinkDoc},
		{"/api/ref/getBackmentionDoc", fmt.Sprintf(`{"defID":%q,"refTreeID":%q,"keyword":"public"}`, refDocID, mentionDocID), getBackmentionDoc},
	} {
		for _, role := range []model.Role{model.RoleReader, model.RoleVisitor, model.RoleAdministrator} {
			response := post(role, endpoint.path, endpoint.body, endpoint.handler)
			data := fmt.Sprint(response["data"])
			if response["code"] != float64(0) || !strings.Contains(data, memoLabel) ||
				strings.Contains(data, inlineMemo) != (role == model.RoleAdministrator) ||
				strings.Contains(data, blockMemo) != (role == model.RoleAdministrator) {
				t.Fatalf("%s role %v returned unexpected block content: %v", endpoint.path, role, response)
			}
		}
	}

	for _, role := range []model.Role{model.RoleReader, model.RoleAdministrator} {
		list := post(role, "/api/ref/getGlobalBacklinks", fmt.Sprintf(`{"id":%q,"sort":1,"containChildren":false,"keyword":"visible"}`, refDocID), getGlobalBacklinks)
		data, _ := list["data"].(map[string]any)
		snapshot, _ := data["snapshot"].(string)
		if list["code"] != float64(0) || snapshot == "" {
			t.Fatalf("global backlink list role %v: %v", role, list)
		}
		body := fmt.Sprintf(`{"id":%q,"sort":1,"containChildren":false,"keyword":"visible","snapshot":%q,"ids":[%q]}`, refDocID, snapshot, paragraphID)
		response := post(role, "/api/ref/getGlobalBacklinkContexts", body, getGlobalBacklinkContexts)
		preview := fmt.Sprint(response["data"])
		if response["code"] != float64(0) || !strings.Contains(preview, memoLabel) ||
			strings.Contains(preview, inlineMemo) != (role == model.RoleAdministrator) ||
			strings.Contains(preview, blockMemo) != (role == model.RoleAdministrator) {
			t.Fatalf("global backlink context role %v: %v", role, response)
		}
	}

	getHeadingChildrenDOMResponse := post(model.RoleReader, "/api/block/getHeadingChildrenDOM", headingBody, getHeadingChildrenDOM)
	headingChildrenDOM, _ := getHeadingChildrenDOMResponse["data"].(string)
	readerCheck("getHeadingChildrenDOM", getHeadingChildrenDOMResponse, headingChildrenDOM)

	adminDOMResponse := post(model.RoleAdministrator, "/api/block/getBlockDOM", blockBody, getBlockDOM)
	adminDOM, _ := adminDOMResponse["data"].(map[string]any)["dom"].(string)
	if adminDOMResponse["code"] != float64(0) || !strings.Contains(adminDOM, inlineMemo) ||
		!strings.Contains(adminDOM, `memo="`+blockMemo+`"`) || !strings.Contains(adminDOM, `aria-label="`+blockMemo+`"`) ||
		!strings.Contains(adminDOM, `memo="`+quoteMemo+`"`) {
		t.Fatalf("administrator DOM must keep memo metadata: %s", adminDOM)
	}
	adminEmbedResponse := post(model.RoleAdministrator, "/api/block/getBlockDOMWithEmbed", embedBody, getBlockDOMWithEmbed)
	adminEmbedDOM, _ := adminEmbedResponse["data"].(map[string]any)["dom"].(string)
	if adminEmbedResponse["code"] != float64(0) || strings.Count(adminEmbedDOM, `memo="`+blockMemo+`"`) != 3 ||
		!strings.Contains(adminEmbedDOM, inlineMemo) {
		t.Fatalf("administrator DOM must keep memos in query results: %s", adminEmbedDOM)
	}

	query := fmt.Sprintf(`{"id":%q,"sort":1,"containChildren":false}`, refDocID)
	before := post(model.RoleReader, "/api/ref/getGlobalBacklinks", query, getGlobalBacklinks)
	snapshot := before["data"].(map[string]any)["snapshot"]
	if !strings.Contains(fmt.Sprint(before), paragraphID) {
		t.Fatalf("missing source: %v", before)
	}
	for _, rule := range (model.PublishAccess{{ID: paragraphID, Disable: true}, {ID: quoteID, Password: "locked"}}) {
		if err := model.SetPublishAccess(model.PublishAccess{rule}); err != nil {
			t.Fatal(err)
		}
		list := post(model.RoleReader, "/api/ref/getGlobalBacklinks", query, getGlobalBacklinks)
		if list["data"].(map[string]any)["total"] != float64(0) {
			t.Fatalf("restricted source counted: %v", list)
		}
		contexts := post(model.RoleReader, "/api/ref/getGlobalBacklinkContexts", fmt.Sprintf(`{"id":%q,"sort":1,"containChildren":false,"snapshot":%q,"ids":[%q]}`, refDocID, snapshot, paragraphID), getGlobalBacklinkContexts)
		if contexts["data"].(map[string]any)["expired"] != true {
			t.Fatalf("restricted snapshot: %v", contexts)
		}
		preview := post(model.RoleReader, "/api/ref/getBacklinkDoc", fmt.Sprintf(`{"defID":%q,"refTreeID":%q,"keyword":"visible"}`, refDocID, docID), getBacklinkDoc)
		if preview["code"] != float64(0) || strings.Contains(fmt.Sprint(preview), visibleText) {
			t.Fatalf("restricted preview: %v", preview)
		}
	}
}
