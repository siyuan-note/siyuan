// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestAuthRevocationsPersistUntilCookieExpiry(t *testing.T) {
	path := filepath.Join(t.TempDir(), "revoked.json")
	now := time.Now().Truncate(time.Second)
	store := &authRevocations{}
	if added, err := store.revoke(path, "original", now); err != nil || !added {
		t.Fatalf("record revocation: %t, %v", added, err)
	}
	restarted := &authRevocations{}
	if restarted.allows(path, "original", now) || !restarted.allows(path, "different", now) {
		t.Fatal("persistent revocation did not distinguish sessions")
	}
	if added, err := restarted.revoke(path, "original", now); err != nil || added {
		t.Fatalf("revocation was not idempotent: %t, %v", added, err)
	}
	if restarted.allows(path, "original", now.Add(30*24*time.Hour)) {
		t.Fatal("revocation expired before the cookie")
	}
	if !restarted.allows(path, "original", now.Add(authRevocationLifetime+time.Second)) {
		t.Fatal("expired revocation remained active")
	}
}

func TestAuthRevocationsRejectUnreadableState(t *testing.T) {
	path := filepath.Join(t.TempDir(), "revoked.json")
	if err := os.WriteFile(path, []byte("invalid"), 0600); err != nil {
		t.Fatal(err)
	}
	store := &authRevocations{}
	now := time.Now()
	if store.allows(path, "session", now) {
		t.Fatal("unreadable revocation state allowed authentication")
	}
	if added, err := store.revoke(path, "session", now); err == nil || added {
		t.Fatalf("unreadable revocation state was replaced: %t, %v", added, err)
	}
}
