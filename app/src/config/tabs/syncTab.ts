import {openInputDialog} from "../../dialog/inputDialog";
import {confirmDialog} from "../../dialog/confirmDialog";
import type {SettingTabBuilder} from "../setting/builder";
import {registerAccountGroup} from "./accountUi";
import {Constants} from "../../constants";
import {fetchPost, fetchSyncPost} from "../../util/fetch";
import {showMessage} from "../../dialog/message";
import {processSync} from "../../dialog/processSystem";
import {writeText} from "../../protyle/util/compatibility";
import {bindSyncCloudListEvent, refreshSyncCloudDirBlock, renderSyncCloudList, setKey} from "../../sync/syncGuide";
import {genConfigItemMainHtml, genConfigItemName} from "../render/fragments";
import {getLANSyncSearchAvailability, getSyncProviderConfigKeywords, getSyncProviderConfigRowKeywords} from "./syncUi";
import {mountLANSyncStatus, mountSyncAssetDownloadMode, mountSyncProvider} from "./syncRuntime";
import {openHistory} from "../../history/history";
import {canPurgeRepo} from "../../history/repoPurge";
import {ensureLute} from "../../protyle/util/lute";
/// #if !MOBILE && !BROWSER
import {getSettingsWindowHost, isSettingsWindow} from "../setting/windowContext";
/// #endif

const mountSyncCloudBackup = (root: HTMLElement) => {
    const button = root.querySelector<HTMLButtonElement>("#openCloudBackup");
    if (!button) {
        return;
    }
    let pending = false;
    const isMounted = () => {
        /// #if !MOBILE && !BROWSER
        if (isSettingsWindow() && !getSettingsWindowHost()?.isActive()) {
            return false;
        }
        /// #endif
        const dialog = root.closest(`[data-key="${Constants.DIALOG_SETTING}"]`);
        return !window.closed && root.isConnected && button.isConnected && root.contains(button) &&
            (!dialog || dialog.classList.contains("b3-dialog--open"));
    };
    button.addEventListener("click", async () => {
        if (pending || !isMounted()) {
            return;
        }
        pending = true;
        button.disabled = true;
        try {
            const dependencies: Promise<void>[] = [];
            let luteOptions: {reloadOnFailure: boolean};
            /// #if !MOBILE && !BROWSER
            if (isSettingsWindow()) {
                luteOptions = {reloadOnFailure: false};
                dependencies.push(import("../setting/windowRuntime").then(runtime => runtime.refreshSettingsWindowNotebooks()));
            }
            /// #endif
            dependencies.push(ensureLute(luteOptions));
            await Promise.all(dependencies);
            if (isMounted()) {
                openHistory(window.siyuan.ws.app, "repo", true);
            }
        } catch (error) {
            if (isMounted()) {
                console.error("Could not initialize snapshot history", error);
                showMessage(window.siyuan.languages._kernel["258"], 6000, "error");
            }
        } finally {
            pending = false;
            button.disabled = false;
        }
    });
};

const registerSyncGroup = (tab: SettingTabBuilder) => {
    const group = tab.group("sync", window.siyuan.languages.configGroupSync);

    group.select("sync.provider", {
        title: window.siyuan.languages.syncProvider,
        desc: window.siyuan.languages.syncProviderTip,
        afterMount: mountSyncProvider,
        options: [
            {value: 0, label: "SiYuan"},
            {value: 2, label: "S3"},
            {value: 3, label: "WebDAV"},
            ...(["std", "docker"].includes(window.siyuan.config.system.container) ? [{value: 4, label: window.siyuan.languages.localFileSystem}] : []),
        ],
    });
    group.slot({
        key: "syncProviderConfig",
        keywords: getSyncProviderConfigKeywords(),
        html: () => '<div id="syncProviderConfig" class="b3-label config-item"></div>',
    });
    group.slot({
        key: "syncProviderConfigRow",
        keywords: getSyncProviderConfigRowKeywords(),
        // 初始隐藏：渲染时按与配置区相同的条件决定是否显示，避免首帧闪烁
        html: () => '<div id="syncProviderConfigRow" class="b3-label config-item fn__none"></div>',
    });
    group.slot({
        key: "cloudSpace",
        keywords: [window.siyuan.languages.cloudStorage, window.siyuan.languages.trafficStat, window.siyuan.languages.backup],
        html: () => '<div id="cloudSpace" class="b3-label config-item"></div>',
    });
    group.switch("sync.enabled", {
        title: window.siyuan.languages.cloudSync,
        desc: window.siyuan.languages.openSyncTip2,
    });
    group.switch("sync.generateConflictDoc", {
        title: window.siyuan.languages.generateConflictDoc,
        desc: window.siyuan.languages.generateConflictDocTip,
    });
    group.select("sync.mode", {
        title: window.siyuan.languages.syncMode,
        desc: window.siyuan.languages.syncModeTip,
        options: [
            {value: 1, label: window.siyuan.languages.syncMode1},
            {value: 2, label: window.siyuan.languages.syncMode2},
            {value: 3, label: window.siyuan.languages.syncMode3},
        ],
    });
    group.select("sync.assetDownloadMode", {
        title: window.siyuan.languages.syncAssetDownloadMode,
        desc: window.siyuan.languages.syncAssetDownloadModeTip,
        options: [
            {value: 0, label: window.siyuan.languages.syncAssetDownloadAll},
            {value: 1, label: window.siyuan.languages.syncAssetDownloadOnDemand},
        ],
        afterMount: mountSyncAssetDownloadMode,
    });
    group.number("sync.interval", {
        title: window.siyuan.languages.syncInterval,
        desc: window.siyuan.languages.syncIntervalTip,
        min: 30,
        max: 43200,
        unit: window.siyuan.languages.second,
    });
    group.switch("sync.perception", {
        title: window.siyuan.languages.syncPerception,
        desc: window.siyuan.languages.syncPerceptionTip,
    });
    group.switch("sync.lan.enabled", {
        title: window.siyuan.languages.lanSync,
        desc: `${window.siyuan.languages.lanSyncTip}<div data-type="lanSyncStatus"></div>`,
        afterMount: mountLANSyncStatus,
        searchAvailability: getLANSyncSearchAvailability,
    });
    group.slot({
        key: "syncCloudDir",
        keywords: [window.siyuan.languages.cloudSyncDir, window.siyuan.languages.cloudSyncDirTip, window.siyuan.languages.config],
        html: () => `<div class="b3-label config-item" id="syncCloudDirBlock">
    <div class="fn__flex">
        ${genConfigItemMainHtml(window.siyuan.languages.cloudSyncDir, window.siyuan.languages.cloudSyncDirTip)}
        <div class="fn__space"></div>
        <button class="b3-button b3-button--outline fn__flex-center fn__size200" data-action="config">
            <svg><use xlink:href="#iconSettings"></use></svg>${window.siyuan.languages.config}
        </button>
    </div>
    <div id="syncCloudList" class="fn__none"></div>
</div>`,
        afterMount: mountSyncCloudDir,
    });
    group.slot({
        key: "syncCloudBackup",
        keywords: [
            window.siyuan.languages.cloudBackup,
            window.siyuan.languages.cloudBackupTip,
            window.siyuan.languages.dataSnapshot,
        ],
        html: () => `<div class="b3-label config-item" id="syncCloudBackupBlock">
    <div class="fn__flex">
        ${genConfigItemMainHtml(window.siyuan.languages.cloudBackup, window.siyuan.languages.cloudBackupTip)}
        <div class="fn__space"></div>
        <button class="b3-button b3-button--outline fn__flex-center fn__size200" id="openCloudBackup">
            <svg><use xlink:href="#iconHistory"></use></svg>${window.siyuan.languages.dataSnapshot}
        </button>
    </div>
</div>`,
        afterMount: mountSyncCloudBackup,
    });
};

const mountSyncCloudDir = (root: HTMLElement) => {
    const cloudListElement = root.querySelector("#syncCloudList");
    if (cloudListElement) {
        bindSyncCloudListEvent(cloudListElement);
        root.querySelector('#syncCloudDirBlock [data-action="config"]')?.addEventListener("click", () => {
            const hidden = cloudListElement.classList.toggle("fn__none");
            if (!hidden) {
                renderSyncCloudList(cloudListElement, true);
            }
        });
        refreshSyncCloudDirBlock(root);
    }
};

const registerRepoGroup = (tab: SettingTabBuilder) => {
    const group = tab.group("repo", window.siyuan.languages.dataRepo);

    group.slot({
        key: "repoKey",
        keywords: [
            window.siyuan.languages.dataRepoKey,
            window.siyuan.languages.dataRepoKeyTip1,
            window.siyuan.languages.dataRepoKeyTip2,
            window.siyuan.languages.importKey,
            window.siyuan.languages.genKey,
            window.siyuan.languages.genKeyByPW,
            window.siyuan.languages.copyKey,
            window.siyuan.languages.resetRepo,
        ],
        html: () => `<div class="fn__flex b3-label config-item">
    <div class="fn__flex-1 fn__flex-center">
        ${genConfigItemName(window.siyuan.languages.dataRepoKey)}
        <div class="fn__hr--small"></div>
        <div class="b3-label__text">
            ${window.siyuan.languages.dataRepoKeyTip1}
            <div class="fn__hr--small"></div>
            <span class="ft__error">${window.siyuan.languages.dataRepoKeyTip2}</span>
        </div>
    </div>
    <div class="fn__space"></div>
    <div class="fn__size200 fn__flex-center fn__none" id="repoKeyActionsEmpty">
        <button class="b3-button b3-button--outline fn__block" id="importKey"><svg><use xlink:href="#iconUpload"></use></svg>${window.siyuan.languages.importKey}</button>
        <div class="fn__hr"></div>
        <button class="b3-button b3-button--outline fn__block" id="initKey"><svg><use xlink:href="#iconLock"></use></svg>${window.siyuan.languages.genKey}</button>
        <div class="fn__hr"></div>
        <button class="b3-button b3-button--outline fn__block" id="initKeyByPW"><svg><use xlink:href="#iconHand"></use></svg>${window.siyuan.languages.genKeyByPW}</button>
    </div>
    <div class="fn__size200 fn__flex-center fn__none" id="repoKeyActionsSet">
        <button class="b3-button b3-button--outline fn__block" id="copyKey"><svg><use xlink:href="#iconCopy"></use></svg>${window.siyuan.languages.copyKey}</button>
        <div class="fn__hr"></div>
        <button class="b3-button b3-button--outline fn__block" id="resetRepo"><svg><use xlink:href="#iconUndo"></use></svg>${window.siyuan.languages.resetRepo}</button>
    </div>
</div>`,
        afterMount: mountRepoKey,
    });
    group.stack({
        key: "repoPurge",
        keywords: [
            window.siyuan.languages.dataRepoPurge,
            window.siyuan.languages.dataRepoPurgeTip,
            window.siyuan.languages.dataRepoAutoPurgeIndexRetentionDays,
            window.siyuan.languages.dataRepoAutoPurgeRetentionIndexesDaily,
        ],
        afterMount: (root) => {
            root.querySelector("#purgeRepo")?.addEventListener("click", () => {
                confirmDialog({
                    titleIcon: "iconClear",
                    title: window.siyuan.languages.dataRepoPurge,
                    text: window.siyuan.languages.dataRepoPurgeConfirm,
                    confirm: () => {
                        fetchPost("/api/repo/purgeRepo");
                    },
                });
            });
        },
    }, (stack) => {
        stack.title(window.siyuan.languages.dataRepoPurge);
        stack.desc(window.siyuan.languages.dataRepoPurgeTip);
        stack.button({
            id: "purgeRepo",
            label: window.siyuan.languages.purge,
            icon: "iconTrashcan",
        });
        stack.number("repo.indexRetentionDays", {
            desc: window.siyuan.languages.dataRepoAutoPurgeIndexRetentionDays,
            min: 1,
        });
        stack.number("repo.retentionIndexesDaily", {
            desc: window.siyuan.languages.dataRepoAutoPurgeRetentionIndexesDaily,
            min: 1,
        });
    });
    group.slot({
        key: "cloudRepoPurge",
        keywords: [
            window.siyuan.languages.dataRepoPurgeCloud,
            window.siyuan.languages.dataRepoPurgeCloudTip,
            window.siyuan.languages.cloudStoragePurge,
        ],
        // 与「数据历史」云端栏同一可见规则：官方云端不支持手动清理，不显示该入口
        html: () => `<div class="b3-label config-item${canPurgeRepo("cloud", window.siyuan.config.sync.provider) ? "" : " fn__none"}" id="cloudRepoPurgeBlock">
    <div class="fn__flex">
        ${genConfigItemMainHtml(window.siyuan.languages.dataRepoPurgeCloud, window.siyuan.languages.dataRepoPurgeCloudTip)}
        <div class="fn__space"></div>
        <button class="b3-button b3-button--outline fn__flex-center fn__size200" id="purgeCloudData"${window.siyuan.config.readonly ? " disabled" : ""}>
            <svg><use xlink:href="#iconTrashcan"></use></svg>${window.siyuan.languages.cloudStoragePurge}
        </button>
    </div>
</div>`,
        afterMount: (root) => {
            root.querySelector("#purgeCloudData")?.addEventListener("click", () => {
                confirmDialog({
                    titleIcon: "iconClear",
                    title: window.siyuan.languages.cloudStoragePurge,
                    text: `<div class="b3-typography">${window.siyuan.languages.cloudStoragePurgeConfirm}</div>`,
                    confirm: () => {
                        fetchPost("/api/repo/purgeCloudRepo");
                    },
                });
            });
        },
    });
};

const mountRepoKey = (root: HTMLElement) => {
    const emptyElement = root.querySelector("#repoKeyActionsEmpty");
    const setElement = root.querySelector("#repoKeyActionsSet");
    const toggleRepoKeyActions = () => {
        const hasKey = Boolean(window.siyuan.config.repo.key);
        emptyElement?.classList.toggle("fn__none", hasKey);
        setElement?.classList.toggle("fn__none", !hasKey);
    };
    toggleRepoKeyActions();
    root.querySelector("#importKey")?.addEventListener("click", () => {
        const passwordDialog = openInputDialog({
            awaitConfirm: true,
            titleIcon: "iconKey",
            title: window.siyuan.languages.key,
            value: "",
            placeholder: window.siyuan.languages.keyPlaceholder,
            width: "520px",
            onConfirm: async (value) => {
                const response = await fetchSyncPost("/api/repo/importRepoKey", {key: value});
                if (response.code !== 0) return false;
                window.siyuan.config.repo.key = response.data.key;
                toggleRepoKeyActions();
                return true;
            },
        });
        passwordDialog.element.setAttribute("data-key", Constants.DIALOG_PASSWORD);
    });
    root.querySelector("#initKey")?.addEventListener("click", () => {
        confirmDialog({
            titleIcon: "iconKey",
            title: window.siyuan.languages.genKey,
            text: window.siyuan.languages.initRepoKeyTip,
            confirm: () => {
                fetchPost("/api/repo/initRepoKey", {}, (response) => {
                    window.siyuan.config.repo.key = response.data.key;
                    toggleRepoKeyActions();
                });
            },
        });
    });
    root.querySelector("#initKeyByPW")?.addEventListener("click", () => {
        setKey(false, () => {
            toggleRepoKeyActions();
        });
    });
    root.querySelector("#copyKey")?.addEventListener("click", () => {
        writeText(window.siyuan.config.repo.key);
        showMessage(window.siyuan.languages.copied);
    });
    root.querySelector("#resetRepo")?.addEventListener("click", () => {
        confirmDialog({
            titleIcon: "iconTriangleAlert",
            title: window.siyuan.languages.resetRepo,
            text: window.siyuan.languages.resetRepoTip,
            confirm: () => {
                fetchPost("/api/repo/resetRepo", {}, () => {
                    window.siyuan.config.repo.key = "";
                    window.siyuan.config.sync.enabled = false;
                    processSync();
                    toggleRepoKeyActions();
                });
            },
        });
    });
};

export const registerSyncTab = (tab: SettingTabBuilder) => {
    registerAccountGroup(tab);
    registerSyncGroup(tab);
    registerRepoGroup(tab);
};
