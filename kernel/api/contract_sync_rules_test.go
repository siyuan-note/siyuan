// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
	"golang.org/x/net/webdav"
)

func TestAPIContractSyncProviderConfigRules(t *testing.T) {
	syncTestConfiguration(t)
	before := syncMarshal(t, model.Conf.Sync.Load())
	engine := gin.New()
	const path = "/api/sync/getSyncProviderConfigRules"
	engine.POST(path, getSyncProviderConfigRules)
	for _, tc := range []struct {
		body           string
		provider, code int
		warning        bool
	}{
		{`{"provider":2,"endpoint":"https://notes.example.com","bucket":"notes"}`, conf.ProviderS3, 0, true},
		{`{"provider":2,"endpoint":"https://s3.example.com/notes/","bucket":"notes"}`, conf.ProviderS3, 0, true},
		{`{"provider":2,"endpoint":"https://s3.example.com/proxy/","bucket":"notes"}`, conf.ProviderS3, 0, true},
		{`{"provider":2,"endpoint":"https://s3.example.com/","bucket":"notes/sub"}`, conf.ProviderS3, 0, true},
		{`{"provider":2,"endpoint":"https://s3.example.com/","bucket":"notes"}`, conf.ProviderS3, 0, false},
		{`{"provider":2}`, conf.ProviderS3, 0, false},
		{`{"provider":3,"endpoint":"https://notes.example.com","bucket":"notes"}`, conf.ProviderWebDAV, 0, false},
		{`{"provider":4}`, conf.ProviderLocal, 0, false},
		{`{"provider":0}`, 0, -1, false},
		{`{"provider":99}`, 99, -1, false},
		{`{"provider":"2"}`, 0, -1, false},
	} {
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, httptest.NewRequest("POST", path, strings.NewReader(tc.body)))
		requireAPIContract(t, "POST", path, recorder)
		var response struct {
			Code int                                     `json:"code"`
			Data apicontract.SyncProviderConfigRulesData `json:"data"`
		}
		if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil || response.Code != tc.code {
			t.Fatalf("unexpected response: %s (%v)", recorder.Body.String(), err)
		}
		if tc.code == 0 && (!reflect.DeepEqual(response.Data.RequiredFields, conf.SyncProviderRequiredFields(tc.provider)) || response.Data.EndpointBucketWarning != tc.warning) {
			t.Fatalf("rules differ from kernel validation: %s", recorder.Body.String())
		}
	}
	if string(before) != string(syncMarshal(t, model.Conf.Sync.Load())) {
		t.Fatal("rule requests changed the saved configuration")
	}
}

func TestAPIContractSyncProviderWebDAVAndLocalProbe(t *testing.T) {
	syncTestConfiguration(t)
	previousLangs := util.Langs
	util.Langs = map[string]map[int]string{"en": {142: "Input cannot be empty", 77: "Invalid directory [%s]", 249: "Invalid address"}}
	t.Cleanup(func() { util.Langs = previousLangs })
	before := syncMarshal(t, model.Conf.Sync.Load())
	engine := gin.New()
	engine.POST("/api/sync/testSyncProviderWebDAV", testSyncProviderWebDAV)
	engine.POST("/api/sync/testSyncProviderLocal", testSyncProviderLocal)
	root := t.TempDir()
	localBody, err := json.Marshal(map[string]interface{}{"local": map[string]string{"endpoint": root}})
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		path, body, kind string
		code             int
	}{
		{"testSyncProviderWebDAV", `{"webdav":{}}`, model.SyncProbeConfig, 0},
		{"testSyncProviderWebDAV", `{"webdav":{"endpoint":"ftp://invalid"}}`, model.SyncProbeConfig, 0},
		{"testSyncProviderWebDAV", `{"webdav":{"timeout":"bad"}}`, "", -1},
		{"testSyncProviderLocal", `{"local":{}}`, model.SyncProbeConfig, 0},
		{"testSyncProviderLocal", `{"local":{"endpoint":false}}`, "", -1},
		{"testSyncProviderLocal", string(localBody), model.SyncProbeOK, 0},
	} {
		path := "/api/sync/" + tc.path
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, httptest.NewRequest("POST", path, strings.NewReader(tc.body)))
		requireAPIContract(t, "POST", path, recorder)
		var response struct {
			Code int
			Data apicontract.TestSyncProviderS3Data
		}
		if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil || response.Code != tc.code || (tc.code == 0 && response.Data.Kind != tc.kind) {
			t.Fatalf("unexpected response: %s (%v)", recorder.Body.String(), err)
		}
	}
	if string(before) != string(syncMarshal(t, model.Conf.Sync.Load())) {
		t.Fatal("probe changed saved configuration")
	}
	entries, err := os.ReadDir(filepath.Clean(root))
	if err != nil || len(entries) != 0 {
		t.Fatalf("probe not cleaned: %v %v", entries, err)
	}
}

func TestAPIContractListSyncProviderWebDAVDirs(t *testing.T) {
	syncTestConfiguration(t)
	previousLangs := util.Langs
	util.Langs = map[string]map[int]string{"en": {142: "Input cannot be empty", 426: "Authentication failed"}}
	t.Cleanup(func() { util.Langs = previousLangs })
	before := syncMarshal(t, model.Conf.Sync.Load())
	root := t.TempDir()
	for _, name := range []string{"z-notes", "data-notes", ".hidden"} {
		if err := os.Mkdir(filepath.Join(root, name), 0700); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(root, "plain-file"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	dav := &webdav.Handler{Prefix: "/dav", FileSystem: webdav.Dir(root), LockSystem: webdav.NewMemLS()}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "PROPFIND" || r.URL.Path != "/dav/" {
			t.Errorf("unexpected WebDAV operation: %s %s", r.Method, r.URL.Path)
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		if user, password, ok := r.BasicAuth(); !ok || user != "draft-user" || password != "draft-password" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		dav.ServeHTTP(w, r)
	}))
	defer server.Close()
	engine := gin.New()
	const path = "/api/sync/listSyncProviderWebDAVDirs"
	engine.POST(path, listSyncProviderWebDAVDirs)
	for _, tc := range []struct {
		webdav apicontract.SyncWebDAV
		code   int
		want   []string
	}{
		{apicontract.SyncWebDAV{}, -1, nil},
		{apicontract.SyncWebDAV{Endpoint: server.URL + "/dav/"}, -1, nil},
		{apicontract.SyncWebDAV{Endpoint: server.URL + "/dav/", Username: "draft-user", Password: "draft-password"}, 0, []string{"data-notes", "z-notes"}},
	} {
		body := syncMarshal(t, apicontract.ListSyncProviderWebDAVDirsRequest{WebDAV: tc.webdav})
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, httptest.NewRequest("POST", path, strings.NewReader(string(body))))
		requireAPIContract(t, "POST", path, recorder)
		var result struct {
			Code int                                        `json:"code"`
			Data apicontract.ListSyncProviderWebDAVDirsData `json:"data"`
		}
		if err := json.Unmarshal(recorder.Body.Bytes(), &result); err != nil || result.Code != tc.code || !reflect.DeepEqual(result.Data.Dirs, tc.want) {
			t.Fatalf("unexpected response: %s (%v)", recorder.Body, err)
		}
	}
	if string(before) != string(syncMarshal(t, model.Conf.Sync.Load())) {
		t.Fatal("listing changed saved configuration")
	}
}

func TestAPIContractSyncProviderS3Probe(t *testing.T) {
	syncTestConfiguration(t)
	previousLangs := util.Langs
	util.Langs = map[string]map[int]string{"en": {142: "Input cannot be empty", 249: "Invalid URL"}}
	t.Cleanup(func() { util.Langs = previousLangs })
	before := syncMarshal(t, model.Conf.Sync.Load())
	engine := gin.New()
	const path = "/api/sync/testSyncProviderS3"
	engine.POST(path, testSyncProviderS3)
	for _, body := range []string{
		`{"s3":{}}`,
		`{"s3":{"endpoint":"ftp://invalid","accessKey":"key","secretKey":"secret","bucket":"notes","region":"auto"}}`,
	} {
		recorder := httptest.NewRecorder()
		engine.ServeHTTP(recorder, httptest.NewRequest("POST", path, strings.NewReader(body)))
		requireAPIContract(t, "POST", path, recorder)
		var response struct {
			Code int                                `json:"code"`
			Data apicontract.TestSyncProviderS3Data `json:"data"`
		}
		if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil || response.Code != 0 ||
			response.Data.Kind != model.SyncProbeConfig || response.Data.Msg == "" {
			t.Fatalf("invalid draft must return a diagnostic config result: %s (%v)", recorder.Body.String(), err)
		}
	}
	if string(before) != string(syncMarshal(t, model.Conf.Sync.Load())) {
		t.Fatal("probe requests changed the saved configuration")
	}
}
