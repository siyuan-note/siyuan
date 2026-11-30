// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"context"
	"encoding/json"

	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/sql"
)

type SearchDatabaseMirror struct {
	ID     string
	RootID string
	Box    string
	HPath  string
}

func searchMirrorBlockGroups(boxID string) map[string]string {
	groups := map[string]string{}
	for databaseID, blockIDs := range av.GetBlockRelsInBox(boxID) {
		if len(blockIDs) < 2 {
			continue
		}
		for _, id := range blockIDs {
			if previous, exists := groups[id]; exists && previous != databaseID {
				groups[id] = ""
			} else {
				groups[id] = databaseID
			}
		}
	}
	return groups
}

func searchWithDatabaseMirrors(ctx context.Context, groups map[string]string,
	hPathQuery, match string, withHPath bool, boxFilter, pathFilter string, boxArgs, pathArgs []any,
	typeFilter, ignoreFilter, order string, orderBy, beforeLen, page, pageSize int, boxID string) (blocks []*Block, count, roots int, err error) {
	var cte string
	var args []any
	if withHPath {
		cte, args = buildFTSAndHPathMatchesCTE(hPathQuery, match, boxFilter, pathFilter, boxArgs, pathArgs, typeFilter, ignoreFilter)
		order = buildHPathSearchOrderBy(hPathQuery, orderBy)
	} else {
		cte = "WITH matches AS (SELECT rowid AS block_rowid, 0 AS match_source, rank FROM blocks_fts WHERE blocks_fts MATCH ? AND " +
			typeFilter + boxFilter + pathFilter + ignoreFilter + ")"
		args = append(append([]any{match}, boxArgs...), pathArgs...)
		order += ", b.id ASC"
	}

	encodedGroups, err := json.Marshal(groups)
	if err != nil {
		return nil, 0, 0, err
	}
	args = append(args, string(encodedGroups), pageSize, (page-1)*pageSize)
	rows, err := sql.QueryNoLimitArgsInBoxContext(ctx, buildDatabaseMirrorSearchStatement(cte, order), boxID, args...)
	if err != nil || len(rows) == 0 {
		return nil, 0, 0, err
	}
	count = int(rows[0]["result_count"].(int64))
	roots = int(rows[0]["root_count"].(int64))
	var matches []ftsAndHPathMatch
	mirrorsByRepresentative := map[string][]SearchDatabaseMirror{}
	for _, row := range rows {
		if err = ctx.Err(); err != nil {
			return nil, 0, 0, err
		}
		rowID, exists := row["block_rowid"].(int64)
		if !exists {
			continue
		}
		if len(matches) == 0 || matches[len(matches)-1].rowID != rowID {
			matches = append(matches, ftsAndHPathMatch{rowID: rowID, source: int(row["match_source"].(int64))})
		}
		if id, exists := row["mirror_id"].(string); exists {
			representativeID := row["representative_id"].(string)
			mirror := SearchDatabaseMirror{ID: id}
			mirror.RootID, _ = row["mirror_root_id"].(string)
			mirror.Box, _ = row["mirror_box"].(string)
			mirror.HPath, _ = row["mirror_hpath"].(string)
			mirrorsByRepresentative[representativeID] = append(mirrorsByRepresentative[representativeID], mirror)
		}
	}
	blocks, err = loadFTSAndHPathMatchBlocks(ctx, matches, hPathQuery, match, beforeLen, boxID)
	if err != nil {
		return nil, 0, 0, err
	}
	for _, block := range blocks {
		block.DatabaseMirrors = mirrorsByRepresentative[block.ID]
	}
	return
}

func buildDatabaseMirrorSearchStatement(cte, order string) string {
	// 从已受搜索范围和访问规则约束的命中中选择代表，并对同一组结果计数和分页。
	return cte + `, mirror_groups AS MATERIALIZED (
		SELECT key AS carrier_id, value AS database_id FROM json_each(?) WHERE value != ''
	), ranked AS MATERIALIZED (
		SELECT row_number() OVER (` + order + `) AS position, b.rowid AS block_rowid, matches.match_source,
			b.id, b.root_id, b.box, b.hpath, mirror_groups.database_id
		FROM matches JOIN blocks b ON b.rowid = matches.block_rowid
		LEFT JOIN mirror_groups ON b.type = 'av' AND b.id = mirror_groups.carrier_id
	), representatives AS MATERIALIZED (
		SELECT min(position) AS position FROM ranked GROUP BY coalesce('av:' || database_id, id)
	), stats AS (
		SELECT (SELECT count(*) FROM representatives) AS result_count,
			(SELECT count(DISTINCT root_id) FROM ranked) AS root_count
	), page_blocks AS (
		SELECT ranked.* FROM representatives JOIN ranked USING (position)
		ORDER BY position LIMIT ? OFFSET ?
	)
	SELECT stats.*, page_blocks.block_rowid, page_blocks.match_source, page_blocks.id AS representative_id,
		mirror.id AS mirror_id, mirror.root_id AS mirror_root_id, mirror.box AS mirror_box, mirror.hpath AS mirror_hpath
	FROM stats LEFT JOIN page_blocks ON true
	LEFT JOIN ranked AS mirror ON mirror.database_id = page_blocks.database_id AND mirror.position != page_blocks.position
	ORDER BY page_blocks.position, mirror.position`
}
