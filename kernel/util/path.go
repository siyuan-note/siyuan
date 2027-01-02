// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package util

import (
	"bytes"
	"io/fs"
	"net/netip"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/88250/gulu"
	"github.com/siyuan-note/filelock"
	"github.com/siyuan-note/logging"
)

var (
	SSL       = false
	UserAgent = "SiYuan/" + Ver

	// invisibleCharsReplacer 用于 NormalizeEndpoint：去除复制粘贴易带入的零宽字符。
	invisibleCharsReplacer = strings.NewReplacer(
		"\u200b", "", // 零宽空格 ZWSP
		"\u200c", "", // 零宽不连字 ZWNJ
		"\u200d", "", // 零宽连字 ZWJ
	)
)

func TrimSpaceInPath(p string) string {
	parts := strings.Split(p, "/")
	for i, part := range parts {
		parts[i] = strings.TrimSpace(part)
	}
	return strings.Join(parts, "/")
}

func NormalizeTemplatePath(p string) string {
	p = TrimSpaceInPath(p)
	if "" == p {
		return ""
	}
	if !strings.HasSuffix(p, ".md") {
		p += ".md"
	}
	if !strings.HasPrefix(p, "/") {
		p = "/" + p
	}
	return p
}

func GetTreeID(treePath string) string {
	base := path.Base(strings.ReplaceAll(treePath, "\\", "/"))
	return strings.TrimSuffix(base, ".sy")
}

var (
	localIPsMu sync.RWMutex
	localIPs   []string
)

func SetLocalIPs(addresses []string) {
	localIPsMu.Lock()
	localIPs = append([]string(nil), addresses...)
	localIPsMu.Unlock()
}

func GetLocalIPs() []string {
	localIPsMu.RLock()
	defer localIPsMu.RUnlock()
	return append([]string(nil), localIPs...)
}

func GetServerAddrs() (ret []string) {
	if ContainerAndroid != Container && ContainerHarmony != Container {
		ret = GetPrivateIPv4s()
	} else {
		// Android/鸿蒙上用不了 net.InterfaceAddrs() https://github.com/golang/go/issues/40569，所以前面使用启动内核传入的参数 localIPs
		ret = GetLocalIPs()
	}

	ret = append(ret, LocalHost)
	ret = gulu.Str.RemoveDuplicatedElem(ret)

	for i := range ret {
		ret[i] = "http://" + ret[i] + ":" + ServerPort
	}
	return
}

func isRunningInDockerContainer() bool {
	if _, runInContainer := os.LookupEnv("RUN_IN_CONTAINER"); runInContainer {
		return true
	}
	if _, err := os.Stat("/.dockerenv"); err == nil {
		return true
	}
	return false
}

func IsRelativePath(dest string) bool {
	if 1 > len(dest) {
		return true
	}

	if '/' == dest[0] {
		return false
	}

	// 检查特定协议前缀
	lowerDest := strings.ToLower(dest)
	if strings.HasPrefix(lowerDest, "mailto:") ||
		strings.HasPrefix(lowerDest, "tel:") ||
		strings.HasPrefix(lowerDest, "sms:") {
		return false
	}
	return !strings.Contains(dest, ":/") && !strings.Contains(dest, ":\\")
}

func TimeFromID(id string) (ret string) {
	if 14 > len(id) {
		logging.LogWarnf("invalid id [%s], stack [\n%s]", id, logging.ShortStack())
		return time.Now().Format("20060102150405")
	}
	ret = id[:14]
	return
}

// NodeIDByTime 根据指定时间生成符合块 ID 格式的字符串，算法与 ast.NewNodeID() 一致，
// 仅时间源不同：用于让历史输入（如移动端速记暂存文件名时间戳）回填为块 ID。
func NodeIDByTime(t time.Time) string {
	return t.Format("20060102150405") + "-" + RandString(7)
}

func GetChildDocDepth(treeAbsPath string) (ret int) {
	dir := strings.TrimSuffix(treeAbsPath, ".sy")
	if !gulu.File.IsDir(dir) {
		return
	}

	baseDepth := strings.Count(filepath.ToSlash(treeAbsPath), "/")
	depth := 1
	filelock.Walk(dir, func(path string, d fs.DirEntry, err error) error {
		p := filepath.ToSlash(path)
		currentDepth := strings.Count(p, "/")
		if depth < currentDepth {
			depth = currentDepth
		}
		return nil
	})
	ret = depth - baseDepth
	return
}

func NormalizeConcurrentReqs(concurrentReqs int, provider int) int {
	switch provider {
	case 0: // SiYuan
		switch {
		case concurrentReqs < 1:
			concurrentReqs = 8
		case concurrentReqs > 16:
			concurrentReqs = 16
		default:
		}
	case 2: // S3
		switch {
		case concurrentReqs < 1:
			concurrentReqs = 8
		case concurrentReqs > 16:
			concurrentReqs = 16
		default:
		}
	case 3: // WebDAV
		switch {
		case concurrentReqs < 1:
			concurrentReqs = 1
		case concurrentReqs > 16:
			concurrentReqs = 16
		default:
		}
	case 4: // Local File System
		switch {
		case concurrentReqs < 1:
			concurrentReqs = 16
		case concurrentReqs > 1024:
			concurrentReqs = 1024
		default:
		}
	}
	return concurrentReqs
}

func NormalizeTimeout(timeout int) int {
	if 7 > timeout {
		if 1 > timeout {
			return 60
		}
		return 7
	}
	if 300 < timeout {
		return 300
	}
	return timeout
}

func NormalizeEndpoint(endpoint string) string {
	endpoint = invisibleCharsReplacer.Replace(endpoint)
	endpoint = strings.TrimSpace(endpoint)
	if "" == endpoint {
		return ""
	}
	endpoint = strings.Replace(endpoint, "http://http(s)://", "https://", 1)
	endpoint = strings.Replace(endpoint, "http(s)://", "https://", 1)
	if !strings.HasPrefix(endpoint, "http://") && !strings.HasPrefix(endpoint, "https://") {
		scheme := "http://"
		if address, err := url.Parse("//" + endpoint); err == nil {
			host := address.Hostname()
			// 含点的域名默认使用 TLS；IP 和单标签主机保留本地服务的 HTTP 默认值。
			if _, ipErr := netip.ParseAddr(host); ipErr != nil && strings.Contains(host, ".") {
				scheme = "https://"
			}
		}
		endpoint = scheme + endpoint
	}
	if idx := strings.Index(endpoint, "://"); 0 <= idx {
		head := endpoint[:idx+len("://")]
		tail := endpoint[idx+len("://"):]
		for strings.Contains(tail, "//") {
			tail = strings.ReplaceAll(tail, "//", "/")
		}
		endpoint = head + tail
	}
	endpoint = strings.TrimSpace(endpoint)
	if !strings.HasSuffix(endpoint, "/") {
		endpoint = endpoint + "/"
	}
	return endpoint
}

func NormalizeLocalPath(endpoint string) string {
	endpoint = strings.TrimSpace(endpoint)
	if "" == endpoint {
		return ""
	}
	endpoint = filepath.ToSlash(filepath.Clean(endpoint))
	if !strings.HasSuffix(endpoint, "/") {
		endpoint = endpoint + "/"
	}
	return endpoint
}

func FilterMoveDocFromPaths(fromPaths []string, toPath string) (ret []string) {
	tmp := FilterSelfChildDocs(fromPaths)
	for _, fromPath := range tmp {
		fromDir := strings.TrimSuffix(fromPath, ".sy")
		if strings.HasPrefix(toPath, fromDir) {
			continue
		}
		ret = append(ret, fromPath)
	}
	return
}

func FilterSelfChildDocs(paths []string) (ret []string) {
	selected := map[string]struct{}{}
	for _, fromPath := range paths {
		selected[fromPath] = struct{}{}
	}

	added := map[string]struct{}{}
	for _, fromPath := range paths {
		if _, ok := added[fromPath]; ok {
			continue
		}
		existParent := false
		for parentDir := path.Dir(fromPath); "/" != parentDir && "." != parentDir; parentDir = path.Dir(parentDir) {
			if _, ok := selected[parentDir+".sy"]; ok {
				existParent = true
				break
			}
		}
		if existParent {
			continue
		}
		ret = append(ret, fromPath)
		added[fromPath] = struct{}{}
	}
	return
}

// FileURLToLocalPath 将 file:// URL 转为本地文件路径。
func FileURLToLocalPath(fileURL string) string {
	if len(fileURL) < 7 || strings.ToLower(fileURL[:7]) != "file://" {
		return ""
	}
	p := fileURL[7:]
	if gulu.OS.IsWindows() && strings.Contains(p, ":") {
		// Windows 支持 file:// 后跟多个斜杠 https://github.com/siyuan-note/siyuan/issues/11885
		p = strings.TrimLeft(p, "/")
	}
	if strings.Contains(p, "?") {
		// 去除查询参数 https://github.com/siyuan-note/siyuan/issues/13600
		p = p[:strings.Index(p, "?")]
	}
	if unescaped, err := url.PathUnescape(p); err == nil && unescaped != p {
		// `Convert network images/assets to local` supports URL-encoded local file names https://github.com/siyuan-note/siyuan/issues/9929
		p = unescaped
	}
	return p
}

func IsAssetLinkDest(dest []byte, includeServePath bool) bool {
	return bytes.HasPrefix(dest, []byte("assets/")) ||
		(includeServePath && (bytes.HasPrefix(dest, []byte("emojis/")) ||
			bytes.HasPrefix(dest, []byte("plugins/")) ||
			bytes.HasPrefix(dest, []byte("public/")) ||
			bytes.HasPrefix(dest, []byte("widgets/"))))
}

var (
	SiYuanAssetsImage = []string{".apng", ".ico", ".cur", ".jpg", ".jpe", ".jpeg", ".jfif", ".pjp", ".pjpeg", ".png", ".gif", ".webp", ".bmp", ".svg", ".avif", ".jxl", ".tiff", ".tif", ".heic", ".heif"}
	SiYuanAssetsAudio = []string{".mp3", ".wav", ".ogg", ".m4a", ".aac", ".flac"}
	SiYuanAssetsVideo = []string{".mov", ".weba", ".mkv", ".mp4", ".webm"}
)

// IsPossiblyImage 模糊判断指定文件链接是否可能是图片。
func IsPossiblyImage(assetPath string) bool {
	extensionPath := assetPath
	if index := strings.IndexAny(extensionPath, "?#"); index >= 0 {
		extensionPath = extensionPath[:index]
	}
	ext := strings.ToLower(filepath.Ext(extensionPath))
	if "" != ext {
		return gulu.Str.Contains(ext, SiYuanAssetsImage)
	}

	if strings.HasPrefix(assetPath, "https://") || strings.HasPrefix(assetPath, "http://") {
		// 网络图片链接不一定有扩展名
		return true
	}

	if filePath := FileURLToLocalPath(assetPath); filePath != "" {
		m, ok := GetMimeTypeByPath(filePath)
		if !ok {
			return false
		}
		return gulu.Str.Contains(m.Extension(), SiYuanAssetsImage)
	}

	if IsAssetLinkDest([]byte(assetPath), true) {
		filePath := filepath.Join(DataDir, assetPath)
		m, ok := GetMimeTypeByPath(filePath)
		if !ok {
			return false
		}
		return gulu.Str.Contains(m.Extension(), SiYuanAssetsImage)
	}
	return false
}

func IsDisplayableAsset(p string) bool {
	ext := strings.ToLower(filepath.Ext(p))
	if "" == ext {
		return false
	}
	if gulu.Str.Contains(ext, SiYuanAssetsImage) {
		return true
	}
	if gulu.Str.Contains(ext, SiYuanAssetsAudio) {
		return true
	}
	if gulu.Str.Contains(ext, SiYuanAssetsVideo) {
		return true
	}
	return false
}

func GetAbsPathInWorkspace(relPath string) (string, error) {
	absPath := filepath.Join(WorkspaceDir, relPath)
	absPath = filepath.Clean(absPath)
	if WorkspaceDir == absPath {
		return absPath, nil
	}

	if gulu.File.IsSubPath(WorkspaceDir, absPath) {
		return absPath, nil
	}
	return "", os.ErrPermission
}

func IsAbsPathInWorkspace(absPath string) bool {
	return gulu.File.IsSubPath(WorkspaceDir, absPath)
}

// WorkspaceAncestor 返回工作空间的父级冲突目录。移动端沙箱根目录可能留有旧版 iOS 配置，不能视为工作空间。
func WorkspaceAncestor(path string, registered []string, base string) string {
	for dir := filepath.Dir(path); dir != base && dir != filepath.Dir(dir); dir = filepath.Dir(dir) {
		for _, other := range registered {
			if rel, err := filepath.Rel(dir, other); err == nil && rel == "." {
				return dir
			}
		}
		if IsWorkspaceDir(dir) {
			return dir
		}
	}
	return ""
}

// ContainsWorkspace 判断是否包含其他工作空间，避免把同名前缀的兄弟目录当成子目录。
func ContainsWorkspace(path string, registered []string) bool {
	for _, other := range registered {
		if rel, err := filepath.Rel(path, other); err == nil && rel != "." && filepath.IsLocal(rel) {
			return true
		}
	}
	return false
}

// IsWorkspaceDir 判断指定目录是否是工作空间目录。
func IsWorkspaceDir(dir string) bool {
	conf := filepath.Join(dir, "conf", "conf.json")
	data, err := os.ReadFile(conf)
	if nil != err {
		return false
	}
	return strings.Contains(string(data), "kernelVersion")
}

// IsPartitionRootPath checks if the given path is a partition root path.
func IsPartitionRootPath(path string) bool {
	if path == "" {
		return false
	}

	// Clean the path to remove any trailing slashes
	cleanPath := filepath.Clean(path)

	// Check if the path is the root path based on the operating system
	if runtime.GOOS == "windows" {
		// On Windows, root paths are like "C:\", "D:\", etc.
		return len(cleanPath) == 3 && cleanPath[1] == ':' && cleanPath[2] == '\\'
	}

	// On Unix-like systems, the root path is "/"
	return cleanPath == "/"
}

// IsSensitivePath 对传入路径做统一的敏感性检测。
//
// 为防止通过符号链接绕过黑名单，对工作空间外的路径会额外解析符号链接后再检查一次：这是
// globalCopyFiles 等接受工作空间外绝对路径的接口的攻击面。工作空间内的路径不解析符号链接，
// 一是因为工作空间内文件（如 assets 中指向外部目录的符号链接）可能合法地指向工作空间外，
// 对其解析后执行系统目录前缀检查会误伤；二是避免在高 QPS 的伺服热路径上引入额外的 stat 开销。
// 目标尚未创建时解析最长已存在的父目录，避免别名下的新文件绕过敏感目录检查。
func IsSensitivePath(p string) bool {
	if p == "" {
		return false
	}
	if isSensitivePath(p, false) {
		return true
	}
	if IsPluginDevelopmentRawPathForbidden(p, false) {
		return true
	}
	// 仅对工作空间外的路径解析符号链接，防止用符号链接绕过黑名单指向敏感目标。
	// 归属判断与后续黑名单匹配都使用归一化后的形式，避免命名空间别名被当作工作空间外的路径。
	if gulu.File.IsSubPath(WorkspaceDir, resolveNamespaceAlias(p)) {
		return false
	}
	resolved := ResolveLongestExistingParent(p)
	if resolved != p {
		if isSensitivePath(resolved, false) {
			return true
		}
	}
	return false
}

// IsSensitiveWritePath 判断工作空间外的写入目标是否敏感。
//
// 除共用的敏感路径规则外，写方向额外拒绝家目录下第一层以 . 开头的路径：这些位置是 shell 初始化、
// 用户数据与浏览器配置的入口，写入即可获得持久化能力，而正常导出不会选择点目录。
// 工作空间内的目标不受这条规则影响，避免工作空间本身位于家目录点目录时误伤。
func IsSensitiveWritePath(p string) bool {
	if p == "" {
		return false
	}
	if IsSensitivePath(p) {
		return true
	}
	p = resolveNamespaceAlias(p)
	resolved := ResolveLongestExistingParent(p)
	if gulu.File.IsSubPath(WorkspaceDir, p) || gulu.File.IsSubPath(WorkspaceDir, resolved) {
		return false
	}
	return isHomeDotPath(p) || isHomeDotPath(resolved)
}

// isHomeDotPath 判断路径是否位于家目录下的点条目中，即家目录内的第一层名称以 . 开头。
func isHomeDotPath(p string) bool {
	if p == "" {
		return false
	}
	for _, homeDir := range sensitiveHomeDirs() {
		if homeDir == "" {
			continue
		}
		rel, err := filepath.Rel(homeDir, p)
		if err != nil || rel == "." || rel == ".." || filepath.IsAbs(rel) {
			continue
		}
		if strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
			continue
		}
		first, _, _ := strings.Cut(rel, string(filepath.Separator))
		if strings.HasPrefix(first, ".") {
			return true
		}
	}
	return false
}

// IsSensitiveHTMLAssetPath 允许剪贴板引用用户文档及系统临时文件，仍检查凭据、工作空间私有目录和符号链接目标。
func IsSensitiveHTMLAssetPath(p string) bool {
	if p == "" {
		return false
	}
	if isSensitivePath(p, true) || IsPluginDevelopmentRawPathForbidden(p, false) {
		return true
	}
	return isSensitivePath(ResolveLongestExistingParent(p), true)
}

// deviceNamespacePath 标记无法归一化的设备命名空间路径。
//
// 未能可靠归一化的命名空间路径一律按敏感路径处理，避免设备别名绕过黑名单匹配。
// 该值不是合法 Windows 路径的形态，故按字面量比较即可，无需解析。
const deviceNamespacePath = "<device-namespace>"

// resolveNamespaceAlias 把 Windows 路径命名空间别名归一化为常规 Win32 路径，供黑名单匹配与工作空间归属判断使用。
//
// 扩展长度前缀 `\\?\`（含 `\\?\UNC\`）与设备命名空间前缀 `\\.\` 经 filepath.Clean 后原样保留，
// 既无法命中按前缀比较的黑名单，也会被文件系统归属判断当作工作空间外的路径，从而绕过敏感路径保护。
// 本机管理共享（`\\localhost\<盘符>$\...` 或 `\\<本机主机名>\<盘符>$\...`）指向本地卷，同样归一化为盘符路径。
//
// 命名空间前缀后只接受绝对盘符路径和完整 UNC 路径，其余形式返回 deviceNamespacePath，由调用方按敏感路径拒绝。
// 先统一斜杠并识别命名空间，再清理路径，避免对象管理器别名被当作普通相对路径参与黑名单匹配。
func resolveNamespaceAlias(p string) string {
	if runtime.GOOS != "windows" || p == "" {
		return p
	}

	p = strings.ReplaceAll(p, "/", `\`)
	for _, prefix := range []string{`\\?`, `\\.`, `\??`} {
		if p != prefix && !strings.HasPrefix(p, prefix+`\`) {
			continue
		}
		if len(p) <= len(prefix)+1 {
			return deviceNamespacePath
		}
		rest := p[len(prefix)+1:]
		switch {
		case len(rest) >= 3 && isASCIILetter(rest[0]) && rest[1] == ':' && rest[2] == '\\':
			p = rest
		case len(rest) >= 4 && strings.EqualFold(rest[:4], `UNC\`):
			// UNC 必须包含有效的主机名和共享名，不能归一化为另一个设备命名空间或相对路径。
			parts := strings.SplitN(rest[4:], `\`, 3)
			if len(parts) < 2 {
				return deviceNamespacePath
			}
			for _, part := range parts[:2] {
				if part == "" || part == "." || part == ".." || strings.ContainsAny(part, `<>:"|?*`) {
					return deviceNamespacePath
				}
			}
			p = `\\` + rest[4:]
		default:
			return deviceNamespacePath
		}
		break
	}

	cleaned := filepath.Clean(p)
	if strings.HasPrefix(cleaned, `\\`) {
		// 仅当主机名是本机且共享名就是盘符时才等价于本地卷，其余 UNC 路径一律按常规路径匹配黑名单
		if drive, prefixLen := localAdminShareDrive(cleaned); drive != "" {
			// 用盘符替换主机名与共享名（形如 `\\主机名\D$`），其余路径保持原样
			rest := cleaned[2+prefixLen:]
			if !strings.HasPrefix(rest, `\`) {
				rest = `\` + rest
			}
			return drive + rest
		}
	}
	return cleaned
}

// localAdminShareDrive 判断 UNC 路径是否指向本机管理共享，是则返回对应的盘符与「主机名\共享名」的长度，否则返回空串。
func localAdminShareDrive(p string) (drive string, prefixLen int) {
	rest := p[2:]
	sep := strings.Index(rest, `\`)
	if sep < 0 {
		return "", 0
	}

	host := rest[:sep]
	rest = rest[sep+1:]
	before, _, ok := strings.Cut(rest, `\`)
	share := rest
	if ok {
		share = before
	}
	if len(share) != 2 || share[1] != '$' || !isASCIILetter(share[0]) {
		return "", 0
	}

	if !strings.EqualFold(host, "localhost") {
		hostname, err := os.Hostname()
		if err != nil || "" == hostname || !strings.EqualFold(host, hostname) {
			return "", 0
		}
	}
	return strings.ToUpper(share[:1]) + ":", sep + 1 + len(share)
}

func isASCIILetter(b byte) bool {
	return 'a' <= b && b <= 'z' || 'A' <= b && b <= 'Z'
}

func isHTMLAssetUserPath(p string) bool {
	for _, root := range []string{os.TempDir(), HomeDir, systemHomeDir} {
		if root == "" {
			continue
		}
		if gulu.File.IsSubPath(root, p) || gulu.File.IsSubPath(ResolveLongestExistingParent(root), p) {
			return true
		}
	}
	return false
}

// sensitiveHomeDotEntries 是家目录下默认敏感的凭据、用户数据与 shell 初始化条目，按名称前缀匹配。
// .env 使用前缀匹配，以覆盖 .env.local、.env.production 等派生文件。
// shell 初始化条目覆盖 bash 与 zsh 的登录、交互及每次启动读取的全部入口，避免只拦住
// .bashrc、.zshrc、.profile 而把同族文件留作持久化入口。
var sensitiveHomeDotEntries = []string{
	".env",
	".ssh", ".config", ".git-credentials", ".netrc", ".pgpass",
	".kube", ".docker", ".gnupg", ".aws", ".azure", ".npmrc", ".pypirc",
	".bashrc", ".bash_profile", ".bash_login", ".profile",
	".zshrc", ".zshenv", ".zprofile", ".zlogin",
	".local", ".mozilla", ".thunderbird",
}

// sensitiveHomeEntry 是家目录下的敏感条目，按名称前缀匹配。
type sensitiveHomeEntry struct {
	name string
	// exemptSystemTemp 表示该条目放行系统临时目录：Windows 的 AppData\Local 下即系统临时目录，
	// 而剪贴板及 HTML 粘贴的本地资源允许取自该目录。
	exemptSystemTemp bool
}

// platformSensitiveHomeEntries 是家目录下按平台附加的敏感条目：macOS 的用户资源库包含钥匙串等凭据，
// Windows 的漫游与本地应用数据包含各类 CLI 与桌面应用的凭据，PowerShell 配置文件在每次会话启动时执行。
var platformSensitiveHomeEntries = map[string][]sensitiveHomeEntry{
	"darwin": {{name: "Library"}},
	"windows": {
		{name: filepath.Join("AppData", "Roaming")},
		{name: filepath.Join("AppData", "Local"), exemptSystemTemp: true},
		// 文档目录可能被重定向到 OneDrive，两种前缀都要覆盖 PowerShell 配置文件。
		{name: filepath.Join("Documents", "WindowsPowerShell")},
		{name: filepath.Join("Documents", "PowerShell")},
		{name: filepath.Join("OneDrive", "Documents", "WindowsPowerShell")},
		{name: filepath.Join("OneDrive", "Documents", "PowerShell")},
	},
}

// isSystemTempPath 判断小写路径是否位于系统临时目录中。
func isSystemTempPath(lowerPath string) bool {
	for _, root := range []string{os.TempDir(), SystemTempDir} {
		if root == "" {
			continue
		}
		root = strings.ToLower(filepath.Clean(root))
		if lowerPath == root || strings.HasPrefix(lowerPath, root+string(filepath.Separator)) {
			return true
		}
	}
	return false
}

// sensitiveHomeDirs 返回敏感路径检查使用的家目录。自定义配置主目录不能使系统用户主目录中的凭据
// 失去保护，主目录自身也可能是别名，因此同时返回其真实路径。
func sensitiveHomeDirs() []string {
	homeDirs := []string{HomeDir}
	if homeDirOverridden && systemHomeDir != "" && systemHomeDir != HomeDir {
		homeDirs = append(homeDirs, systemHomeDir)
		if resolved, err := ResolveRealPath(systemHomeDir); err == nil && resolved != systemHomeDir {
			homeDirs = append(homeDirs, resolved)
		}
	}
	if HomeDir != "" {
		if resolved, err := ResolveRealPath(HomeDir); err == nil && resolved != HomeDir {
			homeDirs = append(homeDirs, resolved)
		}
	}
	return homeDirs
}

// userHomeParents 是各平台用户家目录的父目录。路径比较前已统一为小写，因此这里同样使用小写。
var userHomeParents = []string{"/home", "/users", `c:\users`}

// isForeignUserHomePath 判断小写绝对路径是否位于其他 OS 用户的家目录。家目录父目录下的首个路径段
// 即该用户的家目录名，与内核进程自身的家目录（含系统家目录及其真实路径）不同时视为其他用户。
// 多用户主机、共享服务器与容器挂载宿主机目录时，其他用户家目录中的凭据不属于本工作空间的数据。
func isForeignUserHomePath(lowerPath string) bool {
	homeDirs := sensitiveHomeDirs()
	// 自定义配置主目录不改变内核进程所属的 OS 用户，其系统家目录始终属于自己。
	if "" != systemHomeDir {
		homeDirs = append(homeDirs, systemHomeDir)
		if resolved, err := ResolveRealPath(systemHomeDir); err == nil && resolved != systemHomeDir {
			homeDirs = append(homeDirs, resolved)
		}
	}
	for _, parent := range userHomeParents {
		rest, ok := strings.CutPrefix(lowerPath, parent+string(filepath.Separator))
		if !ok {
			continue
		}
		user, _, _ := strings.Cut(rest, string(filepath.Separator))
		if "" == user {
			return true
		}
		userHome := parent + string(filepath.Separator) + user
		ownHome := false
		for _, homeDir := range homeDirs {
			if "" == homeDir {
				continue
			}
			if strings.EqualFold(strings.ToLower(filepath.Clean(homeDir)), userHome) {
				ownHome = true
				break
			}
		}
		if !ownHome {
			return true
		}
	}
	return false
}

// isSensitivePath 执行敏感性黑名单匹配，必要时解析工作空间路径，但不解析目标路径。
func isSensitivePath(p string, htmlAsset bool) bool {
	p = resolveNamespaceAlias(p)
	if p == deviceNamespacePath {
		return true
	}
	toCheckPathLower := filepath.Clean(strings.ToLower(p))
	toCheckNameLower := filepath.Base(toCheckPathLower)
	workspaceDir := WorkspaceDir
	inWorkspace := gulu.File.IsSubPath(workspaceDir, p)
	if !inWorkspace && workspaceDir != "" {
		// 静态资源使用解析后的真实路径，工作空间也需采用相同形式判断归属及 conf、local、temp 目录。
		// 仅解析工作空间根目录，不能将指向外部敏感文件的资源符号链接视为工作空间内文件。
		if resolved, err := ResolveRealPath(workspaceDir); err == nil && gulu.File.IsSubPath(resolved, p) {
			workspaceDir = resolved
			inWorkspace = true
		}
	}

	// 工作空间和剪贴板引用的用户目录可位于系统目录中，但仍需检查配置、私有临时文件和凭据。
	// iOS 沙箱、macOS 临时目录及 Linux /var/home 均按各自目录边界判断。
	if !inWorkspace && !(htmlAsset && isHTMLAssetUserPath(p)) {
		// 敏感目录前缀（UNIX 风格）
		prefixes := []string{
			"/.",
			"/etc",
			"/root",
			"/var",
			"/proc",
			"/sys",
			"/run",
			"/bin",
			"/boot",
			"/dev",
			"/lib",
			"/srv",
			"/tmp",
			"/usr",
			"/opt",
			"/sbin",
			// 挂载点与外部介质没有必须由内核复制的合法来源，避免把宿主机或其他系统的数据复制进工作空间。
			"/mnt",
			"/media",
			"/snap",
		}
		for _, pre := range prefixes {
			if strings.HasPrefix(toCheckPathLower, pre) {
				return true
			}
		}

		// Windows 常见敏感目录（小写比较）
		winPrefixes := []string{
			`c:\windows\system32`,
			`c:\windows\system`,
		}
		for _, wp := range winPrefixes {
			if strings.HasPrefix(toCheckPathLower, strings.ToLower(wp)) {
				return true
			}
		}

		// Windows 开始启动菜单路径（小写比较）
		startMenuPrefixes := []string{
			strings.ToLower(filepath.Join(os.Getenv("APPDATA"), "Microsoft", "Windows", "Start Menu")),
			strings.ToLower(filepath.Join(os.Getenv("ProgramData"), "Microsoft", "Windows", "Start Menu")),
		}
		for _, sp := range startMenuPrefixes {
			if strings.HasPrefix(toCheckPathLower, sp) {
				return true
			}
		}

		// 其他 OS 用户的家目录同样不属于工作空间外的合法导入来源。逐个家目录列出凭据条目无法覆盖
		// 多用户主机与容器挂载宿主机目录的情况，因此按家目录父目录与内核自身家目录的差异整体拒绝。
		if isForeignUserHomePath(toCheckPathLower) {
			return true
		}
	}

	if isPrivateWorkspacePath(workspaceDir, p) {
		return true
	}

	// 用户家目录下的敏感目录与凭据文件（小写比较）。
	// 覆盖常见凭据 dotfile、dotenv 配置文件与平台应用数据目录，防止接受工作空间外绝对路径的接口
	// 把内核用户家目录下的凭据复制进工作空间后外泄：Git push token、HTTP/API 凭据、Postgres 密码、
	// K8s/Docker/容器仓库配置、GPG 私钥环、云厂商 CLI 凭据、包管理器 token 等。
	homeDirs := sensitiveHomeDirs()
	type homeCheckPath struct {
		lowerPath, workspace string
	}
	homeCheckPaths := []homeCheckPath{{toCheckPathLower, workspaceDir}}
	// 工作空间别名可能位于自定义主目录中，但指向系统主目录中的敏感位置。
	// 只映射工作空间根目录，保留对尚未创建的目标及工作空间内路径的检查。
	if inWorkspace && workspaceDir == WorkspaceDir {
		if resolved, err := ResolveRealPath(workspaceDir); err == nil && resolved != workspaceDir {
			if rel, err := filepath.Rel(workspaceDir, p); err == nil {
				homeCheckPaths = append(homeCheckPaths, homeCheckPath{strings.ToLower(filepath.Join(resolved, rel)), resolved})
			}
		}
	}
	for _, homeDir := range homeDirs {
		for _, name := range sensitiveHomeDotEntries {
			for _, checkPath := range homeCheckPaths {
				if !strings.HasPrefix(checkPath.lowerPath, strings.ToLower(filepath.Join(homeDir, name))) {
					continue
				}
				// 只放行 Linux 用户数据目录下独立工作空间中的资源，不能因工作空间覆盖家目录而放行整个 .local。
				if runtime.GOOS == "linux" && inWorkspace && name == ".local" &&
					strings.HasPrefix(filepath.Clean(checkPath.workspace), filepath.Join(homeDir, ".local", "share")+string(filepath.Separator)) {
					continue
				}
				return true
			}
		}
		// 仅豁免工作空间所在的平台应用数据目录，私有目录和凭据规则仍然生效。
		if inWorkspace {
			continue
		}
		for _, entry := range platformSensitiveHomeEntries[runtime.GOOS] {
			prefix := strings.ToLower(filepath.Join(homeDir, entry.name))
			if !strings.HasPrefix(toCheckPathLower, prefix) {
				continue
			}
			if entry.exemptSystemTemp && isSystemTempPath(toCheckPathLower) {
				continue
			}
			return true
		}
	}

	// 特定的文件名前缀（小写比较）
	namePrefixes := []string{
		strings.ToLower("credentials"),
		strings.ToLower("id_"),
	}
	for _, np := range namePrefixes {
		if strings.HasPrefix(toCheckNameLower, np) {
			return true
		}
	}
	return false
}

func isPrivateWorkspacePath(workspaceDir, p string) bool {
	const sep = string(filepath.Separator)
	clean := filepath.Clean(p)
	rel, err := filepath.Rel(strings.ToLower(workspaceDir), strings.ToLower(clean))
	if err != nil {
		return false
	}
	first, rest, _ := strings.Cut(rel, sep)
	if runtime.GOOS == "windows" {
		// Win32 的尾部点、空格和流名称仍可能引用同一个私有目录。
		first, _, _ = strings.Cut(first, ":")
		first = strings.TrimRight(first, ". ")
	}
	switch first {
	case "conf", "local":
		return true
	case "temp":
		export, descendants, _ := strings.Cut(rest, sep)
		if export != "export" {
			return true
		}
		exportDir := filepath.Join(workspaceDir, "temp", "export")
		if clean == exportDir || strings.HasPrefix(clean, exportDir+sep) {
			return false
		}
		// 大小写规则取决于实际卷及目录。只有两种拼写指向同一导出目录时才放行。
		candidate := clean
		if descendants != "" {
			for range strings.SplitSeq(descendants, sep) {
				candidate = filepath.Dir(candidate)
			}
		}
		expected, err := os.Stat(exportDir)
		if err != nil || !expected.IsDir() {
			return true
		}
		actual, err := os.Stat(candidate)
		return err != nil || !os.SameFile(expected, actual)
	}
	return false
}

// ResolveLongestExistingParent 解析 absPath 中最长已存在部分的符号链接或目录联接，拼回剩余路径。
// 例如 absPath = /workspace/data/link/newdir/file，其中 /workspace/data/link 是指向
// /workspace/data/<encBoxID>/ 的 symlink，newdir/file 尚不存在：
// 返回 /workspace/data/<encBoxID>/newdir/file。
func ResolveLongestExistingParent(absPath string) string {
	cleaned := filepath.Clean(absPath)
	dir := cleaned
	for {
		if _, err := os.Lstat(dir); err == nil {
			break
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			return cleaned
		}
		dir = parent
	}
	if dir == cleaned {
		if resolved, err := ResolveRealPath(cleaned); err == nil {
			return resolved
		}
		return cleaned
	}
	if dir == "/" || dir == "." {
		return cleaned
	}
	resolvedDir, err := ResolveRealPath(dir)
	if err != nil {
		return cleaned
	}
	remaining := strings.TrimPrefix(cleaned, dir)
	return resolvedDir + remaining
}
