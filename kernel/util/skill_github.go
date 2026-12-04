// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package util

import (
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"net/url"
	"path"
	"slices"
	"strings"
	"time"
)

const (
	skillGitHubRequestTimeout       = 3 * time.Second
	skillGitHubInstallLookupTimeout = 6 * time.Second
	skillGitHubUpdateCheckTimeout   = 15 * time.Second
)

type SkillUpdateCheck struct {
	Name            string `json:"name"`
	Status          string `json:"status"`
	Repository      string `json:"repository,omitempty"`
	SourceScope     string `json:"sourceScope,omitempty"`
	TrackRef        string `json:"trackRef,omitempty"`
	InstalledCommit string `json:"installedCommit,omitempty"`
	UpstreamCommit  string `json:"upstreamCommit,omitempty"`
	Reason          string `json:"reason,omitempty"`
}

type skillGitHubStatusError int

func (err skillGitHubStatusError) Error() string {
	return fmt.Sprintf("GitHub API returned HTTP %d", err)
}

func githubSkillRepository(repository string) (string, bool) {
	repo, ok := strings.CutPrefix(repository, "https://github.com/")
	return repo, ok && ownerRepoPattern.MatchString(repo)
}

func githubSkillRef(ref string) string {
	if strings.HasPrefix(ref, "refs/heads/") || strings.HasPrefix(ref, "refs/tags/") {
		return strings.TrimPrefix(ref, "refs/")
	}
	return ref
}

func resolveGitHubSkillCommit(ctx context.Context, repo, ref string) (string, error) {
	ref = githubSkillRef(ref)
	if !ownerRepoPattern.MatchString(repo) || !fs.ValidPath(ref) || ref == "." || strings.ContainsAny(ref, "\\\x00") {
		return "", errors.New("invalid GitHub skill reference")
	}
	ctx, cancel := context.WithTimeout(ctx, skillGitHubRequestTimeout)
	defer cancel()
	apiURL := "https://api.github.com/repos/" + repo + "/commits/" + url.PathEscape(ref)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, apiURL, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Accept", "application/vnd.github.sha")

	client := *ssrfSafeClient
	client.CheckRedirect = func(req *http.Request, via []*http.Request) error {
		if len(via) >= 5 || req.URL.Scheme != "https" || req.URL.Host != "api.github.com" || req.URL.User != nil {
			return errors.New("invalid GitHub API redirect")
		}
		return nil
	}
	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", skillGitHubStatusError(resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 128))
	if err != nil {
		return "", err
	}
	commit := strings.TrimSpace(string(body))
	if !fullSkillCommit.MatchString(commit) {
		return "", errors.New("invalid GitHub commit SHA")
	}
	return strings.ToLower(commit), nil
}

// pinGitHubSkillSource 的记录保留可变的来源地址，实际下载使用解析出的提交。
func pinGitHubSkillSource(ctx context.Context, src normalizedSkillSource) (string, normalizedSkillSource) {
	repo, ok := githubSkillRepository(src.repository)
	if !ok {
		return "", src
	}
	if src.gitHubFile != "" {
		return pinGitHubSkillFile(ctx, src, repo)
	}
	if src.trackRef == "" {
		return "", src
	}
	commit, err := resolveGitHubSkillCommit(ctx, repo, src.trackRef)
	if err != nil {
		return "", src
	}
	src.commit = commit
	return "https://codeload.github.com/" + repo + "/zip/" + commit, src
}

func pinGitHubSkillFile(ctx context.Context, src normalizedSkillSource, repo string) (string, normalizedSkillSource) {
	download, err := url.Parse(src.downloadURL)
	if err != nil {
		return "", src
	}
	parts := strings.Split(src.gitHubFile, "/")
	for end := len(parts) - 1; end > 0; end-- {
		ref := strings.Join(parts[:end], "/")
		file := strings.Join(parts[end:], "/")
		if !fs.ValidPath(file) || file == "." || strings.ContainsAny(file, "\\\x00") {
			break
		}
		commit, err := resolveGitHubSkillCommit(ctx, repo, ref)
		if errors.Is(err, skillGitHubStatusError(http.StatusNotFound)) {
			continue
		}
		if err != nil {
			break
		}

		download.Path, download.RawPath = "/"+repo+"/"+commit+"/"+file, ""
		src.ref, src.trackRef, src.commit, src.subdir = ref, ref, commit, path.Dir(file)
		return download.String(), src
	}
	return "", src
}

func isGitHubSkillInstallation(installation SkillInstallation) bool {
	if _, ok := githubSkillRepository(installation.Repository); ok {
		return true
	}
	source, err := url.Parse(installation.URL)
	if err != nil {
		return false
	}
	switch strings.ToLower(source.Hostname()) {
	case "github.com", "codeload.github.com", "raw.githubusercontent.com":
		return true
	}
	return false
}

func CheckSkillUpdates(ctx context.Context, name string) ([]SkillUpdateCheck, error) {
	if name != "" {
		if err := validateSkillName(name); err != nil {
			return nil, err
		}
	}
	skillManagementLock.Lock()
	installations, err := readSkillInstallations()
	skillManagementLock.Unlock()
	if err != nil {
		return nil, err
	}

	names := []string{name}
	if name == "" {
		names = names[:0]
		for skillName, installation := range installations.Skills {
			if isGitHubSkillInstallation(installation) {
				names = append(names, skillName)
			}
		}
		slices.Sort(names)
	}

	ctx, cancel := context.WithTimeout(ctx, skillGitHubUpdateCheckTimeout)
	defer cancel()
	type lookup struct {
		commit string
		err    error
	}
	cache := map[string]lookup{}
	currentCommit := func(repo, ref string) (string, error) {
		key := strings.ToLower(repo) + "\x00" + githubSkillRef(ref)
		result, ok := cache[key]
		if !ok {
			result.commit, result.err = resolveGitHubSkillCommit(ctx, repo, ref)
			cache[key] = result
		}
		return result.commit, result.err
	}

	results := make([]SkillUpdateCheck, 0, len(names))
	for _, skillName := range names {
		installation, ok := installations.Skills[skillName]
		result := SkillUpdateCheck{Name: skillName, Status: "unknown", Reason: "no-installation-record"}
		if ok {
			result = checkSkillUpstream(skillName, installation, currentCommit)
		}
		results = append(results, result)
	}
	return results, nil
}

func checkSkillUpstream(name string, installation SkillInstallation, currentCommit func(repo, ref string) (string, error)) SkillUpdateCheck {
	result := SkillUpdateCheck{
		Name: name, Status: "unknown", Repository: installation.Repository, SourceScope: installation.SourceScope,
		TrackRef: installation.TrackRef, InstalledCommit: installation.Commit,
	}
	repo, supported := githubSkillRepository(installation.Repository)
	switch {
	case !supported:
		result.Reason = "unsupported-source"
	case !fullSkillCommit.MatchString(installation.Commit):
		result.Reason = "missing-installation-commit"
	case installation.TrackRef == "":
		result.Status = "pinned"
	default:
		commit, err := currentCommit(repo, installation.TrackRef)
		if err != nil {
			result.Reason = "upstream-unavailable"
			var status skillGitHubStatusError
			if errors.As(err, &status) {
				result.Reason = status.Error()
			}
			return result
		}
		result.UpstreamCommit = commit
		result.Status = "outdated"
		if strings.EqualFold(installation.Commit, commit) {
			result.Status = "up-to-date"
		}
	}
	return result
}
