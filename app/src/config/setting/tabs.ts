import {editorConfigApi} from "../tabs/editorRuntime";
import {fileConfigApi} from "../tabs/fileRuntime";
import {flashcardConfigApi} from "../tabs/flashcardRuntime";
import {aiConfigApi} from "../tabs/ai/aiRuntime";
import {secretsConfigApi} from "../tabs/secretsVariablesRuntime";
import {exportConfigApi} from "../tabs/exportRuntime";
import {searchConfigApi} from "../tabs/searchRuntime";
import {appearanceConfigApi} from "../tabs/appearanceRuntime";
import {mountSyncTabExtras, patchSyncConfig} from "../tabs/syncRuntime";
import {refreshCloudUser} from "../tabs/accountUi";
import {mountAccessTab} from "../tabs/accessRuntime";
import {collectAssetsTabSearchStrings, mountAssetsTab} from "../assets";
import {mountOCRTab, registerOCRTab, updateOCRTabBorders} from "../ocr";
import {collectBazaarTabSearchStrings, mountBazaarTab} from "../bazaarTab";
/// #if !MOBILE
import {collectKeymapTabSearchStrings, mountKeymapTab} from "../tabs/keymapUi";
/// #endif
import {isBazaarAvailable} from "../../util/bazaarAvailability";
import {SettingBuilder, type SettingTab} from "./builder";
import {registerEditorTab} from "../tabs/editorTab";
import {registerFileTab} from "../tabs/fileTab";
import {registerFlashcardTab} from "../tabs/flashcardTab";
import {registerAiTab} from "../tabs/ai/aiTab";
import {refreshCloudMcp} from "../tabs/ai/cloudMcp";
import {registerSecretsVariablesTab} from "../tabs/secretsVariablesTab";
import {registerExportTab} from "../tabs/exportTab";
import {registerSearchTab} from "../tabs/searchTab";
import {registerAppearanceTab} from "../tabs/appearanceTab";
import {registerSyncTab} from "../tabs/syncTab";
import {registerAccessTab} from "../tabs/accessTab";
import {registerAppTab} from "../tabs/appTab";
import {registerAboutTab} from "../tabs/aboutTab";
import {isDisabledFeature} from "../../protyle/util/compatibility";
import {getHostCapabilities} from "../../util/hostCapabilities";

const createSettingTabs = () => {
    const setting = new SettingBuilder();
    return {
        editor: setting.tab({
            id: "editor",
            icon: "iconEdit",
            title: () => window.siyuan.languages.editor,
            defaultSave: editorConfigApi.patch,
        }, registerEditorTab),
        file: setting.tab({
            id: "file",
            icon: "iconFiles",
            title: () => window.siyuan.languages.fileTree,
            defaultSave: fileConfigApi.patch,
        }, registerFileTab),
        appearance: setting.tab({
            id: "appearance",
            icon: "iconTheme",
            title: () => window.siyuan.languages.appearance,
            defaultSave: appearanceConfigApi.patch,
        }, registerAppearanceTab),
        bazaar: setting.panel({
            id: "bazaar",
            icon: "iconBazaar",
            title: () => window.siyuan.languages.bazaar,
            hidden: () => !isBazaarAvailable(),
            searchStrings: collectBazaarTabSearchStrings,
            mount: mountBazaarTab,
        }),
        flashcard: setting.tab({
            id: "flashcard",
            icon: "iconRiffCard",
            title: () => window.siyuan.languages.riffCard,
            defaultSave: flashcardConfigApi.patch,
        }, registerFlashcardTab),
        ai: setting.tab({
            id: "ai",
            icon: "iconSparkles",
            title: () => window.siyuan.languages.ai,
            hidden: () => isDisabledFeature("ai"),
            defaultSave: aiConfigApi.patch,
            onShow: (root) => refreshCloudMcp(root),
        }, registerAiTab),
        secretsVariables: setting.tab({
            id: "secretsVariables",
            icon: "iconSquareAsterisk",
            title: () => window.siyuan.languages.secretsVariables,
            defaultSave: secretsConfigApi.patch,
        }, registerSecretsVariablesTab),
        assets: setting.panel({
            id: "assets",
            icon: "iconImage",
            title: () => window.siyuan.languages.assets,
            searchStrings: collectAssetsTabSearchStrings,
            mount: mountAssetsTab,
        }),
        ocr: setting.tab({
            id: "ocr",
            icon: "iconOCR",
            title: () => "OCR",
            afterMount: mountOCRTab,
            onShow: updateOCRTabBorders,
        }, registerOCRTab),
        export: setting.tab({
            id: "export",
            icon: "iconDownload",
            title: () => window.siyuan.languages.export,
            hidden: () => !getHostCapabilities().documentImportExport,
            defaultSave: exportConfigApi.patch,
        }, registerExportTab),
        search: setting.tab({
            id: "search",
            icon: "iconSearch",
            title: () => window.siyuan.languages.search,
            defaultSave: searchConfigApi.patch,
        }, registerSearchTab),
        /// #if !MOBILE
        keymap: setting.panel({
            id: "keymap",
            icon: "iconKeymap",
            title: () => window.siyuan.languages.keymap,
            searchStrings: collectKeymapTabSearchStrings,
            mount: mountKeymapTab,
        }),
        /// #endif
        sync: setting.tab({
            id: "sync",
            icon: "iconCloud",
            title: () => window.siyuan.languages.accountSync,
            defaultSave: patchSyncConfig,
            afterMount: mountSyncTabExtras,
            onShow: (root) => { void refreshCloudUser(false, root); },
        }, registerSyncTab),
        access: setting.tab({
            id: "access",
            icon: "iconLock",
            title: () => window.siyuan.languages.authentication,
            afterMount: mountAccessTab,
        }, registerAccessTab),
        app: setting.tab({
            id: "app",
            icon: "iconLayoutGrid",
            title: () => window.siyuan.languages.application,
        }, registerAppTab),
        about: setting.tab({
            id: "about",
            icon: "iconInfo",
            title: () => window.siyuan.languages.about,
        }, registerAboutTab),
    };
};

let settingTabs: ReturnType<typeof createSettingTabs>;

// 首次使用时创建标签页，确保互相引用的配置模块已完成初始化。
const getSettingTabs = () => settingTabs ??= createSettingTabs();

export type TSettingTab = keyof ReturnType<typeof createSettingTabs>;

export const getSettingTab = (id: TSettingTab): SettingTab => getSettingTabs()[id];

export interface ISettingTabShell<TId extends string = string> {
    id: TId;
    icon: string;
    title: string;
    hidden?: boolean;
}

let settingTabShellCache: ISettingTabShell<TSettingTab>[] | undefined;

export const getSettingTabDefs = (): ISettingTabShell<TSettingTab>[] => {
    if (settingTabShellCache) {
        return settingTabShellCache;
    }
    settingTabShellCache = (Object.entries(getSettingTabs()) as [TSettingTab, SettingTab][]).map(([id, tab]) => ({
        id,
        icon: tab.icon,
        title: tab.title(),
        hidden: tab.hidden?.(),
    }));
    return settingTabShellCache;
};

/** 移动端侧栏中设置标签页菜单项的 DOM `id` */
export const settingTabToMenuId = (tabId: string): string =>
    "menuConfig" + tabId[0].toUpperCase() + tabId.slice(1);
