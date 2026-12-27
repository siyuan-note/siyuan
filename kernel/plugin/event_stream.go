// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"strconv"
	"time"

	"github.com/siyuan-note/siyuan/kernel/model"
)

const (
	// eventStreamMaxEventSize 是单个事件的字节数上限，与 siyuan.client.socket 单条消息的上限相同。
	eventStreamMaxEventSize = 16 << 20

	eventStreamDefaultRetry = 500 * time.Millisecond // 服务端没有指定 retry 时的重连间隔
	eventStreamMinRetry     = 100 * time.Millisecond // 服务端指定更短的间隔时使用，避免反复立即重连
	eventStreamMaxRetry     = 24 * time.Hour
	eventStreamMaxBackoff   = time.Minute // 连续失败时重连间隔加倍的上限

	// eventStreamGiveUpAfter 是连续重连失败多久之后放弃。
	eventStreamGiveUpAfter = 15 * time.Minute
)

// eventStreamMessage 是事件流中的一个事件。
type eventStreamMessage struct {
	event string // 事件名称，未指定时为空
	data  string
	id    string // 到此事件为止最后收到的 id
}

// eventStream 读取一个事件流并在连接失败或中断后重新连接，规则遵循 EventSource 标准，但有三处不同：服务端正常结束后不重连，否则只读取
// 一次有限事件流的插件会反复发出相同的请求；HTTP 错误状态会继续重试，因为目标可能是尚未启动完成的插件服务；没有 data 的命名事件也会交付。
// 回调都在 run 的 goroutine 中依次执行。
type eventStream struct {
	url   string
	token string

	onOpen    func()
	onMessage func(message eventStreamMessage)
	// onEnd 在每次连接结束或失败后执行，服务端正常结束时 err 为 nil。opened 表示此次连接成功建立过，retrying 表示稍后会重新连接。
	onEnd func(err error, opened, retrying bool)

	retry        time.Duration
	giveUpAfter  time.Duration
	maxEventSize int
	lastEventID  string
}

func newEventStream(url, token string) *eventStream {
	return &eventStream{url: url, token: token, retry: eventStreamDefaultRetry, giveUpAfter: eventStreamGiveUpAfter,
		maxEventSize: eventStreamMaxEventSize}
}

// run 持续读取事件流，直到 ctx 取消或不再重连。ctx 取消后不再执行任何回调。
func (s *eventStream) run(ctx context.Context) {
	failures := 0
	var failingSince time.Time
	for {
		opened, final, err := s.connect(ctx)
		if ctx.Err() != nil {
			return
		}

		if opened {
			failures = 0
		} else {
			if failures == 0 {
				failingSince = time.Now()
			}
			failures++
			if !final && time.Since(failingSince) >= s.giveUpAfter {
				final = true
				err = fmt.Errorf("gave up reconnecting after %s: %w", s.giveUpAfter, err)
			}
		}
		s.onEnd(err, opened, !final)
		if final {
			return
		}

		timer := time.NewTimer(s.reconnectDelay(failures))
		select {
		case <-ctx.Done():
			timer.Stop()
			return
		case <-timer.C:
		}
	}
}

// reconnectDelay 返回下次连接前的等待时间：连续失败时从 retry 开始逐次加倍。
func (s *eventStream) reconnectDelay(failures int) time.Duration {
	delay := s.retry
	for ; failures > 1 && delay < eventStreamMaxBackoff; failures-- {
		delay = min(delay*2, eventStreamMaxBackoff)
	}
	return delay
}

// connect 建立一次连接并读取到结束，返回的 err 说明失败或中断的原因，服务端正常结束时为 nil。final 表示不应重新连接。
func (s *eventStream) connect(ctx context.Context) (opened, final bool, err error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, s.url, nil)
	if err != nil {
		return false, true, err
	}
	request.Header.Set("Accept", "text/event-stream")
	request.Header.Set("Cache-Control", "no-cache")
	request.Header.Set(model.XAuthTokenKey, s.token)
	if s.lastEventID != "" {
		request.Header.Set("Last-Event-ID", s.lastEventID)
	}

	response, err := eventStreamHTTPClient.Do(request)
	if err != nil {
		return false, false, err
	}
	defer response.Body.Close()

	if response.StatusCode != http.StatusOK {
		// 服务端以 204 要求客户端停止重连。
		final = response.StatusCode == http.StatusNoContent
		return false, final, fmt.Errorf("event stream request failed with HTTP status %d %s",
			response.StatusCode, http.StatusText(response.StatusCode))
	}
	contentType := response.Header.Get("Content-Type")
	if mediaType, _, _ := mime.ParseMediaType(contentType); mediaType != "text/event-stream" {
		return false, true, fmt.Errorf("event stream response has content type %q instead of text/event-stream", contentType)
	}

	s.onOpen()
	err = s.read(response.Body)
	return true, err == nil || errors.Is(err, errEventTooLarge), err
}

// eventStreamHTTPClient 不设整体时限，事件流可以一直保持连接。
var eventStreamHTTPClient = &http.Client{Transport: sameOriginCredentials{next: http.DefaultTransport}}

var errEventTooLarge = errors.New("event is too large")

// read 解析 r 中的事件并依次交付，流正常结束时返回 nil。末尾缺少空行的事件只在流正常结束时交付：连接中断时它可能不完整，
// 重连后服务端会根据 Last-Event-ID 重新发送。
func (s *eventStream) read(r io.Reader) error {
	lines := &eventStreamLines{reader: bufio.NewReaderSize(r, 32*1024)}
	message := eventStreamMessage{id: s.lastEventID}
	var data []byte // 每行 data 的内容各以换行符结尾，nil 表示没有 data
	for first := true; ; first = false {
		line, err := lines.next(s.maxEventSize - len(data))
		if errors.Is(err, errEventTooLarge) {
			return fmt.Errorf("%w: the limit is %d bytes", err, s.maxEventSize)
		}
		if err != nil && err != io.EOF {
			return err
		}
		if first {
			line = bytes.TrimPrefix(line, []byte("\xEF\xBB\xBF"))
		}

		data = s.parseField(line, &message, data)
		if len(line) > 0 && err == nil {
			continue
		}

		// 注释以及只有 id 或 retry 的事件不交付。
		s.lastEventID = message.id
		if data != nil || message.event != "" {
			message.data = string(bytes.TrimSuffix(data, []byte("\n")))
			s.onMessage(message)
		}
		if err == io.EOF {
			return nil
		}
		message, data = eventStreamMessage{id: message.id}, nil
	}
}

// parseField 处理事件中的一行，返回追加了此行内容的 data。
func (s *eventStream) parseField(line []byte, message *eventStreamMessage, data []byte) []byte {
	name, value, _ := bytes.Cut(line, []byte(":"))
	value = bytes.TrimPrefix(value, []byte(" "))
	switch string(name) {
	case "data":
		data = append(append(data, value...), '\n')
	case "event":
		message.event = string(value)
	case "id":
		if !bytes.ContainsRune(value, 0) {
			message.id = string(value)
		}
	case "retry":
		milliseconds, err := strconv.ParseUint(string(value), 10, 63)
		if err == nil || errors.Is(err, strconv.ErrRange) {
			milliseconds = min(milliseconds, uint64(eventStreamMaxRetry/time.Millisecond))
			s.retry = max(time.Duration(milliseconds)*time.Millisecond, eventStreamMinRetry)
		}
	}
	return data
}

// eventStreamLines 逐行读取事件流，行以 LF、CRLF 或 CR 结尾。
type eventStreamLines struct {
	reader *bufio.Reader
	line   []byte
	skipLF bool // 上一行以 CR 结尾，紧随其后的 LF 属于同一个换行。不等待它到达，否则事件会延迟到下一次数据到达才交付
}

// next 返回不含换行符的下一行，仅在再次调用前有效；超过 limit 字节时返回 errEventTooLarge。流结束时与 io.EOF 一同返回剩余的内容。
func (l *eventStreamLines) next(limit int) ([]byte, error) {
	l.line = l.line[:0]
	if cap(l.line) > 64*1024 {
		l.line = nil // 不为偶尔出现的大事件一直保留缓冲区
	}
	for {
		if _, err := l.reader.Peek(1); err != nil {
			return l.line, err
		}
		chunk, _ := l.reader.Peek(l.reader.Buffered())
		if l.skipLF {
			l.skipLF = false
			if chunk[0] == '\n' {
				l.reader.Discard(1)
				continue
			}
		}

		end := bytes.IndexAny(chunk, "\r\n")
		read := end + 1
		if end < 0 {
			end, read = len(chunk), len(chunk)
		}
		if len(l.line)+end > limit {
			return nil, errEventTooLarge
		}
		l.line = append(l.line, chunk[:end]...)
		l.skipLF = end < read && chunk[end] == '\r'
		l.reader.Discard(read)
		if end < read {
			return l.line, nil
		}
	}
}
