// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/riff"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/flashcard"
	"github.com/siyuan-note/siyuan/kernel/util"
	"github.com/vmihailenco/msgpack/v5"
)

func TestFlashcardStartupDoesNotHoldDocumentReadsOrWrites(t *testing.T) {
	done := make(chan struct{})
	previous := flashcardStartup.Swap(&done)
	t.Cleanup(func() { flashcardStartup.Store(previous) })

	block := &ast.Node{Type: ast.NodeParagraph, ID: ast.NewNodeID()}
	if marker := fillFlashcardSourceMarkers([]*ast.Node{block}, block.ID); marker != flashcardSourcePending ||
		block.IALAttr(nodeAttrFlashcardSource) != flashcardSourcePending {
		t.Fatalf("document did not defer its flashcard markers: %q", marker)
	}

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	transactions := []*Transaction{{DoOperations: []*Operation{{Action: "update", ID: block.ID}}}}
	if err := ValidateFlashcardTransactions(ctx, transactions); err != nil {
		t.Fatalf("regular editing waited for flashcards: %v", err)
	}
	transactions[0].DoOperations[0].Action = "addFlashcards"
	if err := ValidateFlashcardTransactions(ctx, transactions); !errors.Is(err, context.Canceled) {
		t.Fatalf("flashcard transaction did not wait: %v", err)
	}
	if _, err := GetFlashcardV2MigrationStatus(ctx); !errors.Is(err, context.Canceled) {
		t.Fatalf("migration status did not wait: %v", err)
	}
	if _, err := ResolveFlashcardSourceBlockIDs(ctx, []string{block.ID}); !errors.Is(err, context.Canceled) {
		t.Fatalf("source marker request did not wait: %v", err)
	}
	if _, err := ResolveFlashcardSourceBlockMarkers(ctx, []string{block.ID}); !errors.Is(err, context.Canceled) {
		t.Fatalf("source group request did not wait: %v", err)
	}
}

func TestFlashcardStartupDefaultPresetKeepsSiblingsAvailable(t *testing.T) {
	prepareSyncDirectoryTest(t)
	Conf.Flashcard.Store(conf.NewFlashcard())
	Conf.System.Load().ID = "default-preset-test"
	t.Cleanup(closeFlashcardV2Store)
	ctx := t.Context()
	if _, err := autoMigrateLegacyFlashcards(ctx); err != nil {
		t.Fatal(err)
	}
	page, err := ListFlashcardV2Entities(ctx, flashcard.EntitySchedulerPreset, flashcard.EntityListOptions{Limit: 10})
	if err != nil || len(page.Entities) != 1 || page.Entities[0].EntityID != page.DefaultPresetID {
		t.Fatalf("unexpected default preset: %+v, %v", page, err)
	}
	var preset flashcard.SchedulerPreset
	if err := json.Unmarshal(page.Entities[0].Payload, &preset); err != nil || preset.BuryNewSiblings || preset.BuryReviewSiblings {
		t.Fatalf("unexpected sibling settings: %+v, %v", preset, err)
	}
}

func TestFlashcardMigrationNotifiesOnceAfterStartup(t *testing.T) {
	prepareSyncDirectoryTest(t)
	Conf.Flashcard.Store(conf.NewFlashcard())
	Conf.System.Load().ID = "migration-test"
	Conf.Lang = "migration-test"
	util.Langs[Conf.Lang] = map[int]string{485: "skipped %d"}
	t.Cleanup(func() { delete(util.Langs, "migration-test") })
	t.Cleanup(closeFlashcardV2Store)
	dir := filepath.Join(getRiffDir(), "logs")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	data, err := msgpack.Marshal([]*riff.Log{nil, {ID: "review", CardID: "old", Rating: riff.Good, State: riff.Review, Reviewed: 1785900000}})
	if err != nil {
		t.Fatal(err)
	}
	if err = os.WriteFile(filepath.Join(dir, "202608.msgpack"), data, 0600); err != nil {
		t.Fatal(err)
	}
	ctx := t.Context()
	preview, err := PreviewLegacyFlashcardMigration(ctx)
	if err != nil || !preview.Report.Complete || preview.Report.UnmappedLogs != 1 || preview.Report.ReviewEvents != 1 {
		t.Fatalf("unexpected migration preview: %+v, %v", preview.Report, err)
	}
	status, err := autoMigrateLegacyFlashcards(ctx)
	if err != nil || status.State != flashcard.MigrationStateActive {
		t.Fatalf("startup migration: %+v, %v", status, err)
	}
	// 界面在后台迁移完成后才连接，通知应只发送一次。
	client := connectSyncCheckoutClient(t, "flashcard-migration")
	_ = client.SetReadDeadline(time.Now().Add(5 * time.Second))
	type notification struct {
		ID           string
		CloseTimeout int
	}
	readNotice := func() (string, notification) {
		t.Helper()
		for {
			var frame struct {
				Cmd, Msg string
				Data     json.RawMessage
			}
			if err := client.ReadJSON(&frame); err != nil {
				t.Fatalf("read notification: %v", err)
			}
			// 同步状态等启动事件可能先到，且载荷结构不同。
			if frame.Cmd != "msg" {
				continue
			}
			var data notification
			if err := json.Unmarshal(frame.Data, &data); err != nil {
				t.Fatalf("decode notification %q: %v", frame.Msg, err)
			}
			return frame.Msg, data
		}
	}
	if msg, notice := readNotice(); msg != "skipped 1" ||
		notice.ID != "flashcard-migration" || notice.CloseTimeout <= 0 {
		t.Fatalf("unexpected migration notice: %q, %+v", msg, notice)
	}
	if _, err = ActivateLegacyFlashcardMigration(ctx, preview.MigrationID, preview.RecordDigest); err != nil {
		t.Fatal(err)
	}
	closeFlashcardV2Store()
	if status, err = autoMigrateLegacyFlashcards(ctx); err != nil || status.State != flashcard.MigrationStateActive {
		t.Fatalf("reopen migration: %+v, %v", status, err)
	}
	util.PushMsg("done", 1000)
	if msg, notice := readNotice(); msg != "done" {
		t.Fatalf("unexpected notice after retry: %q, %+v", msg, notice)
	}
}
