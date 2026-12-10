// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package util

import (
	"encoding/hex"
	"testing"
)

func TestAESDecryptCompatibility(t *testing.T) {
	for _, plain := range []string{"", "settings", "a block of configuration data"} {
		got := AESDecrypt(AESEncrypt(plain))
		if got == nil || string(got) != hex.EncodeToString([]byte(plain)) {
			t.Fatalf("round trip failed for %q", plain)
		}
	}
	for _, input := range []string{"", "01", "invalid"} {
		if AESDecrypt(input) != nil {
			t.Fatal("accepted invalid ciphertext")
		}
	}
	for _, padding := range [][]byte{nil, {0}, {1, 2}, {17}} {
		if pkcs5Trimming(padding) != nil {
			t.Fatal("accepted invalid padding")
		}
	}
}
