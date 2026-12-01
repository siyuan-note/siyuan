// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package util

import (
	"archive/zip"
	"testing"
)

func TestArchiveExpansionLimits(t *testing.T) {
	member := &zip.File{FileHeader: zip.FileHeader{UncompressedSize64: maxArchiveEntryBytes}}
	entries := []*zip.File{member, member, member, member}
	if err := CheckArchiveExpansion(entries); err != nil {
		t.Fatal(err)
	}
	extra := &zip.File{FileHeader: zip.FileHeader{UncompressedSize64: 1}}
	if CheckArchiveExpansion(append(entries, extra)) == nil {
		t.Fatal("accepted excessive total size")
	}
	member.UncompressedSize64++
	if CheckArchiveExpansion(entries[:1]) == nil {
		t.Fatal("accepted excessive member size")
	}
	if CheckArchiveExpansion(make([]*zip.File, maxArchiveEntries+1)) == nil {
		t.Fatal("accepted excessive member count")
	}
}
