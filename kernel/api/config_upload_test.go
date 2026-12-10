// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	archivezip "archive/zip"
	"bytes"
	"io"
	"mime/multipart"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestAPIContractConfigUploadLimits(t *testing.T) {
	for _, tc := range []struct {
		input string
		ok    bool
	}{{"abcd", true}, {"abcde", false}} {
		data, err := readConfigData(strings.NewReader(tc.input), 4)
		if (err == nil) != tc.ok || (tc.ok && string(data) != tc.input) {
			t.Fatalf("read %q: %q, %v", tc.input, data, err)
		}
	}
	for _, handler := range []gin.HandlerFunc{importSyncProviderS3, importSyncProviderWebDAV, importNotebookCryptoBackup, importConf} {
		engine := gin.New()
		engine.POST("/", handler)
		r := httptest.NewRequest("POST", "/", nil)
		r.ContentLength = maxConfigUploadBytes + (1 << 20) + 1
		rec := httptest.NewRecorder()
		engine.ServeHTTP(rec, r)
		if !strings.Contains(rec.Body.String(), "request body is too large") {
			t.Fatal(rec.Body.String())
		}
	}
}

func TestAPIContractConfigPackageFormats(t *testing.T) {
	const content = "example settings"
	var archive bytes.Buffer
	zw := archivezip.NewWriter(&archive)
	member, err := zw.Create("settings.json")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = io.WriteString(member, content); err != nil {
		t.Fatal(err)
	}
	if err = zw.Close(); err != nil {
		t.Fatal(err)
	}
	for name, b := range map[string][]byte{"settings.json": []byte(content), "settings.zip": archive.Bytes()} {
		var body bytes.Buffer
		mw := multipart.NewWriter(&body)
		part, err := mw.CreateFormFile("file", name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = part.Write(b); err != nil {
			t.Fatal(err)
		}
		if err = mw.Close(); err != nil {
			t.Fatal(err)
		}
		r := httptest.NewRequest("POST", "/", &body)
		r.Header.Set("Content-Type", mw.FormDataContentType())
		if err = r.ParseMultipartForm(1024); err != nil {
			t.Fatal(err)
		}
		defer r.MultipartForm.RemoveAll()
		got, err := readConfigPackage(r.MultipartForm.File["file"][0])
		if err != nil || string(got) != content {
			t.Fatalf("%s: %q, %v", name, got, err)
		}
	}
}
