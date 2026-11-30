import {Dialog} from "../dialog";
import {escapeHtml} from "../util/escape";
import {fetchSyncPost} from "../util/fetch";
import {isEncryptedBox} from "../util/pathName";

type TExplanationCandidate = {id: string, content: string, hPath: string};

const searchExplanationBlocks = async (query: string): Promise<TExplanationCandidate[]> => {
    const result = await fetchSyncPost("/api/search/fullTextSearchBlock", {query, method: 0, groupBy: 0, pageSize: 32});
    if (result.code !== 0) { return []; }
    return (result.data?.blocks || []).flatMap(block => block?.box && !isEncryptedBox(block.box) ?
        [{id: block.id, content: block.content || block.refText, hPath: block.hPath}] : []);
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

export const openFlashcardImageExplanationSearch = (sourceBlockID: string | undefined, onSelect: (id: string, summary: string) => void) => {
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
        const blocks = [{id: info.rootID, content: "", hPath}];
        for (const node of template.content.querySelectorAll<HTMLElement>("[data-node-id][data-type^=Node]")) {
            if (node.parentElement?.closest('[data-type="NodeBlockQueryEmbed"]')) { continue; }
            const content = summarizeBlock(node);
            if (content) {
                const text = document.createElement("span");
                text.textContent = content;
                blocks.push({id: node.dataset.nodeId, content: text.innerHTML, hPath});
            }
        }
        return blocks;
    };
    const initial = loadInitial().catch((): TExplanationCandidate[] => []);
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
            title.innerHTML = explanationText(block.content);
            const path = document.createElement("span");
            path.className = "b3-list-item__meta";
            path.innerHTML = explanationText(block.hPath);
            if (!title.textContent.trim()) { title.textContent = path.textContent || block.id; }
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
            const blocks = await (query ? searchExplanationBlocks(query)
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
