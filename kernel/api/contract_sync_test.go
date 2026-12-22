// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	archivezip "archive/zip"
	"bytes"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/88250/gulu"
	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/dejavu"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func syncTestConfiguration(t *testing.T) {
	t.Helper()
	previous, previousReadonly, previousTemp := model.Conf, util.ReadOnly, util.TempDir
	model.Conf = model.NewAppConf()
	model.Conf.Sync.Store(conf.NewSync())
	model.Conf.Sync.Load().S3 = &conf.S3{}
	model.Conf.Sync.Load().WebDAV = &conf.WebDAV{}
	util.ReadOnly = true
	util.TempDir = t.TempDir()
	t.Cleanup(func() { model.Conf, util.ReadOnly, util.TempDir = previous, previousReadonly, previousTemp })
}

func TestAPIContractSyncRepositoryNotice(t *testing.T) {
	syncTestConfiguration(t)
	previousLangs := util.Langs
	t.Cleanup(func() { util.Langs = previousLangs })
	model.Conf.Lang = "en"
	model.Conf.Sync.Load().Provider = conf.ProviderSiYuan
	util.Langs = map[string]map[int]string{"en": {80: "Sync failed: %s", 490: "Missing sync index"}}
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest("POST", apicontract.PerformSync.Definition().Path, nil)
	c.Request.Header.Set(syncNoticeHeader, "2")
	message := syncFailureMessage(c, fmt.Errorf("private/path: %w", dejavu.ErrMissingSyncIndex))
	if message != "Sync failed: Missing sync index (Provider: SiYuan)" || recorder.Header().Get(repoNoticeHeader) != "80;490;all;SiYuan" {
		t.Fatalf("unexpected notice: %q, headers %v", message, recorder.Header())
	}
}

func TestAPIContractSyncScalarDecodeCompatibility(t *testing.T) {
	compareSyncDecode(t, apicontract.SetSyncEnable, "enabled", true, false, []string{`{}`, `null`, `[]`, `1`, `"text"`, ``, `{`, `{"enabled":null}`, `{"enabled":0}`, `{"enabled":true}`, `{"enabled":false}`, `{"enabled":true,"unused":1e1000}`, `{"enabled":true} {`}, func(r apicontract.SyncEnabledRequest) bool { return r.Enabled })
	compareSyncDecode(t, apicontract.SetSyncInterval, "interval", true, false, []string{`{}`, `{"interval":null}`, `{"interval":"1"}`, `{"interval":31.9}`, `{"interval":-1}`, `{"interval":1.0}`, `{"interval":1,"interval":32}`, `{"interval":1e1000}`}, func(r apicontract.SyncIntervalRequest) float64 { return r.Interval })
	compareSyncDecode(t, apicontract.SetCloudSyncDir, "name", true, true, []string{`{}`, `{"name":null}`, `{"name":1}`, `{"name":"  "}`, `{"name":"  cloud  "}`, `{"name":""}`}, func(r apicontract.SyncNameRequest) string { return r.Name })
}

func compareSyncDecode[Request, Data, Value any](t *testing.T, endpoint apicontract.Endpoint[Request, Data], key string, required, rejectEmpty bool, bodies []string, extract func(Request) Value) {
	t.Helper()
	for _, body := range bodies {
		recorder := httptest.NewRecorder()
		context, _ := gin.CreateTestContext(recorder)
		context.Request = httptest.NewRequest("POST", endpoint.Definition().Path, strings.NewReader(body))
		expected := gulu.Ret.NewResult()
		var value Value
		if args, ok := legacyJSONArg(context, expected); ok {
			legacyParseArgs(args, expected, legacyBind(key, &value, required, rejectEmpty))
		}
		request, err := endpoint.Decode(strings.NewReader(body))
		if expected.Code != 0 {
			if err == nil || err.Error() != expected.Msg {
				t.Fatalf("%s %s: error changed: %v != %s", endpoint.Definition().Path, body, err, expected.Msg)
			}
		} else if err != nil || !reflect.DeepEqual(extract(request), value) {
			t.Fatalf("%s %s: value changed: %+v != %+v (%v)", endpoint.Definition().Path, body, extract(request), value, err)
		}
	}
}

func TestAPIContractSyncProviderConfigCompatibility(t *testing.T) {
	for _, raw := range []string{`{}`, `{"ENDPOINT":" example ","timeout":1.0,"concurrentReqs":9007199254740993}`, `{"endpoint":false}`, `{"timeout":1.5}`, `{"pathStyle":null}`, `{"endpoint":"first","endpoint":"second"}`} {
		var object map[string]any
		if err := json.Unmarshal([]byte(raw), &object); err != nil {
			t.Fatal(err)
		}
		encoded, _ := gulu.JSON.MarshalJSON(object)
		expected := &conf.S3{}
		expectedErr := gulu.JSON.UnmarshalJSON(encoded, expected)
		request, err := apicontract.SetSyncProviderS3.Decode(strings.NewReader(`{"s3":` + raw + `}`))
		if err != nil {
			t.Fatal(err)
		}
		if expectedErr != nil {
			if request.ConfigError() == nil || request.ConfigError().Error() != expectedErr.Error() {
				t.Fatalf("config error changed: %v != %v", request.ConfigError(), expectedErr)
			}
		} else if request.ConfigError() != nil || !reflect.DeepEqual((*conf.S3)(&request.S3), expected) {
			t.Fatalf("config changed: %+v != %+v (%v)", request.S3, expected, request.ConfigError())
		}
	}
}

func TestAPIContractSyncHTTPResponses(t *testing.T) {
	syncTestConfiguration(t)
	model.Conf.Sync.Load().Mode = 3
	engine := gin.New()
	for path, handler := range map[string]gin.HandlerFunc{
		"getBootSync": getBootSync, "getSyncInfo": getSyncInfo, "getSyncLANStatus": getSyncLANStatus,
		"performSync": performSync, "setSyncMode": setSyncMode, "setSyncInterval": setSyncInterval,
		"setSyncAssetDownloadMode": setSyncAssetDownloadMode, "setSyncProviderS3": setSyncProviderS3,
		"setSyncProviderWebDAV": setSyncProviderWebDAV, "setSyncProviderLocal": setSyncProviderLocal,
		"setSyncProvider": setSyncProvider,
	} {
		engine.POST("/api/sync/"+path, handler)
	}
	for _, entry := range []struct {
		path, body string
		code       int
		timeout    int
	}{
		{"getBootSync", "ignored invalid body", 0, 0}, {"getSyncInfo", "ignored invalid body", 0, 0},
		{"getSyncLANStatus", "ignored invalid body", 0, 0},
		{"performSync", `{"mobileSwitch":true,"upload":"ignored"}`, 0, 0},
		{"performSync", `{}`, -1, 0}, {"performSync", `{"upload":null}`, -1, 0},
		{"setSyncMode", `{"mode":3.9}`, 0, 0}, {"setSyncInterval", `{"interval":31.9}`, 0, 0},
		{"setSyncAssetDownloadMode", `{"mode":0.9}`, -1, 0},
		{"setSyncProvider", `{"provider":0.9}`, 0, 0},
		{"setSyncProvider", `{"provider":0,"completeAssets":true}`, 0, 0},
		{"setSyncProvider", `{"provider":2,"completeAssets":"true"}`, -1, 0},
		{"setSyncProviderS3", `{"s3":null}`, -1, 0},
		{"setSyncProviderS3", `{"s3":{"timeout":1.5}}`, -1, 5000},
		{"setSyncProviderWebDAV", `{"webdav":{"username":false}}`, -1, 5000},
		{"setSyncProviderWebDAV", `{"webdav":{"endpoint":" "}}`, -1, 5000},
		{"setSyncProviderWebDAV", `{"webdav":{"endpoint":"ftp://example.com"}}`, -1, 5000},
		{"setSyncProviderLocal", `{"local":{"endpoint":" "}}`, -1, 5000},
		{"setSyncProviderLocal", `{"local":{"timeout":1.5}}`, -1, 5000},
		{"setSyncProviderS3", `{"s3":{"bucket":"","endpoint":" example "}}`, -1, 5000},
		{"setSyncProviderS3", `{"s3":{"bucket":"notes","endpoint":" example ","accessKey":"key","secretKey":"secret","region":"auto"}}`, 0, 0},
		{"setSyncProviderWebDAV", `{"webdav":{"endpoint":" example ","username":" user "}}`, 0, 0},
		{"setSyncProviderWebDAV", `{"webdav":{"endpoint":"https://example.com","username":"","password":""}}`, 0, 0},
	} {
		recorder := httptest.NewRecorder()
		path := "/api/sync/" + entry.path
		engine.ServeHTTP(recorder, httptest.NewRequest("POST", path, strings.NewReader(entry.body)))
		requireAPIContract(t, "POST", path, recorder)
		var response struct {
			Code int `json:"code"`
			Data struct {
				CloseTimeout int `json:"closeTimeout"`
			} `json:"data"`
		}
		if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil || response.Code != entry.code || response.Data.CloseTimeout != entry.timeout {
			t.Fatalf("response changed for %s: %s (%v)", path, recorder.Body.String(), err)
		}
	}
	if model.Conf.Sync.Load().Mode != 3 || model.Conf.Sync.Load().Interval != 31 {
		t.Fatalf("numeric truncation changed: %+v", model.Conf.Sync.Load())
	}
}

func TestAPIContractSyncBootRole(t *testing.T) {
	syncTestConfiguration(t)
	previous := model.BootSyncSucc.Load()
	model.BootSyncSucc.Store(1)
	t.Cleanup(func() { model.BootSyncSucc.Store(previous) })
	model.Conf.Sync.Load().Enabled = true
	for _, role := range []model.Role{model.RoleAdministrator, model.RoleReader} {
		engine := gin.New()
		engine.Use(func(c *gin.Context) { c.Set(model.RoleContextKey, role) })
		engine.POST("/api/sync/getBootSync", getBootSync)
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, httptest.NewRequest("POST", "/api/sync/getBootSync", strings.NewReader("malformed")))
		requireAPIContract(t, "POST", "/api/sync/getBootSync", recorder)
		var response struct {
			Code int `json:"code"`
		}
		if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil {
			t.Fatal(err)
		}
		expected := 0
		if role == model.RoleAdministrator {
			expected = 1
		}
		if response.Code != expected {
			t.Fatalf("boot status role changed: %s", recorder.Body.String())
		}
	}
}

func TestAPIContractSyncFailuresPreserveLastSuccess(t *testing.T) {
	syncTestConfiguration(t)
	langs, statusBar := util.Langs, util.StatusBarCfg.Load()
	t.Cleanup(func() {
		util.Langs = langs
		util.StatusBarCfg.Store(statusBar)
	})
	util.StatusBarCfg.Store(&util.StatusBar{})
	const missingKey = "Repository key is missing"
	util.Langs = map[string]map[int]string{"en": {26: missingKey, 80: "Sync failed: %s"}}
	model.Conf.SetUser(&conf.User{UserSiYuanOneTimePayStatus: 1})
	model.Conf.Repo.Store(conf.NewRepo())
	syncConf := model.Conf.Sync.Load()
	syncConf.Enabled, syncConf.Provider, syncConf.Synced = true, conf.ProviderS3, 42

	engine := gin.New()
	engine.POST("/api/sync/performSync", performSync)
	engine.POST("/api/sync/getSyncInfo", getSyncInfo)
	for _, entry := range []struct {
		name string
		mode int
		body string
	}{
		{"bidirectional", 1, `{}`},
		{"upload", 3, `{"upload":true}`},
		{"download", 3, `{"upload":false}`},
		{"source decision", 1, `{"upload":true,"source":"source","localID":"local","cloudID":"cloud"}`},
	} {
		t.Run(entry.name, func(t *testing.T) {
			model.Conf.Sync.Load().Mode = entry.mode
			recorder := httptest.NewRecorder()
			request := httptest.NewRequest("POST", "/api/sync/performSync", strings.NewReader(entry.body))
			request.Header.Set(syncNoticeHeader, "1")
			engine.ServeHTTP(recorder, request)
			requireAPIContract(t, "POST", "/api/sync/performSync", recorder)
			if notice := recorder.Header().Get(syncNoticeHeader); notice != "pushed" {
				t.Fatalf("missing kernel sync notice: %q", notice)
			}
			withoutOptIn := httptest.NewRecorder()
			engine.ServeHTTP(withoutOptIn, httptest.NewRequest("POST", "/api/sync/performSync", strings.NewReader(entry.body)))
			if notice := withoutOptIn.Header().Get(syncNoticeHeader); notice != "" {
				t.Fatalf("unexpected kernel sync notice without opt-in: %q", notice)
			}
			if withoutOptIn.Body.String() != recorder.Body.String() {
				t.Fatalf("opt-in changed the sync response: %s", withoutOptIn.Body.String())
			}
			withNoticeID := httptest.NewRecorder()
			request = httptest.NewRequest("POST", "/api/sync/performSync", strings.NewReader(entry.body))
			request.Header.Set(syncNoticeHeader, "2")
			engine.ServeHTTP(withNoticeID, request)
			requireAPIContract(t, "POST", "/api/sync/performSync", withNoticeID)
			notice := withNoticeID.Header().Get(syncNoticeHeader)
			if !strings.HasPrefix(notice, "sync-notice-") || !strings.HasSuffix(notice, ";-1;0") ||
				len(notice) != len("sync-notice-")+16+len(";-1;0") || withNoticeID.Body.String() != recorder.Body.String() {
				t.Fatalf("unexpected sync notice response: %q %s", notice, withNoticeID.Body.String())
			}
			var response struct {
				Code int
				Msg  string
				Data json.RawMessage
			}
			if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil || response.Code != -1 ||
				response.Msg != missingKey || string(response.Data) != "null" {
				t.Fatalf("unexpected sync failure response: %s (%v)", recorder.Body.String(), err)
			}

			recorder = httptest.NewRecorder()
			engine.ServeHTTP(recorder, httptest.NewRequest("POST", "/api/sync/getSyncInfo", nil))
			requireAPIContract(t, "POST", "/api/sync/getSyncInfo", recorder)
			var info struct{ Data apicontract.SyncInfoData }
			if err := json.Unmarshal(recorder.Body.Bytes(), &info); err != nil || info.Data.Synced != 42 ||
				!strings.Contains(info.Data.Stat, missingKey) {
				t.Fatalf("unexpected sync status: %s (%v)", recorder.Body.String(), err)
			}
		})
	}
}

func TestAPIContractSyncCloudPending(t *testing.T) {
	syncTestConfiguration(t)
	const pending = "Waiting for the cloud"
	langs := util.Langs
	t.Cleanup(func() { util.Langs = langs })
	util.Langs = map[string]map[int]string{"en": {482: pending}}
	engine := gin.New()
	engine.POST("/api/sync/performSync", contractHandler(apicontract.PerformSync,
		func(c *gin.Context, request apicontract.PerformSyncRequest) apicontract.Response[apicontract.Null] {
			return performSyncFailure(c, dejavu.ErrSiYuanSyncPublishPending)
		}))
	for _, version := range []string{"", "1", "2"} {
		req := httptest.NewRequest("POST", "/api/sync/performSync", strings.NewReader(`{}`))
		req.Header.Set(syncNoticeHeader, version)
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, req)
		requireAPIContract(t, "POST", "/api/sync/performSync", recorder)
		wantHeader := ""
		if version == "2" {
			wantHeader = "pending"
		}
		if got := recorder.Header().Get(syncNoticeHeader); got != wantHeader {
			t.Fatalf("notice header for %q = %q, want %q", version, got, wantHeader)
		}
		var result struct {
			Code int
			Msg  string
		}
		if err := json.Unmarshal(recorder.Body.Bytes(), &result); err != nil || result.Code != -1 || result.Msg != pending {
			t.Fatalf("unexpected pending response: %s (%v)", recorder.Body.String(), err)
		}
	}
}

func TestAPIContractSyncAdmissionNotice(t *testing.T) {
	syncTestConfiguration(t)
	langs := util.Langs
	t.Cleanup(func() { util.Langs = langs })
	const disabled = "Sync is disabled"
	util.Langs = map[string]map[int]string{"en": {124: disabled}}
	model.Conf.Sync.Load().Enabled = false
	engine := gin.New()
	engine.POST("/api/sync/performSync", performSync)
	request := httptest.NewRequest("POST", "/api/sync/performSync", strings.NewReader(`{}`))
	request.Header.Set(syncNoticeHeader, "2")
	recorder := httptest.NewRecorder()
	engine.ServeHTTP(recorder, request)
	requireAPIContract(t, "POST", "/api/sync/performSync", recorder)
	notice := recorder.Header().Get(syncNoticeHeader)
	if !strings.HasPrefix(notice, "sync-notice-") || !strings.HasSuffix(notice, ";0;5000") {
		t.Fatalf("unexpected admission notice: %q", notice)
	}
	var response struct {
		Code int
		Msg  string
	}
	if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil || response.Code != -1 || response.Msg != disabled {
		t.Fatalf("unexpected admission failure: %s (%v)", recorder.Body.String(), err)
	}
}

func TestAPIContractSyncPermissionBeforeBody(t *testing.T) {
	syncTestConfiguration(t)
	for path, handler := range map[string]gin.HandlerFunc{
		"/api/sync/setSyncProviderS3":       setSyncProviderS3,
		"/api/sync/clearSyncProviderConfig": clearSyncProviderConfig,
		"/api/sync/setSyncProvider":         setSyncProvider,
		"/api/sync/getSyncSourceState":      getSyncSourceState,
		"/api/sync/performSync":             performSync,
	} {
		for _, role := range []model.Role{model.RoleAdministrator, model.RoleReader} {
			engine := gin.New()
			engine.Use(func(c *gin.Context) { c.Set(model.RoleContextKey, role) })
			engine.POST(path, model.CheckAuth, model.CheckAdminRole, model.CheckReadonly, handler)
			recorder := httptest.NewRecorder()
			engine.ServeHTTP(recorder, httptest.NewRequest("POST", path, strings.NewReader("malformed body")))
			if role == model.RoleReader {
				if recorder.Code != 403 || recorder.Body.Len() != 0 {
					t.Fatalf("administrator gate changed: %d %s", recorder.Code, recorder.Body.String())
				}
				continue
			}
			requireAPIContract(t, "POST", path, recorder)
			var response struct {
				Code int    `json:"code"`
				Msg  string `json:"msg"`
				Data struct {
					CloseTimeout int `json:"closeTimeout"`
				} `json:"data"`
			}
			if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil || response.Code != -1 || response.Msg != model.Conf.Language(34) || response.Data.CloseTimeout != 5000 {
				t.Fatalf("readonly gate changed: %s (%v)", recorder.Body.String(), err)
			}
		}
	}
}

func TestAPIContractSyncProviderMultipart(t *testing.T) {
	syncTestConfiguration(t)
	for _, entry := range []struct {
		name    string
		handler gin.HandlerFunc
	}{{"importSyncProviderS3", importSyncProviderS3}, {"importSyncProviderWebDAV", importSyncProviderWebDAV}} {
		engine := gin.New()
		path := "/api/sync/" + entry.name
		engine.POST(path, entry.handler)
		for _, count := range []int{0, 1, 2} {
			var body bytes.Buffer
			writer := multipart.NewWriter(&body)
			for range count {
				part, err := writer.CreateFormFile("file", "config.txt")
				if err != nil {
					t.Fatal(err)
				}
				_, _ = part.Write([]byte("content"))
			}
			if err := writer.Close(); err != nil {
				t.Fatal(err)
			}
			request := httptest.NewRequest("POST", path, &body)
			request.Header.Set("Content-Type", writer.FormDataContentType())
			recorder := httptest.NewRecorder()
			engine.ServeHTTP(recorder, request)
			requireAPIContract(t, "POST", path, recorder)
			var response struct {
				Code int    `json:"code"`
				Msg  string `json:"msg"`
			}
			if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil || response.Code != -1 {
				t.Fatalf("invalid multipart accepted: %s %v", recorder.Body.String(), err)
			}
			if count != 1 && response.Msg != "invalid upload file" {
				t.Fatalf("upload cardinality changed: %s", recorder.Body.String())
			}
			if count == 1 && !strings.HasPrefix(response.Msg, "invalid ") {
				t.Fatalf("package extension error changed: %s", recorder.Body.String())
			}
		}
	}
}

func TestAPIContractSyncProviderExportContents(t *testing.T) {
	syncTestConfiguration(t)
	model.Conf.Sync.Load().S3 = &conf.S3{Endpoint: " endpoint ", AccessKey: "key", SecretKey: " secret ", Bucket: "bucket", Region: "auto", Timeout: 35}
	model.Conf.Sync.Load().WebDAV = &conf.WebDAV{Endpoint: " endpoint ", Password: " password ", Timeout: 36}
	for _, entry := range []struct {
		name     string
		handler  gin.HandlerFunc
		expected func() []byte
	}{
		{"exportSyncProviderS3", exportSyncProviderS3, func() []byte { return syncMarshal(t, model.Conf.Sync.Load().S3) }},
		{"exportSyncProviderWebDAV", exportSyncProviderWebDAV, func() []byte { return syncMarshal(t, model.Conf.Sync.Load().WebDAV) }},
	} {
		expected := entry.expected()
		engine := gin.New()
		path := "/api/sync/" + entry.name
		engine.POST(path, entry.handler)
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, httptest.NewRequest("POST", path, strings.NewReader("ignored")))
		requireAPIContract(t, "POST", path, recorder)
		var response struct {
			Code int                                `json:"code"`
			Data apicontract.SyncProviderExportData `json:"data"`
		}
		if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil || response.Code != 0 {
			t.Fatalf("export failed: %s %v", recorder.Body.String(), err)
		}
		archive, err := archivezip.OpenReader(filepath.Join(util.TempDir, filepath.FromSlash(strings.TrimPrefix(response.Data.Zip, "/"))))
		if err != nil {
			t.Fatal(err)
		}
		if len(archive.File) != 1 || archive.File[0].Name != response.Data.Name {
			archive.Close()
			t.Fatal("export archive layout changed")
		}
		reader, err := archive.File[0].Open()
		if err != nil {
			archive.Close()
			t.Fatal(err)
		}
		encrypted, err := io.ReadAll(reader)
		reader.Close()
		archive.Close()
		if err != nil {
			t.Fatal(err)
		}
		plain, err := hex.DecodeString(string(util.AESDecrypt(string(encrypted))))
		if err != nil || !bytes.Equal(plain, expected) {
			t.Fatalf("export encryption or JSON changed: %s != %s (%v)", plain, expected, err)
		}
		archiveData, err := os.ReadFile(filepath.Join(util.TempDir, filepath.FromSlash(strings.TrimPrefix(response.Data.Zip, "/"))))
		if err != nil {
			t.Fatal(err)
		}
		importPath := strings.Replace(path, "exportSyncProvider", "importSyncProvider", 1)
		importHandler := importSyncProviderS3
		if entry.name == "exportSyncProviderWebDAV" {
			importHandler = importSyncProviderWebDAV
		}
		engine.POST(importPath, importHandler)
		for _, file := range []struct {
			name    string
			content []byte
		}{{response.Data.Name, encrypted}, {response.Data.Name + ".zip", archiveData}} {
			var body bytes.Buffer
			writer := multipart.NewWriter(&body)
			part, err := writer.CreateFormFile("file", file.name)
			if err != nil {
				t.Fatal(err)
			}
			if _, err = part.Write(file.content); err != nil {
				t.Fatal(err)
			}
			if err = writer.Close(); err != nil {
				t.Fatal(err)
			}
			request := httptest.NewRequest("POST", importPath, &body)
			request.Header.Set("Content-Type", writer.FormDataContentType())
			importRecorder := httptest.NewRecorder()
			engine.ServeHTTP(importRecorder, request)
			requireAPIContract(t, "POST", importPath, importRecorder)
			var imported struct {
				Code int `json:"code"`
			}
			if err = json.Unmarshal(importRecorder.Body.Bytes(), &imported); err != nil || imported.Code != 0 {
				t.Fatalf("provider package import changed: %s (%v)", importRecorder.Body.String(), err)
			}
		}
	}
}

func TestAPIContractSyncWebDAVImportAddressValidation(t *testing.T) {
	syncTestConfiguration(t)
	previous := &conf.WebDAV{Endpoint: "https://dav.example", Username: "user", Password: "secret"}
	model.Conf.Sync.Load().WebDAV = previous
	model.Conf.Sync.Load().Enabled = true
	engine := gin.New()
	const path = "/api/sync/importSyncProviderWebDAV"
	engine.POST(path, importSyncProviderWebDAV)
	for _, endpoint := range []string{"", " \t ", "ftp://dav.example", "https://"} {
		var body bytes.Buffer
		writer := multipart.NewWriter(&body)
		part, err := writer.CreateFormFile("file", "siyuan-webdav.json")
		if err != nil {
			t.Fatal(err)
		}
		if _, err = io.WriteString(part, util.AESEncrypt(string(syncMarshal(t, &conf.WebDAV{Endpoint: endpoint})))); err != nil {
			t.Fatal(err)
		}
		if err = writer.Close(); err != nil {
			t.Fatal(err)
		}
		request := httptest.NewRequest("POST", path, &body)
		request.Header.Set("Content-Type", writer.FormDataContentType())
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, request)
		requireAPIContract(t, "POST", path, recorder)
		var response struct {
			Code int `json:"code"`
		}
		if err = json.Unmarshal(recorder.Body.Bytes(), &response); err != nil || response.Code != -1 {
			t.Fatalf("invalid imported address %q was accepted: %s (%v)", endpoint, recorder.Body.String(), err)
		}
		if model.Conf.Sync.Load().WebDAV != previous || !model.Conf.Sync.Load().Enabled {
			t.Fatal("rejected import replaced the existing configuration")
		}
	}
}

func syncMarshal[T any](t *testing.T, value T) []byte {
	t.Helper()
	data, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	return data
}
