import {hideMessage, showMessage} from "../dialog/message";
import {escapeHtml} from "../util/escape";

export const showFlashcardV2LeechNotice = (id: string, options: {
    summary: string;
    tagged: boolean;
    suspended: boolean;
    isCurrent: () => boolean;
    editLater: () => Promise<void>;
    changeSuspension: () => Promise<void>;
}) => {
    const lang = window.siyuan.languages;
    const status = options.suspended ? (options.tagged ? lang.flashcardLeechTaggedSuspended : lang.flashcardLeechSuspended) :
        lang.flashcardLeechTagged;
    const button = (action: string, label: string) =>
        `<button type="button" data-action="${action}" class="b3-button b3-button--white b3-button--wrap b3-snackbar__action">${escapeHtml(label)}</button>`;
    showMessage(`<div class="b3-snackbar__actions" data-flashcard-leech-notice>
<div class="b3-snackbar__body"><strong>${escapeHtml(status)}</strong><div>${escapeHtml(options.summary)}</div></div>
${button("edit-later", lang.flashcardEditLater)}${button("suspension", options.suspended ? lang.flashcardResumeReview : lang.flashcardSuspendUntilResumed)}
</div>`, -1, "warning", id);
    const content = document.getElementById("message")
        ?.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"] [data-flashcard-leech-notice]`);
    if (!content) { return; }
    const host = content.closest(".b3-snackbar") || content;
    const controls = Array.from(content.querySelectorAll<HTMLButtonElement>("button"));
    let timer: number;
    let pending = false;
    const dispose = () => {
        window.clearTimeout(timer);
        controls.forEach(button => { button.disabled = true; });
        if (content.isConnected) { hideMessage(id); }
    };
    const schedule = () => {
        window.clearTimeout(timer);
        if (!pending && !host.matches(":hover, :focus-within")) {
            timer = window.setTimeout(dispose, 9000);
        }
    };
    host.addEventListener("mouseenter", () => window.clearTimeout(timer));
    host.addEventListener("mouseleave", schedule);
    host.addEventListener("focusin", () => window.clearTimeout(timer));
    host.addEventListener("focusout", () => queueMicrotask(schedule));
    content.addEventListener("mousedown", event => {
        if ((event.target as HTMLElement).closest("button")) { event.preventDefault(); }
    });
    controls.forEach(control => control.addEventListener("click", () => {
        if (pending || !options.isCurrent()) { dispose(); return; }
        pending = true;
        controls.forEach(button => { button.disabled = true; });
        void (control.dataset.action === "edit-later" ? options.editLater() : options.changeSuspension())
            .catch(error => console.error("Flashcard leech action failed", error))
            .finally(dispose);
    }));
    schedule();
    return dispose;
};
