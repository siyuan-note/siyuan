// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package weburl

import (
	"bytes"
	"encoding/binary"
	"net/netip"
	"strconv"
	"strings"
	"unicode/utf8"

	"golang.org/x/net/idna"
	"golang.org/x/text/encoding/unicode"
)

// specialPorts 列出 URL 标准中的特殊协议及其默认端口。
var specialPorts = map[string]string{"http": "80", "https": "443", "ws": "80", "wss": "443", "ftp": "21", "file": ""}

// hostProfile 是 URL 标准的 domain to ASCII 所用的 IDNA 处理方式：不限制标签长度、连字符与 ASCII 标点。
var hostProfile = idna.New(idna.MapForLookup(), idna.Transitional(false), idna.BidiRule(), idna.CheckHyphens(false),
	idna.StrictDomainName(false), idna.VerifyDNSLength(false))

const (
	forbiddenHostChars   = "\x00\t\n\r #/:<>?@[\\]^|"
	forbiddenDomainChars = forbiddenHostChars + "%\x7f\x01\x02\x03\x04\x05\x06\x07\x08\x0b\x0c\x0e\x0f\x10\x11\x12\x13\x14" +
		"\x15\x16\x17\x18\x19\x1a\x1b\x1c\x1d\x1e\x1f"
)

// encodeSet 是 URL 标准中的百分号编码集合，值为 true 的字节需要编码。
type encodeSet [256]bool

var (
	controlSet      = newEncodeSet("")
	fragmentSet     = newEncodeSet(" \"<>`")
	querySet        = newEncodeSet(" \"#<>")
	specialQuerySet = newEncodeSet(" \"#<>'")
	pathSet         = newEncodeSet(" \"#<>?^`{}")
	userinfoSet     = newEncodeSet(" \"#<>?^`{}/:;=@[\\]|")
	formSet         = newEncodeSet("!\"#$%&'()+,/:;<=>?@[\\]^`{|}~")
)

func newEncodeSet(chars string) *encodeSet {
	set := &encodeSet{}
	for c := range set {
		set[c] = c < 0x20 || c > 0x7e || strings.IndexByte(chars, byte(c)) >= 0
	}
	return set
}

func percentEncode(s string, set *encodeSet) string {
	count := 0
	for i := 0; i < len(s); i++ {
		if set[s[i]] {
			count++
		}
	}
	if count == 0 {
		return s
	}
	encoded := make([]byte, 0, len(s)+2*count)
	for i := 0; i < len(s); i++ {
		if c := s[i]; set[c] {
			encoded = append(encoded, '%', "0123456789ABCDEF"[c>>4], "0123456789ABCDEF"[c&15])
		} else {
			encoded = append(encoded, c)
		}
	}
	return string(encoded)
}

// percentDecode 解码百分号编码并按 UTF-8 解释结果，不完整的百分号编码保持原样，无效的字节序列替换为 U+FFFD。
func percentDecode(s string) string {
	if strings.IndexByte(s, '%') < 0 {
		return s
	}
	decoded := make([]byte, 0, len(s))
	for i := 0; i < len(s); i++ {
		if s[i] == '%' && i+2 < len(s) {
			if c, err := strconv.ParseUint(s[i+1:i+3], 16, 8); err == nil {
				decoded = append(decoded, byte(c))
				i += 2
				continue
			}
		}
		decoded = append(decoded, s[i])
	}
	if !utf8.Valid(decoded) {
		decoded, _ = unicode.UTF8.NewDecoder().Bytes(decoded)
	}
	return string(decoded)
}

// record 是 URL 标准中的 URL record，各部分都已规范化并编码，由 parse 创建后通过 set 开头的方法修改。
type record struct {
	scheme             string
	username, password string
	hasHost            bool // 为 false 表示主机为 null，与空主机不同
	host, port         string
	opaque             bool   // 不透明路径，例如 mailto: 与 data:
	path               string // 不透明路径，或各段都带 "/" 前缀的路径
	hasQuery           bool
	query              string
	hasFragment        bool
	fragment           string
}

// parse 按 URL 标准的 basic URL parser 解析 input，无效时返回 nil。base 为 nil 表示没有基准 URL。
func parse(input string, base *record) *record {
	input = strings.TrimFunc(input, func(r rune) bool { return r <= ' ' })
	input = removeTabsAndNewlines(input)
	rest, fragment, hasFragment := strings.Cut(input, "#")
	rest, query, hasQuery := strings.Cut(rest, "?")

	u := &record{}
	valid := true
	if scheme, after, ok := cutScheme(rest); ok {
		u.scheme = scheme
		switch {
		case scheme == "file":
			if base != nil && base.scheme != "file" {
				base = nil
			}
			valid = u.parseFile(after, base, hasQuery)
		case u.special() && base != nil && base.scheme == scheme && !strings.HasPrefix(after, "//"):
			valid = u.parseRelative(after, base, hasQuery)
		case u.special():
			valid = u.parseAuthority(strings.TrimLeft(after, `/\`))
		case strings.HasPrefix(after, "//"):
			valid = u.parseAuthority(after[2:])
		case strings.HasPrefix(after, "/"):
			u.appendPath(after)
		default:
			u.opaque, u.path = true, percentEncode(after, controlSet)
			if (hasQuery || hasFragment) && strings.HasSuffix(u.path, " ") {
				u.path = u.path[:len(u.path)-1] + "%20"
			}
		}
	} else if base == nil {
		return nil
	} else if base.opaque {
		if rest != "" || hasQuery || !hasFragment {
			return nil
		}
		*u = *base
	} else if u.scheme = base.scheme; u.scheme == "file" {
		valid = u.parseFile(rest, base, hasQuery)
	} else {
		valid = u.parseRelative(rest, base, hasQuery)
	}
	if !valid {
		return nil
	}

	if hasQuery {
		u.setQuery(query)
	}
	u.hasFragment, u.fragment = hasFragment, percentEncode(fragment, fragmentSet)
	return u
}

func removeTabsAndNewlines(s string) string {
	return strings.Map(func(r rune) rune {
		if r == '\t' || r == '\n' || r == '\r' {
			return -1
		}
		return r
	}, s)
}

// cutScheme 取出 input 开头的协议并转为小写，没有有效的协议时 ok 为 false。
func cutScheme(input string) (scheme, after string, ok bool) {
	for i := 0; i < len(input); i++ {
		switch c := input[i]; {
		case 'a' <= c|0x20 && c|0x20 <= 'z':
		case i > 0 && ('0' <= c && c <= '9' || c == '+' || c == '-' || c == '.'):
		case i > 0 && c == ':':
			return strings.ToLower(input[:i]), input[i+1:], true
		default:
			return "", input, false
		}
	}
	return "", input, false
}

func (u *record) special() bool {
	_, ok := specialPorts[u.scheme]
	return ok
}

// separators 返回路径分隔符，特殊协议把反斜杠视为斜杠。
func (u *record) separators() string {
	if u.special() {
		return `/\`
	}
	return "/"
}

func (u *record) startsWithSeparator(s string) bool {
	return s != "" && strings.IndexByte(u.separators(), s[0]) >= 0
}

// cutAuthority 在第一个路径分隔符之前切开 s。
func (u *record) cutAuthority(s string) (authority, path string) {
	if i := strings.IndexAny(s, u.separators()); i >= 0 {
		return s[:i], s[i:]
	}
	return s, ""
}

// parseRelative 解析相对于 base 的引用，rest 不含查询与片段。
func (u *record) parseRelative(rest string, base *record, hasQuery bool) bool {
	if u.startsWithSeparator(rest) && u.startsWithSeparator(rest[1:]) {
		if u.special() {
			return u.parseAuthority(strings.TrimLeft(rest, `/\`))
		}
		return u.parseAuthority(rest[2:])
	}

	u.username, u.password, u.hasHost, u.host, u.port = base.username, base.password, base.hasHost, base.host, base.port
	if u.startsWithSeparator(rest) {
		u.appendPath(rest)
	} else {
		u.appendRelativePath(rest, base, hasQuery)
	}
	return true
}

func (u *record) appendRelativePath(rest string, base *record, hasQuery bool) {
	u.path = base.path
	if rest != "" {
		u.appendPath("../" + rest) // 先去掉基准路径的最后一段
	} else if !hasQuery {
		u.hasQuery, u.query = base.hasQuery, base.query
	}
}

func (u *record) parseAuthority(rest string) bool {
	authority, path := u.cutAuthority(rest)
	if i := strings.LastIndexByte(authority, '@'); i >= 0 {
		username, password, _ := strings.Cut(authority[:i], ":")
		u.username, u.password = percentEncode(username, userinfoSet), percentEncode(password, userinfoSet)
		if authority = authority[i+1:]; authority == "" {
			return false
		}
	}

	host, port, hasPort := splitPort(authority)
	if host == "" && (hasPort || u.special()) {
		return false
	}
	var ok bool
	if u.host, ok = parseHost(host, u.special()); !ok {
		return false
	}
	u.hasHost = true
	if port != "" && !u.setPortNumber(port) {
		return false
	}
	if path != "" || u.special() {
		u.appendPath(path)
	}
	return true
}

// parseFile 解析 file 协议的 URL，base 为 nil 或另一个 file URL。Windows 盘符既不会成为主机，也不会被 ".." 移除。
func (u *record) parseFile(rest string, base *record, hasQuery bool) bool {
	u.hasHost = true
	switch {
	case u.startsWithSeparator(rest) && u.startsWithSeparator(rest[1:]):
		host, path := u.cutAuthority(rest[2:])
		if isDriveLetter(host) {
			host, path = "", rest[2:]
		}
		if !u.setFileHost(host) {
			return false
		}
		u.appendPath(path)
	case u.startsWithSeparator(rest):
		if base != nil {
			u.host = base.host
			if !u.startsWithDriveLetter(rest[1:]) && base.path != "" && u.startsWithDriveLetter(base.path[1:]) {
				u.path = base.path[:3]
			}
		}
		u.appendPath(rest)
	case base != nil:
		u.host = base.host
		if u.startsWithDriveLetter(rest) {
			u.appendPath(rest)
		} else {
			u.appendRelativePath(rest, base, hasQuery)
		}
	default:
		u.appendPath(rest)
	}
	return true
}

func (u *record) setFileHost(host string) bool {
	if host != "" {
		var ok bool
		if host, ok = parseHost(host, true); !ok {
			return false
		}
	}
	if host == "localhost" {
		host = ""
	}
	u.host = host
	return true
}

// isDriveLetter 判断 s 是否为 Windows 盘符，例如 "C:" 与 "C|"。
func isDriveLetter(s string) bool {
	return len(s) == 2 && 'a' <= s[0]|0x20 && s[0]|0x20 <= 'z' && (s[1] == ':' || s[1] == '|')
}

func (u *record) startsWithDriveLetter(s string) bool {
	return len(s) >= 2 && isDriveLetter(s[:2]) && (len(s) == 2 || u.startsWithSeparator(s[2:]))
}

// appendPath 把 path 逐段追加到 u.path：处理 "." 与 ".." 段，保留空段与末尾的斜杠。
func (u *record) appendPath(path string) {
	if u.startsWithSeparator(path) {
		path = path[1:]
	}
	separators := u.separators()
	result := []byte(u.path)
	for {
		segment, last := path, true
		if i := strings.IndexAny(path, separators); i >= 0 {
			segment, path, last = path[:i], path[i+1:], false
		}
		switch strings.ReplaceAll(strings.ToLower(segment), "%2e", ".") {
		case "..":
			if len(result) > 0 && !(u.scheme == "file" && len(result) == 3 && isDriveLetter(string(result[1:]))) {
				result = result[:bytes.LastIndexByte(result, '/')]
			}
			if last {
				result = append(result, '/')
			}
		case ".":
			if last {
				result = append(result, '/')
			}
		default:
			if u.scheme == "file" && len(result) == 0 && isDriveLetter(segment) {
				segment = segment[:1] + ":"
			}
			result = append(append(result, '/'), percentEncode(segment, pathSet)...)
		}
		if last {
			u.path = string(result)
			return
		}
	}
}

// splitPort 在方括号之外的第一个冒号处分开主机与端口。
func splitPort(s string) (host, port string, hasPort bool) {
	inBrackets := false
	for i := 0; i < len(s); i++ {
		switch s[i] {
		case '[':
			inBrackets = true
		case ']':
			inBrackets = false
		case ':':
			if !inBrackets {
				return s[:i], s[i+1:], true
			}
		}
	}
	return s, "", false
}

// setPortNumber 设置端口，与协议的默认端口相同时清除。
func (u *record) setPortNumber(port string) bool {
	number, err := strconv.ParseUint(port, 10, 16)
	if err != nil {
		return false
	}
	if u.port = strconv.FormatUint(number, 10); u.port == specialPorts[u.scheme] {
		u.port = ""
	}
	return true
}

func parseHost(input string, special bool) (host string, ok bool) {
	if strings.HasPrefix(input, "[") {
		address, err := netip.ParseAddr(strings.TrimSuffix(input[1:], "]"))
		if err != nil || !strings.HasSuffix(input, "]") || !address.Is6() || address.Zone() != "" {
			return "", false
		}
		return formatIPv6(address.As16()), true
	}
	if !special {
		return percentEncode(input, controlSet), !strings.ContainsAny(input, forbiddenHostChars)
	}

	host = percentDecode(input)
	if isASCII(host) {
		host = strings.ToLower(host)
	} else {
		var err error
		if host, err = hostProfile.ToASCII(host); err != nil {
			return "", false
		}
	}
	if host == "" || strings.ContainsAny(host, forbiddenDomainChars) {
		return "", false
	}
	return parseIPv4(host)
}

func isASCII(s string) bool {
	for i := 0; i < len(s); i++ {
		if s[i] >= utf8.RuneSelf {
			return false
		}
	}
	return true
}

// parseIPv4 把最后一段是数字的主机规范化为点分十进制地址，每段可以是十进制、八进制或十六进制；其他主机原样返回。
func parseIPv4(host string) (string, bool) {
	parts := strings.Split(host, ".")
	if len(parts) > 1 && parts[len(parts)-1] == "" {
		parts = parts[:len(parts)-1]
	}
	last := parts[len(parts)-1]
	if _, ok := parseIPv4Number(last); !ok && (last == "" || strings.Trim(last, "0123456789") != "") {
		return host, true
	}
	if len(parts) > 4 {
		return "", false
	}

	var address uint64
	for i, part := range parts {
		number, ok := parseIPv4Number(part)
		limit, shift := uint64(256), 8*(3-i)
		if i == len(parts)-1 {
			limit, shift = 1<<(8*(4-i)), 0
		}
		if !ok || number >= limit {
			return "", false
		}
		address |= number << shift
	}
	return netip.AddrFrom4([4]byte(binary.BigEndian.AppendUint32(nil, uint32(address)))).String(), true
}

func parseIPv4Number(s string) (number uint64, ok bool) {
	base := 10
	if digits, hex := strings.CutPrefix(strings.ToLower(s), "0x"); hex {
		if digits == "" {
			return 0, true
		}
		s, base = digits, 16
	} else if len(s) > 1 && s[0] == '0' {
		base = 8
	}
	number, _ = strconv.ParseUint(s, base, 64) // 溢出时返回最大值，由调用方按超出范围处理
	return number, s != "" && strings.Trim(s, "0123456789abcdef"[:base]) == ""
}

// formatIPv6 返回带方括号的地址，最长且最靠前的连续零段缩写为 "::"。内嵌的 IPv4 地址同样写为十六进制，与 netip 不同。
func formatIPv6(address [16]byte) string {
	bestStart, bestLength := -1, 1
	for i := 0; i < 8; i++ {
		length := 0
		for i+length < 8 && address[2*(i+length)] == 0 && address[2*(i+length)+1] == 0 {
			length++
		}
		if length > bestLength {
			bestStart, bestLength = i, length
		}
		i += length
	}

	text := []byte{'['}
	for i := 0; i < 8; i++ {
		if i == bestStart {
			text = append(text, "::"...)
			i += bestLength - 1
			continue
		}
		if i > 0 && text[len(text)-1] != ':' {
			text = append(text, ':')
		}
		text = strconv.AppendUint(text, uint64(binary.BigEndian.Uint16(address[2*i:])), 16)
	}
	return string(append(text, ']'))
}

func (u *record) hostAndPort() string {
	if u.port != "" {
		return u.host + ":" + u.port
	}
	return u.host
}

func (u *record) href() string {
	var text strings.Builder
	text.WriteString(u.scheme)
	text.WriteByte(':')
	if u.hasHost {
		text.WriteString("//")
		text.WriteString(u.username)
		if u.password != "" {
			text.WriteByte(':')
			text.WriteString(u.password)
		}
		if u.username != "" || u.password != "" {
			text.WriteByte('@')
		}
		text.WriteString(u.hostAndPort())
	} else if !u.opaque && strings.HasPrefix(u.path, "//") {
		text.WriteString("/.") // 避免把路径的空段误认为主机
	}
	text.WriteString(u.path)
	if u.hasQuery {
		text.WriteByte('?')
		text.WriteString(u.query)
	}
	if u.hasFragment {
		text.WriteByte('#')
		text.WriteString(u.fragment)
	}
	return text.String()
}

func (u *record) origin() string {
	if u.scheme == "blob" {
		if inner := parse(u.path, nil); inner != nil && (inner.scheme == "http" || inner.scheme == "https") {
			return inner.origin()
		}
	} else if u.special() && u.scheme != "file" {
		return u.scheme + "://" + u.hostAndPort()
	}
	return "null"
}

// 以下方法对应 URL 各属性的 setter，值无效时保持不变。

func (u *record) setProtocol(value string) {
	scheme, _, ok := cutScheme(removeTabsAndNewlines(value) + ":")
	if !ok {
		return
	}
	next := &record{scheme: scheme}
	if next.special() != u.special() || scheme == "file" && (u.hasCredentials() || u.port != "") ||
		u.scheme == "file" && u.host == "" {
		return
	}
	if u.scheme = scheme; u.port == specialPorts[scheme] {
		u.port = ""
	}
}

func (u *record) hasCredentials() bool {
	return u.username != "" || u.password != ""
}

// allowsCredentials 判断 URL 能否带有用户名、密码与端口。
func (u *record) allowsCredentials() bool {
	return u.host != "" && u.scheme != "file"
}

func (u *record) setUsername(value string) {
	if u.allowsCredentials() {
		u.username = percentEncode(value, userinfoSet)
	}
}

func (u *record) setPassword(value string) {
	if u.allowsCredentials() {
		u.password = percentEncode(value, userinfoSet)
	}
}

func (u *record) setHost(value string)     { u.replaceHost(value, true) }
func (u *record) setHostname(value string) { u.replaceHost(value, false) }

func (u *record) replaceHost(value string, allowsPort bool) {
	if u.opaque {
		return
	}
	value = removeTabsAndNewlines(value)
	if i := strings.IndexAny(value, u.separators()+"?#"); i >= 0 {
		value = value[:i]
	}
	if u.scheme == "file" {
		u.setFileHost(value)
		return
	}

	host, port, hasPort := splitPort(value)
	if hasPort && !allowsPort || host == "" && (hasPort || u.special() || u.hasCredentials() || u.port != "") {
		return
	}
	if host, ok := parseHost(host, u.special()); ok {
		u.hasHost, u.host = true, host
		u.setPortNumber(leadingDigits(port))
	}
}

func (u *record) setPort(value string) {
	if !u.allowsCredentials() {
		return
	}
	if value == "" {
		u.port = ""
		return
	}
	u.setPortNumber(leadingDigits(removeTabsAndNewlines(value)))
}

func leadingDigits(s string) string {
	return s[:len(s)-len(strings.TrimLeft(s, "0123456789"))]
}

func (u *record) setPathname(value string) {
	if u.opaque {
		return
	}
	u.path = ""
	if value = removeTabsAndNewlines(value); value != "" || u.special() || !u.hasHost {
		u.appendPath(value)
	}
}

func (u *record) setSearch(value string) {
	if value == "" {
		u.hasQuery, u.query = false, ""
		return
	}
	u.setQuery(removeTabsAndNewlines(strings.TrimPrefix(value, "?")))
}

func (u *record) setQuery(query string) {
	set := querySet
	if u.special() {
		set = specialQuerySet
	}
	u.hasQuery, u.query = true, percentEncode(query, set)
}

func (u *record) setHash(value string) {
	if value == "" {
		u.hasFragment, u.fragment = false, ""
		return
	}
	u.hasFragment, u.fragment = true, percentEncode(removeTabsAndNewlines(strings.TrimPrefix(value, "#")), fragmentSet)
}
