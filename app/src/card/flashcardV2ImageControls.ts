import {Dialog} from "../dialog";
import {searchRef} from "../protyle/hint/searchRef";
import {fetchSyncPost} from "../util/fetch";
import {isEncryptedBox} from "../util/pathName";

type TExplanationCandidate = {id: string, content: string, hPath: string};

const searchExplanationBlocks = async (query: string, rootID?: string): Promise<TExplanationCandidate[]> => {
    const result = await searchRef({k: query, rootID});
    return (result?.blocks || []).filter(block => block.box && !isEncryptedBox(block.box))
        .map(block => ({id: block.id, content: block.content || block.refText, hPath: block.hPath}));
};

const explanationText = (content: string, highlight = false) => window.DOMPurify.sanitize(content || "", {
    ALLOWED_TAGS: highlight ? ["mark"] : [], ALLOWED_ATTR: [],
});

export const readFlashcardImageExplanationSummary = async (id: string) => {
    const block = (await searchExplanationBlocks(id).catch((): TExplanationCandidate[] => [])).find(block => block.id === id);
    if (block) {
        const template = document.createElement("template");
        template.innerHTML = explanationText(block.content);
        return template.content.textContent.trim() || block.hPath;
    }
};

export const openFlashcardImageExplanationSearch = (sourceBlockID: string | undefined, onSelect: (id: string, summary: string) => void) => {
    const lang = window.siyuan.languages;
    const source = sourceBlockID ? fetchSyncPost("/api/block/getBlockInfo", {id: sourceBlockID}).then(({code, data}) =>
        code === 0 && data && "rootID" in data ? data : undefined).catch((): undefined => undefined) : Promise.resolve(undefined);
    const initial = source.then(async (info): Promise<TExplanationCandidate[]> => {
        if (!info || isEncryptedBox(info.box)) { return []; }
        const [doc, path] = await Promise.all([
            fetchSyncPost("/api/filetree/getDoc", {id: info.rootID, mode: 0, size: 128, notebook: info.box}),
            fetchSyncPost("/api/filetree/getFullHPathByID", {id: info.rootID}).catch((): undefined => undefined),
        ]);
        if (doc.code !== 0 || !doc.data?.content) { return []; }
        const template = document.createElement("template");
        template.innerHTML = doc.data.content;
        const hPath = path?.code === 0 && path.data ? path.data : `/${info.rootTitle}`;
        const blocks = [{id: info.rootID, content: "", hPath}];
        for (const node of template.content.querySelectorAll<HTMLElement>("[data-node-id][data-type^=Node]")) {
            if (node.parentElement?.closest('[data-type="NodeBlockQueryEmbed"]')) { continue; }
            const content = (node.querySelector<HTMLElement>("[contenteditable=true]") || node).textContent.trim().slice(0, 160);
            if (content) {
                const text = document.createElement("span");
                text.textContent = content;
                blocks.push({id: node.dataset.nodeId, content: text.innerHTML, hPath});
            }
        }
        return blocks;
    }).catch((): TExplanationCandidate[] => []);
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
    const render = (blocks: TExplanationCandidate[]) => {
        for (const block of blocks) {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "b3-list-item b3-list-item--two";
            const title = document.createElement("span");
            title.className = "b3-list-item__text";
            title.innerHTML = explanationText(block.content, true);
            if (!title.textContent.trim()) { title.textContent = block.hPath || block.id; }
            const path = document.createElement("span");
            path.className = "b3-list-item__meta";
            path.textContent = block.hPath;
            button.append(title, path);
            button.addEventListener("click", () => {
                if (dialog.element.dataset.dialogClosing === "true") { return; }
                dialog.destroy();
                onSelect(block.id, title.textContent.trim());
            });
            list.append(button);
        }
        status.textContent = list.firstElementChild ? "" : lang.emptyContent;
    };
    const update = () => {
        if (dialog.element.dataset.dialogClosing === "true") { return; }
        const query = input.value.trim();
        const current = ++revision;
        clearTimeout(inputTimer);
        list.replaceChildren();
        status.textContent = lang.loading;
        const load = async () => {
            const blocks = await (query ? source.then(info => searchExplanationBlocks(query, info?.rootID))
                .catch((): TExplanationCandidate[] => []) : initial);
            if (revision === current && dialog.element.isConnected && dialog.element.dataset.dialogClosing !== "true") { render(blocks); }
        };
        if (query) { inputTimer = window.setTimeout(() => { void load(); }, 160); }
        else { void load(); }
    };
    input.addEventListener("input", update);
    dialog.element.addEventListener("keydown", event => {
        if (event.isComposing || event.keyCode === 229) { return; }
        const target = event.target as HTMLElement;
        if (target !== input && !list.contains(target)) { return; }
        if (event.key === "Enter" && target === input && list.firstElementChild) {
            event.preventDefault();
            list.querySelector("button").click();
        } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            const next = target === input ? event.key === "ArrowDown" ? list.firstElementChild : list.lastElementChild :
                event.key === "ArrowDown" ? target.nextElementSibling : target.previousElementSibling;
            ((next as HTMLElement) || input).focus();
        }
    });
    input.focus();
    update();
};
