import {onFlashcardV2ReviewChange} from "./flashcardV2ReviewChanges";

const scrollCorrectionInterval = 150;
const scrollCorrectionDuration = 900;

export interface IFlashcardManagementScroll {
    top: number;
    left: number;
    anchor?: {cardID: string; top: number};
}

const getCardRow = (list: HTMLElement, cardID: string) =>
    list.querySelector<HTMLElement>(`.card__v2-managed-card[data-id="${CSS.escape(cardID)}"]`);

const cardOffset = (list: HTMLElement, row: HTMLElement) => {
    const bounds = list.getBoundingClientRect();
    const offset = row.getBoundingClientRect().top - bounds.top;
    return bounds.height ? offset * list.offsetHeight / bounds.height : offset;
};

export const captureFlashcardManagementScroll = (list: HTMLElement, cardID?: string): IFlashcardManagementScroll => {
    const bounds = list.getBoundingClientRect();
    const row = cardID ? getCardRow(list, cardID) : Array.from(list.querySelectorAll<HTMLElement>(".card__v2-managed-card")).find(item => {
        const rect = item.getBoundingClientRect();
        return rect.height > 0 && rect.bottom > bounds.top && rect.top < bounds.bottom;
    });
    return {top: list.scrollTop, left: list.scrollLeft, anchor: row ? {cardID: row.dataset.id, top: cardOffset(list, row)} : undefined};
};

export class FlashcardV2ManagementView {
    private version = 0;
    private closed = false;
    private listener: AbortController;
    public readonly selected = new Set<string>();
    private selectionAnchor?: string;
    private scrollTop = 0;
    private scrollLeft = 0;
    private scrollAnchor: IFlashcardManagementScroll["anchor"];
    private focusType = "";
    private focusID = "";
    private focusKey = "";
    private restoreFocus = false;
    private searchSelection?: [number, number];
    private reload: () => void;

    constructor(scroll?: IFlashcardManagementScroll) {
        if (scroll) {
            this.scrollTop = scroll.top;
            this.scrollLeft = scroll.left;
            this.scrollAnchor = scroll.anchor;
        }
    }

    public request(reload?: () => void) {
        if (reload) { this.reload = reload; }
        const version = ++this.version;
        return () => !this.closed && this.version === version;
    }

    public setRefresh(reload: () => void) {
        this.reload = reload;
    }

    public refresh() {
        if (!this.closed) { this.reload?.(); }
    }

    public close() {
        this.closed = true;
        this.listener?.abort();
    }

    public bind() {
        this.listener?.abort();
        this.listener = new AbortController();
        onFlashcardV2ReviewChange(() => this.refresh(), this.listener.signal);
        return {signal: this.listener.signal};
    }

    public capture(element: HTMLElement, preserve: boolean) {
        const active = element.ownerDocument.activeElement as HTMLElement;
        this.restoreFocus = element.contains(active);
        this.focusType = this.restoreFocus ? active.dataset.type || "" : "";
        this.focusID = this.restoreFocus ? active.closest<HTMLElement>(".b3-list-item")?.dataset.id || "" : "";
        this.focusKey = this.restoreFocus ? this.getFocusKey(active) : "";
        this.searchSelection = this.focusType === "managementSearch" && active instanceof HTMLInputElement ?
            [active.selectionStart, active.selectionEnd] : undefined;
        const list = element.querySelector<HTMLElement>(".card__v2-management-list");
        this.scrollTop = preserve ? list.scrollTop : 0;
        this.scrollLeft = preserve ? list.scrollLeft : 0;
        if (!preserve) {
            this.selected.clear();
            this.resetSelectionAnchor();
            this.focusID = "";
        }
    }

    public reconcile(ids: string[]) {
        const visible = new Set(ids);
        if (!visible.has(this.selectionAnchor)) { this.resetSelectionAnchor(); }
        this.selected.forEach(id => {
            if (!visible.has(id)) {
                this.selected.delete(id);
            }
        });
    }

    public resetSelectionAnchor() {
        this.selectionAnchor = undefined;
    }

    public selectCard(id: string, checked: boolean, order: string[]) {
        const anchor = this.selected.size ? order.indexOf(this.selectionAnchor) : -1;
        const end = order.indexOf(id);
        const ids = anchor >= 0 && end >= 0 ? order.slice(Math.min(anchor, end), Math.max(anchor, end) + 1) : [id];
        if (anchor < 0 || end < 0) { this.selectionAnchor = id; }
        for (const cardID of ids) {
            if (checked) { this.selected.add(cardID); }
            else { this.selected.delete(cardID); }
        }
    }

    private getFocusKey(element: HTMLElement) {
        const {tagId, deckId, flag, sortKey, filterKey, filterValue} = element.dataset;
        return tagId ?? deckId ?? flag ?? sortKey ?? [filterKey, filterValue].join(":");
    }

    public restore(element: HTMLElement) {
        const list = element.querySelector<HTMLElement>(".card__v2-management-list");
        if (this.restoreFocus) {
            const target = [...element.querySelectorAll<HTMLElement>("[data-type]")].find(candidate =>
                candidate.dataset.type === this.focusType && !candidate.matches(":disabled") &&
                this.getFocusKey(candidate) === this.focusKey &&
                (candidate.closest<HTMLElement>(".b3-list-item")?.dataset.id || "") === this.focusID);
            (target || list).focus({preventScroll: true});
            if (this.searchSelection && target instanceof HTMLInputElement) {
                target.setSelectionRange(...this.searchSelection);
            }
        }
        this.restoreScroll(list, {top: this.scrollTop, left: this.scrollLeft, anchor: this.scrollAnchor});
        this.scrollAnchor = undefined;
        this.restoreFocus = false;
    }

    public restoreScroll(list: HTMLElement, scroll: IFlashcardManagementScroll) {
        const anchor = scroll.anchor;
        const row = anchor ? getCardRow(list, anchor.cardID) : undefined;
        if (row) {
            const positionCard = () => {
                const delta = cardOffset(list, row) - anchor.top;
                if (Math.abs(delta) >= 1) { list.scrollTop += delta; }
            };
            positionCard();
            const signal = this.listener?.signal;
            const interactions = new AbortController();
            // 离屏卡片在窗口展开时逐步从估算高度切换为实际行高。
            const reflow = window.setInterval(positionCard, scrollCorrectionInterval);
            const timer = window.setTimeout(() => stopPositioning(), scrollCorrectionDuration);
            const stopPositioning = () => {
                window.clearInterval(reflow);
                window.clearTimeout(timer);
                interactions.abort();
            };
            for (const event of ["wheel", "pointerdown", "keydown"]) {
                list.addEventListener(event, stopPositioning, {signal: interactions.signal});
            }
            signal?.addEventListener("abort", stopPositioning, {signal: interactions.signal, once: true});
        } else {
            list.scrollTop = scroll.top;
        }
        list.scrollLeft = scroll.left;
    }
}
