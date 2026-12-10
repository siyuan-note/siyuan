// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5

package model

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/siyuan/kernel/cache"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestPublishedDocAssetsSkipDisabledBlocks(t *testing.T) {
	setupExportPublishTest(t)
	const box = "20260804030000-boxid01"
	const public = "assets/public.png"
	const restricted = "assets/restricted.png"
	tree := treenode.NewTree(box, "/20260804030005-imgtest.sy", "/Images", "Images")
	tree.Root.FirstChild.Unlink()
	engine := util.NewLute()
	for _, asset := range []string{public, restricted} {
		block := parse.Parse("", []byte("![Image]("+asset+")"), engine.ParseOptions).Root.FirstChild
		block.ID = ast.NewNodeID()
		block.SetIALAttr("id", block.ID)
		tree.Root.AppendChild(block)
	}
	if _, err := filesys.WriteTree(tree); err != nil {
		t.Fatal(err)
	}
	treenode.UpsertBlockTree(tree)
	t.Cleanup(func() { treenode.RemoveBlockTree(box, tree.ID) })
	access := PublishAccess{{ID: tree.Root.LastChild.ID, Visible: true, Disable: true}}
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/", nil)
	images, err := DocImageAssetsForPublishAccess(c, access, tree.ID)
	if err != nil || !slices.Equal(images, []string{public}) {
		t.Fatalf("unexpected published images: %v, %v", images, err)
	}
	for asset, allowed := range map[string]bool{public: true, restricted: false} {
		abs := filepath.Join(util.DataDir, box, filepath.FromSlash(asset))
		if got := CheckAbsPathAccessableByPublishAccess(c, abs, access); got != allowed {
			t.Errorf("attachment authorization for %s: %v", asset, got)
		}
	}
}

func TestFilterAssetContentByPublishAccess(t *testing.T) {
	for _, uncached := range []bool{false, true} {
		name := "current"
		if uncached {
			name = "uncached"
		}
		t.Run(name, func(t *testing.T) {
			t.Run("body", func(t *testing.T) { testPublishDocAssets(t, false, uncached) })
			t.Run("title image", func(t *testing.T) { testPublishDocAssets(t, true, uncached) })
		})
	}
}

func testPublishDocAssets(t *testing.T, titleImage, uncached bool) {
	const (
		boxID             = "20260804030000-boxid01"
		publicDocID       = "20260804030001-public1"
		protectedDocID    = "20260804030002-protect"
		hiddenDocID       = "20260804030003-hidden1"
		disabledDocID     = "20260804030004-disable"
		publicAsset       = "assets/public.png"
		protectedAsset    = "assets/protected.png"
		hiddenAsset       = "assets/hidden.png"
		disabledAsset     = "assets/disabled.png"
		protectedPassword = "password"
	)

	setupExportPublishTest(t)

	newDocTree := func(docID, asset string) {
		tree := treenode.NewTree(boxID, "/"+docID+".sy", "/"+docID, docID)
		tree.Root.FirstChild.Unlink()
		dom := `<div data-node-id="` + ast.NewNodeID() + `" data-type="htmlblock"><img src="` + asset + `" data-src="` + asset + `" /></div>`
		node := util.NewLute().BlockDOM2Tree(dom).Root.FirstChild
		tree.Root.AppendChild(node)
		if titleImage {
			node.Unlink()
			tree.Root.SetIALAttr("title-img", `background-image: url(&quot;`+asset+`?v=1&amp;size=large&quot;); background-position: center;`)
		}
		if _, err := filesys.WriteTree(tree); err != nil {
			t.Fatal(err)
		}
		if uncached {
			// 历史属性中的换行在冷读时订正，确保覆盖订正后的索引入队路径。
			file := filepath.Join(util.DataDir, boxID, docID+".sy")
			data, err := os.ReadFile(file)
			if err != nil {
				t.Fatal(err)
			}
			var document map[string]any
			if err = json.Unmarshal(data, &document); err != nil {
				t.Fatal(err)
			}
			document["Properties"].(map[string]any)["custom-test"] = "legacy\nvalue"
			data, err = json.Marshal(document)
			if err != nil {
				t.Fatal(err)
			}
			if err = os.WriteFile(file, data, 0644); err != nil {
				t.Fatal(err)
			}
			cache.RemoveTreeDataInBox(docID, boxID)
		}
		treenode.UpsertBlockTree(tree)
	}
	newDocTree(publicDocID, publicAsset)
	newDocTree(protectedDocID, protectedAsset)
	newDocTree(hiddenDocID, hiddenAsset)
	newDocTree(disabledDocID, disabledAsset)

	newAssetContents := func() []*AssetContent {
		return []*AssetContent{
			{ID: publicDocID, Name: "public.png", Path: publicAsset},
			{ID: protectedDocID, Name: "protected.png", Path: protectedAsset},
			{ID: hiddenDocID, Name: "hidden.png", Path: hiddenAsset},
			{ID: disabledDocID, Name: "disabled.png", Path: disabledAsset},
		}
	}
	publishAccess := PublishAccess{
		{ID: protectedDocID, Visible: true, Password: protectedPassword},
		{ID: hiddenDocID, Visible: false},
		{ID: disabledDocID, Visible: true, Disable: true},
	}

	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodGet, "/", nil)
	if titleImage {
		assets, err := DocAssets(publicDocID, true)
		if err != nil || len(assets) != 1 || assets[0] != publicAsset+"?v=1&size=large" {
			t.Fatalf("unexpected title image assets with query: %v, %v", assets, err)
		}
	}
	for _, asset := range []string{publicAsset, protectedAsset, disabledAsset, "assets/unreferenced.png"} {
		got := CheckAbsPathAccessableByPublishAccess(c, filepath.Join(util.DataDir, asset), publishAccess)
		if got != (asset == publicAsset) {
			t.Errorf("unexpected unauthenticated access to %s: %v", asset, got)
		}
	}
	filtered := FilterAssetContentByPublishAccess(c, publishAccess, newAssetContents())
	if len(filtered) != 1 || filtered[0].Path != publicAsset {
		t.Fatalf("unexpected unauthenticated asset contents: %+v", filtered)
	}

	c.Request.AddCookie(&http.Cookie{
		Name:  "publish-auth-" + protectedDocID,
		Value: PublishAuthCookieValue(protectedDocID, protectedPassword),
	})
	filtered = FilterAssetContentByPublishAccess(c, publishAccess, newAssetContents())
	if !CheckAbsPathAccessableByPublishAccess(c, filepath.Join(util.DataDir, protectedAsset), publishAccess) {
		t.Error("password protected asset should be accessible after authorization")
	}
	if len(filtered) != 2 || filtered[0].Path != publicAsset || filtered[1].Path != protectedAsset {
		t.Fatalf("unexpected authenticated asset contents: %+v", filtered)
	}
	if uncached && Conf.DataIndexState != 1 {
		t.Fatal("uncached document did not enqueue its repaired index")
	}
}
