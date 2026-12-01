import {onFlashcardV2ReviewChange} from "./flashcardV2ReviewChanges";

export class FlashcardV2ManagementView {
    private version = 0;
    private closed = false;
    private listener: AbortController;
    public readonly selected = new Set<string>();
    private scrollTop = 0;
    private scrollLeft = 0;
    private focusType = "";
    private focusID = "";
    private focusKey = "";
    private restoreFocus = false;
    private searchSelection?: [number, number];
    private reload: () => void;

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
            this.focusID = "";
        }
    }

    public reconcile(ids: string[]) {
        const visible = new Set(ids);
        this.selected.forEach(id => {
            if (!visible.has(id)) {
                this.selected.delete(id);
            }
        });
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
        list.scrollTop = this.scrollTop;
        list.scrollLeft = this.scrollLeft;
        this.restoreFocus = false;
    }
}
