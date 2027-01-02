// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package cmd

import (
	"encoding/json"
	"fmt"
	"os"
	"path"
	"strings"
	"text/tabwriter"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/treenode"

	"github.com/spf13/cobra"
)

var documentCmd = &cobra.Command{
	Use:   "document",
	Short: "Manage documents",
}

var documentListCmd = &cobra.Command{
	Use:   "list --notebook <id>",
	Short: "List documents in a notebook",
	RunE: func(cmd *cobra.Command, args []string) error {
		notebook, _ := cmd.Flags().GetString("notebook")
		docPath, err := documentParentPath(cmd, notebook)
		if err != nil {
			return err
		}
		hpath, _ := cmd.Flags().GetString("hpath")
		if notebook == "" {
			return fmt.Errorf("--notebook is required")
		}
		listPath, err := resolvePath(notebook, docPath, hpath)
		if err != nil {
			return err
		}
		files, _, err := model.ListDocTree(notebook, listPath, 0, false, false, 128)
		if err != nil {
			return err
		}
		switch outputFormat {
		case "json":
			data, _ := json.MarshalIndent(files, "", "  ")
			fmt.Println(string(data))
		default:
			printDocumentTable(files)
		}
		return nil
	},
}

var documentCreateCmd = &cobra.Command{
	Use:   "create --notebook <id> --title <title>",
	Short: "Create a document",
	RunE: func(cmd *cobra.Command, args []string) error {
		notebook, _ := cmd.Flags().GetString("notebook")
		title, _ := cmd.Flags().GetString("title")
		dir, err := documentParentPath(cmd, notebook)
		if err != nil {
			return err
		}
		markdown, _ := cmd.Flags().GetString("markdown")
		if notebook == "" {
			return fmt.Errorf("--notebook is required")
		}
		if title == "" {
			return fmt.Errorf("--title is required")
		}
		dir = normalizeDocumentCreateParentPath(dir)
		id := ast.NewNodeID()
		docPath := path.Join(dir, id+".sy")
		if err := model.ValidateCreateDoc(notebook, docPath, title); err != nil {
			return formatNotebookWriteError(notebook, err)
		}

		if dryRun {
			fmt.Printf("[dry-run] Would create document \"%s\" in notebook %s\n", title, notebook)
			return nil
		}

		_, err = model.CreateDocByMd(notebook, docPath, title, markdown, nil, nil)
		if err != nil {
			return formatNotebookWriteError(notebook, err)
		}
		model.AppendPushCreateEntry(notebook, docPath)
		fmt.Println(id)
		return nil
	},
}

func documentParentPath(cmd *cobra.Command, notebook string) (string, error) {
	if !cmd.Flags().Changed("parent") {
		return cmd.Flags().GetString("path")
	}
	id, _ := cmd.Flags().GetString("parent")
	if id == "" {
		return "/", nil
	}
	// CLI 不执行服务启动时的全量文档元数据恢复。按 ID 定位只需要目标笔记本的块树。
	if notebook == "" {
		return "", fmt.Errorf("--notebook is required")
	}
	parent := treenode.GetBlockTreeInExactBox(id, notebook)
	if parent == nil || parent.Type != "d" {
		return "", fmt.Errorf("parent document %s not found in notebook %s", id, notebook)
	}
	if model.IsBoxDoc(notebook, id) {
		return "/", nil
	}
	return parent.Path, nil
}

func normalizeDocumentCreateParentPath(parentPath string) string {
	if "" == parentPath {
		return "/"
	}
	return strings.TrimSuffix(path.Clean(parentPath), ".sy")
}

var documentGetCmd = &cobra.Command{
	Use:   "get --id <id>",
	Short: "Get document info",
	RunE: func(cmd *cobra.Command, args []string) error {
		id, _ := cmd.Flags().GetString("id")
		if id == "" {
			return fmt.Errorf("--id is required")
		}
		bt := treenode.GetBlockTree(id)
		if bt == nil {
			return fmt.Errorf("document not found: %s", id)
		}

		tree, err := model.LoadTreeByBlockID(id)
		if err != nil {
			return err
		}
		block, err := model.GetBlock(id, tree)
		if err != nil {
			return err
		}

		switch outputFormat {
		case "json":
			data, _ := json.MarshalIndent(block, "", "  ")
			fmt.Println(string(data))
		default:
			fmt.Printf("ID:       %s\n", block.ID)
			fmt.Printf("Title:    %s\n", block.Content)
			fmt.Printf("Type:     %s\n", block.Type)
			fmt.Printf("Box:      %s\n", block.Box)
			fmt.Printf("HPath:    %s\n", block.HPath)
			fmt.Printf("Created:  %s\n", block.Created)
			fmt.Printf("Updated:  %s\n", block.Updated)
		}
		return nil
	},
}

var documentRemoveCmd = &cobra.Command{
	Use:   "remove --id <id>",
	Short: "Remove a document",
	RunE: func(cmd *cobra.Command, args []string) error {
		id, _ := cmd.Flags().GetString("id")
		if id == "" {
			return fmt.Errorf("--id is required")
		}

		tree, err := model.LoadTreeByDocID(id)
		if err != nil {
			return err
		}

		if dryRun {
			fmt.Printf("[dry-run] Would remove document %s\n", id)
			return nil
		}

		if err = model.RemoveDoc(tree.Box, tree.Path); err != nil {
			return err
		}
		model.AppendPushRemoveEntry(tree.Box, tree.Path, id)
		parentPath := path.Dir(tree.Path) + ".sy"
		if parentPath != "/.sy" {
			model.AppendPushReloadDocInfoEntry(tree.Box, parentPath)
		}
		fmt.Println(id)
		return nil
	},
}

var documentRenameCmd = &cobra.Command{
	Use:   "rename --id <id> --title <title>",
	Short: "Rename a document",
	RunE: func(cmd *cobra.Command, args []string) error {
		id, _ := cmd.Flags().GetString("id")
		title, _ := cmd.Flags().GetString("title")
		if id == "" {
			return fmt.Errorf("--id is required")
		}
		if title == "" {
			return fmt.Errorf("--title is required")
		}

		tree, err := model.LoadTreeByDocID(id)
		if err != nil {
			return err
		}

		if dryRun {
			fmt.Printf("[dry-run] Would rename document %s to \"%s\"\n", id, title)
			return nil
		}

		if err := model.RenameDoc(tree.Box, tree.Path, title); err != nil {
			return err
		}
		model.AppendPushRenameEntry(tree.Box, tree.Path, title)
		fmt.Println(id)
		return nil
	},
}

var documentMoveCmd = &cobra.Command{
	Use:   "move --id <id> --notebook <id>",
	Short: "Move a document to another notebook",
	RunE: func(cmd *cobra.Command, args []string) error {
		id, _ := cmd.Flags().GetString("id")
		toNotebook, _ := cmd.Flags().GetString("notebook")
		toPath, err := documentParentPath(cmd, toNotebook)
		if err != nil {
			return err
		}
		hpath, _ := cmd.Flags().GetString("hpath")
		if id == "" || toNotebook == "" {
			return fmt.Errorf("--id and --notebook are required")
		}

		tree, err := model.LoadTreeByDocID(id)
		if err != nil {
			return err
		}
		targetPath, err := resolveDocumentMovePath(toNotebook, toPath, hpath, treenode.ReadDocumentTitle(tree.Root).Text)
		if err != nil {
			return err
		}

		if dryRun {
			fmt.Printf("[dry-run] Would move document %s to notebook %s\n", id, toNotebook)
			return nil
		}

		if err := model.MoveDocs([]string{tree.Path}, toNotebook, targetPath, nil); err != nil {
			return err
		}
		model.AppendPushReloadFiletreeEntry()
		fmt.Println(id)
		return nil
	},
}

var documentDuplicateCmd = &cobra.Command{
	Use:   "duplicate --id <id>",
	Short: "Duplicate a document",
	RunE: func(cmd *cobra.Command, args []string) error {
		id, _ := cmd.Flags().GetString("id")
		if id == "" {
			return fmt.Errorf("--id is required")
		}

		tree, err := model.LoadTreeByDocID(id)
		if err != nil {
			return err
		}

		if dryRun {
			fmt.Printf("[dry-run] Would duplicate document %s\n", id)
			return nil
		}

		if err = model.DuplicateDoc(tree); err != nil {
			return err
		}
		model.AppendPushReloadFiletreeEntry()
		fmt.Println(tree.ID)
		return nil
	},
}

var documentInfoCmd = &cobra.Command{
	Use:   "info --id <id>",
	Short: "Get document info",
	RunE: func(cmd *cobra.Command, args []string) error {
		id, _ := cmd.Flags().GetString("id")
		if id == "" {
			return fmt.Errorf("--id is required")
		}
		info, err := model.GetDocInfo(id)
		if err != nil {
			return err
		}
		switch outputFormat {
		case "json":
			data, _ := json.MarshalIndent(info, "", "  ")
			fmt.Println(string(data))
		default:
			fmt.Printf("ID:           %s\n", info.ID)
			fmt.Printf("RootID:       %s\n", info.RootID)
			fmt.Printf("Title:        %s\n", info.Name)
			fmt.Printf("RefCount:     %d\n", info.RefCount)
			fmt.Printf("SubFileCount: %d\n", info.SubFileCount)
		}
		return nil
	},
}

func resolvePath(boxID, userPath, hpath string) (string, error) {
	var lookupErr error
	result, err := resolvePathWithLookup(userPath, hpath, func(targetHPath string) (string, bool) {
		var bt *treenode.BlockTree
		bt, lookupErr = model.ResolveLegacyDocumentPath(boxID, targetHPath, false)
		if lookupErr != nil || bt == nil {
			return "", false
		}
		return bt.Path, true
	})
	if lookupErr != nil {
		return "", lookupErr
	}
	return result, err
}

func resolvePathWithLookup(userPath, hpath string, lookup func(string) (string, bool)) (string, error) {
	if "" != userPath {
		return userPath, nil
	}
	if "" == hpath {
		return "/", nil
	}

	targetHPath := path.Clean("/" + strings.TrimPrefix(hpath, "/"))
	if "/" == targetHPath {
		return "/", nil
	}
	if targetPath, found := lookup(targetHPath); found {
		return targetPath, nil
	}
	return "", fmt.Errorf("target human-readable path not found: %s", targetHPath)
}

func resolveDocumentMovePath(boxID, userPath, hpath, sourceTitle string) (string, error) {
	var lookupErr error
	result, err := resolveDocumentMovePathWithLookup(userPath, hpath, sourceTitle, func(targetHPath string) (string, bool) {
		var bt *treenode.BlockTree
		bt, lookupErr = model.ResolveLegacyDocumentPath(boxID, targetHPath, true)
		if lookupErr != nil || bt == nil {
			return "", false
		}
		return bt.Path, true
	})
	if lookupErr != nil {
		return "", lookupErr
	}
	return result, err
}

func resolveDocumentMovePathWithLookup(
	userPath, hpath, sourceTitle string,
	lookup func(string) (string, bool),
) (string, error) {
	if "" != userPath {
		return userPath, nil
	}
	if "" == hpath {
		return "/", nil
	}

	targetHPath := path.Clean("/" + strings.TrimPrefix(hpath, "/"))
	if "/" == targetHPath {
		return "/", nil
	}

	if sourceTitle == path.Base(targetHPath) {
		targetHPath = path.Dir(targetHPath)
		if "/" == targetHPath {
			return "/", nil
		}
	}

	if targetPath, found := lookup(targetHPath); found {
		return targetPath, nil
	}
	return "", fmt.Errorf("target human-readable path not found: %s", targetHPath)
}

var documentSearchCmd = &cobra.Command{
	Use:   "search <keyword>",
	Short: "Search documents by keyword",
	Args:  cobra.MinimumNArgs(1),
	RunE: func(cmd *cobra.Command, args []string) error {
		keyword := args[0]
		if keyword == "" {
			return fmt.Errorf("keyword is required")
		}
		docs, hasMore := model.SearchDocsWithLimitInfo(keyword, false, nil)
		switch outputFormat {
		case "json":
			if hasMore {
				cmd.PrintErrln("Document search results truncated. Use a more specific keyword to find the others.")
			}
			data, _ := json.MarshalIndent(docs, "", "  ")
			fmt.Println(string(data))
		default:
			if len(docs) == 0 {
				fmt.Println("No documents found.")
				return nil
			}
			w := tabwriter.NewWriter(os.Stdout, 0, 0, 2, ' ', 0)
			fmt.Fprintln(w, "TYPE\tID\tNAME\tHPATH")
			for _, d := range docs {
				typ, id, name := model.SearchDocDisplayFields(d)
				fmt.Fprintf(w, "%s\t%s\t%s\t%s\n", typ, id, name, d["hPath"])
			}
			w.Flush()
			if hasMore {
				fmt.Printf("\nShowing %d result(s). More documents match. Use a more specific keyword to find the others\n", len(docs))
			} else {
				fmt.Printf("\n%d document(s)\n", len(docs))
			}
		}
		return nil
	},
}

func printDocumentTable(files []*model.File) {
	w := tabwriter.NewWriter(os.Stdout, 0, 0, 2, ' ', 0)
	fmt.Fprintln(w, "ID\tNAME\tPATH\tSIZE\tCOUNT\tMTIME")
	for _, f := range files {
		fmt.Fprintf(w, "%s\t%s\t%s\t%s\t%d\t%s\n", f.ID, f.Name, f.Path, f.HSize, f.Count, f.HMtime)
	}
	w.Flush()
}

func init() {
	documentListCmd.Flags().String("notebook", "", "notebook ID")
	documentListCmd.Flags().String("path", "", "internal path (default /)")
	documentListCmd.Flags().String("hpath", "", "human-readable path, e.g. /归档/文章")

	documentCreateCmd.Flags().String("notebook", "", "notebook ID")
	documentCreateCmd.Flags().String("title", "", "document title")
	documentCreateCmd.Flags().String("path", "", "parent document path (default /)")
	documentCreateCmd.Flags().String("markdown", "", "initial markdown content")

	documentGetCmd.Flags().String("id", "", "document block ID")
	documentRemoveCmd.Flags().String("id", "", "document block ID")
	documentRenameCmd.Flags().String("id", "", "document block ID")
	documentRenameCmd.Flags().String("title", "", "new document title")

	documentMoveCmd.Flags().String("id", "", "document block ID to move")
	documentMoveCmd.Flags().String("notebook", "", "target notebook ID")
	documentMoveCmd.Flags().String("path", "", "target internal path (default /)")
	documentMoveCmd.Flags().String("hpath", "", "target human-readable path")

	documentDuplicateCmd.Flags().String("id", "", "document block ID to duplicate")
	documentInfoCmd.Flags().String("id", "", "document block ID")

	for _, command := range []*cobra.Command{documentCreateCmd, documentMoveCmd, documentListCmd} {
		command.Flags().String("parent", "", "parent document ID (empty for notebook root)")
		command.MarkFlagsMutuallyExclusive("parent", "path")
		if command.Flags().Lookup("hpath") != nil {
			command.MarkFlagsMutuallyExclusive("parent", "hpath")
		}
	}
	rootCmd.AddCommand(documentCmd)
	documentCmd.AddCommand(documentListCmd)
	documentCmd.AddCommand(documentCreateCmd)
	documentCmd.AddCommand(documentGetCmd)
	documentCmd.AddCommand(documentRemoveCmd)
	documentCmd.AddCommand(documentRenameCmd)
	documentCmd.AddCommand(documentMoveCmd)
	documentCmd.AddCommand(documentDuplicateCmd)
	documentCmd.AddCommand(documentInfoCmd)
	documentCmd.AddCommand(documentSearchCmd)
}
