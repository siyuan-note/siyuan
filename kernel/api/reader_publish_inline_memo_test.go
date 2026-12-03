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
	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestReaderPublishBlockProjections(t *testing.T) {
	const helper = "SIYUAN_TEST_READER_MEMO_FREE_CONTENT"
	if os.Getenv(helper) != "1" {
		ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
		defer cancel()
		command := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestReaderPublishBlockProjections$", "-test.v")
		command.Env = append(os.Environ(), helper+"=1")
		if output, err := command.CombinedOutput(); err != nil {
			t.Fatalf("reader memo subprocess failed: %v\n%s", err, output)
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
		boxID            = "20261122000000-boxbmk1"
		docID            = "20261122000001-docbmk1"
		headingID        = "20261122000002-hdgbmk1"
		blockID          = "20261122000003-blkbmk1"
		hiddenID         = "20261122000004-hdgbmk2"
		hiddenText       = "RESTRICTED_HEADING_MARKER"
		headingText      = "HEADING_TEXT_MARKER"
		visibleText      = "BOOKMARK_BODY_MARKER"
		memoLabel        = "annotated label"
		memoCanary       = "PRIVATE_INLINE_MEMO_CANARY_8d3e41"
		privateParentID  = "20261122000005-blkbmk2"
		privateChildID   = "20261122000006-blkbmk3"
		privateChildText = "RESTRICTED_CHILD_MARKER"
		sectionBodyID    = "20261122000007-blkbmk4"
		sectionBodyText  = "RESTRICTED_SECTION_BODY"
		siblingHeadingID = "20261122000008-hdgbmk3"
	)

	box := &model.Box{ID: boxID}
	boxConf := conf.NewBoxConf()
	boxConf.Name = "Reader memo content"
	if err := box.SaveConf(boxConf); err != nil {
		t.Fatalf("save box conf: %v", err)
	}

	inlineMemo := func() *ast.Node {
		return &ast.Node{
			Type:                      ast.NodeTextMark,
			TextMarkType:              "inline-memo",
			TextMarkTextContent:       memoLabel,
			TextMarkInlineMemoContent: memoCanary,
		}
	}
	tree := treenode.NewTree(boxID, "/"+docID+".sy", "/"+docID, docID)
	tree.Root.FirstChild.Unlink()
	heading := &ast.Node{Type: ast.NodeHeading, ID: headingID, HeadingLevel: 1}
	heading.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(headingText)})
	heading.AppendChild(inlineMemo())
	hiddenHeading := &ast.Node{Type: ast.NodeHeading, ID: hiddenID, HeadingLevel: 2}
	hiddenHeading.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(hiddenText)})
	sectionBody := treenode.NewParagraph(sectionBodyID)
	sectionBody.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(sectionBodyText)})
	siblingHeading := &ast.Node{Type: ast.NodeHeading, ID: siblingHeadingID, HeadingLevel: 2}
	siblingHeading.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte("Available section")})
	paragraph := treenode.NewParagraph(blockID)
	paragraph.SetIALAttr("bookmark", "label")
	paragraph.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(visibleText)})
	paragraph.AppendChild(inlineMemo())
	tree.Root.AppendChild(heading)
	tree.Root.AppendChild(hiddenHeading)
	tree.Root.AppendChild(sectionBody)
	tree.Root.AppendChild(siblingHeading)
	tree.Root.AppendChild(paragraph)
	privateParent := &ast.Node{Type: ast.NodeBlockquote, ID: privateParentID}
	privateParent.SetIALAttr("id", privateParentID)
	privateParent.AppendChild(&ast.Node{Type: ast.NodeBlockquoteMarker, Tokens: []byte(">")})
	privateChild := treenode.NewParagraph(privateChildID)
	privateChild.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(privateChildText)})
	privateParent.AppendChild(privateChild)
	tree.Root.AppendChild(privateParent)
	if _, err := filesys.WriteTree(tree); err != nil {
		t.Fatalf("write tree: %v", err)
	}
	treenode.IndexBlockTree(tree)
	sql.IndexTreeQueue(tree)
	sql.FlushQueue()

	if err := model.SetPublishAccess(model.PublishAccess{
		{ID: docID, Visible: true}, {ID: hiddenID, Disable: true}, {ID: privateParentID, Disable: true},
	}); err != nil {
		t.Fatalf("set publish access: %v", err)
	}

	post := func(role model.Role, path, body string, handler gin.HandlerFunc) string {
		t.Helper()
		gin.SetMode(gin.TestMode)
		engine := gin.New()
		engine.Use(func(c *gin.Context) {
			c.Set(model.RoleContextKey, role)
			c.Next()
		})
		if handler == nil {
			registerBlockRoutes(engine)
		} else {
			engine.POST(path, handler)
		}
		recorder := httptest.NewRecorder()
		request := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
		request.Header.Set("Content-Type", "application/json")
		engine.ServeHTTP(recorder, request)
		raw := recorder.Body.String()
		var response struct {
			Code int `json:"code"`
		}
		if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil || response.Code != 0 {
			t.Fatalf("%s response failed: %s, %v", path, raw, err)
		}
		return raw
	}

	bookmarkBody := func(raw string) string {
		t.Helper()
		var response struct {
			Data []struct {
				Blocks []struct {
					Content string `json:"content"`
				} `json:"blocks"`
			} `json:"data"`
		}
		if err := json.Unmarshal([]byte(raw), &response); err != nil {
			t.Fatalf("decode bookmark response: %s, %v", raw, err)
		}
		if len(response.Data) != 1 || len(response.Data[0].Blocks) != 1 {
			t.Fatalf("unexpected bookmark response: %s", raw)
		}
		return response.Data[0].Blocks[0].Content
	}
	outlineBody := func(raw string) string {
		t.Helper()
		var response struct {
			Data []struct {
				Name string `json:"name"`
			} `json:"data"`
		}
		if err := json.Unmarshal([]byte(raw), &response); err != nil {
			t.Fatalf("decode outline response: %s, %v", raw, err)
		}
		for _, path := range response.Data {
			if strings.Contains(path.Name, headingText) {
				return path.Name
			}
		}
		t.Fatalf("outline response missing heading: %s", raw)
		return ""
	}

	readerBookmark := post(model.RoleReader, "/api/bookmark/getBookmark", "", getBookmark)
	if strings.Contains(readerBookmark, memoCanary) {
		t.Fatalf("reader bookmark leaked inline memo content: %s", readerBookmark)
	}
	readerBookmarkContent := bookmarkBody(readerBookmark)
	if !strings.Contains(readerBookmarkContent, visibleText) || !strings.Contains(readerBookmarkContent, memoLabel) {
		t.Fatalf("reader bookmark dropped visible text: %s", readerBookmarkContent)
	}
	adminBookmark := post(model.RoleAdministrator, "/api/bookmark/getBookmark", "", getBookmark)
	if !strings.Contains(adminBookmark, memoCanary) {
		t.Fatalf("administrator bookmark must keep inline memo content: %s", adminBookmark)
	}

	outlineRequest := fmt.Sprintf(`{"id":%q}`, docID)
	for _, test := range []struct{ name, request string }{
		{"getBlockDOM", outlineRequest},
		{"getBlockDOMWithEmbed", outlineRequest},
		{"getBlockDOMs", fmt.Sprintf(`{"ids":[%q,%q]}`, docID, privateChildID)},
		{"getBlockDOMsWithEmbed", fmt.Sprintf(`{"ids":[%q,%q]}`, docID, privateChildID)},
	} {
		path := "/api/block/" + test.name
		reader := post(model.RoleReader, path, test.request, nil)
		if !strings.Contains(reader, visibleText) || strings.Contains(reader, hiddenText) ||
			strings.Contains(reader, hiddenID) || strings.Contains(reader, privateChildText) ||
			strings.Contains(reader, privateChildID) || strings.Contains(reader, memoCanary) {
			t.Fatalf("%s reader projection did not honor publish access: %s", path, reader)
		}
		admin := post(model.RoleAdministrator, path, test.request, nil)
		if !strings.Contains(admin, hiddenText) || !strings.Contains(admin, privateChildText) || !strings.Contains(admin, memoCanary) {
			t.Fatalf("%s administrator projection dropped document content: %s", path, admin)
		}
	}
	readerOutline := post(model.RoleReader, "/api/outline/getDocOutline", outlineRequest, getDocOutline)
	if strings.Contains(readerOutline, hiddenText) || strings.Contains(readerOutline, hiddenID) {
		t.Fatalf("reader outline includes a disabled heading: %s", readerOutline)
	}
	if strings.Contains(readerOutline, memoCanary) {
		t.Fatalf("reader outline leaked inline memo content: %s", readerOutline)
	}
	if content := outlineBody(readerOutline); !strings.Contains(content, headingText) || !strings.Contains(content, memoLabel) {
		t.Fatalf("reader outline dropped visible text: %s", content)
	}
	adminOutline := post(model.RoleAdministrator, "/api/outline/getDocOutline", outlineRequest, getDocOutline)
	if !strings.Contains(adminOutline, hiddenText) || !strings.Contains(adminOutline, hiddenID) {
		t.Fatalf("administrator outline is missing the configured heading: %s", adminOutline)
	}
	if !strings.Contains(adminOutline, memoCanary) {
		t.Fatalf("administrator outline must keep inline memo content: %s", adminOutline)
	}

	copyMarkdown := func(role model.Role, id string) string {
		t.Helper()
		response := post(role, "/api/lute/copyStdMarkdown", fmt.Sprintf(`{"id":%q}`, id), copyStdMarkdown)
		var data struct{ Data string }
		if err := json.Unmarshal([]byte(response), &data); err != nil {
			t.Fatal(err)
		}
		return data.Data
	}
	if markdown := copyMarkdown(model.RoleReader, docID); !strings.Contains(markdown, visibleText) ||
		strings.Contains(markdown, hiddenText) || strings.Contains(markdown, sectionBodyText) || strings.Contains(markdown, privateChildText) {
		t.Fatalf("reader Markdown did not match document permissions: %q", markdown)
	}
	for _, id := range []string{hiddenID, sectionBodyID, privateChildID} {
		if markdown := copyMarkdown(model.RoleReader, id); markdown != "" {
			t.Fatalf("reader Markdown for restricted block %s = %q, want empty", id, markdown)
		}
	}
	if markdown := copyMarkdown(model.RoleReader, siblingHeadingID); !strings.Contains(markdown, visibleText) {
		t.Fatalf("reader Markdown is missing the visible section: %q", markdown)
	}
	if markdown := copyMarkdown(model.RoleAdministrator, docID); !strings.Contains(markdown, sectionBodyText) {
		t.Fatalf("administrator Markdown is missing the restricted section: %q", markdown)
	}

	model.Conf.Editor.Load().HeadingNumber = true
	readerNumbers := post(model.RoleReader, "/api/outline/getDocHeadingNumbers", outlineRequest, getDocHeadingNumbers)
	if !strings.Contains(readerNumbers, headingID) || strings.Contains(readerNumbers, hiddenID) {
		t.Fatalf("reader heading numbers did not match visible headings: %s", readerNumbers)
	}
	adminNumbers := post(model.RoleAdministrator, "/api/outline/getDocHeadingNumbers", outlineRequest, getDocHeadingNumbers)
	if !strings.Contains(adminNumbers, headingID) || !strings.Contains(adminNumbers, hiddenID) {
		t.Fatalf("administrator heading numbers did not include both headings: %s", adminNumbers)
	}
}
