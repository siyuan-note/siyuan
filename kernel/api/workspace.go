// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/88250/gulu"
	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

var checkWorkspaceDir = contractHandler(apicontract.SystemCheckWorkspaceDir, func(c *gin.Context, request apicontract.SystemPathRequest) (ret apicontract.Response[apicontract.SystemWorkspaceCheckData]) {
	ret = apicontract.Success(apicontract.SystemWorkspaceCheckData{})

	path := request.Path
	if response := rejectMobileWorkspaceBaseDirResponse[apicontract.SystemWorkspaceCheckData](path); response != nil {
		return *response
	}
	// 检查路径是否是分区根路径
	if util.IsPartitionRootPath(path) {
		ret = apicontract.FailureWithTimeout[apicontract.SystemWorkspaceCheckData](-1, model.Conf.Language(273), 7000)
		return
	}

	// 检查路径是否包含其他文件
	if !util.IsWorkspaceDir(path) {
		entries, err := os.ReadDir(path)
		if err != nil {
			ret = apicontract.Failure[apicontract.SystemWorkspaceCheckData](-1, fmt.Sprintf("read dir [%s] failed: %s", path, err))
			return
		}
		if 0 < len(entries) {
			ret = apicontract.FailureWithTimeout[apicontract.SystemWorkspaceCheckData](-1, model.Conf.Language(274), 7000)
			return
		}
	}

	if isInvalidWorkspacePath(path) {
		ret = apicontract.Failure[apicontract.SystemWorkspaceCheckData](-1, "This workspace name is not allowed, please use another name")
		return
	}

	if !gulu.File.IsExist(path) {
		ret = apicontract.Failure[apicontract.SystemWorkspaceCheckData](-1, "This workspace does not exist")
		return
	}

	ret = apicontract.Success(apicontract.SystemWorkspaceCheckData{IsWorkspace: util.IsWorkspaceDir(path)})
	return
})

var createWorkspaceDir = contractHandler(apicontract.SystemCreateWorkspaceDir, func(c *gin.Context, request apicontract.SystemPathRequest) (ret apicontract.Response[apicontract.Null]) {
	ret = apicontract.Success(apicontract.Null{})

	absPath := request.Path
	absPath = util.RemoveInvalid(absPath)
	absPath = strings.TrimSpace(absPath)
	if response := rejectMobileWorkspaceBaseDirResponse[apicontract.Null](absPath); response != nil {
		return *response
	}
	if isInvalidWorkspacePath(absPath) {
		ret = apicontract.Failure[apicontract.Null](-1, "This workspace name is not allowed, please use another name")
		return
	}

	workspacePaths, err := util.ReadWorkspacePaths()
	if err != nil {
		ret = apicontract.Failure[apicontract.Null](-1, err.Error())
		return
	}

	if conflict := rejectNestedWorkspace(absPath, workspacePaths); conflict != nil {
		return *conflict
	}
	if !gulu.File.IsExist(absPath) {
		if err := os.MkdirAll(absPath, 0755); err != nil {
			ret = apicontract.Failure[apicontract.Null](-1, fmt.Sprintf("create workspace dir [%s] failed: %s", absPath, err))
			return
		}
	}

	workspacePaths = append(workspacePaths, absPath)

	if err = util.WriteWorkspacePaths(workspacePaths); err != nil {
		ret = apicontract.Failure[apicontract.Null](-1, err.Error())
		return
	}
	return
})

var removeWorkspaceDir = contractHandler(apicontract.SystemRemoveWorkspaceDir, func(c *gin.Context, request apicontract.SystemPathRequest) (ret apicontract.Response[apicontract.Null]) {
	ret = apicontract.Success(apicontract.Null{})

	path := request.Path

	if util.IsWorkspaceLocked(path) || util.WorkspaceDir == path {
		msg := "Cannot remove current workspace"
		ret = apicontract.FailureWithTimeout[apicontract.Null](-1, msg, 3000)
		return
	}

	workspacePaths, err := util.ReadWorkspacePaths()
	if err != nil {
		ret = apicontract.Failure[apicontract.Null](-1, err.Error())
		return
	}

	workspacePaths = util.RemoveWorkspacePath(workspacePaths, path)

	if err = util.WriteWorkspacePaths(workspacePaths); err != nil {
		ret = apicontract.Failure[apicontract.Null](-1, err.Error())
		return
	}
	return
})

var removeWorkspaceDirPhysically = contractHandler(apicontract.SystemRemoveWorkspaceDirPhysically, func(c *gin.Context, request apicontract.SystemPathRequest) (ret apicontract.Response[apicontract.Null]) {
	ret = apicontract.Success(apicontract.Null{})

	path := request.Path

	// 硬边界：只允许删除已登记的工作空间目录或新建的空目录，禁止删除当前工作空间和任意路径
	cleanPath, absErr := filepath.Abs(path)
	if absErr != nil {
		ret = apicontract.Failure[apicontract.Null](-1, absErr.Error())
		return
	}
	if response := rejectMobileWorkspaceBaseDirResponse[apicontract.Null](cleanPath); response != nil {
		return *response
	}
	if util.IsWorkspaceLocked(cleanPath) || cleanPath == util.WorkspaceDir {
		ret = apicontract.Failure[apicontract.Null](-1, "cannot remove opened workspace")
		return
	}
	knownPaths, err := util.ReadWorkspacePaths()
	if err != nil {
		ret = apicontract.Failure[apicontract.Null](-1, err.Error())
		return
	}
	// 当前工作空间可以已从列表移除，仍要单独保护其所有父目录。
	if util.ContainsWorkspace(cleanPath, append(knownPaths, util.WorkspaceDir)) {
		return apicontract.Failure[apicontract.Null](-1, "cannot remove a directory containing another workspace")
	}
	remainingPaths := util.RemoveWorkspacePath(knownPaths, cleanPath)
	if len(remainingPaths) == len(knownPaths) {
		ret = apicontract.Failure[apicontract.Null](-1, "path is not a registered workspace")
		return
	}
	if !util.IsWorkspaceDir(cleanPath) {
		entries, readErr := os.ReadDir(cleanPath)
		if readErr != nil {
			ret = apicontract.Failure[apicontract.Null](-1, readErr.Error())
			return
		}
		if 0 < len(entries) {
			ret = apicontract.Failure[apicontract.Null](-1, "path is not a workspace directory")
			return
		}
	}

	if err := os.RemoveAll(cleanPath); err != nil {
		ret = apicontract.Failure[apicontract.Null](-1, err.Error())
		return
	}
	if err = util.WriteWorkspacePaths(remainingPaths); err != nil {
		ret = apicontract.Failure[apicontract.Null](-1, err.Error())
		return
	}

	logging.LogInfof("removed workspace [%s] physically", path)
	return
})

type Workspace = apicontract.SystemWorkspace

var getMobileWorkspaceSelection = contractHandler(apicontract.SystemGetMobileWorkspaceSelection, func(c *gin.Context, request apicontract.EmptyRequest) apicontract.Response[apicontract.SystemMobileWorkspaceSelection] {
	if !util.IsMobileContainer() {
		return apicontract.Failure[apicontract.SystemMobileWorkspaceSelection](-1, "Only available on mobile")
	}
	enabled, err := util.MobileWorkspaceSelectionEnabled()
	if err != nil {
		return apicontract.Failure[apicontract.SystemMobileWorkspaceSelection](-1, err.Error())
	}
	return apicontract.Success(apicontract.SystemMobileWorkspaceSelection{Enabled: enabled})
})

var setMobileWorkspaceSelection = contractHandler(apicontract.SystemSetMobileWorkspaceSelection, func(c *gin.Context, request apicontract.SystemMobileWorkspaceSelection) apicontract.Response[apicontract.SystemMobileWorkspaceSelection] {
	if !util.IsMobileContainer() {
		return apicontract.Failure[apicontract.SystemMobileWorkspaceSelection](-1, "Only available on mobile")
	}
	if err := util.SetMobileWorkspaceSelection(request.Enabled); err != nil {
		return apicontract.Failure[apicontract.SystemMobileWorkspaceSelection](-1, err.Error())
	}
	return apicontract.Success(request)
})

var getMobileWorkspaces = contractHandler(apicontract.SystemGetMobileWorkspaces, func(c *gin.Context, request apicontract.EmptyRequest) (ret apicontract.Response[[]string]) {
	ret = apicontract.Success([]string(nil))

	if !util.IsMobileContainer() {
		return
	}

	root := filepath.Dir(util.WorkspaceDir)
	dirs, err := os.ReadDir(root)
	if err != nil {
		logging.LogErrorf("read dir [%s] failed: %s", root, err)
		ret = apicontract.Failure[[]string](-1, err.Error())
		return
	}

	var registered []string
	if gulu.File.IsExist(filepath.Join(util.HomeDir, ".config", "siyuan", "workspace.json")) {
		registered, err = util.ReadWorkspacePaths()
		if err != nil {
			return apicontract.Failure[[]string](-1, err.Error())
		}
	}
	registered = append(registered, util.WorkspaceDir)
	var paths []string
	for _, dir := range dirs {
		if dir.IsDir() {
			absPath := filepath.Join(root, dir.Name())
			if isInvalidWorkspacePath(absPath) || util.ContainsWorkspace(absPath, registered) {
				continue
			}

			paths = append(paths, absPath)
		}
	}
	ret = apicontract.Success(paths)
	return
})

var getWorkspaces = contractHandler(apicontract.SystemGetWorkspaces, func(c *gin.Context, request apicontract.EmptyRequest) (ret apicontract.Response[[]*apicontract.SystemWorkspace]) {
	ret = apicontract.Success([]*apicontract.SystemWorkspace(nil))

	workspacePaths, err := util.ReadWorkspacePaths()
	if err != nil {
		ret = apicontract.Failure[[]*apicontract.SystemWorkspace](-1, err.Error())
		return
	}

	if role := model.GetGinContextRole(c); !model.IsValidRole(role, []model.Role{
		model.RoleAdministrator,
	}) {
		ret = apicontract.Success([]*Workspace{})
		return
	}

	var workspaces, openedWorkspaces, closedWorkspaces []*Workspace
	for _, p := range workspacePaths {
		closed := !util.IsWorkspaceLocked(p)
		if closed {
			closedWorkspaces = append(closedWorkspaces, &Workspace{Path: p, Closed: closed})
		} else {
			openedWorkspaces = append(openedWorkspaces, &Workspace{Path: p, Closed: closed})
		}
	}
	sort.Slice(openedWorkspaces, func(i, j int) bool {
		return util.NaturalCompare(filepath.Base(openedWorkspaces[i].Path), filepath.Base(openedWorkspaces[j].Path))
	})
	sort.Slice(closedWorkspaces, func(i, j int) bool {
		return util.NaturalCompare(filepath.Base(closedWorkspaces[i].Path), filepath.Base(closedWorkspaces[j].Path))
	})
	workspaces = append(workspaces, openedWorkspaces...)
	workspaces = append(workspaces, closedWorkspaces...)
	ret = apicontract.Success(workspaces)
	return
})

var setWorkspaceDir = contractHandler(apicontract.SystemSetWorkspaceDir, func(c *gin.Context, request apicontract.SystemPathRequest) (ret apicontract.Response[apicontract.Null]) {
	ret = apicontract.Success(apicontract.Null{})

	path := request.Path
	if response := rejectMobileWorkspaceBaseDirResponse[apicontract.Null](path); response != nil {
		return *response
	}
	if util.WorkspaceDir == path {
		ret = apicontract.FailureWithTimeout[apicontract.Null](-1, model.Conf.Language(78), 3000)
		return
	}

	if util.IsCloudDrivePath(path) {
		ret = apicontract.FailureWithTimeout[apicontract.Null](-1, model.Conf.Language(196), 7000)
		return
	}

	if gulu.OS.IsWindows() {
		// 改进判断工作空间路径实现 https://github.com/siyuan-note/siyuan/issues/7569
		installDirLower := strings.ToLower(filepath.Dir(util.WorkingDir))
		pathLower := strings.ToLower(path)
		if strings.HasPrefix(pathLower, installDirLower) && (gulu.File.IsSubPath(installDirLower, pathLower) || filepath.Clean(installDirLower) == filepath.Clean(pathLower)) {
			ret = apicontract.FailureWithTimeout[apicontract.Null](-1, model.Conf.Language(98), 5000)
			return
		}
	}

	workspacePaths, err := util.ReadWorkspacePaths()
	if err != nil {
		ret = apicontract.Failure[apicontract.Null](-1, err.Error())
		return
	}

	if conflict := rejectNestedWorkspace(path, workspacePaths); conflict != nil {
		return *conflict
	}

	workspacePaths = append(workspacePaths, path)
	workspacePaths = util.DeduplicateWorkspacePaths(workspacePaths)
	workspacePaths = util.RemoveWorkspacePath(workspacePaths, path)
	workspacePaths = append(workspacePaths, path) // 切换的工作空间固定放在最后一个

	if err = util.WriteWorkspacePaths(workspacePaths); err != nil {
		ret = apicontract.Failure[apicontract.Null](-1, err.Error())
		return
	}

	if util.IsMobileContainer() {
		if err := util.RememberMobileWorkspaceSwitch(path); err != nil {
			logging.LogWarnf("remember mobile workspace switch failed: %s", err)
		}
		util.PushMsg(model.Conf.Language(42), 1000*15)
		time.Sleep(2 * time.Second)
	}
	return
})

func rejectNestedWorkspace(path string, paths []string) *apicontract.Response[apicontract.Null] {
	base := ""
	if util.IsMobileContainer() {
		base = filepath.Dir(util.HomeDir)
	}
	paths = append(paths, util.WorkspaceDir)
	if parent := util.WorkspaceAncestor(path, paths, base); parent != "" {
		response := apicontract.FailureWithTimeout[apicontract.Null](-1, fmt.Sprintf(model.Conf.Language(256), path, parent), 7000)
		return &response
	}
	if util.ContainsWorkspace(path, paths) {
		response := apicontract.FailureWithTimeout[apicontract.Null](-1, model.Conf.Language(274), 7000)
		return &response
	}
	return nil
}

func isInvalidWorkspacePath(absPath string) bool {
	if "" == absPath {
		return true
	}
	if util.IsMobileWorkspaceBaseDir(absPath) {
		return true
	}
	name := filepath.Base(absPath)
	if "" == name {
		return true
	}
	if strings.HasPrefix(name, ".") {
		return true
	}
	if !gulu.File.IsValidFilename(name) {
		return true
	}
	if 32 < utf8.RuneCountInString(name) {
		// Adjust workspace name length limit to 32 runes https://github.com/siyuan-note/siyuan/issues/9440
		return true
	}
	toLower := strings.ToLower(name)
	return gulu.Str.Contains(toLower, []string{"conf", "home", "data", "temp"})
}

// mobileWorkspaceBaseDirTimeout 是拒绝移动端工作空间基准目录时提示的显示时长。
const mobileWorkspaceBaseDirTimeout = 7000

// rejectMobileWorkspaceBaseDirResponse 在路径落在移动端不允许的基准目录时返回提示，
// 其余情况返回 nil 表示可以继续。
func rejectMobileWorkspaceBaseDirResponse[Data any](path string) *apicontract.Response[Data] {
	if !util.IsMobileWorkspaceBaseDir(path) {
		return nil
	}
	response := apicontract.FailureWithTimeout[Data](-1, model.Conf.Language(274), mobileWorkspaceBaseDirTimeout)
	return &response
}
