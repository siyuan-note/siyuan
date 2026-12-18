// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"context"
	"encoding/json"
	"fmt"
	"path/filepath"
	"slices"
	"testing"

	flashcardv2 "github.com/siyuan-note/siyuan/kernel/flashcard"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestFlashcardCreationError(t *testing.T) {
	oldConf, oldLangs := Conf, util.Langs
	Conf = &AppConf{Lang: "en"}
	util.Langs = map[string]map[int]string{"en": {486: "select a different deck"}}
	t.Cleanup(func() { Conf, util.Langs = oldConf, oldLangs })
	err := flashcardCreationError(fmt.Errorf("create: %w", flashcardv2.ErrReviewSetNotFound))
	if err == nil || err.Error() != "select a different deck" {
		t.Fatalf("missing localized deck error: %v", err)
	}
	if flashcardCreationError(nil) != nil || flashcardCreationError(flashcardv2.ErrRevisionConflict) != flashcardv2.ErrRevisionConflict {
		t.Fatal("unexpected change to unrelated creation result")
	}
}

func TestFlashcardConflictSelectionPreservesMissingReferenceWithoutBypassingEncryption(t *testing.T) {
	oldConf, oldLangs := Conf, util.Langs
	oldDB := util.BlockTreeDBPath
	Conf = &AppConf{Lang: "en"}
	util.Langs = map[string]map[int]string{"en": {180: "block does not exist", 313: "encrypted notebook is unsupported"}}
	util.BlockTreeDBPath = filepath.Join(t.TempDir(), "blocktree.db")
	treenode.InitBlockTree(true)
	t.Cleanup(func() {
		treenode.CloseDatabase()
		util.BlockTreeDBPath, Conf, util.Langs = oldDB, oldConf, oldLangs
		if oldDB != "" {
			treenode.InitBlockTree(false)
		}
	})
	const encryptedBoxID = "20261211000000-enctest"
	tree := treenode.NewTree(encryptedBoxID, "/20261211000001-enctest.sy", "/Flashcard", "Flashcard")
	treenode.UpsertBlockTree(tree)
	markRuntimeEncryptedBox(encryptedBoxID)
	t.Cleanup(func() { forgetRuntimeEncryptedBox(encryptedBoxID) })

	for _, tc := range []struct {
		name, blockID, want string
		preservesSourceRef  bool
	}{
		{name: "missing unchanged", blockID: "20261211000002-missing", preservesSourceRef: true},
		{name: "missing changed", blockID: "20261211000002-missing", want: "block does not exist"},
		{name: "encrypted unchanged", blockID: tree.Root.ID, preservesSourceRef: true, want: "encrypted notebook is unsupported"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			payload, err := json.Marshal(flashcardv2.CardSourceRef{EntityType: "block", EntityID: tc.blockID})
			if err != nil {
				t.Fatal(err)
			}
			err = validateFlashcardV2ConflictSelection(flashcardv2.EntityRevision{
				EntityType: flashcardv2.EntityCardSourceRef, Payload: payload,
			}, tc.preservesSourceRef)
			if tc.want == "" && err != nil || tc.want != "" && (err == nil || err.Error() != tc.want) {
				t.Fatalf("want %q, got %v", tc.want, err)
			}
		})
	}
}

func TestValidateFlashcardBlockIDsReportsSpecificFailure(t *testing.T) {
	oldConf, oldLangs := Conf, util.Langs
	Conf = &AppConf{Lang: "en"}
	util.Langs = map[string]map[int]string{
		"en": {
			180: "block does not exist",
			393: "encrypted notebook is unsupported",
		},
	}
	t.Cleanup(func() {
		Conf, util.Langs = oldConf, oldLangs
	})

	blocks := map[string]*treenode.BlockTree{
		"ordinary":  {ID: "ordinary", BoxID: "ordinary-box"},
		"encrypted": {ID: "encrypted", BoxID: "encrypted-box"},
	}
	getBlockTree := func(id string) *treenode.BlockTree {
		return blocks[id]
	}
	isEncryptedBox := func(boxID string) bool {
		return boxID == "encrypted-box"
	}

	if err := validateFlashcardBlockIDs([]string{"ordinary"}, getBlockTree, isEncryptedBox); err != nil {
		t.Fatalf("ordinary block should be supported: %s", err)
	}
	if err := validateFlashcardBlockIDs([]string{"missing"}, getBlockTree, isEncryptedBox); err == nil || err.Error() != "block does not exist" {
		t.Fatalf("missing block should report the missing-block message, got %v", err)
	}
	if err := validateFlashcardBlockIDs([]string{"encrypted"}, getBlockTree, isEncryptedBox); err == nil || err.Error() != "encrypted notebook is unsupported" {
		t.Fatalf("encrypted block should report the encrypted-notebook message, got %v", err)
	}
}

func TestFlashcardBlockIDsToValidateAllowsEarlierInsert(t *testing.T) {
	const (
		insertedID = "20260814000000-insert1"
		existingID = "20260814000001-exists1"
	)
	transactions := []*Transaction{
		{
			DoOperations: []*Operation{
				{Action: "insert", ID: insertedID},
				{Action: "addFlashcards", BlockIDs: []string{insertedID, existingID}},
			},
		},
	}

	if got, _ := flashcardBlockIDsToValidate(transactions); !slices.Equal(got, []string{existingID}) {
		t.Fatalf("only blocks not inserted earlier should be prevalidated, got %v", got)
	}
	transactions[0].DoOperations[1].BlockIDs = []string{insertedID}
	if err := ValidateFlashcardTransactions(context.Background(), transactions); err != nil {
		t.Fatalf("a flashcard block inserted earlier in the transaction should pass prevalidation: %s", err)
	}
}

func TestFlashcardBlockIDsToValidateReadsIDFromInsertData(t *testing.T) {
	const insertedID = "20260814000000-insert1"
	transactions := []*Transaction{
		{
			DoOperations: []*Operation{
				{
					Action: "insert",
					Data:   `<div data-node-id="20260814000000-insert1" data-type="NodeParagraph" class="p"><div contenteditable="true">content</div><div class="protyle-attr" contenteditable="false"></div></div>`,
				},
				{Action: "addFlashcards", BlockIDs: []string{insertedID}},
			},
		},
	}

	if got, _ := flashcardBlockIDsToValidate(transactions); len(got) != 0 {
		t.Fatalf("a block ID from insert data should not be prevalidated, got %v", got)
	}
	if err := ValidateFlashcardTransactions(context.Background(), transactions); err != nil {
		t.Fatalf("a flashcard block declared in earlier insert data should pass prevalidation: %s", err)
	}
}

func TestFlashcardBlockIDsToValidatePreservesOperationOrder(t *testing.T) {
	const insertedID = "20260814000000-insert1"
	transactions := []*Transaction{
		{
			DoOperations: []*Operation{
				{Action: "addFlashcards", BlockIDs: []string{insertedID}},
				{Action: "insert", ID: insertedID},
			},
		},
	}

	if got, _ := flashcardBlockIDsToValidate(transactions); !slices.Equal(got, []string{insertedID}) {
		t.Fatalf("blocks inserted later should still be prevalidated, got %v", got)
	}
}

func TestFlashcardBlockIDsToValidateScopesInsertsToTransaction(t *testing.T) {
	const insertedID = "20260814000000-insert1"
	transactions := []*Transaction{
		{DoOperations: []*Operation{{Action: "insert", ID: insertedID}}},
		nil,
		{DoOperations: []*Operation{nil, {Action: "addFlashcards", BlockIDs: []string{insertedID}}}},
	}

	if got, _ := flashcardBlockIDsToValidate(transactions); !slices.Equal(got, []string{insertedID}) {
		t.Fatalf("an insert from another transaction should not bypass validation, got %v", got)
	}
}
