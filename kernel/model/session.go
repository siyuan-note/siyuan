// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"bytes"
	"image/color"
	"io"
	"net/http"
	"net/url"
	"os"
	"runtime/debug"
	"strconv"
	"strings"
	"sync"
	"time"

	ginSessions "github.com/gin-contrib/sessions"
	"github.com/gin-gonic/gin"
	"github.com/gorilla/websocket"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/util"
	"github.com/steambap/captcha"
)

var (
	BasicAuthHeaderKey   = "WWW-Authenticate"
	BasicAuthHeaderValue = "Basic realm=\"SiYuan Authorization Require\", charset=\"UTF-8\""
)

func LogoutAuth(c *gin.Context, request apicontract.EmptyRequest) (ret apicontract.Response[apicontract.Null]) {
	ret = apicontract.Success(apicontract.Null{})

	if !IsAccessAuthRequired() {
		ret = apicontract.FailureWithTimeout[apicontract.Null](-1, Conf.Language(86), 5000)
		return
	}

	session := util.GetSession(c)
	workspaceSession := util.GetWorkspaceSession(session)
	// 只有此前已认证的会话才广播登出，未认证请求不得迫使其他客户端重新认证
	// https://github.com/siyuan-note/siyuan/security/advisories/GHSA-4w2q-xjc2-gwvv
	revoked := false
	if IsWorkspaceSessionAuthenticated(workspaceSession) {
		var err error
		revoked, err = revokedWorkspaceSessions.revoke(authRevocationPath(), workspaceSessionRevocationKey(workspaceSession), time.Now())
		if err != nil {
			logging.LogErrorf("revoke authentication session failed: %s", err)
			return apicontract.Failure[apicontract.Null](1, Conf.Language(258))
		}
		if revoked {
			defer util.CloseInvalidPushChannels()
		}
	}
	util.RemoveWorkspaceSession(session)
	if err := session.Save(c); err != nil {
		logging.LogError("saves session failed: " + err.Error())
		session.Clear(c)
		ret = apicontract.Failure[apicontract.Null](1, Conf.Language(258))
		return
	}

	if revoked {
		util.BroadcastByType("main", "logoutAuth", 0, "", nil)
	}
	return
}

func LoginAuth(c *gin.Context, request apicontract.SystemLoginAuthRequest) (ret apicontract.Response[apicontract.Null]) {
	ret = apicontract.Success(apicontract.Null{})

	throttleKey := "login-auth:" + c.ClientIP()
	if retryAfter := util.AuthThrottleCheck(throttleKey); retryAfter > 0 {
		return loginAuthThrottled(c, retryAfter)
	}

	session := util.GetSession(c)
	workspaceSession := util.GetWorkspaceSession(session)
	if util.NeedCaptcha() {
		if request.CaptchaError() != nil {
			return apicontract.Failure[apicontract.Null](-1, request.CaptchaError().Error())
		}
		if request.Captcha == "" {
			ret = apicontract.Failure[apicontract.Null](1, Conf.Language(21))
			logging.LogWarnf("invalid captcha")
			return
		}

		// 挑战在服务端一次性消费，旧签名 Cookie 重放时挑战已不存在
		// https://github.com/siyuan-note/siyuan/security/advisories/GHSA-23g4-vqq8-5764
		if !util.ConsumeCaptchaChallenge(workspaceSession.CaptchaID, request.Captcha) {
			ret = apicontract.Failure[apicontract.Null](1, Conf.Language(22))
			logging.LogWarnf("invalid captcha")

			workspaceSession.CaptchaID = ""
			if err := session.Save(c); err != nil {
				logging.LogError("save session failed: " + err.Error())
				session.Clear(c)
				ret = apicontract.Failure[apicontract.Null](1, Conf.Language(258))
				return
			}
			return
		}
		workspaceSession.CaptchaID = ""
	}

	if request.AuthCodeError() != nil {
		return apicontract.Failure[apicontract.Null](-1, request.AuthCodeError().Error())
	}
	authCode := request.AuthCode
	authCode = util.RemoveInvalid(authCode)
	authCode = strings.TrimSpace(authCode)

	matched, retryAfter := util.AuthThrottleVerify(throttleKey, func() bool {
		current := CurrentAccessAuthCode()
		return current != "" && util.AuthCodeEquals(current, authCode)
	})
	if retryAfter > 0 {
		return loginAuthThrottled(c, retryAfter)
	}
	if !matched {
		code := -1
		logging.LogWarnf("invalid auth code [ip=%s]", util.GetRemoteAddr(c.Request))

		workspaceSession.CaptchaID = ""
		if util.RecordWrongAccessCode() {
			code = 1 // 需要渲染验证码
		}

		if err := session.Save(c); err != nil {
			logging.LogError("save session failed: " + err.Error())
			session.Clear(c)
			ret = apicontract.Failure[apicontract.Null](1, Conf.Language(258))
			return
		}
		return apicontract.Failure[apicontract.Null](code, Conf.Language(83))
	}

	workspaceSession.AuthSessionID = ""
	SetAccessCodeSession(workspaceSession, authCode)
	workspaceSession.OIDCSessionVersion = ""
	BindDesktopSession(c, workspaceSession, request.RememberMe)
	util.ResetWrongAccessCode()
	workspaceSession.CaptchaID = ""

	maxAge := 0 // Default session expiration (browser session)
	if request.RememberMe {
		// Add a 'Remember me' checkbox when logging in to save a session https://github.com/siyuan-note/siyuan/pull/14964
		maxAge = 60 * 60 * 24 * 30 // 30 days
	}
	ginSessions.Default(c).Options(ginSessions.Options{
		Path: "/",
		// 按当前连接是否为 TLS 标记 Secure；固定端口反代的明文连接不得标记，
		// 否则浏览器不会在明文的 6806 端口上回传该 Cookie。
		// https://github.com/siyuan-note/siyuan/security/advisories/GHSA-hpj5-f7cj-vvwr
		Secure:   util.SSL || util.IsTLSRequest(c.Request),
		MaxAge:   maxAge,
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
	})

	logging.LogInfof("auth success [ip=%s, maxAge=%d]", util.GetRemoteAddr(c.Request), maxAge)
	if err := session.Save(c); err != nil {
		logging.LogError("save session failed: " + err.Error())
		session.Clear(c)
		ret = apicontract.Failure[apicontract.Null](1, Conf.Language(258))
		return
	}

	util.BroadcastByType("auth", "loginAuth", 0, "", nil)
	return
}

func loginAuthThrottled(c *gin.Context, retryAfter int) apicontract.Response[apicontract.Null] {
	c.Header("Retry-After", strconv.Itoa(retryAfter))
	return apicontract.Failure[apicontract.Null](-1, Conf.Language(354))
}

func GetCaptcha(c *gin.Context, request apicontract.EmptyRequest) apicontract.Response[apicontract.BinaryContent] {
	c.Header("Cache-Control", "private, no-store")
	img, err := captcha.New(100, 26, func(options *captcha.Options) {
		options.CharPreset = "ABCDEFGHKLMNPQRSTUVWXYZ23456789"
		options.Noise = 0.5
		options.CurveNumber = 0
		options.BackgroundColor = color.White
	})
	if err != nil {
		logging.LogError("generates captcha failed: " + err.Error())
		return apicontract.EmptyHTTPResponse[apicontract.BinaryContent](http.StatusInternalServerError)
	}

	session := util.GetSession(c)
	workspaceSession := util.GetWorkspaceSession(session)
	captchaID := util.NewCaptchaChallenge(img.Text, c.ClientIP(), workspaceSession.CaptchaID)
	if "" == captchaID {
		return apicontract.EmptyHTTPResponse[apicontract.BinaryContent](http.StatusInternalServerError)
	}
	var data bytes.Buffer
	if err = img.WriteImage(&data); err != nil {
		util.DiscardCaptchaChallenge(captchaID)
		logging.LogErrorf("writes captcha image failed: %v", err)
		return apicontract.EmptyHTTPResponse[apicontract.BinaryContent](http.StatusInternalServerError)
	}
	workspaceSession.CaptchaID = captchaID
	if err = session.Save(c); err != nil {
		util.DiscardCaptchaChallenge(captchaID)
		logging.LogError("save session failed: " + err.Error())
		return apicontract.EmptyHTTPResponse[apicontract.BinaryContent](http.StatusInternalServerError)
	}
	return apicontract.SuccessHTTPContent(http.StatusOK, "image/png", data.Bytes())
}

// PluginServiceTransport 让插件服务分发和写入准入使用相同的长连接判定，普通 HTTP 请求仍需全程持锁。
func PluginServiceTransport(c *gin.Context) (isWebSocket, isSSE bool) {
	return c.IsWebsocket(), c.GetHeader("Accept") == "text/event-stream"
}

func CheckReadonly(c *gin.Context) {
	if util.ReadOnly || IsReadOnlyRoleContext(c) {
		result := util.NewResult()
		result.Code = -1
		result.Msg = Conf.Language(34)
		result.Data = map[string]any{"closeTimeout": 5000}
		c.JSON(http.StatusOK, result)
		c.Abort()
		return
	}
	// 导入提交期间暂停其他写接口，避免已确认的磁盘快照被并发请求修改。
	if c.Request.URL.Path != "/api/import/commitDataImport" && c.Request.URL.Path != "/api/import/prepareDataImport" {
		if !dataImportAccess.TryRLock() {
			if IsSyncCheckoutApplying() {
				result := util.NewResult()
				result.Code, result.Msg = -1, Conf.Language(436)
				result.Data = map[string]any{"closeTimeout": 5000}
				c.JSON(http.StatusOK, result)
				c.Abort()
				return
			}
			dataImportAccess.RLock()
		}
		released := false
		release := func() {
			if !released {
				dataImportAccess.RUnlock()
				released = true
			}
		}
		defer release()
		if err := checkDataImportRecovery(); err != nil {
			result := util.NewResult()
			result.Code, result.Msg = -1, err.Error()
			c.JSON(http.StatusOK, result)
			c.Abort()
			return
		}
		// 同步控制和来源配置在准备落盘时取得独占写准入，MCP 在实际工具调用期间取得读租约。
		switch c.Request.URL.Path {
		case "/api/sync/performSync", "/api/sync/performBootSync", "/api/sync/getSyncSourceState",
			"/api/sync/setCloudSyncDir", "/api/sync/removeCloudSyncDir", "/api/sync/setSyncProvider",
			"/api/sync/setSyncProviderS3", "/api/sync/setSyncProviderWebDAV", "/api/sync/setSyncProviderLocal",
			"/api/sync/importSyncProviderS3", "/api/sync/importSyncProviderWebDAV", "/api/sync/clearSyncProviderConfig",
			"/api/notebook/enableEncryptedNotebooks", "/mcp":
			release()
		}
		// 插件长连接仍做只读及恢复检查，实际 RPC 方法和异步存储写入单独取得读租约。
		switch c.FullPath() {
		case "/ws/plugin/rpc", "/ws/plugin/rpc/:name":
			release()
		case apicontract.PluginPrivateService.Definition().Path:
			if ws, sse := PluginServiceTransport(c); ws || sse {
				release()
			}
		}
		c.Next()
	}
}

func CheckAuth(c *gin.Context) {
	// 已通过 JWT 认证
	if role := GetGinContextRole(c); IsValidRole(role, []Role{
		RoleAdministrator,
		RoleEditor,
		RoleReader,
	}) {
		c.Next()
		return
	}

	// 通过 API token (header: Authorization)
	if authHeader := c.GetHeader("Authorization"); "" != authHeader {
		var token string
		if after, ok := strings.CutPrefix(authHeader, "Token "); ok {
			token = after
		} else if after, ok := strings.CutPrefix(authHeader, "token "); ok {
			token = after
		} else if after, ok := strings.CutPrefix(authHeader, "Bearer "); ok {
			token = after
		} else if after, ok := strings.CutPrefix(authHeader, "bearer "); ok {
			token = after
		}

		if authByAPIToken(c, "header: Authorization", token) {
			return
		}
	}

	// 通过 API token (query-params: token)
	if authByAPIToken(c, "query: token", c.Query("token")) {
		return
	}

	//logging.LogInfof("check auth for [%s]", c.Request.RequestURI)
	localhost := IsLocalRequest(c)

	// 未设置锁屏密码
	if !IsAccessAuthRequired() {
		// Skip the empty access authorization code check https://github.com/siyuan-note/siyuan/issues/9709
		if util.SiYuanAccessAuthCodeBypass {
			c.Set(RoleContextKey, RoleAdministrator)
			c.Next()
			return
		}

		// 浏览器标记的跨站请求直接拒绝，防止跨站 GET 导航不带 Origin 时绕过校验
		// https://github.com/siyuan-note/siyuan/security/advisories/GHSA-2w6q-wgc8-q743
		if util.IsCrossSiteFetchSite(c.GetHeader("Sec-Fetch-Site")) {
			c.JSON(http.StatusUnauthorized, map[string]any{"code": -1, "msg": Conf.Language(378)})
			c.Abort()
			return
		}

		// Authenticate requests with the Origin header other than 127.0.0.1 https://github.com/siyuan-note/siyuan/issues/9180
		if !localhost || !isLocalHostRequestAllowed(c) {
			c.JSON(http.StatusUnauthorized, map[string]any{"code": -1, "msg": Conf.Language(469)})
			c.Abort()
			return
		}

		c.Set(RoleContextKey, RoleAdministrator)
		c.Next()
		return
	}

	// 放过 /appearance/ 等（不要扩大到 /stage/ 否则鉴权会有问题）
	if strings.HasPrefix(c.Request.RequestURI, "/appearance/") ||
		strings.HasPrefix(c.Request.RequestURI, "/stage/build/export/") ||
		strings.HasPrefix(c.Request.RequestURI, "/stage/protyle/") {
		c.Next()
		return
	}

	if localhost {
		// 校验浏览器来源，防止恶意网页借助受害者浏览器作为环回客户端绕过锁屏鉴权
		// https://github.com/siyuan-note/siyuan/security/advisories/GHSA-9gpj-3rm3-x42m
		if util.IsCrossSiteFetchSite(c.GetHeader("Sec-Fetch-Site")) && !util.IsSessionOriginAllowedRequest(c.Request) {
			logging.LogWarnf("invalid local host pass-through request [ip=%s, origin=%s, host=%s, uri=%s]",
				c.ClientIP(), c.GetHeader("Origin"), c.Request.Host, c.Request.RequestURI)
			c.JSON(http.StatusUnauthorized, map[string]any{"code": -1, "msg": "Auth failed: invalid request origin"})
			c.Abort()
			return
		}
	}

	// 仅对可信本机来源免认证放行，其他来源继续校验会话或密码，兼容经环回地址转发的远程访问。
	if localhost && isLocalHostRequestAllowed(c) {
		if strings.HasPrefix(c.Request.RequestURI, "/assets/") || strings.HasPrefix(c.Request.RequestURI, "/export/") {
			c.Set(RoleContextKey, RoleAdministrator)
			c.Next()
			return
		}
		if strings.HasPrefix(c.Request.RequestURI, "/api/system/exit") ||
			strings.HasPrefix(c.Request.RequestURI, "/api/system/uiproc") {
			c.Set(RoleContextKey, RoleAdministrator)
			c.Next()
			return
		}
		if strings.HasPrefix(c.Request.RequestURI, "/api/system/getNetwork") || strings.HasPrefix(c.Request.RequestURI, "/api/system/getWorkspaceInfo") {
			c.Set(RoleContextKey, RoleAdministrator)
			c.Next()
			return
		}
		if strings.HasPrefix(c.Request.RequestURI, "/api/sync/performSync") {
			if util.IsMobileContainer() {
				c.Set(RoleContextKey, RoleAdministrator)
				c.Next()
				return
			}
		}
	}

	// 通过 Cookie
	session := util.GetSession(c)
	workspaceSession := util.GetWorkspaceSession(session)
	if IsWorkspaceSessionAuthenticated(workspaceSession) {
		// 校验 Origin 防止跨站请求伪造 https://github.com/siyuan-note/siyuan/security/advisories/GHSA-hhm2-g993-p656
		// 同时拒绝浏览器标记的跨站请求，防止跨站 GET 导航不带 Origin 时绕过校验
		// https://github.com/siyuan-note/siyuan/security/advisories/GHSA-2w6q-wgc8-q743
		if !util.IsSessionOriginAllowedRequest(c.Request) {
			logging.LogWarnf("invalid session request origin [origin=%s, fetch-site=%s, ip=%s]",
				c.GetHeader("Origin"), c.GetHeader("Sec-Fetch-Site"), c.ClientIP())
			c.JSON(http.StatusUnauthorized, map[string]any{"code": -1, "msg": "Auth failed: invalid request origin"})
			c.Abort()
			return
		}
		c.Set(RoleContextKey, RoleAdministrator)
		c.Next()
		return
	}

	// 通过 BasicAuth (header: Authorization)
	if CurrentAccessAuthCode() != "" {
		if username, password, ok := c.Request.BasicAuth(); ok {
			// 使用锁屏密码作为密码
			ip := c.ClientIP()
			throttleKey := "workspace-basic:" + ip
			if retryAfter := util.AuthThrottleCheck(throttleKey); 0 < retryAfter {
				// 锁定期间持续记录失败，防止暴力破解 https://github.com/siyuan-note/siyuan/security/advisories/GHSA-w3xh-mmmh-r54v
				util.AuthThrottleFail(throttleKey)
				c.Header("Retry-After", strconv.Itoa(retryAfter))
				c.JSON(http.StatusTooManyRequests, map[string]any{"code": -1, "msg": Conf.Language(354)})
				c.Abort()
				return
			}
			accessCode := CurrentAccessAuthCode()
			if accessCode != "" && util.WorkspaceName == username && util.AuthCodeEquals(accessCode, password) {
				// 浏览器可能自动附带缓存的 HTTP Basic 凭据，仍须校验请求来源。
				// 不携带 Origin 和 Fetch Metadata 的普通接口客户端保持兼容。
				if !util.IsSessionOriginAllowedRequest(c.Request) {
					logging.LogWarnf("invalid Basic auth request origin [origin=%s, fetch-site=%s, ip=%s]",
						c.GetHeader("Origin"), c.GetHeader("Sec-Fetch-Site"), c.ClientIP())
					c.JSON(http.StatusUnauthorized, map[string]any{"code": -1, "msg": "Auth failed: invalid request origin"})
					c.Abort()
					return
				}
				util.AuthThrottleReset(throttleKey)
				c.Set(RoleContextKey, RoleAdministrator)
				c.Next()
				return
			}
			logging.LogWarnf("invalid auth code [ip=%s]", ip)
			util.AuthThrottleFail(throttleKey)
		}
	}

	// WebDAV BasicAuth Authenticate
	if strings.HasPrefix(c.Request.RequestURI, "/webdav") ||
		strings.HasPrefix(c.Request.RequestURI, "/caldav") ||
		strings.HasPrefix(c.Request.RequestURI, "/carddav") {
		c.Header(BasicAuthHeaderKey, BasicAuthHeaderValue)
		c.AbortWithStatus(http.StatusUnauthorized)
		return
	}

	// 跳过访问授权页
	if "/check-auth" == c.Request.URL.Path {
		c.Next()
		return
	}

	if !IsWorkspaceSessionAuthenticated(workspaceSession) {
		userAgentHeader := c.GetHeader("User-Agent")
		if strings.HasPrefix(userAgentHeader, "SiYuan/") || strings.HasPrefix(userAgentHeader, "Mozilla/") {
			if "GET" != c.Request.Method || c.IsWebsocket() {
				c.JSON(http.StatusUnauthorized, map[string]any{"code": -1, "msg": Conf.Language(156)})
				c.Abort()
				return
			}

			location := url.URL{}
			queryParams := url.Values{}
			queryParams.Set("to", c.Request.URL.String())
			location.RawQuery = queryParams.Encode()
			location.Path = "/check-auth"

			c.Redirect(http.StatusFound, location.String())
			c.Abort()
			return
		}

		c.JSON(http.StatusUnauthorized, map[string]any{"code": -1, "msg": "Auth failed [session]"})
		c.Abort()
		return
	}

	c.Set(RoleContextKey, RoleAdministrator)
	c.Next()
}

func apiTokenThrottleKey(ip string) string {
	return "api-token:" + ip
}

// authByAPIToken 校验 API token，成功时赋予管理员角色并返回 true；
// 校验失败或触发限流时直接结束请求并返回 true，token 为空时不处理并返回 false。
func authByAPIToken(c *gin.Context, source, token string) (handled bool) {
	if "" == token {
		return
	}

	ip := c.ClientIP()
	throttleKey := apiTokenThrottleKey(ip)
	if retryAfter := util.AuthThrottleCheck(throttleKey); 0 < retryAfter {
		// 锁定期间持续记录失败，防止暴力破解 https://github.com/siyuan-note/siyuan/security/advisories/GHSA-m6w6-p7pc-fpg2
		util.AuthThrottleFail(throttleKey)
		c.Header("Retry-After", strconv.Itoa(retryAfter))
		c.JSON(http.StatusTooManyRequests, map[string]any{"code": -1, "msg": Conf.Language(354)})
		c.Abort()
		return true
	}
	if util.AuthCodeEquals(Conf.Api.Load().Token, token) {
		util.AuthThrottleReset(throttleKey)
		c.Set(RoleContextKey, RoleAdministrator)
		c.Next()
		return true
	}
	logging.LogWarnf("invalid api token [ip=%s]", ip)
	util.AuthThrottleFail(throttleKey)
	c.JSON(http.StatusUnauthorized, map[string]any{"code": -1, "msg": "Auth failed [" + source + "]"})
	c.Abort()
	return true
}

// IsLocalRequest 判断请求是否由本机客户端直接发起或经内置 fixed-port 代理转发。
func IsLocalRequest(c *gin.Context) bool {
	if !util.IsLocalHost(c.Request.RemoteAddr) {
		return false
	}

	// 内置 fixed-port 代理会覆盖标记并追加真实客户端地址，仍需校验解析出的客户端为环回地址。
	if util.IsLocalProxyRequest(c.Request) {
		return util.IsLocalHostname(c.ClientIP())
	}

	// 第三方反向代理可能原样转发调用方伪造的转发头，带这类头的请求不能按本机请求放行。
	// https://github.com/siyuan-note/siyuan/security/advisories/GHSA-gmcm-mggw-8759
	if util.HasForwardedHeaders(c.Request) {
		return false
	}
	return true
}

// isLocalHostRequestAllowed 判断本机放行请求是否可信任：
// 要求 clientIP/host/origin/forwardedHost 均为本机地址，防止恶意网页借助受害者浏览器
// 作为环回客户端绕过鉴权（DNS 重绑定场景通过 Host 校验兜底）
// https://github.com/siyuan-note/siyuan/security/advisories/GHSA-9gpj-3rm3-x42m
func isLocalHostRequestAllowed(c *gin.Context) bool {
	clientIP := c.ClientIP()
	host := c.Request.Host
	origin := c.GetHeader("Origin")
	forwardedHost := c.GetHeader("X-Forwarded-Host")
	return ("" == clientIP || util.IsLocalHostname(clientIP)) &&
		("" == host || util.IsLocalHost(host)) &&
		("" == origin || util.IsLocalOrigin(origin)) &&
		("" == forwardedHost || util.IsLocalHost(forwardedHost))
}

func CheckAdminRole(c *gin.Context) {
	if IsAdminRoleContext(c) {
		c.Next()
	} else {
		c.AbortWithStatus(http.StatusForbidden)
	}
}

var timingAPIs = map[string]int{
	"/api/search/fullTextSearchBlock": 200, // Monitor the search performance and suggest solutions https://github.com/siyuan-note/siyuan/issues/7873
}

func Timing(c *gin.Context) {
	p := c.Request.URL.Path
	tip, ok := timingAPIs[p]
	if !ok {
		c.Next()
		return
	}

	timing := 15 * 1000
	if timingEnv := os.Getenv("SIYUAN_PERFORMANCE_TIMING"); "" != timingEnv {
		val, err := strconv.Atoi(timingEnv)
		if err == nil {
			timing = val
		}
	}

	now := time.Now().UnixMilli()
	c.Next()
	elapsed := int(time.Now().UnixMilli() - now)
	if timing < elapsed {
		logging.LogWarnf("[%s] elapsed [%dms]", p, elapsed)
		util.PushMsg(Conf.Language(tip), 7000)
	}
}

func Recover(c *gin.Context) {
	defer func() {
		failure := recover()
		if failure == nil {
			return
		}
		if failure == http.ErrAbortHandler {
			panic(failure) // 处理函数要求断开连接，由 net/http 完成
		}
		logging.LogErrorf("PANIC RECOVERED: %v\n%s", failure, debug.Stack())
	}()
	c.Next()
}

// Activity 记录用户写操作时间，用于 AutoFixIndex 的空闲判断。
// 只认会产生数据变更的事务类请求（/api/transactions*），因为只有写操作才会引入索引不一致；
// 读操作和前端定时轮询（如 /api/ai/embeddingStat）不计入，避免 SiYuan 开着却不操作时被判为活跃。
func Activity(c *gin.Context) {
	if strings.HasPrefix(c.Request.URL.Path, "/api/transactions") {
		util.RefreshActivity()
	}
	c.Next()
}

var (
	requestingLock    = sync.Mutex{}
	requesting        = map[string]*sync.Mutex{}
	jsonRequestRoutes = func() map[string]bool {
		routes := map[string]bool{}
		for _, definition := range apicontract.Definitions() {
			switch definition.Body {
			case apicontract.JSONBody, apicontract.StructJSONBody, apicontract.LegacyOptionalBody:
				for _, method := range definition.Methods {
					routes[method+" "+definition.Path] = true
				}
			}
		}
		return routes
	}()
)

const requestConcurrencyKey = "siyuan-request-concurrency"

type requestConcurrency struct {
	mutex  *sync.Mutex
	locked bool
}

// LockRequestAfterDecode 接收剩余请求体后串行执行业务，避免排队请求占满 HTTP/2 连接接收窗口。
// JSON 尾部数据沿用解码器的忽略语义；锁由外层中间件在响应和租约清理完成后释放。
func LockRequestAfterDecode(c *gin.Context) error {
	value, ok := c.Get(requestConcurrencyKey)
	if !ok {
		return nil
	}
	state := value.(*requestConcurrency)
	if c.Request.Body != nil {
		if _, err := io.Copy(io.Discard, c.Request.Body); err != nil {
			return err
		}
	}
	if err := c.Request.Context().Err(); err != nil {
		return err
	}
	state.mutex.Lock()
	state.locked = true
	return c.Request.Context().Err()
}

func ControlConcurrency(c *gin.Context) {
	if websocket.IsWebSocketUpgrade(c.Request) {
		c.Next()
		return
	}

	reqPath := c.Request.URL.Path

	// 插件 RPC 独立调用；日记创建使用内部身份锁，联网确认期间不能持有接口写入锁。
	if reqPath == "/api/plugin/rpc" || reqPath == "/api/filetree/createDailyNote" {
		c.Next()
		return
	}

	// 文件上传在表单接收完成后由处理函数串行写入，避免等待锁的上传占满 HTTP/2 接收窗口。
	if reqPath == "/api/file/putFile" {
		c.Next()
		return
	}

	// Improve the concurrency of the kernel data reading interfaces https://github.com/siyuan-note/siyuan/issues/10149
	if strings.HasPrefix(reqPath, "/stage/") ||
		strings.HasPrefix(reqPath, "/assets/") ||
		strings.HasPrefix(reqPath, "/emojis/") ||
		strings.HasPrefix(reqPath, "/plugins/") ||
		strings.HasPrefix(reqPath, "/public/") ||
		strings.HasPrefix(reqPath, "/snippets/") ||
		strings.HasPrefix(reqPath, "/templates/") ||
		strings.HasPrefix(reqPath, "/widgets/") ||
		strings.HasPrefix(reqPath, "/appearance/") ||
		strings.HasPrefix(reqPath, "/export/") ||
		strings.HasPrefix(reqPath, "/history/") ||
		strings.HasPrefix(reqPath, "/api/query/") ||
		strings.HasPrefix(reqPath, "/api/search/") ||
		strings.HasPrefix(reqPath, "/api/network/") ||
		strings.HasPrefix(reqPath, "/api/broadcast/") ||
		strings.HasPrefix(reqPath, "/api/ai/") ||
		strings.HasPrefix(reqPath, "/es/") ||
		strings.HasPrefix(reqPath, "/mcp") {
		c.Next()
		return
	}

	parts := strings.Split(reqPath, "/")
	function := parts[len(parts)-1]
	if strings.HasPrefix(function, "get") ||
		strings.HasPrefix(function, "list") ||
		strings.HasPrefix(function, "search") ||
		strings.HasPrefix(function, "render") ||
		strings.HasPrefix(function, "ls") {
		c.Next()
		return
	}

	// 仅对已注册的静态 /api/ 路径做并发控制：路由表有限，requesting map 不会无界增长；
	// 未知路径与带参数通配路由直接放行 https://github.com/siyuan-note/siyuan/security/advisories/GHSA-p59v-3q54-qq55
	if !strings.HasPrefix(reqPath, "/api/") ||
		"" == c.FullPath() ||
		strings.ContainsAny(c.FullPath(), ":*") {
		c.Next()
		return
	}

	requestingLock.Lock()
	mutex := requesting[reqPath]
	if nil == mutex {
		mutex = &sync.Mutex{}
		requesting[reqPath] = mutex
	}
	requestingLock.Unlock()

	if jsonRequestRoutes[c.Request.Method+" "+c.FullPath()] || jsonRequestRoutes["ANY "+c.FullPath()] {
		// 契约入口先完成鉴权和 JSON 解码，再申请本接口的写入锁。
		state := &requestConcurrency{mutex: mutex}
		c.Set(requestConcurrencyKey, state)
		defer func() {
			if state.locked {
				mutex.Unlock()
			}
		}()
		c.Next()
		return
	}

	mutex.Lock()
	defer mutex.Unlock()
	c.Next()
}
