// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package av

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestGlobalAttributeCatalogRevisionAndRecovery(t *testing.T) {
	before := util.DataDir
	util.DataDir = t.TempDir()
	t.Cleanup(func() { util.DataDir = before })
	c, err := ReadGlobalAttributeCatalog("")
	if err != nil || c.Spec != 1 {
		t.Fatalf("empty: %+v %v", c, err)
	}
	c.Fields = append(c.Fields, apicontract.GlobalAttributeField{ID: ast.NewNodeID(), Type: "number", Name: "重量"})
	saved, err := SaveGlobalAttributeCatalog("", c)
	if err != nil || saved.Revision == "" {
		t.Fatalf("save: %v", err)
	}
	if _, err = SaveGlobalAttributeCatalog("", c); !errors.Is(err, util.ErrFileChanged) {
		t.Fatalf("stale write: %v", err)
	}
	c, err = ReadGlobalAttributeCatalog("")
	if err != nil || c.Fields[0].Name != "重量" {
		t.Fatal(c, err)
	}
	path := filepath.Join(util.DataDir, "storage", globalCatalogName)
	if err = os.WriteFile(path, []byte(`{"spec":2}`), 0644); err != nil {
		t.Fatal(err)
	}
	if _, err = SaveGlobalAttributeCatalog("", c); err == nil {
		t.Fatal("replaced unsupported source")
	}
	actual, _ := os.ReadFile(path)
	if string(actual) != `{"spec":2}` {
		t.Fatal("changed unsupported source")
	}
}

func TestGlobalAttributeMappedNamesAndLegacyArchives(t *testing.T) {
	before := util.DataDir
	util.DataDir = t.TempDir()
	t.Cleanup(func() { util.DataDir = before })
	catalog, err := ReadGlobalAttributeCatalog("")
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"custom-1st", "custom-order_no"} {
		catalog.Fields = []apicontract.GlobalAttributeField{{ID: ast.NewNodeID(), Name: "Order", Type: "text", Attribute: name}}
		if _, err = SaveGlobalAttributeCatalog("", catalog); err == nil {
			t.Fatalf("accepted unusable binding %q", name)
		}
	}
	catalog, err = ImportGlobalAttributeCatalog("", catalog)
	if err != nil {
		t.Fatal(err)
	}
	catalog, err = ReadGlobalAttributeCatalog("")
	if err != nil || catalog.Fields[0].Attribute != "custom-order_no" {
		t.Fatalf("legacy catalog: %+v %v", catalog, err)
	}
	catalog.Fields[0].Archived = true
	catalog.Fields = append(catalog.Fields, apicontract.GlobalAttributeField{ID: ast.NewNodeID(), Name: "Order", Type: "text", Attribute: "custom-order-1"})
	if _, err = SaveGlobalAttributeCatalog("", catalog); err != nil {
		t.Fatal(err)
	}
}

func TestGlobalAttributeEncryptedCatalogIsolation(t *testing.T) {
	data, dek, encrypted, unlocked := util.DataDir, AVDEKProvider, AVIsEncryptedBox, AVIsBoxUnlocked
	acquire, release := AVLockAcquire, AVLockRelease
	t.Cleanup(func() {
		util.DataDir, AVDEKProvider, AVIsEncryptedBox, AVIsBoxUnlocked = data, dek, encrypted, unlocked
		AVLockAcquire, AVLockRelease = acquire, release
	})
	util.DataDir = t.TempDir()
	AVLockAcquire, AVLockRelease = func(string) {}, func(string) {}
	AVDEKProvider = func(string) ([]byte, error) { return bytes.Repeat([]byte{77}, 32), nil }
	AVIsEncryptedBox, AVIsBoxUnlocked = func(string) bool { return true }, func(string) bool { return true }
	box, other := ast.NewNodeID(), ast.NewNodeID()
	c, err := ReadGlobalAttributeCatalog(box)
	if err != nil {
		t.Fatal(err)
	}
	c.Fields = append(c.Fields, apicontract.GlobalAttributeField{ID: ast.NewNodeID(), Name: "private-field", Type: "text"})
	if _, err = SaveGlobalAttributeCatalog(box, c); err != nil {
		t.Fatal(err)
	}
	c, err = ReadGlobalAttributeCatalog(box)
	if err != nil || len(c.Fields) != 1 {
		t.Fatal(c, err)
	}
	disk, err := os.ReadFile(filepath.Join(util.DataDir, box, "storage", globalCatalogName))
	if err != nil || bytes.Contains(disk, []byte("private-field")) {
		t.Fatal("plaintext or missing catalog")
	}
	empty, err := ReadGlobalAttributeCatalog("")
	if err != nil || len(empty.Fields) != 0 {
		t.Fatal("global catalog exposed private definition")
	}
	otherPath := filepath.Join(util.DataDir, other, "storage", globalCatalogName)
	if err = os.MkdirAll(filepath.Dir(otherPath), 0755); err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(otherPath, disk, 0644); err != nil {
		t.Fatal(err)
	}
	if _, err = ReadGlobalAttributeCatalog(other); err == nil {
		t.Fatal("accepted another notebook's ciphertext")
	}
	AVIsBoxUnlocked = func(string) bool { return false }
	if _, err = SaveGlobalAttributeCatalog(box, c); err == nil {
		t.Fatal("locked catalog was writable")
	}
}

func TestGlobalAttributeIdentityAndInheritance(t *testing.T) {
	fieldID, other := ast.NewNodeID(), ast.NewNodeID()
	c := apicontract.GlobalAttributeCatalog{Spec: 1, Fields: []apicontract.GlobalAttributeField{
		{ID: fieldID, Name: "Size", Type: "number"}, {ID: other, Name: "Size", Type: "text"},
	}}
	root, left, right, leaf := ast.NewNodeID(), ast.NewNodeID(), ast.NewNodeID(), ast.NewNodeID()
	c.Types = []apicontract.GlobalAttributeType{
		{ID: root, Name: "Root", Fields: []string{fieldID}}, {ID: left, Name: "Left", Parents: []string{root}},
		{ID: right, Name: "Right", Parents: []string{root}}, {ID: leaf, Name: "Leaf", Parents: []string{left, right}, Fields: []string{other}},
	}
	if err := ValidateGlobalAttributeCatalog(&c); err != nil {
		t.Fatal(err)
	}
	if c.Types[0].Parents == nil || c.Types[1].Fields == nil {
		t.Fatal("empty parent and field lists must serialize as arrays")
	}
	c.Types[0].Parents = []string{leaf}
	if err := ValidateGlobalAttributeCatalog(&c); err == nil {
		t.Fatal("accepted a cycle through a diamond")
	}
}

func TestGlobalAttributeTypedValues(t *testing.T) {
	id := ast.NewNodeID()
	for _, tc := range []struct{ typ, raw string }{
		{"text", `{"content":"<&数字"}`}, {"number", `{"content":0,"isNotEmpty":true}`}, {"date", `{"content":0,"isNotEmpty":true}`},
		{"select", `["` + id + `"]`}, {"mSelect", `["` + id + `"]`}, {"url", `{"content":"https://example.org"}`},
		{"phone", `{"content":"010"}`}, {"email", `{"content":"a@example.org"}`}, {"checkbox", `{"checked":false}`},
		{"mAsset", `[{"type":"file","content":"assets/test.pdf","name":"test.pdf"}]`},
		{"location", `{"latitude":0,"longitude":0}`}, {"relation", `{"blockIDs":["` + id + `"]}`},
	} {
		t.Run(tc.typ, func(t *testing.T) {
			f := apicontract.GlobalAttributeField{Type: tc.typ, Options: []apicontract.GlobalAttributeOption{{ID: id, Name: "Blue", Color: "1"}}}
			v, err := DecodeGlobalAttribute(&f, tc.raw)
			if err != nil {
				t.Fatal(err)
			}
			next, err := EncodeGlobalAttribute(&f, v)
			if err != nil || next == "" {
				t.Fatal(next, err)
			}
			f.Options[0].Name = "Cyan"
			read, err := DecodeGlobalAttribute(&f, next)
			if err != nil {
				t.Fatal(err)
			}
			if tc.typ == "select" && read.MSelect[0].Content != "Cyan" {
				t.Fatal("option rename lost identity")
			}
			if tc.typ == "number" && (!read.Number.IsNotEmpty || read.Number.Content != 0) {
				t.Fatal("lost zero")
			}
		})
	}
}
