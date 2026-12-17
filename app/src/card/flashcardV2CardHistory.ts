import {Dialog} from "../dialog";
import {isMobile} from "../util/functions";
import {escapeHtml} from "../util/escape";
import {fetchPost} from "../util/fetch";

export const openFlashcardV2CardHistory = (cardID: string) => {
    const pageSize = 100;
    let offset = 0;
    let hasNext = false;
    const dialog = new Dialog({
        titleIcon: "iconHistory",
        title: window.siyuan.languages.flashcardReviewHistory,
        width: isMobile() ? "92vw" : "640px",
        height: "70vh",
        content: `<div class="b3-dialog__content fn__flex-column card__v2-panel"><div class="card__v2-management-pagination"><button data-type="previous" class="b3-button b3-button--outline" disabled>${window.siyuan.languages.previous}</button><span data-type="page" class="b3-list-item__meta"></span><button data-type="next" class="b3-button b3-button--outline" disabled>${window.siyuan.languages.next}</button></div><ul class="b3-list b3-list--background fn__flex-1 card__v2-panel-list"></ul></div>`,
    });
    const previous = dialog.element.querySelector<HTMLButtonElement>('[data-type="previous"]');
    const next = dialog.element.querySelector<HTMLButtonElement>('[data-type="next"]');
    const labels: Record<string, string> = {
        again: window.siyuan.languages.cardRatingAgain,
        hard: window.siyuan.languages.cardRatingHard,
        good: window.siyuan.languages.cardRatingGood,
        easy: window.siyuan.languages.cardRatingEasy,
        reset: window.siyuan.languages.reset,
        setDue: window.siyuan.languages.setDueTime,
        suspend: window.siyuan.languages.flashcardSuspendCard,
        resume: window.siyuan.languages.continueReview1,
        bury: window.siyuan.languages.flashcardBury,
        unbury: window.siyuan.languages.flashcardUnbury,
        editLater: window.siyuan.languages.flashcardEditLater,
        remove: window.siyuan.languages.removeCard,
    };
    const load = (nextOffset: number) => {
        previous.disabled = true;
        next.disabled = true;
        fetchPost("/api/flashcard/getCardHistory", {cardID, limit: pageSize + 1, offset: nextOffset}, (response) => {
            const events = response.data.events as Array<{
                eventType: string,
                occurredAt: number,
                payload: {rating?: string, action?: string, durationMS?: number | null}
            }>;
            offset = nextOffset;
            hasNext = events.length > pageSize;
            const page = events.slice(0, pageSize);
            dialog.element.querySelector('[data-type="page"]').textContent =
                `${page.length > 0 ? offset + 1 : 0} - ${offset + page.length}`;
            dialog.element.querySelector("ul").innerHTML = page.length === 0 ?
                `<li class="b3-list-item card__empty">${window.siyuan.languages.emptyContent}</li>` :
                page.map((event) => {
                    const type = event.payload.rating || event.payload.action || event.eventType;
                    return `<li class="b3-list-item"><span class="b3-list-item__text">${escapeHtml(labels[type] || type)}</span>${typeof event.payload.durationMS !== "number" ? "" : `<span class="b3-list-item__meta">${(event.payload.durationMS / 1000).toFixed(1)} ${window.siyuan.languages.second}</span>`}<span class="b3-list-item__meta">${new Date(event.occurredAt).toLocaleString()}</span></li>`;
                }).join("");
        }).finally(() => {
            previous.disabled = offset === 0;
            next.disabled = !hasNext;
        });
    };
    previous.addEventListener("click", () => load(Math.max(0, offset - pageSize)));
    next.addEventListener("click", () => load(offset + pageSize));
    load(0);
};
