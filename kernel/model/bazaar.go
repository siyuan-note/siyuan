// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/88250/gulu"
	"github.com/emirpasic/gods/sets/hashset"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/bazaar"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/util"
	"golang.org/x/mod/semver"
	"golang.org/x/sync/semaphore"
	"golang.org/x/sync/singleflight"
)

// installedPackageInfo 描述了本地集市包的包与目录名信息
type installedPackageInfo struct {
	Pkg     *bazaar.Package
	DirName string
}

// UpdatedPackage 描述本地已安装包及其在线可用更新
type UpdatedPackage struct {
	Installed *bazaar.Package `json:"installed"`
	Available *bazaar.Package `json:"available"`
}

func isValidPackageName(packageName string) bool {
	return bazaar.IsValidPackageName(packageName)
}

func getPackageInstallPath(pkgType, packageName string) (string, string, error) {
	// 校验包名必须是合法的目录名，不能包含路径分隔符或 ..，防止路径遍历
	// https://github.com/siyuan-note/siyuan/security/advisories/GHSA-wr4w-7vjm-mmx3
	if !isValidPackageName(packageName) {
		return "", "", errors.New("invalid package name")
	}

	layout, ok := bazaar.GetPackageLayout(pkgType)
	if !ok {
		logging.LogErrorf("invalid package type: %s", pkgType)
		return "", "", errors.New("invalid package type")
	}

	installPath := filepath.Join(layout.BasePath, packageName)
	if !gulu.File.IsSubPath(layout.BasePath, installPath) {
		return "", "", errors.New("invalid package name")
	}
	return installPath, layout.Manifest, nil
}

// installMeta 记录安装前后的状态，供安装后处理使用
type installMeta struct {
	update bool
}

// batchInstallItem 同类型批量安装时单个包的结果
type batchInstallItem struct {
	name string
	meta installMeta
}

// ThemeInstallOptions 描述新安装主题后需要应用的外观模式
type ThemeInstallOptions struct {
	Mode   int
	ModeOS bool
}

// LocalBazaarPackageInstallResult 描述本地集市包的识别和安装结果。
type LocalBazaarPackageInstallResult struct {
	PackageType       string `json:"packageType"`
	PackageName       string `json:"packageName"`
	MinAppVersion     string `json:"minAppVersion,omitempty"`
	Updated           bool   `json:"updated"`
	PackageHash       string `json:"packageHash,omitempty"`
	InstalledRevision string `json:"installedRevision,omitempty"`
	PreviousRevision  string `json:"previousRevision,omitempty"`
}

// LocalBazaarInstallOptions 保留旧调用形式，官方受管制品由工具层要求同时绑定这两个摘要。
type LocalBazaarInstallOptions struct {
	ExpectedPackageHash       string
	ExpectedInstalledRevision string
	Context                   context.Context
	Recheck                   func() error
}

var (
	ErrLocalBazaarPackageExists       = errors.New("marketplace package already exists")
	ErrLocalBazaarPackageIncompatible = errors.New("marketplace package is incompatible")
	localBazaarInstallLock            = semaphore.NewWeighted(1)
)

var installBazaarUpdate = installBazaarPackageContext

// updatePackages 更新一组集市包；同类型批量更新时，安装后处理只执行一次。
func updatePackages(ctx context.Context, packages []*UpdatedPackage, pkgType string, successCount, failedCount *int, planned int) error {
	items := make([]batchInstallItem, 0, len(packages))
	defer func() { finishInstall(pkgType, items, nil, true) }()
	for _, updated := range packages {
		if err := ctx.Err(); err != nil {
			return err
		}
		pkg := updated.Available
		meta, err := installBazaarUpdate(ctx, pkgType, pkg.RepoURL, pkg.RepoHash, pkg.RepoRef, pkg.Name)
		if err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			logging.LogErrorf("update %s [%s] failed: %s", pkgType, pkg.Name, err)
			util.PushErrMsg(fmt.Sprintf(Conf.language(238), pkg.Name), 5000)
			*failedCount++
			continue
		}
		items = append(items, batchInstallItem{name: pkg.Name, meta: meta})
		*successCount++
		util.PushEndlessProgress(fmt.Sprintf(Conf.language(236), *successCount+*failedCount, planned, pkg.Name))
	}
	return ctx.Err()
}

// filterUpdatableBazaarPackages 过滤出允许更新的集市包
func filterUpdatableBazaarPackages(packages []*UpdatedPackage) (updatable []*UpdatedPackage, unmetRequirementCount int) {
	updatable = make([]*UpdatedPackage, 0, len(packages))
	for _, updated := range packages {
		if updated.Available != nil && !updated.Available.DisallowUpdate {
			updatable = append(updatable, updated)
		} else {
			unmetRequirementCount++
		}
	}
	return
}

// excludeBazaarBatchPackages 仅影响批量更新，保留单项更新和更新提示。
func excludeBazaarBatchPackages(packages []*UpdatedPackage, excluded map[string]bool) []*UpdatedPackage {
	result := make([]*UpdatedPackage, 0, len(packages))
	for _, pkg := range packages {
		if pkg.Installed != nil && excluded[pkg.Installed.Name] {
			continue
		}
		result = append(result, pkg)
	}
	return result
}

// BatchUpdatePackagesContext 取消时保留已提交的包，并停止当前下载和后续更新。
func BatchUpdatePackagesContext(ctx context.Context, frontend string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	plugins, widgets, icons, themes, templates, err := GetUpdatedPackages(frontend)
	if err != nil {
		return err
	}
	excluded := Conf.Bazaar.Load().BatchUpdateExcluded
	plugins = excludeBazaarBatchPackages(plugins, excluded["plugins"])
	themes = excludeBazaarBatchPackages(themes, excluded["themes"])
	widgets = excludeBazaarBatchPackages(widgets, excluded["widgets"])
	icons = excludeBazaarBatchPackages(icons, excluded["icons"])
	templates = excludeBazaarBatchPackages(templates, excluded["templates"])
	unmetRequirementCount := 0
	var count int
	plugins, count = filterUpdatableBazaarPackages(plugins)
	unmetRequirementCount += count
	widgets, count = filterUpdatableBazaarPackages(widgets)
	unmetRequirementCount += count
	icons, count = filterUpdatableBazaarPackages(icons)
	unmetRequirementCount += count
	themes, count = filterUpdatableBazaarPackages(themes)
	unmetRequirementCount += count
	templates, count = filterUpdatableBazaarPackages(templates)
	unmetRequirementCount += count

	planned := len(plugins) + len(widgets) + len(icons) + len(themes) + len(templates)
	if 1 > planned {
		return nil
	}

	defer util.PushClearProgress()
	successCount := 0
	failedCount := 0
	for _, group := range []struct {
		packages []*UpdatedPackage
		typeName string
	}{{plugins, "plugins"}, {themes, "themes"}, {icons, "icons"}, {templates, "templates"}, {widgets, "widgets"}} {
		if err = updatePackages(ctx, group.packages, group.typeName, &successCount, &failedCount, planned); err != nil {
			return err
		}
	}

	util.PushMsg(fmt.Sprintf(Conf.language(237), successCount, failedCount, unmetRequirementCount), 5000)
	return nil
}

// GetUpdatedPackages 获取所有类型集市包的更新列表
//
//   - frontend 仅用于插件和主题环境兼容性判断
func GetUpdatedPackages(frontend string) (plugins, widgets, icons, themes, templates []*UpdatedPackage, err error) {
	wg := &sync.WaitGroup{}
	errs := make([]error, 5)

	wg.Go(func() {
		plugins, errs[0] = getUpdatedPackages("plugins", frontend)
	})
	wg.Go(func() {
		themes, errs[1] = getUpdatedPackages("themes", frontend)
	})
	wg.Go(func() {
		icons, errs[2] = getUpdatedPackages("icons", "")
	})
	wg.Go(func() {
		templates, errs[3] = getUpdatedPackages("templates", "")
	})
	wg.Go(func() {
		widgets, errs[4] = getUpdatedPackages("widgets", "")
	})

	wg.Wait()
	err = errors.Join(errs...)
	return
}

// getUpdatedPackages 获取单个类型集市包的更新列表
func getUpdatedPackages(pkgType, frontend string) (updatedPackages []*UpdatedPackage, err error) {
	installedPackages := GetInstalledPackages(pkgType, frontend, "")
	updatedPackages = []*UpdatedPackage{}
	if len(installedPackages) == 0 {
		return
	}

	bazaarPackagesMap, err := bazaar.GetBazaarPackagesMap(pkgType, frontend)
	if err != nil {
		return
	}
	updatedPackages = buildUpdatedPackages(installedPackages, bazaarPackagesMap)
	return
}

func buildUpdatedPackages(installedPackages []*bazaar.Package, bazaarPackagesMap map[string]*bazaar.Package) (updatedPackages []*UpdatedPackage) {
	updatedPackages = []*UpdatedPackage{}
	for _, installed := range installedPackages {
		if installed.InvalidReason != "" {
			continue
		}
		online := bazaarPackagesMap[installed.Name]
		if online == nil || 0 <= semver.Compare("v"+installed.Version, "v"+online.Version) {
			continue
		}
		available := *online
		available.Installed = true
		available.Outdated = true
		available.Current = installed.Current
		updatedPackages = append(updatedPackages, &UpdatedPackage{
			Installed: installed,
			Available: &available,
		})
	}
	return
}

// installedPackageScan 保存一次本地集市包扫描的结果，供同一轮刷新的并发请求复用
type installedPackageScan struct {
	infos             []installedPackageInfo
	basePath          string
	baseURLPathPrefix string
	err               error
}

var installedPackageInfosFlight singleflight.Group
var installedPackageScanFunc = scanInstalledPackageInfos // 扫描入口，便于测试替换

// GetInstalledPackageInfos 获取本地集市包信息，并返回路径相关字段供调用方复用。
// 同一轮刷新里已下载、在线集市和更新检查会并发进入，这里合并为一次目录扫描与清单解析。
func GetInstalledPackageInfos(pkgType string) (installedPackageInfos []installedPackageInfo, basePath, baseURLPathPrefix string, err error) {
	v, _, _ := installedPackageInfosFlight.Do("installedPackageInfos:"+pkgType, func() (any, error) {
		return installedPackageScanFunc(pkgType), nil
	})
	scan := v.(installedPackageScan)
	return cloneInstalledPackageInfos(scan.infos), scan.basePath, scan.baseURLPathPrefix, scan.err
}

// cloneInstalledPackageInfos 为每个调用方复制包对象，避免并发请求就地写入展示字段时互相影响。
func cloneInstalledPackageInfos(infos []installedPackageInfo) []installedPackageInfo {
	if nil == infos {
		return nil
	}
	ret := make([]installedPackageInfo, len(infos))
	for i, info := range infos {
		ret[i] = installedPackageInfo{Pkg: bazaar.ClonePackage(info.Pkg), DirName: info.DirName}
	}
	return ret
}

func installPathsOf(basePath string, entries []os.DirEntry) []string {
	ret := make([]string, len(entries))
	for i, entry := range entries {
		ret[i] = filepath.Join(basePath, entry.Name())
	}
	return ret
}

// scanInstalledPackageInfos 执行一次目录扫描，清单未变化时复用上次解析结果
func scanInstalledPackageInfos(pkgType string) (scan installedPackageScan) {
	layout, ok := bazaar.GetPackageLayout(pkgType)
	if !ok {
		logging.LogErrorf("invalid package type: %s", pkgType)
		scan.err = errors.New("invalid package type")
		return
	}
	scan.basePath, scan.baseURLPathPrefix = layout.BasePath, layout.URLPath
	jsonFileName := layout.Manifest

	dirs, err := bazaar.ReadInstalledPackageDirs(scan.basePath)
	if err != nil {
		logging.LogWarnf("read %s folder failed: %s", pkgType, err)
		scan.err = err
		return
	}
	// 目录列表是缓存的存活范围，卸载后对应清单不再驻留
	bazaar.RetainInstalledPackageCaches(pkgType, installPathsOf(scan.basePath, dirs))
	if len(dirs) == 0 {
		return
	}

	// 过滤内置包
	switch pkgType {
	case "themes":
		filtered := make([]os.DirEntry, 0, len(dirs))
		for _, d := range dirs {
			if isBuiltInTheme(d.Name()) {
				continue
			}
			filtered = append(filtered, d)
		}
		dirs = filtered
	case "icons":
		filtered := make([]os.DirEntry, 0, len(dirs))
		for _, d := range dirs {
			if isBuiltInIcon(d.Name()) {
				continue
			}
			filtered = append(filtered, d)
		}
		dirs = filtered
	}

	for _, dir := range dirs {
		dirName := dir.Name()
		installPath := filepath.Join(scan.basePath, dirName)
		if strings.HasPrefix(dirName, ".siyuan-package-install-") {
			continue
		}
		pkg, parseErr := bazaar.LoadInstalledPackageManifest(pkgType, installPath, filepath.Join(installPath, jsonFileName))
		if nil != parseErr || nil == pkg {
			if pkgType == "templates" && errors.Is(parseErr, os.ErrNotExist) {
				continue
			}
			reason := bazaar.PackageInvalidReasonInvalidManifest
			if errors.Is(parseErr, os.ErrNotExist) {
				containsFile, readErr := bazaar.PackageDirContainsFile(installPath)
				if readErr == nil && !containsFile {
					continue
				}
				reason = bazaar.PackageInvalidReasonMissingManifest
			}
			scan.infos = append(scan.infos, installedPackageInfo{
				Pkg:     &bazaar.Package{Name: dirName, InvalidReason: reason},
				DirName: dirName,
			})
			continue
		}
		if !bazaar.IsValidInstalledPackage(pkg, dirName) {
			reason := bazaar.PackageInvalidReasonInvalidManifest
			if pkg.Name != dirName {
				reason = bazaar.PackageInvalidReasonNameMismatch
			}
			pkg = &bazaar.Package{Name: dirName, InvalidReason: reason}
		}
		scan.infos = append(scan.infos, installedPackageInfo{Pkg: pkg, DirName: dirName})
	}
	return
}

var getInstalledPackagesFlight singleflight.Group

// GetInstalledPackages 获取本地集市包列表
func GetInstalledPackages(pkgType, frontend, keyword string) (installedPackages []*bazaar.Package) {
	key := "getInstalledPackages:" + pkgType + ":" + frontend + ":" + keyword
	v, err, _ := getInstalledPackagesFlight.Do(key, func() (any, error) {
		return getInstalledPackages0(pkgType, frontend, keyword), nil
	})
	if err != nil {
		return []*bazaar.Package{}
	}
	return v.([]*bazaar.Package)
}

func installedPackageBaseURLPath(prefix, packageName string) string {
	return prefix + url.PathEscape(packageName) + "/"
}

func getInstalledPackages0(pkgType, frontend, keyword string) (installedPackages []*bazaar.Package) {
	confAppearanceSnapshot := Conf.LoadAppearance()

	installedPackages = []*bazaar.Package{}

	installedInfos, basePath, baseURLPathPrefix, err := GetInstalledPackageInfos(pkgType)
	if err != nil {
		return
	}
	// 本地没有该类型的集市包时，直接返回，避免请求云端数据
	if len(installedInfos) == 0 {
		return
	}

	for _, info := range installedInfos {
		pkg := info.Pkg
		if pkgType == "plugins" {
			setPluginStorageData(pkg, info.DirName)
		}
		installPath := filepath.Join(basePath, info.DirName)
		baseURLPath := installedPackageBaseURLPath(baseURLPathPrefix, info.DirName)
		// 设置本地集市包的通用元数据
		if !bazaar.SetInstalledPackageMetadata(pkg, installPath, baseURLPath, pkgType) {
			continue
		}
		installedPackages = append(installedPackages, pkg)
	}

	installedPackages = bazaar.FilterPackages(installedPackages, keyword)

	// 设置本地集市包的额外元数据
	var petals []*Petal
	if pkgType == "plugins" {
		petals = getPetals()
	}
	for _, pkg := range installedPackages {
		if pkg.InvalidReason != "" {
			continue
		}
		switch pkgType {
		case "plugins":
			pkg.InstalledIncompatible = new(bazaar.IsIncompatiblePlugin(pkg, frontend))
			petal := getPetalByName(pkg.Name, petals)
			if nil != petal {
				pkg.Enabled = new(petal.Enabled)
				pkg.UserDisabledInPublish = new(petal.UserDisabledInPublish)
			}
		case "themes":
			pkg.InstalledIncompatible = new(bazaar.IsIncompatibleTheme(pkg, frontend))
			pkg.Current = pkg.Name == confAppearanceSnapshot.ThemeDark || pkg.Name == confAppearanceSnapshot.ThemeLight
		case "icons":
			pkg.Current = pkg.Name == confAppearanceSnapshot.Icon
		}
	}
	return
}

// GetInstalledPackageSize 获取本地集市包的安装大小
func GetInstalledPackageSize(pkgType, packageName string) (size int64, hSize string, err error) {
	installedInfos, basePath, _, err := GetInstalledPackageInfos(pkgType)
	if err != nil {
		return
	}
	for _, info := range installedInfos {
		if info.Pkg.Name != packageName {
			continue
		}
		installPath := filepath.Join(basePath, info.DirName)
		return bazaar.GetInstalledPackageSize(pkgType, packageName, installPath)
	}
	err = errors.New("installed package not found")
	return
}

// GetBazaarPackageDetail 获取单个集市包的本地安装信息和在线信息。
//
// 在线集市不可用时仍返回本地信息，避免网络问题阻断已下载包详情。
func GetBazaarPackageDetail(pkgType, packageName, frontend string) (installed, available *bazaar.Package) {
	for _, pkg := range GetInstalledPackages(pkgType, frontend, "") {
		if pkg.InvalidReason != "" {
			continue
		}
		if pkg.Name == packageName {
			installed = pkg
			break
		}
	}

	availablePackages, err := bazaar.GetBazaarPackagesMap(pkgType, frontend)
	if err != nil {
		return
	}
	available = availablePackages[packageName]
	if available == nil || installed == nil {
		return
	}

	available.Installed = true
	available.Outdated = 0 > semver.Compare("v"+installed.Version, "v"+available.Version)
	available.Current = installed.Current
	refreshInstalledPackageREADME(pkgType, installed, available)
	return
}

func refreshInstalledPackageREADME(pkgType string, installed, available *bazaar.Package) {
	if installed == nil || available == nil || installed.Version != available.Version || available.RepoRef == "" {
		return
	}
	installedInfos, basePath, baseURLPathPrefix, err := GetInstalledPackageInfos(pkgType)
	if err != nil {
		return
	}
	for _, info := range installedInfos {
		if info.Pkg.InvalidReason != "" || info.Pkg.Name != installed.Name {
			continue
		}
		installPath := filepath.Join(basePath, info.DirName)
		baseURLPath := installedPackageBaseURLPath(baseURLPathPrefix, info.DirName)
		bazaar.RefreshInstalledPackageREADME(installed, installPath, baseURLPath, available.RepoURL, available.RepoRef)
		return
	}
}

// GetBazaarPackages 获取在线集市包列表
func GetBazaarPackages(pkgType, frontend, keyword string) (bazaarPackages []*bazaar.Package) {
	bazaarPackages = bazaar.GetBazaarPackages(pkgType, frontend)
	return enrichBazaarPackages(bazaarPackages, pkgType, keyword)
}

// GetBazaarPackagesWithError 获取在线集市包，并保留网络错误供工具调用方区分空列表与请求失败。
func GetBazaarPackagesWithError(pkgType, frontend, keyword string) ([]*bazaar.Package, error) {
	packages, err := bazaar.GetBazaarPackagesMap(pkgType, frontend)
	if err != nil {
		return nil, err
	}
	list := make([]*bazaar.Package, 0, len(packages))
	for _, pkg := range packages {
		list = append(list, pkg)
	}
	return enrichBazaarPackages(list, pkgType, keyword), nil
}

func enrichBazaarPackages(bazaarPackages []*bazaar.Package, pkgType, keyword string) []*bazaar.Package {
	confAppearanceSnapshot := Conf.LoadAppearance()

	bazaarPackages = bazaar.FilterPackages(bazaarPackages, keyword)
	installedInfos, _, _, err := GetInstalledPackageInfos(pkgType)
	if err != nil {
		return bazaarPackages
	}
	installedMap := make(map[string]*bazaar.Package, len(installedInfos))
	for _, info := range installedInfos {
		if info.Pkg.InvalidReason != "" {
			continue
		}
		installedMap[info.Pkg.Name] = info.Pkg
	}
	for _, pkg := range bazaarPackages {
		installedPkg, ok := installedMap[pkg.Name]
		if !ok {
			continue
		}
		pkg.Installed = true
		pkg.Outdated = 0 > semver.Compare("v"+installedPkg.Version, "v"+pkg.Version)
		switch pkgType {
		case "themes":
			pkg.Current = pkg.Name == confAppearanceSnapshot.ThemeDark || pkg.Name == confAppearanceSnapshot.ThemeLight
		case "icons":
			pkg.Current = pkg.Name == confAppearanceSnapshot.Icon
		}
	}
	return bazaarPackages
}

func GetBazaarPackageREADME(ctx context.Context, repoURL, repoHash, pkgType string) (ret string) {
	ret = bazaar.GetBazaarPackageREADME(ctx, repoURL, repoHash, pkgType)
	return
}

// installBazaarPackageContext 下载并安装集市包，在提交前响应取消。
func installBazaarPackageContext(ctx context.Context, pkgType, repoURL, repoHash, repoRef, packageName string) (meta installMeta, err error) {
	installPath, jsonFileName, err := getPackageInstallPath(pkgType, packageName)
	if err != nil {
		return
	}

	installedPkg, parseErr := bazaar.ParsePackageJSON(filepath.Join(installPath, jsonFileName))
	meta.update = parseErr == nil && installedPkg != nil && installedPkg.Name == packageName

	if pkgType == "templates" {
		if err = InvalidateTemplateHTTPFilePath(installPath); err != nil {
			return
		}
	}
	options := bazaar.PackageInstallOptions{Context: ctx}
	if pkgType == "plugins" {
		setPluginPublishInstallOptions(packageName, &options)
	}
	_, err = bazaar.InstallPackageWithOptions(repoURL, repoHash, repoRef, installPath, Conf.System.Load().ID, pkgType, packageName, meta.update, options)
	if err != nil {
		err = fmt.Errorf(Conf.Language(46), packageName, err)
	} else {
		IncSyncIfNeeded(installPath)
	}
	return
}

// finishInstall 集市包安装后的处理（刷新外观、推送插件重载等）；批量更新时同类型只执行一次
//
//   - themeOptions：仅在新安装主题（meta.update 为 false）时写入外观；批量覆盖更新不会用到
//   - applyNewAppearance：控制新安装图标是否自动应用；本地安装不自动应用
func finishInstall(pkgType string, items []batchInstallItem, themeOptions *ThemeInstallOptions, applyNewAppearance bool) {
	if 1 > len(items) {
		return
	}

	switch pkgType {
	case "plugins":
		reloadPluginSet := hashset.New()
		for _, item := range items {
			if !item.meta.update {
				continue
			}
			petal := GetPetalByName(item.name)
			if nil != petal && petal.Enabled {
				_, err := SetPetalEnabled(petal.Name, petal.Enabled) // 重新加载插件内容
				if err != nil {
					logging.LogErrorf("reload plugin [%s] after update failed: %s", item.name, err)
					util.PushErrMsg(err.Error(), 5000)
					continue
				}
				reloadPluginSet.Add(item.name)
			}
		}
		if 0 < reloadPluginSet.Size() {
			PushReloadPlugin(nil, nil, reloadPluginSet, nil, "", "")
		}
	case "themes":
		for _, item := range items {
			if !item.meta.update && nil != themeOptions {
				// 新安装主题时才自动切换 https://github.com/siyuan-note/siyuan/issues/4966
				theme, err := bazaar.ParsePackageJSON(filepath.Join(util.AppearancePackagePath("themes", item.name), "theme.json"))
				themeJS := gulu.File.IsExist(filepath.Join(util.AppearancePackagePath("themes", item.name), "theme.js"))
				UpdateAppearanceConf(func(appearance *conf.Appearance) {
					applied := false
					if nil == err && nil != theme && nil != theme.Modes {
						for _, mode := range *theme.Modes {
							switch mode {
							case "light":
								appearance.ThemeLight = item.name
								applied = true
							case "dark":
								appearance.ThemeDark = item.name
								applied = true
							}
						}
					}
					if !applied {
						if 0 == themeOptions.Mode {
							appearance.ThemeLight = item.name
						} else {
							appearance.ThemeDark = item.name
						}
					}
					appearance.Mode = themeOptions.Mode
					appearance.ModeOS = themeOptions.ModeOS
					appearance.ThemeJS = themeJS
				})
			}
		}
		var names []string
		for _, item := range items {
			names = append(names, item.name)
		}
		refreshAppearancePackages(names, nil)
	case "icons":
		for _, item := range items {
			if !item.meta.update && applyNewAppearance {
				// 新安装图标时才自动切换
				UpdateAppearanceConf(func(appearance *conf.Appearance) { appearance.Icon = item.name })
			}
		}
		var names []string
		for _, item := range items {
			names = append(names, item.name)
		}
		refreshAppearancePackages(nil, names)
	}
	pushBazaarChanged(pkgType)
}

// 集市包落盘并完成运行时处理后，通知所有前端更新本地安装状态。
var pushBazaarChanged = func(pkgType string) {
	util.BroadcastByType("main", "bazaarChanged", 0, "", []string{pkgType})
}

// InstallBazaarPackage 安装集市包，themeOptions 仅在 pkgType 为 "themes" 时生效
func InstallBazaarPackage(pkgType, repoURL, repoHash, repoRef, packageName string, themeOptions *ThemeInstallOptions) error {
	return InstallBazaarPackageContext(context.Background(), pkgType, repoURL, repoHash, repoRef, packageName, themeOptions)
}

// InstallBazaarPackageContext 在下载、解压和替换前响应请求取消，替换完成后仍执行运行时刷新。
func InstallBazaarPackageContext(ctx context.Context, pkgType, repoURL, repoHash, repoRef, packageName string, themeOptions *ThemeInstallOptions) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	meta, err := installBazaarPackageContext(ctx, pkgType, repoURL, repoHash, repoRef, packageName)
	if err != nil {
		return err
	}
	finishInstall(pkgType, []batchInstallItem{{name: packageName, meta: meta}}, themeOptions, true)
	return nil
}

// InstallLocalBazaarPackage 安装上传的本地集市包。
func InstallLocalBazaarPackage(archivePath, frontend string, overwrite bool) (result *LocalBazaarPackageInstallResult, err error) {
	return InstallLocalBazaarPackageWithOptions(archivePath, frontend, overwrite, LocalBazaarInstallOptions{})
}

func InstallLocalBazaarPackageWithOptions(archivePath, frontend string, overwrite bool, options LocalBazaarInstallOptions) (result *LocalBazaarPackageInstallResult, err error) {
	ctx := options.Context
	if ctx == nil {
		ctx = context.Background()
	}
	check := func() error {
		if err := ctx.Err(); err != nil {
			return err
		}
		if options.Recheck != nil {
			if err := options.Recheck(); err != nil {
				return err
			}
		}
		return ctx.Err()
	}
	if err = check(); err != nil {
		return nil, err
	}
	pkgType, pkg, sourcePath, packageHash, cleanup, err := bazaar.ExtractLocalPackageWithHashContext(ctx, archivePath, options.ExpectedPackageHash)
	if err != nil {
		return nil, err
	}
	defer cleanup()
	if err = check(); err != nil {
		return nil, err
	}

	result = &LocalBazaarPackageInstallResult{
		PackageType:   pkgType,
		PackageName:   pkg.Name,
		MinAppVersion: pkg.MinAppVersion,
		PackageHash:   packageHash,
	}
	installPath, _, err := getPackageInstallPath(pkgType, pkg.Name)
	if err != nil {
		return result, err
	}
	if (pkgType == "themes" && isBuiltInTheme(pkg.Name)) || (pkgType == "icons" && isBuiltInIcon(pkg.Name)) {
		return result, errors.New("built-in marketplace package cannot be overwritten")
	}
	if bazaar.IsBelowRequiredAppVersion(pkg) {
		return result, fmt.Errorf("%w: SiYuan %s or later is required", ErrLocalBazaarPackageIncompatible, pkg.MinAppVersion)
	}
	if (pkgType == "plugins" && bazaar.IsIncompatiblePlugin(pkg, frontend)) ||
		(pkgType == "themes" && bazaar.IsIncompatibleTheme(pkg, frontend)) {
		return result, ErrLocalBazaarPackageIncompatible
	}

	if err = localBazaarInstallLock.Acquire(ctx, 1); err != nil {
		return result, err
	}
	defer localBazaarInstallLock.Release(1)
	if err = check(); err != nil {
		return result, err
	}
	containsFile, statErr := bazaar.PackageDirContainsFile(installPath)
	if statErr != nil && !os.IsNotExist(statErr) {
		return result, statErr
	}
	result.Updated = containsFile
	if result.Updated && !overwrite {
		return result, ErrLocalBazaarPackageExists
	}
	if pkgType == "templates" {
		if err = InvalidateTemplateHTTPFilePath(installPath); err != nil {
			return result, err
		}
	}
	installOptions := bazaar.PackageInstallOptions{ExpectedInstalledRevision: options.ExpectedInstalledRevision, Context: ctx, Recheck: check}
	if pkgType == "plugins" {
		setPluginPublishInstallOptions(pkg.Name, &installOptions)
	}
	installed, err := bazaar.InstallLocalPackageWithOptions(sourcePath, installPath, pkgType, pkg.Name, result.Updated, installOptions)
	if installed != nil {
		result.InstalledRevision, result.PreviousRevision = installed.InstalledRevision, installed.PreviousRevision
	}
	if err != nil {
		return result, err
	}
	IncSyncIfNeeded(installPath)
	finishInstall(pkgType, []batchInstallItem{{name: pkg.Name, meta: installMeta{update: result.Updated}}}, nil, false)
	return result, nil
}

// UpdateBazaarPackage 使用在线集市数据更新本地集市包
func UpdateBazaarPackage(pkgType, packageName, frontend string) error {
	return UpdateBazaarPackageContext(context.Background(), pkgType, packageName, frontend)
}

// UpdateBazaarPackageContext 保留在线索引的更新限制，并传递取消信号到安装提交前。
func UpdateBazaarPackageContext(ctx context.Context, pkgType, packageName, frontend string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if _, _, err := getPackageInstallPath(pkgType, packageName); err != nil {
		return err
	}
	updatedPackages, err := getUpdatedPackages(pkgType, frontend)
	if err != nil {
		return err
	}
	for _, updated := range updatedPackages {
		if updated.Installed == nil || updated.Available == nil || updated.Installed.Name != packageName {
			continue
		}
		if updated.Available.DisallowUpdate {
			return errors.New("marketplace package update is not allowed")
		}
		return InstallBazaarPackageContext(ctx, pkgType, updated.Available.RepoURL, updated.Available.RepoHash,
			updated.Available.RepoRef, packageName, nil)
	}
	return errors.New("marketplace package update not found")
}

func getPackageUninstallPath(pkgType, packageName string) (installPath string, err error) {
	installedInfos, basePath, _, err := GetInstalledPackageInfos(pkgType)
	if err != nil {
		return "", err
	}
	for _, info := range installedInfos {
		if info.Pkg.Name == packageName {
			return filepath.Join(basePath, info.DirName), nil
		}
	}
	return "", errors.New("installed package not found")
}

// restartKernelPlugin 重新启动已停止的内核插件，未启用的插件不会启动。不修改 petals.json，否则会撤销用户同时进行的停用。
func restartKernelPlugin(name string) {
	defer logging.Recover()
	for _, petal := range loadPetals("", false, true, []string{name}) {
		if OnKernelPluginStart != nil {
			OnKernelPluginStart(petal)
		}
		// 读取启用状态之后，插件可能在启动之前被停用或卸载。
		if current := GetPetalByName(name); (current == nil || !current.Enabled) && OnKernelPluginStop != nil {
			OnKernelPluginStop(petal)
		}
	}
}

func UninstallPackage(pkgType, packageName string) error {
	installPath, err := getPackageUninstallPath(pkgType, packageName)
	if err != nil {
		return err
	}

	if pkgType == "plugins" {
		// 停止正在运行的内核插件，否则它在卸载后仍继续运行。onunload 可能调用使用 pluginPublishLock 的接口，因此在获取锁之前停止。
		stopKernelPlugin := func() {
			if OnKernelPluginStop != nil {
				OnKernelPluginStop(&Petal{Name: packageName})
			}
		}
		stopKernelPlugin()
		unchanged := false
		defer func() {
			if unchanged {
				// 没有删除任何内容，插件仍然处于安装状态，恢复运行。插件的 onload 可能很久才完成，不等待它，以便立即返回卸载失败的原因。
				go restartKernelPlugin(packageName)
				return
			}
			// 卸载期间，启动全部插件的过程仍可能从 petals.json 读取到它并启动，因此卸载完成并释放锁之后再停止一次。
			stopKernelPlugin()
		}()
		pluginPublishLock.Lock()
		defer pluginPublishLock.Unlock()
		if err = removePluginPublishData(packageName); err != nil {
			unchanged = true
			return err
		}
	}
	// 删除可能部分成功，提前记录目录内是否存在参与同步的文件。
	affectsSync := PathsAffectSync(installPath)
	defer func() {
		if affectsSync {
			IncSync()
		}
	}()
	if pkgType == "templates" {
		if err = InvalidateTemplateHTTPFilePath(installPath); err != nil {
			return err
		}
	}
	err = bazaar.UninstallPackage(installPath)
	if err != nil {
		return fmt.Errorf(Conf.Language(47), err.Error())
	}

	// 删除集市包的持久化信息
	bazaar.RemovePackageInfo(pkgType, packageName)
	bazaar.InvalidateInstalledPackageCaches(pkgType, packageName)

	switch pkgType {
	case "plugins":
		petals := getPetals()
		var tmp []*Petal
		for i, petal := range petals {
			if petal.Name != packageName {
				tmp = append(tmp, petals[i])
			}
		}
		petals = tmp
		savePetals(petals)

		uninstallPluginSet := hashset.New(packageName)
		PushReloadPlugin(uninstallPluginSet, nil, nil, nil, "", "")
	case "themes":
		refreshAppearancePackages([]string{packageName}, nil)
	case "icons":
		refreshAppearancePackages(nil, []string{packageName})
	}
	pushBazaarChanged(pkgType)

	return nil
}

// isBuiltInTheme 通过包名或目录名判断是否为内置主题
func isBuiltInTheme(name string) bool {
	return strings.EqualFold("daylight", name) || strings.EqualFold("midnight", name)
}

// isBuiltInIcon 通过包名或目录名判断是否为内置图标
func isBuiltInIcon(name string) bool {
	return strings.EqualFold("litheness", name)
}
