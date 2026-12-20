// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5 && (sqlcipher || libsqlcipher)

package model

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestPreBlockRefEncrypted(t *testing.T) {
	f := setupPreRef(t)
	box := f.box.ID
	source, target := readPreRefTree(t, box, f.sourcePath), readPreRefTree(t, box, f.targetPath)
	dek := bytes.Repeat([]byte{0x6a}, 32)
	prepareUnlockedEncryptedBoxTest(t, box, dek)
	encryptDocumentTestSources(t, dek, source, target)
	cfg := conf.NewBoxConf()
	cfg.Name, cfg.Closed, cfg.Encrypted, cfg.BoxCrypt = "Private", false, true, &conf.BoxEncryption{Spec: boxEncryptionSpec}
	if err := encryptBoxMetadata(box, cfg, dek); err != nil {
		t.Fatal(err)
	}
	data, err := json.Marshal(cfg)
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(util.DataDir, box, ".siyuan", "conf.json"), data, 0600); err != nil {
		t.Fatal(err)
	}
	mountedEncryptedBoxes.Store(box, true)
	t.Cleanup(func() {
		sql.CloseEncryptedDB(box)
		treenode.CloseEncryptedBlockTreeDB(box)
		mountedEncryptedBoxes.Delete(box)
		forgetRuntimeEncryptedBox(box)
	})
	if err = treenode.OpenEncryptedBlockTreeDB(box, dek); err != nil {
		t.Fatal(err)
	}
	if err = sql.OpenEncryptedDB(box, dek); err != nil {
		t.Fatal(err)
	}
	for _, tree := range []*parse.Tree{source, target} {
		treenode.UpsertBlockTree(tree)
		sql.IndexTreeQueue(tree)
	}
	sql.FlushQueue()
	if err = treenode.SetDocumentMetadataState(box, "ready"); err != nil {
		t.Fatal(err)
	}
	key, _ := treenode.NewPreRefKey(box, "document", "Private pre-reference title")
	insertPreRef(t, box, f.childID, key.Target, "", "pre-block-ref")
	if groups, listErr := ListPreBlockRefs(); listErr != nil || len(groups) != 0 {
		t.Fatalf("encrypted group in global list: %d %v", len(groups), listErr)
	}
	checkPreRefCount(t, key, 1)
	if groups, err := sql.PreRefGroups(""); err != nil || len(groups) != 0 {
		t.Fatalf("plaintext index leaked: %v %v", groups, err)
	}
	raw, err := os.ReadFile(filepath.Join(util.DataDir, box, f.sourcePath))
	if err != nil || !util.IsCiphertext(raw) || bytes.Contains(raw, []byte(key.Target)) {
		t.Fatal("document is not encrypted", err)
	}
	other := ast.NewNodeID()
	for _, pair := range [][2]string{{box, other}, {other, box}} {
		if _, err = preRefKey(pair[0], apicontract.PreBlockRefTarget{Notebook: pair[1], Title: key.Target}); err != errPreRefTarget {
			t.Fatal("boundary error", err)
		}
	}
	info, err := GetPreBlockRef(apicontract.GetPreBlockRefRequest{Notebook: box, Target: apicontract.PreBlockRefTarget{Title: "Private"}, Hints: &apicontract.PreBlockRefHints{Related: true, Additional: []apicontract.PreBlockRefTarget{{Notebook: other, Title: "Not allowed"}}}})
	if err != nil || len(info.Hints) != 2 || info.Hints[1].Notebook != box || info.Hints[1].Count != 1 {
		t.Fatalf("encrypted hints: %+v, %v", info, err)
	}
	if _, err = ResolvePreBlockRef(apicontract.ResolvePreBlockRefRequest{Notebook: box, Target: apicontract.PreBlockRefTarget{Title: key.Target}, Destination: other, ID: target.ID, All: true}); err != errPreRefTarget {
		t.Fatal("encrypted redirect", err)
	}
	mark := preRefMark(key, "Visible")
	mark.TextMarkType += " strong"
	if degradeCrossBoundaryBlockRefs(mark, other) != 1 || mark.TextMarkType != "strong" || mark.TextMarkTextContent != "Visible" || mark.TextMarkPreBlockRefTarget != "" {
		t.Fatal("paste kept cross-boundary metadata")
	}
	target.Root.SetIALAttr("title", key.Target)
	target.HPath = "/" + key.Target
	if _, err = filesys.WriteTree(target); err != nil {
		t.Fatal(err)
	}
	treenode.UpsertBlockTree(target)
	sql.UpsertTreeQueue(target)
	sql.FlushQueue()
	flushPreRefScope("")
	checkPreRefCount(t, key, 1)
	flushPreRefScope(box)
	sql.FlushQueue()
	checkPreRefCount(t, key, 0)
	if n := readPreRefTree(t, box, f.sourcePath).Root.FirstChild.LastChild; n.TextMarkBlockRefID != target.ID {
		t.Fatal("encrypted reference did not resolve")
	}
	sql.CloseEncryptedDB(box)
	if _, err = sql.PreRefSources(key); err == nil {
		t.Fatal("closed encrypted index fell back to plaintext")
	}
}
