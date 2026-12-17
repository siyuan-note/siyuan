// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"crypto/sha256"
	"fmt"
	"testing"

	"github.com/siyuan-note/dejavu/cloud"
	"github.com/siyuan-note/dejavu/entity"
)

type syncIndexCheckCloud struct {
	cloud.Cloud
	checks int
}

func (c *syncIndexCheckCloud) DownloadObjectIfChanged(key, previous string) ([]byte, string, bool, error) {
	data, err := c.DownloadObject(key)
	if err != nil {
		return nil, "", false, err
	}
	c.checks++
	tag := fmt.Sprintf("\"%x\"", sha256.Sum256(data))
	if previous == tag {
		return nil, tag, true, nil
	}
	return data, tag, false, nil
}

func TestSyncIndexCheckOnlyOverlapsLargeTwoWayScans(t *testing.T) {
	prepareSyncDirectoryTest(t)
	backend := &syncIndexCheckCloud{Cloud: cloud.NewLocal(&cloud.BaseCloud{Conf: &cloud.Conf{Dir: "main", Local: &cloud.ConfLocal{Endpoint: t.TempDir()}}})}
	client := newSyncPerceptionTestClient(t, t.TempDir(), "client", backend, 0)
	if err := client.repo.ConfigureSyncSource("test-remote"); err != nil {
		t.Fatal(err)
	}
	client.write("doc.txt", "base", 0)
	client.index()
	for i := 0; i < 2; i++ {
		if _, _, _, err := syncRepoWithPublication(client.repo, client.context); err != nil {
			t.Fatal(err)
		}
	}
	backend.checks = 0
	large := &entity.Index{Files: make([]string, minSyncIndexCheckFiles)}
	small := &entity.Index{Files: large.Files[:minSyncIndexCheckFiles-1]}
	startSyncIndexCheck(client.repo, nil, large)()
	startSyncIndexCheck(client.repo, client.context, nil)()
	startSyncIndexCheck(client.repo, client.context, small)()
	if backend.checks != 0 {
		t.Fatalf("unexpected speculative reads: %d", backend.checks)
	}
	wait := startSyncIndexCheck(client.repo, client.context, large)
	client.index()
	wait()
	if backend.checks != 1 {
		t.Fatal("missing concurrent check")
	}
	_, traffic, published, err := syncRepoWithPublication(client.repo, client.context)
	if err != nil || published || traffic.DownloadBytes != 0 || backend.checks != 1 {
		t.Fatalf("checks %d, traffic %+v, published %t, err %v", backend.checks, traffic, published, err)
	}
}
