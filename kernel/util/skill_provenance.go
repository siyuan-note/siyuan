// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package util

import (
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/88250/gulu"
)

type SkillInstallation struct {
	Name          string                           `json:"name"`
	URL           string                           `json:"url"`
	SourceScope   string                           `json:"sourceScope"`
	Repository    string                           `json:"repository,omitempty"`
	Ref           string                           `json:"ref,omitempty"`
	Subdirectory  string                           `json:"subdirectory,omitempty"`
	Commit        string                           `json:"commit,omitempty"`
	TrackRef      string                           `json:"trackRef,omitempty"`
	Digest        string                           `json:"digest"`
	InstalledAt   string                           `json:"installedAt"`
	SiYuanVersion string                           `json:"siyuanVersion"`
	Files         map[string]SkillInstallationFile `json:"files,omitempty"`
}

type SkillInstallationFile struct {
	Size   int64  `json:"size"`
	SHA256 string `json:"sha256"`
}

type SkillInstallationInfo struct {
	SkillInfo
	Installation *SkillInstallation `json:"installation"`
}

type SkillInstallationStatus struct {
	Name            string                        `json:"name"`
	Status          string                        `json:"status"`
	InstalledDigest string                        `json:"installedDigest,omitempty"`
	CurrentDigest   string                        `json:"currentDigest,omitempty"`
	Baseline        string                        `json:"baseline,omitempty"`
	SourceScope     string                        `json:"sourceScope,omitempty"`
	ChangedFiles    []SkillInstallationFileChange `json:"changedFiles,omitzero"`
}

type SkillInstallationFileChange struct {
	Path   string `json:"path"`
	Change string `json:"change"`
}

type skillInstallations struct {
	Version int                          `json:"version"`
	Skills  map[string]SkillInstallation `json:"skills"`
}

func skillInstallationsPath() string {
	return filepath.Join(DataDir, "storage", "ai", "agent", "skills.json")
}

func readSkillInstallations() (*skillInstallations, error) {
	ret := &skillInstallations{Version: 1, Skills: map[string]SkillInstallation{}}
	b, err := os.ReadFile(skillInstallationsPath())
	if errors.Is(err, os.ErrNotExist) {
		return ret, nil
	}
	if err != nil {
		return nil, err
	}
	ret = &skillInstallations{}
	if err = json.Unmarshal(b, ret); err != nil {
		return nil, err
	}
	if ret.Version != 1 || ret.Skills == nil {
		return nil, errors.New("invalid skill installation records")
	}
	return ret, nil
}

func writeSkillInstallations(records *skillInstallations) error {
	b, err := json.MarshalIndent(records, "", "  ")
	if err != nil {
		return err
	}
	return gulu.File.WriteFileSafer(skillInstallationsPath(), b, 0600)
}

// 安装摘要是历史内容标识，不在列举时扫描当前目录，也不代表内容可信。
func DiscoverSkillInstallations(enabledUserSkills []string) ([]SkillInstallationInfo, error) {
	skillManagementLock.Lock()
	defer skillManagementLock.Unlock()
	installations, err := readSkillInstallations()
	if err != nil {
		return nil, err
	}
	ret := []SkillInstallationInfo{}
	for _, record := range resolveSkillRecords(enabledUserSkills) {
		info := SkillInstallationInfo{SkillInfo: record.Info}
		if record.Root == SkillsDir() {
			if installation, ok := installations.Skills[record.DirName]; ok {
				info.Installation = &installation
			}
		}
		ret = append(ret, info)
	}
	return ret, nil
}

func CheckSkillInstallation(name string) (SkillInstallationStatus, error) {
	ret := SkillInstallationStatus{Name: name, Status: "unknown"}
	if err := validateSkillName(name); err != nil {
		return ret, err
	}
	skillManagementLock.Lock()
	defer skillManagementLock.Unlock()

	root, err := openManagedSkillsRoot(false)
	if err != nil {
		return ret, err
	}
	defer root.Close()
	skill, err := openSkillDigestDirectory(root, name)
	if err != nil {
		return ret, err
	}
	defer skill.Close()

	installations, err := readSkillInstallations()
	if err != nil {
		return ret, err
	}
	installation := installations.Skills[name]
	if !skillDigestV1.MatchString(installation.Digest) {
		return ret, nil
	}

	ret.Baseline = "digest-only"
	ret.SourceScope = installation.SourceScope
	var files map[string]SkillInstallationFile
	if len(installation.Files) > 0 {
		ret.Baseline = "files"
		files = make(map[string]SkillInstallationFile, len(installation.Files))
	}
	ret.CurrentDigest, err = digestSkillDirectory(skill, files, installation.SourceScope == "manifest-only")
	if err != nil {
		return ret, err
	}
	ret.InstalledDigest = installation.Digest
	ret.Status = "clean"
	if ret.CurrentDigest != ret.InstalledDigest {
		ret.Status = "dirty"
	}
	if files != nil {
		ret.ChangedFiles = diffSkillInstallationFiles(installation.Files, files)
	}
	return ret, nil
}

func diffSkillInstallationFiles(installed, current map[string]SkillInstallationFile) []SkillInstallationFileChange {
	changes := []SkillInstallationFileChange{}
	for path, previous := range installed {
		file, exists := current[path]
		if !exists {
			changes = append(changes, SkillInstallationFileChange{Path: path, Change: "deleted"})
		} else if file != previous {
			changes = append(changes, SkillInstallationFileChange{Path: path, Change: "modified"})
		}
	}
	for path := range current {
		if _, exists := installed[path]; !exists {
			changes = append(changes, SkillInstallationFileChange{Path: path, Change: "added"})
		}
	}
	slices.SortFunc(changes, func(a, b SkillInstallationFileChange) int { return strings.Compare(a.Path, b.Path) })
	return changes
}

const skillDigestV1Prefix = "sha256-v1:"

var fullSkillCommit = regexp.MustCompile(`^[a-fA-F0-9]{40}$`)
var skillDigestV1 = regexp.MustCompile(`^` + skillDigestV1Prefix + `[a-f0-9]{64}$`)

func installationSource(src normalizedSkillSource, subdir string) SkillInstallation {
	u, _ := url.Parse(src.downloadURL)
	if u == nil {
		return SkillInstallation{}
	}
	u.User, u.RawQuery, u.Fragment, u.RawFragment, u.ForceQuery = nil, "", "", "", false
	u.Scheme, u.Host = strings.ToLower(u.Scheme), strings.ToLower(u.Host)
	if subdir == "" {
		subdir = src.subdir
	}
	if subdir == "." {
		subdir = ""
	}
	ret := SkillInstallation{URL: u.String(), Repository: src.repository, Ref: src.ref, Subdirectory: subdir}
	if fullSkillCommit.MatchString(src.commit) {
		ret.Commit, ret.TrackRef = strings.ToLower(src.commit), src.trackRef
	} else if fullSkillCommit.MatchString(src.ref) && src.trackRef == "" && src.branch == "" {
		ret.Commit = strings.ToLower(src.ref)
	}
	return ret
}

func openSkillDigestDirectory(root *os.Root, name string) (*os.Root, error) {
	expected, err := root.Lstat(name)
	if err != nil {
		return nil, err
	}
	if !expected.IsDir() {
		return nil, errors.New("skill is not a regular directory")
	}
	skill, err := root.OpenRoot(name)
	if err != nil {
		return nil, err
	}
	actual, err := skill.Stat(".")
	if err != nil {
		skill.Close()
		return nil, err
	}
	if !os.SameFile(expected, actual) {
		skill.Close()
		return nil, errors.New("skill directory changed while opening it")
	}
	return skill, nil
}

func skillInstallationDigest(dir string) (string, error) {
	return digestInstalledSkill(dir, nil, false)
}

func digestInstalledSkill(dir string, files map[string]SkillInstallationFile, manifestOnly bool) (string, error) {
	root, err := os.OpenRoot(filepath.Dir(dir))
	if err != nil {
		return "", err
	}
	defer root.Close()
	skill, err := openSkillDigestDirectory(root, filepath.Base(dir))
	if err != nil {
		return "", err
	}
	defer skill.Close()
	return digestSkillDirectory(skill, files, manifestOnly)
}

// 长度前缀消除路径和内容拼接歧义，WalkDir 的字典序与时间戳无关。
func digestSkillDirectory(root *os.Root, files map[string]SkillInstallationFile, manifestOnly bool) (string, error) {
	const manifest = "SKILL.md"
	var manifestInfo os.FileInfo
	if files != nil && manifestOnly {
		var err error
		manifestInfo, err = root.Lstat(manifest)
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			return "", err
		}
	}
	h := sha256.New()
	fileHash := sha256.New()
	h.Write([]byte("siyuan-skill-directory-v1\x00"))
	err := fs.WalkDir(root.FS(), ".", func(p string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.IsDir() {
			return nil
		}
		info, err := entry.Info()
		if err != nil {
			return err
		}
		if !info.Mode().IsRegular() {
			return errors.New("skill directory contains a non-regular file")
		}
		// 单文件安装以固定清单路径为键，也兼容不区分大小写的文件系统。
		capture := files != nil && (!manifestOnly || p == manifest ||
			(manifestInfo != nil && strings.EqualFold(p, manifest) && os.SameFile(manifestInfo, info)))
		if capture && !fs.ValidPath(p) {
			return errors.New("invalid skill file path")
		}
		binary.Write(h, binary.BigEndian, uint64(len(p)))
		h.Write([]byte(p))
		binary.Write(h, binary.BigEndian, uint64(info.Size()))
		f, err := root.Open(p)
		if err != nil {
			return err
		}
		var writer io.Writer = h
		if capture {
			fileHash.Reset()
			writer = io.MultiWriter(h, fileHash)
		}
		n, copyErr := io.Copy(writer, f)
		closeErr := f.Close()
		if copyErr != nil {
			return copyErr
		}
		if closeErr != nil {
			return closeErr
		}
		if n != info.Size() {
			return errors.New("skill changed while computing its digest")
		}
		if capture {
			filePath := p
			if manifestOnly {
				filePath = manifest
			}
			files[filePath] = SkillInstallationFile{Size: n, SHA256: fmt.Sprintf("%x", fileHash.Sum(nil))}
		}
		return nil
	})
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%s%x", skillDigestV1Prefix, h.Sum(nil)), nil
}

// 先清除旧绑定再修改目录；中断或失败最多丢失来源，不会把新内容归到旧安装。
func prepareSkillInstallationChange(name string, otherNames ...string) (*skillInstallations, *SkillInstallation, error) {
	records, err := readSkillInstallations()
	if err != nil {
		return nil, nil, err
	}
	var previous *SkillInstallation
	changed := false
	for _, key := range append([]string{name}, otherNames...) {
		if record, ok := records.Skills[key]; ok {
			if key == name {
				previous = &record
			}
			delete(records.Skills, key)
			changed = true
		}
	}
	if changed {
		if err = writeSkillInstallations(records); err != nil {
			return nil, nil, err
		}
	}
	return records, previous, nil
}

func recordSkillInstallation(records *skillInstallations, name string, source SkillInstallation) error {
	files := map[string]SkillInstallationFile{}
	digest, err := digestInstalledSkill(filepath.Join(SkillsDir(), name), files, source.SourceScope == "manifest-only")
	if err != nil {
		return err
	}
	if len(files) == 0 {
		return errors.New("skill changed while recording installation")
	}
	source.Name, source.Digest = name, digest
	source.Files = files
	source.InstalledAt, source.SiYuanVersion = time.Now().UTC().Format(time.RFC3339Nano), Ver
	records.Skills[name] = source
	return writeSkillInstallations(records)
}

func renameSkillInstallation(oldName, newName string, rename func() error) error {
	records, previous, err := prepareSkillInstallationChange(oldName, newName)
	if err != nil {
		return err
	}
	if err = rename(); err != nil {
		return err
	}
	if previous == nil {
		return nil
	}
	previous.Name = newName
	records.Skills[newName] = *previous
	return writeSkillInstallations(records)
}
