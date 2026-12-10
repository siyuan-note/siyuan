import {Constants} from "../constants";
import {showMessage} from "../dialog/message";
import type {App} from "../index";
import {
    flushMobileSecondaryEditor,
    flushSecondaryEditorSave,
    registerMobileSecondaryEditor,
} from "../mobile/util/secondaryEditors";
import {Protyle} from "../protyle";
import {hasAVEditorSession} from "../protyle/render/av/editorSession";
import {registerEditorSave} from "../protyle/util/editorSave";
import type {IFlashcardV2RenderModel, IFlashcardV2SourceReference} from "./flashcardV2Render";
import {bindFlashcardV2EditorSaveKey} from "./flashcardV2Form";

export const flashcardV2InlineSource = (model: IFlashcardV2RenderModel, frontReferences: IFlashcardV2SourceReference[],
                                       front: HTMLElement, sourceID: string) => {
    if (!sourceID || model.source.pluginNamespace || frontReferences.length !== 1 ||
        frontReferences[0].entityID !== sourceID || model.references.some(reference =>
            reference.entityType !== "block" || reference.entityID !== sourceID)) {
        return;
    }
    const source = Array.from(front.querySelectorAll<HTMLElement>("[data-node-id]"))
        .find(block => block.dataset.nodeId === sourceID);
    const isBlockCard = model.source.sourceType === "block" && model.schema?.builtinType === "block-flashcard";
    const isParagraphCloze = (model.source.sourceType === "cloze" || model.source.sourceType === "ordered") &&
        (frontReferences[0].role === "content" || frontReferences[0].role.startsWith("occlusion:")) &&
        source?.dataset.type === "NodeParagraph";
    if (isBlockCard) {
        const reference = [...front.querySelectorAll<HTMLElement>("[data-flashcard-reference]")].find(element =>
            element.dataset.flashcardReference === sourceID && element.querySelector(":scope > [data-document-title]"));
        return reference || source;
    }
    return isParagraphCloze ? source : undefined;
};

export const revealedFlashcardSources = (model: IFlashcardV2RenderModel, face: HTMLElement) => {
    const sources = new Map<HTMLElement, string>();
    if (model.source.pluginNamespace || model.source.sourceType.startsWith("plugin:") || model.source.sourceType === "anki") {
        return sources;
    }
    const ids = new Set(model.references.filter(ref => ref.entityType === "block").map(ref => ref.entityID));
    face.querySelectorAll<HTMLElement>("[data-flashcard-front] [data-flashcard-reference], [data-flashcard-answer] [data-flashcard-reference]").forEach(element => {
        const id = element.dataset.flashcardReference;
        if (ids.has(id) && !element.parentElement.closest("[data-flashcard-reference]") &&
            element.querySelector("[data-node-id], [data-document-title]")) {
            sources.set(element, id);
        }
    });
    return sources;
};

export const isFlashcardV2InlineEditClick = (event: MouseEvent, source: HTMLElement) => {
    const target = event.target;
    return !event.defaultPrevented && event.button === 0 && !event.shiftKey && !event.altKey &&
        !event.ctrlKey && !event.metaKey && target instanceof Element && source.contains(target) &&
        !target.closest("a, button, input, select, textarea, [role=button], [role=link], [contenteditable=true], " +
            "[data-type~=a], [data-type~=block-ref], [data-type~=file-annotation-ref], [data-popover-readonly], " +
            ".img, img, audio, video, iframe, .protyle-action, .protyle-wysiwyg__embed, .av") &&
        (event.type === "dblclick" || (window.getSelection()?.isCollapsed ?? true));
};

interface IFlashcardV2InlineEditor {
    close: (resume: boolean) => Promise<boolean>;
    destroy: () => void;
}

const inlineEditors = new WeakMap<HTMLElement, IFlashcardV2InlineEditor>();

export const getFlashcardV2InlineEditor = (container: HTMLElement) =>
    inlineEditors.get(container.querySelector<HTMLElement>(".card__v2-session"));

export const openFlashcardV2InlineEditor = (options: {
    app: App,
    surface: HTMLElement,
    blockID: string,
    documentTitle?: boolean,
    mobile: boolean,
    registerEditor?: (editor: Protyle) => (() => void) | undefined,
    resume: () => void,
}) => {
    const {surface} = options;
    const host = surface.querySelector<HTMLElement>("[data-flashcard-inline-editor]");
    const mount = document.createElement("div");
    host.appendChild(mount);
    const actions = surface.querySelector<HTMLElement>("[data-flashcard-inline-actions]");
    const resumeButton = actions.querySelector<HTMLButtonElement>('[data-type="resume-review"]');
    const cover = surface.querySelector<HTMLElement>("[data-flashcard-face]");
    const header = surface.querySelector<HTMLElement>(".card__v2-session-header");
    const meta = surface.querySelector<HTMLElement>(".card__v2-session-meta");
    const info = surface.querySelector<HTMLElement>("[data-flashcard-info]");
    const front = cover.querySelector<HTMLElement>("[data-flashcard-front]");
    host.style.setProperty("--card-inline-padding-top", getComputedStyle(front).paddingTop);
    const setEditing = (editing: boolean) => {
        surface.classList.toggle("card__v2-session--editing", editing);
        cover.inert = editing;
        cover.classList.toggle("fn__none", false);
        host.setAttribute("aria-busy", String(editing));
        host.classList.toggle("fn__none", !editing);
        actions.classList.toggle("fn__none", !editing);
        header.inert = editing;
        if (meta) { meta.inert = editing; }
        if (info) { info.inert = editing; }
    };
    setEditing(true);
    resumeButton.focus({preventScroll: true});
    const editor = new Protyle(options.app, mount, {
        blockId: options.blockID,
        after: () => {
            if (mount.parentElement !== host) { return; }
            cover.classList.toggle("fn__none", true);
            host.setAttribute("aria-busy", "false");
        },
        action: [Constants.CB_GET_ALL, Constants.CB_GET_FOCUS],
        render: {gutter: true, breadcrumb: false, title: !!options.documentTitle, background: false, scroll: false},
        typewriterMode: false,
        click: {preventInsetEmptyBlock: true},
    });
    const unregister = options.registerEditor?.(editor);
    const save = options.mobile ? undefined : registerEditorSave(editor.protyle);
    const isCurrent = () => inlineEditors.get(surface) === inlineEditor;
    const releaseSaveKey = bindFlashcardV2EditorSaveKey(surface, () => { void inlineEditor.close(true); });
    let closing: Promise<boolean> | undefined;
    const inlineEditor: IFlashcardV2InlineEditor = {
        close(resume) {
            if (!isCurrent() || hasAVEditorSession(mount)) {
                return Promise.resolve(!isCurrent());
            }
            if (closing) {
                return closing;
            }
            if (editor.isUploading()) {
                showMessage(window.siyuan.languages.uploading);
                return Promise.resolve(false);
            }
            mount.inert = true;
            resumeButton.disabled = true;
            const flush = options.mobile ? flushMobileSecondaryEditor(editor) : flushSecondaryEditorSave(editor, save, isCurrent);
            closing = flush.then(() => {
                if (isCurrent()) {
                    inlineEditor.destroy();
                    if (resume) {
                        options.resume();
                    }
                }
                return true;
            }, error => {
                if (isCurrent()) {
                    console.error("Flashcard source save failed", error);
                    showMessage(window.siyuan.languages.settingsPendingSaveError);
                }
                return false;
            }).finally(() => {
                if (isCurrent()) {
                    mount.inert = false;
                    resumeButton.disabled = false;
                    resumeButton.focus({preventScroll: true});
                    closing = undefined;
                }
            });
            return closing;
        },
        destroy() {
            inlineEditors.delete(surface);
            releaseSaveKey();
            save?.dispose();
            unregister?.();
            resumeButton.onclick = null;
            resumeButton.disabled = false;
            editor.destroy();
            mount.remove();
            setEditing(false);
        },
    };
    inlineEditors.set(surface, inlineEditor);
    resumeButton.onclick = () => { void inlineEditor.close(true); };
    if (options.mobile) {
        registerMobileSecondaryEditor(editor, () => {
            inlineEditor.destroy();
            options.resume();
        });
    }
};
