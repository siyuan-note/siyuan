import {onWindowWorkspaceStorageChanged} from "./workspace";
import {registerColorPickerWindow} from "../colorPicker/panel";
import {registerDatePickerWindow} from "../datePicker/panel";
import {closeNotebookHistoryDialogs} from "../history/notebookDialogs";
import {closeDocumentTitleDialogs} from "../protyle/header/documentTitleDialogs";
import {closePreRefPanels} from "../protyle/hint/preBlockRef";
import {clearDocumentCreationPlans} from "../util/configuredDocument";
import {closeNotebookLivePhotos} from "../protyle/preview/livePhoto";
import {Constants} from "../constants";
import {refreshSettingConfig} from "../config/setting/sync";
import {systemConfig} from "../config/systemConfig";
import {Menus} from "../menus";
import {Model} from "../layout/Model";
import "../assets/scss/base.scss";
import {initBlockPopover} from "../block/popover";
import {addScript, addScriptSync} from "../protyle/util/addScript";
import {genUUID} from "../util/genID";
import {fetchPost} from "../util/fetch";
import {addBaseURL, getDocDisplayName, redirectToCheckAuth, setNoteBook} from "../util/pathName";
import {openFileById} from "../editor/util";
import {
    processSync,
    progressBackgroundTask,
    progressStatus,
    processBacklinkIndexCommit,
    setDefRefCount,
    setRefDynamicText,
    transactionError
} from "../dialog/processSystem";
import {progressLoading} from "../dialog/progress";
import {syncCheckoutProgress} from "../sync/checkoutProgress";
import {initMessage} from "../dialog/message";
import {getAllTabs} from "../layout/getAll";
import {getLocalStorage} from "../protyle/util/compatibility";
import {init} from "./init";
import {loadDesktopHostConnection} from "../boot/onGetConfig";
import {loadPlugins} from "../plugin/loader";
import {applyPluginReload, syncGlobalPluginConfig} from "../plugin/globalState";
import {hideAllElements} from "../protyle/ui/hideElements";
import {reloadEmoji} from "../emoji";
import {appearanceConfigApi, refreshAppearance} from "../config/tabs/appearanceRuntime";
import {renderSnippet} from "../config/util/snippets";
import {refreshThemeStyle, reloadInlineStyles, setBodyHighlight} from "../util/assets";
import {reloadSync} from "../util/reloadSync";
import {setTitle} from "../util/processTitle";
import {ensureUILayout} from "../util/ensureUILayout";
import {applyEntryVisibility} from "../config/entryVisibility/runtime";
import {removeBlockPanelEditors} from "../block/panelRemoval";
import {updateServerAddresses} from "../config/tabs/accessRuntime";
import {applyCloudUserState} from "../config/tabs/accountUi";
import {restorePendingBuiltinAIRequests} from "../ai/builtinPending";
import {emitToPlugins} from "../plugin/EventBusCore";
import {initializeEnglishCommandTranslations} from "../command/english";
import {loadLanguages} from "../boot/loadLanguages";
import {installPluginStorageFetchAppId} from "../util/fetchAppId";
import {initWindowWithLoading} from "../boot/loading";
import {setTabPosition} from "../layout/tabUtil";

class App {
    public plugins: import("../plugin").Plugin[] = [];
    public appId: string;

    constructor() {
        registerColorPickerWindow();
        registerDatePickerWindow();
        addBaseURL();
        this.appId = Constants.SIYUAN_APPID;

        const mainWs = new Model({app: this});
        mainWs.connect({
            id: genUUID(),
            type: "main",
            callback: () => {
                if (window.siyuan.isReady) {
                    void refreshSettingConfig().catch(error => console.error("Could not refresh settings", error));
                }
            },
            msgCallback: (data) => {
                    emitToPlugins("ws-main", data);
                    if (data) {
                        switch (data.cmd) {
                            case "logoutAuth":
                                redirectToCheckAuth();
                                break;
                            case "setAppearance":
                                appearanceConfigApi.apply(data.data);
                                break;
                            case "settingChanged":
                                void refreshSettingConfig(data.data.namespace, data.data.revision);
                                break;
                            case "refreshAppearance":
                                void refreshAppearance(data.data);
                                break;
                            case "reloadInlineStyles":
                                void reloadInlineStyles();
                                break;
                            case "setEntryVisibility":
                                applyEntryVisibility(data.data);
                                break;
                            case "setSnippet":
                                window.siyuan.config.snippet = data.data;
                                renderSnippet();
                                break;
                            case "setDefRefCount":
                                setDefRefCount(data.data);
                                break;
                            case "databaseIndexCommit":
                                processBacklinkIndexCommit(data.data);
                                break;
                            case "setRefDynamicText":
                                setRefDynamicText(data.data);
                                break;
                            case "reloadPlugin":
                                void applyPluginReload(this, data.data).catch((error) => console.error(error));
                                break;
                            case "reloadEmojiConf":
                                reloadEmoji();
                                break;
                            case "reloaddoc":
                                reloadSync(this, {upsertRootIDs: [data.data], removeRootIDs: []}, false, false, true);
                                break;
                            case "syncMergeResult":
                                reloadSync(this, data.data);
                                break;
                            case "readonly":
                                window.siyuan.config.editor.readOnly = data.data;
                                hideAllElements(["util"]);
                                break;
                            case "setConf":
                                window.siyuan.config = data.data;
                                syncGlobalPluginConfig(this, data.data.bazaar.petalDisabled);
                                break;
                            case "setCloudUser":
                                applyCloudUserState(data.data.user, data.data.userName);
                                break;
                            case "setServerAddrs":
                                updateServerAddresses(data.data);
                                break;
                            case "syncProgress":
                                syncCheckoutProgress(data);
                                break;
                            case "progress":
                                progressLoading(data);
                                break;
                            case "setLocalStorageVal":
                                if (window.siyuan.storage) {
                                    window.siyuan.storage[data.data.key] = data.data.val;
                                    onWindowWorkspaceStorageChanged(data.data.key);
                                }
                                break;
                            case "setLocalStorageVals":
                                Object.keys(data.data.keyVals).forEach((k) => {
                                    window.siyuan.storage[k] = data.data.keyVals[k];
                                    onWindowWorkspaceStorageChanged(k);
                                });
                                break;
                            case "removeLocalStorageVal":
                                delete window.siyuan.storage[data.data.key];
                                onWindowWorkspaceStorageChanged(data.data.key);
                                break;
                            case "removeLocalStorageVals":
                                data.data.keys.forEach((k: string) => {
                                    delete window.siyuan.storage[k];
                                    onWindowWorkspaceStorageChanged(k);
                                });
                                break;
                            case "rename":
                                getAllTabs().forEach((tab) => {
                                    if (tab.headElement) {
                                        const initTab = tab.headElement.getAttribute("data-initdata");
                                        if (initTab) {
                                            const initTabData = JSON.parse(initTab);
                                            if (initTabData.instance === "Editor" && initTabData.rootId === data.data.id) {
                                                tab.updateTitle(getDocDisplayName(data.data.title, data.data.empty));
                                            }
                                        }
                                    }
                                });
                                break;
                            case "closeBox":
                            case "removeBox":
                                closeDocumentTitleDialogs({notebookId: data.data.box});
                                closeNotebookHistoryDialogs(data.data.box);
                                closePreRefPanels(data.data.box);
                                clearDocumentCreationPlans(data.data.box);
                                closeNotebookLivePhotos(data.data.box);
                                removeBlockPanelEditors({notebookId: data.data.box});
                                getAllTabs().forEach((tab) => {
                                    if (tab.headElement) {
                                        const initTab = tab.headElement.getAttribute("data-initdata");
                                        if (initTab) {
                                            const initTabData = JSON.parse(initTab);
                                            if (initTabData.instance === "Editor" && data.data.box === initTabData.notebookId) {
                                                tab.parent.removeTab(tab.id, false, false, true, true);
                                            }
                                        }
                                    }
                                });
                                break;
                            case "removeDoc":
                                closeDocumentTitleDialogs({rootIDs: data.data.ids});
                                removeBlockPanelEditors({rootIDs: data.data.ids});
                                getAllTabs().forEach((tab) => {
                                    if (tab.headElement) {
                                        const initTab = tab.headElement.getAttribute("data-initdata");
                                        if (initTab) {
                                            const initTabData = JSON.parse(initTab);
                                            if (initTabData.instance === "Editor" && data.data.ids.includes(initTabData.rootId)) {
                                                tab.parent.removeTab(tab.id, false, false, true, true);
                                            }
                                        }
                                    }
                                });
                                break;
                            case "statusbar":
                                progressStatus(data);
                                break;
                            case "txerr":
                                transactionError(data.msg);
                                break;
                            case "syncing":
                                processSync(data);
                                break;
                            case "backgroundtask":
                                progressBackgroundTask(data.data.tasks);
                                break;
                            case "refreshtheme":
                                refreshThemeStyle(data.data.theme);
                                break;
                            case "openFileById":
                                openFileById({app: this, id: data.data.id, action: [Constants.CB_GET_FOCUS]});
                                break;
                        }
                    }
                }
        });

        window.siyuan = {
            zIndex: 10,
            isReady: false,
            notebooks: [],
            reqIds: {},
            backStack: [],
            layout: {},
            dialogs: [],
            blockPanels: [],
            closedTabs: [],
            ctrlIsPressed: false,
            altIsPressed: false,
            ws: mainWs,
        };
        const notebookPromise = setNoteBook();
        fetchPost("/api/system/getConf", {}, async (response) => {
            await addScriptSync(`${Constants.PROTYLE_CDN}/js/lute/lute.min.js?v=${Constants.SIYUAN_VERSION}`, "protyleLuteScript");
            addScript(`${Constants.PROTYLE_CDN}/js/protyle-html.js?v=${Constants.SIYUAN_VERSION}`, "protyleWcHtmlScript");
            window.siyuan.config = systemConfig(response.data.conf, () => structuredClone(Constants.SIYUAN_EMPTY_LAYOUT));
            await loadDesktopHostConnection();
            ensureUILayout();
            setBodyHighlight();
            window.siyuan.isPublish = response.data.isPublish;
            await notebookPromise;
            await loadPlugins(this);
            getLocalStorage(() => {
                void loadLanguages(window.siyuan.config.appearance.lang, Constants.SIYUAN_VERSION, (languages) => {
                    window.siyuan.languages = languages;
                    void initializeEnglishCommandTranslations(
                        window.siyuan.config.appearance.lang,
                        languages,
                        Constants.SIYUAN_VERSION,
                    );
                    window.siyuan.menus = new Menus(this);
                    fetchPost("/api/setting/getCloudUser", {cached: true}, async userResponse => {
                        window.siyuan.user = userResponse.data && "userId" in userResponse.data ? userResponse.data : null;
                        restorePendingBuiltinAIRequests();
                        await initWindowWithLoading(() => init(this), setTabPosition);
                        setTitle("", true);
                        initMessage();
                        window.siyuan.isReady = true;
                        mainWs.flushMainMessages();
                        fetchPost("/api/setting/getCloudUser", {});
                    });
                });
            });
        });
        initBlockPopover(this);
    }
}

installPluginStorageFetchAppId(window, Constants.SIYUAN_APPID, document.baseURI, location.origin);
new App();
