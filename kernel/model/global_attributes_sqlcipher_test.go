// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5 && (sqlcipher || libsqlcipher)

package model

import (
	"testing"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/treenode"
)

func TestGlobalAttributeSameIDNotebooks(t *testing.T) {
	if !prepareStructuredTitlesCryptoTest(t) {
		return
	}
	box := newStructuredTitlesEncryptedBox(t)
	private := createStructuredTitlesEncryptedDoc(t, box, nil, "Private")
	secret, _, err := filesys.ReadTreeSnapshot(box, private.Path)
	if err != nil {
		t.Fatal(err)
	}
	privateNode := secret.Root.FirstChild
	ordinary := ast.NewNodeID()
	normal := newHPathTestDoc(t, ordinary, "/", "Ordinary", 1)
	normalNode := normal.Root.FirstChild
	normalNode.ID = privateNode.ID
	normalNode.SetIALAttr("id", privateNode.ID)
	field := apicontract.GlobalAttributeField{ID: ast.NewNodeID(), Type: "text", Attribute: "custom-test-weight"}
	for scope, title := range map[string]string{"": "Public weight", box: "Private weight"} {
		field.Name = title
		catalog, err := av.ReadGlobalAttributeCatalog(scope)
		if err != nil {
			t.Fatal(err)
		}
		catalog.Fields = append(catalog.Fields, field)
		if _, err = av.SaveGlobalAttributeCatalog(scope, catalog); err != nil {
			t.Fatal(err)
		}
	}
	name := av.GlobalAttributeName(&field)
	tx := &Transaction{}
	publicDefs, err := tx.globalAttributeDefinitions(ordinary)
	if err != nil || publicDefs.byID[field.ID].Name != "Public weight" {
		t.Fatalf("ordinary field definitions: %v", err)
	}
	privateDefs, err := tx.globalAttributeDefinitions(box)
	if err != nil || privateDefs.byID[field.ID].Name != "Private weight" || tx.globalAttributes[box] != nil {
		t.Fatalf("private field definitions without a lease: %v", err)
	}
	otherPublic, err := tx.globalAttributeDefinitions("")
	if err != nil || otherPublic != publicDefs {
		t.Fatalf("ordinary notebooks must share definitions in one transaction: %v", err)
	}
	normalNode.SetIALAttr(name, "normal")
	privateNode.SetIALAttr(name, "private")
	for _, tree := range []*parse.Tree{normal, secret} {
		if _, err = filesys.WriteTree(tree); err != nil {
			t.Fatal(err)
		}
		treenode.UpsertBlockTree(tree)
	}
	id := privateNode.ID
	if _, err = ResolveGlobalAttributeBlock(id, ""); err == nil {
		t.Fatal("ambiguous default went to ordinary notebook")
	}
	for box, want := range map[string]string{ordinary: "normal", box: "private"} {
		attrs, err := BlockAttributesInNotebook([]string{id}, box)
		if err != nil || attrs[id][name] != want {
			t.Fatalf("read %s: %+v, %v", box, attrs, err)
		}
	}
	ops := []*Operation{{Action: "setAttrs", ID: id, GlobalID: field.ID, Data: `{"custom-test-weight":"updated"}`, Context: map[string]any{"expectedGlobalAttrs": `{"custom-test-weight":"private"}`, "globalAttributeBox": box}}}
	tx.DoOperations = ops
	if err = PerformTxSync(tx); err != nil {
		t.Fatal(err)
	}
	if tx.globalAttributes != nil {
		t.Fatal("completed transaction retained notebook definitions")
	}
	for box, want := range map[string]string{ordinary: "normal", box: "updated"} {
		attrs, err := BlockAttributesInNotebook([]string{id}, box)
		if err != nil || attrs[id][name] != want {
			t.Fatalf("write %s: %+v, %v", box, attrs, err)
		}
	}
	log := newUndoLog(2)
	ordinaryUndo := &UndoEntry{id: "ordinary", doOperations: []*Operation{{Action: "insert"}}}
	snapshot := globalAttributeSnapshot{id: {{name, "private"}}}
	privateUndo := &UndoEntry{id: "private", undoOperations: []*Operation{{restoredGlobalAttributes: map[string]globalAttributeSnapshot{box: snapshot}}}}
	log.stacks[id] = &undoStack{undoStack: []*UndoEntry{ordinaryUndo, privateUndo}}
	log.clearGlobalAttributesInBox(box)
	if entry := log.Peek(id); entry == nil || entry.id != "ordinary" {
		t.Fatal("locking a notebook must discard its private undo record only")
	}
}
