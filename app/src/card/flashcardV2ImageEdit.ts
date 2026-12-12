import {Constants} from "../constants";
import {Dialog} from "../dialog";
import {showMessage} from "../dialog/message";
import {getAssetUploadResult, getCompleteAssetUploadPathsByInput} from "../protyle/upload/uploadResult";
import type {FlashcardV2AdvancedSourceResult, FlashcardV2AdvancedSourceUpdateRequestInput, FlashcardV2EntityRevision, UploadAssetRequestInput} from "../types/api";
import {ContractFormData} from "../util/contractFormData";
import {fetchSyncPost} from "../util/fetch";
import {isBrowserRenderableImagePath} from "../util/imageURL";
import {isEncryptedBox} from "../util/pathName";
import {genUUID} from "../util/genID";

export const loadFlashcardImageGroupCards = async (sourceID: string) => {
    const groups = new Map<string, {id: string, suspended: boolean}>();
    for (let offset = 0; ; offset += 500) {
        const result = await fetchSyncPost("/api/flashcard/queryCards", {
            query: {version: 1, root: {operator: "predicate", field: "sourceID", comparator: "equal", value: sourceID}},
            options: {now: Date.now(), limit: 500, offset, includeSuspended: true, includeBuried: true, includePaused: true, returnCards: true},
        });
        if (result.code !== 0 || !result.data?.cards) { throw new Error("Image flashcard groups are unavailable"); }
        for (const item of result.data.cards) {
            if (item?.card.variantKey.startsWith("group:") && item.card.generationStatus === "active") {
                groups.set(item.card.variantKey.slice("group:".length), {id: item.card.id, suspended: item.reviewState.suspended});
            }
        }
        if (result.data.cards.length < 500) { return groups; }
    }
};

export const saveFlashcardImageGroupSuspensions = async (sourceID: string, changes: ReadonlyMap<string, boolean>) => {
    if (changes.size === 0) { return true; }
    const groups = await loadFlashcardImageGroupCards(sourceID);
    const pause: string[] = [];
    const resume: string[] = [];
    for (const [id, suspended] of changes) {
        const group = groups.get(id);
        if (!group) { return false; }
        if (group.suspended !== suspended) { (suspended ? pause : resume).push(group.id); }
    }
    for (const [action, cardIDs] of [["suspend", pause], ["resume", resume]] as const) {
        if (cardIDs.length === 0) { continue; }
        const response = await fetchSyncPost("/api/flashcard/manageCards", {
            action, cardIDs, operationID: genUUID(), changedAt: Date.now(),
        });
        if (response.code !== 0) { return false; }
    }
    return true;
};

export const flashcardImageBlockWritable = async (blockID: string) => {
    if (window.siyuan.config.readonly || window.siyuan.config.editor.readOnly || window.siyuan.isPublish) { return false; }
    const block = await fetchSyncPost("/api/block/getBlockInfo", {id: blockID});
    if (block.code !== 0 || !block.data?.rootID || isEncryptedBox(block.data.box)) { return false; }
    const attrs = await fetchSyncPost("/api/attr/getBlockAttrs", {id: block.data.rootID});
    return attrs.code === 0 && attrs.data?.[Constants.CUSTOM_SY_READONLY] !== "true";
};

export const openFlashcardImageReplacement = (blockID: string, onImage: (asset: string, available: () => boolean) => Promise<boolean>) => {
    const lang = window.siyuan.languages;
    const controller = new AbortController();
    let pending = false;
    const dialog = new Dialog({
        titleIcon: "iconImage",
        title: lang.flashcardReplaceImage,
        width: "min(92vw, 420px)",
        content: `<div class="b3-dialog__content">
    <button type="button" class="b3-button b3-button--outline" data-upload-image>${lang.upload}</button>
    <input type="file" class="fn__none" accept="image/*">
    <div class="b3-label__text" role="status">${lang.flashcardImageUploadHint}</div>
</div>
<div class="b3-dialog__action"><button type="button" class="b3-button b3-button--cancel">${lang.cancel}</button></div>`,
        destroyCallback: () => controller.abort(),
    });
    const input = dialog.element.querySelector<HTMLInputElement>("input[type=file]");
    const pick = dialog.element.querySelector<HTMLButtonElement>("[data-upload-image]");
    const status = dialog.element.querySelector("[role=status]");
    input.accept = Constants.SIYUAN_ASSETS_IMAGE.join(",");
    const available = () => !controller.signal.aborted && dialog.element.dataset.dialogClosing !== "true";
    const upload = async (files: FileList) => {
        if (pending || !files?.length) { return; }
        const image = files[0];
        const extension = image.name.match(/\.[^.]+$/)?.[0].toLowerCase();
        const pastedExtension = {"image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp"}[image.type];
        const file = !extension && pastedExtension ? new File([image], "image" + pastedExtension, {type: image.type}) : image;
        if (files.length !== 1 || !Constants.SIYUAN_ASSETS_IMAGE.includes(extension || pastedExtension)) {
            showMessage(lang.flashcardImageUploadHint);
            return;
        }
        pending = pick.disabled = true;
        status.textContent = lang.uploading;
        try {
            if (!await flashcardImageBlockWritable(blockID) || !available()) { return; }
            const form = new ContractFormData<UploadAssetRequestInput>({id: blockID, "file[]": [file]});
            const result = await fetchSyncPost("/api/asset/upload", form, undefined, true, controller.signal);
            if (!available()) { return; }
            const asset = result.code === 0 && getCompleteAssetUploadPathsByInput(1,
                getAssetUploadResult(JSON.stringify(result), {kind: "files", files: [file]}))?.[0];
            if (asset && asset.startsWith("assets/") && !/[?&]box=/.test(asset) && isBrowserRenderableImagePath(asset) &&
                await onImage(asset, available)) {
                if (available()) { dialog.destroy(); }
                return;
            }
            if (available()) { showMessage(lang.uploadError); }
        } catch (error) {
            if (available()) { console.error(error); showMessage(lang.uploadError); }
        } finally {
            pending = pick.disabled = false;
            input.value = "";
            status.textContent = lang.flashcardImageUploadHint;
        }
    };
    pick.addEventListener("click", () => input.click());
    input.addEventListener("change", () => { void upload(input.files); });
    dialog.element.addEventListener("paste", event => {
        if (!event.clipboardData?.files.length) { return; }
        event.preventDefault();
        event.stopPropagation();
        void upload(event.clipboardData.files);
    });
    dialog.element.querySelector(".b3-button--cancel").addEventListener("click", () => dialog.destroy());
};

export const replaceFlashcardImageDOM = (dom: string, blockID: string, from: string, to: string) => {
    const template = document.createElement("template");
    template.innerHTML = dom;
    const block = template.content.firstElementChild;
    if (block?.getAttribute("data-node-id") !== blockID) { return; }
    const asset = (image: HTMLImageElement) => image.getAttribute("data-src") || image.getAttribute("src");
    const images = Array.from(block.querySelectorAll("img")).filter(image =>
        image.closest("[data-node-id]") === block && !image.closest('[data-type="NodeBlockQueryEmbed"]'));
    const matches = images.filter(image => asset(image) === from);
    if (matches.length !== 1 || images.some(image => asset(image) === to)) { return; }
    const image = matches[0];
    image.setAttribute("src", to);
    image.setAttribute("data-src", to);
    image.removeAttribute("srcset");
    image.removeAttribute("data-srcset");
    return block.outerHTML;
};

export const saveFlashcardImageSource = async (request: FlashcardV2AdvancedSourceUpdateRequestInput,
    replacement?: {blockID: string, from: string, to: string, checkSource: () => Promise<boolean>}): Promise<FlashcardV2AdvancedSourceResult | undefined> => {
    const current = () => fetchSyncPost("/api/flashcard/getEntity", {entityType: "cardSource", entityID: request.sourceID}, undefined, false);
    const update = () => fetchSyncPost("/api/flashcard/updateAdvancedSource", request);
    if (!replacement) {
        const result = await update();
        if (result.code === 0) { return result.data; }
        return;
    }
    const {blockID, from, to, checkSource} = replacement;
    const readBlock = () => fetchSyncPost("/api/block/getBlockDOM", {id: blockID}, undefined, false);
    const writeBlock = (data: string) => fetchSyncPost("/api/block/updateBlock", {id: blockID, dataType: "dom", data});
    const revisionBefore = await current();
    const revision = revisionBefore.code === 0 && revisionBefore.data?.found && revisionBefore.data.revision;
    if (!revision || !await flashcardImageBlockWritable(blockID)) { return; }
    const assetOf = ({payload}: FlashcardV2EntityRevision) => payload && typeof payload === "object" && "generationConfig" in payload &&
        payload.generationConfig && typeof payload.generationConfig === "object" && "assetID" in payload.generationConfig &&
        payload.generationConfig.assetID;
    const applied = (value: FlashcardV2EntityRevision) => value.updatedAt === request.updatedAt &&
        value.parentRevisionIDs?.includes(request.expectedRevisionID) && assetOf(value) === to;
    if (applied(revision)) {
        const retried = await update();
        if (retried.code === 0) { return retried.data; }
        return;
    }
    if (revision.revisionID !== request.expectedRevisionID || assetOf(revision) !== from || !await checkSource()) { return; }
    const original = await readBlock();
    if (original.code !== 0 || !original.data?.dom) { return; }
    const updated = replaceFlashcardImageDOM(original.data.dom, blockID, from, to);
    if (!updated && !replaceFlashcardImageDOM(original.data.dom, blockID, to, from)) { return; }
    try {
        if (updated) {
            const changed = await writeBlock(updated);
            if (changed.code !== 0) { return; }
        }
        const saved = await update();
        if (saved.code === 0) { return saved.data; }
    } catch (error) {
        console.error(error);
    }
    // 写入响应丢失时，先核对卡源修订，确认卡源仍引用旧图后再恢复正文。
    const after = await current();
    if (after.code !== 0 || !after.data?.revision) { return; }
    if (applied(after.data.revision)) {
        const retried = await update();
        if (retried.code === 0) { return retried.data; }
    } else if (assetOf(after.data.revision) === from) {
        const live = await readBlock();
        const rollback = live.code === 0 && live.data?.dom && replaceFlashcardImageDOM(live.data.dom, blockID, to, from);
        if (rollback) { await writeBlock(rollback); }
    }
};
