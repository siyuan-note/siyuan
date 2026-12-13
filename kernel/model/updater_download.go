// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"sync"
	"sync/atomic"
	"time"

	"github.com/88250/go-humanize"
	"github.com/imroc/req/v3"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/util"
	"golang.org/x/sync/errgroup"
)

const (
	installPkgConnections = 4
	installPkgMinSize     = 8 << 20
	installPkgChunkSize   = 16 << 20
)

// transfer 保留原连接从头顺序读取，其他连接从末尾向前领取分片，较快的连接可以多下载几片。
// 只有原连接需要支持完整下载，代理忽略 Range 或分片出错时可直接从当前位置继续读取。
func (p *installPkgProbe) transfer(file *os.File, body io.Reader, offset int64) error {
	var progress installPkgProgress
	progress.written.Store(offset)
	stop := progress.report(p.url, p.contentLength)
	defer stop()

	dst := io.MultiWriter(file, &progress)
	remaining := p.contentLength - offset
	if !p.acceptRanges || remaining < installPkgMinSize {
		_, err := io.Copy(dst, body)
		return err
	}

	size := min(int64(installPkgChunkSize), remaining/installPkgConnections)
	var mu sync.Mutex
	front, back := offset+size, p.contentLength
	ctx, cancel := context.WithCancel(p.ctx)
	defer cancel()
	group, ctx := errgroup.WithContext(ctx)
	for i := 1; i < installPkgConnections; i++ {
		group.Go(func() error {
			client := newInstallPkgClient()
			for ctx.Err() == nil {
				mu.Lock()
				if back-front < size {
					mu.Unlock()
					break
				}
				end := back
				back -= size
				mu.Unlock()

				start := end - size
				writer := io.MultiWriter(io.NewOffsetWriter(file, start), &progress)
				if err := p.downloadRange(ctx, client, writer, start, end); err != nil {
					return err
				}
			}
			return ctx.Err()
		})
	}

	for n := size; n > 0; {
		if _, err := io.CopyN(dst, body, n); err != nil {
			cancel()
			_ = group.Wait()
			return err
		}
		if ctx.Err() != nil {
			break
		}
		mu.Lock()
		n = min(size, back-front)
		front += n
		mu.Unlock()
	}
	if err := group.Wait(); err != nil {
		if p.ctx.Err() != nil {
			return p.ctx.Err()
		}
		logging.LogWarnf("download install package range failed, continuing on original connection: %s", err)
		// 所有分片写入均已结束，原连接和文件的顺序写入位置仍然一致，覆盖尾部并重置进度。
		progress.written.Store(front)
		_, err = io.Copy(dst, body)
		return err
	}
	return nil
}

// downloadRange 仅接受指定区间的原始字节，限制写入长度，避免异常响应覆盖相邻分片。
func (p *installPkgProbe) downloadRange(ctx context.Context, client *req.Client, dst io.Writer, start, end int64) error {
	span := fmt.Sprintf("%d-%d", start, end-1)
	response, err := client.R().SetContext(ctx).SetHeader("Accept-Encoding", "identity").
		SetHeader("Range", "bytes="+span).DisableAutoReadResponse().Get(p.url)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	want := fmt.Sprintf("bytes %s/%d", span, p.contentLength)
	if response.StatusCode != http.StatusPartialContent || response.Header.Get("Content-Range") != want ||
		response.Header.Get("Content-Encoding") != "" || response.ContentLength >= 0 && response.ContentLength != end-start {
		return fmt.Errorf("unexpected install package response for %s: status %d, range %q", want, response.StatusCode, response.Header.Get("Content-Range"))
	}
	n, err := io.Copy(dst, io.LimitReader(response.Body, end-start))
	if err != nil {
		return err
	}
	if n != end-start {
		return io.ErrUnexpectedEOF
	}
	if _, err = io.CopyN(io.Discard, response.Body, 1); err == nil {
		return fmt.Errorf("install package range %s exceeds requested length", span)
	} else if err != io.EOF {
		return err
	}
	return nil
}

type installPkgProgress struct {
	written  atomic.Int64
	interval atomic.Int64 // 单独累计本次采样的字节数，回退时重置进度不影响速度
}

func (p *installPkgProgress) Write(data []byte) (int, error) {
	p.written.Add(int64(len(data)))
	p.interval.Add(int64(len(data)))
	return len(data), nil
}

// report 只统计胜出源在采样间隔内写入的字节，网络停顿时也更新速度。返回前等待最后一次推送结束。
func (p *installPkgProgress) report(pkgURL string, total int64) func() {
	source := installPkgSourceName(pkgURL)
	last := time.Now()
	stop, done := make(chan struct{}), make(chan struct{})
	go func() {
		defer close(done)
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-stop:
				return
			case <-ticker.C:
				now := time.Now()
				speed := float64(p.interval.Swap(0)) / now.Sub(last).Seconds()
				status := installPkgStatus(p.written.Load(), total, uint64(speed), source)
				util.PushStatusBar(fmt.Sprintf(Conf.Language(133), status))
				last = now
			}
		}
	}()
	return func() {
		close(stop)
		<-done
	}
}

func installPkgSourceName(pkgURL string) string {
	parsed, err := url.Parse(pkgURL)
	if err == nil {
		switch parsed.Hostname() {
		case "release.b3log.org":
			return "b3log"
		case "release.liuyun.io":
			return "liuyun"
		case "github.com":
			return "github"
		}
	}
	return ""
}

func installPkgStatus(current, total int64, speed uint64, source string) string {
	status := humanize.BytesCustomCeil(speed, 2) + "/s"
	if total > 0 {
		status = fmt.Sprintf("%.2f%% %s", float64(current)/float64(total)*100, status)
	}
	if source != "" {
		status += " " + source
	}
	return status
}
