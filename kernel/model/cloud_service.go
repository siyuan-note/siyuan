// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/88250/gulu"
	"github.com/88250/lute/parse"
	"github.com/siyuan-note/httpclient"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/task"
	"github.com/siyuan-note/siyuan/kernel/util"
)

var ErrFailedToConnectCloudServer = errors.New("failed to connect cloud server")

var (
	shorthandAudioPattern = regexp.MustCompile("<audio.*>.*</audio>")
	shorthandVideoPattern = regexp.MustCompile("<video.*>.*</video>")
	shorthandFilePattern  = regexp.MustCompile(`\[文件\]\(.*\)`)
)

func CloudChatGPT(msg string, contextMsgs []string) (ret string, stop bool, err error) {
	user := Conf.GetUser()
	if nil == user {
		return
	}
	invalidUser := cloudAccountAuthFailureHandler(user.UserToken)

	payload := map[string]any{}
	var messages []map[string]any
	for _, contextMsg := range contextMsgs {
		messages = append(messages, map[string]any{
			"role":    "user",
			"content": contextMsg,
		})
	}
	messages = append(messages, map[string]any{
		"role":    "user",
		"content": msg,
	})
	payload["messages"] = messages

	requestResult := gulu.Ret.NewResult()
	request := httpclient.NewCloudRequest30s()
	resp, err := request.
		SetSuccessResult(requestResult).
		SetCookies(&http.Cookie{Name: "symphony", Value: user.UserToken}).
		SetBody(payload).
		Post(util.GetCloudServer() + "/apis/siyuan/ai/chatGPT")
	if err != nil {
		logging.LogErrorf("chat gpt failed: %s", err)
		err = ErrFailedToConnectCloudServer
		return
	}
	if http.StatusUnauthorized == resp.StatusCode {
		invalidUser()
		return "", true, errors.New(Conf.Language(31))
	}
	if http.StatusOK != resp.StatusCode {
		return "", true, ErrFailedToConnectCloudServer
	}
	if 0 != requestResult.Code {
		err = errors.New(requestResult.Msg)
		stop = true
		return
	}

	data := requestResult.Data.(map[string]any)
	choices := data["choices"].([]any)
	if 1 > len(choices) {
		stop = true
		return
	}
	choice := choices[0].(map[string]any)
	message := choice["message"].(map[string]any)
	ret = message["content"].(string)

	if nil != choice["finish_reason"] {
		finishReason := choice["finish_reason"].(string)
		if "length" == finishReason {
			stop = false
		} else {
			stop = true
		}
	} else {
		stop = true
	}
	return
}

func StartFreeTrial() (err error) {
	user := Conf.GetUser()
	if user == nil {
		return errors.New(Conf.Language(31))
	}
	invalidUser := cloudAccountAuthFailureHandler(user.UserToken)
	requestResult := gulu.Ret.NewResult()
	request := httpclient.NewCloudRequest30s()
	resp, err := request.
		SetSuccessResult(requestResult).
		SetCookies(&http.Cookie{Name: "symphony", Value: user.UserToken}).
		Post(util.GetCloudServer() + "/apis/siyuan/user/startFreeTrial")
	if err != nil {
		logging.LogErrorf("start free trial failed: %s", err)
		return ErrFailedToConnectCloudServer
	}
	if http.StatusUnauthorized == resp.StatusCode {
		invalidUser()
		return errors.New(Conf.Language(31))
	}
	if http.StatusOK != resp.StatusCode {
		logging.LogErrorf("start free trial failed: %d", resp.StatusCode)
		return ErrFailedToConnectCloudServer
	}
	if -2 == requestResult.Code { // 已经试用订阅过
		return errors.New(Conf.Language(298))
	}
	if 0 != requestResult.Code {
		return errors.New(requestResult.Msg)
	}
	return
}

func DeactivateUser() (err error) {
	release := lockAssetSourceChange()
	defer release()
	if Conf.Sync.Load().Provider == conf.ProviderSiYuan {
		if err = requireCompleteAssetDownloads(); err != nil {
			return
		}
	}
	user := Conf.GetUser()
	if user == nil {
		return errors.New(Conf.Language(31))
	}
	invalidUser := cloudAccountAuthFailureHandler(user.UserToken)
	requestResult := gulu.Ret.NewResult()
	request := httpclient.NewCloudRequest30s()
	resp, err := request.
		SetSuccessResult(requestResult).
		SetCookies(&http.Cookie{Name: "symphony", Value: user.UserToken}).
		Post(util.GetCloudServer() + "/apis/siyuan/user/deactivate")
	if err != nil {
		logging.LogErrorf("deactivate user failed: %s", err)
		return ErrFailedToConnectCloudServer
	}

	if http.StatusUnauthorized == resp.StatusCode {
		invalidUser()
		err = errors.New(Conf.Language(31))
		return
	}
	if http.StatusOK != resp.StatusCode {
		err = ErrFailedToConnectCloudServer
		return
	}

	if 0 != requestResult.Code {
		logging.LogErrorf("deactivate user failed: %s", requestResult.Msg)
		return errors.New(requestResult.Msg)
	}
	return
}

func SetCloudBlockReminder(id, data string, timed int64) (err error) {
	user := Conf.GetUser()
	if user == nil {
		return errors.New(Conf.Language(31))
	}
	invalidUser := cloudAccountAuthFailureHandler(user.UserToken)
	requestResult := gulu.Ret.NewResult()
	payload := map[string]any{"dataId": id, "data": data, "timed": timed}
	request := httpclient.NewCloudRequest30s()
	resp, err := request.
		SetSuccessResult(requestResult).
		SetBody(payload).
		SetCookies(&http.Cookie{Name: "symphony", Value: user.UserToken}).
		Post(util.GetCloudServer() + "/apis/siyuan/calendar/setBlockReminder")
	if err != nil {
		logging.LogErrorf("set block reminder failed: %s", err)
		return ErrFailedToConnectCloudServer
	}

	if http.StatusUnauthorized == resp.StatusCode {
		invalidUser()
		err = errors.New(Conf.Language(31))
		return
	}
	if http.StatusOK != resp.StatusCode {
		err = ErrFailedToConnectCloudServer
		return
	}

	if 0 != requestResult.Code {
		logging.LogErrorf("set block reminder failed: %s", requestResult.Msg)
		return errors.New(requestResult.Msg)
	}
	return
}

func requestUploadToken(server, userID string) (string, error) {
	cloudAccountMu.Lock()
	user := Conf.GetUser()
	if user == nil || user.UserId != userID || util.GetCloudServer() != server {
		cloudAccountMu.Unlock()
		return "", errors.New(Conf.Language(31))
	}
	invalidUser := cloudAccountAuthFailureHandler(user.UserToken)
	cloudAccountMu.Unlock()

	var result struct {
		Code int    `json:"code"`
		Msg  string `json:"msg"`
		Data struct {
			UploadToken string `json:"uploadToken"`
		} `json:"data"`
	}
	request := httpclient.NewCloudRequest30s()
	resp, err := request.
		SetSuccessResult(&result).
		SetCookies(&http.Cookie{Name: "symphony", Value: user.UserToken}).
		Post(server + "/apis/siyuan/upload/token")
	if err != nil {
		logging.LogErrorf("get upload token failed: %s", err)
		return "", ErrFailedToConnectCloudServer
	}

	if http.StatusUnauthorized == resp.StatusCode {
		logging.LogWarnf("get upload token failed: HTTP %d", resp.StatusCode)
		invalidUser()
		return "", errors.New(Conf.Language(31))
	}
	if http.StatusOK != resp.StatusCode {
		logging.LogWarnf("get upload token failed: HTTP %d", resp.StatusCode)
		return "", ErrFailedToConnectCloudServer
	}

	if 0 != result.Code && "" != result.Msg {
		return "", fmt.Errorf(Conf.Language(94), result.Msg)
	}
	if 0 != result.Code || "" == result.Data.UploadToken {
		logging.LogWarnf("get upload token failed: invalid response")
		return "", ErrFailedToConnectCloudServer
	}
	return result.Data.UploadToken, nil
}

var (
	subscriptionExpirationReminded bool
)

func RefreshCheckJob2H() {
	go refreshSubscriptionExpirationRemind()
	go refreshUser()
	go refreshAnnouncement()
}

func RefreshCheckJob6H() {
	go refreshCheckDownloadInstallPkg()
}

func refreshSubscriptionExpirationRemind() {
	if subscriptionExpirationReminded {
		return
	}
	subscriptionExpirationReminded = true

	if "ios" == util.Container {
		return
	}

	defer logging.Recover()

	if IsSubscriber() && -1 != Conf.GetUser().UserSiYuanProExpireTime {
		expired := int64(Conf.GetUser().UserSiYuanProExpireTime)
		now := time.Now().UnixMilli()
		if now >= expired { // 已经过期
			if now-expired <= 1000*60*60*24*2 { // 2 天内提醒 https://github.com/siyuan-note/siyuan/issues/7816
				task.AppendAsyncTaskWithDelay(task.PushMsg, 30*time.Second, util.PushErrMsg, Conf.Language(128), 0)
			}
			return
		}
		remains := int((expired - now) / 1000 / 60 / 60 / 24)
		expireDay := 15 // 付费订阅提前 15 天提醒
		if 2 == Conf.GetUser().UserSiYuanSubscriptionPlan {
			expireDay = 3 // 试用订阅提前 3 天提醒
		}

		if 0 < remains && expireDay > remains {
			task.AppendAsyncTaskWithDelay(task.PushMsg, 7*time.Second, util.PushErrMsg, fmt.Sprintf(Conf.Language(127), remains), 0)
			return
		}
	}
}

func refreshUser() {
	defer logging.Recover()

	if user := Conf.GetUser(); nil != user {
		_, err := RefreshUser(user.UserToken)
		if nil != err {
			msg := Conf.Language(18)
			if IsInvalidUserRefresh(err) {
				msg = Conf.Language(19)
			}
			util.PushErrMsg(msg, 5000)
		}
		subscriptionExpirationReminded = false
	}
}

func refreshCheckDownloadInstallPkg() {
	defer logging.Recover()

	time.Sleep(3 * time.Minute)
	checkDownloadInstallPkg(true)
}

func refreshAnnouncement() {
	defer logging.Recover()

	time.Sleep(1 * time.Minute)
	announcementConf := filepath.Join(util.HomeDir, ".config", "siyuan", "announcement.json")
	var existingAnnouncements, newAnnouncements []*Announcement
	if gulu.File.IsExist(announcementConf) {
		data, err := os.ReadFile(announcementConf)
		if err != nil {
			logging.LogErrorf("read announcement conf failed: %s", err)
			return
		}
		if err = gulu.JSON.UnmarshalJSON(data, &existingAnnouncements); err != nil {
			logging.LogErrorf("unmarshal announcement conf failed: %s", err)
			os.Remove(announcementConf)
			return
		}
	}

	for _, announcement := range getAnnouncements() {
		var exist bool
		for _, existingAnnouncement := range existingAnnouncements {
			if announcement.Id == existingAnnouncement.Id {
				exist = true
				break
			}
		}
		if !exist {
			existingAnnouncements = append(existingAnnouncements, announcement)
			if Conf.CloudRegion == announcement.Region {
				newAnnouncements = append(newAnnouncements, announcement)
			}
		}
	}

	data, err := gulu.JSON.MarshalJSON(existingAnnouncements)
	if err != nil {
		logging.LogErrorf("marshal announcement conf failed: %s", err)
		return
	}
	if err = os.WriteFile(announcementConf, data, 0644); err != nil {
		logging.LogErrorf("write announcement conf failed: %s", err)
		return
	}

	for _, newAnnouncement := range newAnnouncements {
		util.PushMsg(fmt.Sprintf(Conf.Language(11), newAnnouncement.URL, newAnnouncement.Title), 0)
	}
}

// GetCloudUser 在启动时读取内存账户；需要刷新时保留资源来源切换保护。
func GetCloudUser(token string, cached bool) (*conf.User, error) {
	if cached {
		return Conf.GetUser(), nil
	}
	return RefreshUser(token)
}

func RefreshUser(token string) (ret *conf.User, err error) {
	release := lockAssetSourceChange()
	defer release()
	if user := Conf.GetUser(); token != "" && (user == nil || user.UserToken != token) {
		finish := beginBuiltinAICloudAuthChange()
		defer finish()
	}
	previousUserID := ""
	if previousUser := Conf.GetUser(); nil != previousUser {
		previousUserID = previousUser.UserId
	}
	threeDaysAfter := util.CurrentTimeMillis() + 1000*60*60*24*3
	if "" == token {
		user := Conf.GetUser()
		if nil == user && "" != Conf.UserData {
			user = loadUserFromConf()
			if nil != user {
				if err = validateCloudUserAssetSource(user); err != nil {
					return nil, err
				}
				Conf.SetUser(user)
				if previousUserID != user.UserId {
					refreshLANSyncManager()
				}
			}
		}
		if nil == user {
			return
		}

		var tokenExpireTime int64
		tokenExpireTime, err := strconv.ParseInt(user.UserTokenExpireTime+"000", 10, 64)
		if err != nil {
			logging.LogErrorf("convert token expire time [%s] failed: %s", user.UserTokenExpireTime, err)
			return user, errRequestUserFailed
		}

		if threeDaysAfter > tokenExpireTime {
			token = user.UserToken
			goto Net
		}
		return user, nil
	}

Net:
	start := time.Now()
	previousUser := Conf.GetUser()
	user, err := getUser(token)
	if err == nil {
		err = validateCloudUserAssetSource(user)
	}
	cloudAccountMu.Lock()
	defer cloudAccountMu.Unlock()
	if Conf.GetUser() != previousUser {
		return Conf.GetUser(), errRequestUserFailed
	}
	user, invalidUserName, invalid := resolveCloudUserRefresh(Conf.GetUser(), user, err)
	if err != nil {
		if invalid {
			if current := Conf.GetUser(); current != nil && current.UserToken != token {
				return current, errRequestUserFailed
			}
			logoutUserLocked()
			util.BroadcastByType("main", "setCloudUser", 0, "", map[string]any{
				"user":     nil,
				"userName": invalidUserName,
			})
			return nil, err
		}
		return user, err
	}

	Conf.SetUser(user)
	data, _ := gulu.JSON.MarshalJSON(user)
	Conf.UserData = util.AESEncrypt(string(data))
	Conf.Save()
	if previousUserID != user.UserId {
		refreshLANSyncManager()
	}
	util.BroadcastByType("main", "setCloudUser", 0, "", map[string]any{
		"user":     user,
		"userName": "",
	})

	if elapsed := time.Since(start).Milliseconds(); 3000 < elapsed {
		logging.LogInfof("get cloud user elapsed [%dms]", elapsed)
	}
	return user, nil
}

type cloudAssetSourceError struct {
	cause error
}

func (err *cloudAssetSourceError) Error() string {
	var incomplete *incompleteAssetDownloadsError
	if errors.As(err.cause, &incomplete) {
		return Conf.Language(465)
	}
	return err.cause.Error()
}

func (err *cloudAssetSourceError) Unwrap() error {
	return err.cause
}

func IsCloudAssetSourceChange(err error) bool {
	var sourceErr *cloudAssetSourceError
	return errors.As(err, &sourceErr)
}

// 使用服务端返回的账号标识验证来源，允许过期登出后重新认证原账号。
func validateCloudUserAssetSource(user *conf.User) error {
	confSyncSnapshot := Conf.LoadSync()

	if confSyncSnapshot.Provider != conf.ProviderSiYuan {
		return nil
	}
	cloudConf, err := buildCloudConf()
	if err != nil {
		return &cloudAssetSourceError{cause: err}
	}
	cloudConf.UserID = user.UserId
	if err = validateAssetDownloadSourceScope(assetDownloadScope(confSyncSnapshot.Provider, cloudConf, Conf.Repo.Load().Key)); err != nil {
		return &cloudAssetSourceError{cause: err}
	}
	return nil
}

func IsInvalidUserRefresh(err error) bool {
	return errors.Is(err, errInvalidUser)
}

func resolveCloudUserRefresh(previous, refreshed *conf.User, refreshErr error) (user *conf.User, invalidUserName string, invalid bool) {
	if nil == refreshErr {
		return refreshed, "", false
	}
	if errors.Is(refreshErr, errInvalidUser) {
		if nil != previous {
			invalidUserName = previous.UserName
		}
		return nil, invalidUserName, true
	}
	return previous, "", false
}

func loadUserFromConf() *conf.User {
	if "" == Conf.UserData {
		return nil
	}

	data := util.AESDecrypt(Conf.UserData)
	data, _ = hex.DecodeString(string(data))
	user := &conf.User{}
	if err := gulu.JSON.UnmarshalJSON(data, &user); err == nil {
		return user
	}
	return nil
}

func RemoveCloudShorthands(ids []string) (err error) {
	user := Conf.GetUser()
	if user == nil {
		return errors.New(Conf.Language(31))
	}
	invalidUser := cloudAccountAuthFailureHandler(user.UserToken)
	result := map[string]any{}
	request := httpclient.NewCloudRequest30s()
	body := map[string]any{
		"ids": ids,
	}
	resp, err := request.
		SetSuccessResult(&result).
		SetCookies(&http.Cookie{Name: "symphony", Value: user.UserToken}).
		SetBody(body).
		Post(util.GetCloudServer() + "/apis/siyuan/inbox/removeCloudShorthands")
	if err != nil {
		logging.LogErrorf("remove cloud shorthands failed: %s", err)
		err = ErrFailedToConnectCloudServer
		return
	}

	if http.StatusUnauthorized == resp.StatusCode {
		invalidUser()
		err = errors.New(Conf.Language(31))
		return
	}
	if http.StatusOK != resp.StatusCode {
		err = ErrFailedToConnectCloudServer
		return
	}

	code := result["code"].(float64)
	if 0 != code {
		logging.LogErrorf("remove cloud shorthands failed: %s", result["msg"])
		err = errors.New(result["msg"].(string))
		return
	}
	return
}

func GetCloudShorthand(id string) (ret map[string]any, err error) {
	user := Conf.GetUser()
	if user == nil {
		return nil, errors.New(Conf.Language(31))
	}
	invalidUser := cloudAccountAuthFailureHandler(user.UserToken)
	result := map[string]any{}
	request := httpclient.NewCloudRequest30s()
	resp, err := request.
		SetSuccessResult(&result).
		SetCookies(&http.Cookie{Name: "symphony", Value: user.UserToken}).
		Post(util.GetCloudServer() + "/apis/siyuan/inbox/getCloudShorthand?id=" + id)
	if err != nil {
		logging.LogErrorf("get cloud shorthand failed: %s", err)
		err = ErrFailedToConnectCloudServer
		return
	}

	if http.StatusUnauthorized == resp.StatusCode {
		invalidUser()
		err = errors.New(Conf.Language(31))
		return
	}
	if http.StatusOK != resp.StatusCode {
		err = ErrFailedToConnectCloudServer
		return
	}

	code := result["code"].(float64)
	if 0 != code {
		logging.LogErrorf("get cloud shorthand failed: %s", result["msg"])
		err = errors.New(result["msg"].(string))
		return
	}
	ret = result["data"].(map[string]any)
	t, _ := strconv.ParseInt(id, 10, 64)
	hCreated := util.Millisecond2Time(t)
	ret["hCreated"] = hCreated.Format("2006-01-02 15:04")

	md := ret["shorthandContent"].(string)
	ret["shorthandMd"] = md

	luteEngine := NewLute()
	luteEngine.SetFootnotes(true)
	tree := parse.Parse("", []byte(md), luteEngine.ParseOptions)
	luteEngine.RenderOptions.ProtyleMarkNetImg = false
	content := luteEngine.ProtylePreview(tree, luteEngine.RenderOptions, luteEngine.ParseOptions)
	ret["shorthandContent"] = content
	return
}

func GetCloudShorthands(page int) (result map[string]any, err error) {
	user := Conf.GetUser()
	if user == nil {
		return nil, errors.New(Conf.Language(31))
	}
	invalidUser := cloudAccountAuthFailureHandler(user.UserToken)
	result = map[string]any{}
	request := httpclient.NewCloudRequest30s()
	resp, err := request.
		SetSuccessResult(&result).
		SetCookies(&http.Cookie{Name: "symphony", Value: user.UserToken}).
		Post(util.GetCloudServer() + "/apis/siyuan/inbox/getCloudShorthands?p=" + strconv.Itoa(page))
	if err != nil {
		logging.LogErrorf("get cloud shorthands failed: %s", err)
		err = ErrFailedToConnectCloudServer
		return
	}

	if http.StatusUnauthorized == resp.StatusCode {
		invalidUser()
		err = errors.New(Conf.Language(31))
		return
	}
	if http.StatusOK != resp.StatusCode {
		err = ErrFailedToConnectCloudServer
		return
	}

	code := result["code"].(float64)
	if 0 != code {
		logging.LogErrorf("get cloud shorthands failed: %s", result["msg"])
		err = errors.New(result["msg"].(string))
		return
	}

	luteEngine := NewLute()
	shorthands := result["data"].(map[string]any)["shorthands"].([]any)
	for _, item := range shorthands {
		shorthand := item.(map[string]any)
		id := shorthand["oId"].(string)
		t, _ := strconv.ParseInt(id, 10, 64)
		hCreated := util.Millisecond2Time(t)
		shorthand["hCreated"] = hCreated.Format("2006-01-02 15:04")

		desc := shorthand["shorthandDesc"].(string)
		desc = shorthandAudioPattern.ReplaceAllString(desc, " 语音 ")
		desc = shorthandVideoPattern.ReplaceAllString(desc, " 视频 ")
		desc = shorthandFilePattern.ReplaceAllString(desc, " 文件 ")
		desc = strings.ReplaceAll(desc, "\n\n", "")
		desc = strings.TrimSpace(desc)
		shorthand["shorthandDesc"] = desc

		md := shorthand["shorthandContent"].(string)
		shorthand["shorthandMd"] = md
		tree := parse.Parse("", []byte(md), luteEngine.ParseOptions)
		luteEngine.RenderOptions.ProtyleMarkNetImg = false
		content := luteEngine.ProtylePreview(tree, luteEngine.RenderOptions, luteEngine.ParseOptions)
		shorthand["shorthandContent"] = content
	}
	return
}

var (
	errInvalidUser       = errors.New("invalid user")
	errRequestUserFailed = errors.New("request user failed")
)

func getUser(token string) (*conf.User, error) {
	result := map[string]any{}
	request := httpclient.NewCloudRequest30s().SetRetryCount(0)
	resp, err := request.
		SetSuccessResult(&result).
		SetBody(map[string]string{"token": token}).
		Post(util.GetCloudServer() + "/apis/siyuan/user")
	if err != nil {
		logging.LogErrorf("get community user failed: %s", err)
		return nil, errRequestUserFailed
	}
	if http.StatusOK != resp.StatusCode {
		logging.LogErrorf("get community user failed: %d", resp.StatusCode)
		if http.StatusUnauthorized == resp.StatusCode {
			return nil, errInvalidUser
		}
		return nil, errRequestUserFailed
	}

	code := result["code"].(float64)
	if 0 != code {
		if 255 == code {
			return nil, errInvalidUser
		}
		logging.LogErrorf("get community user failed: %s", result["msg"])
		return nil, errRequestUserFailed
	}

	dataStr := result["data"].(string)
	data := util.AESDecrypt(dataStr)
	user := &conf.User{}
	if err = gulu.JSON.UnmarshalJSON(data, &user); err != nil {
		logging.LogErrorf("get community user failed: %s", err)
		return nil, errRequestUserFailed
	}
	return user, nil
}

func UseActivationcode(code string) (err error) {
	code = util.RemoveInvalid(code)
	code = strings.TrimSpace(code)
	if "" == code {
		return errors.New(Conf.Language(294))
	}
	user := Conf.GetUser()
	if user == nil {
		return errors.New(Conf.Language(31))
	}
	invalidUser := cloudAccountAuthFailureHandler(user.UserToken)
	requestResult := gulu.Ret.NewResult()
	request := httpclient.NewCloudRequest30s()
	resp, err := request.
		SetSuccessResult(requestResult).
		SetBody(map[string]string{"data": code}).
		SetCookies(&http.Cookie{Name: "symphony", Value: user.UserToken}).
		Post(util.GetCloudServer() + "/apis/siyuan/useActivationcode")
	if err != nil {
		logging.LogErrorf("check activation code failed: %s", err)
		return ErrFailedToConnectCloudServer
	}
	if http.StatusUnauthorized == resp.StatusCode {
		invalidUser()
		return errors.New(Conf.Language(31))
	}
	if http.StatusOK != resp.StatusCode {
		logging.LogErrorf("check activation code failed: %d", resp.StatusCode)
		return ErrFailedToConnectCloudServer
	}
	if 0 != requestResult.Code {
		return errors.New(requestResult.Msg)
	}
	return
}

func CheckActivationcode(code string) (retCode int, msg string) {
	code = util.RemoveInvalid(code)
	code = strings.TrimSpace(code)
	if "" == code {
		retCode = 1
		msg = Conf.Language(294)
		return
	}
	retCode = 1
	user := Conf.GetUser()
	if user == nil {
		return retCode, Conf.Language(31)
	}
	invalidUser := cloudAccountAuthFailureHandler(user.UserToken)
	requestResult := gulu.Ret.NewResult()
	request := httpclient.NewCloudRequest30s()
	resp, err := request.
		SetSuccessResult(requestResult).
		SetBody(map[string]string{"data": code}).
		SetCookies(&http.Cookie{Name: "symphony", Value: user.UserToken}).
		Post(util.GetCloudServer() + "/apis/siyuan/checkActivationcode")
	if err != nil {
		logging.LogErrorf("check activation code failed: %s", err)
		msg = ErrFailedToConnectCloudServer.Error()
		return
	}
	if http.StatusOK != resp.StatusCode {
		if http.StatusUnauthorized == resp.StatusCode {
			invalidUser()
			return retCode, Conf.Language(31)
		}
		logging.LogErrorf("check activation code failed: %d", resp.StatusCode)
		msg = ErrFailedToConnectCloudServer.Error()
		return
	}
	if 0 == requestResult.Code {
		retCode = 0
	}
	msg = requestResult.Msg
	return
}

// Login 登录思源云端账号。code 沿用云端约定：0 成功，1 需要输入验证码，其他值为失败；
// 请求本身失败时使用 -1 并给出本地提示。data 为对应的账号载荷，失败时为 nil。
func Login(userName, password, captcha string, cloudRegion int) (data *apicontract.AccountLoginData, code int, msg string) {
	release := lockAssetSourceChange()
	defer release()
	finish := beginBuiltinAICloudAuthChange()
	defer finish()
	previousCloudRegion := util.CurrentCloudRegion
	if Conf.Sync.Load().Provider == conf.ProviderSiYuan && previousCloudRegion != cloudRegion {
		if err := requireCompleteAssetDownloads(); err != nil {
			return nil, -1, (&cloudAssetSourceError{cause: err}).Error()
		}
	}
	cloudAccountMu.Lock()
	Conf.CloudRegion = cloudRegion
	Conf.Save()
	util.CurrentCloudRegion = cloudRegion
	if previousCloudRegion != cloudRegion {
		refreshLANSyncManager()
	}
	cloudAccountMu.Unlock()

	result := map[string]any{}
	// 登录请求不是幂等操作，关闭自动重试以避免重复登录。
	request := httpclient.NewCloudRequest30s().SetRetryCount(0)
	resp, err := request.
		SetSuccessResult(&result).
		SetBody(map[string]string{"userName": userName, "userPassword": password, "captcha": captcha}).
		Post(util.GetCloudServer() + "/apis/siyuan/login")
	if err != nil {
		logging.LogErrorf("login failed: %s", err)
		return nil, -1, Conf.Language(18) + ": " + err.Error()
	}
	if http.StatusOK != resp.StatusCode {
		logging.LogErrorf("login failed: %d", resp.StatusCode)
		return nil, -1, Conf.Language(18)
	}

	cloudCode, codeOK := result["code"].(float64)
	cloudMsg, msgOK := result["msg"].(string)
	if !codeOK || !msgOK {
		logging.LogErrorf("login failed: invalid cloud response")
		return nil, -1, Conf.Language(18)
	}

	data = &apicontract.AccountLoginData{}
	for key, target := range map[string]**string{
		"userName":    &data.UserName,
		"token":       &data.Token,
		"needCaptcha": &data.NeedCaptcha,
	} {
		value, exists := result[key]
		if !exists || nil == value {
			continue
		}
		text, isString := value.(string)
		if !isString {
			logging.LogErrorf("login failed: invalid cloud response field [%s]", key)
			return nil, -1, Conf.Language(18)
		}
		*target = &text
	}

	code = int(cloudCode)
	if -1 == code {
		code = 1
	}
	return data, code, cloudMsg
}

// Login2fa 提交双因素认证码，返回直接输出的响应信封。
// 云端结果的 code 会重映射：失败（-1）转为 1，以免与本地错误码混淆。
func Login2fa(token, code string) *apicontract.Login2faEnvelope {
	result := map[string]any{}
	// 两步验证登录不是幂等操作，关闭自动重试以避免重复登录。
	request := httpclient.NewCloudRequest30s().SetRetryCount(0)
	resp, err := request.
		SetSuccessResult(&result).
		SetBody(map[string]string{"twofactorAuthCode": code}).
		SetHeader("token", token).
		Post(util.GetCloudServer() + "/apis/siyuan/login/2fa")
	if err != nil {
		logging.LogErrorf("login 2fa failed: %s", err)
		return failedLogin2faEnvelope()
	}
	if http.StatusOK != resp.StatusCode {
		logging.LogErrorf("login 2fa failed: %d", resp.StatusCode)
		return failedLogin2faEnvelope()
	}

	envelope, ok := parseLogin2faEnvelope(result)
	if !ok {
		logging.LogErrorf("login 2fa failed: invalid cloud response")
		return failedLogin2faEnvelope()
	}
	return envelope
}

func failedLogin2faEnvelope() *apicontract.Login2faEnvelope {
	return &apicontract.Login2faEnvelope{Code: -1, Msg: Conf.Language(18)}
}

// parseLogin2faEnvelope 按契约声明校验云端结果，并把其余字段保留为协议扩展字段。
func parseLogin2faEnvelope(result map[string]any) (envelope *apicontract.Login2faEnvelope, ok bool) {
	raw, err := json.Marshal(result)
	if err != nil {
		return nil, false
	}
	data := &apicontract.CloudLogin2faData{}
	if err = json.Unmarshal(raw, data); err != nil {
		return nil, false
	}
	code := int(data.Code)
	if -1 == code {
		code = 1
	}
	return &apicontract.Login2faEnvelope{Code: code, Msg: data.Msg, Data: data}, true
}

func LogoutUser() {
	release := lockAssetSourceChange()
	defer release()
	logoutUser()
}

// 登出只清除登录凭据，资源来源仍由已认证的下载状态保存。
func logoutUser() {
	cloudAccountMu.Lock()
	defer cloudAccountMu.Unlock()
	logoutUserLocked()
}

func logoutUserLocked() {
	hadUser := nil != Conf.GetUser()
	Conf.UserData = ""
	Conf.SetUser(nil)
	Conf.Save()
	if hadUser {
		refreshLANSyncManager()
	}
}
