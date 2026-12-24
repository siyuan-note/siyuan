import {escapeHtmlTextAndAttr} from "../../../util/escape";
import {renderAVAttribute} from "./blockAttr";
import {
    cancelHeightAnimation,
    collapseHeight,
    expandHeight,
    isHeightAnimating
} from "../../../util/heightAnimation";
import {transaction} from "../../wysiwyg/transaction";
import {disposeRelatedAVViews, preserveRelatedAVViews, syncRelatedAVViews} from "./relatedView";

const updateEmptyState = (element: HTMLElement, hideEmpty: boolean) => {
    element.classList.toggle("protyle-db-attr--hide-empty", hideEmpty);
};

const preparedBodies = new WeakMap<IProtyle, {id: string, element: HTMLElement}>();

// 在替换正文前准备属性，提交时由同一个编辑器接管事件和只读状态。
export const prepareDatabaseAttributePanel = (protyle: IProtyle, id: string, isCurrent = () => true) => {
    return new Promise<(() => void) | undefined>(resolve => {
        const element = document.createElement("div");
        element.className = "custom-attr protyle-db-attr__body";
        const sourceID = protyle.block.id;
        let finished = false;
        const timeout = window.setTimeout(() => {
            finished = true;
            resolve(undefined);
        }, 60000);
        renderAVAttribute(element, id, protyle, rendered => {
            if (finished) {
                disposeRelatedAVViews(rendered);
                return;
            }
            finished = true;
            window.clearTimeout(timeout);
            resolve(() => preparedBodies.set(protyle, {id, element: rendered}));
        }, undefined, {owner: protyle.element,
            isCurrent: () => !finished && protyle.block.id === sourceID && isCurrent()});
    });
};

const refreshActions = new Set<TOperation>([
    "setAttrViewSubItems",
    "reparentAttrViewItems",
    "promoteAttrViewItems",
    "duplicateAttrViewSubtree",
    "addAttrViewCol",
    "removeAttrViewCol",
    "updateAttrViewCol",
    "sortAttrViewKey",
    "duplicateAttrViewKey",
    "setAttrViewColIcon",
    "setAttrViewColDesc",
    "setAttrViewColAttributePanelVisibility",
    "setAttrViewRelationDetail",
    "updateAttrViewRelationItems",
    "setAttrViewName",
    "setAttrViewCustomColors",
    "updateAttrViewColTemplate",
    "updateAttrViewColNumberFormat",
    "setAttrViewColDateFormat",
]);

export class AVAttributePanel {
    public element: HTMLElement;
    private bodyElement: HTMLElement;
    private protyle: IProtyle;
    private targetID = "";
    private renderToken = 0;
    private renderingTargetID = "";
    private collapsed: boolean;
    private activeAvID = "";
    private showEmptyFields = false;
    private suppressTabClick = false;
    private renderCallbacks: ((element: HTMLElement) => void)[] = [];
    private refreshTimeout?: ReturnType<typeof setTimeout>;

    constructor(protyle: IProtyle) {
        this.protyle = protyle;
        this.collapsed = window.siyuan.config.editor.databaseAttrViewMode === 1;
        this.element = document.createElement("div");
        this.element.className = "protyle-db-attr fn__none";
        this.element.innerHTML = `<div class="protyle-db-attr__header fn__flex">
    <button type="button" class="protyle-db-attr__toggle fn__flex fn__flex-1" data-type="toggle" aria-expanded="${!this.collapsed}" aria-label="${window.siyuan.languages.database}">
        <span class="block__icon block__icon--show fn__flex-center"><svg><use xlink:href="#iconRight"></use></svg></span>
        <span class="block__logo fn__flex-1">${window.siyuan.languages.database}</span>
    </button>
    <button type="button" class="protyle-db-attr__edit block__icon block__icon--show ariaLabel fn__none" data-position="4west" data-type="toggle-empty" aria-label="${window.siyuan.languages.displayEmptyFields}"><svg><use xlink:href="#iconEdit"></use></svg></button>
</div>`;
        this.bodyElement = document.createElement("div");
        this.bodyElement.className = "custom-attr protyle-db-attr__body";
        this.element.appendChild(this.bodyElement);
        this.element.addEventListener("click", (event) => {
            const target = event.target as HTMLElement;
            if (target.closest('[data-type="toggle-empty"]')) {
                this.showEmptyFields = !this.showEmptyFields;
                this.updateEmptyState();
                event.preventDefault();
                event.stopPropagation();
            } else if (target.closest('[data-type="av-tab"]')) {
                if (this.suppressTabClick) {
                    event.preventDefault();
                    event.stopPropagation();
                    return;
                }
                this.activeAvID = (target.closest('[data-type="av-tab"]') as HTMLElement).dataset.id || "";
                this.updateTabSelection();
                event.preventDefault();
                event.stopPropagation();
            } else if (target.closest('[data-type="toggle"]')) {
                this.toggle();
                event.preventDefault();
                event.stopPropagation();
            }
        });
        this.updateCollapsedState();
        this.updateEmptyState();
    }

    public render(force = false, automaticRefresh = false) {
        if (!window.siyuan.config.editor.databaseAttrShow) {
            this.hideByDisplayConfig();
            return;
        }
        const targetID = this.protyle.block.showAll ? this.protyle.block.id : this.protyle.block.rootID;
        const prepared = preparedBodies.get(this.protyle);
        preparedBodies.delete(this.protyle);
        if (!targetID || (!force && prepared?.id !== targetID && targetID === this.targetID &&
            (this.element.dataset.rendered === "true" || this.renderingTargetID === targetID))) {
            return;
        }
        if (targetID !== this.targetID) {
            this.showEmptyFields = false;
        }
        const currentBodyElement = this.bodyElement;
        const keepCurrentBody = force && targetID === this.targetID;
        this.targetID = targetID;
        this.element.dataset.nodeId = targetID;
        if (!keepCurrentBody) {
            this.element.removeAttribute("data-rendered");
        }
        const token = ++this.renderToken;
        this.renderingTargetID = targetID;
        const bodyElement = document.createElement("div");
        bodyElement.className = "custom-attr protyle-db-attr__body";
        if (!keepCurrentBody) {
            this.updateCollapsedState();
            disposeRelatedAVViews(currentBodyElement);
            currentBodyElement.replaceWith(bodyElement);
            this.bodyElement = bodyElement;
        }
        const rendered = (renderedElement: HTMLElement) => {
            if (token !== this.renderToken) {
                disposeRelatedAVViews(renderedElement);
                return;
            }
            this.renderingTargetID = "";
            if (keepCurrentBody || renderedElement !== bodyElement) {
                this.updateCollapsedState();
                preserveRelatedAVViews(this.bodyElement, renderedElement);
                this.bodyElement.replaceWith(renderedElement);
                this.bodyElement = renderedElement;
            }
            this.element.dataset.rendered = "true";
            this.updateTabs();
            this.updateReadonly();
            this.element.classList.toggle("fn__none", !renderedElement.querySelector("[data-av-id], .custom-attr__avbacklinks"));
            syncRelatedAVViews(this.bodyElement);
            const callbacks = this.renderCallbacks.splice(0);
            callbacks.forEach(callback => callback(this.bodyElement));
        };
        if (prepared?.id === targetID) {
            rendered(prepared.element);
        } else {
            renderAVAttribute(bodyElement, targetID, this.protyle, rendered, undefined,
                {owner: this.protyle.element, isCurrent: () => token === this.renderToken}, automaticRefresh);
        }
    }

    public afterRender(callback: (element: HTMLElement) => void) {
        if (!window.siyuan.config.editor.databaseAttrShow) {
            return;
        }
        if (this.element.dataset.rendered === "true" && !this.renderingTargetID) {
            callback(this.bodyElement);
            return;
        }
        this.renderCallbacks.push(callback);
        this.render();
    }

    public refresh(automaticRefresh = false) {
        if (typeof this.refreshTimeout !== "undefined") {
            clearTimeout(this.refreshTimeout);
            this.refreshTimeout = undefined;
        }
        this.render(true, automaticRefresh);
    }

    public onTabShow() {
        // 后台页签的属性请求可能因模板请求的可见性检查而被丢弃，重新请求后再同步关联视图。
        if (this.renderingTargetID) {
            this.refresh(true);
        } else {
            syncRelatedAVViews(this.bodyElement);
        }
    }

    public updateDisplayConfig() {
        if (!window.siyuan.config.editor.databaseAttrShow) {
            this.hideByDisplayConfig();
            return;
        }
        this.updateTabs();
        this.updateEmptyState();
        syncRelatedAVViews(this.bodyElement);
        if (this.element.dataset.rendered === "true") {
            this.element.classList.toggle("fn__none", !this.bodyElement.querySelector("[data-av-id], .custom-attr__avbacklinks"));
            syncRelatedAVViews(this.bodyElement);
        } else {
            this.render();
        }
    }

    public updateReadonly() {
        this.element.dataset.readonly = String(Boolean(this.protyle.disabled));
        this.bodyElement.dataset.readonly = this.element.dataset.readonly;
        this.bodyElement.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea").forEach(item => {
            item.readOnly = Boolean(this.protyle.disabled);
        });
        this.bodyElement.querySelectorAll<HTMLButtonElement>('[data-type="av-bind-document"]').forEach(item => {
            item.disabled = Boolean(this.protyle.disabled || window.siyuan.isPublish ||
                this.protyle.options.history?.created || this.protyle.options.history?.snapshot);
        });
        this.element.querySelectorAll<HTMLElement>('[data-type="av-tab"]').forEach(item => {
            item.draggable = !this.protyle.disabled;
        });
        this.updateEmptyState();
        syncRelatedAVViews(this.bodyElement);
    }

    public hasDatabase(avID: string) {
        return Boolean(this.bodyElement.querySelector(`[data-av-id="${avID}"]`));
    }

    public hasItem(itemID: string) {
        return Boolean(itemID && this.bodyElement.querySelector(`[data-row-id="${itemID}"]`));
    }

    public refreshForOperation(operation: IOperation) {
        if (operation.action === "sortAttrViewBinding" && operation.id === this.targetID) {
            this.sortBinding(operation.avID, operation.previousID);
            return;
        }
        const avID = operation.action === "setAttrViewName" ? operation.id : operation.avID;
        if (!avID) {
            return;
        }
        if (operation.action === "replaceAttrViewBlock" &&
            (this.hasDatabase(avID) || this.hasItem(operation.previousID) || operation.nextID === this.targetID)) {
            this.refresh(true);
            return;
        }
        if (operation.action === "insertAttrViewBlock" && operation.srcs?.some(item => item.id === this.targetID)) {
            this.refresh(true);
            return;
        }
        if (refreshActions.has(operation.action) && this.hasDatabase(avID)) {
            this.refresh(true);
            return;
        }
        if (operation.action === "updateAttrViewCell" && operation.rowID && this.hasItem(operation.rowID)) {
            this.queueRefresh();
            return;
        }
        if (operation.action === "updateAttrViewCells" && operation.cellUpdates?.some(cell =>
            this.hasItem(cell.rowID))) {
            this.queueRefresh();
            return;
        }
        if (operation.action === "removeAttrViewBlock" &&
            (this.hasDatabase(operation.avID) || operation.srcIDs?.some(item => this.hasItem(item)))) {
            this.refresh(true);
        }
    }

    private queueRefresh() {
        if (typeof this.refreshTimeout !== "undefined") {
            clearTimeout(this.refreshTimeout);
        }
        this.refreshTimeout = setTimeout(() => {
            this.refreshTimeout = undefined;
            this.refresh(true);
        }, 100);
    }

    public expand(avID?: string, animate = false) {
        if (avID) {
            this.activeAvID = avID;
        }
        this.setCollapsed(false, animate);
        this.updateTabs();
    }

    public toggle() {
        this.setCollapsed(!this.collapsed, true);
    }

    public displayEmptyFields() {
        if (this.showEmptyFields) {
            return;
        }
        this.showEmptyFields = true;
        this.updateEmptyState();
    }

    private updateCollapsedState() {
        cancelHeightAnimation(this.bodyElement);
        this.element.classList.toggle("protyle-db-attr--collapsed", this.collapsed);
        this.updateCollapsedControls();
        this.updateEmptyState();
        syncRelatedAVViews(this.bodyElement);
    }

    private updateCollapsedControls() {
        const toggleElement = this.element.querySelector('[data-type="toggle"]');
        toggleElement?.setAttribute("aria-expanded", (!this.collapsed).toString());
        const useElement = toggleElement?.querySelector("use");
        useElement?.setAttribute("xlink:href", this.collapsed ? "#iconRight" : "#iconDown");
    }

    private setCollapsed(collapsed: boolean, animate: boolean) {
        if (animate && isHeightAnimating(this.bodyElement)) {
            return;
        }
        if (animate && collapsed === this.collapsed) {
            return;
        }
        this.collapsed = collapsed;
        if (collapsed) syncRelatedAVViews(this.bodyElement, true);
        if (!animate) {
            this.updateCollapsedState();
            return;
        }
        this.updateCollapsedControls();
        this.updateEmptyState();
        if (collapsed) {
            collapseHeight(this.bodyElement, () => {
                if (this.collapsed) {
                    this.element.classList.add("protyle-db-attr--collapsed");
                    syncRelatedAVViews(this.bodyElement);
                }
            });
        } else {
            this.element.classList.remove("protyle-db-attr--collapsed");
            syncRelatedAVViews(this.bodyElement);
            expandHeight(this.bodyElement);
        }
    }

    private updateTabs() {
        const databaseElements = Array.from(this.bodyElement.querySelectorAll<HTMLElement>(":scope > [data-av-id]"));
        let tabsElement = this.bodyElement.querySelector<HTMLElement>(":scope > .protyle-db-attr__tabs");
        const useTabs = window.siyuan.config.editor.databaseAttrUseTabs;
        if (useTabs && databaseElements.length > 1) {
            if (!tabsElement) {
                tabsElement = document.createElement("div");
                tabsElement.className = "protyle-db-attr__tabs layout-tab-bar fn__flex";
                this.bodyElement.prepend(tabsElement);
            }
            tabsElement.innerHTML = databaseElements.map(item => {
                const title = item.querySelector(".custom-attr__avheader .block__logo span")?.textContent || window.siyuan.languages.database;
                return `<button type="button" draggable="${!this.protyle.disabled}" class="item${item.dataset.avId === this.activeAvID ? " item--focus" : ""}" data-type="av-tab" data-id="${item.dataset.avId}"><span class="item__text">${escapeHtmlTextAndAttr(title)}</span></button>`;
            }).join("");
            this.bindTabDrag(tabsElement);
        } else {
            tabsElement?.remove();
        }
        this.updateTabSelection(databaseElements);
    }

    private updateTabSelection(databaseElements = Array.from(this.bodyElement.querySelectorAll<HTMLElement>(":scope > [data-av-id]"))) {
        const useTabs = window.siyuan.config.editor.databaseAttrUseTabs;
        if (databaseElements.length > 0 && !databaseElements.some(item => item.dataset.avId === this.activeAvID)) {
            this.activeAvID = databaseElements[0]?.dataset.avId || "";
        }
        databaseElements.forEach(item => {
            item.classList.toggle("fn__none", useTabs && databaseElements.length > 1 && item.dataset.avId !== this.activeAvID);
        });
        this.bodyElement.querySelectorAll(':scope > .protyle-db-attr__tabs [data-type="av-tab"]').forEach(item => {
            item.classList.toggle("item--focus", item.getAttribute("data-id") === this.activeAvID);
        });
        syncRelatedAVViews(this.bodyElement);
    }

    private bindTabDrag(tabsElement: HTMLElement) {
        if (tabsElement.dataset.dragBound === "true") {
            return;
        }
        tabsElement.dataset.dragBound = "true";
        let draggedAvID = "";
        let oldPreviousID = "";
        const clearDragState = () => {
            tabsElement.querySelector('[data-dragging="true"]')?.removeAttribute("data-dragging");
            draggedAvID = "";
            oldPreviousID = "";
            setTimeout(() => {
                this.suppressTabClick = false;
            });
        };
        tabsElement.addEventListener("dragstart", (event: DragEvent) => {
            const tabElement = (event.target as HTMLElement).closest<HTMLElement>('[data-type="av-tab"]');
            if (!tabElement || this.protyle.disabled) {
                event.preventDefault();
                return;
            }
            draggedAvID = tabElement.dataset.id || "";
            if (!draggedAvID) {
                event.preventDefault();
                return;
            }
            const tabElements = Array.from(tabsElement.querySelectorAll<HTMLElement>('[data-type="av-tab"]'));
            const oldIndex = tabElements.indexOf(tabElement);
            oldPreviousID = 0 < oldIndex ? tabElements[oldIndex - 1].dataset.id || "" : "";
            this.suppressTabClick = true;
            tabElement.dataset.dragging = "true";
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData("text/plain", draggedAvID);
            event.stopPropagation();
        });
        tabsElement.addEventListener("dragover", (event: DragEvent) => {
            if (!draggedAvID) {
                return;
            }
            event.preventDefault();
            event.stopPropagation();
            event.dataTransfer.dropEffect = "move";
            const draggedElement = tabsElement.querySelector<HTMLElement>(`[data-type="av-tab"][data-id="${draggedAvID}"]`);
            if (!draggedElement) {
                return;
            }
            const targetElement = Array.from(tabsElement.querySelectorAll<HTMLElement>('[data-type="av-tab"]')).find(item => {
                if (item === draggedElement) {
                    return false;
                }
                const rect = item.getBoundingClientRect();
                return event.clientX < rect.left + rect.width / 2;
            });
            if (targetElement) {
                targetElement.before(draggedElement);
            } else {
                tabsElement.append(draggedElement);
            }
        });
        tabsElement.addEventListener("dragenter", (event: DragEvent) => {
            if (draggedAvID) {
                event.preventDefault();
                event.stopPropagation();
            }
        });
        tabsElement.addEventListener("dragleave", (event: DragEvent) => {
            if (draggedAvID) {
                event.stopPropagation();
            }
        });
        tabsElement.addEventListener("drop", (event: DragEvent) => {
            if (!draggedAvID) {
                return;
            }
            event.preventDefault();
            event.stopPropagation();
            if (this.protyle.disabled) {
                clearDragState();
                this.updateTabs();
                return;
            }
            const tabElements = Array.from(tabsElement.querySelectorAll<HTMLElement>('[data-type="av-tab"]'));
            const avIDs = tabElements.map(item => item.dataset.id || "");
            const index = avIDs.indexOf(draggedAvID);
            if (-1 === index) {
                clearDragState();
                return;
            }
            const previousID = 0 < index ? avIDs[index - 1] : "";
            if (previousID === oldPreviousID) {
                this.updateTabs();
                clearDragState();
                return;
            }
            this.applyBindingOrder(avIDs);
            transaction(this.protyle, [{
                action: "sortAttrViewBinding",
                id: this.targetID,
                avID: draggedAvID,
                previousID,
            }], [{
                action: "sortAttrViewBinding",
                id: this.targetID,
                avID: draggedAvID,
                previousID: oldPreviousID,
            }], {
                callback: () => this.refresh(),
            });
            clearDragState();
        });
        tabsElement.addEventListener("dragend", (event: DragEvent) => {
            if (!draggedAvID) {
                return;
            }
            event.stopPropagation();
            this.updateTabs();
            clearDragState();
        });
    }

    private sortBinding(avID: string, previousID: string) {
        const databaseElements = Array.from(this.bodyElement.querySelectorAll<HTMLElement>(":scope > [data-av-id]"));
        const avIDs = databaseElements.map(item => item.dataset.avId || "");
        const index = avIDs.indexOf(avID);
        if (-1 === index || (previousID && !avIDs.includes(previousID))) {
            this.refresh();
            return;
        }
        avIDs.splice(index, 1);
        const previousIndex = previousID ? avIDs.indexOf(previousID) : -1;
        avIDs.splice(previousIndex + 1, 0, avID);
        this.applyBindingOrder(avIDs);
    }

    private applyBindingOrder(avIDs: string[]) {
        avIDs.forEach(avID => {
            const databaseElement = this.bodyElement.querySelector<HTMLElement>(`:scope > [data-av-id="${avID}"]`);
            if (databaseElement) {
                this.bodyElement.append(databaseElement);
            }
        });
        this.updateTabs();
    }

    private updateEmptyState() {
        this.element.dataset.readonly = String(Boolean(this.protyle.disabled));
        const hideEmpty = window.siyuan.config.editor.databaseAttrHideEmpty;
        const hasHiddenFields = Boolean(this.bodyElement.querySelector(
            '.av__row[data-panel-visibility="hide"], .av__row[data-panel-visibility="hide-empty"]'));
        if (!hideEmpty && !hasHiddenFields) {
            this.showEmptyFields = false;
        }
        this.element.classList.toggle("protyle-db-attr--show-all", this.showEmptyFields);
        this.bodyElement.querySelectorAll<HTMLElement>(":scope > [data-av-id]").forEach(item => {
            item.dataset.panelShowAll = String(this.showEmptyFields);
        });
        updateEmptyState(this.element, hideEmpty && !this.showEmptyFields);
        const editElement = this.element.querySelector<HTMLElement>('[data-type="toggle-empty"]');
        editElement?.classList.toggle("fn__none", (!hideEmpty && !hasHiddenFields) || this.collapsed);
        editElement?.setAttribute("aria-label", hasHiddenFields ? window.siyuan.languages.edit :
            window.siyuan.languages[this.showEmptyFields ? "hideEmptyFields" : "displayEmptyFields"]);
        editElement?.setAttribute("aria-pressed", String(this.showEmptyFields));
    }

    private hideByDisplayConfig() {
        this.showEmptyFields = false;
        cancelHeightAnimation(this.bodyElement);
        if (this.renderingTargetID) {
            this.renderToken++;
            this.renderingTargetID = "";
        }
        this.element.removeAttribute("data-rendered");
        this.element.classList.add("fn__none");
        syncRelatedAVViews(this.bodyElement);
    }
}
