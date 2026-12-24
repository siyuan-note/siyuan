// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

//go:build fts5 && (sqlcipher || libsqlcipher)

package model

import (
	"bytes"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/documentaddressing"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/util"
)

// 使用已发布版本的真实密文。每个场景独立初始化索引和密钥缓存，避免前一次解锁掩盖恢复失败。
func TestCryptoSyncRecoveryReleasedDocuments(t *testing.T) {
	const scenario = "SIYUAN_TEST_CRYPTO_SYNC_RECOVERY"
	mode := os.Getenv(scenario)
	if mode == "" {
		for _, name := range []string{
			"conflict", "adopted-conflict", "primary-conflict", "rewrapped", "metadata",
			"repair", "readonly", "disabled", "write-failure", "migration", "damaged-primary",
		} {
			t.Run(name, func(t *testing.T) {
				cmd := exec.Command(os.Args[0], "-test.run=^TestCryptoSyncRecoveryReleasedDocuments$", "-test.timeout=60s")
				cmd.Env = append(os.Environ(), scenario+"="+name)
				if output, err := cmd.CombinedOutput(); err != nil {
					t.Fatalf("%v\n%s", err, output)
				}
			})
		}
		return
	}

	directory, fixture := loadStructuredTitlesLegacyFixture(t)
	prepareHPathRefreshTest(t)
	t.Cleanup(backgroundRefreshWaitGroup.Wait)
	Conf.Flashcard.Store(conf.NewFlashcard())
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	read := func(name string) []byte {
		t.Helper()
		data, err := os.ReadFile(name)
		must(err)
		return data
	}
	marshal := func(value any) []byte {
		t.Helper()
		data, err := json.Marshal(value)
		must(err)
		return data
	}
	var id string
	for _, doc := range fixture.Documents {
		if doc.Encrypted {
			id = doc.Notebook
			break
		}
	}
	if id == "" {
		t.Fatal("missing encrypted notebook")
	}

	const other = "20261212113000-syncbox"
	must(EnableEncryptedNotebook(fixture.Password))
	local := currentNotebookCrypto()
	must(os.CopyFS(filepath.Join(util.DataDir, id), os.DirFS(filepath.Join(directory, "data", id))))
	must(documentaddressing.CheckBox(id))
	must(os.WriteFile(dataCryptoBackupPath(), read(filepath.Join(directory, "data", ".siyuan", "data-crypto-backup.json")), 0600))
	synced, err := loadNotebookCryptoBackup()
	must(err)
	key := util.DeriveKey(fixture.Password, synced.MasterSalt, synced.KDFParams)
	defer zeroAndClear(key)
	config := filepath.Join(util.ConfDir, "conf.json")
	primary := filepath.Join(util.DataDir, id, ".siyuan", "conf.json")
	backup := notebookCryptoBackupPath(id)
	box := conf.NewBoxConf()
	must(json.Unmarshal(read(primary), box))
	switch mode {
	case "conflict", "adopted-conflict", "primary-conflict", "rewrapped":
		// 主配置使用本机 KEK 封装原 DEK，另一笔记本只能用同步 KEK 打开。
		localKey := util.DeriveKey(fixture.Password, local.MasterSalt, local.KDFParams)
		defer zeroAndClear(localKey)
		dek, err := decryptWrappedDEK(id, box.BoxCrypt, key)
		must(err)
		defer zeroAndClear(dek)
		box.BoxCrypt.WrappedDEK, err = util.EncryptWithAAD(localKey, dek, wrappedDEKAAD(id))
		must(err)
		box.BoxCrypt.WrapNonce = mustEncryptionNonce(box.BoxCrypt.WrappedDEK)
		must(os.WriteFile(primary, marshal(box), 0600))
		if mode != "rewrapped" {
			alternate, otherDEK, err := WrapNewDEK(id, key)
			must(err)
			defer zeroAndClear(otherDEK)
			must(encryptBoxMetadata(id, &conf.BoxConf{Encrypted: true, BoxCrypt: alternate}, otherDEK))
			if mode == "primary-conflict" {
				must(writeNotebookCryptBackup(id, box.BoxCrypt))
				box.BoxCrypt = alternate
				must(os.WriteFile(primary, marshal(box), 0600))
			} else {
				must(writeNotebookCryptBackup(id, alternate))
			}
		}
		if mode == "adopted-conflict" || mode == "primary-conflict" {
			Conf.NotebookCrypto = synced
		} else {
			notebookArchiveTestBox(t, other, key)
		}
	case "migration":
		must(writeMasterPasswordMigration(&masterPasswordMigration{OldVerifier: local.KEKVerifier, NewVerifier: synced.KEKVerifier}))
	case "metadata", "damaged-primary":
		if mode == "damaged-primary" {
			Conf.NotebookCrypto = synced
			box.BoxCrypt.WrappedDEK[len(box.BoxCrypt.WrappedDEK)-1] ^= 1
		}
		box.BoxCrypt.Metadata[len(box.BoxCrypt.Metadata)-1] ^= 1
		must(os.WriteFile(primary, marshal(box), 0600))
	case "repair":
		Conf.NotebookCrypto = synced
		Conf.NotebookCrypto.KEKMAC = nil
		dir := filepath.Join(util.HistoryDir, "2026-12-11-110001-delete", other, ".siyuan")
		must(os.MkdirAll(dir, 0700))
		must(os.WriteFile(filepath.Join(dir, "conf.json"), []byte("{"), 0600))
	case "disabled":
		synced.Enabled = false
		must(writeNotebookCryptoBackupData(synced, key))
		Conf.NotebookCrypto = conf.NewNotebookCrypto()
	}
	Conf.Save()
	initial, disk := marshal(currentNotebookCrypto()), read(config)
	persisted := lastPersistedConf()
	original, copyKey, global := read(primary), read(backup), read(dataCryptoBackupPath())
	if mode == "write-failure" {
		must(os.Rename(config, config+".saved"))
		must(os.Mkdir(config, 0700))
	}
	if mode == "readonly" {
		must(os.Remove(backup))
		util.ReadOnly = true
		defer func() { util.ReadOnly = false }()
		err = UnlockBox(id, fixture.Password, box.BoxCrypt)
	} else {
		_, err = UnlockAndMountBox(id, fixture.Password, box.BoxCrypt)
	}
	defer func() {
		if IsBoxUnlocked(id) {
			LockBox(id)
		}
	}()
	if !bytes.Equal(global, read(dataCryptoBackupPath())) {
		t.Fatal("synchronized backup was modified")
	}
	if mode == "write-failure" {
		must(os.Remove(config))
		must(os.Rename(config+".saved", config))
	}
	reject := mode == "conflict" || mode == "adopted-conflict" || mode == "primary-conflict" ||
		mode == "metadata" || mode == "write-failure" || mode == "migration"
	if reject || mode == "readonly" {
		if !bytes.Equal(initial, marshal(currentNotebookCrypto())) || !bytes.Equal(disk, read(config)) ||
			!bytes.Equal(persisted, lastPersistedConf()) || !bytes.Equal(original, read(primary)) ||
			mode != "readonly" && !bytes.Equal(copyKey, read(backup)) {
			t.Error("recovery changed existing keys")
		}
		if mode != "write-failure" {
			if entries, _ := os.ReadDir(notebookArchiveBase()); len(entries) != 0 {
				t.Error("unexpected key archive")
			}
		}
	}
	if reject {
		if err == nil || IsBoxUnlocked(id) {
			t.Fatalf("expected rejection, got %v", err)
		}
		if mode == "migration" && err.Error() != util.I18nTerm(Conf.Lang, "masterPasswordMigrationPending") {
			t.Fatalf("untranslated migration error: %v", err)
		}
		if mode == "conflict" && err.Error() != Conf.Language(483) {
			t.Fatalf("expected key conflict, got %v", err)
		}
		return
	}
	must(err)
	if mode == "damaged-primary" {
		repaired := conf.NewBoxConf()
		must(json.Unmarshal(read(primary), repaired))
		var expected conf.BoxEncryption
		must(json.Unmarshal(copyKey, &expected))
		if !bytes.Equal(marshal(repaired.BoxCrypt), marshal(&expected)) {
			t.Fatal("authenticated notebook backup did not repair the primary record")
		}
	}
	if mode == "rewrapped" {
		for name, want := range map[string][]byte{"conf.json": original, notebookCryptoBackupFilename: copyKey} {
			matches, err := filepath.Glob(filepath.Join(notebookArchiveBase(), "*", "keys", id+"-"+name))
			must(err)
			if len(matches) != 1 || !bytes.Equal(read(matches[0]), want) {
				t.Fatalf("original %s missing from archive", name)
			}
		}
	}
	checkDocuments := func() {
		t.Helper()
		for _, doc := range fixture.Documents {
			if doc.Notebook != id {
				continue
			}
			tree, err := filesys.LoadTree(id, doc.Path, util.NewLute())
			must(err)
			if tree == nil || tree.ID != doc.ID || !bytes.Equal(read(filepath.Join(util.DataDir, id, doc.Path)), read(filepath.Join(directory, "data", id, doc.Path))) {
				t.Fatalf("released document changed or unreadable: %s", doc.ID)
			}
		}
	}
	checkDocuments()
	if mode == "readonly" {
		LockBox(id)
		if _, err := os.Stat(backup); !os.IsNotExist(err) {
			t.Fatal("read-only unlock or lock repaired the notebook key backup")
		}
	} else {
		LockBox(id)
		saved := NewAppConf()
		must(json.Unmarshal(read(config), saved))
		Conf.NotebookCrypto = saved.NotebookCrypto
		if !Conf.NotebookCrypto.Enabled || !verifyKEKMAC(currentNotebookCrypto(), key) {
			t.Fatal("recovered key did not survive reload")
		}
		crypt, err := GetBoxEncryption(id)
		must(err)
		must(UnlockBox(id, fixture.Password, crypt))
		checkDocuments()
	}
}
