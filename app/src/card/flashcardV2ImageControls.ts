import {Dialog} from "../dialog";
import {destroyDialogBlockPanels} from "../block/panelOwnership";
import {getIconByType} from "../editor/getIcon";
import {escapeAttr, escapeHtml} from "../util/escape";
import {fetchSyncPost} from "../util/fetch";
import {genUUID} from "../util/genID";
import {isEncryptedBox} from "../util/pathName";
import {upDownHint} from "../util/upDownHint";

type TExplanationCandidate = {id: string, content: string, hPath: string, icon: string};

const searchExplanationBlocks = async (query: string): Promise<TExplanationCandidate[]> => {
    const result = await fetchSyncPost("/api/search/fullTextSearchBlock", {query, method: 0, groupBy: 0, pageSize: 32});
    if (result.code !== 0) { return []; }
    return (result.data?.blocks || []).flatMap(block => block?.box && !isEncryptedBox(block.box) ?
        [{id: block.id, content: block.content || block.refText, hPath: block.hPath,
            icon: getIconByType(block.type, block.subType) || "iconFile"}] : []);
};

const explanationText = (content: string) => window.DOMPurify.sanitize(content || "", {
    ALLOWED_TAGS: ["mark"], ALLOWED_ATTR: [],
});

const readExplanationBlockInfo = async (id: string) => {
    const {code, data} = await fetchSyncPost("/api/block/getBlockInfo", {id});
    if (code === 0 && data && "rootID" in data && data.box && !isEncryptedBox(data.box)) { return data; }
};

const summarizeBlock = (node: ParentNode) =>
    (node.querySelector<HTMLElement>("[contenteditable=true]") || node).textContent.trim().slice(0, 160);

export const readFlashcardImageExplanationSummary = async (id: string): Promise<string | undefined> => {
    try {
        const info = await readExplanationBlockInfo(id);
        if (!info) { return; }
        if (id === info.rootID) { return info.rootTitle; }
        const block = await fetchSyncPost("/api/block/getBlockDOM", {id, notebook: info.box});
        if (block.code !== 0 || !block.data?.dom) { return; }
        const template = document.createElement("template");
        template.innerHTML = block.data.dom;
        return summarizeBlock(template.content) || info.rootTitle;
    } catch {
        return undefined;
    }
};

export const openFlashcardBlockSearch = (sourceBlockID: string | undefined, onSelect: (id: string, summary: string) => void,
    options?: {title: string, exclude: string[]}) => {
    const lang = window.siyuan.languages;
    const loadInitial = async (): Promise<TExplanationCandidate[]> => {
        const info = sourceBlockID ? await readExplanationBlockInfo(sourceBlockID) : undefined;
        if (!info) { return []; }
        const [doc, path] = await Promise.all([
            fetchSyncPost("/api/filetree/getDoc", {id: info.rootID, mode: 0, size: 128, notebook: info.box}),
            fetchSyncPost("/api/filetree/getFullHPathByID", {id: info.rootID}).catch((): undefined => undefined),
        ]);
        if (doc.code !== 0 || !doc.data?.content) { return []; }
        const template = document.createElement("template");
        template.innerHTML = doc.data.content;
        const hPath = escapeHtml(path?.code === 0 && path.data ? path.data : `/${info.rootTitle}`);
        const blocks = [{id: info.rootID, content: "", hPath, icon: "iconFile"}];
        for (const node of template.content.querySelectorAll<HTMLElement>("[data-node-id][data-type^=Node]")) {
            if (node.parentElement?.closest('[data-type="NodeBlockQueryEmbed"]')) { continue; }
            const content = summarizeBlock(node);
            if (content) {
                const text = document.createElement("span");
                text.textContent = content;
                blocks.push({id: node.dataset.nodeId, content: text.innerHTML, hPath,
                    icon: getIconByType(node.dataset.type, node.dataset.subtype) || "iconFile"});
            }
        }
        return blocks;
    };
    const initial = loadInitial().catch((): TExplanationCandidate[] => []);
    const listID = "image-explanation-" + genUUID();
    let inputTimer: number;
    let revision = 0;
    const dialog = new Dialog({
        titleIcon: "iconInfo",
        title: options?.title || lang.flashcardImageSearchExplanation,
        width: "min(88vw, 680px)",
        containerClassName: "card__v2-image-search-dialog",
        content: `<div class="b3-dialog__content card__v2-image-search">
    <input type="search" class="b3-text-field fn__block" placeholder="${escapeAttr(lang.search)}" aria-label="${escapeAttr(lang.search)}"
        role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${listID}">
    <div class="b3-label__text" role="status"></div>
    <div class="b3-list b3-list--background" id="${listID}" role="listbox" aria-label="${escapeAttr(lang.search)}" hidden></div>
</div>`,
        destroyCallback: () => {
            clearTimeout(inputTimer);
            revision++;
        },
    });
    const input = dialog.element.querySelector<HTMLInputElement>("input");
    const status = dialog.element.querySelector<HTMLElement>("[role=status]");
    const list = dialog.element.querySelector<HTMLElement>("[role=listbox]");
    let active: HTMLElement;
    const setActive = (next?: HTMLElement) => {
        active?.setAttribute("aria-selected", "false");
        active = next;
        if (active) {
            active.setAttribute("aria-selected", "true");
            input.setAttribute("aria-activedescendant", active.id);
        } else {
            input.removeAttribute("aria-activedescendant");
        }
    };
    const render = (blocks: TExplanationCandidate[]) => {
        for (const [index, block] of blocks.entries()) {
            if (options?.exclude.includes(block.id)) { continue; }
            const button = document.createElement("button");
            button.type = "button";
            button.className = "b3-list-item b3-list-item--two";
            button.id = `${listID}-${index}`;
            button.tabIndex = -1;
            button.setAttribute("role", "option");
            button.setAttribute("aria-selected", "false");
            button.innerHTML = `<span class="b3-list-item__first">
    <svg class="b3-list-item__graphic popover__block" aria-hidden="true" data-popover-readonly="true"><use xlink:href="#${escapeAttr(block.icon)}"></use></svg>
    <span class="b3-list-item__text"></span>
</span><span class="b3-list-item__meta"></span>`;
            button.querySelector("svg").dataset.id = block.id;
            const title = button.querySelector(".b3-list-item__text");
            title.innerHTML = explanationText(block.content);
            const path = button.querySelector(".b3-list-item__meta");
            path.innerHTML = explanationText(block.hPath);
            if (!title.textContent.trim()) { title.textContent = path.textContent || block.id; }
            button.addEventListener("click", () => {
                if (dialog.element.dataset.dialogClosing === "true") { return; }
                dialog.destroy();
                onSelect(block.id, title.textContent.trim());
            });
            list.append(button);
        }
        const first = list.firstElementChild as HTMLElement;
        list.hidden = !first;
        input.setAttribute("aria-expanded", String(!!first));
        status.hidden = !!first;
        status.textContent = first ? "" : lang.emptyContent;
        first?.classList.add("b3-list-item--focus");
        setActive(first);
    };
    const update = () => {
        if (dialog.element.dataset.dialogClosing === "true") { return; }
        const query = input.value.trim();
        const current = ++revision;
        clearTimeout(inputTimer);
        destroyDialogBlockPanels(dialog.element);
        setActive();
        list.hidden = true;
        input.setAttribute("aria-expanded", "false");
        list.replaceChildren();
        status.hidden = false;
        status.textContent = lang.loading;
        const load = async () => {
            const blocks = await (query ? searchExplanationBlocks(query)
                .catch((): TExplanationCandidate[] => []) : initial);
            if (revision === current && dialog.element.isConnected && dialog.element.dataset.dialogClosing !== "true") { render(blocks); }
        };
        if (query) { inputTimer = window.setTimeout(() => { void load(); }, 160); }
        else { void load(); }
    };
    input.addEventListener("input", (event: InputEvent) => {
        if (!event.isComposing) { update(); }
    });
    input.addEventListener("compositionend", update);
    input.addEventListener("keydown", event => {
        if (event.isComposing || event.keyCode === 229) { return; }
        if (event.key === "Enter" && active) {
            event.preventDefault();
            event.stopPropagation();
            active.click();
        } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            const next = upDownHint(list, event);
            if (next) { setActive(next); }
        }
    });
    input.focus();
    update();
};
