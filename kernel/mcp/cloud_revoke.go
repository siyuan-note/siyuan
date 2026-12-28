// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package mcp

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"slices"
	"strings"
	"time"
)

// 本机先拒绝新调用。即使服务已关闭，仍用原账号的登录会话补发撤销，不保存登录凭证。
type cloudRevocation struct {
	Owner, Target string
	Grants        []string
	Until         int64
}

func cloudDigest(fields ...string) string {
	sum := sha256.Sum256([]byte(strings.Join(fields, "\x00")))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}

func (a cloudAccount) owner() string { return cloudDigest(a.origin, a.uid) }
func (a cloudAccount) target(workspace string) string {
	return cloudDigest(a.origin, a.uid, a.device, workspace)
}

func (c *cloudManager) enqueue(next *cloudState, ids ...string) {
	if len(ids) == 0 || c.state.Blocked || !c.sameInstance() || !c.overlap.IsZero() {
		return
	}
	owner, target := c.state.Owner, c.state.Target
	if owner == "" || target == "" {
		a := c.account()
		if c.state.Binding != a.binding {
			return
		}
		owner, target = a.owner(), a.target(c.state.Workspace)
	}
	job := cloudRevocation{Owner: owner, Target: target, Grants: ids, Until: time.Now().Add(91 * 24 * time.Hour).Unix()}
	next.Revocations = append(slices.Clone(next.Revocations), job)
}
func (c *cloudManager) wakeRevoker() {
	select {
	case c.revokeWake <- struct{}{}:
	default:
	}
}

var revokeClient = &http.Client{
	Timeout:       20 * time.Second,
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
}

func deliverRevocation(ctx context.Context, a cloudAccount, job cloudRevocation, client *http.Client) bool {
	if a.uid == "" || a.token == "" || a.owner() != job.Owner {
		return false
	}
	payload, err := json.Marshal(struct {
		Target string
		Grants []string
	}{job.Target, job.Grants})
	if err != nil {
		return false
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, a.origin+"/oauth/cloud-mcp/device/revoke", bytes.NewReader(payload))
	if err != nil {
		return false
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+a.token)
	resp, err := client.Do(req)
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	return resp.StatusCode == http.StatusNoContent
}

// 只有云端确认或超过令牌最长有效期才移除任务。网络请求期间不持有状态锁。
func (c *cloudManager) revokeNext(ctx context.Context, client *http.Client) (pending, progress bool) {
	c.mu.Lock()
	a := c.account()
	var job cloudRevocation
	now := time.Now().Unix()
	for _, v := range c.state.Revocations {
		pending = true
		if v.Until <= now || v.Owner == a.owner() {
			job = v
			break
		}
	}
	c.mu.Unlock()
	if !pending || job.Target == "" || job.Until > now && !deliverRevocation(ctx, a, job, client) {
		return pending, false
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	next := c.state
	next.Revocations = slices.DeleteFunc(slices.Clone(next.Revocations), func(v cloudRevocation) bool {
		return v.Owner == job.Owner && v.Target == job.Target && slices.Equal(v.Grants, job.Grants)
	})
	return true, c.save(next) == nil
}

func (c *cloudManager) runRevocations() {
	for {
		pending, progress := c.revokeNext(context.Background(), revokeClient)
		if progress {
			continue
		}
		if !pending {
			<-c.revokeWake
			continue
		}
		select {
		case <-time.After(30 * time.Second):
		case <-c.revokeWake:
		}
	}
}
