// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
	"github.com/siyuan-note/filelock"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

// 关闭的笔记本没有搜索索引。只枚举文档路径，跳过附件、配置和链接。
// WalkDir 按文件名遍历，同名子目录排在 .sy 之前，因此重命名父目录时子文档已处理完毕。
func walkNotebookHistoryDocs(root string, visit func(id, name string) error) error {
	return filepath.WalkDir(root, func(name string, d os.DirEntry, err error) error {
		if err != nil || name == root {
			return err
		}
		if d.IsDir() {
			if !ast.IsNodeIDPattern(d.Name()) || util.IsSymlink(d) {
				return filepath.SkipDir
			}
		} else if id, ok := strings.CutSuffix(d.Name(), ".sy"); ok && ast.IsNodeIDPattern(id) && d.Type().IsRegular() {
			return visit(id, name)
		}
		return nil
	})
}

func readRecoveryDocument(name string) (*parse.Tree, error) {
	data, err := filelock.ReadFile(name)
	if err != nil {
		return nil, err
	}
	tree, err := loadTreeByData0(data)
	if err != nil {
		return nil, err
	}
	if tree == nil || tree.Root == nil || tree.Root.Type != ast.NodeDocument || tree.Root.ID+".sy" != filepath.Base(name) {
		return nil, fmt.Errorf("invalid document in notebook recovery [%s]", name)
	}
	return tree, nil
}

func visitOtherNotebookDocs(boxID string, closedOnly bool, visit func(id, name string) error) error {
	boxes, err := os.ReadDir(util.DataDir)
	if err != nil {
		return err
	}
	for _, box := range boxes {
		if !box.IsDir() || box.Name() == boxID || !ast.IsNodeIDPattern(box.Name()) || util.IsSymlink(box) {
			continue
		}
		current, readErr := readRawBoxConf(box.Name())
		if readErr != nil || !ordinarySyncNotebook(current) || closedOnly && !current.Closed {
			continue
		}
		if err = walkNotebookHistoryDocs(filepath.Join(util.DataDir, box.Name()), visit); err != nil {
			return err
		}
	}
	return nil
}

func recoveryBlockIDs(name string) (map[string]bool, error) {
	tree, err := readRecoveryDocument(name)
	if err != nil {
		return nil, err
	}
	ids := map[string]bool{}
	ast.Walk(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
		if entering && n.IsBlock() && n.ID != "" {
			ids[n.ID] = true
		}
		return ast.WalkContinue
	})
	return ids, nil
}

// 现用文档可能已经跨本移动。优先查询普通笔记本的块树，只在没有索引时查找关闭的笔记本。
func movedSyncDocumentBlocks(boxID, rootID string) (map[string]bool, error) {
	if current := treenode.GetBlockTreeInExactBox(rootID, ""); current != nil && current.Type == "d" && current.BoxID != boxID {
		return recoveryBlockIDs(filepath.Join(util.DataDir, current.BoxID, current.Path))
	}
	var blocks map[string]bool
	err := visitOtherNotebookDocs(boxID, true, func(id, name string) error {
		if blocks != nil {
			return filepath.SkipAll
		}
		if id != rootID {
			return nil
		}
		var err error
		blocks, err = recoveryBlockIDs(name)
		if err != nil {
			return err
		}
		return filepath.SkipAll
	})
	return blocks, err
}

// 跨本移动后删除原笔记本，整本历史中仍有文档移动前的版本。直接恢复会形成两个同 ID 的文档，
// 下次同步又会把恢复的版本归档。只在暂存目录中为与现用文档重复的块分配新 ID。
func remapSyncedNotebookHistory(staging, boxID string) error {
	confPath := filepath.Join(staging, ".siyuan", "conf.json")
	data, err := filelock.ReadFile(confPath)
	cfg := decodeSyncNotebookConf(data)
	if err != nil || !ordinarySyncNotebook(cfg) {
		return err
	}
	docs := map[string]string{}
	var paths []string
	if err = walkNotebookHistoryDocs(staging, func(id, name string) error {
		docs[id] = name
		paths = append(paths, name)
		return nil
	}); err != nil || len(paths) == 0 {
		return err
	}
	ids := map[string]string{}
	err = visitOtherNotebookDocs(boxID, false, func(id, name string) error {
		if docs[id] == "" || id == boxID {
			return nil
		}
		inUse, readErr := recoveryBlockIDs(name)
		if readErr != nil {
			return readErr
		}
		recovered, readErr := readRecoveryDocument(docs[id])
		if readErr != nil {
			return readErr
		}
		ast.Walk(recovered.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
			if entering && n.IsBlock() && inUse[n.ID] && ids[n.ID] == "" {
				ids[n.ID] = ast.NewNodeID()
			}
			return ast.WalkContinue
		})
		return nil
	})
	if err != nil || len(ids) == 0 {
		return err
	}
	for _, name := range paths {
		if err = remapRecoveredDocument(name, ids); err != nil {
			return err
		}
	}
	return remapRecoveredNotebookSettings(confPath, cfg, boxID, ids)
}

func remapRecoveredDocument(name string, ids map[string]string) error {
	tree, err := readRecoveryDocument(name)
	if err != nil {
		return err
	}
	oldID := tree.Root.ID
	changed := false
	if ids[oldID] != "" {
		ast.Walk(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
			if entering && n.IsBlock() && ids[n.ID] != "" {
				setCopiedBlockID(n, ids[n.ID])
			}
			return ast.WalkContinue
		})
		tree.ID = tree.Root.ID
		changed = true
	}
	// 其他文档也可能引用了副本。没有受影响的引用时保留原始文件。
	if !remapDuplicateDocTreeReferences(tree.Root, ids) && !changed {
		return nil
	}
	if err = treenode.SyncTableCellRichInlineChanges(tree.Root); err != nil {
		return err
	}
	if err = treenode.RefreshDocumentTitle(tree.Root); err != nil {
		return err
	}
	data := treeToSYJSON(tree)
	if !json.Valid(data) {
		return fmt.Errorf("invalid restored document [%s]", name)
	}
	if err = filelock.WriteFile(name, data); err != nil || !changed {
		return err
	}
	// 文档的子目录也包含本级附件。目录和文件都只能改名到尚未占用的位置。
	source := strings.TrimSuffix(name, ".sy")
	dest := filepath.Join(filepath.Dir(name), tree.ID)
	for _, p := range []string{dest, dest + ".sy"} {
		if _, statErr := os.Lstat(p); !os.IsNotExist(statErr) {
			return fmt.Errorf("cannot restore document to [%s]", p)
		}
	}
	if info, statErr := os.Lstat(source); statErr == nil {
		if !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
			return fmt.Errorf("invalid restored document directory [%s]", source)
		}
		if err = os.Rename(source, dest); err != nil {
			return err
		}
	} else if !os.IsNotExist(statErr) {
		return statErr
	}
	return os.Rename(name, dest+".sy")
}

func remapRecoveredNotebookSettings(confPath string, cfg *conf.BoxConf, boxID string, ids map[string]string) error {
	sortPath := filepath.Join(filepath.Dir(confPath), "sort.json")
	sorts, err := readDocTreeSorts(sortPath)
	if err != nil {
		return err
	}
	changed := false
	for id, value := range sorts {
		if next := ids[id]; next != "" {
			delete(sorts, id)
			sorts[next] = value
			changed = true
		}
	}
	if changed {
		content, marshalErr := json.MarshalIndent(sorts, "", "  ")
		if marshalErr != nil {
			return marshalErr
		}
		if err = filelock.WriteFile(sortPath, content); err != nil {
			return err
		}
	}

	changed = false
	for _, target := range []*conf.DocumentTarget{cfg.DocCreateTarget, cfg.RefCreateTarget, cfg.DailyNoteTarget} {
		if target != nil && (target.Notebook == "" || target.Notebook == boxID) && target.Anchor.Kind == "document" && ids[target.Anchor.ID] != "" {
			target.Anchor.ID = ids[target.Anchor.ID]
			changed = true
		}
	}
	if !changed {
		return nil
	}
	content, err := json.MarshalIndent(cfg, "", "  ")
	if err != nil {
		return err
	}
	return filelock.WriteFile(confPath, content)
}
