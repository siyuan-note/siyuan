// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package tools

import (
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/cache"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestTemplateActionsAcceptDotPrefixedNames(t *testing.T) {
	previous := util.DataDir
	util.DataDir = t.TempDir()
	t.Cleanup(func() { util.DataDir = previous })
	base := filepath.Join(util.DataDir, "templates")
	if err := os.MkdirAll(base, 0755); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"..foo.md", filepath.Join(base, "..foo.md")} {
		if err := os.WriteFile(filepath.Join(base, "..foo.md"), []byte("template"), 0644); err != nil {
			t.Fatal(err)
		}
		result, err := templateGet(map[string]any{"path": path})
		if err != nil || result.IsError || result.Content[0].Text != "template" {
			t.Fatalf("get %q: %+v, %v", path, result, err)
		}
		// 无效块 ID 用于确认渲染已通过路径校验并进入模型层。
		result, err = templateRender(map[string]any{"path": path, "id": "invalid-block"})
		if err != nil || !result.IsError || result.Content[0].Text != "render template failed: "+model.ErrTreeNotFound.Error() {
			t.Fatalf("render path %q: %+v, %v", path, result, err)
		}
		result, err = templateRemove(map[string]any{"path": path})
		if err != nil || result.IsError {
			t.Fatalf("remove %q: %+v, %v", path, result, err)
		}
		if _, err := os.Stat(filepath.Join(base, "..foo.md")); !os.IsNotExist(err) {
			t.Fatalf("template still exists: %v", err)
		}
	}
	for _, handler := range []func(map[string]any) (CallToolResult, error){templateGet, templateRender, templateRemove} {
		for _, path := range []string{"", ".", "../outside.md", "nested/../../outside.md"} {
			result, err := handler(map[string]any{"path": path, "id": "invalid-block"})
			if err != nil || !result.IsError {
				t.Fatalf("accepted escaped path %q: %+v, %v", path, result, err)
			}
		}
	}
}

func TestTemplatePathGetSymlink(t *testing.T) {
	previous := util.DataDir
	util.DataDir = t.TempDir()
	t.Cleanup(func() { util.DataDir = previous })
	base := filepath.Join(util.DataDir, "templates")
	if err := os.MkdirAll(base, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(base, "test.md"), []byte("template"), 0644); err != nil {
		t.Fatal(err)
	}
	result, err := templateGet(map[string]any{"path": "test.md"})
	if err != nil || result.IsError || len(result.Content) != 1 || result.Content[0].Text != "template" {
		t.Fatalf("read template: %+v, %v", result, err)
	}
	outside := t.TempDir()
	target := filepath.Join(outside, "secret.md")
	if err := os.WriteFile(target, []byte("secret"), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(outside, filepath.Join(base, "linked")); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}
	for _, handler := range []func(map[string]any) (CallToolResult, error){templateGet, templateRemove} {
		result, err = handler(map[string]any{"path": "linked/secret.md"})
		if err != nil || !result.IsError {
			t.Fatalf("escaped operation: %+v, %v", result, err)
		}
	}
	if data, err := os.ReadFile(target); err != nil || string(data) != "secret" {
		t.Fatalf("outside data changed: %q, %v", data, err)
	}
}

func TestTemplateToolFolderWrites(t *testing.T) {
	oldData, oldConfDir, oldDB, oldConf := util.DataDir, util.ConfDir, util.BlockTreeDBPath, model.Conf
	util.DataDir, util.ConfDir = t.TempDir(), t.TempDir()
	util.BlockTreeDBPath = filepath.Join(util.DataDir, "blocktree.db")
	model.Conf = model.NewAppConf()
	model.Conf.FileTree.Store(conf.NewFileTree())
	model.Conf.Search.Store(conf.NewSearch())
	model.Conf.Editor.Store(conf.NewEditor())
	model.Conf.Export.Store(conf.NewExport())
	model.Conf.Sync.Store(conf.NewSync())
	treenode.InitBlockTree(true)
	t.Cleanup(func() {
		cache.ClearTreeCache()
		treenode.CloseDatabase()
		util.DataDir, util.ConfDir, util.BlockTreeDBPath, model.Conf = oldData, oldConfDir, oldDB, oldConf
		if oldDB != "" {
			treenode.InitBlockTree(false)
		}
	})
	base := filepath.Join(util.DataDir, "templates")
	if err := os.MkdirAll(filepath.Join(base, "日记复盘", "每周"), 0755); err != nil {
		t.Fatal(err)
	}
	call := func(wantError bool, args map[string]any) string {
		t.Helper()
		result, err := TemplateTool.Handler(args)
		if err != nil || result.IsError != wantError || len(result.Content) == 0 {
			t.Fatalf("%v: %+v, %v", args, result, err)
		}
		return result.Content[0].Text
	}
	check := func(p, want string) {
		t.Helper()
		data, err := os.ReadFile(filepath.Join(base, p))
		if err != nil || string(data) != want {
			t.Fatalf("%s: %q, %v", p, data, err)
		}
	}
	const target = "日记复盘/日记.md"
	call(false, map[string]any{"action": "create", "name": "日记复盘_日记", "content": "root"})
	if msg := call(false, map[string]any{"action": "create", "name": "日记复盘/日记", "content": "first"}); !strings.Contains(msg, target) {
		t.Fatal(msg)
	}
	if msg := call(true, map[string]any{"action": "create", "directory": "日记复盘", "name": "日记", "content": "conflict"}); !strings.Contains(msg, target) {
		t.Fatal(msg)
	}
	check(target, "first")
	call(false, map[string]any{"action": "create", "directory": "日记复盘", "name": "日记", "content": "second\r\n", "overwrite": true})
	if msg := call(false, map[string]any{"action": "search"}); !strings.Contains(msg, "relativePath: "+target) {
		t.Fatal(msg)
	}
	if raw := call(false, map[string]any{"action": "get", "path": target}); raw != "second\r\n" {
		t.Fatalf("plain get changed: %q", raw)
	}
	raw := call(false, map[string]any{"action": "get", "path": target, "includeRevision": true})
	var source struct{ Path, Revision, Content string }
	if err := json.Unmarshal([]byte(raw), &source); err != nil || source.Path != target || source.Revision == "" || source.Content != "second\r\n" {
		t.Fatal(raw, err)
	}
	update := map[string]any{"action": "update", "path": target, "revision": source.Revision, "content": "edited"}
	call(false, update)
	update["content"] = "stale"
	call(true, update)
	call(true, map[string]any{"action": "update", "path": target, "content": "without revision"})
	call(true, map[string]any{"action": "update", "path": "lost.md", "revision": source.Revision, "content": "missing"})
	call(true, map[string]any{"action": "get", "path": "日记复盘", "includeRevision": true})
	call(true, map[string]any{"action": "create", "name": "日记复盘/日记", "overwrite": true})
	call(true, map[string]any{"action": "create", "name": "日记复盘_日记", "path": target, "content": "bad", "overwrite": true})
	check(target, "edited")
	check("日记复盘_日记.md", "root")

	id := ast.NewNodeID()
	tree := treenode.NewTree(ast.NewNodeID(), "/"+id+".sy", "/Document", "Document")
	tree.Root.FirstChild.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte("document body")})
	if _, err := filesys.WriteTree(tree); err != nil {
		t.Fatal(err)
	}
	treenode.UpsertBlockTree(tree)
	save := map[string]any{"action": "save_as", "id": id, "name": "周记", "directory": "日记复盘/每周"}
	const weekly = "日记复盘/每周/周记.md"
	if msg := call(false, save); !strings.Contains(msg, weekly) {
		t.Fatal(msg)
	}
	call(true, save)
	if data, err := os.ReadFile(filepath.Join(base, weekly)); err != nil || !strings.Contains(string(data), "document body") {
		t.Fatalf("export: %q %v", data, err)
	}
	call(false, map[string]any{"action": "save_as", "id": id, "name": "日记复盘/日记", "overwrite": true})
	if data, err := os.ReadFile(filepath.Join(base, target)); err != nil || !strings.Contains(string(data), "document body") {
		t.Fatalf("overwrite: %q %v", data, err)
	}
	check("日记复盘_日记.md", "root")
	call(true, map[string]any{"action": "save_as", "id": ast.NewNodeID(), "name": "missing"})

	for _, action := range []string{"create", "save_as"} {
		for _, name := range []string{"../escape", "/absolute", "C:/drive", "日记复盘//x", "日记复盘/../x", ".hidden/x", "missing/x", "a\\b", "日记复盘/", "bad:name", "COM1", "bad?", strings.Repeat("x", 190)} {
			call(true, map[string]any{"action": action, "id": id, "name": name, "content": "bad", "overwrite": true})
		}
		call(true, map[string]any{"action": action, "id": id, "name": "每周/周记", "directory": "日记复盘", "content": "bad"})
	}
	if effects, ok := TemplateTool.EffectsFor("update"); !ok || !effects.LocalWrite {
		t.Fatal("update must be a local write")
	}
}

func TestTemplateToolRejectsSymlinkWrites(t *testing.T) {
	previous := util.DataDir
	util.DataDir = t.TempDir()
	t.Cleanup(func() { util.DataDir = previous })
	base := filepath.Join(util.DataDir, "templates")
	if err := os.MkdirAll(filepath.Join(base, "real"), 0755); err != nil {
		t.Fatal(err)
	}
	target, link := filepath.Join(base, "real"), filepath.Join(base, "linked")
	if err := os.Symlink(target, link); err != nil {
		if runtime.GOOS != "windows" {
			t.Skipf("symlinks unavailable: %v", err)
		}
		if output, err := exec.Command("cmd", "/d", "/c", "mklink", "/J", link, target).CombinedOutput(); err != nil {
			t.Skipf("directory links unavailable: %v %s", err, output)
		}
	}
	result, err := templateHandler(map[string]any{"action": "create", "name": "linked/test", "content": "bad", "overwrite": true})
	if err != nil || !result.IsError {
		t.Fatalf("accepted linked directory: %+v %v", result, err)
	}
	if _, err := os.Stat(filepath.Join(base, "real", "test.md")); !os.IsNotExist(err) {
		t.Fatalf("unexpected write through symlink: %v", err)
	}
}
