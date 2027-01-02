// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package conf

import (
	"encoding/json"

	"github.com/siyuan-note/siyuan/kernel/util"
)

type Appearance struct {
	ShowFloatingDockBar      *bool               `json:"showFloatingDockBar"`      // 隐藏停靠栏时允许临时显示浮动停靠栏，缺失时默认开启
	LockScreenWallpaper      bool                `json:"lockScreenWallpaper"`      // 使用本工作空间的单张锁屏壁纸
	CompactMode              bool                `json:"compactMode"`              // 桌面端紧凑模式
	MenuMouseScroll          bool                `json:"menuMouseScroll"`          // 桌面端菜单鼠标滚动，新工作空间默认启用
	PDFTheme                 *PDFTheme           `json:"pdfTheme"`                 // PDF 阅读主题与标注颜色
	OutlineKeepCurrentExpand bool                `json:"outlineKeepCurrentExpand"` // 大纲保持当前标题展开
	MobileBars               *MobileBars         `json:"mobileBars"`               // 移动端工具栏与侧栏访问偏好
	BodyGradient             *BodyGradient       `json:"bodyGradient"`             // 背景渐变，空值表示自动配色
	GlobalFontFamilies       []*EditorFont       `json:"globalFontFamilies"`       // 按优先级排列的全局默认字体
	Mode                     int                 `json:"mode"`                     // 模式：0：明亮，1：暗黑
	ModeOS                   bool                `json:"modeOS"`                   // 模式是否跟随系统
	DarkThemes               []*AppearanceTheme  `json:"darkThemes"`               // 暗黑模式外观主题列表
	LightThemes              []*AppearanceTheme  `json:"lightThemes"`              // 明亮模式外观主题列表
	ThemeDark                string              `json:"themeDark"`                // 选择的暗黑模式外观主题
	ThemeLight               string              `json:"themeLight"`               // 选择的明亮模式外观主题
	ThemeVer                 string              `json:"themeVer"`                 // 选择的主题版本
	Icons                    []*AppearanceIcon   `json:"icons"`                    // 图标列表
	Icon                     string              `json:"icon"`                     // 选择的图标
	IconVer                  string              `json:"iconVer"`                  // 选择的图标版本
	CodeBlockThemeLight      string              `json:"codeBlockThemeLight"`      // 明亮模式下代码块主题
	CodeBlockThemeDark       string              `json:"codeBlockThemeDark"`       // 暗黑模式下代码块主题
	Lang                     string              `json:"lang"`                     // 选择的界面语言，同 AppConf.Lang
	LangOS                   bool                `json:"langOS"`                   // 界面语言是否跟随系统，启用时 Lang 为按系统语言解析出的结果
	ThemeJS                  bool                `json:"themeJS"`                  // 是否启用了主题 JavaScript
	CloseButtonBehavior      int                 `json:"closeButtonBehavior"`      // 关闭按钮行为，0：退出，1：最小化到托盘
	HideToolbar              bool                `json:"hideToolbar"`              // 是否隐藏顶栏工具栏
	HideStatusBar            bool                `json:"hideStatusBar"`            // 是否隐藏底部状态栏
	ShowFloatingStatusBar    bool                `json:"showFloatingStatusBar"`    // 隐藏状态栏时在右下角悬停显示
	StatusBar                *util.StatusBar     `json:"statusBar"`                // 底部状态栏配置
	Notifications            *util.Notifications `json:"notifications"`            // 外观通知开关配置
	EntryVisibility          *EntryVisibility    `json:"entryVisibility"`          // 桌面端入口可见性配置
}

type PDFTheme struct {
	Light     string `json:"light"`
	Dark      string `json:"dark"`
	AnnoColor string `json:"annoColor"`
}

type MobileBars struct {
	AutoHide       *bool `json:"autoHide"`
	SidebarSwipe   *bool `json:"sidebarSwipe"`
	SidebarButtons *bool `json:"sidebarButtons"`
}

func NewPDFTheme() *PDFTheme {
	return &PDFTheme{Light: "light", Dark: "dark", AnnoColor: "var(--b3-pdf-background1)"}
}

func NewMobileBars() *MobileBars {
	return &MobileBars{AutoHide: new(true), SidebarSwipe: new(true), SidebarButtons: new(true)}
}

type BodyGradient struct {
	Mode  string            `json:"mode"` // auto：自动，custom：自定义，off：关闭
	Light BodyGradientColor `json:"light"`
	Dark  BodyGradientColor `json:"dark"`
}

type BodyGradientColor struct {
	Color   string  `json:"color"`   // 十六进制 RGB 颜色
	Opacity float64 `json:"opacity"` // 渐变起点的不透明度，范围为 0 至 100
}

func NewAppearance() *Appearance {
	return NewAppearanceForContainer(false)
}

// NewAppearanceForContainer 使用显式容器参数选择状态栏默认项。
func NewAppearanceForContainer(mobile bool) *Appearance {
	return &Appearance{
		ShowFloatingDockBar:   new(true),
		LockScreenWallpaper:   false,
		MenuMouseScroll:       true,
		PDFTheme:              NewPDFTheme(),
		MobileBars:            NewMobileBars(),
		GlobalFontFamilies:    []*EditorFont{},
		Mode:                  0,
		ModeOS:                true,
		ThemeDark:             "midnight",
		ThemeLight:            "daylight",
		Icon:                  "litheness",
		CodeBlockThemeLight:   "github",
		CodeBlockThemeDark:    "base16/dracula",
		Lang:                  "en",
		LangOS:                true,
		CloseButtonBehavior:   0,
		HideToolbar:           true,
		HideStatusBar:         false,
		ShowFloatingStatusBar: false,
		StatusBar:             util.NewStatusBar(mobile),
		Notifications:         util.NewNotifications(),
		EntryVisibility:       NewEntryVisibility(EntryVisibilityProfileFull),
	}
}

// NormalizeGlobalFontFamilies 清理全局默认字体并保留用户指定的顺序。
func (appearance *Appearance) NormalizeGlobalFontFamilies() {
	appearance.GlobalFontFamilies = normalizeEditorFontFamilies(appearance.GlobalFontFamilies)
}

const (
	EntryVisibilityVersion       = 10
	EntryVisibilityProfileSimple = "simple"
	EntryVisibilityProfileFull   = "full"
)

type EntryVisibility struct {
	Version  int                       `json:"version"`
	Active   string                    `json:"active"`
	Profiles []*EntryVisibilityProfile `json:"profiles"`
}

type EntryVisibilityProfile struct {
	ID       string              `json:"id"`
	Name     string              `json:"name"`
	Defaults string              `json:"defaults,omitempty"` // 新方案未覆盖的显隐跟随指定内置方案；旧方案留空。
	Entries  map[string]bool     `json:"entries"`
	Orders   map[string][]string `json:"orders"`
}

func NewEntryVisibility(active string) *EntryVisibility {
	if active != EntryVisibilityProfileSimple && active != EntryVisibilityProfileFull {
		active = EntryVisibilityProfileFull
	}
	return &EntryVisibility{
		Version:  EntryVisibilityVersion,
		Active:   active,
		Profiles: []*EntryVisibilityProfile{},
	}
}

func NormalizeEntryVisibility(entryVisibility *EntryVisibility, fallback string) *EntryVisibility {
	if nil == entryVisibility {
		return NewEntryVisibility(fallback)
	}
	version := entryVisibility.Version
	if nil == entryVisibility.Profiles {
		entryVisibility.Profiles = []*EntryVisibilityProfile{}
	}

	profileIDs := map[string]bool{}
	profiles := make([]*EntryVisibilityProfile, 0, len(entryVisibility.Profiles))
	for _, profile := range entryVisibility.Profiles {
		if nil == profile || "" == profile.ID || "" == profile.Name || profile.ID == EntryVisibilityProfileSimple ||
			profile.ID == EntryVisibilityProfileFull || profileIDs[profile.ID] {
			continue
		}
		if nil == profile.Entries {
			profile.Entries = map[string]bool{}
		}
		if version < 7 || (profile.Defaults != EntryVisibilityProfileSimple && profile.Defaults != EntryVisibilityProfileFull) {
			profile.Defaults = ""
		}
		if nil == profile.Orders {
			profile.Orders = map[string][]string{}
		}
		if version < 4 {
			wysiwygVisible, wysiwygConfigured := profile.Entries["document.more.editMode.wysiwyg"]
			previewVisible, previewConfigured := profile.Entries["document.more.editMode.preview"]
			if wysiwygConfigured && previewConfigured && !wysiwygVisible && !previewVisible {
				profile.Entries["document.more.editMode"] = false
			}
			delete(profile.Entries, "document.more.editMode.wysiwyg")
			delete(profile.Entries, "document.more.editMode.preview")
			delete(profile.Orders, "document.more.editMode")
		}
		if version < 5 {
			const parent = "gutter.single"
			for _, key := range []string{"exportCSV", "showDatabaseInFolder"} {
				if visible, ok := profile.Entries[parent+"."+key]; ok {
					profile.Entries[parent+".database."+key] = visible
					delete(profile.Entries, parent+"."+key)
				}
			}
			var children, order []string
			for _, key := range profile.Orders[parent] {
				if key == "exportCSV" || key == "showDatabaseInFolder" {
					if len(children) == 0 {
						order = append(order, "database")
					}
					children = append(children, key)
				} else if key != "database" {
					order = append(order, key)
				}
			}
			if len(children) > 0 {
				profile.Orders[parent] = order
				profile.Orders[parent+".database"] = children
			}
		}
		if version < 6 {
			migrateTaskStatusMenu(profile)
		}
		migrateChartHeightMenu(profile)
		migrateFlashcardDocumentManagementMenu(profile)
		if version < 8 {
			migrateFlashcardCreationMenu(profile)
		}
		if version < 9 {
			migrateFlashcardManagementMenu(profile)
		}
		if version < 10 {
			migrateBlockFlashcardMenu(profile)
		}
		profileIDs[profile.ID] = true
		profiles = append(profiles, profile)
	}
	entryVisibility.Version = EntryVisibilityVersion
	entryVisibility.Profiles = profiles
	if entryVisibility.Active != EntryVisibilityProfileSimple && entryVisibility.Active != EntryVisibilityProfileFull &&
		!profileIDs[entryVisibility.Active] {
		entryVisibility.Active = fallback
	}
	if entryVisibility.Active != EntryVisibilityProfileSimple && entryVisibility.Active != EntryVisibilityProfileFull &&
		!profileIDs[entryVisibility.Active] {
		entryVisibility.Active = EntryVisibilityProfileFull
	}
	return entryVisibility
}

type AppearanceTheme struct {
	Name      string   `json:"name"`                // daylight
	Label     string   `json:"label"`               // i18n display name
	Frontends []string `json:"frontends,omitempty"` // 支持的前端
	Version   string   `json:"version"`             // 主题包版本
	HasJS     bool     `json:"hasJS"`               // 主题包是否包含 theme.js
}

type AppearanceIcon struct {
	Name  string `json:"name"`  // litheness
	Label string `json:"label"` // i18n display name
}

func (icon *AppearanceIcon) UnmarshalJSON(data []byte) error {
	// 旧版 appearance.icons 的条目是图标包名称字符串。
	if len(data) != 0 && data[0] == '"' {
		var name string
		if err := json.Unmarshal(data, &name); err != nil {
			return err
		}
		*icon = AppearanceIcon{Name: name, Label: name}
		return nil
	}
	type appearanceIcon AppearanceIcon
	return json.Unmarshal(data, (*appearanceIcon)(icon))
}
