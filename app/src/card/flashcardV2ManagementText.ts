import {Constants} from "../constants";
import {getImageTitle} from "../protyle/render/imageTitle";
import {getCompressURL} from "../util/imageURL";
import {getAssetName, getAssetPathWithoutQuery} from "../util/pathName";
import {fetchSyncPost} from "../util/fetch";
import {readOrderedSummaryBlock} from "./flashcardV2OrderedSummary";
import {
    applyFlashcardV2AnkiCloze, flashcardV2ReferenceHTML, readFlashcardV2RenderModel,
    renderFlashcardV2AnkiTemplate, selectFlashcardV2References
} from "./flashcardV2Render";

const textContent = (html: string) => {
    const text = readOrderedSummaryBlock(html).text.replaceAll(Constants.ZWSP, "").replace(/ +/g, " ").trim();
    const characters = Array.from(text);
    return characters.length > 160 ? characters.slice(0, 160).join("") + "..." : text;
};

const imageSummary = (asset: string, dom: string): {label: string, thumbnail?: string} => {
    const template = document.createElement("template");
    template.innerHTML = dom;
    const assetPath = (url: string) => getAssetPathWithoutQuery(url).replace(/^\//, "");
    const notebook = (url: string) => new URLSearchParams(url.split("#", 1)[0].split("?", 2)[1]).get("box");
    const path = assetPath(asset);
    const box = notebook(asset);
    const local = path.startsWith("assets/");
    const filename = local ? getAssetName(path) : "";
    for (const image of template.content.querySelectorAll("img")) {
        const urls = [image.dataset.src, image.getAttribute("src")].filter(url => url && assetPath(url) === path);
        const source = urls.find(url => box ? notebook(url) === box : notebook(url)) || (!box && urls[0]);
        if (source) {
            const label = [image.alt, getImageTitle(image)].map(value => value.replaceAll(Constants.ZWSP, "").trim()).find(Boolean);
            return {label: label || filename, thumbnail: local ? getCompressURL(source.replace(/^\//, "")) : undefined};
        }
    }
    return {label: filename};
};

export const loadFlashcardManagementText = async (cards: Array<{card: {id: string}, sourceBlockID?: string, sourceTitle?: string}>,
    signal: AbortSignal, update: (cardID: string, text: {parent?: string, front?: string, back?: string, thumbnail?: string}) => void, includeParent = false) => {
    const request = (path: string, data: object) => fetchSyncPost(path, data, undefined, false, signal);
    const breadcrumbs = new Map<string, ReturnType<typeof request>>();
    let next = 0;
    const worker = async () => {
        while (next < cards.length && !signal.aborted) {
            const card = cards[next++];
            try {
                if (includeParent && card.sourceBlockID && !breadcrumbs.has(card.sourceBlockID)) {
                    breadcrumbs.set(card.sourceBlockID, request("/api/block/getBlockBreadcrumb", {id: card.sourceBlockID}));
                }
                const [response, breadcrumb] = await Promise.all([
                    request("/api/flashcard/getRenderModel", {cardID: card.card.id}), breadcrumbs.get(card.sourceBlockID),
                ]);
                if (signal.aborted || response.code !== 0) { continue; }
                const parentName = breadcrumb?.code === 0 && Array.isArray(breadcrumb.data) ?
                    breadcrumb.data.at(-2)?.name : undefined;
                const parent = typeof parentName === "string" ? textContent(parentName) : undefined;
                const model = readFlashcardV2RenderModel(response.data, window.siyuan?.storage?.[Constants.LOCAL_FLASHCARD]?.hiddenAnkiFields);
                const references = model.references;
                let front = selectFlashcardV2References(references, model.template.frontSpec);
                if (front.length === 0) { front = references; }
                const frontIDs = new Set(front.map(ref => ref.entityID));
                let back = selectFlashcardV2References(references, model.template.backSpec);
                if (back.length === 0) { back = references; }
                back = back.filter(ref => !frontIDs.has(ref.entityID));
                // Anki 模板可以按任意顺序组合多个字段，须先渲染再截取摘要。
                const anki = model.source.sourceType === "anki";
                if (!anki) {
                    front = front.slice(0, 2);
                    back = back.slice(0, 2);
                }
                const ids = [...new Set([...front, ...back].filter(ref => ref.entityType === "block").map(ref => ref.entityID))];
                const config = model.source.generationConfig;
                const asset = model.source.sourceType === "image-occlusion" && config && "assetID" in config &&
                    typeof config.assetID === "string" ? config.assetID : undefined;
                if (asset && card.sourceBlockID && !ids.includes(card.sourceBlockID)) { ids.push(card.sourceBlockID); }
                const blocks = ids.length ? await request("/api/block/getBlockDOMs", {ids}) : undefined;
                if (signal.aborted) { return; }
                const doms = blocks?.code === 0 ? blocks.data ?? {} : {};
                const title = card.sourceTitle?.replaceAll(Constants.ZWSP, "").trim();
                const body = doms[card.sourceBlockID];
                if (title && typeof body === "string" && model.source.sourceType === "block" &&
                    model.schema?.builtinType === "block-flashcard" &&
                    references.length === 1 && references[0].entityType === "block" && references[0].entityID === card.sourceBlockID) {
                    const template = document.createElement("template");
                    template.innerHTML = body;
                    // 文档块返回的是正文子块，源 ID 对应的根节点不在 DOM 中。
                    if (!template.content.querySelector(`[data-node-id="${CSS.escape(card.sourceBlockID)}"]`)) {
                        update(card.card.id, {parent, front: title, back: textContent(body)});
                        continue;
                    }
                }
                const summarize = (side: "front" | "back", parts: typeof front) => {
                    const html = anki ? renderFlashcardV2AnkiTemplate(model, side, doms) : undefined;
                    if (html === undefined) {
                        return textContent(parts.map(ref => flashcardV2ReferenceHTML(ref, doms)).join(" "));
                    }
                    const ord = model.card.variantData?.ord;
                    if (typeof ord === "number" && /{{c\d+::/i.test(html)) {
                        const template = document.createElement("template");
                        template.innerHTML = html;
                        applyFlashcardV2AnkiCloze(template.content, ord + 1, side === "back");
                        return textContent(template.innerHTML);
                    }
                    return textContent(html);
                };
                const image = asset ? imageSummary(asset, doms[card.sourceBlockID] || "") : undefined;
                update(card.card.id, {parent, front: image?.label || summarize("front", front),
                    back: summarize("back", back), thumbnail: image?.thumbnail});
            } catch (error) {
                if (!signal.aborted) { console.error("Flashcard row preview failed", error); }
            }
        }
    };
    await Promise.all(Array.from({length: Math.min(cards.length, 4)}, worker));
};
