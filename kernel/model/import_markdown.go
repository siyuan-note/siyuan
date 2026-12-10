// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"bytes"
	"crypto/rand"
	"fmt"
	"io"
	"io/fs"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"

	"github.com/88250/lute"
	"github.com/88250/lute/ast"
	"github.com/88250/lute/html"
	"github.com/88250/lute/html/atom"
	"github.com/88250/lute/parse"
	"github.com/88250/lute/render"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

const markdownImportBatchDocuments = 32
const markdownImportBatchBytes = 8 * 1024 * 1024

// 按导入时打开的目录句柄解析和读取文件，路径变动不能将读取重定向到目录之外。
func readMarkdownImportFile(source *os.Root, filename string) ([]byte, error) {
	rel, err := filepath.Rel(source.Name(), filename)
	if err != nil {
		return nil, err
	}
	if !filepath.IsLocal(rel) {
		return nil, fs.ErrPermission
	}
	info, err := source.Stat(rel)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() {
		return nil, fs.ErrPermission
	}
	file, err := source.Open(rel)
	if err != nil {
		return nil, err
	}
	defer file.Close()
	actual, err := file.Stat()
	if err != nil {
		return nil, err
	}
	if !actual.Mode().IsRegular() || !os.SameFile(info, actual) {
		return nil, fs.ErrPermission
	}
	return io.ReadAll(file)
}

func markdownImportHasDocuments(source fs.FS, dir string) (found bool) {
	if err := fs.WalkDir(source, dir, func(name string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.Type().IsRegular() && (strings.HasSuffix(name, ".md") || strings.HasSuffix(name, ".markdown")) {
			found = true
			return fs.SkipAll
		}
		return nil
	}); err != nil {
		logging.LogErrorf("scan Markdown import directory [%s] failed: %s", dir, err)
	}
	return
}

func rewriteMarkdownHTMLImageAssets(tree *parse.Tree, source *os.Root, sourceDir, boxID, assetDir string, assetsDone map[string]string) {
	encrypted := IsEncryptedBox(boxID)
	rewrite := func(src string) string {
		link, err := url.Parse(strings.TrimSpace(src))
		if err != nil || link.IsAbs() || link.Host != "" {
			return src
		}
		rel := filepath.FromSlash(link.Path)
		if !filepath.IsLocal(rel) || strings.HasPrefix(rel, `\`) {
			return src
		}
		query, err := url.ParseQuery(link.RawQuery)
		if err != nil {
			return src
		}
		abs := filepath.Join(sourceDir, rel)
		name := assetsDone[abs]
		if name == "" {
			data, err := readMarkdownImportFile(source, abs)
			if err != nil {
				if !os.IsNotExist(err) {
					logging.LogErrorf("read asset [%s] failed: %s", abs, err)
				}
				return src
			}
			name, err = storeAssetForBox(boxID, assetDir, util.FilterUploadFileName(filepath.Base(rel)), data)
			if err != nil {
				logging.LogErrorf("store asset [%s] for box [%s] failed: %s", abs, boxID, err)
				return src
			}
			assetsDone[abs] = name
		}
		query.Del("box")
		if encrypted {
			query.Set("box", boxID)
		}
		return (&url.URL{Path: "assets/" + name, RawQuery: query.Encode(), Fragment: link.Fragment}).String()
	}
	ast.Walk(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
		if entering && n.Type == ast.NodeHTMLBlock {
			n.Tokens = rewriteMarkdownHTMLImageSources(n.Tokens, rewrite)
		}
		return ast.WalkContinue
	})
}

func rewriteMarkdownHTMLImageSources(tokens []byte, rewrite func(string) string) []byte {
	tokenizer := html.NewTokenizer(bytes.NewReader(tokens))
	var result bytes.Buffer
	var offset, written int
	for typ := tokenizer.Next(); typ != html.ErrorToken; typ = tokenizer.Next() {
		start := offset
		offset += len(tokenizer.Raw())
		if typ != html.StartTagToken && typ != html.SelfClosingTagToken {
			continue
		}
		tag := tokenizer.Token()
		if tag.DataAtom != atom.Img {
			continue
		}
		for _, attr := range tag.Attr {
			if attr.Key != "src" {
				continue
			}
			if dest := rewrite(attr.Val); dest != attr.Val {
				attr.Val = dest
				result.Write(tokens[written:start])
				result.WriteString(tag.String())
				written = offset
			}
			break
		}
	}
	if written == 0 {
		return tokens
	}
	result.Write(tokens[written:])
	return result.Bytes()
}

type markdownImportEntry struct {
	id, box, path, hpath string
	sourcePath, title    string
	rootType             string
	hasRootType          bool
	offset               int64
	size, rawSize        int
}

// markdownImportSpool 只在内存中保留路径和链接索引，文档树使用独立会话密钥加密暂存。
// 临时文件不是恢复数据；来源 Markdown 保持原样，退出导入时关闭文件并清除会话密钥。
type markdownImportSpool struct {
	file        *os.File
	key         []byte
	singleTree  *parse.Tree
	entries     []markdownImportEntry
	searchLinks map[string]string
}

func newMarkdownImportSpool() (*markdownImportSpool, error) {
	key := make([]byte, 32)
	if _, err := rand.Read(key); err != nil {
		return nil, err
	}
	file, err := os.CreateTemp(util.TempDir, "markdown-import-*")
	if err != nil {
		clear(key)
		return nil, err
	}
	return &markdownImportSpool{file: file, key: key, searchLinks: map[string]string{}}, nil
}

func (spool *markdownImportSpool) close() {
	clear(spool.key)
	if spool.file != nil {
		spool.file.Close()
		os.Remove(spool.file.Name())
	}
}

func markdownImportAAD(index int) []byte {
	return fmt.Appendf(nil, "siyuan/markdown-import/v1/%d", index)
}

func (spool *markdownImportSpool) add(tree *parse.Tree) error {
	return spool.addSource(tree, tree.HPath)
}

// addSource 将外部链接位置与文档显示标题分开，标题中的斜杠不参与相对文件定位。
func (spool *markdownImportSpool) addSource(tree *parse.Tree, sourcePath string) error {
	if err := treenode.SyncTableCellRichInlineChanges(tree.Root); err != nil {
		return err
	}
	// 单文件导入只保留这一棵树，不创建临时文件或增加序列化开销。
	if spool.file == nil {
		if spool.singleTree != nil {
			return fmt.Errorf("single-file Markdown import already contains a document")
		}
		spool.singleTree = tree
		spool.entries = append(spool.entries, markdownImportEntry{
			id: tree.ID, box: tree.Box, path: tree.Path, hpath: tree.HPath,
			sourcePath: sourcePath, title: treenode.ReadDocumentTitle(tree.Root).Text,
		})
		spool.addSourceLinks(tree, sourcePath)
		return nil
	}
	luteEngine := util.NewLute()
	raw := render.NewJSONRenderer(tree, luteEngine.RenderOptions, luteEngine.ParseOptions).Render()
	ciphertext, err := util.EncryptWithAAD(spool.key, raw, markdownImportAAD(len(spool.entries)))
	if err != nil {
		return err
	}
	offset, err := spool.file.Seek(0, io.SeekCurrent)
	if err != nil {
		return err
	}
	if n, err := spool.file.Write(ciphertext); err != nil {
		return err
	} else if n != len(ciphertext) {
		return io.ErrShortWrite
	}
	entry := markdownImportEntry{
		id: tree.ID, box: tree.Box, path: tree.Path, hpath: tree.HPath,
		sourcePath: sourcePath, title: treenode.ReadDocumentTitle(tree.Root).Text,
		offset: offset, size: len(ciphertext), rawSize: len(raw),
	}
	for _, attribute := range tree.Root.KramdownIAL {
		if attribute[0] == "type" {
			entry.rootType, entry.hasRootType = attribute[1], true
			break
		}
	}
	spool.entries = append(spool.entries, entry)
	spool.addSourceLinks(tree, sourcePath)
	return nil
}

func (spool *markdownImportSpool) addSourceLinks(tree *parse.Tree, sourcePath string) {
	view := *tree
	view.HPath = sourcePath
	addImportSearchLinks(&view, spool.searchLinks)
}

// refreshDisplayPaths 使用暂存身份关系修正前置元数据标题，不从显示文本拆分父级。
func (spool *markdownImportSpool) refreshDisplayPaths(basePath, baseHPath string) error {
	entries := map[string]*markdownImportEntry{}
	for i := range spool.entries {
		entry := &spool.entries[i]
		entries[strings.TrimSuffix(entry.path, ".sy")] = entry
	}
	resolved := map[string]string{basePath: baseHPath}
	var resolve func(string) (string, error)
	resolve = func(idPath string) (string, error) {
		if display, ok := resolved[idPath]; ok {
			return display, nil
		}
		entry := entries[idPath]
		if entry == nil {
			return "", fmt.Errorf("Markdown import parent identity is missing: %s", idPath)
		}
		parent, err := resolve(path.Dir(idPath))
		if err != nil {
			return "", err
		}
		entry.hpath = appendDocumentHPath(parent, entry.title)
		resolved[idPath] = entry.hpath
		return entry.hpath, nil
	}
	for idPath := range entries {
		if _, err := resolve(idPath); err != nil {
			return err
		}
	}
	if spool.singleTree != nil {
		spool.singleTree.HPath = spool.entries[0].hpath
	}
	return nil
}

func (spool *markdownImportSpool) load(index int) (*parse.Tree, error) {
	if spool.singleTree != nil {
		return spool.singleTree, nil
	}
	entry := spool.entries[index]
	ciphertext := make([]byte, entry.size)
	if _, err := spool.file.ReadAt(ciphertext, entry.offset); err != nil {
		return nil, err
	}
	raw, err := util.DecryptWithAAD(spool.key, ciphertext, markdownImportAAD(index))
	if err != nil {
		return nil, err
	}
	tree, err := treenode.ParseJSONWithoutFix(raw, util.NewLute().ParseOptions)
	if err != nil {
		return nil, err
	}
	if err = treenode.RefreshTableCellRichProjection(tree.Root); err != nil {
		return nil, err
	}
	tree.ID, tree.Box, tree.Path, tree.HPath = entry.id, entry.box, entry.path, entry.hpath
	// 暂存往返保留来源属性，不将解析器补充的默认文档类型写回来源。
	if entry.hasRootType {
		tree.Root.SetIALAttr("type", entry.rootType)
	} else {
		tree.Root.RemoveIALAttr("type")
	}
	return tree, nil
}

func (spool *markdownImportSpool) movePaths(moveIDs map[string]string) {
	for id, newID := range moveIDs {
		for i := range spool.entries {
			entry := &spool.entries[i]
			entry.id = strings.ReplaceAll(entry.id, id, newID)
			entry.path = strings.ReplaceAll(entry.path, id, newID)
		}
	}
}

func (spool *markdownImportSpool) rootIDs(parentPath string) (ret []string) {
	for _, entry := range spool.entries {
		if path.Dir(entry.path) == parentPath {
			ret = append(ret, entry.id)
		}
	}
	sort.Strings(ret)
	return
}

func (spool *markdownImportSpool) finish(write func(*parse.Tree) error, flush func()) error {
	luteEngine := NewLute()
	luteEngine.SetHTMLTag2TextMark(true)
	batchCount, batchBytes := 0, 0
	defer func() {
		if batchCount > 0 {
			flush()
		}
	}()
	for i, entry := range spool.entries {
		tree, err := spool.load(i)
		if err != nil {
			return fmt.Errorf("read Markdown import staging entry %d: %w", i, err)
		}
		// 链接转换只借用外部文件位置；恢复显示路径后才交给文档写入器。
		displayPath := tree.HPath
		tree.HPath = entry.sourcePath
		err = convertMarkdownImportTree(tree, spool.searchLinks, luteEngine)
		tree.HPath = displayPath
		if err != nil {
			return err
		}
		if err = write(tree); err != nil {
			return err
		}
		batchCount++
		batchBytes += entry.rawSize
		if batchCount >= markdownImportBatchDocuments || batchBytes >= markdownImportBatchBytes {
			flush()
			batchCount, batchBytes = 0, 0
		}
	}
	return nil
}

// convertMarkdownImportTree 转换富文本源并重建投影，避免文本合并改写派生的列表标记和换行。
func convertMarkdownImportTree(tree *parse.Tree, searchLinks map[string]string, luteEngine *lute.Lute) (err error) {
	convert := func(fragment *parse.Tree) {
		convertMdHyperlinks2WikiLinks(fragment)
		convertWikiLinksAndTags(fragment, searchLinks)
		mergeTextAndHandlerNestedInlines(fragment, luteEngine)
	}
	updates := map[*ast.Node]*ast.TableCellRich{}
	ast.Walk(tree.Root, func(cell *ast.Node, entering bool) ast.WalkStatus {
		if !entering || cell.TableCellRich == nil {
			return ast.WalkContinue
		}
		var fragment *parse.Tree
		if fragment, err = av.ParseTableCellRich(cell.TableCellRich); err != nil {
			return ast.WalkStop
		}
		fragment.HPath = tree.HPath
		before := render.NewJSONRenderer(fragment, luteEngine.RenderOptions, fragment.Context.ParseOption).Render()
		convert(fragment)
		after := render.NewJSONRenderer(fragment, luteEngine.RenderOptions, fragment.Context.ParseOption).Render()
		rich := *cell.TableCellRich
		if !bytes.Equal(before, after) {
			if rich.Content, err = av.RenderTableCellRich(fragment); err != nil {
				return ast.WalkStop
			}
		}
		updates[cell] = &rich
		return ast.WalkSkipChildren
	})
	if err != nil {
		return
	}
	// 通用转换只处理文档正文，单元格投影在富文本源转换成功后统一生成。
	for cell := range updates {
		for cell.FirstChild != nil {
			cell.FirstChild.Unlink()
		}
	}
	convert(tree)
	for cell, rich := range updates {
		cell.TableCellRich = rich
	}
	return treenode.RefreshTableCellRichProjection(tree.Root)
}
