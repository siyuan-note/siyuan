// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package cmd

import (
	"encoding/json"
	"fmt"
	"os"
	"text/tabwriter"

	"github.com/siyuan-note/siyuan/kernel/mcp/tools"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/treenode"

	"github.com/spf13/cobra"
)

var refCmd = &cobra.Command{
	Use:   "ref",
	Short: "Backlinks and references",
}

var refBacklinksCmd = &cobra.Command{
	Use:   "backlinks --id <id>",
	Short: "Get backlinks for a block",
	RunE: func(cmd *cobra.Command, args []string) error {
		id, _ := cmd.Flags().GetString("id")
		if id == "" {
			return fmt.Errorf("--id is required")
		}

		if treenode.GetBlockTree(id) == nil {
			return fmt.Errorf("block not found: %s", id)
		}

		keyword, _ := cmd.Flags().GetString("keyword")
		sortMode, _ := cmd.Flags().GetInt("sort")
		if err := tools.CheckOption("--sort", sortMode, 0, 1, 2, 3, 4, 5, 7, 8, 9, 10); err != nil {
			return err
		}

		_, backlinks, _, count, _ := model.GetBacklink2(id, keyword, "", sortMode, 0, model.Conf.Editor.Load().BacklinkContainChildren)

		switch outputFormat {
		case "json":
			data, _ := json.MarshalIndent(backlinks, "", "  ")
			fmt.Println(string(data))
		default:
			printPathTable(backlinks, false)
		}

		fmt.Printf("\n%d backlink(s)\n", count)
		return nil
	},
}

var refMentionsCmd = &cobra.Command{
	Use:   "mentions --id <id>",
	Short: "Get mentions for a block",
	RunE: func(cmd *cobra.Command, args []string) error {
		id, _ := cmd.Flags().GetString("id")
		if id == "" {
			return fmt.Errorf("--id is required")
		}

		if treenode.GetBlockTree(id) == nil {
			return fmt.Errorf("block not found: %s", id)
		}

		keyword, _ := cmd.Flags().GetString("keyword")
		sortMode, _ := cmd.Flags().GetInt("sort")
		if err := tools.CheckOption("--sort", sortMode, 0, 1, 2, 3, 4, 5, 9, 10); err != nil {
			return err
		}

		_, _, backmentions, _, count := model.GetBacklink2(id, "", keyword, 0, sortMode, model.Conf.Editor.Load().BacklinkContainChildren)

		switch outputFormat {
		case "json":
			data, _ := json.MarshalIndent(backmentions, "", "  ")
			fmt.Println(string(data))
		default:
			printPathTable(backmentions, false)
		}

		fmt.Printf("\n%d mention(s)\n", count)
		return nil
	},
}

var refRefreshCmd = &cobra.Command{
	Use:   "refresh --id <id>",
	Short: "Refresh backlinks for a block",
	RunE: func(cmd *cobra.Command, args []string) error {
		id, _ := cmd.Flags().GetString("id")
		if id == "" {
			return fmt.Errorf("--id is required")
		}

		if treenode.GetBlockTree(id) == nil {
			return fmt.Errorf("block not found: %s", id)
		}

		if dryRun {
			fmt.Printf("[dry-run] Would refresh backlinks for block %s\n", id)
			return nil
		}

		model.RefreshBacklink(id)
		fmt.Println("ok")
		return nil
	},
}

func printPathTable(paths []*model.Path, showBox bool) {
	if len(paths) == 0 {
		fmt.Println("(none)")
		return
	}

	w := tabwriter.NewWriter(os.Stdout, 0, 0, 2, ' ', 0)
	if showBox {
		fmt.Fprintln(w, "ID\tTYPE\tNAME\tHPATH\tCOUNT")
	} else {
		fmt.Fprintln(w, "ID\tTYPE\tNAME\tCOUNT")
	}
	for _, p := range paths {
		name := p.Name
		if name == "" {
			name = truncate(p.HPath, 40)
		}
		if showBox {
			fmt.Fprintf(w, "%s\t%s\t%s\t%s\t%d\n", p.ID, p.NodeType, name, p.HPath, p.Count)
		} else {
			fmt.Fprintf(w, "%s\t%s\t%s\t%d\n", p.ID, p.NodeType, name, p.Count)
		}
	}
	w.Flush()
}

func init() {
	refBacklinksCmd.Flags().String("id", "", "block ID")
	refBacklinksCmd.Flags().String("keyword", "", "filter by keyword")
	const documentSort = "sort: 0=name-asc 1=name-desc 2=updated-asc 3=updated-desc 4=alphanum-asc 5=alphanum-desc 9=created-asc 10=created-desc"
	refBacklinksCmd.Flags().Int("sort", 0, documentSort+" 7=ref-count-asc 8=ref-count-desc")

	refMentionsCmd.Flags().String("id", "", "block ID")
	refMentionsCmd.Flags().String("keyword", "", "filter by keyword")
	refMentionsCmd.Flags().Int("sort", 0, documentSort)

	refRefreshCmd.Flags().String("id", "", "block ID")

	rootCmd.AddCommand(refCmd)
	refCmd.AddCommand(refBacklinksCmd)
	refCmd.AddCommand(refMentionsCmd)
	refCmd.AddCommand(refRefreshCmd)
}
