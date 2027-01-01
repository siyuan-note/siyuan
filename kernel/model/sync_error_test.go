// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"

	"github.com/88250/lute/html"
	"github.com/siyuan-note/dejavu"
	"github.com/siyuan-note/dejavu/cloud"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
	"github.com/studio-b12/gowebdav"
)

func TestCloudLockErrorDetail(t *testing.T) {
	for _, tc := range []struct {
		name string
		err  error
		want string
	}{
		{"dns", &url.Error{Op: "Post", URL: "https://user:password@up.qbox.me/private?token=secret", Err: &net.DNSError{Err: "no such host", Name: "up.qbox.me"}}, "408 [up.qbox.me]"},
		{"timeout", &url.Error{URL: "https://user:password@example.com/private?token=secret", Err: context.DeadlineExceeded}, "24 [example.com]"},
		{"deadline", context.DeadlineExceeded, "24"},
		{"connection", &url.Error{URL: "https://example.com/private", Err: &net.OpError{Op: "read", Net: "tcp", Err: errors.New("connection aborted")}}, "409 [example.com]"},
		{"eof", io.EOF, "409"},
		{"unexpected eof", io.ErrUnexpectedEOF, "409"},
		{"permission", &os.PathError{Op: "open", Path: "private/path", Err: os.ErrPermission}, "33"},
		{"unknown", errors.New("<script>secret</script> token=secret"), ""},
		{"invalid dns host", &net.DNSError{Err: "no such host", Name: "<img src=x onerror=alert(1)>"}, "408"},
		{"dns query", &net.DNSError{Err: "no such host", Name: "example.com?token=secret"}, "408"},
		{"ipv6", &url.Error{URL: "https://[::1]:443/?token=secret", Err: io.EOF}, "409 [::1]"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := fmt.Errorf("%w: %w", dejavu.ErrLockCloudFailed, tc.err)
			got := cloudLockErrorDetail(err, func(number int) string { return fmt.Sprint(number) })
			if got != tc.want {
				t.Fatalf("got %q, want %q", got, tc.want)
			}
		})
	}
}

func TestS3SyncHTTPError(t *testing.T) {
	previousConf, previousLangs := Conf, util.Langs
	t.Cleanup(func() { Conf, util.Langs = previousConf, previousLangs })
	Conf = &AppConf{Lang: "en", Sync: NewConfSection(&conf.Sync{Provider: conf.ProviderS3})}
	util.Langs = map[string]map[int]string{"en": {
		28: "network error", 80: "Sync failed: %s", 188: "lock failed", 219: "unavailable", 511: "rate limited",
	}}
	t.Setenv("AWS_MAX_ATTEMPTS", "1")
	for _, tc := range []struct {
		name   string
		status int
		body   string
		want   string
	}{
		{"HTML rate limit", 429, "<html><body><hr></body></html>", "rate limited (HTTP 429)"},
		{"service unavailable", 503, "<Error><Code>ServiceUnavailable</Code><Message>private</Message></Error>", "unavailable (HTTP 503)"},
		{"slow down", 503, "<Error><Code>SlowDown</Code><Message>private</Message></Error>", "rate limited (HTTP 503)"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.WriteHeader(tc.status)
				_, _ = io.WriteString(w, tc.body)
			}))
			defer server.Close()
			client := newS3ProbeClient(probeConfig(server.URL))
			_, err := client.UploadBytes("test", []byte("data"), true)
			if err == nil {
				t.Fatal("expected S3 upload error")
			}
			err = fmt.Errorf("upload failed: %w", err)
			if got := formatSyncRepoErrorMsg(err); got != "Sync failed: "+tc.want+" (Provider: S3)" {
				t.Errorf("unexpected sync error: %q", got)
			}
			locked := fmt.Errorf("%w: %w", dejavu.ErrLockCloudFailed, err)
			if got := formatRepoErrorMsg(locked); got != "lock failed: "+tc.want+" (Provider: S3)" {
				t.Errorf("unexpected lock error: %q", got)
			}
		})
	}
	if got := formatRepoErrorMsg(errors.New("connection closed")); got != "network error (Provider: S3)" {
		t.Errorf("unexpected network error: %q", got)
	}
}

func TestWebDAVErrorDetail(t *testing.T) {
	previousConf, previousLangs := Conf, util.Langs
	t.Cleanup(func() { Conf, util.Langs = previousConf, previousLangs })
	Conf = &AppConf{Lang: "en", Sync: NewConfSection(&conf.Sync{Provider: conf.ProviderWebDAV})}
	util.Langs = map[string]map[int]string{"en": {188: "lock failed"}}
	for _, number := range []int{219, 249, 250, 425, 426, 427, 428, 429, 430} {
		util.Langs["en"][number] = fmt.Sprint(number)
	}
	for _, tc := range []struct{ status, number int }{{400, 425}, {401, 426}, {403, 427}, {405, 428}, {409, 429}, {429, 250}, {500, 219}, {404, 249}} {
		err := &os.PathError{Op: "Mkdir", Path: "https://user:password@host/private?token=secret", Err: gowebdav.StatusError{Status: tc.status}}
		want := fmt.Sprintf("%d (HTTP %d)", tc.number, tc.status)
		if got := webDAVErrorDetail(fmt.Errorf("private body: %w", err), Conf.Language); got != want {
			t.Fatalf("got %q want %q", got, want)
		}
		for _, locked := range []bool{false, true} {
			var input error = err
			expected := want
			if locked {
				input = fmt.Errorf("%w: %w", dejavu.ErrLockCloudFailed, err)
				expected = "lock failed: " + expected
			}
			if got := formatRepoErrorMsg(input); got != expected+" (Provider: WebDAV)" {
				t.Fatalf("wrong formatted diagnostic: %q", got)
			}
		}
	}
	if got := webDAVErrorDetail(cloud.ErrWebDAVInvalidResponse, Conf.Language); got != "430" {
		t.Fatal(got)
	}
	if got := webDAVErrorDetail(&os.PathError{Op: "Mkdir", Path: "private", Err: os.ErrExist}, Conf.Language); got != "429" {
		t.Fatal(got)
	}
}

func TestSafeWebDAVEndpoint(t *testing.T) {
	for _, tc := range []struct{ source, want string }{
		{"https://user:password@example.com:443/private?token=secret#fragment", "https://example.com:443"},
		{"http://user:password@[::1]:8080/private?token=secret", "http://[::1]:8080"},
		{"https://example.com\nprivate", ""}, {"ftp://host/path", ""}, {"https://bad_host/private", ""},
	} {
		if got := safeWebDAVEndpoint(tc.source); got != tc.want {
			t.Fatalf("got %q want %q", got, tc.want)
		}
	}
}

func TestFormatRepoCloudLockError(t *testing.T) {
	previousConf, previousLangs := Conf, util.Langs
	t.Cleanup(func() { Conf, util.Langs = previousConf, previousLangs })
	Conf = &AppConf{Lang: "en", Sync: NewConfSection(&conf.Sync{Provider: conf.ProviderSiYuan})}
	util.Langs = map[string]map[int]string{"en": {
		24: "timeout", 31: "auth", 188: "lock failed", 189: "another device", 249: "forbidden", 408: "DNS failed", 478: "cloud changed",
		212: "update SiYuan", 482: "publish pending",
	}}
	dns := fmt.Errorf("%w: %w", dejavu.ErrLockCloudFailed, &url.Error{
		URL: "https://user:password@up.qbox.me/private?token=secret",
		Err: &net.DNSError{Err: "no such host", Name: "up.qbox.me"},
	})
	for _, tc := range []struct {
		err  error
		want string
	}{
		{dns, "lock failed: DNS failed [up.qbox.me]"},
		{dejavu.ErrLockCloudFailed, "lock failed"},
		{fmt.Errorf("%w: secret", dejavu.ErrLockCloudFailed), "lock failed"},
		{dejavu.ErrCloudLocked, "another device"},
		{fmt.Errorf("wrapped: %w", dejavu.ErrCloudSyncChanged), "cloud changed"},
		{fmt.Errorf("wrapped: %w", dejavu.ErrSiYuanSyncPublishPending), "publish pending"},
		{cloud.ErrCloudAuthFailed, "auth"},
		{fmt.Errorf("wrapped: %w", cloud.ErrDeprecatedVersion), "update SiYuan"},
		{cloud.ErrCloudForbidden, "forbidden"},
	} {
		got := formatRepoErrorMsg(tc.err)
		want := tc.want + " (Provider: " + conf.ProviderToStr(conf.ProviderSiYuan) + ")"
		if got != want {
			t.Fatalf("got %q, want %q", got, want)
		}
		for _, secret := range []string{"password", "token", "secret", "/private"} {
			if strings.Contains(got, secret) {
				t.Fatalf("sensitive detail in message: %q", got)
			}
		}
	}
}

func TestFormatSyncVerificationError(t *testing.T) {
	previousConf, previousLangs := Conf, util.Langs
	t.Cleanup(func() { Conf, util.Langs = previousConf, previousLangs })
	util.Langs = map[string]map[int]string{"en": {
		80: "Sync failed: %s", 129: "missing data", 213: "log in again", 510: "verification failed",
	}}
	missing := fmt.Errorf("%w: missing cloud file private-id: %w", cloud.ErrCloudCheckFailed, cloud.ErrCloudObjectNotFound)
	for _, tc := range []struct {
		provider int
		want     string
	}{
		{conf.ProviderSiYuan, "log in again"},
		{conf.ProviderS3, "verification failed"},
		{conf.ProviderWebDAV, "verification failed"},
		{conf.ProviderLocal, "verification failed"},
	} {
		Conf = &AppConf{Lang: "en", Sync: NewConfSection(&conf.Sync{Provider: tc.provider})}
		suffix := " (Provider: " + conf.ProviderToStr(tc.provider) + ")"
		if got, want := formatSyncRepoErrorMsg(missing), "Sync failed: missing data"+suffix; got != want {
			t.Errorf("got %q, want %q", got, want)
		}
		sizeErr := fmt.Errorf("%w private-id (index size 46, file total 4)", dejavu.ErrSyncIndexSizeMismatch)
		if got, want := formatSyncRepoErrorMsg(sizeErr), "Sync failed: verification failed"+suffix; got != want {
			t.Errorf("got %q, want %q", got, want)
		}
		err := fmt.Errorf("private details: %w", cloud.ErrCloudCheckFailed)
		if got, want := formatSyncRepoErrorMsg(err), "Sync failed: "+tc.want+suffix; got != want {
			t.Errorf("got %q, want %q", got, want)
		}
	}
}

func TestFormatRepoPermissionError(t *testing.T) {
	previousConf, previousLangs := Conf, util.Langs
	t.Cleanup(func() { Conf, util.Langs = previousConf, previousLangs })
	Conf = &AppConf{Lang: "en", Sync: NewConfSection(&conf.Sync{Provider: conf.ProviderS3})}
	util.Langs = map[string]map[int]string{"en": {33: "check workspace permissions"}}
	for _, message := range []string{"Access is denied.", "access is denied", "ACCESS IS DENIED", "permission denied"} {
		t.Run(message, func(t *testing.T) {
			err := &os.LinkError{Op: "rename", Old: "private.jpg.tmp", New: "private.jpg", Err: errors.New(message)}
			want := "check workspace permissions (Provider: " + conf.ProviderToStr(conf.ProviderS3) + ")"
			if got := formatRepoErrorMsg(err); got != want {
				t.Fatalf("got %q, want %q", got, want)
			}
		})
	}
}

func TestFormatRepoDocumentSpecError(t *testing.T) {
	previousConf, previousLangs := Conf, util.Langs
	t.Cleanup(func() { Conf, util.Langs = previousConf, previousLangs })
	Conf = &AppConf{Lang: "en", Sync: NewConfSection(&conf.Sync{Provider: conf.ProviderS3})}
	util.Langs = map[string]map[int]string{"en": {275: "Please upgrade to the latest version and try again"}}
	for _, test := range []struct {
		name string
		err  error
		want string
	}{
		{"direct", treenode.ErrSpecTooNew, treenode.ErrSpecTooNew.Error()},
		{"document path", fmt.Errorf("document [notebook/parent/document.sy]: %w", treenode.ErrSpecTooNew),
			"document [notebook/parent/document.sy]: " + treenode.ErrSpecTooNew.Error()},
		{"escaped context", fmt.Errorf("document [<document>.sy]: %w", treenode.ErrSpecTooNew),
			"document [&lt;document&gt;.sy]: " + treenode.ErrSpecTooNew.Error()},
	} {
		t.Run(test.name, func(t *testing.T) {
			want := util.Langs["en"][275] + ": " + test.want
			if got := formatRepoErrorMsg(test.err); got != want {
				t.Fatalf("got %q, want %q", got, want)
			}
		})
	}
}

func TestFormatRepoUnclassifiedErrorEscaping(t *testing.T) {
	previousConf, previousLangs := Conf, util.Langs
	t.Cleanup(func() { Conf, util.Langs = previousConf, previousLangs })
	Conf = &AppConf{Lang: "en", Sync: NewConfSection(&conf.Sync{Provider: conf.ProviderWebDAV})}
	util.Langs = map[string]map[int]string{"en": {85: "The file is being used by other programs %s"}}

	for _, phrase := range []string{"is being used by another", "device or resource busy"} {
		t.Run(phrase, func(t *testing.T) {
			message := `Get "http://dav.example/siyuan/repo/indexes-v2.json": net/http: HTTP/1.x transport connection broken: ` +
				`malformed MIME header line: "Bad Header ` + phrase + ` <img src=x onerror="alert(1)">: x"`
			err := &os.PathError{Op: "Read", Path: "siyuan/repo/indexes-v2.json", Err: errors.New(message)}
			want := fmt.Sprintf(util.Langs["en"][85], html.EscapeString(err.Error())) +
				" (Provider: " + conf.ProviderToStr(conf.ProviderWebDAV) + ")"
			got := formatRepoErrorMsg(err)
			if got != want {
				t.Fatalf("got %q, want %q", got, want)
			}
			if strings.Contains(got, "<img") || !strings.Contains(got, "&lt;img") {
				t.Fatalf("untrusted markup reached the message: %q", got)
			}
		})
	}
}
