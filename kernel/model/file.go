// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"os"
	"path"
	"path/filepath"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/88250/go-humanize"
	"github.com/88250/gulu"
	"github.com/88250/lute"
	"github.com/88250/lute/ast"
	"github.com/88250/lute/html"
	"github.com/88250/lute/parse"
	util2 "github.com/88250/lute/util"
	"github.com/siyuan-note/filelock"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/riff"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/cache"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/search"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/task"
	"github.com/siyuan-note/siyuan/kernel/templatehttp"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

type File struct {
	Path             string `json:"path"`
	Name             string `json:"name"` // 标题，即 ial["title"]
	TitleEmpty       bool   `json:"titleEmpty,omitempty"`
	TitleFormat      string `json:"titleFormat,omitempty"`
	TitleRevision    string `json:"titleRevision,omitempty"`
	SpecTooNew       bool   `json:"specTooNew,omitempty"` // 源版本高于当前版本，标题等属性仅来自占位读取
	Icon             string `json:"icon"`
	Name1            string `json:"name1"` // 命名，即 ial["name"]
	Alias            string `json:"alias"`
	Memo             string `json:"memo"`
	Bookmark         string `json:"bookmark"`
	ID               string `json:"id"`
	Count            int    `json:"count"`
	Size             uint64 `json:"size"`
	HSize            string `json:"hSize"`
	Mtime            int64  `json:"mtime"`
	CTime            int64  `json:"ctime"`
	HMtime           string `json:"hMtime"`
	HCtime           string `json:"hCtime"`
	Sort             int    `json:"sort"`
	SubFileCount     int    `json:"subFileCount"`
	ChildrenSortMode *int   `json:"childrenSortMode"`

	NewFlashcardCount int `json:"newFlashcardCount"`
	DueFlashcardCount int `json:"dueFlashcardCount"`
	FlashcardCount    int `json:"flashcardCount"`
}

func (box *Box) docFromFileInfo(fileInfo *FileInfo, ial map[string]string) *File {
	ret := newDocTreeFile(fileInfo, ial)
	if ret != nil {
		box.hydrateDocTreeFile(ret)
	}
	return ret
}

func newDocTreeFile(fileInfo *FileInfo, ial map[string]string) (ret *File) {
	// 文档路径以根块 ID 命名，使用路径 ID 避免异常文档属性导致越界或返回错误的文档 ID。
	pathID := util.GetTreeID(fileInfo.path)
	if !ast.IsNodeIDPattern(pathID) {
		logging.LogWarnf("invalid document path ID in file [%s]", fileInfo.path)
		return nil
	}
	if ialID := ial["id"]; ialID != pathID {
		logging.LogWarnf("document ID [%s] does not match path ID [%s], use path ID", ialID, pathID)
	}

	ret = &File{}
	ret.Path = fileInfo.path
	ret.Size = uint64(fileInfo.size)
	ret.Name = ial["title"]
	ret.TitleEmpty = ial[NodeAttrTitleEmpty] == "true"
	if icon, ok := util.FilterIconValue(ial["icon"]); ok {
		ret.Icon = icon
	}
	ret.ID = pathID
	ret.Name1 = ial["name"]
	ret.Alias = ial["alias"]
	ret.Memo = ial["memo"]
	ret.Bookmark = ial["bookmark"]
	ret.ChildrenSortMode = docSortModeFromIAL(ial)
	t, _ := time.ParseInLocation("20060102150405", ret.ID[:14], time.Local)
	ret.CTime = t.Unix()

	mTime := t
	if updated := ial["updated"]; "" != updated {
		if updatedTime, err := time.ParseInLocation("20060102150405", updated, time.Local); err == nil {
			mTime = updatedTime
		}
	}

	ret.Mtime = mTime.Unix()
	return
}

func (box *Box) hydrateDocTreeFile(file *File) {
	if metadata, err := treenode.GetDocumentMetadata(box.ID, file.ID); err == nil {
		file.TitleFormat = metadata.Title.Format
		file.TitleRevision = metadata.SourceRevision
		if metadata.Title.Format == "plain" {
			file.TitleRevision = treenode.DocumentRevision(metadata.Title)
		}
	}
	created, updated := time.Unix(file.CTime, 0), time.Unix(file.Mtime, 0)
	if zeroTime := (time.Time{}); file.CTime == zeroTime.Unix() {
		created = zeroTime
		if file.Mtime == file.CTime {
			updated = zeroTime
		}
	}
	file.HCtime = created.Format("2006-01-02 15:04:05") + ", " + util.HumanizeTime(created, Conf.Lang)
	file.HMtime = updated.Format("2006-01-02 15:04:05") + ", " + util.HumanizeTime(updated, Conf.Lang)
	file.HSize = humanize.BytesCustomCeil(file.Size, 2)
}

const DocSortModeAttr = "custom-sy-subdoc-sort-mode"

func IsValidDocSortMode(sortMode int) bool {
	return util.SortModeNameASC <= sortMode && sortMode <= util.SortModeSubDocCountDESC
}

func docSortModeFromIAL(ial map[string]string) *int {
	value := ial[DocSortModeAttr]
	if "" == value {
		return nil
	}
	sortMode, err := strconv.Atoi(value)
	if nil != err || !IsValidDocSortMode(sortMode) {
		return nil
	}
	return &sortMode
}

// docIALWithSpec 返回属性并标记源版本是否高于当前版本。
// 版本过新的属性只用于文档树占位展示，调用方不得写回、缓存或据此修复源。
func (box *Box) docIALWithSpec(p string) (ret map[string]string, specTooNew bool) {
	name := strings.ToLower(filepath.Base(p))
	if !strings.HasSuffix(name, ".sy") {
		return nil, false
	}

	if _, err := box.validateBoxPath(p); err != nil {
		return nil, false
	}

	if IsEncryptedBox(box.ID) {
		HoldBoxReadLock(box.ID)
		defer ReleaseBoxReadLock(box.ID)
		if _, err := GetDEKIfUnlocked(box.ID); err != nil {
			return nil, false
		}
	}

	ret = cache.GetDocIALInBox(p, box.ID)
	if nil != ret {
		return ret, false
	}

	filePath := filepath.Join(util.DataDir, box.ID, p)
	var readErr error
	ret, readErr = filesys.DocIAL(filePath)
	if errors.Is(readErr, treenode.ErrSpecTooNew) {
		// 不写入缓存：升级后的进程需要重新判定版本，不能沿用占位属性。
		if 1 > len(ret) {
			logging.LogWarnf("read document properties [%s] failed: %s", filePath, readErr)
			return nil, true
		}
		return ret, true
	}
	if readErr != nil && !errors.Is(readErr, filesys.ErrInvalidDocIAL) {
		if !errors.Is(readErr, os.ErrNotExist) {
			logging.LogWarnf("read document properties [%s] failed: %s", filePath, readErr)
		}
		return nil, false
	}
	if 1 > len(ret) {
		// 目录枚举后文档可能已被删除，不将不存在的文件视为损坏。
		if _, statErr := os.Stat(filePath); errors.Is(statErr, os.ErrNotExist) {
			return nil, false
		}
		// 加密笔记本的 .sy 解密失败（DEK 未缓存或 box 未解锁）时不应视为损坏，
		// 否则文件会被 moveCorruptedData 移走导致数据丢失。
		// 使用解析后的文件路径反查实际 boxID（可能因 symlink 或路径穿越指向加密 box）
		actualBoxID := util.BoxIDFromDataPath(filePath)
		if (actualBoxID != "" && IsEncryptedBox(actualBoxID)) || IsEncryptedBox(box.ID) {
			logging.LogWarnf("properties not found in encrypted file [%s], skip moveCorruptedData", filePath)
			return nil, false
		}
		logging.LogWarnf("properties not found in file [%s]", filePath)
		box.moveCorruptedData(filePath)
		return nil, false
	}
	cache.PutDocIALInBox(p, box.ID, ret)
	return ret, false
}

// docIAL 只返回当前版本可完整读取的属性；需要为更新版本的文档占位时使用 docIALWithSpec。
func (box *Box) docIAL(p string) (ret map[string]string) {
	ret, specTooNew := box.docIALWithSpec(p)
	if specTooNew {
		return nil
	}
	return
}

func (box *Box) moveCorruptedData(filePath string) {
	if _, err := os.Stat(filePath); errors.Is(err, os.ErrNotExist) {
		return
	}
	backupRoot := filepath.Join(util.WorkspaceDir, "corrupted")
	if err := os.MkdirAll(backupRoot, 0755); err != nil {
		logging.LogErrorf("create corrupted data directory failed: %s", err)
		return
	}
	// Reserve a distinct directory atomically, including for repeated quarantines of the same path.
	backupDir, err := os.MkdirTemp(backupRoot, time.Now().Format("2006-01-02-150405")+"-doc-")
	if err != nil {
		logging.LogErrorf("reserve corrupted data backup failed: %s", err)
		return
	}
	base := filepath.Base(filePath)
	to := filepath.Join(backupDir, box.ID, base)
	if copyErr := filelock.Copy(filePath, to); nil != copyErr {
		// 属性读取与备份之间发生删除时，无需再备份源文件。
		if _, statErr := os.Stat(filePath); errors.Is(copyErr, os.ErrNotExist) && errors.Is(statErr, os.ErrNotExist) {
			return
		}
		logging.LogErrorf("copy corrupted data file [%s] failed: %s", filePath, copyErr)
		return
	}
	if removeErr := filelock.Remove(filePath); nil != removeErr {
		logging.LogErrorf("remove corrupted data file [%s] failed: %s", filePath, removeErr)
		return
	}
	logging.LogWarnf("moved corrupted data file [%s] to [%s]", filePath, to)
}

func SearchDocs(keyword string, flashcard bool, excludeIDs []string) (ret []map[string]string) {
	ret, _ = SearchDocsWithLimitInfo(keyword, flashcard, excludeIDs)
	return
}

// SearchDocsWithLimitInfo 搜索文档，并返回是否还有因搜索结果数上限而未列出的文档。
func SearchDocsWithLimitInfo(keyword string, flashcard bool, excludeIDs []string) (ret []map[string]string, hasMore bool) {
	confSearchSnapshot := Conf.LoadSearch()

	ret = []map[string]string{}
	var results []searchDocResult

	var deck *riff.Deck
	var deckBlockIDs []string
	if flashcard {
		deck = Decks[builtinDeckID]
		if nil == deck {
			return
		}

		deckBlockIDs = deck.GetBlockIDs()
	}

	openedBoxes := Conf.GetOpenedBoxes()
	boxes := map[string]*Box{}
	for _, box := range openedBoxes {
		if flashcard && IsEncryptedBox(box.ID) {
			continue
		}
		boxes[box.ID] = box
	}
	queryRootBlocks := func(condition, exactKeyword string, limit int, args ...any) (ret []*sql.Block) {
		seen := map[string]struct{}{}
		appendBlocks := func(blocks []*sql.Block) {
			for _, block := range blocks {
				if block == nil {
					continue
				}
				key := block.Box + "\x00" + block.ID
				if _, exists := seen[key]; exists {
					continue
				}
				seen[key] = struct{}{}
				ret = append(ret, block)
				if len(ret) >= limit {
					return
				}
			}
		}
		appendBlocks(sql.QueryRootBlockByCondition(condition, exactKeyword, confSearchSnapshot.CaseSensitive, limit, args...))
		if len(ret) >= limit {
			return ret[:limit]
		}
		for boxID := range boxes {
			if !IsEncryptedBox(boxID) {
				continue
			}
			appendBlocks(sql.QueryRootBlockByConditionInBox(condition, exactKeyword, confSearchSnapshot.CaseSensitive, limit-len(ret), boxID, args...))
			if len(ret) >= limit {
				break
			}
		}
		return
	}

	keyword = strings.TrimSpace(keyword)

	var rootBlocks []*sql.Block
	if ast.IsNodeIDPattern(keyword) {
		rootBlocks = queryRootBlocks("id = ?", keyword, 1, keyword)
	} else {
		keywords := strings.Fields(keyword)
		if 0 < len(keywords) {
			for _, box := range boxes {
				if containsSearchDocKeyword(box.Name, keywords, confSearchSnapshot.CaseSensitive) {
					data := map[string]string{"path": "/", "hPath": box.Name + "/", "title": box.Name, "box": box.ID, "boxIcon": box.Icon}
					if flashcard {
						newFlashcardCount, dueFlashcardCount, flashcardCount := countBoxFlashcard(box.ID, deck, deckBlockIDs)
						if 1 > flashcardCount {
							continue
						}
						data["newFlashcardCount"] = strconv.Itoa(newFlashcardCount)
						data["dueFlashcardCount"] = strconv.Itoa(dueFlashcardCount)
						data["flashcardCount"] = strconv.Itoa(flashcardCount)
					}
					results = append(results, searchDocResult{data: data, exact: isExactSearchDocMatch(box.Name, keyword, confSearchSnapshot.CaseSensitive)})
				}
			}

			condition, args := buildSearchDocsCondition(keywords, excludeIDs, confSearchSnapshot)
			// 不显示的笔记本文档不占用结果数，多查一篇用于判断是否还有更多文档
			boxDocFilter, boxDocArgs := buildRootIDExclusionFilter(hiddenBoxDocRootIDs())
			args = append(args, boxDocArgs...)
			rootBlocks = queryRootBlocks(condition+boxDocFilter, keyword, confSearchSnapshot.Limit+1, args...)
			if hasMore = len(rootBlocks) > confSearchSnapshot.Limit; hasMore {
				rootBlocks = rootBlocks[:confSearchSnapshot.Limit]
			}
		} else {
			for _, box := range boxes {
				data := map[string]string{"path": "/", "hPath": box.Name + "/", "title": box.Name, "box": box.ID, "boxIcon": box.Icon}
				if flashcard {
					newFlashcardCount, dueFlashcardCount, flashcardCount := countBoxFlashcard(box.ID, deck, deckBlockIDs)
					if 1 > flashcardCount {
						continue
					}
					data["newFlashcardCount"] = strconv.Itoa(newFlashcardCount)
					data["dueFlashcardCount"] = strconv.Itoa(dueFlashcardCount)
					data["flashcardCount"] = strconv.Itoa(flashcardCount)
				}
				results = append(results, searchDocResult{data: data})
			}
		}
	}

	for _, rootBlock := range rootBlocks {
		b := boxes[rootBlock.Box]
		if nil == b {
			continue
		}
		if !IsBoxDocEnabled() && IsBoxDoc(rootBlock.Box, rootBlock.RootID) {
			continue
		}
		hPath := b.Name + rootBlock.HPath
		data := map[string]string{"path": rootBlock.Path, "hPath": hPath, "box": rootBlock.Box, "boxIcon": b.Icon,
			"title": html.UnescapeString(rootBlock.Content), "name": rootBlock.Name, "alias": rootBlock.Alias}
		if flashcard {
			newFlashcardCount, dueFlashcardCount, flashcardCount := countTreeFlashcard(rootBlock.ID, deck, deckBlockIDs)
			if 1 > flashcardCount {
				continue
			}
			data["newFlashcardCount"] = strconv.Itoa(newFlashcardCount)
			data["dueFlashcardCount"] = strconv.Itoa(dueFlashcardCount)
			data["flashcardCount"] = strconv.Itoa(flashcardCount)
		}
		results = append(results, searchDocResult{data: data, exact: isExactSearchDocBlockMatch(rootBlock, keyword, confSearchSnapshot.CaseSensitive)})
	}

	sortSearchDocResults(results)
	for _, result := range results {
		ret = append(ret, result.data)
	}
	return
}

func sortSearchDocResults(results []searchDocResult) {
	sort.SliceStable(results, func(i, j int) bool {
		if results[i].exact != results[j].exact {
			return results[i].exact
		}
		return results[i].data["hPath"] < results[j].data["hPath"]
	})
}

type searchDocResult struct {
	data  map[string]string
	exact bool
}

func containsSearchDocKeyword(value string, keywords []string, caseSensitive bool) bool {
	if !caseSensitive {
		value = search.FoldCase(value)
	}
	for _, keyword := range keywords {
		if !caseSensitive {
			keyword = search.FoldCase(keyword)
		}
		if strings.Contains(value, keyword) {
			return true
		}
	}
	return false
}

func isExactSearchDocMatch(value, keyword string, caseSensitive bool) bool {
	if caseSensitive {
		return value == keyword
	}
	return strings.EqualFold(value, keyword)
}

func isExactSearchDocBlockMatch(block *sql.Block, keyword string, caseSensitive bool) bool {
	if isExactSearchDocMatch(block.Content, keyword, caseSensitive) || isExactSearchDocMatch(block.Name, keyword, caseSensitive) {
		return true
	}
	if "" != keyword && !strings.Contains(keyword, ",") {
		for alias := range strings.SplitSeq(block.Alias, ",") {
			if isExactSearchDocMatch(alias, keyword, caseSensitive) {
				return true
			}
		}
	}
	return false
}

func buildSearchDocsCondition(keywords, excludeIDs []string, settings *conf.Search) (condition string, args []any) {
	fields := []string{"hpath"}
	if settings.Name {
		fields = append(fields, "name")
	}
	if settings.Alias {
		fields = append(fields, "alias")
	}
	if settings.Memo {
		fields = append(fields, "memo")
	}
	if !settings.CaseSensitive {
		for i, field := range fields {
			fields[i] = "search_casefold(COALESCE(" + field + ", ''))"
		}
	}

	var ret strings.Builder
	for i, keyword := range keywords {
		if i > 0 {
			ret.WriteString(" AND ")
		}
		if !settings.CaseSensitive {
			keyword = search.FoldCase(keyword)
		}
		ret.WriteByte('(')
		for j, field := range fields {
			if j > 0 {
				ret.WriteString(" OR ")
			}
			ret.WriteString("instr(" + field + ", ?) > 0")
			args = append(args, keyword)
		}
		ret.WriteByte(')')
	}
	for _, excludeID := range excludeIDs {
		ret.WriteString(" AND path NOT LIKE ? ESCAPE '\\'")
		args = append(args, "%"+escapeSearchDocLikePattern(excludeID)+"%")
	}
	return ret.String(), args
}

func escapeSearchDocLikePattern(s string) string {
	var ret strings.Builder
	ret.Grow(len(s))
	for _, r := range s {
		if '%' == r || '_' == r || '\\' == r {
			ret.WriteRune('\\')
		}
		ret.WriteRune(r)
	}
	return ret.String()
}

type FileInfo struct {
	path  string
	name  string
	size  int64
	isdir bool
}

// ResolveDocTreeSortMode 按当前父文档、最近祖先文档、笔记本和全局配置的顺序解析子文档排序方式。
func ResolveDocTreeSortMode(boxID, listPath string) (sortMode int, err error) {
	box := Conf.Box(boxID)
	if nil == box {
		return 0, errors.New(Conf.Language(0))
	}

	normalized, err := box.validateBoxPath(listPath)
	if nil != err {
		return 0, err
	}
	normalized = filepath.ToSlash(normalized)
	if "" != normalized {
		docPath := "/" + strings.TrimPrefix(path.Clean("/"+normalized), "/")
		if !strings.HasSuffix(docPath, ".sy") {
			docPath += ".sy"
		}

		for "" != docPath && !IsBoxDocPath(boxID, docPath) {
			// 仅探测确实存在的文档，避免将同步中的临时缺失误判为损坏数据。
			if box.Exist(docPath) {
				if declared := docSortModeFromIAL(box.docIAL(docPath)); nil != declared {
					return *declared, nil
				}
			}

			docDir := strings.TrimSuffix(docPath, ".sy")
			parentDir := path.Dir(docDir)
			if "/" == parentDir || "." == parentDir {
				break
			}
			docPath = parentDir + ".sy"
		}
	}

	sortMode = Conf.FileTree.Load().Sort
	boxConf := box.GetConf()
	if util.SortModeFileTree != boxConf.SortMode {
		sortMode = boxConf.SortMode
	}
	return
}

func ListDocTree(boxID, listPath string, sortMode int, flashcard, showHidden bool, maxListCount int) (ret []*File, totals int, err error) {
	return ListDocTreePage(boxID, listPath, sortMode, flashcard, showHidden, 0, maxListCount)
}

// ListDocTreePage 在过滤隐藏文档并排序后分页，只补全本页文档的引用数等信息。
func ListDocTreePage(boxID, listPath string, sortMode int, flashcard, showHidden bool, offset, maxListCount int) (ret []*File, totals int, err error) {
	//os.MkdirAll("pprof", 0755)
	//cpuProfile, _ := os.Create("pprof/cpu_profile_list_doc_tree")
	//pprof.StartCPUProfile(cpuProfile)
	//defer pprof.StopCPUProfile()

	ret = []*File{}
	if flashcard && IsEncryptedBox(boxID) {
		return nil, 0, errors.New(Conf.Language(393))
	}

	var deck *riff.Deck
	var deckBlockIDs []string
	if flashcard {
		deck = Decks[builtinDeckID]
		if nil == deck {
			return
		}

		deckBlockIDs = deck.GetBlockIDs()
	}

	box := Conf.Box(boxID)
	if nil == box {
		return nil, 0, errors.New(Conf.Language(0))
	}

	if util.SortModeUnassigned == sortMode {
		if sortMode, err = ResolveDocTreeSortMode(boxID, listPath); nil != err {
			return
		}
	}

	var files []*FileInfo
	start := time.Now()
	files, totals, err = box.Ls(listPath)
	if err != nil {
		return
	}
	elapsed := time.Since(start).Milliseconds()
	if 100 < elapsed {
		logging.LogWarnf("ls elapsed [%dms]", elapsed)
	}

	start = time.Now()
	sortBySubDocCount := sortMode == util.SortModeSubDocCountASC || sortMode == util.SortModeSubDocCountDESC
	directories := make(map[string]struct{})
	for _, file := range files {
		if file.isdir {
			directories[strings.TrimSuffix(file.path, "/")] = struct{}{}
		}
	}
	var docs []*File
	for _, file := range files {
		if "/" == listPath && box.ID == util.GetTreeID(file.path) {
			continue
		}
		if file.isdir {
			if !ast.IsNodeIDPattern(file.name) {
				continue
			}

			parentDocPath := strings.TrimSuffix(file.path, "/") + ".sy"
			parentDocFile := box.Stat(parentDocPath)
			if nil == parentDocFile {
				continue
			}
			if ial, specTooNew := box.docIALWithSpec(parentDocPath); nil != ial {
				if !showHidden && "true" == ial[DocHiddenAttr] {
					continue
				}

				doc := newDocTreeFile(parentDocFile, ial)
				if nil == doc {
					continue
				}
				doc.SpecTooNew = specTooNew
				if specTooNew && "" == doc.Name {
					doc.TitleEmpty = true
				}
				if sortBySubDocCount {
					doc.SubFileCount, _ = visibleDocCount(box.ID, file.path, box.docIAL, nil)
				}

				if flashcard {
					rootID := util.GetTreeID(parentDocPath)
					newFlashcardCount, dueFlashcardCount, flashcardCount := countTreeFlashcard(rootID, deck, deckBlockIDs)
					if 0 < flashcardCount {
						doc.NewFlashcardCount = newFlashcardCount
						doc.DueFlashcardCount = dueFlashcardCount
						doc.FlashcardCount = flashcardCount
						docs = append(docs, doc)
					}
				} else {
					docs = append(docs, doc)
				}
			}

			continue
		} else {
			if strings.HasSuffix(file.name, ".sy") && !ast.IsNodeIDPattern(strings.TrimSuffix(file.name, ".sy")) {
				// 不以块 ID 命名的 .sy 文件不应该被加载到思源中 https://github.com/siyuan-note/siyuan/issues/16089
				continue
			}
		}

		if _, hasSubFolder := directories[strings.TrimSuffix(file.path, ".sy")]; hasSubFolder {
			continue
		}

		if ial, specTooNew := box.docIALWithSpec(file.path); nil != ial {
			if !showHidden && "true" == ial[DocHiddenAttr] {
				continue
			}

			doc := newDocTreeFile(file, ial)
			if nil == doc {
				continue
			}
			doc.SpecTooNew = specTooNew
			if specTooNew && "" == doc.Name {
				doc.TitleEmpty = true
			}

			if flashcard {
				rootID := util.GetTreeID(file.path)
				newFlashcardCount, dueFlashcardCount, flashcardCount := countTreeFlashcard(rootID, deck, deckBlockIDs)
				if 0 < flashcardCount {
					doc.NewFlashcardCount = newFlashcardCount
					doc.DueFlashcardCount = dueFlashcardCount
					doc.FlashcardCount = flashcardCount
					docs = append(docs, doc)
				}
			} else {
				docs = append(docs, doc)
			}
		}
	}
	elapsed = time.Since(start).Milliseconds()
	if 500 < elapsed {
		logging.LogWarnf("list doc tree [%s] build docs [%d] elapsed [%dms]", listPath, len(docs), elapsed)
	}

	sortByRefCount := sortMode == util.SortModeRefCountASC || sortMode == util.SortModeRefCountDESC
	if sortByRefCount {
		fillDocTreeRefCounts(docs)
	}

	start = time.Now()
	box.fillSort(&docs)
	sortDocTreeFiles(docs, sortMode)
	totals = len(docs)
	offset = min(max(offset, 0), totals)
	count := min(max(maxListCount, 0), totals-offset)
	ret = append(ret, docs[offset:offset+count]...)
	elapsed = time.Since(start).Milliseconds()
	if 200 < elapsed {
		logging.LogInfof("sort docs elapsed [%dms]", elapsed)
	}
	if !sortByRefCount {
		fillDocTreeRefCounts(ret)
	}
	for _, doc := range ret {
		box.hydrateDocTreeFile(doc)
		if !sortBySubDocCount {
			dir := strings.TrimSuffix(doc.Path, ".sy")
			if _, hasChildren := directories[dir]; hasChildren {
				doc.SubFileCount, _ = visibleDocCount(box.ID, dir+"/", box.docIAL, nil)
			}
		}
	}
	return
}

func fillDocTreeRefCounts(docs []*File) {
	start := time.Now()
	ids := make([]string, 0, len(docs))
	for _, doc := range docs {
		ids = append(ids, doc.ID)
	}
	refCount := sql.QueryRootBlockRefCounts(ids)
	for _, doc := range docs {
		doc.Count = refCount[doc.ID]
	}
	if elapsed := time.Since(start).Milliseconds(); 500 < elapsed {
		logging.LogWarnf("query root block ref count elapsed [%dms]", elapsed)
	}
}

func GetDoc(startID, endID, id string, index int, query string, queryTypes, querySubTypes map[string]bool, queryMethod, mode int, size int, isBacklink bool, originalRefBlockIDs map[string]string, highlight, includeDocInfo bool, publishDocAccess, publishRefAccess func(string, string) bool, publishBlocks ...*BlockDOMPublishAccess) (
	blockCount int, dom, parentID, parent2ID, rootID, typ string, eof, scroll bool, boxID, docPath string, isBacklinkExpand bool, keywords []string, headingNumbers map[string]string, docInfo *BlockInfo, err error) {
	return GetDocInBox(startID, endID, id, index, query, queryTypes, querySubTypes, queryMethod, mode, size, isBacklink, originalRefBlockIDs, highlight, includeDocInfo, "", publishDocAccess, publishRefAccess, publishBlocks...)
}

// GetDocInBox 与 GetDoc 一致，但按 boxID 路由到加密 db 或全局 db。
// 加密笔记本打开文档时传入 boxID，blocktree/content 查询走加密 db；boxID 为空时 fall-through 全局 db。
func GetDocInBox(startID, endID, id string, index int, query string, queryTypes, querySubTypes map[string]bool, queryMethod, mode int, size int, isBacklink bool, originalRefBlockIDs map[string]string, highlight, includeDocInfo bool, boxID string, publishDocAccess, publishRefAccess func(string, string) bool, publishBlocks ...*BlockDOMPublishAccess) (
	blockCount int, dom, parentID, parent2ID, rootID, typ string, eof, scroll bool, boxIDOut, docPath string, isBacklinkExpand bool, keywords []string, headingNumbers map[string]string, docInfo *BlockInfo, err error) {
	timing := util.BeginPerformance("document.load")
	defer func() {
		timing.Count("blocks", int64(blockCount))
		timing.Finish()
	}()
	confEditorSnapshot := Conf.LoadEditor()

	//os.MkdirAll("pprof", 0755)
	//cpuProfile, _ := os.Create("pprof/GetDoc")
	//pprof.StartCPUProfile(cpuProfile)
	//defer pprof.StopCPUProfile()

	timing.Stage("wait_transactions")

	inputIndex := index
	tree, err := loadDocumentAtTransactionBoundary(id, boxID, timing)
	if err != nil {
		if errors.Is(err, ErrBlockNotFound) {
			if 0 == mode {
				err = ErrTreeNotFound // 初始化打开文档时如果找不到则关闭编辑器
			}
		}
		return
	}
	if nil == tree {
		err = ErrBlockNotFound
		return
	}
	if publishDocAccess != nil && !publishDocAccess(tree.Box, tree.Path) {
		err = ErrBlockNotFound
		if 0 == mode {
			err = ErrTreeNotFound
		}
		return
	}
	var blockAccess *BlockDOMPublishAccess
	if len(publishBlocks) > 0 {
		blockAccess = publishBlocks[0]
	}
	if blockAccess != nil {
		if target := treenode.GetNodeInTree(tree, id); target != nil && !blockAccess.allowsNode(target) {
			err = ErrBlockNotFound
			if mode == 0 {
				err = ErrTreeNotFound
			}
			return
		}
		blockAccess.removeDeniedDescendants(tree.Root)
	}
	if includeDocInfo {
		docInfo = getDocInfoByTree(tree.Root.ID, tree)
	}

	timing.Stage("locate")
	luteEngine := NewLute()
	node := treenode.GetNodeInTree(tree, id)
	if nil == node {
		// Unable to open the doc when the block pointed by the scroll position does not exist https://github.com/siyuan-note/siyuan/issues/9030
		node = treenode.GetNodeInTree(tree, tree.Root.ID)
		if nil == node {
			err = ErrBlockNotFound
			return
		}
	}

	located := false
	isDoc := ast.NodeDocument == node.Type
	isHeading := ast.NodeHeading == node.Type

	boxIDOut = node.Box
	docPath = node.Path
	if isDoc {
		if node.FirstChild == nil {
			rootID, parentID, parent2ID, typ, eof = node.ID, node.ID, node.ID, ast.NodeDocument.String(), true
			return
		}
		if 4 == mode { // 加载文档末尾
			node = node.LastChild
			located = true
			// 重新计算 index
			ast.Walk(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
				if !entering {
					return ast.WalkContinue
				}

				index++
				return ast.WalkContinue
			})
		} else {
			node = node.FirstChild
		}
		typ = ast.NodeDocument.String()
		idx := 0
		if 0 < index {
			ast.Walk(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
				if !entering || !n.IsChildBlockOf(tree.Root, 1) {
					return ast.WalkContinue
				}

				idx++
				if index == idx {
					node = n.DocChild()
					if parentFoldedHeading := treenode.GetParentFoldedHeading(node); nil != parentFoldedHeading {
						// 加载到折叠标题下方块的话需要回溯到上方标题块
						node = parentFoldedHeading
					}
					located = true
					return ast.WalkStop
				}
				return ast.WalkContinue
			})
		}
	} else {
		if 0 == index && 0 != mode {
			// 非文档且没有指定 index 时需要计算 index
			ast.Walk(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
				if !entering {
					return ast.WalkContinue
				}

				index++
				if id == n.ID {
					node = n.DocChild()
					located = true
					return ast.WalkStop
				}
				return ast.WalkContinue
			})
		}
	}

	if 1 < index && !located {
		count := 0
		ast.Walk(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
			if !entering {
				return ast.WalkContinue
			}

			count++
			if index == count {
				node = n.DocChild()
				return ast.WalkStop
			}
			return ast.WalkContinue
		})
	}

	blockCount = tree.DocBlockCount()
	if shouldReturnHeadingNumbers(mode, isBacklink) {
		headingNumbers = map[string]string{}
		if headingNumberEnabled(tree, confEditorSnapshot.HeadingNumber) {
			headingNumbers = headingNumberLabels(tree, confEditorSnapshot.HeadingNumberFormat)
		}
	}
	if ast.NodeDocument == node.Type {
		parentID = node.ID
		parent2ID = parentID
	} else {
		parentID = node.Parent.ID
		parent2ID = parentID
		tmp := node
		if ast.NodeListItem == node.Type || ast.NodeMindmapItem == node.Type {
			// 列表项聚焦返回和面包屑保持一致 https://github.com/siyuan-note/siyuan/issues/4914
			tmp = node.Parent
		}
		if headingParent := treenode.HeadingParent(tmp); nil != headingParent {
			parent2ID = headingParent.ID
		}
	}
	rootID = tree.Root.ID
	if !isDoc {
		typ = node.Type.String()
	}

	// 判断是否需要显示动态加载滚动条 https://github.com/siyuan-note/siyuan/issues/7693
	childCount := 0
	ast.Walk(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
		if !entering {
			return ast.WalkContinue
		}

		if 1 > childCount {
			childCount = 1
		} else {
			childCount += treenode.CountBlockNodes(n)
		}

		if childCount > Conf.Editor.Load().DynamicLoadBlocks {
			scroll = true
			return ast.WalkStop
		}
		return ast.WalkContinue
	})

	folds := pageFolds{}
	var nodes []*ast.Node
	if isBacklink {
		// 引用计数浮窗请求，需要按照反链逻辑组装 https://github.com/siyuan-note/siyuan/issues/6853
		nodes, isBacklinkExpand = getBacklinkRenderNodes(node, originalRefBlockIDs)
	} else {
		// 如果同时存在 startID 和 endID，并且是动态加载的情况，则只加载 startID 和 endID 之间的块 [startID, endID]
		if "" != startID && "" != endID && scroll {
			nodes, eof = folds.loadNodesByStartEnd(tree, startID, endID)
			if 1 > len(nodes) {
				// 按 mode 加载兜底
				nodes, eof = folds.loadNodesByMode(node, inputIndex, mode, size, isDoc, isHeading)
			} else {
				// 文档块没有指定 index 时需要计算 index，否则初次打开文档时 node-index 会为 0，导致首次 Ctrl+Home 无法回到顶部
				ast.Walk(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
					if !entering {
						return ast.WalkContinue
					}

					index++
					if nodes[0].ID == n.ID {
						return ast.WalkStop
					}
					return ast.WalkContinue
				})
			}
		} else {
			nodes, eof = folds.loadNodesByMode(node, inputIndex, mode, size, isDoc, isHeading)
		}
	}

	refCount := sql.QueryRootChildrenRefCountInBox(rootID, boxID)
	virtualBlockRefKeywords := getBlockVirtualRefKeywords(tree.Root, tree.Box)
	virtualRefCounts := refCount
	if publishRefAccess != nil {
		virtualBlockRefKeywords = sql.FilterVirtualRefKeywordsByAccess(virtualBlockRefKeywords, boxID, publishRefAccess)
		virtualRefCounts = nil
	}

	subTree := &parse.Tree{ID: rootID, Root: &ast.Node{Type: ast.NodeDocument}, Marks: tree.Marks}

	query = filterQueryInvisibleChars(query)
	if "" != query && (0 == queryMethod || 1 == queryMethod || 3 == queryMethod) { // 只有关键字、查询语法和正则表达式搜索支持高亮
		typeFilter := buildTypeFilter(queryTypes, querySubTypes)
		switch queryMethod {
		case 0:
			query = stringQuery(query)
			keywords = highlightByFTSInBox(query, typeFilter, rootID, boxID, blockAccess)
		case 1:
			keywords = highlightByFTSInBox(query, typeFilter, rootID, boxID, blockAccess)
		case 3:
			keywords = highlightByRegexpInBox(query, typeFilter, rootID, boxID, blockAccess)
		}
	}

	existKeywords := 0 < len(keywords)
	// 必须在 AppendChild 搬移节点之前按原始兄弟链确定可见性。
	nodes = folds.visibleNodes(nodes, mode, isDoc, id)
	for _, n := range nodes {
		var unlinks []*ast.Node

		// 一次正向扫描收集 n 子树内被折叠标题盖住的后代，避免逐块 O(N²) 回溯 IsInFoldedHeading
		foldHidden := map[*ast.Node]bool{}
		for _, h := range treenode.CollectFoldHiddenNodes(n) {
			foldHidden[h] = true
		}

		ast.Walk(n, func(n *ast.Node, entering bool) ast.WalkStatus {
			if !entering {
				return ast.WalkContinue
			}

			if n.IsBlock() {
				if foldHidden[n] {
					// 被嵌套折叠标题盖住的整棵子树剔除，无需继续递归其内部
					unlinks = append(unlinks, n)
					return ast.WalkSkipChildren
				}

				// 旧版 heading-fold 仅用于兼容读取，不能输出为块自身的折叠状态。
				treenode.ClearLegacyHeadingFold(n)

				if avs := n.IALAttr(av.NodeAttrNameAvs); "" != avs {
					// 填充属性视图角标 Display the database title on the block superscript https://github.com/siyuan-note/siyuan/issues/10545
					avNames := getAvNames(n.IALAttr(av.NodeAttrNameAvs))
					if "" != avNames {
						n.SetIALAttr(av.NodeAttrViewNames, avNames)
					}
				}

				if "" != n.ID {
					// 填充块引计数
					if cnt := refCount[n.ID]; 0 < cnt {
						n.SetIALAttr("refcount", strconv.Itoa(cnt))
					}
				}

				if blockAccess == nil && existKeywords && id == n.ID {
					inlines := n.ChildrenByType(ast.NodeTextMark)
					for _, inline := range inlines {
						if inline.IsTextMarkType("inline-memo") && util.ContainsSubStr(inline.TextMarkInlineMemoContent, keywords) {
							// 支持行级备注搜索定位 https://github.com/siyuan-note/siyuan/issues/13465
							keywords = append(keywords, inline.TextMarkTextContent)
						}
					}
				}
			} else {
				if highlight && existKeywords {
					hitBlock := false
					for p := n.Parent; nil != p; p = p.Parent {
						if p.ID == id {
							hitBlock = true
							break
						}
					}
					if hitBlock {
						if ast.NodeCodeBlockCode == n.Type && !treenode.IsChartCodeBlockCode(n) {
							// 支持代码块搜索定位 https://github.com/siyuan-note/siyuan/issues/5520
							code := string(n.Tokens)
							markedCode, matched := search.EncloseHighlightingRaw(code, keywords, search.SearchMarkLeft, search.SearchMarkRight, Conf.Search.Load().CaseSensitive, false)
							if matched {
								n.Tokens = gulu.Str.ToBytes(markedCode)
								return ast.WalkContinue
							}
						} else if markReplaceSpan(n, &unlinks, keywords, search.MarkDataType, luteEngine) {
							return ast.WalkContinue
						}
					}
				}

				if processVirtualRef(n, &unlinks, virtualBlockRefKeywords, virtualRefCounts, luteEngine) {
					return ast.WalkContinue
				}
			}
			return ast.WalkContinue
		})

		for _, unlink := range unlinks {
			unlink.Unlink()
		}

		subTree.Root.AppendChild(n)
	}

	luteEngine.RenderOptions.NodeIndexStart = index
	timing.Stage("render")
	if publishRefAccess == nil && !IsEncryptedBox(boxID) {
		rootID := ""
		if docInfo != nil {
			rootID = docInfo.RootID
		}
		if marker := fillFlashcardSourceMarkers([]*ast.Node{subTree.Root}, rootID); docInfo != nil {
			setDocFlashcardSourceMarker(docInfo, marker)
		}
	}
	if publishRefAccess != nil {
		clearPublishDOMMemos(subTree.Root)
	}
	dom = luteEngine.Tree2BlockDOM(subTree, luteEngine.RenderOptions, luteEngine.ParseOptions)

	if 1 > len(keywords) {
		keywords = []string{}
	}
	for i, keyword := range keywords {
		keyword = strings.TrimPrefix(keyword, "#")
		keyword = strings.TrimSuffix(keyword, "#")
		keywords[i] = keyword
	}
	keywords = gulu.Str.RemoveDuplicatedElem(keywords)
	return
}

// pageFolds 在一次加载中按父节点记录被同级折叠标题覆盖的块，供分页和渲染前过滤共用。
type pageFolds map[*ast.Node]map[*ast.Node]bool

func (folds pageFolds) hiddenSiblings(node *ast.Node) map[*ast.Node]bool {
	parent := node.Parent
	if parent == nil {
		return nil
	}
	if hidden, ok := folds[parent]; ok {
		return hidden
	}
	hidden := map[*ast.Node]bool{}
	var stack treenode.FoldHeadingStack
	for n := parent.FirstChild; n != nil; n = n.Next {
		stack.Enter(n)
		if stack.Hidden() {
			hidden[n] = true
		}
	}
	folds[parent] = hidden
	return hidden
}

func (folds pageFolds) visibleNodes(nodes []*ast.Node, mode int, isDoc bool, id string) []*ast.Node {
	// 聚焦和悬浮预览保留目标块，即使它位于折叠标题下。
	if mode == 0 && !isDoc {
		return nodes
	}
	return slices.DeleteFunc(nodes, func(n *ast.Node) bool {
		if !isDoc && n.ID == id {
			return false
		}
		if n.Parent != nil && n.Parent.Type == ast.NodeDocument {
			return folds.hiddenSiblings(n)[n]
		}
		// 容器内的块还可能被外层折叠标题覆盖。
		return treenode.IsInFoldedHeading(n, nil)
	})
}

func (folds pageFolds) loadNodesByStartEnd(tree *parse.Tree, startID, endID string) (nodes []*ast.Node, eof bool) {
	node := treenode.GetNodeInTree(tree, startID)
	if nil == node {
		return
	}

	hidden := folds.hiddenSiblings(node)
	nodes = append(nodes, node)
	for n := node.Next; nil != n; n = n.Next {
		if hidden[n] {
			continue
		}
		nodes = append(nodes, n)

		if n.ID == endID {
			if next := n.Next; nil == next {
				eof = true
			} else {
				eof = util2.IsDocIAL(n.Tokens) || util2.IsDocIAL(next.Tokens)
			}
			break
		}

		if len(nodes) >= Conf.Editor.Load().DynamicLoadBlocks {
			// 如果加载到指定数量的块则停止加载
			break
		}
	}
	return
}

func (folds pageFolds) loadNodesByMode(node *ast.Node, inputIndex, mode, size int, isDoc, isHeading bool) (nodes []*ast.Node, eof bool) {
	if 2 == mode /* 向下 */ {
		next := node.Next
		if ast.NodeHeading == node.Type && treenode.IsSelfFolded(node) {
			// 标题展开时进行动态加载导致重复内容 https://github.com/siyuan-note/siyuan/issues/4671
			// 这里要考虑折叠标题是最后一个块的情况
			if children := treenode.HeadingChildren(node); 0 < len(children) {
				next = children[len(children)-1].Next
			}
		}
		if nil == next {
			eof = true
		} else {
			eof = util2.IsDocIAL(node.Tokens) || util2.IsDocIAL(next.Tokens)
		}
	}

	var hidden map[*ast.Node]bool
	if mode != 0 || isDoc {
		hidden = folds.hiddenSiblings(node)
	}

	count := 0
	switch mode {
	case 0: // 仅加载当前 ID
		if node.Type == ast.NodeTabItem && node.ParentIs(ast.NodeTabs) {
			// 页签项依赖外层容器生成导航，聚焦和引用预览时保留完整页签组。
			nodes = append(nodes, node.Parent)
		} else {
			nodes = append(nodes, node)
		}
		if isDoc {
			for n := node.Next; nil != n; n = n.Next {
				if hidden[n] {
					continue
				}
				nodes = append(nodes, n)
				if 1 > count {
					count++
				} else {
					count += treenode.CountBlockNodes(n)
				}
				if size < count {
					break
				}
			}
		} else if isHeading {
			// 聚焦标题：先把当前标题入栈，自身 fold=1 时不摊开下方内容（与旧 IsInFoldedHeading(n, node) 一致）；
			// 未折叠时仍用栈省略更深嵌套折叠 https://github.com/siyuan-note/siyuan/issues/4997
			level := node.HeadingLevel
			var stack treenode.FoldHeadingStack
			stack.Enter(node)
			for n := node.Next; nil != n; n = n.Next {
				if ast.NodeHeading == n.Type && n.HeadingLevel <= level {
					break
				}
				stack.Enter(n)
				if stack.Hidden() {
					continue
				}
				nodes = append(nodes, n)
				count++
				if size < count {
					break
				}
			}
		}
	case 4: // Ctrl+End 跳转到末尾后向上加载
		for n := node; nil != n; n = n.Previous {
			if hidden[n] {
				continue
			}
			nodes = append(nodes, n)
			if 1 > count {
				count++
			} else {
				count += treenode.CountBlockNodes(n)
			}
			if size < count {
				break
			}
		}
		slices.Reverse(nodes)
		eof = true
	case 1: // 向上加载
		for n := node.Previous; /* 从上一个节点开始加载 */ nil != n; n = n.Previous {
			if hidden[n] {
				continue
			}
			nodes = append(nodes, n)
			if 1 > count {
				count++
			} else {
				count += treenode.CountBlockNodes(n)
			}
			if size < count {
				break
			}
		}
		slices.Reverse(nodes)
		eof = nil == node.Previous
	case 2: // 向下加载
		for n := node.Next; nil != n; n = n.Next {
			if hidden[n] {
				continue
			}
			nodes = append(nodes, n)
			if 1 > count {
				count++
			} else {
				count += treenode.CountBlockNodes(n)
			}
			if size < count {
				break
			}
		}
	case 3: // 上下都加载
		for n := node; nil != n; n = n.Previous {
			if hidden[n] {
				continue
			}
			nodes = append(nodes, n)
			if 1 > count {
				count++
			} else {
				count += treenode.CountBlockNodes(n)
			}
			if 0 < inputIndex {
				if 1 < count {
					break // 滑块指示器加载
				}
			} else {
				if size < count {
					break
				}
			}
		}
		slices.Reverse(nodes)
		if size/2 < count {
			size = size / 2
		} else {
			size = size - count
		}
		count = 0
		for n := node.Next; nil != n; n = n.Next {
			if hidden[n] {
				continue
			}
			nodes = append(nodes, n)
			if 1 > count {
				count++
			} else {
				count += treenode.CountBlockNodes(n)
			}
			if 0 < inputIndex {
				if size < count {
					break
				}
			} else {
				if size < count {
					break
				}
			}
		}
	}
	return
}

func writeTreeUpsertQueue(tree *parse.Tree) (err error) {
	return writeTreeUpsertQueueWithChanges(tree, nil)
}

func writeTreeUpsertQueueWithChanges(tree *parse.Tree, changes *sql.TreeIndexChanges) (err error) {
	return writeTreeUpsertQueueWithPreflight(tree, changes, nil)
}

func writeTreeUpsertQueueWithPreflight(tree *parse.Tree, changes *sql.TreeIndexChanges, preflight func() error) (err error) {
	isNew := !filelock.IsExist(filepath.Join(util.DataDir, tree.Box, tree.Path))
	size, err := filesys.WriteTreeWithPreflight(tree, preflight)
	if err != nil {
		return
	}
	sql.UpsertTreeQueueWithChanges(tree, changes)
	refreshDocInfoWithSize(tree, size)
	if isNew {
		refreshBoxDocInfo(tree)
	}
	return
}

func indexWriteTreeIndexQueue(tree *parse.Tree) (err error) {
	_, err = filesys.WriteTree(tree)
	if err != nil {
		return
	}
	treenode.IndexBlockTree(tree)
	sql.IndexTreeQueue(tree)
	return
}

func indexWriteTreeUpsertQueue(tree *parse.Tree) (err error) {
	if err = writeTreeUpsertQueue(tree); err != nil {
		return
	}
	treenode.UpsertBlockTree(tree)
	return
}

func renameWriteJSONQueue(tree *parse.Tree) (err error) {
	size, err := writeRenameDoc(tree)
	if err != nil {
		return
	}
	refreshDocInfoWithSize(tree, size)
	return
}

func DuplicateDoc(tree *parse.Tree) error {
	msgId := util.PushMsg(Conf.Language(116), 30000)
	defer util.PushClearMsg(msgId)

	isBoxDoc := IsBoxDoc(tree.Box, tree.ID)
	previousPath := tree.Path
	if err := resetTree(tree, "Duplicated", false); err != nil {
		return err
	}
	if isBoxDoc {
		removeBoxDocHiddenAttr(tree)
	}

	ast.Walk(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
		if !entering || !n.IsBlock() {
			return ast.WalkContinue
		}

		// 复制为副本时移除数据库绑定状态 https://github.com/siyuan-note/siyuan/issues/12294
		n.RemoveIALAttr(av.NodeAttrNameAvs)
		n.RemoveIALAttr(av.NodeAttrViewNames)
		n.RemoveIALAttrsByPrefix(av.NodeAttrViewStaticText)

		// 复制为副本时移除闪卡相关属性 https://github.com/siyuan-note/siyuan/issues/13987
		n.RemoveIALAttr(NodeAttrRiffDecks)

		return ast.WalkContinue
	})

	if err := performCreateDocTransaction(tree, true); err != nil {
		return err
	}
	box := Conf.Box(tree.Box)
	if nil != box {
		box.addSort(previousPath, tree.ID)
	}

	FlushTxQueue()
	arg := map[string]any{}
	arg["listDocTree"] = true
	PushCreate(box, tree.Path, arg)
	return nil
}

// 同步冲突副本需先落盘再参与排序，且不触发用户自动化。
func createTreeTxSync(tree *parse.Tree) error {
	transaction := &Transaction{DoOperations: []*Operation{{Action: "create", Tree: tree}}}
	return PerformTxSync(transaction)
}

var createDocLock = sync.Mutex{}

func CreateDocByMd(boxID, p, title, md string, sorts []string, arg map[string]any) (tree *parse.Tree, err error) {
	return createDocByMd(boxID, p, title, md, sorts, arg, false, false)
}

func CreateAgentDocByMd(boxID, p, title, md string) (tree *parse.Tree, err error) {
	return createDocByMd(boxID, p, title, md, nil, nil, false, strings.TrimSpace(md) != "")
}

// CreateDocByMdSync 同步创建 Markdown 文档并返回事务落盘错误，供成功后需要清理源数据的调用方使用。
func CreateDocByMdSync(boxID, p, title, md string, sorts []string, arg map[string]any) (tree *parse.Tree, err error) {
	return createDocByMd(boxID, p, title, md, sorts, arg, true, false)
}

func createDocByMd(boxID, p, title, md string, sorts []string, arg map[string]any, syncWrite, agentGenerated bool) (tree *parse.Tree, err error) {
	createDocLock.Lock()
	defer createDocLock.Unlock()

	box, err := getOpenedBox(boxID)
	if nil != err {
		return
	}
	sortTargetID, _ := arg["sortTargetID"].(string)
	sortPosition, _ := arg["sortPosition"].(string)
	if "" != sortTargetID {
		if "before" != sortPosition && "after" != sortPosition {
			return nil, fmt.Errorf("invalid sort position [%s]", sortPosition)
		}
		target := treenode.GetBlockTree(sortTargetID)
		if !isSortableDocument(target) || target.BoxID != boxID || path.Dir(target.Path) != path.Dir(p) {
			return nil, fmt.Errorf("sort target document [%s] is not a sibling of the new document", sortTargetID)
		}
	} else if "" != sortPosition {
		return nil, errors.New("sort target ID is required when sort position is specified")
	}

	luteEngine := util.NewLute()
	luteEngine.SetHTMLTag2TextMark(true)
	dom := luteEngine.Md2BlockDOM(md, false)
	tree, err = createDoc0(box.ID, p, title, dom, false, syncWrite, agentGenerated)
	if err != nil {
		return
	}

	FlushTxQueue()
	if "" != sortTargetID {
		if _, sortErr := ReorderDocs([]string{tree.ID}, sortTargetID, sortPosition); nil != sortErr {
			logging.LogErrorf("reorder created document [%s] failed: %s", tree.ID, sortErr)
			box.setSortByConf(path.Dir(tree.Path), tree.ID)
		}
	} else if 0 < len(sorts) {
		ChangeFileTreeSort(box.ID, sorts)
	} else {
		box.setSortByConf(path.Dir(tree.Path), tree.ID)
	}

	FlushTxQueue()
	applyRequestedDocCreateTemplate(arg, md, tree.Root.ID)
	PushCreate(box, p, arg)
	return
}

func CreateWithMarkdown(tags, boxID, hPath, md, parentID, id string, withMath bool, clippingHref string, arg map[string]any) (retID string, err error) {
	if err = AcquireEncryptedBoxOperation(boxID); err != nil {
		return
	}
	defer ReleaseEncryptedBoxOperation(boxID)
	createDocLock.Lock()
	defer createDocLock.Unlock()

	box := Conf.Box(boxID)
	if nil == box {
		err = errors.New(Conf.Language(0))
		return
	}

	FlushTxQueue()
	luteEngine := util.NewLute()
	if withMath {
		luteEngine.SetInlineMath(true)
	}
	luteEngine.SetHTMLTag2TextMark(true)
	if strings.HasPrefix(clippingHref, "https://ld246.com/article/") || strings.HasPrefix(clippingHref, "https://liuyun.io/article/") {
		// 改进链滴剪藏 https://github.com/siyuan-note/siyuan/issues/13117
		enableLuteInlineSyntax(luteEngine)
	}
	dom := documentMarkdown2BlockDOM(luteEngine, md, clippingHref != "")
	titleEmpty := false
	if nil != arg {
		if titleEmptyArg, ok := arg["titleEmpty"]; ok {
			titleEmpty = titleEmptyArg.(bool)
		}
	}
	tags = strings.TrimSpace(tags)
	tags = strings.ReplaceAll(tags, "，", ",")
	tagArray := strings.Split(tags, ",")
	var tmp []string
	for _, tag := range tagArray {
		tmp = append(tmp, strings.TrimSpace(tag))
	}
	tags = strings.Join(tmp, ",")
	if id == "" {
		id = ast.NewNodeID()
	}
	var attributes map[string]string
	if tags != "" {
		attributes = map[string]string{"tags": tags}
	}
	retID, err = createLegacyDocuments(box.ID, hPath, dom, parentID, id, titleEmpty, attributes)
	if err != nil {
		return
	}

	FlushTxQueue()

	bt := treenode.GetBlockTree(retID)
	if nil == bt {
		logging.LogWarnf("get block tree by id [%s] failed after create", retID)
		return
	}
	box.setSortByConf(path.Dir(bt.Path), retID)

	FlushTxQueue()
	applyRequestedDocCreateTemplate(arg, md, retID)
	PushCreate(box, bt.Path, arg)
	return
}

func applyRequestedDocCreateTemplate(arg map[string]any, markdown, docID string) {
	if nil == arg || "" != strings.TrimSpace(markdown) {
		return
	}
	templatePath, _ := arg["docCreateTemplatePath"].(string)
	if "" == strings.TrimSpace(templatePath) {
		return
	}
	if err := applyDocContentTemplateAfterIndex(templatePath, docID); nil != err {
		logging.LogWarnf("apply document creation template [%s] failed: %s", templatePath, err)
		util.PushErrMsg(err.Error(), 7000)
	}
}

// ResolveDocCreateSaveLocation 按笔记本配置和全局配置解析新建文档的存放位置。
func ResolveDocCreateSaveLocation(currentBoxID string) (boxID, pathTemplate string) {
	confFileTreeReadSnapshot := Conf.LoadFileTree()

	pathTemplate = confFileTreeReadSnapshot.DocCreateSavePath
	if box := Conf.Box(currentBoxID); nil != box {
		boxConf := box.GetConf()
		boxID = boxConf.DocCreateSaveBox
		pathTemplate = boxConf.DocCreateSavePath
	}
	if "" == boxID && "" == pathTemplate {
		boxID = confFileTreeReadSnapshot.DocCreateSaveBox
	}
	if "" != boxID && nil == Conf.Box(boxID) {
		boxID = currentBoxID
	}
	if "" == boxID {
		boxID = currentBoxID
	}
	if "" == pathTemplate {
		pathTemplate = confFileTreeReadSnapshot.DocCreateSavePath
	}
	return
}

const (
	DailyNoteAttrPrefix = "custom-dailynote-"
	NodeAttrTitleEmpty  = treenode.DocumentTitleEmptyAttr
	DocHiddenAttr       = "custom-hidden"
)

func CreateDailyNote(boxID string) (p string, existed bool, err error) {
	return createDailyNoteAt(boxID, time.Now(), false)
}

// CreateDailyNoteAt 按指定日期创建日记，复用日期属性指向的现有文档。
func CreateDailyNoteAt(boxID string, date time.Time) (p string, existed bool, err error) {
	return createDailyNoteAt(boxID, date, true)
}

// CreateDailyNoteWithHTTP 先提交日记身份，再在创建锁外执行需要确认的正文模板。
func CreateDailyNoteWithHTTP(boxID string, date *time.Time, execution *templatehttp.Execution) (p string, existed bool, err error) {
	return CreateDailyNoteWithSelection(boxID, date, execution, nil)
}

// CreateDailyNoteWithSelection 在原日记创建流程中验证选择，保留日期属性、复用与正文模板语义。
func CreateDailyNoteWithSelection(boxID string, date *time.Time, execution *templatehttp.Execution, selection *DocumentSelection) (p string, existed bool, err error) {
	now := time.Now()
	if date != nil {
		now = *date
	}
	if selection != nil {
		if date != nil && selection.Time.In(time.Local).Format("2006-01-02") != date.Format("2006-01-02") {
			return "", false, errors.New("daily note selection date changed")
		}
		now = selection.Time
	}
	return createDailyNoteSelected(boxID, now, date != nil, execution, selection, false)
}

func createDailyNoteAt(boxID string, now time.Time, findByDate bool, httpExecutions ...*templatehttp.Execution) (p string, existed bool, err error) {
	var execution *templatehttp.Execution
	if len(httpExecutions) > 0 {
		execution = httpExecutions[0]
	}
	return createDailyNoteSelected(boxID, now, findByDate, execution, nil, false)
}

func createDailyNoteSelected(boxID string, now time.Time, findByDate bool, execution *templatehttp.Execution, selection *DocumentSelection, sameBoxOnly bool) (p string, existed bool, err error) {
	createDocLock.Lock()
	locked := true
	defer func() {
		if locked {
			createDocLock.Unlock()
		}
	}()

	box := Conf.Box(boxID)
	if nil == box {
		err = ErrBoxNotFound
		return
	}

	plan, existTree, err := resolveDailyNotePlan(box, now, findByDate, selection)
	if err != nil {
		return
	}

	// 速记的恢复记录和笔记本可用性检查只覆盖所选笔记本，写入前核对实际目标。
	if sameBoxOnly && plan.Notebook != boxID {
		return "", false, errors.New(Conf.Language(375))
	}

	date := now.Format("20060102")
	if existTree != nil {
		existed = true
		tree := existTree
		p = tree.Path
		if tree.Root.IALAttr(DailyNoteAttrPrefix+date) == "" {
			if err = SetBlockAttrs(tree.ID, map[string]string{DailyNoteAttrPrefix + date: date}); err != nil {
				return
			}
		}
		return
	}

	last := &plan.Steps[len(plan.Steps)-1]
	if last.DocCreateTemplatePath != "" {
		if _, err = resolveDocContentTemplatePath(last.DocCreateTemplatePath); err != nil {
			return
		}
	}
	last.Attributes, last.TemplateTime = map[string]string{DailyNoteAttrPrefix + date: date}, &now
	templatePath := last.DocCreateTemplatePath
	if execution != nil {
		last.DocCreateTemplatePath = ""
	}
	document, err := executeDocumentCreationPlan(plan, true)
	if err != nil {
		return
	}
	p = document.Path
	if err = SetBlockAttrs(document.ID, map[string]string{DailyNoteAttrPrefix + date: date}); err != nil {
		return
	}
	sql.FlushQueue()
	if execution != nil && templatePath != "" {
		createDocLock.Unlock()
		locked = false
		if execution.Err() != nil {
			return p, false, execution.Err()
		}
		if err = applyDocContentTemplateAt(templatePath, document.ID, &now, execution); err != nil {
			return p, false, documentCreateFailure(err, "committed", document.ID, "template", []string{"source", "sort"})
		}
		sql.FlushQueue()
	}
	return
}

func GetHPathByPath(boxID, p string) (hPath string, err error) {
	if "/" == p {
		hPath = "/"
		return
	}
	if IsBoxDocPath(boxID, p) {
		hPath = "/"
		return
	}

	bt := treenode.GetBlockTreeRootByPath(boxID, p)
	if nil == bt {
		err = ErrBlockNotFound
		return
	}
	hPath = bt.HPath
	return
}

func GetHPathsByPaths(paths []string, allowed func(*treenode.BlockTree) bool) (hPaths []string, err error) {
	var requested map[string]bool
	if allowed != nil {
		requested = make(map[string]bool, len(paths))
		for _, p := range paths {
			requested[p] = true
		}
	}
	pathsBoxes := getBoxesByPaths(paths)
	for p, box := range pathsBoxes {
		if requested != nil && !requested[p] {
			continue
		}
		if nil == box {
			logging.LogWarnf("box not found by path [%s]", p)
			continue
		}

		bt := treenode.GetBlockTreeRootByPath(box.ID, p)
		if nil == bt {
			logging.LogWarnf("block tree not found by path [%s]", p)
			continue
		}
		if allowed != nil && !allowed(bt) {
			continue
		}

		if IsBoxDoc(box.ID, bt.RootID) {
			hPaths = append(hPaths, box.Name)
		} else {
			hPaths = append(hPaths, box.Name+bt.HPath)
		}
	}
	return
}

func GetHPathByID(id string) (hPath string, err error) {
	tree, err := LoadTreeByBlockID(id)
	if err != nil {
		return
	}
	if IsBoxDoc(tree.Box, tree.ID) {
		hPath = "/"
		return
	}
	hPath = tree.HPath
	return
}

func GetPathByID(id string) (path, boxID string, err error) {
	tree, err := loadTreeByBlockIDWithoutNotFoundLog(id)
	if err != nil {
		return
	}

	path = tree.Path
	boxID = tree.Box
	return
}

func GetFullHPathByID(id string) (hPath string, err error) {
	tree, err := LoadTreeByBlockID(id)
	if err != nil {
		return
	}

	box := Conf.Box(tree.Box)
	if nil == box {
		err = ErrBoxNotFound
		return
	}
	if IsBoxDoc(box.ID, tree.ID) {
		hPath = box.Name
		return
	}
	hPath = box.Name + tree.HPath
	return
}

// GetIDsByHPath returns every clean exact match and rejects slash/empty-title collisions.
func GetIDsByHPath(hpath, boxID string) ([]string, error) {
	if err := AcquireEncryptedBoxOperation(boxID); err != nil {
		return nil, err
	}
	defer ReleaseEncryptedBoxOperation(boxID)
	hpathRefresh.Lock()
	defer hpathRefresh.Unlock()
	hpaths := []string{hpath}
	if IsBoxDocEnabled() && hpath == "/" {
		hpaths = nil
	}
	groups, err := legacyDocumentCandidates(boxID, hpaths)
	if err != nil {
		return nil, err
	}
	if IsBoxDocEnabled() && hpath == "/" {
		return []string{boxID}, nil
	}
	candidates := groups[hpath]
	if len(candidates.Unsupported) > 0 {
		reason := "legacyPathUnsupported"
		if len(candidates.Clean) > 0 {
			reason = "pathAmbiguous"
		}
		return nil, legacyDocumentPathError(reason, candidates)
	}
	ret := []string{}
	for _, candidate := range candidates.Clean {
		ret = append(ret, candidate.ID)
	}
	return ret, nil
}

type moveDocsRefreshKey struct {
	boxID  string
	rootID string
}

type moveDocsRefresh struct {
	parents   map[moveDocsRefreshKey]*parse.Tree
	notebooks map[string]struct{}
}

type moveDocResult struct {
	FromNotebook string `json:"fromNotebook"`
	FromPath     string `json:"fromPath"`
	ToNotebook   string `json:"toNotebook"`
	ToPath       string `json:"toPath"`
	NewPath      string `json:"newPath"`
}

func newMoveDocsRefresh() *moveDocsRefresh {
	return &moveDocsRefresh{
		parents:   map[moveDocsRefreshKey]*parse.Tree{},
		notebooks: map[string]struct{}{},
	}
}

func (refresh *moveDocsRefresh) addParent(tree *parse.Tree) {
	if nil == refresh || nil == tree {
		return
	}
	key := moveDocsRefreshKey{boxID: tree.Box, rootID: tree.ID}
	refresh.parents[key] = tree
}

func (refresh *moveDocsRefresh) addNotebook(boxID string) {
	if nil == refresh || "" == boxID {
		return
	}
	refresh.notebooks[boxID] = struct{}{}
}

func (refresh *moveDocsRefresh) flush() {
	refresh.flushWith(refreshDocInfo, refreshBoxDocInfoByBoxID)
}

func (refresh *moveDocsRefresh) flushWith(refreshParent func(*parse.Tree), refreshNotebook func(string)) {
	if nil == refresh {
		return
	}
	for _, tree := range refresh.parents {
		refreshParent(tree)
	}
	for boxID := range refresh.notebooks {
		refreshNotebook(boxID)
	}
}

func orderMoveDocPaths(fromPaths []string, pathsBoxes map[string]*Box) (ret []string) {
	canonicalPaths := map[string]string{}
	for canonicalPath := range pathsBoxes {
		canonicalPaths[util.GetTreeID(canonicalPath)] = canonicalPath
	}
	addedPaths := map[string]struct{}{}
	for _, fromPath := range fromPaths {
		canonicalPath := canonicalPaths[util.GetTreeID(fromPath)]
		if "" == canonicalPath {
			continue
		}
		if _, ok := addedPaths[canonicalPath]; ok {
			continue
		}
		ret = append(ret, canonicalPath)
		addedPaths[canonicalPath] = struct{}{}
	}
	return
}

func MoveDocs(fromPaths []string, toBoxID, toPath string, callback any) (err error) {
	return moveDocs(fromPaths, toBoxID, toPath, callback, true)
}

func moveDocs(fromPaths []string, toBoxID, toPath string, callback any, placeByConf bool) (err error) {
	toBox := Conf.Box(toBoxID)
	if nil == toBox {
		err = errors.New(Conf.Language(0))
		return
	}
	toPath = normalizeBoxDocTarget(toBoxID, toPath)
	pathsBoxes, err := getBoxesByPathsStrict(fromPaths)
	if err != nil {
		return
	}
	leased := map[string]bool{}
	defer func() {
		for boxID := range leased {
			ReleaseEncryptedBoxOperation(boxID)
		}
	}()
	for _, box := range append([]*Box{toBox}, slices.Collect(maps.Values(pathsBoxes))...) {
		if !leased[box.ID] {
			if err = AcquireEncryptedBoxOperation(box.ID); err != nil {
				return
			}
			leased[box.ID] = true
		}
	}

	// 在移动任何文档前拒绝自身及后代目标，避免调用方将未执行的移动视为成功。
	for _, fromPath := range fromPaths {
		if fromBox := pathsBoxes[fromPath]; nil != fromBox && fromBox.ID == toBoxID &&
			(toPath == fromPath || strings.HasPrefix(toPath, strings.TrimSuffix(fromPath, ".sy")+"/")) {
			return errors.New(Conf.Language(87))
		}
	}
	fromPaths = util.FilterMoveDocFromPaths(fromPaths, toPath)
	if 1 > len(fromPaths) {
		return
	}

	fromPaths = orderMoveDocPaths(fromPaths, pathsBoxes)

	for _, fromPath := range fromPaths {
		fromBox := pathsBoxes[fromPath]
		if nil != fromBox && IsBoxDocPath(fromBox.ID, fromPath) {
			return errors.New(Conf.Language(341))
		}
	}

	if 1 == len(fromPaths) {
		// 移动到自己的父文档下的情况相当于不移动，直接返回
		if fromBox := pathsBoxes[fromPaths[0]]; nil != fromBox && fromBox.ID == toBoxID {
			parentDir := path.Dir(fromPaths[0])
			if ("/" == toPath && "/" == parentDir) || (parentDir+".sy" == toPath) {
				return
			}
		}
	}

	// 检查路径深度是否超过限制
	destinationDepth := strings.Count(strings.TrimSuffix(toPath, "/"), "/") + 1
	for _, fromPath := range fromPaths {
		fromBox := pathsBoxes[fromPath]
		childDepth := util.GetChildDocDepth(filepath.Join(util.DataDir, fromBox.ID, fromPath))
		if 7 < destinationDepth+childDepth && !Conf.FileTree.Load().AllowCreateDeeper {
			err = errors.New(Conf.Language(118))
			return
		}
	}

	// 禁止跨加密边界移动文档：加密笔记本是孤岛，不同加密笔记本各有独立 DEK，
	// 跨边界移动（普通↔加密、加密 A↔加密 B）会导致密文用错 DEK 损坏数据
	for _, fromPath := range fromPaths {
		fromBox := pathsBoxes[fromPath]
		if fromBox.ID != toBox.ID && !IsSameCryptoBoundary(fromBox.ID, toBox.ID) {
			err = errors.New(Conf.Language(391))
			return
		}
	}

	// A progress layer appears when moving more than 64 documents at once https://github.com/siyuan-note/siyuan/issues/9356
	subDocsCount := 0
	for _, fromPath := range fromPaths {
		fromBox := pathsBoxes[fromPath]
		subDocsCount += countSubDocs(fromBox.ID, fromPath)
	}
	needShowProgress := 64 < subDocsCount
	if needShowProgress {
		defer util.PushClearProgress()
	}

	FlushTxQueue()
	flushLock.Lock()
	defer flushLock.Unlock()
	for _, queued := range takeQueuedTransactions() {
		flushTx(queued)
	}
	collectionIndex, err := documentCollectionIndex(toBoxID)
	if err != nil {
		return err
	}
	collectionBefore := map[string]map[string]*parse.Tree{}
	for _, fromPath := range fromPaths {
		before := map[string]*parse.Tree{}
		if _, err = preflightDocumentMoveSnapshots(pathsBoxes[fromPath].ID, fromPath, toBoxID, toPath,
			func(tree *parse.Tree, destination string) {
				if collectionIndex != nil && collectionIndex.MatchesDocument(toBoxID, tree.ID, destination) {
					before[tree.ID] = tree
				}
			}); err != nil {
			return
		}
		collectionBefore[fromPath] = before
	}
	luteEngine := util.NewLute()
	refresh := newMoveDocsRefresh()
	movedDocs := make([]moveDocResult, 0, len(fromPaths))
	defer func() {
		confFileTreeSnapshot := Conf.LoadFileTree()

		if 0 < len(movedDocs) {
			cache.ClearDocsIAL()
			IncSync()
			// 部分移动失败时也保存已完成文档的整组顺序，再通知前端刷新。
			if placeByConf {
				ids := make([]string, 0, len(movedDocs))
				for _, moved := range movedDocs {
					ids = append(ids, util.GetTreeID(moved.NewPath))
				}
				position := "after"
				if confFileTreeSnapshot.CreateDocAtTop != nil && *confFileTreeSnapshot.CreateDocAtTop {
					position = "before"
				}
				if sortErr := toBox.placeDocsInSiblingOrder(strings.TrimSuffix(toPath, ".sy"), ids, "", position); sortErr != nil {
					err = errors.Join(err, sortErr)
				}
			}
			evt := util.NewCmdResult("moveDocs", 0, util.PushModeBroadcast)
			evt.Data = map[string]any{"moves": movedDocs}
			evt.Callback = callback
			util.PushEvent(evt)
		}
		refresh.flush()
	}()
	count := 0
	for _, fromPath := range fromPaths {
		fromBox := pathsBoxes[fromPath]
		count++
		if needShowProgress {
			util.PushEndlessProgress(fmt.Sprintf(Conf.Language(70), fmt.Sprintf("%d/%d", count, len(fromPaths))))
		}

		var newPath string
		newPath, err = moveDoc(fromBox, fromPath, toBox, toPath, luteEngine, callback, refresh)
		if newPath != "" {
			movedDocs = append(movedDocs, moveDocResult{
				FromNotebook: fromBox.ID,
				FromPath:     fromPath,
				ToNotebook:   toBox.ID,
				ToPath:       toPath,
				NewPath:      newPath,
			})
		}
		if err != nil {
			return
		}
		before := collectionBefore[fromPath]
		var after []*parse.Tree
		for id := range before {
			bt := treenode.GetBlockTreeInExactBox(id, toBoxID)
			if bt == nil {
				return ErrBlockNotFound
			}
			tree, _, readErr := filesys.ReadTreeSnapshot(toBoxID, bt.Path)
			if readErr != nil {
				return readErr
			}
			after = append(after, tree)
		}
		if len(after) > 0 {
			if err = collectDocumentChanges(before, after); err != nil {
				return
			}
		}
	}
	return
}

func countSubDocs(box, p string) (ret int) {
	p = strings.TrimSuffix(p, ".sy")
	_ = filelock.Walk(filepath.Join(util.DataDir, box, p), func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			return nil
		}
		if strings.HasSuffix(path, ".sy") {
			ret++
		}
		return nil
	})
	return
}

func moveDoc(fromBox *Box, fromPath string, toBox *Box, toPath string, luteEngine *lute.Lute, callback any, refresh *moveDocsRefresh) (newPath string, err error) {
	hpathRefresh.Lock()
	defer hpathRefresh.Unlock()
	isSameBox := fromBox.ID == toBox.ID

	if isSameBox {
		if !fromBox.Exist(toPath) {
			err = ErrBlockNotFound
			return
		}
	} else {
		if !toBox.Exist(toPath) {
			err = ErrBlockNotFound
			return
		}
	}

	tree, err := filesys.LoadTree(fromBox.ID, fromPath, luteEngine)
	if err != nil {
		err = ErrBlockNotFound
		return
	}

	fromParentTree := loadParentTree(tree)
	refresh.addParent(fromParentTree)
	if path.Dir(fromPath) == "/" {
		refresh.addNotebook(fromBox.ID)
	}

	moveToRoot := "/" == toPath
	toBlockID := tree.ID
	fromFolder := path.Join(path.Dir(fromPath), tree.ID)
	if err = EnsureAssetPrefixLocal(filepath.Join(util.DataDir, fromBox.ID, fromFolder)); err != nil {
		return
	}
	toFolder := "/"
	if moveToRoot {
		refresh.addNotebook(toBox.ID)
	} else {
		var toTree *parse.Tree
		if isSameBox {
			toTree, err = filesys.LoadTree(fromBox.ID, toPath, luteEngine)
		} else {
			toTree, err = filesys.LoadTree(toBox.ID, toPath, luteEngine)
		}
		if err != nil {
			err = ErrBlockNotFound
			return
		}

		refresh.addParent(toTree)
		toBlockID = toTree.ID
		toFolder = path.Join(path.Dir(toPath), toBlockID)
	}

	if isSameBox {
		if err = fromBox.MkdirAll(toFolder); err != nil {
			return
		}
	} else {
		if err = toBox.MkdirAll(toFolder); err != nil {
			return
		}
	}

	needMoveSubDocs := fromBox.Exist(fromFolder)
	destinationPath := path.Join(toFolder, tree.ID+".sy")
	var movingTrees []*parse.Tree
	var recovery *documentSourceJournal
	err = filesys.MutateDocumentSourceSet(func() ([]*treenode.BlockTree, error) {
		movingTrees = nil
		documents, err := preflightDocumentMoveSnapshots(fromBox.ID, fromPath, toBox.ID, toPath, func(snapshot *parse.Tree, destination string) {
			snapshot.Box, snapshot.Path = toBox.ID, destination
			movingTrees = append(movingTrees, snapshot)
		})
		if err != nil {
			return nil, err
		}
		oldHPath := movingTrees[0].HPath
		newHPath := "/" + treenode.ReadDocumentTitle(movingTrees[0].Root).Text
		if toPath != "/" {
			parent, _, readErr := filesys.ReadTreeSnapshot(toBox.ID, toPath)
			if readErr != nil {
				return nil, readErr
			}
			newHPath = parent.HPath + newHPath
		}
		for _, snapshot := range movingTrees {
			snapshot.HPath = newHPath + strings.TrimPrefix(snapshot.HPath, oldHPath)
		}
		// All sources are authenticated under the source-write lock before renaming.
		// No post-rename source read or directory walk can interrupt publication.
		recovery = &documentSourceJournal{Version: 1, ID: ast.NewNodeID(), State: "pending", Forward: true}
		seen := map[string]bool{}
		for _, doc := range documents {
			key := doc.BoxID + doc.Path
			if !seen[key] {
				seen[key] = true
				recovery.Files = append(recovery.Files, &documentSourceFile{Box: doc.BoxID, Path: doc.Path})
			}
		}
		if err = recovery.save(); err != nil {
			return nil, err
		}
		return documents, nil
	}, func() error {
		oldFolder := filepath.Join(util.DataDir, fromBox.ID, fromFolder)
		newFolder := filepath.Join(util.DataDir, toBox.ID, toFolder, tree.ID)
		if needMoveSubDocs {
			// 不覆盖目标处已有的目录，即使其中没有当前索引认识的文档。
			if _, err := os.Lstat(newFolder); !os.IsNotExist(err) {
				if err != nil {
					return err
				}
				return errors.New("document move destination directory already exists")
			}
			if err := filelock.RenameWithoutFatal(oldFolder, newFolder); err != nil {
				return err
			}
		}
		if err := filelock.RenameWithoutFatal(filepath.Join(util.DataDir, fromBox.ID, fromPath),
			filepath.Join(util.DataDir, toBox.ID, destinationPath)); err != nil {
			if needMoveSubDocs {
				err = errors.Join(err, filelock.RenameWithoutFatal(newFolder, oldFolder))
			}
			return err
		}
		newPath = destinationPath // The caller must publish this move even if indexing fails.
		tree = movingTrees[0]
		return moveTree(movingTrees)
	})
	if recovery != nil {
		if err == nil {
			err = recovery.remove()
		} else {
			util.MarkIndexFixDirty()
		}
	}
	if newPath == "" {
		return
	}
	if !isSameBox {
		moveSorts(tree.ID, fromBox.ID, toBox.ID)
	}
	// 只移除确已为空的原父目录，不递归清理其他数据。
	if parent := path.Dir(fromPath); parent != "/" {
		_ = os.Remove(filepath.Join(util.DataDir, fromBox.ID, parent))
	}

	if needMoveSubDocs {
		// 将其所有子文档的移动事件推送到前端 https://github.com/siyuan-note/siyuan/issues/11661
		for _, subTree := range movingTrees[1:] {
			relPath := strings.TrimPrefix(subTree.Path, toFolder)
			subFromPath := path.Join(path.Dir(fromPath), relPath)
			subToPath := subTree.Path

			evt := util.NewCmdResult("moveDoc", 0, util.PushModeBroadcast)
			evt.Data = map[string]any{
				"fromNotebook": fromBox.ID,
				"fromPath":     subFromPath,
				"toNotebook":   toBox.ID,
				"toPath":       path.Dir(subToPath) + ".sy",
				"newPath":      subToPath,
			}
			evt.Callback = callback
			util.PushEvent(evt)
		}
	}

	evt := util.NewCmdResult("moveDoc", 0, util.PushModeBroadcast)
	evt.Data = map[string]any{
		"fromNotebook": fromBox.ID,
		"fromPath":     fromPath,
		"toNotebook":   toBox.ID,
		"toPath":       toPath,
		"newPath":      newPath,
	}
	evt.Callback = callback
	util.PushEvent(evt)

	return
}

func RemoveDoc(boxID, p string) error {
	box := Conf.Box(boxID)
	if nil == box {
		return ErrBoxNotFound
	}
	if IsBoxDocPath(boxID, p) {
		return errors.New(Conf.Language(341))
	}

	FlushTxQueue()
	defer retryDeletedTagRefs()
	hpathRefresh.Lock()
	defer hpathRefresh.Unlock()
	luteEngine := util.NewLute()
	tree, err := removeDoc(box, p, luteEngine)
	if err != nil {
		return err
	}
	IncSync()

	refreshParentDocInfo(tree)
	refreshBoxDocInfo(tree)
	memoryCommittedSourcesChanged([]string{tree.ID})
	return nil
}

func RemoveDocs(paths []string) error {
	util.PushEndlessProgress(Conf.Language(116))
	defer util.PushClearProgress()

	if _, err := getBoxesByPathsStrict(paths); err != nil {
		return err
	}
	paths = util.FilterSelfChildDocs(paths)
	pathsBoxes := getBoxesByPaths(paths)
	for p, box := range pathsBoxes {
		if nil != box && IsBoxDocPath(box.ID, p) {
			return errors.New(Conf.Language(341))
		}
	}
	FlushTxQueue()
	defer retryDeletedTagRefs()
	hpathRefresh.Lock()
	defer hpathRefresh.Unlock()
	luteEngine := util.NewLute()

	return removeDocs(pathsBoxes, luteEngine, removeDoc, refreshRemovedDocInfo)
}

func removeDocs(pathsBoxes map[string]*Box, luteEngine *lute.Lute,
	remove func(*Box, string, *lute.Lute) (*parse.Tree, error), refresh func([]*parse.Tree)) error {
	var trees []*parse.Tree
	defer func() { refresh(trees) }()
	for p, box := range pathsBoxes {
		tree, removeErr := remove(box, p, luteEngine)
		if removeErr != nil {
			return fmt.Errorf("batch document removal failed after removing %d of %d documents: %w", len(trees), len(pathsBoxes), removeErr)
		}
		trees = append(trees, tree)
	}
	return nil
}

func refreshRemovedDocInfo(trees []*parse.Tree) {
	parentTrees := map[string]*parse.Tree{}
	boxDocBoxes := map[string]struct{}{}
	for _, tree := range trees {
		parentTree := loadParentTree(tree)
		if nil != parentTree {
			parentTrees[parentTree.ID] = parentTree
		}
		if path.Dir(tree.Path) == "/" && !IsBoxDoc(tree.Box, tree.ID) {
			boxDocBoxes[tree.Box] = struct{}{}
		}
	}
	for _, parentTree := range parentTrees {
		refreshDocInfo(parentTree)
	}
	for boxID := range boxDocBoxes {
		refreshBoxDocInfoByBoxID(boxID)
	}
	ids := make([]string, 0, len(trees))
	for _, tree := range trees {
		ids = append(ids, tree.ID)
	}
	memoryCommittedSourcesChanged(ids)
}

func removeDoc(box *Box, p string, luteEngine *lute.Lute) (ret *parse.Tree, err error) {
	diagnostic := util.WatchOperation("remove document", "load document")
	defer diagnostic.Finish()
	ret, err = filesys.LoadTree(box.ID, p, luteEngine)
	if err != nil || nil == ret {
		return nil, ErrBlockNotFound
	}
	diagnostic.Stage("prepare local assets")
	if !IsEncryptedBox(box.ID) {
		assetParent := filepath.Dir(filepath.Join(util.DataDir, box.ID, p))
		// 文档可能引用同级共享资源。只补齐这些资源和将要删除的子树，跳过其他文档的子目录。
		if err = ensureAssetPrefixesLocal(filepath.Join(assetParent, "assets"), filepath.Join(assetParent, ret.ID)); err != nil {
			return nil, err
		}
	}

	diagnostic.Stage("backup document history")
	historyDir, err := getHistoryDir(HistoryOpDelete)
	if err != nil {
		logging.LogErrorf("get history dir failed: %s", err)
		return
	}

	historyPath := filepath.Join(historyDir, box.ID, p)
	absPath := filepath.Join(util.DataDir, box.ID, p)
	if err = filelock.Copy(absPath, historyPath); err != nil {
		logging.LogErrorf("backup [path=%s] to history [%s] failed: %s", absPath, historyPath, err)
		return
	}

	// 加密笔记本的 assets 不提升到全局
	diagnostic.Stage("copy document assets")
	if !IsEncryptedBox(box.ID) {
		if err = copyDocAssetsToDataAssets(box.ID, p); err != nil {
			return nil, err
		}
	}

	diagnostic.Stage("collect child documents")
	removeIDs := treenode.RootChildIDs(ret.ID)
	dir := path.Dir(p)
	childrenDir := path.Join(dir, ret.ID)
	removedBlockTrees := treenode.GetBlockTreesByPathPrefix(box.ID, childrenDir)
	removedRootPaths := map[string]string{ret.ID: ret.Path}
	for _, blockTree := range removedBlockTrees {
		if blockTree.ID == blockTree.RootID {
			removedRootPaths[blockTree.RootID] = blockTree.Path
		}
	}
	existChildren := box.Exist(childrenDir)
	if existChildren {
		diagnostic.Stage("backup child document history")
		absChildrenDir := filepath.Join(util.DataDir, ret.Box, childrenDir)
		historyPath = filepath.Join(historyDir, ret.Box, childrenDir)
		if err = filelock.Copy(absChildrenDir, historyPath); err != nil {
			logging.LogErrorf("backup [path=%s] to history [%s] failed: %s", absChildrenDir, historyPath, err)
			return
		}
	}
	diagnostic.Stage("backup database bindings")
	allRemoveRootIDs := []string{ret.ID}
	allRemoveRootIDs = append(allRemoveRootIDs, removeIDs...)
	allRemoveRootIDs = gulu.Str.RemoveDuplicatedElem(allRemoveRootIDs)
	removeTrees := make([]*parse.Tree, 0, len(allRemoveRootIDs))
	deletedBindings := map[string]map[string]struct{}{}
	for _, rootID := range allRemoveRootIDs {
		removeTree := ret
		if rootID != ret.ID {
			var loadErr error
			removeTree, loadErr = LoadTreeByBlockID(rootID)
			if loadErr != nil {
				return nil, loadErr
			}
		}
		if err = backupBoundAttributeViewHistory(removeTree, historyDir); err != nil {
			return
		}
		removeTrees = append(removeTrees, removeTree)
		collectDeletedAttributeViewBlocks(removeTree.Root, true, deletedBindings)
	}
	boundDeletion := &Transaction{}
	defer func() { boundDeletion.finishAttributeViewMutation(err != nil) }()
	avBoxID := ""
	if IsEncryptedBox(box.ID) {
		avBoxID = box.ID
	}
	before, after, prepareErr := boundDeletion.prepareDeletedBoundAttributeViewBlocks(deletedBindings, avBoxID)
	if prepareErr != nil {
		return ret, prepareErr
	}
	diagnostic.Stage("index document history")
	indexHistoryDir(filepath.Base(historyDir), util.NewLute())
	diagnostic.Stage("remove database bindings")
	if err = boundDeletion.saveAttributeViewFieldChanges(&attributeViewFieldsSnapshot{boxID: avBoxID}, before, after); err != nil {
		return
	}
	var nonEditorTx *Transaction
	for _, removeTree := range removeTrees {
		removedRootPaths[removeTree.ID] = removeTree.Path
		var avIDs []string
		avIDs, err = nonEditorTx.syncDelete2Block(removeTree.Root, removeTree)
		if err != nil {
			return
		}
		for _, id := range avIDs {
			ReloadAttrView(id)
		}
	}

	diagnostic.Stage("remove document files")
	if existChildren {
		if err = box.Remove(childrenDir); err != nil {
			logging.LogErrorf("remove children dir [%s%s] failed: %s", box.ID, childrenDir, err)
			return
		}
		logging.LogInfof("removed children dir [%s%s]", box.ID, childrenDir)
	}
	if err = box.Remove(p); err != nil {
		logging.LogErrorf("remove [%s%s] failed: %s", box.ID, p, err)
		return
	}
	logging.LogInfof("removed doc [%s%s]", box.ID, p)
	boundDeletion.finishAttributeViewMutation(false)
	removedPins := map[string]bool{}
	for rootID := range removedRootPaths {
		removedPins[rootID] = true
	}
	diagnostic.Stage("update pinned documents")
	maintainPinnedDocs(removedPins, "", "")

	diagnostic.Stage("update document order")
	box.removeSort(removeIDs)
	if "/" != dir {
		others, err := os.ReadDir(filepath.Join(util.DataDir, box.ID, dir))
		if err == nil && 1 > len(others) {
			box.Remove(dir)
		}
	}

	diagnostic.Stage("invalidate document caches")
	for rootID, treePath := range removedRootPaths {
		cache.RemoveTreeData(rootID)
		cache.RemoveDocIAL(treePath)
	}
	for _, blockTree := range removedBlockTrees {
		cache.RemoveBlockIAL(blockTree.ID)
	}
	diagnostic.Stage("remove block tree index")
	treenode.RemoveBlockTreesByPathPrefix(box.ID, childrenDir)
	diagnostic.Stage("queue database index deletion")
	sql.RemoveTreePathQueue(ret.Box, childrenDir)

	diagnostic.Stage("notify document deletion")
	evt := util.NewCmdResult("removeDoc", 0, util.PushModeBroadcast)
	evt.Data = map[string]any{
		"ids": removeIDs,
	}
	util.PushEvent(evt)
	queueDeletedTagRefs(box.ID, allRemoveRootIDs)
	task.AppendTask(task.DatabaseIndex, removeDoc0, ret)
	return
}

func removeDoc0(tree *parse.Tree) {
	// 收集引用的定义块 ID
	refDefIDs := getRefDefIDs(tree.Root)
	// 推送定义节点引用计数
	for _, defID := range refDefIDs {
		task.AppendAsyncTaskWithDelay(task.SetDefRefCount, util.SQLFlushInterval, refreshRefCount, defID)
	}
}

func RenameDoc(boxID, p, title string) (err error) {
	if IsBoxDocPath(boxID, p) {
		if err = RenameBox(boxID, title); err != nil {
			return
		}
		box := Conf.Box(boxID)
		if nil != box {
			evt := util.NewCmdResult("renamenotebook", 0, util.PushModeBroadcast)
			evt.Data = map[string]any{"box": boxID, "name": box.Name}
			util.PushEvent(evt)
		}
		return
	}
	return renameDoc0(boxID, p, title)
}

func renameDoc0(boxID, p, title string) (err error) {
	box := Conf.Box(boxID)
	if nil == box {
		err = errors.New(Conf.Language(0))
		return
	}

	FlushTxQueue()
	luteEngine := util.NewLute()
	tree, err := filesys.LoadTree(box.ID, p, luteEngine)
	if err != nil {
		return
	}

	titleChanged, emptyAttrUpdated, err := prepareDocRename(tree, title)
	if err != nil {
		return
	}
	if titleChanged || emptyAttrUpdated {
		if err = renameWriteJSONQueue(tree); err != nil {
			return
		}
	}
	publishDocRename(tree, titleChanged, emptyAttrUpdated)
	return
}

// 规范化标题及空标题标记，由调用方选择普通写入或基于扫描源的条件写入。
func prepareDocRename(tree *parse.Tree, title string) (titleChanged, emptyAttrUpdated bool, err error) {
	if tree.Root.DocumentTitle != nil {
		if title != treenode.ReadDocumentTitle(tree.Root).Text {
			err = &TxErr{code: TxErrCodePushMsg, msg: Conf.Language(446), cause: treenode.ErrRichDocumentTitleWrite}
		}
		return
	}
	title = normalizeDocumentTitle(title)
	if 512 < utf8.RuneCountInString(title) {
		// 限制笔记本名和文档名最大长度为 `512` https://github.com/siyuan-note/siyuan/issues/6299
		err = errors.New(Conf.Language(106))
		return
	}

	var isEmpty bool
	if "" == title {
		title = Conf.language(16)
		isEmpty = true
	}
	// 先规范化输入得到实际会存储的标题，再与旧标题比较
	titleChanged = treenode.ReadDocumentTitle(tree.Root).Text != title

	if titleChanged {
		parentHPath, pathErr := documentParentDisplayPath(tree.Box, tree.Path)
		if pathErr != nil {
			return false, false, pathErr
		}
		tree.HPath = parentHPath + "/" + title
		tree.Root.SetIALAttr("title", title)
	}

	// 按需同步“无标题”标记（仅更新 IAL，不触发子树重命名等）
	isTitleEmpty := tree.Root.IALAttr(NodeAttrTitleEmpty) == "true"
	if isTitleEmpty != isEmpty {
		if isEmpty {
			tree.Root.SetIALAttr(NodeAttrTitleEmpty, "true")
			isTitleEmpty = true
		} else {
			tree.Root.RemoveIALAttr(NodeAttrTitleEmpty)
			isTitleEmpty = false
		}
		emptyAttrUpdated = true
	}

	if titleChanged || emptyAttrUpdated {
		tree.Root.SetIALAttr("updated", util.CurrentTimeSecondsStr())
	}
	return
}

// 在标题持久化成功后广播变更并刷新引用，避免失败的条件写入发布过期标题。
func publishDocRename(tree *parse.Tree, titleChanged, emptyAttrUpdated bool) {
	if titleChanged || emptyAttrUpdated {
		cache.InvalidateDocTree(tree.Box)
		refText := getNodeRefText(tree.Root)
		evt := util.NewCmdResult("rename", 0, util.PushModeBroadcast)
		evt.Data = map[string]any{
			"box":     tree.Box,
			"id":      tree.Root.ID,
			"path":    tree.Path,
			"title":   treenode.ReadDocumentTitle(tree.Root).Text,
			"empty":   tree.Root.IALAttr(NodeAttrTitleEmpty) == "true",
			"refText": refText,
		}
		util.PushEvent(evt)
	}
	if titleChanged {
		updateRefTextRenameDoc(tree)
	}
	if titleChanged || emptyAttrUpdated {
		IncSync()
		memoryCommittedSourcesChanged([]string{tree.ID})
	}
}

type createDocValidation struct {
	box     *Box
	path    string
	title   string
	hPath   string
	id      string
	folder  string
	isEmpty bool
}

// ValidateCreateDoc 校验文档创建参数，不写入文件或索引。
func ValidateCreateDoc(boxID, p, title string) error {
	_, err := validateCreateDoc(boxID, p, title, false)
	return err
}

func validateCreateDoc(boxID, p, title string, titleEmpty bool) (ret *createDocValidation, err error) {
	p = normalizeBoxDocPath(boxID, p)
	if !strings.HasPrefix(p, "/") || !strings.HasSuffix(p, ".sy") {
		return nil, fmt.Errorf("invalid document path [%s]", p)
	}
	for id := range strings.SplitSeq(strings.TrimSuffix(strings.TrimPrefix(p, "/"), ".sy"), "/") {
		if !ast.IsNodeIDPattern(id) {
			return nil, fmt.Errorf("invalid document path [%s]", p)
		}
	}
	title = normalizeDocumentTitle(title)
	if 512 < utf8.RuneCountInString(title) {
		// 限制笔记本名和文档名最大长度为 `512` https://github.com/siyuan-note/siyuan/issues/6299
		return nil, errors.New(Conf.Language(106))
	}

	isEmpty := false
	if "" == title {
		title = Conf.Language(16)
		isEmpty = true
	} else if titleEmpty {
		isEmpty = true
	}

	baseName := strings.TrimSpace(path.Base(p))
	if "" == util.GetTreeID(baseName) {
		return nil, errors.New(Conf.Language(16))
	}
	if strings.HasPrefix(baseName, ".") {
		return nil, errors.New(Conf.Language(13))
	}

	box, boxErr := getOpenedBox(boxID)
	if nil != boxErr {
		return nil, boxErr
	}

	folder := path.Dir(p)
	hPath := "/" + title
	if "/" != folder {
		parentID := path.Base(folder)
		parentTree, loadErr := LoadTreeByBlockID(parentID)
		if nil != loadErr {
			logging.LogErrorf("get parent tree [%s] failed", parentID)
			return nil, ErrBlockNotFound
		}
		parentPath := strings.TrimSuffix(parentTree.Path, ".sy")
		if parentTree.Box != boxID || cleanBoxDocDir(parentPath) != cleanBoxDocDir(folder) {
			logging.LogErrorf("parent tree [%s] does not match box [%s] and folder [%s]", parentID, boxID, folder)
			return nil, ErrBlockNotFound
		}
		hPath = parentTree.HPath + "/" + title
	}

	if depth := strings.Count(p, "/"); 7 < depth && !Conf.FileTree.Load().AllowCreateDeeper {
		return nil, errors.New(Conf.Language(118))
	}
	if box.Exist(p) {
		return nil, errors.New(Conf.Language(1))
	}

	ret = &createDocValidation{
		box:     box,
		path:    p,
		title:   title,
		hPath:   hPath,
		id:      util.GetTreeID(p),
		folder:  folder,
		isEmpty: isEmpty,
	}
	return
}

func cleanBoxDocDir(p string) string {
	return path.Clean("/" + strings.TrimPrefix(p, "/"))
}

func createDoc(boxID, p, title, dom string, titleEmpty bool) (tree *parse.Tree, err error) {
	return createDoc0(boxID, p, title, dom, titleEmpty, false, false)
}

func createDocSync(boxID, p, title, dom string, titleEmpty bool) (tree *parse.Tree, err error) {
	return createDoc0(boxID, p, title, dom, titleEmpty, true, false)
}

func createDoc0(boxID, p, title, dom string, titleEmpty, syncWrite, agentGenerated bool, attributes ...map[string]string) (tree *parse.Tree, err error) {
	validation, err := validateCreateDoc(boxID, p, title, titleEmpty)
	if nil != err {
		return
	}

	if !validation.box.Exist(validation.folder) {
		if err = validation.box.MkdirAll(validation.folder); err != nil {
			return
		}
	}
	tree, err = buildCreateDocTree(boxID, validation, dom, attributes...)
	if err == nil {
		if agentGenerated {
			markAgentBlocks(tree.Root, nil, util.NewLute())
		}
		err = performCreateDocTransaction(tree, syncWrite)
	}
	return
}

func buildCreateDocTree(boxID string, validation *createDocValidation, dom string, attributes ...map[string]string) (tree *parse.Tree, err error) {
	luteEngine := util.NewLute()
	tree = luteEngine.BlockDOM2Tree(dom)
	tree.Box = boxID
	tree.Path = validation.path
	tree.HPath = validation.hPath
	tree.ID = validation.id
	tree.Root.ID = validation.id
	tree.Root.Spec = treenode.BaseSpec
	treenode.UpgradeSpec(tree)
	updated := util.TimeFromID(validation.id)
	tree.Root.KramdownIAL = [][]string{{"id", validation.id}, {"title", html.EscapeAttrVal(validation.title)}, {"updated", updated}}
	if validation.isEmpty {
		tree.Root.SetIALAttr(NodeAttrTitleEmpty, "true")
	}
	if nil == tree.Root.FirstChild {
		tree.Root.AppendChild(treenode.NewParagraph(""))
	}

	// 如果段落块中仅包含一个 mp3/mp4 超链接，则将其转换为音视频块
	// Convert mp3 and mp4 hyperlinks to audio and video when moving cloud inbox to docs https://github.com/siyuan-note/siyuan/issues/9778
	var unlinks []*ast.Node
	ast.Walk(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
		if !entering {
			return ast.WalkContinue
		}

		if ast.NodeParagraph == n.Type {
			link := n.FirstChild
			if nil != link && link.IsTextMarkType("a") {
				if strings.HasSuffix(link.TextMarkAHref, ".mp3") {
					unlinks = append(unlinks, n)
					audio := &ast.Node{ID: n.ID, Type: ast.NodeAudio, Tokens: []byte("<audio controls=\"controls\" src=\"" + link.TextMarkAHref + "\"></audio>")}
					audio.SetIALAttr("id", n.ID)
					audio.SetIALAttr("updated", util.TimeFromID(n.ID))
					n.InsertBefore(audio)
				} else if strings.HasSuffix(link.TextMarkAHref, ".mp4") {
					unlinks = append(unlinks, n)
					video := &ast.Node{ID: n.ID, Type: ast.NodeVideo, Tokens: []byte("<video controls=\"controls\" src=\"" + link.TextMarkAHref + "\"></video>")}
					video.SetIALAttr("id", n.ID)
					video.SetIALAttr("updated", util.TimeFromID(n.ID))
					n.InsertBefore(video)
				}
			}
		}
		return ast.WalkContinue
	})
	for _, unlink := range unlinks {
		unlink.Unlink()
	}

	for _, attrs := range attributes {
		if _, err = setNodeAttrs0(tree.Root, attrs, boxID); err != nil {
			return nil, err
		}
	}
	return
}

func performCreateDocTransaction(tree *parse.Tree, syncWrite bool) (err error) {
	transaction := &Transaction{DoOperations: []*Operation{{Action: "create", Tree: tree}}, fromAPI: true}
	boundary := ""
	if IsEncryptedBox(tree.Box) {
		boundary = tree.Box
	}
	collects := false
	if !av.BlockCollectionIndexKnownEmpty(boundary) {
		index, indexErr := av.BlockCollectionIndexInBox(boundary)
		if indexErr != nil {
			return indexErr
		}
		collects = index.MatchesDocument(tree.Box, tree.ID, tree.Path)
	}
	if syncWrite || collects {
		if err = PerformTxSync(transaction); nil != err {
			// 事务在写文件前会更新块树，失败时清理未落盘文档的索引。
			treenode.RemoveBlockTreesByRootID(tree.Box, tree.ID)
			return
		}
		return
	}
	PerformTransactions(&[]*Transaction{transaction})
	transaction.WaitForCommit()
	return
}

func normalizeTitleText(title string) string {
	// 不要踢掉 零宽连字符，否则有的 Emoji 会变形 https://github.com/siyuan-note/siyuan/issues/11480
	title = strings.ReplaceAll(title, string(gulu.ZWJ), "__@ZWJ@__")
	title = util.RemoveInvalid(title)
	title = strings.ReplaceAll(title, "__@ZWJ@__", string(gulu.ZWJ))
	title = strings.TrimSpace(title)
	return title
}

func readSortConfMap(confPath string) (map[string]int, error) {
	ret, _, err := readSortConfMapData(confPath)
	return ret, err
}

func readSortConfMapData(confPath string) (map[string]int, []byte, error) {
	sortConfRecoveryLock.Lock()
	defer sortConfRecoveryLock.Unlock()
	if err := recoverSortConfAppend(confPath); err != nil {
		return nil, nil, err
	}

	if !filelock.IsExist(confPath) {
		return map[string]int{}, nil, nil
	}
	data, err := filelock.ReadFile(confPath)
	if err != nil {
		logging.LogErrorf("read sort conf [%s] failed: %s", confPath, err)
		return nil, nil, err
	}
	ret := map[string]int{}
	err = gulu.JSON.UnmarshalJSON(data, &ret)
	if err != nil || ret == nil {
		logging.LogWarnf("unmarshal sort conf [%s] failed: %v", confPath, err)
		_, err = recoverSortConfMap(confPath, data)
		if err != nil {
			return nil, nil, err
		}
		data, err = filelock.ReadFile(confPath)
		if err != nil {
			return nil, nil, err
		}
		ret = map[string]int{}
		if err = gulu.JSON.UnmarshalJSON(data, &ret); err != nil || ret == nil {
			return nil, nil, fmt.Errorf("read recovered sort conf [%s]: %v", confPath, err)
		}
	}
	return ret, data, nil
}

func writeSortConfMap(confPath string, fullSortIDs map[string]int) error {
	finishDocTreeChange := cache.BeginDocTreeSortMutation()
	defer finishDocTreeChange()
	if err := recoverSortConfAppend(confPath); err != nil {
		return err
	}
	data, err := gulu.JSON.MarshalJSON(fullSortIDs)
	if err != nil {
		logging.LogErrorf("marshal sort conf [%s] failed: %s", confPath, err)
		return err
	}
	if err = filelock.WriteFile(confPath, data); err != nil {
		logging.LogErrorf("write sort conf [%s] failed: %s", confPath, err)
		return err
	}
	return nil
}

type DocSortModeResult struct {
	Box               string `json:"box"`
	ID                string `json:"id"`
	Path              string `json:"path"`
	SortMode          *int   `json:"sortMode"`
	EffectiveSortMode int    `json:"effectiveSortMode"`
}

// SetDocSortMode 设置文档对子文档列表声明的排序方式，sortMode 为 nil 时恢复继承。
func SetDocSortMode(id string, sortMode *int) (ret *DocSortModeResult, err error) {
	if nil != sortMode && !IsValidDocSortMode(*sortMode) {
		return nil, fmt.Errorf("invalid document sort mode [%d]", *sortMode)
	}

	FlushTxQueue()
	tree, err := LoadTreeByBlockID(id)
	if nil != err {
		return nil, err
	}
	if tree.ID != id || tree.Root.ID != id || ast.NodeDocument != tree.Root.Type || IsBoxDoc(tree.Box, tree.ID) {
		return nil, fmt.Errorf("block [%s] is not a document that can declare a child document sort mode", id)
	}

	value := ""
	if nil != sortMode {
		value = strconv.Itoa(*sortMode)
	}
	if tree.Root.IALAttr(DocSortModeAttr) != value {
		if err = setNodeAttrs(tree.Root, tree, map[string]string{DocSortModeAttr: value}); nil != err {
			return nil, err
		}
	}

	effectiveSortMode, resolveErr := ResolveDocTreeSortMode(tree.Box, tree.Path)
	if nil != resolveErr {
		return nil, resolveErr
	}
	ret = &DocSortModeResult{
		Box:               tree.Box,
		ID:                tree.ID,
		Path:              tree.Path,
		SortMode:          sortMode,
		EffectiveSortMode: effectiveSortMode,
	}
	return
}

func pushDocSortModeChanged(oldAttrs map[string]string, node *ast.Node, tree *parse.Tree) {
	if nil == node || nil == tree || ast.NodeDocument != node.Type || node.ID != tree.ID || IsBoxDoc(tree.Box, tree.ID) {
		return
	}

	oldSortMode := docSortModeFromIAL(oldAttrs)
	newSortMode := docSortModeFromIAL(parse.IAL2Map(node.KramdownIAL))
	if (nil == oldSortMode) == (nil == newSortMode) && (nil == oldSortMode || *oldSortMode == *newSortMode) {
		return
	}

	PushDocSortModeChanged("document", tree.Box, tree.ID, tree.Path, newSortMode)
}

// PushDocSortModeChanged 广播会改变子文档有效排序方式的配置变更。
func PushDocSortModeChanged(scope, boxID, id, p string, sortMode *int) {
	cache.InvalidateDocTree(boxID)
	util.BroadcastByType("main", "docSortModeChanged", 0, "", map[string]any{
		"scope":    scope,
		"box":      boxID,
		"id":       id,
		"path":     p,
		"sortMode": sortMode,
	})
}

func moveSorts(rootID, fromBox, toBox string) {
	root := treenode.GetBlockTree(rootID)
	if nil == root {
		return
	}
	fileTreeSortLock.Lock()
	defer fileTreeSortLock.Unlock()

	fromRootSorts := map[string]int{}
	ids := treenode.RootChildIDs(rootID)
	movedPins := map[string]bool{rootID: true}
	for _, id := range ids {
		movedPins[id] = true
	}
	maintainPinnedDocs(movedPins, "", toBox)
	fromConfPath := filepath.Join(util.DataDir, fromBox, ".siyuan", "sort.json")
	fromFullSortIDs, err := readSortConfMap(fromConfPath)
	if err != nil {
		return
	}
	for _, id := range ids {
		fromRootSorts[id] = fromFullSortIDs[id]
	}

	toConfPath := filepath.Join(util.DataDir, toBox, ".siyuan", "sort.json")
	toFullSortIDs, err := readSortConfMap(toConfPath)
	if err != nil {
		return
	}

	maps.Copy(toFullSortIDs, fromRootSorts)

	if err = writeSortConfMap(toConfPath, toFullSortIDs); err != nil {
		return
	}

	sortIDs := map[string]int{}
	bt := treenode.GetBlockTree(rootID)
	if nil != bt {
		parentPath := path.Dir(bt.Path)
		childIDs, loadErr := loadSiblingCustomOrder(toBox, parentPath, toFullSortIDs)
		if loadErr != nil {
			logging.LogErrorf("load sibling custom order failed: %s", loadErr)
			return
		}

		for _, id := range childIDs {
			sortIDs[id] = toFullSortIDs[id]
		}

		pushFiletreeSortChanged(sortIDs)
	}

}

func ChangeFileTreeSort(boxID string, paths []string) {
	if err := changeFileTreeSort(boxID, paths); err != nil {
		logging.LogErrorf("change file tree sort failed: %s", err)
	}
}

func changeFileTreeSort(boxID string, paths []string) error {
	if 1 > len(paths) {
		return nil
	}

	FlushTxQueue()
	fileTreeSortLock.Lock()
	box := Conf.Box(boxID)
	if nil == box {
		fileTreeSortLock.Unlock()
		return ErrBoxNotFound
	}

	p := paths[0]
	parentPath := path.Dir(p)
	confDir := filepath.Join(util.DataDir, box.ID, ".siyuan")
	if err := os.MkdirAll(confDir, 0755); err != nil {
		fileTreeSortLock.Unlock()
		return err
	}
	confPath := filepath.Join(confDir, "sort.json")
	fullSortIDs, err := readSortConfMap(confPath)
	if err != nil {
		fileTreeSortLock.Unlock()
		return err
	}
	currentIDs, err := loadSiblingCustomOrder(boxID, parentPath, fullSortIDs)
	if err != nil {
		fileTreeSortLock.Unlock()
		return err
	}
	orderedIDs := mergeRequestedSortOrder(currentIDs, paths)
	if 1 > len(orderedIDs) || equalStringSlices(currentIDs, orderedIDs) {
		fileTreeSortLock.Unlock()
		return nil
	}

	sortFolderIDs := map[string]int{}
	for i, id := range orderedIDs {
		sortFolderIDs[id] = i + 1
	}
	maps.Copy(fullSortIDs, sortFolderIDs)
	if err = writeSortConfMap(confPath, fullSortIDs); err != nil {
		fileTreeSortLock.Unlock()
		return err
	}
	fileTreeSortLock.Unlock()

	IncSync()

	pushFiletreeSortChanged(sortFolderIDs)
	return nil
}

// ReorderResult 描述相对排序操作的结果。
type ReorderResult struct {
	Changed    bool   `json:"changed"`
	Notebook   string `json:"notebook,omitempty"`
	ParentPath string `json:"parentPath,omitempty"`
}

// ReorderDocs 将同级文档移动到目标文档之前或之后。
func ReorderDocs(sourceIDs []string, targetID, position string) (ret *ReorderResult, err error) {
	ret = &ReorderResult{}
	if err = validateReorderArgs(sourceIDs, targetID, position); nil != err {
		return
	}

	FlushTxQueue()
	target := treenode.GetBlockTree(targetID)
	if !isSortableDocument(target) {
		return ret, fmt.Errorf("target document [%s] not found", targetID)
	}
	box := Conf.Box(target.BoxID)
	if nil == box {
		return ret, fmt.Errorf("target document [%s] is not in an opened and unlocked notebook", targetID)
	}
	parentPath := path.Dir(target.Path)
	for _, sourceID := range sourceIDs {
		source := treenode.GetBlockTree(sourceID)
		if !isSortableDocument(source) {
			return ret, fmt.Errorf("source document [%s] not found", sourceID)
		}
		if source.BoxID != target.BoxID || path.Dir(source.Path) != parentPath {
			return ret, fmt.Errorf("source document [%s] is not a sibling of target document [%s]", sourceID, targetID)
		}
	}

	fileTreeSortLock.Lock()
	confPath := filepath.Join(util.DataDir, box.ID, ".siyuan", "sort.json")
	fullSortIDs, readErr := readSortConfMap(confPath)
	if nil != readErr {
		fileTreeSortLock.Unlock()
		return ret, readErr
	}
	currentIDs, loadErr := loadSiblingCustomOrder(box.ID, parentPath, fullSortIDs)
	if nil != loadErr {
		fileTreeSortLock.Unlock()
		return ret, loadErr
	}
	orderedIDs, changed, reorderErr := reorderIDSequence(currentIDs, sourceIDs, targetID, position)
	if nil != reorderErr || !changed {
		fileTreeSortLock.Unlock()
		return ret, reorderErr
	}
	sortIDs := map[string]int{}
	for i, id := range orderedIDs {
		sortIDs[id] = i + 1
	}
	maps.Copy(fullSortIDs, sortIDs)
	if writeErr := writeSortConfMap(confPath, fullSortIDs); nil != writeErr {
		fileTreeSortLock.Unlock()
		return ret, writeErr
	}
	fileTreeSortLock.Unlock()

	ret.Changed = true
	ret.Notebook = box.ID
	ret.ParentPath = parentPath
	IncSync()
	pushFiletreeSortChanged(sortIDs)
	return
}

func validateReorderArgs(sourceIDs []string, targetID, position string) error {
	if 1 > len(sourceIDs) {
		return errors.New("source IDs must not be empty")
	}
	if "before" != position && "after" != position {
		return fmt.Errorf("invalid reorder position [%s]", position)
	}
	seen := map[string]struct{}{}
	for _, sourceID := range sourceIDs {
		if sourceID == targetID {
			return fmt.Errorf("target ID [%s] must not be included in source IDs", targetID)
		}
		if _, ok := seen[sourceID]; ok {
			return fmt.Errorf("duplicate source ID [%s]", sourceID)
		}
		seen[sourceID] = struct{}{}
	}
	return nil
}

func isSortableDocument(tree *treenode.BlockTree) bool {
	return nil != tree && tree.ID == tree.RootID && "d" == tree.Type && !IsBoxDoc(tree.BoxID, tree.RootID)
}

func loadSiblingCustomOrder(boxID, parentPath string, fullSortIDs map[string]int) (ret []string, err error) {
	absParentPath := filepath.Join(util.DataDir, boxID, parentPath)
	files, err := os.ReadDir(absParentPath)
	if nil != err {
		return nil, fmt.Errorf("read dir [%s] failed: %w", absParentPath, err)
	}
	for _, file := range files {
		if file.IsDir() || !strings.HasSuffix(file.Name(), ".sy") {
			continue
		}
		id := strings.TrimSuffix(file.Name(), ".sy")
		if !ast.IsNodeIDPattern(id) || ("/" == parentPath && id == boxID) {
			continue
		}
		ret = append(ret, id)
	}
	sort.Slice(ret, func(i, j int) bool {
		leftSort, rightSort := fullSortIDs[ret[i]], fullSortIDs[ret[j]]
		if leftSort != rightSort {
			return leftSort < rightSort
		}
		leftTime, rightTime := util.TimeFromID(ret[i]), util.TimeFromID(ret[j])
		if leftTime != rightTime {
			return leftTime > rightTime
		}
		return ret[i] > ret[j]
	})
	return
}

func mergeRequestedSortOrder(currentIDs, requestedPaths []string) (ret []string) {
	requestedIDs := make([]string, 0, len(requestedPaths))
	for _, requestedPath := range requestedPaths {
		requestedIDs = append(requestedIDs, util.GetTreeID(requestedPath))
	}
	return mergeRequestedIDOrder(currentIDs, requestedIDs)
}

func reorderIDSequence(currentIDs, sourceIDs []string, targetID, position string) (ret []string, changed bool, err error) {
	if err = validateReorderArgs(sourceIDs, targetID, position); nil != err {
		return
	}
	currentSet := make(map[string]struct{}, len(currentIDs))
	for _, id := range currentIDs {
		currentSet[id] = struct{}{}
	}
	if _, exists := currentSet[targetID]; !exists {
		return nil, false, fmt.Errorf("target ID [%s] is not in the current order", targetID)
	}
	sourceSet := make(map[string]struct{}, len(sourceIDs))
	for _, sourceID := range sourceIDs {
		if _, exists := currentSet[sourceID]; !exists {
			return nil, false, fmt.Errorf("source ID [%s] is not in the current order", sourceID)
		}
		sourceSet[sourceID] = struct{}{}
	}
	remaining := make([]string, 0, len(currentIDs)-len(sourceIDs))
	for _, id := range currentIDs {
		if _, source := sourceSet[id]; !source {
			remaining = append(remaining, id)
		}
	}
	targetIndex := -1
	for i, id := range remaining {
		if id == targetID {
			targetIndex = i
			break
		}
	}
	if "after" == position {
		targetIndex++
	}
	ret = make([]string, 0, len(currentIDs))
	ret = append(ret, remaining[:targetIndex]...)
	ret = append(ret, sourceIDs...)
	ret = append(ret, remaining[targetIndex:]...)
	changed = !equalStringSlices(currentIDs, ret)
	return
}

func equalStringSlices(left, right []string) bool {
	if len(left) != len(right) {
		return false
	}
	for i := range left {
		if left[i] != right[i] {
			return false
		}
	}
	return true
}

var fileTreeSortLock sync.Mutex

type SortItem struct {
	ID   string `json:"id"`
	Sort int    `json:"sort"`
}

type SetFileTreeSortResult struct {
	NotebookIDs []string `json:"notebookIDs"`
	DocIDs      []string `json:"docIDs"`
}

type notebookSortPlan struct {
	item *SortItem
	box  *Box
}

type docSortPlan struct {
	item       *SortItem
	boxID      string
	parentPath string
}

type docSortGroup struct {
	fullSortIDs  map[string]int
	changed      map[string]int
	parentSorts  map[string]map[string]int
	writeSuccess bool
}

func SetFileTreeSort(notebookSorts, docSorts []*SortItem) (ret *SetFileTreeSortResult, err error) {
	ret = &SetFileTreeSortResult{
		NotebookIDs: []string{},
		DocIDs:      []string{},
	}

	FlushTxQueue()
	fileTreeSortLock.Lock()
	defer fileTreeSortLock.Unlock()
	boxes := map[string]*Box{}
	for _, box := range Conf.GetBoxes() {
		boxes[box.ID] = box
	}
	openedBoxes := map[string]*Box{}
	for _, box := range Conf.GetOpenedBoxes() {
		openedBoxes[box.ID] = box
	}

	notebookPlans := make([]*notebookSortPlan, 0, len(notebookSorts))
	notebookIDs := map[string]struct{}{}
	for _, item := range notebookSorts {
		if nil == item {
			return ret, errors.New("notebook sort item must not be nil")
		}
		if _, ok := notebookIDs[item.ID]; ok {
			return ret, fmt.Errorf("duplicate notebook ID [%s]", item.ID)
		}
		notebookIDs[item.ID] = struct{}{}

		box := boxes[item.ID]
		if nil == box {
			return ret, fmt.Errorf("notebook [%s] not found", item.ID)
		}
		notebookPlans = append(notebookPlans, &notebookSortPlan{item: item, box: box})
	}

	docPlans := make([]*docSortPlan, 0, len(docSorts))
	docIDs := map[string]struct{}{}
	for _, item := range docSorts {
		if nil == item {
			return ret, errors.New("document sort item must not be nil")
		}
		if _, ok := docIDs[item.ID]; ok {
			return ret, fmt.Errorf("duplicate document ID [%s]", item.ID)
		}
		docIDs[item.ID] = struct{}{}

		bt := treenode.GetBlockTree(item.ID)
		if nil == bt || nil == openedBoxes[bt.BoxID] {
			return ret, fmt.Errorf("document [%s] not found in opened and unlocked notebooks", item.ID)
		}
		if bt.ID != bt.RootID || "d" != bt.Type || IsBoxDoc(bt.BoxID, bt.RootID) {
			return ret, fmt.Errorf("block [%s] is not a sortable document", item.ID)
		}
		if nil == boxes[bt.BoxID] {
			return ret, fmt.Errorf("notebook [%s] not found for document [%s]", bt.BoxID, item.ID)
		}
		docPlans = append(docPlans, &docSortPlan{item: item, boxID: bt.BoxID, parentPath: path.Dir(bt.Path)})
	}

	docGroups := map[string]*docSortGroup{}
	for _, plan := range docPlans {
		group := docGroups[plan.boxID]
		if nil == group {
			confPath := filepath.Join(util.DataDir, plan.boxID, ".siyuan", "sort.json")
			fullSortIDs, readErr := readSortConfMap(confPath)
			if readErr != nil {
				return ret, readErr
			}
			group = &docSortGroup{
				fullSortIDs: fullSortIDs,
				changed:     map[string]int{},
				parentSorts: map[string]map[string]int{},
			}
			docGroups[plan.boxID] = group
		}

		if group.fullSortIDs[plan.item.ID] == plan.item.Sort {
			continue
		}
		group.changed[plan.item.ID] = plan.item.Sort
		if nil == group.parentSorts[plan.parentPath] {
			group.parentSorts[plan.parentPath] = map[string]int{}
		}
		group.parentSorts[plan.parentPath][plan.item.ID] = plan.item.Sort
	}

	var writeErr error
	for _, plan := range notebookPlans {
		boxConf := plan.box.GetConf()
		if boxConf.Sort == plan.item.Sort {
			continue
		}
		boxConf.Sort = plan.item.Sort
		if saveErr := plan.box.SaveConf(boxConf); saveErr != nil {
			writeErr = errors.Join(writeErr, saveErr)
			continue
		}
		ret.NotebookIDs = append(ret.NotebookIDs, plan.item.ID)
	}

	for boxID, group := range docGroups {
		if 0 == len(group.changed) {
			continue
		}
		maps.Copy(group.fullSortIDs, group.changed)
		confPath := filepath.Join(util.DataDir, boxID, ".siyuan", "sort.json")
		if writeErr0 := writeSortConfMap(confPath, group.fullSortIDs); writeErr0 != nil {
			writeErr = errors.Join(writeErr, writeErr0)
			continue
		}
		group.writeSuccess = true
	}

	for _, plan := range docPlans {
		group := docGroups[plan.boxID]
		if group.writeSuccess {
			if _, ok := group.changed[plan.item.ID]; ok {
				ret.DocIDs = append(ret.DocIDs, plan.item.ID)
			}
		}
	}

	if 0 < len(ret.NotebookIDs) {
		pushNotebookSortChanged()
	}
	for _, group := range docGroups {
		if !group.writeSuccess {
			continue
		}
		for _, parentSorts := range group.parentSorts {
			pushFiletreeSortChanged(parentSorts)
		}
	}
	if 0 < len(ret.NotebookIDs)+len(ret.DocIDs) {
		IncSync()
	}
	return ret, writeErr
}

func (box *Box) fillSort(files *[]*File) {
	confPath := filepath.Join(util.DataDir, box.ID, ".siyuan", "sort.json")
	fullSortIDs, err := readSortConfMap(confPath)
	if err != nil {
		return
	}

	for _, f := range *files {
		id := strings.TrimSuffix(f.ID, ".sy")
		f.Sort = fullSortIDs[id]
	}
}

func (box *Box) removeSort(ids []string) {
	fileTreeSortLock.Lock()
	defer fileTreeSortLock.Unlock()

	confPath := filepath.Join(util.DataDir, box.ID, ".siyuan", "sort.json")
	if !filelock.IsExist(confPath) {
		return
	}

	fullSortIDs, err := readSortConfMap(confPath)
	if err != nil {
		return
	}

	for _, toRemove := range ids {
		delete(fullSortIDs, toRemove)
	}

	if err = writeSortConfMap(confPath, fullSortIDs); err != nil {
		return
	}
}

func (box *Box) setSortByConf(parentPath, id string) {
	if *Conf.FileTree.Load().CreateDocAtTop {
		box.addMinSort(parentPath, id)
	} else {
		box.addMaxSort(parentPath, id)
	}
}

func (box *Box) addMaxSort(parentPath, id string) {
	if err := box.placeDocInSiblingOrder(parentPath, id, "", "after"); nil != err {
		logging.LogErrorf("append document sort failed: %s", err)
	}
}

func (box *Box) addMinSort(parentPath, id string) {
	if err := box.placeDocInSiblingOrder(parentPath, id, "", "before"); nil != err {
		logging.LogErrorf("prepend document sort failed: %s", err)
	}
}

func (box *Box) placeDocInSiblingOrder(parentPath, id, targetID, position string) error {
	return box.placeDocsInSiblingOrder(parentPath, []string{id}, targetID, position)
}

func (box *Box) placeDocsInSiblingOrder(parentPath string, ids []string, targetID, position string) error {
	fileTreeSortLock.Lock()
	confDir := filepath.Join(util.DataDir, box.ID, ".siyuan")
	if err := os.MkdirAll(confDir, 0755); nil != err {
		fileTreeSortLock.Unlock()
		return fmt.Errorf("create conf dir failed: %w", err)
	}
	confPath := filepath.Join(confDir, "sort.json")
	fullSortIDs, sortData, err := readSortConfMapData(confPath)
	if nil != err {
		fileTreeSortLock.Unlock()
		return err
	}
	currentIDs, err := loadSiblingCustomOrder(box.ID, parentPath, fullSortIDs)
	if nil != err {
		fileTreeSortLock.Unlock()
		return err
	}
	orderedIDs := make([]string, 0, len(currentIDs)+len(ids))
	movedIDs := make(map[string]bool, len(ids))
	for _, id := range ids {
		movedIDs[id] = true
	}
	for _, currentID := range currentIDs {
		if !movedIDs[currentID] {
			orderedIDs = append(orderedIDs, currentID)
		}
	}
	insertIndex := 0
	if "after" == position {
		insertIndex = len(orderedIDs)
	}
	if "" != targetID {
		insertIndex = -1
		for i, currentID := range orderedIDs {
			if currentID == targetID {
				insertIndex = i
				if "after" == position {
					insertIndex++
				}
				break
			}
		}
		if 0 > insertIndex {
			fileTreeSortLock.Unlock()
			return fmt.Errorf("sort target document [%s] not found", targetID)
		}
	}
	orderedIDs = slices.Insert(orderedIDs, insertIndex, ids...)
	if "" == targetID {
		if additions, ok := newSiblingSortValues(currentIDs, ids, fullSortIDs, position); ok {
			if err = appendSortConfMap(confPath, sortData, additions); err != nil {
				fileTreeSortLock.Unlock()
				return err
			}
			fileTreeSortLock.Unlock()
			pushFiletreeSortChanged(additions)
			return nil
		}
	}
	sortIDs := make(map[string]int, len(orderedIDs))
	for i, orderedID := range orderedIDs {
		sortIDs[orderedID] = i + 1
	}
	maps.Copy(fullSortIDs, sortIDs)
	if err = writeSortConfMap(confPath, fullSortIDs); nil != err {
		fileTreeSortLock.Unlock()
		return err
	}
	fileTreeSortLock.Unlock()
	pushFiletreeSortChanged(sortIDs)
	return nil
}

// newSiblingSortValues 只为未配置排序值的新文档分配首尾位置，溢出时交由完整重排处理。
func newSiblingSortValues(currentIDs, ids []string, fullSortIDs map[string]int, position string) (map[string]int, bool) {
	if len(ids) == 0 || len(ids) > 512 {
		return nil, false
	}
	moved := make(map[string]bool, len(ids))
	for _, id := range ids {
		if _, exists := fullSortIDs[id]; exists || moved[id] {
			return nil, false
		}
		moved[id] = true
	}
	minimum, maximum, found := 0, 0, false
	for _, id := range currentIDs {
		if moved[id] {
			continue
		}
		value := fullSortIDs[id]
		if !found {
			minimum, maximum, found = value, value, true
		} else {
			minimum, maximum = min(minimum, value), max(maximum, value)
		}
	}
	start := 1
	if found {
		maxInt := int(^uint(0) >> 1)
		if "after" == position {
			if maximum > maxInt-len(ids) {
				return nil, false
			}
			start = maximum + 1
		} else {
			if minimum < -maxInt-1+len(ids) {
				return nil, false
			}
			start = minimum - len(ids)
		}
	}
	ret := make(map[string]int, len(ids))
	for i, id := range ids {
		ret[id] = start + i
	}
	return ret, true
}

func (box *Box) addSort(previousPath, id string) {
	parentPath := path.Dir(previousPath)
	previousID := util.GetTreeID(previousPath)
	if err := box.placeDocInSiblingOrder(parentPath, id, previousID, "after"); nil != err {
		logging.LogErrorf("insert document sort failed: %s", err)
	}
}

// setImportSort 写入导入文档的排序值，导入完成后由统一事件通知。
func (box *Box) setImportSort(sortIDVals map[string]int) {
	fileTreeSortLock.Lock()
	defer fileTreeSortLock.Unlock()

	confPath := filepath.Join(util.DataDir, box.ID, ".siyuan", "sort.json")
	if !filelock.IsExist(confPath) {
		return
	}

	fullSortIDs, err := readSortConfMap(confPath)
	if err != nil {
		return
	}

	maps.Copy(fullSortIDs, sortIDVals)

	if err = writeSortConfMap(confPath, fullSortIDs); err != nil {
		return
	}
}

func pushFiletreeSortChanged(sortIDs map[string]int) {
	if 1 > len(sortIDs) {
		return
	}

	type siblingGroup struct {
		boxID      string
		parentPath string
		changed    map[string]int
	}
	groups := map[string]*siblingGroup{}
	for id, sortValue := range sortIDs {
		bt := treenode.GetBlockTree(id)
		if !isSortableDocument(bt) {
			continue
		}
		parentPath := path.Dir(bt.Path)
		key := bt.BoxID + "\x00" + parentPath
		group := groups[key]
		if nil == group {
			group = &siblingGroup{boxID: bt.BoxID, parentPath: parentPath, changed: map[string]int{}}
			groups[key] = group
		}
		group.changed[id] = sortValue
	}
	for _, group := range groups {
		confPath := filepath.Join(util.DataDir, group.boxID, ".siyuan", "sort.json")
		fullSortIDs, err := readSortConfMap(confPath)
		var childIDs []string
		if nil == err {
			childIDs, err = loadSiblingCustomOrder(group.boxID, group.parentPath, fullSortIDs)
		}
		if nil != err {
			for id := range group.changed {
				childIDs = append(childIDs, id)
			}
			sort.Slice(childIDs, func(i, j int) bool {
				return group.changed[childIDs[i]] < group.changed[childIDs[j]]
			})
		}
		util.BroadcastByType("main", "filetreeSortChanged", 0, "", map[string]any{
			"notebook":   group.boxID,
			"parentPath": group.parentPath,
			"childIDs":   childIDs,
		})
	}
}
