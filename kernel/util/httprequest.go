// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package util

import (
	"bufio"
	"context"
	"crypto/tls"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"github.com/siyuan-note/httpclient"
	golangProxy "golang.org/x/net/proxy"
)

const (
	maxHTTPRequestBytes     = 5 * 1024 * 1024  // text/html、text/plain、application/json 等文本类响应上限
	maxHTTPRequestFileBytes = 10 * 1024 * 1024 // 二进制响应落盘上限
	maxHTTPRequestChars     = 50000
)

// CheckHostSSRF 校验主机名解析出的 IP 不落在内网/回环等不可达地址段，
// 防止智能体被诱导发起 SSRF 攻击。web_fetch 与 http_request 共用此校验。
// https://github.com/siyuan-note/siyuan/security/advisories/GHSA-rg26-cg95-gq6p
func CheckHostSSRF(host string) error {
	return checkHostSSRFContext(context.Background(), host)
}

func checkHostSSRFContext(ctx context.Context, host string) error {
	ips, err := net.DefaultResolver.LookupIP(ctx, "ip", host)
	if err != nil {
		return errors.New("failed to resolve host: " + err.Error())
	}
	// 与 SSRFSafeDialer 共用 isPrivateIP，覆盖 NAT64、6to4、Teredo 等 IPv6 过渡地址。
	if slices.ContainsFunc(ips, isPrivateIP) {
		return errors.New("access to private/internal IP is prohibited")
	}
	return nil
}

// ssrfSafeClient 是智能体出站请求专用的 HTTP 客户端：直连时将目标固定到已校验的公网 IP，
// 使用代理时则先与用户配置的代理建立隧道，再通过隧道连接固定后的目标 IP，同时保留原始 Host 和 TLS SNI。
// 两种方式都不会在校验后再次按目标域名解析，避免 DNS 重绑定 TOCTOU 绕过。
// https://github.com/siyuan-note/siyuan/security/advisories/GHSA-x8gv-g2g3-65fj
var ssrfSafeClient = newSSRFSafeClient()

func newSSRFSafeClient() *http.Client {
	return newSSRFSafeClientWithResolver(net.DefaultResolver.LookupIPAddr)
}

type lookupIPAddrFunc func(context.Context, string) ([]net.IPAddr, error)

type ssrfSafeTransport struct {
	directTransport  *http.Transport
	lookupIPAddr     lookupIPAddrFunc
	checkProxyTarget func(ip net.IP, network, address string) error
}

func newSSRFSafeClientWithResolver(lookupIPAddr lookupIPAddrFunc) *http.Client {
	transport := newSSRFSafeTransport(ssrfSafeDialContext(30*time.Second), lookupIPAddr, func(ip net.IP, _, _ string) error {
		if isPrivateIP(ip) {
			return errors.New("access to private/internal IP is prohibited")
		}
		return nil
	})
	return &http.Client{Timeout: 30 * time.Second, Transport: transport}
}

// NewOutboundTransport 在直连和代理隧道中对实际目标执行内核安全模式的地址策略。
func NewOutboundTransport(timeout time.Duration) http.RoundTripper {
	return newSSRFSafeTransport(SSRFSafeDialer(timeout).DialContext, net.DefaultResolver.LookupIPAddr, checkOutboundIP)
}

func newSSRFSafeTransport(dialContext func(context.Context, string, string) (net.Conn, error),
	lookupIPAddr lookupIPAddrFunc, checkProxyTarget func(ip net.IP, network, address string) error) http.RoundTripper {
	direct := httpclient.NewTransport(false)
	direct.Proxy = nil
	direct.DialContext = dialContext
	return &httpclient.UserAgentTransport{Base: &ssrfSafeTransport{
		directTransport: direct, lookupIPAddr: lookupIPAddr, checkProxyTarget: checkProxyTarget,
	}}
}

func (t *ssrfSafeTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	proxyURL, err := httpclient.ProxyFromEnvironment(req)
	if err != nil {
		return nil, err
	}
	if proxyURL == nil {
		return t.directTransport.RoundTrip(req)
	}

	targetAddr, err := t.resolveProxyTarget(req.Context(), req.URL)
	if err != nil {
		return nil, err
	}
	// 单次请求独占固定目标的隧道。标准传输层按原始主机验证 TLS，并在取消或提前关闭响应体时释放连接。
	tunnel := &http.Transport{
		DisableKeepAlives: true,
		DialContext: func(context.Context, string, string) (net.Conn, error) {
			return dialProxyTunnel(req.Context(), proxyURL, targetAddr)
		},
	}
	targetReq := req.Clone(req.Context())
	targetReq.Header.Del("Proxy-Authorization")
	return tunnel.RoundTrip(targetReq)
}

func (t *ssrfSafeTransport) resolveProxyTarget(ctx context.Context, targetURL *url.URL) (string, error) {
	host := targetURL.Hostname()
	port := targetURL.Port()
	if port == "" {
		switch targetURL.Scheme {
		case "http":
			port = "80"
		case "https":
			port = "443"
		default:
			return "", errors.New("URL must start with http:// or https://")
		}
	}

	ips, err := t.lookupIPAddr(ctx, host)
	if err != nil {
		return "", errors.New("failed to resolve host: " + err.Error())
	}
	if len(ips) == 0 {
		return "", errors.New("host has no IP address: " + host)
	}
	for _, ipAddr := range ips {
		if err := t.checkProxyTarget(ipAddr.IP, "tcp", net.JoinHostPort(ipAddr.String(), port)); err != nil {
			return "", err
		}
	}
	return net.JoinHostPort(ips[0].String(), port), nil
}

func dialProxyTunnel(ctx context.Context, proxyURL *url.URL, targetAddr string) (net.Conn, error) {
	proxyAddr, err := proxyAddress(proxyURL)
	if err != nil {
		return nil, err
	}
	dialer := &net.Dialer{Timeout: 30 * time.Second, KeepAlive: 30 * time.Second}
	if strings.EqualFold(proxyURL.Scheme, "socks5") || strings.EqualFold(proxyURL.Scheme, "socks5h") {
		var auth *golangProxy.Auth
		if proxyURL.User != nil {
			password, _ := proxyURL.User.Password()
			auth = &golangProxy.Auth{User: proxyURL.User.Username(), Password: password}
		}
		socksDialer, err := golangProxy.SOCKS5("tcp", proxyAddr, auth, dialer)
		if err != nil {
			return nil, err
		}
		contextDialer, ok := socksDialer.(golangProxy.ContextDialer)
		if !ok {
			return nil, errors.New("SOCKS5 proxy does not support context dialing")
		}
		return contextDialer.DialContext(ctx, "tcp", targetAddr)
	}

	conn, err := dialer.DialContext(ctx, "tcp", proxyAddr)
	if err != nil {
		return nil, err
	}
	rawConn := conn
	stop := context.AfterFunc(ctx, func() { rawConn.Close() })
	defer stop()
	if strings.EqualFold(proxyURL.Scheme, "https") {
		tlsConn := tls.Client(conn, &tls.Config{ServerName: proxyURL.Hostname(), NextProtos: []string{"http/1.1"}})
		if err = tlsConn.HandshakeContext(ctx); err != nil {
			conn.Close()
			return nil, err
		}
		conn = tlsConn
	}

	connectReq := &http.Request{
		Method: http.MethodConnect,
		URL:    &url.URL{Opaque: targetAddr},
		Host:   targetAddr,
		Header: make(http.Header),
	}
	if proxyURL.User != nil {
		password, _ := proxyURL.User.Password()
		credentials := proxyURL.User.Username() + ":" + password
		connectReq.Header.Set("Proxy-Authorization", "Basic "+base64.StdEncoding.EncodeToString([]byte(credentials)))
	}
	if err = connectReq.Write(conn); err != nil {
		conn.Close()
		return nil, err
	}
	reader := bufio.NewReader(conn)
	resp, err := http.ReadResponse(reader, connectReq)
	if err != nil {
		conn.Close()
		return nil, err
	}
	if resp.StatusCode != http.StatusOK {
		conn.Close()
		resp.Body.Close()
		return nil, fmt.Errorf("proxy CONNECT returned %s", resp.Status)
	}
	if reader.Buffered() != 0 {
		conn.Close()
		return nil, errors.New("proxy returned unexpected tunnel data")
	}
	return conn, nil
}

func proxyAddress(proxyURL *url.URL) (string, error) {
	port := proxyURL.Port()
	if port == "" {
		switch strings.ToLower(proxyURL.Scheme) {
		case "http":
			port = "80"
		case "https":
			port = "443"
		case "socks5", "socks5h":
			port = "1080"
		default:
			return "", errors.New("agent HTTP tools support HTTP, HTTPS and SOCKS5 proxies")
		}
	}
	return net.JoinHostPort(proxyURL.Hostname(), port), nil
}

// HTTPRequest 发起一次通用 HTTP 调用，供智能体 http_request 工具使用。
// 与 WebFetch 不同：本函数不做 HTML→Markdown 转换，文本类响应（含 JSON/XML）原样返回，
// 便于智能体直接消费 REST API 的 JSON 输出。method 取值：GET/POST/PUT/DELETE/PATCH。
// 返回的 text 为响应正文（文本类）或落盘后的文件路径（二进制类）。
func HTTPRequest(method, rawURL string, headers map[string]string, body string) (statusCode int, contentType string, text string, err error) {
	u, err := url.Parse(rawURL)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") {
		return 0, "", "", errors.New("URL must start with http:// or https://")
	}
	if u.Host == "" {
		return 0, "", "", errors.New("URL has no host")
	}

	if serr := CheckHostSSRF(u.Hostname()); serr != nil {
		return 0, "", "", serr
	}

	method = strings.ToUpper(strings.TrimSpace(method))
	if method == "" {
		method = "GET"
	}

	var reqBody io.Reader
	if body != "" && method != "GET" && method != "HEAD" {
		reqBody = strings.NewReader(body)
	}
	req, err := http.NewRequest(method, rawURL, reqBody)
	if err != nil {
		return 0, "", "", errors.New("invalid request: " + err.Error())
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}

	resp, err := ssrfSafeClient.Do(req)
	if err != nil {
		return 0, "", "", errors.New("request failed: " + err.Error())
	}
	if resp == nil {
		return 0, "", "", errors.New("nil response")
	}
	defer resp.Body.Close()

	statusCode = resp.StatusCode
	contentType = resp.Header.Get("Content-Type")

	maxReadBytes := int64(maxHTTPRequestBytes)
	if !isTextContentType(contentType) {
		maxReadBytes = maxHTTPRequestFileBytes
	}
	// ContentLength 为 -1（chunked）时跳过大小预检，交由 LimitReader 兜底截断。
	if resp.ContentLength > maxReadBytes {
		return statusCode, contentType, "", errors.New("response too large")
	}

	respBody, rerr := io.ReadAll(io.LimitReader(resp.Body, maxReadBytes))
	if rerr != nil {
		return statusCode, contentType, "", errors.New("read body failed: " + rerr.Error())
	}

	// 二进制响应落盘，返回文件路径，供智能体按需进一步处理。
	if !isTextContentType(contentType) {
		filePath, werr := saveImportedFile(rawURL, contentType, respBody)
		if werr != nil {
			return statusCode, contentType, "", werr
		}
		return statusCode, contentType, fmt.Sprintf("Saved to: %s (%d bytes)", filePath, len(respBody)), nil
	}

	return statusCode, contentType, truncateRunes(string(respBody), maxHTTPRequestChars), nil
}

// isTextContentType 判断 Content-Type 是否为可直接展示给智能体的文本类响应。
// 覆盖 text/*、application/json、application/xml、application/*+json 等。
func isTextContentType(contentType string) bool {
	ct := strings.ToLower(strings.TrimSpace(strings.SplitN(contentType, ";", 2)[0]))
	if ct == "" {
		return false
	}
	if strings.HasPrefix(ct, "text/") {
		return true
	}
	switch ct {
	case "application/json", "application/xml":
		return true
	}
	if strings.HasPrefix(ct, "application/") && (strings.HasSuffix(ct, "+json") || strings.HasSuffix(ct, "+xml")) {
		return true
	}
	return false
}
