// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"reflect"
	"testing"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func TestNotebookDocumentSourceJournalPath(t *testing.T) {
	box := ast.NewNodeID()
	for _, file := range []*documentSourceFile{
		{Kind: "notebook", Box: box, Path: "/.siyuan/conf.json"},
		{Kind: "notebook", Box: "../" + box, Path: "/.siyuan/conf.json"},
		{Kind: "notebook", Box: box, Path: "/.siyuan/../conf.json"},
		{Kind: "notebook", Box: box, Path: "/.siyuan/crypt-backup.json"},
		{Kind: "notebook", Box: "", Path: "/.siyuan/conf.json"},
	} {
		filename, err := file.filename()
		valid := file.Box == box && file.Path == "/.siyuan/conf.json"
		if valid != (err == nil) || valid && filename != filepath.Join(util.DataDir, box, ".siyuan", "conf.json") {
			t.Fatalf("unexpected notebook recovery path: %+v, %q, %v", file, filename, err)
		}
	}
}

func TestDocumentSourceJournalConcurrentScanAndWrites(t *testing.T) {
	oldQueue := util.QueueDir
	util.QueueDir = t.TempDir()
	t.Cleanup(func() { util.QueueDir = oldQueue })
	template := documentSourceJournal{Version: 1, ID: ast.NewNodeID(), State: "pending", Files: []*documentSourceFile{
		{Box: ast.NewNodeID(), Path: "/" + ast.NewNodeID() + ".sy", Before: []byte("before"), After: []byte("after")},
	}}
	done := make(chan struct{})
	result := make(chan error, 1)
	go func() {
		for {
			select {
			case <-done:
				result <- nil
				return
			default:
				if _, err := readDocumentSourceJournals(); err != nil {
					result <- fmt.Errorf("scan: %w", err)
					return
				}
			}
		}
	}()
	var writeErr error
	for i := 0; i < 100 && writeErr == nil; i++ {
		j := template
		if writeErr = j.save(); writeErr == nil {
			writeErr = j.save()
		}
		if writeErr == nil {
			writeErr = j.remove()
		}
	}
	close(done)
	if err := <-result; err != nil {
		t.Error(err)
	}
	if writeErr != nil {
		t.Fatal(writeErr)
	}
}

func TestDocumentSourceJournalCannotBeRecreatedAfterRemoval(t *testing.T) {
	oldQueue := util.QueueDir
	util.QueueDir = t.TempDir()
	t.Cleanup(func() { util.QueueDir = oldQueue })
	j := &documentSourceJournal{Version: 1, ID: ast.NewNodeID(), State: "committed", Files: []*documentSourceFile{
		{Box: ast.NewNodeID(), Path: "/" + ast.NewNodeID() + ".sy", Before: []byte("before"), After: []byte("after")},
	}}
	if err := j.save(); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(j.filename())
	if err != nil {
		t.Fatal(err)
	}
	pendingReplacement := filepath.Join(documentSourceJournalBase(), ".source-prepared")
	if err = os.WriteFile(pendingReplacement, data, 0600); err != nil {
		t.Fatal(err)
	}
	if err = j.remove(); err != nil {
		t.Fatal(err)
	}
	// 清理时已有一次保存完成临时文件写入，另一次保存在清理后启动。
	if err = j.replace(pendingReplacement); err != nil {
		t.Fatal(err)
	}
	if err = j.save(); err != nil {
		t.Fatal(err)
	}
	if _, err = os.Stat(j.filename()); !os.IsNotExist(err) {
		t.Fatalf("late save recreated the journal: %v", err)
	}
}

func TestDocumentSourceRecoveryPreservesConflictsAndCorruptRecords(t *testing.T) {
	for _, corrupt := range []bool{false, true} {
		t.Run(map[bool]string{false: "newer-source", true: "corrupt-record"}[corrupt], func(t *testing.T) {
			fixture := setupFileOperationTest(t)
			oldQueue := util.QueueDir
			util.QueueDir = t.TempDir()
			t.Cleanup(func() { util.QueueDir = oldQueue })
			filename := filepath.Join(util.DataDir, fixture.box.ID, fixture.sourcePath)
			original, err := os.ReadFile(filename)
			if err != nil {
				t.Fatal(err)
			}
			j := &documentSourceJournal{Version: 1, ID: ast.NewNodeID(), State: "pending", Files: []*documentSourceFile{
				{Box: fixture.box.ID, Path: fixture.sourcePath, Before: original, After: []byte("expected replacement")},
			}}
			if err = j.save(); err != nil {
				t.Fatal(err)
			}
			originalJournal, err := os.ReadFile(j.filename())
			if err != nil {
				t.Fatal(err)
			}
			newer := append(append([]byte{}, original...), '\n')
			if err = os.WriteFile(filename, newer, 0600); err != nil {
				t.Fatal(err)
			}
			if corrupt {
				if err = os.WriteFile(j.filename(), []byte(`{"data":{},"sha256":"corrupt"}`), 0600); err != nil {
					t.Fatal(err)
				}
			}
			err = recoverDocumentSources()
			if corrupt && err == nil || !corrupt && err != nil {
				t.Fatalf("unexpected recovery result: %v", err)
			}
			current, readErr := os.ReadFile(filename)
			if readErr != nil || !bytes.Equal(current, newer) {
				t.Fatal("unsafe recovery changed the source", readErr)
			}
			if _, statErr := os.Stat(j.filename()); statErr != nil {
				t.Fatal("unsafe recovery discarded recovery evidence", statErr)
			}
			if !corrupt {
				archived, err := os.ReadFile(documentSourceArchivePath(j.ID))
				if err != nil || !bytes.Equal(archived, originalJournal) {
					t.Fatal("archive did not preserve exact recovery bytes", err)
				}
			}
		})
	}
}

func TestDocumentSourceJournalEnvelopeCompatibility(t *testing.T) {
	oldQueue := util.QueueDir
	util.QueueDir = t.TempDir()
	t.Cleanup(func() { util.QueueDir = oldQueue })
	for _, forward := range []bool{false, true} {
		for _, state := range []string{"pending", "committed", "recovered"} {
			t.Run(fmt.Sprintf("forward=%t/%s", forward, state), func(t *testing.T) {
				j := &documentSourceJournal{Version: 1, Forward: forward, ID: ast.NewNodeID(), State: state, Files: []*documentSourceFile{
					{Box: ast.NewNodeID(), Path: "/" + ast.NewNodeID() + ".sy", Before: []byte{0, 255, '<', '>', '&', '\n'}, After: bytes.Repeat([]byte("changed source"), 1000)},
					{Box: ast.NewNodeID(), Path: "/" + ast.NewNodeID() + ".sy", Before: nil, After: []byte{}},
				}}
				if !forward {
					j.Files = append(j.Files,
						&documentSourceFile{Kind: "database", Path: "/storage/av/" + ast.NewNodeID() + ".json", Before: bytes.Repeat([]byte{0xff}, 1<<18), After: []byte{1, 2}},
						&documentSourceFile{Kind: "relations", Path: "/storage/av/relations.msgpack", Before: []byte{}, After: nil})
					j.Move = &documentSourceMove{Box: j.Files[0].Box, From: "/" + ast.NewNodeID(), To: "/" + ast.NewNodeID()}
					j.Recovered = []string{j.Files[1].Box}
				}
				persisted := *j
				if forward {
					persisted.Files = make([]*documentSourceFile, len(j.Files))
					for i, entry := range j.Files {
						copy := *entry
						copy.Before, copy.After = nil, nil
						persisted.Files[i] = &copy
					}
				}
				data, err := json.Marshal(&persisted)
				if err != nil {
					t.Fatal(err)
				}
				digest := sha256.Sum256(data)
				expected, err := json.Marshal(struct {
					Data   json.RawMessage `json:"data"`
					Digest string          `json:"sha256"`
				}{data, hex.EncodeToString(digest[:])})
				if err != nil {
					t.Fatal(err)
				}
				if err = j.save(); err != nil {
					t.Fatal(err)
				}
				actual, err := os.ReadFile(j.filename())
				if err != nil || !bytes.Equal(expected, actual) {
					t.Fatalf("journal wire bytes changed: %v", err)
				}
				decoded, err := parseDocumentSourceJournal(actual, filepath.Base(j.filename()))
				if err != nil || !reflect.DeepEqual(decoded, &persisted) {
					t.Fatalf("journal recovery source changed: %v", err)
				}
				if !bytes.Equal(j.Files[0].Before, []byte{0, 255, '<', '>', '&', '\n'}) || j.Files[1].After == nil {
					t.Fatal("saving mutated in-memory source images")
				}
			})
		}
	}
}

type journalTestWriter struct {
	remaining int
	largest   int
}

func (w *journalTestWriter) Write(p []byte) (int, error) {
	w.largest = max(w.largest, len(p))
	if len(p) > w.remaining {
		return w.remaining, io.ErrShortWrite
	}
	w.remaining -= len(p)
	return len(p), nil
}

func TestDocumentSourceJournalStreamsSnapshots(t *testing.T) {
	j := documentSourceJournal{Version: 1, ID: ast.NewNodeID(), State: "committed", Files: []*documentSourceFile{
		{Kind: "database", Path: "/storage/av/" + ast.NewNodeID() + ".json", Before: make([]byte, 1<<20), After: make([]byte, 1<<20)},
	}}
	const limit = 4 << 20
	dst := &journalTestWriter{remaining: limit}
	if err := j.writeEnvelope(dst); err != nil {
		t.Fatal(err)
	}
	size := limit - dst.remaining
	if size < 2<<20 || dst.largest > 64<<10 {
		t.Fatalf("expected bounded snapshot writes, total %d, largest %d", size, dst.largest)
	}
	// 分别在写入快照和最后刷新缓冲区时失败，均不能继续替换恢复记录。
	for _, n := range []int{0, size / 2, size - 1} {
		if err := j.writeEnvelope(&journalTestWriter{remaining: n}); !errors.Is(err, io.ErrShortWrite) {
			t.Fatalf("write failed after %d bytes, got %v", n, err)
		}
	}
}

func TestDocumentSourceJournalReadCompatibility(t *testing.T) {
	j := &documentSourceJournal{Version: 1, ID: ast.NewNodeID(), State: "pending", Files: []*documentSourceFile{
		{Box: ast.NewNodeID(), Path: "/" + ast.NewNodeID() + ".sy", Before: []byte("old"), After: []byte("new")},
	}}
	payload, err := json.Marshal(j)
	if err != nil {
		t.Fatal(err)
	}
	digest := sha256.Sum256(payload)
	compact := fmt.Appendf(nil, `{"data":%s,"sha256":"%x"}`, payload, digest)
	reordered := fmt.Appendf(nil, `{"sha256": "%x", "data": %s}`, digest, payload)
	for _, data := range [][]byte{compact, reordered} {
		decoded, err := parseDocumentSourceJournal(data, j.ID+".json")
		if err != nil || !reflect.DeepEqual(decoded, j) {
			t.Fatalf("failed to load existing recovery record: %v", err)
		}
		changed := bytes.Replace(data, []byte("pending"), []byte("committed"), 1)
		if _, err := parseDocumentSourceJournal(changed, j.ID+".json"); err == nil {
			t.Fatal("accepted a recovery record with a stale checksum")
		}
		if _, err := parseDocumentSourceJournal(data[:len(data)-1], j.ID+".json"); err == nil {
			t.Fatal("accepted a truncated recovery record")
		}
		if _, err := parseDocumentSourceJournal(data, ast.NewNodeID()+".json"); err == nil {
			t.Fatal("accepted a recovery record with a different ID")
		}
	}
}
