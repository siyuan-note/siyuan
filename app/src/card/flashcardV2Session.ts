import {withFlashcardLoading} from "./flashcardLoading";
import {bindFlashcardV2ImageViewport, resetFlashcardV2ImageViewport, type IFlashcardV2ImageReview} from "./flashcardV2ImageViewport";
import {setFullscreen} from "../protyle/breadcrumb/action";
import {breadcrumbArrow, breadcrumbItemContents} from "../protyle/breadcrumb/item";
import {bindFlashcardV2ReviewCounter, flashcardV2ReviewCounterHTML} from "./flashcardV2ReviewCounter";
import {bindFlashcardV2EditorSaveKey, flashcardV2SaveShortcut} from "./flashcardV2Form";
import {Dialog, renderDialogTitle} from "../dialog";
import {AdaptiveDialog} from "../dialog/adaptiveDialog";
import {notifyFlashcardV2ReviewChange} from "./flashcardV2ReviewChanges";
import {onFlashcardReviewManagementChange} from "./flashcardV2ManagementWindow";
import {openFlashcardV2CardHistory} from "./flashcardV2CardHistory";
import {
    availableFlashcardV2ReviewResume, clearFlashcardV2ReviewResume, isFlashcardV2ReviewOpen,
    readFlashcardV2ReviewResume, saveFlashcardV2ReviewResume, selectFlashcardV2Resume,
    trackOpenFlashcardV2Review, type IFlashcardV2ReviewResume,
} from "./flashcardV2Resume";
import {confirmDialog} from "../dialog/confirmDialog";
import {showMessage} from "../dialog/message";
import {bindKeyboardTooltips, hideTooltip, showTooltip} from "../dialog/tooltip";
import {Menu} from "../plugin/Menu";
import {toggleMenu} from "../menus/menuToggle";
import {Constants} from "../constants";
import type {App} from "../index";
import {Protyle} from "../protyle";
import {BlockPanel} from "../block/Panel";
import {
    flashcardV2InlineSource,
    getFlashcardV2InlineEditor,
    isFlashcardV2InlineEditClick,
    openFlashcardV2InlineEditor,
    revealedFlashcardSources,
} from "./flashcardV2InlineEditor";
import {flushMobileSecondaryEditor, flushSecondaryEditorSave, registerMobileSecondaryEditor, unregisterMobileSecondaryEditor} from "../mobile/util/secondaryEditors";
import {registerEditorSave} from "../protyle/util/editorSave";
import {openMobileReferencedBlock} from "../mobile/util/openReference";
import {fetchPost, fetchSyncPost} from "../util/fetch";
import type {FlashcardV2StudyQueueResult, QueryFlashcardsData} from "../types/api";
import {isFlashcardV2Object, readFlashcardV2Revision} from "./flashcardV2Contract";
import {isBrowser, isMobile, isWindow} from "../util/functions";
import {genUUID} from "../util/genID";
import {escapeAriaLabel, escapeAttr, escapeHtml} from "../util/escape";
import {
    hasFlashcardAnswer,
    hideFlashcardAnswer,
    prepareFlashcardBlockReference,
    getHiddenFlashcardAnswers,
    shouldShowFlashcardRatingsImmediately,
    showFlashcardAnswer,
} from "./flashcardMode";
import {highlightRender} from "../protyle/render/highlightRender";
import {destroyTabsRender, tabsRender} from "../protyle/render/tabsRender";
import {previewImages} from "../protyle/preview/image";
import {processRender} from "../protyle/util/processCode";
import {removeCompressURL} from "../util/imageURL";
import {
    type IFlashcardV2RenderModel,
    type IFlashcardV2ChoiceController,
    type IFlashcardV2RevealController,
    type IFlashcardV2SourceReference,
    type IFlashcardV2TypedAnswerController,
    applyFlashcardV2AnkiCloze,
    createFlashcardV2TemplateStyle,
    flashcardV2ReferenceHTML,
    makeFlashcardV2ContentReadOnly,
    selectFlashcardV2References,
    prepareFlashcardV2AnkiLayout,
    prepareFlashcardV2Choice,
    prepareFlashcardV2Reveal,
    prepareFlashcardV2TypedAnswers,
    renderFlashcardV2Choice,
    renderFlashcardV2MultiLine,
    renderFlashcardV2AnkiTemplate
} from "./flashcardV2Render";
import {readFlashcardV2RenderModel} from "./flashcardV2Render";
import {
    checkFlashcardV2Answer,
    getFlashcardV2PluginType,
    type IFlashcardV2PluginAnswerController,
    type IFlashcardV2PluginRenderResult,
    snapshotFlashcardV2AnswerResult
} from "./flashcardV2Plugin";
import type {IFlashcardQueryAST} from "./flashcardV2Query";
import {openFlashcardV2ReviewConfig} from "./flashcardV2ReviewConfig";
import {flashcardV2ReinforcementAvailability} from "./flashcardV2ReinforceScope";
import {
    canUseFlashcardV2ReviewActions,
    flashcardV2CurrentCardShortcuts,
    getFlashcardV2ReviewShortcutAction,
    shouldLoadFlashcardV2HeadingChildren,
} from "./flashcardV2State";
import {setFlashcardLocateBlockID} from "./flashcardLocate";
import {bindWorkspaceReviewOutline} from "./workspaceReviewOutline";
import {matchHotKey} from "../protyle/util/hotKey";
import {flashcardV2FlagMenuItems, setFlashcardV2FlagIcon} from "./flashcardV2Flag";
import {flashcardV2ReviewDay} from "./flashcardV2Calendar";
import {moveFlashcardReviewToTab, moveFlashcardReviewToWindow, openFlashcardReviewTab} from "./openFlashcardReviewTab";
import {
    canLearnFlashcardV2Ahead, deferFlashcardV2QueueCard, flashcardV2QueueBreakdown, refreshFlashcardV2Queue,
    selectFlashcardV2LearnAhead, selectFlashcardV2Queue, selectFlashcardV2Reinforcement, snapshotFlashcardV2Queue,
} from "./flashcardV2Queue";
import {openFlashcardV2Due} from "./flashcardV2Due";
import {openFlashcardV2EditLater, type IFlashcardV2EditLater} from "./flashcardV2EditLater";
import {FlashcardV2WeakCards, flashcardV2SubsetOptions, type TFlashcardV2StudyOrder} from "./flashcardV2Study";
import {showFlashcardV2LeechNotice} from "./flashcardV2ReviewNotice";

const showFlashcardV2ImageExplanation = (blockID: string, target: HTMLElement,
    isCurrent: () => boolean, snapshot?: Record<string, string>) => {
    const lang = window.siyuan.languages;
    const render = (dom?: string) => {
        if (!isCurrent() || !target.isConnected) {
            return;
        }
        if (!dom) {
            target.textContent = lang.refExpired;
            return;
        }
        const locate = document.createElement("button");
        locate.type = "button";
        locate.className = "b3-button b3-button--text";
        locate.setAttribute("data-flashcard-explanation-link", "");
        locate.textContent = (target.dataset.imageExplanationNumber ? target.dataset.imageExplanationNumber + ". " : "") +
            lang.jumpTo;
        locate.addEventListener("click", () => {
            const app = window.siyuan.ws.app;
            const action: TProtyleAction[] = [Constants.CB_GET_FOCUS, Constants.CB_GET_SCROLL, Constants.CB_GET_HL];
            if (isMobile()) {
                void import("../mobile/editor").then(({openMobileFileById}) => openMobileFileById(app, blockID, action));
            } else {
                void import("../editor/util").then(({openFileById}) => openFileById({app, id: blockID, action}));
            }
        });
        const body = document.createElement("div");
        body.innerHTML = window.DOMPurify.sanitize(dom, {
            FORBID_TAGS: ["script", "style", "iframe", "frame", "frameset", "object", "embed"],
        });
        target.replaceChildren(locate, body);
        processRender(body);
        highlightRender(body);
        makeFlashcardV2ContentReadOnly(body);
    };
    if (snapshot) {
        render(snapshot[blockID]);
        return;
    }
    target.textContent = lang.loading;
    let loaded = false;
    void fetchPost("/api/block/getBlockDOMs", {ids: [blockID]}, (response) => {
        loaded = true;
        render(response.data[blockID]);
    }, undefined, () => {}).catch(error => console.error("Flashcard explanation failed", error)).finally(() => {
        if (!loaded) { render(); }
    });
};

interface IFlashcardV2SessionQueueCard {
    repeatDue?: number;
    undoBlocked?: boolean;
    sessionCard: {
        cardID: string;
        practiceAttempt?: number;
        skipReason?: string;
        status: "queued" | "shown" | "reviewed" | "skipped";
        optionOrder?: string[];
        dynamicOptions?: Array<{ id: string, entityType: string, entityID: string }>;
    };
    card: {
        id: string;
        sourceID: string;
        flag: number;
        updatedAt?: number;
        generationStatus: "active" | "disabledByTemplate" | "orphaned" | "deleted";
        editLater?: IFlashcardV2EditLater;
    };
    reviewState: {
        state: string;
        stateRevisionID: string;
        due: number;
        lastReview?: number;
        suspended: boolean;
        buriedUntil?: number;
    };
}

const reviewActionTip = (label: string, description: string): Pick<IMenu, "action" | "actionLabel" | "bind"> => ({
    action: "iconInfo",
    actionLabel: description,
    bind: (element) => {
        element.setAttribute("aria-description", description);
        const icon = element.querySelector(".b3-menu__action--hint");
        icon.addEventListener("click", (event) => {
            event.preventDefault();
            event.stopPropagation();
            if (!isMobile()) {
                showTooltip(escapeHtml(description), icon);
                return;
            }
            const tip = new AdaptiveDialog({
                titleIcon: "iconInfo",
                title: escapeHtml(label),
                content: '<div class="b3-dialog__content">' + escapeHtml(description) + "</div>" +
                    '<div class="b3-dialog__action"><button type="button" class="b3-button b3-button--text">' +
                    escapeHtml(window.siyuan.languages.close) + "</button></div>",
            });
            tip.element.querySelector(".b3-dialog__action button").addEventListener("click", () => tip.destroy());
        });
    },
});

const openPendingEditList = (mount?: IFlashcardSessionMount) => {
    void import("./flashcardV2").then(({openFlashcardV2PendingEdits}) => openFlashcardV2PendingEdits(mount));
};

const updatePendingEditCount = (container: HTMLElement, hideEmpty = false) => {
    const button = container.querySelector<HTMLButtonElement>('[data-type="pending-edits"]');
    if (!button) { return; }
    const isCurrent = () => button.isConnected && container.dataset.dialogClosing !== "true";
    void import("./flashcardV2").then(({countFlashcardV2PendingEdits}) => countFlashcardV2PendingEdits(isCurrent)).then(count => {
        if (count === undefined || !isCurrent()) { return; }
        const lang = window.siyuan.languages;
        button.textContent = count ? lang.flashcardPendingEditsCount.replace("${count}", count.toString()) : lang.flashcardPendingEdits;
        button.classList.toggle("fn__none", hideEmpty && count === 0);
    }).catch(error => console.error("Flashcard pending edit count failed", error));
};

interface IFlashcardV2ReviewResult {
    event: {
        eventID: string;
    };
    buriedSiblingIDs: string[];
    skippedSessionCardIDs: string[];
    beforeState: { suspended: boolean };
    afterState?: IFlashcardV2SessionQueueCard["reviewState"];
    sessionCard?: IFlashcardV2SessionQueueCard["sessionCard"];
    leechTagged: boolean;
    presetRevisionID: string;
    schedulerVersion: string;
}

export interface IFlashcardV2ReviewHistoryEntry {
    cardID: string;
    sourceID: string;
    sourceType: string;
    eventID: string;
    affectedSiblingIDs: string[];
    previousRating?: string;
}

export interface IFlashcardV2SessionTransfer {
    sessionID: string;
    index: number;
    queue: IFlashcardV2SessionQueueCard[];
    initialNewCardIDs?: string[];
    reviewHistory?: IFlashcardV2ReviewHistoryEntry[];
    deferredCardIDs: string[];
    ratings: [string, string][];
    answer?: {reveals: number, values: Array<{value: string, checked: boolean}>};
}

interface IFlashcardV2PlaybackController {
    activate: (side: "front" | "back") => void;
    speak: (side: "front" | "back") => void;
    cancel: () => void;
}

interface IFlashcardV2RenderedCard {
    shownAt: number;
    model: IFlashcardV2RenderModel;
    revealController?: IFlashcardV2RevealController;
    typedAnswerController?: IFlashcardV2TypedAnswerController;
    choiceController?: IFlashcardV2ChoiceController;
    pluginAnswerController?: IFlashcardV2PluginAnswerController;
    sourceBlockID?: string;
    inlineSource?: HTMLElement;
    playbackController: IFlashcardV2PlaybackController;
    pluginEdit?: () => Promise<void>;
    unlockSourcePath?: () => void;
    requiresReveal?: boolean;
}

export interface IFlashcardV2ReviewSessionOptions {
    reviewMode: "normal" | "reinforcement";
    reviewSetIDs?: string[];
    cardIDs?: string[];
    query?: IFlashcardQueryAST;
    includeSuspended?: boolean;
    includeBuried?: boolean;
    includePaused?: boolean;
    normalOrder?: Exclude<TFlashcardV2StudyOrder, "selected">;
    reinforcementOrder?: Exclude<TFlashcardV2StudyOrder, "selected">;
    resumeSessionID?: string;
}

interface IFlashcardSessionSurface {
    element: HTMLElement;
    destroy: () => void;
    dispose: (callback?: () => void) => void;
    mount?: IFlashcardSessionMount;
    move?: (mount?: IFlashcardSessionMount) => boolean;
    dialogMount?: IFlashcardSessionMount;
    registerEditor?: (editor: Protyle) => (() => void) | undefined;
}

export interface IFlashcardSessionMount {
    element: HTMLElement;
    embedded?: boolean;
    dialog?: {
        mobile: boolean;
        update: (options: ConstructorParameters<typeof AdaptiveDialog>[0], active: boolean) => void;
        dispose: IFlashcardSessionSurface["dispose"];
    };
    signal: AbortSignal;
    close: () => void;
    registerEditor?: (editor: Protyle) => () => void;
}

const registerDialogEditor = (dialog: Dialog, editor: Protyle) => {
    dialog.editors ||= {};
    dialog.editors.flashcardSource = editor;
    return () => { delete dialog.editors.flashcardSource; };
};

const createSessionSurface = (options: ConstructorParameters<typeof AdaptiveDialog>[0],
    mount?: IFlashcardSessionMount, reusable = false): IFlashcardSessionSurface => {
    if (!mount) {
        let disposed: (() => void) | undefined;
        const Surface = options.mobileSheet ? AdaptiveDialog : Dialog;
        const controller = reusable ? new AbortController() : undefined;
        let reviewOptions: typeof options;
        const dialog = new Surface({...options, titleIcon: "iconRiffCard",
            beforeClose: reusable ? () => reviewOptions?.beforeClose?.() !== false : options.beforeClose,
            mobileSheet: reusable && options.mobileSheet ? {...options.mobileSheet,
                beforeClose: reason => reviewOptions?.mobileSheet?.beforeClose?.(reason) ?? true,
            } : options.mobileSheet,
            destroyCallback: (value) => {
                controller?.abort();
                options.destroyCallback?.(value);
                // 等待对话框从全局列表移除，再打开下一轮练习。
                if (disposed) {
                    queueMicrotask(disposed);
                }
            },
        });
        const registerEditor = (editor: Protyle) => registerDialogEditor(dialog, editor);
        const disposeDialog: IFlashcardSessionSurface["dispose"] = callback => {
            disposed = callback;
            dialog.destroy();
        };
        const dialogMount: IFlashcardSessionMount = controller && {
            element: dialog.element.querySelector(".b3-dialog__body"),
            signal: controller.signal,
            close: () => dialog.destroy(),
            registerEditor,
            dialog: {
                mobile: Boolean(options.mobileSheet),
                update: (next, active) => {
                    reviewOptions = next;
                    const container = dialog.element.querySelector<HTMLElement>(".b3-dialog__container");
                    const header = container.querySelector<HTMLElement>(".b3-dialog__header");
                    if (active) {
                        container.setAttribute("aria-label", next.title || header.textContent.trim());
                        container.removeAttribute("aria-labelledby");
                        dialog.element.setAttribute("data-key", Constants.DIALOG_OPENCARD);
                    } else {
                        header.innerHTML = renderDialogTitle(next.title, "iconRiffCard");
                        container.removeAttribute("aria-label");
                        if (next.title) { container.setAttribute("aria-labelledby", header.id); }
                    }
                    header.classList.toggle("fn__none", active || !next.title);
                    if (!options.mobileSheet) {
                        container.style.width = next.width;
                        container.style.height = next.height || "auto";
                    }
                },
                dispose: disposeDialog,
            },
        };
        return {element: dialog.element, destroy: () => dialog.destroy(), dialogMount,
            registerEditor, dispose: disposeDialog};
    }
    const element = document.createElement("div");
    element.className = "fn__flex-column fn__flex-1";
    element.style.minHeight = "0";
    element.innerHTML = options.content;
    mount.element.replaceChildren(element);
    mount.dialog?.update(options, !reusable);
    const dispose = () => {
        mount.signal.removeEventListener("abort", dispose);
        options.destroyCallback?.();
        element.remove();
    };
    mount.signal.addEventListener("abort", dispose, {once: true});
    return {element, mount: mount.dialog ? undefined : mount, destroy: mount.close, registerEditor: mount.registerEditor,
        dispose: mount.dialog?.dispose ?? (callback => {
            dispose();
            callback?.();
        })};
};

const createMovableSessionSurface = (options: ConstructorParameters<typeof Dialog>[0],
    initialMount?: IFlashcardSessionMount): IFlashcardSessionSurface => {
    const element = document.createElement("div");
    element.className = "fn__flex-column fn__flex-1 card__v2-session-host";
    element.innerHTML = options.content;
    const title = element.querySelector("[data-flashcard-title]");
    let version = 0;
    let ended = false;
    let host: {close: () => void, detach: () => void, registerEditor?: IFlashcardSessionMount["registerEditor"]};
    let mount = initialMount;
    let afterClose: (() => void) | undefined;
    const finish = () => {
        ended = true;
        host.detach();
        options.destroyCallback?.();
        element.remove();
        if (afterClose) { queueMicrotask(afterClose); }
    };
    const attach = (target?: IFlashcardSessionMount) => {
        const generation = ++version;
        delete element.dataset.dialogClosing;
        const onClose = () => {
            if (generation === version && !ended) { finish(); }
        };
        mount = target;
        const inTab = Boolean(mount && !mount.dialog);
        title.classList.toggle("fn__none", inTab);
        title.classList.toggle("resize__move", !inTab);
        if (mount) {
            mount.element.replaceChildren(element);
            mount.dialog?.update(options, true);
            mount.signal.addEventListener("abort", onClose, {once: true});
            host = {close: mount.close, detach: () => target.signal.removeEventListener("abort", onClose),
                registerEditor: mount.registerEditor};
        } else {
            const dialog = new Dialog({...options, title: undefined, content: "", destroyCallback: onClose, beforeClose: () => {
                if (options.beforeClose?.() === false) { return false; }
                if (generation === version) { element.dataset.dialogClosing = "true"; }
                return true;
            }});
            dialog.element.setAttribute("data-key", Constants.DIALOG_OPENCARD);
            dialog.element.setAttribute("data-flashcard-v2-review", "");
            dialog.element.querySelector(".b3-dialog__container").setAttribute("aria-label", options.title);
            dialog.element.querySelector(".b3-dialog__body").appendChild(element);
            dialog.element.firstElementChild.addEventListener("click", (event: MouseEvent) => {
                if (typeof event.detail === "string") {
                    element.firstElementChild.dispatchEvent(new CustomEvent("click", {detail: event.detail}));
                }
            });
            host = {close: () => dialog.destroy(), detach: () => {},
                registerEditor: editor => registerDialogEditor(dialog, editor)};
        }
    };
    attach(initialMount);
    return {
        element,
        get mount() { return mount?.dialog ? undefined : mount; },
        destroy: () => host.close(),
        registerEditor: editor => host.registerEditor?.(editor),
        dispose: (callback) => {
            afterClose = callback;
            if (mount && !mount.dialog) {
                finish();
            } else {
                host.close();
            }
        },
        move: (target) => {
            if (ended || target?.signal.aborted || !element.isConnected || !target && (!mount || mount.dialog)) {
                return false;
            }
            const previous = host;
            attach(target);
            previous.detach();
            previous.close();
            queueMicrotask(() => {
                if (element.isConnected) { element.focus({preventScroll: true}); }
            });
            return true;
        },
    };
};

let flashcardV2ReviewOpening = false;

const nextLocalDay = (now: number) => {
    const date = new Date(now);
    date.setHours(24, 0, 0, 0);
    return date.getTime();
};

const referenceHTML = (references: IFlashcardV2SourceReference[], doms: Record<string, string>) => {
    return references.map((reference) => flashcardV2ReferenceHTML(reference, doms)).join("");
};

const loadFlashcardV2QueryEmbeds = async (doms: Record<string, string>, isCurrent: () => boolean) => {
    const selector = '[data-type="NodeBlockQueryEmbed"]';
    const cards = new Map<string, HTMLTemplateElement>();
    const embeds = new Map<string, HTMLElement[]>();
    for (const [id, dom] of Object.entries(doms)) {
        if (!dom.includes('data-type="NodeBlockQueryEmbed"')) {
            continue;
        }
        const template = document.createElement("template");
        template.innerHTML = dom;
        cards.set(id, template);
        template.content.querySelectorAll<HTMLElement>(selector).forEach(item => {
            const statement = item.dataset.content?.trim();
            if (!item.dataset.nodeId || !statement || statement.startsWith("//!js")) {
                return;
            }
            const hosts = embeds.get(item.dataset.nodeId) || [];
            hosts.push(item);
            embeds.set(item.dataset.nodeId, hosts);
        });
    }
    if (embeds.size === 0 || !isCurrent()) {
        return;
    }
    const result = await fetchSyncPost("/api/block/getBlockDOMsWithEmbed", {ids: [...embeds.keys()]}, undefined, false)
        .catch((): undefined => undefined);
    if (result?.code !== 0 || !isCurrent()) {
        return;
    }
    const template = document.createElement("template");
    for (const [id, hosts] of embeds) {
        template.innerHTML = window.DOMPurify.sanitize(result.data[id] || "", {
            FORBID_TAGS: ["script", "style", "iframe", "frame", "frameset", "object", "embed"],
        });
        const source = template.content.querySelector<HTMLElement>(selector);
        if (source?.dataset.nodeId !== id) {
            continue;
        }
        const blocks = Array.from(source.children).filter(child => child.hasAttribute("data-node-id"));
        if (blocks.length > 0) {
            hosts.forEach(host => {
                const content = document.createElement("div");
                content.className = "protyle-wysiwyg__embed";
                content.append(...blocks.map(block => block.cloneNode(true)));
                host.prepend(content);
            });
        }
    }
    cards.forEach((card, id) => { doms[id] = card.innerHTML; });
};

const loadFlashcardV2DOMs = (model: IFlashcardV2RenderModel, references: IFlashcardV2SourceReference[],
    callback: (doms: Record<string, string>) => void) => {
    const blockIDs = references.map((reference) => reference.entityID);
    let supplementalRequest: Promise<void> | undefined;
    return fetchPost("/api/block/getBlockDOMs", {ids: blockIDs}, (response) => {
        const doms = response.data as Record<string, string>;
        if (model.schema?.builtinType === "block-flashcard" && model.card.variantData?.mode !== "reviewMarks" && references.length === 1) {
            const blockID = references[0].entityID;
            const template = document.createElement("template");
            template.innerHTML = doms[blockID] || "";
            const sourceElement = [...template.content.querySelectorAll<HTMLElement>("[data-node-id]")]
                .find((element) => element.dataset.nodeId === blockID);
            if (sourceElement && shouldLoadFlashcardV2HeadingChildren(
                sourceElement.getAttribute("data-type"), sourceElement.getAttribute("fold"), window.siyuan.config.flashcard.heading)) {
                supplementalRequest = fetchPost("/api/block/getHeadingChildrenDOM", {
                    id: blockID,
                    removeFoldAttr: true,
                }, (headingResponse) => callback({[blockID]: headingResponse.data as string}));
                return;
            }
            if (!sourceElement && Object.hasOwn(doms, blockID)) {
                // 文档块的 DOM 只包含正文，标题需要单独读取。
                supplementalRequest = fetchSyncPost("/api/block/getDocTitle", {id: blockID}, undefined, false)
                    .then(({code, data}) => {
                        if (code !== 0 || !data || data.empty) {
                            return;
                        }
                        template.innerHTML = data.blockDOM;
                        const title = template.content.querySelector("[data-document-title]");
                        if (title) {
                            // 标题片段用于复习，点击时不能按正文块进入原地编辑。
                            title.removeAttribute("data-node-id");
                            title.classList.add("h1");
                            doms[blockID] = title.outerHTML + doms[blockID];
                        }
                    }).catch(() => {}).then(() => callback(doms));
                return;
            }
        }
        callback(doms);
    }).then(() => supplementalRequest);
};

const flashcardV2PlainText = (value: string) => {
    const element = document.createElement("div");
    element.innerHTML = value;
    return (element.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
};

const renderFlashcardV2Context = (model: IFlashcardV2RenderModel, sourceBlockID: string,
    sensitiveReferences: IFlashcardV2SourceReference[], sensitiveTextValues: string[],
    doms: Record<string, string>, element: HTMLElement, pathElement: HTMLElement, isCurrent: () => boolean,
    concealedBlockIDs: string[] = [], sourceVisible = false) => {
    const policy = model.template.contextPolicy;
    const blockCard = model.source.sourceType === "block";
    const breadcrumb = policy?.breadcrumb ?? blockCard;
    const documentTitle = policy?.documentTitle ?? blockCard;
    const ancestorDepth = Math.min(5, Math.max(0, Math.floor(policy?.ancestorDepth || 0)));
    const adjacentBefore = Math.min(5, Math.max(0, Math.floor(policy?.adjacentBefore || 0)));
    const adjacentAfter = Math.min(5, Math.max(0, Math.floor(policy?.adjacentAfter || 0)));
    if (!sourceBlockID || !breadcrumb && !documentTitle && ancestorDepth === 0 &&
        adjacentBefore === 0 && adjacentAfter === 0) {
        return;
    }
    const sensitiveTexts = sensitiveReferences.map((reference) => doms[reference.entityID] || "")
        .concat(sensitiveTextValues).map(flashcardV2PlainText)
        .filter((value) => value.length >= 3);
    const sensitiveIDs = new Set(sensitiveReferences.map((reference) => reference.entityID));
    sensitiveIDs.add(sourceBlockID);
    concealedBlockIDs.forEach(id => sensitiveIDs.add(id));
    const containsSensitiveText = (value: string) => {
        const text = flashcardV2PlainText(value);
        return text.length >= 3 && sensitiveTexts.some((answer) => text.includes(answer) || answer.includes(text));
    };
    let paths: IBreadcrumb[] = [];
    const concealedTabNames = new Map<string, string>();
    let pathHTML: string;
    const hiddenIDs = new Set([...sensitiveReferences.map(ref => ref.entityID), ...concealedBlockIDs]);
    const renderPath = () => {
        if (!isCurrent()) {
            return;
        }
        const visiblePaths = sourceVisible ? paths : paths.map(item => concealedTabNames.has(item.id) ?
            {...item, name: concealedTabNames.get(item.id)} : item).filter(item =>
            !hiddenIDs.has(item.id) && concealedTabNames.get(item.id) !== "" && !containsSensitiveText(item.name));
        const html = visiblePaths.map(item => {
            const label = item.name ? "" : ` aria-label="${escapeAriaLabel(window.siyuan.languages._kernel[16])}"`;
            const contents = breadcrumbItemContents(item, {
                hideIcon: !!item.name && window.siyuan.config.editor.hideBreadcrumbIcons === true,
            });
            return `<button type="button" class="protyle-breadcrumb__item popover__block" data-popover-save-on-close data-id="${escapeAttr(item.id)}"${label}>${contents}</button>`;
        }).join(breadcrumbArrow);
        if (html !== pathHTML) {
            closeFlashcardPathPanels(pathElement);
            pathElement.innerHTML = html;
            pathHTML = html;
        }
    };
    const showContext = () => {
        if (isCurrent() && element.childElementCount > 0) {
            element.classList.remove("fn__none");
        }
    };
    const appendContextBlocks = (ids: string[], className: string) => {
        const uniqueIDs = [...new Set(ids)].filter((id) => id && !sensitiveIDs.has(id));
        if (uniqueIDs.length === 0) {
            return;
        }
        fetchPost("/api/block/getBlockDOMs", {ids: uniqueIDs}, (response) => {
            if (!isCurrent()) {
                return;
            }
            const contextDOMs = response.data as Record<string, string>;
            const blocks = uniqueIDs.map((id) => {
                const holder = document.createElement("div");
                holder.innerHTML = contextDOMs[id] || "";
                holder.querySelectorAll("script,style").forEach((item) => item.remove());
                holder.querySelectorAll<HTMLElement>("[data-node-id]").forEach((item) => {
                    if (sensitiveIDs.has(item.dataset.nodeId)) {
                        item.remove();
                    }
                });
                if (!holder.textContent?.trim() || containsSensitiveText(holder.innerHTML)) {
                    return "";
                }
                return `<div class="card__v2-context-block ${className}" data-node-id="${escapeAttr(id)}">${holder.innerHTML}</div>`;
            }).filter(Boolean).join("");
            if (!blocks) {
                return;
            }
            element.insertAdjacentHTML("beforeend", blocks);
            processRender(element);
            highlightRender(element);
            makeFlashcardV2ContentReadOnly(element);
            showContext();
        });
    };
    const excludeMarks = model.source.sourceType === "cloze" || model.source.sourceType === "ordered" ||
        model.card?.variantData?.mode === "reviewMarks";
    fetchPost("/api/block/getBlockBreadcrumb", {
        id: sourceBlockID,
        excludeTypes: excludeMarks ? ["NodeTextMark-mark"] : [],
    }, (response) => {
        if (!isCurrent()) {
            return;
        }
        const allPaths = response.data as IBreadcrumb[];
        const candidates = allPaths.filter((item, index) => {
            if (item.type === "NodeDocument" && index === 0) { return documentTitle; }
            return item.type !== "NodeTabs" && item.name?.trim() &&
                (index === 0 ? documentTitle : breadcrumb && item.id !== sourceBlockID);
        }).map(item => {
            let name = item.name?.trim() || "";
            if (!name && item.type === "NodeDocument") {
                const title = (doms[item.id] || "").match(/<[^>]+data-document-title(?:[\s=>])/) ?
                    new DOMParser().parseFromString(doms[item.id], "text/html").querySelector("[data-document-title]")?.textContent.trim() : "";
                name = item.documentTitle || escapeHtml(title || window.siyuan.languages._kernel[16]);
            }
            return {...item, name};
        });
        const derivedItems = candidates.filter(({type}) =>
            type === "NodeListItem" || type === "NodeMindmapItem" || type === "NodeTabItem");
        paths = candidates.filter(item => !derivedItems.includes(item));
        renderPath();
        if (derivedItems.length) {
            fetchPost("/api/block/getBlockDOMs", {ids: derivedItems.map(({id}) => id)}, result => {
                if (!isCurrent()) { return; }
                const repeated = new Set<string>();
                const namedByAnswer = new Set<string>();
                const containerTypes = new Set(["NodeListItem", "NodeMindmapItem", "NodeList", "NodeMindmap",
                    "NodeBlockquote", "NodeCallout", "NodeSuperBlock", "NodeTabs", "NodeTabItem"]);
                for (const {id, type} of derivedItems) {
                    const template = document.createElement("template");
                    template.innerHTML = result.data[id] || "";
                    const nodes = [...template.content.querySelectorAll<HTMLElement>("[data-node-id][data-type]")];
                    const parent = nodes.find(node => node.dataset.nodeId === id);
                    if (!parent) {
                        repeated.add(id);
                        continue;
                    }
                    if (parent.getAttribute("name")?.trim()) { continue; }
                    const isTab = type === "NodeTabItem";
                    const title = isTab ? parent.querySelector(":scope > .tab-item-info") : undefined;
                    const namedTab = Boolean(title?.textContent?.trim());
                    const content = isTab ? parent.querySelector(":scope > .tab-item-content") : parent;
                    const first = nodes.find(node => content?.contains(node) && !containerTypes.has(node.dataset.type));
                    if (!namedTab && (!first || first.dataset.nodeId === sourceBlockID)) {
                        repeated.add(id);
                        continue;
                    }
                    const namingBlock = namedTab ? title : first;
                    if ((!namedTab && hiddenIDs.has(first?.dataset.nodeId)) ||
                        (isTab && Array.from(namingBlock.querySelectorAll<HTMLElement>("[data-node-id]")).some(node => hiddenIDs.has(node.dataset.nodeId)))) {
                        namedByAnswer.add(id);
                        continue;
                    }
                    if (isTab && excludeMarks && namingBlock.querySelector('[data-type~="mark"]')) {
                        const masked = namingBlock.cloneNode(true) as HTMLElement;
                        masked.querySelectorAll('[data-type~="mark"]').forEach(node => node.remove());
                        const safe = Array.from(masked.textContent.trim()).slice(0, 1024).join("");
                        concealedTabNames.set(id, escapeHtml(safe));
                    }
                }
                namedByAnswer.forEach(id => hiddenIDs.add(id));
                paths = candidates.filter(item => !repeated.has(item.id));
                renderPath();
            });
        }
        const ancestors = ancestorDepth === 0 ? [] :
            allPaths.filter((item, index) => item.id !== sourceBlockID && index > 0)
                .slice(-ancestorDepth).map((item) => item.id);
        appendContextBlocks(ancestors, "card__v2-context-block--ancestor");
        if (adjacentBefore === 0 && adjacentAfter === 0) {
            return;
        }
        const sourceIndex = allPaths.findIndex((item) => item.id === sourceBlockID);
        const parentID = sourceIndex > 0 ? allPaths[sourceIndex - 1].id : "";
        if (!parentID) {
            return;
        }
        fetchPost("/api/block/getChildBlocks", {id: parentID}, (childrenResponse) => {
            if (!isCurrent()) {
                return;
            }
            const children = childrenResponse.data as Array<{ id: string }>;
            const index = children.findIndex((item) => item.id === sourceBlockID);
            if (index < 0) {
                return;
            }
            const adjacentIDs = children.slice(Math.max(0, index - adjacentBefore), index)
                .concat(children.slice(index + 1, index + 1 + adjacentAfter)).map((item) => item.id);
            appendContextBlocks(adjacentIDs, "card__v2-context-block--adjacent");
        });
    });
    return () => {
        sourceVisible = true;
        renderPath();
    };
};

const closeFlashcardPathPanels = (surface: HTMLElement) => {
    const owned = new Set<HTMLElement>();
    const panels = (window.siyuan.blockPanels || []).filter(panel => {
        const anchor = panel.targetElement;
        if (anchor && (surface.contains(anchor) && anchor.closest("[data-flashcard-path]") ||
            owned.has(anchor.closest(".block__popover")))) {
            owned.add(panel.element);
            return true;
        }
        return false;
    });
    panels.reverse().forEach(panel => panel.destroy(false));
};

const bindFlashcardSourcePath = (app: App, surface: HTMLElement) => {
    surface.querySelector("[data-flashcard-path]").addEventListener("click", (event: MouseEvent) => {
        const target = (event.target as HTMLElement).closest<HTMLButtonElement>(".protyle-breadcrumb__item[data-id]");
        if (!target || !target.dataset.id) {
            return;
        }
        const blockId = target.dataset.id;
        const isCurrent = () => target.isConnected && surface.dataset.dialogClosing !== "true";
        if (isMobile()) {
            void openMobileReferencedBlock({app, isCurrent}, blockId);
        } else if (!window.siyuan.blockPanels.some(panel => panel.targetElement === target)) {
            window.siyuan.blockPanels.push(new BlockPanel({
                app, targetElement: target, refDefs: [{refID: blockId}], isBacklink: false, canShow: isCurrent,
            }));
        }
    });
};

const flashcardV2SpeechText = (element: Element, surface: Element, model: IFlashcardV2RenderModel,
    spec?: IFlashcardV2RenderModel["template"]["frontSpec"]) => {
    const hidden = getHiddenFlashcardAnswers(element, surface);
    element.querySelectorAll(".fn__none,.card__v2-multi-line-answer--hidden,[hidden],[inert],input,button,script,style,svg")
        .forEach((item) => hidden.add(item));
    if (spec?.tts?.fieldIDs?.length) {
        const blockIDs = new Set(model.references.filter((reference) =>
            reference.fieldID && spec.tts.fieldIDs.includes(reference.fieldID)).map((reference) => reference.entityID));
        element.querySelectorAll("[data-flashcard-reference]").forEach((reference) => {
            if (!blockIDs.has((reference as HTMLElement).dataset.flashcardReference)) {
                hidden.add(reference);
            }
        });
    }
    // 语音引擎返回的是合并空白后的字符位置。逐段记录原文偏移，跨格式朗读时也不选中隐藏答案。
    let text = "";
    let pendingSpace = false;
    const parts: Array<{node: Text, start: number, end: number, offset: number}> = [];
    const visit = (node: Node) => {
        if (node.nodeType === Node.TEXT_NODE) {
            const value = node.textContent;
            for (const match of value.matchAll(/\s+|\S+/g)) {
                if (/^\s/.test(match[0])) {
                    pendingSpace = !!text;
                    continue;
                }
                if (pendingSpace) {
                    text += " ";
                    pendingSpace = false;
                }
                parts.push({node: node as Text, start: text.length, end: text.length + match[0].length, offset: match.index});
                text += match[0];
            }
        } else if (!hidden.has(node as Element)) {
            node.childNodes.forEach(visit);
        }
    };
    visit(element);
    return {text, parts};
};

const prepareFlashcardV2Playback = (model: IFlashcardV2RenderModel, surface: Element, front: Element, back: Element,
    specialFront: boolean): IFlashcardV2PlaybackController => {
    const root = (side: "front" | "back") => side === "front" || specialFront ? front : back;
    const spec = (side: "front" | "back") => side === "front" ? model.template.frontSpec : model.template.backSpec;
    let active: SpeechSynthesisUtterance;
    let highlight: Highlight;
    const clearHighlight = () => {
        if (highlight && CSS.highlights.get("flashcard-speech") === highlight) {
            CSS.highlights.delete("flashcard-speech");
        }
        highlight = undefined;
    };
    const stopSpeech = () => {
        if (active) {
            active = undefined;
            clearHighlight();
            window.speechSynthesis.cancel();
        }
    };
    const speak = (side: "front" | "back", automatic: boolean) => {
        const tts = spec(side)?.tts;
        const {autoRead, speechRate} = window.siyuan.config.flashcard;
        if (typeof window.speechSynthesis === "undefined" || typeof SpeechSynthesisUtterance === "undefined" ||
            tts?.enabled === false || automatic && !tts?.autoPlay && !(autoRead && side === "front")) {
            return;
        }
        if (!automatic && active) {
            stopSpeech();
            return;
        }
        const face = root(side);
        const speech = (element: Element) => flashcardV2SpeechText(element, surface, model, spec(side));
        const current = speech(face);
        const {text, parts} = !current.text && face === back ? speech(front) : current;
        if (!text) {
            return;
        }
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = tts?.lang?.slice(0, 35) || window.siyuan.config.appearance.lang;
        utterance.rate = Math.min(2, Math.max(.5, speechRate / 100 || tts?.rate || 1));
        utterance.pitch = Math.min(2, Math.max(.5, tts?.pitch || 1));
        active = utterance;
        if (typeof Highlight !== "undefined" && CSS.highlights) {
            utterance.onboundary = ({charIndex, charLength}) => {
                if (active !== utterance) {
                    return;
                }
                clearHighlight();
                // 部分引擎只提供起始位置，此时只标记当前位置的完整字符。
                const end = charIndex + (charLength || (text.codePointAt(charIndex) > 0xffff ? 2 : 1));
                highlight = new Highlight();
                for (const part of parts) {
                    if (part.start >= end) {
                        break;
                    }
                    if (part.end <= charIndex || !part.node.isConnected || part.node.length < part.offset + part.end - part.start) {
                        continue;
                    }
                    const range = new Range();
                    range.setStart(part.node, part.offset + Math.max(0, charIndex - part.start));
                    range.setEnd(part.node, part.offset + Math.min(end, part.end) - part.start);
                    highlight.add(range);
                }
                CSS.highlights.set("flashcard-speech", highlight);
            };
        }
        const finish = () => {
            if (active === utterance) {
                clearHighlight();
                active = undefined;
            }
        };
        utterance.onend = finish;
        utterance.onerror = finish;
        window.speechSynthesis.speak(utterance);
    };
    return {
        activate: (side) => {
            stopSpeech();
            if (spec(side)?.mediaAutoplay) {
                root(side).querySelectorAll<HTMLMediaElement>("audio,video").forEach((media) => {
                    void media.play().catch((): void => undefined);
                });
            }
            speak(side, true);
        },
        speak: (side) => speak(side, false),
        cancel: () => {
            stopSpeech();
            [front, back].forEach((element) => element.querySelectorAll<HTMLMediaElement>("audio,video")
                .forEach((media) => media.pause()));
        },
    };
};

const setActionsVisible = (dialog: IFlashcardSessionSurface, revealed: boolean) => {
    dialog.element.querySelector('[data-flashcard-action="reveal"]').classList.toggle("fn__none", revealed);
    dialog.element.querySelector('[data-flashcard-action="ratings"]').classList.toggle("fn__none", !revealed);
    dialog.element.querySelector('[data-flashcard-action="finish"]').classList.add("fn__none");
};

const setReviewActionsEnabled = (dialog: IFlashcardSessionSurface, enabled: boolean) => {
    const contentElement = dialog.element.querySelector(".card__block");
    contentElement?.setAttribute("aria-busy", enabled ? "false" : "true");
    dialog.element.querySelectorAll<HTMLButtonElement>(
        "[data-type=show], [data-type=study-later], [data-type=schedule], [data-type=card-tags], [data-type=card-decks], [data-type=edit-later], " +
        "[data-type=flag], [data-rating], .card__v2-completion-actions button")
        .forEach(button => {
            button.disabled = !enabled || (button.dataset.type === "card-decks" && window.siyuan.config.readonly);
        });
};

const finishSession = (sessionID: string, status: "completed" | "abandoned", callback?: () => void) => {
    return fetchPost("/api/flashcard/finishSession", {
        operationID: genUUID(),
        sessionID,
        status,
        endedAt: Date.now(),
    }, callback);
};

const emitFlashcardV2Lifecycle = (app: App, type: TEventBus, detail: Record<string, unknown>) => {
    notifyFlashcardV2ReviewChange(type);
    app.plugins.forEach((plugin) => plugin.eventBus.emit(type, detail));
};

export const abandonFlashcardV2ReviewResume = async (app: App, resume: IFlashcardV2ReviewResume) => {
    const {sessionID, reviewSetID, options: {reviewMode}} = resume;
    if (isFlashcardV2ReviewOpen(sessionID)) { return false; }
    const release = trackOpenFlashcardV2Review(sessionID);
    try {
        const result = await fetchSyncPost("/api/flashcard/getEntity", {entityType: "studySession", entityID: sessionID});
        if (result.code !== 0) { return false; }
        const payload = result.data.found && !result.data.revision?.deleted && result.data.revision?.payload;
        if (isFlashcardV2Object(payload) && payload.status === "active") {
            let ended = false;
            await finishSession(sessionID, "abandoned", () => { ended = true; });
            if (!ended) { return false; }
            emitFlashcardV2Lifecycle(app, "flashcard-review-session-ended", {sessionID, reviewSetID, reviewMode, status: "abandoned"});
        }
        return true;
    } catch (error) {
        console.error("Ending saved flashcard review failed", error);
        showMessage(window.siyuan.languages.flashcardLoadFailed);
        return false;
    } finally {
        release();
    }
};

const isFlashcardV2Flag = (value: unknown): value is {flag: number, name: string} => isFlashcardV2Object(value) &&
    typeof value.flag === "number" && typeof value.name === "string";

const sessionCompletionActions = (weakCount: number, {waiting = false, early = false, nextRound = false} = {}) => {
    const lang = window.siyuan.languages;
    return `<span class="card__v2-completion-actions">
${early ? `<button type="button" data-type="learn-ahead" class="b3-button b3-button--primary b3-button--wrap">${lang.flashcardLearnAhead}</button>` : ""}
${nextRound ? `<button type="button" data-type="next-round" class="b3-button b3-button--outline b3-button--wrap">${lang.nextRound}</button>` : ""}
<button type="button" data-type="pending-edits" class="b3-button b3-button--outline b3-button--wrap${waiting ? " fn__none" : ""}">${lang.flashcardPendingEdits}</button>
${weakCount ? `<button type="button" data-type="practice-weak" class="b3-button b3-button--outline b3-button--wrap">${escapeHtml(lang.flashcardRetryWeak.replace("${count}", weakCount.toString()))}</button>` : ""}
<button type="button" data-type="finish" class="b3-button b3-button--wrap ${early ? "b3-button--outline" : "b3-button--text"}">${lang.flashcardFinishSession}</button></span>`;
};

const sessionConflictMessage = (message: string) => {
    const lang = window.siyuan.languages;
    return escapeHtml(message.replace("${path}", `${lang.flashcardManageCards} - ${lang.conflict}`));
};

const sessionCompletionContent = (reviewMode: IFlashcardV2ReviewSessionOptions["reviewMode"],
    {weakCount = 0, presetDailyLimited = false, conflictBlocked = false, nextRound = false} = {}) => {
    const lang = window.siyuan.languages;
    const message = presetDailyLimited ? lang.flashcardPresetDailyLimited :
        nextRound ? lang.flashcardRoundComplete : lang.flashcardNoEligibleCards;
    const explainEligibility = reviewMode === "normal" && !presetDailyLimited && !conflictBlocked && !nextRound;
    return `<div class="card__empty-icon">🔮</div>
<span>${conflictBlocked ? sessionConflictMessage(lang.flashcardReviewConflictBlocked) : escapeHtml(message)}</span>
${explainEligibility ? `<span class="ft__on-surface card__v2-completion-tip">${escapeHtml(lang.flashcardNoEligibleCardsTip)}</span>` : ""}
${weakCount ? `<div class="fn__hr"></div><span class="ft__on-surface">${lang.flashcardReviewReinforcementTip}</span>` : ""}
${sessionCompletionActions(weakCount, {nextRound})}`;
};

const mobileReviewFullscreen = (): ((enabled: boolean) => void) | undefined => {
    const container = window.siyuan.config.system.container;
    if (container === "ios") {
        const handler = window.webkit?.messageHandlers?.setReviewFullscreen;
        return handler && (enabled => handler.postMessage(enabled));
    }
    const bridge = container === "android" ? window.JSAndroid : container === "harmony" ? window.JSHarmony : undefined;
    if (bridge?.setReviewFullscreen && bridge.supportsReviewFullscreen?.()) {
        return enabled => bridge.setReviewFullscreen(enabled);
    }
};

const flashcardSessionTitle = (name: string) => `<span class="fn__flex">
    <svg class="block__logoicon fn__flex-center fn__flex-shrink" aria-hidden="true"><use xlink:href="#iconRiffCard"></use></svg>
    <span class="fn__ellipsis fn__flex-center">${escapeHtml(name)}</span>
</span>`;

const sessionContent = (mobile: boolean, name: string, reinforcement: boolean, embedded = false, ratingButtonSize = 0, phone = false) => {
    const actionClasses = "block__icon block__icon--show ariaLabel";
    const toolbarClasses = mobile ? "toolbar__button ariaLabel" : actionClasses;
    const queueClasses = mobile ? actionClasses + " block__icon--touch block__icon--large" : actionClasses;
    const lang = window.siyuan.languages;
    const iconButton = (type: string, label: string, icon: string, attrs = "", classes = toolbarClasses) =>
        `<button data-type="${type}" class="${classes}" aria-label="${escapeAriaLabel(label)}" ${attrs}><svg aria-hidden="true"><use xlink:href="#${icon}"></use></svg></button>`;
    const decks = iconButton("card-decks", lang.flashcardCurrentCardDecks, "iconDeck", 'aria-haspopup="dialog" disabled',
        mobile ? actionClasses + " block__icon--touch" : actionClasses);
    const marks = iconButton("flag", lang.flashcardFlag, "iconFlag", 'aria-haspopup="menu" disabled') +
        iconButton("card-tags", lang.flashcardCurrentCardTags, "iconTag", "disabled") + (mobile ? "" : decks) +
        iconButton("edit-later", lang.flashcardEditLater, "iconClock", 'aria-keyshortcuts="T" data-tooltip-shortcut="T" disabled');
    const actions = iconButton("edit-source", lang.edit, "iconEdit", 'aria-keyshortcuts="E" data-tooltip-shortcut="E" disabled') +
        iconButton("read-aloud", lang.flashcardReadAloud, "iconPlay", 'aria-keyshortcuts="R" data-tooltip-shortcut="R"',
            typeof window.speechSynthesis === "undefined" ? toolbarClasses + " fn__none" : toolbarClasses) +
        iconButton("more", lang.more, "iconMore", 'aria-haspopup="menu"') +
        (mobile || embedded ? "" : iconButton("review-placement", lang.openBy, "iconOpen", 'aria-haspopup="menu"')) +
        (phone || (!mobile && !embedded) ? iconButton("review-fullscreen", lang.fullscreen, "iconFullscreen", 'aria-pressed="false"') : "");
    const undo = `<button data-flashcard-undo data-type="undo-review" class="block__icon block__icon--show ariaLabel" aria-label="${escapeAriaLabel(lang.undo)}" aria-keyshortcuts="P Q" data-tooltip-shortcut="P / Q" disabled><svg aria-hidden="true"><use xlink:href="#iconLeft"></use></svg></button>`;
    return `<div class="b3-dialog__content fn__flex-column card__v2-session">
<div class="card__v2-session-header${mobile ? " toolbar toolbar--border" : ""}"${phone ? " data-review-phone" : ""}>
${mobile ? `<span class="toolbar__title toolbar__title--readonly">${flashcardSessionTitle(lang.riffCard)}</span>` : `<div class="fn__flex card__v2-session-heading">
    <span data-flashcard-title class="card__v2-session-title">${flashcardSessionTitle(name)}</span>
    ${flashcardV2ReviewCounterHTML(false)}
</div>`}
<div data-flashcard-marks class="fn__flex card__v2-session-marks">${marks}</div>
<div data-flashcard-toolbar class="fn__flex card__v2-session-toolbar">
    ${actions}
</div>
</div>
${mobile ? `<div class="protyle-breadcrumb card__v2-session-meta">
    <button type="button" class="protyle-breadcrumb__toggle" data-type="review-info" aria-expanded="false"><span class="protyle-breadcrumb__icon">${escapeHtml(lang.breadcrumb)}</span></button>
    <span class="protyle-breadcrumb__space"></span>
    ${decks}${flashcardV2ReviewCounterHTML(true)}
</div>
<div data-flashcard-info class="card__v2-session-info" hidden>
    <div class="card__v2-session-breadcrumb card__v2-session-path"><div data-flashcard-path class="protyle-breadcrumb__bar"></div></div>
</div>` : `<div class="protyle-breadcrumb card__v2-session-breadcrumb">
    <div data-flashcard-path class="protyle-breadcrumb__bar protyle-breadcrumb__bar--nowrap"></div>
</div>`}
<div class="fn__flex fn__flex-1 card__v2-session-body">
<div class="card__block fn__flex-1 card__v2-session-content" aria-busy="true">
    <div data-flashcard-face>
        <div data-flashcard-context class="card__v2-context ft__on-surface fn__none"></div>
        <div class="protyle-wysiwyg" contenteditable="false" data-flashcard-front></div>
        <div class="fn__none" data-flashcard-answer><div class="fn__hr"></div><div class="protyle-wysiwyg" contenteditable="false"></div></div>
    </div>
    <div class="fn__none" data-flashcard-inline-editor></div>
</div>
</div>
<div data-flashcard-inline-actions class="fn__flex card__action card__v2-session-actions fn__none">
    <button data-type="resume-review" class="b3-button b3-button--outline" ${flashcardV2SaveShortcut()}>${window.siyuan.languages.continueReview1}</button>
</div>
<div data-flashcard-skip-recovery class="fn__flex card__action card__v2-session-actions fn__none" role="status">
    <span class="ft__error">${window.siyuan.languages.flashcardSkipIncomplete}</span>
    <button data-type="retry-skip" class="b3-button b3-button--outline">${window.siyuan.languages.retry}</button>
</div>
<div data-rating-button-size="${ratingButtonSize}" class="card__v2-session-footer">
${mobile ? "" : undo}
<div data-flashcard-action="reveal" class="fn__flex card__action card__v2-session-actions">
    <button data-type="show" aria-keyshortcuts="Space Enter" data-tooltip-shortcut="Space / Enter" class="b3-button b3-button--text" disabled><div class="card__icon" aria-hidden="true">👀</div>${lang.cardShowAnswer}</button>

</div>
<div data-flashcard-action="ratings" class="fn__flex card__action card__v2-session-actions fn__none">
    <button data-rating="again" aria-keyshortcuts="1 J A" data-tooltip-shortcut="1 / J / A" class="b3-button b3-button--error" disabled><div class="card__icon">🙈</div><span class="card__v2-rating-label">${window.siyuan.languages.cardRatingAgain}</span><span class="fn__block card__v2-rating-interval" data-rating-interval></span></button>
    <span class="fn__space"></span>
    ${reinforcement ? "" : `<button data-rating="hard" aria-keyshortcuts="2 K S" data-tooltip-shortcut="2 / K / S" class="b3-button b3-button--warning" disabled><div class="card__icon">😬</div><span class="card__v2-rating-label">${window.siyuan.languages.cardRatingHard}</span><span class="fn__block card__v2-rating-interval" data-rating-interval></span></button>
    <span class="fn__space"></span>
    `}
    <button data-rating="good" aria-keyshortcuts="3 L D" data-tooltip-shortcut="3 / L / D" class="b3-button b3-button--info" disabled><div class="card__icon">😊</div><span class="card__v2-rating-label">${window.siyuan.languages.cardRatingGood}</span><span class="fn__block card__v2-rating-interval" data-rating-interval></span></button>
    ${reinforcement ? "" : `<span class="fn__space"></span>
    <button data-rating="easy" aria-keyshortcuts="4 ; F" data-tooltip-shortcut="4 / ; / F" class="b3-button b3-button--success" disabled><div class="card__icon">🌈</div><span class="card__v2-rating-label">${window.siyuan.languages.cardRatingEasy}</span><span class="fn__block card__v2-rating-interval" data-rating-interval></span></button>`}
</div>
<div data-flashcard-action="finish" class="fn__flex card__action card__v2-session-actions fn__none">
    <button data-type="finish" class="b3-button b3-button--text">${window.siyuan.languages.confirm}</button>
</div>
${mobile ? undo : ""}
${iconButton("study-later", lang.flashcardStudyLaterTip, "iconRight", 'data-review-queue-action aria-keyshortcuts="Z" data-tooltip-shortcut="Z" disabled', queueClasses)}
${iconButton("schedule", lang.flashcardReviewSchedule, "iconCalendar", 'data-review-queue-action aria-haspopup="menu" disabled', queueClasses)}
</div>
</div>`;
};

const previewFlashcardV2Image = (event: MouseEvent) => {
    const image = event.target;
    if (!(image instanceof HTMLImageElement) || image.classList.contains("emoji") ||
        image.closest('.card__v2-image-occlusion, .card__v2-occlusion, .fn__none, [data-subtype="plantuml"], [data-flashcard-inline-editor]')) {
        return;
    }
    const src = image.getAttribute("data-src") || image.getAttribute("src");
    if (!src) {
        return;
    }
    const video = image.getAttribute(Constants.CUSTOM_SY_LIVE_PHOTO) === "1" ?
        image.getAttribute(Constants.CUSTOM_SY_LIVE_PHOTO_VIDEO) : undefined;
    event.preventDefault();
    event.stopPropagation();
    previewImages([{src: removeCompressURL(src), video}]);
};

const renderFlashcardV2Tabs = (face: Element, maskTitles: boolean) => {
    // 页签按钮的可访问名称来自标题文本，不能包含待揭晓的标记。
    if (face.querySelector('.tabs[data-type="NodeTabs"]') &&
        (!maskTitles || !face.querySelector(".tab-item-title span[data-type~=mark]"))) {
        tabsRender(face, {label: window.siyuan.languages.tabItem, shown: item => processRender(item)});
    }
};

const destroyFlashcardV2Tabs = (surface: Element) => {
    surface.querySelectorAll("[data-flashcard-front], [data-flashcard-answer] > .protyle-wysiwyg").forEach(destroyTabsRender);
};

const renderFlashcardV2Card = (dialog: IFlashcardSessionSurface,
    current: Pick<IFlashcardV2SessionQueueCard["sessionCard"], "cardID" | "optionOrder" | "dynamicOptions">,
    isCurrent: () => boolean, callback: (rendered: IFlashcardV2RenderedCard) => void,
    unavailable: () => void, {preview, includeRatingIntervals, draft, imageReview}: {
        preview?: boolean;
        includeRatingIntervals?: boolean;
        draft?: {model: IFlashcardV2RenderModel, doms: Record<string, string>};
        imageReview?: IFlashcardV2ImageReview;
    } = {}) => {
    const contentElement = dialog.element.querySelector(".card__block") as HTMLElement;
    contentElement.addEventListener("dblclick", previewFlashcardV2Image);
    const contextElement = dialog.element.querySelector("[data-flashcard-context]") as HTMLElement;
    const pathElement = dialog.element.querySelector<HTMLElement>("[data-flashcard-path]");
    const frontElement = dialog.element.querySelector("[data-flashcard-front]") as HTMLElement;
    const answerElement = dialog.element.querySelector("[data-flashcard-answer]") as HTMLElement;
    const backElement = answerElement.querySelector<HTMLElement>(".protyle-wysiwyg");
    destroyFlashcardV2Tabs(dialog.element);
    closeFlashcardPathPanels(dialog.element);
    if (!preview) {
        pathElement.parentElement.classList.remove("fn__none");
    }
    pathElement.replaceChildren();
    contextElement.classList.add("fn__none");
    contextElement.innerHTML = "";
    setReviewActionsEnabled(dialog, false);
    const renderModel = (model: IFlashcardV2RenderModel) => {
        if (!isCurrent()) {
            return;
        }
        const dynamicReferences: IFlashcardV2SourceReference[] = (current.dynamicOptions || [])
            .filter((option) => option.entityType === "block")
            .map((option, optionIndex) => ({
                entityType: "block",
                entityID: option.entityID,
                role: `option:${option.id}`,
                sort: model.references.length + optionIndex,
            }));
        model.references = model.references.concat(dynamicReferences);
        const references = model.references.filter((reference) => reference.entityType === "block")
            .sort((left, right) => left.sort - right.sort);
        let blocksLoaded = false;
        const loadDOMs = async (loaded: (doms: Record<string, string>) => void) => {
            if (draft) {
                await Promise.resolve();
                loaded(draft.doms);
                return;
            }
            let doms: Record<string, string>;
            await loadFlashcardV2DOMs(model, references, response => { doms = response; });
            if (!doms || !isCurrent()) {
                return;
            }
            // 块闪卡在检查卡面遮挡前填入查询结果，结果中的标记参与同一轮揭晓。
            if (model.schema?.builtinType === "block-flashcard" && model.card.variantData?.mode !== "reviewMarks") {
                await loadFlashcardV2QueryEmbeds(doms, isCurrent);
            }
            loaded(doms);
        };
        void loadDOMs((doms) => {
            if (!isCurrent()) {
                return;
            }
            dialog.element.querySelector("[data-flashcard-template-style]")?.remove();
            if (model.source.sourceType === "anki") {
                model = prepareFlashcardV2AnkiLayout(model);
            }
            const templateStyle = createFlashcardV2TemplateStyle(model.template.style || "", contentElement);
            if (templateStyle) {
                dialog.element.appendChild(templateStyle);
            }
            dialog.element.querySelector("[data-flashcard-toolbar]").classList.remove("fn__none");
            dialog.element.querySelector("[data-flashcard-marks]")?.classList.remove("fn__none");
            frontElement.className = "protyle-wysiwyg";
            frontElement.innerHTML = "";
            answerElement.classList.add("fn__none");
            (answerElement.querySelector(".protyle-wysiwyg") as HTMLElement).innerHTML = "";
            contentElement.className = "card__block fn__flex-1 card__v2-session-content";
            frontElement.classList.remove("card__v2-image-review-face");
            setActionsVisible(dialog, false);
            dialog.element.querySelectorAll<HTMLButtonElement>("button[data-rating]").forEach(button => {
                button.querySelector("[data-rating-interval]").textContent =
                    model.ratingIntervals?.[button.dataset.rating] ?? "";
            });
            let frontReferences = selectFlashcardV2References(references, model.template.frontSpec);
            if (frontReferences.length === 0) {
                frontReferences = references.slice(0, 1);
            }
            let backReferences = selectFlashcardV2References(references, model.template.backSpec);
            if (backReferences.length === 0) {
                backReferences = references;
            }
            const frontIDs = new Set(frontReferences.map((reference) => reference.entityID));
            const answerReferences = backReferences.filter((reference) => !frontIDs.has(reference.entityID));
            const ankiFront = renderFlashcardV2AnkiTemplate(model, "front", doms);
            // 揭晓时题面仍然可见，背面开头的 FrontSide 不再重复插入题面及其播放器。
            const ankiBack = ankiFront === undefined ? undefined :
                renderFlashcardV2AnkiTemplate(model, "back", doms,
                    /^\s*{{\s*FrontSide\s*}}/.test(model.template.backSpec?.markup || "") ? "" : ankiFront);
            const specialFront = renderFlashcardV2Choice(model, doms, current.optionOrder || []) ??
                renderFlashcardV2MultiLine(model, doms);
            contentElement.classList.toggle("card__v2-anki-face", ankiFront !== undefined);
            let hasRenderedAnswer = specialFront !== undefined ||
                (ankiBack !== undefined ? ankiBack.trim() !== "" : answerReferences.length > 0);
            frontElement.innerHTML = specialFront === undefined ?
                (ankiFront === undefined ? referenceHTML(frontReferences, doms) : ankiFront) : specialFront;
            if (model.schema?.builtinType === "block-flashcard" && model.card.variantData?.mode !== "reviewMarks") {
                frontElement.querySelectorAll("[data-flashcard-reference]").forEach(prepareFlashcardBlockReference);
            }
            if (model.source.sourceType === "typed-answer" && model.template.answerMode === "typed") {
                frontElement.insertAdjacentHTML("beforeend",
                    '<input class="b3-text-field b3-text-field--editor-font fn__block" data-flashcard-type-answer autocomplete="off">');
            }
            answerElement.querySelector(".protyle-wysiwyg").innerHTML = specialFront === undefined ?
                (ankiBack === undefined ? referenceHTML(answerReferences, doms) : ankiBack) : "";
            if (model.source.sourceType === "anki" && typeof model.card.variantData?.ord === "number") {
                const target = model.card.variantData.ord + 1;
                applyFlashcardV2AnkiCloze(frontElement, target, false);
                applyFlashcardV2AnkiCloze(answerElement, target, true);
            }
            let pluginResult: IFlashcardV2PluginRenderResult | undefined;
            let pluginRegistration: ReturnType<typeof getFlashcardV2PluginType>;
            if (model.source.sourceType.startsWith("plugin:")) {
                pluginRegistration = getFlashcardV2PluginType(model.source.sourceType);
                let pluginRendered = false;
                if (pluginRegistration?.render) {
                    try {
                        pluginResult = pluginRegistration.render({
                            sourceType: model.source.sourceType,
                            model,
                            doms,
                            frontElement,
                            backElement: answerElement.querySelector(".protyle-wysiwyg"),
                        }) || undefined;
                        pluginRendered = true;
                        hasRenderedAnswer = pluginResult?.hasAnswer !== false;
                    } catch (error) {
                        console.error(`Flashcard plugin renderer [${model.source.sourceType}] failed`, error);
                    }
                }
                if (!pluginRendered) {
                    frontElement.textContent = model.source.pluginData?.textFallback || model.source.sourceType;
                    answerElement.querySelector(".protyle-wysiwyg").textContent =
                        `${window.siyuan.languages.flashcardPluginUnavailable}: ${model.source.sourceType}`;
                    hasRenderedAnswer = true;
                }
            }
            answerElement.classList.add("fn__none");
            processRender(contentElement);
            highlightRender(contentElement);
            if (!model.source.sourceType.startsWith("plugin:")) {
                makeFlashcardV2ContentReadOnly(frontElement);
                makeFlashcardV2ContentReadOnly(answerElement);
            }
            const revealController = pluginResult?.revealController || prepareFlashcardV2Reveal(frontElement, model,
                (wrapper, image, target, region) => bindFlashcardV2ImageViewport(wrapper, image, target, region, imageReview),
                (blockID, target) => showFlashcardV2ImageExplanation(blockID, target, isCurrent, draft?.doms));
            if (model.card.variantData?.mode === "reviewMarks" && !revealController) {
                blocksLoaded = true;
                frontElement.replaceChildren();
                unavailable();
                return;
            }
            const typedAnswerController = prepareFlashcardV2TypedAnswers(frontElement, model, doms);
            const choiceController = prepareFlashcardV2Choice(frontElement, model);
            const playbackController = prepareFlashcardV2Playback(model, contentElement, frontElement, answerElement,
                specialFront !== undefined);
            const flashcardConfig = window.siyuan.config.flashcard;
            // 文本遮挡控制器负责逐步显示标记，通用标记样式会遮住已经揭晓的步骤。
            const displayConfig = model.card.variantData?.mode === "reviewMarks" ||
                revealController && (model.source.sourceType === "cloze" || model.source.sourceType === "ordered") ?
                {...flashcardConfig, mark: false} : flashcardConfig;
            const hasInternalAnswer = hasFlashcardAnswer(frontElement, displayConfig);
            if (hasInternalAnswer) {
                hideFlashcardAnswer(contentElement, displayConfig);
            }
            const sourceVisible = shouldShowFlashcardRatingsImmediately(Boolean(revealController), hasInternalAnswer,
                hasRenderedAnswer);
            if (!revealController && ankiFront === undefined && specialFront === undefined &&
                !model.source.sourceType.startsWith("plugin:")) {
                renderFlashcardV2Tabs(frontElement, hasInternalAnswer && displayConfig.mark);
                renderFlashcardV2Tabs(backElement, false);
            }
            if (sourceVisible) {
                setActionsVisible(dialog, true);
            }
            const sourceBlockID = references.find((reference) => reference.id === model.source.primaryRefID)?.entityID ||
                references[0]?.entityID;
            const choiceAnswers = new Set(model.source.sourceType === "choice" &&
                "correctOptionIDs" in (model.source.generationConfig || {}) ?
                (model.source.generationConfig as { correctOptionIDs: string[] }).correctOptionIDs : []);
            const sensitiveReferences = references.filter((reference) => answerReferences.includes(reference) ||
                reference.role.startsWith("answer:") ||
                reference.role.startsWith("option:") && choiceAnswers.has(reference.role.slice(7)));
            const masked = ".card__v2-occlusion,[data-multi-line-answer]" +
                (hasInternalAnswer ? ",span[data-type~=mark]" : "");
            const sensitiveTextValues = [...frontElement.querySelectorAll(masked)]
                .concat([...answerElement.querySelectorAll(".card__v2-anki-cloze")])
                .map((item) => item.textContent || "");
            // 草稿只使用经过权限检查的快照，避免再次读取正文触发修复写回。
            const concealed = revealController?.concealedContent;
            const unlockSourcePath = draft ? undefined :
                renderFlashcardV2Context(model, frontReferences[0]?.entityID || sourceBlockID, sensitiveReferences,
                    sensitiveTextValues.concat(concealed?.texts.map(escapeHtml) || []), doms,
                    contextElement, pathElement, isCurrent, concealed?.blockIDs, sourceVisible);
            const inlineSource = !preview && !window.siyuan.config.readonly && !pluginResult &&
                ankiFront === undefined && specialFront === undefined ?
                flashcardV2InlineSource(model, frontReferences, frontElement, sourceBlockID) : undefined;
            frontElement.classList.toggle("card__v2-inline-layout", !!inlineSource);
            callback({
                shownAt: performance.now(),
                model,
                revealController,
                typedAnswerController,
                choiceController,
                pluginAnswerController: pluginResult?.answerController,
                sourceBlockID,
                inlineSource,
                requiresReveal: !sourceVisible,
                unlockSourcePath,
                playbackController,
                pluginEdit: pluginRegistration?.edit ? () => Promise.resolve(pluginRegistration.edit({
                    sourceType: model.source.sourceType,
                    model,
                    doms,
                })) : undefined,
            });
            blocksLoaded = true;
            if (!preview) {
                playbackController.activate("front");
            }
            (frontElement.querySelector("[data-anki-type-answer], [data-flashcard-type-answer], :not(.fn__none) > [data-flashcard-image-answer]") as
                HTMLInputElement)?.focus();
        }).then(() => {
            if (!blocksLoaded && isCurrent()) {
                unavailable();
            }
        });
    };
    if (draft) {
        renderModel(structuredClone(draft.model));
        return;
    }
    let modelLoaded = false;
    void fetchPost("/api/flashcard/getRenderModel", {cardID: current.cardID, includeRatingIntervals}, (response) => {
        modelLoaded = true;
        renderModel(readFlashcardV2RenderModel(response.data, window.siyuan?.storage?.[Constants.LOCAL_FLASHCARD]?.hiddenAnkiFields));
    }).then(() => {
        if (!modelLoaded && isCurrent()) {
            unavailable();
        }
    });
};

const renderSessionCard = (dialog: IFlashcardSessionSurface, queue: IFlashcardV2SessionQueueCard[], index: number,
    includeRatingIntervals: boolean,
    isCurrent: () => boolean, callback: (rendered: IFlashcardV2RenderedCard) => void,
    unavailable: () => void, imageReview?: IFlashcardV2ImageReview) => {
    renderFlashcardV2Card(dialog, queue[index].sessionCard, isCurrent, callback, unavailable, {includeRatingIntervals, imageReview});
};

// 预览仅加载渲染模型和块内容，不打开复习会话，也不发送评分或会话事件。
export const openFlashcardV2Preview = (ids: string[], initialIndex = 0,
    options?: {models: IFlashcardV2RenderModel[], doms: Record<string, string>} | {onPendingChange: () => void}) => {
    const cardIDs = ids.slice();
    const draft = options && "models" in options ? options : undefined;
    const pending = options && "onPendingChange" in options ? options : undefined;
    const lang = window.siyuan.languages;
    let changed = false;
    if (cardIDs.length === 0) {
        return;
    }
    let index = Math.min(cardIDs.length - 1, Math.max(0, initialIndex));
    let generation = 0;
    let rendered: IFlashcardV2RenderedCard | undefined;
    const dialog = createSessionSurface({
        title: pending ? lang.flashcardEditInSequence : lang.flashcardPreview,
        width: "min(880px, 96vw)",
        height: "min(760px, 86vh)",
        destroyCallback: () => {
            generation++;
            destroyFlashcardV2Tabs(dialog.element);
            closeFlashcardPathPanels(dialog.element);
            rendered?.revealController?.destroy?.();
            rendered?.playbackController.cancel();
            if (changed) { pending?.onPendingChange(); }
        },
        content: `<div class="b3-dialog__content fn__flex-column card__v2-session card__v2-preview">
<div data-flashcard-toolbar class="fn__flex card__v2-session-toolbar">
<button data-type="previous" class="b3-button b3-button--outline">${window.siyuan.languages.previous}</button>
<span data-flashcard-count class="fn__flex-shrink" aria-live="polite"></span>
<button data-type="next" class="b3-button b3-button--outline">${window.siyuan.languages.next}</button>
</div>
${pending ? '<div data-pending-note class="card__v2-edit-later-note card__v2-preview-note ft__on-surface fn__none"></div>' : ""}
<div class="protyle-breadcrumb card__v2-session-breadcrumb${draft ? " fn__none" : ""}">
<div data-flashcard-path class="protyle-breadcrumb__bar protyle-breadcrumb__bar--nowrap"></div>
</div>
<div class="card__block fn__flex-1 card__v2-session-content" aria-busy="true">
<div data-flashcard-context class="card__v2-context ft__on-surface fn__none"></div>
<div class="protyle-wysiwyg" contenteditable="false" data-flashcard-front></div>
<div class="fn__none" data-flashcard-answer><div class="fn__hr"></div><div class="protyle-wysiwyg" contenteditable="false"></div></div>
</div>
<div data-flashcard-action="reveal" class="card__v2-preview-actions">
${draft ? `<button data-type="back" class="b3-button b3-button--outline">${window.siyuan.languages.back}</button>` : ""}
${pending ? `<button data-type="edit-source" class="b3-button b3-button--outline" disabled>${lang.edit}</button>
<button data-type="edit-pending" class="b3-button b3-button--outline" disabled>${lang.flashcardEditLaterComplete}</button>` :
        `<button data-type="reset" class="b3-button b3-button--outline">${lang.refresh}</button>`}
<button data-type="show" class="b3-button b3-button--text" disabled>${window.siyuan.languages.cardShowAnswer}</button>
<button data-type="retry" class="b3-button b3-button--text fn__none">${window.siyuan.languages.retry}</button>
</div>
<div data-flashcard-action="ratings" class="fn__none"></div>
<div data-flashcard-action="finish" class="fn__none"></div></div>`,
    });
    bindFlashcardSourcePath(window.siyuan.ws.app, dialog.element);
    const show = dialog.element.querySelector<HTMLButtonElement>('[data-type="show"]');
    const retry = dialog.element.querySelector<HTMLButtonElement>('[data-type="retry"]');
    const note = dialog.element.querySelector<HTMLElement>("[data-pending-note]");
    const edit = dialog.element.querySelector<HTMLButtonElement>('[data-type="edit-source"]');
    const complete = dialog.element.querySelector<HTMLButtonElement>('[data-type="edit-pending"]');
    const advance = () => {
        changed = true;
        cardIDs.splice(index, 1);
        if (!cardIDs.length) {
            dialog.destroy();
            return;
        }
        index = Math.min(index, cardIDs.length - 1);
        load();
    };
    const load = () => {
        const request = ++generation;
        const isCurrent = () => request === generation && dialog.element.isConnected;
        if (pending) {
            note.textContent = "";
            note.classList.add("fn__none");
            edit.disabled = complete.disabled = true;
        }
        rendered?.revealController?.destroy?.();
        rendered?.playbackController.cancel();
        rendered = undefined;
        show.disabled = true;
        show.classList.remove("fn__none");
        retry.classList.add("fn__none");
        dialog.element.querySelector('[data-flashcard-action="reveal"]').classList.remove("fn__none");
        dialog.element.querySelector("[data-flashcard-count]").textContent = `${index + 1} / ${cardIDs.length}`;
        dialog.element.querySelector<HTMLButtonElement>('[data-type="previous"]').disabled = index === 0;
        dialog.element.querySelector<HTMLButtonElement>('[data-type="next"]').disabled = index === cardIDs.length - 1;
        dialog.element.querySelector("[data-flashcard-front]").textContent = "";
        dialog.element.querySelector("[data-flashcard-answer]").classList.add("fn__none");
        renderFlashcardV2Card(dialog, {cardID: cardIDs[index]}, isCurrent, (result) => {
            rendered = result;
            if (pending) {
                // 管理列表打开后其他窗口可能已经完成了这张卡片，按最新状态跳过。
                const current = result.model.card.editLater;
                if (!current) {
                    advance();
                    return;
                }
                note.textContent = current.note;
                note.classList.toggle("fn__none", !current.note);
                edit.disabled = !result.sourceBlockID || window.siyuan.config.readonly;
                complete.disabled = window.siyuan.config.readonly;
            }
            setReviewActionsEnabled(dialog, true);
            dialog.element.querySelector('[data-flashcard-action="reveal"]').classList.remove("fn__none");
        }, () => {
            dialog.element.querySelector(".card__block").setAttribute("aria-busy", "false");
            dialog.element.querySelector("[data-flashcard-front]").textContent = window.siyuan.languages.flashcardLoadFailed;
            show.classList.add("fn__none");
            retry.classList.remove("fn__none");
        }, {preview: true, draft: draft ? {model: draft.models[index], doms: draft.doms} : undefined});
    };
    dialog.element.addEventListener("click", (event) => {
        const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-type]");
        if (!button || button.disabled) {
            return;
        }
        if (pending && rendered && !window.siyuan.config.readonly) {
            const request = generation;
            const current = () => request === generation && dialog.element.isConnected;
            if (button === edit && rendered.sourceBlockID) {
                openFlashcardV2SourceEditor(window.siyuan.ws.app, rendered.sourceBlockID, () => {
                    if (!current()) { return; }
                    changed = true;
                    load();
                }, false, rendered.model, true);
                return;
            }
            if (button === complete) {
                void openFlashcardV2EditLater(cardIDs[index], updated => {
                    changed = true;
                    if (updated) { load(); } else { advance(); }
                }, current);
                return;
            }
        }
        if (draft && button.dataset.type === "back") {
            dialog.destroy();
            return;
        }
        if (button.dataset.type === "show" && rendered) {
            if (rendered.revealController?.revealNext() ?? true) {
                checkFlashcardV2Answer(() => rendered.pluginAnswerController?.check() ??
                    rendered.choiceController?.check() ?? rendered.typedAnswerController?.check(),
                () => showMessage(window.siyuan.languages.flashcardAnswerCheckFailed, 6000, "error"));
                showFlashcardAnswer(dialog.element.querySelector(".card__block"));
                dialog.element.querySelector("[data-flashcard-answer]").classList.remove("fn__none");
                rendered.unlockSourcePath?.();
                show.disabled = true;
            }
        } else if (["previous", "next", "reset", "retry"].includes(button.dataset.type)) {
            index += button.dataset.type === "previous" ? -1 : button.dataset.type === "next" ? 1 : 0;
            load();
        }
    });
    load();
};

export const openFlashcardV2SourceEditor = (app: App, blockID: string, callback: () => void, locate = false,
    model?: Pick<IFlashcardV2RenderModel, "references" | "schema">, focusEditor = false) => {
    const lang = window.siyuan.languages;
    const blocks = new Map<string, string>();
    const fields = new Map(model?.schema?.fields.map(field => [field.id, field.name]));
    for (const ref of (model?.references || []).filter(ref => ref.entityType === "block").sort((a, b) => a.sort - b.sort)) {
        if (blocks.has(ref.entityID)) { continue; }
        const label = ref.role === "front" || ref.role === "question" ? lang.flashcardQuestion :
            ref.role === "back" || ref.role.startsWith("answer:") ? lang.flashcardManagementAnswer : lang.contentBlock;
        const name = ref.role === "container" ? lang.flashcardCardSource : ref.role === "field" && fields.get(ref.fieldID);
        blocks.set(ref.entityID, name || `${label} ${blocks.size + 1}`);
    }
    if (!blocks.size) { blocks.set(blockID, lang.contentBlock); }
    const multiple = blocks.size > 1;
    const mobile = isMobile();
    const saves = new Map<Protyle, ReturnType<typeof registerEditorSave>>();
    let saving = false;
    let saved = false;
    const dialog = new Dialog({
        titleIcon: "iconEdit",
        title: lang.edit,
        width: mobile ? "100vw" : "80vw",
        height: mobile ? "100dvh" : "78vh",
        content: `<div class="card__v2-source-editor">${Array.from(blocks.values(), label =>
            (multiple ? `<div class="card__v2-source-label ft__smaller ft__breakword">${escapeHtml(label)}</div>` : "") +
            '<div class="card__v2-source-editor-body"></div>').join("")}</div>`,
        beforeClose: () => {
            if (saved) { return true; }
            if (saving) { return false; }
            const editors = Array.from(saves.keys());
            if (editors.some(editor => editor.isUploading())) {
                showMessage(lang.uploading);
                return false;
            }
            saving = true;
            dialog.element.inert = true;
            void (async () => {
                try {
                    for (const editor of editors) {
                        if (mobile) {
                            await flushMobileSecondaryEditor(editor);
                        } else {
                            await flushSecondaryEditorSave(editor, saves.get(editor), () => dialog.element.isConnected);
                        }
                    }
                    saved = true;
                    dialog.destroy();
                } catch (error) {
                    console.error("Flashcard source save failed", error);
                    showMessage(lang.settingsPendingSaveError);
                    dialog.element.inert = false;
                } finally {
                    saving = false;
                }
            })();
            return false;
        },
        destroyCallback: () => {
            for (const [editor, save] of saves) {
                if (mobile) { unregisterMobileSecondaryEditor(editor); }
                save?.dispose();
                editor.destroy();
            }
            callback();
        },
        resizeCallback: () => saves.forEach((_save, editor) => editor.resize()),
    });
    bindFlashcardV2EditorSaveKey(dialog.element, () => dialog.destroy());
    dialog.element.dataset.flashcardSourceEditor = "";
    dialog.editors = {};
    const ids = Array.from(blocks.keys());
    dialog.element.querySelectorAll<HTMLElement>(".card__v2-source-editor-body").forEach((body, index) => {
        const id = ids[index];
        const action: TProtyleAction[] = [Constants.CB_GET_ALL];
        if ((locate || focusEditor) && id === (blocks.has(blockID) ? blockID : ids[0])) {
            action.push(Constants.CB_GET_FOCUS);
            if (locate) { action.push(Constants.CB_GET_SCROLL); }
        }
        const editor = new Protyle(app, body, {
            blockId: id,
            action,
            render: {background: !multiple, breadcrumbDocName: true, gutter: true, title: !multiple, scroll: !multiple},
            typewriterMode: false,
        });
        dialog.editors[id] = editor;
        saves.set(editor, mobile ? undefined : registerEditorSave(editor.protyle));
        if (mobile) { registerMobileSecondaryEditor(editor, () => dialog.destroy()); }
        editor.resize();
    });
};

export const openFlashcardV2ReviewSession = (app: App, reviewSetID: string, name: string,
    options: IFlashcardV2ReviewSessionOptions = {reviewMode: "normal"}, mount?: IFlashcardSessionMount,
    onTabOpened?: () => void, transfer?: IFlashcardV2SessionTransfer, onOpenFailed?: () => void) => {
    if (mount?.signal.aborted) {
        return;
    }
    const resume = !transfer && options.resumeSessionID ? availableFlashcardV2ReviewResume() : undefined;
    if (options.resumeSessionID && !transfer && resume?.sessionID !== options.resumeSessionID) {
        showMessage(window.siyuan.languages.flashcardLoadFailed);
        if (mount) { queueMicrotask(mount.close); }
        return;
    }
    if (!mount && openFlashcardReviewTab(app, reviewSetID, name, options, onTabOpened)) {
        return;
    }
    const existing = !mount && window.siyuan.dialogs.find((item) =>
        item.element.getAttribute("data-key") === Constants.DIALOG_OPENCARD ||
        item.element.hasAttribute("data-flashcard-v2-review"));
    if (existing) {
        existing.destroy();
        return;
    }
    if (!mount && flashcardV2ReviewOpening) {
        return;
    }
    if (!mount) {
        flashcardV2ReviewOpening = true;
    }
    const mobile = mount?.dialog?.mobile ?? ((!mount || mount.embedded) && isMobile());
    const reinforcement = options.reviewMode === "reinforcement";
    const mobileSheet = mobile ? {initiallyExpanded: true} : undefined;
    const releaseOpening = () => {
        if (!mount) {
            flashcardV2ReviewOpening = false;
        }
    };
    const sessionID = transfer?.sessionID || resume?.sessionID || genUUID();
    const resumeReservation = resume && trackOpenFlashcardV2Review(sessionID);
    const now = Date.now();
    let sessionStarted = false;
    const onSessionReady = (response?: {data: FlashcardV2StudyQueueResult}) => {
        const total = response?.data?.session?.reinforcementTotal;
        const loaded = response?.data?.sessionCards?.length;
        if (total > loaded && !mount?.signal.aborted) {
            showMessage(window.siyuan.languages.flashcardReinforcementTruncated
                .replace("${loaded}", loaded.toLocaleString()).replace("${total}", total.toLocaleString()), 8000);
        }
        if (response?.data?.migrationLimitConflict && !mount?.signal.aborted) {
            showMessage(sessionConflictMessage(window.siyuan.languages.flashcardMigrationLimitConflict), 8000);
        }
        const initiallyLimited = Boolean(response?.data?.presetDailyLimited);
        const conflictBlocked = Boolean(response?.data?.conflictBlocked);
        sessionStarted = true;
        const renderQueue = (queue: IFlashcardV2SessionQueueCard[]) => {
            if (!transfer && !resume) {
                emitFlashcardV2Lifecycle(app, "flashcard-review-session-started", {
                    sessionID,
                    reviewSetID,
                    reviewMode: options.reviewMode,
                    cardCount: queue.length,
                });
            }
            if (mount?.signal.aborted) {
                if (!resume) { void finishSession(sessionID, "abandoned"); }
                resumeReservation?.();
                return;
            }
            let dailyLimitNotified = false;
            const queueHasDailyLimit = () => initiallyLimited || queue.some(item => item.sessionCard.skipReason === "preset-daily-limit");
            const notifyDailyLimit = () => {
                if (!dailyLimitNotified && queueHasDailyLimit()) {
                    showMessage(window.siyuan.languages.flashcardPresetDailyLimited, 6000);
                    dailyLimitNotified = true;
                }
            };
            if (queue.length === 0) {
                resumeReservation?.();
                let completionShown = false;
                void finishSession(sessionID, "completed", () => {
                    completionShown = true;
                    clearFlashcardV2ReviewResume(sessionID);
                    emitFlashcardV2Lifecycle(app, "flashcard-review-session-ended", {
                        sessionID,
                        reviewSetID,
                        reviewMode: options.reviewMode,
                        status: "completed",
                    });
                    if (mount?.signal.aborted) {
                        return;
                    }
                    const completionProbe = new AbortController();
                    const completionDialog = createSessionSurface({
                        title: escapeHtml(name),
                        mobileSheet,
                        width: "520px",
                        content: `<div class="b3-dialog__content card__empty card__empty--space card__v2-completion">${sessionCompletionContent(options.reviewMode, {presetDailyLimited: initiallyLimited, conflictBlocked})}</div>`,
                        destroyCallback: () => completionProbe.abort(),
                    }, mount, true);
                    completionDialog.element.setAttribute("data-flashcard-v2-review", "");
                    updatePendingEditCount(completionDialog.element);
                    if (!reinforcement && !window.siyuan.config.readonly) {
                        const currentMount = mount ?? completionDialog.dialogMount;
                        void flashcardV2ReinforcementAvailability(reviewSetID, options, completionProbe.signal).then(availability => {
                            if (!availability || completionProbe.signal.aborted) { return; }
                            const actions = completionDialog.element.querySelector(".card__v2-completion-actions");
                            const button = document.createElement("button");
                            button.type = "button";
                            button.dataset.type = "reinforce-scope";
                            button.className = "b3-button b3-button--outline b3-button--wrap";
                            button.textContent = window.siyuan.languages.flashcardReinforceCurrentScope;
                            actions.prepend(button);
                            if (availability === "inactive") {
                                const tip = document.createElement("span");
                                tip.className = "ft__on-surface card__v2-completion-tip";
                                tip.textContent = window.siyuan.languages.flashcardReinforceInactiveTip;
                                actions.before(tip);
                            }
                            button.addEventListener("click", () => {
                                if (window.siyuan.config.readonly) { return; }
                                openFlashcardV2ReviewConfig(window.siyuan.languages.flashcardReinforceCurrentScope,
                                    "reinforcement", settings => {
                                        if (currentMount.signal.aborted || window.siyuan.config.readonly) { return; }
                                        button.disabled = true;
                                        openFlashcardV2ReviewSession(app, reviewSetID, name, {
                                            ...options, ...settings, resumeSessionID: undefined,
                                        }, currentMount, undefined, undefined, () => { button.disabled = false; });
                                    }, undefined, "reinforcementOnly");
                            });
                        }).catch(error => {
                            if (!completionProbe.signal.aborted) { console.error("Checking flashcard scope failed", error); }
                        });
                    }
                    completionDialog.element.querySelector('[data-type="finish"]').addEventListener("click", () =>
                        completionDialog.destroy());
                    completionDialog.element.querySelector('[data-type="pending-edits"]').addEventListener("click", () => {
                        if (completionDialog.mount) {
                            openPendingEditList();
                        } else {
                            completionDialog.dispose(openPendingEditList);
                        }
                    });
                    releaseOpening();
                }).then(() => {
                    if (!completionShown) {
                        releaseOpening();
                    }
                });
                return;
            }
            notifyDailyLimit();
            // 卡片在学习和重学时会改变排期状态，分项进度沿用会话开始时的分类。
            const initialNewCardIDs = new Set(transfer?.initialNewCardIDs ?? resume?.initialNewCardIDs ?? queue
                .filter(item => item.reviewState.state === "new").map(item => item.card.id));
            const reviewProgress = (currentIndex = -1) => flashcardV2QueueBreakdown(queue, initialNewCardIDs, currentIndex, reinforcement);
            const resumeSelection = resume && selectFlashcardV2Resume(queue, Date.now(), resume, reinforcement);
            let index = transfer?.index ?? (resumeSelection ?
                resumeSelection.index < 0 ? queue.length : resumeSelection.index : 0);
            let shownAt = performance.now();
            let revealController: IFlashcardV2RevealController | undefined;
            let typedAnswerController: IFlashcardV2TypedAnswerController | undefined;
            let choiceController: IFlashcardV2ChoiceController | undefined;
            let pluginAnswerController: IFlashcardV2PluginAnswerController | undefined;
            let answerResult: unknown;
            let sourceBlockID: string | undefined;
            let sourcePanel: BlockPanel | undefined;
            let singleBlockSource = false;
            let inlineSource: HTMLElement | undefined;
            let revealedSources = new Map<HTMLElement, string>();
            let unlockSourcePath: (() => void) | undefined;
            let playbackController: IFlashcardV2PlaybackController | undefined;
            let currentModel: IFlashcardV2RenderModel | undefined;
            let pluginEdit: (() => Promise<void>) | undefined;
            let sessionFinished = false;
            let requestPending = false;
            let retryManagedSkip: (() => void) | undefined;
            let renderPending = true;
            let completedPending = false;
            let waitingTimer: number | undefined;
            let waitingForLearning = false;
            let closeWaitingActivity: (() => void) | undefined;
            let closeManagementActivity: (() => void) | undefined;
            let managementVisited = false;
            let managementOpening = false;
            const managementLifecycle = new AbortController();
            const clearWaiting = () => {
                window.clearInterval(waitingTimer);
                waitingTimer = undefined;
            };
            const reviewHistory = [...(transfer?.reviewHistory ?? resume?.reviewHistory ?? [])];
            let undoRequest: {operationID: string, reviewEventID: string, cardID: string, undoneAt: number};
            let reviewDisposed = false;
            let pendingReviewWrite: Promise<unknown>;
            const trackReviewWrite = <T>(operation: Promise<T>) => {
                const pending = operation.finally(() => {
                    if (pendingReviewWrite === pending) { pendingReviewWrite = undefined; }
                });
                pendingReviewWrite = pending;
                return pending;
            };
            let transferredAnswer = transfer?.answer;
            let restoringAnswer = false;
            let reveals = 0;
            const weakCards = new FlashcardV2WeakCards();
            (transfer?.ratings ?? resume?.ratings)?.forEach(([id, rating]) => weakCards.record(id, rating));
            const deferredCardIDs = transfer?.deferredCardIDs || [...(resume?.deferredCardIDs || [])];
            const checkpointOptions = {...options};
            delete checkpointOptions.resumeSessionID;
            let replacement: {checkpoint: IFlashcardV2ReviewResume} | undefined;
            const bookmarkReview = (takeOwnership = false, keepCard = true) => {
                if (sessionFinished || mount?.embedded) { return false; }
                const previous = readFlashcardV2ReviewResume();
                const checkpoint: IFlashcardV2ReviewResume = {
                    version: 1, sessionID, reviewSetID, name, options: checkpointOptions,
                    cardID: keepCard ? queue[index]?.card.id : undefined,
                    learningAhead: keepCard && Boolean(queue[index] && canLearnFlashcardV2Ahead(queue[index], Date.now())),
                    initialNewCardIDs: [...initialNewCardIDs],
                    deferredCardIDs: [...deferredCardIDs], ratings: weakCards.snapshot(), reviewHistory: [...reviewHistory],
                };
                if (replacement) {
                    replacement.checkpoint = checkpoint;
                    return true;
                }
                if (previous && previous.sessionID !== sessionID) {
                    if (!takeOwnership || isFlashcardV2ReviewOpen(previous.sessionID)) { return false; }
                    const pending = {checkpoint};
                    replacement = pending;
                    void abandonFlashcardV2ReviewResume(app, previous).then((abandoned) => {
                        replacement = undefined;
                        const saved = readFlashcardV2ReviewResume();
                        if (!completedPending && !sessionEndEmitted && abandoned && saved?.sessionID === previous.sessionID) {
                            saveFlashcardV2ReviewResume(pending.checkpoint);
                            if (sessionFinished) { notifyFlashcardV2ReviewChange("flashcard-review-paused"); }
                        } else {
                            if (abandoned) { clearFlashcardV2ReviewResume(previous.sessionID); }
                            if (sessionFinished && !completedPending && !sessionEndEmitted) {
                                void finishSession(sessionID, "abandoned", () => emitSessionEnded("abandoned"));
                            }
                        }
                    });
                    return true;
                }
                saveFlashcardV2ReviewResume(checkpoint);
                return true;
            };
            let renderGeneration = 0;
            let sessionEndEmitted = false;
            const flagDefinitions = new Map<number, string>();
            void fetchPost("/api/flashcard/listEntities", {
                entityType: "flagDefinition",
                options: {limit: 7, offset: 0},
            }, (response) => {
                response.data.entities.map((revision) => readFlashcardV2Revision(revision, isFlashcardV2Flag)).forEach((revision) => {
                    flagDefinitions.set(revision.payload.flag, revision.payload.name);
                });
            });
            const emitSessionEnded = (status: "completed" | "abandoned") => {
                if (sessionEndEmitted) {
                    return;
                }
                sessionEndEmitted = true;
                clearFlashcardV2ReviewResume(sessionID);
                emitFlashcardV2Lifecycle(app, "flashcard-review-session-ended", {
                    sessionID,
                    reviewSetID,
                    reviewMode: options.reviewMode,
                    status,
                });
            };
            const setMobileFullscreen = mobile ? mobileReviewFullscreen() : undefined;
            let restoreFullscreen: (() => void) | undefined;
            let dismissLeechNotice: (() => void) | undefined;
            const createReviewSurface = mobile || mount?.embedded ? createSessionSurface : createMovableSessionSurface;
            const releaseLiveReview = resumeReservation || trackOpenFlashcardV2Review(sessionID);
            const dialog = createReviewSurface({
                title: mobile ? undefined : name,
                mobileSheet: mobile ? {...mobileSheet,
                    beforeClose: () => getFlashcardV2InlineEditor(dialog.element)?.close(false) ?? true,
                } : undefined,
                positionId: Constants.DIALOG_OPENCARD,
                width: "min(80vw, 1024px)",
                height: "70vh",
                content: sessionContent(mobile, name, reinforcement, mount?.embedded, window.siyuan.config.flashcard.ratingButtonSize, Boolean(setMobileFullscreen)),
                beforeClose: mobile ? undefined : () => {
                    const editor = getFlashcardV2InlineEditor(dialog.element);
                    if (!editor) { return true; }
                    void editor.close(false).then(saved => {
                        if (saved && dialog.element.isConnected) { dialog.destroy(); }
                    });
                    return false;
                },
                destroyCallback: () => {
                    reviewDisposed = true;
                    managementLifecycle.abort();
                    closeManagementActivity?.();
                    closeWaitingActivity?.();
                    dismissLeechNotice?.();
                    destroyFlashcardV2Tabs(dialog.element);
                    getFlashcardV2InlineEditor(dialog.element)?.destroy();
                    sourcePanel?.destroy(false);
                    closeFlashcardPathPanels(dialog.element);
                    restoreFullscreen?.();
                    clearKeyboardTooltip();
                    reviewCounter?.destroy();
                    outline?.destroy();
                    clearWaiting();
                    renderGeneration++;
                    revealController?.destroy?.();
                    playbackController?.cancel();
                    const finish = () => {
                        releaseLiveReview();
                        if (sessionFinished) { return; }
                        if (completedPending) {
                            finishSession(sessionID, "completed", () => emitSessionEnded("completed"));
                        } else if (bookmarkReview()) {
                            notifyFlashcardV2ReviewChange("flashcard-review-paused");
                        } else {
                            void finishSession(sessionID, "abandoned", () => emitSessionEnded("abandoned"));
                        }
                        sessionFinished = true;
                    };
                    if (pendingReviewWrite) {
                        void pendingReviewWrite.then(finish, finish);
                    } else {
                        finish();
                    }
                },
            }, mount);
            bindFlashcardSourcePath(app, dialog.element);
            const clearKeyboardTooltip = bindKeyboardTooltips(dialog.element);
            const editSourceButton = dialog.element.querySelector<HTMLButtonElement>('[data-type="edit-source"]');
            const reviewCounter = bindFlashcardV2ReviewCounter(dialog.element, mobile,
                () => completedPending || sessionFinished ? undefined : queue[index]?.card.id);
            dialog.element.setAttribute("data-key", Constants.DIALOG_OPENCARD);
            dialog.element.setAttribute("data-flashcard-v2-review", "");
            if (mobile) {
                dialog.element.querySelector(".b3-dialog__container")?.setAttribute("aria-label", name);
            }
            const surface = dialog.element.querySelector<HTMLElement>(".card__v2-session");
            const inlineEditing = () => surface.classList.contains("card__v2-session--editing");
            const enableRevealedSources = () => {
                if (window.siyuan.config.readonly || inlineSource) { return; }
                revealedSources = revealedFlashcardSources(currentModel, surface);
                revealedSources.forEach((_id, element) => {
                    element.tabIndex = 0;
                    element.dataset.flashcardInlineSource = "";
                });
            };
            const enableInlineSource = () => {
                const occlusion = ".card__v2-occlusion";
                if (inlineSource && !window.siyuan.config.readonly &&
                    !inlineSource.matches(occlusion) && !inlineSource.querySelector(occlusion)) {
                    inlineSource.dataset.flashcardInlineSource = "";
                    inlineSource.tabIndex = 0;
                }
            };
            const fullscreen = surface.querySelector<HTMLButtonElement>('[data-type="review-fullscreen"]');
            const changeFullscreen = (enabled: boolean) => {
                if (fullscreen) {
                    if (setMobileFullscreen) {
                        setMobileFullscreen(enabled);
                        fullscreen.querySelector("use").setAttribute("xlink:href", enabled ? "#iconFullscreenExit" : "#iconFullscreen");
                    } else {
                        setFullscreen(surface, enabled, fullscreen);
                    }
                    fullscreen.setAttribute("aria-pressed", String(enabled));
                    fullscreen.setAttribute("aria-label", window.siyuan.languages[enabled ? "exitFullscreen" : "fullscreen"]);
                    restoreFullscreen = enabled ? () => changeFullscreen(false) : undefined;
                    resetFlashcardV2ImageViewport(surface);
                }
            };
            const imageReview: IFlashcardV2ImageReview = {
                openFullscreen: () => {
                    if (setMobileFullscreen || !fullscreen || surface.classList.contains("fullscreen")) { return false; }
                    changeFullscreen(true);
                    return true;
                },
            };
            fullscreen?.addEventListener("click", () => changeFullscreen(setMobileFullscreen ?
                !restoreFullscreen : !surface.classList.contains("fullscreen")));
            let outlineSourceOpen = false;
            const outline = bindWorkspaceReviewOutline(app, dialog.element, mobile, (blockID) => {
                if (inlineEditing() || outlineSourceOpen || sessionFinished || requestPending || renderPending ||
                    !dialog.element.isConnected || dialog.element.dataset.dialogClosing === "true") { return; }
                outlineSourceOpen = true;
                openFlashcardV2SourceEditor(app, blockID, () => {
                    outlineSourceOpen = false;
                    if (!sessionFinished && dialog.element.isConnected && dialog.element.dataset.dialogClosing !== "true") {
                        refreshCurrent();
                    }
                }, true);
            });
            releaseOpening();
            const undoButton = dialog.element.querySelector<HTMLButtonElement>("[data-flashcard-undo]");
            const updateUndoButton = () => {
                undoButton.disabled = !reviewHistory.length || requestPending || !!retryManagedSkip ||
                    sessionFinished || window.siyuan.config.readonly;
            };
            const invalidateUndo = (cardIDs: string[]) => {
                const affected = new Set(cardIDs);
                for (let i = reviewHistory.length - 1; i >= 0; i--) {
                    const entry = reviewHistory[i];
                    if (affected.has(entry.cardID) || entry.affectedSiblingIDs.some(id => affected.has(id))) {
                        reviewHistory.splice(0, i + 1);
                        break;
                    }
                }
                updateUndoButton();
            };
            invalidateUndo(queue.filter(item => item.undoBlocked).map(item => item.card.id));
            const canUseReviewActions = () => !inlineEditing() && !closeManagementActivity && !managementOpening &&
                canUseFlashcardV2ReviewActions({
                renderPending,
                requestPending,
                sessionFinished,
                index,
                queueLength: queue.length,
            });
            const flagIcon = dialog.element.querySelector<SVGElement>('[data-type="flag"] svg');
            const answerInputs = () => [...dialog.element.querySelectorAll<HTMLInputElement>(
                "input[data-anki-type-answer], input[data-flashcard-type-answer], input[data-flashcard-image-answer], [data-choice-option] input")];
            const acceptRendered = (rendered: IFlashcardV2RenderedCard) => {
                playbackController?.cancel();
                shownAt = rendered.shownAt;
                revealController = rendered.revealController;
                typedAnswerController = rendered.typedAnswerController;
                choiceController = rendered.choiceController;
                pluginAnswerController = rendered.pluginAnswerController;
                sourceBlockID = rendered.sourceBlockID;
                inlineSource = rendered.inlineSource;
                if (!rendered.requiresReveal) { enableInlineSource(); }
                setFlashcardLocateBlockID(dialog.element, sourceBlockID);
                outline.update(sourceBlockID);
                playbackController = rendered.playbackController;
                currentModel = rendered.model;
                if (!rendered.requiresReveal) { enableRevealedSources(); }
                queue[index].card.flag = rendered.model.card.flag ?? queue[index].card.flag;
                setFlashcardV2FlagIcon(flagIcon, queue[index].card.flag);
                pluginEdit = rendered.pluginEdit;
                singleBlockSource = !pluginEdit && !currentModel.source.pluginNamespace && !!sourceBlockID &&
                    new Set(currentModel.references.filter(reference => reference.entityType === "block")
                        .map(reference => reference.entityID)).size === 1;
                unlockSourcePath = rendered.unlockSourcePath;
                editSourceButton.disabled = !sourceBlockID || rendered.requiresReveal || window.siyuan.config.readonly;
                answerResult = undefined;
                renderPending = false;
                setReviewActionsEnabled(dialog, true);
                emitFlashcardV2Lifecycle(app, "flashcard-review-card-shown", {
                    cardID: rendered.model.card.id,
                    sourceID: rendered.model.card.sourceID,
                    sourceType: rendered.model.source.sourceType,
                    sessionID,
                    reviewSetID,
                    reviewMode: options.reviewMode,
                    face: "front",
                });
                if (transferredAnswer) {
                    const saved = transferredAnswer;
                    transferredAnswer = undefined;
                    const inputs = answerInputs();
                    for (const [index, input] of inputs.entries()) {
                        if (saved.values[index]) {
                            input.value = saved.values[index].value;
                            input.checked = saved.values[index].checked;
                        }
                    }
                    restoringAnswer = true;
                    for (let step = 0; step < saved.reveals; step++) {
                        if (reveal()) { break; }
                    }
                    restoringAnswer = false;
                }
            };
            const renderCurrent = () => {
                waitingForLearning = false;
                reveals = 0;
                const deferred = deferredCardIDs.indexOf(queue[index].card.id);
                if (deferred >= 0) {
                    deferredCardIDs.splice(deferred, 1);
                }
                bookmarkReview();
                clearWaiting();
                completedPending = false;
                surface.classList.remove("card__v2-session--complete");
                reviewCounter.update(reviewProgress(index));
                const generation = ++renderGeneration;
                outline.update();
                setFlashcardLocateBlockID(dialog.element);
                renderPending = true;
                revealController?.destroy?.();
                revealController = undefined;
                typedAnswerController = undefined;
                choiceController = undefined;
                pluginAnswerController = undefined;
                sourceBlockID = undefined;
                revealedSources.clear();
                if (inlineSource) {
                    delete inlineSource.dataset.flashcardInlineSource;
                    inlineSource.removeAttribute("tabindex");
                    inlineSource = undefined;
                }
                singleBlockSource = false;
                unlockSourcePath = undefined;
                editSourceButton.disabled = true;
                currentModel = undefined;
                pluginEdit = undefined;
                answerResult = undefined;
                renderSessionCard(dialog, queue, index, options.reviewMode === "normal",
                    () => !sessionFinished && generation === renderGeneration, acceptRendered, () => {
                        if (requestPending || sessionFinished || generation !== renderGeneration) {
                            return;
                        }
                        requestPending = true;
                        skipManagedSessionCards([queue[index].card.id], "unavailable");
                    }, imageReview);
            };
            const refreshCurrent = () => {
                if (!sessionFinished && index < queue.length) {
                    renderCurrent();
                }
            };
            const refreshEditedSource = (generation: number) => {
                if (!sessionFinished && !requestPending && generation === renderGeneration &&
                    dialog.element.isConnected && dialog.element.dataset.dialogClosing !== "true") {
                    transferredAnswer = {reveals, values: answerInputs().map(({value, checked}) => ({value, checked}))};
                    refreshCurrent();
                }
            };
            const startInlineEdit = (source = inlineSource) => {
                const id = source === inlineSource ? sourceBlockID : revealedSources.get(source);
                if (!id || !source?.hasAttribute("data-flashcard-inline-source") || !canUseReviewActions() ||
                    window.siyuan.config.readonly || outlineSourceOpen || sourcePanel) {
                    return false;
                }
                const generation = renderGeneration;
                closeFlashcardPathPanels(dialog.element);
                playbackController?.cancel();
                openFlashcardV2InlineEditor({
                    app, surface, blockID: id, documentTitle: !!source.querySelector(":scope > [data-document-title]"),
                    mobile, registerEditor: dialog.registerEditor,
                    resume: () => {
                        refreshEditedSource(generation);
                        dialog.element.focus({preventScroll: true});
                    },
                });
                return true;
            };
            const showCompletion = (waiting?: {due: number, canLearnAhead: boolean}) => {
                closeFlashcardPathPanels(dialog.element);
                outline.update();
                clearWaiting();
                renderGeneration++;
                setFlashcardLocateBlockID(dialog.element);
                renderPending = Boolean(waiting);
                completedPending = !waiting;
                waitingForLearning = Boolean(waiting?.due);
                if (setMobileFullscreen) { restoreFullscreen?.(); }
                surface.classList.add("card__v2-session--complete");
                revealController?.destroy?.();
                setReviewActionsEnabled(dialog, true);
                reviewCounter.update(reviewProgress());
                const contentElement = dialog.element.querySelector(".card__block");
                contentElement.classList.add("card__v2-session-content--complete");
                const frontElement = contentElement.querySelector("[data-flashcard-front]");
                frontElement.classList.remove("card__v2-inline-layout");
                dialog.element.querySelector("[data-flashcard-toolbar]").classList.add("fn__none");
                dialog.element.querySelector("[data-flashcard-marks]")?.classList.add("fn__none");
                dialog.element.querySelector(".card__v2-session-breadcrumb").classList.add("fn__none");
                contentElement.querySelector("[data-flashcard-context]").classList.add("fn__none");
                frontElement.className = "card__empty card__empty--space card__v2-completion";
                const weakCount = reinforcement ? 0 : weakCards.cards(queue).length;
                const nextRound = !reinforcement && !window.siyuan.config.readonly && (waitingForLearning || completedPending);
                frontElement.innerHTML = waiting ?
                    `<div class="card__empty-icon">⏳</div><span data-flashcard-wait></span>
${sessionCompletionActions(waiting.due ? weakCount : 0, {waiting: true, early: waiting.canLearnAhead, nextRound})}` :
                    sessionCompletionContent(options.reviewMode, {weakCount, presetDailyLimited: queueHasDailyLimit(), nextRound});
                if (!waiting || waiting.due) { updatePendingEditCount(dialog.element, Boolean(waiting)); }
                contentElement.querySelector("[data-flashcard-answer]").classList.add("fn__none");
                dialog.element.querySelector('[data-flashcard-action="reveal"]').classList.add("fn__none");
                dialog.element.querySelector('[data-flashcard-action="ratings"]').classList.add("fn__none");
                dialog.element.querySelector('[data-flashcard-action="finish"]').classList.add("fn__none");
            };
            const selectQueue = (now: number) => reinforcement ? selectFlashcardV2Reinforcement(queue, deferredCardIDs) :
                selectFlashcardV2Queue(queue, now, deferredCardIDs);
            const nextCard = (requeuedCardID?: string) => {
                if (sessionFinished) {
                    return;
                }
                playbackController?.cancel();
                closeFlashcardPathPanels(dialog.element);
                const pathElement = dialog.element.querySelector("[data-flashcard-path]");
                pathElement.replaceChildren();
                clearWaiting();
                requestPending = true;
                renderPending = true;
                updateUndoButton();
                setReviewActionsEnabled(dialog, false);
                const generation = ++renderGeneration;
                const queueNow = Date.now();
                let refreshed = false;
                void fetchPost("/api/flashcard/getSessionQueue", {
                    sessionID, now: queueNow, ...flashcardV2ReviewDay(queueNow),
                }, (response) => {
                    if (sessionFinished || generation !== renderGeneration) {
                        return;
                    }
                    refreshed = true;
                    refreshFlashcardV2Queue(queue, response.data.cards as IFlashcardV2SessionQueueCard[]);
                    notifyDailyLimit();
                    requestPending = false;
                    updateUndoButton();
                    const selection = selectQueue(Date.now());
                    index = selection.index < 0 ? queue.length : selection.index;
                    if (index < queue.length) {
                        if (queue[index].card.id === requeuedCardID) {
                            showMessage(window.siyuan.languages.flashcardReinforcementRetry, 2000);
                        }
                        renderCurrent();
                    } else if (selection.nextDue) {
                        showWaiting(selection.nextDue);
                    } else {
                        showCompletion();
                    }
                }).finally(() => {
                    if (!refreshed && !sessionFinished && generation === renderGeneration) {
                        requestPending = false;
                        updateUndoButton();
                        showWaiting(0);
                    }
                });
            };
            const showWaiting = (due: number) => {
                index = queue.length;
                const checkedAt = Date.now();
                const canLearnAhead = Boolean(due) && !window.siyuan.config.readonly &&
                    selectFlashcardV2LearnAhead(queue, checkedAt) >= 0;
                showCompletion({due, canLearnAhead});
                bookmarkReview();
                const label = dialog.element.querySelector("[data-flashcard-wait]");
                const tick = () => {
                    const seconds = Math.max(0, Math.ceil((due - Date.now()) / 1000));
                    const time = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
                    label.textContent = due ? window.siyuan.languages.flashcardWaitingDue.replace("${time}", time) :
                        window.siyuan.languages.loading;
                    if (!requestPending && (due && seconds === 0 || Date.now() - checkedAt >= (due ? 30000 : 3000))) {
                        nextCard();
                    }
                };
                waitingTimer = window.setInterval(tick, 1000);
                tick();
            };
            const openWaitingActivity = (open: (mount: IFlashcardSessionMount) => void) => {
                if (!waitingForLearning || requestPending || closeWaitingActivity) { return; }
                clearWaiting();
                const controller = new AbortController();
                const activity = document.createElement("div");
                activity.className = "fn__flex-column fn__flex-1";
                activity.innerHTML = `<div class="b3-dialog__action"><button type="button" class="b3-button b3-button--outline">${window.siyuan.languages.continueReview1}</button></div>
<div class="fn__flex-column fn__flex-1" data-flashcard-waiting-activity></div>`;
                surface.after(activity);
                surface.classList.add("fn__none");
                const close = () => {
                    if (controller.signal.aborted) { return; }
                    closeWaitingActivity = undefined;
                    controller.abort();
                    activity.remove();
                    surface.classList.remove("fn__none");
                    if (!reviewDisposed) {
                        dialog.element.focus({preventScroll: true});
                        nextCard();
                    }
                };
                closeWaitingActivity = close;
                const back = activity.querySelector("button");
                back.addEventListener("click", close);
                back.focus();
                open({element: activity.querySelector("[data-flashcard-waiting-activity]"), signal: controller.signal,
                    close, embedded: true, registerEditor: dialog.registerEditor});
            };
            const refreshQueueAfterFailedReview = (reviewedIndex: number) => {
                if (sessionFinished || index !== reviewedIndex) {
                    requestPending = false;
                    return;
                }
                const queueNow = Date.now();
                const before = queue[reviewedIndex];
                let advanced = false;
                return fetchPost("/api/flashcard/getSessionQueue", {
                    sessionID, now: queueNow, ...flashcardV2ReviewDay(queueNow),
                }, (response) => {
                    if (sessionFinished || index !== reviewedIndex) {
                        return;
                    }
                    const refreshed = response.data.cards as IFlashcardV2SessionQueueCard[];
                    const current = refreshed.find((item) => item.card.id === before.card.id);
                    if (!current || current.sessionCard.status !== before.sessionCard.status ||
                        current.sessionCard.practiceAttempt !== before.sessionCard.practiceAttempt ||
                        current.reviewState.stateRevisionID !== before.reviewState.stateRevisionID ||
                        current.card.generationStatus !== "active" || before.repeatDue && !current.repeatDue) {
                        refreshFlashcardV2Queue(queue, refreshed);
                        requestPending = false;
                        invalidateUndo([before.card.id]);
                        advanced = true;
                        nextCard();
                    }
                }).finally(() => {
                    if (!advanced) {
                        requestPending = false;
                        updateUndoButton();
                    }
                });
            };
            const reveal = () => {
                if (!canUseReviewActions()) {
                    return;
                }
                const contentElement = dialog.element.querySelector(".card__block");
                const complete = revealController?.revealNext() ?? true;
                reveals++;
                if (complete) {
                    answerResult = checkFlashcardV2Answer(() => pluginAnswerController?.check() ??
                        choiceController?.check() ?? typedAnswerController?.check() ?? revealController?.checkedAnswers,
                    () => showMessage(window.siyuan.languages.flashcardAnswerCheckFailed, 6000, "error"));
                    showFlashcardAnswer(contentElement);
                    dialog.element.querySelector("[data-flashcard-answer]").classList.remove("fn__none");
                    unlockSourcePath?.();
                    editSourceButton.disabled = !sourceBlockID || window.siyuan.config.readonly;
                    enableInlineSource();
                    enableRevealedSources();
                    if (!restoringAnswer) {
                        playbackController?.activate("back");
                        emitFlashcardV2Lifecycle(app, "flashcard-review-answer-revealed", {
                            cardID: currentModel?.card.id,
                            sourceID: currentModel?.card.sourceID,
                            sourceType: currentModel?.source.sourceType,
                            sessionID,
                            reviewSetID,
                            reviewMode: options.reviewMode,
                            face: "back",
                        });
                    }
                }
                outline.reveal(complete);
                setActionsVisible(dialog, complete);
                return complete;
            };
            const updateManagedQueueCards = (data: {
                cards?: Record<string, IFlashcardV2SessionQueueCard["card"]>,
                states?: Record<string, IFlashcardV2SessionQueueCard["reviewState"]>
            }) => {
                queue.forEach((item) => {
                    if (data.cards?.[item.card.id]) {
                        item.card = data.cards[item.card.id];
                    }
                    if (data.states?.[item.card.id]) {
                        item.reviewState = data.states[item.card.id];
                    }
                });
            };
            const notifyLeech = (reviewed: IFlashcardV2SessionQueueCard, eventID: string, summary: string,
                tagged: boolean, suspended: boolean) => {
                const cardID = reviewed.card.id;
                const revision = reviewed.reviewState.stateRevisionID;
                const alive = () => !sessionFinished && dialog.element.isConnected && dialog.element.dataset.dialogClosing !== "true";
                const isCurrent = () => alive() && !window.siyuan.config.readonly && reviewHistory.at(-1)?.eventID === eventID &&
                    queue.find(item => item.card.id === cardID)?.reviewState.stateRevisionID === revision;
                const checkRevision = async () => {
                    if (!isCurrent()) { return false; }
                    const response = await fetchSyncPost("/api/flashcard/queryCards", {
                        query: {version: 1, root: {operator: "predicate", field: "cardID", comparator: "equal", value: cardID}},
                        options: {now: Date.now(), includeSuspended: true, includeBuried: true,
                            includePaused: true, includeConflicts: true, limit: 1},
                    });
                    return isCurrent() && response.code === 0 && response.data.cards.some(item =>
                        item.card.id === cardID && !item.hasUnresolvedConflict && item.reviewState.stateRevisionID === revision);
                };
                dismissLeechNotice = showFlashcardV2LeechNotice("flashcard-leech-" + eventID, {
                    summary, tagged, suspended, isCurrent,
                    editLater: async () => {
                        if (!await checkRevision()) { return; }
                        await openFlashcardV2EditLater(cardID, pending => {
                            const item = queue.find(candidate => candidate.card.id === cardID);
                            if (item) { item.card.editLater = pending; }
                            if (completedPending) { showCompletion(); }
                        }, isCurrent, {suspended, canSave: checkRevision, onClose: () => {
                            if (alive()) { dialog.element.focus({preventScroll: true}); }
                        }});
                    },
                    changeSuspension: async () => {
                        if (!isCurrent()) { return; }
                        const response = await fetchSyncPost("/api/flashcard/manageCards", {
                            operationID: genUUID(), cardIDs: [cardID], action: suspended ? "resume" : "suspend",
                            changedAt: Date.now(), expectedStateRevisions: {[cardID]: revision},
                        });
                        if (response.code === 0 && alive()) {
                            updateManagedQueueCards(response.data);
                            const item = queue.find(candidate => candidate.card.id === cardID);
                            if (item) { item.repeatDue = undefined; }
                            if (completedPending) { showCompletion(); }
                        }
                    },
                });
            };
            const skipManagedSessionCards = (cardIDs: string[], reason: string) => {
                const selected = new Set(cardIDs);
                const active = queue.filter((item) => selected.has(item.card.id) &&
                    (item.sessionCard.status === "queued" || item.sessionCard.status === "shown" || item.repeatDue));
                const requests = active.map(item => ({
                    operationID: genUUID(), sessionID, cardID: item.card.id,
                    status: "skipped" as const, skipReason: reason, updatedAt: Date.now(),
                }));
                const alive = () => !sessionFinished && dialog.element.isConnected &&
                    dialog.element.dataset.dialogClosing !== "true";
                if (!alive()) { return; }
                requestPending = true;
                const recovery = dialog.element.querySelector<HTMLElement>("[data-flashcard-skip-recovery]");
                const retry = recovery.querySelector<HTMLButtonElement>('[data-type="retry-skip"]');
                const controls = Array.from(dialog.element.querySelectorAll<HTMLButtonElement>(
                    '[data-type="more"], [data-type="edit-source"], [data-type="undo-review"]'))
                    .map(button => ({button, disabled: button.disabled}));
                controls.forEach(({button}) => { button.disabled = true; });
                let position = 0;
                let inFlight = false;
                const run = async () => {
                    if (inFlight || !alive()) { return; }
                    inFlight = true;
                    retry.disabled = true;
                    recovery.classList.add("fn__none");
                    setReviewActionsEnabled(dialog, false);
                    try {
                        while (position < active.length && alive()) {
                            let updated = false;
                            await fetchPost("/api/flashcard/updateSessionCard", requests[position], () => {
                                updated = true;
                            }, undefined, undefined, undefined, 30000);
                            if (!alive()) { return; }
                            if (!updated) { return; }
                            active[position].sessionCard.status = "skipped";
                            position++;
                        }
                        if (!alive()) { return; }
                        retryManagedSkip = undefined;
                        controls.forEach(({button, disabled}) => { button.disabled = disabled; });
                        requestPending = false;
                        invalidateUndo(cardIDs);
                        nextCard();
                    } catch (error) {
                        console.error("Flashcard session skip failed", error);
                    } finally {
                        inFlight = false;
                        if (alive() && position < active.length) {
                            dialog.element.querySelector(".card__block").setAttribute("aria-busy", "false");
                            recovery.classList.remove("fn__none");
                            retry.disabled = false;
                        }
                    }
                };
                retryManagedSkip = () => { void run(); };
                retryManagedSkip();
            };
            const manageAndSkip = (cardIDs: string[], action: string, values: Record<string, unknown>,
                reason: string) => {
                if (requestPending || sessionFinished || !dialog.element.isConnected ||
                    dialog.element.dataset.dialogClosing === "true") { return; }
                requestPending = true;
                let managed = false;
                void fetchPost("/api/flashcard/manageCards", {
                    operationID: genUUID(),
                    cardIDs,
                    action,
                    changedAt: Date.now(),
                    ...values,
                }, (response) => {
                    managed = true;
                    if (action === "remove") { notifyFlashcardV2ReviewChange("flashcard-review-card-removed"); }
                    if (sessionFinished || !dialog.element.isConnected ||
                        dialog.element.dataset.dialogClosing === "true") { return; }
                    updateManagedQueueCards(response.data);
                    skipManagedSessionCards(cardIDs, reason);
                }).catch(error => console.error("Flashcard management failed", error)).finally(() => {
                    if (!managed && !sessionFinished && dialog.element.isConnected &&
                        dialog.element.dataset.dialogClosing !== "true") {
                        requestPending = false;
                    }
                });
            };
            const manageWithoutSkipping = (cardIDs: string[], action: string, values: Record<string, unknown>) => {
                requestPending = true;
                let managed = false;
                void fetchPost("/api/flashcard/manageCards", {
                    operationID: genUUID(),
                    cardIDs,
                    action,
                    changedAt: Date.now(),
                    ...values,
                }, (response) => {
                    managed = true;
                    updateManagedQueueCards(response.data);
                    setFlashcardV2FlagIcon(flagIcon, queue[index]?.card.flag);
                    requestPending = false;
                    if (action !== "setFlag") {
                        invalidateUndo(cardIDs);
                    }
                }).catch(error => console.error("Flashcard management failed", error)).finally(() => {
                    if (!managed) {
                        requestPending = false;
                    }
                });
            };
            const currentFlagItems = (current: IFlashcardV2SessionQueueCard) =>
                flashcardV2FlagMenuItems(current.card.flag,
                    [...flagDefinitions].map(([flag, name]) => ({flag, name})), (flag) => {
                        if (canUseReviewActions() && queue[index].card.id === current.card.id) {
                            manageWithoutSkipping([current.card.id], "setFlag", {flag});
                        }
                    });
            const openCurrentFlagMenu = (button: HTMLElement) => {
                const current = queue[index];
                if (!isMobile()) {
                    hideTooltip();
                }
                toggleMenu({
                    target: button,
                    build: (_menu, session) => {
                        const menu = new Menu();
                        menu.element.classList.add("b3-menu--compact-icons");
                        currentFlagItems(current).forEach(item => menu.addItem(item));
                        if (isMobile()) {
                            session.show(() => menu.fullscreen());
                        } else {
                            const rect = button.getBoundingClientRect();
                            session.show(() => menu.open({x: rect.left, y: rect.bottom}));
                        }
                    },
                });
            };
            const queryCurrentCardTags = () => {
                const current = queue[index];
                const generation = renderGeneration;
                const canOpen = () => !sessionFinished && dialog.element.isConnected &&
                    dialog.element.dataset.dialogClosing !== "true" && renderGeneration === generation &&
                    queue[index]?.card.id === current.card.id;
                fetchPost("/api/flashcard/queryCards", {
                    query: {version: 1, root: {
                        operator: "predicate", field: "cardID", comparator: "equal", value: current.card.id,
                    }},
                    options: {
                        now: Date.now(), includeInactive: true, includeSuspended: true,
                        includeBuried: true, includePaused: true, includeConflicts: true, limit: 1,
                    },
                }, (response) => {
                    const result = response.data.cards?.[0];
                    if (!result || !canOpen()) {
                        return;
                    }
                    void import("./flashcardV2").then(({openFlashcardV2Tags}) => {
                        if (!canOpen()) {
                            return;
                        }
                        openFlashcardV2Tags("card", current.card.id, result.cardTagIDs || [],
                            () => notifyFlashcardV2ReviewChange("flashcard-review-tags-changed"), undefined,
                            result.sourceTagIDs || [], canOpen);
                    });
                });
            };
            const skipCurrent = () => {
                if (!canUseReviewActions()) { return; }
                requestPending = true;
                let skipped = false;
                void fetchPost("/api/flashcard/updateSessionCard", {
                    operationID: genUUID(),
                    sessionID,
                    cardID: queue[index].card.id,
                    status: "skipped",
                    skipReason: "user",
                    updatedAt: Date.now(),
                }, () => {
                    skipped = true;
                    queue[index].sessionCard.status = "skipped";
                    requestPending = false;
                    invalidateUndo([queue[index].card.id]);
                    nextCard();
                }).catch(error => console.error("Flashcard skip failed", error)).finally(() => {
                    if (!skipped) {
                        requestPending = false;
                    }
                });
            };
            const placementItems = (): IMenu[] => {
                const lang = window.siyuan.languages;
                const targets = [
                    {mode: "dialog", icon: "iconOpen", label: lang.flashcardOpenDialog},
                    {mode: "tab", icon: "iconOpen", label: lang.openInNewTab},
                    {mode: "right", icon: "iconLayoutRight", label: lang.insertRight},
                    {mode: "bottom", icon: "iconLayoutBottom", label: lang.insertBottom},
                    ...(!isBrowser() ? [{mode: "window", icon: "iconOpenWindow", label: lang.openByNewWindow} as const] : []),
                ] as const;
                return targets.map(({mode, icon, label}) => ({icon, label, disabled: mode === "dialog" && !dialog.mount,
                    click: () => {
                        if (movingReview || sessionFinished || requestPending || outlineSourceOpen) { return; }
                        restoreFullscreen?.();
                        const move = (target?: IFlashcardSessionMount) => {
                            const moved = dialog.move(target);
                            if (moved) { resetFlashcardV2ImageViewport(surface); }
                            return moved;
                        };
                        if (mode === "dialog") {
                            move();
                            return;
                        }
                        if (mode === "window") {
                            if (renderPending || completedPending || retryManagedSkip || !queue[index]) { return; }
                            requestPending = true;
                            const state: IFlashcardV2SessionTransfer = {
                                sessionID, queue, index, reviewHistory, deferredCardIDs, ratings: weakCards.snapshot(),
                                initialNewCardIDs: [...initialNewCardIDs],
                                answer: currentModel?.source.pluginNamespace ? undefined : {
                                    reveals, values: answerInputs().map(({value, checked}) => ({value, checked})),
                                },
                            };
                            void moveFlashcardReviewToWindow(reviewSetID, name, options, state, () => {
                                if (sessionFinished || !dialog.element.isConnected) { return; }
                                sessionFinished = true;
                                return dialog.destroy;
                            }).then(moved => {
                                if (!moved && dialog.element.isConnected) { showMessage(lang.flashcardLoadFailed); }
                            }).catch(error => {
                                console.error("Flashcard review window relocation failed", error);
                                if (dialog.element.isConnected) { showMessage(lang.flashcardLoadFailed); }
                            }).finally(() => { requestPending = false; });
                            return;
                        }
                        movingReview = true;
                        void moveFlashcardReviewToTab(app, reviewSetID, name, options, mode, move, dialog.mount)
                            .catch(error => console.error("Flashcard review relocation failed", error))
                            .finally(() => { movingReview = false; });
                    },
                }));
            };
            const editCurrentLater = () => {
                if (window.siyuan.config.readonly || !canUseReviewActions() || sourcePanel || outlineSourceOpen || inlineEditing()) { return; }
                const current = queue[index];
                const alive = () => !sessionFinished && dialog.element.isConnected && dialog.element.dataset.dialogClosing !== "true";
                const isCurrent = () => alive() && queue[index]?.card.id === current.card.id;
                requestPending = true;
                void openFlashcardV2EditLater(current.card.id, () => {
                    invalidateUndo([current.card.id]);
                    nextCard();
                }, isCurrent, {onClose: () => {
                    if (alive()) { dialog.element.focus({preventScroll: true}); }
                }, suspended: current.reviewState.suspended}).finally(() => { requestPending = false; });
            };
            const runCurrentCardAction = (current: IFlashcardV2SessionQueueCard, action: typeof flashcardV2CurrentCardShortcuts[number]) => {
                const canApply = () => canUseReviewActions() && !window.siyuan.config.readonly && dialog.element.isConnected &&
                    dialog.element.dataset.dialogClosing !== "true" && queue[index]?.card.id === current.card.id;
                if (!canApply()) { return; }
                const ids = [current.card.id];
                if (action === "flashcardBuryCurrent") {
                    if ((current.reviewState.buriedUntil || 0) > Date.now()) {
                        manageWithoutSkipping(ids, "unbury", {});
                    } else {
                        manageAndSkip(ids, "bury", {buriedUntil: nextLocalDay(Date.now()), reason: "user"}, "userBuried");
                    }
                    return;
                }
                if (action === "flashcardSuspendCurrent") {
                    if (current.reviewState.suspended) {
                        manageWithoutSkipping(ids, "resume", {});
                    } else {
                        manageAndSkip(ids, "suspend", {}, "userSuspended");
                    }
                    return;
                }
                const lang = window.siyuan.languages;
                if (action === "flashcardResetCurrent") {
                    confirmDialog({
                        titleIcon: "iconRestore",
                        title: lang.reset,
                        text: lang.resetCardTip.replace("${x}", "1"),
                        confirm: () => {
                            if (canApply()) { manageAndSkip(ids, "reset", {}, "userReset"); }
                        },
                    });
                    return;
                }
                confirmDialog({
                    title: lang.flashcardReviewRemoveCard,
                    text: `${escapeHtml(lang.selected)} 1`,
                    confirmLabel: lang.flashcardReviewRemoveCard,
                    isDelete: true,
                    confirm: () => {
                        if (canApply()) { manageAndSkip(ids, "remove", {}, "userRemoved"); }
                    },
                });
            };
            const manageSource = (current: IFlashcardV2SessionQueueCard, action: "bury" | "suspend" | "reset" | "remove", title: string) => {
                const isCurrent = () => !sessionFinished && !window.siyuan.config.readonly && dialog.element.isConnected &&
                    dialog.element.dataset.dialogClosing !== "true" && queue[index]?.card.id === current.card.id;
                if (!isCurrent() || requestPending) { return; }
                requestPending = true;
                let loaded = false;
                void fetchPost("/api/flashcard/queryCards", {
                    query: {version: 1, root: {operator: "predicate", field: "sourceID", comparator: "equal", value: current.card.sourceID}},
                    options: {now: Date.now(), includeInactive: true, includeSuspended: true, includeBuried: true, includePaused: true,
                        includeConflicts: true},
                }, ({data}: {data: QueryFlashcardsData}) => {
                    loaded = true;
                    requestPending = false;
                    if (!isCurrent()) { return; }
                    const lang = window.siyuan.languages;
                    const cards = data.cards.filter(({card}) => card.generationStatus !== "deleted");
                    if (cards.some(card => typeof card.hasUnresolvedConflict !== "boolean")) {
                        showMessage(lang.flashcardLoadFailed);
                        return;
                    }
                    const cardIDs = cards.filter(card => !card.hasUnresolvedConflict).map(({card}) => card.id);
                    const summary = lang.flashcardSourceActionCounts.replace("${affected}", String(cardIDs.length))
                        .replace("${skipped}", String(cards.length - cardIDs.length));
                    if (!cardIDs.length) {
                        showMessage(cards.length ? summary : lang.emptyContent);
                        return;
                    }
                    const reason = {bury: "sourceBuried", suspend: "sourceSuspended", reset: "sourceReset", remove: "sourceRemoved"}[action];
                    confirmDialog({
                        titleIcon: action === "remove" ? "iconTrashcan" : "iconRiffCard",
                        title, confirmLabel: title, isDelete: action === "remove",
                        text: escapeHtml(summary),
                        confirm: () => {
                            if (isCurrent() && !requestPending) {
                                manageAndSkip(cardIDs, action, action === "bury" ? {buriedUntil: nextLocalDay(Date.now()), reason: "user"} : {}, reason);
                            }
                        },
                    });
                }).finally(() => {
                    if (!loaded) { requestPending = false; }
                });
            };
            const currentCardSummary = (fallback: string) => {
                const front = dialog.element.querySelector<HTMLElement>("[data-flashcard-front]");
                const text = front?.innerText.replaceAll(Constants.ZWSP, "").replace(/\s+/g, " ").trim() ||
                    front?.querySelector("img")?.getAttribute("alt")?.trim() || fallback;
                const preview = Array.from(text);
                return preview.length > 100 ? preview.slice(0, 100).join("") + "..." : text;
            };
            const purgeReviewSource = async (current: IFlashcardV2SessionQueueCard) => {
                const generation = renderGeneration;
                const {sourceID} = current.card;
                const canPurge = () => canUseReviewActions() && !window.siyuan.config.readonly && !reviewDisposed &&
                    dialog.element.isConnected && dialog.element.dataset.dialogClosing !== "true" &&
                    generation === renderGeneration && queue[index]?.card.id === current.card.id;
                if (!canPurge()) { return; }
                const commit = async (purge: () => Promise<boolean>) => {
                    requestPending = true;
                    updateUndoButton();
                    let saved = false;
                    try {
                        saved = await purge();
                    } finally {
                        if (!saved) {
                            requestPending = false;
                            updateUndoButton();
                        }
                    }
                    if (!saved) { return false; }
                    // 内核已删除同源的会话记录，不能再向这些记录写入跳过状态。
                    const removed = queue.filter(item => item.card.sourceID === sourceID).map(item => item.card.id);
                    invalidateUndo(removed);
                    for (const id of removed) {
                        initialNewCardIDs.delete(id);
                        weakCards.restore(id);
                        const position = deferredCardIDs.indexOf(id);
                        if (position >= 0) { deferredCardIDs.splice(position, 1); }
                    }
                    queue = queue.filter(item => item.card.sourceID !== sourceID);
                    index = queue.length;
                    notifyFlashcardV2ReviewChange("flashcard-review-card-removed");
                    if (!reviewDisposed && !sessionFinished) { nextCard(); }
                    return true;
                };
                const title = currentCardSummary(sourceBlockID || sourceID);
                const {confirmFlashcardSourcePurge} = await import("./flashcardV2");
                await confirmFlashcardSourcePurge({
                    sourceID, title, status: "active",
                    signal: managementLifecycle.signal, canPurge,
                    onConfirm: purge => trackReviewWrite(commit(purge)),
                });
            };
            const setCurrentDue = () => {
                if (!canUseReviewActions() || window.siyuan.config.readonly) { return false; }
                const current = queue[index];
                openFlashcardV2Due([current.card.id], current.reviewState.due, () => {
                    if (sessionFinished || queue[index]?.card.id !== current.card.id) { return; }
                    requestPending = true;
                    skipManagedSessionCards([current.card.id], "dueChanged");
                });
                return true;
            };
            const syncAfterManagement = async () => {
                if (!managementVisited || closeManagementActivity || !canUseReviewActions() || reviewDisposed) { return; }
                managementVisited = false;
                requestPending = true;
                updateUndoButton();
                const checkedAt = Date.now();
                const current = queue[index];
                const answer = {reveals, values: answerInputs().map(({value, checked}) => ({value, checked}))};
                let refreshedCurrent = false;
                try {
                    const response = await fetchSyncPost("/api/flashcard/getSessionQueue", {
                        sessionID, now: checkedAt, ...flashcardV2ReviewDay(checkedAt),
                    }, undefined, true, managementLifecycle.signal);
                    if (response.code !== 0 || reviewDisposed) { return; }
                    const refreshed = response.data.cards as IFlashcardV2SessionQueueCard[];
                    const freshByID = new Map(refreshed.map(item => [item.card.id, item]));
                    const changed = queue.filter(item => {
                        const fresh = freshByID.get(item.card.id);
                        return !fresh || fresh.undoBlocked || item.reviewState.stateRevisionID !== fresh.reviewState.stateRevisionID ||
                            item.card.generationStatus !== fresh.card.generationStatus || item.card.updatedAt !== fresh.card.updatedAt ||
                            item.sessionCard.status !== fresh.sessionCard.status;
                    }).map(item => item.card.id);
                    refreshFlashcardV2Queue(queue, refreshed);
                    notifyDailyLimit();
                    requestPending = false;
                    invalidateUndo(changed);
                    if (queue[index]?.sessionCard.status === "skipped" ||
                        current.repeatDue && !queue[index].repeatDue) {
                        nextCard();
                    } else {
                        transferredAnswer = answer;
                        renderCurrent();
                    }
                    refreshedCurrent = true;
                } catch (error) {
                    if (!reviewDisposed) { console.error(error); }
                } finally {
                    if (!reviewDisposed && !refreshedCurrent) {
                        requestPending = false;
                        updateUndoButton();
                    }
                }
            };
            const openManagement = async (showQueue: boolean) => {
                if (!canUseReviewActions() || sourcePanel || outlineSourceOpen) { return; }
                managementOpening = true;
                const current = queue[index];
                const queueOrder = showQueue && !reinforcement;
                const context = {sessionID, cardID: current.card.id, sourceID: current.card.sourceID,
                    blockID: sourceBlockID, queue: showQueue, queueOrder,
                    queueCardIDs: queueOrder ? snapshotFlashcardV2Queue(queue, current.card.id, Date.now(), deferredCardIDs) :
                        queue.map(item => item.card.id),
                    hideAnswers: dialog.element.querySelector('[data-flashcard-action="ratings"]').classList.contains("fn__none")};
                try {
                    const {openFlashcardReviewManagement, openFlashcardReviewManagementTab} = await import("./flashcardV2");
                    if (reviewDisposed) { return; }
                    managementVisited = true;
                    if (dialog.mount && !mobile) {
                        if (isWindow()) {
                            const {openFlashcardManagementInMainWindow} = await import("./flashcardV2ManagementWindow");
                            if (await openFlashcardManagementInMainWindow(context)) { return; }
                        } else if (await openFlashcardReviewManagementTab(context)) {
                            return;
                        }
                    }
                    if (reviewDisposed) { return; }
                    const controller = new AbortController();
                    const lang = window.siyuan.languages;
                    const management = new AdaptiveDialog({titleIcon: "iconRiffCard", title: lang.flashcardManageCards, width: "min(1320px, 96vw)",
                        height: "min(960px, 94vh)", containerClassName: "card__dashboard-dialog",
                        mobileSheet: {initiallyExpanded: true}, content: "<div class=\"fn__flex-column fn__flex-1\" data-review-management></div>",
                        destroyCallback: () => {
                            controller.abort();
                            closeManagementActivity = undefined;
                            if (mobile) { surface.classList.remove("fn__none"); }
                            if (!reviewDisposed) {
                                dialog.element.focus({preventScroll: true});
                                void syncAfterManagement();
                            }
                        }});
                    closeManagementActivity = () => management.destroy();
                    if (mobile) {
                        restoreFullscreen?.();
                        surface.classList.add("fn__none");
                    }
                    openFlashcardReviewManagement(context, {element: management.element.querySelector("[data-review-management]"),
                        signal: controller.signal, close: closeManagementActivity,
                        setTitle: title => {
                            management.element.querySelector(".b3-dialog__header").innerHTML = renderDialogTitle(escapeHtml(title), "iconRiffCard");
                        }});
                } catch (error) {
                    if (!reviewDisposed) {
                        console.error(error);
                        showMessage(window.siyuan.languages.flashcardLoadFailed);
                    }
                } finally {
                    managementOpening = false;
                }
            };
            const openCurrentDecks = async () => {
                if (!canUseReviewActions() || window.siyuan.config.readonly) { return; }
                const cardID = queue[index].card.id;
                const generation = renderGeneration;
                const current = () => !reviewDisposed && !sessionFinished && generation === renderGeneration &&
                    dialog.element.dataset.dialogClosing !== "true" && queue[index]?.card.id === cardID;
                managementOpening = true;
                try {
                    const {openFlashcardV2CardDecks} = await import("./flashcardV2");
                    if (!current()) { return; }
                    const editor = await openFlashcardV2CardDecks(cardID, managementLifecycle.signal, current, changed => {
                        closeManagementActivity = undefined;
                        if (!current()) { return; }
                        managementVisited ||= changed;
                        dialog.element.focus({preventScroll: true});
                        void syncAfterManagement();
                    });
                    if (editor) { closeManagementActivity = () => editor.destroy(); }
                } catch {
                    if (current()) { showMessage(window.siyuan.languages.flashcardLoadFailed); }
                } finally {
                    managementOpening = false;
                }
            };
            const returnToReview = () => {
                if (document.hasFocus() && dialog.element.getClientRects().length > 0 &&
                    (dialog.mount || window.siyuan.dialogs.at(-1)?.element.contains(dialog.element))) {
                    void syncAfterManagement();
                }
            };
            onFlashcardReviewManagementChange(sessionID, managementLifecycle.signal, () => {
                managementVisited = true;
                returnToReview();
            });
            window.addEventListener("focus", returnToReview, {signal: managementLifecycle.signal});
            dialog.element.addEventListener("focusin", returnToReview, {signal: managementLifecycle.signal});
            if (mount) {
                const visibility = new MutationObserver(returnToReview);
                visibility.observe(mount.element, {attributes: true, attributeFilter: ["class", "hidden"]});
                managementLifecycle.signal.addEventListener("abort", () => visibility.disconnect(), {once: true});
            }
            const openCurrentManagementMenu = (button: HTMLElement, scheduling = false) => {
                const current = queue[index];
                toggleMenu({
                    target: button,
                    build: (_menu, session) => {
                        const menu = new Menu();
                        menu.element.classList.add("b3-menu--compact-icons");
                        const lang = window.siyuan.languages;
                        if (scheduling) {
                            menu.addItem({
                                id: "flashcardV2Skip",
                                icon: "iconForward",
                                label: lang.skip,
                                accelerator: "0 / X",
                                ...reviewActionTip(lang.skip, lang.flashcardReviewSkipTip),
                                click: skipCurrent,
                            });
                            menu.addItem({
                                id: "flashcardV2SetDue",
                                icon: "iconCalendar",
                                label: window.siyuan.languages.setDueTime,
                                accelerator: "U",
                                // 快捷键用 true 表示已处理，菜单会将它理解为保持打开。
                                click: () => void setCurrentDue(),
                            });
                            menu.addItem({id: "flashcardV2Reset", icon: "iconRefresh", label: lang.reset,
                                ...reviewActionTip(lang.reset, lang.flashcardReviewResetTip),
                                accelerator: window.siyuan.config.keymap.general.flashcardResetCurrent?.custom,
                                disabled: window.siyuan.config.readonly, click: () => runCurrentCardAction(current, "flashcardResetCurrent")});
                        } else {
                            menu.addItem({
                                id: "flashcardV2ReviewHistory",
                                icon: "iconHistory",
                                label: lang.flashcardReviewHistory,
                                click: () => {
                                    if (!sessionFinished && dialog.element.isConnected &&
                                        queue[index]?.card.id === current.card.id) {
                                        openFlashcardV2CardHistory(current.card.id);
                                    }
                                },
                            });
                            menu.addItem({label: lang.flashcardViewCurrentInManagement, icon: "iconList",
                                accelerator: "B", click: () => void openManagement(false)});
                            menu.addItem({label: lang.flashcardViewQueueInManagement, icon: "iconList",
                                click: () => void openManagement(true)});
                            menu.addSeparator();
                            const buried = (current.reviewState.buriedUntil || 0) > Date.now();
                            const buryLabel = buried ? lang.flashcardUnbury : lang.flashcardReviewBury;
                            menu.addItem({
                                id: "flashcardV2Bury",
                                icon: "iconClock",
                                label: buryLabel,
                                ...reviewActionTip(buryLabel, buried ? lang.flashcardReviewUnburyTip : lang.flashcardReviewBuryTip),
                                accelerator: window.siyuan.config.keymap.general.flashcardBuryCurrent?.custom,
                                disabled: window.siyuan.config.readonly,
                                click: () => runCurrentCardAction(current, "flashcardBuryCurrent"),
                            });
                            menu.addItem({id: "flashcardV2BurySource", label: lang.flashcardBurySource, icon: "iconClock",
                                disabled: window.siyuan.config.readonly, click: () => manageSource(current, "bury", lang.flashcardBurySource)});
                            const suspendLabel = current.reviewState.suspended ? lang.flashcardResumeReview : lang.flashcardReviewSuspend;
                            menu.addItem({
                                id: "flashcardV2Suspend",
                                icon: current.reviewState.suspended ? "iconPlayOutline" : "iconPause",
                                label: suspendLabel,
                                ...reviewActionTip(suspendLabel, current.reviewState.suspended ? lang.flashcardResumeReview : lang.flashcardReviewSuspendTip),
                                accelerator: window.siyuan.config.keymap.general.flashcardSuspendCurrent?.custom,
                                disabled: window.siyuan.config.readonly,
                                click: () => runCurrentCardAction(current, "flashcardSuspendCurrent"),
                            });
                            menu.addItem({id: "flashcardV2SuspendSource", label: lang.flashcardSuspendSource, icon: "iconPause",
                                disabled: window.siyuan.config.readonly, click: () => manageSource(current, "suspend", lang.flashcardSuspendSource)});
                            menu.addItem({id: "flashcardV2Reset", icon: "iconRefresh", label: lang.reset,
                                ...reviewActionTip(lang.reset, lang.flashcardReviewResetTip),
                                accelerator: window.siyuan.config.keymap.general.flashcardResetCurrent?.custom,
                                disabled: window.siyuan.config.readonly, click: () => runCurrentCardAction(current, "flashcardResetCurrent")});
                            menu.addItem({id: "flashcardV2ResetSource", label: lang.flashcardResetSource, icon: "iconRefresh",
                                disabled: window.siyuan.config.readonly, click: () => manageSource(current, "reset", lang.flashcardResetSource)});
                            menu.addSeparator();
                            menu.addItem({
                                id: "flashcardV2RemoveCard",
                                icon: "iconTrashcan",
                                label: lang.flashcardReviewRemoveCard,
                                ...reviewActionTip(lang.flashcardReviewRemoveCard, lang.flashcardReviewRemoveTip),
                                accelerator: window.siyuan.config.keymap.general.flashcardRemoveCurrent?.custom,
                                disabled: window.siyuan.config.readonly,
                                click: () => runCurrentCardAction(current, "flashcardRemoveCurrent"),
                            });
                            menu.addItem({id: "flashcardV2RemoveSourceCards", label: lang.flashcardRemoveSourceCards, icon: "iconTrashcan",
                                disabled: window.siyuan.config.readonly, click: () => manageSource(current, "remove", lang.flashcardRemoveSourceCards)});
                            menu.addItem({id: "flashcardV2RemoveSource", label: lang.flashcardRemoveSource, icon: "iconTrashcan",
                                disabled: window.siyuan.config.readonly, click: async () => {
                                    const canRemove = () => canUseReviewActions() && !window.siyuan.config.readonly &&
                                        dialog.element.isConnected && dialog.element.dataset.dialogClosing !== "true" &&
                                        queue[index]?.card.id === current.card.id;
                                    if (!canRemove()) { return; }
                                    const {confirmFlashcardSourceRemoval} = await import("./flashcardV2");
                                    await confirmFlashcardSourceRemoval(current.card.sourceID, () => {
                                        notifyFlashcardV2ReviewChange("flashcard-review-card-removed");
                                        if (!canRemove()) { return; }
                                        const siblings = queue.filter(item => item.card.sourceID === current.card.sourceID);
                                        skipManagedSessionCards(siblings.map(item => item.card.id), "sourceRemoved");
                                    }, undefined, canRemove);
                                }});
                            menu.addItem({id: "flashcardV2PurgeSource", label: lang.flashcardPurgeSource, icon: "iconTrashcan",
                                disabled: window.siyuan.config.readonly, click: () => purgeReviewSource(current)});
                            if (!dialog.mount && outline.available()) {
                                menu.addItem({
                                    id: "flashcardV2WorkspaceOutline",
                                    icon: "iconOutline",
                                    label: lang.outline,
                                    click: () => void outline.toggle(),
                                });
                            }
                        }
                        if (isMobile()) {
                            session.show(() => menu.fullscreen());
                        } else {
                            const rect = button.getBoundingClientRect();
                            session.show(() => menu.open({x: rect.left, y: rect.bottom}));
                        }
                    },
                });
            };
            const handleReviewShortcut = (shortcut: string, target?: HTMLElement) => {
                if (inlineEditing() || closeManagementActivity || managementOpening) { return false; }
                const action = getFlashcardV2ReviewShortcutAction(shortcut);
                if (closeWaitingActivity) { return false; }
                if (reinforcement && (action === "hard" || action === "easy")) { return true; }
                if (action === "setDue") { return setCurrentDue(); }
                if (action === "manage" && canUseReviewActions()) {
                    void openManagement(false);
                    return true;
                }
                if (action === "edit") {
                    if (editSourceButton.disabled || !canUseReviewActions()) { return false; }
                    const focused = target?.closest<HTMLElement>("[data-flashcard-inline-source]");
                    if (!startInlineEdit(focused || inlineSource)) { editSourceButton.click(); }
                    return true;
                }
                if (action === "editLater") {
                    if (!canUseReviewActions() || window.siyuan.config.readonly || sourcePanel || outlineSourceOpen) { return false; }
                    editCurrentLater();
                    return true;
                }
                if (action === "readAloud" || action === "studyLater") {
                    if (!canUseReviewActions()) { return false; }
                    const type = action === "readAloud" ? "read-aloud" : "study-later";
                    const button = dialog.element.querySelector<HTMLButtonElement>(
                        `button[data-type="${type}"]:not(:disabled, .fn__none)`);
                    if (!button) { return false; }
                    button.click();
                    return true;
                }
                if (action === "revealOrGood") {
                    if (completedPending) {
                        (dialog.element.querySelector('.card__v2-completion [data-type="finish"]') as HTMLElement)
                            ?.click();
                        return true;
                    }
                    const finish = dialog.element.querySelector('[data-flashcard-action="finish"]');
                    if (!finish.classList.contains("fn__none")) {
                        (finish.querySelector('[data-type="finish"]') as HTMLElement)?.click();
                        return true;
                    }
                    const ratings = dialog.element.querySelector('[data-flashcard-action="ratings"]');
                    if (ratings.classList.contains("fn__none")) {
                        reveal();
                    } else {
                        (ratings.querySelector('[data-rating="good"]') as HTMLElement)?.click();
                    }
                    return true;
                }
                if (action && ["again", "hard", "good", "easy"].includes(action)) {
                    const ratings = dialog.element.querySelector('[data-flashcard-action="ratings"]');
                    if (!ratings.classList.contains("fn__none") && canUseReviewActions()) {
                        (ratings.querySelector(`[data-rating="${action}"]`) as HTMLElement)?.click();
                    }
                    return true;
                }
                if (action === "skip") {
                    skipCurrent();
                    return true;
                }
                if (action === "undo") {
                    if (!undoButton.disabled) {
                        (dialog.element.querySelector('[data-type="undo-review"]') as HTMLElement)?.click();
                    }
                    return true;
                }
                return false;
            };
            dialog.element.firstElementChild.addEventListener("click", (event: MouseEvent) => {
                if (typeof event.detail === "string") {
                    handleReviewShortcut(event.detail);
                }
            });
            const undoPreviousRating = () => {
                const undoing = reviewHistory.at(-1);
                if (!undoing || requestPending || undoButton.disabled || sessionFinished || window.siyuan.config.readonly) { return; }
                const undoIndex = queue.findIndex(item => item.card.id === undoing.cardID);
                if (undoIndex < 0) { invalidateUndo([undoing.cardID]); return; }
                requestPending = true;
                updateUndoButton();
                dismissLeechNotice?.();
                if (undoRequest?.reviewEventID !== undoing.eventID) {
                    undoRequest = {operationID: genUUID(), reviewEventID: undoing.eventID, cardID: undoing.cardID, undoneAt: Date.now()};
                }
                let undone = false;
                return trackReviewWrite(fetchPost("/api/flashcard/undoReview", undoRequest, (response) => {
                    undone = true;
                    undoRequest = undefined;
                    reviewHistory.pop();
                    if (sessionFinished) {
                        notifyFlashcardV2ReviewChange("flashcard-review-undone");
                        return;
                    }
                    queue[undoIndex].sessionCard = response.data.sessionCard ||
                        {...queue[undoIndex].sessionCard, status: "queued"};
                    if (response.data.restoredState) {
                        queue[undoIndex].reviewState = response.data.restoredState;
                    }
                    const restored = queue[undoIndex];
                    restored.repeatDue = !reinforcement && restored.sessionCard.status === "reviewed" &&
                        (restored.reviewState.state === "learning" || restored.reviewState.state === "relearning") ?
                        restored.reviewState.due : undefined;
                    ((response.data.restoredSessionCardIDs as string[] | undefined) || []).forEach((cardID) => {
                        const item = queue.find((candidate) => candidate.card.id === cardID);
                        if (item) {
                            item.sessionCard.status = "queued";
                        }
                    });
                    index = undoIndex;
                    weakCards.restore(undoing.cardID, undoing.previousRating);
                    completedPending = false;
                    requestPending = false;
                    updateUndoButton();
                    emitFlashcardV2Lifecycle(app, "flashcard-review-undone", {
                        cardID: undoing.cardID,
                        sourceID: undoing.sourceID,
                        sourceType: undoing.sourceType,
                        sessionID,
                        reviewSetID,
                        reviewMode: options.reviewMode,
                        reviewEventID: undoing.eventID,
                        eventID: response.data.event?.eventID,
                        restoredState: response.data.restoredState,
                        restoredSiblingIDs: response.data.restoredSiblingIDs,
                        restoredSessionCardIDs: response.data.restoredSessionCardIDs,
                        leechTagRemoved: response.data.leechTagRemoved,
                    });
                    if (!reviewDisposed) { renderCurrent(); }
                }).finally(() => {
                    if (!undone) {
                        requestPending = false;
                        updateUndoButton();
                    }
                }));
            };
            let movingReview = false;
            dialog.element.addEventListener("dblclick", (event: MouseEvent) => {
                const reference = (event.target as Element).closest<HTMLElement>("[data-flashcard-reference]");
                const source = revealedSources.has(reference) ? reference : mobile ? inlineSource : undefined;
                if (source && isFlashcardV2InlineEditClick(event, source) && startInlineEdit(source)) {
                    event.preventDefault();
                }
            });
            dialog.element.addEventListener("click", async (event) => {
                const target = event.target as HTMLElement;
                if (closeWaitingActivity || inlineEditing()) { return; }
                if (sourcePanel && !target.closest('[data-type="edit-source"]')) {
                    if (requestPending) { return; }
                    const reviewAction = target.closest(
                        '[data-rating], [data-type="schedule"], [data-type="card-tags"], [data-type="card-decks"], [data-type="edit-later"], [data-type="flag"], [data-type="study-later"], [data-type="undo-review"], [data-type="more"], [data-type="review-placement"]');
                    requestPending = true;
                    try {
                        await sourcePanel.close();
                    } catch (error) {
                        showMessage(escapeHtml(String(error)));
                        return;
                    } finally {
                        requestPending = false;
                    }
                    if (sessionFinished || !reviewAction) {
                        return;
                    }
                }
                if (!mobile && inlineSource && isFlashcardV2InlineEditClick(event, inlineSource) && startInlineEdit()) { return; }
                if (target.closest('[data-type="retry-skip"]')) {
                    retryManagedSkip?.();
                    return;
                }
                if (target.closest('[data-type="learn-ahead"]')) {
                    if (waitingForLearning && !requestPending && !window.siyuan.config.readonly) {
                        const now = Date.now();
                        const available = selectQueue(now);
                        const next = available.index >= 0 ? available.index :
                            selectFlashcardV2LearnAhead(queue, now, reviewHistory.at(-1)?.cardID);
                        if (next >= 0) {
                            index = next;
                            dialog.element.focus({preventScroll: true});
                            renderCurrent();
                        } else {
                            nextCard();
                        }
                    }
                    return;
                }
                if (target.closest('[data-type="pending-edits"]')) {
                    if (waitingForLearning) {
                        openWaitingActivity(openPendingEditList);
                    } else if (dialog.mount) {
                        openPendingEditList();
                    } else {
                        dialog.dispose(() => openPendingEditList());
                    }
                    return;
                }
                const ratingElement = target.closest("[data-rating]") as HTMLElement;
                const ratingsElement = dialog.element.querySelector('[data-flashcard-action="ratings"]');
                if (ratingElement && !ratingsElement.classList.contains("fn__none") && canUseReviewActions()) {
                    requestPending = true;
                    dismissLeechNotice?.();
                    const reviewedAt = Date.now();
                    updateUndoButton();
                    const reviewedIndex = index;
                    const requeueAgain = reinforcement && ratingElement.dataset.rating === "again";
                    const learnAhead = !reinforcement && canLearnFlashcardV2Ahead(queue[reviewedIndex], reviewedAt);
                    const summary = currentCardSummary(window.siyuan.languages.riffCard);
                    const submittedAnswerResult = snapshotFlashcardV2AnswerResult(answerResult);
                    emitFlashcardV2Lifecycle(app, "flashcard-review-rating-submitted", {
                        cardID: currentModel?.card.id,
                        sourceID: currentModel?.card.sourceID,
                        sourceType: currentModel?.source.sourceType,
                        sessionID,
                        reviewSetID,
                        reviewMode: options.reviewMode,
                        rating: ratingElement.dataset.rating,
                        answerResult: snapshotFlashcardV2AnswerResult(submittedAnswerResult),
                    });
                    if (reviewDisposed) { return; }
                    let reviewed = false;
                    void trackReviewWrite(fetchPost("/api/flashcard/reviewCard", {
                        operationID: genUUID(),
                        cardID: queue[index].card.id,
                        stateRevisionID: queue[index].reviewState.stateRevisionID,
                        rating: ratingElement.dataset.rating,
                        reviewedAt,
                        ...flashcardV2ReviewDay(reviewedAt),
                        durationMS: Math.max(0, Math.round(performance.now() - shownAt)),
                        sessionID,
                        reviewSetID,
                        reviewMode: options.reviewMode,
                        ...(requeueAgain ? {requeueAgain: true} : {}),
                        ...(learnAhead ? {learnAhead: true} : {}),
                        buryUntil: nextLocalDay(reviewedAt),
                        answerResult: submittedAnswerResult,
                    }, (response) => {
                        reviewed = true;
                        if (sessionFinished) {
                            notifyFlashcardV2ReviewChange("flashcard-review-rating-completed");
                            return;
                        }
                        const result = response.data as IFlashcardV2ReviewResult;
                        const reviewedCard = queue[reviewedIndex];
                        reviewedCard.sessionCard = result.sessionCard || {...reviewedCard.sessionCard,
                            status: requeueAgain ? "queued" : "reviewed"};
                        if (result.afterState) {
                            reviewedCard.reviewState = result.afterState;
                            if (result.afterState.suspended) { reviewedCard.repeatDue = undefined; }
                        }
                        (result.skippedSessionCardIDs || []).forEach((cardID) => {
                            const item = queue.find((candidate) => candidate.card.id === cardID);
                            if (item) {
                                item.sessionCard.status = "skipped";
                            }
                        });
                        reviewHistory.push({
                            cardID: queue[reviewedIndex].card.id,
                            sourceID: currentModel?.card.sourceID || queue[reviewedIndex].card.sourceID,
                            sourceType: currentModel?.source.sourceType || "",
                            eventID: result.event.eventID,
                            affectedSiblingIDs: [...new Set([...(result.buriedSiblingIDs || []), ...(result.skippedSessionCardIDs || [])])],
                            previousRating: weakCards.record(queue[reviewedIndex].card.id, ratingElement.dataset.rating),
                        });
                        bookmarkReview(true, false);
                        requestPending = false;
                        emitFlashcardV2Lifecycle(app, "flashcard-review-rating-completed", {
                            cardID: currentModel?.card.id,
                            sourceID: currentModel?.card.sourceID,
                            sourceType: currentModel?.source.sourceType,
                            sessionID,
                            reviewSetID,
                            reviewMode: options.reviewMode,
                            rating: ratingElement.dataset.rating,
                            eventID: result.event.eventID,
                            beforeState: result.beforeState,
                            afterState: result.afterState,
                            buriedSiblingIDs: result.buriedSiblingIDs,
                            skippedSessionCardIDs: result.skippedSessionCardIDs,
                            leechTagged: result.leechTagged,
                            presetRevisionID: result.presetRevisionID,
                            schedulerVersion: result.schedulerVersion,
                        });
                        if (reviewDisposed) { return; }
                        const autoSuspended = !result.beforeState.suspended && !!result.afterState?.suspended;
                        if (result.leechTagged || autoSuspended) {
                            notifyLeech(reviewedCard, result.event.eventID, summary, result.leechTagged, autoSuspended);
                        }
                        if (result.buriedSiblingIDs?.length) {
                            showMessage(window.siyuan.languages.flashcardReviewSiblingsBuried
                                .replace("${count}", String(result.buriedSiblingIDs.length)));
                        }
                        nextCard(requeueAgain ? reviewedCard.card.id : undefined);
                    }).then(() => {
                        if (!reviewed && !reviewDisposed) {
                            return refreshQueueAfterFailedReview(reviewedIndex);
                        }
                    }));
                    return;
                }
                if (target.closest('[data-type="undo-review"]')) {
                    void undoPreviousRating();
                    return;
                }
                const practiceWeak = !reinforcement && Boolean(target.closest('[data-type="practice-weak"]'));
                if (practiceWeak && waitingForLearning) {
                    const practiceIDs = weakCards.cards(queue);
                    if (practiceIDs.length) {
                        openWaitingActivity(child => openFlashcardV2ReviewSession(app, "", name,
                            flashcardV2SubsetOptions("", undefined, practiceIDs, "reinforcement"), child));
                    }
                    return;
                }
                const nextRound = !reinforcement && (waitingForLearning || completedPending) &&
                    !window.siyuan.config.readonly && Boolean(target.closest('[data-type="next-round"]'));
                if ((target.closest('[data-type="finish"]') || nextRound || practiceWeak && completedPending) &&
                    !requestPending && !sessionFinished) {
                    const practiceIDs = practiceWeak ? weakCards.cards(queue) : [];
                    if (practiceWeak && practiceIDs.length === 0) {
                        return;
                    }
                    requestPending = true;
                    void trackReviewWrite(finishSession(sessionID, "completed", () => {
                        if (sessionFinished) { return; }
                        sessionFinished = true;
                        emitSessionEnded("completed");
                        if (reviewDisposed) { return; }
                        if (nextRound || practiceWeak) {
                            const currentMount = dialog.mount;
                            const nextOptions = nextRound ? checkpointOptions : {
                                ...flashcardV2SubsetOptions("", undefined, practiceIDs, "reinforcement"),
                                includeSuspended: options.includeSuspended,
                                includeBuried: options.includeBuried,
                                includePaused: options.includePaused,
                            };
                            dialog.dispose(() => openFlashcardV2ReviewSession(app, nextRound ? reviewSetID : "", name,
                                nextOptions, currentMount, undefined, undefined, currentMount?.close));
                        } else {
                            dialog.destroy();
                        }
                    })).finally(() => {
                        if (!sessionFinished) { requestPending = false; }
                    });
                    return;
                }
                if (target.closest('[data-type="read-aloud"]')) {
                    const ratings = dialog.element.querySelector('[data-flashcard-action="ratings"]');
                    playbackController?.speak(ratings.classList.contains("fn__none") ? "front" : "back");
                    return;
                }
                if (target.closest('[data-type="edit-later"]')) { editCurrentLater(); return; }
                if (target.closest('[data-type="card-decks"]')) { void openCurrentDecks(); return; }
                if (target.closest('[data-type="card-tags"]') && canUseReviewActions()) { queryCurrentCardTags(); return; }
                const placement = target.closest<HTMLElement>('[data-type="review-placement"]');
                if (placement && dialog.move && canUseReviewActions()) {
                    toggleMenu({
                        target: placement,
                        build: (_menu, session) => {
                            const menu = new Menu();
                            placementItems().forEach(item => menu.addItem(item));
                            const rect = placement.getBoundingClientRect();
                            session.show(() => menu.open({x: rect.left, y: rect.bottom}));
                        },
                    });
                    return;
                }
                const more = target.closest<HTMLElement>('[data-type="more"], [data-type="schedule"]');
                if (more && canUseReviewActions()) {
                    openCurrentManagementMenu(more, more.dataset.type === "schedule");
                    return;
                }
                const flag = target.closest<HTMLElement>('[data-type="flag"]');
                if (flag && canUseReviewActions()) {
                    openCurrentFlagMenu(flag);
                    return;
                }
                if (target.closest('[data-type="edit-source"]') && sourceBlockID && !editSourceButton.disabled && !requestPending) {
                    if (pluginEdit) {
                        requestPending = true;
                        void pluginEdit().then(() => {
                            requestPending = false;
                            refreshCurrent();
                        }).catch((error) => {
                            console.error(`Flashcard plugin editor [${currentModel?.source.sourceType}] failed`, error);
                            requestPending = false;
                        });
                        return;
                    }
                    const generation = renderGeneration;
                    const isCurrent = () => !sessionFinished && generation === renderGeneration &&
                        dialog.element.isConnected && dialog.element.dataset.dialogClosing !== "true";
                    const onClose = () => {
                        if (!isCurrent()) { return; }
                        refreshEditedSource(generation);
                        dialog.element.focus({preventScroll: true});
                    };
                    if (!singleBlockSource) {
                        openFlashcardV2SourceEditor(app, sourceBlockID, onClose, false, currentModel, true);
                    } else if (mobile) {
                        void openMobileReferencedBlock({app, isCurrent, onClose, title: window.siyuan.languages.edit,
                            focusOnOpen: true, bindKeys: (element, close) => {
                                element.dataset.flashcardSourceEditor = "";
                                bindFlashcardV2EditorSaveKey(element, close);
                            }}, sourceBlockID);
                    } else if (sourcePanel) {
                        sourcePanel.destroy();
                    } else {
                        sourcePanel = new BlockPanel({
                            app, targetElement: editSourceButton, refDefs: [{refID: sourceBlockID}], isBacklink: false,
                            canShow: isCurrent, focusOnOpen: true,
                            onClose: () => {
                                sourcePanel = undefined;
                                onClose();
                            },
                        });
                        window.siyuan.blockPanels.push(sourcePanel);
                        const panel = sourcePanel;
                        panel.element.dataset.flashcardSourceEditor = "";
                        bindFlashcardV2EditorSaveKey(panel.element, () => panel.destroy());
                    }
                    return;
                }
                if (target.closest('[data-type="show"]')) {
                    reveal();
                    return;
                }
                if (target.closest('[data-type="study-later"]') && canUseReviewActions()) {
                    if (deferFlashcardV2QueueCard(queue, index, Date.now(), deferredCardIDs)) {
                        nextCard();
                    } else {
                        showMessage(window.siyuan.languages.flashcardStudyLaterUnavailable);
                    }
                    return;
                }
            });
            dialog.element.addEventListener("keydown", (event: KeyboardEvent) => {
                if (closeWaitingActivity || event.isComposing || event.keyCode === 229 || event.defaultPrevented) { return; }
                const eventTarget = event.target as HTMLElement;
                if (inlineEditing()) { return; }
                const editTarget = event.target as HTMLElement;
                if (event.key === "Enter" && !event.repeat && (editTarget === inlineSource || revealedSources.has(editTarget)) &&
                    startInlineEdit(editTarget)) {
                    event.preventDefault();
                    event.stopPropagation();
                    return;
                }
                if (matchHotKey(window.siyuan.config.keymap.general.outline, event)) {
                    if (!event.repeat && outline.available()) {
                        outline.toggle();
                    }
                    event.preventDefault();
                    event.stopPropagation();
                    return;
                }
                const editing = Boolean(eventTarget.closest("input,textarea,select,[contenteditable=true]"));
                if (!editing && !event.repeat && !sourcePanel && !outlineSourceOpen && canUseReviewActions()) {
                    const shortcut = flashcardV2CurrentCardShortcuts.find(key => matchHotKey(window.siyuan.config.keymap.general[key], event));
                    if (shortcut) {
                        runCurrentCardAction(queue[index], shortcut);
                        event.preventDefault();
                        event.stopPropagation();
                        return;
                    }
                }
                const action = getFlashcardV2ReviewShortcutAction(event.key, event);
                if (!action) { return; }
                if (reinforcement && !editing && (action === "hard" || action === "easy")) {
                    event.preventDefault();
                    event.stopPropagation();
                    return;
                }
                if (event.repeat || requestPending) {
                    return;
                }
                if ((event.key === "Enter" || event.key === " ") &&
                    eventTarget.closest("button:not([data-type=show]), [data-flashcard-explanation-link], [data-flashcard-path], [data-flashcard-counter], [data-image-other-masks]")) {
                    return;
                }
                if (editing) {
                    if (event.key === "Enter" &&
                        eventTarget.matches("[data-anki-type-answer], [data-flashcard-type-answer], [data-flashcard-image-answer]")) {
                        reveal();
                        event.preventDefault();
                        event.stopPropagation();
                    }
                    return;
                }
                if (handleReviewShortcut(event.key, eventTarget)) {
                    event.preventDefault();
                    event.stopPropagation();
                }
            });
            dialog.element.setAttribute("tabindex", "-1");
            dialog.element.focus();
            updateUndoButton();
            if (index < queue.length) {
                renderCurrent();
            } else if (resumeSelection?.nextDue) {
                bookmarkReview();
                showWaiting(resumeSelection.nextDue);
            } else {
                showCompletion();
            }
        };
        if (transfer) {
            renderQueue(transfer.queue);
            return;
        }
        if (mount?.signal.aborted) {
            if (!resume) { void finishSession(sessionID, "abandoned"); }
            resumeReservation?.();
            return;
        }
        let queueLoaded = false;
        const queueNow = Date.now();
        void withFlashcardLoading(fetchPost("/api/flashcard/getSessionQueue", {
            sessionID, now: queueNow, ...flashcardV2ReviewDay(queueNow),
        }, (response) => {
            queueLoaded = true;
            const queue = response.data.cards as IFlashcardV2SessionQueueCard[];
            renderQueue(resume ? queue : queue.filter(item => item.card.generationStatus === "active" &&
                (item.sessionCard.status === "queued" || item.sessionCard.status === "shown")));
        })).then(() => {
            if (!queueLoaded) {
                releaseOpening();
                onOpenFailed?.();
                if (resume) {
                    resumeReservation?.();
                    mount?.close();
                } else {
                    void finishSession(sessionID, "abandoned");
                    if (mount?.embedded) { mount.close(); }
                }
            }
        });
    };
    if (transfer) {
        onSessionReady();
        return;
    }
    if (resume) {
        let found = false;
        const request = fetchPost("/api/flashcard/getEntity", {entityType: "studySession", entityID: sessionID}, ({data}) => {
            if (mount?.signal.aborted) { return; }
            const payload = data.found && !data.revision?.deleted && data.revision?.payload;
            if (isFlashcardV2Object(payload) && payload.status === "active") {
                found = true;
                onSessionReady();
            } else {
                clearFlashcardV2ReviewResume(sessionID);
            }
        });
        void withFlashcardLoading(request).catch(error => console.error("Resuming flashcard review failed", error)).finally(() => {
            if (!found) {
                resumeReservation?.();
                releaseOpening();
                if (!mount?.signal.aborted) {
                    showMessage(window.siyuan.languages.flashcardLoadFailed);
                    mount?.close();
                }
            }
        });
        return;
    }
    void withFlashcardLoading(fetchPost("/api/flashcard/startSession", {
        operationID: genUUID(),
        sessionID,
        reviewSetID,
        reviewSetIDs: options.reviewSetIDs,
        cardIDs: options.cardIDs,
        query: options.query,
        reviewMode: options.reviewMode,
        seed: sessionID,
        now,
        ...flashcardV2ReviewDay(now),
        newLimit: window.siyuan.config.flashcard.newCardLimit,
        reviewLimit: window.siyuan.config.flashcard.reviewCardLimit,
        ...(reinforcement ? {reinforcementLimit: 500, reinforcementOrder: options.reinforcementOrder} : {normalOrder: options.normalOrder}),
        includeSuspended: options.reviewMode === "reinforcement" && Boolean(options.includeSuspended),
        includeBuried: options.reviewMode === "reinforcement" && Boolean(options.includeBuried),
        includePaused: options.reviewMode === "reinforcement" && Boolean(options.includePaused),
    }, onSessionReady)).then(() => {
        if (!sessionStarted) {
            releaseOpening();
            onOpenFailed?.();
            if (mount?.embedded) { mount.close(); }
        }
    });
};
