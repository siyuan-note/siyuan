import {getAVPanelDescriptor, dispatchAVPanelAction} from "./panels/registry";
import {bindAVPanelDrag} from "./panels/drag";
import {bindAVPanelInputs} from "./panels/inputs";
import type {IAVPanelContext, IOpenAVPanelOptions} from "./panels/types";
import {isTableLikeView} from "./viewType";
import {transaction} from "../../wysiwyg/transaction";
import {fetchPost} from "../../../util/fetch";
import {setPosition} from "../../../util/setPosition";
import {setAutomationMenuPosition} from "./automationPosition";
import {setColOption} from "./select";
import {prepareFilterColumns} from "./filter";
import {Constants} from "../../../constants";
import {hideElements} from "../../ui/hideElements";
import {isMobile} from "../../../util/functions";
import {bindMobileAVPanel, getMobileAVPanelBackTarget} from "./mobilePanel";
import {bindSwitcherEvent, getFieldsByData, getSwitcherHTML} from "./view";
import {focusBlock} from "../../util/selection";
import {getFieldIdByCellElement} from "./row";
import {escapeAttr} from "../../../util/escape";
import {getPageSize} from "./groups";
import {applyAVColorPalette, getAVCustomColors} from "./color";
import {setAVCellPanelTarget} from "./panelTarget";
import {setSelectMenuPosition} from "./selectPosition";
import {setAVCellPanelPosition} from "./cellPanelPosition";
import {getAVHostIdentity, getAVRelationHost} from "./host";
import {showMessage} from "../../../dialog/message";
import {isAVRenderData} from "./renderData";
import {getAVCurrentViewID} from "./viewVisibility";
import {captureAVCellInput, type IAVCellInputElements} from "./cell";

export const openMenuPanel = (options: IOpenAVPanelOptions) => {
    const relationHost = getAVRelationHost(options.blockElement);
    if ((options.blockElement as HTMLElement).dataset?.avHost && !relationHost) return;
    const relationReadonly = relationHost?.readonly();
    const isCurrentRelationHost = () => !relationHost ||
        (getAVRelationHost(options.blockElement) === relationHost && options.blockElement.isConnected &&
            relationHost.active && relationHost.available && relationHost.readonly() === relationReadonly &&
            (options.type === "filters" || !options.protyle.disabled));
    if (!isCurrentRelationHost()) return;
    if (relationHost && !["select", "date", "asset", "relation", "rollup"].includes(options.type) &&
        !(options.type === "filters" && options.filterOperation?.save)) {
        showMessage(window.siyuan.languages._attrView.relatedDatabaseViewSharedTip);
        return;
    }
    let avPanelElement = document.querySelector(".av__panel");
    if (avPanelElement) {
        avPanelElement.remove();
        options.destroyCallback?.();
        return;
    }
    if (options.cellElements?.length && ["select", "date", "asset", "relation"].includes(options.type)) {
        captureAVCellInput(options.protyle, options.blockElement as HTMLElement, options.cellElements);
    }
    const resolveInput = (options.cellElements as IAVCellInputElements)?.resolveAVCellInput;
    let anchorRect = options.anchorRect;
    const getAnchorRect = () => {
        const rect = options.anchorElement?.getBoundingClientRect();
        if (rect?.width > 0 && rect.height > 0) {
            anchorRect = rect;
        }
        return anchorRect;
    };
    // 在菜单关闭和字段异步加载前保留锚点，按钮被隐藏或替换时继续使用有效坐标。
    getAnchorRect();
    const avID = options.data?.id || options.blockElement.getAttribute("data-av-id");
    const avPageSize = getPageSize(options.blockElement);
    // 字段编辑仅加载配置，资源、日期和选项面板从单元格读取当前值，避免计算整库模板与汇总。
    const ignoreRows = ["config", "properties", "sorts", "filters", "contextFilter", "switcher", "select", "date", "asset", "edit"].includes(options.type);
    const fetchPayload = {
        id: avID,
        query: options.blockElement.querySelector('[data-type="av-search"]')?.textContent.trim() || "",
        pageSize: avPageSize.unGroupPageSize,
        groupPaging: avPageSize.groupPageSize,
        blockID: relationHost ? relationHost.sourceBlockID : options.blockElement.getAttribute("data-node-id"),
        viewID: relationHost?.viewID,
        relationContext: relationHost?.relationContext,
        createIfNotExist: !relationHost,
        ignoreRows,
    };
    let relationDataRetryCount = 0;
    // 接收视图数据并构建面板 DOM、绑定事件。fetch 回调与 options.data 复用两条路径都走这里
    const renderData = async (responseData: IAV) => {
        if (!isCurrentRelationHost() || resolveInput && !resolveInput()) return;
        const response = {data: responseData} as IWebSocketData;
        avPanelElement = document.querySelector(".av__panel");
        if (avPanelElement) {
            avPanelElement.remove();
            return;
        }
        if (!options.keepMenuOpen) {
            window.siyuan.menus.menu.remove();
        }
        const blockID = relationHost ? relationHost.sourceBlockID : options.blockElement.getAttribute("data-node-id");
        const saveFilters = (newFilters: IAVFilter[], oldFilters: IAVFilter[]) => {
            if (options.filterOperation?.save) {
                options.filterOperation.save(newFilters);
                return;
            }
            const operation = (filters: IAVFilter[]): IOperation => ({
                action: options.filterOperation?.action || "setAttrViewFilters",
                avID: options.filterOperation?.avID || avID,
                keyID: options.filterOperation?.keyID,
                data: filters,
                blockID,
            });
            transaction(options.protyle, [operation(newFilters)], [operation(oldFilters)]);
        };

        const isCustomAttr = !options.blockElement.classList.contains("av");
        let data = response.data as IAV;
        if (options.type === "filters") {
            await prepareFilterColumns(data, relationHost ? {blockID: relationHost.sourceBlockID,
                relationContext: {...relationHost.relationContext}, isCurrent: isCurrentRelationHost} : undefined);
            if (!isCurrentRelationHost() || document.querySelector(".av__panel")) return;
        }
        let html: string | undefined;
        let panelCellRect: DOMRect;
        let fields = getFieldsByData(data);
        if (isCustomAttr && options.colId) {
            const field = fields.find(item => item.id === options.colId);
            const row = options.blockElement.querySelector<HTMLElement>(`.av__row[data-col-id="${options.colId}"]`);
            if (field && row) {
                field.attributePanelVisibility = row.dataset.panelVisibility as IAVColumn["attributePanelVisibility"];
            }
        }
        const panelDescriptor = getAVPanelDescriptor(options.type);
        const context: IAVPanelContext = {
            options,
            avID,
            blockID,
            isCustomAttr,
            fetchPayload,
            response,
            saveFilters,
            renderData,
            openPanel: openMenuPanel,
            rerenderSwitcher: () => rerenderSwitcher(),
            get cellRect() { return panelCellRect; },
            get avPanelElement() { return avPanelElement; },
            get menuElement() { return menuElement; },
            get tabRect() { return tabRect; },
            set tabRect(value) { tabRect = value; },
            get data() { return data; },
            set data(value) { data = value; },
            get fields() { return fields; },
            set fields(value) { fields = value; },
            get html() { return html; },
            set html(value) { html = value; },
            get closeCB() { return closeCB; },
            set closeCB(value) { closeCB = value; },
            get relationDataRetryCount() { return relationDataRetryCount; },
            set relationDataRetryCount(value) { relationDataRetryCount = value; },
            get suppressSelectClick() { return suppressSelectClick; },
            set suppressSelectClick(value) { suppressSelectClick = value; },
        };

        if (!panelDescriptor.render(context)) {
            return;
        }

        document.body.insertAdjacentHTML("beforeend", `<div class="av__panel" data-av-block-id="${escapeAttr(getAVHostIdentity(options.blockElement as HTMLElement))}" style="z-index: ${++window.siyuan.zIndex};">
    <div class="b3-dialog__scrim" data-type="close"></div>
    <div class="b3-menu${options.type === "filters" ? " av__filter-panel" : ""}${options.type === "relation" ? " av__relation-panel" : ""}" ${options.keepMenuOpen ? "data-menu=\"true\"" : ""} ${["select", "date", "asset", "relation", "rollup"].includes(options.type) ? `style="${["select", "asset", "relation"].includes(options.type) ? "max-height: calc(100vh - 32px);display: flex;flex-direction: column;" : ""}min-width: 200px;${options.type === "relation" ? `width: 760px;max-width: ${isMobile() ? "90vw" : "calc(100vw - 32px)"};` : isMobile() ? "max-width: 90vw;" : "max-width: 50vw;"}"` : ""}>${html}</div>
</div>`);
        avPanelElement = document.querySelector(".av__panel");
        if (options.cellElements?.length) {
            setAVCellPanelTarget(avPanelElement, options.blockElement, options.cellElements);
        }
        applyAVColorPalette(avPanelElement as HTMLElement, getAVCustomColors());
        let closeCB: () => void;
        const menuElement = avPanelElement.lastElementChild as HTMLElement;
        if (isMobile()) {
            bindMobileAVPanel(avPanelElement as HTMLElement, menuElement);
        }
        const rerenderSwitcher = () => {
            data.viewID = getAVCurrentViewID(options.blockElement) || data.viewID;
            const keyword = (menuElement.querySelector(".b3-text-field") as HTMLInputElement)?.value || "";
            menuElement.innerHTML = getSwitcherHTML(data.views, data.viewID, options.blockElement);
            bindSwitcherEvent({
                protyle: options.protyle,
                menuElement,
                blockElement: options.blockElement
            });
            if (keyword) {
                const inputElement = menuElement.querySelector(".b3-text-field") as HTMLInputElement;
                inputElement.value = keyword;
                inputElement.dispatchEvent(new Event("input"));
            }
        };
        let tabRect = getAnchorRect() ||
            options.blockElement.querySelector(`.av__views, .av__row[data-col-id="${options.colId}"] > .block__logo`)?.getBoundingClientRect();
        const trackSelect = options.type === "select" && !isMobile();
        const resizeMenu = trackSelect || (ignoreRows && !options.cellElements?.length && !isMobile()) ? () => {
            if (!menuElement.isConnected) {
                return;
            }
            if (trackSelect) {
                setSelectMenuPosition(menuElement, options.cellElements[options.cellElements.length - 1]);
                return;
            }
            tabRect = getAnchorRect() || options.blockElement.querySelector(".av__views")?.getBoundingClientRect();
            if (!tabRect) {
                return;
            }
            // 窗口尺寸变化后重新计算锚点，避免沿用旧的粘滞位置
            delete menuElement.dataset.positionTop;
            delete menuElement.dataset.positionBottom;
            delete menuElement.dataset.positionX;
            if (menuElement.classList.contains("av__automation-panel")) {
                setAutomationMenuPosition(menuElement, tabRect);
            } else {
                setPosition(menuElement, tabRect.right - menuElement.clientWidth, tabRect.bottom, tabRect.height, 0, true);
            }
        } : undefined;
        const viewport = trackSelect ? window.visualViewport : undefined;
        // 清空搜索词会让列表重新变长，仅在超出可见区域时移动菜单，避免输入时搜索框跳动。
        const selectResize = trackSelect ? new ResizeObserver(() => {
            const bottom = viewport ? Math.min(window.innerHeight, viewport.offsetTop + viewport.height) : window.innerHeight;
            if (menuElement.getBoundingClientRect().bottom > bottom + 0.5) {
                resizeMenu();
            }
        }) : undefined;
        selectResize?.observe(menuElement);
        if (resizeMenu) {
            window.addEventListener("resize", resizeMenu);
            viewport?.addEventListener("resize", resizeMenu);
            viewport?.addEventListener("scroll", resizeMenu);
        }
        if (options.destroyCallback || resizeMenu) {
            const renderedPanelElement = avPanelElement;
            const observer = new MutationObserver(() => {
                if (!renderedPanelElement.isConnected) {
                    observer.disconnect();
                    selectResize?.disconnect();
                    if (resizeMenu) {
                        window.removeEventListener("resize", resizeMenu);
                        viewport?.removeEventListener("resize", resizeMenu);
                        viewport?.removeEventListener("scroll", resizeMenu);
                    }
                    options.destroyCallback?.();
                }
            });
            observer.observe(renderedPanelElement.parentElement, {childList: true});
        }
        if (["select", "date", "asset", "relation", "rollup"].includes(options.type)) {
            let lastElement = options.cellElements[options.cellElements.length - 1];
            if (!options.blockElement.contains(lastElement)) {
                // https://github.com/siyuan-note/siyuan/issues/15839
                const rowID = getFieldIdByCellElement(lastElement, data.viewType);
                if (isTableLikeView(data.viewType)) {
                    lastElement = options.blockElement.querySelector(`.av__row[data-id="${rowID}"] .av__cell[data-col-id="${lastElement.dataset.colId}"]`);
                } else {
                    lastElement = options.blockElement.querySelector(`.av__gallery-item[data-id="${rowID}"] .av__cell[data-field-id="${lastElement.dataset.fieldId}"]`);
                }
            }
            const cellRect = (lastElement || options.cellElements[options.cellElements.length - 1]).getBoundingClientRect();
            panelCellRect = cellRect;

            panelDescriptor.bind?.(context);
            if (["select", "date", "relation", "rollup"].includes(options.type)) {
                const inputElement = menuElement.querySelector<HTMLInputElement>(options.type === "date" ?
                    "[data-date-endpoint], [data-lunar-time]" : "input");
                if (inputElement && (options.type !== "select" || !isMobile())) {
                    inputElement.select();
                    inputElement.focus();
                }
                if (options.type === "select") {
                    setSelectMenuPosition(menuElement, lastElement || options.cellElements[options.cellElements.length - 1]);
                } else {
                    setAVCellPanelPosition(menuElement, cellRect);
                }
            }
        } else {
            setPosition(menuElement, tabRect.right - menuElement.clientWidth, tabRect.bottom, tabRect.height, 0, true);
            panelDescriptor.bind?.(context);
        }
        if (options.cb) {
            options.cb(avPanelElement);
        }
        bindAVPanelDrag(context);
        bindAVPanelInputs(context);
        let suppressSelectClick = false;
        const switcherReadonly = options.type === "switcher" && options.protyle.disabled;

        avPanelElement.addEventListener("click", async (event: MouseEvent) => {
            let type: string;
            let target = event.target as HTMLElement;
            const isProgrammaticClose = typeof event.detail === "string";
            if (typeof event.detail === "string") {
                type = event.detail;
            } else if (typeof event.detail === "object") {
                type = (event.detail as { type: string }).type;
                target = (event.detail as { target: HTMLElement }).target;
            }
            if (isMobile() && (type === "back" || type === "close")) {
                // 系统返回与标题栏共用导航及提交入口，先结束当前输入框的编辑。
                if (document.activeElement && menuElement.contains(document.activeElement)) {
                    (document.activeElement as HTMLElement).blur();
                }
                if (type === "back") {
                    target = getMobileAVPanelBackTarget(menuElement);
                    type = target?.dataset.type || "close";
                }
            }
            const selectedElement = target?.closest(".b3-chip--middle") as HTMLElement;
            if (options.type === "select" && selectedElement?.parentElement.classList.contains("b3-chips") &&
                !target.closest('[data-type="removeCellOption"]')) {
                if (!suppressSelectClick) {
                    setColOption(options.protyle, data, selectedElement, options.blockElement, isCustomAttr,
                        options.cellElements, options.keepMenuOpen);
                }
                suppressSelectClick = false;
                event.preventDefault();
                event.stopPropagation();
                return;
            }
            while (target && target !== avPanelElement || type) {
                type = target?.dataset.type || type;
                // toggleCombination 由 change 事件处理，click 直接跳过避免空跑
                if (type === "toggleCombination") {
                    break;
                }
                if (type === "close") {
                    if (options.protyle?.toolbar && !options.protyle.toolbar.subElement.classList.contains("fn__none")) {
                        // 优先关闭资源文件搜索
                        hideElements(["util"], options.protyle);
                    } else if (!options.keepMenuOpen &&
                        !window.siyuan.menus.menu.element.classList.contains("fn__none")) {
                        // 过滤面板先关闭过滤条件
                    } else {
                        closeCB?.();
                        avPanelElement.remove();
                        setTimeout(() => {
                            // 提交可能已打开下一格，延迟恢复仅在没有新的编辑目标时执行。
                            if (!options.anchorElement && options.blockElement.isConnected &&
                                options.blockElement.getClientRects().length > 0 && document.activeElement === document.body &&
                                !document.querySelector(".av__mask, .av__panel, [data-av-location-editor]")) {
                                focusBlock(options.blockElement);
                            }
                        }, Constants.TIMEOUT_TRANSITION);  // 单选使用 enter 修改选项后会滚动
                    }
                    if (!options.keepMenuOpen || !isProgrammaticClose) {
                        window.siyuan.menus.menu.remove();
                    }
                    event.preventDefault();
                    event.stopPropagation();
                    break;
                }
                if (type && options.type === "switcher") {
                    if (options.protyle.disabled !== switcherReadonly) {
                        avPanelElement.remove();
                        break;
                    }
                    if (switcherReadonly && type !== "av-view-switch") {
                        break;
                    }
                }
                const actionResult = dispatchAVPanelAction(context, {type, target, event});
                const result = typeof actionResult === "string" ? actionResult : await actionResult;
                if (result === "handled") {
                    break;
                }
                // 有错误日志，没找到重现步骤，需先判断一下
                if (!target || !target.parentElement) {
                    break;
                }
                target = target.parentElement;
            }
        });
    };
    // 复用调用方传入的数据时直接渲染，跳过 fetch，避免与刚提交的事务产生读写竞争（拿到旧数据）
    if (options.data) {
        renderData(options.data);
    } else {
        const dialog = window.siyuan.dialogs?.at(-1);
        fetchPost("/api/av/renderAttributeView", fetchPayload, response => {
            // 加载字段期间打开了设置等对话框，迟到的编辑面板不能覆盖新对话框或抢走焦点。
            if (options.cellElements?.length && window.siyuan.dialogs?.at(-1) !== dialog) {
                options.destroyCallback?.();
                return;
            }
            if (response.code === 0 && isAVRenderData(response.data)) void renderData(response.data);
            else if (relationHost) showMessage(window.siyuan.languages._attrView.relatedDatabaseViewUnavailable);
        });
    }
};
