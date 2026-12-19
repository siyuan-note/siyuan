// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"errors"
	"maps"
	"os"
	"path"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
	"github.com/siyuan-note/siyuan/kernel/cache"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

type fileOperationTestFixture struct {
	box        *Box
	sourcePath string
	targetPath string
	sourceID   string
	targetID   string
	childID    string
}

func setupFileOperationTest(t testing.TB) *fileOperationTestFixture {
	originalConf := Conf
	originalDataDir := util.DataDir
	originalBlockTreeDBPath := util.BlockTreeDBPath
	originalQueueDir := util.QueueDir
	originalConfDir := util.ConfDir
	const testLang = "file-operation-test"
	originalTimeLang, hadTimeLang := util.TimeLangs[testLang]
	util.TimeLangs[testLang] = map[string]any{
		"albl": "ago", "blbl": "from now", "now": "now", "1s": "1 second %s", "xs": "%d seconds %s",
		"1m": "1 minute %s", "xm": "%d minutes %s", "1h": "1 hour %s", "xh": "%d hours %s", "1d": "1 day %s",
		"xd": "%d days %s", "1w": "1 week %s", "xw": "%d weeks %s", "1M": "1 month %s", "xM": "%d months %s",
		"1y": "1 year %s", "2y": "2 years %s", "xy": "%d years %s", "max": "a long while %s",
	}
	tempDir := t.TempDir()
	useTestLocalDir(t, filepath.Join(tempDir, "local"))
	util.DataDir = filepath.Join(tempDir, "data")
	util.BlockTreeDBPath = filepath.Join(tempDir, "blocktree.db")
	util.QueueDir = t.TempDir()
	util.ConfDir = t.TempDir()
	Conf = NewAppConf()
	Conf.Lang = testLang
	Conf.FileTree.Store(conf.NewFileTree())
	Conf.NotebookCrypto = conf.NewNotebookCrypto()
	Conf.Sync.Store(conf.NewSync())

	box := &Box{ID: "20260718000000-abcdefg"}
	boxConf := conf.NewBoxConf()
	boxConf.Name = "File operation test"
	boxConf.Closed = false
	if err := box.SaveConf(boxConf); err != nil {
		t.Fatalf("save test notebook conf failed: %v", err)
	}

	treenode.InitBlockTree(true)
	sourcePath := "/20260718000001-abcdefg.sy"
	targetPath := "/20260718000002-abcdefg.sy"
	sourceTree := treenode.NewTree(box.ID, sourcePath, "/Source", "Source")
	targetTree := treenode.NewTree(box.ID, targetPath, "/Target", "Target")
	for _, tree := range []*parse.Tree{sourceTree, targetTree} {
		if _, err := filesys.WriteTree(tree); err != nil {
			t.Fatalf("write test tree failed: %v", err)
		}
		treenode.UpsertBlockTree(tree)
	}

	t.Cleanup(func() {
		FlushTxQueue()
		backgroundRefreshWaitGroup.Wait()
		// 测试文档即将删除，其待处理索引不能留给后续用例刷新。
		sql.ClearQueue()
		cache.RemoveTreeData(sourceTree.ID)
		cache.RemoveTreeData(targetTree.ID)
		cache.RemoveDocIAL(sourceTree.Path)
		cache.RemoveDocIAL(targetTree.Path)
		treenode.CloseDatabase()
		if hadTimeLang {
			util.TimeLangs[testLang] = originalTimeLang
		} else {
			delete(util.TimeLangs, testLang)
		}
		Conf = originalConf
		util.DataDir = originalDataDir
		util.BlockTreeDBPath = originalBlockTreeDBPath
		util.QueueDir = originalQueueDir
		util.ConfDir = originalConfDir
		if "" != originalBlockTreeDBPath {
			treenode.InitBlockTree(false)
		}
	})

	return &fileOperationTestFixture{
		box:        box,
		sourcePath: sourcePath,
		targetPath: targetPath,
		sourceID:   sourceTree.ID,
		targetID:   targetTree.ID,
		childID:    sourceTree.Root.FirstChild.ID,
	}
}

func addFileOperationTestDoc(t *testing.T, fixture *fileOperationTestFixture, id, title string, hidden bool) *parse.Tree {
	t.Helper()
	docPath := "/" + id + ".sy"
	tree := treenode.NewTree(fixture.box.ID, docPath, "/"+title, title)
	if hidden {
		tree.Root.SetIALAttr(DocHiddenAttr, "true")
	}
	if _, err := filesys.WriteTree(tree); nil != err {
		t.Fatalf("write test document failed: %v", err)
	}
	treenode.UpsertBlockTree(tree)
	t.Cleanup(func() {
		cache.RemoveTreeData(tree.ID)
		cache.RemoveDocIAL(tree.Path)
	})
	return tree
}

func TestListDocTreeUsesPathIDForInvalidPropertiesID(t *testing.T) {
	fixture := setupFileOperationTest(t)
	ial, err := filesys.DocIAL(filepath.Join(util.DataDir, fixture.box.ID, fixture.sourcePath))
	if err != nil {
		t.Fatal(err)
	}
	tests := []struct {
		name string
		id   string
	}{
		{name: "missing"},
		{name: "short", id: "legacy"},
		{name: "mismatch", id: "20260718000009-hijklmn"},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			invalidIAL := make(map[string]string, len(ial))
			maps.Copy(invalidIAL, ial)
			if "" == test.id {
				delete(invalidIAL, "id")
			} else {
				invalidIAL["id"] = test.id
			}
			cache.PutDocIALInBox(fixture.sourcePath, fixture.box.ID, invalidIAL)
			t.Cleanup(func() {
				cache.RemoveDocIALInBox(fixture.sourcePath, fixture.box.ID)
			})

			files, _, err := ListDocTree(fixture.box.ID, "/", util.SortModeNameASC, false, false, 128)
			if nil != err {
				t.Fatalf("list documents failed: %v", err)
			}
			for _, file := range files {
				if fixture.sourceID == file.ID {
					if 0 >= file.CTime {
						t.Fatalf("invalid creation time for recovered document: %d", file.CTime)
					}
					return
				}
			}
			t.Fatalf("document [%s] was not listed", fixture.sourceID)
		})
	}
}

func TestDocIALPreservesUnsupportedSpec(t *testing.T) {
	fixture := setupFileOperationTest(t)
	originalWorkspace := util.WorkspaceDir
	util.WorkspaceDir = t.TempDir()
	t.Cleanup(func() { util.WorkspaceDir = originalWorkspace })
	absPath := filepath.Join(util.DataDir, fixture.box.ID, fixture.sourcePath)
	for _, source := range []string{
		`{"Spec":"999","Properties":{"title":"Future"}}`,
		`{"Properties":{"title":"Future"},"Spec":"999"}`,
		`{"Spec":"999","Properties":{}}`,
		`{"Properties":{"title":{"text":"Future"}},"Spec":"999"}`,
		`{"Spec":"999","Properties":{"title":"Future"},"Children":[`,
		`{"Properties":{"title":"Future"},"Spec":"999","Children":[`,
		`{"Spec":"999","Properties":{"title":`,
		`{"Properties":{"title":"Invalid version"},"Spec":{}}`,
	} {
		cache.RemoveDocIALInBox(fixture.sourcePath, fixture.box.ID)
		if err := os.WriteFile(absPath, []byte(source), 0600); err != nil {
			t.Fatal(err)
		}
		if properties := fixture.box.docIAL(fixture.sourcePath); properties != nil {
			t.Fatalf("unsupported source returned properties: %v", properties)
		}
		retained, err := os.ReadFile(absPath)
		if err != nil || string(retained) != source {
			t.Fatalf("unsupported source was changed or quarantined: %v", err)
		}
		if properties := cache.GetDocIALInBox(fixture.sourcePath, fixture.box.ID); properties != nil {
			t.Fatalf("unsupported source published cached properties: %v", properties)
		}
		if _, err = os.Stat(filepath.Join(util.WorkspaceDir, "corrupted")); !os.IsNotExist(err) {
			t.Fatalf("version error entered corruption recovery: %v", err)
		}
	}
}

func TestListDocTreeShowsNewerSpecAsPlaceholder(t *testing.T) {
	fixture := setupFileOperationTest(t)
	originalWorkspace := util.WorkspaceDir
	util.WorkspaceDir = t.TempDir()
	t.Cleanup(func() { util.WorkspaceDir = originalWorkspace })
	absPath := filepath.Join(util.DataDir, fixture.box.ID, fixture.sourcePath)
	for _, test := range []struct {
		name      string
		source    string
		wantName  string
		wantEmpty bool
	}{
		{"title", `{"Spec":"999","Properties":{"title":"Future"}}`, "Future", false},
		{"escaped title", `{"Spec":"999","Properties":{"title":"A &amp; B"}}`, "A & B", false},
		{"no title", `{"Spec":"999","Properties":{"id":"` + fixture.sourceID + `"}}`, "", true},
	} {
		t.Run(test.name, func(t *testing.T) {
			cache.RemoveDocIALInBox(fixture.sourcePath, fixture.box.ID)
			if err := os.WriteFile(absPath, []byte(test.source), 0600); err != nil {
				t.Fatal(err)
			}
			files, _, err := ListDocTree(fixture.box.ID, "/", util.SortModeNameASC, false, false, 128)
			if err != nil {
				t.Fatalf("list documents failed: %v", err)
			}
			var found *File
			for _, file := range files {
				if fixture.sourceID == file.ID {
					found = file
					break
				}
			}
			if found == nil || !found.SpecTooNew {
				t.Fatalf("newer spec document was not listed as a placeholder: %+v", found)
			}
			if found.Name != test.wantName || found.TitleEmpty != test.wantEmpty {
				t.Fatalf("placeholder title mismatch: name=%q empty=%v", found.Name, found.TitleEmpty)
			}
			if properties := cache.GetDocIALInBox(fixture.sourcePath, fixture.box.ID); properties != nil {
				t.Fatalf("placeholder properties entered the document property cache: %v", properties)
			}
			if _, statErr := os.Stat(filepath.Join(util.WorkspaceDir, "corrupted")); !os.IsNotExist(statErr) {
				t.Fatalf("newer spec entered corruption recovery: %v", statErr)
			}
		})
	}
}

func TestResolveDocTreeSortModeInheritance(t *testing.T) {
	fixture := setupFileOperationTest(t)
	Conf.FileTree.Load().Sort = util.SortModeSizeDESC
	boxConf := fixture.box.GetConf()
	boxConf.SortMode = util.SortModeCreatedASC
	if err := fixture.box.SaveConf(boxConf); nil != err {
		t.Fatalf("save notebook sort mode failed: %v", err)
	}

	parentTree, err := LoadTreeByBlockID(util.GetTreeID(fixture.targetPath))
	if nil != err {
		t.Fatalf("load parent document failed: %v", err)
	}
	parentTree.Root.SetIALAttr(DocSortModeAttr, "3")
	if _, err = filesys.WriteTree(parentTree); nil != err {
		t.Fatalf("write parent document sort mode failed: %v", err)
	}
	treenode.UpsertBlockTree(parentTree)

	childID := "20260718000003-abcdefg"
	childPath := strings.TrimSuffix(parentTree.Path, ".sy") + "/" + childID + ".sy"
	childTree := treenode.NewTree(fixture.box.ID, childPath, parentTree.HPath+"/Child", "Child")
	if _, err = filesys.WriteTree(childTree); nil != err {
		t.Fatalf("write child document failed: %v", err)
	}
	treenode.UpsertBlockTree(childTree)
	t.Cleanup(func() {
		cache.RemoveTreeData(childTree.ID)
		cache.RemoveDocIAL(childTree.Path)
	})

	for _, listPath := range []string{childTree.Path, strings.TrimSuffix(childTree.Path, ".sy")} {
		mode, resolveErr := ResolveDocTreeSortMode(fixture.box.ID, listPath)
		if nil != resolveErr {
			t.Fatalf("resolve inherited sort mode for [%s] failed: %v", listPath, resolveErr)
		}
		if util.SortModeUpdatedDESC != mode {
			t.Fatalf("unexpected inherited sort mode for [%s]: got %d, want %d", listPath, mode, util.SortModeUpdatedDESC)
		}
	}

	childTree.Root.SetIALAttr(DocSortModeAttr, "6")
	if _, err = filesys.WriteTree(childTree); nil != err {
		t.Fatalf("write child document override failed: %v", err)
	}
	cache.RemoveDocIALInBox(childTree.Path, childTree.Box)
	mode, err := ResolveDocTreeSortMode(fixture.box.ID, childTree.Path)
	if nil != err || util.SortModeCustom != mode {
		t.Fatalf("child override was not resolved: mode=%d, err=%v", mode, err)
	}

	mode, err = ResolveDocTreeSortMode(fixture.box.ID, "/")
	if nil != err || util.SortModeCreatedASC != mode {
		t.Fatalf("notebook fallback was not resolved: mode=%d, err=%v", mode, err)
	}
	boxConf.SortMode = util.SortModeFileTree
	if err = fixture.box.SaveConf(boxConf); nil != err {
		t.Fatalf("save notebook inherited sort mode failed: %v", err)
	}
	mode, err = ResolveDocTreeSortMode(fixture.box.ID, "/")
	if nil != err || util.SortModeSizeDESC != mode {
		t.Fatalf("global fallback was not resolved: mode=%d, err=%v", mode, err)
	}

	files, total, err := ListDocTree(fixture.box.ID, "/", util.SortModeNameASC, false, false, 128)
	if nil != err {
		t.Fatalf("list root documents failed: %v", err)
	}
	if len(files) != 2 || total != 2 {
		t.Fatalf("expected two root documents, got %d of %d", len(files), total)
	}
	for _, file := range files {
		if file.ID == parentTree.ID {
			if file.SubFileCount != 1 {
				t.Fatalf("parent child count = %d, want 1", file.SubFileCount)
			}
			if nil == file.ChildrenSortMode || util.SortModeUpdatedDESC != *file.ChildrenSortMode {
				t.Fatalf("parent declaration missing from listed file: %#v", file.ChildrenSortMode)
			}
			return
		}
	}
	t.Fatalf("parent document [%s] was not listed", parentTree.ID)
}

func TestCustomSortMaintenanceIgnoresEffectiveModeAndListLimit(t *testing.T) {
	fixture := setupFileOperationTest(t)
	Conf.FileTree.Load().Sort = util.SortModeNameASC
	Conf.FileTree.Load().MaxListCount = 1
	boxConf := fixture.box.GetConf()
	boxConf.SortMode = util.SortModeFileTree
	if err := fixture.box.SaveConf(boxConf); nil != err {
		t.Fatalf("save notebook sort mode failed: %v", err)
	}

	extraID := "20260718000003-abcdefg"
	extraPath := "/" + extraID + ".sy"
	extraTree := treenode.NewTree(fixture.box.ID, extraPath, "/Extra", "Extra")
	extraTree.Root.SetIALAttr(DocHiddenAttr, "true")
	if _, err := filesys.WriteTree(extraTree); nil != err {
		t.Fatalf("write extra document failed: %v", err)
	}
	treenode.UpsertBlockTree(extraTree)
	t.Cleanup(func() {
		cache.RemoveTreeData(extraTree.ID)
		cache.RemoveDocIAL(extraTree.Path)
	})

	confPath := filepath.Join(util.DataDir, fixture.box.ID, ".siyuan", "sort.json")
	if err := writeSortConfMap(confPath, map[string]int{
		util.GetTreeID(fixture.targetPath): 10,
		fixture.sourceID:                   20,
		extraID:                            30,
	}); nil != err {
		t.Fatalf("write initial custom sort failed: %v", err)
	}

	maxID := "20260718000004-abcdefg"
	addFileOperationTestDoc(t, fixture, maxID, "Max", false)
	fixture.box.addMaxSort("/", maxID)
	sorts, err := readSortConfMap(confPath)
	if nil != err {
		t.Fatalf("read custom sort after append failed: %v", err)
	}
	if 31 != sorts[maxID] || sorts[extraID] != 30 {
		t.Fatalf("append did not preserve existing custom values: %v", sorts)
	}

	minID := "20260718000005-abcdefg"
	addFileOperationTestDoc(t, fixture, minID, "Min", false)
	fixture.box.addMinSort("/", minID)
	sorts, err = readSortConfMap(confPath)
	if nil != err {
		t.Fatalf("read custom sort after prepend failed: %v", err)
	}
	if 9 != sorts[minID] || 31 != sorts[maxID] {
		t.Fatalf("prepend did not preserve the complete custom order: prepend=%d, trailing=%d", sorts[minID], sorts[maxID])
	}

	insertID := "20260718000006-abcdefg"
	addFileOperationTestDoc(t, fixture, insertID, "Insert", false)
	fixture.box.addSort(fixture.sourcePath, insertID)
	sorts, err = readSortConfMap(confPath)
	if nil != err {
		t.Fatalf("read custom sort after adjacent insert failed: %v", err)
	}
	if 4 != sorts[insertID] || 5 != sorts[extraID] || 6 != sorts[maxID] {
		t.Fatalf("adjacent insert omitted hidden or unlisted documents: insert=%d, hidden=%d, trailing=%d",
			sorts[insertID], sorts[extraID], sorts[maxID])
	}
}

func TestReorderDocsUsesCompleteSiblingOrder(t *testing.T) {
	fixture := setupFileOperationTest(t)
	Conf.FileTree.Load().MaxListCount = 2
	hiddenTree := addFileOperationTestDoc(t, fixture, "20260718000003-abcdefg", "Hidden", true)
	unlistedTree := addFileOperationTestDoc(t, fixture, "20260718000004-abcdefg", "Unlisted", false)
	confPath := filepath.Join(util.DataDir, fixture.box.ID, ".siyuan", "sort.json")
	if err := writeSortConfMap(confPath, map[string]int{
		fixture.targetID: 10,
		hiddenTree.ID:    20,
		fixture.sourceID: 30,
		unlistedTree.ID:  40,
	}); nil != err {
		t.Fatalf("write initial custom sort failed: %v", err)
	}

	result, err := ReorderDocs([]string{fixture.sourceID}, fixture.targetID, "before")
	if nil != err {
		t.Fatalf("reorder documents failed: %v", err)
	}
	if !result.Changed || result.Notebook != fixture.box.ID || result.ParentPath != "/" {
		t.Fatalf("unexpected reorder result: %#v", result)
	}
	assertSiblingCustomOrder(t, fixture.box.ID, "/", []string{
		fixture.sourceID,
		fixture.targetID,
		hiddenTree.ID,
		unlistedTree.ID,
	})

	ChangeFileTreeSort(fixture.box.ID, []string{fixture.targetPath, fixture.sourcePath})
	assertSiblingCustomOrder(t, fixture.box.ID, "/", []string{
		fixture.targetID,
		fixture.sourceID,
		hiddenTree.ID,
		unlistedTree.ID,
	})
}

func TestCreateDocByMdPlacesDocumentRelativeToCompleteOrder(t *testing.T) {
	fixture := setupFileOperationTest(t)
	hiddenTree := addFileOperationTestDoc(t, fixture, "20260718000003-abcdefg", "Hidden", true)
	confPath := filepath.Join(util.DataDir, fixture.box.ID, ".siyuan", "sort.json")
	if err := writeSortConfMap(confPath, map[string]int{
		fixture.targetID: 10,
		hiddenTree.ID:    20,
		fixture.sourceID: 30,
	}); nil != err {
		t.Fatalf("write initial custom sort failed: %v", err)
	}

	newID := "20260718000004-abcdefg"
	tree, err := CreateDocByMd(fixture.box.ID, "/"+newID+".sy", "Relative", "", nil, map[string]any{
		"sortTargetID": fixture.targetID,
		"sortPosition": "after",
	})
	if nil != err {
		t.Fatalf("create relative document failed: %v", err)
	}
	t.Cleanup(func() {
		cache.RemoveTreeData(tree.ID)
		cache.RemoveDocIAL(tree.Path)
	})
	assertSiblingCustomOrder(t, fixture.box.ID, "/", []string{
		fixture.targetID,
		newID,
		hiddenTree.ID,
		fixture.sourceID,
	})
}

func TestReorderNotebooksIncludesClosedNotebooks(t *testing.T) {
	fixture := setupFileOperationTest(t)
	ids := []string{
		fixture.box.ID,
		"20260718000010-abcdefg",
		"20260718000011-abcdefg",
		"20260718000012-abcdefg",
	}
	for i, id := range ids {
		box := &Box{ID: id}
		boxConf := conf.NewBoxConf()
		boxConf.Name = id
		boxConf.Sort = i + 1
		boxConf.Closed = 1 == i || 3 == i
		if err := box.SaveConf(boxConf); nil != err {
			t.Fatalf("save notebook [%s] failed: %v", id, err)
		}
	}

	result, err := ReorderNotebooks([]string{ids[2]}, ids[0], "before")
	if nil != err {
		t.Fatalf("reorder notebooks failed: %v", err)
	}
	if !result.Changed {
		t.Fatalf("notebook reorder was not reported as changed")
	}
	assertNotebookCustomOrder(t, []string{ids[2], ids[0], ids[1], ids[3]})

	ChangeBoxSort([]string{ids[0], ids[2]})
	assertNotebookCustomOrder(t, []string{ids[0], ids[2], ids[1], ids[3]})
}

func TestReorderIDSequence(t *testing.T) {
	current := []string{"a", "b", "c", "d", "e"}
	ordered, changed, err := reorderIDSequence(current, []string{"b", "d"}, "e", "after")
	if nil != err || !changed {
		t.Fatalf("reorder sequence failed: changed=%t, err=%v", changed, err)
	}
	if expected := []string{"a", "c", "e", "b", "d"}; !reflect.DeepEqual(ordered, expected) {
		t.Fatalf("unexpected sequence: got %v, want %v", ordered, expected)
	}
	if _, _, err = reorderIDSequence(current, []string{"missing"}, "e", "before"); nil == err {
		t.Fatal("missing source ID was accepted")
	}
}

func assertSiblingCustomOrder(t *testing.T, boxID, parentPath string, expected []string) {
	t.Helper()
	confPath := filepath.Join(util.DataDir, boxID, ".siyuan", "sort.json")
	sorts, err := readSortConfMap(confPath)
	if nil != err {
		t.Fatalf("read custom sort failed: %v", err)
	}
	actual, err := loadSiblingCustomOrder(boxID, parentPath, sorts)
	if nil != err {
		t.Fatalf("load custom sibling order failed: %v", err)
	}
	if !reflect.DeepEqual(actual, expected) {
		t.Fatalf("unexpected sibling order: got %v, want %v", actual, expected)
	}
}

func assertNotebookCustomOrder(t *testing.T, expected []string) {
	t.Helper()
	_, actual := loadNotebookCustomOrder()
	if !reflect.DeepEqual(actual, expected) {
		t.Fatalf("unexpected notebook order: got %v, want %v", actual, expected)
	}
}

func TestGetDocOptionallyIncludesDocInfo(t *testing.T) {
	fixture := setupFileOperationTest(t)
	Conf.Editor.Store(conf.NewEditor())
	Conf.Export.Store(conf.NewExport())
	expected, err := GetDocInfo(fixture.sourceID)
	if nil != err {
		t.Fatalf("get standalone document info failed: %v", err)
	}

	_, _, _, _, rootID, _, _, _, boxID, _, _, _, _, embedded, err := GetDoc(
		"", "", fixture.sourceID, 0, "", nil, nil, 0, 0, 102400, false, map[string]string{}, true, true, nil, nil)
	if nil != err {
		t.Fatalf("get document with embedded info failed: %v", err)
	}
	if rootID != fixture.sourceID || boxID != fixture.box.ID {
		t.Fatalf("unexpected loaded document: root [%s], box [%s]", rootID, boxID)
	}
	if !reflect.DeepEqual(embedded, expected) {
		t.Fatalf("embedded document info differs from standalone result:\nembedded: %#v\nstandalone: %#v", embedded, expected)
	}

	_, _, _, _, _, _, _, _, _, _, _, _, _, omitted, err := GetDoc(
		"", "", fixture.sourceID, 0, "", nil, nil, 0, 0, 102400, false, map[string]string{}, true, false, nil, nil)
	if nil != err {
		t.Fatalf("get document without embedded info failed: %v", err)
	}
	if nil != omitted {
		t.Fatalf("document info should be omitted unless requested: %#v", omitted)
	}
}

func TestRemoveDocRejectsInvalidPath(t *testing.T) {
	fixture := setupFileOperationTest(t)

	if err := RemoveDoc(fixture.box.ID, "/_REPRO_FLAT"); !errors.Is(err, ErrBlockNotFound) {
		t.Fatalf("expected invalid document path to return ErrBlockNotFound, got [%v]", err)
	}
}

func TestValidateCreateDocDoesNotWrite(t *testing.T) {
	fixture := setupFileOperationTest(t)
	newID := "20260718000003-abcdefg"

	rootPath := "/" + newID + ".sy"
	if err := ValidateCreateDoc(fixture.box.ID, rootPath, "Root document"); err != nil {
		t.Fatalf("validate root document failed: %v", err)
	}
	if fixture.box.Exist(rootPath) {
		t.Fatalf("validation created root document [%s]", rootPath)
	}

	childPath := path.Join(strings.TrimSuffix(fixture.targetPath, ".sy"), newID+".sy")
	if err := ValidateCreateDoc(fixture.box.ID, childPath, "Child document"); err != nil {
		t.Fatalf("validate child document failed: %v", err)
	}
	if fixture.box.Exist(childPath) {
		t.Fatalf("validation created child document [%s]", childPath)
	}

	invalidChildPath := path.Join(fixture.targetPath, newID+".sy")
	if err := ValidateCreateDoc(fixture.box.ID, invalidChildPath, "Invalid child"); err == nil || !strings.Contains(err.Error(), "invalid document path") {
		t.Fatalf("expected parent path with .sy suffix to fail path validation, got [%v]", err)
	}

	wrongParentPath := path.Join(strings.TrimSuffix(fixture.sourcePath, ".sy"), strings.TrimSuffix(fixture.targetPath, ".sy"), newID+".sy")
	if err := ValidateCreateDoc(fixture.box.ID, wrongParentPath, "Wrong parent"); !errors.Is(err, ErrBlockNotFound) {
		t.Fatalf("expected mismatched parent path to return ErrBlockNotFound, got [%v]", err)
	}

	otherBox := &Box{ID: "20260718000004-abcdefg"}
	otherBoxConf := conf.NewBoxConf()
	otherBoxConf.Name = "Other file operation test"
	otherBoxConf.Closed = false
	if err := otherBox.SaveConf(otherBoxConf); err != nil {
		t.Fatalf("save other test notebook conf failed: %v", err)
	}
	crossBoxPath := path.Join(strings.TrimSuffix(fixture.targetPath, ".sy"), newID+".sy")
	if err := ValidateCreateDoc(otherBox.ID, crossBoxPath, "Cross notebook"); !errors.Is(err, ErrBlockNotFound) {
		t.Fatalf("expected cross-notebook parent to return ErrBlockNotFound, got [%v]", err)
	}
}

func TestCreateDocByMdConvertsHTMLTagsToTextMarks(t *testing.T) {
	fixture := setupFileOperationTest(t)
	docID := "20260718000003-abcdefg"
	docPath := "/" + docID + ".sy"
	tree, err := CreateDocByMd(fixture.box.ID, docPath, "HTML text marks", "<kbd>Ctrl</kbd> <u>text</u>", nil, nil)
	if nil != err {
		t.Fatalf("create document from Markdown failed: %v", err)
	}
	t.Cleanup(func() {
		cache.RemoveTreeData(tree.ID)
		cache.RemoveDocIAL(tree.Path)
	})

	foundKbd := false
	foundUnderline := false
	ast.Walk(tree.Root, func(node *ast.Node, entering bool) ast.WalkStatus {
		if !entering || ast.NodeTextMark != node.Type {
			return ast.WalkContinue
		}
		if "kbd" == node.TextMarkType && strings.Contains(node.TextMarkTextContent, "Ctrl") {
			foundKbd = true
		}
		if "u" == node.TextMarkType && strings.Contains(node.TextMarkTextContent, "text") {
			foundUnderline = true
		}
		return ast.WalkContinue
	})
	if !foundKbd || !foundUnderline {
		t.Fatalf("HTML tags were not converted to text marks: kbd=%t, underline=%t", foundKbd, foundUnderline)
	}
}

func TestCreateDocByMdKeepsOrdinaryTableSpec(t *testing.T) {
	fixture := setupFileOperationTest(t)
	tree, err := CreateDocByMd(fixture.box.ID, "/20260718000004-abcdefg.sy", "Ordinary table",
		"| Header |\n| --- |\n| **bold** |", nil, nil)
	if nil != err {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		cache.RemoveTreeData(tree.ID)
		cache.RemoveDocIAL(tree.Path)
	})
	if tree.Root.Spec != treenode.BaseSpec {
		t.Fatalf("ordinary table must use base spec, got %s", tree.Root.Spec)
	}
	loaded, err := filesys.LoadTree(tree.Box, tree.Path, util.NewLute())
	if nil != err {
		t.Fatal(err)
	}
	if loaded.Root.Spec != treenode.BaseSpec {
		t.Fatalf("persisted ordinary table must use base spec, got %s", loaded.Root.Spec)
	}
}

func TestValidateCreateDocReportsClosedNotebook(t *testing.T) {
	fixture := setupFileOperationTest(t)
	boxConf := fixture.box.GetConf()
	boxConf.Closed = true
	if err := fixture.box.SaveConf(boxConf); err != nil {
		t.Fatalf("close test notebook failed: %v", err)
	}

	err := ValidateCreateDoc(fixture.box.ID, "/20260718000003-abcdefg.sy", "Closed notebook document")
	if !errors.Is(err, ErrBoxClosed) {
		t.Fatalf("expected closed notebook to return ErrBoxClosed, got [%v]", err)
	}
}

func TestCreateDocsByHPathUsesBoxDocAsLogicalRoot(t *testing.T) {
	fixture := setupFileOperationTest(t)
	boxDocTree := treenode.NewTree(
		fixture.box.ID,
		"/"+fixture.box.ID+".sy",
		"/File operation test",
		"File operation test",
	)
	if _, err := filesys.WriteTree(boxDocTree); err != nil {
		t.Fatalf("write notebook document failed: %v", err)
	}
	treenode.UpsertBlockTree(boxDocTree)
	t.Cleanup(func() {
		for _, hPath := range []string{"/Direct reference", "/2026", "/2026/202608", "/2026/202608/Reference"} {
			if tree := treenode.GetBlockTreeRootByHPath(fixture.box.ID, hPath); nil != tree {
				cache.RemoveTreeData(tree.ID)
				cache.RemoveDocIAL(tree.Path)
			}
		}
		cache.RemoveTreeData(boxDocTree.ID)
		cache.RemoveDocIAL(boxDocTree.Path)
	})

	directDocID := "20260718000003-abcdefg"
	createdID, err := createDocsByHPath(
		fixture.box.ID,
		"/Direct reference",
		"",
		fixture.box.ID,
		directDocID,
		false,
	)
	if err != nil {
		t.Fatalf("create direct document from notebook document failed: %v", err)
	}
	if directDocID != createdID {
		t.Fatalf("unexpected direct document ID: got %s, want %s", createdID, directDocID)
	}
	directTree := treenode.GetBlockTree(directDocID)
	if nil == directTree {
		t.Fatalf("created direct document block tree [%s] not found", directDocID)
	}
	if "/Direct reference" != directTree.HPath || "/"+directDocID+".sy" != directTree.Path {
		t.Fatalf("unexpected direct document location: %+v", directTree)
	}

	docID := "20260718000004-abcdefg"
	createdID, err = createDocsByHPath(
		fixture.box.ID,
		"/2026/202608/Reference",
		"",
		fixture.box.ID,
		docID,
		false,
	)
	if err != nil {
		t.Fatalf("create document from notebook document failed: %v", err)
	}
	if docID != createdID {
		t.Fatalf("unexpected created document ID: got %s, want %s", createdID, docID)
	}

	createdTree := treenode.GetBlockTree(docID)
	if nil == createdTree {
		t.Fatalf("created document block tree [%s] not found", docID)
	}
	if "/2026/202608/Reference" != createdTree.HPath {
		t.Fatalf("unexpected created document path: got %s", createdTree.HPath)
	}
	if "/"+docID+".sy" == createdTree.Path {
		t.Fatalf("configured parent path was discarded: %s", createdTree.Path)
	}
}

func TestCreateDocsByHPathUsesExactParentDocument(t *testing.T) {
	tests := []struct {
		name  string
		title string
	}{
		{name: "non-breaking space", title: "Parent\u00a0Document"},
		{name: "zero-width joiner", title: "Parent \U0001F468\u200d\U0001F4BB"},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			fixture := setupFileOperationTest(t)
			parentID := "20260718000005-abcdefg"
			parentPath := "/" + parentID + ".sy"
			parentTree := treenode.NewTree(fixture.box.ID, parentPath, "/"+test.title, test.title)
			if _, err := filesys.WriteTree(parentTree); err != nil {
				t.Fatalf("write parent document failed: %v", err)
			}
			treenode.UpsertBlockTree(parentTree)
			t.Cleanup(func() {
				cache.RemoveTreeData(parentTree.ID)
				cache.RemoveDocIAL(parentTree.Path)
			})

			childID := "20260718000006-abcdefg"
			createdID, err := createDocsByHPath(
				fixture.box.ID,
				parentTree.HPath+"/Child",
				"",
				parentID,
				childID,
				false,
			)
			if err != nil {
				t.Fatalf("create child document failed: %v", err)
			}
			if childID != createdID {
				t.Fatalf("unexpected child document ID: got %s, want %s", createdID, childID)
			}

			childTree := treenode.GetBlockTree(childID)
			if nil == childTree {
				t.Fatalf("created child document block tree [%s] not found", childID)
			}
			wantPath := strings.TrimSuffix(parentPath, ".sy") + "/" + childID + ".sy"
			if wantPath != childTree.Path {
				t.Fatalf("child document created under unexpected parent: got %s, want %s", childTree.Path, wantPath)
			}
		})
	}
}

func TestCreateDocsByHPathUsesParentIDForDuplicateHPath(t *testing.T) {
	fixture := setupFileOperationTest(t)
	title := "Parent\u00a0Document"
	var parents []*parse.Tree
	for _, parentID := range []string{"20260718000005-abcdefg", "20260718000006-abcdefg"} {
		parentPath := "/" + parentID + ".sy"
		parentTree := treenode.NewTree(fixture.box.ID, parentPath, "/"+title, title)
		if _, err := filesys.WriteTree(parentTree); err != nil {
			t.Fatalf("write parent document [%s] failed: %v", parentID, err)
		}
		treenode.UpsertBlockTree(parentTree)
		parents = append(parents, parentTree)
	}
	t.Cleanup(func() {
		for _, parentTree := range parents {
			cache.RemoveTreeData(parentTree.ID)
			cache.RemoveDocIAL(parentTree.Path)
		}
	})

	selectedParent := parents[1]
	childID := "20260718000007-abcdefg"
	_, err := createDocsByHPath(
		fixture.box.ID,
		selectedParent.HPath+"/Child",
		"",
		selectedParent.ID,
		childID,
		false,
	)
	if err != nil {
		t.Fatalf("create child document failed: %v", err)
	}

	childTree := treenode.GetBlockTree(childID)
	if nil == childTree {
		t.Fatalf("created child document block tree [%s] not found", childID)
	}
	wantPath := strings.TrimSuffix(selectedParent.Path, ".sy") + "/" + childID + ".sy"
	if wantPath != childTree.Path {
		t.Fatalf("child document created under unexpected duplicate parent: got %s, want %s", childTree.Path, wantPath)
	}
}

func TestCreateDocsByHPathKeepsHPathFallbackForDifferentParent(t *testing.T) {
	fixture := setupFileOperationTest(t)
	childID := "20260718000005-abcdefg"
	_, err := createDocsByHPath(
		fixture.box.ID,
		"/Target/Child",
		"",
		fixture.sourceID,
		childID,
		false,
	)
	if err != nil {
		t.Fatalf("create document by configured hpath failed: %v", err)
	}

	childTree := treenode.GetBlockTree(childID)
	if nil == childTree {
		t.Fatalf("created child document block tree [%s] not found", childID)
	}
	wantPath := strings.TrimSuffix(fixture.targetPath, ".sy") + "/" + childID + ".sy"
	if wantPath != childTree.Path {
		t.Fatalf("configured hpath fallback used unexpected parent: got %s, want %s", childTree.Path, wantPath)
	}
}

func TestPerformCreateDocTransactionSyncReturnsWriteError(t *testing.T) {
	fixture := setupFileOperationTest(t)
	docID := "20260718000009-abcdefg"
	tree := treenode.NewTree(fixture.box.ID, "/"+docID+".sy", "/Shorthand", "Shorthand")
	treenode.UpsertBlockTree(tree)
	if bt := treenode.GetBlockTree(docID); nil == bt {
		t.Fatalf("test document block tree [%s] not found before write", docID)
	}
	tree.Path = "/\x00/" + docID + ".sy"

	if err := performCreateDocTransaction(tree, true); nil == err {
		t.Fatal("expected synchronous document creation to return the write error")
	}
	if bt := treenode.GetBlockTree(docID); nil != bt {
		t.Fatalf("failed document block tree [%s] was not removed", docID)
	}
}

func TestCreateDocByMdSyncReturnsWriteError(t *testing.T) {
	fixture := setupFileOperationTest(t)
	docID := "20260718000009-abcdefg"
	if err := os.WriteFile(filepath.Join(util.QueueDir, "document-sources"), []byte("not a directory"), 0600); err != nil {
		t.Fatal(err)
	}
	tree, err := CreateDocByMdSync(fixture.box.ID, "/"+docID+".sy", "Inbox", "Keep the cloud original", nil, nil)
	if tree == nil {
		t.Fatal("expected document validation to succeed before the filesystem write fails")
	}
	if err == nil {
		t.Fatal("expected Markdown document creation to return the write error")
	}
	if bt := treenode.GetBlockTree(docID); bt != nil {
		t.Fatal("failed document remains in the block tree")
	}
	if fixture.box.Exist("/" + docID + ".sy") {
		t.Fatal("failed document was persisted")
	}
}

func TestCreateDocByMdSyncRejectsInvalidPath(t *testing.T) {
	fixture := setupFileOperationTest(t)
	docID := "20260718000009-abcdefg\x00"
	tree, err := CreateDocByMdSync(fixture.box.ID, "/"+docID+".sy", "Inbox", "Keep the cloud original", nil, nil)
	if tree != nil || err == nil || !strings.Contains(err.Error(), "invalid document path") {
		t.Fatalf("invalid path must fail before creating a tree: tree=%v, error=%v", tree, err)
	}
	if bt := treenode.GetBlockTree(docID); bt != nil {
		t.Fatal("invalid document remains in the block tree")
	}
}

func TestGetHPathsByPathsUsesDocumentRoot(t *testing.T) {
	fixture := setupFileOperationTest(t)
	tree, err := LoadTreeByBlockID(fixture.sourceID)
	if nil != err {
		t.Fatalf("load source document failed: %v", err)
	}

	tree.Root.FirstChild.Unlink()
	tree.HPath = "/Renamed"
	tree.Root.SetIALAttr("title", "Renamed")
	tree.Root.AppendChild(treenode.NewParagraph("20260831000000-newpath"))
	treenode.UpsertBlockTree(tree)

	staleBlock := treenode.GetBlockTree(fixture.childID)
	if nil == staleBlock || "/Source" != staleBlock.HPath {
		t.Fatalf("expected stale content block path to remain in the fixture: %+v", staleBlock)
	}

	hPath, err := GetHPathByPath(fixture.box.ID, fixture.sourcePath)
	if nil != err || "/Renamed" != hPath {
		t.Fatalf("unexpected document path: got %q, err=%v", hPath, err)
	}

	hPaths, err := GetHPathsByPaths([]string{fixture.sourcePath}, nil)
	if nil != err || !reflect.DeepEqual([]string{"File operation test/Renamed"}, hPaths) {
		t.Fatalf("unexpected document paths: got %v, err=%v", hPaths, err)
	}
}

func TestGetBoxesByPathsStrictRejectsInvalidPaths(t *testing.T) {
	fixture := setupFileOperationTest(t)
	tests := []struct {
		name  string
		paths []string
	}{
		{name: "empty", paths: nil},
		{name: "hpath", paths: []string{"/_REPRO_TEST/Sub_Note"}},
		{name: "hpath with extension", paths: []string{"/_REPRO_FLAT.sy"}},
		{name: "wrong parent", paths: []string{"/20260718000003-abcdefg/" + fixture.sourceID + ".sy"}},
		{name: "parent traversal", paths: []string{"/../" + fixture.sourceID + ".sy"}},
		{name: "child block", paths: []string{"/" + fixture.childID + ".sy"}},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if _, err := getBoxesByPathsStrict(test.paths); !errors.Is(err, ErrBlockNotFound) {
				t.Fatalf("expected invalid document paths [%v] to return ErrBlockNotFound, got [%v]", test.paths, err)
			}
		})
	}

	if _, err := getBoxesByPathsStrict([]string{strings.TrimPrefix(fixture.sourcePath, "/")}); err != nil {
		t.Fatalf("expected document path without leading slash to remain supported, got [%v]", err)
	}
}

func TestBlockTransactionRejectsDocumentMove(t *testing.T) {
	fixture := setupFileOperationTest(t)
	before := treenode.GetBlockTree(fixture.sourceID)
	if nil == before {
		t.Fatalf("source document block tree [%s] not found", fixture.sourceID)
	}

	tx := &Transaction{DoOperations: []*Operation{{
		Action:   "move",
		ID:       fixture.sourceID,
		ParentID: strings.TrimSuffix(path.Base(fixture.targetPath), ".sy"),
	}}}
	err := PerformTxSync(tx)
	if nil == err {
		t.Fatal("expected document move transaction to be rejected")
	}
	var txErr *TxErr
	if !errors.As(err, &txErr) {
		t.Fatalf("expected transaction error, got [%T] %v", err, err)
	}
	if TxErrCodePushMsg != txErr.Code() {
		t.Fatalf("unexpected transaction error code: got %d, want %d", txErr.Code(), TxErrCodePushMsg)
	}

	after := treenode.GetBlockTree(fixture.sourceID)
	if nil == after {
		t.Fatalf("source document block tree [%s] was removed", fixture.sourceID)
	}
	if before.RootID != after.RootID || before.ParentID != after.ParentID || before.BoxID != after.BoxID ||
		before.Path != after.Path || before.HPath != after.HPath || before.Type != after.Type {
		t.Fatalf("source document block tree changed: before [%+v], after [%+v]", before, after)
	}
	if !fixture.box.Exist(fixture.sourcePath) || !fixture.box.Exist(fixture.targetPath) {
		t.Fatal("document move transaction changed files on disk")
	}
}

func TestBlockTransactionRejectsDocumentPreviousSibling(t *testing.T) {
	fixture := setupFileOperationTest(t)
	before := treenode.GetBlockTree(fixture.childID)
	if nil == before {
		t.Fatalf("source block tree [%s] not found", fixture.childID)
	}

	tx := &Transaction{DoOperations: []*Operation{{
		Action:     "move",
		ID:         fixture.childID,
		ParentID:   fixture.sourceID,
		PreviousID: strings.TrimSuffix(path.Base(fixture.targetPath), ".sy"),
	}}}
	err := PerformTxSync(tx)
	if nil == err {
		t.Fatal("expected document previous sibling to be rejected")
	}
	var txErr *TxErr
	if !errors.As(err, &txErr) {
		t.Fatalf("expected transaction error, got [%T] %v", err, err)
	}
	if TxErrCodePushMsg != txErr.Code() {
		t.Fatalf("unexpected transaction error code: got %d, want %d", txErr.Code(), TxErrCodePushMsg)
	}

	after := treenode.GetBlockTree(fixture.childID)
	if nil == after {
		t.Fatalf("source block tree [%s] was removed", fixture.childID)
	}
	if before.RootID != after.RootID || before.ParentID != after.ParentID || before.BoxID != after.BoxID ||
		before.Path != after.Path || before.HPath != after.HPath || before.Type != after.Type {
		t.Fatalf("source block tree changed: before [%+v], after [%+v]", before, after)
	}
	if !fixture.box.Exist(fixture.sourcePath) || !fixture.box.Exist(fixture.targetPath) {
		t.Fatal("document previous sibling transaction changed files on disk")
	}
}

func TestMoveDocsRejectsInvalidPathsBeforeMoving(t *testing.T) {
	fixture := setupFileOperationTest(t)
	newPath := path.Join(strings.TrimSuffix(fixture.targetPath, ".sy"), fixture.sourceID+".sy")
	tests := []struct {
		name      string
		fromPaths []string
	}{
		{name: "hpath", fromPaths: []string{"/_REPRO_TEST/Sub_Note"}},
		{name: "mixed", fromPaths: []string{fixture.sourcePath, "/_REPRO_TEST/Sub_Note"}},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if err := MoveDocs(test.fromPaths, fixture.box.ID, fixture.targetPath, nil); !errors.Is(err, ErrBlockNotFound) {
				t.Fatalf("expected invalid source paths [%v] to return ErrBlockNotFound, got [%v]", test.fromPaths, err)
			}
			if !fixture.box.Exist(fixture.sourcePath) {
				t.Fatalf("source document was moved for invalid source paths [%v]", test.fromPaths)
			}
			if fixture.box.Exist(newPath) {
				t.Fatalf("target document was created for invalid source paths [%v]", test.fromPaths)
			}
		})
	}
}

func TestMoveDocsRejectsSelfAndDescendantsBeforeMoving(t *testing.T) {
	fixture := setupFileOperationTest(t)
	childPath := strings.TrimSuffix(fixture.sourcePath, ".sy") + "/20260718000003-abcdefg.sy"
	grandchildPath := strings.TrimSuffix(childPath, ".sy") + "/20260718000004-abcdefg.sy"
	for _, docPath := range []string{childPath, grandchildPath} {
		tree := treenode.NewTree(fixture.box.ID, docPath, "/Source/Descendant", "Descendant")
		if _, err := filesys.WriteTree(tree); err != nil {
			t.Fatal(err)
		}
		treenode.UpsertBlockTree(tree)
		t.Cleanup(func() {
			cache.RemoveTreeData(tree.ID)
			cache.RemoveDocIAL(tree.Path)
		})
	}
	for _, targetPath := range []string{fixture.sourcePath, childPath, grandchildPath} {
		for _, sources := range [][]string{{fixture.sourcePath}, {fixture.targetPath, fixture.sourcePath}} {
			if err := MoveDocs(sources, fixture.box.ID, targetPath, nil); err == nil || err.Error() != Conf.Language(87) {
				t.Fatalf("expected invalid move target error for %v to %s, got %v", sources, targetPath, err)
			}
			for _, docPath := range []string{fixture.sourcePath, fixture.targetPath, childPath, grandchildPath} {
				if !fixture.box.Exist(docPath) {
					t.Fatalf("invalid move changed document %s", docPath)
				}
				if bt := treenode.GetBlockTree(util.GetTreeID(docPath)); bt == nil || bt.Path != docPath {
					t.Fatalf("invalid move changed document index %s: %+v", docPath, bt)
				}
			}
		}
	}
}

func TestMoveDocsRefreshDeduplicatesParentsAndNotebooks(t *testing.T) {
	refresh := newMoveDocsRefresh()
	parent1 := &parse.Tree{Box: "20260718000000-abcdefg", ID: "20260718000001-abcdefg"}
	parent2 := &parse.Tree{Box: "20260718000002-abcdefg", ID: "20260718000001-abcdefg"}

	refresh.addParent(parent1)
	refresh.addParent(parent1)
	refresh.addParent(parent2)
	refresh.addNotebook(parent1.Box)
	refresh.addNotebook(parent1.Box)
	refresh.addNotebook(parent2.Box)

	parentCalls := map[moveDocsRefreshKey]int{}
	notebookCalls := map[string]int{}
	refresh.flushWith(func(tree *parse.Tree) {
		key := moveDocsRefreshKey{boxID: tree.Box, rootID: tree.ID}
		parentCalls[key]++
	}, func(boxID string) {
		notebookCalls[boxID]++
	})

	if 2 != len(parentCalls) {
		t.Fatalf("unexpected refreshed parent count: got %d, want 2", len(parentCalls))
	}
	for key, count := range parentCalls {
		if 1 != count {
			t.Fatalf("parent [%+v] refreshed %d times, want 1", key, count)
		}
	}
	if 2 != len(notebookCalls) {
		t.Fatalf("unexpected refreshed notebook count: got %d, want 2", len(notebookCalls))
	}
	for boxID, count := range notebookCalls {
		if 1 != count {
			t.Fatalf("notebook [%s] refreshed %d times, want 1", boxID, count)
		}
	}
}

func TestOrderMoveDocPathsPreservesInputOrder(t *testing.T) {
	box := &Box{ID: "20260810000000-abcdefg"}
	firstPath := "/20260810000001-abcdefg.sy"
	secondPath := "/20260810000002-abcdefg.sy"
	pathsBoxes := map[string]*Box{
		firstPath:  box,
		secondPath: box,
	}

	got := orderMoveDocPaths([]string{
		strings.TrimPrefix(secondPath, "/"),
		firstPath,
		secondPath,
	}, pathsBoxes)
	want := []string{secondPath, firstPath}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("unexpected ordered paths: got %v, want %v", got, want)
	}
}

func TestSetFileTreeSort(t *testing.T) {
	fixture := setupFileOperationTest(t)

	result, err := SetFileTreeSort(
		[]*SortItem{{ID: fixture.box.ID, Sort: -10}},
		[]*SortItem{{ID: fixture.sourceID, Sort: -8}},
	)
	if err != nil {
		t.Fatalf("set file tree sort failed: %v", err)
	}
	if len(result.NotebookIDs) != 1 || result.NotebookIDs[0] != fixture.box.ID {
		t.Fatalf("unexpected changed notebook IDs: %v", result.NotebookIDs)
	}
	if len(result.DocIDs) != 1 || result.DocIDs[0] != fixture.sourceID {
		t.Fatalf("unexpected changed document IDs: %v", result.DocIDs)
	}
	if sortVal := fixture.box.GetConf().Sort; sortVal != -10 {
		t.Fatalf("unexpected notebook sort: got %d, want -10", sortVal)
	}
	sortConfPath := filepath.Join(util.DataDir, fixture.box.ID, ".siyuan", "sort.json")
	sortValues, err := readSortConfMap(sortConfPath)
	if err != nil {
		t.Fatalf("read sort conf failed: %v", err)
	}
	if sortVal := sortValues[fixture.sourceID]; sortVal != -8 {
		t.Fatalf("unexpected document sort: got %d, want -8", sortVal)
	}

	result, err = SetFileTreeSort(
		[]*SortItem{{ID: fixture.box.ID, Sort: -10}},
		[]*SortItem{{ID: fixture.sourceID, Sort: -8}},
	)
	if err != nil {
		t.Fatalf("repeat file tree sort failed: %v", err)
	}
	if 0 != len(result.NotebookIDs) || 0 != len(result.DocIDs) {
		t.Fatalf("unchanged sorts reported changes: %+v", result)
	}
}

func TestSetFileTreeSortValidatesBeforeWriting(t *testing.T) {
	fixture := setupFileOperationTest(t)

	if _, err := SetFileTreeSort(
		[]*SortItem{{ID: fixture.box.ID, Sort: -10}},
		[]*SortItem{{ID: fixture.childID, Sort: -8}},
	); err == nil {
		t.Fatal("expected a child block ID to be rejected")
	}
	if sortVal := fixture.box.GetConf().Sort; sortVal != 0 {
		t.Fatalf("notebook sort changed before request validation completed: %d", sortVal)
	}
}

func TestSetFileTreeSortRejectsNotebookRootDocument(t *testing.T) {
	fixture := setupFileOperationTest(t)
	boxDocPath := "/" + fixture.box.ID + ".sy"
	boxDocTree := treenode.NewTree(fixture.box.ID, boxDocPath, "/File operation test", "File operation test")
	if _, err := filesys.WriteTree(boxDocTree); err != nil {
		t.Fatalf("write notebook root document failed: %v", err)
	}
	treenode.UpsertBlockTree(boxDocTree)
	t.Cleanup(func() {
		cache.RemoveTreeData(boxDocTree.ID)
		cache.RemoveDocIAL(boxDocTree.Path)
	})

	if _, err := SetFileTreeSort(
		[]*SortItem{{ID: fixture.box.ID, Sort: -10}},
		[]*SortItem{{ID: fixture.box.ID, Sort: -8}},
	); err == nil {
		t.Fatal("expected a notebook root document ID to be rejected")
	}
	if sortVal := fixture.box.GetConf().Sort; sortVal != 0 {
		t.Fatalf("notebook sort changed before notebook root document validation completed: %d", sortVal)
	}
}

func TestSetFileTreeSortRejectsDocumentInClosedNotebook(t *testing.T) {
	fixture := setupFileOperationTest(t)
	boxConf := fixture.box.GetConf()
	boxConf.Closed = true
	if err := fixture.box.SaveConf(boxConf); err != nil {
		t.Fatalf("close test notebook failed: %v", err)
	}

	if _, err := SetFileTreeSort(nil, []*SortItem{{ID: fixture.sourceID, Sort: -8}}); err == nil {
		t.Fatal("expected a document in a closed notebook to be rejected")
	}
}

func TestSortSearchDocResults(t *testing.T) {
	results := []searchDocResult{
		{data: map[string]string{"hPath": "A/初中数学"}},
		{data: map[string]string{"hPath": "Z/数学"}, exact: true},
		{data: map[string]string{"hPath": "A/数学/"}, exact: true},
		{data: map[string]string{"hPath": "B/高等数学"}},
	}

	sortSearchDocResults(results)
	expected := []string{"A/数学/", "Z/数学", "A/初中数学", "B/高等数学"}
	for i, hPath := range expected {
		if hPath != results[i].data["hPath"] {
			t.Fatalf("unexpected search result order at %d: got %q, want %q", i, results[i].data["hPath"], hPath)
		}
	}
}

func TestSearchDocBlockExactMatching(t *testing.T) {
	for _, test := range []struct {
		name      string
		block     sql.Block
		keyword   string
		sensitive bool
		want      bool
	}{
		{"title", sql.Block{Content: "Math"}, "Math", true, true},
		{"name", sql.Block{Name: "Math"}, "Math", true, true},
		{"alias", sql.Block{Alias: "Algebra,Math,Geometry"}, "Math", true, true},
		{"partial alias", sql.Block{Alias: "Higher Math"}, "Math", true, false},
		{"multiple aliases", sql.Block{Alias: "Math,Algebra"}, "Math,Algebra", true, false},
		{"sensitive", sql.Block{Name: "Math", Alias: "Math"}, "math", true, false},
		{"insensitive name", sql.Block{Name: "Math"}, "math", false, true},
		{"insensitive alias", sql.Block{Alias: "Algebra,Math"}, "math", false, true},
		{"literal", sql.Block{Alias: "Other,Math%_\\"}, "Math%_\\", true, true},
	} {
		t.Run(test.name, func(t *testing.T) {
			if got := isExactSearchDocBlockMatch(&test.block, test.keyword, test.sensitive); got != test.want {
				t.Fatalf("got %t, want %t", got, test.want)
			}
		})
	}
}

func TestSearchDocTextMatching(t *testing.T) {
	exactCases := []struct {
		name          string
		value         string
		keyword       string
		caseSensitive bool
		expected      bool
	}{
		{name: "same case sensitive", value: "Math", keyword: "Math", caseSensitive: true, expected: true},
		{name: "different case sensitive", value: "Math", keyword: "math", caseSensitive: true, expected: false},
		{name: "different case insensitive", value: "Math", keyword: "math", caseSensitive: false, expected: true},
	}
	for _, test := range exactCases {
		t.Run("exact/"+test.name, func(t *testing.T) {
			if actual := isExactSearchDocMatch(test.value, test.keyword, test.caseSensitive); test.expected != actual {
				t.Fatalf("unexpected exact match result: got %t, want %t", actual, test.expected)
			}
		})
	}

	containsCases := []struct {
		name          string
		value         string
		keywords      []string
		caseSensitive bool
		expected      bool
	}{
		{name: "same case sensitive", value: "Math Notes", keywords: []string{"Math"}, caseSensitive: true, expected: true},
		{name: "different case sensitive", value: "Math Notes", keywords: []string{"math"}, caseSensitive: true, expected: false},
		{name: "different case insensitive", value: "Math Notes", keywords: []string{"math"}, caseSensitive: false, expected: true},
		{name: "Unicode fold variants", value: "Κόσμος", keywords: []string{"Σ"}, expected: true},
		{name: "preserve any keyword matching", value: "Math Notes", keywords: []string{"missing", "notes"}, caseSensitive: false, expected: true},
	}
	for _, test := range containsCases {
		t.Run("contains/"+test.name, func(t *testing.T) {
			if actual := containsSearchDocKeyword(test.value, test.keywords, test.caseSensitive); test.expected != actual {
				t.Fatalf("unexpected contains result: got %t, want %t", actual, test.expected)
			}
		})
	}
}

func TestBuildSearchDocsCondition(t *testing.T) {
	settings := &conf.Search{CaseSensitive: true, Name: true, Alias: true, Memo: true}
	condition, args := buildSearchDocsCondition([]string{"O'Reilly", "100%_done\\file"}, []string{"20260720000000-abc_def"}, settings)
	if strings.Contains(condition, "O'Reilly") || strings.Contains(condition, "100%_done") {
		t.Fatalf("search condition should contain placeholders instead of keywords: %q", condition)
	}
	if placeholderCount := strings.Count(condition, "?"); placeholderCount != len(args) {
		t.Fatalf("search condition placeholder/arg mismatch: %d placeholders, %d args", placeholderCount, len(args))
	}

	expectedArgs := []string{
		"O'Reilly", "O'Reilly", "O'Reilly", "O'Reilly",
		"100%_done\\file", "100%_done\\file", "100%_done\\file", "100%_done\\file",
		"%20260720000000-abc\\_def%",
	}
	for i, expected := range expectedArgs {
		if actual := args[i].(string); expected != actual {
			t.Fatalf("unexpected search arg at %d: got %q, want %q", i, actual, expected)
		}
	}
}

func TestBuildSearchDocsConditionBindsInjectionPayload(t *testing.T) {
	payload := "poc%')/**/union/**/select/**/'poc'--"
	settings := &conf.Search{CaseSensitive: true, Name: true, Alias: true, Memo: true}
	condition, args := buildSearchDocsCondition([]string{payload}, nil, settings)
	if strings.Contains(condition, payload) || strings.Contains(strings.ToLower(condition), "union") {
		t.Fatalf("search condition should not contain payload SQL: %q", condition)
	}

	if len(args) != 4 {
		t.Fatalf("unexpected search arg count: got %d, want 4", len(args))
	}
	for i, arg := range args {
		if actual := arg.(string); payload != actual {
			t.Fatalf("unexpected search arg at %d: got %q, want %q", i, actual, payload)
		}
	}
}

func TestSearchDocsConditionMatchesUnicode(t *testing.T) {
	database := newSearchHPathTestDB(t)
	_, err := database.Exec("INSERT INTO blocks (id, path, hpath, name, alias, memo) VALUES (?, ?, ?, ?, ?, ?), (?, ?, ?, ?, ?, ?)",
		"match", "/parent_1/match.sy", "/Логика", "Книга", "Other,Σ", "100%_done\\file",
		"other", "/parentX1/other.sy", "/Logic", nil, nil, "100ABdonefile")
	if err != nil {
		t.Fatal(err)
	}

	for _, tc := range []struct {
		name       string
		query      string
		excludeIDs []string
		settings   conf.Search
		wantCount  int
	}{
		{name: "Cyrillic path", query: "логика", wantCount: 1},
		{name: "sensitive path same case", query: "Логика", settings: conf.Search{CaseSensitive: true}, wantCount: 1},
		{name: "sensitive path different case", query: "логика", settings: conf.Search{CaseSensitive: true}},
		{name: "sensitive ASCII different case", query: "logic", settings: conf.Search{CaseSensitive: true}},
		{name: "name", query: "книга", settings: conf.Search{Name: true}, wantCount: 1},
		{name: "disabled name", query: "книга"},
		{name: "simple fold alias", query: "ς", settings: conf.Search{Alias: true}, wantCount: 1},
		{name: "disabled alias", query: "ς"},
		{name: "literal memo", query: "100%_done\\file", settings: conf.Search{Memo: true}, wantCount: 1},
		{name: "disabled memo", query: "100%_done\\file"},
		{name: "multiple fields", query: "логика книга", settings: conf.Search{Name: true}, wantCount: 1},
		{name: "every keyword required", query: "логика missing", settings: conf.Search{Name: true}},
		{name: "excluded path", query: "логика", excludeIDs: []string{"parent_1"}},
		{name: "literal exclusion", query: "logic", excludeIDs: []string{"parent_1"}, wantCount: 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			condition, args := buildSearchDocsCondition(strings.Fields(tc.query), tc.excludeIDs, &tc.settings)
			var count int
			if err := database.QueryRow("SELECT count(*) FROM blocks WHERE "+condition, args...).Scan(&count); err != nil {
				t.Fatal(err)
			}
			if count != tc.wantCount {
				t.Fatalf("matched %d documents, want %d", count, tc.wantCount)
			}
		})
	}
}
