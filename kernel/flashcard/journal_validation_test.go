// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package flashcard

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestValidateLegacyJournalChecksums(t *testing.T) {
	event := fixedEvent("test", "event-1", "", 1,
		`{"escaped":"\u003c\u003e\u0026\u2028\u2029","nested":{"number":9007199254740993,"small":1e-8}}`)
	revision := fixedRevision("source-1", "revision-1", []string{"older"}, 2, false, `{"a":1,"z":2}`)
	batch := OperationBatch{
		FormatVersion: FormatVersion, BatchID: NewID(), OperationID: "test-operation", WriterID: testWriterA,
		DeviceID: "test-device", Sequence: 1, RecordedAt: 3,
		Changes: []Change{{Kind: RecordEvent, Event: &event}, {Kind: RecordEntityRevision, Revision: &revision}},
	}
	var err error
	if batch.OperationDigest, err = checksum(batch.Changes); err != nil {
		t.Fatal(err)
	}
	if batch.Checksum, err = checksum(batch); err != nil {
		t.Fatal(err)
	}
	replayed := batch
	if err = setLegacyReplayChanges(&replayed, batch.Changes); err != nil {
		t.Fatal(err)
	}
	if replayed.OperationDigest != batch.OperationDigest || replayed.Checksum != batch.Checksum {
		t.Fatal("replay changed the canonical batch checksums")
	}
	segment := Segment{
		FormatVersion: FormatVersion, SegmentID: NewID(), WriterID: testWriterA, StartSequence: 1, EndSequence: 1,
		Sealed: true, Batches: []OperationBatch{batch},
	}
	if segment.Checksum, err = checksum(segment); err != nil {
		t.Fatal(err)
	}
	// 模拟字段顺序与规范 JSON 不同的外层，载荷继续使用格式要求的规范 JSON。
	encoded, err := json.Marshal(segment)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "segment.json")
	if err = os.WriteFile(path, append(encoded, '\n'), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err = loadSegment(path, segmentRead{}, nil); err != nil {
		t.Fatalf("journal produced with the original checksum calculation: %v", err)
	}

	for _, test := range []struct {
		name   string
		change func(*Segment)
		want   string
		reseal bool
	}{
		{"segment checksum", func(item *Segment) { item.Checksum = "incorrect" }, "checksum mismatch", false},
		{"batch checksum", func(item *Segment) { item.Batches[0].Checksum = "incorrect" }, "checksum mismatch", true},
		{"operation digest", func(item *Segment) { item.Batches[0].OperationDigest = "incorrect" },
			"operation digest does not match changes", true},
		{"record validation", func(item *Segment) { item.Batches[0].Changes[0].Event = nil }, "event is nil", true},
	} {
		t.Run(test.name, func(t *testing.T) {
			item := segment
			item.Batches = []OperationBatch{cloneBatch(batch)}
			test.change(&item)
			if test.reseal {
				item.Checksum = ""
				item.Checksum, err = checksum(item)
				if err != nil {
					t.Fatal(err)
				}
			}
			data, err := json.Marshal(item)
			if err != nil {
				t.Fatal(err)
			}
			if err = os.WriteFile(path, data, 0600); err != nil {
				t.Fatal(err)
			}
			if _, err = loadSegment(path, segmentRead{}, nil); !errors.Is(err, ErrCorruptSegment) ||
				!strings.Contains(err.Error(), test.want) {
				t.Fatalf("expected %q, got %v", test.want, err)
			}
		})
	}
}
