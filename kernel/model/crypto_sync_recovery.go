// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"slices"

	"github.com/siyuan-note/filelock"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/util"
)

// deriveNotebookCryptoBackupCandidate 对同步备份做无副作用验证，并确认它覆盖全部现有加密笔记本。
func deriveNotebookCryptoBackupCandidate(password string, localKEK []byte) (backup *conf.NotebookCrypto, kek []byte, err error) {
	if mig, err := readMasterPasswordMigration(); err != nil || mig != nil {
		return nil, nil, errMasterPasswordMigrationPending
	}
	backup, err = loadNotebookCryptoBackup()
	// 本机配置完整但密码不对且没有可用候选时，保留主密码错误提示。
	if backup == nil && localKEK == nil && NotebookCryptoEnabled() {
		return nil, nil, errors.New(Conf.Language(311))
	}
	if err != nil {
		return nil, nil, errors.New(Conf.Language(317))
	}
	if backup == nil {
		return nil, nil, errors.New(Conf.Language(315))
	}
	params, validErr := util.ValidateArgon2Params(backup.KDFParams)
	if validErr != nil {
		return nil, nil, errors.New(Conf.Language(317))
	}
	kek = util.DeriveKey(password, backup.MasterSalt, params)
	decrypted, decryptErr := util.DecryptWithAAD(kek, backup.KEKVerifier, []byte("siyuan:kek-verifier"))
	if decryptErr != nil || !bytes.Equal(decrypted, kekVerifierMagic) {
		zeroAndClear(kek)
		if localKEK != nil {
			return nil, nil, errors.New(Conf.Language(483))
		}
		return nil, nil, errors.New(Conf.Language(311))
	}
	if !verifyKEKMAC(backup, kek) {
		zeroAndClear(kek)
		return nil, nil, errors.New(Conf.Language(317))
	}
	if err = validateNotebookCryptoRecovery(kek, backup, localKEK); err != nil {
		zeroAndClear(kek)
		return nil, nil, err
	}
	// 与手动导入一致，先认证备份中的启用状态，再为本机启用后的配置生成认证字段，保留同步原件。
	if !backup.Enabled || backup.KDFParams != params {
		backup.Enabled = true
		backup.KDFParams = params
		backup.Checksum = computeBackupChecksum(backup)
		backup.KEKMAC = computeKEKMAC(backup, kek)
	}
	return backup, kek, nil
}

// 本机与同步备份可能分别只能解开同一笔记本的不同包络。两份包络都能解开时必须指向同一 DEK。
// 未取得旧 KEK 时，用候选 DEK 认证原元数据，防止另一份快照的备份覆盖仅存的可用包络。
func validateNotebookCryptoRecovery(kek []byte, backup *conf.NotebookCrypto, localKEK []byte) error {
	local := currentNotebookCrypto()
	historyKeys, err := decryptHistoryKEKs(kek, backup.HistoryKEKs)
	clearHistoryKEKs(historyKeys)
	if err != nil {
		return errors.New(Conf.Language(483))
	}
	// 只有通过本机配置认证后，才允许使用其中的历史 KEK 比对原包络。
	var authenticatedLocal *conf.NotebookCrypto
	if verifyKEKMAC(local, localKEK) {
		authenticatedLocal = local
	}
	check := func(id string, records []*conf.BoxEncryption) error {
		var selected []byte
		defer func() { zeroAndClear(selected) }()
		covered := false
		for _, record := range records {
			dek, err := decryptWrappedDEKWithHistory(id, record, kek, backup)
			if err == nil {
				covered = true
			} else if localKEK != nil && len(records) > 1 {
				dek, err = decryptWrappedDEKWithHistory(id, record, localKEK, authenticatedLocal)
			}
			if err != nil {
				continue
			}
			if selected == nil {
				selected = dek
				continue
			}
			equal := bytes.Equal(selected, dek)
			zeroAndClear(dek)
			if !equal {
				return errors.New(Conf.Language(483))
			}
		}
		if !covered {
			return errors.New(Conf.Language(483))
		}
		for _, record := range records {
			if err := decryptBoxMetadata(id, &conf.BoxConf{BoxCrypt: record}, selected); err != nil {
				return errors.New(Conf.Language(316))
			}
		}
		return nil
	}

	ids, err := listAllEncryptedBoxIDs()
	if err != nil {
		return errors.New(Conf.Language(318))
	}
	for _, id := range ids {
		primary, err := GetBoxEncryption(id)
		if err != nil || primary == nil {
			return errors.New(Conf.Language(318))
		}
		records := []*conf.BoxEncryption{primary}
		if other, _ := readNotebookCryptBackup(id); other != nil && !bytes.Equal(primary.WrappedDEK, other.WrappedDEK) {
			records = append(records, other)
		}
		if err = check(id, records); err != nil {
			return err
		}
	}

	// 补齐同一密钥的认证字段不改变任何历史密钥。无关历史损坏时仍可按原配置访问当前笔记本。
	sameKeys := localKEK != nil && bytes.Equal(local.MasterSalt, backup.MasterSalt) &&
		local.KDFParams == backup.KDFParams && bytes.Equal(local.KEKVerifier, backup.KEKVerifier) &&
		slices.EqualFunc(local.HistoryKEKs, backup.HistoryKEKs, bytes.Equal)
	dirs, err := encryptedNotebookHistoryBoxDirs()
	if err != nil && !sameKeys {
		return errors.New(Conf.Language(318))
	}
	for _, dir := range dirs {
		records, err := readEncryptedHistoryBoxEncryptionCandidates(dir)
		if err != nil {
			if sameKeys {
				continue
			}
			return errors.New(Conf.Language(318))
		}
		if err = check(filepath.Base(dir), records); err != nil {
			return err
		}
	}
	return nil
}

// 同步恢复后，解锁或改密可能用备份修复笔记本配置。另存原文件，保留旧密钥对应的笔记本包络。
func archiveNotebookCryptoRecovery() error {
	keys, err := notebookArchiveKeys()
	if err != nil {
		return err
	}
	ids, err := listAllEncryptedBoxIDs()
	if err != nil {
		return err
	}
	for _, id := range ids {
		for _, name := range []string{"conf.json", notebookCryptoBackupFilename} {
			data, err := filelock.ReadFile(filepath.Join(util.DataDir, id, ".siyuan", name))
			if os.IsNotExist(err) {
				continue
			}
			if err != nil {
				return err
			}
			keys["keys/"+id+"-"+name] = data
		}
	}
	return preserveNotebookArchiveKeys(keys)
}

func commitNotebookCryptoRecovery(backup *conf.NotebookCrypto) error {
	if backup == nil {
		return nil
	}
	if util.ReadOnly {
		return errors.New(Conf.Language(34))
	}
	if err := archiveNotebookCryptoRecovery(); err != nil {
		logging.LogErrorf("preserve notebook crypto before sync recovery failed: %s", err)
		return errors.New(Conf.Language(406))
	}
	Conf.m.Lock()
	defer Conf.m.Unlock()
	previous := *Conf.NotebookCrypto
	backup.AutoLockMinutes = previous.AutoLockMinutes
	*Conf.NotebookCrypto = *backup
	if err := persistNotebookCryptoConfLocked(); err != nil {
		*Conf.NotebookCrypto = previous
		logging.LogErrorf("persist recovered notebook crypto failed: %s", err)
		return errors.New(Conf.Language(406))
	}
	return nil
}
