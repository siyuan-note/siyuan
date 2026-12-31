// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package sql

import (
	"bytes"
	"database/sql"
	"encoding/json"
	"fmt"
	"slices"
	"sort"
	"strings"

	"github.com/88250/gulu"
	"github.com/88250/lute/parse"
	"github.com/emirpasic/gods/sets/hashset"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/search"
)

type BlockRefEdge struct {
	SourceBlockID string `json:"sourceBlockID"`
	SourceRootID  string `json:"sourceRootID"`
	TargetBlockID string `json:"targetBlockID"`
	Type          string `json:"type"`
}

// 先在同一索引里检查两端，再进行去重和分页，避免已关闭笔记本的残留引用影响 hasMore。
func QueryBlockRefEdges(boxID string, ids []string, outgoing bool, offset, limit int) ([]BlockRefEdge, error) {
	column := "r.def_block_id"
	if outgoing {
		column = "r.block_id"
	}
	args := make([]any, 0, len(ids)+2)
	for _, id := range ids {
		args = append(args, id)
	}
	args = append(args, limit, offset)
	placeholders := strings.TrimSuffix(strings.Repeat("?,", len(ids)), ",")
	rows, err := queryForBox(boxID, `SELECT DISTINCT r.block_id, r.root_id, r.def_block_id, r.type
 FROM refs r
 JOIN blocks src ON src.id = r.block_id AND src.root_id = r.root_id
 JOIN blocks dst ON dst.id = r.def_block_id
 WHERE `+column+` IN (`+placeholders+`)
 ORDER BY r.block_id, r.def_block_id, r.type, r.root_id LIMIT ? OFFSET ?`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	edges := []BlockRefEdge{}
	for rows.Next() {
		var edge BlockRefEdge
		if err = rows.Scan(&edge.SourceBlockID, &edge.SourceRootID, &edge.TargetBlockID, &edge.Type); err != nil {
			return nil, err
		}
		edges = append(edges, edge)
	}
	return edges, rows.Err()
}

func GetRefDuplicatedDefRootIDs() (ret []string) {
	rows, err := query("SELECT DISTINCT def_block_root_id FROM `refs` GROUP BY def_block_id, def_block_root_id, block_id HAVING COUNT(*) > 1")
	if err != nil {
		logging.LogErrorf("sql query failed: %s", err)
		return
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		rows.Scan(&id)
		ret = append(ret, id)
	}
	return
}

func QueryVirtualRefKeywords(name, alias, anchor, doc bool, searchIgnoreLines, refSearchIgnoreLines []string, boxIDs ...string) (ret []string) {
	boxID := ""
	if len(boxIDs) > 0 {
		boxID = boxIDs[0]
	}
	if name {
		ret = append(ret, queryNames(searchIgnoreLines, boxID)...)
	}
	if alias {
		ret = append(ret, queryAliases(searchIgnoreLines, boxID)...)
	}
	if anchor {
		ret = append(ret, queryRefTexts(refSearchIgnoreLines, boxID)...)
	}
	if doc {
		ret = append(ret, queryDocTitles(searchIgnoreLines, boxID)...)
	}
	ret = gulu.Str.RemoveDuplicatedElem(ret)
	sort.SliceStable(ret, func(i, j int) bool {
		return len(ret[i]) >= len(ret[j])
	})
	return
}

func queryRefTexts(refSearchIgnoreLines []string, boxIDs ...string) (ret []string) {
	ret = []string{}
	sqlStmt := "SELECT DISTINCT content FROM refs WHERE 1 = 1"
	buf := bytes.Buffer{}
	for _, line := range refSearchIgnoreLines {
		buf.WriteString(" AND ")
		buf.WriteString(line)
	}
	sqlStmt += buf.String()
	sqlStmt += " LIMIT 10240"
	boxID := ""
	if len(boxIDs) > 0 {
		boxID = boxIDs[0]
	}
	rows, err := queryForBox(boxID, sqlStmt)
	if err != nil {
		logging.LogErrorf("sql query [%s] failed: %s", sqlStmt, err)
		return
	}
	defer rows.Close()

	set := hashset.New()
	for rows.Next() {
		var refText string
		rows.Scan(&refText)
		if "" == strings.TrimSpace(refText) {
			continue
		}
		set.Add(refText)
	}
	for _, refText := range set.Values() {
		ret = append(ret, refText.(string))
	}
	return
}

// ExistRefByDefIDsInBox 检查指定笔记本索引中是否存在来自删除集合外部的引用。
func ExistRefByDefIDsInBox(defIDs, defRootIDs, excludeBlockIDs, excludeRootIDs []string, boxID string) (ret bool, err error) {
	const batchSize = 900

	defIDs = FilterNonEmptyRefCheckIDs(defIDs)
	defRootIDs = FilterNonEmptyRefCheckIDs(defRootIDs)
	excludeBlockIDs = FilterNonEmptyRefCheckIDs(excludeBlockIDs)
	excludeRootIDs = FilterNonEmptyRefCheckIDs(excludeRootIDs)
	excludeBlockIDSet := map[string]struct{}{}
	for _, id := range excludeBlockIDs {
		excludeBlockIDSet[id] = struct{}{}
	}
	excludeRootIDSet := map[string]struct{}{}
	for _, id := range excludeRootIDs {
		excludeRootIDSet[id] = struct{}{}
	}
	exist := func(column string, ids []string) (bool, error) {
		for start := 0; start < len(ids); start += batchSize {
			end := min(len(ids), start+batchSize)
			batch := ids[start:end]
			placeholders := strings.TrimSuffix(strings.Repeat("?,", len(batch)), ",")
			args := make([]any, 0, len(batch))
			for _, id := range batch {
				args = append(args, id)
			}
			rows, queryErr := queryForBox(boxID, "SELECT block_id, root_id FROM refs WHERE "+column+" IN ("+placeholders+")", args...)
			if queryErr != nil {
				return false, queryErr
			}
			for rows.Next() {
				var blockID, rootID string
				if scanErr := rows.Scan(&blockID, &rootID); scanErr != nil {
					rows.Close()
					return false, scanErr
				}
				if "" == strings.TrimSpace(blockID) || "" == strings.TrimSpace(rootID) {
					continue
				}
				if _, excluded := excludeBlockIDSet[blockID]; excluded {
					continue
				}
				if _, excluded := excludeRootIDSet[rootID]; excluded {
					continue
				}
				if closeErr := rows.Close(); closeErr != nil {
					return false, closeErr
				}
				return true, nil
			}
			if rowsErr := rows.Err(); rowsErr != nil {
				rows.Close()
				return false, rowsErr
			}
			if closeErr := rows.Close(); closeErr != nil {
				return false, closeErr
			}
		}
		return false, nil
	}

	if ret, err = exist("def_block_id", defIDs); err != nil || ret {
		return
	}
	ret, err = exist("def_block_root_id", defRootIDs)
	return
}

// ExistRefByDefIDs 检查全局库及所有已打开加密库中来自删除集合外部的引用。
func ExistRefByDefIDs(defIDs, defRootIDs, excludeBlockIDs, excludeRootIDs []string) (ret bool, err error) {
	if ret, err = ExistRefByDefIDsInBox(defIDs, defRootIDs, excludeBlockIDs, excludeRootIDs, ""); err != nil || ret {
		return
	}
	for _, boxID := range GetEncryptedBoxIDs() {
		if ret, err = ExistRefByDefIDsInBox(defIDs, defRootIDs, excludeBlockIDs, excludeRootIDs, boxID); err != nil || ret {
			return
		}
	}
	return
}

// QueryBoundBlockAVIDsInBox 查询删除集合中绑定块所属的属性视图。
func QueryBoundBlockAVIDsInBox(blockIDs, rootIDs []string, boxID string) (ret map[string][]string, err error) {
	const batchSize = 900

	blockIDs = FilterNonEmptyRefCheckIDs(blockIDs)
	rootIDs = FilterNonEmptyRefCheckIDs(rootIDs)
	ret = map[string][]string{}
	queryByColumn := func(column string, ids []string) error {
		for start := 0; start < len(ids); start += batchSize {
			end := min(len(ids), start+batchSize)
			batch := ids[start:end]
			placeholders := strings.TrimSuffix(strings.Repeat("?,", len(batch)), ",")
			args := make([]any, 0, len(batch))
			for _, id := range batch {
				args = append(args, id)
			}
			args = append(args, av.NodeAttrNameAvs+"=")
			rows, queryErr := queryForBox(boxID, "SELECT id, ial FROM blocks WHERE "+column+" IN ("+placeholders+") AND instr(ial, ?) > 0", args...)
			if nil != queryErr {
				return queryErr
			}
			for rows.Next() {
				var blockID, ialContent string
				if scanErr := rows.Scan(&blockID, &ialContent); nil != scanErr {
					rows.Close()
					return scanErr
				}
				if "" == strings.TrimSpace(blockID) {
					continue
				}
				ialContent = strings.TrimPrefix(ialContent, "{:")
				ialContent = strings.TrimSuffix(ialContent, "}")
				for _, kv := range parse.Tokens2IAL([]byte(ialContent)) {
					if 2 > len(kv) || av.NodeAttrNameAvs != kv[0] {
						continue
					}
					for avID := range strings.SplitSeq(kv[1], ",") {
						avID = strings.TrimSpace(avID)
						if "" != avID && !gulu.Str.Contains(avID, ret[blockID]) {
							ret[blockID] = append(ret[blockID], avID)
						}
					}
				}
			}
			if rowsErr := rows.Err(); nil != rowsErr {
				rows.Close()
				return rowsErr
			}
			if closeErr := rows.Close(); nil != closeErr {
				return closeErr
			}
		}
		return nil
	}

	if err = queryByColumn("id", blockIDs); nil != err {
		return
	}
	err = queryByColumn("root_id", rootIDs)
	return
}

// FilterNonEmptyRefCheckIDs 去空格、去空串并去重，保留首次出现的顺序。
// 供引用校验的多个入参列表共用，避免调用方各自实现一份。
func FilterNonEmptyRefCheckIDs(ids []string) (ret []string) {
	seen := map[string]struct{}{}
	for _, id := range ids {
		id = strings.TrimSpace(id)
		if "" == id {
			continue
		}
		if _, exists := seen[id]; exists {
			continue
		}
		seen[id] = struct{}{}
		ret = append(ret, id)
	}
	return
}

// QueryBoundBlockAVIDs 查询全局库及所有已打开加密库中删除集合内的数据库绑定块。
func QueryBoundBlockAVIDs(blockIDs, rootIDs []string) (ret map[string][]string, err error) {
	ret = map[string][]string{}
	merge := func(boxID string) error {
		boxRet, queryErr := QueryBoundBlockAVIDsInBox(blockIDs, rootIDs, boxID)
		if nil != queryErr {
			return queryErr
		}
		for blockID, avIDs := range boxRet {
			for _, avID := range avIDs {
				if !gulu.Str.Contains(avID, ret[blockID]) {
					ret[blockID] = append(ret[blockID], avID)
				}
			}
		}
		return nil
	}
	if err = merge(""); nil != err {
		return
	}
	for _, boxID := range GetEncryptedBoxIDs() {
		if err = merge(boxID); nil != err {
			return
		}
	}
	return
}

func QueryRootBlockRefCounts(ids []string) (ret map[string]int) {
	ret = map[string]int{}
	if nil == db || len(ids) == 0 {
		return
	}

	boxIDs := append([]string{""}, GetEncryptedBoxIDs()...)
	for batch := range slices.Chunk(gulu.Str.RemoveDuplicatedElem(ids), queryRefsByDefIDsBatchSize) {
		args := make([]any, len(batch))
		for i, id := range batch {
			args[i] = id
		}
		stmt := "SELECT def_block_root_id, COUNT(DISTINCT block_id) FROM refs WHERE def_block_root_id IN (" +
			strings.TrimSuffix(strings.Repeat("?,", len(batch)), ",") + ") GROUP BY def_block_root_id"

		for _, boxID := range boxIDs {
			rows, err := queryForBox(boxID, stmt, args...)
			if err != nil {
				if boxID == "" {
					logging.LogErrorf("sql query failed: %s", err)
					return
				}
				continue
			}
			for rows.Next() {
				var id string
				var count int
				if err = rows.Scan(&id, &count); err != nil {
					logging.LogErrorf("query scan field failed: %s", err)
					continue
				}
				ret[id] += count
			}
			if err = rows.Err(); err != nil {
				logging.LogErrorf("query rows failed: %s", err)
			}
			rows.Close()
		}
	}
	return
}

func QueryDefRootBlocksByRefRootID(refRootID string) (ret []*Block) {
	rows, err := query("SELECT * FROM blocks WHERE id IN (SELECT DISTINCT def_block_root_id FROM refs WHERE root_id = ?)", refRootID)
	if err != nil {
		logging.LogErrorf("sql query failed: %s", err)
		return
	}
	defer rows.Close()
	for rows.Next() {
		if block := scanBlockRows(rows); nil != block {
			ret = append(ret, block)
		}
	}
	return
}

func QueryRefRootBlocksByDefRootIDs(defRootIDs []string) (ret map[string][]*Block) {
	ret = map[string][]*Block{}

	stmt := "SELECT r.def_block_root_id, b.* FROM refs AS r, blocks AS b ON r.def_block_root_id IN ('" + strings.Join(defRootIDs, "','") + "')" + " AND b.id = r.root_id"
	rows, err := query(stmt)
	if err != nil {
		logging.LogErrorf("sql query failed: %s", err)
		return
	}
	defer rows.Close()
	for rows.Next() {
		var block Block
		var defRootID string
		if err := rows.Scan(&defRootID, &block.ID, &block.ParentID, &block.RootID, &block.Hash, &block.Box, &block.Path, &block.HPath, &block.Name, &block.Alias, &block.Memo, &block.Tag, &block.Content, &block.FContent, &block.Markdown, &block.Length, &block.Type, &block.SubType, &block.IAL, &block.Sort, &block.Created, &block.Updated); err != nil {
			logging.LogErrorf("query scan field failed: %s\n%s", err, logging.ShortStack())
			return
		}

		if nil == ret[defRootID] {
			ret[defRootID] = []*Block{&block}
		} else {
			ret[defRootID] = append(ret[defRootID], &block)
		}
	}
	return
}

func GetRefText(defBlockID string) (ret string) {
	ret = getRefText(defBlockID)
	ret = strings.ReplaceAll(ret, search.SearchMarkLeft, "")
	ret = strings.ReplaceAll(ret, search.SearchMarkRight, "")
	return
}

func getRefText(defBlockID string) string {
	block := GetBlock(defBlockID)
	if nil == block {
		if strings.HasPrefix(defBlockID, "assets") {
			return defBlockID
		}
		return "block not found"
	}

	if "" != block.Name {
		return block.Name
	}

	switch block.Type {
	case "d":
		return block.Content
	case "query_embed":
		return "Query Embed Block " + block.Markdown
	case "av":
		return "Database " + block.Markdown
	case "iframe":
		return "IFrame " + block.Markdown
	case "tb":
		return "Thematic Break"
	case "video":
		return "Video " + block.Markdown
	case "audio":
		return "Audio " + block.Markdown
	}

	if block.IsContainerBlock() {
		subTree := parse.Parse("", []byte(block.Markdown), luteEngine.ParseOptions)
		return GetContainerText(subTree.Root)
	}
	return block.Content
}

func QueryBlockDefIDsByRefTextInBox(refText, boxID string, accessible func(string, string) bool) (ret []string) {
	ret = queryDefIDsByDefText(refText, boxID, accessible)
	ret = append(ret, queryDefIDsByNameAliasAndDocTitle(refText, boxID, accessible)...)
	return gulu.Str.RemoveDuplicatedElem(ret)
}

// FilterVirtualRefKeywordsByAccess 批量校验文档中的候选关键字，避免逐个扫描引用与块索引。
func FilterVirtualRefKeywordsByAccess(keywords []string, boxID string, accessible func(string, string) bool) (ret []string) {
	if len(keywords) == 0 {
		return
	}
	values, err := json.Marshal(keywords)
	if err != nil {
		return
	}
	collation := "NOCASE"
	if caseSensitive.Load() {
		collation = "BINARY"
	}
	stmt := fmt.Sprintf(`
WITH keywords AS MATERIALIZED (SELECT value AS text FROM json_each(?))
SELECT k.text, r.def_block_id, r.block_id, r.box
FROM refs r JOIN keywords k ON r.content COLLATE %[1]s = k.text
UNION ALL
SELECT k.text, b.id, b.id, b.box
FROM blocks b JOIN keywords k ON b.name COLLATE %[1]s = k.text
UNION ALL
SELECT k.text, b.id, b.id, b.box
FROM blocks b JOIN keywords k ON b.content COLLATE %[1]s = k.text
WHERE b.type = 'd'
UNION ALL
SELECT k.text, b.id, b.id, b.box
FROM blocks b
JOIN json_each('[' || replace(json_quote(b.alias), ',', '","') || ']') a
JOIN keywords k ON a.value COLLATE %[1]s = k.text
WHERE b.alias <> ''
`, collation)
	rows, err := queryForBox(boxID, stmt, string(values))
	if err != nil {
		logging.LogErrorf("query virtual reference candidates failed: %s", err)
		return
	}
	defer rows.Close()
	allowed := map[string]bool{}
	for rows.Next() {
		var keyword, targetID, sourceID, sourceBox string
		if err = rows.Scan(&keyword, &targetID, &sourceID, &sourceBox); err != nil {
			logging.LogErrorf("scan virtual reference candidate failed: %s", err)
			return
		}
		if !allowed[keyword] && sourceBox != "" && accessible(sourceID, sourceBox) && accessible(targetID, boxID) {
			allowed[keyword] = true
		}
	}
	if err = rows.Err(); err != nil {
		logging.LogErrorf("read virtual reference candidates failed: %s", err)
		return
	}
	for _, keyword := range keywords {
		if allowed[keyword] {
			ret = append(ret, keyword)
		}
	}
	return
}

func queryDefIDsByDefText(keyword, boxID string, accessible func(string, string) bool) (ret []string) {
	columns := "def_block_id"
	if accessible != nil {
		columns += ", block_id, box"
	}
	q := "SELECT DISTINCT " + columns + " FROM refs WHERE content"
	arg := keyword
	if caseSensitive.Load() {
		q += " = ?"
	} else {
		q += " LIKE ? ESCAPE '\\'"
		arg = escapeLikePattern(keyword)
	}
	rows, err := queryForBox(boxID, q, arg)
	if err != nil {
		logging.LogErrorf("sql query failed: %s", err)
		return
	}
	defer rows.Close()
	for rows.Next() {
		var id, sourceID, sourceBox string
		if accessible == nil {
			err = rows.Scan(&id)
		} else {
			err = rows.Scan(&id, &sourceID, &sourceBox)
		}
		if err != nil {
			logging.LogErrorf("query scan field failed: %s", err)
			return
		}
		if accessible != nil && (sourceBox == "" || !accessible(sourceID, sourceBox) || !accessible(id, boxID)) {
			continue
		}
		ret = append(ret, id)
	}
	return
}

func queryDefIDsByNameAliasAndDocTitle(keyword, boxID string, accessible func(string, string) bool) (ret []string) {
	escaped := escapeLikePattern(keyword)
	aliasArg := "%," + escaped + ",%"
	var nameCond, docCond, exactArg string
	if caseSensitive.Load() {
		nameCond = "name = ?"
		docCond = "content = ?"
		exactArg = keyword
	} else {
		nameCond = "name LIKE ? ESCAPE '\\'"
		docCond = "content LIKE ? ESCAPE '\\'"
		exactArg = escaped
	}

	const titleLimit = 32
	limit := titleLimit
	matchColumns, titleColumns := "id", "id"
	if accessible != nil {
		limit = -1
		matchColumns, titleColumns = "id, box, 0", "id, box, 1"
	}
	q := "SELECT " + matchColumns + " FROM blocks WHERE " + nameCond + " OR (',' || alias || ',') LIKE ? ESCAPE '\\'" +
		" UNION ALL SELECT " + titleColumns + " FROM (" +
		"SELECT id, box FROM blocks WHERE type = 'd' AND " + docCond + " LIMIT ?)"
	rows, err := queryForBox(boxID, q, exactArg, aliasArg, exactArg, limit)
	if err != nil {
		logging.LogErrorf("sql query failed: %s", err)
		return
	}
	defer rows.Close()
	titleCount := 0
	for rows.Next() {
		var id, matchBox string
		var title bool
		if accessible == nil {
			err = rows.Scan(&id)
		} else {
			err = rows.Scan(&id, &matchBox, &title)
		}
		if err != nil {
			logging.LogErrorf("query scan field failed: %s", err)
			return
		}
		if accessible != nil && (matchBox == "" || !accessible(id, matchBox)) {
			continue
		}
		ret = append(ret, id)
		if title {
			titleCount++
			if titleLimit == titleCount {
				break
			}
		}
	}
	return
}

func QueryChildDefIDsByRootDefID(rootDefID string) (ret []string) {
	ret = []string{}
	rows, err := query("SELECT DISTINCT(def_block_id) FROM refs WHERE def_block_root_id = ?", rootDefID)
	if err != nil {
		logging.LogErrorf("sql query failed: %s", err)
		return
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			logging.LogErrorf("query scan field failed: %s", err)
			return
		}
		ret = append(ret, id)
	}
	return
}

func QueryRefIDsByDefID(defID string, containChildren bool) (refIDs []string) {
	refIDs = []string{}
	var rows *sql.Rows
	var err error
	if containChildren {
		rows, err = query("SELECT DISTINCT block_id FROM refs WHERE def_block_root_id = ?", defID)
	} else {
		rows, err = query("SELECT DISTINCT block_id FROM refs WHERE def_block_id = ?", defID)
	}
	if err != nil {
		logging.LogErrorf("sql query failed: %s", err)
		return
	}
	defer rows.Close()
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			logging.LogErrorf("query scan field failed: %s", err)
			return
		}
		refIDs = append(refIDs, id)
	}
	return
}

func QueryRefsByDefID(defBlockID string, containChildren bool) (ret []*Ref) {
	return QueryRefsByDefIDInRoot(defBlockID, containChildren, "", false)
}

func QueryRefsByDefIDInRoot(defBlockID string, containChildren bool, rootID string, blockOnly bool) (ret []*Ref) {
	stmt := "SELECT * FROM refs WHERE def_block_id = ?"
	if containChildren {
		stmt = queryRefsByDefIDWithChildren
	}
	args := []any{defBlockID}
	join := " AND "
	if containChildren {
		join = " WHERE "
	}
	if rootID != "" {
		stmt += join + "refs.root_id=?"
		args = append(args, rootID)
		join = " AND "
	}
	if blockOnly {
		// 同一来源同时有普通引用和标签式引用时，两种筛选都需要保留该来源。
		stmt += join + "NOT EXISTS (SELECT 1 FROM tag_refs t WHERE t.block_id=refs.block_id AND t.def_id=refs.def_block_id AND t.mixed=0)"
	}
	rows, err := query(stmt, args...)
	if err != nil {
		logging.LogErrorf("sql query failed: %s", err)
		return
	}
	defer rows.Close()
	for rows.Next() {
		ref := scanRefRows(rows)
		ret = append(ret, ref)
	}
	return
}

const queryRefsByDefIDWithChildren = `WITH RECURSIVE child_ids(id) AS (
	SELECT ?
	UNION
	SELECT blocks.id FROM blocks JOIN child_ids ON blocks.parent_id = child_ids.id
)
SELECT refs.* FROM refs JOIN child_ids ON refs.def_block_id = child_ids.id`

func DefRefs(condition string, limit int) (ret []map[*Block]*Block) {
	ret = []map[*Block]*Block{}
	stmt := "SELECT ref.*, r.block_id || '@' || r.def_block_id AS rel FROM blocks AS ref, refs AS r WHERE ref.id = r.block_id"
	if "" != condition {
		stmt += " AND " + condition
	}

	// 关系图查询条件由用户输入动态拼接，执行前校验单条只读语句，防止注入
	if err := CheckSingleStatement(stmt); nil != err {
		logging.LogErrorf("sql query [%s] rejected as non-single statement: %s", stmt, err)
		return
	}
	if err := CheckReadonlyStatement(stmt); nil != err {
		logging.LogErrorf("sql query [%s] rejected as non-readonly statement: %s", stmt, err)
		return
	}

	rows, err := query(stmt)
	if err != nil {
		logging.LogErrorf("sql query failed: %s", err)
		return
	}
	defer rows.Close()
	refs := map[string]*Block{}
	for rows.Next() {
		var ref Block
		var rel string
		if err = rows.Scan(&ref.ID, &ref.ParentID, &ref.RootID, &ref.Hash, &ref.Box, &ref.Path, &ref.HPath, &ref.Name, &ref.Alias, &ref.Memo, &ref.Tag, &ref.Content, &ref.FContent, &ref.Markdown, &ref.Length, &ref.Type, &ref.SubType, &ref.IAL, &ref.Sort, &ref.Created, &ref.Updated,
			&rel); err != nil {
			logging.LogErrorf("query scan field failed: %s", err)
			return
		}
		refs[rel] = &ref
	}

	rows, err = query("SELECT def.* FROM blocks AS def, refs AS r WHERE def.id = r.def_block_id LIMIT ?", limit)
	if err != nil {
		logging.LogErrorf("sql query failed: %s", err)
		return
	}
	defer rows.Close()
	defs := map[string]*Block{}
	for rows.Next() {
		if def := scanBlockRows(rows); nil != def {
			defs[def.ID] = def
		}
	}

	for rel, ref := range refs {
		defID := strings.Split(rel, "@")[1]
		def := defs[defID]
		if nil == def {
			continue
		}
		defRef := map[*Block]*Block{}
		defRef[def] = ref
		ret = append(ret, defRef)
	}
	return
}

func scanRefRows(rows *sql.Rows) (ret *Ref) {
	var ref Ref
	if err := rows.Scan(&ref.ID, &ref.DefBlockID, &ref.DefBlockParentID, &ref.DefBlockRootID, &ref.DefBlockPath, &ref.BlockID, &ref.RootID, &ref.Box, &ref.Path, &ref.Content, &ref.Markdown, &ref.Type); err != nil {
		logging.LogErrorf("query scan field failed: %s", err)
		return
	}
	ret = &ref
	return
}
