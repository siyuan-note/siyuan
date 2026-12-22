// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package sql

import (
	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/util"
	"testing"
)

func TestRelatedAttributeViewCacheHonorsStorageContext(t *testing.T) {
	oldData := util.DataDir
	util.DataDir = t.TempDir()
	t.Cleanup(func() { util.DataDir = oldData })
	source := &av.AttributeView{ID: ast.NewNodeID()}
	if err := source.SetStorageContext(""); err != nil {
		t.Fatal(err)
	}
	target := &av.AttributeView{ID: ast.NewNodeID(), Spec: av.CurrentSpec, Name: "ordinary target"}
	if err := target.SetStorageContext(""); err != nil {
		t.Fatal(err)
	}
	if err := av.SaveAttributeView(target); err != nil {
		t.Fatal(err)
	}
	for _, foreignBox := range []string{"", ast.NewNodeID()} {
		stale := &av.AttributeView{ID: target.ID, Name: "must not leak"}
		if foreignBox != "" {
			if err := stale.SetStorageContext(foreignBox); err != nil {
				t.Fatal(err)
			}
		}
		cached := map[string]*av.AttributeView{target.ID: stale}
		av.SetAVBoxID(target.ID, ast.NewNodeID())
		got := loadRelatedAttributeView(source, target.ID, cached, NewAttributeViewRenderContext())
		av.SetAVBoxID(target.ID, "")
		if got == nil || got.Name != target.Name || got == stale {
			t.Fatal("foreign or unscoped cached target escaped exact storage boundary")
		}
		if cached[target.ID] != got {
			t.Fatal("verified target did not replace foreign cache entry")
		}
	}
	missing := ast.NewNodeID()
	if got := loadRelatedAttributeView(source, missing, map[string]*av.AttributeView{missing: {ID: missing, Name: "foreign"}}, NewAttributeViewRenderContext()); got != nil {
		t.Fatal("missing exact dependency fell back to cached foreign object")
	}
}

func TestManualAttributeViewItemIDsPreserveUnavailableSources(t *testing.T) {
	bound, detached, invalid := ast.NewNodeID(), ast.NewNodeID(), ast.NewNodeID()
	primary := &av.KeyValues{Key: &av.Key{Type: av.KeyTypeBlock}, Values: []*av.Value{
		{BlockID: bound, Block: &av.ValueBlock{ID: ast.NewNodeID()}},
		{BlockID: detached, IsDetached: true, Block: &av.ValueBlock{}},
		{BlockID: invalid, Block: &av.ValueBlock{}},
	}}
	database := &av.AttributeView{ID: ast.NewNodeID(), KeyValues: []*av.KeyValues{primary}}
	view := &av.View{ItemIDs: []string{detached, invalid, bound}}
	if ids := ManualAttributeViewItemIDs(database, view); len(ids) != 2 || ids[0] != detached || ids[1] != bound {
		t.Fatalf("unexpected manual order: %v", ids)
	}
	view.GroupItemIDs = []string{invalid, bound}
	if ids := ManualAttributeViewItemIDs(database, view); len(ids) != 1 || ids[0] != bound {
		t.Fatalf("unexpected group items: %v", ids)
	}
}
