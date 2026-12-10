// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package util

import (
	"archive/zip"
	"bytes"
	"context"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

const testSkillUpstreamCommit = "abcdef0123456789abcdef0123456789abcdef01"
const testSkillInstalledCommit = "0123456789abcdef0123456789abcdef01234567"

func mockGitHubSkillClient(t *testing.T, handler webFetchRoundTripper) {
	t.Helper()
	previous := ssrfSafeClient
	ssrfSafeClient = &http.Client{Transport: handler}
	t.Cleanup(func() { ssrfSafeClient = previous })
}

func TestInstallGitHubSkillRecordsDownloadedCommit(t *testing.T) {
	mockSkillPublicDNS(t)
	const manifest = "---\nname: demo\n---\ncontent"
	var archive bytes.Buffer
	zipWriter := zip.NewWriter(&archive)
	file, err := zipWriter.Create("repo-rev/skills/demo/SKILL.md")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = io.WriteString(file, manifest); err != nil {
		t.Fatal(err)
	}
	if err = zipWriter.Close(); err != nil {
		t.Fatal(err)
	}

	api := "api.github.com/repos/foo/bar/commits/"
	zipURL := "codeload.github.com/foo/bar/zip/"
	raw := "raw.githubusercontent.com/foo/bar/"
	type request struct {
		target string
		status int
	}
	for _, tc := range []struct {
		name, source, ref, trackRef, subdir, originalURL string
		pinned                                           bool
		requests                                         []request
	}{
		{
			name: "branch", source: "foo/bar", ref: "main", trackRef: "heads/main",
			originalURL: "https://" + zipURL + "refs/heads/main", pinned: true,
			requests: []request{{api + "heads%2Fmain", 200}, {zipURL + testSkillUpstreamCommit, 200}},
		},
		{
			name: "master fallback", source: "foo/bar", ref: "master", trackRef: "heads/master",
			originalURL: "https://" + zipURL + "refs/heads/master", pinned: true,
			requests: []request{{api + "heads%2Fmain", 404}, {zipURL + "refs/heads/main", 404},
				{api + "heads%2Fmaster", 200}, {zipURL + testSkillUpstreamCommit, 200}},
		},
		{
			name: "API unavailable", source: "foo/bar", ref: "main",
			originalURL: "https://" + zipURL + "refs/heads/main",
			requests:    []request{{api + "heads%2Fmain", 403}, {zipURL + "refs/heads/main", 200}},
		},
		{
			name: "pinned download unavailable", source: "foo/bar", ref: "main",
			originalURL: "https://" + zipURL + "refs/heads/main",
			requests:    []request{{api + "heads%2Fmain", 200}, {zipURL + testSkillUpstreamCommit, 404}, {zipURL + "refs/heads/main", 200}},
		},
		{
			name: "tree with slash ref", source: "https://github.com/foo/bar/tree/feat/x/skills", ref: "feat/x", trackRef: "feat/x",
			subdir: "skills", originalURL: "https://" + zipURL + "feat%2Fx", pinned: true,
			requests: []request{{api + "feat%2Fx%2Fskills", 404}, {zipURL + "feat%2Fx%2Fskills", 404},
				{api + "feat%2Fx", 200}, {zipURL + testSkillUpstreamCommit, 200}},
		},
		{
			name: "immutable commit", source: "https://github.com/foo/bar/commit/" + testSkillUpstreamCommit,
			ref: testSkillUpstreamCommit, originalURL: "https://" + zipURL + testSkillUpstreamCommit,
			pinned: true, requests: []request{{zipURL + testSkillUpstreamCommit, 200}},
		},
		{
			name: "blob with slash ref", source: "https://github.com/foo/bar/blob/feat/x/docs/SKILL.md", ref: "feat/x",
			trackRef: "feat/x", subdir: "docs", originalURL: "https://" + raw + "feat/x/docs/SKILL.md", pinned: true,
			requests: []request{{api + "feat%2Fx%2Fdocs", 404}, {api + "feat%2Fx", 200}, {raw + testSkillUpstreamCommit + "/docs/SKILL.md", 200}},
		},
		{
			name: "raw branch", source: "https://" + raw + "main/docs/SKILL.md?token=fixture", ref: "main", trackRef: "main",
			subdir: "docs", originalURL: "https://" + raw + "main/docs/SKILL.md", pinned: true,
			requests: []request{{api + "main%2Fdocs", 404}, {api + "main", 200},
				{raw + testSkillUpstreamCommit + "/docs/SKILL.md?token=fixture", 200}},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			workspace, _ := setSkillTestRoots(t)
			previousTemp := TempDir
			TempDir = t.TempDir()
			t.Cleanup(func() { TempDir = previousTemp })
			var called int
			mockGitHubSkillClient(t, func(req *http.Request) (*http.Response, error) {
				target := req.URL.Host + req.URL.RequestURI()
				if called >= len(tc.requests) || tc.requests[called].target != target {
					t.Fatalf("request %d: %s, expected %v", called, target, tc.requests)
				}
				step := tc.requests[called]
				called++
				body, contentType := "", ""
				if step.status == http.StatusOK {
					switch req.URL.Host {
					case "api.github.com":
						if req.Header.Get("Accept") != "application/vnd.github.sha" || req.Header.Get("Authorization") != "" {
							t.Fatal("unexpected GitHub API headers")
						}
						body = testSkillUpstreamCommit
					case "codeload.github.com":
						body, contentType = archive.String(), "application/zip"
					case "raw.githubusercontent.com":
						body, contentType = manifest, "text/plain"
					}
				}
				return &http.Response{StatusCode: step.status, Header: http.Header{"Content-Type": {contentType}},
					Body: io.NopCloser(strings.NewReader(body)), Request: req}, nil
			})
			installed, err := InstallSkill(tc.source)
			if err != nil || !slices.Equal(installed.Names, []string{"demo"}) || called != len(tc.requests) {
				t.Fatalf("install = %+v, %v, requests = %d", installed, err, called)
			}
			records, err := readSkillInstallations()
			if err != nil {
				t.Fatal(err)
			}
			record := records.Skills["demo"]
			wantCommit, scope := "", "directory"
			if tc.pinned {
				wantCommit = testSkillUpstreamCommit
			}
			if strings.HasPrefix(tc.originalURL, "https://"+raw) {
				scope = "manifest-only"
			}
			if records.Version != 1 || record.Ref != tc.ref || record.Repository != "https://github.com/foo/bar" ||
				record.Commit != wantCommit || record.TrackRef != tc.trackRef || record.URL != tc.originalURL ||
				record.Subdirectory != tc.subdir || record.SourceScope != scope || len(record.Files) != 1 {
				t.Fatalf("installation record = %+v", record)
			}
			content, err := os.ReadFile(filepath.Join(workspace, "demo", "SKILL.md"))
			if err != nil || string(content) != manifest {
				t.Fatalf("installed manifest = %q, %v", content, err)
			}
		})
	}
}

func TestCheckSkillUpdatesDeduplicatesAndPreservesInstallationRecords(t *testing.T) {
	setSkillTestRoots(t)
	const githubRepo = "https://github.com/foo/bar"
	records := &skillInstallations{Version: 1, Skills: map[string]SkillInstallation{
		"changed":     {Repository: githubRepo, TrackRef: "heads/main", Commit: testSkillInstalledCommit, SourceScope: "manifest-only"},
		"current":     {Repository: githubRepo, TrackRef: "refs/heads/main", Commit: testSkillUpstreamCommit},
		"deleted":     {Repository: githubRepo, TrackRef: "refs/heads/deleted/ref", Commit: testSkillInstalledCommit},
		"forbidden":   {Repository: githubRepo, TrackRef: "forbidden", Commit: testSkillInstalledCommit},
		"legacy":      {Repository: githubRepo, Ref: "main"},
		"local":       {URL: "https://example.com/SKILL.md"},
		"pinned":      {Repository: githubRepo, Ref: testSkillInstalledCommit, Commit: testSkillInstalledCommit},
		"rate-limit":  {Repository: githubRepo, TrackRef: "limited", Commit: testSkillInstalledCommit},
		"rate-limit2": {Repository: githubRepo, TrackRef: "limited", Commit: testSkillInstalledCommit},
		"release":     {URL: githubRepo + "/releases/download/v1/skill.zip"},
		"timeout":     {Repository: githubRepo, TrackRef: "slow", Commit: testSkillInstalledCommit},
	}}
	if err := os.MkdirAll(filepath.Dir(skillInstallationsPath()), 0755); err != nil {
		t.Fatal(err)
	}
	if err := writeSkillInstallations(records); err != nil {
		t.Fatal(err)
	}
	before, err := os.ReadFile(skillInstallationsPath())
	if err != nil {
		t.Fatal(err)
	}

	var requests []string
	mockGitHubSkillClient(t, func(req *http.Request) (*http.Response, error) {
		if req.URL.Host != "api.github.com" || req.Method != http.MethodGet || req.URL.RawQuery != "" {
			t.Fatalf("unexpected request: %v", req.URL)
		}
		ref := strings.TrimPrefix(req.URL.EscapedPath(), "/repos/foo/bar/commits/")
		requests = append(requests, ref)
		status := http.StatusOK
		switch ref {
		case "heads%2Fmain":
		case "heads%2Fdeleted%2Fref":
			status = http.StatusNotFound
		case "forbidden":
			status = http.StatusForbidden
		case "limited":
			status = http.StatusTooManyRequests
		case "slow":
			return nil, context.DeadlineExceeded
		default:
			t.Fatalf("unexpected ref: %s", ref)
		}
		return &http.Response{StatusCode: status, Body: io.NopCloser(strings.NewReader(testSkillUpstreamCommit)), Request: req}, nil
	})

	results, err := CheckSkillUpdates(context.Background(), "")
	wantNames := []string{"changed", "current", "deleted", "forbidden", "legacy", "pinned", "rate-limit", "rate-limit2", "release", "timeout"}
	wantStatuses := []string{"outdated", "up-to-date", "unknown", "unknown", "unknown", "pinned", "unknown", "unknown", "unknown", "unknown"}
	wantRequests := []string{"heads%2Fmain", "heads%2Fdeleted%2Fref", "forbidden", "limited", "slow"}
	if err != nil || len(results) != len(wantNames) || !slices.Equal(requests, wantRequests) {
		t.Fatalf("check = %+v, %v, requests = %v", results, err, requests)
	}
	for i, result := range results {
		if result.Name != wantNames[i] || result.Status != wantStatuses[i] {
			t.Fatalf("result %d = %+v", i, result)
		}
	}
	if results[0].UpstreamCommit != testSkillUpstreamCommit || results[0].InstalledCommit != testSkillInstalledCommit ||
		results[0].SourceScope != "manifest-only" || results[4].Reason != "missing-installation-commit" ||
		results[6].Reason != fmt.Sprint(skillGitHubStatusError(http.StatusTooManyRequests)) || results[9].Reason != "upstream-unavailable" {
		t.Fatalf("unexpected update details: %+v", results)
	}
	for _, name := range []string{"local", "missing", "pinned"} {
		result, err := CheckSkillUpdates(context.Background(), name)
		if err != nil || len(result) != 1 || result[0].Name != name || len(requests) != len(wantRequests) {
			t.Fatalf("check %s with no remote lookup = %+v, %v, requests = %v", name, result, err, requests)
		}
	}
	after, err := os.ReadFile(skillInstallationsPath())
	if err != nil || !bytes.Equal(after, before) {
		t.Fatalf("update check changed installation records: %v", err)
	}
}
