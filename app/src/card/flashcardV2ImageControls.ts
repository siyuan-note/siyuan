import {Dialog} from "../dialog";
import {searchRef} from "../protyle/hint/searchRef";
import {isEncryptedBox} from "../util/pathName";

export const openFlashcardImageExplanationSearch = (onSelect: (id: string, summary: string) => void) => {
    const lang = window.siyuan.languages;
    let inputTimer: number;
    let revision = 0;
    const dialog = new Dialog({
        title: lang.flashcardImageSearchExplanation,
        width: "min(92vw, 520px)",
        content: `<div class="b3-dialog__content card__v2-image-search">
    <input type="search" class="b3-text-field fn__block" aria-label="${lang.search}">
    <div class="b3-label__text" role="status"></div>
    <div class="b3-list b3-list--background"></div>
</div>`,
        destroyCallback: () => {
            clearTimeout(inputTimer);
            revision++;
        },
    });
    const input = dialog.element.querySelector<HTMLInputElement>("input");
    const status = dialog.element.querySelector<HTMLElement>("[role=status]");
    const list = dialog.element.querySelector(".b3-list");
    const update = () => {
        const query = input.value.trim();
        const current = ++revision;
        clearTimeout(inputTimer);
        list.replaceChildren();
        status.textContent = "";
        if (!query) {
            return;
        }
        inputTimer = window.setTimeout(() => {
            void searchRef({k: query}).then(result => {
                if (revision !== current || !dialog.element.isConnected) {
                    return;
                }
                for (const block of result?.blocks || []) {
                    if (!block.box || isEncryptedBox(block.box)) {
                        continue;
                    }
                    const button = document.createElement("button");
                    button.type = "button";
                    button.className = "b3-list-item b3-list-item--two";
                    const title = document.createElement("span");
                    title.className = "b3-list-item__text";
                    const template = document.createElement("template");
                    template.innerHTML = window.DOMPurify.sanitize(block.content || block.refText || "", {ALLOWED_TAGS: []});
                    title.textContent = template.content.textContent.trim() || block.hPath || block.id;
                    const path = document.createElement("span");
                    path.className = "b3-list-item__meta";
                    path.textContent = block.hPath;
                    button.append(title, path);
                    button.addEventListener("click", () => {
                        onSelect(block.id, title.textContent);
                        dialog.destroy();
                    });
                    list.append(button);
                }
                if (!list.firstElementChild) {
                    status.textContent = lang.emptyContent;
                }
            });
        }, 160);
    };
    input.addEventListener("input", update);
    input.addEventListener("keydown", event => {
        if (event.key === "ArrowDown" && list.firstElementChild) {
            event.preventDefault();
            list.querySelector("button").focus();
        }
    });
};
