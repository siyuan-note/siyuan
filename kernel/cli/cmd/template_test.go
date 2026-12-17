// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package cmd

import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
	"github.com/spf13/cobra"
)

func TestTemplateCommandsAcceptDotPrefixedNames(t *testing.T) {
	previous, previousDryRun := util.DataDir, dryRun
	util.DataDir, dryRun = t.TempDir(), false
	t.Cleanup(func() { util.DataDir, dryRun = previous, previousDryRun })
	base := filepath.Join(util.DataDir, "templates")
	if err := os.MkdirAll(base, 0755); err != nil {
		t.Fatal(err)
	}
	for _, command := range []*cobra.Command{templateGetCmd, templateRenderCmd, templateRemoveCmd} {
		pathFlag := command.Flags().Lookup("path")
		previousPath, previousChanged := pathFlag.Value.String(), pathFlag.Changed
		t.Cleanup(func() { _ = pathFlag.Value.Set(previousPath); pathFlag.Changed = previousChanged })
	}
	idFlag := templateRenderCmd.Flags().Lookup("id")
	previousID, previousChanged := idFlag.Value.String(), idFlag.Changed
	t.Cleanup(func() { _ = idFlag.Value.Set(previousID); idFlag.Changed = previousChanged })
	if err := templateRenderCmd.Flags().Set("id", "invalid-block"); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"..foo.md", filepath.Join(base, "..foo.md")} {
		if err := os.WriteFile(filepath.Join(base, "..foo.md"), []byte("template"), 0644); err != nil {
			t.Fatal(err)
		}
		for _, command := range []*cobra.Command{templateGetCmd, templateRenderCmd, templateRemoveCmd} {
			if err := command.Flags().Set("path", path); err != nil {
				t.Fatal(err)
			}
			err := command.RunE(command, nil)
			if command == templateRenderCmd {
				if !errors.Is(err, model.ErrTreeNotFound) {
					t.Fatalf("render did not reach block lookup for %q: %v", path, err)
				}
			} else if err != nil {
				t.Fatalf("%s %q: %v", command.Name(), path, err)
			}
		}
	}
	for _, command := range []*cobra.Command{templateGetCmd, templateRenderCmd, templateRemoveCmd} {
		for _, path := range []string{"", ".", "../outside.md"} {
			if err := command.Flags().Set("path", path); err != nil {
				t.Fatal(err)
			}
			if err := command.RunE(command, nil); err == nil || errors.Is(err, model.ErrTreeNotFound) {
				t.Fatalf("%s accepted escaped path %q: %v", command.Name(), path, err)
			}
		}
	}
}

func TestWriteTemplateSearchResults(t *testing.T) {
	results := []*model.TemplateSearchResult{{
		Content:      "Daily report",
		RelativePath: "group/daily.md",
		Path:         "/data/templates/group/daily.md",
	}}
	var output bytes.Buffer
	if err := writeTemplateSearchResults(&output, results); err != nil {
		t.Fatal(err)
	}

	text := output.String()
	for _, expected := range []string{"NAME", "RELATIVE_PATH", "PATH", "group/daily.md", results[0].Path, "1 template(s)"} {
		if !strings.Contains(text, expected) {
			t.Fatalf("template search output missing %q: %q", expected, text)
		}
	}
}

func TestTemplateUpdateUsesCurrentRevision(t *testing.T) {
	previousDir, previousFormat, previousDryRun := util.DataDir, outputFormat, dryRun
	previousConf := model.Conf
	model.Conf = model.NewAppConf()
	model.Conf.Sync.Store(conf.NewSync())
	t.Cleanup(func() { model.Conf = previousConf })
	util.DataDir, outputFormat, dryRun = t.TempDir(), "json", false
	t.Cleanup(func() { util.DataDir, outputFormat, dryRun = previousDir, previousFormat, previousDryRun })

	var output bytes.Buffer
	for _, command := range []*cobra.Command{templateGetCmd, templateUpdateCmd} {
		command.SetOut(&output)
		t.Cleanup(func() { command.SetOut(nil) })
		for _, name := range []string{"path", "revision", "data", "file"} {
			flag := command.Flags().Lookup(name)
			if flag != nil {
				value, changed := flag.Value.String(), flag.Changed
				t.Cleanup(func() { _ = flag.Value.Set(value); flag.Changed = changed })
			}
		}
	}
	set := func(command *cobra.Command, name, value string) {
		t.Helper()
		if err := command.Flags().Set(name, value); err != nil {
			t.Fatal(err)
		}
	}
	file := filepath.Join(util.DataDir, "templates", "group", "note.md")
	if err := os.MkdirAll(filepath.Dir(file), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, []byte("original"), 0644); err != nil {
		t.Fatal(err)
	}
	assertContent := func(want string) {
		t.Helper()
		data, err := os.ReadFile(file)
		if err != nil || string(data) != want {
			t.Fatalf("template content = %q, error = %v; want %q", data, err, want)
		}
	}
	set(templateGetCmd, "path", "group/note.md")
	if err := templateGetCmd.RunE(templateGetCmd, nil); err != nil {
		t.Fatal(err)
	}
	var source struct{ Content, Revision string }
	if err := json.Unmarshal(output.Bytes(), &source); err != nil || source.Content != "original" || source.Revision == "" {
		t.Fatalf("unexpected template source: %s, %v", &output, err)
	}
	output.Reset()
	set(templateUpdateCmd, "path", file)
	set(templateUpdateCmd, "data", "updated")
	if err := templateUpdateCmd.RunE(templateUpdateCmd, nil); err == nil {
		t.Fatal("update without revision accepted")
	}
	set(templateUpdateCmd, "revision", source.Revision)
	dryRun = true
	if err := templateUpdateCmd.RunE(templateUpdateCmd, nil); err != nil {
		t.Fatal(err)
	}
	assertContent("original")
	dryRun = false
	output.Reset()
	if err := templateUpdateCmd.RunE(templateUpdateCmd, nil); err != nil {
		t.Fatal(err)
	}
	assertContent("updated")
	var result struct{ Revision string }
	if err := json.Unmarshal(output.Bytes(), &result); err != nil || result.Revision == "" || result.Revision == source.Revision {
		t.Fatalf("unexpected update result: %s, %v", &output, err)
	}
	set(templateUpdateCmd, "data", "")
	if err := templateUpdateCmd.RunE(templateUpdateCmd, nil); err == nil {
		t.Fatal("stale revision accepted")
	}
	assertContent("updated")
	set(templateUpdateCmd, "path", "group/missing.md")
	set(templateUpdateCmd, "revision", result.Revision)
	if err := templateUpdateCmd.RunE(templateUpdateCmd, nil); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("updating missing template: %v", err)
	}
	set(templateUpdateCmd, "path", "group/note.md")
	if err := templateUpdateCmd.RunE(templateUpdateCmd, nil); err != nil {
		t.Fatal(err)
	}
	assertContent("")
}
