// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package av

import (
	"sync"

	"github.com/siyuan-note/siyuan/kernel/util"
)

type SourceWriteRecorder func(boxID string, before, after []byte) error

var sourceWriteRecorders sync.Map   // 存储边界 + 数据库 ID -> *sourceWriteRecord
var relationWriteRecorders sync.Map // 存储边界 -> *sourceWriteRecord

// SourceWriteScope 同一事务的数据库、关联索引和文档共用恢复记录。
// 事务在修改记录时持锁，数据库写入从检查记录器到文件替换完成都持有同一把锁。
type SourceWriteScope struct {
	sync.Mutex
	releases []func()
}

type sourceWriteRecord struct {
	scope    *SourceWriteScope
	active   func() bool
	record   SourceWriteRecorder
	recovery bool
}

// 仅事务执行方注册和关闭记录器，其他请求可通过同一数据库的不同解析副本触发记录。
func (s *SourceWriteScope) register(records *sync.Map, key string, record *sourceWriteRecord) {
	record.scope = s
	records.Store(key, record)
	s.releases = append(s.releases, func() { records.CompareAndDelete(key, record) })
}

func (s *SourceWriteScope) RecordRelationWrites(box string, record SourceWriteRecorder) {
	s.register(&relationWriteRecorders, box, &sourceWriteRecord{record: record})
}

func (s *SourceWriteScope) RecordSourceWrites(view *AttributeView, active func() bool, record SourceWriteRecorder) {
	_, box := view.StoragePath()
	s.register(&sourceWriteRecorders, box+"/"+view.ID, &sourceWriteRecord{active: active, record: record})
}

// RecordHistorySourceWrites 将历史恢复纳入原始字节事务，恢复前数据容许布局缺失。
func (s *SourceWriteScope) RecordHistorySourceWrites(view *AttributeView, record SourceWriteRecorder) {
	_, box := view.StoragePath()
	s.register(&sourceWriteRecorders, box+"/"+view.ID, &sourceWriteRecord{record: record, recovery: true})
}

// Close 等待已开始的写入完成，再停止接收新写入。此后事务可独占恢复记录进行提交或回滚。
func (s *SourceWriteScope) Close() {
	s.Lock()
	defer s.Unlock()
	for _, release := range s.releases {
		release()
	}
	s.releases = nil
}

func lockSourceWrite(records *sync.Map, key string) (*sourceWriteRecord, error) {
	value, ok := records.Load(key)
	if !ok {
		return nil, nil
	}
	return value.(*sourceWriteRecord).lock(records, key)
}

func (record *sourceWriteRecord) lock(records *sync.Map, key string) (*sourceWriteRecord, error) {
	record.scope.Lock()
	// 等锁期间事务可能已结束或被另一笔事务替换，迟到的写入不能绕过恢复记录直接落盘。
	if current, _ := records.Load(key); current != record {
		record.scope.Unlock()
		return nil, util.ErrFileChanged
	}
	return record, nil
}
