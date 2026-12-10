// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"github.com/siyuan-note/httpclient"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func setupCloudAssetUploadTest(t *testing.T) *conf.User {
	t.Helper()
	user := setupCloudAccountAuthTest(t)
	user.UserSiYuanProExpireTime = -1
	Conf.SetUser(user)
	originalLangs := util.Langs
	originalWorkspace := util.WorkspaceDir
	t.Cleanup(func() { util.Langs, util.WorkspaceDir = originalLangs, originalWorkspace })
	Conf.Lang = "en"
	util.Langs = map[string]map[int]string{"en": {31: "Sign in required", 94: "Upload failed: %s"}}
	util.WorkspaceDir = filepath.Dir(util.DataDir)
	if err := os.MkdirAll(filepath.Join(util.DataDir, "assets"), 0755); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"first.txt", "second.txt", "third.txt"} {
		if err := os.WriteFile(filepath.Join(util.DataDir, "assets", name), []byte(name), 0600); err != nil {
			t.Fatal(err)
		}
	}
	return user
}

func mockCloudAssetFileResponse(t *testing.T, respond cloudAuthTestTransport) {
	t.Helper()
	client := httpclient.NewCloudFileRequest2m().GetClient().GetClient()
	previous := client.Transport
	client.Transport = cloudAuthTestTransport(func(request *http.Request) (*http.Response, error) {
		defer request.Body.Close()
		return respond(request)
	})
	t.Cleanup(func() { client.Transport = previous })
}

func TestCloudAssetUploadRefreshesExpiredToken(t *testing.T) {
	user := setupCloudAssetUploadTest(t)
	tokenRequests := 0
	mockCloudAuthResponse(t, func(request *http.Request) (*http.Response, error) {
		cookie, err := request.Cookie("symphony")
		if err != nil || cookie.Value != user.UserToken || request.URL.Path != "/apis/siyuan/upload/token" {
			t.Error("token request did not use the account credentials")
		}
		tokenRequests++
		return cloudAuthResponse(request, http.StatusOK,
			fmt.Sprintf(`{"code":0,"data":{"uploadToken":"upload-%d"}}`, tokenRequests)), nil
	})

	var uploads []string
	mockCloudAssetFileResponse(t, func(request *http.Request) (*http.Response, error) {
		cookie, err := request.Cookie("symphony")
		if err != nil {
			return nil, err
		}
		if request.URL.Path != "/apis/siyuan/upload" || request.Header.Get("meta-type") != "5" ||
			request.Header.Get("biz-type") != bizTypeUploadAssets {
			t.Error("unexpected asset upload request")
		}
		reader, err := request.MultipartReader()
		if err != nil {
			return nil, err
		}
		part, err := reader.NextPart()
		if err != nil {
			return nil, err
		}
		defer part.Close()
		data, err := io.ReadAll(part)
		if err != nil {
			return nil, err
		}
		if part.FormName() != "file[]" || string(data) != part.FileName() {
			t.Error("unexpected asset upload data")
		}
		uploads = append(uploads, cookie.Value+"/"+part.FileName())
		if cookie.Value == "upload-1" && part.FileName() == "second.txt" {
			return cloudAuthResponse(request, http.StatusUnauthorized, ""), nil
		}
		return cloudAuthResponse(request, http.StatusOK, `{"code":0}`), nil
	})

	paths := []string{"assets/first.txt", "assets/second.txt", "assets/third.txt"}
	if count, err := UploadAssets2CloudByAssetsPathsWithApp(paths, true, ""); count != 3 || err != nil {
		t.Fatalf("batch with expired token returned %d, %v", count, err)
	}
	if count, err := UploadAssets2CloudByAssetsPathsWithApp(paths[:1], true, ""); count != 1 || err != nil {
		t.Fatalf("next batch returned %d, %v", count, err)
	}
	wantUploads := []string{"upload-1/first.txt", "upload-1/second.txt", "upload-2/second.txt", "upload-2/third.txt", "upload-3/first.txt"}
	if tokenRequests != 3 || !slices.Equal(uploads, wantUploads) || Conf.GetUser() != user {
		t.Fatalf("token requests = %d, uploads = %v, account changed = %t", tokenRequests, uploads, Conf.GetUser() != user)
	}
}

func TestCloudAssetUploadRefreshFailure(t *testing.T) {
	for _, tc := range []struct {
		name        string
		tokenStatus int
		fileStatus  int
		tokenCalls  int
		fileCalls   int
		wantError   string
	}{
		{"reject renewed upload token", http.StatusOK, http.StatusUnauthorized, 2, 2, "Upload failed: HTTP 401"},
		{"reject account when refreshing", http.StatusUnauthorized, http.StatusUnauthorized, 2, 1, "Sign in required"},
		{"rate limit", http.StatusOK, http.StatusOK, 1, 1, "Upload failed: Too many asset uploads"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			user := setupCloudAssetUploadTest(t)
			tokenCalls, fileCalls := 0, 0
			mockCloudAuthResponse(t, func(request *http.Request) (*http.Response, error) {
				tokenCalls++
				if tokenCalls > 1 && tc.tokenStatus != http.StatusOK {
					return cloudAuthResponse(request, tc.tokenStatus, ""), nil
				}
				return cloudAuthResponse(request, http.StatusOK, `{"code":0,"data":{"uploadToken":"upload-token"}}`), nil
			})
			mockCloudAssetFileResponse(t, func(request *http.Request) (*http.Response, error) {
				fileCalls++
				return cloudAuthResponse(request, tc.fileStatus, `{"code":429,"msg":"Too many asset uploads"}`), nil
			})

			count, err := UploadAssets2CloudByAssetsPathsWithApp([]string{"assets/first.txt", "assets/second.txt"}, true, "")
			if count != 0 || err == nil || err.Error() != tc.wantError {
				t.Fatalf("batch returned %d, %v; want %q", count, err, tc.wantError)
			}
			if tokenCalls != tc.tokenCalls || fileCalls != tc.fileCalls {
				t.Fatalf("token calls = %d, asset calls = %d", tokenCalls, fileCalls)
			}
			if tc.tokenStatus == http.StatusUnauthorized {
				assertCloudAccountLoggedOut(t)
			} else if Conf.GetUser() != user {
				t.Fatal("upload failure changed the account session")
			}
		})
	}
}
