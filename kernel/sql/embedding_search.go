// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package sql

import "database/sql"

// ScanEmbeddingSearchRows 读取全局向量索引的 rowid、id 和 embedding；向量字节仅在本次回调期间有效。
func ScanEmbeddingSearchRows(stmt string, visit func(int64, string, []byte), args ...any) error {
	rows, err := query(stmt, args...)
	if err != nil {
		return err
	}
	defer rows.Close()

	var rowID int64
	var id string
	var embedding sql.RawBytes
	for rows.Next() {
		if err = rows.Scan(&rowID, &id, &embedding); err != nil {
			return err
		}
		visit(rowID, id, embedding)
	}
	return rows.Err()
}
