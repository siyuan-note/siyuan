// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"maps"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/88250/gulu"
	"github.com/siyuan-note/siyuan/kernel/util"
)

// 会话 Cookie 的签名有效期为 30 天，撤销记录至少保留到最后一份 Cookie 过期。
const authRevocationLifetime = 31 * 24 * time.Hour

type authRevocations struct {
	sync.Mutex
	path    string
	entries map[string]int64
}

var revokedWorkspaceSessions authRevocations

func authRevocationPath() string {
	if util.ConfDir == "" {
		return ""
	}
	return filepath.Join(util.ConfDir, "session-revocations.json")
}

func workspaceSessionRevocationKey(session *util.WorkspaceSession) string {
	if session.AuthSessionID != "" {
		return session.AuthSessionID
	}
	// 早期 Cookie 没有会话 ID，由其原有的工作空间认证绑定确定撤销范围。
	legacy := sha256.Sum256([]byte(util.WorkspaceDir + "\x00" + session.AccessAuthCodeVersion + "\x00" +
		session.OIDCSessionVersion + "\x00" + session.DesktopSessionID))
	return "legacy:" + base64.RawURLEncoding.EncodeToString(legacy[:])
}

func (s *authRevocations) load(path string) error {
	if s.entries != nil && s.path == path {
		return nil
	}
	entries := map[string]int64{}
	if path != "" {
		data, err := os.ReadFile(path)
		if err != nil && !errors.Is(err, os.ErrNotExist) {
			return err
		}
		if err == nil {
			if err := json.Unmarshal(data, &entries); err != nil {
				return err
			}
			if entries == nil {
				return errors.New("invalid authentication revocation store")
			}
		}
	}
	s.path, s.entries = path, entries
	return nil
}

func (s *authRevocations) allows(path, key string, now time.Time) bool {
	s.Lock()
	defer s.Unlock()
	if err := s.load(path); err != nil {
		return false
	}
	return s.entries[key] < now.Unix()
}

func (s *authRevocations) revoke(path, key string, now time.Time) (bool, error) {
	s.Lock()
	defer s.Unlock()
	if path == "" {
		return false, errors.New("authentication revocation store is unavailable")
	}
	if err := s.load(path); err != nil {
		return false, err
	}
	if s.entries[key] >= now.Unix() {
		return false, nil
	}
	entries := maps.Clone(s.entries)
	for id, expiry := range entries {
		if expiry < now.Unix() {
			delete(entries, id)
		}
	}
	entries[key] = now.Add(authRevocationLifetime).Unix()
	data, err := json.Marshal(entries)
	if err != nil {
		return false, err
	}
	if err := gulu.File.WriteFileSafer(path, data, 0600); err != nil {
		return false, err
	}
	s.entries = entries
	return true, nil
}
