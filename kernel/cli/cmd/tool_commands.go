// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package cmd

import (
	"slices"
	"strings"

	"github.com/siyuan-note/siyuan/kernel/mcp/tools"
	"github.com/spf13/cobra"
)

func toolGroup(parent *cobra.Command, name, short string) *cobra.Command {
	cmd := &cobra.Command{Use: name, Short: short}
	parent.AddCommand(cmd)
	return cmd
}

func init() {
	toolCommand{tools.AssetTool, "create_html", "create-html", "Save HTML as an asset and insert a sandboxed IFrame", "id html", "name parentID previousID nextID"}.addTo(assetCmd)
	toolCommand{tools.FileTool, "edit", "edit <path>", "Apply exact replacements using the revision from file read --with-metadata", "expectedRevision edits", ""}.addTo(fileCmd)
	toolCommand{tools.SQLTool, "schema", "schema", "Show SQL tables, block types and query examples", "", ""}.addTo(sqlCmd)
	toolCommand{tools.SystemTool, "version", "version", "Show kernel version", "", ""}.addTo(systemCmd)
	toolCommand{tools.SystemTool, "workspace", "workspace", "Show current workspace, version and container", "", ""}.addTo(systemCmd)
	registerDatabaseCommands()
	refBatchQuerySpec.addTo(refCmd)
	registerMediaCommands()
	registerNetworkCommands()
	registerExtensionCommands()
}

var databaseBindingsSpec = toolCommand{tools.DatabaseTool, "bindings", "bindings", "Look up exact block or row bindings", "id", "blockIDs itemIDs notebook"}
var databaseRowsSpec = toolCommand{tools.DatabaseTool, "rows", "rows", "Read exact database rows in request order", "id itemIDs", "viewID keyIDs includeColumns notebook"}
var refBatchQuerySpec = toolCommand{tools.RefTool, "batch_query", "batch-query", "Read exact indexed block reference edges", "ids direction", "page pageSize notebook"}

func registerDatabaseCommands() {
	db := tools.DatabaseTool
	databaseBindingsSpec.addTo(databaseCmd)
	databaseRowsSpec.addTo(databaseCmd)
	view := toolGroup(databaseCmd, "view", "Manage database views and their settings")
	items := toolGroup(databaseCmd, "items", "Add or update multiple rows and manage their parents")
	sub := toolGroup(databaseCmd, "sub-items", "Manage database row hierarchy")
	toolCommand{db, "create", "create", "Insert a database under a parent block", "parentID", "name primaryKeyName layout keys previousID nextID"}.addTo(databaseCmd)
	toolCommand{db, "key_update", "update", "Update field settings", "id keyID config", ""}.addTo(databaseKeyCmd)
	toolCommand{db, "key_set_template", "set-template", "Set or clear a template field formula", "id keyID template", ""}.addTo(databaseKeyCmd)
	toolCommand{db, "items_add", "add", "Insert up to 100 rows in one transaction", "id items", ""}.addTo(items)
	toolCommand{db, "items_update", "update", "Update up to 1000 cells in one transaction", "id updates", ""}.addTo(items)
	toolCommand{db, "items_reparent", "reparent", "Move rows to a parent or the root", "id itemIDs parentItemID", ""}.addTo(items)
	toolCommand{db, "sub_items_set", "set", "Enable or disable sub-items", "id subItemsEnabled", "viewID"}.addTo(sub)
	toolCommand{db, "sub_items_display_set", "display-set", "Choose flat or nested rows", "id viewID subItemsDisplay", ""}.addTo(sub)
	toolCommand{db, "view_get", "get", "Read view settings, field IDs and revision", "id blockID viewID", ""}.addTo(view)
	toolCommand{db, "view_add", "add", "Add a view", "id blockID", "name layout"}.addTo(view)
	toolCommand{db, "view_duplicate", "duplicate", "Duplicate a view", "id blockID viewID", "name"}.addTo(view)
	toolCommand{db, "view_remove", "remove", "Remove a view", "id blockID viewID", ""}.addTo(view)
	toolCommand{db, "view_update", "update", "Update view name, icon or description", "id blockID viewID", "name icon desc"}.addTo(view)
	toolCommand{db, "view_move", "move", "Reorder a view", "id blockID viewID previousID", ""}.addTo(view)
	toolCommand{db, "view_field_move", "field-move", "Reorder a field in this view", "id blockID viewID keyID previousID", ""}.addTo(view)
	toolCommand{db, "view_visibility_set", "visibility-set", "Replace the visible views on one database block", "id blockID viewIDs", ""}.addTo(view)
	toolCommand{db, "view_filters_set", "filters-set", "Replace the view filters", "id blockID viewID revision filters", ""}.addTo(view)
	toolCommand{db, "view_sorts_set", "sorts-set", "Replace the view sort rules", "id blockID viewID revision sorts", ""}.addTo(view)
	toolCommand{db, "view_group_set", "group-set", "Replace the view grouping", "id blockID viewID revision group", ""}.addTo(view)
	toolCommand{db, "view_layout_set", "layout-set", "Change the view layout", "id blockID viewID revision layout", ""}.addTo(view)
}

func registerMediaCommands() {
	image := toolGroup(rootCmd, "image", "List, prepare or generate document images")
	pdf := toolGroup(rootCmd, "pdf", "Inspect and extract raster images embedded in referenced PDFs")
	toolCommand{tools.ImageTool, "list", "list", "List local images referenced by a document", "documentID", ""}.addTo(image)
	toolCommand{tools.ImageTool, "analyze", "analyze", "Prepare an image for analysis and return base64 data without calling a model", "documentID assetPath", "detail"}.addTo(image)
	toolCommand{tools.ImageTool, "generate", "generate", "Generate an asset using the configured image provider (may incur charges)", "documentID prompt", "size quality outputFormat"}.addTo(image)
	toolCommand{tools.PDFTool, "list", "list", "List embedded images and the PDF revision", "documentID path", "pages offset limit revision"}.addTo(pdf)
	toolCommand{tools.PDFTool, "preview", "preview", "Return a selected image as base64 data", "documentID path revision page object", ""}.addTo(pdf)
	toolCommand{tools.PDFTool, "extract", "extract", "Save selected images to the target document's notebook", "documentID path revision id images", ""}.addTo(pdf)
	flashcard := toolGroup(rootCmd, "flashcard", "Manage flashcards and inspect review sets")
	for _, name := range []string{"list_review_sets", "get_review_set", "query_cards", "get_stats", "add_cards", "update_card", "remove_cards"} {
		tool := tools.GetTool("flashcard_" + name)
		var optional []string
		for key := range tool.InputSchema.Properties {
			if !slices.Contains(tool.InputSchema.Required, key) {
				optional = append(optional, key)
			}
		}
		slices.Sort(optional)
		spec := toolCommand{tool, "", strings.ReplaceAll(name, "_", "-"), tool.Description, strings.Join(tool.InputSchema.Required, " "), strings.Join(optional, " ")}
		flashcard.AddCommand(spec.command())
	}
}

func registerNetworkCommands() {
	web := toolGroup(rootCmd, "web", "Use configured web providers (external requests may incur charges)")
	toolCommand{tools.WebSearchTool, "", "search", "Search the web", "query", ""}.addTo(web)
	toolCommand{tools.WebFetchTool, "", "fetch", "Fetch a page as Markdown or text", "url", "format"}.addTo(web)
	http := toolGroup(rootCmd, "http-request", "Send HTTP requests and return the raw response")
	for _, method := range tools.HTTPRequestTool.InputSchema.Properties["action"].Enum {
		spec := toolCommand{tools.HTTPRequestTool, method, method, "Send an HTTP " + strings.ToUpper(method) + " request", "url", "headers body"}
		http.AddCommand(spec.command())
	}
	toolCommand{tools.UnzipTool, "", "unzip", "Extract a ZIP archive inside the workspace", "zipPath destPath", ""}.addTo(rootCmd)
}

func registerExtensionCommands() {
	skill := toolGroup(rootCmd, "skill", "Manage workspace skills")
	bazaar := toolGroup(rootCmd, "bazaar", "Manage Bazaar packages (plugins can execute third-party code)")
	// 托管插件项目和内置开发技能的加载需要应用内授权上下文。
	s, b := tools.SkillTool, tools.BazaarTool
	toolCommand{s, "list", "list", "List skills", "", "source"}.addTo(skill)
	toolCommand{s, "load", "load", "Read a skill or bundled resource", "name", ""}.addTo(skill)
	toolCommand{s, "save", "save", "Save a workspace skill", "name content", ""}.addTo(skill)
	toolCommand{s, "install", "install", "Install a skill from a URL or GitHub repository", "url", ""}.addTo(skill)
	toolCommand{s, "remove", "remove", "Remove a workspace skill", "name", ""}.addTo(skill)
	toolCommand{s, "rename", "rename", "Rename a workspace skill", "name new_name", ""}.addTo(skill)
	toolCommand{s, "status", "status", "Compare a skill with its installation digest", "name", ""}.addTo(skill)
	toolCommand{s, "check-update", "check-update", "Check tracked installations for GitHub updates", "", "name"}.addTo(skill)
	toolCommand{b, "list", "list", "Search the public Bazaar", "pkgType", "keyword offset limit frontend"}.addTo(bazaar)
	toolCommand{b, "installed", "installed", "List installed packages", "pkgType", "keyword enabled offset limit frontend"}.addTo(bazaar)
	toolCommand{b, "updates", "updates", "Check for available updates", "", "pkgType frontend offset limit keyword"}.addTo(bazaar)
	toolCommand{b, "readme", "readme", "Show a package README", "pkgType packageName", "frontend"}.addTo(bazaar)
	toolCommand{b, "install", "install", "Install a package", "pkgType packageName frontend", ""}.addTo(bazaar)
	toolCommand{b, "update", "update", "Update a package", "pkgType packageName frontend", ""}.addTo(bazaar)
	toolCommand{b, "update_all", "update-all", "Update exact package revisions returned by updates", "packages frontend", ""}.addTo(bazaar)
	toolCommand{b, "uninstall", "uninstall", "Uninstall a package", "pkgType packageName", "frontend"}.addTo(bazaar)
	toolCommand{b, "enable", "enable", "Enable a plugin", "pkgType packageName frontend", ""}.addTo(bazaar)
	toolCommand{b, "disable", "disable", "Disable a plugin", "pkgType packageName", "frontend"}.addTo(bazaar)
	toolCommand{b, "install_local", "install-local", "Install a local ZIP", "path frontend", "overwrite expectedPackageHash expectedInstalledRevision"}.addTo(bazaar)
}
