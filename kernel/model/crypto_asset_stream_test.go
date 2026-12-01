// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"bytes"
	"io"
	"testing"
)

func TestEncryptedAssetStreamRequiresExactSize(t *testing.T) {
	for _, size := range []int64{2, 4} {
		err := encryptAssetToWriter(io.Discard, bytes.NewReader([]byte("abc")), size, "box", "asset.bin", "sample.bin", make([]byte, 32))
		if err == nil {
			t.Fatalf("accepted changed asset size %d", size)
		}
	}
}
