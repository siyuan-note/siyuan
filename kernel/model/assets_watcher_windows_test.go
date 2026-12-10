// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5 && windows

package model

import (
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/siyuan-note/siyuan/kernel/cache"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
	"golang.org/x/sys/windows"
)

func TestAssetWatcherSkipsOccupiedFile(t *testing.T) {
	if !assetContentTestChild(t) {
		return
	}
	dir := setupAssetContentRegression(t)
	const assetPath = "assets/drawing.png"
	occupied := filepath.Join(dir, "drawing.png")
	other := filepath.Join(dir, "other.bin")
	if err := os.WriteFile(occupied, []byte("original"), 0644); err != nil {
		t.Fatal(err)
	}
	HandleAssetsChangeEvent(occupied)
	old := cache.GetAssetHashByPath(assetPath)
	if old == nil {
		t.Fatal("original asset hash missing")
	}
	if err := os.WriteFile(occupied, []byte("updated"), 0644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(other, []byte("other"), 0644); err != nil {
		t.Fatal(err)
	}

	t.Run("occupied", func(t *testing.T) {
		path, err := windows.UTF16PtrFromString(occupied)
		if err != nil {
			t.Fatal(err)
		}
		handle, err := windows.CreateFile(path, windows.GENERIC_READ|windows.GENERIC_WRITE,
			windows.FILE_SHARE_READ|windows.FILE_SHARE_WRITE, nil, windows.OPEN_EXISTING, windows.FILE_ATTRIBUTE_NORMAL, 0)
		if err != nil {
			t.Fatal(err)
		}
		defer windows.CloseHandle(handle)
		var lock windows.Overlapped
		if err = windows.LockFileEx(handle, windows.LOCKFILE_EXCLUSIVE_LOCK|windows.LOCKFILE_FAIL_IMMEDIATELY, 0, 1, 0, &lock); err != nil {
			t.Fatal(err)
		}
		defer windows.UnlockFileEx(handle, 0, 1, 0, &lock)
		if _, err = os.ReadFile(occupied); !errors.Is(err, windows.ERROR_LOCK_VIOLATION) {
			t.Fatalf("occupied fixture must reject reads with a lock violation, got %v", err)
		}

		assetWatchBatch{occupied: true, other: true}.flush()
		if cache.GetAssetHash(old.Hash) != nil || cache.GetAssetHashByPath(assetPath) != nil {
			t.Error("unreadable file still has a cached hash")
		}
		if cache.GetAssetHashByPath("assets/other.bin") == nil {
			t.Error("readable file in the same batch was not indexed")
		}

		tree := treenode.NewTree("20261203000000-box0001", "/20261203000001-doc0001.sy", "/Drawing", "Drawing")
		tree.Root.SetIALAttr("title-img", "background-image: url("+assetPath+")")
		sql.IndexTreeQueue(tree)
		sql.FlushQueue()
		rows, err := sql.QueryNoLimitArgs("SELECT hash FROM assets WHERE root_id = ? AND path = ?", tree.ID, assetPath)
		if err != nil || len(rows) != 1 || rows[0]["hash"] != "" {
			t.Errorf("document index for occupied asset: rows=%v err=%v", rows, err)
		}
	})

	assetWatchBatch{occupied: true}.flush()
	want, err := util.GetEtag(occupied)
	if err != nil {
		t.Fatal(err)
	}
	if got := cache.GetAssetHashByPath(assetPath); got == nil || got.Hash != want || got.Hash == old.Hash {
		t.Fatalf("hash after releasing file = %v, want %s", got, want)
	}
}
