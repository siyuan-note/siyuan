import {toggleMenu} from "./menuToggle";
import {getKeymapBindings} from "../util/keymapBindings";
import {bindInlineDatePicker, getInlineDateValue} from "../datePicker/inline";
import type {BlockQueryRequestInput} from "../types/api";
import {confirmDialog} from "../dialog/confirmDialog";
import {isMobile, isValidCustomAttrName} from "../util/functions";
import {escapeHtmlTextAndAttr} from "../util/escape";
import {getAssetExtension, isEncryptedBox, isLocalPath, movePathTo, moveToPath, pathPosix} from "../util/pathName";
import {MenuItem} from "./Menu";
import {onExport, saveExport} from "../protyle/export";
import {exportMarkdownZip} from "../protyle/export/exportMd";
import {openHeadingPageBreakDialog} from "../protyle/export/headingPageBreaksUI";
import {
    isInAndroid,
    isInHarmony,
    isInIOS,
    isInMobileApp,
    saveExportFile,
    updateHotkeyTip,
    writeText
} from "../protyle/util/compatibility";
import {openByMobile, openLink} from "../editor/openLink";
import {fetchPost, fetchSyncPost} from "../util/fetch";
import {hideMessage, showMessage} from "../dialog/message";
import {loadTemplateDirectories, openTemplateManager} from "../template/manager";
import {Dialog} from "../dialog";
import {AdaptiveDialog} from "../dialog/adaptiveDialog";
import {openInputDialog} from "../dialog/inputDialog";
import {bindAliasInput} from "./aliasInput";
import {focusBlock, getEditorRange} from "../protyle/util/selection";
import {focusByRange} from "../protyle/util/selectionOffsets";
/// #if !MOBILE
import {canOpenMarkdownAsset, openMarkdownAsset} from "../editor/markdownAsset";
import {openAsset, openAssetInBackground, openBy} from "../editor/util";
/// #endif
import {rename, replaceFileName} from "../editor/rename";
import dayjs from "dayjs";
import {Constants} from "../constants";
import {exportImage} from "../protyle/export/util";
import type {App} from "../index";
import {renderAVAttribute} from "../protyle/render/av/blockAttr";
import {openAssetNewWindow} from "../window/openNewWindow";
import {copyTextByType} from "../protyle/toolbar/util";
import {hideElements} from "../protyle/ui/hideElements";
import {Protyle} from "../protyle";
import {getAllEditor} from "../layout/getAll";
import {hasClosestByClassName} from "../protyle/util/hasClosest";
import {isBrowserRenderableImagePath} from "../util/imageURL";
import {
    DEFAULT_ASSET_OPEN,
    getAssetOpenGestures,
    type TAssetOpenGesture,
} from "../editor/assetOpen";
import {resolvePdfAssetLink} from "../editor/pdfAssetLink";
import {getHostCapabilities} from "../util/hostCapabilities";
/// #if MOBILE
import {bindBottomSheetDialog} from "../mobile/util/bindBottomSheetDialog";
import {activeBlur} from "../mobile/util/keyboardToolbar";
/// #endif

const bindAttrInput = (inputElement: HTMLInputElement, id: string) => {
    inputElement.addEventListener("change", () => {
        if (inputElement.readOnly) {
            return;
        }
        fetchPost("/api/attr/setBlockAttrs", {
            id,
            attrs: {[inputElement.dataset.name]: inputElement.value}
        });
    });
};

const getWechatTipHTML = () => {
    const text = document.createElement("span");
    text.textContent = window.siyuan.languages.wechatTip;
    return text.innerHTML.replace(/\n/g, "<br>");
};

export const openWechatNotify = (nodeElement: Element) => {
    const id = nodeElement.getAttribute("data-node-id");
    const range = getEditorRange(nodeElement);
    const reminder = nodeElement.getAttribute(Constants.CUSTOM_REMINDER_WECHAT);
    let reminderFormat = "";
    if (reminder) {
        reminderFormat = dayjs(reminder).format("YYYY-MM-DD HH:mm");
    }
    const dialog = new AdaptiveDialog({
        width: isMobile() ? "92vw" : "min(300px, 92vw)",
        containerClassName: isMobile() ? undefined : "date-picker-reminder-dialog",
        titleIcon: "iconBell",
        title: window.siyuan.languages.wechatReminder,
        content: `<div class="b3-dialog__content custom-attr">
    <div class="date-picker__reminder">
        <label class="ft__on-surface">${window.siyuan.languages.notifyTime}
            <input class="b3-text-field" type="datetime-local" max="9999-12-31 23:59" value="${reminderFormat}">
        </label>
        <div data-role="reminder-date-calendar"></div>
    </div>
    <div class="b3-label__text" style="text-align: center">${getWechatTipHTML()}</div>
</div>
<div class="b3-dialog__action">
    <button class="b3-button b3-button--cancel">${window.siyuan.languages.cancel}</button><div class="fn__space"></div>
    <button class="b3-button b3-button--text">${window.siyuan.languages.remove}</button><div class="fn__space"></div>
    <button class="b3-button b3-button--text">${window.siyuan.languages.confirm}</button>
</div>`,
        destroyCallback() {
            datePicker?.destroy();
            focusByRange(range);
        }
    });
    dialog.element.setAttribute("data-key", Constants.DIALOG_WECHATREMINDER);
    const dateInput = dialog.element.querySelector<HTMLInputElement>('input[type="datetime-local"]');
    const datePicker = bindInlineDatePicker(dialog.element.querySelector<HTMLElement>('[data-role="reminder-date-calendar"]'), dateInput);
    datePicker.activate(dateInput);
    const btnsElement = dialog.element.querySelectorAll(".b3-dialog__action .b3-button");
    btnsElement[0].addEventListener("click", () => {
        dialog.destroy();
    });
    btnsElement[1].addEventListener("click", () => {
        if (isMobile()) {
            void dialog.runPending(async () => {
                const response = await fetchSyncPost("/api/block/setBlockReminder", {id, timed: "0"});
                if (response.code !== 0) return false;
                nodeElement.removeAttribute(Constants.CUSTOM_REMINDER_WECHAT);
                return true;
            });
            return;
        }
        if (btnsElement[1].getAttribute("disabled")) {
            return;
        }
        btnsElement[1].setAttribute("disabled", "disabled");
        fetchPost("/api/block/setBlockReminder", {id, timed: "0"}, () => {
            nodeElement.removeAttribute(Constants.CUSTOM_REMINDER_WECHAT);
            dialog.destroy();
        });
    });
    btnsElement[2].addEventListener("click", () => {
        if (!datePicker.validate()) { return; }
        const date = getInlineDateValue(dateInput);
        if (date) {
            if (new Date(date) <= new Date()) {
                showMessage(window.siyuan.languages.reminderTip);
                return;
            }
            if (isMobile()) {
                void dialog.runPending(async () => {
                    const timed = dayjs(date).format("YYYYMMDDHHmmss");
                    const response = await fetchSyncPost("/api/block/setBlockReminder", {id, timed});
                    if (response.code !== 0) return false;
                    nodeElement.setAttribute(Constants.CUSTOM_REMINDER_WECHAT, timed);
                    return true;
                });
                return;
            }
            if (btnsElement[2].getAttribute("disabled")) {
                return;
            }
            btnsElement[2].setAttribute("disabled", "disabled");
            const timed = dayjs(date).format("YYYYMMDDHHmmss");
            fetchPost("/api/block/setBlockReminder", {id, timed}, () => {
                nodeElement.setAttribute(Constants.CUSTOM_REMINDER_WECHAT, timed);
                dialog.destroy();
            });
        } else {
            showMessage(window.siyuan.languages.notEmpty);
        }
    });
};

export const openFileWechatNotify = (id: string, notebookId: string) => {
    const docInfoParam: BlockQueryRequestInput = {
        id
    };
    if (isEncryptedBox(notebookId)) {
        docInfoParam.notebook = notebookId;
    }
    fetchPost("/api/block/getDocInfo", docInfoParam, (response) => {
        const reminder = response.data.ial[Constants.CUSTOM_REMINDER_WECHAT];
        let reminderFormat = "";
        if (reminder) {
            reminderFormat = dayjs(reminder).format("YYYY-MM-DD HH:mm");
        }
        const dialog = new AdaptiveDialog({
            width: isMobile() ? "92vw" : "min(300px, 92vw)",
            containerClassName: isMobile() ? undefined : "date-picker-reminder-dialog",
            titleIcon: "iconBell",
            title: window.siyuan.languages.wechatReminder,
            content: `<div class="b3-dialog__content custom-attr">
    <div class="date-picker__reminder">
        <label class="ft__on-surface">${window.siyuan.languages.notifyTime}
            <input class="b3-text-field" type="datetime-local" max="9999-12-31 23:59" value="${reminderFormat}">
        </label>
        <div data-role="reminder-date-calendar"></div>
    </div>
    <div class="b3-label__text" style="text-align: center">${getWechatTipHTML()}</div>
</div>
<div class="b3-dialog__action">
    <button class="b3-button b3-button--cancel">${window.siyuan.languages.cancel}</button><div class="fn__space"></div>
    <button class="b3-button b3-button--text">${window.siyuan.languages.remove}</button><div class="fn__space"></div>
    <button class="b3-button b3-button--text">${window.siyuan.languages.confirm}</button>
</div>`,
            destroyCallback() { datePicker?.destroy(); }
        });
        dialog.element.setAttribute("data-key", Constants.DIALOG_WECHATREMINDER);
        const dateInput = dialog.element.querySelector<HTMLInputElement>('input[type="datetime-local"]');
        const datePicker = bindInlineDatePicker(dialog.element.querySelector<HTMLElement>('[data-role="reminder-date-calendar"]'), dateInput);
        datePicker.activate(dateInput);
        const btnsElement = dialog.element.querySelectorAll(".b3-dialog__action .b3-button");
        btnsElement[0].addEventListener("click", () => {
            dialog.destroy();
        });
        btnsElement[1].addEventListener("click", () => {
            if (isMobile()) {
                void dialog.runPending(async () => {
                    const response = await fetchSyncPost("/api/block/setBlockReminder", {id, timed: "0"});
                    return response.code === 0;
                });
                return;
            }
            fetchPost("/api/block/setBlockReminder", {id, timed: "0"}, () => {
                dialog.destroy();
            });
        });
        btnsElement[2].addEventListener("click", () => {
            if (!datePicker.validate()) { return; }
            const date = getInlineDateValue(dateInput);
            if (date) {
                if (new Date(date) <= new Date()) {
                    showMessage(window.siyuan.languages.reminderTip);
                    return;
                }
                if (isMobile()) {
                    void dialog.runPending(async () => {
                        const response = await fetchSyncPost("/api/block/setBlockReminder", {
                            id, timed: dayjs(date).format("YYYYMMDDHHmmss"),
                        });
                        return response.code === 0;
                    });
                    return;
                }
                fetchPost("/api/block/setBlockReminder", {
                    id,
                    timed: dayjs(date).format("YYYYMMDDHHmmss")
                }, () => {
                    dialog.destroy();
                });
            } else {
                showMessage(window.siyuan.languages.notEmpty);
            }
        });
    });
};

export const openFileAttr = (attrs: Record<string, string>, focusName = "bookmark", protyle?: IProtyle, box = protyle?.notebookId) => {
    /// #if MOBILE
    // 属性抽屉先结束编辑焦点，等待软键盘收起后展开。
    (document.activeElement as HTMLElement)?.blur();
    activeBlur(true);
    /// #endif
    let customHTML = "";
    let notifyHTML = "";
    let hasAV = false;
    const range = getSelection().rangeCount > 0 ? getSelection().getRangeAt(0) : null;
    let ghostProtyle: Protyle;
    if (!protyle) {
        getAllEditor().find(item => {
            if (attrs.id === item.protyle.block.rootID && (!box || box === item.protyle.notebookId)) {
                protyle = item.protyle;
                return true;
            }
        });
        if (!protyle) {
            ghostProtyle = new Protyle(window.siyuan.ws.app, document.createElement("div"), {
                blockId: attrs.id,
                notebookId: box,
            });
        }
    }
    const readonly = Boolean(window.siyuan.config.readonly || protyle?.disabled || (!protyle &&
        (attrs[Constants.CUSTOM_SY_READONLY] === "true" || window.siyuan.config.editor.readOnly)));
    Object.keys(attrs).forEach(item => {
        if (Constants.CUSTOM_RIFF_DECKS === item || item.startsWith("custom-sy-")) {
            return;
        }
        if (item === Constants.CUSTOM_REMINDER_WECHAT) {
            notifyHTML = `<label class="b3-label b3-label--noborder">
    ${window.siyuan.languages.wechatReminder}
    <div class="fn__hr"></div>
    <input class="b3-text-field fn__block" type="datetime-local" max="9999-12-31 23:59" readonly data-name="${item}" value="${dayjs(attrs[item]).format("YYYY-MM-DD HH:mm")}">
</label>`;
        } else if (item.indexOf("custom-av") > -1) {
            hasAV = true;
        } else if (item.indexOf("custom") > -1) {
            customHTML += `<label class="b3-label b3-label--noborder">
     <div class="fn__flex">
        <span class="fn__flex-1">${escapeHtmlTextAndAttr(item.replace("custom-", ""))}</span>
        <span data-action="remove" class="block__icon block__icon--show"><svg><use xlink:href="#iconMin"></use></svg></span>
    </div>
    <div class="fn__hr"></div>
    <textarea style="resize: vertical;" spellcheck="false" class="b3-text-field fn__block" rows="1" data-name="${escapeHtmlTextAndAttr(item)}"></textarea>
</label>`;
        }
    });
    const dialog = new Dialog({
        width: isMobile() ? "100vw" : "min(92vw, max(50vw, 440px))",
        containerClassName: "b3-dialog__container--theme block-attr-dialog" + (isMobile() ? " mobile-attributes-sheet" : ""),
        hideCloseIcon: isMobile(),
        height: isMobile() ? undefined : "var(--block-attr-height, 80vh)",
        content: `<div class="fn__flex-column">
    <div class="layout-tab-bar global-attr-tabs fn__flex" style="flex-shrink:0;border-radius: var(--b3-border-radius-b) var(--b3-border-radius-b) 0 0">
        <div class="item item--full item--focus" data-type="attr">
            <span class="fn__flex-1"></span>
            <span class="item__text">${window.siyuan.languages.builtIn}</span>
            <span class="fn__flex-1"></span>
        </div>
        <div class="item item--full${hasAV ? "" : " fn__none"}" data-type="NodeAttributeView">
            <span class="fn__flex-1"></span>
            <span class="item__text">${window.siyuan.languages.database}</span>
            <span class="fn__flex-1"></span>
        </div>
        <div class="item item--full" data-type="custom">
            <span class="fn__flex-1"></span>
            <span class="item__text">${window.siyuan.languages.custom}</span>
            <span class="fn__flex-1"></span>
        </div>
        <div class="item item--full${window.siyuan.isPublish ? " fn__none" : ""}" data-type="global">
            <span class="fn__flex-1"></span>
            <span class="item__text">${window.siyuan.languages.globalAttributeTab}</span>
            <span class="fn__flex-1"></span>
        </div>
    </div>
    <div class="fn__flex-1">
        <div class="custom-attr" data-type="attr">
            <label class="b3-label b3-label--noborder">
                <div class="fn__flex">
                    <span class="fn__flex-1">${window.siyuan.languages.bookmark}</span>
                    <span data-action="bookmark" class="block__icon block__icon--show"><svg><use xlink:href="#iconDown"></use></svg></span>
                </div>
                <div class="fn__hr"></div>
                <input spellcheck="${window.siyuan.config.editor.spellcheck}" class="b3-text-field fn__block" placeholder="${window.siyuan.languages.attrBookmarkTip}" data-name="bookmark">
            </label>
            <label class="b3-label b3-label--noborder">
                ${window.siyuan.languages.name}
                <div class="fn__hr"></div>
                <input spellcheck="${window.siyuan.config.editor.spellcheck}" class="b3-text-field fn__block" placeholder="${window.siyuan.languages.attrNameTip}" data-name="name">
            </label>
            <div class="b3-label b3-label--noborder">
                ${window.siyuan.languages.alias}
                <div class="fn__hr"></div>
                <div data-alias-input></div>
            </div>
            <label class="b3-label b3-label--noborder">
                ${window.siyuan.languages.memo}
                <div class="fn__hr"></div>
                <textarea style="resize: vertical" spellcheck="${window.siyuan.config.editor.spellcheck}" class="b3-text-field fn__block" placeholder="${window.siyuan.languages.attrMemoTip}" rows="2" data-name="memo"></textarea>
            </label>
            ${notifyHTML}
        </div>
        <div data-type="NodeAttributeView" class="fn__none custom-attr"></div>
        <div data-type="custom" class="fn__none custom-attr">
           ${customHTML}
           <div class="b3-label">
               <button data-action="addCustom" class="b3-button b3-button--cancel">
                   <svg><use xlink:href="#iconAdd"></use></svg>${window.siyuan.languages.addAttr}
               </button>
           </div>
        </div>
        <div data-type="global" class="fn__none custom-attr global-attr-panel"></div>
    </div>
</div>`,
        destroyCallback() {
            aliasInput.destroy();
            /// #if MOBILE
            disposeSheet();
            /// #else
            focusByRange(range);
            /// #endif
            if (protyle) {
                hideElements(["select"], protyle);
            } else {
                ghostProtyle.destroy();
            }
        }
    });
    /// #if MOBILE
    const destroyDialog = dialog.destroy.bind(dialog);
    dialog.destroy = (options?: IObject) => {
        if (dialog.element.contains(document.activeElement)) {
            activeBlur(true);
        }
        destroyDialog(options);
    };
    const disposeSheet = bindBottomSheetDialog(dialog, async () => dialog.destroy());
    /// #endif
    dialog.element.setAttribute("data-key", Constants.DIALOG_ATTR);
    dialog.element.querySelectorAll<HTMLElement>(".custom-attr").forEach(item => {
        item.dataset.readonly = String(readonly);
    });
    (dialog.element.querySelector('.b3-text-field[data-name="bookmark"]') as HTMLInputElement).value = attrs.bookmark || "";
    (dialog.element.querySelector('.b3-text-field[data-name="name"]') as HTMLInputElement).value = attrs.name || "";
    const aliasInput = bindAliasInput(dialog.element.querySelector("[data-alias-input]"), attrs.alias || "", {
        addLabel: window.siyuan.languages.addAlias,
        dragThreshold: Constants.SIZE_DRAG_THRESHOLD,
        removeLabel: window.siyuan.languages.remove,
        placeholder: window.siyuan.languages.attrAliasTip,
        spellcheck: window.siyuan.config.editor.spellcheck,
        readonly,
        save: async (alias) => {
            try {
                const response = await fetchSyncPost("/api/attr/setBlockAttrs", {id: attrs.id, attrs: {alias}});
                return response.code === 0;
            } catch (error) {
                showMessage(String(error));
                return false;
            }
        },
    });
    const destroyWithAliases = dialog.destroy.bind(dialog);
    dialog.destroy = (options?: IObject) => {
        // 关闭前提交草稿；保存失败时保留面板和输入，便于重试。
        void aliasInput.commit().then(success => {
            if (success) {
                destroyWithAliases(options);
            }
        });
    };
    (dialog.element.querySelector('.b3-text-field[data-name="memo"]') as HTMLInputElement).value = attrs.memo || "";
    dialog.element.querySelectorAll('.custom-attr[data-type="custom"] textarea.b3-text-field').forEach((item: HTMLTextAreaElement) => {
        item.value = attrs[item.dataset.name];
    });
    dialog.element.addEventListener("click", (event) => {
        let target = event.target as HTMLElement;
        if (typeof event.detail === "string") {
            target = dialog.element.querySelector(`.item--full[data-type="${event.detail}"]`);
        }
        while (target !== dialog.element) {
            const type = target.dataset.action;
            if (readonly && ["remove", "bookmark", "addCustom"].includes(type)) {
                event.preventDefault();
                event.stopPropagation();
                return;
            }
            if (target.classList.contains("item--full")) {
                target.parentElement.querySelector(".item--focus").classList.remove("item--focus");
                target.classList.add("item--focus");
                dialog.element.dataset.attributeTab = target.dataset.type;
                dialog.element.querySelectorAll(".custom-attr").forEach((item: HTMLElement) => {
                    if (item.dataset.type === target.dataset.type) {
                        if (item.dataset.type === "NodeAttributeView" && item.innerHTML === "") {
                            renderAVAttribute(item, attrs.id, protyle || ghostProtyle.protyle);
                        }
                        if (item.dataset.type === "global") {
                            void import("../attributes/panel").then(({renderGlobalPanel}) =>
                                renderGlobalPanel(item, attrs.id, protyle || ghostProtyle.protyle, readonly, box));
                        }
                        item.classList.remove("fn__none");
                    } else {
                        item.classList.add("fn__none");
                    }
                });
            } else if (type === "remove") {
                fetchPost("/api/attr/setBlockAttrs", {
                    id: attrs.id,
                    attrs: {["custom-" + target.previousElementSibling.textContent]: ""}
                });
                target.parentElement.parentElement.remove();
                event.stopPropagation();
                event.preventDefault();
                break;
            } else if (type === "bookmark") {
                toggleMenu({
                    target: target,
                    build: (_menu, session) => {
                        fetchPost("/api/attr/getBookmarkLabels", {}, (response) => {
                            if (!session.isCurrent()) {
                                return;
                            }

                            window.siyuan.menus.menu.remove();
                            if (response.data.length === 0) {
                                window.siyuan.menus.menu.append(new MenuItem({
                                    id: "emptyContent",
                                    iconHTML: "",
                                    label: window.siyuan.languages.emptyContent,
                                    type: "readonly",
                                }).element);
                            } else {
                                response.data.forEach((item: string) => {
                                    window.siyuan.menus.menu.append(new MenuItem({
                                        label: item,
                                        click() {
                                            const bookmarkInputElement = target.parentElement.parentElement.querySelector("input");
                                            bookmarkInputElement.value = item;
                                            bookmarkInputElement.dispatchEvent(new CustomEvent("change"));
                                        }
                                    }).element);
                                });
                            }
                            window.siyuan.menus.menu.element.classList.add("b3-menu--list");
                            const rect = target.getBoundingClientRect();
                            session.show(() => window.siyuan.menus.menu.popup({x: rect.left, y: rect.bottom, h: rect.height, w: rect.width}));
                        });

                    },
                });
            event.stopPropagation();
                event.preventDefault();
                break;
            } else if (type === "addCustom") {
                const addDialog = openInputDialog({
                    titleIcon: "iconAttr",
                    title: window.siyuan.languages.attrName,
                    value: "",
                    onConfirm: (inputValue, addDialog) => {
                        const value = inputValue.toLowerCase();
                        if (!isValidCustomAttrName(value)) {
                            showMessage(window.siyuan.languages._kernel[25]);
                            return;
                        }
                        let existElement: HTMLElement | false;
                        Array.from(dialog.element.querySelectorAll('.custom-attr[data-type="custom"] .b3-label .fn__flex-1')).find((labelItem: HTMLElement) => {
                            if (labelItem.textContent === value) {
                                existElement = hasClosestByClassName(labelItem, "b3-label");
                                return true;
                            }
                        });
                        if (existElement) {
                            showMessage(window.siyuan.languages.hasAttrName.replace("${x}", value));
                        } else {
                            target.parentElement.insertAdjacentHTML("beforebegin", `<div class="b3-label b3-label--noborder">
    <div class="fn__flex">
        <span class="fn__flex-1">${value}</span>
        <span data-action="remove" class="block__icon block__icon--show"><svg><use xlink:href="#iconMin"></use></svg></span>
    </div>
    <div class="fn__hr"></div>
    <textarea style="resize: vertical" spellcheck="false" data-name="custom-${value}" class="b3-text-field fn__block" rows="1" placeholder="${window.siyuan.languages.attrValue1}"></textarea>
</div>`);
                            const newInputElement = target.parentElement.previousElementSibling.querySelector(".b3-text-field") as HTMLInputElement;
                            newInputElement.focus();
                            bindAttrInput(newInputElement, attrs.id);
                            addDialog.destroy();
                        }
                    },
                });
                addDialog.element.setAttribute("data-key", Constants.DIALOG_SETCUSTOMATTR);
                event.stopPropagation();
                event.preventDefault();
                break;
            }
            target = target.parentElement;
        }
    });
    dialog.element.querySelectorAll(".b3-text-field[data-name]").forEach((item: HTMLInputElement) => {
        item.readOnly = item.readOnly || readonly;
        if (!readonly && !isMobile() && focusName !== "av" && focusName !== "custom" && focusName === item.getAttribute("data-name")) {
            item.focus();
        }
        bindAttrInput(item, attrs.id);
    });
    if (focusName === "alias") {
        if (!readonly && !isMobile()) {
            aliasInput.focus();
        }
    } else if (focusName === "av") {
        dialog.element.dispatchEvent(new CustomEvent("click", {detail: "NodeAttributeView"}));
        (document.activeElement as HTMLElement)?.blur();
    } else if (focusName === "custom") {
        dialog.element.dispatchEvent(new CustomEvent("click", {detail: "custom"}));
    }
};

export const openAttr = (nodeElement: Element, focusName = "bookmark", protyle: IProtyle) => {
    if (protyle.lite || nodeElement.getAttribute("data-type") === "NodeThematicBreak") {
        return;
    }
    const id = nodeElement.getAttribute("data-node-id");
    fetchPost("/api/attr/getBlockAttrs", {id, box: protyle.notebookId}, (response) => {
        openFileAttr(response.data, focusName, protyle);
    });
};

export const copySubMenu = (ids: string[], accelerator = true, focusElement?: Element, stdMarkdownId?: string): IMenu[] => {
    const menuItems = [{
        id: "copyBlockRef",
        iconHTML: "",
        accelerator: accelerator ? window.siyuan.config.keymap.editor.general.copyBlockRef.custom : undefined,
        label: window.siyuan.languages.copyBlockRef,
        click: () => {
            copyTextByType(ids, "ref");
            if (focusElement) {
                focusBlock(focusElement);
            }
        }
    }, {
        id: "copyBlockEmbed",
        iconHTML: "",
        label: window.siyuan.languages.copyBlockEmbed,
        accelerator: accelerator ? window.siyuan.config.keymap.editor.general.copyBlockEmbed.custom : undefined,
        click: () => {
            copyTextByType(ids, "blockEmbed");
            if (focusElement) {
                focusBlock(focusElement);
            }
        }
    }, {
        id: "copyProtocol",
        iconHTML: "",
        label: window.siyuan.languages.copyProtocol,
        accelerator: accelerator ? window.siyuan.config.keymap.editor.general.copyProtocol.custom : undefined,
        click: () => {
            copyTextByType(ids, "protocol");
            if (focusElement) {
                focusBlock(focusElement);
            }
        }
    }, {
        id: "copyProtocolInMd",
        iconHTML: "",
        label: window.siyuan.languages.copyProtocolInMd,
        accelerator: accelerator ? window.siyuan.config.keymap.editor.general.copyProtocolInMd.custom : undefined,
        click: () => {
            copyTextByType(ids, "protocolMd");
            if (focusElement) {
                focusBlock(focusElement);
            }
        }
    },
        /// #if BROWSER
        {
            id: "copyWebURL",
            iconHTML: "",
            label: window.siyuan.languages.copyWebURL,
            click: () => {
                copyTextByType(ids, "webURL");
                if (focusElement) {
                    focusBlock(focusElement);
                }
            }
        },
        /// #endif
        {
            id: "copyHPath",
            iconHTML: "",
            label: window.siyuan.languages.copyHPath,
            accelerator: accelerator ? window.siyuan.config.keymap.editor.general.copyHPath.custom : undefined,
            click: () => {
                copyTextByType(ids, "hPath");
                if (focusElement) {
                    focusBlock(focusElement);
                }
            }
        }, {
            id: "copyID",
            iconHTML: "",
            label: window.siyuan.languages.copyID,
            accelerator: accelerator ? window.siyuan.config.keymap.editor.general.copyID.custom : undefined,
            click: () => {
                copyTextByType(ids, "id");
                if (focusElement) {
                    focusBlock(focusElement);
                }
            }
        }];

    if (stdMarkdownId) {
        menuItems.push({
            id: "copyMarkdown",
            iconHTML: "",
            label: window.siyuan.languages.copyMarkdown,
            accelerator: undefined,
            click: async () => {
                const headingNumber = window.siyuan.config.export.headingNumber === true;
                const response = await fetchSyncPost("/api/export/exportMdContent", {
                    id: stdMarkdownId,
                    headingNumber,
                    refMode: 3,
                    embedMode: 1,
                    yfm: false,
                    preserveTaskMarkers: true,
                    fillCSSVar: false,
                    adjustHeadingLevel: false
                });
                if (response.code !== 0) {
                    return;
                }
                const text = response.data.content;
                writeText(text);
                if (focusElement) {
                    focusBlock(focusElement);
                }
            }
        });
    }

    return menuItems;
};

export const exportMd = (id: string) => {
    if (window.siyuan.isPublish || !getHostCapabilities().documentImportExport) {
        return;
    }
    return new MenuItem({
        id: "export",
        label: window.siyuan.languages.export,
        type: "submenu",
        icon: "iconDownload",
        submenu: [{
            id: "exportTemplate",
            ignore: !getHostCapabilities().importExport,
            label: window.siyuan.languages.template,
            iconClass: "ft__error",
            icon: "iconMarkdown",
            click: async () => {
                const response = await fetchSyncPost("/api/template/getDocSaveAsTemplateInfo", {id});
                if (response.code !== 0) {
                    return;
                }
                const info = response.data;
                const databaseOptions = info.hasDatabase ? `<div class="fn__hr"></div>
<div class="b3-label__text">${window.siyuan.languages.templateDatabaseMode}</div>
<label class="fn__flex b3-label">
    <input type="radio" name="templateDatabaseMode" value="copy" checked>
    <span class="fn__space"></span>
    <div>${window.siyuan.languages.duplicateCompletely}<div class="b3-label__text">${window.siyuan.languages.templateDatabaseCopyTip}</div></div>
</label>
<label class="fn__flex b3-label">
    <input type="radio" name="templateDatabaseMode" value="reference">
    <span class="fn__space"></span>
    <div>${window.siyuan.languages.duplicateMirror}<div class="b3-label__text">${window.siyuan.languages.templateDatabaseReferenceTip}</div></div>
</label>` : "";

                const maxNameLen = 32;
                const name = replaceFileName(info.name).substring(0, maxNameLen);
                let directoriesReady = false;
                const dialog = openInputDialog({
                    titleIcon: "iconFile",
                    title: window.siyuan.languages.fileName,
                    value: name,
                    awaitConfirm: true,
                    extraContent: `
<div class="fn__hr"></div>
<label>${window.siyuan.languages.savePath}<div class="fn__hr"></div><select class="b3-select fn__block" data-template-directory><option value="">/</option></select></label>
<div class="fn__hr"></div>
<button type="button" class="b3-button b3-button--outline" data-template-manager>${window.siyuan.languages.templateManager}</button>
${databaseOptions}`,
                    onConfirm: async (value, dialog) => {
                        if (!directoriesReady) {
                            return false;
                        }
                        const inputElement = dialog.element.querySelector<HTMLInputElement>("[data-dialog-input]");
                        let templateName = value.trim() === "" ? window.siyuan.languages.untitled :
                            replaceFileName(value);
                        if (templateName.length > maxNameLen) {
                            templateName = templateName.substring(0, maxNameLen);
                        }
                        inputElement.value = templateName;
                        const selectedDatabaseMode = (dialog.element.querySelector(
                            "input[name=\"templateDatabaseMode\"]:checked") as HTMLInputElement)?.value;
                        const databaseMode: "copy" | "reference" = selectedDatabaseMode === "reference" ?
                            "reference" : "copy";
                        const requestData = {
                            id,
                            name: templateName,
                            directory: directoryElement.value,
                            overwrite: false,
                            databaseMode,
                        };
                        if (isMobile()) {
                            const response = await fetchSyncPost("/api/template/docSaveAsTemplate", requestData);
                            if (response.code === 0) {
                                showMessage(window.siyuan.languages.exportTplSucc);
                                return true;
                            }
                            if (response.code === 1) {
                                confirmDialog({
                                    titleIcon: "iconOpen",
                                    title: window.siyuan.languages.export,
                                    text: window.siyuan.languages.exportTplTip,
                                    confirm: async () => {
                                        const result = await fetchSyncPost("/api/template/docSaveAsTemplate", {
                                            ...requestData, overwrite: true,
                                        });
                                        if (result.code !== 0) return false;
                                        showMessage(window.siyuan.languages.exportTplSucc);
                                        dialog.destroy();
                                        return true;
                                    },
                                });
                            }
                            return false;
                        }
                        fetchPost("/api/template/docSaveAsTemplate", requestData, response => {
                            if (response.code === 1) {
                                // 重名
                                confirmDialog({
                                    titleIcon: "iconOpen",
                                    title: window.siyuan.languages.export,
                                    text: window.siyuan.languages.exportTplTip,
                                    confirm: () => {
                                        fetchPost("/api/template/docSaveAsTemplate", {
                                            ...requestData,
                                            overwrite: true
                                        }, resp => {
                                            if (resp.code === 0) {
                                                showMessage(window.siyuan.languages.exportTplSucc);
                                            }
                                        });
                                    },
                                });
                                return;
                            }
                            showMessage(window.siyuan.languages.exportTplSucc);
                        });
                        dialog.destroy();
                        return true;
                    },
                });
                dialog.element.setAttribute("data-key", Constants.DIALOG_EXPORTTEMPLATE);
                const directoryElement = dialog.element.querySelector<HTMLSelectElement>("[data-template-directory]");
                const confirmElement = dialog.element.querySelector<HTMLButtonElement>("[data-input-confirm]");
                const managerElement = dialog.element.querySelector<HTMLButtonElement>("[data-template-manager]");
                let initialized = false;
                const refreshDirectories = async () => {
                    directoriesReady = false;
                    confirmElement.disabled = true;
                    directoryElement.disabled = true;
                    managerElement.disabled = true;
                    try {
                        directoriesReady = await loadTemplateDirectories(directoryElement,
                            initialized ? undefined : info.directory || "");
                        initialized = initialized || directoriesReady;
                    } finally {
                        confirmElement.disabled = !directoriesReady;
                        directoryElement.disabled = !directoriesReady;
                        managerElement.disabled = false;
                    }
                };
                void refreshDirectories().catch(console.error);
                managerElement.addEventListener("click", () => {
                    openTemplateManager(id, () => {
                        void refreshDirectories().catch(console.error);
                    });
                });
            }
        }, {
            id: "exportSiYuanZip",
            label: "SiYuan .sy.zip",
            icon: "iconSiYuan",
            click: () => {
                const msgId = showMessage(window.siyuan.languages.exporting, -1);
                fetchPost("/api/export/exportSY", {
                    id,
                }, response => {
                    saveExportFile(response.data.zip, msgId);
                });
            }
        }, {
            id: "exportMarkdown",
            label: "Markdown .zip",
            icon: "iconMarkdown",
            click: () => {
                exportMarkdownZip({id});
            }
        }, {
            id: "exportImage",
            label: window.siyuan.languages.image,
            icon: "iconImage",
            click: () => {
                exportImage(id);
            }
        },
            /// #if !BROWSER
            {
                id: "exportPDF",
                ignore: !getHostCapabilities().importExport,
                label: "PDF",
                icon: "iconPDF",
                click: () => {
                    saveExport({type: "pdf", id});
                }
            }, {
                id: "exportHTML_SiYuan",
                label: "HTML (SiYuan)",
                iconClass: "ft__error",
                icon: "iconHTML5",
                click: () => {
                    saveExport({type: "html", id});
                }
            }, {
                id: "exportHTML_Markdown",
                label: "HTML (Markdown)",
                icon: "iconHTML5",
                click: () => {
                    saveExport({type: "htmlmd", id});
                }
            }, {
                id: "exportWord",
                ignore: !getHostCapabilities().importExport,
                label: "Word .docx",
                icon: "iconDocx",
                click: () => {
                    saveExport({type: "word", id});
                }
            }, {
                id: "exportMore",
                ignore: !getHostCapabilities().importExport,
                label: window.siyuan.languages.more,
                icon: "iconMore",
                type: "submenu",
                submenu: [{
                    id: "exportReStructuredText",
                    label: "reStructuredText",
                    iconHTML: "",
                    click: () => {
                        const msgId = showMessage(window.siyuan.languages.exporting, -1);
                        fetchPost("/api/export/exportReStructuredText", {
                            id,
                        }, response => {
                            saveExportFile(response.data.zip, msgId);
                        });
                    }
                }, {
                    id: "exportAsciiDoc",
                    label: "AsciiDoc",
                    iconHTML: "",
                    click: () => {
                        const msgId = showMessage(window.siyuan.languages.exporting, -1);
                        fetchPost("/api/export/exportAsciiDoc", {
                            id,
                        }, response => {
                            saveExportFile(response.data.zip, msgId);
                        });
                    }
                }, {
                    id: "exportTextile",
                    label: "Textile",
                    iconHTML: "",
                    click: () => {
                        const msgId = showMessage(window.siyuan.languages.exporting, -1);
                        fetchPost("/api/export/exportTextile", {
                            id,
                        }, response => {
                            saveExportFile(response.data.zip, msgId);
                        });
                    }
                }, {
                    id: "exportOPML",
                    label: "OPML",
                    iconHTML: "",
                    click: () => {
                        const msgId = showMessage(window.siyuan.languages.exporting, -1);
                        fetchPost("/api/export/exportOPML", {
                            id,
                        }, response => {
                            saveExportFile(response.data.zip, msgId);
                        });
                    }
                }, {
                    id: "exportOrgMode",
                    label: "Org-Mode",
                    iconHTML: "",
                    click: () => {
                        const msgId = showMessage(window.siyuan.languages.exporting, -1);
                        fetchPost("/api/export/exportOrgMode", {
                            id,
                        }, response => {
                            saveExportFile(response.data.zip, msgId);
                        });
                    }
                }, {
                    id: "exportMediaWiki",
                    label: "MediaWiki",
                    iconHTML: "",
                    click: () => {
                        const msgId = showMessage(window.siyuan.languages.exporting, -1);
                        fetchPost("/api/export/exportMediaWiki", {
                            id,
                        }, response => {
                            saveExportFile(response.data.zip, msgId);
                        });
                    }
                }, {
                    id: "exportODT",
                    label: "ODT",
                    iconHTML: "",
                    click: () => {
                        const msgId = showMessage(window.siyuan.languages.exporting, -1);
                        fetchPost("/api/export/exportODT", {
                            id,
                        }, response => {
                            saveExportFile(response.data.zip, msgId);
                        });
                    }
                }, {
                    id: "exportRTF",
                    label: "RTF",
                    iconHTML: "",
                    click: () => {
                        const msgId = showMessage(window.siyuan.languages.exporting, -1);
                        fetchPost("/api/export/exportRTF", {
                            id,
                        }, response => {
                            saveExportFile(response.data.zip, msgId);
                        });
                    }
                }, {
                    id: "exportEPUB",
                    label: "EPUB",
                    iconHTML: "",
                    click: () => {
                        const msgId = showMessage(window.siyuan.languages.exporting, -1);
                        fetchPost("/api/export/exportEPUB", {
                            id,
                        }, response => {
                            saveExportFile(response.data.zip, msgId);
                        });
                    }
                }]
            },
            /// #else
            {
                id: "exportPDF",
                label: window.siyuan.languages.print,
                icon: "iconPDF",
                ignore: !isInMobileApp() || !getHostCapabilities().importExport,
                click: () => openHeadingPageBreakDialog((blockRefMode) => {
                    const msgId = showMessage(window.siyuan.languages.exporting);
                    const localData = window.siyuan.storage[Constants.LOCAL_EXPORTPDF];
                    fetchPost("/api/export/exportPreviewHTML", {
                        id,
                        pdf: true,
                        blockRefMode,
                        excludeTitleImage: localData.titleImage === false,
                        keepFold: localData.keepFold,
                        merge: localData.mergeSubdocs,
                        mergeDocHeadingMode: localData.mergeDocHeadingMode,
                        mergeContentHeadingMode: localData.mergeContentHeadingMode,
                    }, async response => {
                        const servePath = window.location.protocol + "//" + window.location.host + "/";
                        const html = await onExport(response, undefined, servePath, {type: "pdf", id});
                        if (isInAndroid()) {
                            window.JSAndroid.print(response.data.name, html);
                        } else if (isInHarmony()) {
                            window.JSHarmony.print(response.data.name, html);
                        } else if (isInIOS()) {
                            window.webkit.messageHandlers.print.postMessage(response.data.name + Constants.ZWSP + html);
                        }

                        setTimeout(() => {
                            hideMessage(msgId);
                        }, 3000);
                    });
                })
            }, {
                id: "exportHTML_SiYuan",
                label: "HTML (SiYuan)",
                iconClass: "ft__error",
                icon: "iconHTML5",
                click: () => {
                    saveExport({type: "html", id});
                }
            }, {
                id: "exportHTML_Markdown",
                label: "HTML (Markdown)",
                icon: "iconHTML5",
                click: () => {
                    saveExport({type: "htmlmd", id});
                }
            },
            /// #endif
        ]
    }).element;
};

export const openMenu = (app: App, src: string, onlyMenu: boolean, showAccelerator: boolean) => {
    const submenu = [];
    /// #if MOBILE
    submenu.push({
        id: isInAndroid() ? "useDefault" : "useBrowserView",
        label: isInAndroid() ? window.siyuan.languages.useDefault : window.siyuan.languages.useBrowserView,
        accelerator: showAccelerator ? window.siyuan.languages.click : "",
        click: () => {
            openByMobile(resolvePdfAssetLink(src).linkAddress);
        }
    });
    /// #else
    if (isLocalPath(src)) {
        const extension = getAssetExtension(src).toLowerCase();
        const previewable = Constants.SIYUAN_ASSETS_EXTS.includes(extension) &&
            isBrowserRenderableImagePath(src) &&
            (extension !== ".pdf" ||
                (extension === ".pdf" && !src.startsWith("file://")));
        const getAccelerator = (action: Config.TAssetOpenAction) => {
            if (!showAccelerator) {
                return "";
            }
            const shortcuts: string[] = [];
            /// #if !BROWSER
            if (action === "folder") {
                shortcuts.push(...getKeymapBindings(window.siyuan.config.keymap.editor.general.showInFolder)
                    .map((key) => updateHotkeyTip(key)));
            }
            /// #endif
            if (!src.startsWith("assets/")) {
                return shortcuts.join(" / ");
            }
            let config = window.siyuan.config.editor.assetOpen;
            /// #if BROWSER
            config = DEFAULT_ASSET_OPEN;
            /// #endif
            const gestureLabels: Record<TAssetOpenGesture, string> = {
                click: window.siyuan.languages.click,
                ctrlClick: "⌘" + window.siyuan.languages.click,
                altClick: "⌥" + window.siyuan.languages.click,
                shiftClick: "⇧" + window.siyuan.languages.click,
            };
            shortcuts.push(...getAssetOpenGestures(config, action, {
                previewable,
                noSplitScreen: window.siyuan.config.fileTree.noSplitScreenWhenOpenTab,
            }).map((gesture) => updateHotkeyTip(gestureLabels[gesture])));
            return shortcuts.join(" / ");
        };
        // 与链接点击一致：PDF 去掉片段并单独取出页码或标注 ID，其他资源保留原始地址（如视频的 #t=）
        const {linkAddress: assetPath, pdfParams} = resolvePdfAssetLink(src.trim());
        if (previewable) {
            submenu.push({
                id: "openBy",
                label: window.siyuan.languages.openBy,
                icon: "iconOpen",
                accelerator: getAccelerator("current"),
                click() {
                    openAsset(app, assetPath, pdfParams);
                }
            });
            submenu.push({
                id: "insertRight",
                icon: "iconLayoutRight",
                label: window.siyuan.languages.insertRight,
                accelerator: getAccelerator("right"),
                click() {
                    openAsset(app, assetPath, pdfParams, "right");
                }
            });
            submenu.push({
                id: "insertBottom",
                icon: "iconLayoutBottom",
                label: window.siyuan.languages.insertBottom,
                accelerator: getAccelerator("bottom"),
                click() {
                    openAsset(app, assetPath, pdfParams, "bottom");
                }
            });
            submenu.push({
                id: "openByBackground",
                label: window.siyuan.languages.refTab,
                icon: "iconEyeoff",
                accelerator: getAccelerator("background"),
                click() {
                    openAssetInBackground(app, assetPath, pdfParams);
                }
            });
            /// #if !BROWSER
            submenu.push({
                id: "openByNewWindow",
                label: window.siyuan.languages.openByNewWindow,
                icon: "iconOpenWindow",
                accelerator: getAccelerator("new-window"),
                click() {
                    openAssetNewWindow(assetPath, {}, pdfParams);
                }
            });
            if (getHostCapabilities().localFileSystem) {
                submenu.push({
                    id: "useDefault",
                    label: window.siyuan.languages.useDefault,
                    accelerator: getAccelerator("app"),
                    click() {
                        openBy(src, "app");
                    }
                });
                submenu.push({
                    id: "showInFolder",
                    icon: "iconFolder",
                    label: window.siyuan.languages.showInFolder,
                    accelerator: getAccelerator("folder"),
                    click: () => {
                        openBy(src, "folder");
                    }
                });
            }
            /// #endif
        } else {
            /// #if !BROWSER
            if (canOpenMarkdownAsset(src)) {
                submenu.push({
                    id: "openMarkdownEditor",
                    icon: "iconEdit",
                    label: window.siyuan.languages.openMarkdownEditor,
                    click: () => { void openMarkdownAsset(src); }
                });
            }
            if (getHostCapabilities().localFileSystem) {
                submenu.push({
                    id: "useDefault",
                    label: window.siyuan.languages.useDefault,
                    accelerator: getAccelerator("app"),
                    click() {
                        openBy(src, "app");
                    }
                });
                submenu.push({
                    id: "showInFolder",
                    icon: "iconFolder",
                    label: window.siyuan.languages.showInFolder,
                    accelerator: getAccelerator("folder"),
                    click: () => {
                        openBy(src, "folder");
                    }
                });
            }
            /// #else
            submenu.push({
                id: isInAndroid() || isInHarmony() ? "useDefault" : "useBrowserView",
                label: isInAndroid() || isInHarmony() ? window.siyuan.languages.useDefault : window.siyuan.languages.useBrowserView,
                accelerator: showAccelerator ? window.siyuan.languages.click : "",
                click: () => {
                    openByMobile(src);
                }
            });
            /// #endif
        }
    } else if (src) {
        if (0 > src.indexOf(":")) {
            // 使用 : 判断，不使用 :// 判断 Open external application protocol invalid https://github.com/siyuan-note/siyuan/issues/10075
            // Support click to open hyperlinks like `www.foo.com` https://github.com/siyuan-note/siyuan/issues/9986
            src = `https://${src}`;
        }
        /// #if !BROWSER
        submenu.push({
            id: "useDefault",
            label: window.siyuan.languages.useDefault,
            accelerator: showAccelerator ? window.siyuan.languages.click : "",
            click: () => {
                openLink(app, src);
            }
        });
        /// #else
        submenu.push({
            id: isInAndroid() || isInHarmony() ? "useDefault" : "useBrowserView",
            label: isInAndroid() || isInHarmony() ? window.siyuan.languages.useDefault : window.siyuan.languages.useBrowserView,
            accelerator: showAccelerator ? window.siyuan.languages.click : "",
            click: () => {
                openLink(app, src);
            }
        });
        /// #endif
    }
    /// #endif
    if (onlyMenu) {
        return submenu;
    }
    window.siyuan.menus.menu.append(new MenuItem({
        id: "openBy",
        label: window.siyuan.languages.openBy,
        icon: "iconOpen",
        submenu
    }).element);
};

export const renameMenu = (options: {
    path: string
    notebookId: string
    name: string,
    type: "notebook" | "file"
    docId?: string | null
}) => {
    return new MenuItem({
        id: "rename",
        accelerator: window.siyuan.config.keymap.editor.general.rename.custom,
        icon: "iconEdit",
        label: window.siyuan.languages.rename,
        click: () => {
            if (options.type === "file" && options.docId) {
                const docInfoParam: BlockQueryRequestInput = {
                    id: options.docId
                };
                if (isEncryptedBox(options.notebookId)) {
                    docInfoParam.notebook = options.notebookId;
                }
                fetchPost("/api/block/getDocInfo", docInfoParam, (response) => {
                    rename({
                        ...options,
                        name: response.data.ial.title,
                        empty: response.data.ial[Constants.CUSTOM_SY_TITLE_EMPTY] === "true",
                    });
                });
            } else {
                rename(options);
            }
        }
    }).element;
};

export const movePathToMenu = (paths: string[], sourceNotebookIds: string[] = []) => {
    return new MenuItem({
        id: "move",
        label: window.siyuan.languages.move,
        icon: "iconMove",
        accelerator: window.siyuan.config.keymap.general.move.custom,
        click() {
            const rootIDs: string[] = [];
            paths.forEach(item => {
                rootIDs.push(pathPosix().basename(item).replace(".sy", ""));
            });
            movePathTo({
                awaitConfirm: true,
                cb: (toPath, toNotebook) => {
                    return moveToPath(paths, toNotebook[0], toPath[0]);
                },
                paths,
                flashcard: false,
                rootIDs,
                sourceNotebookIds,
            });
        }
    }).element;
};
