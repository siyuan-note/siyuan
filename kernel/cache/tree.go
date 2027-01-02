// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package cache

import (
	"bytes"
	"sync"

	"github.com/dgraph-io/ristretto"
	"github.com/klauspost/compress/zstd"
)

type treeCacheEntry struct {
	raw        []byte
	compressed bool
	rawSize    int
	generation uint64
}

const treeCacheMaxCost = DefaultMaxCostBytes

var (
	treeCacheEncoder, _ = zstd.NewWriter(nil, zstd.WithEncoderLevel(zstd.SpeedFastest),
		zstd.WithEncoderConcurrency(1), zstd.WithWindowSize(512*1024))
	treeCacheDecoder, _ = zstd.NewReader(nil, zstd.WithDecoderConcurrency(1),
		zstd.WithDecoderMaxMemory(treeCacheMaxCost), zstd.WithDecodeAllCapLimit(true))
	treeCache, _ = ristretto.NewCache(&ristretto.Config{
		NumCounters: AdmissionCounters,
		MaxCost:     treeCacheMaxCost,
		BufferItems: 64,
	})
	treeCacheKeys         = map[string]map[string]uint64{}
	treeCacheKeysMu       sync.Mutex
	treeCacheGeneration   uint64
	treeCacheLastMutation uint64
)

func treeCacheKey(rootID, boxID string) string {
	return boxID + "\x00" + rootID
}

func GetTreeDataInBox(rootID, boxID string) (raw []byte, ok bool) {
	raw, _, ok = GetTreeDataWithVersionInBox(rootID, boxID)
	return
}

func TreeDataVersionInBox(rootID, boxID string) uint64 {
	if entry := getCurrentTreeCacheEntry(rootID, boxID); entry != nil {
		return entry.generation
	}
	return 0
}

func getCurrentTreeCacheEntry(rootID, boxID string) *treeCacheEntry {
	treeCacheKeysMu.Lock()
	defer treeCacheKeysMu.Unlock()
	key := treeCacheKey(rootID, boxID)
	v, _ := treeCache.Get(key)
	if nil == v {
		return nil
	}
	e := v.(*treeCacheEntry)
	// 异步准入可能保留较早的写入，只接受当前版本，否则交由调用方读取源文件。
	if e.generation != treeCacheKeys[rootID][key] {
		return nil
	}
	return e
}

func GetTreeDataWithVersionInBox(rootID, boxID string) (raw []byte, version uint64, ok bool) {
	e := getCurrentTreeCacheEntry(rootID, boxID)
	if e == nil {
		return nil, 0, false
	}
	if e.compressed {
		var err error
		raw, err = treeCacheDecoder.DecodeAll(e.raw, make([]byte, 0, e.rawSize))
		if err != nil || len(raw) != e.rawSize {
			return nil, 0, false
		}
	} else {
		raw = bytes.Clone(e.raw)
	}
	// 解码期间可能发生写入或笔记本锁定，返回前再次检查当前版本。
	treeCacheKeysMu.Lock()
	defer treeCacheKeysMu.Unlock()
	if e.generation != treeCacheKeys[rootID][treeCacheKey(rootID, boxID)] {
		return nil, 0, false
	}
	return raw, e.generation, true
}

func SetTreeDataInBox(rootID, boxID string, raw []byte) {
	setTreeDataInBox(rootID, boxID, raw, nil)
}

// TreeDataReadVersion captures the mutation boundary before reading source bytes.
// A global clock avoids retaining per-document tombstones for in-flight reads.
func TreeDataReadVersion() uint64 {
	treeCacheKeysMu.Lock()
	defer treeCacheKeysMu.Unlock()
	return treeCacheGeneration
}

// SetTreeDataFromReadInBox 返回本次回填分配的版本，未接纳时返回 0。复用前仍需核对缓存当前版本。
func SetTreeDataFromReadInBox(rootID, boxID string, raw []byte, version uint64) uint64 {
	return setTreeDataInBox(rootID, boxID, raw, &version)
}

func setTreeDataInBox(rootID, boxID string, raw []byte, expected *uint64) uint64 {
	if raw == nil {
		return 0
	}
	if len(raw) >= treeCacheMaxCost {
		if expected == nil {
			RemoveTreeDataInBox(rootID, boxID)
		}
		return 0
	}
	entry := &treeCacheEntry{rawSize: len(raw)}
	// 小文档不压缩；只有实际减少驻留字节时才保存压缩结果。
	if len(raw) >= 1024 && treeCacheEncoder != nil && treeCacheDecoder != nil {
		compressed := treeCacheEncoder.EncodeAll(raw, nil)
		if len(compressed) < len(raw) {
			entry.raw = bytes.Clone(compressed)
			entry.compressed = true
		}
	}
	if !entry.compressed {
		entry.raw = bytes.Clone(raw)
	}
	key := treeCacheKey(rootID, boxID)
	treeCacheKeysMu.Lock()
	defer treeCacheKeysMu.Unlock()
	if expected != nil {
		// 并发读取不同文档可以分别回填。写入、删除和清空仍使所有在途读取失效，同一来源只接纳最新版本。
		if *expected < treeCacheLastMutation || *expected > treeCacheGeneration || *expected < treeCacheKeys[rootID][key] {
			return 0
		}
		treeCacheGeneration++
	} else {
		advanceTreeCacheMutation()
	}
	entry.generation = treeCacheGeneration
	keys := treeCacheKeys[rootID]
	if keys == nil {
		keys = map[string]uint64{}
		treeCacheKeys[rootID] = keys
	}
	keys[key] = entry.generation
	if !treeCache.Set(key, entry, int64(cap(entry.raw))+64) {
		return 0
	}
	return entry.generation
}

// 调用方持有 treeCacheKeysMu。
func advanceTreeCacheMutation() {
	treeCacheGeneration++
	treeCacheLastMutation = treeCacheGeneration
}

func RemoveTreeData(rootID string) {
	treeCacheKeysMu.Lock()
	defer treeCacheKeysMu.Unlock()
	advanceTreeCacheMutation()
	keys := treeCacheKeys[rootID]
	delete(treeCacheKeys, rootID)

	treeCache.Del(rootID)
	treeCache.Del(treeCacheKey(rootID, ""))
	for key := range keys {
		treeCache.Del(key)
	}
}

func RemoveTreeDataInBox(rootID, boxID string) {
	key := treeCacheKey(rootID, boxID)
	treeCacheKeysMu.Lock()
	defer treeCacheKeysMu.Unlock()
	advanceTreeCacheMutation()
	treeCache.Del(key)
	if keys := treeCacheKeys[rootID]; keys != nil {
		delete(keys, key)
		if len(keys) == 0 {
			delete(treeCacheKeys, rootID)
		}
	}
}

func ClearTreeCache() {
	treeCacheKeysMu.Lock()
	defer treeCacheKeysMu.Unlock()
	advanceTreeCacheMutation()
	treeCacheKeys = map[string]map[string]uint64{}
	treeCache.Clear()
}
