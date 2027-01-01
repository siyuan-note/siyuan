// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package server

import (
	"bytes"
	"context"
	"image"
	"image/jpeg"
	"image/png"
	"mime"
	"net/http"
	"net/http/httptest"
	"os"
	"path"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

type assetRequestPathTest struct {
	name        string
	requestPath string
	want        bool
}

func TestIsValidAssetRequestPath(t *testing.T) {
	tests := []assetRequestPathTest{
		{name: "regular", requestPath: "/image.png", want: true},
		{name: "Chinese ellipsis", requestPath: "/何照人-东方女性不只...-20260721.mp4", want: true},
		{name: "double dots in filename", requestPath: "/foo..bar.mp4", want: true},
		{name: "nested", requestPath: "/images/cover.png", want: true},
		{name: "empty", requestPath: "", want: false},
		{name: "root", requestPath: "/", want: false},
		{name: "current directory", requestPath: "/.", want: false},
		{name: "parent directory", requestPath: "/../secret", want: false},
		{name: "nested parent directory", requestPath: "/images/../secret", want: false},
		{name: "nested current directory", requestPath: "/images/./cover.png", want: false},
		{name: "empty segment", requestPath: "/images//cover.png", want: false},
	}

	if runtime.GOOS == "windows" {
		tests = append(tests,
			assetRequestPathTest{name: "Windows parent directory", requestPath: `/images\..\secret`, want: false},
			assetRequestPathTest{name: "Windows drive", requestPath: `/C:\secret`, want: false},
		)
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if got := isValidAssetRequestPath(test.requestPath); got != test.want {
				t.Fatalf("isValidAssetRequestPath(%q) = %v, want %v", test.requestPath, got, test.want)
			}
		})
	}
}

func TestAssetRequestPathURLDecoding(t *testing.T) {
	engine := gin.New()
	engine.GET("/assets/*path", func(context *gin.Context) {
		if !isValidAssetRequestPath(context.Param("path")) {
			context.Status(http.StatusForbidden)
			return
		}
		context.Status(http.StatusNoContent)
	})

	tests := []struct {
		name       string
		requestURL string
		wantStatus int
	}{
		{name: "encoded Chinese filename", requestURL: "/assets/%E4%BD%95%E7%85%A7%E4%BA%BA...mp4", wantStatus: http.StatusNoContent},
		{name: "encoded parent directory", requestURL: "/assets/%2e%2e/secret", wantStatus: http.StatusForbidden},
		{name: "encoded separators", requestURL: "/assets/images%2f..%2fsecret", wantStatus: http.StatusForbidden},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			request := httptest.NewRequest(http.MethodGet, test.requestURL, nil)
			engine.ServeHTTP(recorder, request)
			if recorder.Code != test.wantStatus {
				t.Fatalf("GET %q returned %d, want %d", test.requestURL, recorder.Code, test.wantStatus)
			}
		})
	}
}

func TestIsValidResolvedAssetPath(t *testing.T) {
	originalDataDir := util.DataDir
	util.DataDir = t.TempDir()
	t.Cleanup(func() {
		util.DataDir = originalDataDir
	})

	const (
		boxID          = "20260806000000-box0001"
		otherBoxID     = "20260806000001-box0002"
		encryptedBoxID = "20260806000002-box0003"
		docID          = "20260806000003-doc0001"
	)
	writeFile := func(filePath, content string) {
		t.Helper()
		if err := os.MkdirAll(filepath.Dir(filePath), 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filePath, []byte(content), 0644); err != nil {
			t.Fatal(err)
		}
	}

	writeFile(filepath.Join(util.DataDir, boxID, ".siyuan", "conf.json"), `{}`)
	writeFile(filepath.Join(util.DataDir, encryptedBoxID, ".siyuan", "conf.json"), `{"encrypted":true}`)
	globalAssetPath := filepath.Join(util.DataDir, "assets", "global.png")
	boxAssetPath := filepath.Join(util.DataDir, boxID, "assets", "box.png")
	documentAssetPath := filepath.Join(util.DataDir, boxID, docID, "assets", "document.png")
	encryptedAssetPath := filepath.Join(util.DataDir, encryptedBoxID, "assets", "encrypted.png")
	nonAssetPath := filepath.Join(util.DataDir, boxID, docID, "document.png")
	for _, assetPath := range []string{globalAssetPath, boxAssetPath, documentAssetPath, encryptedAssetPath, nonAssetPath} {
		writeFile(assetPath, "image")
	}

	tests := []struct {
		name         string
		assetPath    string
		requestBoxID string
		want         bool
	}{
		{name: "global asset", assetPath: globalAssetPath, want: true},
		{name: "notebook asset", assetPath: boxAssetPath, want: true},
		{name: "document asset", assetPath: documentAssetPath, want: true},
		{name: "explicit notebook", assetPath: boxAssetPath, requestBoxID: boxID, want: true},
		{name: "explicit notebook rejects document asset", assetPath: documentAssetPath, requestBoxID: boxID},
		{name: "mismatched notebook", assetPath: boxAssetPath, requestBoxID: otherBoxID},
		{name: "encrypted asset requires notebook", assetPath: encryptedAssetPath},
		{name: "encrypted asset with notebook", assetPath: encryptedAssetPath, requestBoxID: encryptedBoxID, want: true},
		{name: "non-asset file", assetPath: nonAssetPath},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if got := isValidResolvedAssetPath(test.assetPath, test.requestBoxID); got != test.want {
				t.Fatalf("isValidResolvedAssetPath(%q, %q) = %v, want %v", test.assetPath, test.requestBoxID, got, test.want)
			}
		})
	}
}

func TestResolveAssetRequestPathByDataPath(t *testing.T) {
	originalDataDir := util.DataDir
	util.DataDir = t.TempDir()
	t.Cleanup(func() {
		util.DataDir = originalDataDir
	})

	const (
		boxID          = "20260821000000-abcdefg"
		docID          = "20260821000001-hijklmn"
		encryptedBoxID = "20260821000002-opqrstu"
	)
	writeFile := func(filePath string) {
		t.Helper()
		if err := os.MkdirAll(filepath.Dir(filePath), 0755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filePath, []byte("asset"), 0644); err != nil {
			t.Fatal(err)
		}
	}
	writeFile(filepath.Join(util.DataDir, boxID, ".siyuan", "conf.json"))
	writeFile(filepath.Join(util.DataDir, encryptedBoxID, ".siyuan", "conf.json"))
	if err := os.WriteFile(filepath.Join(util.DataDir, encryptedBoxID, ".siyuan", "conf.json"),
		[]byte(`{"encrypted":true}`), 0644); err != nil {
		t.Fatal(err)
	}
	documentAssetPath := filepath.Join(util.DataDir, boxID, docID, "assets", "video.mp4")
	writeFile(documentAssetPath)
	encryptedAssetPath := filepath.Join(util.DataDir, encryptedBoxID, "assets", "encrypted.mp4")
	writeFile(encryptedAssetPath)

	dataPath := path.Join(boxID, docID, "assets", "video.mp4")
	resolvedPath, err := resolveAssetRequestPath("assets/video.mp4", "", dataPath)
	if err != nil {
		t.Fatal(err)
	}
	if resolvedPath != documentAssetPath {
		t.Fatalf("resolve asset by data path: got %q, want %q", resolvedPath, documentAssetPath)
	}

	invalidRequests := []struct {
		name      string
		assetPath string
		boxID     string
		dataPath  string
	}{
		{name: "mismatched asset path", assetPath: "assets/other.mp4", dataPath: dataPath},
		{name: "box and data path", assetPath: "assets/video.mp4", boxID: boxID, dataPath: dataPath},
		{name: "non asset data path", assetPath: "assets/document.sy", dataPath: path.Join(boxID, docID+".sy")},
		{name: "encrypted asset data path", assetPath: "assets/encrypted.mp4",
			dataPath: path.Join(encryptedBoxID, "assets", "encrypted.mp4")},
	}
	for _, test := range invalidRequests {
		t.Run(test.name, func(t *testing.T) {
			if _, resolveErr := resolveAssetRequestPath(test.assetPath, test.boxID, test.dataPath); resolveErr == nil {
				t.Fatalf("resolveAssetRequestPath(%q, %q, %q) should fail", test.assetPath, test.boxID, test.dataPath)
			}
		})
	}
}

func TestSecureAssetContentHeadersForcesAttachmentOnScriptCapableAssets(t *testing.T) {
	// 可执行脚本的资产必须强制附件下载，禁止浏览器同源内联渲染
	// https://github.com/siyuan-note/siyuan/security/advisories/GHSA-mjf3-jwmf-r6wf
	// https://github.com/siyuan-note/siyuan/security/advisories/GHSA-7h8j-qw37-w46g
	cases := map[string]string{
		"test.html":  "<script>fetch('/api/system/getConf')</script>",
		"test.xhtml": "<script>fetch('/api/system/getConf')</script>",
		"test.js":    "fetch('/api/system/getConf')",
		"test.svg":   "<svg xmlns='http://www.w3.org/2000/svg'><script>fetch('/api/system/getConf')</script></svg>",
		"test.xht":   "<script>fetch('/api/system/getConf')</script>",
		"test.ehtml": "<script>fetch('/api/system/getConf')</script>",
		"test.xsl":   "<script>fetch('/api/system/getConf')</script>",
		"test.xbl":   "<script>fetch('/api/system/getConf')</script>",
		"test.rdf":   "<script>fetch('/api/system/getConf')</script>",
	}
	for name, content := range cases {
		recorder := httptest.NewRecorder()
		context, _ := gin.CreateTestContext(recorder)
		context.Request = httptest.NewRequest(http.MethodGet, "/assets/"+name, nil)
		assetPath := filepath.Join(t.TempDir(), name)
		if err := os.WriteFile(assetPath, []byte(content), 0644); err != nil {
			t.Fatalf("write test asset failed: %v", err)
		}
		secureAssetContentHeaders(context, assetPath, assetPath)
		if !strings.HasPrefix(recorder.Header().Get("Content-Disposition"), "attachment") {
			t.Fatalf("asset [%s] must be forced to download, got Content-Disposition %q", name, recorder.Header().Get("Content-Disposition"))
		}
		if recorder.Header().Get("X-Content-Type-Options") != "nosniff" {
			t.Fatalf("asset [%s] missing X-Content-Type-Options header", name)
		}
	}
}

func TestSecureAssetContentHeadersForcesAttachmentOnNonAllowListedTypes(t *testing.T) {
	// 白名单之外的类型即使 Content-Type 可识别也必须强制附件下载，未知类型默认禁止内联
	cases := []string{"test.json", "test.css", "test.md", "test.zip", "test.wasm"}
	for _, name := range cases {
		recorder := httptest.NewRecorder()
		context, _ := gin.CreateTestContext(recorder)
		context.Request = httptest.NewRequest(http.MethodGet, "/assets/"+name, nil)
		assetPath := filepath.Join(t.TempDir(), name)
		if err := os.WriteFile(assetPath, []byte("test"), 0644); err != nil {
			t.Fatalf("write test asset failed: %v", err)
		}
		secureAssetContentHeaders(context, assetPath, assetPath)
		if !strings.HasPrefix(recorder.Header().Get("Content-Disposition"), "attachment") {
			t.Fatalf("non allow-listed asset [%s] must be forced to download, got Content-Disposition %q",
				name, recorder.Header().Get("Content-Disposition"))
		}
	}
}

func TestSecureAssetContentHeadersSandboxesHTMLIFrameAssets(t *testing.T) {
	assetPath := filepath.Join(t.TempDir(), "component.html")
	if err := os.WriteFile(assetPath, []byte("<script>fetch('https://example.com')</script>"), 0644); err != nil {
		t.Fatalf("write test asset failed: %v", err)
	}
	recorder := httptest.NewRecorder()
	context, _ := gin.CreateTestContext(recorder)
	context.Request = httptest.NewRequest(http.MethodGet, "/assets/component.html?iframe=true", nil)
	secureAssetContentHeaders(context, assetPath, assetPath)

	if disposition := recorder.Header().Get("Content-Disposition"); disposition != "" {
		t.Fatalf("HTML IFrame asset must render inline, got Content-Disposition %q", disposition)
	}
	if got := recorder.Header().Get("Content-Type"); got != "text/html; charset=utf-8" {
		t.Fatalf("HTML IFrame asset Content-Type = %q", got)
	}
	if got := recorder.Header().Get("Content-Security-Policy"); got != htmlAssetIFrameCSP {
		t.Fatalf("HTML IFrame asset CSP = %q", got)
	}
	if recorder.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatal("HTML IFrame asset missing X-Content-Type-Options header")
	}
}

func TestSecureAssetContentHeadersRejectsInvalidHTMLIFrameRequests(t *testing.T) {
	tests := []struct {
		name       string
		requestURL string
		filename   string
	}{
		{name: "explicit download", requestURL: "/assets/component.html?iframe=true&download=true", filename: "component.html"},
		{name: "non HTML asset", requestURL: "/assets/component.js?iframe=true", filename: "component.js"},
		{name: "non asset route", requestURL: "/history/component.html?iframe=true", filename: "component.html"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			assetPath := filepath.Join(t.TempDir(), test.filename)
			if err := os.WriteFile(assetPath, []byte("test"), 0644); err != nil {
				t.Fatalf("write test asset failed: %v", err)
			}
			recorder := httptest.NewRecorder()
			context, _ := gin.CreateTestContext(recorder)
			context.Request = httptest.NewRequest(http.MethodGet, test.requestURL, nil)
			secureAssetContentHeaders(context, assetPath, assetPath)
			if !strings.HasPrefix(recorder.Header().Get("Content-Disposition"), "attachment") {
				t.Fatalf("invalid HTML IFrame request must download, got Content-Disposition %q",
					recorder.Header().Get("Content-Disposition"))
			}
			if csp := recorder.Header().Get("Content-Security-Policy"); csp != "" {
				t.Fatalf("invalid HTML IFrame request must not receive sandbox CSP, got %q", csp)
			}
		})
	}
}

func TestSecureAssetContentHeadersIgnoresHostMIME(t *testing.T) {
	for _, tc := range []struct {
		ext, hostType, wantType string
		unsafe                  bool
	}{
		{".jpg", "application/jpg", "image/jpeg", false},
		{".png", "text/html", "image/png", false},
		{".html", "text/plain", "", true},
		{".svg", "image/png", "", true},
		{".js", "image/jpeg", "", true},
	} {
		t.Run(tc.ext, func(t *testing.T) {
			original := mime.TypeByExtension(tc.ext)
			if err := mime.AddExtensionType(tc.ext, tc.hostType); err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() {
				if err := mime.AddExtensionType(tc.ext, original); err != nil {
					t.Fatal(err)
				}
			})
			recorder := httptest.NewRecorder()
			context, _ := gin.CreateTestContext(recorder)
			name := "test" + strings.ToUpper(tc.ext)
			context.Request = httptest.NewRequest(http.MethodGet, "/assets/"+name, nil)
			secureAssetContentHeaders(context, name, name)
			if got := strings.HasPrefix(recorder.Header().Get("Content-Disposition"), "attachment"); got != tc.unsafe {
				t.Fatalf("attachment = %v, want %v", got, tc.unsafe)
			}
			if got := recorder.Header().Get("Content-Type"); got != tc.wantType {
				t.Fatalf("Content-Type = %q, want %q", got, tc.wantType)
			}
		})
	}
}

func TestSecureAssetContentHeadersAllowsInlineSafeAssets(t *testing.T) {
	// 图片、音视频、PDF 等安全类型保持内联渲染，但仍需 nosniff
	cases := map[string]string{

		"test.png":  "image/png",
		"test.jpg":  "image/jpeg",
		"test.webp": "image/webp",
		"test.JXL":  "image/jxl",

		"test.mp4": "video/mp4",

		"test.mp3": "audio/mpeg",

		"test.pdf": "application/pdf",
		"test.txt": "text/plain; charset=utf-8",
	}
	for name, wantType := range cases {
		recorder := httptest.NewRecorder()
		context, _ := gin.CreateTestContext(recorder)
		context.Request = httptest.NewRequest(http.MethodGet, "/assets/"+name, nil)
		assetPath := filepath.Join(t.TempDir(), name)
		if err := os.WriteFile(assetPath, []byte("test"), 0644); err != nil {
			t.Fatalf("write test asset failed: %v", err)
		}
		secureAssetContentHeaders(context, assetPath, assetPath)
		if got := recorder.Header().Get("Content-Type"); got != wantType {
			t.Fatalf("safe asset [%s] has Content-Type %q, want %q", name, got, wantType)
		}
		if cd := recorder.Header().Get("Content-Disposition"); strings.HasPrefix(cd, "attachment") {
			t.Fatalf("safe asset [%s] must stay inline, got Content-Disposition %q", name, cd)
		}
		if recorder.Header().Get("X-Content-Type-Options") != "nosniff" {
			t.Fatalf("safe asset [%s] missing X-Content-Type-Options header", name)
		}
	}
}

func TestSecureAssetContentHeadersForcesAttachmentOnUnknownExtension(t *testing.T) {
	// 无法识别 Content-Type 的扩展名会触发内容嗅探，可能被识别为 text/html，因此必须强制附件下载
	recorder := httptest.NewRecorder()
	context, _ := gin.CreateTestContext(recorder)
	context.Request = httptest.NewRequest(http.MethodGet, "/assets/payload.xyz", nil)
	assetPath := filepath.Join(t.TempDir(), "payload.xyz")
	if err := os.WriteFile(assetPath, []byte("<script>alert(1)</script>"), 0644); err != nil {
		t.Fatalf("write test asset failed: %v", err)
	}
	secureAssetContentHeaders(context, assetPath, assetPath)
	if !strings.HasPrefix(recorder.Header().Get("Content-Disposition"), "attachment") {
		t.Fatalf("unknown-extension asset must be forced to download, got Content-Disposition %q", recorder.Header().Get("Content-Disposition"))
	}
	if recorder.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("unknown-extension asset missing X-Content-Type-Options header")
	}
}

func TestSecureAssetContentHeadersKeepsExplicitDownload(t *testing.T) {
	// 显式携带 download=true 时安全类型也应返回 attachment
	recorder := httptest.NewRecorder()
	context, _ := gin.CreateTestContext(recorder)
	context.Request = httptest.NewRequest(http.MethodGet, "/assets/test.png?download=true", nil)
	assetPath := filepath.Join(t.TempDir(), "test.png")
	if err := os.WriteFile(assetPath, []byte("png"), 0644); err != nil {
		t.Fatalf("write test asset failed: %v", err)
	}
	secureAssetContentHeaders(context, assetPath, assetPath)
	if !strings.HasPrefix(recorder.Header().Get("Content-Disposition"), "attachment") {
		t.Fatalf("explicit download=true must return attachment, got Content-Disposition %q", recorder.Header().Get("Content-Disposition"))
	}
}

func TestEncryptedAssetCacheHeaders(t *testing.T) {
	recorder := httptest.NewRecorder()
	context, _ := gin.CreateTestContext(recorder)
	setEncryptedAssetCacheHeaders(context)
	if got := recorder.Header().Get("Cache-Control"); got != "private, no-store" {
		t.Fatalf("unexpected encrypted asset cache policy: %q", got)
	}
}

func TestPublishReaderAssetCacheHeaders(t *testing.T) {
	const (
		boxID    = "20261130001001-arsbox1"
		docID    = "20261130001002-arsdoc1"
		password = "sample-password"
		asset    = "assets/sample.txt"
		content  = "sample text"
	)
	oldWorkspace, oldData, oldConfDir := util.WorkspaceDir, util.DataDir, util.ConfDir
	oldDBPath, oldConf := util.BlockTreeDBPath, model.Conf
	util.WorkspaceDir = t.TempDir()
	util.DataDir = filepath.Join(util.WorkspaceDir, "data")
	util.ConfDir = filepath.Join(util.WorkspaceDir, "conf")
	util.BlockTreeDBPath = filepath.Join(util.WorkspaceDir, "blocks.db")
	model.Conf = model.NewAppConf()
	model.Conf.Sync.Store(conf.NewSync())
	model.Conf.FileTree.Store(conf.NewFileTree())
	model.Conf.Editor.Store(conf.NewEditor())
	for _, dir := range []string{util.ConfDir, filepath.Join(util.DataDir, "assets"), filepath.Join(util.DataDir, boxID)} {
		if err := os.MkdirAll(dir, 0700); err != nil {
			t.Fatal(err)
		}
	}
	treenode.InitBlockTree(true)
	t.Cleanup(func() {
		if err := model.SetPublishAccess(model.PublishAccess{}); err != nil {
			t.Error(err)
		}
		treenode.CloseDatabase()
		util.WorkspaceDir, util.DataDir, util.ConfDir = oldWorkspace, oldData, oldConfDir
		util.BlockTreeDBPath, model.Conf = oldDBPath, oldConf
	})
	if err := os.WriteFile(filepath.Join(util.DataDir, asset), []byte(content), 0600); err != nil {
		t.Fatal(err)
	}
	tree := treenode.NewTree(boxID, "/"+docID+".sy", "/"+docID, docID)
	tree.Root.SetIALAttr("title-img", `background-image: url(&quot;`+asset+`&quot;); background-position: center;`)
	if _, err := filesys.WriteTree(tree); err != nil {
		t.Fatal(err)
	}
	treenode.IndexBlockTree(tree)
	if err := model.SetPublishAccess(model.PublishAccess{{ID: docID, Visible: true, Password: password}}); err != nil {
		t.Fatal(err)
	}
	engine := gin.New()
	engine.Use(func(c *gin.Context) { c.Set(model.RoleContextKey, model.RoleReader) })
	serveAssets(engine)
	request := func(authorized bool) *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodGet, "/"+asset, nil)
		if authorized {
			r.AddCookie(&http.Cookie{Name: "publish-auth-" + docID, Value: model.PublishAuthCookieValue(docID, password)})
		}
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, r)
		if cache := recorder.Header().Get("Cache-Control"); cache != "private, no-store" {
			t.Errorf("reader asset cache policy = %q", cache)
		}
		return recorder
	}
	if recorder := request(true); recorder.Code != http.StatusOK || recorder.Body.String() != content {
		t.Fatalf("authorized asset response = %d, %q", recorder.Code, recorder.Body.String())
	}
	if recorder := request(false); recorder.Code != http.StatusForbidden || recorder.Body.Len() != 0 {
		t.Fatalf("unauthorized asset response = %d, %q", recorder.Code, recorder.Body.String())
	}
}

func assetTestEngine(t *testing.T) *gin.Engine {
	t.Helper()
	originalData, originalTemp, originalHistory, originalConf := util.DataDir, util.TempDir, util.HistoryDir, model.Conf
	originalWorkspace := util.WorkspaceDir
	originalRepo, originalConfDir := util.RepoDir, util.ConfDir
	root := filepath.Join(t.TempDir(), "notes#1")
	util.WorkspaceDir = root
	util.DataDir, util.TempDir, util.HistoryDir = filepath.Join(root, "data"), filepath.Join(root, "temp"), filepath.Join(root, "history")
	util.RepoDir, util.ConfDir = filepath.Join(root, "repo"), filepath.Join(root, "conf")
	model.Conf = model.NewAppConf()
	t.Cleanup(func() {
		util.DataDir, util.TempDir, util.HistoryDir, model.Conf = originalData, originalTemp, originalHistory, originalConf
		util.WorkspaceDir = originalWorkspace
		util.RepoDir, util.ConfDir = originalRepo, originalConfDir
	})
	engine := gin.New()
	engine.Use(func(c *gin.Context) {
		c.Set(model.RoleContextKey, model.RoleAdministrator)
		c.Next()
	})
	serveAssets(engine)
	serveRepoDiff(engine)
	return engine
}

func writeAssetTestFile(t *testing.T, path string, data []byte) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
}

func thumbnailPNG(t *testing.T, w, h int) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := png.Encode(&buf, image.NewGray(image.Rect(0, 0, w, h))); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestServeAssetThumbnail(t *testing.T) {
	engine := assetTestEngine(t)
	dir := filepath.Join(util.DataDir, "assets")
	var photo bytes.Buffer
	if err := jpeg.Encode(&photo, image.NewGray(image.Rect(0, 0, 900, 1200)), nil); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name          string
		source        []byte
		width, height int
	}{
		{"small.png", thumbnailPNG(t, 80, 60), 80, 60},
		{"compact.PNG", thumbnailPNG(t, 2400, 1800), 520, 390},
		{"portrait.jpeg", photo.Bytes(), 390, 520},
		{"oversized.png", thumbnailPNG(t, 4096, 3072), 0, 0},
		{"broken.jpg", []byte("invalid"), 0, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			writeAssetTestFile(t, filepath.Join(dir, tc.name), tc.source)
			for _, q := range []string{"?style=thumb", "?style=thumb", "", "?style=thumb&download=TRUE"} {
				rec := httptest.NewRecorder()
				engine.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/assets/"+tc.name+q, nil))
				if rec.Code != http.StatusOK {
					t.Fatalf("%s status %d", q, rec.Code)
				}
				if q != "?style=thumb" || tc.name == "small.png" {
					if !bytes.Equal(rec.Body.Bytes(), tc.source) {
						t.Fatalf("original bytes changed for %q", q)
					}
				} else if tc.width == 0 {
					if rec.Header().Get("Content-Type") != "image/svg+xml" || !strings.Contains(rec.Header().Get("Cache-Control"), "no-store") || !strings.HasPrefix(rec.Body.String(), "<svg ") {
						t.Fatalf("expected uncached placeholder, got %v", rec.Header())
					}
				} else if cfg, _, err := image.DecodeConfig(rec.Body); err != nil || cfg.Width != tc.width || cfg.Height != tc.height {
					t.Fatalf("preview %+v: %v", cfg, err)
				}
			}
		})
	}
}

func TestAssetThumbnailAdmission(t *testing.T) {
	engine := assetTestEngine(t)
	path := filepath.Join(util.DataDir, "assets", "preview.png")
	source := thumbnailPNG(t, 1024, 768)
	writeAssetTestFile(t, path, source)
	request := func(ctx context.Context) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		engine.ServeHTTP(rec, httptest.NewRequestWithContext(ctx, http.MethodGet, "/assets/preview.png?style=thumb", nil))
		return rec
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	imagePreviewSlots <- struct{}{}
	rec := request(ctx)
	releaseImagePreviewSlot()
	if rec.Body.Len() != 0 {
		t.Fatal("cancelled preview fell through to the original")
	}
	first := request(context.Background())
	imagePreviewSlots <- struct{}{}
	cached := request(ctx)
	releaseImagePreviewSlot()
	if first.Body.Len() == 0 || bytes.Equal(first.Body.Bytes(), source) || !bytes.Equal(first.Body.Bytes(), cached.Body.Bytes()) {
		t.Fatal("cached thumbnail waited for the decoder")
	}
}
