// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"bytes"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"

	"github.com/88250/gulu"
	"github.com/siyuan-note/dejavu"
	"github.com/siyuan-note/dejavu/entity"
	"github.com/siyuan-note/filelock"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/bazaar"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/util"
	"golang.org/x/sync/singleflight"
)

// Petal represents a plugin's management status.
type Petal struct {
	Name                  string `json:"name"`                     // Plugin name
	DisplayName           string `json:"displayName"`              // Plugin display name
	Version               string `json:"version"`                  // Plugin version
	Enabled               bool   `json:"enabled"`                  // Whether enabled
	Incompatible          bool   `json:"incompatible"`             // Whether incompatible
	DisabledInPublish     bool   `json:"disabledInPublish"`        // Whether disabled in publish mode
	UserDisabledInPublish bool   `json:"userDisabledInPublish"`    // 是否由用户在发布服务中禁用
	DisallowInstall       bool   `json:"disallowInstall"`          // Whether disallow install
	SettingsWindow        bool   `json:"settingsWindow,omitempty"` // 已验证设置窗口运行声明

	JS     string         `json:"js"`     // JS code
	CSS    string         `json:"css"`    // CSS code
	I18n   map[string]any `json:"i18n"`   // i18n text
	Kernel KernelPetal    `json:"kernel"` // Kernel plugin info
}

type KernelPetal struct {
	JS           string `json:"js"`           // Kernel JS code
	Existed      bool   `json:"existed"`      // Whether kernel.js is exist
	Incompatible bool   `json:"incompatible"` // Whether incompatible
}

var (
	OnKernelPluginStart func(petal *Petal) // Called when a plugin is enabled (after loading and starting the plugin)
	OnKernelPluginStop  func(petal *Petal) // Called when a plugin is disabled (before stopping and unloading the plugin)
	// 同步登记旧实例卸载时应保留的文件，返回的函数在后台重载结束后调用。
	PrepareKernelPluginReload func(name string, paths []string, reload bool) func()
	OnKernelPluginReload      func(name string) // Called in the background when a plugin may have changed on disk
	OnKernelPluginsStart      func()            // Called to start all valid plugins
	OnKernelPluginsStop       func()            // Called to stopping all valid plugins
)

func SetPetalEnabled(name string, enabled bool) (ret *Petal, err error) {
	found, version, displayName, incompatible, disabledInPublish, disallowInstall, kernelIncompatible := bazaar.ParseInstalledPlugin(name, "")
	if !found {
		err = fmt.Errorf("plugin [%s] not found", name)
		logging.LogErrorf("%s", err)
		return
	}

	ret, err = updatePetal(name, func(petal *Petal) error {
		petal.Version = version
		petal.DisplayName = displayName
		petal.Enabled = enabled
		petal.Incompatible = incompatible
		petal.DisabledInPublish = disabledInPublish
		petal.DisallowInstall = disallowInstall
		petal.Kernel = KernelPetal{
			Incompatible: kernelIncompatible,
		}

		if enabled && disallowInstall {
			return fmt.Errorf("require upgrade SiYuan to use this plugin [%s]", name)
		}
		return nil
	})
	if err != nil {
		logging.LogInfof("%s", err)
		return
	}

	loadCode(ret)

	// Hook kernel plugin lifecycle (callbacks avoid circular import with plugin package)
	if enabled {
		if OnKernelPluginStart != nil {
			OnKernelPluginStart(ret)
		}
	} else {
		if OnKernelPluginStop != nil {
			OnKernelPluginStop(ret)
		}
	}
	return
}

func SetPetalPublishEnabled(name string, enabled bool) (ret *Petal, err error) {
	found, version, displayName, incompatible, disabledInPublish, disallowInstall, kernelIncompatible := bazaar.ParseInstalledPlugin(name, "")
	if !found {
		err = fmt.Errorf("plugin [%s] not found", name)
		logging.LogErrorf("%s", err)
		return
	}

	ret, err = updatePetal(name, func(petal *Petal) error {
		petal.Version = version
		petal.DisplayName = displayName
		petal.Incompatible = incompatible
		petal.DisabledInPublish = disabledInPublish
		petal.UserDisabledInPublish = !enabled
		petal.DisallowInstall = disallowInstall
		petal.Kernel.Incompatible = kernelIncompatible
		return nil
	})
	return
}

func updatePetal(name string, update func(petal *Petal) error) (ret *Petal, err error) {
	petalsStoreLock.Lock()
	defer petalsStoreLock.Unlock()

	petals := getPetals0()
	ret = getPetalByName(name, petals)
	if ret == nil {
		ret = &Petal{Name: name}
		petals = append(petals, ret)
	}
	if err = update(ret); err != nil {
		return
	}
	err = savePetals0(petals)
	if err == nil {
		IncSyncIfNeeded(filepath.Join(util.DataDir, "storage", "petal", "petals.json"))
	}
	return
}

func getPetalByName(name string, petals []*Petal) (ret *Petal) {
	for _, p := range petals {
		if name == p.Name {
			ret = p
			break
		}
	}
	return
}

func GetPetalByName(name string) (ret *Petal) {
	petals := getPetals()
	return getPetalByName(name, petals)
}

var loadPetalsFlight singleflight.Group

// IsPetalsEnabled returns whether petals are enabled and trusted to be loaded
func IsPetalsEnabled() bool {
	return petalsEnabled(Conf.Bazaar.Load())
}

func petalsEnabled(confBazaarSnapshot *conf.Bazaar) bool {

	if confBazaarSnapshot.PetalDisabled {
		return false
	}

	if !confBazaarSnapshot.Trust {
		// 移动端为了兼容通过同步获得的已有插件，不要求先确认集市信任；桌面端和 Docker 容器仍需用户手动确认
		if util.Container == util.ContainerStd || util.Container == util.ContainerDocker {
			return false
		}
	}
	return true
}

func normalizePetalNames(names []string) []string {
	if names == nil {
		return nil
	}
	ret := append([]string{}, names...)
	slices.Sort(ret)
	return slices.Compact(ret)
}

func loadPetalsKey(frontend string, isPublish bool, names []string) string {
	key, _ := json.Marshal(struct {
		Frontend  string
		IsPublish bool
		Names     []string
	}{frontend, isPublish, names})
	return "loadPetals:" + string(key)
}

func LoadPetals(frontend string, isPublish bool, names []string) (ret []*Petal) {
	// 调用 setPetalEnabled 接口之后推送消息到所有前端实例，接着会同时调用 loadPetals 接口，合并相同类型的请求为一次执行
	names = normalizePetalNames(names)
	key := loadPetalsKey(frontend, isPublish, names)
	v, err, _ := loadPetalsFlight.Do(key, func() (any, error) {
		return loadPetals(frontend, isPublish, false, names), nil
	})
	if err != nil {
		return []*Petal{}
	}
	return v.([]*Petal)
}

func LoadKernelPetals() (ret []*Petal) {
	v, err, _ := loadPetalsFlight.Do("loadKernelPetals", func() (any, error) {
		return loadPetals("", false, true, nil), nil
	})
	if err != nil {
		return []*Petal{}
	}
	return v.([]*Petal)
}

// LoadKernelPetal 从磁盘读取一个内核插件，返回 nil 表示它不应运行：已停用、已删除，或不能作为内核插件运行。已启用的插件缺少 kernel.js 时
// 返回的 Kernel.Existed 为 false，同样不应运行。kernel.js 存在而插件不完整，或者有文件无法读取时返回错误，由调用方保持插件现状，例如
// 同步中断后其余文件尚未到达。与 loadPetals 不同，它不调用 OnKernelPluginStop，因此可以在持有插件的锁时调用。
func LoadKernelPetal(name string) (ret *Petal, err error) {
	petals, err := readPetals()
	if err != nil {
		return nil, err
	}
	petal := getPetalByName(name, petals)
	if petal == nil || !petal.Enabled {
		return
	}
	pluginDir := filepath.Join(util.DataDir, "plugins", name)
	if !filelock.IsExist(filepath.Join(pluginDir, "kernel.js")) {
		if filelock.IsExist(filepath.Join(pluginDir, "plugin.json")) {
			ret = petal
		}
		return
	}
	found, version, displayName, incompatible, disabledInPublish, disallowInstall, kernelIncompatible := bazaar.ParseInstalledPlugin(name, "")
	if !found {
		return nil, fmt.Errorf("plugin [%s] manifest is missing or invalid", name)
	}
	if disallowInstall || kernelIncompatible {
		return
	}
	petal.Version, petal.DisplayName, petal.Incompatible, petal.DisabledInPublish, petal.DisallowInstall,
		petal.Kernel.Incompatible = version, displayName, incompatible, disabledInPublish, disallowInstall, kernelIncompatible
	if err = loadKernelCode(petal); err != nil {
		return nil, err
	}
	if !petal.Kernel.Existed {
		return nil, fmt.Errorf("plugin [%s] is incomplete or cannot be read", name)
	}
	return petal, nil
}

// reloadKernelPlugins 在仓库操作写入、删除插件的文件或修改启用状态之后，使这些插件的内核部分跟随变更。onload 与 onunload 可能很久才完成，
// 并且要在仓库操作结束写保护之后才能保存数据，因此在后台执行，仓库操作不等待它们。
func reloadKernelPlugins(changes *dejavu.MergeResult) {
	reload := OnKernelPluginReload
	if reload == nil {
		return
	}
	type pluginChange struct {
		reload bool
		paths  []string
	}
	affected := map[string]*pluginChange{}
	plugin := func(name string) *pluginChange {
		if affected[name] == nil {
			affected[name] = &pluginChange{}
		}
		return affected[name]
	}
	for _, files := range [][]*entity.File{changes.Upserts, changes.Removes} {
		for _, file := range files {
			if path, ok := strings.CutPrefix(file.Path, "/storage/petal/"); ok {
				if name, relative, found := strings.Cut(path, "/"); found && relative != "" {
					change := plugin(name)
					change.paths = append(change.paths, relative)
				}
			} else if path, ok := strings.CutPrefix(file.Path, "/plugins/"); ok {
				if name, _, found := strings.Cut(path, "/"); found {
					plugin(name).reload = true
				}
			}
		}
	}
	for _, petals := range [][]string{changes.UpsertPetals, changes.RemovePetals} {
		for _, name := range petals {
			plugin(name).reload = true
		}
	}
	for name, change := range affected {
		// 在工作空间解除写保护前登记，源码监听也可能先于后台任务触发同一插件的重载。
		var finish func()
		if PrepareKernelPluginReload != nil {
			finish = PrepareKernelPluginReload(name, change.paths, change.reload)
		}
		if !change.reload {
			continue
		}
		go func() {
			defer logging.Recover()
			if finish != nil {
				defer finish()
			}
			reload(name)
		}()
	}
}

// LoadSettingsWindowPetals 保留启用、信任、前端兼容和发布权限检查，只返回主动声明支持设置窗口的插件。
func LoadSettingsWindowPetals(frontend string, isPublish bool, names []string) (ret []*Petal) {
	ret = []*Petal{}
	for _, petal := range LoadPetals(frontend, isPublish, names) {
		manifest, err := bazaar.ParsePackageJSON(filepath.Join(util.DataDir, "plugins", petal.Name, "plugin.json"))
		if err == nil && bazaar.IsValidInstalledPackage(manifest, petal.Name) && manifest.SettingsWindow {
			copy := *petal
			copy.SettingsWindow = true
			ret = append(ret, &copy)
		}
	}
	return
}

func loadPetals(frontend string, isPublish, isKernel bool, names []string) (ret []*Petal) {
	ret = []*Petal{}

	if !IsPetalsEnabled() {
		return
	}
	if names != nil && len(names) == 0 {
		return
	}
	selected := make(map[string]struct{}, len(names))
	for _, name := range names {
		selected[name] = struct{}{}
	}

	var petalNames []string
	petals := getPetals()
	pluginDirs := bazaar.ListInstalledPluginDirs()
	for _, petal := range petals {
		if names != nil {
			if _, ok := selected[petal.Name]; !ok {
				continue
			}
		}
		found, version, displayName, incompatible, disabledInPublish, disallowInstall, kernelIncompatible :=
			bazaar.ParseInstalledPluginIn(pluginDirs, petal.Name, frontend)
		if !found {
			logging.LogWarnf("plugin [%s] manifest is invalid, skip loading", petal.Name)
			continue
		}
		petal.Version, petal.DisplayName, petal.Incompatible, petal.DisabledInPublish, petal.DisallowInstall,
			petal.Kernel.Incompatible = version, displayName, incompatible, disabledInPublish, disallowInstall, kernelIncompatible
		if !petal.Enabled {
			// disabled plugin
			continue
		}

		if isKernel {
			// kernel plugin
			if petal.Kernel.Incompatible {
				// incompatible kernel plugin
				continue
			}
		} else {
			// client plugin
			if petal.Incompatible {
				// incompatible client plugin
				continue
			}
		}

		if petal.DisallowInstall {
			// 只停止本机运行的内核插件，启用状态由用户设置并参与同步。
			if OnKernelPluginStop != nil {
				OnKernelPluginStop(petal)
			}
			logging.LogInfof("plugin [%s] requires a newer SiYuan version, skip loading", petal.Name)
			continue
		}
		if isPublish && !isPetalAccessableInPublish(petal, disabledInPublish, disallowInstall) {
			continue
		}

		if isPublish {
			if !loadPluginPublishCode(petal) {
				continue
			}
		} else if isKernel {
			loadKernelCode(petal)
		} else {
			loadCode(petal)
		}
		if isKernel {
			if !petal.Kernel.Existed {
				logging.LogWarnf("plugin [%s] kernel.js not found, skip loading as kernel plugin", petal.Name)
				continue
			}
		}

		ret = append(ret, petal)
		petalNames = append(petalNames, petal.Name)
	}

	logging.LogInfof("loaded petals [frontend=%s, isPublish=%v, isKernel=%v, petals=[%s]]", frontend, isPublish, isKernel, strings.Join(petalNames, ","))
	return
}

func loadCode(petal *Petal) {
	pluginDir := filepath.Join(util.DataDir, "plugins", petal.Name)
	jsPath := filepath.Join(pluginDir, "index.js")
	if !filelock.IsExist(jsPath) {
		logging.LogErrorf("plugin [%s] index.js not found", petal.Name)
		return
	}

	data, err := util.ReadFileWithoutFatal(jsPath)
	if err != nil {
		logging.LogErrorf("read plugin [%s] index.js failed: %s", petal.Name, err)
		return
	}
	petal.JS = string(data)

	loadKernelJS(petal, pluginDir)

	cssPath := filepath.Join(pluginDir, "index.css")
	if filelock.IsExist(cssPath) {
		data, err = util.ReadFileWithoutFatal(cssPath)
		if err != nil {
			logging.LogErrorf("read plugin [%s] index.css failed: %s", petal.Name, err)
		} else {
			petal.CSS = string(data)
		}
	}

	loadI18n(petal, pluginDir)
}

// loadKernelCode 只读取内核插件运行所需的 kernel.js 与 i18n，不读取可能有数 MB 的前端代码。与 loadCode 一致，缺少 index.js 的
// 插件视为不完整，不加载。返回读取 i18n 时的错误，此时仍可以加载没有界面文本的插件。
func loadKernelCode(petal *Petal) (err error) {
	pluginDir := filepath.Join(util.DataDir, "plugins", petal.Name)
	if !filelock.IsExist(filepath.Join(pluginDir, "index.js")) {
		logging.LogErrorf("plugin [%s] index.js not found", petal.Name)
		return
	}
	if loadKernelJS(petal, pluginDir); petal.Kernel.Existed {
		err = loadI18n(petal, pluginDir)
	}
	return
}

// loadKernelJS 读取插件的 kernel.js，不存在时保持 petal 不变。
func loadKernelJS(petal *Petal, pluginDir string) {
	kernelJsPath := filepath.Join(pluginDir, "kernel.js")
	if !filelock.IsExist(kernelJsPath) {
		return
	}
	data, err := util.ReadFileWithoutFatal(kernelJsPath)
	if err != nil {
		logging.LogErrorf("read plugin [%s] kernel.js failed: %s", petal.Name, err)
		return
	}
	petal.Kernel.JS = string(data)
	petal.Kernel.Existed = true
}

// loadI18n 读取插件的界面文本，按当前语言、英文、简体中文的顺序选取文件。只返回读取失败的错误，不返回内容无效的错误，因为后者不会自行恢复。
func loadI18n(petal *Petal, pluginDir string) (err error) {
	i18nDir := filepath.Join(pluginDir, "i18n")
	if gulu.File.IsDir(i18nDir) {
		langJSONs, readErr := os.ReadDir(i18nDir)
		if nil != readErr {
			logging.LogErrorf("read plugin [%s] i18n failed: %s", petal.Name, readErr)
			err = readErr
		} else {
			var langFiles []string
			found := make(map[string]bool)
			for _, langJSON := range langJSONs {
				name := langJSON.Name()
				if langJSON.IsDir() || !strings.HasSuffix(name, ".json") {
					continue
				}
				langFiles = append(langFiles, name)
				found[name] = true
			}
			if 0 < len(langFiles) {
				// 按 Conf.Lang、en、zh-CN 及其历史下划线文件名依次回退，最后取首个可用文件
				candidates := make([]string, 0, 6)
				candidateSeen := make(map[string]bool, 6)
				for _, lang := range []string{Conf.Lang, "en", "zh-CN"} {
					for _, name := range []string{lang, util.LangToLegacy(lang)} {
						fileName := name + ".json"
						if candidateSeen[fileName] {
							continue
						}
						candidateSeen[fileName] = true
						candidates = append(candidates, fileName)
					}
				}
				preferredLang := ""
				for _, c := range candidates {
					if found[c] {
						preferredLang = c
						break
					}
				}
				if "" == preferredLang {
					preferredLang = langFiles[0]
				}

				langFilePath := filepath.Join(i18nDir, preferredLang)
				if gulu.File.IsExist(langFilePath) {
					data, readErr := util.ReadFileWithoutFatal(langFilePath)
					if readErr != nil {
						logging.LogErrorf("read plugin [%s] i18n failed: %s", petal.Name, readErr)
						err = readErr
					} else {
						petal.I18n = map[string]any{}
						if parseErr := gulu.JSON.UnmarshalJSON(data, &petal.I18n); parseErr != nil {
							logging.LogErrorf("unmarshal plugin [%s] i18n failed: %s", petal.Name, parseErr)
						}
					}
				}
			}
		}
	}
	return
}

var (
	petalsStoreLock           = sync.Mutex{}
	petalsCheckouts           int  // 正在执行的可能写入 petals.json 和插件目录的仓库操作数量，由 petalsStoreLock 保护
	petalsCheckoutInterrupted bool // 仓库操作写入 petals.json 之后未能完成，插件目录可能尚未写入，由 petalsStoreLock 保护
)

// keepPetalsDuringCheckout 执行可能写入 petals.json 和插件目录的仓库操作。petals.json 可能先于插件目录写入，因此操作期间读取插件列表时
// 保留没有清单的插件，由操作结束之后的读取清理。加锁计数可以等待正在进行的清理结束，避免清理结果覆盖仓库操作写入的 petals.json。
//
// checkout 返回是否已写入全部文件。仓库操作被取消或失败时不会撤回已写入的文件，因此 petals.json 有变化时继续保留，直到之后的仓库操作
// 写入其余的插件目录。
func keepPetalsDuringCheckout(checkout func() bool) {
	confPath := filepath.Join(util.DataDir, "storage", "petal", "petals.json")
	petalsStoreLock.Lock()
	petalsCheckouts++
	before, _ := util.ReadFileWithoutFatal(confPath)
	petalsStoreLock.Unlock()

	completed := false
	defer func() {
		petalsStoreLock.Lock()
		defer petalsStoreLock.Unlock()
		petalsCheckouts--
		if completed {
			petalsCheckoutInterrupted = false
		} else if after, _ := util.ReadFileWithoutFatal(confPath); !bytes.Equal(before, after) {
			petalsCheckoutInterrupted = true
		}
	}()
	completed = checkout()
}

// removePetal 在同一次加锁内读取、移除并保存，避免覆盖同时进行的其他插件的状态修改。
func removePetal(name string) {
	petalsStoreLock.Lock()
	defer petalsStoreLock.Unlock()

	petals := slices.DeleteFunc(getPetals0(), func(petal *Petal) bool { return petal.Name == name })
	if err := savePetals0(petals); err == nil {
		IncSyncIfNeeded(filepath.Join(util.DataDir, "storage", "petal", "petals.json"))
	}
}

func savePetals0(petals []*Petal) (err error) {
	if 1 > len(petals) {
		petals = []*Petal{}
	}

	petalDir := filepath.Join(util.DataDir, "storage", "petal")
	confPath := filepath.Join(petalDir, "petals.json")
	data, err := gulu.JSON.MarshalIndentJSON(petals, "", "\t")
	if err != nil {
		logging.LogErrorf("marshal petals failed: %s", err)
		return
	}
	if err = filelock.WriteFile(confPath, data); err != nil {
		logging.LogErrorf("write petals [%s] failed: %s", confPath, err)
		return
	}
	return
}

func getPetals() (ret []*Petal) {
	ret, _ = readPetals()
	return
}

func readPetals() (ret []*Petal, err error) {
	petalsStoreLock.Lock()
	defer petalsStoreLock.Unlock()
	return readPetals0()
}

func getPetals0() (ret []*Petal) {
	ret, _ = readPetals0()
	return
}

// readPetals0 读取插件列表，无法读取或内容无效时同时返回错误。调用者必须持有 petalsStoreLock。
func readPetals0() (ret []*Petal, err error) {
	ret = []*Petal{}
	petalDir := filepath.Join(util.DataDir, "storage", "petal")
	if err = os.MkdirAll(petalDir, 0755); err != nil {
		logging.LogErrorf("create petal dir [%s] failed: %s", petalDir, err)
		return
	}

	confPath := filepath.Join(petalDir, "petals.json")
	if !filelock.IsExist(confPath) {
		var data []byte
		if data, err = gulu.JSON.MarshalIndentJSON(ret, "", "\t"); err != nil {
			logging.LogErrorf("marshal petals failed: %s", err)
			return
		}
		if err = filelock.WriteFile(confPath, data); err != nil {
			logging.LogErrorf("write petals [%s] failed: %s", confPath, err)
			return
		}
		return
	}

	data, err := filelock.ReadFile(confPath)
	if err != nil {
		logging.LogErrorf("read petal file [%s] failed: %s", confPath, err)
		return
	}

	if err = gulu.JSON.UnmarshalJSON(data, &ret); err != nil {
		logging.LogErrorf("unmarshal petals failed: %s", err)
		return
	}
	ret = slices.DeleteFunc(ret, func(petal *Petal) bool { return petal == nil }) // 忽略内容为 null 的记录

	missing := func(petal *Petal) bool {
		return !filelock.IsExist(filepath.Join(util.DataDir, "plugins", petal.Name, "plugin.json"))
	}
	// 更新插件时，旧目录移走之后、新目录就位之前清单暂时不存在，因此只在获取安装锁之后重新检查并清理。安装锁被占用时保留全部记录，由
	// 之后的读取清理；不能等待安装锁，因为持有安装锁的操作可能正在等待 petalsStoreLock。仓库操作期间和中断之后同样保留全部记录，这里
	// 不能改为查询同步任务的状态，因为 startSyncCheckout 在持有同步任务锁时读取插件列表。
	if petalsCheckouts == 0 && !petalsCheckoutInterrupted && slices.ContainsFunc(ret, missing) && bazaar.TryLockPackageInstall() {
		defer bazaar.UnlockPackageInstall()
		var tmp []*Petal
		for _, petal := range ret {
			if missing(petal) {
				// 插件不存在时，删除对应的持久化信息
				bazaar.RemovePackageInfo("plugins", petal.Name)
			} else {
				tmp = append(tmp, petal)
			}
		}
		if len(tmp) != len(ret) {
			savePetals0(tmp)
			ret = tmp
		}
	}
	if 1 > len(ret) {
		ret = []*Petal{}
	}
	return
}
