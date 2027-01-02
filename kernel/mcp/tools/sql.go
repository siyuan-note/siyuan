// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package tools

import (
	"errors"
	"fmt"
	"sort"
	"strings"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/sql"
)

const sqlQueryDefaultLimit = 100

var SQLTool = &Tool{
	Name:        "sql",
	Description: "Read-only SQL on SiYuan's database. Actions: schema() for table definitions, type codes, hierarchy, search examples and native SQL embed create/read/update guidance; query(stmt, limit?) for statistics, arbitrary projections and structural searches. Results include raw structured rows and verified block links. Results default to at most 100 rows; use explicit LIMIT and OFFSET for pagination. For the frontend SQL search interface or dynamic document embeds, use SELECT b.* FROM blocks b to return complete block rows; ordinary search filters do not apply to SQL. Create or update document embeds through block tools, not SQL writes. Use block.get or block.get_kramdown to read specific blocks before answering about their content, rather than substituting SQL projections. Never switch to SQL to bypass block-tool notebook scope, ambiguity or access errors; pass the owning notebook for encrypted queries.",
	InputSchema: ToolSchema{
		Type: "object",
		Properties: map[string]Property{
			"limit":    {Type: "integer", Description: "Positive row cap for query, applied even with SQL LIMIT. Omit for the default 100 rows or the explicit SQL LIMIT on ordinary notebooks. Check truncated before requesting another page."},
			"action":   {Type: "string", Description: "Operation", Enum: []string{"query", "schema"}},
			"stmt":     {Type: "string", Description: "SQL SELECT statement. Results default to at most 100 rows; use LIMIT and OFFSET for pagination"},
			"notebook": {Type: "string", Description: "Owning notebook ID required for encrypted queries; the notebook must be unlocked. Omit for the normal notebook database. Selects the database, not a SQL row filter"},
		},
		Required: []string{"action"},
	},
	EffectScope: EffectScopeLocal,
	ActionEffects: map[string]ToolEffects{
		"":       {LocalRead: true},
		"query":  {LocalRead: true},
		"schema": {LocalRead: true},
	},
	Handler: sqlHandler,
}

func init() {
	register(SQLTool)
}

func sqlHandler(args map[string]any) (CallToolResult, error) {
	action, _ := args["action"].(string)
	if action == "schema" {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: sqlSchemaGuide}}}, nil
	}
	if action != "query" {
		if stmt, ok := args["stmt"].(string); ok && stmt != "" {
			return sqlQuery(args)
		}
		return CallToolResult{
			Content: []ContentItem{{Type: "text", Text: "unknown action '" + action + "', expected 'query' or 'schema'"}},
			IsError: true,
		}, nil
	}
	return sqlQuery(args)
}

func sqlQuery(args map[string]any) (CallToolResult, error) {
	stmt, _ := args["stmt"].(string)
	if stmt == "" {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "stmt is required"}}, IsError: true}, nil
	}

	stmt = strings.TrimSpace(stmt)

	if err := sql.CheckSingleStatement(stmt); err != nil {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "invalid SQL: " + err.Error()}}, IsError: true}, nil
	}

	boxID, _ := args["notebook"].(string)
	if boxID == "" {
		if err := sql.CheckReadonlyStatement(stmt); err != nil {
			return sqlCheckError(err)
		}
	} else if err := sql.CheckReadonlyStatementInBox(stmt, boxID); err != nil {
		return sqlCheckError(err)
	}

	limit, err := positiveInt(args, "limit", sqlQueryDefaultLimit)
	if err != nil {
		return blockToolError(err.Error())
	}
	var rows []map[string]any
	var info sql.QueryLimitInfo
	if _, explicit := args["limit"]; !explicit && boxID == "" {
		// 普通笔记本沿用 SQL 自带的外层 LIMIT。加密笔记本原本就有独立的默认行数上限。
		rows, info, err = sql.QueryWithLimitInfo(stmt, limit)
	} else {
		rows, info, err = sql.QueryWithRowLimitInfoInBox(stmt, limit, boxID)
	}
	if err != nil {
		return CallToolResult{Content: []ContentItem{{Type: "text", Text: "query failed: " + err.Error()}}, IsError: true}, nil
	}

	return sqlQueryResult(rows, info, boxID), nil
}

// sqlCheckError 只对非只读语句提示需要只读 SQL，语法错误、表或列不存在等按查询失败报告。
func sqlCheckError(err error) (CallToolResult, error) {
	if errors.Is(err, sql.ErrNotReadonlyStatement) {
		return blockToolError("readonly SQL required: " + err.Error())
	}
	return blockToolError("query failed: " + err.Error())
}

func sqlQueryResult(rows []map[string]any, info sql.QueryLimitInfo, boxID string) CallToolResult {
	if rows == nil {
		rows = []map[string]any{}
	}
	columns, candidateIDs := map[string]bool{}, map[string]bool{}
	for _, row := range rows {
		for column, value := range row {
			columns[column] = true
			if column == "id" || column == "block_id" || column == "root_id" || column == "parent_id" {
				if id, ok := value.(string); ok && ast.IsNodeIDPattern(id) {
					candidateIDs[id] = true
				}
			}
		}
	}
	columnNames, ids := []string{}, []string{}
	for column := range columns {
		columnNames = append(columnNames, column)
	}
	for id := range candidateIDs {
		ids = append(ids, id)
	}
	sort.Strings(columnNames)
	sort.Strings(ids)
	links := []map[string]string{}
	if len(ids) > 0 {
		var blocks []*sql.Block
		if boxID == "" {
			blocks = sql.GetBlocks(ids)
		} else {
			blocks = sql.GetBlocksInBox(ids, boxID)
		}
		for _, block := range blocks {
			if block != nil {
				links = append(links, map[string]string{"id": block.ID, "url": "siyuan://blocks/" + block.ID})
			}
		}
	}
	text := "no results"
	if len(rows) > 0 {
		text = formatSQLRows(rows, info.Truncated)
	}
	if len(links) > 0 {
		text += "\nBlocks:\n"
		for _, link := range links {
			text += "- [" + link["id"] + "](" + link["url"] + ")\n"
		}
	}
	return CallToolResult{
		Content: []ContentItem{{Type: "text", Text: text}},
		StructuredContent: map[string]any{"rows": rows, "columns": columnNames,
			"rowCount": len(rows), "possiblyTruncated": info.Truncated, "truncated": info.Truncated, "limit": info.Limit, "defaultLimit": sqlQueryDefaultLimit,
			"blocks": links},
		StructuredContentSet: true,
	}
}

func formatSQLRows(rows []map[string]any, possiblyTruncated bool) string {
	columns := keysOf(rows[0])
	sort.Strings(columns)

	var sb strings.Builder
	if possiblyTruncated {
		fmt.Fprintf(&sb, "Query results (%d rows; the %d-row limit may have truncated the result. Use an explicit LIMIT with OFFSET to paginate):\n\n", len(rows), len(rows))
	} else {
		fmt.Fprintf(&sb, "Query results (%d rows):\n\n", len(rows))
	}
	sb.WriteString("| ")
	sb.WriteString(strings.Join(columns, " | "))
	sb.WriteString(" |\n")
	sb.WriteString("|")
	sb.WriteString(strings.Repeat("---|", len(columns)))
	sb.WriteString("\n")
	for _, row := range rows {
		vals := make([]string, 0, len(columns))
		for _, k := range columns {
			value := fmt.Sprintf("%v", row[k])
			value = strings.ReplaceAll(value, "|", "\\|")
			value = strings.ReplaceAll(strings.ReplaceAll(value, "\r\n", "\n"), "\n", "<br>")
			vals = append(vals, value)
		}
		sb.WriteString("| ")
		sb.WriteString(strings.Join(vals, " | "))
		sb.WriteString(" |\n")
	}
	return sb.String()
}

func keysOf(m map[string]any) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	return keys
}
