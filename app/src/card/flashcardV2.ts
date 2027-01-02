import type {FlashcardV2SourceBatchRequestInput} from "../types/api";
import {withFlashcardLoading} from "./flashcardLoading";
import {addClearButton} from "../util/addClearButton";
import {openFlashcardV2CardHistory} from "./flashcardV2CardHistory";
import {availableFlashcardV2ReviewResume, clearFlashcardV2ReviewResume} from "./flashcardV2Resume";
import {
    type IFlashcardStatisticsMount, type IFlashcardStatisticsTabData, openFlashcardStatisticsDashboard,
} from "./flashcardV2Statistics";
import {getFlashcardV2BlockScope} from "./flashcardV2BlockScope";
import {loadFlashcardManagementText} from "./flashcardV2ManagementText";
import {getFlashcardDeckDisplayName} from "./flashcardDeckName";
import type {IFlashcardV2ClozeDraft, IFlashcardV2SlashDraft, TFlashcardAuthoringMode} from "./flashcardV2AuthoringTypes";
import {
    extendFlashcardV2ImageRegion,
    flashcardImageOCRRegions,
    flashcardV2ImageRegionContains,
    isFlashcardV2ImageRegion,
    type IFlashcardV2ImageRegion,
} from "./flashcardV2ImageRegion";
import {openFlashcardV2ReviewConfig} from "./flashcardV2ReviewConfig";
import {bindFlashcardV2ReviewOptions, flashcardV2ReviewOptionsHTML, flashcardV2StudyOrderHTML} from "./flashcardV2ReviewOptions";
import {bindFlashcardV2Pinch} from "./flashcardV2ImageViewport";
import {openFlashcardBlockSearch, readFlashcardImageExplanationSummary} from "./flashcardV2ImageControls";
import {showFlashcardImageOutline} from "./flashcardV2ImageOutline";
import {flashcardConfigApi} from "../config/tabs/flashcardRuntime";
import {priorityLabel, reviewStateLabel} from "./flashcardV2Study";
import {createFlashcardV2AnkiImportState} from "./flashcardV2AnkiImport";
import {loadFlashcardV2GroupNumbers} from "./flashcardV2GroupNumber";
import {openFlashcardV2Template} from "./flashcardV2Template";
import {bindFlashcardPoints} from "./flashcardV2Points";
import {bindFlashcardReorder} from "./flashcardV2Reorder";
import {openFlashcardV2Ordered} from "./flashcardV2Ordered";
import {Dialog, renderDialogTitle} from "../dialog";
import {AdaptiveDialog} from "../dialog/adaptiveDialog";
import {FlashcardV2DraftPreview} from "./flashcardV2DraftPreview";
import {flashcardImageBlockWritable, loadFlashcardImageGroupCards, openFlashcardImageReplacement, saveFlashcardImageGroupSuspensions, saveFlashcardImageSource} from "./flashcardV2ImageEdit";
import {FlashcardV2TagSave} from "./flashcardV2TagSave";
import {notifyFlashcardV2ReviewChange} from "./flashcardV2ReviewChanges";
import {flashcardV2ReviewDay} from "./flashcardV2Calendar";
import {notifyFlashcardReviewManagementChange} from "./flashcardV2ManagementWindow";
import {markFlashcardV2SourceBlock, refreshFlashcardV2Badges} from "./flashcardV2Badge";
import {getHiddenAnkiFields, readFlashcardV2RenderModel} from "./flashcardV2Render";
import {captureFlashcardManagementScroll, FlashcardV2ManagementView, type IFlashcardManagementScroll} from "./flashcardV2ManagementView";
import {
    bindFlashcardManagementColumns, bindFlashcardSidebarSearch, countFlashcardManagementPage, fillFlashcardDeckCell, flashcardManagementColumns, flashcardManagementSortColumns,
    flashcardManagementSortOptions, flashcardManagementTitle, normalizeFlashcardManagementColumns, normalizeFlashcardManagementSort,
    renderFlashcardManagementTagTree, type IFlashcardManagementColumnLayout, type IFlashcardManagementSort,
} from "./flashcardV2ManagementLayout";
import {flashcardV2ConflictSummary, FlashcardV2ConflictProgress} from "./flashcardV2ConflictSummary";
import {confirmDialog} from "../dialog/confirmDialog";
import {hideMessage, showMessage} from "../dialog/message";
import {hideTooltip, showTooltip} from "../dialog/tooltip";
import {Menu} from "../plugin/Menu";
import {toggleMenu} from "../menus/menuToggle";
import type {FlashcardMarkReviewResult, FlashcardV2CardRenderModel, QueryFlashcardsData} from "../types/api";
import {fetchPost, fetchSyncPost} from "../util/fetch";
import {withFetchTimeout} from "../util/fetchTimeout";
import {ContractFormData} from "../util/contractFormData";
import {isFlashcardV2Object, isFlashcardV2Strings, readFlashcardV2Payload, readFlashcardV2Revision, toFlashcardV2JSON} from "./flashcardV2Contract";
import {isMobile} from "../util/functions";
import {Constants, FLASHCARD_LEECH_TAG_ID} from "../constants";
import {setStorageVal} from "../protyle/util/compatibility";
import {escapeAttr, escapeHtml} from "../util/escape";
import {genUUID} from "../util/genID";
import {openFlashcardV2DocumentHistory, openFlashcardV2SourceHistory} from "./flashcardV2SourceHistory";
import {flashcardReferenceRows, openFlashcardV2Cleanup} from "./flashcardV2Cleanup";
import {abandonFlashcardV2ReviewResume, openFlashcardV2Preview, openFlashcardV2ReviewSession, openFlashcardV2SourceEditor} from "./flashcardV2Session";
import {
    createFlashcardV2Operation,
    enhanceFlashcardV2MultiSelect,
    flashcardV2DisclosureIcon,
    reportFlashcardV2Field,
    submitFlashcardV2Form,
    validateFlashcardV2Fields,
} from "./flashcardV2Form";
import {bindDatePicker} from "../datePicker/binding";
import {openFlashcardV2Due} from "./flashcardV2Due";
import {openFlashcardV2EditLater, type IFlashcardV2EditLater} from "./flashcardV2EditLater";
import {openFlashcardV2SubsetSession} from "./flashcardV2Subset";
import type {App} from "../index";
import {listFlashcardV2PluginTypes} from "./flashcardV2Plugin";
import {flashcardV2DocumentTreeQuery, flashcardV2LocationQuery, type IFlashcardQueryAST, type IFlashcardQueryExpression} from "./flashcardV2Query";
import {flashcardV2FlagColors, flashcardV2FlagIcon, flashcardV2FlagLabel, flashcardV2FlagMenuItems, setFlashcardV2FlagIcon} from "./flashcardV2Flag";
import {
    appendFlashcardV2ClozeTargets,
    flashcardV2MarkUpdates,
    flashcardV2OrderedOcclusions,
    prepareFlashcardV2InlineOcclusions,
    type IFlashcardV2InlineOcclusion,
} from "./flashcardV2Occlusion";
import {
    buildFlashcardV2TagAssignmentGroups,
    getFlashcardV2TagSelection,
} from "./flashcardV2State";

interface IFlashcardMigrationStatus {
    state: "Legacy" | "Preparing" | "Active" | "LegacyDiverged";
}

interface IFlashcardMigrationReport {
    Complete: boolean;
    MigratedCards: number;
    ArchivedCards: number;
    ReviewSets: number;
    ReviewEvents: number;
    InvalidCards: number;
    UnmappedLogs: number;
}

interface IFlashcardEntityRevision<T> {
    entityType: string;
    entityID: string;
    revisionID: string;
    updatedAt: number;
    deleted: boolean;
    payload: T;
}

interface IFlashcardEntityConflict {
    entityType: string;
    entityID: string;
    selectedRevisionID: string;
    detectedAt: number;
    revisions: Array<IFlashcardEntityRevision<unknown>>;
}

interface IReviewSet {
    id: string;
    name: string;
    legacyDeckID?: string;
    queryAST?: IFlashcardQueryAST;
    order?: {mode: "priorityDue" | "due" | "added" | "random"};
    newLimit: number;
    reviewLimit: number;
    defaultReviewMode: "normal" | "reinforcement";
}

interface IFlashcardReviewSetSummary {
    reviewSetID: string;
    cards: number;
    due: number;
    included: number;
    excluded: number;
}

interface IFlashcardSearchResult {
    card: {
        id: string;
        templateID: string;
        sourceID: string;
        variantKey: string;
        variantData?: unknown;
        generationStatus: string;
        flag: number;
        presetOverrideID?: string;
        priorityOverride?: string;
        editLater?: IFlashcardV2EditLater;
    };
    sourceType: string;
    sourceStatus: "active" | "orphaned" | "deleted";
    sourcePriority: string;
    inheritedPriority: string;
    defaultPresetID: string;
    reviewSetIDs?: string[];
    cardTagIDs: string[];
    sourceTagIDs: string[];
    effectiveTagIDs: string[];
    effectivePriority: string;
    effectivePresetID: string;
    sourceNotebookID?: string;
    sourceRootID?: string;
    sourcePath?: string;
    sourceBlockID?: string;
    sourceTitle?: string;
    hasUnresolvedConflict?: boolean;
    reviewState: {
        state: string;
        due: number;
        lastReview?: number;
        reps: number;
        lapses: number;
        difficulty?: number;
        stability?: number;
        scheduledDays?: number;
        suspended: boolean;
        buriedUntil?: number;
    };
}

interface IFlashcardTag {
    id: string;
    parentID?: string;
    name: string;
}

interface IFlashcardPreset {
    id: string;
    name: string;
    schedulerVersion: "go-fsrs-v3.3.1-fsrs6";
    requestRetention: number;
    maximumInterval: number;
    weights: number[];
    newLimit: number;
    reviewLimit: number;
    includeNewInReviewLimit?: boolean;
    buryNewSiblings: boolean;
    buryReviewSiblings: boolean;
    leechThreshold: number;
    leechAction: "tag" | "suspend" | "tagAndSuspend";
}

interface IFlashcardTemplate {
    id: string;
    name: string;
}

interface IFlashcardFlagDefinition {
    id: string;
    flag: number;
    name: string;
}

interface IFlashcardStudyPolicy {
    id: string;
    scopeType: "document" | "notebook";
    scopeID: string;
    priority: string;
    defaultPresetID?: string;
    targetDate?: number;
    createdAt: number;
    updatedAt: number;
}

const isFlashcardTag = (value: unknown): value is IFlashcardTag => isFlashcardV2Object(value) &&
    typeof value.id === "string" && typeof value.name === "string" &&
    (value.parentID === undefined || typeof value.parentID === "string");

const isFlashcardTemplate = (value: unknown): value is IFlashcardTemplate => isFlashcardV2Object(value) &&
    typeof value.id === "string" && typeof value.name === "string";

const isFlashcardFlagDefinition = (value: unknown): value is IFlashcardFlagDefinition =>
    isFlashcardTemplate(value) && "flag" in value && typeof value.flag === "number";

const isFlashcardQueryExpression = (value: unknown): value is IFlashcardQueryExpression => {
    if (!isFlashcardV2Object(value) || !["matchAll", "and", "or", "not", "predicate"].includes(String(value.operator))) {
        return false;
    }
    return (value.children === undefined || Array.isArray(value.children) && value.children.every(isFlashcardQueryExpression)) &&
        (value.field === undefined || typeof value.field === "string") &&
        (value.comparator === undefined || typeof value.comparator === "string");
};

const isFlashcardQuery = (value: unknown): value is IFlashcardQueryAST => isFlashcardV2Object(value) &&
    typeof value.version === "number" && isFlashcardQueryExpression(value.root);

const isFlashcardReviewSet = (value: unknown): value is IReviewSet => isFlashcardV2Object(value) &&
    typeof value.id === "string" && typeof value.name === "string" &&
    typeof value.newLimit === "number" && typeof value.reviewLimit === "number" &&
    (value.defaultReviewMode === "normal" || value.defaultReviewMode === "reinforcement") &&
    (value.legacyDeckID === undefined || typeof value.legacyDeckID === "string") &&
    (value.queryAST === undefined || isFlashcardQuery(value.queryAST)) &&
    (value.order === undefined || isFlashcardV2Object(value.order) &&
        ["priorityDue", "due", "added", "random"].includes(String(value.order.mode)));

const isFlashcardPreset = (value: unknown): value is IFlashcardPreset => isFlashcardV2Object(value) &&
    typeof value.id === "string" && typeof value.name === "string" &&
    value.schedulerVersion === "go-fsrs-v3.3.1-fsrs6" &&
    [value.requestRetention, value.maximumInterval, value.newLimit, value.reviewLimit, value.leechThreshold]
        .every((item) => typeof item === "number") &&
    (value.includeNewInReviewLimit === undefined || typeof value.includeNewInReviewLimit === "boolean") &&
    [value.buryNewSiblings, value.buryReviewSiblings].every((item) => typeof item === "boolean") &&
    Array.isArray(value.weights) && value.weights.every((item) => typeof item === "number") &&
    ["tag", "suspend", "tagAndSuspend"].includes(String(value.leechAction));

const isFlashcardStudyPolicy = (value: unknown): value is IFlashcardStudyPolicy => isFlashcardV2Object(value) &&
    typeof value.id === "string" && (value.scopeType === "document" || value.scopeType === "notebook") &&
    typeof value.scopeID === "string" && typeof value.priority === "string" &&
    typeof value.createdAt === "number" && typeof value.updatedAt === "number" &&
    (value.targetDate === undefined || typeof value.targetDate === "number") &&
    (value.defaultPresetID === undefined || typeof value.defaultPresetID === "string");

export interface IFlashcardManagementFilters {
    documentTree?: IFlashcardQueryExpression;
    context?: IFlashcardQueryExpression;
    blockIDs?: string[];
    rootIDs?: string[];
    content?: string;
    notebookID?: string;
    path?: string;
    sourceType?: string;
    templateID?: string;
    tagID?: string;
    tagIDs?: string[];
    deckIDs?: string[];
    tagMatch?: "any" | "all" | "none";
    tagScope?: string;
    flag?: string;
    generationStatus?: string;
    reviewState?: string;
    suspended?: string;
    leech?: string;
    editLater?: string;
    buried?: string;
    priority?: string;
    presetID?: string;
    dueFrom?: string;
    dueTo?: string;
    today?: "due" | "reviewed";
    repsFrom?: string;
    repsTo?: string;
    lapsesFrom?: string;
    lapsesTo?: string;
    stabilityFrom?: string;
    stabilityTo?: string;
    difficultyFrom?: string;
    difficultyTo?: string;
    retrievabilityFrom?: string;
    retrievabilityTo?: string;
}

type TFlashcardManagementStringFilter = Exclude<keyof IFlashcardManagementFilters,
    "blockIDs" | "rootIDs" | "documentTree" | "context" | "tagIDs" | "deckIDs" | "tagMatch" | "today">;

const flashcardTagFilter = (ids: string[], scope: string, match: IFlashcardManagementFilters["tagMatch"]): IFlashcardQueryExpression => {
    const children = ids.map((id): IFlashcardQueryExpression => ({
        operator: "predicate", field: "tagID", comparator: scope === "descendantOf" ? "descendantOf" : "equal", value: id,
    }));
    const group: IFlashcardQueryExpression = children.length === 1 ? children[0] : {operator: match === "all" ? "and" : "or", children};
    return match === "none" ? {operator: "not", children: [group]} : group;
};

const flashcardTagFilterFields = (tags: IFlashcardTag[], filters: Pick<IFlashcardManagementFilters, "tagIDs" | "tagID" | "tagMatch" | "tagScope">) => {
    const lang = window.siyuan.languages;
    const tagMap = new Map(tags.map(tag => [tag.id, tag]));
    const selected = new Set(filters.tagIDs || (filters.tagID ? [filters.tagID] : []));
    return `<details class="card__v2-details card__v2-disclosure card__v2-form-field--wide" data-tag-filter-fields><summary>${flashcardV2DisclosureIcon}<span data-tag-filter-summary></span></summary>
<input data-tag-search type="search" class="b3-text-field fn__block" placeholder="${escapeAttr(lang.search)}" aria-label="${escapeAttr(lang.search)}"${tags.length ? "" : " disabled"}>
<div class="card__v2-filter-tags">${tags.map(tag => `<label class="card__v2-checkbox"><input type="checkbox" data-tag-filter="${escapeAttr(tag.id)}"${selected.has(tag.id) ? " checked" : ""}><span>${escapeHtml(flashcardTagPath(tag, tagMap))}</span></label>`).join("")}
<span data-tag-filter-empty class="${tags.length ? "fn__none" : ""}">${escapeHtml(lang.emptyContent)}</span></div>
<label class="b3-label b3-label--inner fn__block"><div class="b3-label__text">${lang.flashcardTag}</div><select data-type="tagMatch" class="b3-select fn__block">
<option value="any">${lang.filterMatchAny}</option>
<option value="all"${filters.tagMatch === "all" ? " selected" : ""}>${lang.filterMatchAll}</option>
<option value="none"${filters.tagMatch === "none" ? " selected" : ""}>${lang.filterMatchNone}</option></select></label>
<label class="b3-label b3-label--inner fn__block"><div class="b3-label__text">${lang.flashcardTagScope}</div><select data-type="tagScope" class="b3-select fn__block"><option value="">${lang.flashcardTagOnly}</option><option value="descendantOf"${filters.tagScope === "descendantOf" ? " selected" : ""}>${lang.flashcardTagWithChildren}</option></select></label></details>`;
};

const bindFlashcardTagFilter = (element: HTMLElement, onChange?: () => void) => {
    const root = element.querySelector<HTMLElement>("[data-tag-filter-fields]");
    const inputs = [...root.querySelectorAll<HTMLInputElement>("[data-tag-filter]")];
    const scope = root.querySelector<HTMLSelectElement>('[data-type="tagScope"]');
    const match = root.querySelector<HTMLSelectElement>('[data-type="tagMatch"]');
    const selected = () => inputs.filter(input => input.checked).map(input => input.dataset.tagFilter);
    const updateSummary = () => {
        const label = window.siyuan.languages.flashcardTag;
        const count = selected().length;
        root.querySelector("[data-tag-filter-summary]").textContent = count ? `${label} (${count})` : label;
    };
    const search = root.querySelector<HTMLInputElement>("[data-tag-search]");
    const empty = root.querySelector<HTMLElement>("[data-tag-filter-empty]");
    const choices = inputs.map(input => {
        const label = input.closest("label");
        return {label, name: label.textContent.toLowerCase()};
    });
    search.addEventListener("input", () => {
        const query = search.value.trim().toLowerCase();
        let hasMatch = false;
        choices.forEach(({label, name}) => {
            const matches = name.includes(query);
            label.classList.toggle("fn__none", !matches);
            hasMatch ||= matches;
        });
        empty.classList.toggle("fn__none", hasMatch);
    });
    root.addEventListener("change", event => {
        if (event.target !== search) {
            updateSummary();
            onChange?.();
        }
    });
    updateSummary();
    return {
        values: (): Pick<IFlashcardManagementFilters, "tagIDs" | "tagScope" | "tagMatch"> => ({
            tagIDs: selected(), tagScope: scope.value,
            tagMatch: match.value === "all" || match.value === "none" ? match.value : "any",
        }),
    };
};

interface IFlashcardManagementOptions {
    tags: IFlashcardTag[];
    presets: IFlashcardPreset[];
    templates: IFlashcardTemplate[];
    flagDefinitions: Array<IFlashcardEntityRevision<IFlashcardFlagDefinition>>;
}

interface IAnkiPackagePreview {
    collectionID: string;
    noteCount: number;
    cardCount: number;
    reviewCount: number;
    mediaCount: number;
    noteTypes: Array<{ id: number, name: string, noteCount: number, conversion: string }> | null;
    decks: Array<{ id: number, name: string, cardCount: number }> | null;
    unsupported: string[] | null;
}

interface IAnkiImportReport {
    notes: number;
    cards: number;
    reviewEvents: number;
    reviewSets: number;
    tags: number;
    media: number;
    updatedSources: number;
    retiredSources: number;
}

const mergedTagIDs = (...sets: string[][]) => [...new Set(sets.flat())].sort();

const flashcardFlagStyle = (flag: number) => flashcardV2FlagColors[flag] ?
    ` style="color:${flashcardV2FlagColors[flag]}"` : "";

const refreshEffectiveCardValues = (card: IFlashcardSearchResult) => {
    card.effectivePresetID = card.card.presetOverrideID || card.defaultPresetID;
    card.effectivePriority = card.card.priorityOverride || card.inheritedPriority || card.sourcePriority || "unset";
    card.effectiveTagIDs = mergedTagIDs(card.cardTagIDs || [], card.sourceTagIDs || []);
};

interface IFlashcardV2Readiness {
    cancelled: () => void;
    failed: () => void;
    isCurrent: () => boolean;
}

const activateFlashcardV2 = (callback: () => void, readiness?: IFlashcardV2Readiness) => {
    let previewReceived = false;
    fetchPost("/api/flashcard/previewMigration", {}, (previewResponse) => {
        previewReceived = true;
        if (readiness && !readiness.isCurrent()) {
            readiness.cancelled();
            return;
        }
        const report = previewResponse.data.report as IFlashcardMigrationReport;
        const unresolved = report.InvalidCards + report.UnmappedLogs;
        const summary = [
            `${window.siyuan.languages.flashcardReviewSet}: ${report.ReviewSets}`,
            `${window.siyuan.languages.riffCard}: ${report.MigratedCards}`,
            `${window.siyuan.languages.flashcardHistoryOnlyCards}: ${report.ArchivedCards}`,
            `${window.siyuan.languages.flashcardReviewHistory}: ${report.ReviewEvents}`,
            `${window.siyuan.languages.invalid}: ${unresolved}`,
        ].join("<br>");
        if (!report.Complete) {
            showMessage(`${window.siyuan.languages.dataMigration}<br>${summary}`, 10000, "error", "flashcard-migration");
            readiness?.cancelled();
            return;
        }
        const details = `${window.siyuan.languages.flashcardMigrationConfirm}<br><br>${summary}`;
        confirmDialog({
            titleIcon: "iconDatabaseBackup",
            title: window.siyuan.languages.dataMigration,
            text: details,
            confirm: () => {
                if (readiness && !readiness.isCurrent()) {
                    readiness.cancelled();
                    return;
                }
                let activated = false;
                fetchPost("/api/flashcard/activateMigration", {
                    migrationID: previewResponse.data.migrationID,
                    recordDigest: previewResponse.data.recordDigest,
                }, () => { activated = true; callback(); }, undefined, readiness?.failed, undefined, readiness ? 30000 : 0)
                    .finally(() => { if (!activated) readiness?.cancelled(); });
            },
            cancel: readiness?.cancelled,
        });
    }, undefined, readiness?.failed, undefined, readiness ? 30000 : 0)
        .finally(() => { if (!previewReceived) readiness?.cancelled(); });
};

export const ensureFlashcardV2 = (callback: () => void, readiness?: IFlashcardV2Readiness) => {
    let statusReceived = false;
    void withFlashcardLoading(fetchPost("/api/flashcard/getMigrationStatus", {}, (response) => {
        statusReceived = true;
        if (readiness && !readiness.isCurrent()) {
            readiness.cancelled();
            return;
        }
        const status = response.data as IFlashcardMigrationStatus;
        if (status.state === "Active") {
            callback();
            return;
        }
        activateFlashcardV2(callback, readiness);
    }, undefined, readiness?.failed, undefined, readiness ? 30000 : 0))
        .finally(() => { if (!statusReceived) readiness?.cancelled(); });
};

const sortFlashcardDecks = <T extends {entityID: string} | {id: string}>(decks: T[]) => {
    const order: unknown = window.siyuan.storage[Constants.LOCAL_FLASHCARD]?.deckOrder;
    if (!Array.isArray(order) || !order.length) { return decks; }
    // 新卡包沿用管理界面的置顶行为，其余卡包按 ID 排序，改名不影响顺序。
    const positions = new Map(order.map((id, index) => [id, index]));
    const position = (deck: T) => positions.get("entityID" in deck ? deck.entityID : deck.id) ?? -1;
    return decks.sort((a, b) => position(a) - position(b));
};

const filterFlashcardDecks = (root: HTMLElement, value: string) => {
    const query = value.trim().toLowerCase();
    let found = false;
    let exact = false;
    root.querySelectorAll<HTMLElement>("[data-deck-name]").forEach(row => {
        const name = row.dataset.deckName.trim().toLowerCase();
        const matches = name.includes(query);
        row.classList.toggle("fn__none", !matches);
        found ||= matches;
        exact ||= name === query;
    });
    root.querySelector("[data-deck-empty]")?.classList.toggle("fn__none", found);
    return {found, exact};
};

const flashcardDeckSearch = () => `<div class="b3-form__icon card__v2-deck-search">
<svg class="b3-form__icon-icon"><use xlink:href="#iconSearch"></use></svg>
<input data-deck-search type="search" class="b3-text-field b3-form__icon-input fn__flex-1" placeholder="${escapeAttr(window.siyuan.languages.search)}" aria-label="${escapeAttr(window.siyuan.languages.flashcardReviewSet)}">
</div>`;

const bindFlashcardDeckSearch = (root: HTMLElement, update?: (found: boolean, value: string) => void) => {
    const input = root.querySelector<HTMLInputElement>("[data-deck-search]");
    const filter = () => {
        const {found} = filterFlashcardDecks(root, input.value);
        update?.(found, input.value.trim());
    };
    addClearButton({inputElement: input, right: 8, className: "b3-form__icon-clear fn__flex-center", clearCB: filter});
    input.addEventListener("input", filter);
    filter();
    return input;
};

const loadFlashcardDeckRevisions = async (open: (decks: IFlashcardEntityRevision<IReviewSet>[]) => void | Promise<void>,
    canOpen = () => true) => {
    const decks: IFlashcardEntityRevision<IReviewSet>[] = [];
    const limit = 1000;
    while (canOpen()) {
        const page = await fetchSyncPost("/api/flashcard/listEntities", {
            entityType: "reviewSet", options: {limit, offset: decks.length},
        });
        if (page.code !== 0 || !canOpen()) { return; }
        decks.push(...page.data.entities.map(item => readFlashcardV2Revision(item, isFlashcardReviewSet)));
        if (page.data.entities.length < limit) {
            return open(sortFlashcardDecks(decks));
        }
    }
};

const renderReviewSet = (revision: IFlashcardEntityRevision<IReviewSet>, summary?: IFlashcardReviewSetSummary | null, checked = false) => {
    const lang = window.siyuan.languages;
    const name = getFlashcardDeckDisplayName(revision.payload);
    const summaryHTML = summary ? `<span class="b3-list-item__meta">${lang.riffCard} ${summary.cards}</span>
<span class="b3-list-item__meta">${lang.flashcardDueCard} ${summary.due}</span>` : "";
    const reviewAction = summary === null ?
        `<button type="button" data-type="reviewSetConflict" class="b3-button b3-button--text" title="${escapeAttr(lang.flashcardConflictTip)}" aria-description="${escapeAttr(lang.flashcardConflictTip)}">${escapeHtml(lang.conflict)}</button>` :
        `<button type="button" data-type="review" class="b3-list-item__action b3-list-item__action--touch b3-tooltips b3-tooltips__w" aria-label="${lang.continueReview1}"><svg><use xlink:href="#iconPlayOutline"></use></svg></button>`;
    return `<li class="b3-list-item b3-list-item--narrow card__v2-review-set" data-deck-name="${escapeAttr(name)}" data-id="${escapeAttr(revision.entityID)}" data-revision="${escapeAttr(revision.revisionID)}" data-review-mode="${escapeAttr(revision.payload.defaultReviewMode || "normal")}">
${window.siyuan.config.readonly ? '<svg class="b3-list-item__graphic"><use xlink:href="#iconDeck"></use></svg>' :
        `<label data-type="selectDeck" class="card__v2-checkbox"><input type="checkbox" data-type="deckChoice" aria-label="${escapeAttr(name)}"${checked ? " checked" : ""}></label>`}
<button type="button" data-type="cards" class="b3-list-item__text">${escapeHtml(name)}</button>
<span class="b3-list-item__meta">${revision.payload.defaultReviewMode === "reinforcement" ? window.siyuan.languages.flashcardReviewReinforcement : window.siyuan.languages.flashcardReviewNormal}</span>
${revision.payload.queryAST ? `<span class="b3-list-item__action b3-tooltips b3-tooltips__w" aria-label="${window.siyuan.languages.filter}"><svg><use xlink:href="#iconFilter"></use></svg></span>` : ""}
${summaryHTML}
<span class="card__v2-review-set-actions">
${reviewAction}
<button type="button" data-type="statistics" class="b3-list-item__action b3-list-item__action--touch b3-tooltips b3-tooltips__w" aria-label="${window.siyuan.languages.flashcardStatistics}"><svg><use xlink:href="#iconChartColumnIncreasing"></use></svg></button>
<button type="button" data-type="edit" class="b3-list-item__action b3-list-item__action--touch b3-tooltips b3-tooltips__w" aria-label="${window.siyuan.languages.edit}"><svg><use xlink:href="#iconEdit"></use></svg></button>
<button type="button" data-type="delete" class="b3-list-item__action b3-list-item__action--touch b3-list-item__action--warning b3-tooltips b3-tooltips__w" aria-label="${window.siyuan.languages.delete}"><svg><use xlink:href="#iconTrashcan"></use></svg></button>
</span></li>`;
};

const loadFlashcardV2ReviewSetSummaries = (reviewSetIDs: string[],
    callback: (summaries: Record<string, IFlashcardReviewSetSummary>) => void) => {
    if (reviewSetIDs.length === 0) {
        callback({});
        return;
    }
    fetchPost("/api/flashcard/summarizeReviewSets", {reviewSetIDs, now: Date.now()}, (response) => {
        if (response.data.summaries) {
            callback(response.data.summaries);
        }
    });
};

const editableReviewSetPredicates: Record<string, string> = {
    notebookID: "equal",
    path: "startsWith",
    priority: "equal",
};

const isEditableReviewSetPredicate = (expression: IFlashcardQueryExpression): expression is
    IFlashcardQueryExpression & { field: string, value: string } => expression.operator === "predicate" &&
        typeof expression.field === "string" && typeof expression.value === "string" &&
        editableReviewSetPredicates[expression.field] === expression.comparator;

const editableTagPredicates = (expression: IFlashcardQueryExpression) => {
    let group = expression;
    if (expression.operator === "not") {
        const [child] = expression.children || [];
        if (expression.children?.length !== 1 || (child.operator !== "or" && child.operator !== "predicate")) {
            return [];
        }
        group = child;
    }
    const children = group.operator === "and" || group.operator === "or" ? group.children || [] : [group];
    const tags = children.filter(item => item.operator === "predicate" && item.field === "tagID" &&
        typeof item.value === "string" && item.value !== FLASHCARD_LEECH_TAG_ID &&
        ["equal", "descendantOf"].includes(item.comparator));
    return tags.length === children.length && tags.every(tag => tag.comparator === tags[0].comparator) ? tags : [];
};

const isEditableTagGroup = (expression: IFlashcardQueryExpression) => editableTagPredicates(expression).length > 0;

const editableReviewSetExpressions = (query?: IFlashcardQueryAST) =>
    !query || query.version !== 1 || query.root.operator === "matchAll" ? [] :
        query.root.operator === "and" && !isEditableTagGroup(query.root) ? query.root.children || [] : [query.root];

const editableReviewSetTagGroup = (expressions: IFlashcardQueryExpression[]) => {
    const groups = expressions.filter(isEditableTagGroup);
    return groups.length === 1 ? groups[0] : undefined;
};

const reviewSetPredicateValues = (query?: IFlashcardQueryAST) => {
    const ret: Record<string, string> = {};
    if (!query || query.version !== 1) {
        return ret;
    }
    const expressions = editableReviewSetExpressions(query);
    expressions.forEach((expression) => {
        if (isEditableReviewSetPredicate(expression)) {
            ret[expression.field] = expression.value;
        }
    });
    return ret;
};

const reviewSetTagValues = (query?: IFlashcardQueryAST): Pick<IFlashcardManagementFilters, "tagIDs" | "tagMatch" | "tagScope"> => {
    const group = editableReviewSetTagGroup(editableReviewSetExpressions(query));
    if (!group) { return {}; }
    const tags = editableTagPredicates(group);
    return {tagIDs: tags.map(tag => String(tag.value)), tagMatch: group.operator === "not" ? "none" : group.operator === "or" ? "any" : "all",
        tagScope: tags[0].comparator === "descendantOf" ? "descendantOf" : ""};
};

const reviewSetQuery = (values: Record<string, string>, base?: IFlashcardQueryAST,
    tags?: Pick<IFlashcardManagementFilters, "tagIDs" | "tagScope" | "tagMatch">): IFlashcardQueryAST => {
    const original = editableReviewSetExpressions(base);
    const replacedTagGroup = tags ? editableReviewSetTagGroup(original) : undefined;
    const predicates: IFlashcardQueryExpression[] = original.filter((expression) =>
        expression !== replacedTagGroup && !isEditableReviewSetPredicate(expression));
    if (values.notebookID) {
        predicates.push({operator: "predicate", field: "notebookID", comparator: "equal", value: values.notebookID});
    }
    if (values.path) {
        predicates.push({operator: "predicate", field: "path", comparator: "startsWith", value: values.path});
    }
    if (tags?.tagIDs?.length) {
        predicates.push(flashcardTagFilter(tags.tagIDs, tags.tagScope, tags.tagMatch));
    }
    if (values.priority) {
        predicates.push({operator: "predicate", field: "priority", comparator: "equal", value: values.priority});
    }
    const root: IFlashcardQueryExpression = predicates.length === 0 ? {operator: "matchAll"} :
        predicates.length === 1 ? predicates[0] : {operator: "and", children: predicates};
    return {version: 1, root};
};

const managementStateFilters = ["leech", "suspended", "editLater", "buried", "reviewState"] as const;

const managementReviewStateLabel = (state: string) => {
    const lang = window.siyuan.languages;
    const labels: Record<string, string> = {new: lang.flashcardNewCard, learning: lang.flashcardStateLearning,
        review: lang.flashcardReviewCard, relearning: lang.flashcardStateRelearning};
    return labels[state] || reviewStateLabel(state);
};

const managementStateShortcuts = (filters: IFlashcardManagementFilters) => {
    const lang = window.siyuan.languages;
    const buttons = [
        ["", "", lang.all],
        ["reviewState", "new", lang.flashcardNewCard],
        ["reviewState", "review", lang.flashcardReviewCard],
        ["reviewState", "learning", lang.flashcardStateLearning],
        ["reviewState", "relearning", lang.flashcardStateRelearning],
        ["leech", "true", lang.flashcardStateLeech],
        ["editLater", "true", lang.flashcardPendingEdits],
        ["buried", "true", lang.flashcardStateBuried],
        ["suspended", "true", lang.flashcardStateSuspended],
        ["today", "due", lang.flashcardDueToday],
        ["today", "reviewed", lang.flashcardStatisticsTodayReviewed],
    ] as const;
    const activeFilters = managementStateFilters.filter(key => !!filters[key]);
    return buttons.map(([key, value, label]) => {
        const active = key ? filters[key] === value : activeFilters.length === 0 && !filters.today;
        const countKey = "status:" + (key === "today" || key === "reviewState" ? value : key || "all");
        return `<button type="button" data-type="stateShortcut" data-filter-key="${key}" data-filter-value="${value}"
 class="b3-button b3-button--text" aria-pressed="${active}" title="${escapeAttr(label)}"><span>${escapeHtml(label)}</span><small data-sidebar-count="${countKey}"></small></button>`;
    }).join("");
};

const flashcardManagementQuery = (filters: IFlashcardManagementFilters, list = false, now = Date.now()): IFlashcardQueryAST | undefined => {
    const predicates: IFlashcardQueryExpression[] = [];
    if (filters.context) {
        predicates.push(filters.context);
    }
    if (filters.documentTree) {
        predicates.push(filters.documentTree);
    }
    const add = (field: string, comparator: string, value: IFlashcardQueryExpression["value"]) => {
        predicates.push({operator: "predicate", field, comparator, value});
    };
    if (filters.leech === "true") {
        add("leech", "equal", true);
    }
    if (filters.content) {
        if (/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(filters.content)) {
            add("cardID", "equal", filters.content.toLowerCase());
        } else {
            add("content", "contains", filters.content);
        }
    }
    if (filters.notebookID) {
        add("notebookID", "equal", filters.notebookID);
    }
    if (filters.blockIDs?.length === 1) {
        add("blockID", "equal", filters.blockIDs[0]);
    } else if (filters.blockIDs && filters.blockIDs.length > 1) {
        predicates.push({
            operator: "predicate",
            field: "blockID",
            comparator: "in",
            value: filters.blockIDs,
        });
    }
    if (filters.rootIDs?.length === 1) {
        add("rootID", "equal", filters.rootIDs[0]);
    } else if (filters.rootIDs && filters.rootIDs.length > 1) {
        predicates.push({
            operator: "or",
            children: filters.rootIDs.map((rootID) => ({
                operator: "predicate",
                field: "rootID",
                comparator: "equal",
                value: rootID,
            })),
        });
    }
    if (filters.path) {
        add("path", "startsWith", filters.path);
    }
    if (filters.sourceType) {
        add("sourceType", "equal", filters.sourceType);
    }
    if (filters.templateID) {
        add("templateID", "equal", filters.templateID);
    }
    const tagIDs = filters.tagIDs?.length ? filters.tagIDs : (filters.tagID ? [filters.tagID] : []);
    if (tagIDs.length) {
        predicates.push(flashcardTagFilter(tagIDs, filters.tagScope, filters.tagMatch));
    }
    if (filters.flag !== undefined && filters.flag !== "") {
        add("flag", "equal", Number(filters.flag));
    }
    if (filters.generationStatus && filters.generationStatus !== "all") {
        add("generationStatus", "equal", filters.generationStatus);
    } else if (list && !filters.generationStatus) {
        add("generationStatus", "notEqual", "deleted");
    }
    if (filters.reviewState) {
        add("reviewState", "equal", filters.reviewState);
    }
    if (filters.suspended) {
        add("suspended", "equal", filters.suspended === "true");
    }
    if (filters.editLater) {
        add("editLater", "equal", filters.editLater === "true");
    }
    if (filters.buried) {
        add("buried", "equal", filters.buried === "true");
    }
    if (filters.priority) {
        add("priority", "equal", filters.priority);
    }
    if (filters.presetID) {
        add("presetID", "equal", filters.presetID);
    }
    if (filters.today) {
        const {reviewDayStart, reviewDayEnd} = flashcardV2ReviewDay(now);
        if (filters.today === "reviewed") {
            add("lastReview", "greaterOrEqual", reviewDayStart);
            add("lastReview", "less", reviewDayEnd);
        } else {
            add("due", "less", reviewDayEnd);
            add("suspended", "equal", false);
            add("buried", "equal", false);
            add("editLater", "equal", false);
            add("priority", "notEqual", "paused");
            add("generationStatus", "equal", "active");
        }
    }
    const dueFrom = filters.dueFrom ? new Date(filters.dueFrom).getTime() : Number.NaN;
    if (Number.isFinite(dueFrom)) {
        add("due", "greaterOrEqual", dueFrom);
    }
    const dueTo = filters.dueTo ? new Date(filters.dueTo).getTime() : Number.NaN;
    if (Number.isFinite(dueTo)) {
        add("due", "lessOrEqual", dueTo);
    }
    ([
        ["repsFrom", "reps", "greaterOrEqual"], ["repsTo", "reps", "lessOrEqual"],
        ["lapsesFrom", "lapses", "greaterOrEqual"], ["lapsesTo", "lapses", "lessOrEqual"],
        ["stabilityFrom", "stability", "greaterOrEqual"], ["stabilityTo", "stability", "lessOrEqual"],
        ["difficultyFrom", "difficulty", "greaterOrEqual"], ["difficultyTo", "difficulty", "lessOrEqual"],
        ["retrievabilityFrom", "retrievability", "greaterOrEqual"],
        ["retrievabilityTo", "retrievability", "lessOrEqual"],
    ] as const).forEach(([filter, field, comparator]) => {
        const value = filters[filter] === undefined ? Number.NaN : Number(filters[filter]);
        if (Number.isFinite(value) && value >= 0) {
            add(field, comparator, value);
        }
    });
    if (predicates.length === 0) {
        return undefined;
    }
    return {
        version: 1,
        root: predicates.length === 1 ? predicates[0] : {operator: "and", children: predicates},
    };
};

const flashcardManagementFilterCount = (filters: IFlashcardManagementFilters) =>
    Object.entries(filters).filter(([key, value]) =>
        !["blockIDs", "rootIDs", "documentTree", "context", "tagScope", "tagMatch"].includes(key) &&
        (Array.isArray(value) ? value.length > 0 : value !== undefined && value !== "")).length;

const openFlashcardAnkiFields = (cardID: string, canOpen: () => boolean, reload?: () => void) => {
    if (!canOpen() || window.siyuan.config.readonly) { return; }
    void fetchPost("/api/flashcard/getRenderModel", {cardID}, ({data}) => {
        if (canOpen() && data.card.id === cardID) { showFlashcardAnkiFields(data, reload); }
    });
};

const showFlashcardAnkiFields = (data: FlashcardV2CardRenderModel, reload?: () => void) => {
    if (window.siyuan.config.readonly || data.source.sourceType !== "anki") { return; }
    const {template, schema} = data;
    const model = readFlashcardV2RenderModel(data);
    const front = new Set(model.template.frontSpec?.fieldIDs);
    const used = new Set([...front, ...(model.template.backSpec?.fieldIDs || [])]);
    const fields = (schema.fields || []).filter(field => used.has(field.id));
    if (!fields.length) { showMessage(window.siyuan.languages.flashcardLoadFailed); return; }
    const hidden = getHiddenAnkiFields(window.siyuan.storage[Constants.LOCAL_FLASHCARD]?.hiddenAnkiFields, template.id);
    const lang = window.siyuan.languages;
    const dialog = new Dialog({
        titleIcon: "iconFilter",
        title: lang.flashcardAnkiFields,
        width: isMobile() ? "92vw" : "480px",
        content: `<div class="b3-dialog__content card__v2-panel card__v2-panel--with-actions">
<div class="ft__breakword">${escapeHtml(schema.name)} · ${escapeHtml(template.name)}</div>
<div class="ft__on-surface">${escapeHtml(lang.flashcardAnkiFieldsTip)}</div>
<div class="card__v2-checklist" data-anki-fields>
${fields.map(field => `<label><input type="checkbox" value="${escapeAttr(field.id)}"${hidden.has(field.id) ? "" : " checked"}><span>${escapeHtml(field.name)}</span></label>`).join("")}
</div></div>
<div class="b3-dialog__action"><button class="b3-button b3-button--cancel">${lang.cancel}</button><div class="fn__space"></div><button class="b3-button b3-button--text">${lang.save}</button></div>`,
    });
    const choices = [...dialog.element.querySelectorAll<HTMLInputElement>("[data-anki-fields] input")];
    const [cancel, save] = dialog.element.querySelectorAll<HTMLButtonElement>(".b3-dialog__action button");
    const update = () => {
        save.disabled = !choices.some(choice => choice.checked && front.has(choice.value));
    };
    update();
    dialog.element.addEventListener("change", update);
    cancel.addEventListener("click", () => dialog.destroy());
    save.addEventListener("click", () => {
        if (save.disabled || window.siyuan.config.readonly) { return; }
        void submitFlashcardV2Form(dialog.element, async () => {
            const layout = window.siyuan.storage[Constants.LOCAL_FLASHCARD];
            const hiddenAnkiFields = {...layout?.hiddenAnkiFields};
            const ids = choices.filter(choice => !choice.checked).map(choice => choice.value);
            if (ids.length) {
                hiddenAnkiFields[template.id] = ids;
            } else {
                delete hiddenAnkiFields[template.id];
            }
            const next = {...layout, hiddenAnkiFields};
            let saved = false;
            await setStorageVal(Constants.LOCAL_FLASHCARD, next, () => {
                window.siyuan.storage[Constants.LOCAL_FLASHCARD] = next;
                saved = true;
                dialog.destroy();
                reload?.();
            });
            return saved;
        });
    });
};

const openFlashcardV2ReviewSetEditor = async (original: IFlashcardEntityRevision<IReviewSet> | undefined,
    callback: (saved: IFlashcardEntityRevision<IReviewSet>, canContinue: boolean) => void, initialName = "",
    initialQuery?: IFlashcardQueryAST, canOpen = () => true) => {
    const lang = window.siyuan.languages;
    const showEditor = (revision: IFlashcardEntityRevision<IReviewSet> | undefined,
        decks: IFlashcardEntityRevision<IReviewSet>[], tags: IFlashcardTag[]) => {
        const current = revision?.payload;
        const displayName = (current && getFlashcardDeckDisplayName(current)) || initialName;
        const filters = reviewSetPredicateValues(current?.queryAST || initialQuery);
        const entityID = revision?.entityID || genUUID();
        const tagFilters = reviewSetTagValues(current?.queryAST || initialQuery);
        const notebooks = window.siyuan.notebooks.filter((notebook) => !notebook.closed && !notebook.encrypted);
        const priorityOptions = ["exam", "learning", "retaining", "paused"]
            .map((priority) => `<option value="${priority}">${escapeHtml(priorityLabel(priority))}</option>`).join("");
        const dialog = new Dialog({
            titleIcon: "iconDeck",
            title: revision ? lang.flashcardEditDeck : lang.createDeck,
            width: isMobile() ? "92vw" : "560px",
            height: "82vh",
            content: `<div class="b3-dialog__content card__v2-form">
<div class="b3-label">
<label class="b3-label__text" for="deck-${escapeAttr(entityID)}">${lang.name}</label>
<input id="deck-${escapeAttr(entityID)}" data-type="name" required class="b3-text-field fn__block" value="${escapeAttr(displayName)}" placeholder="${escapeAttr(current ? lang.name : lang.flashcardSearchOrCreateDeck)}">
<div class="card__v2-filter-tags" data-existing-decks>
${decks.map(deck => flashcardDeckChoice(deck.entityID, getFlashcardDeckDisplayName(deck.payload), revision?.entityID === deck.entityID)).join("")}
</div>
<span data-name-hint role="status" class="ft__on-surface ft__breakword"></span>
</div>
<div class="card__v2-filter">
<label class="card__v2-filter-toggle">
<span class="card__v2-filter-copy"><span class="card__v2-filter-title">${window.siyuan.languages.flashcardDynamicFilter}</span><span class="card__v2-filter-tip">${window.siyuan.languages.flashcardDynamicFilterTip}</span></span>
<input data-type="queryEnabled" class="b3-switch" type="checkbox"${current?.queryAST || initialQuery ? " checked" : ""}>
</label>
<div data-type="queryFilters" class="card__v2-filter-fields">
<label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.targetNotebook}</div><select data-filter="notebookID" class="b3-select fn__block"><option value="">${window.siyuan.languages.all}</option>${notebooks.map((notebook) => `<option value="${escapeAttr(notebook.id)}">${escapeHtml(notebook.name)}</option>`).join("")}</select></label>
<label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.flashcardDocumentPath}</div><input data-filter="path" class="b3-text-field fn__block" value="${escapeAttr(filters.path || "")}" placeholder="/"></label>
${flashcardTagFilterFields(tags, tagFilters)}
<label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.flashcardPriority}</div><select data-filter="priority" class="b3-select fn__block"><option value="">${window.siyuan.languages.all}</option>${priorityOptions}</select></label>
</div>
</div>
<label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.flashcardSessionMode}</div><select data-type="reviewMode" class="b3-select fn__block"><option value="normal">${window.siyuan.languages.flashcardReviewNormal}</option><option value="reinforcement">${window.siyuan.languages.flashcardReviewReinforcement}</option></select></label>
<label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.sort}</div><select data-type="order" class="b3-select fn__block"><option value="priorityDue">${window.siyuan.languages.sortDefault}</option><option value="due">${window.siyuan.languages.flashcardDueTime}</option><option value="added">${window.siyuan.languages.createdTime}</option><option value="random">${window.siyuan.languages.random}</option></select></label>
<label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.flashcardSessionNewLimit}</div><input data-type="newLimit" class="b3-text-field fn__block" required type="number" min="0" value="${current?.newLimit ?? window.siyuan.config.flashcard.newCardLimit}"></label>
<label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.flashcardSessionReviewLimit}</div><input data-type="reviewLimit" class="b3-text-field fn__block" required type="number" min="0" value="${current?.reviewLimit ?? window.siyuan.config.flashcard.reviewCardLimit}"></label>
</div><div class="b3-dialog__action"><button class="b3-button b3-button--cancel">${window.siyuan.languages.cancel}</button><div class="fn__space"></div><button class="b3-button b3-button--text">${current ? lang.save : lang.createDeck}</button></div>`,
        });
        const filterElements = [...dialog.element.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-filter]")];
        filterElements.forEach((element) => {
            element.value = filters[element.dataset.filter] || "";
        });
        const mode = dialog.element.querySelector('[data-type="reviewMode"]') as HTMLSelectElement;
        mode.value = current?.defaultReviewMode || "normal";
        const order = dialog.element.querySelector('[data-type="order"]') as HTMLSelectElement;
        order.value = current?.order?.mode || "priorityDue";
        const queryEnabled = dialog.element.querySelector('[data-type="queryEnabled"]') as HTMLInputElement;
        const queryFilters = dialog.element.querySelector('[data-type="queryFilters"]');
        const updateQueryEnabled = () => {
            filterElements.forEach((element) => element.disabled = !queryEnabled.checked);
            queryFilters.classList.toggle("fn__none", !queryEnabled.checked);
        };
        updateQueryEnabled();
        queryEnabled.addEventListener("change", updateQueryEnabled);
        let filtersChanged = revision === undefined && initialQuery === undefined;
        let tagsChanged = false;
        const tagFilter = bindFlashcardTagFilter(dialog.element, () => { filtersChanged = tagsChanged = true; });
        filterElements.forEach((element) => element.addEventListener("change", () => filtersChanged = true));
        const operationFor = createFlashcardV2Operation();
        const buttons = dialog.element.querySelectorAll<HTMLButtonElement>(".b3-dialog__action .b3-button");
        const input = dialog.element.querySelector<HTMLInputElement>('[data-type="name"]');
        const list = dialog.element.querySelector<HTMLElement>("[data-existing-decks]");
        const hint = dialog.element.querySelector<HTMLElement>("[data-name-hint]");
        if (current) {
            list.before(hint);
        }
        const updateName = () => {
            const value = input.value.trim();
            const {found, exact} = filterFlashcardDecks(list, value);
            const duplicate = exact && (!current || value.toLowerCase() !== displayName.trim().toLowerCase());
            const renaming = !!current && !!value && value !== displayName.trim() && !duplicate;
            buttons[1].disabled = !value || duplicate;
            list.classList.toggle("fn__none", !found || !!initialQuery || renaming);
            if (duplicate) {
                hint.textContent = initialQuery ? lang.flashcardDeckNameTaken : lang.flashcardDeckExists;
            } else if (renaming) {
                const names = {x: displayName, y: value};
                hint.textContent = lang.flashcardDeckRenameHint.replace(/\$\{([xy])\}/g, (_, key: keyof typeof names) => names[key]);
            } else {
                hint.textContent = "";
            }
            hint.classList.toggle("fn__none", !hint.textContent);
        };
        input.addEventListener("input", updateName);
        updateName();
        list.addEventListener("change", event => {
            const choice = event.target as HTMLInputElement;
            const selected = choice.checked ? decks.find(deck => deck.entityID === choice.value) : undefined;
            dialog.destroy();
            showEditor(selected, decks, tags);
        });
        buttons[0].addEventListener("click", () => dialog.destroy());
        buttons[1].addEventListener("click", () => {
            if (!validateFlashcardV2Fields(dialog.element)) {
                return;
            }
            const name = (dialog.element.querySelector('[data-type="name"]') as HTMLInputElement).value.trim();
            const newLimit = Number((dialog.element.querySelector('[data-type="newLimit"]') as HTMLInputElement).value);
            const reviewLimit = Number((dialog.element.querySelector('[data-type="reviewLimit"]') as HTMLInputElement).value);

            const values = Object.fromEntries(filterElements.map((element) => [element.dataset.filter, element.value.trim()]));
            const payload: IReviewSet = {
                id: entityID,
                name: current && name === displayName ? current.name : name,
                legacyDeckID: current?.legacyDeckID,
                queryAST: queryEnabled.checked ? filtersChanged ?
                    reviewSetQuery(values, current?.queryAST || initialQuery, tagsChanged ? tagFilter.values() : undefined) : current?.queryAST || initialQuery ||
                    {version: 1, root: {operator: "matchAll"}} : undefined,
                order: {mode: order.value as "priorityDue" | "due" | "added" | "random"},
                newLimit,
                reviewLimit,
                defaultReviewMode: mode.value as "normal" | "reinforcement",
            };
            const operation = operationFor(payload);
            void submitFlashcardV2Form(dialog.element, async () => {
                let saved = false;
                await fetchPost("/api/flashcard/mutateEntities", {
                    operationID: operation.operationID,
                    mutations: [{
                        entityType: "reviewSet",
                        entityID,
                        expectedRevisionID: revision?.revisionID,
                        requireAbsent: revision === undefined,
                        updatedAt: operation.changedAt,
                        payload: toFlashcardV2JSON(payload),
                    }],
                }, (mutationResponse) => {
                    saved = true;
                    const canContinue = dialog.element.isConnected && dialog.element.dataset.dialogClosing !== "true";
                    callback(readFlashcardV2Revision(mutationResponse.data.revisions[0], isFlashcardReviewSet), canContinue);
                    if (canContinue) {
                        dialog.destroy();
                    }
                });
                return saved;
            });
        });
        input.focus();
    };
    return loadFlashcardDeckRevisions(decks => fetchPost("/api/flashcard/listEntities", {
        entityType: "tag", options: {limit: 1000, offset: 0},
    }, response => {
        if (!canOpen()) { return; }
        showEditor(original, decks, response.data.entities.map(item => readFlashcardV2Revision(item, isFlashcardTag).payload));
    }), canOpen);
};

const renderFlashcardV2Preset = (revision: IFlashcardEntityRevision<IFlashcardPreset>, defaultPresetID?: string) => {
    const isDefault = revision.entityID === defaultPresetID;
    const retention = `${Number((revision.payload.requestRetention * 100).toFixed(10))}%`;
    return `<li class="b3-list-item b3-list-item--narrow card__v2-preset${isMobile() ? "" : " b3-list-item--hide-action"}" data-id="${escapeAttr(revision.entityID)}" data-revision="${escapeAttr(revision.revisionID)}">
<svg class="b3-list-item__graphic b3-list-item__graphic--first-line"><use xlink:href="#iconSettings"></use></svg>
<div class="card__v2-preset-content"><div>${escapeHtml(revision.payload.name)}${isDefault ? ` <span class="b3-list-item__meta">${escapeHtml(window.siyuan.languages.default)}</span>` : ""}</div>
<dl class="card__v2-preset-summary">
<div><dt>${escapeHtml(window.siyuan.languages.flashcardDailyNewLimit)}</dt><dd>${revision.payload.newLimit}</dd></div>
<div><dt>${escapeHtml(revision.payload.includeNewInReviewLimit ? window.siyuan.languages.flashcardDailyTotalLimit : window.siyuan.languages.flashcardDailyReviewLimit)}</dt><dd>${revision.payload.reviewLimit}</dd></div>
<div><dt>${escapeHtml(window.siyuan.languages.flashcardTargetRetention)}</dt><dd>${retention}</dd></div>
</dl></div>
<span data-type="copy" class="b3-list-item__action b3-tooltips b3-tooltips__w" aria-label="${window.siyuan.languages.copy}"><svg><use xlink:href="#iconCopy"></use></svg></span>
<span data-type="edit" class="b3-list-item__action b3-tooltips b3-tooltips__w" aria-label="${window.siyuan.languages.edit}"><svg><use xlink:href="#iconEdit"></use></svg></span>
${isDefault ? "" : `<span data-type="delete" class="b3-list-item__action b3-list-item__action--warning b3-tooltips b3-tooltips__w" aria-label="${window.siyuan.languages.delete}"><svg><use xlink:href="#iconTrashcan"></use></svg></span>`}
</li>`;
};

const parseFlashcardV2PresetWeights = (value: string) => {
    const parts = value.split(",").map((part) => part.trim());
    if (parts.length !== 19 || parts.some((part) => part === "")) {
        return;
    }
    const weights = parts.map(Number);
    return weights.every(Number.isFinite) ? weights : undefined;
};

const openFlashcardV2PresetEditor = (revision: IFlashcardEntityRevision<IFlashcardPreset> | undefined,
    onSaved: (saved: IFlashcardEntityRevision<IFlashcardPreset>) => void, defaultWeights: number[], initial?: Partial<IFlashcardPreset>) => {
    const current = revision?.payload || initial;
    const retention = current?.requestRetention ?? 0.9;
    const interval = current?.maximumInterval ?? 36500;
    const lang = window.siyuan.languages;
    const dialog = new Dialog({
        titleIcon: "iconSettings",
        title: window.siyuan.languages.flashcardPreset,
        width: isMobile() ? "92vw" : "560px",
        height: "82vh",
        content: `<div class="b3-dialog__content card__v2-form">
<label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.name}</div><input data-type="name" required class="b3-text-field fn__block" value="${escapeAttr(current?.name || "")}"></label>
<label class="b3-label"><div class="b3-label__text">${lang.flashcardTargetRetention}</div><input data-type="retention" class="b3-text-field fn__block" required type="number" min="0.01" max="0.99" step="0.01" value="${revision ? retention : Math.min(0.99, Math.max(0.01, Math.round(retention * 100) / 100))}"><div class="b3-label__text ft__on-surface">${lang.flashcardFSRSParamRequestRetentionTip}</div></label>
<label class="b3-label"><div class="b3-label__text">${lang.flashcardDailyNewLimit}</div><input data-type="newLimit" class="b3-text-field fn__block" required type="number" min="0" step="1" value="${current?.newLimit ?? 20}"></label>
<label class="b3-label"><div data-type="reviewLimitLabel" class="b3-label__text">${current?.includeNewInReviewLimit ? lang.flashcardDailyTotalLimit : lang.flashcardDailyReviewLimit}</div><input data-type="reviewLimit" class="b3-text-field fn__block" required type="number" min="0" step="1" value="${current?.reviewLimit ?? 200}"><div class="b3-label__text ft__on-surface">${lang.flashcardDailyLimitTip}</div></label>
<label class="b3-label"><div class="fn__flex"><input data-type="includeNewInReviewLimit" class="b3-switch fn__flex-center" type="checkbox"${current?.includeNewInReviewLimit ? " checked" : ""}><span class="fn__space"></span>${lang.flashcardIncludeNewInReviewLimit}</div><div class="b3-label__text ft__on-surface">${lang.flashcardIncludeNewInReviewLimitTip}</div></label>
<details class="card__v2-details card__v2-disclosure"><summary>${flashcardV2DisclosureIcon}<span>${lang.configGroupAdvanced}</span></summary><div class="card__v2-form-section">
<div class="card__v2-form-section">
<label class="b3-label"><div class="b3-label__text">${lang.flashcardPresetMaximumInterval}</div><input data-type="maximumInterval" class="b3-text-field fn__block" required type="number" min="1" max="36500" step="1" value="${revision ? interval : Math.min(36500, interval)}"><div class="b3-label__text ft__on-surface">${lang.flashcardFSRSParamMaximumIntervalTip}</div></label>
<label class="b3-label"><div class="b3-label__text">${lang.flashcardPresetWeights}</div><textarea data-type="weights" class="b3-text-field fn__block">${escapeHtml((current?.weights || defaultWeights).join(","))}</textarea><div class="b3-label__text ft__on-surface">${lang.flashcardPresetWeightsTip}</div></label>
<div class="fn__flex"><button data-type="reset-weights" type="button" class="b3-button b3-button--outline">${lang.flashcardResetPresetWeights}</button></div>
</div>
<div class="fn__hr"></div>
<div class="card__v2-form-section">
<label class="b3-label"><div class="b3-label__text">${lang.flashcardLeechThreshold}</div><input data-type="leechThreshold" class="b3-text-field fn__block" required type="number" min="0" step="1" value="${current?.leechThreshold ?? 8}"><div class="b3-label__text ft__on-surface">${lang.flashcardLeechThresholdTip}</div></label>
<label class="b3-label"><div class="b3-label__text">${lang.flashcardLeechAction}</div><select data-type="leechAction" class="b3-select fn__block"><option value="tag">${lang.flashcardLeechMark}</option><option value="suspend">${lang.flashcardLeechAutoSuspend}</option><option value="tagAndSuspend">${lang.flashcardLeechMarkAndSuspend}</option></select></label>
</div>
<div class="fn__hr"></div>
<div class="card__v2-form-section">
<div class="ft__on-surface">${lang.flashcardBurySiblingsTip}</div>
<label class="b3-label fn__flex-center"><input data-type="buryNew" class="b3-switch fn__flex-center" type="checkbox"${current?.buryNewSiblings ? " checked" : ""}><span class="fn__space"></span>${lang.flashcardBuryNewSiblings}</label>
<label class="b3-label fn__flex-center"><input data-type="buryReview" class="b3-switch fn__flex-center" type="checkbox"${current?.buryReviewSiblings ? " checked" : ""}><span class="fn__space"></span>${lang.flashcardBuryReviewSiblings}</label>
</div>
</div></details>
</div><div class="b3-dialog__action"><button class="b3-button b3-button--cancel">${window.siyuan.languages.cancel}</button><div class="fn__space"></div><button class="b3-button b3-button--text">${window.siyuan.languages.confirm}</button></div>`,
    });
    const entityID = revision?.entityID || genUUID();
    const operationFor = createFlashcardV2Operation();
    const buttons = dialog.element.querySelectorAll<HTMLButtonElement>(".b3-dialog__action .b3-button");
    const includeNew = dialog.element.querySelector<HTMLInputElement>('[data-type="includeNewInReviewLimit"]');
    includeNew.addEventListener("change", () => {
        dialog.element.querySelector('[data-type="reviewLimitLabel"]').textContent =
            includeNew.checked ? lang.flashcardDailyTotalLimit : lang.flashcardDailyReviewLimit;
    });
    const leechAction = dialog.element.querySelector('[data-type="leechAction"]') as HTMLSelectElement;
    leechAction.value = current?.leechAction || "tag";
    const weightsField = dialog.element.querySelector<HTMLTextAreaElement>('[data-type="weights"]');
    dialog.element.querySelector('[data-type="reset-weights"]').addEventListener("click", () => {
        weightsField.value = defaultWeights.join(",");
        weightsField.focus();
    });
    buttons[0].addEventListener("click", () => dialog.destroy());
    buttons[1].addEventListener("click", () => {
        const unchanged = (field: HTMLInputElement) => Boolean(revision) &&
            (field.dataset.type === "retention" && field.valueAsNumber === retention ||
                field.dataset.type === "maximumInterval" && field.valueAsNumber === interval);
        if (!validateFlashcardV2Fields(dialog.element, unchanged)) {
            return;
        }
        const name = (dialog.element.querySelector('[data-type="name"]') as HTMLInputElement).value.trim();
        const requestRetention = Number((dialog.element.querySelector('[data-type="retention"]') as HTMLInputElement).value);
        const maximumInterval = Number((dialog.element.querySelector('[data-type="maximumInterval"]') as HTMLInputElement).value);
        const newLimit = Number((dialog.element.querySelector('[data-type="newLimit"]') as HTMLInputElement).value);
        const reviewLimit = Number((dialog.element.querySelector('[data-type="reviewLimit"]') as HTMLInputElement).value);
        const leechThreshold = Number((dialog.element.querySelector('[data-type="leechThreshold"]') as HTMLInputElement).value);
        const weights = parseFlashcardV2PresetWeights(weightsField.value);
        if (!weights) {
            weightsField.closest("details").open = true;
            weightsField.focus();
            showMessage(lang.flashcardPresetWeightsTip);
            return;
        }
        const payload: IFlashcardPreset = {
            id: entityID,
            name,
            schedulerVersion: "go-fsrs-v3.3.1-fsrs6",
            requestRetention,
            maximumInterval,
            weights,
            newLimit,
            reviewLimit,
            includeNewInReviewLimit: includeNew.checked !== Boolean(revision?.payload.includeNewInReviewLimit) ? includeNew.checked : undefined,
            buryNewSiblings: (dialog.element.querySelector('[data-type="buryNew"]') as HTMLInputElement).checked,
            buryReviewSiblings: (dialog.element.querySelector('[data-type="buryReview"]') as HTMLInputElement).checked,
            leechThreshold,
            leechAction: leechAction.value as "tag" | "suspend" | "tagAndSuspend",
        };
        const operation = operationFor(payload);
        void submitFlashcardV2Form(dialog.element, async () => {
            let saved = false;
            await fetchPost("/api/flashcard/mutateEntities", {
                operationID: operation.operationID,
                mutations: [{
                    entityType: "schedulerPreset",
                    entityID,
                    expectedRevisionID: revision?.revisionID,
                    requireAbsent: revision === undefined,
                    updatedAt: operation.changedAt,
                    payload: toFlashcardV2JSON(payload),
                }],
            }, (response) => {
                saved = true;
                onSaved(readFlashcardV2Revision(response.data.revisions[0], isFlashcardPreset));
                dialog.destroy();
            });
            return saved;
        });
    });
    (dialog.element.querySelector('[data-type="name"]') as HTMLInputElement).focus();
};

let openingFlashcardV2Presets = false;

export const openFlashcardV2Presets = (source?: HTMLElement) => {
    if (openingFlashcardV2Presets || window.siyuan.config.readonly) { return; }
    const isCurrent = () => !window.siyuan.config.readonly && (!source ||
        source.isConnected && source.closest<HTMLElement>("[data-dialog-closing]")?.dataset.dialogClosing !== "true");
    const release = () => { openingFlashcardV2Presets = false; };
    openingFlashcardV2Presets = true;
    ensureFlashcardV2(() => {
        let opened = false;
        fetchPost("/api/flashcard/listEntities", {
            entityType: "schedulerPreset",
            options: {limit: 1000, offset: 0},
        }, (response) => {
            if (!isCurrent()) { return; }
            const {defaultPresetID, defaultPresetWeights = []} = response.data;
            const revisions = response.data.entities.map((revision) => readFlashcardV2Revision(revision, isFlashcardPreset));
            const renderPreset = (entry: IFlashcardEntityRevision<IFlashcardPreset>) => renderFlashcardV2Preset(entry, defaultPresetID);
            const dialog = new Dialog({
                destroyCallback: release,
                titleIcon: "iconSettings",
                title: window.siyuan.languages.flashcardPreset,
                width: isMobile() ? "92vw" : "640px",
                height: "70vh",
                content: `<div class="b3-dialog__content card__v2-panel">
<div class="card__v2-panel-toolbar"><span class="fn__flex-1"></span><button data-type="create" class="b3-button b3-button--text"><svg><use xlink:href="#iconAdd"></use></svg>${window.siyuan.languages.new}</button></div>
<ul class="b3-list b3-list--background fn__flex-1 card__v2-panel-list">${revisions.map(renderPreset).join("")}</ul></div>`,
            });
            opened = true;
            dialog.element.addEventListener("click", (event) => {
                const target = (event.target as HTMLElement).closest("[data-type]") as HTMLElement;
                if (!target || window.siyuan.config.readonly) {
                    return;
                }
                if (target.dataset.type === "create") {
                    openFlashcardV2PresetEditor(undefined, (saved) => {
                        revisions.unshift(saved);
                        dialog.element.querySelector(".b3-list").insertAdjacentHTML("afterbegin",
                            renderPreset(saved));
                    }, defaultPresetWeights, {
                        ...(revisions.find((entry) => entry.entityID === defaultPresetID) || revisions[0])?.payload,
                        name: "",
                        includeNewInReviewLimit: false,
                        buryNewSiblings: false,
                        buryReviewSiblings: false,
                    });
                    return;
                }
                const item = target.closest(".b3-list-item") as HTMLElement;
                const index = revisions.findIndex((entry) => entry.entityID === item?.dataset.id);
                if (index < 0) {
                    return;
                }
                if (target.dataset.type === "edit") {
                    openFlashcardV2PresetEditor(revisions[index], (saved) => {
                        revisions[index] = saved;
                        item.outerHTML = renderPreset(saved);
                    }, defaultPresetWeights);
                    return;
                }
                if (target.dataset.type === "copy") {
                    openFlashcardV2PresetEditor(undefined, (saved) => {
                        revisions.unshift(saved);
                        dialog.element.querySelector(".b3-list").insertAdjacentHTML("afterbegin",
                            renderPreset(saved));
                    }, defaultPresetWeights, {...revisions[index].payload, name: ""});
                    return;
                }
                if (target.dataset.type === "delete" && revisions[index].entityID !== defaultPresetID) {
                    confirmDialog({
                        title: window.siyuan.languages.deleteOpConfirm,
                        text: window.siyuan.languages.confirmDelete,
                        confirm: () => {
                            fetchPost("/api/flashcard/mutateEntities", {
                                operationID: genUUID(),
                                mutations: [{
                                    entityType: "schedulerPreset",
                                    entityID: revisions[index].entityID,
                                    expectedRevisionID: revisions[index].revisionID,
                                    updatedAt: Date.now(),
                                    deleted: true,
                                }],
                            }, () => {
                                revisions.splice(index, 1);
                                item.remove();
                            });
                        },
                        isDelete: true,
                    });
                }
            });
        }).finally(() => { if (!opened) { release(); } });
    }, {isCurrent, cancelled: release, failed: release});
};

const openFlashcardV2ReviewSetSession = (app: App, reviewSetID: string, name: string,
    defaultMode: "normal" | "reinforcement", query?: IFlashcardQueryAST,
    scope?: {name: string; label: string; query: IFlashcardQueryAST},
    documentTree = false) => {
    openFlashcardV2ReviewConfig(documentTree || scope ? window.siyuan.languages.flashcardCustomReview : name, defaultMode, options =>
        openFlashcardV2ReviewSession(app, reviewSetID, (options.query && scope?.name) || name,
            {...options, query: options.query ?? query}), scope, documentTree ? "documentTree" : undefined);
};

const flashcardV2SourceTypeLabels = () => {
    const sourceTypeLabels: Record<string, string> = {
        block: window.siyuan.languages.flashcardBlockCard,
        "multi-block": window.siyuan.languages.riffCard,
        qa: window.siyuan.languages.flashcardQA,
        cloze: window.siyuan.languages.flashcardClozeCards,
        ordered: window.siyuan.languages.flashcardOrdered,
        "image-occlusion": window.siyuan.languages.flashcardImageOcclusion,
        choice: window.siyuan.languages.flashcardChoiceQuestion,
        "multi-line": window.siyuan.languages.flashcardMultiLine,
        "typed-answer": window.siyuan.languages.flashcardTypedAnswer,
        anki: "Anki",
        "av-row": window.siyuan.languages.database,
    };
    listFlashcardV2PluginTypes().forEach((plugin) => {
        sourceTypeLabels[plugin.sourceType] = plugin.registration.displayName || plugin.registration.typeName;
    });
    return sourceTypeLabels;
};

const managedCardMetrics = (state: IFlashcardSearchResult["reviewState"]) => {
    const date = new Date(state.due);
    const due = state.due > 0 && Number.isFinite(date.getTime()) ? date : undefined;
    const dayNumber = (local: Date) => Date.UTC(local.getFullYear(), local.getMonth(), local.getDate()) / 86400000;
    const days = due ? dayNumber(due) - dayNumber(new Date()) : undefined;
    const relative = due ? new Intl.RelativeTimeFormat(undefined, {numeric: "auto"}).format(days, "day") : "—";
    const metric = (value: number) => Number.isFinite(value) ? value.toLocaleString(undefined, {maximumFractionDigits: 2}) : "—";
    return `<span class="card__v2-managed-metrics">
<span data-management-cell="due"${days < 0 ? ' class="ft__error"' : days === 0 ? " data-due-today" : ""}>${due ? `<time datetime="${due.toISOString()}" title="${escapeAttr(due.toLocaleString())}">${escapeHtml(relative)}</time>` : "—"}</span>
<span data-management-cell="reps">${metric(state.reps)}</span><span data-management-cell="interval">${metric(state.scheduledDays)}</span>
<span data-management-cell="difficulty">${metric(state.difficulty)}</span><span data-management-cell="stability">${metric(state.stability)}</span>
</span>`;
};

const managedCardHeader = (grouped: boolean, sort: IFlashcardManagementDialog["sort"],
    columns: IFlashcardManagementColumnLayout[]) => {
    const lang = window.siyuan.languages;
    return `<li class="b3-list-item b3-list-item--narrow b3-list-item--header card__v2-managed-header">
<input type="checkbox" data-type="selectPage" class="card__manage-select" aria-label="${escapeAttr(lang.selectAll)}">
${columns.map(({key}) => {
        const column = flashcardManagementColumns.find(item => item.key === key);
        const label = escapeHtml(lang[column.label]);
        const order = sort?.sortBy === key ? sort.sortDescending ? "desc" : "asc" : "";
        const sortLabel = escapeAttr(order ? lang[column.label] + " - " + lang[order] : lang[column.label]);
        return `<div data-management-column="${key}" data-management-cell="${key}" draggable="true" title="${sortLabel}">
${!grouped && "sortable" in column ? `<button type="button" data-type="sortColumn" data-sort-key="${key}" class="b3-button b3-button--text" aria-pressed="${!!order}" aria-label="${sortLabel}"><span>${label}</span>${order ? `<svg aria-hidden="true"><use xlink:href="#icon${order === "asc" ? "Up" : "Down"}"></use></svg>` : ""}</button>` : `<span>${key === "flag" ? "" : label}</span>`}
<button type="button" class="card__manage-column-grip" data-resize-column aria-label="${escapeAttr(lang.width + " - " + lang[column.label])}" aria-keyshortcuts="ArrowLeft ArrowRight Alt+ArrowLeft Alt+ArrowRight"></button></div>`;
    }).join("")}</li>`;
};

export const confirmFlashcardSourcePurge = async (options: {
    sourceID: string;
    title: string;
    status: "active" | "deleted";
    signal: AbortSignal;
    canPurge?: () => boolean;
    onConfirm: (purge: () => Promise<boolean>) => Promise<boolean>;
}) => {
    const {sourceID, title, signal, status} = options;
    const canPurge = () => !signal.aborted && !window.siyuan.config.readonly && (!options.canPurge || options.canPurge());
    if (!canPurge()) { return; }
    const response = await fetchSyncPost("/api/flashcard/manageSourceLifecycle",
        {sourceID, action: status === "active" ? "previewPurgeActive" : "previewPurge"}, undefined, true, signal);
    if (!canPurge() || response.code !== 0 || !response.data.purgePreview) { return; }
    const {cardCount, reviewCount, token} = response.data.purgePreview;
    const request = {
        operationID: genUUID(), sourceID, action: status === "active" ? "purgeActive" : "purge",
        changedAt: Date.now(), purgeToken: token, expectedRevision: response.data.sourceRevision.revisionID,
    };
    const lang = window.siyuan.languages;
    const tip = lang.flashcardPurgeSourceTip.replace("${cards}", String(cardCount)).replace("${reviews}", String(reviewCount));
    confirmDialog({
        title: lang.flashcardPurgeSource,
        text: `<strong>${escapeHtml(title || sourceID)}</strong><div class="fn__hr"></div>${escapeHtml(tip)}`,
        isDelete: true,
        confirmLabel: lang.flashcardPurgeSource,
        confirm: async () => {
            if (!canPurge()) { return false; }
            return options.onConfirm(async () => {
                const result = await fetchSyncPost("/api/flashcard/manageSourceLifecycle", request);
                if (result.code !== 0) { return false; }
                void refreshFlashcardV2Badges();
                return true;
            });
        },
    });
};

const addPurgeSourceAction = (menu: Menu, card: IFlashcardSearchResult, refresh: () => void, signal: AbortSignal, icon?: string) => {
    if (card?.sourceStatus !== "deleted") { return; }
    menu.addItem({
        icon,
        label: window.siyuan.languages.flashcardPurgeSource,
        disabled: window.siyuan.config.readonly || card.hasUnresolvedConflict,
        click: () => confirmFlashcardSourcePurge({
            sourceID: card.card.sourceID, title: card.sourceTitle || card.sourceBlockID, status: "deleted", signal,
            onConfirm: async purge => {
                if (!await purge()) { return false; }
                refresh();
                return true;
            },
        }),
    });
};

export const confirmFlashcardSourceRemoval = async (sourceID: string, refresh?: () => void, signal?: AbortSignal,
    canRemove = () => true) => {
    if (!canRemove()) { return; }
    const lang = window.siyuan.languages;
    const response = await fetchSyncPost("/api/flashcard/queryCards", {
        query: {version: 1, root: {operator: "predicate", field: "sourceID", comparator: "equal", value: sourceID}},
        options: {now: Date.now(), includeInactive: true, includeSuspended: true, includeBuried: true,
            includePaused: true, includeConflicts: true},
    }, undefined, true, signal);
    if (signal?.aborted || response.code !== 0 || !canRemove()) { return; }
    const cards = response.data.cards as IFlashcardSearchResult[];
    if (!cards.length || cards[0].sourceStatus === "deleted") { return; }
    const types = flashcardV2SourceTypeLabels();
    const rows = cards.map(({card, sourceType, reviewState}, index) => {
        const variant = card.variantKey === "forward" ? lang.flashcardDirectionForward :
            card.variantKey === "reverse" ? lang.flashcardDirectionReverse : String(index + 1);
        return `<li><span title="${escapeAttr(card.id)}">${escapeHtml(types[sourceType] || sourceType)} - ${escapeHtml(variant)}</span><span>${escapeHtml(lang.flashcardReviews)} ${reviewState.reps}</span></li>`;
    }).join("");
    const operationID = genUUID();
    const changedAt = Date.now();
    confirmDialog({
        title: lang.flashcardRemoveSource,
        text: `<p>${escapeHtml(cards[0].sourceTitle || cards[0].sourceBlockID || sourceID)}</p><p>${escapeHtml(lang.flashcardRemoveSourceTip)}</p><ul class="card__v2-remove-source-cards">${rows}</ul>`,
        isDelete: true,
        confirmLabel: lang.remove,
        confirm: async () => {
            if (!canRemove()) { return false; }
            const result = await fetchSyncPost("/api/flashcard/manageSourceLifecycle",
                {operationID, sourceID, action: "delete", changedAt});
            if (result.code !== 0) { return false; }
            void refreshFlashcardV2Badges();
            refresh?.();
            return true;
        },
    });
};

const renderManagedCard = (result: IFlashcardSearchResult, reviewSetID = "",
    selectedCardIDs: ReadonlySet<string> = new Set(), flagDefinitions: IFlashcardFlagDefinition[] = [],
    grouped = false, position = 0, tagNames: ReadonlyMap<string, string> = new Map(), openPendingSource = false) => {
    const type = flashcardV2SourceTypeLabels()[result.sourceType] || result.sourceType;
    const variant = result.card.variantKey === "forward" ? window.siyuan.languages.flashcardDirectionForward :
        result.card.variantKey === "reverse" ? window.siyuan.languages.flashcardDirectionReverse : "";
    const kind = result.sourceType === "choice" ? window.siyuan.languages.flashcardTypeChoice : type;
    const groupedTitle = ["cloze", "image-occlusion"].includes(result.sourceType) ? kind : `${kind} ${variant || position + 1}`;
    const kindLabel = result.sourceType === "qa" && variant ? `${kind} ${variant}` : kind;
    const title = result.sourceTitle?.replaceAll(Constants.ZWSP, "").trim() ||
        (result.sourceType === "image-occlusion" ? type : result.sourceBlockID || result.card.id);
    const statuses = [managementReviewStateLabel(result.reviewState.state)];
    if (result.card.editLater) {
        statuses.push(window.siyuan.languages.flashcardPendingEdits);
    }
    if (result.reviewState.suspended) {
        statuses.push(window.siyuan.languages.flashcardStateSuspended);
    }
    if ((result.reviewState.buriedUntil || 0) > Date.now()) {
        statuses.push(window.siyuan.languages.flashcardStateBuried);
    }
    const generationLabels: Record<string, string> = {
        disabledByTemplate: window.siyuan.languages.flashcardDisabledCards,
        orphaned: window.siyuan.languages.flashcardOrphanedCards,
        deleted: window.siyuan.languages.flashcardDeletedCards,
    };
    if (generationLabels[result.card.generationStatus]) {
        statuses.push(generationLabels[result.card.generationStatus]);
    }
    const tags = (result.cardTagIDs || []).map(id => tagNames.get(id)).filter(Boolean);
    const openSourceButton = openPendingSource && result.sourceBlockID ?
        `<button type="button" data-type="openPendingSource" class="b3-button b3-button--outline b3-button--wrap"><svg aria-hidden="true"><use xlink:href="#iconOpen"></use></svg>${escapeHtml(window.siyuan.languages.flashcardOpenSourceInEditor)}</button>` : "";
    return `<li class="b3-list-item b3-list-item--narrow b3-list-item--hide-action card__v2-managed-card${result.card.editLater ? " card__v2-managed-card--edit-later" : ""}" data-id="${escapeAttr(result.card.id)}" data-flag="${result.card.flag}"${selectedCardIDs.has(result.card.id) ? " data-selected" : ""}>
<span class="card__v2-managed-leading">
<input data-type="selectCard" aria-label="${escapeAttr(grouped ? groupedTitle : title)}" type="checkbox"${selectedCardIDs.has(result.card.id) ? " checked" : ""}>
<button type="button" data-type="flag" data-management-cell="flag" data-menu="true" aria-haspopup="menu" data-position="north" class="block__icon block__icon--show block__icon--touch ariaLabel" aria-label="${escapeAttr(window.siyuan.languages.flashcardFlag)} - ${escapeAttr(flashcardV2FlagLabel(result.card.flag, flagDefinitions))}"${flashcardFlagStyle(result.card.flag)}><svg><use xlink:href="#${flashcardV2FlagIcon(result.card.flag)}"></use></svg></button>
</span>
<span class="card__v2-managed-main">
<span class="card__v2-managed-text" data-management-cell="front">
<button data-type="preview" data-card-front${result.sourceBlockID ? " data-can-preview-source" : ""} class="card__v2-managed-title" aria-label="${escapeAttr(`${window.siyuan.languages.flashcardPreview} - ${title}`)}">${escapeHtml(title)}</button>
<span data-card-back class="card__v2-managed-summary"></span>
</span>
${result.card.editLater?.note ? `<span class="card__v2-edit-later-note ft__on-surface">${escapeHtml(result.card.editLater.note)}</span>` : ""}
${result.card.editLater ? `<span class="card__v2-edit-later-tools">${result.sourceBlockID ? `<button data-type="editCard" class="b3-button b3-button--outline b3-button--wrap"><svg><use xlink:href="#iconEdit"></use></svg>${window.siyuan.languages.edit}</button>` : ""}${openSourceButton}<button data-type="editLater" class="b3-button b3-button--text b3-button--wrap">${window.siyuan.languages.flashcardEditLaterComplete}</button></span>` : ""}
</span>
<span class="card__v2-managed-details"><span data-card-kind data-management-cell="kind">${escapeHtml(grouped ? groupedTitle : kindLabel)}</span><span class="card__manage-row-status" data-management-cell="status" data-review-state="${escapeAttr(result.reviewState.state)}">${statuses.map(status => `<span class="card__v2-managed-badge">${escapeHtml(status)}</span>`).join("")}</span><span class="card__manage-compact-detail">${window.siyuan.languages.flashcardReviews} ${result.reviewState.reps}</span><span data-management-cell="priority">${result.effectivePriority === "unset" ? "—" : escapeHtml(priorityLabel(result.effectivePriority))}</span></span>
${managedCardMetrics(result.reviewState)}
<span class="card__manage-row-deck" data-management-cell="deck">—</span>
<span class="card__manage-row-tags" data-management-cell="tags" title="${escapeAttr(tags.join(" · "))}">${tags.length ? tags.map(tag => `<span>${escapeHtml(tag)}</span>`).join("") : "—"}</span>
${result.sourceType === "qa" ? `<span data-type="direction" class="fn__none b3-list-item__action b3-tooltips b3-tooltips__w" aria-label="${window.siyuan.languages.flashcardDirectionSettings}"><svg><use xlink:href="#iconBoth"></use></svg></span>` : ""}
<span data-type="preset" class="fn__none b3-list-item__action b3-tooltips b3-tooltips__w" aria-label="${window.siyuan.languages.flashcardPreset}"><svg><use xlink:href="#iconSettings"></use></svg></span>
<span data-type="priority" class="fn__none"></span>
<span data-type="tags" class="fn__none b3-list-item__action b3-tooltips b3-tooltips__w" aria-label="${window.siyuan.languages.flashcardTag}"><svg><use xlink:href="#iconTag"></use></svg></span>

<span data-type="bury" class="fn__none"></span>
<span data-type="due" class="fn__none b3-list-item__action b3-tooltips b3-tooltips__w" aria-label="${window.siyuan.languages.setDueTime}"><svg><use xlink:href="#iconCalendar"></use></svg></span>
<span data-type="history" class="fn__none b3-list-item__action b3-tooltips b3-tooltips__w" aria-label="${window.siyuan.languages.flashcardReviewHistory}"><svg><use xlink:href="#iconHistory"></use></svg></span>
<span data-type="sourceHistory" class="fn__none" aria-label="${window.siyuan.languages.flashcardSourceHistory}"></span>
${reviewSetID ? `<span data-type="exclude" class="fn__none b3-list-item__action b3-list-item__action--warning b3-tooltips b3-tooltips__w" aria-label="${window.siyuan.languages.remove}"><svg><use xlink:href="#iconClose"></use></svg></span>` : '<span data-type="membership" class="fn__none"></span>'}
<span data-type="reset" class="fn__none b3-list-item__action b3-tooltips b3-tooltips__w" aria-label="${window.siyuan.languages.reset}"><svg><use xlink:href="#iconUndo"></use></svg></span>
<span class="card__manage-row-actions">
<button type="button" data-type="suspend" class="b3-list-item__action b3-tooltips b3-tooltips__w" aria-label="${result.reviewState.suspended ? window.siyuan.languages.flashcardResumeReview : window.siyuan.languages.flashcardSuspendUntilResumed}"><svg><use xlink:href="#icon${result.reviewState.suspended ? "PlayOutline" : "Pause"}"></use></svg></button>
<button data-type="previewFull" type="button" class="b3-list-item__action b3-tooltips b3-tooltips__w" aria-label="${escapeAttr(window.siyuan.languages.flashcardPreview)}"><svg aria-hidden="true"><use xlink:href="#iconPreview"></use></svg></button>
<button data-type="more" data-menu="true" class="b3-list-item__action b3-tooltips b3-tooltips__w" aria-label="${window.siyuan.languages.more}"><svg><use xlink:href="#iconMore"></use></svg></button>
</span>
</li>`;
};

const renderManagedCards = (cards: IFlashcardSearchResult[], grouped: boolean, reviewSetID = "",
    selectedCardIDs: ReadonlySet<string> = new Set(), flagDefinitions: IFlashcardFlagDefinition[] = [],
    tagNames: ReadonlyMap<string, string> = new Map(), openPendingSource = false) => {
    if (!grouped) {
        return cards.map((card) => renderManagedCard(card, reviewSetID, selectedCardIDs, flagDefinitions,
            false, 0, tagNames, openPendingSource)).join("");
    }
    const sources = new Map<string, IFlashcardSearchResult[]>();
    cards.forEach((card) => {
        const sourceCards = sources.get(card.card.sourceID) || [];
        sourceCards.push(card);
        sources.set(card.card.sourceID, sourceCards);
    });
    return [...sources.entries()].map(([sourceID, sourceCards]) => {
        const deleted = sourceCards[0].sourceStatus === "deleted";
        const editable = ["cloze", "ordered", "image-occlusion", "choice", "multi-line", "typed-answer"]
            .includes(sourceCards[0].sourceType);
        return `<li class="b3-list-item b3-list-item--narrow b3-list-item--focus b3-list-item--hide-action card__v2-managed-source" data-source-id="${escapeAttr(sourceID)}">
<svg class="b3-list-item__graphic"><use xlink:href="#iconFile"></use></svg>
<span class="b3-list-item__text">${escapeHtml(sourceCards[0].sourceTitle || sourceCards[0].sourceBlockID || sourceID)}</span>
<span class="b3-list-item__meta">${sourceCards.length}</span>
<span data-type="sourceHistory" class="fn__none b3-list-item__action b3-tooltips b3-tooltips__w" aria-label="${window.siyuan.languages.flashcardSourceHistory}"><svg><use xlink:href="#iconHistory"></use></svg></span>
${editable && !deleted ? `<span data-type="editSource" class="b3-list-item__action b3-tooltips b3-tooltips__w" aria-label="${window.siyuan.languages.edit}"><svg><use xlink:href="#iconEdit"></use></svg></span>` : ""}
<span data-type="sourceTags" class="fn__none b3-list-item__action b3-tooltips b3-tooltips__w" aria-label="${window.siyuan.languages.flashcardSourceTags}"><svg><use xlink:href="#iconTag"></use></svg></span>
<span data-type="sourcePreset" class="fn__none b3-list-item__action b3-tooltips b3-tooltips__w" aria-label="${window.siyuan.languages.flashcardSourcePreset}"><svg><use xlink:href="#iconSettings"></use></svg></span>
<span data-type="documentPolicy" class="fn__none b3-list-item__action b3-tooltips b3-tooltips__w" aria-label="${window.siyuan.languages.flashcardDocumentSettings}"><svg><use xlink:href="#iconFile"></use></svg></span>
<span data-type="notebookPolicy" class="fn__none b3-list-item__action b3-tooltips b3-tooltips__w" aria-label="${window.siyuan.languages.flashcardNotebookSettings}"><svg><use xlink:href="#iconFilesRoot"></use></svg></span>
<span data-type="sourceLifecycle" class="fn__none b3-list-item__action${deleted ? "" : " b3-list-item__action--warning"} b3-tooltips b3-tooltips__w" aria-label="${deleted ? window.siyuan.languages.flashcardRestoreSource : window.siyuan.languages.flashcardRemoveSource}"><svg><use xlink:href="#icon${deleted ? "Undo" : "Trashcan"}"></use></svg></span>
<button data-type="sourceMore" data-menu="true" class="b3-list-item__action b3-tooltips b3-tooltips__w" aria-label="${window.siyuan.languages.more}"><svg><use xlink:href="#iconMore"></use></svg></button>
</li>${sourceCards.map((card, index) => renderManagedCard(card, reviewSetID, selectedCardIDs, flagDefinitions,
            true, index, tagNames, openPendingSource)).join("")}`;
    }).join("");
};

const setFlashcardV2ReviewSetMembership = async (reviewSetID: string, cardIDs: string[],
    mode: "include" | "exclude" | "automatic",
    operation: {operationID: string, changedAt: number}) => {
    let saved = false;
    await fetchPost("/api/flashcard/setReviewSetMemberships", {
        ...operation,
        reviewSetID,
        cardIDs,
        mode,
    }, () => { saved = true; });
    return saved;
};

const createFlashcardV2MembershipSubmission = () => {
    let operationFor = createFlashcardV2Operation();
    let pending = false;
    let previous: string;
    let completed = 0;
    return {
        get pending() { return pending; },
        submit: async (reviewSetID: string, cardIDs: string | string[],
            mode: "include" | "exclude" | "automatic", callback: () => void) => {
            if (pending) { return false; }
            pending = true;
            const ids = [...new Set(typeof cardIDs === "string" ? [cardIDs] : cardIDs)].sort();
            const signature = JSON.stringify({reviewSetID, ids, mode});
            if (signature !== previous) {
                completed = 0;
                previous = signature;
            }
            try {
                while (completed < ids.length) {
                    const batch = ids.slice(completed, completed + flashcardV2ManagementBatchSize);
                    const operation = operationFor({reviewSetID, cardIDs: batch, mode});
                    if (!await setFlashcardV2ReviewSetMembership(reviewSetID, batch, mode, operation)) {
                        return false;
                    }
                    completed += batch.length;
                    operationFor = createFlashcardV2Operation();
                }
                completed = 0;
                callback();
                return true;
            } finally {
                pending = false;
            }
        },
    };
};

const flashcardDeckChoice = (id: string, name: string, checked = false) =>
    `<label class="card__v2-checkbox" data-deck-name="${escapeAttr(name)}"><input type="checkbox" data-deck-choice value="${escapeAttr(id)}"${checked ? " checked" : ""}><span>${escapeHtml(name)}</span></label>`;

const saveFlashcardV2Membership = async (decks: string[], cardIDs: string | string[], mode: "include" | "exclude" | "automatic",
    submission: ReturnType<typeof createFlashcardV2MembershipSubmission>, onSaved: () => void) => {
    if (mode === "automatic") {
        return decks.length === 1 && submission.submit(decks[0], cardIDs, mode, onSaved);
    }
    // 按实际归属跳过无需变更的卡片，避免把动态匹配固定为手动加入，或为包外卡片新增排除规则。
    const ids = [...new Set(typeof cardIDs === "string" ? [cardIDs] : cardIDs)];
    const now = Date.now();
    for (let start = 0; start < ids.length; start += flashcardV2ManagementBatchSize) {
        const batch = ids.slice(start, start + flashcardV2ManagementBatchSize);
        const response = await fetchSyncPost("/api/flashcard/queryCards", {
            query: {version: 1, root: {operator: "predicate", field: "cardID", comparator: "in", value: batch}},
            options: {now, includeInactive: true, includeSuspended: true, includeBuried: true,
                includePaused: true, includeConflicts: true, includeReviewSetIDs: true, limit: batch.length},
        });
        if (response.code !== 0 || response.data.cards?.length !== batch.length) { return false; }
        const memberships = new Map(response.data.cards.map(item => [item.card.id, new Set(item.reviewSetIDs)]));
        if (batch.some(id => !memberships.has(id))) { return false; }
        for (const deck of decks) {
            const changes = batch.filter(id => memberships.get(id).has(deck) === (mode === "exclude"));
            if (changes.length && !await submission.submit(deck, changes, mode, onSaved)) { return false; }
        }
    }
    return true;
};

const openFlashcardV2Membership = (cardIDs: string | string[], callback: () => void) => {
    const lang = window.siyuan.languages;
    return loadFlashcardDeckRevisions(reviewSets => {
        const dialog = new Dialog({
            titleIcon: "iconDeck",
            title: lang.flashcardApplyDeck,
            width: isMobile() ? "92vw" : "460px",
            content: `<div class="b3-dialog__content card__v2-form">
<div class="b3-label">
<div class="fn__flex"><span data-deck-count class="fn__flex-1 fn__flex-center ft__primary" role="status"></span>
<button type="button" data-type="createDeck" class="b3-button b3-button--outline">${lang.createDeck}</button></div>
${flashcardDeckSearch()}
<div class="card__v2-filter-tags" data-deck-list>
${reviewSets.map(revision => flashcardDeckChoice(revision.entityID, getFlashcardDeckDisplayName(revision.payload), reviewSets.length === 1)).join("")}
<span data-deck-empty class="ft__on-surface" role="status"></span>
</div>
</div>
<label class="b3-label"><div class="b3-label__text">${lang.flashcardDeckAction}</div><select data-type="mode" class="b3-select fn__block">
<option value="include"></option>
<option value="exclude"></option>
<option value="automatic">${lang.flashcardMembershipAutomatic}</option>
</select>
<div data-type="singleDeckTip" class="b3-label__text ft__on-surface fn__none" role="status">${lang.flashcardSingleDeckRuleTip}</div>
<div data-type="automaticTip" class="b3-label__text ft__on-surface fn__none">${lang.flashcardMembershipAutomaticTip}</div></label>
</div><div class="b3-dialog__action"><button class="b3-button b3-button--cancel">${lang.cancel}</button><div class="fn__space"></div><button class="b3-button b3-button--text">${lang.confirm}</button></div>`,
        });
        const list = dialog.element.querySelector<HTMLElement>("[data-deck-list]");
        const selected = () => Array.from(list.querySelectorAll<HTMLInputElement>("[data-deck-choice]:checked"), input => input.value);
        const count = dialog.element.querySelector<HTMLElement>("[data-deck-count]");
        const singleDeckTip = dialog.element.querySelector<HTMLElement>('[data-type="singleDeckTip"]');
        const modeSelect = dialog.element.querySelector<HTMLSelectElement>('[data-type="mode"]');
        const automaticTip = dialog.element.querySelector<HTMLElement>('[data-type="automaticTip"]');
        const submission = createFlashcardV2MembershipSubmission();
        const buttons = dialog.element.querySelectorAll<HTMLButtonElement>(".b3-dialog__action .b3-button");
        const createDeck = dialog.element.querySelector<HTMLButtonElement>('[data-type="createDeck"]');
        const isOpen = () => dialog.element.isConnected && dialog.element.dataset.dialogClosing !== "true";
        let opening = false;
        const updateSelection = () => {
            const size = selected().length;
            const multiple = size > 1;
            count.textContent = lang.flashcardSelectedDecks.replace("${x}", size.toLocaleString(window.siyuan.config.lang));
            modeSelect.options[0].textContent = multiple ? lang.flashcardAddToDecks : lang.addDeck;
            modeSelect.options[1].textContent = multiple ? lang.flashcardRemoveFromDecks : lang.removeDeck;
            modeSelect.options[2].disabled = size !== 1;
            modeSelect.disabled = opening || !size;
            // 切换到多选时不擅自将「按卡包规则」改为加入或移除，等待用户明确选择操作。
            const automatic = modeSelect.value === "automatic";
            buttons[1].disabled = modeSelect.disabled || (automatic && multiple);
            singleDeckTip.classList.toggle("fn__none", !multiple);
            automaticTip.classList.toggle("fn__none", !automatic || size !== 1);
        };
        modeSelect.addEventListener("change", updateSelection);
        list.addEventListener("change", updateSelection);
        const search = bindFlashcardDeckSearch(dialog.element, (found, typed) => {
            createDeck.disabled = opening || !typed || found;
            list.querySelector("[data-deck-empty]").textContent = typed ?
                lang.flashcardCreateMissingDeck.replace("${x}", lang.createDeck) : lang.flashcardNoDecksFound;
        });
        updateSelection();
        createDeck.addEventListener("click", async () => {
            if (createDeck.disabled || !isOpen()) { return; }
            opening = createDeck.disabled = true;
            updateSelection();
            try {
                await openFlashcardV2ReviewSetEditor(undefined, (saved, canContinue) => {
                    if (!canContinue || !isOpen()) { return; }
                    for (const choice of list.querySelectorAll<HTMLInputElement>("[data-deck-choice]")) {
                        if (choice.value === saved.entityID) { choice.parentElement.remove(); }
                    }
                    list.insertAdjacentHTML("afterbegin", flashcardDeckChoice(saved.entityID, getFlashcardDeckDisplayName(saved.payload), true));
                    modeSelect.value = "include";
                    search.value = "";
                    search.dispatchEvent(new Event("input"));
                    list.scrollTop = 0;
                    updateSelection();
                }, search.value.trim(), undefined, isOpen);
            } finally {
                opening = false;
                search.dispatchEvent(new Event("input"));
                updateSelection();
            }
        });
        buttons[0].addEventListener("click", () => dialog.destroy());
        buttons[1].addEventListener("click", () => {
            const decks = selected();
            const mode = modeSelect.value;
            if (buttons[1].disabled || !decks.length || !isOpen() || (mode !== "include" && mode !== "exclude" && mode !== "automatic")) {
                return;
            }
            void submitFlashcardV2Form(dialog.element, async () => {
                let changed = false;
                try {
                    const saved = await saveFlashcardV2Membership(decks, cardIDs, mode, submission, () => { changed = true; });
                    if (saved && isOpen()) { dialog.destroy(); }
                    return saved;
                } finally {
                    if (changed) { callback(); }
                }
            });
        });
    });
};

const basicSourceDirection = (cards: IFlashcardSearchResult[]) => {
    const active = new Set(cards.filter((card) => card.card.generationStatus === "active")
        .map((card) => card.card.variantKey));
    if (active.has("forward") && active.has("reverse")) {
        return "bidirectional";
    }
    if (active.has("reverse")) {
        return "reverse";
    }
    if (active.has("forward")) {
        return "forward";
    }
    return "closed";
};

const openFlashcardV2Direction = (sourceID: string, cards: IFlashcardSearchResult[], callback: () => void) => {
    const dialog = new Dialog({
        titleIcon: "iconSettings",
        title: window.siyuan.languages.flashcardDirectionSettings,
        width: isMobile() ? "92vw" : "420px",
        content: `<div class="b3-dialog__content card__v2-form"><div class="ft__on-surface">${window.siyuan.languages.flashcardSourceActionTip}</div><select class="b3-select fn__block">
<option value="forward">${window.siyuan.languages.flashcardDirectionForward}</option>
<option value="reverse">${window.siyuan.languages.flashcardDirectionReverse}</option>
<option value="bidirectional">${window.siyuan.languages.flashcardDirectionBidirectional}</option>
<option value="closed">${window.siyuan.languages.flashcardDirectionClosed}</option>
</select></div>
<div class="b3-dialog__action">
    <button class="b3-button b3-button--cancel">${window.siyuan.languages.cancel}</button><div class="fn__space"></div>
    <button class="b3-button b3-button--text">${window.siyuan.languages.confirm}</button>
</div>`,
    });
    (dialog.element.querySelector("select") as HTMLSelectElement).value = basicSourceDirection(cards);
    const buttons = dialog.element.querySelectorAll(".b3-button");
    buttons[0].addEventListener("click", () => dialog.destroy());
    buttons[1].addEventListener("click", () => {
        const direction = (dialog.element.querySelector("select") as HTMLSelectElement).value;
        fetchPost("/api/flashcard/updateBasicDirection", {
            operationID: genUUID(),
            sourceID,
            direction,
            updatedAt: Date.now(),
        }, () => {
            cards.forEach((card) => {
                const active = direction === "bidirectional" || card.card.variantKey === direction;
                card.card.generationStatus = active ? "active" : "disabledByTemplate";
            });
            callback();
            dialog.destroy();
        });
    });
};

const updateManagedCard = (card: IFlashcardSearchResult, response: {
    cards?: Record<string, IFlashcardSearchResult["card"]>,
    states?: Record<string, IFlashcardSearchResult["reviewState"]>
}) => {
    if (response.cards?.[card.card.id]) {
        card.card = response.cards[card.card.id];
    }
    if (response.states?.[card.card.id]) {
        card.reviewState = response.states[card.card.id];
    }
    refreshEffectiveCardValues(card);
};

const openFlashcardV2CardSetting = (card: IFlashcardSearchResult, type: "preset" | "priority",
    callback: () => void) => {
    const openDialog = (presets: IFlashcardPreset[] = []) => {
        const priorityOptions = ["exam", "learning", "retaining", "paused", "unset"]
            .map((priority) => `<option value="${priority}">${escapeHtml(priorityLabel(priority))}</option>`).join("");
        const presetOptions = presets.map((preset) => `<option value="${escapeAttr(preset.id)}">${escapeHtml(preset.name)}</option>`).join("");
        const inheritedPreset = presets.find((preset) => preset.id === card.defaultPresetID);
        const defaultLabel = type === "preset" ? window.siyuan.languages.flashcardInheritedPreset
            .replace("${name}", inheritedPreset?.name || window.siyuan.languages.default) : window.siyuan.languages.default;
        const dialog = new Dialog({
            titleIcon: "iconSettings",
            title: type === "preset" ? window.siyuan.languages.flashcardPreset : window.siyuan.languages.flashcardPriority,
            width: isMobile() ? "92vw" : "420px",
            content: `<div class="b3-dialog__content card__v2-form"><select class="b3-select fn__block">
<option value="">${escapeHtml(defaultLabel)}</option>
${type === "preset" ? presetOptions : priorityOptions}
</select>${type === "preset" ? `<div class="b3-label__text">${window.siyuan.languages.flashcardInheritedPresetTip}</div>` : ""}</div>
<div class="b3-dialog__action">
    <button class="b3-button b3-button--cancel">${window.siyuan.languages.cancel}</button><div class="fn__space"></div>
    <button class="b3-button b3-button--text">${window.siyuan.languages.confirm}</button>
</div>`,
        });
        const select = dialog.element.querySelector("select") as HTMLSelectElement;
        select.value = type === "preset" ? card.card.presetOverrideID || "" : card.card.priorityOverride || "";
        const buttons = dialog.element.querySelectorAll(".b3-button");
        buttons[0].addEventListener("click", () => dialog.destroy());
        buttons[1].addEventListener("click", () => {
            const request: Record<string, unknown> = type === "preset" ? {presetID: select.value} : {priority: select.value};
            fetchPost("/api/flashcard/manageCards", {
                operationID: genUUID(),
                cardIDs: [card.card.id],
                action: type === "preset" ? "setPreset" : "setPriority",
                changedAt: Date.now(),
                ...request,
            }, (response) => {
                updateManagedCard(card, response.data);
                callback();
                dialog.destroy();
            });
        });
    };
    if (type === "priority") {
        openDialog();
        return;
    }
    fetchPost("/api/flashcard/listEntities", {
        entityType: "schedulerPreset",
        options: {limit: 1000, offset: 0},
    }, (response) => {
        const revisions = response.data.entities.map((revision) => readFlashcardV2Revision(revision, isFlashcardPreset));
        openDialog(revisions.map((revision) => revision.payload));
    });
};

const openFlashcardV2StudyPolicy = (scopeType: "document" | "notebook", scopeID: string,
    presets: IFlashcardPreset[],
    callback?: () => void) => {
    if (!scopeID) {
        return;
    }
    fetchPost("/api/flashcard/getStudyPolicy", {
        scopeType,
        scopeID,
    }, (response) => {
        const current = response.data.found ?
            readFlashcardV2Revision(response.data.revision, isFlashcardStudyPolicy) : undefined;
        const options = ["exam", "learning", "retaining", "paused", "unset"]
            .map((priority) => `<option value="${priority}">${escapeHtml(priorityLabel(priority))}</option>`).join("");
        const dialog = new Dialog({
            titleIcon: "iconSettings",
            title: scopeType === "document" ? window.siyuan.languages.flashcardDocumentSettings :
                window.siyuan.languages.flashcardNotebookSettings,
            width: isMobile() ? "92vw" : "440px",
            content: `<div class="b3-dialog__content card__v2-form"><label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.flashcardPriority}</div><select data-type="priority" class="b3-select fn__block"><option value="">${window.siyuan.languages.default}</option>${options}</select></label>
<label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.flashcardDefaultPreset}</div><select data-type="defaultPreset" class="b3-select fn__block"><option value="">${window.siyuan.languages.default}</option>${presets.map((preset) => `<option value="${escapeAttr(preset.id)}">${escapeHtml(preset.name)}</option>`).join("")}</select><div class="b3-label__text">${window.siyuan.languages.flashcardDefaultPresetTip}</div></label></div>
<div class="b3-dialog__action"><button class="b3-button b3-button--cancel">${window.siyuan.languages.cancel}</button><div class="fn__space"></div><button class="b3-button b3-button--text">${window.siyuan.languages.confirm}</button></div>`,
        });
        const priority = dialog.element.querySelector('[data-type="priority"]') as HTMLSelectElement;
        priority.value = current?.payload.priority || "";
        const defaultPreset = dialog.element.querySelector('[data-type="defaultPreset"]') as HTMLSelectElement;
        defaultPreset.value = current?.payload.defaultPresetID || "";
        const buttons = dialog.element.querySelectorAll<HTMLButtonElement>(".b3-dialog__action .b3-button");
        buttons[0].addEventListener("click", () => dialog.destroy());
        buttons[1].addEventListener("click", () => {
            fetchPost("/api/flashcard/saveStudyPolicy", {
                operationID: genUUID(),
                scopeType,
                scopeID,
                priority: priority.value,
                defaultPresetID: defaultPreset.value,
                targetDate: current?.payload.targetDate,
                expectedRevisionID: current?.revisionID,
                updatedAt: Date.now(),
            }, () => {
                callback?.();
                dialog.destroy();
            });
        });
    });
};

export const openFlashcardV2ScopeSettings = (scopeType: "document" | "notebook", scopeID: string) => {
    ensureFlashcardV2(() => fetchPost("/api/flashcard/listEntities", {
        entityType: "schedulerPreset",
        options: {limit: 1000, offset: 0},
    }, (response) => {
        const presets = response.data.entities.map((revision) => readFlashcardV2Revision(revision, isFlashcardPreset).payload);
        openFlashcardV2StudyPolicy(scopeType, scopeID, presets);
    }));
};

const openFlashcardV2SourcePreset = (sourceID: string, effectiveSourcePresetID: string, presets: IFlashcardPreset[],
    callback?: () => void, isCurrent = () => true) => {
    fetchPost("/api/flashcard/getEntity", {entityType: "cardSource", entityID: sourceID}, (response) => {
        if (!isCurrent() || !response.data.found || response.data.revision.deleted) {
            return;
        }
        const revision = response.data.revision as IFlashcardEntityRevision<{
            defaultPresetID?: string;
            presetOverrideID?: string;
            pluginNamespace?: string;
            sourceType: string;
        }>;
        const followsDocument = !revision.payload.pluginNamespace &&
            ["block", "multi-block", "qa", "cloze", "ordered", "image-occlusion", "choice", "multi-line", "typed-answer"]
                .includes(revision.payload.sourceType);
        const selectedPresetID = revision.payload.presetOverrideID ||
            (followsDocument ? "" : revision.payload.defaultPresetID || "");
        const currentPreset = presets.find((preset) => preset.id === effectiveSourcePresetID);
        const followLabel = !selectedPresetID && currentPreset ?
            `${window.siyuan.languages.flashcardFollowDocumentPreset} · ${currentPreset.name}` :
            window.siyuan.languages.flashcardFollowDocumentPreset;
        const dialog = new Dialog({
            titleIcon: "iconSettings",
            title: window.siyuan.languages.flashcardSourcePreset,
            width: isMobile() ? "92vw" : "440px",
            content: `<div class="b3-dialog__content card__v2-form"><select class="b3-select fn__block">${followsDocument ? `<option value="">${escapeHtml(followLabel)}</option>` : ""}${presets.map((preset) => `<option value="${escapeAttr(preset.id)}">${escapeHtml(preset.name)}</option>`).join("")}</select><div class="b3-label__text">${window.siyuan.languages.flashcardSourcePresetTip}</div></div><div class="b3-dialog__action"><button class="b3-button b3-button--cancel">${window.siyuan.languages.cancel}</button><div class="fn__space"></div><button class="b3-button b3-button--text">${window.siyuan.languages.confirm}</button></div>`,
        });
        const select = dialog.element.querySelector("select") as HTMLSelectElement;
        select.value = selectedPresetID;
        const buttons = dialog.element.querySelectorAll<HTMLButtonElement>(".b3-dialog__action .b3-button");
        buttons[0].addEventListener("click", () => dialog.destroy());
        buttons[1].addEventListener("click", () => {
            if (!followsDocument && !select.value) {
                return;
            }
            buttons[1].disabled = true;
            fetchPost("/api/flashcard/mutateEntities", {
                operationID: genUUID(),
                mutations: [{
                    entityType: "cardSource",
                    entityID: sourceID,
                    expectedRevisionID: revision.revisionID,
                    updatedAt: Date.now(),
                    payload: {...revision.payload, presetOverrideID: select.value || undefined},
                }],
            }, () => {
                dialog.destroy();
                callback?.();
            }).finally(() => buttons[1].disabled = false);
        });
    });
};

const flashcardTagPath = (tag: IFlashcardTag, tags: Map<string, IFlashcardTag>) => {
    const names = [tag.name];
    const seen = new Set([tag.id]);
    let parentID = tag.parentID;
    while (parentID && !seen.has(parentID)) {
        seen.add(parentID);
        const parent = tags.get(parentID);
        if (!parent) {
            break;
        }
        names.unshift(parent.name);
        parentID = parent.parentID;
    }
    return names.join(" / ");
};

const renderFlashcardTagChoices = (tags: IFlashcardTag[], selected: Set<string>, mixed: Set<string> = new Set(),
                                   definitionsOnly = false, search = "", canDelete = definitionsOnly) => {
    const byID = new Map(tags.map((tag) => [tag.id, tag]));
    const query = search.trim().toLowerCase();
    return tags.map((tag) => ({id: tag.id, path: flashcardTagPath(tag, byID)}))
        .filter(({path}) => path.toLowerCase().includes(query))
        .sort((left, right) => left.path.localeCompare(right.path))
        .map(({id, path}) => `<div class="b3-list-item b3-list-item--narrow" data-id="${escapeAttr(id)}">
${definitionsOnly ? `<span class="b3-list-item__text">${escapeHtml(path)}</span>` : `<label class="card__v2-checkbox b3-list-item__text">
<input type="checkbox" value="${escapeAttr(id)}" aria-label="${escapeAttr(path)}" aria-checked="${mixed.has(id) ? "mixed" : selected.has(id)}"${selected.has(id) ? " checked" : ""}><span>${escapeHtml(path)}</span>
</label>`}
<button type="button" data-type="editTag" class="block__icon block__icon--show block__icon--touch ariaLabel" aria-label="${escapeAttr(window.siyuan.languages.edit)}"><svg aria-hidden="true"><use xlink:href="#iconEdit"></use></svg></button>
${canDelete ? `<button type="button" data-type="deleteTag" class="block__icon block__icon--show block__icon--touch ariaLabel" aria-label="${escapeAttr(window.siyuan.languages.delete)}" aria-description="${escapeAttr(path)}"><svg aria-hidden="true"><use xlink:href="#iconTrashcan"></use></svg></button>` : ""}
</div>`).join("") || `<div class="b3-list--empty">${escapeHtml(window.siyuan.languages.emptyContent)}</div>`;
};

const renderFlashcardSelectedTags = (tags: IFlashcardTag[], selected: Set<string>) => {
    const byID = new Map(tags.map((tag) => [tag.id, tag]));
    return tags.filter((tag) => selected.has(tag.id))
        .map((tag) => ({id: tag.id, path: flashcardTagPath(tag, byID)}))
        .sort((left, right) => left.path.localeCompare(right.path))
        .map(({id, path}) => `<span class="b3-chip b3-chip--middle">
<span>${escapeHtml(path)}</span>
<button type="button" class="block__icon block__icon--show" data-remove-tag="${escapeAttr(id)}" aria-label="${escapeAttr(window.siyuan.languages.remove)}" aria-description="${escapeAttr(path)}"><svg aria-hidden="true"><use xlink:href="#iconClose"></use></svg></button>
</span>`).join("");
};

const flashcardTagDescendants = (tagID: string, tags: IFlashcardTag[]) => {
    const descendants = new Set([tagID]);
    let changed = true;
    while (changed) {
        changed = false;
        tags.forEach((tag) => {
            if (!descendants.has(tag.id) && descendants.has(tag.parentID)) {
                descendants.add(tag.id);
                changed = true;
            }
        });
    }
    return descendants;
};

const flashcardTagParentOptions = (tags: IFlashcardTag[], excluded: ReadonlySet<string> = new Set()) => {
    const byID = new Map(tags.map((tag) => [tag.id, tag]));
    return `<option value="">${window.siyuan.languages.flashcardTopLevelTag}</option>${[...tags]
        .filter((tag) => !excluded.has(tag.id))
        .sort((left, right) => flashcardTagPath(left, byID).localeCompare(flashcardTagPath(right, byID)))
        .map((tag) => `<option value="${escapeAttr(tag.id)}">${escapeHtml(flashcardTagPath(tag, byID))}</option>`)
        .join("")}`;
};

const openFlashcardV2TagEditor = (revision: IFlashcardEntityRevision<IFlashcardTag>, tags: IFlashcardTag[],
    callback: (saved: IFlashcardEntityRevision<IFlashcardTag>) => void, onClose?: () => void,
    onAttempt?: () => void) => {
    const operationFor = createFlashcardV2Operation();
    const dialog = new Dialog({
        titleIcon: "iconEdit",
        title: window.siyuan.languages.rename,
        beforeClose: () => dialog.element.getAttribute("aria-busy") !== "true",
        destroyCallback: onClose,
        width: isMobile() ? "92vw" : "460px",
        content: `<div class="b3-dialog__content card__v2-form">
<label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.name}</div><input data-type="name" class="b3-text-field fn__block" value="${escapeAttr(revision.payload.name)}"></label>
<label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.flashcardParentTag}</div><select data-type="parent" class="b3-select fn__block">${flashcardTagParentOptions(tags, flashcardTagDescendants(revision.entityID, tags))}</select></label>
</div><div class="b3-dialog__action"><button class="b3-button b3-button--cancel">${window.siyuan.languages.cancel}</button><div class="fn__space"></div><button class="b3-button b3-button--text">${window.siyuan.languages.confirm}</button></div>`,
    });
    const parent = dialog.element.querySelector('[data-type="parent"]') as HTMLSelectElement;
    parent.value = revision.payload.parentID || "";
    const buttons = dialog.element.querySelectorAll<HTMLButtonElement>(".b3-dialog__action .b3-button");
    buttons[0].addEventListener("click", () => dialog.destroy());
    buttons[1].addEventListener("click", () => {
        const name = (dialog.element.querySelector('[data-type="name"]') as HTMLInputElement).value.trim();
        if (!name) {
            return;
        }
        const payload = {
            tagID: revision.entityID,
            parentID: parent.value,
            name,
            expectedRevisionID: revision.revisionID,
        };
        const operation = operationFor(payload);
        void submitFlashcardV2Form(dialog.element, async () => {
            let saved = false;
            onAttempt?.();
            await fetchPost("/api/flashcard/saveTag", {
                ...payload, operationID: operation.operationID, updatedAt: operation.changedAt,
            }, (response) => {
                saved = true;
                if (dialog.element.isConnected) {
                    callback(readFlashcardV2Revision(response.data, isFlashcardTag));
                    dialog.element.removeAttribute("aria-busy");
                    dialog.destroy();
                }
            }, undefined, undefined, undefined, 30000);
            return saved;
        });
    });
};

const openFlashcardV2SourceTags = (sourceID: string, isCurrent: () => boolean) => {
    const canOpen = () => isCurrent() && !window.siyuan.config.readonly;
    if (!canOpen()) { return; }
    fetchPost("/api/flashcard/queryCards", {
        query: {version: 1, root: {operator: "predicate", field: "sourceID", comparator: "equal", value: sourceID}},
        options: {now: Date.now(), includeInactive: true, includeSuspended: true, includeBuried: true,
            includePaused: true, includeConflicts: true, limit: 1},
    }, ({data}) => {
        const card = data.cards?.[0];
        if (card && card.sourceStatus !== "deleted" && canOpen()) {
            openFlashcardV2Tags("source", sourceID, card.sourceTagIDs || [],
                () => notifyFlashcardV2ReviewChange("flashcard-review-tags-changed"), undefined, undefined, canOpen);
        }
    });
};

const renderFlashcardInheritedTags = (tags: IFlashcardTag[], inheritedTagIDs: readonly string[]) => {
    const byID = new Map(tags.map(tag => [tag.id, tag]));
    const names = [...new Set(inheritedTagIDs)].map(id => {
        const tag = byID.get(id);
        return tag ? flashcardTagPath(tag, byID) : id;
    });
    const lang = window.siyuan.languages;
    return `<div class="fn__flex">
<span class="ft__breakword fn__flex-center">${escapeHtml(lang.flashcardInheritedTags)}: ${names.length ? names.map(escapeHtml).join("; ") : escapeHtml(lang.empty)}</span>
<span class="fn__space--small"></span>
<button type="button" data-inherited-tags-info class="block__icon block__icon--show block__icon--touch fn__flex-center ariaLabel" data-position="south"
    data-tooltip-encoding="none" aria-label="${escapeAttr(lang.flashcardDirectTagsTip)}"${isMobile() ? ' aria-haspopup="dialog"' : ""}>
    <svg aria-hidden="true"><use xlink:href="#iconInfo"></use></svg>
</button></div>`;
};

const openFlashcardV2TagDeletion = (tagID: string, path: string, isCurrent: () => boolean,
    onDeleted: () => void, release: () => void) => {
    const lang = window.siyuan.languages;
    let opened = false;
    void fetchPost("/api/flashcard/previewTagDeletion", {tagID}, ({data}) => {
        if (!isCurrent()) {
            return;
        }
        const blockers = [
            data.protected ? `<p>${escapeHtml(lang.flashcardDeleteTagProtected)}</p>` : "",
            data.childCount ? `<p>${escapeHtml(lang.flashcardDeleteTagChildren)}</p>` : "",
            data.reviewSets?.length ? `<p>${escapeHtml(lang.flashcardDeleteTagDecks)}</p><ul>${data.reviewSets
                .map(deck => `<li>${escapeHtml(deck.name)}</li>`).join("")}</ul>` : "",
        ].join("");
        if (blockers) {
            const dialog = new AdaptiveDialog({
                titleIcon: "iconTags",
                title: escapeHtml(path),
                width: "520px",
                content: `<div class="b3-dialog__content ft__breakword">${blockers}</div>
<div class="b3-dialog__action"><button type="button" class="b3-button b3-button--text">${escapeHtml(lang.close)}</button></div>`,
                destroyCallback: release,
            });
            dialog.element.querySelector(".b3-dialog__action button").addEventListener("click", () => dialog.destroy());
        } else {
            const request = {tagID, token: data.token, operationID: genUUID(), deletedAt: Date.now()};
            const impact = lang.flashcardDeleteTagImpact.replace("${cards}", String(data.cardCount))
                .replace("${sources}", String(data.sourceCount));
            confirmDialog({
                title: escapeHtml(lang.deleteOpConfirm),
                text: `<div><b>${escapeHtml(path)}</b></div><div>${escapeHtml(impact)}</div>`,
                isDelete: true,
                cancel: release,
                confirm: async () => {
                    if (!isCurrent()) {
                        release();
                        return true;
                    }
                    let removed = false;
                    await fetchPost("/api/flashcard/deleteTag", request, () => {
                        removed = true;
                        release();
                        onDeleted();
                    }, undefined, undefined, undefined, 30000);
                    return removed;
                },
            });
        }
        opened = true;
    }).finally(() => {
        if (!opened) {
            release();
        }
    });
};

export const openFlashcardV2Tags = (targetType: "source" | "card" | "definitions", targetID: string | string[], selectedTagIDs: string[],
    callback?: (deletedTagIDs?: ReadonlySet<string>) => void,
    initialAssignments?: Readonly<Record<string, readonly string[]>>, inheritedTagIDs?: readonly string[],
    canOpen = () => true) => {
    fetchPost("/api/flashcard/listEntities", {
        entityType: "tag",
        options: {limit: 1000, offset: 0},
    }, (response) => {
        if (!canOpen()) {
            return;
        }
        const revisions = response.data.entities.map((revision) => readFlashcardV2Revision(revision, isFlashcardTag));
        const tags = revisions.map((revision) => revision.payload);
        const definitionsOnly = targetType === "definitions";
        const targetIDs = [...new Set(Array.isArray(targetID) ? targetID : [targetID])];
        const autoSave = !definitionsOnly && targetIDs.length === 1;
        const canDelete = definitionsOnly || (targetType === "card" && autoSave);
        const assignments = Object.fromEntries(targetIDs.map((id) =>
            [id, [...(initialAssignments ? initialAssignments[id] || [] : selectedTagIDs)]]));
        const initialSelection = getFlashcardV2TagSelection(targetIDs, assignments);
        const selected = new Set(initialSelection.selected);
        const mixed = new Set(initialSelection.mixed);
        const changes = new Map<string, boolean>();
        const deletedTagIDs = new Set<string>();
        const tagSave = new FlashcardV2TagSave();
        let autoSaving = false;
        let queued = false;
        let closeAfterSave = false;
        let refreshOnClose = false;
        let closed = false;
        let createOperationFor = createFlashcardV2Operation();
        const lang = window.siyuan.languages;
        const dialog = new Dialog({
            titleIcon: "iconTags",
            title: definitionsOnly ? window.siyuan.languages.flashcardManageTags :
                targetType === "source" ? window.siyuan.languages.flashcardSourceTags : window.siyuan.languages.flashcardCurrentCardTags,
            beforeClose: () => {
                if (dialog.element.getAttribute("aria-busy") === "true") {
                    return false;
                }
                if (autoSaving) {
                    closeAfterSave = true;
                    return false;
                }
                closed = true;
                return true;
            },
            destroyCallback: () => {
                closed = true;
                tagSave.close();
                if (refreshOnClose) {
                    callback?.(deletedTagIDs.size ? deletedTagIDs : undefined);
                }
            },
            width: isMobile() ? "92vw" : "520px",
            height: "70vh",
            content: `<div class="b3-dialog__content card__v2-panel card__v2-panel--with-actions">
${inheritedTagIDs === undefined ? "" : `<div data-inherited-tags>${renderFlashcardInheritedTags(tags, inheritedTagIDs)}</div>`}
<input data-tag-search type="search" class="b3-text-field" placeholder="${escapeAttr(lang.flashcardSearchOrCreateTag)}" aria-label="${escapeAttr(lang.flashcardSearchOrCreateTag)}">
${definitionsOnly ? "" : `<div data-selected-tags class="b3-chips card__v2-selected-tags">${renderFlashcardSelectedTags(tags, selected)}</div>`}
<div data-tag-list class="b3-list b3-list--background fn__flex-1 card__v2-panel-list">${renderFlashcardTagChoices(tags, selected, mixed, definitionsOnly, "", canDelete)}</div>
<div class="card__v2-tag-create">
<label class="fn__flex-1">${lang.flashcardParentTag}<select data-type="createTagParent" class="b3-select fn__block">${flashcardTagParentOptions(tags)}</select></label>
<button data-type="createTag" class="b3-button b3-button--outline" disabled><svg aria-hidden="true"><use xlink:href="#iconAdd"></use></svg>${lang.new}</button>
</div></div>
<div class="b3-dialog__action">
    <button class="b3-button b3-button--cancel">${definitionsOnly || autoSave ? lang.close : lang.cancel}</button>
    ${definitionsOnly ? "" : `<div class="fn__space"></div><button class="b3-button b3-button--text${autoSave ? " fn__none" : ""}">${autoSave ? lang.retry : lang.confirm}</button>`}
</div>`,
        });
        const unavailable = () => closed || !dialog.element.isConnected ||
            dialog.element.getAttribute("aria-busy") === "true";
        const searchInput = dialog.element.querySelector<HTMLInputElement>("[data-tag-search]");
        const parent = dialog.element.querySelector<HTMLSelectElement>('[data-type="createTagParent"]');
        const createButton = dialog.element.querySelector<HTMLButtonElement>('[data-type="createTag"]');
        const updateCreateButton = () => {
            const name = searchInput.value.trim().normalize("NFKC").toLowerCase();
            createButton.disabled = unavailable() || autoSaving || !name || tags.some(tag =>
                (tag.parentID || "") === parent.value && tag.name.normalize("NFKC").toLowerCase() === name);
        };
        parent.addEventListener("change", updateCreateButton);
        const tagList = dialog.element.querySelector<HTMLElement>("[data-tag-list]");
        const selectedTags = dialog.element.querySelector<HTMLElement>("[data-selected-tags]");
        const inheritedTags = dialog.element.querySelector<HTMLElement>("[data-inherited-tags]");
        const beginAuxiliary = () => {
            if (unavailable() || autoSaving) {
                return;
            }
            const controls = [...dialog.element.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>(
                "input, select, button")];
            const disabled = controls.map(control => control.disabled);
            dialog.element.setAttribute("aria-busy", "true");
            controls.forEach(control => control.disabled = true);
            return () => {
                dialog.element.removeAttribute("aria-busy");
                controls.forEach((control, index) => control.disabled = disabled[index]);
            };
        };
        const applyMixedState = () => {
            dialog.element.querySelectorAll<HTMLInputElement>("[data-tag-list] input[type=checkbox]")
                .forEach((input) => {
                    const isMixed = mixed.has(input.value) && !changes.has(input.value);
                    input.indeterminate = isMixed;
                    input.setAttribute("aria-checked", isMixed ? "mixed" : input.checked.toString());
                });
        };
        const refreshChoices = () => {
            tagList.innerHTML = renderFlashcardTagChoices(tags, selected, mixed, definitionsOnly, searchInput.value, canDelete);
            applyMixedState();
        };
        const refreshSelectedTags = () => {
            if (selectedTags) {
                selectedTags.innerHTML = renderFlashcardSelectedTags(tags, selected);
            }
        };
        const buttons = dialog.element.querySelectorAll<HTMLButtonElement>(".b3-dialog__action .b3-button");
        const saveAssignments = () => {
            const groups = buildFlashcardV2TagAssignmentGroups(targetIDs, assignments, Object.fromEntries(changes)).flatMap(group =>
                Array.from({length: Math.ceil(group.targetIDs.length / flashcardV2ManagementBatchSize)}, (_, index) => ({
                    targetIDs: group.targetIDs.slice(index * flashcardV2ManagementBatchSize, (index + 1) * flashcardV2ManagementBatchSize),
                    tagIDs: group.tagIDs,
                })));
            return tagSave.run(groups, async (group, operation) => {
                let completed = false;
                refreshOnClose = true;
                await fetchPost("/api/flashcard/setTagAssignments", {
                    ...operation, targetType, ...group,
                }, () => { completed = true; }, undefined, undefined, undefined, 30000);
                return completed;
            });
        };
        const saveSelection = async () => {
            if (autoSaving) {
                queued = true;
                return;
            }
            autoSaving = true;
            updateCreateButton();
            buttons[1].classList.add("fn__none");
            // 接口按完整标签集合替换，连续选择时只在上一次请求结束后提交最新集合。
            let saved = false;
            do {
                queued = false;
                try {
                    saved = await saveAssignments();
                } catch (error) {
                    console.error(error);
                    saved = false;
                }
            } while (queued && !closed);
            autoSaving = false;
            updateCreateButton();
            if (closed || !dialog.element.isConnected) {
                return;
            }
            if (!saved) {
                closeAfterSave = false;
                buttons[1].classList.remove("fn__none");
                showMessage(lang.flashcardSaveFailed, 6000, "error");
            } else if (closeAfterSave) {
                dialog.destroy();
            }
        };
        const setTagSelection = (id: string, checked: boolean) => {
            if (checked) {
                selected.add(id);
            } else {
                selected.delete(id);
            }
            mixed.delete(id);
            changes.set(id, checked);
            if (autoSave) {
                void saveSelection();
            }
        };
        const refreshTags = () => {
            if (closed || !dialog.element.isConnected) {
                return;
            }
            refreshChoices();
            refreshSelectedTags();
            if (inheritedTags) {
                inheritedTags.innerHTML = renderFlashcardInheritedTags(tags, inheritedTagIDs.filter(id => !deletedTagIDs.has(id)));
            }
            const parentID = parent.value;
            parent.innerHTML = flashcardTagParentOptions(tags);
            parent.value = tags.some((tag) => tag.id === parentID) ? parentID : "";
            updateCreateButton();
        };
        applyMixedState();
        inheritedTags?.addEventListener("click", (event) => {
            const button = (event.target as Element).closest<HTMLButtonElement>("[data-inherited-tags-info]");
            if (!button || unavailable()) {
                return;
            }
            if (!isMobile()) {
                showTooltip(escapeHtml(lang.flashcardDirectTagsTip), button);
                return;
            }
            const tip = new AdaptiveDialog({
                titleIcon: "iconTags",
                title: escapeHtml(lang.flashcardInheritedTags),
                content: `<div class="b3-dialog__content">${escapeHtml(lang.flashcardDirectTagsTip)}</div>
<div class="b3-dialog__action"><button type="button" class="b3-button b3-button--text">${escapeHtml(lang.close)}</button></div>`,
            });
            tip.element.querySelector("button.b3-button--text").addEventListener("click", () => tip.destroy());
        });
        searchInput.addEventListener("input", () => {
            if (!unavailable()) {
                refreshChoices();
                updateCreateButton();
            }
        });
        selectedTags?.addEventListener("click", (event) => {
            const button = (event.target as Element).closest<HTMLButtonElement>("[data-remove-tag]");
            if (!button || unavailable()) {
                return;
            }
            const buttons = Array.from(selectedTags.querySelectorAll("[data-remove-tag]"));
            const index = buttons.indexOf(button);
            setTagSelection(button.dataset.removeTag, false);
            refreshChoices();
            refreshSelectedTags();
            const remaining = selectedTags.querySelectorAll<HTMLButtonElement>("[data-remove-tag]");
            (remaining[index] ?? remaining[index - 1] ?? searchInput).focus();
        });
        tagList.addEventListener("change", (event) => {
            if (unavailable()) {
                return;
            }
            const input = event.target as HTMLInputElement;
            if (input.type !== "checkbox") {
                return;
            }
            setTagSelection(input.value, input.checked);
            input.indeterminate = false;
            input.setAttribute("aria-checked", input.checked.toString());
            refreshSelectedTags();
        });
        tagList.addEventListener("click", (event) => {
            if (unavailable()) {
                return;
            }
            const target = (event.target as HTMLElement).closest<HTMLElement>('[data-type="editTag"], [data-type="deleteTag"]');
            const item = (event.target as HTMLElement).closest<HTMLElement>("[data-id]");
            if (!target || !item) {
                return;
            }
            const index = revisions.findIndex((revision) => revision.entityID === item.dataset.id);
            if (index < 0) {
                return;
            }
            const release = beginAuxiliary();
            if (!release) {
                return;
            }
            if (target.dataset.type === "deleteTag" && canDelete) {
                const tagID = revisions[index].entityID;
                const path = flashcardTagPath(revisions[index].payload, new Map(tags.map(tag => [tag.id, tag])));
                openFlashcardV2TagDeletion(tagID, path,
                    () => !closed && dialog.element.isConnected && canOpen() && !window.siyuan.config.readonly,
                    () => {
                        revisions.splice(index, 1);
                        tags.splice(index, 1);
                        deletedTagIDs.add(tagID);
                        selected.delete(tagID);
                        mixed.delete(tagID);
                        changes.delete(tagID);
                        // 后续勾选会提交完整集合，不能把已删除的标签重新带回。
                        targetIDs.forEach(id => assignments[id] = assignments[id].filter(value => value !== tagID));
                        refreshTags();
                        searchInput.focus();
                        refreshOnClose = true;
                        notifyFlashcardV2ReviewChange("flashcard-review-tags-changed");
                    }, release);
                return;
            }
            openFlashcardV2TagEditor(revisions[index], tags, (saved) => {
                if (closed || !dialog.element.isConnected) {
                    return;
                }
                revisions[index] = saved;
                const tagIndex = tags.findIndex((tag) => tag.id === saved.entityID);
                tags[tagIndex] = saved.payload;
            }, () => { release(); refreshTags(); }, () => { refreshOnClose = true; });
        });
        createButton.addEventListener("click", () => {
            updateCreateButton();
            if (createButton.disabled) {
                return;
            }
            const name = searchInput.value.trim();
            const parentID = parent.value;
            const operation = createOperationFor({name, parentID});
            const tagID = operation.operationID;
            const release = beginAuxiliary();
            if (!release) {
                return;
            }
            refreshOnClose = true;
            let saved = false;
            void fetchPost("/api/flashcard/saveTag", {
                operationID: operation.operationID,
                tagID,
                parentID,
                name,
                updatedAt: operation.changedAt,
            }, (saveResponse) => {
                saved = true;
                createOperationFor = createFlashcardV2Operation();
                if (closed || !dialog.element.isConnected) {
                    return;
                }
                const revision = readFlashcardV2Revision(saveResponse.data, isFlashcardTag);
                revisions.push(revision);
                tags.push(revision.payload);
                if (!definitionsOnly) {
                    setTagSelection(tagID, true);
                }
                searchInput.value = "";
            }, undefined, undefined, undefined, 30000).finally(() => {
                release();
                refreshTags();
                if (!closed && dialog.element.isConnected) {
                    searchInput.focus();
                }
                if (!saved && !closed && dialog.element.isConnected) {
                    showMessage(window.siyuan.languages.flashcardSaveFailed);
                }
            });
        });
        buttons[0].addEventListener("click", () => dialog.destroy());
        if (definitionsOnly) {
            return;
        }
        buttons[1].addEventListener("click", () => {
            if (unavailable()) {
                return;
            }
            if (autoSave) {
                void saveSelection();
                return;
            }
            if (changes.size === 0) {
                dialog.destroy();
                return;
            }
            void submitFlashcardV2Form(dialog.element, async () => {
                const saved = await saveAssignments();
                if (saved) {
                    refreshOnClose = false;
                    callback?.();
                    dialog.element.removeAttribute("aria-busy");
                    dialog.destroy();
                }
                return saved;
            });
        });
    });
};

const openFlashcardV2FlagDefinitions = (
    revisions: Array<IFlashcardEntityRevision<IFlashcardFlagDefinition>>, callback: () => void) => {
    const byFlag = new Map(revisions.map((revision) => [revision.payload.flag, revision]));
    const dialog = new Dialog({
        titleIcon: "iconFlag",
        title: window.siyuan.languages.flashcardFlagSettings,
        width: isMobile() ? "92vw" : "480px",
        content: `<div class="b3-dialog__content card__v2-form card__v2-form--grid">${Array.from({length: 7}, (_, index) => {
            const flag = index + 1;
            const name = byFlag.get(flag)?.payload.name || "";
            const defaultName = flashcardV2FlagLabel(flag);
            const label = `${window.siyuan.languages.flashcardFlag} - ${defaultName}`;
            return `<div class="card__v2-flag-row">
<svg class="block__logoicon fn__flex-shrink" aria-hidden="true"${flashcardFlagStyle(flag)}><use xlink:href="#${flashcardV2FlagIcon(flag)}"></use></svg>
<button type="button" class="b3-button b3-button--text" aria-label="${escapeAttr(name ? `${label} - ${name}` : label)}"><span class="fn__ellipsis">${escapeHtml(name || defaultName)}</span></button>
<input data-flag="${flag}" class="b3-text-field fn__none" aria-label="${escapeAttr(label)}" placeholder="${escapeAttr(defaultName)}" maxlength="100" value="${escapeAttr(name)}">
</div>`;
        }).join("")}</div><div class="b3-dialog__action"><button class="b3-button b3-button--cancel">${window.siyuan.languages.cancel}</button><div class="fn__space"></div><button class="b3-button b3-button--text">${window.siyuan.languages.confirm}</button></div>`,
    });
    const inputs = dialog.element.querySelectorAll<HTMLInputElement>("[data-flag]");
    inputs.forEach((input) => {
        const editButton = input.previousElementSibling as HTMLButtonElement;
        const nameElement = editButton.firstElementChild;
        let previousName = input.value;
        editButton.addEventListener("click", () => {
            previousName = input.value;
            editButton.classList.add("fn__none");
            input.classList.remove("fn__none");
            input.focus();
            input.select();
        });
        const finishEditing = () => {
            input.value = input.value.trim();
            nameElement.textContent = input.value || input.placeholder;
            const label = input.getAttribute("aria-label");
            editButton.setAttribute("aria-label", input.value ? `${label} - ${input.value}` : label);
            input.classList.add("fn__none");
            editButton.classList.remove("fn__none");
        };
        input.addEventListener("blur", finishEditing);
        input.addEventListener("keydown", (event) => {
            if (event.isComposing || (event.key !== "Enter" && event.key !== "Escape")) {
                return;
            }
            if (event.key === "Escape") {
                input.value = previousName;
            }
            event.preventDefault();
            event.stopPropagation();
            finishEditing();
            editButton.focus();
        });
    });
    const buttons = dialog.element.querySelectorAll<HTMLButtonElement>(".b3-dialog__action .b3-button");
    buttons[0].addEventListener("click", () => dialog.destroy());
    buttons[1].addEventListener("click", () => {
        const updatedAt = Date.now();
        const mutations: Array<Record<string, unknown>> = [];
        inputs.forEach((input) => {
            const flag = Number(input.dataset.flag);
            const name = input.value.trim();
            const current = byFlag.get(flag);
            if (name === (current?.payload.name || "")) {
                return;
            }
            const entityID = `flag-definition-${flag}`;
            mutations.push({
                entityType: "flagDefinition",
                entityID,
                expectedRevisionID: current?.revisionID,
                requireAbsent: !current,
                updatedAt,
                deleted: name === "",
                payload: name === "" ? undefined : {id: entityID, flag, name},
            });
        });
        if (mutations.length === 0) {
            dialog.destroy();
            return;
        }
        fetchPost("/api/flashcard/mutateEntities", {operationID: genUUID(), mutations}, () => {
            dialog.destroy();
            callback();
        });
    });
};

const openFlashcardV2ManagementFilter = (filters: IFlashcardManagementFilters,
    options: IFlashcardManagementOptions, callback: (next: IFlashcardManagementFilters) => void, lockedNotebookID?: string,
    decks: {id: string; name: string}[] = []) => {
    const notebooks = window.siyuan.notebooks.filter((notebook) => !notebook.closed && !notebook.encrypted);
    const priorities = ["exam", "learning", "retaining", "paused"]
        .map((priority) => `<option value="${priority}">${escapeHtml(priorityLabel(priority))}</option>`).join("");
    const flagDefinitions = options.flagDefinitions.map((revision) => revision.payload);
    const lang = window.siyuan.languages;
    let flag = filters.flag || "";
    const booleanOptions = `<option value="">${window.siyuan.languages.all}</option><option value="true">${window.siyuan.languages.enable}</option><option value="false">${window.siyuan.languages.disable}</option>`;
    const sourceTypeLabels = flashcardV2SourceTypeLabels();
    const sourceTypeOptions = Object.entries(sourceTypeLabels)
        .map(([value, label]) => `<option value="${escapeAttr(value)}">${escapeHtml(label)}</option>`).join("");
    const generationOptions = `<option value="">${window.siyuan.languages.flashcardExcludeDeletedCards}</option><option value="all">${window.siyuan.languages.all}</option><option value="active">${window.siyuan.languages.enable}</option><option value="disabledByTemplate">${window.siyuan.languages.flashcardDirectionClosed}</option><option value="orphaned">${window.siyuan.languages.invalid}</option><option value="deleted">${window.siyuan.languages.flashcardDeletedCards}</option>`;
    const reviewStateOptions = `<option value="">${window.siyuan.languages.all}</option><option value="new">${window.siyuan.languages.flashcardNewCard}</option><option value="learning">${window.siyuan.languages.flashcardPriorityLearning}</option><option value="review">${window.siyuan.languages.flashcardReviewCard}</option><option value="relearning">${window.siyuan.languages.flashcardPriorityLearning} - ${window.siyuan.languages.flashcardReviewCard}</option>`;
    const dialog = new Dialog({
        titleIcon: "iconFilter",
        title: window.siyuan.languages.filter,
        width: isMobile() ? "92vw" : "620px",
        height: "70vh",
        content: `<div class="b3-dialog__content card__v2-form"><div class="card__v2-form--grid">
<label class="b3-label card__v2-form-field--wide"><div class="b3-label__text">${window.siyuan.languages.search}</div><input data-filter="content" class="b3-text-field fn__block" value="${escapeAttr(filters.content || "")}"></label>
<label class="b3-label"><div class="b3-label__text">${lang.targetNotebook}</div><select data-filter="notebookID" class="b3-select fn__block"${lockedNotebookID ? " disabled" : ""}><option value="">${lang.all}</option>${notebooks.map((notebook) => `<option value="${escapeAttr(notebook.id)}">${escapeHtml(notebook.name)}</option>`).join("")}</select></label>
<label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.flashcardDocumentPath}</div><input data-filter="path" class="b3-text-field fn__block" placeholder="/" value="${escapeAttr(filters.path || "")}"></label>
<label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.type}</div><select data-filter="sourceType" class="b3-select fn__block"><option value="">${window.siyuan.languages.all}</option>${sourceTypeOptions}</select></label>
<label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.template}</div><select data-filter="templateID" class="b3-select fn__block"><option value="">${window.siyuan.languages.all}</option>${options.templates.map((template) => `<option value="${escapeAttr(template.id)}">${escapeHtml(template.name)}</option>`).join("")}</select></label>
<details class="card__v2-details card__v2-disclosure card__v2-form-field--wide" data-deck-filter-fields>
<summary>${flashcardV2DisclosureIcon}<span data-deck-summary></span></summary>
${flashcardDeckSearch()}
<div class="card__v2-filter-tags">
${decks.map(deck => flashcardDeckChoice(deck.id, deck.name, filters.deckIDs?.includes(deck.id))).join("")}
<span data-deck-empty role="status" class="ft__on-surface fn__none">${escapeHtml(lang.flashcardNoDecksFound)}</span>
</div></details>
${flashcardTagFilterFields(options.tags, filters)}
<div class="b3-label"><div class="b3-label__text">${lang.flashcardFlag}</div><button type="button" data-type="flagFilter" class="b3-button b3-button--outline fn__block" aria-haspopup="menu"><svg aria-hidden="true"><use></use></svg><span></span></button></div>
<label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.flashcardPreset}</div><select data-filter="presetID" class="b3-select fn__block"><option value="">${window.siyuan.languages.all}</option>${options.presets.map((preset) => `<option value="${escapeAttr(preset.id)}">${escapeHtml(preset.name)}</option>`).join("")}</select></label>
<label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.flashcardGenerationStatus}</div><select data-filter="generationStatus" class="b3-select fn__block">${generationOptions}</select></label>
<label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.flashcardReviewState}</div><select data-filter="reviewState" class="b3-select fn__block">${reviewStateOptions}</select></label>
<label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.flashcardPendingEdits}</div><select data-filter="editLater" class="b3-select fn__block">${booleanOptions}</select></label>
<label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.flashcardPriority}</div><select data-filter="priority" class="b3-select fn__block"><option value="">${window.siyuan.languages.all}</option>${priorities}</select></label>
<label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.flashcardSuspensionStatus}</div><select data-filter="suspended" class="b3-select fn__block"><option value="">${window.siyuan.languages.all}</option><option value="true">${window.siyuan.languages.flashcardSuspendedCards}</option><option value="false">${window.siyuan.languages.flashcardUnsuspendedCards}</option></select></label>
<label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.flashcardBurialStatus}</div><select data-filter="buried" class="b3-select fn__block"><option value="">${window.siyuan.languages.all}</option><option value="true">${window.siyuan.languages.flashcardBuriedCards}</option><option value="false">${window.siyuan.languages.flashcardUnburiedCards}</option></select></label>
<label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.flashcardDueOnOrAfter}</div><input data-filter="dueFrom" class="b3-text-field fn__block" type="datetime-local" value="${escapeAttr(filters.dueFrom || "")}"></label>
<label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.flashcardDueOnOrBefore}</div><input data-filter="dueTo" class="b3-text-field fn__block" type="datetime-local" value="${escapeAttr(filters.dueTo || "")}"></label>
</div><details class="card__v2-details card__v2-disclosure"><summary>${flashcardV2DisclosureIcon}<span>${window.siyuan.languages.configGroupAdvanced}</span></summary><div class="card__v2-form--grid">
<label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.flashcardReviews} ≥</div><input data-filter="repsFrom" class="b3-text-field fn__block" type="number" min="0" value="${escapeAttr(filters.repsFrom || "")}"></label>
<label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.flashcardReviews} ≤</div><input data-filter="repsTo" class="b3-text-field fn__block" type="number" min="0" value="${escapeAttr(filters.repsTo || "")}"></label>
<label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.flashcardLapses} ≥</div><input data-filter="lapsesFrom" class="b3-text-field fn__block" type="number" min="0" value="${escapeAttr(filters.lapsesFrom || "")}"></label>
<label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.flashcardLapses} ≤</div><input data-filter="lapsesTo" class="b3-text-field fn__block" type="number" min="0" value="${escapeAttr(filters.lapsesTo || "")}"></label>
<label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.flashcardStability} ≥</div><input data-filter="stabilityFrom" class="b3-text-field fn__block" type="number" min="0" step="any" value="${escapeAttr(filters.stabilityFrom || "")}"></label>
<label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.flashcardStability} ≤</div><input data-filter="stabilityTo" class="b3-text-field fn__block" type="number" min="0" step="any" value="${escapeAttr(filters.stabilityTo || "")}"></label>
<label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.flashcardDifficulty} ≥</div><input data-filter="difficultyFrom" class="b3-text-field fn__block" type="number" min="0" step="any" value="${escapeAttr(filters.difficultyFrom || "")}"></label>
<label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.flashcardDifficulty} ≤</div><input data-filter="difficultyTo" class="b3-text-field fn__block" type="number" min="0" step="any" value="${escapeAttr(filters.difficultyTo || "")}"></label>
<label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.flashcardRetrievability} ≥</div><input data-filter="retrievabilityFrom" class="b3-text-field fn__block" type="number" min="0" max="1" step="any" value="${escapeAttr(filters.retrievabilityFrom || "")}"></label>
<label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.flashcardRetrievability} ≤</div><input data-filter="retrievabilityTo" class="b3-text-field fn__block" type="number" min="0" max="1" step="any" value="${escapeAttr(filters.retrievabilityTo || "")}"></label>
</div></details></div><div class="b3-dialog__action"><button class="b3-button b3-button--cancel">${window.siyuan.languages.cancel}</button><div class="fn__space"></div><button data-type="clear" class="b3-button b3-button--cancel">${window.siyuan.languages.removeFilters}</button><button data-type="confirm" class="b3-button b3-button--text">${window.siyuan.languages.confirm}</button></div>`,
    });
    const deckFilter = dialog.element.querySelector<HTMLElement>("[data-deck-filter-fields]");
    bindFlashcardDeckSearch(deckFilter);
    const selectedDecks = () => [...deckFilter.querySelectorAll<HTMLInputElement>("[data-deck-choice]:checked")].map(input => input.value);
    const updateDeckSummary = () => {
        const count = selectedDecks().length;
        deckFilter.querySelector("[data-deck-summary]").textContent = count ? `${lang.flashcardReviewSet} (${count})` : lang.flashcardReviewSet;
    };
    deckFilter.addEventListener("change", updateDeckSummary);
    updateDeckSummary();
    const tagFilter = bindFlashcardTagFilter(dialog.element);
    const flagButton = dialog.element.querySelector<HTMLButtonElement>('[data-type="flagFilter"]');
    const updateFlagButton = () => {
        const icon = flagButton.querySelector("svg");
        icon.classList.toggle("fn__none", flag === "");
        setFlashcardV2FlagIcon(icon, Number(flag));
        const text = flag === "" ? lang.all : flashcardV2FlagLabel(Number(flag), flagDefinitions);
        flagButton.querySelector("span").textContent = text;
        flagButton.setAttribute("aria-label", `${lang.flashcardFlag} - ${text}`);
    };
    updateFlagButton();
    flagButton.addEventListener("click", () => toggleMenu({target: flagButton, build: (_menu, session) => {
        const menu = new Menu();
        const select = (value: string) => {
            flag = value;
            updateFlagButton();
        };
        menu.addItem({label: lang.all, checked: flag === "", click: () => select("")});
        flashcardV2FlagMenuItems(flag === "" ? -1 : Number(flag), flagDefinitions, value => select(String(value)))
            .forEach(item => menu.addItem(item));
        const rect = flagButton.getBoundingClientRect();
        session.show(() => isMobile() ? menu.fullscreen() : menu.open({x: rect.left, y: rect.bottom}));
    }}));
    const elements = [...dialog.element.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[data-filter]")];
    elements.forEach((element) => {
        element.value = filters[element.dataset.filter as TFlashcardManagementStringFilter] || "";
        if (element instanceof HTMLInputElement && element.type === "datetime-local") {
            bindDatePicker(element);
        }
        if (element.value && element.closest("details")) {
            element.closest("details").open = true;
        }
    });
    dialog.element.querySelector(".b3-button--cancel").addEventListener("click", () => dialog.destroy());
    dialog.element.querySelector('[data-type="clear"]').addEventListener("click", () => {
        callback({blockIDs: filters.blockIDs, rootIDs: filters.rootIDs, documentTree: filters.documentTree});
        dialog.destroy();
    });
    dialog.element.querySelector('[data-type="confirm"]').addEventListener("click", () => {
        if (!validateFlashcardV2Fields(dialog.element)) {
            return;
        }
        for (const field of ["due", "reps", "lapses", "stability", "difficulty", "retrievability"]) {
            const from = dialog.element.querySelector<HTMLInputElement>(`[data-filter="${field}From"]`);
            const to = dialog.element.querySelector<HTMLInputElement>(`[data-filter="${field}To"]`);
            if (from.value && to.value && from.valueAsNumber > to.valueAsNumber) {
                reportFlashcardV2Field(to);
                return;
            }
        }
        const next: IFlashcardManagementFilters = {blockIDs: filters.blockIDs, rootIDs: filters.rootIDs,
            documentTree: filters.documentTree, leech: filters.leech, today: filters.today, ...tagFilter.values()};
        const deckIDs = selectedDecks();
        if (deckIDs.length) { next.deckIDs = deckIDs; }
        if (flag !== "") { next.flag = flag; }
        elements.forEach((element) => {
            const value = element.value.trim();
            if (value !== "") {
                next[element.dataset.filter as TFlashcardManagementStringFilter] = value;
            }
        });
        callback(next);
        dialog.destroy();
    });
};

// 先合并各卡包按动态规则和手动增删算出的成员，再与其他条件一起查询，确保分页、统计和批量操作使用同一范围。
const flashcardDeckScope = async (ids: string[], now: number, isCurrent: () => boolean): Promise<IFlashcardQueryExpression> => {
    const members = new Set<string>();
    for (const reviewSetID of ids) {
        if (!isCurrent()) { return; }
        const response = await fetchSyncPost("/api/flashcard/previewReviewSet", {
            reviewSetID, options: {now, includeInactive: true, includeSuspended: true, includeBuried: true,
                includePaused: true, includeConflicts: true},
        });
        if (response.code !== 0) { throw new Error(response.msg); }
        response.data.cardIDs?.forEach(id => members.add(id));
    }
    return members.size ? {operator: "predicate", field: "cardID", comparator: "in", value: [...members]} :
        {operator: "not", children: [{operator: "matchAll"}]};
};

const withFlashcardDeckScope = (query: IFlashcardQueryAST | undefined, scope: IFlashcardQueryExpression): IFlashcardQueryAST =>
    ({version: 1, root: query ? {operator: "and", children: [scope, query.root]} : scope});

const flashcardV2ManagementPageSize = 60;
const flashcardV2ManagementBatchSize = 200;

const openFlashcardV2Conflicts = (callback: () => void, reviewSetID?: string) =>
    fetchPost("/api/flashcard/listConflicts", reviewSetID ? {limit: 1, reviewSetID} : {limit: 1000}, (response) => {
        const conflicts = response.data as IFlashcardEntityConflict[];
        const progress = new FlashcardV2ConflictProgress();
        const operations = conflicts.map(() => createFlashcardV2Operation());
        const progressText = (template: string) => template.replace("${completed}", String(progress.count))
            .replace("${total}", String(conflicts.length));
        const entityLabels: Record<string, string> = {
            reviewSet: window.siyuan.languages.flashcardReviewSet,
            schedulerPreset: window.siyuan.languages.flashcardPreset,
            cardSource: window.siyuan.languages.flashcardCardSource,
            cardSourceRef: window.siyuan.languages.flashcardCardSourceRef,
            card: window.siyuan.languages.riffCard,
            tag: window.siyuan.languages.flashcardTag,
            flagDefinition: window.siyuan.languages.flashcardFlag,
        };
        const dialog = new Dialog({
            titleIcon: "iconTriangleAlert",
            title: window.siyuan.languages.conflict,
            width: isMobile() ? "96vw" : "760px",
            height: "70vh",
            beforeClose: () => dialog.element.getAttribute("aria-busy") !== "true",
            destroyCallback: () => { if (progress.count || (reviewSetID && conflicts.length === 0)) { callback(); } },
            content: `<div class="b3-dialog__content card__v2-conflicts">
${conflicts.length === 0 ? `<div class="card__empty">${window.siyuan.languages.emptyContent}</div>` : conflicts.map((conflict, conflictIndex) => `<div class="card__v2-conflict" data-conflict-index="${conflictIndex}">
<div class="card__v2-section-title">${escapeHtml(entityLabels[conflict.entityType] || conflict.entityType)}</div>
${conflict.revisions.map((revision) => {
                const payload = JSON.stringify(revision.payload, undefined, 2);
                const summary = flashcardV2ConflictSummary(revision.payload, window.siyuan.languages,
                    conflict.revisions.map(item => item.payload), conflict.entityType);
                return `<div class="card__v2-conflict-revision"><label class="fn__flex-center"><input type="radio" name="flashcardConflict${conflictIndex}" value="${escapeAttr(revision.revisionID)}"${revision.revisionID === conflict.selectedRevisionID ? " checked" : ""}><span class="fn__space"></span><span class="fn__flex-1">${new Date(revision.updatedAt).toLocaleString()}</span>${revision.deleted ? `<span class="ft__error">${window.siyuan.languages.delete}</span>` : ""}</label>
${summary.map(field => `<div class="ft__breakword"><span class="ft__secondary">${escapeHtml(field.label)}</span> ${field.different ? `<mark>${escapeHtml(field.value)}</mark>` : `<span>${escapeHtml(field.value)}</span>`}</div>`).join("")}
<details class="card__v2-disclosure"><summary>${flashcardV2DisclosureIcon}<span>JSON</span></summary><div class="ft__secondary">${escapeHtml(conflict.entityID)} / ${escapeHtml(revision.revisionID)}</div><pre class="fn__code">${escapeHtml(payload || "null")}</pre></details></div>`;
            }).join("")}
</div>`).join("")}
</div><div class="b3-dialog__action"><span role="status" class="fn__flex-1 ft__breakword"></span>
<button class="b3-button b3-button--cancel">${window.siyuan.languages.cancel}</button><div class="fn__space"></div><button class="b3-button b3-button--text"${conflicts.length === 0 ? " disabled" : ""}>${window.siyuan.languages.confirm}</button></div>`,
        });
        const groups = dialog.element.querySelectorAll<HTMLElement>("[data-conflict-index]");
        const status = dialog.element.querySelector<HTMLElement>('.b3-dialog__action [role="status"]');
        const buttons = dialog.element.querySelectorAll<HTMLButtonElement>(".b3-dialog__action .b3-button");
        buttons[0].addEventListener("click", () => dialog.destroy());
        buttons[1].addEventListener("click", () => {
            void submitFlashcardV2Form(dialog.element, async () => {
                const complete = await progress.resolve(conflicts.length, async (index) => {
                    status.textContent = progressText(window.siyuan.languages.flashcardResolvingConflicts);
                    const selected = groups[index].querySelector<HTMLInputElement>("input:checked");
                    if (!selected) {
                        return false;
                    }
                    const payload = {
                        entityType: conflicts[index].entityType,
                        entityID: conflicts[index].entityID,
                        selectedRevisionID: selected.value,
                    };
                    const operation = operations[index](payload);
                    let saved = false;
                    await fetchPost("/api/flashcard/resolveConflict", {
                        ...payload, operationID: operation.operationID, resolvedAt: operation.changedAt,
                    }, () => { saved = true; }, undefined, undefined, undefined, 30000);
                    return saved;
                });
                if (complete) {
                    dialog.element.removeAttribute("aria-busy");
                    dialog.destroy();
                    showMessage(progressText(window.siyuan.languages.flashcardResolvedConflicts));
                }
                return complete;
            }).then(() => {
                if (progress.count === conflicts.length || dialog.element.getAttribute("aria-busy") === "true") { return; }
                status.textContent = progressText(window.siyuan.languages.flashcardResolvedConflicts);
                for (let index = 0; index < progress.count; index++) {
                    groups[index].querySelectorAll("input").forEach(input => input.disabled = true);
                }
                groups[progress.count].scrollIntoView({block: "nearest"});
            });
        });
    });

interface IFlashcardManagementDialog {
    filterKey?: string;
    allCardsTitle?: string;
    scope?: IFlashcardManagementFilters;
    scopeSwitch?: IFlashcardManagementScopeSwitch;
    reviewContext?: IFlashcardReviewManagementContext;
    view: FlashcardV2ManagementView;
    sort?: IFlashcardManagementSort;
    dialog?: Pick<Dialog, "element" | "destroy">;
    mount?: IFlashcardManagementMount;
    decks?: ReturnType<typeof loadFlashcardDeckOptions>;
    layout?: "table" | "gallery";
    showAnswer?: boolean;
    expandedTags?: Set<string>;
    groupsCollapsed?: boolean;
    collapsedSections?: Set<string>;
    compactSection?: string;
    compactCollapsedSections?: Set<string>;
    loadedPages?: number;
    membershipSubmission?: ReturnType<typeof createFlashcardV2MembershipSubmission>;
    batchPending?: symbol;
    batchProgress?: string;
    batchOperation?: ReturnType<typeof createFlashcardV2Operation>;
    crossPageCards?: Map<string, IFlashcardSearchResult>;
    refreshBatch?: () => void;
    pendingEdits?: boolean;
    pendingSourceScroll?: IFlashcardManagementScroll;
}

interface IFlashcardManagementScopeSwitch {
    label: string;
    expanded: boolean;
    narrow: IFlashcardQueryExpression;
    wide: IFlashcardQueryExpression;
    documentID?: string;
}

interface IFlashcardPendingEditsState {
    filters: IFlashcardManagementFilters;
    grouped: boolean;
    sort: IFlashcardManagementDialog["sort"];
    loadedPages: number;
    scroll: IFlashcardManagementScroll;
}

let pendingEditsReturn: IFlashcardPendingEditsState & {reviewSetID: string};

export interface IFlashcardManagementTabData {
    cleanup?: boolean;
    allCardsTitle?: string;
    reviewSetID: string;
    name: string;
    filterKey?: string;
    scope?: IFlashcardManagementFilters;
    scopeSwitch?: IFlashcardManagementScopeSwitch;
    reviewSessionID?: string;
    layout?: "table" | "gallery";
    pendingEdits?: true | IFlashcardPendingEditsState;
}

interface IFlashcardManagementMount {
    element: HTMLElement;
    signal: AbortSignal;
    close: () => void;
    setTitle?: (title: string) => void;
}

export interface IFlashcardReviewManagementContext {
    sessionID: string;
    cardID: string;
    sourceID: string;
    blockID?: string;
    queueCardIDs: string[];
    queue: boolean;
    queueOrder?: boolean;
    hideAnswers: boolean;
}

const reviewManagementTabs = new Map<string, (context: IFlashcardReviewManagementContext) => void>();
const reviewManagementContexts = new Map<string, IFlashcardReviewManagementContext>();

export const bindFlashcardReviewManagementTab = (sessionID: string, mount: IFlashcardManagementMount) => {
    let controller: AbortController;
    const update = (context: IFlashcardReviewManagementContext) => {
        controller?.abort();
        controller = new AbortController();
        openFlashcardReviewManagement(context, {...mount, signal: controller.signal});
    };
    reviewManagementTabs.set(sessionID, update);
    mount.signal.addEventListener("abort", () => {
        controller?.abort();
        reviewManagementTabs.delete(sessionID);
        reviewManagementContexts.delete(sessionID);
    }, {once: true});
    const initial = reviewManagementContexts.get(sessionID);
    if (initial) { update(initial); }
    else { mount.close(); }
};

export const openFlashcardReviewManagementTab = async (context: IFlashcardReviewManagementContext) => {
    /// #if !MOBILE
    const {openFile} = await import("../editor/util");
    reviewManagementContexts.set(context.sessionID, context);
    const update = reviewManagementTabs.get(context.sessionID);
    const tab = await openFile({app: window.siyuan.ws.app, removeCurrentTab: false, custom: {
        id: "siyuan-card-management", icon: "iconRiffCard", title: window.siyuan.languages.flashcardManageCards,
        data: {reviewSessionID: context.sessionID},
    }});
    if (tab) { update?.(context); }
    return !!tab;
    /// #endif
    return false;
};

export const openFlashcardReviewManagement = (context: IFlashcardReviewManagementContext,
    mount?: IFlashcardManagementMount) => {
    const narrow: IFlashcardQueryExpression = {operator: "predicate", field: "cardID", comparator: "equal", value: context.cardID};
    const source: IFlashcardQueryExpression = {operator: "predicate", field: "sourceID", comparator: "equal", value: context.sourceID};
    const wide: IFlashcardQueryExpression = context.blockID ? {operator: "or", children: [
        source, {operator: "predicate", field: "primaryBlockID", comparator: "equal", value: context.blockID},
    ]} : source;
    const scope: IFlashcardManagementFilters = {context: context.queue ? {
        operator: "predicate", field: "cardID", comparator: "in", value: context.queueCardIDs,
    } : narrow};
    const view = new FlashcardV2ManagementView();
    mount?.signal.addEventListener("abort", () => view.close(), {once: true});
    openFlashcardV2ReviewSetCards("", window.siyuan.languages.flashcardManageCards, 0, scope, undefined, false, {
        view, scope, mount, reviewContext: context, showAnswer: context.hideAnswers ? false : undefined,
        scopeSwitch: context.queue ? undefined : {label: "flashcardIncludeRelatedCards", expanded: false, narrow, wide},
    }, false);
};

const openFlashcardManagement = async (reviewSetID: string, name: string, filterKey: string,
    scope: IFlashcardManagementFilters = {}, mount?: IFlashcardManagementMount, layout?: "table" | "gallery",
    scopeSwitch?: IFlashcardManagementScopeSwitch, allCardsTitle?: string) => {
    if (mount?.signal.aborted) { return; }
    if (!mount && !isMobile() && window.siyuan.config.flashcard.managementOpenMode === 1) {
        // 在查询卡片前确定容器。页签挂载时再读取筛选和布局，打开失败则沿用弹窗。
        const title = flashcardManagementTitle(name, reviewSetID ? "deck" : scopeSwitch?.documentID ? "document" : undefined,
            window.siyuan.languages);
        const tab = await openFlashcardManagementTab({reviewSetID, name, filterKey, scope, layout, scopeSwitch, allCardsTitle}, title)
            .catch(error => console.error(error));
        if (tab) { return tab; }
    }
    const settings = window.siyuan.storage[Constants.LOCAL_FLASHCARD];
    const filters = {...settings?.managementFilters?.[filterKey]};
    // 从指定卡包重新打开管理界面时，入口优先于上次临时切换的卡包范围。
    if (reviewSetID) { delete filters.deckIDs; }
    const view = new FlashcardV2ManagementView();
    mount?.signal.addEventListener("abort", () => view.close(), {once: true});
    openFlashcardV2ReviewSetCards(reviewSetID, name, 0, {...filters, ...scope}, undefined, undefined, {
        view, filterKey, scope, scopeSwitch, mount, allCardsTitle, layout: layout ?? (settings?.managementLayout === "gallery" ? "gallery" : "table"),
        sort: normalizeFlashcardManagementSort(settings?.managementSort),
    });
};

export const mountFlashcardManagement = (data: IFlashcardManagementTabData, mount: IFlashcardManagementMount) => {
    ensureFlashcardV2(() => {
        if (data.cleanup) {
            openFlashcardV2Cleanup(() => notifyFlashcardV2ReviewChange("flashcard-review-card-removed"), mount);
        } else if (data.pendingEdits) {
            openFlashcardPendingEditsView(data.reviewSetID, data.name, mount,
                data.pendingEdits === true ? undefined : data.pendingEdits, data.layout);
        } else {
            openFlashcardManagement(data.reviewSetID, data.name, data.filterKey, data.scope, mount, data.layout, data.scopeSwitch, data.allCardsTitle);
        }
    });
};

const openFlashcardManagementTab = async (data: IFlashcardManagementTabData, title: string) => {
    /// #if !MOBILE
    const {openFile} = await import("../editor/util");
    return openFile({app: window.siyuan.ws.app, openNewTab: true, removeCurrentTab: false, custom: {
        id: "siyuan-card-management", icon: data.cleanup ? "iconClear" : "iconRiffCard", title, data,
    }});
    /// #endif
};

const saveFlashcardManagementFilters = (owner: IFlashcardManagementDialog, filters: IFlashcardManagementFilters) => {
    if (!owner.filterKey) { return; }
    const saved = {...filters};
    for (const key of Object.keys(owner.scope) as Array<keyof IFlashcardManagementFilters>) {
        delete saved[key];
    }
    const layout = window.siyuan.storage[Constants.LOCAL_FLASHCARD];
    const managementFilters = {...layout?.managementFilters};
    if (flashcardManagementFilterCount(saved)) {
        managementFilters[owner.filterKey] = saved;
    } else {
        delete managementFilters[owner.filterKey];
    }
    const nextLayout = {...layout, managementFilters};
    window.siyuan.storage[Constants.LOCAL_FLASHCARD] = nextLayout;
    void setStorageVal(Constants.LOCAL_FLASHCARD, nextLayout);
};

const openFlashcardV2ReviewSetCards = (reviewSetID: string, name: string, offset = 0,
    filters: IFlashcardManagementFilters = {}, managementOptions?: IFlashcardManagementOptions,
    grouped = window.siyuan.storage[Constants.LOCAL_FLASHCARD]?.groupBySource === true,
    owner: IFlashcardManagementDialog = {view: new FlashcardV2ManagementView()}, preserve = true) => {
    owner.allCardsTitle ??= reviewSetID ? window.siyuan.languages.flashcardManageCards : name;
    const isCurrent = owner.view.request(() =>
        openFlashcardV2ReviewSetCards(reviewSetID, name, offset, filters, undefined, grouped, owner, preserve));
    if (!managementOptions) {
        owner.decks = undefined;
        fetchPost("/api/flashcard/listEntities", {
            entityType: "tag",
            options: {limit: 1000, offset: 0},
        }, (tagResponse) => {
            fetchPost("/api/flashcard/listEntities", {
                entityType: "schedulerPreset",
                options: {limit: 1000, offset: 0},
            }, (presetResponse) => {
                fetchPost("/api/flashcard/listEntities", {
                    entityType: "cardTemplate",
                    options: {limit: 1000, offset: 0},
                }, (templateResponse) => {
                    fetchPost("/api/flashcard/listEntities", {
                        entityType: "flagDefinition",
                        options: {limit: 7, offset: 0},
                    }, (flagResponse) => {
                        if (!isCurrent()) { return; }
                        openFlashcardV2ReviewSetCards(reviewSetID, name, offset, filters, {
                            tags: (tagResponse.data.entities.map((revision) => readFlashcardV2Revision(revision, isFlashcardTag)))
                                .map((item) => item.payload),
                            presets: presetResponse.data.entities.map((revision) =>
                                readFlashcardV2Revision(revision, isFlashcardPreset).payload),
                            templates: templateResponse.data.entities.map((revision) =>
                                readFlashcardV2Revision(revision, isFlashcardTemplate).payload),
                            flagDefinitions: flagResponse.data.entities.map((revision) =>
                                readFlashcardV2Revision(revision, isFlashcardFlagDefinition)),
                        }, grouped, owner, preserve);
                    });
                });
            });
        });
        return;
    }
    const now = Date.now();
    const lang = window.siyuan.languages;
    let managementQuery = flashcardManagementQuery(filters, false, now);
    const orderedCardIDs = owner.reviewContext?.queueOrder ? owner.reviewContext.queueCardIDs : undefined;
    let listQuery = flashcardManagementQuery(orderedCardIDs ? {...filters, context: undefined} : filters, true, now);
    const sort = grouped ? undefined : owner.sort;
    const policyScope = owner.scopeSwitch?.documentID ? {type: "document" as const, id: owner.scopeSwitch.documentID} :
        filters.rootIDs?.length === 1 ?
        {type: "document" as const, id: filters.rootIDs[0]} : filters.notebookID ?
            {type: "notebook" as const, id: filters.notebookID} : undefined;

    const options = {now, includeInactive: true, includeSuspended: true, includeBuried: true,
        includePaused: true, includeConflicts: true, orderedCardIDs};
    owner.decks ||= loadFlashcardDeckOptions(undefined, true, true).catch((error): {id: string; name: string}[] => {
        console.error(error);
        showMessage(lang.flashcardLoadFailed);
        return [];
    });
    let selectedDeckNames: string;
    const queryPage = async (pageOffset: number, signal?: AbortSignal, allCards = false) => {
        const pageGrouped = grouped && !allCards;
        const pageSize = allCards ? flashcardV2ManagementBatchSize : flashcardV2ManagementPageSize;
        const pageOptions = {...options, includeReviewSetIDs: !allCards, groupBySource: pageGrouped, ...(allCards ? {} : sort),
            limit: pageSize + 1, offset: pageOffset};
        let total: number;
        let sourceTotal: number;
        let cards: IFlashcardSearchResult[];
        if (reviewSetID === "") {
            const response = await fetchSyncPost("/api/flashcard/queryCards", {query: listQuery,
                options: {...pageOptions, includeTotal: pageOffset === 0}},
                undefined, true, signal);
            if (response.code !== 0) { return; }
            cards = response.data.cards as IFlashcardSearchResult[];
            total = response.data.total;
        } else {
            const response = await fetchSyncPost("/api/flashcard/previewReviewSet", {
                reviewSetID, query: listQuery, options: {...pageOptions, returnCards: true},
            }, undefined, true, signal);
            if (response.code !== 0) { return; }
            if (pageGrouped) {
                sourceTotal = response.data.total;
                total = response.data.cardTotal;
                if (pageOffset === 0 && total === undefined) {
                    const count = await fetchSyncPost("/api/flashcard/previewReviewSet", {
                        reviewSetID, query: listQuery, options: {...options, limit: 1},
                    }, undefined, true, signal);
                    if (count.code === 0) { total = count.data.total; }
                }
            } else {
                total = response.data.total;
            }
            const resolved = response.data.cards as IFlashcardSearchResult[] | undefined;
            const missingSources = resolved?.filter(card => !card.sourceBlockID);
            const detailIDs = missingSources ? [...new Map(missingSources.map(card =>
                [card.card.sourceID, card.card.id])).values()] : response.data.cardIDs as string[] | undefined;
            cards = resolved || [];
            if (detailIDs?.length) {
                const detailResponse = await fetchSyncPost("/api/flashcard/queryCards", {
                    query: {version: 1, root: {operator: "predicate", field: "cardID", comparator: "in", value: detailIDs}},
                    options: {...options, limit: detailIDs.length, offset: 0},
                }, undefined, true, signal);
                if (detailResponse.code === 0) {
                    const details = detailResponse.data.cards as IFlashcardSearchResult[];
                    if (!resolved) {
                        const byID = new Map(details.map(card => [card.card.id, card]));
                        cards = detailIDs.flatMap(id => byID.has(id) ? [byID.get(id)] : []);
                    } else {
                        const sources = new Map(details.map(card => [card.card.sourceID, card]));
                        for (const card of missingSources) {
                            const source = sources.get(card.card.sourceID);
                            if (source) {
                                card.sourceBlockID = source.sourceBlockID;
                                card.sourceTitle = source.sourceTitle;
                            }
                        }
                    }
                } else if (!resolved) {
                    return;
                }
            }
        }

        const sourceIDs = pageGrouped ? [...new Set(cards.map(card => card.card.sourceID))] : [];
        const available = pageGrouped ? sourceIDs.length : cards.length;
        const count = Math.min(available, pageSize);
        if (available > count) {
            if (pageGrouped) {
                const visibleSources = new Set(sourceIDs.slice(0, count));
                cards = cards.filter(card => visibleSources.has(card.card.sourceID));
            } else {
                cards = cards.slice(0, count);
            }
        }
        const pageTotal = pageGrouped ? sourceTotal : total;
        return {cards, total,
            nextOffset: count && (reviewSetID && pageTotal !== undefined ? pageOffset + count < pageTotal : available > count) ?
            pageOffset + count : undefined};
    };

    const renderCards = (cards: IFlashcardSearchResult[], nextOffset: number | undefined, total: number | undefined, referenceRows = "") => {
            if (!isCurrent()) { return; }
            if (owner.dialog) {
                owner.view.capture(owner.dialog.element, preserve);
            }
            if (!preserve) { owner.crossPageCards = undefined; }
            owner.view.reconcile([...cards.map(card => card.card.id), ...owner.crossPageCards?.keys() || []]);
            const selectedCardIDs = owner.view.selected;
            const openPendingSource = owner.pendingEdits && !isMobile();
            const flagDefinitions = managementOptions.flagDefinitions.map((revision) => revision.payload);
            const selection = filters.tagIDs || (filters.tagID ? [filters.tagID] : []);
            const selectedTagNames = selection.map(id => managementOptions.tags.find(tag => tag.id === id)?.name || id).join(" · ");
            const sourceTypeLabels = flashcardV2SourceTypeLabels();
            const generationLabels: Record<string, string> = {all: lang.all, active: lang.enable,
                disabledByTemplate: lang.flashcardDisabledCards, orphaned: lang.flashcardOrphanedCards,
                deleted: lang.flashcardDeletedCards};
            const filterChips = [
                ["content", filters.content],
                ["deckIDs", selectedDeckNames],
                ["flag", filters.flag && flashcardV2FlagLabel(Number(filters.flag), flagDefinitions)],
                ["tagID,tagIDs,tagMatch,tagScope", selectedTagNames && filters.tagMatch === "none" ?
                    `${lang.filterMatchNone} · ${selectedTagNames}` : selectedTagNames],
                ["reviewState", filters.reviewState && managementReviewStateLabel(filters.reviewState)],
                ["suspended", filters.suspended && (filters.suspended === "true" ? lang.flashcardSuspendedCards : lang.flashcardUnsuspendedCards)],
                ["buried", filters.buried && (filters.buried === "true" ? lang.flashcardBuriedCards : lang.flashcardUnburiedCards)],
                ["leech", filters.leech === "true" && lang.flashcardLeeches],
                ["editLater", filters.editLater && (filters.editLater === "true" ? lang.flashcardPendingEdits :
                    `${lang.flashcardPendingEdits} · ${lang.disable}`)],
                ["notebookID", filters.notebookID && (window.siyuan.notebooks.find(book => book.id === filters.notebookID)?.name || filters.notebookID)],
                ["path", filters.path],
                ["sourceType", filters.sourceType && (sourceTypeLabels[filters.sourceType] || filters.sourceType)],
                ["templateID", filters.templateID && (managementOptions.templates.find(item => item.id === filters.templateID)?.name || filters.templateID)],
                ["presetID", filters.presetID && (managementOptions.presets.find(item => item.id === filters.presetID)?.name || filters.presetID)],
                ["priority", filters.priority && priorityLabel(filters.priority)],
                ["generationStatus", filters.generationStatus && `${lang.flashcardGenerationStatus} · ${generationLabels[filters.generationStatus] || filters.generationStatus}`],
                ["today", filters.today && (filters.today === "due" ? lang.flashcardDueToday : lang.flashcardStatisticsTodayReviewed)],
            ].filter(([key, label]) => label && !key.split(",").some(field => field in (owner.scope || {})));
            for (const [field, label] of [
                ["due", lang.flashcardDueCard], ["reps", lang.flashcardReviews], ["lapses", lang.flashcardLapses],
                ["stability", lang.flashcardStability], ["difficulty", lang.flashcardDifficulty],
                ["retrievability", lang.flashcardRetrievability],
            ] as const) {
                const from = filters[`${field}From`];
                const to = filters[`${field}To`];
                if (!from && !to) { continue; }
                const format = (value: string) => field === "due" ? new Date(value).toLocaleString() : value;
                filterChips.push([`${field}From,${field}To`, `${label} ${from && to ?
                    format(from) + " – " + format(to) : from ? "≥ " + format(from) : "≤ " + format(to)}`]);
            }
            const filterCount = filterChips.length;
            const storedLayout = window.siyuan.storage[Constants.LOCAL_FLASHCARD];
            const columns = normalizeFlashcardManagementColumns(storedLayout?.managementColumns);
            const tagNames = new Map(managementOptions.tags.map(tag => [tag.id, tag.name]));
            owner.showAnswer ??= storedLayout?.managementShowAnswer !== false;
            owner.expandedTags ??= new Set<string>();
            owner.collapsedSections ??= new Set<string>();
            const shown = () => lang.flashcardCardsShown.replace("${count}", total === undefined ?
                cards.length.toLocaleString() : `${cards.length.toLocaleString()} / ${total.toLocaleString()}`);
            const sidebarID = Lute.NewNodeID();
            const section = (key: string, title: string, contents: string, settings?: {type: string; label: string}, searchLabel?: string) =>
                `<div class="card__manage-section-header">
<button type="button" class="b3-button b3-button--text card__manage-section" data-section-toggle="${key}" aria-controls="${sidebarID}-${key}">
<svg aria-hidden="true"><use xlink:href="#iconRight"></use></svg><span>${escapeHtml(title)}</span></button>
${searchLabel ? `<button type="button" class="block__icon block__icon--show block__icon--touch ariaLabel" data-section-search="${key}" aria-controls="${sidebarID}-${key}-search" aria-expanded="false" aria-label="${escapeAttr(searchLabel)}"><svg aria-hidden="true"><use href="#iconSearch"></use></svg></button>` : ""}
${settings && !window.siyuan.config.readonly ? `<button type="button" data-type="${settings.type}" class="block__icon block__icon--show block__icon--touch ariaLabel" aria-label="${escapeAttr(settings.label)}"><svg aria-hidden="true"><use xlink:href="#iconSettings"></use></svg></button>` : ""}
</div><div id="${sidebarID}-${key}" data-section-panel="${key}">
${searchLabel ? `<input type="search" id="${sidebarID}-${key}-search" class="b3-text-field fn__block fn__none" placeholder="${escapeAttr(searchLabel)}" aria-label="${escapeAttr(searchLabel)}">
<span class="ft__on-surface fn__none" role="status">${escapeHtml(lang.emptyContent)}</span>` : ""}${contents}</div>`;
            const groupsHeader = `<div class="card__manage-section-header">
<button type="button" class="b3-button b3-button--text card__manage-section" data-groups-toggle aria-controls="${sidebarID}">
<svg aria-hidden="true"><use xlink:href="#iconRight"></use></svg><span>${escapeHtml(lang.groups)}</span></button>
<button type="button" data-section-toggle-all aria-controls="${sidebarID}" class="block__icon block__icon--show block__icon--touch ariaLabel"><svg aria-hidden="true"><use></use></svg></button>
</div>`;
            const content = `<div class="b3-dialog__content fn__flex-column card__v2-management" data-card-layout="${owner.layout || "table"}" data-answer-visible="${owner.showAnswer}">
<div class="card__v2-management-toolbar">
<div class="card__v2-management-tools">
<button data-type="study" class="b3-button b3-button--primary"${filters.editLater === "true" ? " disabled" : ""}>${window.siyuan.languages.flashcardStudy}</button>
${filters.editLater !== "true" && availableFlashcardV2ReviewResume() ? `<button type="button" data-type="managementResume" class="b3-button b3-button--outline">${escapeHtml(lang.flashcardResumePreviousReview)}</button>` : ""}
<button data-type="filter" class="b3-button b3-button--outline">${window.siyuan.languages.filter}${filterCount === 0 ? "" : ` (${filterCount})`}</button>
<button data-type="statistics" class="b3-button b3-button--outline">${window.siyuan.languages.statistics}</button>
${reviewSetID === "" && !filters.deckIDs?.length ? `<button data-type="saveReviewSet" data-compact-tool class="b3-button b3-button--outline ariaLabel" aria-label="${escapeAttr(lang.flashcardSaveFilterAsDeck)}">${escapeHtml(lang.save)}</button>` : ""}
<button data-type="cleanup" data-compact-tool class="b3-button b3-button--outline" aria-label="${escapeAttr(lang.flashcardCleanup)}" title="${escapeAttr(lang.flashcardCleanupScanTip)}" aria-description="${escapeAttr(lang.flashcardCleanupScanTip)}">${escapeHtml(lang.invalid)}</button>
<button data-type="conflicts" data-compact-tool class="b3-button b3-button--outline" title="${escapeAttr(lang.flashcardConflictTip)}" aria-description="${escapeAttr(lang.flashcardConflictTip)}">${escapeHtml(lang.conflict)}</button>
${policyScope ? `<button data-type="scopePolicy" data-compact-tool class="b3-button b3-button--outline">${escapeHtml(lang.config)}</button>` : ""}
<button data-type="managementMore" data-menu="true" type="button" class="b3-button b3-button--outline card__manage-more" aria-haspopup="menu">
${escapeHtml(lang.more)}<svg aria-hidden="true"><use xlink:href="#iconDown"></use></svg></button>
</div>
<div class="card__manage-toolbar-secondary">
${owner.scopeSwitch ? `<label class="card__v2-checkbox"><input type="checkbox" data-type="managementScope"${owner.scopeSwitch.expanded ? " checked" : ""}><span>${escapeHtml(lang[owner.scopeSwitch.label])}</span></label>` : ""}
<button data-type="batchMenu" class="b3-button b3-button--outline fn__none" aria-haspopup="menu" disabled>${escapeHtml(lang.manage)}</button>
<button type="button" data-type="selectMatching" class="b3-button b3-button--text fn__none">${escapeHtml(lang.flashcardSelectMatching)}</button>
<label class="card__manage-search${filters.content ? " card__manage-search--active" : ""}">
<svg aria-hidden="true"><use xlink:href="#iconSearch"></use></svg>
<input data-type="managementSearch" class="b3-text-field" type="search" value="${escapeAttr(filters.content || "")}"
 aria-label="${escapeAttr(lang.search)}" placeholder="${escapeAttr(lang.search)}"></label>
<div class="card__manage-layout-toggle" role="group" aria-label="${escapeAttr(lang.flashcardManageCards)}">
${(["table", "gallery"] as const).map(layout => `<button data-type="managementLayout" data-layout="${layout}" type="button"
 class="block__icon block__icon--show ariaLabel" aria-label="${escapeAttr(lang[layout])}" aria-pressed="${(owner.layout || "table") === layout}">
<svg aria-hidden="true"><use xlink:href="#icon${layout === "table" ? "Table" : "Gallery"}"></use></svg></button>`).join("")}</div>
<div class="card__manage-sort">
<button data-type="managementSort" data-menu="true" type="button" class="b3-button b3-button--outline" aria-haspopup="menu" aria-label="${escapeAttr(lang.sort)}"${grouped ? " disabled" : ""}>
${escapeHtml(sort ? lang[flashcardManagementSortOptions.find(option => option.key === sort.sortBy).label] :
    orderedCardIDs && !grouped ? lang.flashcardQueueOrder : lang.sort)}
<svg aria-hidden="true"><use xlink:href="#iconDown"></use></svg></button>
</div>
<button data-type="managementAnswers" type="button" class="b3-button${owner.showAnswer ? "" : " b3-button--outline"}" aria-pressed="${owner.showAnswer}"
 title="${escapeAttr(lang.flashcardManagementShowAnswerTip)}">${escapeHtml(lang.flashcardManagementShowAnswer)}</button>
<button data-type="managementRefresh" type="button" class="block__icon block__icon--show ariaLabel" aria-label="${escapeAttr(lang.refresh)}">
<svg aria-hidden="true"><use xlink:href="#iconRefresh"></use></svg></button>
</div>
</div>
${filterCount ? `<div class="card__manage-filter-summary">
<span class="ft__on-surface">${escapeHtml(lang.filter)} (${filterCount})</span>
${filterChips.map(([key, label]) => `<button type="button" data-type="managementRemoveFilter" data-filter-key="${key}" class="b3-button b3-button--outline">
${escapeHtml(String(label))}<svg aria-label="${escapeAttr(lang.remove)}"><use xlink:href="#iconClose"></use></svg></button>`).join("")}
<button data-type="managementClearFilters" type="button" class="b3-button b3-button--text">${escapeHtml(lang.removeFilters)}</button>
</div>` : ""}
${filters.buried === "true" ? `<div class="b3-label__text">${window.siyuan.languages.flashcardBuriedCardsTip}</div>` : ""}
<div class="card__manage-workspace">
<aside class="card__manage-sidebar">
${groupsHeader}
<div class="card__manage-sections" id="${sidebarID}">
${section("decks", lang.flashcardReviewSet, `<div class="card__manage-decks" data-management-decks role="group" aria-label="${escapeAttr(lang.flashcardReviewSet)}"></div>`, {type: "deckSettings", label: lang.flashcardManageDecks}, lang.flashcardSearchDecks)}
${section("status", lang.cardStatus, `<div class="card__manage-statuses">${managementStateShortcuts(filters)}</div>`)}
${section("flags", lang.flashcardFlag, `<div class="card__manage-flags">${Array.from({length: 8}, (_, flag) => {
        const label = flashcardV2FlagLabel(flag, flagDefinitions);
        return `<button data-type="managementFlagFilter" data-flag="${flag}" type="button" class="b3-button b3-button--text" aria-pressed="${filters.flag === String(flag)}" aria-label="${escapeAttr(label)}" title="${escapeAttr(label)}"><svg aria-hidden="true"${flashcardFlagStyle(flag)}><use xlink:href="#${flashcardV2FlagIcon(flag)}"></use></svg><span>${escapeHtml(label)}</span><small data-sidebar-count="flag:${flag}"></small></button>`;
    }).join("")}</div>`, {type: "flagDefinitions", label: lang.flashcardFlagSettings})}
${section("tags", lang.flashcardTag, managementOptions.tags.length ? renderFlashcardManagementTagTree(managementOptions.tags, selection, owner.expandedTags, lang.flashcardTag) : `<span class="ft__on-surface">${escapeHtml(lang.emptyContent)}</span>`, {type: "tagDefinitions", label: lang.flashcardManageTags}, managementOptions.tags.length ? lang.flashcardSearchTags : undefined)}
</div>
<label class="card__v2-checkbox"><input data-type="group" type="checkbox"${grouped ? " checked" : ""}><span>${escapeHtml(lang.flashcardGroupBySource)}</span></label>
</aside>
<div class="card__v2-management-content">
<div class="card__manage-results">
<ul class="b3-list b3-list--background fn__flex-1 card__v2-management-list${cards.length ? " b3-list--with-header" : ""}" tabindex="-1">
${cards.length ? `<li class="card__manage-select-compact"><label class="card__v2-checkbox"><input data-type="selectPage" type="checkbox"><span>${escapeHtml(lang.selectAll)}</span></label></li>` : ""}${cards.length === 0 ? referenceRows || `<li class="b3-list-item card__empty">${filters.editLater === "true" ? window.siyuan.languages.flashcardEditLaterEmpty : window.siyuan.languages.emptyContent}${filterCount ? `<button type="button" data-type="managementClearFilters" class="b3-button b3-button--text">${escapeHtml(lang.removeFilters)}</button>` : ""}</li>` : managedCardHeader(grouped, sort, columns) + renderManagedCards(cards, grouped, reviewSetID, selectedCardIDs, flagDefinitions, tagNames, openPendingSource)}
<li class="card__manage-page-end"${nextOffset === undefined ? " hidden" : ""}><button type="button" data-type="managementLoadMore" class="b3-button b3-button--text">
${escapeHtml(lang.more)}</button></li></ul>
<span class="ft__on-surface card__manage-count" data-management-count>${escapeHtml(shown())}</span></div>
<aside data-card-source-preview class="card__v2-management-source-preview fn__none" aria-label="${escapeAttr(window.siyuan.languages.flashcardSourcePreview)}">
<div class="card__manage-drawer-header"><span>${window.siyuan.languages.flashcardSourcePreview}</span>
<button type="button" data-type="closeSourcePreview" class="block__icon block__icon--show ariaLabel" aria-label="${escapeAttr(window.siyuan.languages.close)}"><svg aria-hidden="true"><use xlink:href="#iconClose"></use></svg></button></div>
<div class="card__manage-drawer-scroll">
<div data-card-source-preview-details class="card__manage-drawer-details"></div>
<div data-card-source-preview-body class="protyle-wysiwyg" data-readonly="true" contenteditable="false"></div></div>
<div class="card__manage-drawer-actions">
<button type="button" data-type="drawerOriginal" class="b3-button b3-button--outline">${escapeHtml(lang.openBy)}</button>
<button type="button" data-type="drawerSuspend" class="b3-button b3-button--outline"></button>
<button type="button" data-type="drawerDue" class="b3-button b3-button--outline">${escapeHtml(lang.setDueTime)}</button>
<button type="button" data-type="drawerMore" class="b3-button b3-button--outline ariaLabel" aria-label="${escapeAttr(lang.more)}" aria-haspopup="menu"><svg aria-hidden="true"><use xlink:href="#iconMore"></use></svg></button>
</div></aside></div></div></div>`;
            const titleIcon = reviewSetID ? "iconDeck" : "iconRiffCard";
            const title = flashcardManagementTitle(name, reviewSetID && !owner.pendingEdits ? "deck" : policyScope?.type, lang);
            if (owner.dialog) {
                owner.dialog.element.querySelector(".card__v2-management").outerHTML = content;
            } else if (owner.mount) {
                owner.mount.element.innerHTML = content;
                owner.dialog = {element: owner.mount.element, destroy: owner.mount.close};
            } else {
                owner.dialog = new AdaptiveDialog({titleIcon, title: escapeHtml(title), width: "min(1320px, 96vw)", height: "min(960px, 94vh)",
                    containerClassName: "card__dashboard-dialog", mobileSheet: {initiallyExpanded: true},
                    content, beforeClose: () => { owner.view.close(); return true; },
                    destroyCallback: () => owner.view.close()});
                if ((owner.filterKey || owner.pendingEdits) && !isMobile()) {
                    const header = owner.dialog.element.querySelector(".b3-dialog__header");
                    header.classList.add("card__manage-dialog-title");
                    header.insertAdjacentHTML("afterend", `<button type="button" data-type="managementTab" class="block__icon block__icon--show ariaLabel card__manage-open-tab" aria-label="${escapeAttr(lang.openInNewTab)}">
<svg aria-hidden="true"><use xlink:href="#iconOpen"></use></svg></button>`);
                }
            }
            const dialog = owner.dialog;
            if (owner.mount) {
                owner.mount.setTitle?.(title);
            } else {
                dialog.element.querySelector(".b3-dialog__header").innerHTML = renderDialogTitle(escapeHtml(title), titleIcon);
            }
            const listenerOptions = owner.view.bind();
            const list = dialog.element.querySelector<HTMLElement>(".card__v2-management-list");
            let openingPendingSource = false;
            const capturePendingEdits = (cardID?: string): IFlashcardPendingEditsState => ({
                filters, grouped, sort, loadedPages: owner.loadedPages, scroll: captureFlashcardManagementScroll(list, cardID),
            });
            const openPendingSourceInEditor = async (card: IFlashcardSearchResult | undefined) => {
                if (!owner.pendingEdits || !card?.card.editLater || !card.sourceBlockID ||
                    openingPendingSource || !isCurrent()) { return; }
                openingPendingSource = true;
                const resume = owner.mount ? undefined : capturePendingEdits(card.card.id);
                if (owner.mount) {
                    owner.pendingSourceScroll = captureFlashcardManagementScroll(list);
                }
                const app = window.siyuan.ws.app;
                const action: TProtyleAction[] = [Constants.CB_GET_FOCUS, Constants.CB_GET_CONTEXT];
                try {
                    let opened: boolean;
                    /// #if MOBILE
                    const {openMobileFileById} = await import("../mobile/editor");
                    opened = await openMobileFileById(app, card.sourceBlockID, action);
                    /// #else
                    const {openFileById} = await import("../editor/util");
                    opened = Boolean(await openFileById({app, id: card.sourceBlockID, action,
                        removeCurrentTab: false, forceCurrentWindow: true}));
                    /// #endif
                    if (!isCurrent() || dialog.element.dataset.dialogClosing === "true") { return; }
                    if (!opened) {
                        owner.pendingSourceScroll = undefined;
                        showMessage(lang.flashcardLoadFailed);
                    } else if (!owner.mount) {
                        pendingEditsReturn = {reviewSetID, ...resume};
                        owner.view.close();
                        dialog.destroy();
                    }
                } catch (error) {
                    owner.pendingSourceScroll = undefined;
                    console.error("Opening the flashcard source failed", error);
                    if (isCurrent()) { showMessage(lang.flashcardLoadFailed); }
                } finally {
                    openingPendingSource = false;
                }
            };
            const management = dialog.element.querySelector<HTMLElement>(".card__v2-management");
            const sidebarCounts = new Map<string, number>();
            const leechThresholds = new Map(managementOptions.presets.map(preset => [preset.id, preset.leechThreshold]));
            const countElements = management.querySelectorAll<HTMLElement>("[data-sidebar-count]");
            const updateSidebarCounts = (added: IFlashcardSearchResult[]) => {
                countFlashcardManagementPage(sidebarCounts, added, now, leechThresholds);
                countElements.forEach(element => {
                    const count = (sidebarCounts.get(element.dataset.sidebarCount) ?? 0).toLocaleString();
                    const label = nextOffset === undefined ? count : "≥" + count;
                    element.textContent = label;
                    element.title = lang.flashcardCardsShown.replace("${count}", label);
                    if (element.parentElement.dataset.type === "managementFlagFilter") {
                        element.parentElement.setAttribute("aria-description", element.title);
                    }
                });
            };
            updateSidebarCounts(cards);
            const sidebar = management.querySelector<HTMLElement>(".card__manage-sidebar");
            const groupsToggle = sidebar.querySelector<HTMLButtonElement>("[data-groups-toggle]");
            const groups = sidebar.querySelector<HTMLElement>(".card__manage-sections");
            const sectionButtons = groups.querySelectorAll<HTMLButtonElement>("[data-section-toggle]");
            const compactSidebar = () => getComputedStyle(sidebar).getPropertyValue("--card-compact-sidebar").trim() === "1";
            const toggleAll = sidebar.querySelector<HTMLButtonElement>("[data-section-toggle-all]");
            let allExpanded = false;
            const updateSections = () => {
                const compact = compactSidebar();
                const collapsed = compact ? owner.compactCollapsedSections : owner.collapsedSections;
                groups.hidden = !!owner.groupsCollapsed;
                groupsToggle.setAttribute("aria-expanded", String(!groups.hidden));
                groups.toggleAttribute("data-stack-sections", compact && !!collapsed);
                allExpanded = !groups.hidden;
                sectionButtons.forEach(button => {
                    const key = button.dataset.sectionToggle;
                    const expanded = collapsed ? !collapsed.has(key) : owner.compactSection === key;
                    allExpanded &&= expanded;
                    button.setAttribute("aria-expanded", String(expanded));
                    (button.parentElement.nextElementSibling as HTMLElement).hidden = !expanded;
                });
                toggleAll.setAttribute("aria-label", allExpanded ? lang.foldAll : lang.expandAll);
                toggleAll.querySelector("use").setAttribute("href", allExpanded ? "#iconContract" : "#iconExpand");
            };
            groupsToggle.addEventListener("click", () => {
                owner.groupsCollapsed = !owner.groupsCollapsed;
                updateSections();
            }, listenerOptions);
            toggleAll.addEventListener("click", () => {
                owner.groupsCollapsed = false;
                if (compactSidebar()) {
                    // 窄屏默认一次打开一组，全部展开后改为纵向排列，全部折叠时恢复原布局。
                    owner.compactSection = "";
                    owner.compactCollapsedSections = allExpanded ? undefined : new Set();
                } else {
                    owner.collapsedSections.clear();
                    if (allExpanded) { sectionButtons.forEach(button => owner.collapsedSections.add(button.dataset.sectionToggle)); }
                }
                updateSections();
            }, listenerOptions);
            sectionButtons.forEach(button => button.addEventListener("click", () => {
                const key = button.dataset.sectionToggle;
                const collapsed = compactSidebar() ? owner.compactCollapsedSections : owner.collapsedSections;
                if (!collapsed) { owner.compactSection = owner.compactSection === key ? "" : key; }
                else if (!collapsed.delete(key)) { collapsed.add(key); }
                updateSections();
            }, listenerOptions));
            let listWasHidden = !list.clientHeight;
            const sidebarObserver = new ResizeObserver(() => {
                updateSections();
                const hidden = !list.clientHeight;
                if (listWasHidden && !hidden && owner.pendingSourceScroll) {
                    owner.view.restoreScroll(list, owner.pendingSourceScroll);
                    owner.pendingSourceScroll = undefined;
                }
                listWasHidden = hidden;
            });
            sidebarObserver.observe(management);
            updateSections();
            listenerOptions.signal.addEventListener("abort", () => sidebarObserver.disconnect(), {once: true});
            const search = management.querySelector<HTMLInputElement>("[data-type=managementSearch]");
            const deck = management.querySelector<HTMLElement>("[data-management-decks]");
            const saveLayout = (settings: Record<string, unknown>) => {
                const layout = {...window.siyuan.storage[Constants.LOCAL_FLASHCARD], ...settings};
                window.siyuan.storage[Constants.LOCAL_FLASHCARD] = layout;
                void setStorageVal(Constants.LOCAL_FLASHCARD, layout);
            };
            const changeSort = (nextSort?: IFlashcardManagementSort) => {
                owner.sort = nextSort;
                if (!owner.reviewContext) { saveLayout({managementSort: nextSort}); }
                openFlashcardV2ReviewSetCards(reviewSetID, name, 0, filters, managementOptions, grouped, owner, false);
            };
            bindFlashcardManagementColumns(list, columns,
                () => saveLayout({managementColumns: columns.map(column => ({...column}))}), listenerOptions.signal);
            const refreshDeckSearch = bindFlashcardSidebarSearch(groups, owner.expandedTags, lang.close, listenerOptions.signal);

            const visibleCards = new Map(cards.map(card => [card.card.id, card]));
            const deckNames = new Map<string, string>();
            const fillDeck = (row: HTMLElement) => {
                fillFlashcardDeckCell(row.querySelector('[data-management-cell="deck"]'),
                    visibleCards.get(row.dataset.id)?.reviewSetIDs, deckNames);
            };
            const renderDecks = (decks: {id: string; name: string; count?: number}[]) => {
                const ordered = [{id: "", name: lang.all}, ...decks];
                if (reviewSetID && !decks.some(item => item.id === reviewSetID)) { ordered.push({id: reviewSetID, name}); }
                deck.replaceChildren(...ordered.map(item => {
                    const button = document.createElement("button");
                    button.type = "button";
                    button.className = "b3-button b3-button--text";
                    button.dataset.type = "managementDeck";
                    button.dataset.deckId = item.id;
                    button.setAttribute("aria-pressed", String(filters.deckIDs?.length ? filters.deckIDs.includes(item.id) : item.id === reviewSetID));
                    button.innerHTML = `<svg aria-hidden="true"><use xlink:href="#${item.id ? "iconDeck" : "iconRiffCard"}"></use></svg><span>${escapeHtml(item.name)}</span>`;
                    if (item.count !== undefined) {
                        const count = document.createElement("small");
                        count.textContent = item.count.toLocaleString();
                        button.appendChild(count);
                    }
                    button.title = item.name;
                    return button;
                }));
            };
            renderDecks([]);
            void owner.decks.then(decks => {
                if (!listenerOptions.signal.aborted && deck.isConnected) {
                    renderDecks(decks);
                    refreshDeckSearch();
                    decks.forEach(item => deckNames.set(item.id, item.name));
                    list.querySelectorAll<HTMLElement>(".card__v2-managed-card").forEach(fillDeck);
                }
            });
            const changeFilters = (next: IFlashcardManagementFilters, deckID = reviewSetID, title = name) => {
                const scoped = {...next, ...owner.scope};
                saveFlashcardManagementFilters(owner, scoped);
                openFlashcardV2ReviewSetCards(deckID, title, 0, scoped, managementOptions, grouped, owner, false);
            };
            let searchTimer: ReturnType<typeof setTimeout>;
            let deckSettingsPending = false;
            const stopSearchTimer = () => clearTimeout(searchTimer);
            const searchCards = () => {
                stopSearchTimer();
                const value = search.value.trim();
                if (value !== (filters.content || "") && !listenerOptions.signal.aborted) {
                    changeFilters({...filters, content: value || undefined});
                }
            };
            search.addEventListener("input", (event: InputEvent) => {
                if (event.isComposing) { return; }
                stopSearchTimer();
                searchTimer = setTimeout(searchCards, 140);
            }, listenerOptions);
            search.addEventListener("compositionend", () => {
                stopSearchTimer();
                searchTimer = setTimeout(searchCards, 140);
            }, listenerOptions);
            listenerOptions.signal.addEventListener("abort", stopSearchTimer, {once: true});
            const updatePreviewLabel = (button: HTMLElement) => {
                const lang = window.siyuan.languages;
                const label = button.hasAttribute("data-can-preview-source") ?
                    lang.flashcardSourcePreview : lang.flashcardPreview;
                button.setAttribute("aria-label", label + " - " + button.textContent);
            };
            list.querySelectorAll<HTMLElement>("[data-card-front]").forEach(updatePreviewLabel);
            const currentID = owner.reviewContext?.cardID;
            const current = currentID ? list.querySelector<HTMLElement>(`.card__v2-managed-card[data-id="${CSS.escape(currentID)}"]`) : undefined;
            current?.setAttribute("data-review-current", "");
            current?.setAttribute("aria-current", "true");
            const observer = new IntersectionObserver(entries => {
                const visible = entries.flatMap(entry => {
                    if (!entry.isIntersecting) { return []; }
                    observer.unobserve(entry.target);
                    const card = visibleCards.get((entry.target as HTMLElement).dataset.id);
                    return card ? [card] : [];
                });
                void loadFlashcardManagementText(visible, listenerOptions.signal, (id, text) => {
                    const row = list.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`);
                    if (!row) { return; }
                    const front = row.querySelector<HTMLButtonElement>("[data-card-front]");
                    if (text.front) {
                        front.textContent = text.front;
                        front.title = text.front;
                        updatePreviewLabel(front);
                    }
                    if (text.thumbnail) {
                        const image = document.createElement("img");
                        image.className = "card__manage-thumbnail";
                        image.alt = "";
                        image.loading = "lazy";
                        image.addEventListener("error", () => image.remove(), {once: true});
                        image.src = text.thumbnail;
                        front.prepend(image);
                    }
                    const back = row.querySelector<HTMLElement>("[data-card-back]");
                    back.textContent = text.back || "";
                    back.title = back.textContent;
                });
            }, {root: list, rootMargin: "80px"});
            list.querySelectorAll(".card__v2-managed-card").forEach(row => observer.observe(row));
            listenerOptions.signal.addEventListener("abort", () => observer.disconnect(), {once: true});
            const sourcePreview = dialog.element.querySelector<HTMLElement>("[data-card-source-preview]");
            const sourcePreviewBody = sourcePreview.querySelector<HTMLElement>("[data-card-source-preview-body]");
            const sourceDetails = sourcePreview.querySelector<HTMLElement>("[data-card-source-preview-details]");
            let sourcePreviewRequest = 0;
            let drawerCard: IFlashcardSearchResult;
            const hideSourcePreview = () => {
                sourcePreviewRequest++;
                drawerCard = undefined;
                sourcePreviewBody.replaceChildren();
                sourceDetails.replaceChildren();
                sourcePreview.classList.add("fn__none");
                delete management.dataset.details;
            };
            const showSourcePreview = (card: IFlashcardSearchResult) => {
                const request = ++sourcePreviewRequest;
                drawerCard = card;
                sourcePreview.classList.remove("fn__none");
                management.dataset.details = "true";
                sourcePreviewBody.textContent = owner.showAnswer ? lang.loading : "";
                const state = card.reviewState;
                const suspend = sourcePreview.querySelector<HTMLButtonElement>("[data-type=drawerSuspend]");
                suspend.textContent = state.suspended ? lang.flashcardResumeReview : lang.flashcardReviewSuspend;
                suspend.title = state.suspended ? "" : lang.flashcardReviewSuspendTip;
                const presetName = managementOptions.presets.find(preset => preset.id === card.effectivePresetID)?.name || lang.default;
                const preset = card.card.presetOverrideID ? lang.flashcardCardPresetOverride.replace("${name}", presetName) :
                    lang.flashcardInheritedPreset.replace("${name}", presetName);
                const sourceTags = (card.sourceTagIDs || []).map(id => tagNames.get(id) || id).join(" · ");
                const directTags = (card.cardTagIDs || []).map(id => tagNames.get(id) || id).join(" · ");
                sourceDetails.innerHTML = `<div class="card__manage-drawer-face"><strong>${escapeHtml(lang.flashcardManagementPrompt)}</strong>
<p data-drawer-front>${escapeHtml(card.sourceTitle || "")}</p>${owner.showAnswer ? `<strong>${escapeHtml(lang.flashcardManagementAnswer)}</strong>
<p data-drawer-back>—</p><strong>${escapeHtml(lang.flashcardManagementParentBlock)}</strong><p data-drawer-parent>—</p>` : ""}</div>
<dl class="card__manage-drawer-metrics">${([
                    [lang.cardStatus, reviewStateLabel(state.state)],
                    [lang.flashcardDueCard, state.due > 0 ? new Date(state.due).toLocaleString() : "—"],
                    [lang.flashcardInterval, state.scheduledDays], [lang.flashcardReviews, state.reps],
                    [lang.flashcardDifficulty, state.difficulty], [lang.flashcardStability, state.stability],
                    [lang.flashcardLapses, state.lapses],
                    [lang.flashcardPreset, preset],
                    [lang.flashcardCurrentCardTags, directTags || "—"],
                    [lang.flashcardInheritedTags, sourceTags || "—"],
                    [lang.flashcardReviewSet, [...deck.querySelectorAll<HTMLButtonElement>('[aria-pressed="true"]')].map(button => button.title).join(" · ") || lang.all],
                ] as [string, string | number][]).map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(
                    typeof value === "number" ? value.toLocaleString(undefined, {maximumFractionDigits: 2}) : value)}</dd></div>`).join("")}</dl>
${card.card.editLater?.note ? `<p class="card__v2-edit-later-note">${escapeHtml(card.card.editLater.note)}</p>` : ""}
<div data-drawer-history></div>`;
                void loadFlashcardManagementText([card], listenerOptions.signal, (_, result) => {
                    if (request !== sourcePreviewRequest || listenerOptions.signal.aborted) { return; }
                    if (owner.showAnswer && result.parent) { sourceDetails.querySelector("[data-drawer-parent]").textContent = result.parent; }
                    if (result.front) { sourceDetails.querySelector("[data-drawer-front]").textContent = result.front; }
                    if (owner.showAnswer && result.back) { sourceDetails.querySelector("[data-drawer-back]").textContent = result.back; }
                }, true);
                void fetchPost("/api/flashcard/getCardHistory", {cardID: card.card.id, limit: 6, offset: 0}, response => {
                    if (request !== sourcePreviewRequest || listenerOptions.signal.aborted) { return; }
                    const events = (response.data.events ?? []).filter(event => isFlashcardV2Object(event.payload) &&
                        typeof event.payload.rating === "string" && event.payload.rating !== "");
                    if (!events.length) { return; }
                    sourceDetails.querySelector("[data-drawer-history]").innerHTML = `<strong>${escapeHtml(lang.flashcardReviewHistory)}</strong>
<ul class="card__manage-history">${events.map(event => {
                        const payload = isFlashcardV2Object(event.payload) ? event.payload : {};
                        const rating = String(payload.rating);
                        const label = lang["cardRating" + rating[0].toUpperCase() + rating.slice(1)] || rating;
                        return `<li><span>${escapeHtml(label)}</span><time>${escapeHtml(new Date(event.occurredAt).toLocaleString())}</time></li>`;
                    }).join("")}</ul>`;
                }, undefined, undefined, listenerOptions.signal);
                if (!owner.showAnswer) { return; }
                void fetchPost("/api/block/getBlockDOM", {id: card.sourceBlockID}, (response) => {
                    if (request !== sourcePreviewRequest || listenerOptions.signal.aborted) { return; }
                    sourcePreviewBody.innerHTML = window.DOMPurify.sanitize(response.data.dom || "", {
                        FORBID_TAGS: ["script", "style", "iframe", "frame", "frameset", "object", "embed"],
                    });
                    if (!sourcePreviewBody.childElementCount) {
                        sourcePreviewBody.textContent = window.siyuan.languages.emptyContent;
                    }
                }).catch(error => console.error("Flashcard source preview failed", error)).finally(() => {
                    if (request === sourcePreviewRequest && !listenerOptions.signal.aborted &&
                        sourcePreviewBody.textContent === window.siyuan.languages.loading && !sourcePreviewBody.childElementCount) {
                        sourcePreviewBody.textContent = window.siyuan.languages.emptyContent;
                    }
                });
            };
            const loadGroupNumbers = (batch: IFlashcardSearchResult[], rows: Iterable<HTMLElement>) => {
                if (!grouped) { return; }
                void loadFlashcardV2GroupNumbers(batch, async sourceID => {
                    const response = await withFetchTimeout(signal => fetchSyncPost(
                        "/api/flashcard/getEntity", {entityType: "cardSource", entityID: sourceID},
                        undefined, false, signal), listenerOptions.signal, 30000);
                    const payload = response.code === 0 && response.data?.found ?
                        response.data.revision?.payload : undefined;
                    return isFlashcardV2Object(payload) ? payload.generationConfig : undefined;
                }).then(numbers => {
                    if (!isCurrent() || listenerOptions.signal.aborted) { return; }
                    const typeLabels = flashcardV2SourceTypeLabels();
                    for (const item of rows) {
                        const card = visibleCards.get(item.dataset.id);
                        const number = numbers.get(item.dataset.id);
                        if (!card || number === undefined) { continue; }
                        const kind = `${typeLabels[card.sourceType] || card.sourceType} ${number}`;
                        item.querySelector("[data-card-kind]").textContent = kind;
                        item.querySelector('[data-type="selectCard"]').setAttribute("aria-label", kind);
                    }
                });
            };
            loadGroupNumbers(cards, list.querySelectorAll<HTMLElement>(".card__v2-managed-card"));
            owner.view.setRefresh(() =>
                openFlashcardV2ReviewSetCards(reviewSetID, name, offset, filters, undefined, grouped, owner));
            const isBatchPending = () => Boolean(owner.batchPending || owner.membershipSubmission?.pending);
            const refreshSelection = () => {
                const pageSelection = management.querySelectorAll<HTMLInputElement>('[data-type="selectPage"]');
                const batchMenu = dialog.element.querySelector('[data-type="batchMenu"]') as HTMLButtonElement;
                const selectedOnPage = cards.filter(card => selectedCardIDs.has(card.card.id)).length;
                const batchCount = selectedCardIDs.size;
                const pending = isBatchPending();
                const selectMatching = management.querySelector<HTMLButtonElement>('[data-type="selectMatching"]');
                selectMatching.classList.toggle("fn__none", !owner.crossPageCards &&
                    (nextOffset === undefined || selectedOnPage === 0 || selectedOnPage !== cards.length));
                selectMatching.disabled = pending;
                selectMatching.textContent = owner.crossPageCards ? lang.clear : lang.flashcardSelectMatching;
                pageSelection.forEach(checkbox => {
                    checkbox.checked = cards.length > 0 && selectedOnPage === cards.length;
                    checkbox.indeterminate = selectedOnPage > 0 && selectedOnPage < cards.length;
                });
                list.querySelectorAll<HTMLElement>(".card__v2-managed-card").forEach(row => {
                    const selected = selectedCardIDs.has(row.dataset.id);
                    row.toggleAttribute("data-selected", selected);
                    row.querySelector<HTMLInputElement>('[data-type="selectCard"]').checked = selected;
                });
                batchMenu.textContent = owner.batchProgress || `${lang.manage} (${batchCount})`;
                batchMenu.classList.toggle("fn__none", batchCount === 0 && !pending);
                batchMenu.disabled = pending || batchCount === 0;
                batchMenu.setAttribute("aria-busy", String(pending));
            };
            owner.refreshBatch = () => {
                if (!listenerOptions.signal.aborted && dialog.element.isConnected &&
                    dialog.element.dataset.dialogClosing !== "true") {
                    refreshSelection();
                }
            };
            const reloadPage = () => {
                if (owner.reviewContext) {
                    notifyFlashcardReviewManagementChange(owner.reviewContext.sessionID);
                }
                if (!dialog.element.isConnected) {
                    return;
                }
                owner.view.refresh();
            };
            const selectMatching = async () => {
                if (isBatchPending()) { return; }
                if (owner.crossPageCards) {
                    owner.crossPageCards = undefined;
                    selectedCardIDs.clear();
                    refreshSelection();
                    return;
                }
                const token = Symbol();
                owner.batchPending = token;
                refreshSelection();
                const matching = new Map<string, IFlashcardSearchResult>();
                let expected: number;
                try {
                    for (let offset = 0; offset !== undefined;) {
                        const page = await queryPage(offset, listenerOptions.signal, true);
                        if (listenerOptions.signal.aborted || !isCurrent()) { return; }
                        if (!page) { throw new Error(lang.flashcardLoadFailed); }
                        expected ??= page.total;
                        page.cards.forEach(card => matching.set(card.card.id, card));
                        offset = page.nextOffset;
                    }
                    if (expected !== undefined && matching.size !== expected) {
                        throw new Error(lang.flashcardLoadFailed);
                    }
                    owner.crossPageCards = matching;
                    selectedCardIDs.clear();
                    matching.forEach((card, id) => selectedCardIDs.add(id));
                } catch (error) {
                    if (!listenerOptions.signal.aborted) {
                        console.error(error);
                        showMessage(lang.flashcardLoadFailed);
                    }
                } finally {
                    if (owner.batchPending === token) { owner.batchPending = undefined; }
                    owner.refreshBatch?.();
                }
            };
            const selectedManagementCards = () => [...selectedCardIDs].flatMap(id => {
                const card = visibleCards.get(id) || owner.crossPageCards?.get(id);
                return card ? [card] : [];
            });
            const flashcardSourceSelection = (cards: IFlashcardSearchResult[]) => {
                const actions = new Map<string, "delete" | "purge" | "skip">();
                for (const {card, sourceStatus, hasUnresolvedConflict} of cards) {
                    const action = sourceStatus === "deleted" ? "purge" : "delete";
                    const previous = actions.get(card.sourceID);
                    actions.set(card.sourceID, hasUnresolvedConflict || (previous && previous !== action) ? "skip" : action);
                }
                const selection = {total: actions.size, delete: new Array<string>(), purge: new Array<string>()};
                actions.forEach((action, id) => {
                    if (action !== "skip") { selection[action].push(id); }
                });
                return selection;
            };
            const applyBatchAction = (batchAction: string, target: HTMLElement, singleCard?: IFlashcardSearchResult) => {
                if (isBatchPending() || listenerOptions.signal.aborted ||
                    !dialog.element.isConnected || dialog.element.dataset.dialogClosing === "true") { return; }
                const [action, value] = batchAction.split(":");
                if (action === "remove" && window.siyuan.config.readonly) { return; }
                const targets = singleCard ? [singleCard] : selectedManagementCards();
                // 移除闪卡只让卡片退出复习，批量操作卡源走独立的预览和确认流程。
                const matching = action === "remove" ? targets.filter(card => card.card.generationStatus !== "deleted") : targets;
                const selectedCards = matching.filter(card => !card.hasUnresolvedConflict);
                const selected = selectedCards.map((card) => card.card.id);
                if (matching.length > selected.length) {
                    showMessage(`${lang.selected} ${selected.length} · ${lang.flashcardSessionSkipped} ${matching.length - selected.length}
                        <br>${escapeHtml(lang.flashcardConflictTip)}`);
                }
                if (selected.length === 0) {
                    return;
                }
                if ((action === "reset" || action === "remove") && selected.length > 1000) {
                    showMessage(`${lang.selected} ${selected.length.toLocaleString()} · ${lang.max} ${(1000).toLocaleString()}`);
                    return;
                }
                if (action === "tags") {
                    const assignments = Object.fromEntries(selectedCards.map((card) =>
                        [card.card.id, card.cardTagIDs || []]));
                    const selection = getFlashcardV2TagSelection(selected, assignments);
                    openFlashcardV2Tags("card", selected, selection.selected, reloadPage, assignments);
                    return;
                }
                if (action === "setDue") {
                    openFlashcardV2Due(selected, Date.now(), reloadPage, flashcardV2ManagementBatchSize);
                    return;
                }
                if (action === "membership") {
                    if (reviewSetID) {
                        void removeMembership(selected, target);
                    } else {
                        openFlashcardV2Membership(selected, reloadPage);
                    }
                    return;
                }
                const request: Record<string, unknown> = {};
                if (action === "bury") {
                    const tomorrow = new Date();
                    tomorrow.setHours(24, 0, 0, 0);
                    request.buriedUntil = tomorrow.getTime();
                    request.reason = "user";
                } else if (action === "setFlag") {
                    request.flag = Number(value);
                } else if (action === "setPreset") {
                    request.presetID = value;
                } else if (action === "setPriority") {
                    request.priority = value;
                }
                const token = Symbol();
                owner.batchPending = token;
                owner.refreshBatch?.();
                let started = false;
                const release = () => {
                    if (owner.batchPending !== token) { return; }
                    owner.batchPending = undefined;
                    owner.batchProgress = undefined;
                    owner.refreshBatch?.();
                };
                const execute = async () => {
                    if (started || owner.batchPending !== token) { return; }
                    started = true;
                    if (listenerOptions.signal.aborted || !dialog.element.isConnected ||
                        dialog.element.dataset.dialogClosing === "true" || (action === "remove" && window.siyuan.config.readonly)) {
                        release();
                        return;
                    }
                    let saved = false;
                    let completed = 0;
                    let failureMessage = window.siyuan.languages.flashcardSaveFailed;
                    try {
                        for (let start = 0; start < selected.length; start += flashcardV2ManagementBatchSize) {
                            if (action === "remove") {
                                owner.batchProgress = `${lang.loading} ${completed}/${selected.length}`;
                                owner.refreshBatch?.();
                            }
                            const cardIDs = selected.slice(start, start + flashcardV2ManagementBatchSize);
                            const payload = {cardIDs, action, ...request};
                            owner.batchOperation ||= createFlashcardV2Operation();
                            const operation = owner.batchOperation(payload);
                            const response = await withFetchTimeout(signal => fetchSyncPost(
                                "/api/flashcard/manageCards", {...payload, ...operation}, undefined, false, signal),
                            undefined, 30000);
                            if (response.code !== 0) {
                                failureMessage = response.msg || failureMessage;
                                break;
                            }
                            completed += cardIDs.length;
                            owner.batchOperation = undefined;
                        }
                        saved = completed === selected.length;
                    } catch (error) {
                        console.error(error);
                    } finally {
                        if (completed && (!saved || owner.crossPageCards)) {
                            selected.slice(0, completed).forEach(id => selectedCardIDs.delete(id));
                        }
                        if (completed && dialog.element.isConnected && dialog.element.dataset.dialogClosing !== "true") {
                            reloadPage();
                        }
                        release();
                        if (!saved && dialog.element.isConnected &&
                            dialog.element.dataset.dialogClosing !== "true") {
                            if (completed) { failureMessage = `${completed}/${selected.length} · ${failureMessage}`; }
                            showMessage(escapeHtml(failureMessage), 6000, "error");
                        }
                    }
                };
                if (action === "reset") {
                    confirmDialog({
                        titleIcon: "iconRestore",
                        title: window.siyuan.languages.reset,
                        text: window.siyuan.languages.resetCardTip.replace("${x}", selected.length.toString()),
                        confirm: () => { void execute(); },
                        cancel: release,
                    });
                } else if (action === "remove") {
                    const label = singleCard ? lang.flashcardReviewRemoveCard : lang.removeCard;
                    const skipped = targets.length - matching.length;
                    const tip = escapeHtml(lang.flashcardReviewRemoveTip);
                    confirmDialog({
                        title: label,
                        text: singleCard ? tip : `${flashcardRemovalText(selected.length)}<br>${tip}` +
                            (skipped ? `<br>${escapeHtml(lang.flashcardDeletedCards)} · ${escapeHtml(lang.flashcardSessionSkipped)} ${skipped}` : ""),
                        confirmLabel: label,
                        isDelete: true,
                        confirm: () => { void execute(); },
                        cancel: release,
                    });
                } else {
                    void execute();
                }
            };
            const applySourceBatch = async (action: "delete" | "purge", label: string) => {
                const alive = () => !listenerOptions.signal.aborted && dialog.element.isConnected &&
                    dialog.element.dataset.dialogClosing !== "true";
                if (!alive() || isBatchPending() || window.siyuan.config.readonly) { return; }
                const selection = flashcardSourceSelection(selectedManagementCards());
                const ids = selection[action];
                if (!ids.length) { return; }
                const token = Symbol();
                owner.batchPending = token;
                let submitted = false;
                let completed = 0;
                const current = () => alive() && owner.batchPending === token && !window.siyuan.config.readonly;
                const progress = (count: number) => {
                    owner.batchProgress = `${lang.loading} ${count}/${ids.length}`;
                    owner.refreshBatch?.();
                };
                const send = async (request: FlashcardV2SourceBatchRequestInput) => {
                    const response = await withFetchTimeout(signal => fetchSyncPost(
                        "/api/flashcard/manageSources", request, undefined, false, signal), undefined, 30000);
                    if (response.code !== 0 || response.data.sourceCount !== request.sourceIDs.length) {
                        throw new Error(response.msg || lang.flashcardSaveFailed);
                    }
                    return response.data;
                };
                try {
                    // 先预览所有批次，再统一确认。按卡源计数，包含筛选和分页之外的同源卡片。
                    const batches: Array<{sourceIDs: string[], token: string}> = [];
                    let cards = 0;
                    let reviews = 0;
                    const batchSize = 100;
                    for (let start = 0; start < ids.length; start += batchSize) {
                        if (!current()) { return; }
                        progress(start);
                        const sourceIDs = ids.slice(start, start + batchSize);
                        const {preview} = await send({sourceIDs, action: action === "purge" ? "previewPurge" : "previewDelete"});
                        if (!preview?.token) { throw new Error(lang.flashcardSaveFailed); }
                        cards += preview.cardCount;
                        reviews += preview.reviewCount;
                        batches.push({sourceIDs, token: preview.token});
                    }
                    if (!current()) { return; }
                    const latest = flashcardSourceSelection(selectedManagementCards())[action];
                    if (ids.length !== latest.length || ids.some((id, i) => id !== latest[i])) { return; }
                    owner.batchProgress = undefined;
                    owner.refreshBatch?.();
                    const skipped = selection.total - ids.length;
                    const tip = (action === "purge" ? lang.flashcardBatchPurgeSourcesTip : lang.flashcardBatchRemoveSourcesTip)
                        .replace("${sources}", ids.length.toLocaleString()).replace("${cards}", cards.toLocaleString())
                        .replace("${reviews}", reviews.toLocaleString());
                    const confirmed = await new Promise<boolean>(resolve => confirmDialog({
                        title: label, confirmLabel: label, isDelete: true,
                        text: escapeHtml(tip) + (skipped ? `<br>${escapeHtml(lang.flashcardCardSource)} · ${escapeHtml(lang.flashcardSessionSkipped)} ${skipped}` : ""),
                        confirm: () => { resolve(true); },
                        cancel: () => { resolve(false); },
                    }));
                    if (!confirmed) { return; }
                    for (const batch of batches) {
                        if (!current()) { return; }
                        progress(completed);
                        submitted = true;
                        await send({...batch, action, changedAt: Date.now()});
                        completed += batch.sourceIDs.length;
                    }
                } catch (error) {
                    if (alive()) {
                        const message = error instanceof Error && error.message || lang.flashcardSaveFailed;
                        showMessage(escapeHtml((submitted ? `${completed}/${ids.length} · ` : "") + message), 6000, "error");
                    }
                } finally {
                    if (owner.batchPending === token) {
                        owner.batchPending = undefined;
                        owner.batchProgress = undefined;
                        if (submitted) {
                            selectedCardIDs.clear();
                            owner.crossPageCards = undefined;
                            owner.view.resetSelectionAnchor();
                            void refreshFlashcardV2Badges();
                            reloadPage();
                        }
                        owner.refreshBatch?.();
                    }
                }
            };

            const addPendingEditsQueue = (menu: Menu, cards: IFlashcardSearchResult[]) => {
                if (window.siyuan.config.readonly || !cards.length || !cards.every(({card, hasUnresolvedConflict}) =>
                    card.editLater && card.generationStatus !== "deleted" && !hasUnresolvedConflict)) {
                    return;
                }
                menu.addItem({
                    label: lang.flashcardEditInSequence, icon: "iconEdit",
                    click: () => {
                        if (listenerOptions.signal.aborted || isBatchPending() || window.siyuan.config.readonly) { return; }
                        openFlashcardV2Preview(cards.map(({card}) => card.id), 0, {onPendingChange: reloadPage});
                    },
                });
            };
            const openBatchMenu = (target: HTMLButtonElement, position?: {x: number, y: number}) => {
                const lang = window.siyuan.languages;
                const option = (value: string, label: string, icon?: string, description?: string): IMenu => ({
                    label, icon, click: () => applyBatchAction(value, target),
                    bind: description ? (element) => { element.title = description; } : undefined,
                });
                toggleMenu({target, toggle: position ? false : undefined, build: (_menu, session) => {
                    const menu = new Menu();
                    menu.element.classList.add("b3-menu--compact-icons");
                    const cards = selectedManagementCards();
                    if (cards.length === selectedCardIDs.size) {
                        addPendingEditsQueue(menu, cards);
                    }
                    menu.addItem(option("tags", lang.flashcardTag, "iconTag"));
                    menu.addItem(option("editLater", lang.flashcardEditLater, "iconClock"));
                    menu.addItem(option("membership", reviewSetID ? lang.remove : lang.flashcardReviewSet, reviewSetID ? "iconClose" : "iconDeck"));
                    menu.addItem({label: lang.flashcardReviewState, icon: "iconPause", submenu: [
                        option("suspend", lang.flashcardReviewSuspend, "iconPause", lang.flashcardSuspendUntilResumed),
                        option("resume", lang.flashcardResumeReview, "iconPlayOutline"),
                        option("bury", lang.flashcardBury, "iconClock"), option("unbury", lang.flashcardUnbury, "iconClock"),
                    ]});
                    menu.addItem({label: lang.setDueTime, icon: "iconCalendar", submenu: [
                        option("setDue", lang.setDueTime, "iconCalendar"), option("reset", lang.reset, "iconUndo"),
                    ]});
                    menu.addItem({label: lang.flashcardFlag, icon: "iconFlag", submenu:
                        flashcardV2FlagMenuItems(-1, flagDefinitions, flag => applyBatchAction("setFlag:" + flag, target))});
                    menu.addItem({label: lang.flashcardPreset, icon: "iconSettings", submenu: [option("setPreset:", lang.default),
                        ...managementOptions.presets.map(preset => option("setPreset:" + preset.id, preset.name))]});
                    menu.addItem({label: lang.flashcardPriority, icon: "iconUp", submenu: ["", "exam", "learning", "retaining", "paused"]
                        .map(priority => option("setPriority:" + priority, priority ? priorityLabel(priority) : lang.default))});
                    if (!window.siyuan.config.readonly) {
                        if (cards.some(card => card.card.generationStatus !== "deleted")) {
                            menu.addItem(option("remove", lang.removeCard, "iconTrashcan", lang.flashcardReviewRemoveTip));
                        }
                        const sources = flashcardSourceSelection(cards);
                        if (sources.delete.length) {
                            menu.addItem({label: lang.flashcardBatchRemoveSources, icon: "iconTrashcan",
                                click: () => { void applySourceBatch("delete", lang.flashcardBatchRemoveSources); }});
                        }
                        if (sources.purge.length) {
                            menu.addItem({label: lang.flashcardBatchPurgeSources, icon: "iconTrashcan",
                                click: () => { void applySourceBatch("purge", lang.flashcardBatchPurgeSources); }});
                        }
                    }
                    menu.addSeparator();
                    menu.addItem({label: lang.cancel, icon: "iconClose", click: () => {
                        if (listenerOptions.signal.aborted || isBatchPending()) { return; }
                        selectedCardIDs.clear();
                        owner.crossPageCards = undefined;
                        refreshSelection();
                    }});
                    if (isMobile()) {
                        session.show(() => menu.fullscreen());
                    } else {
                        const rect = target.getBoundingClientRect();
                        session.show(() => menu.open(position || {x: rect.left, y: rect.bottom}));
                    }
                }});
            };
            const openCardMenu = (target: HTMLElement, item: HTMLElement, position?: {x: number; y: number}, fromDrawer = false) => {
                const card = visibleCards.get(item.dataset.id);
                if (!card) { return; }
                toggleMenu({
                    target,
                    toggle: position ? false : undefined,
                    build: (_menu, session) => {
                        const menu = new Menu();
                        menu.element.classList.add("b3-menu--compact-icons");
                        addPendingEditsQueue(menu, [card]);
                        const addAction = (id: string, label: string, action: string, icon: string, description?: string) => {
                            menu.addItem({
                                id,
                                label,
                                icon,
                                bind: description ? (element) => {
                                    element.title = description;
                                    element.setAttribute("aria-description", description);
                                } : undefined,
                                click: () => (item.querySelector(`[data-type="${action}"]`) as HTMLElement)?.click(),
                            });
                        };
                        const addElementAction = (id: string, action: string, icon: string) => {
                            const actionElement = item.querySelector(`[data-type="${action}"]`) as HTMLElement;
                            if (actionElement) {
                                addAction(id, actionElement.getAttribute("aria-label") || "", action, icon);
                            }
                        };
                        if (card.sourceBlockID) {
                            if (owner.pendingEdits && card.card.editLater && isMobile()) {
                                menu.addItem({id: "flashcardV2OpenSourceInEditor", icon: "iconOpen",
                                    label: lang.flashcardOpenSourceInEditor, click: () => void openPendingSourceInEditor(card)});
                            }
                            if (!fromDrawer) {
                                menu.addItem({label: lang.flashcardSourcePreview, icon: "iconFile", click: () => showSourcePreview(card)});
                            }
                        }
                        addAction("flashcardV2Preview", lang.flashcardPreview, "previewFull", "iconPreview");
                        const refreshFields = () => {
                            if (dialog.element.isConnected) { reloadPage(); }
                        };
                        menu.addItem({
                            id: "flashcardV2InspectTemplate",
                            label: lang.flashcardInspectTemplate,
                            icon: "iconCode",
                            click: () => openFlashcardV2Template(card.card.id, data => showFlashcardAnkiFields(data, refreshFields)),
                        });
                        if (card.sourceType === "anki" && !window.siyuan.config.readonly) {
                            menu.addItem({
                                id: "flashcardV2AnkiFields",
                                label: lang.flashcardAnkiFields,
                                icon: "iconFilter",
                                click: () => openFlashcardAnkiFields(card.card.id, () => dialog.element.isConnected, refreshFields),
                            });
                        }
                        if (card.sourceType === "ordered") {
                            menu.addItem({
                                id: "flashcardV2ReorderSteps",
                                label: lang.flashcardReorderSteps,
                                icon: "iconSort",
                                click: () => openFlashcardV2Ordered(card.card.sourceID, reloadPage, () => dialog.element.isConnected),
                            });
                        }
                        if (card.sourceBlockID) {
                            menu.addItem({
                                id: "flashcardV2EditCard",
                                icon: "iconEdit",
                                label: window.siyuan.languages.edit,
                                click: () => openFlashcardV2SourceEditor(window.siyuan.ws.app, card.sourceBlockID, reloadPage),
                            });
                        }
                        menu.addItem({
                            id: "flashcardV2EditLater",
                            icon: "iconClock",
                            label: window.siyuan.languages.flashcardEditLater,
                            click: () => {
                                void openFlashcardV2EditLater(card.card.id, reloadPage, () => dialog.element.isConnected);
                            },
                        });
                        menu.addItem({
                            label: window.siyuan.languages.statistics,
                            icon: "iconChartColumnIncreasing",
                            click: () => openFlashcardV2Statistics("", {version: 1, root: {
                                operator: "predicate", field: "cardID", comparator: "equal", value: card.card.id,
                            }}),
                        });
                        menu.addSeparator();
                        addElementAction("flashcardV2Direction", "direction", "iconBoth");
                        addElementAction("flashcardV2Preset", "preset", "iconSettings");
                        addAction("flashcardV2Priority", lang.flashcardPriority, "priority", "iconUp");
                        addElementAction("flashcardV2Tags", "tags", "iconTag");
                        const suspended = card.reviewState.suspended;
                        addAction("flashcardV2Suspend", suspended ? lang.flashcardResumeReview : lang.flashcardReviewSuspend,
                            "suspend", suspended ? "iconPlayOutline" : "iconPause", suspended ? undefined : lang.flashcardReviewSuspendTip);
                        const buried = (card.reviewState.buriedUntil || 0) > Date.now();
                        addAction("flashcardV2Bury", buried ? lang.flashcardUnbury : lang.flashcardReviewBury, "bury", "iconClock",
                            buried ? lang.flashcardReviewUnburyTip : lang.flashcardReviewBuryTip);
                        addElementAction("flashcardV2Due", "due", "iconCalendar");
                        menu.addItem({
                            id: "flashcardV2Flag",
                            icon: "iconFlag",
                            label: window.siyuan.languages.flashcardFlag,
                            submenu: flashcardV2FlagMenuItems(card.card.flag, flagDefinitions, (flag) => {
                                fetchPost("/api/flashcard/manageCards", {
                                    operationID: genUUID(), cardIDs: [card.card.id], action: "setFlag", flag,
                                    changedAt: Date.now(),
                                }, reloadPage);
                            }),
                        });
                        addElementAction("flashcardV2History", "history", "iconHistory");
                        addElementAction("flashcardV2SourceHistory", "sourceHistory", "iconHistory");
                        menu.addItem({
                            id: "flashcardV2DocumentHistory",
                            label: window.siyuan.languages.fileHistory,
                            icon: "iconHistory",
                            click: () => { void openFlashcardV2DocumentHistory(card.sourceRootID || card.sourceBlockID); },
                        });
                        if (reviewSetID) {
                            addElementAction("flashcardV2Exclude", "exclude", "iconClose");
                        } else {
                            addAction("flashcardV2Membership", lang.flashcardReviewSet, "membership", "iconDeck");
                        }
                        addElementAction("flashcardV2Reset", "reset", "iconUndo");
                        if (card.card.generationStatus !== "deleted") {
                            menu.addItem({
                                id: "flashcardV2RemoveCard",
                                icon: "iconTrashcan",
                                label: lang.flashcardReviewRemoveCard,
                                disabled: window.siyuan.config.readonly || card.hasUnresolvedConflict,
                                click: () => applyBatchAction("remove", target, card),
                            });
                        }
                        if (card.sourceStatus !== "deleted") {
                            menu.addItem({icon: "iconTrashcan", label: window.siyuan.languages.flashcardRemoveSource,
                                click: () => { void confirmFlashcardSourceRemoval(card.card.sourceID, reloadPage, listenerOptions.signal); }});
                        } else {
                            addPurgeSourceAction(menu, card, reloadPage, listenerOptions.signal, "iconTrashcan");
                        }
                        if (isMobile()) {
                            session.show(() => menu.fullscreen());
                        } else {
                            const rect = target.getBoundingClientRect();
                            session.show(() => menu.open(position || {x: rect.left, y: rect.bottom}));
                        }
                    },
                });
            };
            management.addEventListener("contextmenu", (event) => {
                const row = (event.target as Element).closest<HTMLElement>(".card__v2-managed-card");
                if (isMobile() || !row || isBatchPending()) { return; }
                const more = row.querySelector<HTMLButtonElement>('[data-type="more"]');
                if (!more) { return; }
                event.preventDefault();
                event.stopPropagation();
                const position = {x: event.clientX, y: event.clientY};
                if (selectedCardIDs.has(row.dataset.id) && selectedCardIDs.size > 1) {
                    openBatchMenu(management.querySelector<HTMLButtonElement>('[data-type="batchMenu"]'), position);
                    return;
                }
                if (!selectedCardIDs.has(row.dataset.id)) {
                    selectedCardIDs.clear();
                    owner.crossPageCards = undefined;
                    selectedCardIDs.add(row.dataset.id);
                    refreshSelection();
                }
                openCardMenu(more, row, position);
            }, listenerOptions);
            management.addEventListener("keydown", (event) => {
                if (event.isComposing) { return; }
                if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
                    event.preventDefault();
                    event.stopPropagation();
                    search.focus();
                } else if (event.key === "Enter" && event.target === search) {
                    event.preventDefault();
                    searchCards();
                } else if (event.key === "Escape" && (drawerCard || selectedCardIDs.size > 0)) {
                    event.preventDefault();
                    event.stopPropagation();
                    if (drawerCard) {
                        const id = drawerCard.card.id;
                        hideSourcePreview();
                        list.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"] [data-type=preview]`)?.focus();
                    } else {
                        selectedCardIDs.clear();
                        owner.crossPageCards = undefined;
                        refreshSelection();
                    }
                }
            }, listenerOptions);
            owner.membershipSubmission ||= createFlashcardV2MembershipSubmission();
            const removeMembership = async (cardIDs: string | string[], target: HTMLElement) => {
                if (owner.membershipSubmission.pending || listenerOptions.signal.aborted ||
                    !dialog.element.isConnected || dialog.element.dataset.dialogClosing === "true") {
                    return;
                }
                target.setAttribute("aria-busy", "true");
                const button = target instanceof HTMLButtonElement ? target : undefined;
                const disabled = button?.disabled;
                if (button) { button.disabled = true; }
                let saved = false;
                try {
                    const submission = owner.membershipSubmission.submit(reviewSetID, cardIDs, "exclude", reloadPage);
                    owner.refreshBatch?.();
                    saved = await submission;
                } catch (error) {
                    console.error(error);
                } finally {
                    if (!listenerOptions.signal.aborted && target.isConnected &&
                        dialog.element.dataset.dialogClosing !== "true") {
                        target.removeAttribute("aria-busy");
                        if (button) { button.disabled = disabled; }
                        if (!saved) { showMessage(window.siyuan.languages.flashcardSaveFailed, 6000, "error"); }
                    }
                    owner.refreshBatch?.();
                }
            };
            dialog.element.addEventListener("click", (event) => {
                const target = (event.target as HTMLElement).closest("[data-type]") as HTMLElement;
                const item = (event.target as HTMLElement).closest(".b3-list-item") as HTMLElement;
                const checkbox = target?.dataset.type === "selectCard" ? target as HTMLInputElement : undefined;
                if (item?.matches(".card__v2-managed-card") && list.contains(item) &&
                    (checkbox || event.shiftKey && (!item.contains(target) || target.dataset.type === "preview"))) {
                    const range = event.shiftKey
                        ? [...list.querySelectorAll<HTMLElement>(".card__v2-managed-card")].map(row => row.dataset.id) : [];
                    owner.view.selectCard(item.dataset.id, checkbox?.checked ?? true, range);
                    refreshSelection();
                    return;
                }
                if (!target) {
                    if (item?.dataset.id && list.contains(item)) {
                        item.querySelector<HTMLButtonElement>("[data-type=preview]")?.click();
                    }
                    return;
                }
                const type = target.dataset.type;
                if (type === "managementTab" || type === "cleanup") {
                    const data: IFlashcardManagementTabData = {reviewSetID, name, layout: owner.layout};
                    if (type === "cleanup") {
                        if (isMobile()) {
                            openFlashcardV2Cleanup(reloadPage);
                            return;
                        }
                        data.cleanup = true;
                        data.name = lang.flashcardCleanup;
                        data.reviewSetID = "";
                    } else if (owner.pendingEdits) {
                        data.name = lang.flashcardPendingEdits;
                        data.pendingEdits = capturePendingEdits();
                    } else {
                        data.allCardsTitle = owner.allCardsTitle;
                        data.filterKey = owner.filterKey;
                        data.scope = owner.scope;
                        data.scopeSwitch = owner.scopeSwitch;
                    }
                    void openFlashcardManagementTab(data, data.cleanup || owner.pendingEdits ? data.name : title)
                        .catch(error => console.error(error)).then(tab => {
                            if (listenerOptions.signal.aborted || !dialog.element.isConnected) { return; }
                            if (tab && !owner.mount) {
                                dialog.destroy();
                            } else if (!tab && data.cleanup) {
                                openFlashcardV2Cleanup(reloadPage);
                            }
                        });
                    return;
                }
                if (type === "managementLayout") {
                    owner.layout = target.dataset.layout === "gallery" ? "gallery" : "table";
                    saveLayout({managementLayout: owner.layout});
                    management.dataset.cardLayout = owner.layout;
                    management.querySelectorAll("[data-type=managementLayout]").forEach(button =>
                        button.setAttribute("aria-pressed", String(button === target)));
                    return;
                }
                if (type === "managementAnswers") {
                    owner.showAnswer = !owner.showAnswer;
                    management.dataset.answerVisible = String(owner.showAnswer);
                    target.setAttribute("aria-pressed", String(owner.showAnswer));
                    target.classList.toggle("b3-button--outline", !owner.showAnswer);
                    if (!owner.reviewContext) { saveLayout({managementShowAnswer: owner.showAnswer}); }
                    if (drawerCard) { showSourcePreview(drawerCard); }
                    return;
                }
                if (type === "managementResume") {
                    resumePreviousFlashcardReview(window.siyuan.ws.app);
                    return;
                }
                if (type === "managementRefresh") {
                    reloadPage();
                    return;
                }
                if (type === "managementMore") {
                    toggleMenu({target, build: (_menu, session) => {
                        const menu = new Menu();
                        management.querySelectorAll<HTMLButtonElement>("[data-compact-tool]").forEach(button => {
                            const item = menu.addItem({label: escapeHtml(button.getAttribute("aria-label") || button.textContent.trim()),
                                click: () => button.click()});
                            if (button.title) {
                                item.title = button.title;
                                item.setAttribute("aria-description", button.title);
                            }
                        });
                        const rect = target.getBoundingClientRect();
                        session.show(() => isMobile() ? menu.fullscreen() : menu.open({x: rect.left, y: rect.bottom}));
                    }});
                    return;
                }
                if (type === "managementTagChoice") {
                    changeFilters({...filters, tagID: undefined, tagIDs: selection.includes(target.dataset.tagId) ?
                        undefined : [target.dataset.tagId], tagMatch: undefined, tagScope: undefined});
                    return;
                }
                if (type === "managementFlagFilter") {
                    changeFilters({...filters, flag: filters.flag === target.dataset.flag ? undefined : target.dataset.flag});
                    return;
                }
                if (type === "managementClearFilters") {
                    changeFilters({});
                    return;
                }
                if (type === "managementRemoveFilter") {
                    const next = {...filters};
                    target.dataset.filterKey.split(",").forEach((key: keyof IFlashcardManagementFilters) => delete next[key]);
                    changeFilters(next);
                    return;
                }
                if (type === "managementScope" && owner.scopeSwitch) {
                    const expanded = (target as HTMLInputElement).checked;
                    owner.scopeSwitch = {...owner.scopeSwitch, expanded};
                    owner.scope = {...owner.scope, context: expanded ? owner.scopeSwitch.wide : owner.scopeSwitch.narrow};
                    changeFilters(filters);
                    return;
                }
                if (type === "managementDeck") {
                    const next = {...filters, content: search.value.trim()};
                    delete next.deckIDs;
                    if (!target.dataset.deckId) {
                        const cleared = [...managementStateFilters, "flag", "tagID", "tagIDs", "tagMatch", "tagScope"] as const;
                        cleared.forEach(key => delete next[key]);
                    }
                    changeFilters(next, target.dataset.deckId, target.dataset.deckId ? target.title : owner.allCardsTitle);
                    return;
                }
                if (type === "deckSettings") {
                    if (deckSettingsPending || window.siyuan.config.readonly) { return; }
                    deckSettingsPending = true;
                    stopSearchTimer();
                    const canOpen = () => !listenerOptions.signal.aborted && target.isConnected && !window.siyuan.config.readonly;
                    void showFlashcardV2ReviewSets(window.siyuan.ws.app, {
                        canOpen,
                        onClose: (revisions, selectedID) => {
                            if (!canOpen()) { return; }
                            const selected = revisions.find(revision => revision.entityID === (selectedID ?? reviewSetID));
                            const title = selected ? getFlashcardDeckDisplayName(selected.payload) : owner.allCardsTitle;
                            openFlashcardV2ReviewSetCards(selected?.entityID ?? "", title, 0,
                                {...filters, deckIDs: selectedID ? undefined : filters.deckIDs, content: search.value.trim() || undefined}, undefined, grouped, owner, false);
                        },
                    }).finally(() => { deckSettingsPending = false; });
                    return;
                }
                if (type === "managementSort") {
                    toggleMenu({target, build: (_menu, session) => {
                        const menu = new Menu();
                        menu.addItem({label: orderedCardIDs ? lang.flashcardQueueOrder : lang.sortDefault,
                            type: "submenu", checked: !sort, click: () => changeSort()});
                        flashcardManagementSortOptions.forEach(({key, label}) => {
                            const sortDescending = sort?.sortBy === key ? sort.sortDescending : key === "createdAt" || key === "priority";
                            menu.addItem({label: lang[label], type: "submenu", checked: sort?.sortBy === key,
                                click: () => changeSort({sortBy: key, sortDescending})});
                        });
                        if (sort) {
                            menu.addSeparator();
                            for (const descending of [false, true]) {
                                menu.addItem({label: descending ? lang.desc : lang.asc, type: "submenu",
                                    checked: sort.sortDescending === descending,
                                    click: () => changeSort({sortBy: sort.sortBy, sortDescending: descending})});
                            }
                        }
                        if (isMobile()) {
                            session.show(() => menu.fullscreen());
                        } else {
                            const rect = target.getBoundingClientRect();
                            session.show(() => menu.open({x: rect.left, y: rect.bottom}));
                        }
                    }});
                    return;
                }
                if (type === "sortColumn") {
                    const sortBy = flashcardManagementSortColumns.find(column => column.key === target.dataset.sortKey)?.key;
                    if (sortBy) {
                        changeSort({sortBy, sortDescending: sort?.sortBy === sortBy ? !sort.sortDescending : sortBy === "priority"});
                    }
                    return;
                }
                if (type === "stateShortcut" && target.dataset.filterKey !== "today") {
                    const nextFilters = {...filters};
                    if (!target.dataset.filterKey) { delete nextFilters.today; }
                    for (const key of managementStateFilters) {
                        if (!target.dataset.filterKey) {
                            delete nextFilters[key];
                        } else if (key === target.dataset.filterKey) {
                            if (nextFilters[key] === target.dataset.filterValue) { delete nextFilters[key]; }
                            else { nextFilters[key] = target.dataset.filterValue; }
                        }
                    }
                    changeFilters(nextFilters);
                    return;
                }
                if (type === "stateShortcut" && target.dataset.filterKey === "today") {
                    const value = target.dataset.filterValue === "due" ? "due" : "reviewed";
                    const nextFilters: IFlashcardManagementFilters = {...filters, today: filters.today === value ? undefined : value};
                    if (value === "due" && nextFilters.today) {
                        for (const key of ["suspended", "buried", "editLater", "generationStatus", "priority"] as const) {
                            delete nextFilters[key];
                        }
                    }
                    changeFilters(nextFilters);
                    return;
                }
                if (type === "editLater" && item) {
                    void openFlashcardV2EditLater(item.dataset.id, reloadPage, () => dialog.element.isConnected);
                    return;
                }
                if (type === "openPendingSource" && item) {
                    void openPendingSourceInEditor(visibleCards.get(item.dataset.id));
                    return;
                }
                if (type === "editCard" && item) {
                    const card = cards.find((result) => result.card.id === item.dataset.id);
                    if (card?.sourceBlockID) {
                        openFlashcardV2SourceEditor(window.siyuan.ws.app, card.sourceBlockID, reloadPage);
                    }
                    return;
                }
                if (type === "closeSourcePreview") {
                    hideSourcePreview();
                    return;
                }
                if (drawerCard && (type === "drawerSuspend" || type === "drawerDue")) {
                    const action = type === "drawerSuspend" ? "suspend" : "due";
                    list.querySelector<HTMLElement>(`[data-id="${CSS.escape(drawerCard.card.id)}"] [data-type="${action}"]`)?.click();
                    return;
                }
                if (drawerCard && type === "drawerMore") {
                    const row = list.querySelector<HTMLElement>(`[data-id="${CSS.escape(drawerCard.card.id)}"]`);
                    if (row) { openCardMenu(target, row, undefined, true); }
                    return;
                }
                if (drawerCard && type === "drawerOriginal") {
                    const id = drawerCard.sourceBlockID;
                    const app = window.siyuan.ws.app;
                    const action: TProtyleAction[] = [Constants.CB_GET_FOCUS, Constants.CB_GET_CONTEXT];
                    /// #if MOBILE
                    void import("../mobile/editor").then(({openMobileFileById}) =>
                        openMobileFileById(app, id, action)).then(opened => {
                        if (opened && dialog.element.isConnected) { dialog.destroy(); }
                    });
                    /// #else
                    void import("../editor/util").then(({openFileById}) =>
                        openFileById({app, id, action, scrollPosition: "center", removeCurrentTab: false})).then(opened => {
                        if (opened && !owner.mount && dialog.element.isConnected) { dialog.destroy(); }
                    });
                    /// #endif
                    return;
                }
                if ((type === "preview" || type === "previewFull") && item) {
                    const card = visibleCards.get(item.dataset.id);
                    if (type === "preview" && card?.sourceBlockID) {
                        showSourcePreview(card);
                        return;
                    }
                    openFlashcardV2Preview(cards.map((card) => card.card.id),
                        cards.findIndex((card) => card.card.id === item.dataset.id));
                    return;
                }
                if (type === "study") {
                    const study = () => openFlashcardV2SubsetSession(window.siyuan.ws.app, name, reviewSetID, managementQuery,
                        selectedManagementCards(), () => {
                            if (owner.mount || owner.dialog !== dialog || !dialog.element.isConnected ||
                                dialog.element.dataset.dialogClosing === "true") { return; }
                            owner.view.close();
                            dialog.destroy();
                        });
                    if (owner.reviewContext) {
                        confirmDialog({titleIcon: "iconRiffCard", title: lang.flashcardStudy, text: escapeHtml(lang.flashcardReviewAnotherSession), confirm: study});
                    } else {
                        study();
                    }
                    return;
                }
                if (type === "managementLoadMore") {
                    void loadMore();
                    return;
                }
                if (type === "filter") {
                    if (deckSettingsPending) { return; }
                    deckSettingsPending = true;
                    void owner.decks.then(decks => {
                        if (listenerOptions.signal.aborted) { return; }
                        const current = reviewSetID ? {...filters, deckIDs: [reviewSetID]} : filters;
                        openFlashcardV2ManagementFilter(current, managementOptions, next => {
                            if (listenerOptions.signal.aborted) { return; }
                            if (reviewSetID && next.deckIDs?.length === 1 && next.deckIDs[0] === reviewSetID) {
                                delete next.deckIDs;
                                changeFilters(next);
                            } else {
                                changeFilters(next, "", owner.allCardsTitle);
                            }
                        }, owner.scope?.notebookID, decks);
                    }).finally(() => { deckSettingsPending = false; });
                    return;
                }
                if (type === "statistics") {
                    openFlashcardV2Statistics(reviewSetID, managementQuery);
                    return;
                }
                if (type === "scopePolicy" && policyScope) {
                    openFlashcardV2StudyPolicy(policyScope.type, policyScope.id, managementOptions.presets, reloadPage);
                    return;
                }
                if (type === "conflicts") {
                    openFlashcardV2Conflicts(reloadPage);
                    return;
                }
                if (type === "saveReviewSet") {
                    openFlashcardV2ReviewSetEditor(undefined, () => undefined, "", managementQuery || {
                        version: 1,
                        root: {operator: "matchAll"},
                    });
                    return;
                }
                if (type === "flagDefinitions") {
                    openFlashcardV2FlagDefinitions(managementOptions.flagDefinitions, reloadPage);
                    return;
                }
                if (type === "tagDefinitions") {
                    const managementOpen = () => dialog.element.isConnected && dialog.element.dataset.dialogClosing !== "true";
                    openFlashcardV2Tags("definitions", [], [], (deletedTagIDs) => {
                        if (!managementOpen()) {
                            return;
                        }
                        const remaining = selection.filter(id => !deletedTagIDs?.has(id));
                        if (remaining.length === selection.length) {
                            reloadPage();
                            return;
                        }
                        const next: IFlashcardManagementFilters = {...filters, tagID: undefined, tagIDs: remaining, ...owner.scope};
                        saveFlashcardManagementFilters(owner, next);
                        openFlashcardV2ReviewSetCards(reviewSetID, name, 0, next, undefined, grouped, owner, false);
                    }, undefined, undefined,
                        () => managementOpen() && !window.siyuan.config.readonly);
                    return;
                }
                if (type === "group") {
                    const nextGrouped = (target as HTMLInputElement).checked;
                    if (!owner.reviewContext) { saveLayout({groupBySource: nextGrouped}); }
                    openFlashcardV2ReviewSetCards(reviewSetID, name, 0, filters, managementOptions, nextGrouped, owner, false);
                    return;
                }
                if (type === "selectPage") {
                    owner.view.resetSelectionAnchor();
                    const checked = (target as HTMLInputElement).checked;
                    if (!checked && owner.crossPageCards) {
                        owner.crossPageCards = undefined;
                        selectedCardIDs.clear();
                    }
                    cards.forEach((card) => {
                        if (checked) {
                            selectedCardIDs.add(card.card.id);
                        } else {
                            selectedCardIDs.delete(card.card.id);
                        }
                    });
                    refreshSelection();
                    return;
                }
                if (type === "selectMatching") {
                    void selectMatching();
                    return;
                }
                if (type === "batchMenu") {
                    if (isBatchPending()) { return; }
                    openBatchMenu(target as HTMLButtonElement);
                    return;
                }
                if (!item) {
                    return;
                }
                if (type === "sourceMore") {
                    toggleMenu({
                        target: target,
                        build: (_menu, session) => {
                            const menu = new Menu();
                            menu.element.classList.add("b3-menu--compact-icons");
                            const source = cards.find(card => card.card.sourceID === item.dataset.sourceId &&
                                card.card.generationStatus === "active");
                            if (!window.siyuan.config.readonly && source?.sourceStatus === "active" && source.sourceBlockID &&
                                ["block", "cloze"].includes(source.sourceType)) {
                                menu.addItem(markReviewMenu(source.card.sourceID, source.sourceBlockID, () =>
                                    item.isConnected && dialog.element.dataset.dialogClosing !== "true", reloadPage,
                                source.card.variantData));
                            }
                            ["editSource", "sourceHistory", "sourceTags", "sourcePreset", "documentPolicy", "notebookPolicy", "sourceLifecycle"]
                                .forEach((action) => {
                                    const actionElement = item.querySelector(`[data-type="${action}"]`) as HTMLElement;
                                    if (!actionElement) {
                                        return;
                                    }
                                    menu.addItem({
                                        id: `flashcardV2${action}`,
                                        label: actionElement.getAttribute("aria-label") || "",
                                        click: () => actionElement.click(),
                                    });
                                });
                            addPurgeSourceAction(menu, cards.find(card => card.card.sourceID === item.dataset.sourceId),
                                reloadPage, listenerOptions.signal);
                            if (isMobile()) {
                                session.show(() => menu.fullscreen());
                            } else {
                                const rect = target.getBoundingClientRect();
                                session.show(() => menu.open({x: rect.left, y: rect.bottom}));
                            }
                        },
                    });
                    return;
                }
                if (type === "more") {
                    openCardMenu(target, item);
                    return;
                }
                if (type === "sourceHistory") {
                    const sourceID = item.dataset.sourceId || cards.find((card) => card.card.id === item.dataset.id)?.card.sourceID;
                    if (sourceID) {
                        void openFlashcardV2SourceHistory(sourceID, reloadPage);
                    }
                    return;
                }
                if (type === "sourceTags") {
                    const sourceID = item.dataset.sourceId;
                    const sourceCards = sourceID ? cards.filter((card) => card.card.sourceID === sourceID) : [];
                    if (sourceID && sourceCards.length > 0) {
                        openFlashcardV2Tags("source", sourceID, sourceCards[0].sourceTagIDs || [], reloadPage);
                    }
                    return;
                }
                if (type === "sourcePreset" && item.dataset.sourceId) {
                    const sourceCard = cards.find((card) => card.card.sourceID === item.dataset.sourceId);
                    openFlashcardV2SourcePreset(item.dataset.sourceId, sourceCard?.defaultPresetID, managementOptions.presets, reloadPage);
                    return;
                }
                if (type === "sourceLifecycle" && item.dataset.sourceId) {
                    const sourceCard = cards.find((card) => card.card.sourceID === item.dataset.sourceId);
                    if (!sourceCard) {
                        return;
                    }
                    if (sourceCard.sourceStatus !== "deleted") {
                        void confirmFlashcardSourceRemoval(item.dataset.sourceId, reloadPage, listenerOptions.signal);
                        return;
                    }
                    fetchPost("/api/flashcard/manageSourceLifecycle", {
                        operationID: genUUID(),
                        sourceID: item.dataset.sourceId,
                        action: "restore",
                        changedAt: Date.now(),
                    }, reloadPage);
                    return;
                }
                if (type === "editSource" && item.dataset.sourceId) {
                    const sourceCards = cards.filter((card) => card.card.sourceID === item.dataset.sourceId);
                    const sourceCard = sourceCards.find((card) => card.card.generationStatus === "active") ||
                        sourceCards[0];
                    if (!sourceCard) {
                        return;
                    }
                    if (sourceCard.sourceType === "block") {
                        void openFlashcardV2ExistingQuickSource(sourceCard,
                            () => item.isConnected && !listenerOptions.signal.aborted, reloadPage);
                        return;
                    }
                    fetchPost("/api/flashcard/getRenderModel", {cardID: sourceCard.card.id}, (renderResponse) => {
                        const model = renderResponse.data;
                        fetchPost("/api/flashcard/getEntity", {
                            entityType: "cardSource",
                            entityID: item.dataset.sourceId,
                        }, (entityResponse) => {
                            const revision = entityResponse.data.revision as IFlashcardEntityRevision<unknown>;
                            const references = model.references.filter((reference) => reference.entityType === "block")
                                .sort((left, right) => left.sort - right.sort);
                            const blockIDs = references.map((reference) => reference.entityID);
                            if (!entityResponse.data.found || blockIDs.length === 0) {
                                return;
                            }
                            openFlashcardV2AdvancedSource(blockIDs, {
                                sourceID: item.dataset.sourceId,
                                expectedRevisionID: revision.revisionID,
                                sourceType: model.source.sourceType,
                                generationConfig: readFlashcardV2Payload(model.source.generationConfig, isFlashcardV2AdvancedGenerationConfig),
                                references,
                                modeHint: readFlashcardV2Payload(model.template.generationRule, isFlashcardV2GenerationRule).mode,
                            }, reloadPage);
                        });
                    });
                    return;
                }
                if ((type === "documentPolicy" || type === "notebookPolicy") && item.dataset.sourceId) {
                    const sourceCards = cards.filter((card) => card.card.sourceID === item.dataset.sourceId);
                    if (sourceCards.length > 0) {
                        const scopeType = type === "documentPolicy" ? "document" : "notebook";
                        const scopeID = scopeType === "document" ? sourceCards[0].sourceRootID :
                            sourceCards[0].sourceNotebookID;
                        openFlashcardV2StudyPolicy(scopeType, scopeID, managementOptions.presets, reloadPage);
                    }
                    return;
                }
                if (type === "history") {
                    openFlashcardV2CardHistory(item.dataset.id);
                    return;
                }
                if (type === "exclude" && reviewSetID && item.dataset.id) {
                    void removeMembership(item.dataset.id, target);
                    return;
                }
                if (type === "membership" && item.dataset.id) {
                    openFlashcardV2Membership(item.dataset.id, reloadPage);
                    return;
                }
                if (type === "direction") {
                    const card = cards.find((result) => result.card.id === item.dataset.id);
                    if (card) {
                        openFlashcardV2Direction(card.card.sourceID,
                            cards.filter((result) => result.card.sourceID === card.card.sourceID), reloadPage);
                    }
                    return;
                }
                const selectedCard = cards.find((result) => result.card.id === item.dataset.id);
                if (type === "tags" && selectedCard) {
                    openFlashcardV2Tags("card", selectedCard.card.id, selectedCard.cardTagIDs || [], reloadPage, undefined,
                        selectedCard.sourceTagIDs || []);
                    return;
                }
                if ((type === "preset" || type === "priority") && selectedCard) {
                    openFlashcardV2CardSetting(selectedCard, type, reloadPage);
                    return;
                }
                if (type === "due" && selectedCard) {
                    openFlashcardV2Due([selectedCard.card.id], selectedCard.reviewState.due, reloadPage);
                    return;
                }
                if (type === "flag" && selectedCard) {
                    if (!isMobile()) {
                        hideTooltip();
                    }
                    toggleMenu({
                        target: target,
                        build: (_menu, session) => {
                            const menu = new Menu();
                            menu.element.classList.add("b3-menu--compact-icons");
                            flashcardV2FlagMenuItems(selectedCard.card.flag, flagDefinitions, (flag) => {
                                fetchPost("/api/flashcard/manageCards", {
                                    operationID: genUUID(),
                                    cardIDs: [selectedCard.card.id],
                                    action: "setFlag",
                                    flag,
                                    changedAt: Date.now(),
                                }, reloadPage);
                            }).forEach((option) => menu.addItem(option));
                            if (isMobile()) {
                                session.show(() => menu.fullscreen());
                            } else {
                                const rect = target.getBoundingClientRect();
                                session.show(() => menu.open({x: rect.left, y: rect.bottom}));
                            }
                        },
                    });
                    return;
                }
                let action = "";
                const request: Record<string, unknown> = {};
                if (type === "reset") {
                    action = "reset";
                } else if (type === "suspend") {
                    const card = cards.find((result) => result.card.id === item.dataset.id);
                    action = card?.reviewState.suspended ? "resume" : "suspend";
                } else if (type === "bury") {
                    const card = cards.find((result) => result.card.id === item.dataset.id);
                    if ((card?.reviewState.buriedUntil || 0) > Date.now()) {
                        action = "unbury";
                    } else {
                        action = "bury";
                        const tomorrow = new Date();
                        tomorrow.setHours(24, 0, 0, 0);
                        request.buriedUntil = tomorrow.getTime();
                        request.reason = "user";
                    }
                }
                if (action === "") {
                    return;
                }
                const execute = () => fetchPost("/api/flashcard/manageCards", {
                    operationID: genUUID(),
                    cardIDs: [item.dataset.id],
                    action,
                    changedAt: Date.now(),
                    ...request,
                }, (manageResponse) => {
                    const card = cards.find((result) => result.card.id === item.dataset.id);
                    if (card) {
                        updateManagedCard(card, manageResponse.data);
                        reloadPage();
                    }
                });
                if (action === "reset") {
                    confirmDialog({
                        titleIcon: "iconRestore",
                        title: window.siyuan.languages.reset,
                        text: window.siyuan.languages.resetCardTip.replace("${x}", "1"),
                        confirm: execute,
                    });
                } else {
                    void execute();
                }
            }, listenerOptions);

            const pageEnd = list.querySelector<HTMLElement>(".card__manage-page-end");
            const loadButton = pageEnd.querySelector<HTMLButtonElement>("[data-type=managementLoadMore]");
            let loadingMore = false;
            const loadMore = async () => {
                if (loadingMore || nextOffset === undefined || !isCurrent() || listenerOptions.signal.aborted) { return; }
                loadingMore = true;
                loadButton.disabled = true;
                loadButton.textContent = lang.loading;
                try {
                    const page = await queryPage(nextOffset, listenerOptions.signal);
                    if (!isCurrent() || listenerOptions.signal.aborted) { return; }
                    if (!page) {
                        pageObserver.unobserve(pageEnd);
                        showMessage(lang.flashcardLoadFailed);
                        return;
                    }
                    const added = page.cards.filter(card => !visibleCards.has(card.card.id));
                    for (const card of added) {
                        visibleCards.set(card.card.id, card);
                        cards.push(card);
                    }
                    nextOffset = page.nextOffset;
                    updateSidebarCounts(added);
                    total = page.total ?? total;
                    management.querySelector("[data-management-count]").textContent = shown();
                    owner.loadedPages++;
                    pageEnd.hidden = nextOffset === undefined;
                    if (added.length) {
                        const fragment = document.createElement("template");
                        fragment.innerHTML = renderManagedCards(added, grouped, reviewSetID, selectedCardIDs,
                            flagDefinitions, tagNames, openPendingSource);
                        const rows = [...fragment.content.querySelectorAll<HTMLElement>(".card__v2-managed-card")];
                        pageEnd.before(fragment.content);
                        rows.forEach(row => {
                            fillDeck(row);
                            observer.observe(row);
                            updatePreviewLabel(row.querySelector("[data-card-front]"));
                        });
                        loadGroupNumbers(added, rows);
                        refreshSelection();
                    }
                    pageObserver.unobserve(pageEnd);
                    if (!pageEnd.hidden) { pageObserver.observe(pageEnd); }
                    else if (document.activeElement === loadButton) { list.focus({preventScroll: true}); }
                } catch (error) {
                    if (isCurrent() && !listenerOptions.signal.aborted) {
                        pageObserver.unobserve(pageEnd);
                        console.error("Loading more flashcards failed", error);
                        showMessage(lang.flashcardLoadFailed);
                    }
                } finally {
                    loadingMore = false;
                    loadButton.disabled = false;
                    loadButton.textContent = lang.more;
                }
            };
            const pageObserver = new IntersectionObserver(entries => {
                if (entries.some(entry => entry.isIntersecting)) { void loadMore(); }
            }, {root: list, rootMargin: "120px"});
            if (!pageEnd.hidden) { pageObserver.observe(pageEnd); }
            listenerOptions.signal.addEventListener("abort", () => pageObserver.disconnect(), {once: true});
            refreshSelection();
            owner.view.restore(dialog.element);
            if (current && !preserve) {
                const header = list.querySelector<HTMLElement>(".card__v2-managed-header");
                owner.view.restoreScroll(list, {top: 0, left: list.scrollLeft, anchor: {cardID: currentID, top: header?.offsetHeight ?? 0}});
            }
    };

    void (async () => {
        if (filters.deckIDs?.length) {
            const selected = new Set(filters.deckIDs);
            const decks = (await owner.decks).filter(deck => selected.has(deck.id));
            selectedDeckNames = decks.length ? decks.map(deck => deck.name).join(" · ") : lang.flashcardNoDecksFound;
            const scope = await flashcardDeckScope(decks.map(deck => deck.id), now, isCurrent);
            if (!isCurrent()) { return; }
            managementQuery = withFlashcardDeckScope(managementQuery, scope);
            listQuery = withFlashcardDeckScope(listQuery, scope);
        }
        const pagesToRestore = preserve ? owner.loadedPages || 1 : 1;
        const cards: IFlashcardSearchResult[] = [];
        const seen = new Set<string>();
        let nextOffset = offset;
        let pages = 0;
        let total: number;
        while (pages < pagesToRestore && nextOffset !== undefined && isCurrent()) {
            const page = await queryPage(nextOffset);
            if (!page || !isCurrent()) { return; }
            for (const card of page.cards) {
                if (seen.has(card.card.id)) { continue; }
                seen.add(card.card.id);
                cards.push(card);
            }
            nextOffset = page.nextOffset;
            total = page.total ?? total;
            pages++;
        }
        if (!isCurrent()) { return; }
        const currentID = owner.reviewContext?.cardID;
        if (!orderedCardIDs && currentID && offset === 0 && !preserve && !seen.has(currentID) && nextOffset !== undefined) {
            const card: IFlashcardQueryExpression = {operator: "predicate", field: "cardID", comparator: "equal", value: currentID};
            const response = await fetchSyncPost("/api/flashcard/queryCards", {
                query: {version: 1, root: listQuery ? {operator: "and", children: [card, listQuery.root]} : card},
                options: {...options, limit: 1},
            });
            if (!isCurrent()) { return; }
            if (response.code === 0 && response.data.cards.length) {
                cards.unshift(response.data.cards[0] as IFlashcardSearchResult);
            }
        }
        // 缺少卡源或复习状态时，常规查询无法返回卡片。仅在全库按单个 ID 查询时显示只读诊断，避免越过其他筛选条件。
        let referenceRows = "";
        if (!cards.length && !reviewSetID && !orderedCardIDs && filters.content && managementQuery?.root.field === "cardID" &&
            managementQuery.root.value === filters.content.toLowerCase()) {
            const report = await fetchSyncPost("/api/flashcard/inspectInvalidSources", {referencesOnly: true});
            if (!isCurrent()) { return; }
            if (report.code === 0) {
                referenceRows = flashcardReferenceRows(report.data.referenceIssues, managementQuery.root.value);
            }
        }
        owner.loadedPages = pages;
        renderCards(cards, nextOffset, total, referenceRows);
    })().catch(error => {
        if (isCurrent()) {
            console.error("Flashcard management query failed", error);
            showMessage(lang.flashcardLoadFailed);
        }
    });
};

export const openFlashcardV2TagManager = () => {
    ensureFlashcardV2(() => openFlashcardV2Tags("definitions", [], []));
};

export const openFlashcardV2Management = () => {
    ensureFlashcardV2(() => openFlashcardManagement("", window.siyuan.languages.flashcardManageCards, "global"));
};

const openFlashcardPendingEditsView = (reviewSetID: string, name: string, mount?: IFlashcardManagementMount,
    resume?: IFlashcardPendingEditsState, layout?: "table" | "gallery") => {
    if (mount?.signal.aborted) { return; }
    const view = new FlashcardV2ManagementView(resume?.scroll);
    const sort = resume ? resume.sort : normalizeFlashcardManagementSort(window.siyuan.storage[Constants.LOCAL_FLASHCARD]?.managementSort);
    mount?.signal.addEventListener("abort", () => view.close(), {once: true});
    openFlashcardV2ReviewSetCards(reviewSetID, name, 0, resume?.filters ?? {editLater: "true"}, undefined, resume?.grouped ?? false,
        {view, mount, pendingEdits: true, sort, loadedPages: resume?.loadedPages, layout});
};

export const openFlashcardV2PendingEdits = (mount?: IFlashcardManagementMount) => {
    ensureFlashcardV2(() => {
        if (mount?.signal.aborted) { return; }
        const resume = pendingEditsReturn;
        pendingEditsReturn = undefined;
        openFlashcardPendingEditsView(resume?.reviewSetID ?? "", window.siyuan.languages.flashcardManageCards, mount, resume);
    });
};

export const countFlashcardV2PendingEdits = async (isCurrent: () => boolean) => {
    const query = flashcardManagementQuery({editLater: "true"}, true);
    const options = {now: Date.now(), includeInactive: true, includeSuspended: true, includeBuried: true,
        includePaused: true, includeConflicts: true, limit: 200};
    const seen = new Set<string>();
    for (let offset = 0; isCurrent(); offset += options.limit) {
        const response = await fetchSyncPost("/api/flashcard/queryCards", {query, options: {...options, offset}});
        if (response.code !== 0 || !isCurrent()) { return; }
        const cards = response.data.cards;
        cards.forEach(({card}) => { seen.add(card.id); });
        if (cards.length < options.limit) { return seen.size; }
    }
};

export const openFlashcardV2ManagementByNotebook = (notebookID: string) => {
    ensureFlashcardV2(() => openFlashcardManagement("", window.siyuan.languages.flashcardManageCards, `notebook:${notebookID}`, {notebookID}));
};

export const openFlashcardV2ManagementByBlocks = (blockIDs: string[], name: string) => {
    const uniqueBlockIDs = [...new Set(blockIDs.filter(Boolean))];
    if (!uniqueBlockIDs.length) { return; }
    ensureFlashcardV2(() => openFlashcardManagement("", name, `blocks:${[...uniqueBlockIDs].sort().join(",")}`, {blockIDs: uniqueBlockIDs}));
};

export const openFlashcardV2BlockScope = (app: App, id: string, type: string, mode: "review" | "directReview" | "manage") => {
    ensureFlashcardV2(async () => {
        const blockIDs = await getFlashcardV2BlockScope(id, type);
        if (!blockIDs?.length) {
            return;
        }
        if (mode === "manage") {
            const narrow = flashcardManagementQuery({blockIDs: [id]}).root;
            const wide = flashcardManagementQuery({blockIDs}).root;
            openFlashcardManagement("", window.siyuan.languages.flashcardManageSubtree, `subtree:${id}`,
                {context: wide}, undefined, undefined, {label: "flashcardIncludeChildBlocks", expanded: true, narrow, wide});
            return;
        }
        const name = window.siyuan.languages.flashcardReviewSubtree;
        const query = flashcardManagementQuery({blockIDs});
        if (mode === "review") {
            openFlashcardV2ReviewSetSession(app, "", name, "normal", query, {
                name: window.siyuan.languages.flashcardReviewBlock,
                label: window.siyuan.languages.flashcardIncludeChildBlocks, query: flashcardManagementQuery({blockIDs: [id]}),
            });
        } else if (!window.siyuan.dialogs.some(item => item.element.getAttribute("data-key") === Constants.DIALOG_OPENCARD ||
            item.element.hasAttribute("data-flashcard-v2-review"))) {
            openFlashcardV2ReviewSession(app, "", name, {reviewMode: "normal", query});
        }
    });
};

export const openFlashcardV2ManagementByRoots = (rootIDs: string[], name: string) => {
    const uniqueRootIDs = [...new Set(rootIDs.filter(Boolean))];
    if (uniqueRootIDs.length === 0) { return; }
    const filterKey = `roots:${[...uniqueRootIDs].sort().join(",")}`;
    ensureFlashcardV2(async () => {
        const [id] = uniqueRootIDs;
        if (uniqueRootIDs.length !== 1) {
            openFlashcardManagement("", name, filterKey, {rootIDs: uniqueRootIDs});
            return;
        }
        const response = await fetchSyncPost("/api/filetree/getPathByID", {id}).catch((): undefined => undefined);
        const data = response?.code === 0 ? response.data : undefined;
        if (!data?.notebook || !data.path?.endsWith(".sy")) {
            openFlashcardManagement("", name, filterKey, {rootIDs: uniqueRootIDs});
            return;
        }
        const narrow = flashcardV2LocationQuery("rootID", id).root;
        const wide = flashcardV2DocumentTreeQuery(id, data.notebook, data.path).root;
        openFlashcardManagement("", name, filterKey, {context: narrow}, undefined, undefined, {
            label: "flashcardIncludeChildDocuments", expanded: false, narrow, wide, documentID: id,
        });
    });
};

const flashcardRemovalText = (count: number) => {
    const lang = window.siyuan.languages;
    return escapeHtml(count === 1 ? lang.flashcardRemoveOneConfirm : lang.flashcardRemoveManyConfirm.replace("${x}", count.toString()));
};

export const confirmFlashcardV2RemovalByRoots = (rootIDs: string[]) => confirmFlashcardV2ScopeRemoval("rootID", rootIDs);

export const confirmFlashcardV2RemovalByBlocks = (blockIDs: string[]) => confirmFlashcardV2ScopeRemoval("primaryBlockID", blockIDs);

const confirmFlashcardV2ScopeRemoval = (field: "rootID" | "primaryBlockID", ids: string[]) => {
    const scope = [...new Set(ids.filter(Boolean))];
    const canRemove = () => !window.siyuan.config.readonly && !window.siyuan.isPublish;
    if (scope.length === 0 || !canRemove()) { return; }
    const query: IFlashcardQueryAST = {version: 1, root: {operator: "and", children: [
        {operator: "predicate", field, comparator: "in", value: scope},
        {operator: "predicate", field: "generationStatus", comparator: "notEqual", value: "deleted"},
    ]}};
    const load = async () => {
        const options = {now: Date.now(), includeInactive: true, includeSuspended: true, includeBuried: true,
            includePaused: true, includeConflicts: true, limit: 200};
        const cards = new Map<string, QueryFlashcardsData["cards"][number]>();
        for (let offset = 0; ; offset += options.limit) {
            const response = await withFetchTimeout(signal => fetchSyncPost("/api/flashcard/queryCards",
                {query, options: {...options, offset}}, undefined, false, signal), undefined, 30000);
            if (response.code !== 0) { return; }
            const page: QueryFlashcardsData = response.data;
            page.cards.forEach(item => cards.set(item.card.id, item));
            if (page.cards.length < options.limit) { return [...cards.values()]; }
        }
    };
    ensureFlashcardV2(() => {
        if (!canRemove()) { return; }
        const lang = window.siyuan.languages;
        void load().then(cards => {
            if (!canRemove()) { return; }
            if (!cards || cards.some(item => typeof item.hasUnresolvedConflict !== "boolean")) {
                showMessage(lang.flashcardLoadFailed);
                return;
            }
            if (cards.length === 0) {
                showMessage(lang.emptyContent);
                return;
            }
            const removable = cards.filter(item => !item.hasUnresolvedConflict);
            const skipped = cards.length - removable.length;
            if (removable.length === 0) {
                showMessage(lang.flashcardConflictTip);
                return;
            }
            const payload = {operationID: genUUID(), action: "remove", changedAt: Date.now(),
                cardIDs: removable.map(item => item.card.id), expectedStateRevisions: Object.fromEntries(
                    removable.map(item => [item.card.id, item.reviewState.stateRevisionID]))};
            confirmDialog({
                title: lang.removeCard,
                text: `<p>${flashcardRemovalText(removable.length)}</p>` + (skipped ?
                    `<p>${escapeHtml(lang.flashcardSessionSkipped)} ${skipped}</p><p>${escapeHtml(lang.flashcardConflictTip)}</p>` : ""),
                confirmLabel: lang.removeCard,
                isDelete: true,
                confirm: async () => {
                    if (!canRemove()) { return false; }
                    const response = await withFetchTimeout(signal => fetchSyncPost("/api/flashcard/manageCards",
                        payload, undefined, false, signal), undefined, 30000);
                    if (response.code !== 0) {
                        showMessage(escapeHtml(response.msg || lang.flashcardSaveFailed), 6000, "error");
                        return false;
                    }
                    void refreshFlashcardV2Badges();
                    return true;
                },
            });
        }).catch(error => {
            console.error("Flashcard scope removal query failed", error);
            if (canRemove()) { showMessage(lang.flashcardLoadFailed); }
        });
    });
};

export const openFlashcardV2NotebookReviewOptions = (app: App, id: string, name: string) => {
    ensureFlashcardV2(() =>
        openFlashcardV2ReviewSetSession(app, "", name, "normal", flashcardV2LocationQuery("notebookID", id), undefined, true));
};

export const openFlashcardV2DocumentTree = (app: App, id: string, mode: "review" | "statistics") => {
    ensureFlashcardV2(() => {
        void fetchPost("/api/filetree/getPathByID", {id}, ({data}) => {
            if (!data?.notebook || !data.path?.endsWith(".sy")) {
                return;
            }
            const query = flashcardV2DocumentTreeQuery(id, data.notebook, data.path);
            if (mode === "review") {
                openFlashcardV2ReviewSetSession(app, "", window.siyuan.languages.flashcardReviewDocumentTree, "normal", query, {
                    name: window.siyuan.languages.flashcardReviewDocument,
                    label: window.siyuan.languages.flashcardIncludeChildDocuments, query: flashcardV2LocationQuery("rootID", id),
                }, true);
            } else {
                openFlashcardV2Statistics("", query);
            }
        });
    });
};

export const resumePreviousFlashcardReview = (app: App) => {
    const saved = availableFlashcardV2ReviewResume();
    if (saved) {
        openFlashcardV2ReviewSession(app, saved.reviewSetID, saved.name,
            {...saved.options, resumeSessionID: saved.sessionID});
    }
};

let flashcardReviewPickerPending = false;
let flashcardReviewPicker: Dialog | undefined;

const startAllFlashcardV2Review = (app: App) =>
    openFlashcardV2ReviewSession(app, "", window.siyuan.languages.riffCard, {reviewMode: "normal"});

export const openFlashcardV2ToolbarMenu = (app: App, target: HTMLElement) => {
    if (window.siyuan.config.readonly) { return; }
    const lang = window.siyuan.languages;
    toggleMenu({
        target,
        build: async (_menu, session) => {
            const response = await withFlashcardLoading(fetchSyncPost("/api/flashcard/getMigrationStatus", {}, undefined, false));
            if (response.code !== 0 || response.data.state !== "Active" || !session.isCurrent()) { return; }
            const decks = await loadFlashcardDeckOptions();
            if (!session.isCurrent()) { return; }
            const menu = new Menu();
            const selected = window.siyuan.config.flashcard.preferredReviewSetID;
            const setPreferred = (id: string) => {
                if (!window.siyuan.config.readonly) {
                    void flashcardConfigApi.patch("preferredReviewSetID", id).catch(error => showMessage(error.message));
                }
            };
            if (availableFlashcardV2ReviewResume()) {
                menu.addItem({icon: "iconPlayOutline", label: lang.flashcardResumePreviousReview, click: () => resumePreviousFlashcardReview(app)});
            }
            menu.addItem({icon: "iconRiffCard", label: lang.flashcardReviewAll, click: () => startAllFlashcardV2Review(app)});
            menu.addItem({icon: "iconDeckCheck", label: lang.flashcardChooseDeck, click: () => openFlashcardV2ReviewPicker(app)});
            menu.addItem({icon: "iconEdit", label: lang.flashcardPendingEdits, click: () => openFlashcardV2PendingEdits()});
            if (decks.length > 0 || selected) {
                menu.addItem({label: lang.flashcardPreferredDeck, icon: "iconSettings", submenu: [
                    {type: "submenu", label: lang.flashcardChooseDeck, checked: !decks.some(deck => deck.id === selected),
                        click: () => setPreferred("")},
                    ...decks.map(deck => ({type: "submenu" as const, label: escapeHtml(deck.name),
                        checked: deck.id === selected, click: () => setPreferred(deck.id)})),
                ]});
            }
            const rect = target.getBoundingClientRect();
            session.show(() => menu.open({x: rect.left, y: rect.bottom}));
        },
    });
};

export const openFlashcardV2ReviewPicker = (app: App, mode: "choose" | "preferredOrChoose" | "preferredOrAll" | "all" = "choose") => {
    if (flashcardReviewPickerPending || flashcardReviewPicker?.element.isConnected) { return; }
    flashcardReviewPickerPending = true;
    const releasePicker = () => { flashcardReviewPickerPending = false; };
    ensureFlashcardV2(() => {
        void (async () => {
            const preferredID = mode === "preferredOrChoose" || mode === "preferredOrAll" ?
                window.siyuan.config.flashcard.preferredReviewSetID : undefined;
            if (preferredID) {
                const response = await fetchSyncPost("/api/flashcard/getEntity", {
                    entityType: "reviewSet", entityID: preferredID,
                }, undefined, true);
                if (response.code !== 0) { return; }
                const revision = response.data?.found ? response.data.revision : undefined;
                if (revision && !revision.deleted) {
                    const preferred = readFlashcardV2Revision(revision, isFlashcardReviewSet);
                    if (!window.siyuan.config.readonly && !window.siyuan.dialogs.some(item => item.element.hasAttribute("data-flashcard-v2-review"))) {
                        openFlashcardV2ReviewSession(app, preferred.entityID, getFlashcardDeckDisplayName(preferred.payload), {
                            reviewMode: preferred.payload.defaultReviewMode || "normal",
                        });
                    }
                    return;
                }
            }
            if (mode === "preferredOrAll" || mode === "all") {
                if (!window.siyuan.config.readonly && !window.siyuan.dialogs.some(item => item.element.hasAttribute("data-flashcard-v2-review"))) {
                    startAllFlashcardV2Review(app);
                }
                return;
            }
            await loadFlashcardDeckRevisions(revisions => {
                const resumable = availableFlashcardV2ReviewResume();
                let multiple = false;
                let next: (() => void) | undefined;
                const dialog = flashcardReviewPicker = new Dialog({
                    titleIcon: "iconDeckCheck",
                    title: window.siyuan.languages.flashcardChooseDeck,
                    width: isMobile() ? "92vw" : "520px",
                    containerClassName: "card__v2-picker-dialog",
                    destroyCallback: () => {
                        if (flashcardReviewPicker === dialog) { flashcardReviewPicker = undefined; }
                        if (next) {
                            queueMicrotask(next);
                        }
                    },
                    content: `<div class="b3-dialog__content card__v2-panel card__v2-review-picker">
${flashcardDeckSearch()}
<div class="b3-list b3-list--background card__v2-panel-list">
${resumable ? `<button type="button" data-type="resume" class="b3-list-item"><svg class="b3-list-item__graphic"><use xlink:href="#iconPlayOutline"></use></svg><span class="b3-list-item__text">${escapeHtml(window.siyuan.languages.flashcardResumePreviousReview)}</span><span class="b3-list-item__meta card__v2-picker-resume" title="${escapeAttr(resumable.name)}">${escapeHtml(resumable.name)}</span></button>` : ""}
<button data-type="all" class="b3-list-item"><svg class="b3-list-item__graphic"><use xlink:href="#iconRiffCard"></use></svg><span class="b3-list-item__text">${window.siyuan.languages.all}</span></button>
${revisions.map((revision, index) => {
    const name = getFlashcardDeckDisplayName(revision.payload);
    return `<div class="card__v2-picker-row" data-deck-name="${escapeAttr(name)}"><input data-type="selectSet" data-index="${index}" type="checkbox" class="fn__none" aria-label="${escapeAttr(name)}"><button data-type="review" data-index="${index}" class="b3-list-item b3-list-item--narrow"><svg class="b3-list-item__graphic"><use xlink:href="#iconPlayOutline"></use></svg><span class="b3-list-item__text">${escapeHtml(name)}</span><span class="b3-list-item__meta">${revision.payload.defaultReviewMode === "reinforcement" ? window.siyuan.languages.flashcardReviewReinforcement : window.siyuan.languages.flashcardReviewNormal}</span></button></div>`;
}).join("")}
<div data-deck-empty role="status" class="ft__on-surface fn__none">${escapeHtml(window.siyuan.languages.flashcardNoDecksFound)}</div>
</div>
<div data-type="selectionOptions" class="card__v2-picker-options fn__none">
<label class="fn__flex"><span class="fn__flex-1">${window.siyuan.languages.flashcardSessionMode}</span><select data-type="reviewMode" class="b3-select"><option value="normal">${window.siyuan.languages.flashcardReviewNormal}</option><option value="reinforcement">${window.siyuan.languages.flashcardReviewReinforcement}</option></select></label>
<div data-type="modeTip" class="ft__on-surface"></div>
${flashcardV2ReviewOptionsHTML()}
${flashcardV2StudyOrderHTML()}
</div></div>
<div class="b3-dialog__action card__v2-picker-actions"><button data-type="pendingEdits" class="b3-button b3-button--outline">${window.siyuan.languages.flashcardPendingEdits}</button><button data-type="manage" class="b3-button b3-button--outline">${window.siyuan.languages.flashcardManageDecks}</button><button data-type="multiple" class="b3-button b3-button--outline" aria-pressed="false"${revisions.length === 0 ? " disabled" : ""}>${window.siyuan.languages.multiSelect}</button><button data-type="start" class="b3-button b3-button--text fn__none" disabled>${window.siyuan.languages.flashcardStudy}</button></div>`,
                });
                bindFlashcardDeckSearch(dialog.element);
                const checkboxes = [...dialog.element.querySelectorAll<HTMLInputElement>('[data-type="selectSet"]')];
                const mode = dialog.element.querySelector<HTMLSelectElement>('[data-type="reviewMode"]');
                const start = dialog.element.querySelector<HTMLButtonElement>('[data-type="start"]');
                const updateSelection = () => {
                    const count = checkboxes.filter((checkbox) => checkbox.checked).length;
                    start.disabled = count === 0;
                    start.textContent = `${window.siyuan.languages.flashcardStudy} (${count})`;
                    checkboxes.forEach((checkbox) => {
                        checkbox.parentElement.classList.toggle("b3-list-item--focus", checkbox.checked);
                        const button = checkbox.parentElement.querySelector("button");
                        button.querySelector(".b3-list-item__meta").classList.toggle("fn__none", multiple);
                        if (multiple) {
                            button.setAttribute("aria-pressed", String(checkbox.checked));
                        } else {
                            button.removeAttribute("aria-pressed");
                        }
                    });
                };
                dialog.element.addEventListener("change", updateSelection);
                const getReviewOptions = bindFlashcardV2ReviewOptions(dialog.element, mode);
                dialog.element.addEventListener("click", (event) => {
                    const target = (event.target as HTMLElement).closest<HTMLElement>("button[data-type]");
                    if (!target) {
                        return;
                    }
                    if (target.dataset.type === "multiple") {
                        multiple = !multiple;
                        target.setAttribute("aria-pressed", String(multiple));
                        checkboxes.forEach((checkbox) => checkbox.classList.toggle("fn__none", !multiple));
                        dialog.element.querySelector('[data-type="selectionOptions"]').classList.toggle("fn__none", !multiple);
                        start.classList.toggle("fn__none", !multiple);
                        updateSelection();
                        return;
                    }
                    if (multiple && ["review", "all"].includes(target.dataset.type)) {
                        if (target.dataset.type === "all") {
                            const checked = !checkboxes.every((checkbox) => checkbox.checked);
                            checkboxes.forEach((checkbox) => checkbox.checked = checked);
                        } else {
                            const checkbox = checkboxes[Number(target.dataset.index)];
                            checkbox.checked = !checkbox.checked;
                        }
                        updateSelection();
                        return;
                    }
                    if (target.dataset.type === "resume") {
                        next = () => resumePreviousFlashcardReview(app);
                    } else if (target.dataset.type === "pendingEdits") {
                        next = () => openFlashcardV2PendingEdits();
                    } else if (target.dataset.type === "manage") {
                        next = () => openFlashcardV2ReviewSets(app);
                    } else if (target.dataset.type === "all") {
                        next = () => startAllFlashcardV2Review(app);
                    } else if (target.dataset.type === "review") {
                        const revision = revisions[Number(target.dataset.index)];
                        const name = getFlashcardDeckDisplayName(revision.payload);
                        next = revision.payload.defaultReviewMode === "reinforcement" ?
                            () => openFlashcardV2ReviewSetSession(app, revision.entityID, name, "reinforcement") :
                            () => openFlashcardV2ReviewSession(app, revision.entityID, name, {reviewMode: "normal"});
                    } else if (target.dataset.type === "start") {
                        const selected = checkboxes.filter((checkbox) => checkbox.checked)
                            .map((checkbox) => revisions[Number(checkbox.dataset.index)]);
                        if (selected.length === 0) {
                            return;
                        }
                        const reviewOptions = getReviewOptions();
                        next = () => openFlashcardV2ReviewSession(app, "", selected.map((revision) => getFlashcardDeckDisplayName(revision.payload)).join(" / "), {
                            ...reviewOptions,
                            reviewSetIDs: selected.map((revision) => revision.entityID),
                        });
                    }
                    if (next) {
                        dialog.destroy();
                    }
                });
            });
        })().catch(error => console.error("Opening flashcard picker failed", error)).finally(releasePicker);
    }, {isCurrent: () => flashcardReviewPickerPending, cancelled: releasePicker, failed: releasePicker});
};

const showFlashcardV2ReviewSets = (app: App, owner?: {
    canOpen: () => boolean;
    onClose: (revisions: IFlashcardEntityRevision<IReviewSet>[], selectedID?: string) => void;
}) =>
        loadFlashcardDeckRevisions(revisions => {
            const lang = window.siyuan.languages;
            const summaries = new Map<string, IFlashcardReviewSetSummary | null>();
            let changed = false;
            let selectedID: string;
            const dialog = new Dialog({
                titleIcon: "iconDeck",
                title: window.siyuan.languages.flashcardManageDecks,
                destroyCallback: () => {
                    if (changed || selectedID) { owner?.onClose(revisions, selectedID); }
                },
                width: isMobile() ? "92vw" : "640px",
                height: "70vh",
                content: `<div class="b3-dialog__content card__v2-panel${owner ? " card__v2-panel--with-actions" : ""}">
<div class="card__v2-panel-toolbar">
    <input type="search" class="b3-text-field fn__flex-1" placeholder="${escapeAttr(window.siyuan.languages.flashcardSearchOrCreateDeck)}" aria-label="${escapeAttr(window.siyuan.languages.flashcardSearchOrCreateDeck)}">
    <button data-type="create" class="b3-button b3-button--text"><svg><use xlink:href="#iconAdd"></use></svg>${window.siyuan.languages.new}</button>
</div>
${window.siyuan.config.readonly ? "" : `<div class="card__v2-panel-toolbar card__v2-deck-selection">
    <label class="card__v2-checkbox"><input type="checkbox" data-type="selectAllDecks">${escapeHtml(lang.selectAll)}</label>
    <span data-deck-count class="fn__flex-1 ft__on-surface" role="status"></span>
    <button type="button" data-type="deleteDecks" class="b3-button b3-button--remove" disabled>${escapeHtml(lang.delete)}</button>
</div>`}
<span data-deck-empty role="status" class="ft__on-surface fn__none">${escapeHtml(window.siyuan.languages.flashcardNoDecksFound)}</span>
<ul class="b3-list b3-list--background fn__flex-1 card__v2-panel-list">${revisions.map((revision) => renderReviewSet(revision)).join("")}</ul>
</div>${owner ? `<div class="b3-dialog__action"><button type="button" data-type="closeDeckSettings" class="b3-button b3-button--cancel">${escapeHtml(window.siyuan.languages.close)}</button></div>` : ""}`,
            });
            const input = dialog.element.querySelector<HTMLInputElement>('input[type="search"]');
            const create = dialog.element.querySelector<HTMLButtonElement>('[data-type="create"]');
            const list = dialog.element.querySelector<HTMLElement>(".card__v2-panel-list");
            const refreshHandles = window.siyuan.config.readonly ? undefined : bindFlashcardReorder(list, (from, to) => {
                if (input.value.trim() || window.siyuan.config.readonly) { return; }
                const item = list.children[from];
                const target = list.children[to];
                if (from < to) {
                    target.after(item);
                } else {
                    target.before(item);
                }
                revisions.splice(to, 0, ...revisions.splice(from, 1));
                changed = true;
                const layout = {...window.siyuan.storage[Constants.LOCAL_FLASHCARD], deckOrder: revisions.map(entry => entry.entityID)};
                window.siyuan.storage[Constants.LOCAL_FLASHCARD] = layout;
                void setStorageVal(Constants.LOCAL_FLASHCARD, layout);
            });
            const selectAll = dialog.element.querySelector<HTMLInputElement>('[data-type="selectAllDecks"]');
            const remove = dialog.element.querySelector<HTMLButtonElement>('[data-type="deleteDecks"]');
            const count = dialog.element.querySelector<HTMLElement>("[data-deck-count]");
            const choices = () => list.querySelectorAll<HTMLInputElement>('[data-type="deckChoice"]');
            const updateSelection = () => {
                if (!selectAll) { return; }
                let visible = 0;
                let selected = 0;
                for (const choice of choices()) {
                    if (choice.closest(".fn__none")) {
                        choice.checked = false;
                        continue;
                    }
                    visible++;
                    if (choice.checked) { selected++; }
                }
                selectAll.disabled = !visible;
                selectAll.checked = visible > 0 && selected === visible;
                selectAll.indeterminate = selected > 0 && selected < visible;
                remove.disabled = !selected;
                count.textContent = selected ? lang.flashcardSelectedDecks.replace("${x}", selected.toLocaleString(window.siyuan.config.lang)) : "";
            };
            selectAll?.addEventListener("change", () => {
                for (const choice of choices()) { choice.checked = selectAll.checked; }
                updateSelection();
            });
            list.addEventListener("change", updateSelection);
            const filter = () => {
                const {exact} = filterFlashcardDecks(dialog.element, input.value);
                updateSelection();
                create.disabled = !input.value.trim() || exact || window.siyuan.config.readonly;
                refreshHandles?.(!!input.value.trim());
            };
            input.addEventListener("input", filter);
            filter();
            const refreshReviewSet = (revision: IFlashcardEntityRevision<IReviewSet>) => {
                const item = [...dialog.element.querySelectorAll<HTMLElement>(".b3-list-item")]
                    .find((element) => element.dataset.id === revision.entityID);
                if (item) {
                    const active = document.activeElement as HTMLElement;
                    const action = item.contains(active) ? active.dataset.type : undefined;
                    const checked = item.querySelector<HTMLInputElement>('[data-type="deckChoice"]')?.checked;
                    item.outerHTML = renderReviewSet(revision, summaries.get(revision.entityID), checked);
                    if (action) {
                        if (action === "reorder") { refreshHandles?.(!!input.value.trim()); }
                        const replacement = [...dialog.element.querySelectorAll<HTMLElement>(".b3-list-item")]
                            .find((element) => element.dataset.id === revision.entityID);
                        (replacement?.querySelector<HTMLElement>(`[data-type="${action}"]`) ??
                            replacement?.querySelector<HTMLElement>('[data-type="cards"]'))?.focus();
                    }
                }
            };
            const refreshReviewSetSummaries = (requested: typeof revisions) => {
                loadFlashcardV2ReviewSetSummaries(requested.map(revision => revision.entityID), (loaded) => {
                    requested.forEach(revision => {
                        if (!revisions.includes(revision) || !dialog.element.isConnected) { return; }
                        summaries.set(revision.entityID, Object.hasOwn(loaded, revision.entityID) ? loaded[revision.entityID] : null);
                        refreshReviewSet(revision);
                    });
                    filter();
                });
            };
            const onSave = (saved: IFlashcardEntityRevision<IReviewSet>) => {
                changed = true;
                const index = revisions.findIndex(deck => deck.entityID === saved.entityID);
                if (index < 0) {
                    revisions.unshift(saved);
                    dialog.element.querySelector(".b3-list").insertAdjacentHTML("afterbegin", renderReviewSet(saved));
                    input.value = "";
                } else {
                    revisions[index] = saved;
                    refreshReviewSet(saved);
                }
                filter();
                refreshReviewSetSummaries([saved]);
            };
            const deleteDeck = async (deck: IFlashcardEntityRevision<IReviewSet>) => {
                if (window.siyuan.config.readonly || !dialog.element.isConnected) { return false; }
                const resume = availableFlashcardV2ReviewResume();
                if (resume?.reviewSetID === deck.entityID) {
                    if (!await abandonFlashcardV2ReviewResume(app, resume)) { return false; }
                    clearFlashcardV2ReviewResume(resume.sessionID);
                }
                let removed = false;
                await fetchPost("/api/flashcard/deleteReviewSet", {
                    operationID: genUUID(),
                    reviewSetID: deck.entityID,
                    expectedRevisionID: deck.revisionID,
                    deletedAt: Date.now(),
                }, () => {
                    const index = revisions.indexOf(deck);
                    if (index >= 0) {
                        list.children[index].remove();
                        revisions.splice(index, 1);
                    }
                    summaries.delete(deck.entityID);
                    changed = true;
                    removed = true;
                });
                return removed;
            };
            const deleteDecks = (decks: typeof revisions) => {
                if (!decks.length || window.siyuan.config.readonly) { return; }
                const names = decks.map(deck => `<li>${escapeHtml(getFlashcardDeckDisplayName(deck.payload))}</li>`).join("");
                confirmDialog({
                    title: lang.deleteOpConfirm,
                    text: `${escapeHtml(lang.flashcardDeleteDecksTip)}<ul class="card__v2-deck-removals">${names}</ul>`,
                    isDelete: true,
                    confirm: async confirmation => {
                        const remaining = confirmation.element.querySelector(".card__v2-deck-removals");
                        try {
                            // 逐个校验卡包版本，失败后保留未完成的卡包供重试。
                            while (decks.length) {
                                if (!await deleteDeck(decks[0])) { return false; }
                                decks.shift();
                                remaining.firstElementChild.remove();
                            }
                            return true;
                        } finally {
                            filter();
                        }
                    },
                });
            };
            remove?.addEventListener("click", () => {
                const selected = new Set([...choices()].filter(choice => choice.checked)
                    .map(choice => choice.closest<HTMLElement>("[data-deck-name]").dataset.id));
                deleteDecks(revisions.filter(deck => selected.has(deck.entityID)));
            });
            dialog.element.addEventListener("click", (event) => {
                let target = event.target as HTMLElement;
                const actionTarget = target.closest("[data-type]");
                while (target && target !== dialog.element) {
                    const type = target.getAttribute("data-type");
                    if (type === "closeDeckSettings") {
                        dialog.destroy();
                        return;
                    }
                    if (type === "create") {
                        if (create.disabled) { return; }
                        openFlashcardV2ReviewSetEditor(undefined, onSave, input.value.trim());
                        return;
                    }
                    const item = target.closest(".b3-list-item") as HTMLElement;
                    if (type === "reviewSetConflict" && item) {
                        const button = target as HTMLButtonElement;
                        const reviewSetID = item.dataset.id;
                        button.disabled = true;
                        void openFlashcardV2Conflicts(() => {
                            if (!dialog.element.isConnected) { return; }
                            void fetchPost("/api/flashcard/getEntity", {entityType: "reviewSet", entityID: reviewSetID}, (latest) => {
                                const index = revisions.findIndex(revision => revision.entityID === reviewSetID);
                                if (index < 0 || !dialog.element.isConnected) { return; }
                                changed = true;
                                if (!latest.data.found || latest.data.revision.deleted) {
                                    revisions.splice(index, 1);
                                    summaries.delete(reviewSetID);
                                    item.remove();
                                    filter();
                                    return;
                                }
                                const revision = readFlashcardV2Revision(latest.data.revision, isFlashcardReviewSet);
                                revisions[index] = revision;
                                refreshReviewSetSummaries([revision]);
                            });
                        }, reviewSetID).finally(() => { button.disabled = false; });
                        return;
                    }
                    if (type === "edit" && item) {
                        const index = revisions.findIndex((entry) => entry.entityID === item.dataset.id);
                        if (index >= 0) {
                            openFlashcardV2ReviewSetEditor(revisions[index], onSave);
                        }
                        return;
                    }
                    if (type === "statistics" && item) {
                        openFlashcardV2Statistics(item.dataset.id);
                        return;
                    }
                    if (type === "review" && item) {
                        openFlashcardV2ReviewSetSession(app, item.dataset.id,
                            item.querySelector(".b3-list-item__text").textContent,
                            item.dataset.reviewMode as "normal" | "reinforcement");
                        return;
                    }
                    if (type === "delete" && item) {
                        deleteDecks(revisions.filter(deck => deck.entityID === item.dataset.id));
                        return;
                    }
                    if (item && (type === "cards" || (!type && !actionTarget))) {
                        if (owner) {
                            selectedID = item.dataset.id;
                            dialog.destroy();
                            return;
                        }
                        void openFlashcardManagement(item.dataset.id, item.querySelector(".b3-list-item__text").textContent, `pack:${item.dataset.id}`)
                            .then(tab => {
                                if (tab && dialog.element.isConnected) { dialog.destroy(); }
                            });
                        return;
                    }
                    target = target.parentElement;
                }
            });
            for (let offset = 0; offset < revisions.length; offset += 1000) {
                refreshReviewSetSummaries(revisions.slice(offset, offset + 1000));
            }
        }, owner?.canOpen);

export const openFlashcardV2ReviewSets = (app: App) => {
    ensureFlashcardV2(() => { void showFlashcardV2ReviewSets(app); });
};

export const openFlashcardV2BasicSource = (blockIDs: string[]) => {
    if (blockIDs.length < 2) {
        return;
    }
    ensureFlashcardV2(() => {
        void fetchPost("/api/flashcard/listEntities", {
            entityType: "reviewSet",
            options: {limit: 1000, offset: 0},
        }, (response) => {
            const revisions = sortFlashcardDecks(response.data.entities.map((revision) => readFlashcardV2Revision(revision, isFlashcardReviewSet)));
            let committed = false;
            const dialog = new Dialog({
                titleIcon: "iconRiffCard",
                title: window.siyuan.languages.flashcardQA,
                width: isMobile() ? "92vw" : "520px",
                beforeClose: () => committed || dialog.element.getAttribute("aria-busy") !== "true",
                content: `<div class="b3-dialog__content card__v2-basic card__v2-form">
<label class="b3-label b3-label--inner card__v2-basic-field">
    <div class="b3-label__text">${window.siyuan.languages.flashcardDirectionSettings}</div>
    <select data-type="direction" class="b3-select fn__block">
        <option value="forward">${window.siyuan.languages.flashcardDirectionForward}</option>
        <option value="reverse">${window.siyuan.languages.flashcardDirectionReverse}</option>
        <option value="bidirectional">${window.siyuan.languages.flashcardDirectionBidirectional}</option>
        <option value="closed">${window.siyuan.languages.flashcardDirectionClosed}</option>
    </select>
</label>
<label class="b3-label b3-label--inner card__v2-basic-field">
    <div class="b3-label__text">${window.siyuan.languages.flashcardReviewSet}</div>
    <select data-type="reviewSets" class="b3-select fn__block" multiple size="${Math.min(6, Math.max(2, revisions.length))}">
        ${revisions.map((revision) => `<option value="${escapeAttr(revision.entityID)}">${escapeHtml(getFlashcardDeckDisplayName(revision.payload))}</option>`).join("")}
    </select>
</label>
</div>
<div class="b3-dialog__action">
    <button class="b3-button b3-button--cancel">${window.siyuan.languages.cancel}</button><div class="fn__space"></div>
    <button class="b3-button b3-button--text">${window.siyuan.languages.confirm}</button>
</div>`,
            });
            const sourceID = genUUID();
            const operationFor = createFlashcardV2Operation();
            const reviewSets = dialog.element.querySelector<HTMLSelectElement>('[data-type="reviewSets"]');
            enhanceFlashcardV2MultiSelect(reviewSets);
            const buttons = dialog.element.querySelectorAll(".b3-dialog__action .b3-button");
            buttons[0].addEventListener("click", () => dialog.destroy());
            buttons[1].addEventListener("click", () => {
                const direction = (dialog.element.querySelector('[data-type="direction"]') as HTMLSelectElement).value;
                const payload = {
                    sourceID,
                    blockIDs,
                    direction,
                    reviewSetIDs: [...reviewSets.selectedOptions].map((option) => option.value),
                };
                const operation = operationFor(payload);
                void submitFlashcardV2Form(dialog.element, async () => {
                    let saved = false;
                    await fetchPost("/api/flashcard/createBasicSource", {
                        ...payload, operationID: operation.operationID, createdAt: operation.changedAt,
                    }, () => {
                        saved = true;
                        committed = true;
                        if (direction !== "closed") {
                            blockIDs.forEach(id => markFlashcardV2SourceBlock(id));
                        }
                        dialog.destroy();
                    });
                    return saved;
                });
            });
        });
    });
};

type TFlashcardV2ImageShapeType = "rectangle" | "ellipse" | "polygon";

interface IFlashcardV2ImagePoint {
    x: number;
    y: number;
}

interface IFlashcardV2ImageShape {
    id: string;
    groupID: string;
    type: TFlashcardV2ImageShapeType;
    label?: string;
    answer?: string;
    explanationBlockID?: string;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    points?: IFlashcardV2ImagePoint[];
}

interface IFlashcardV2ImageEditor {
    getConfig: () => {
        assetID: string;
        shapes: Array<Omit<IFlashcardV2ImageShape, "groupID">>;
        groups: Array<{ id: string, shapeIDs: string[], displayOrder: number, visibleRegion?: IFlashcardV2ImageRegion,
            stepOrder?: string[] }>;
        frontMode: string;
    };
    hasShapes: () => boolean;
    hasChanges: () => boolean;
    changeImage: (asset: string, available: () => boolean) => Promise<boolean>;
    groupSuspensions: () => ReadonlyMap<string, boolean>;
    loadSuspensions: (groups: ReadonlyMap<string, {suspended: boolean}>) => void;
    redraw: () => void;
    destroy: () => void;
}

interface IFlashcardV2AdvancedGenerationConfig {
    assetID?: string;
    occlusions?: Array<{ id: string, groupIDs: string[], displayOrder: number }>;
    groups?: Array<{ id: string, displayOrder: number, shapeIDs?: string[], visibleRegion?: IFlashcardV2ImageRegion,
        stepOrder?: string[] }>;
    steps?: Array<{ id: string, displayOrder: number, occlusionIDs: string[] }>;
    shapes?: Array<Omit<IFlashcardV2ImageShape, "groupID">>;
    frontMode?: string;
    mode?: string;
    options?: Array<{ id: string, displayOrder: number }>;
    correctOptionIDs?: string[];
    randomize?: boolean;
    distractorQuery?: IFlashcardQueryAST;
    dynamicDistractorCount?: number;
    revealMode?: string;
    caseSensitive?: boolean;
    ignoreDiacritics?: boolean;
    fuzzyMaxDistance?: number;
    fuzzyMaxRatio?: number;
    trimWhitespace?: boolean;
    collapseWhitespace?: boolean;
}

const isFlashcardV2GenerationRule = (value: unknown): value is {mode: string} => isFlashcardV2Object(value) &&
    typeof value.mode === "string";

const isFlashcardV2AdvancedGenerationConfig = (value: unknown): value is IFlashcardV2AdvancedGenerationConfig => {
    if (!isFlashcardV2Object(value)) {
        return false;
    }
    const optionalList = (items: unknown, valid: (item: unknown) => boolean) =>
        items === undefined || Array.isArray(items) && items.every(valid);
    const orderedItem = (item: unknown): item is {id: string, displayOrder: number} => isFlashcardV2Object(item) &&
        typeof item.id === "string" && typeof item.displayOrder === "number";
    if (!optionalList(value.occlusions, (item) => orderedItem(item) && "groupIDs" in item && isFlashcardV2Strings(item.groupIDs)) ||
        !optionalList(value.groups, (item) => orderedItem(item) &&
            (!("shapeIDs" in item) || isFlashcardV2Strings(item.shapeIDs)) &&
            (!("stepOrder" in item) || item.stepOrder == null || isFlashcardV2Strings(item.stepOrder)) &&
            (!("visibleRegion" in item) || item.visibleRegion == null || isFlashcardV2ImageRegion(item.visibleRegion))) ||
        !optionalList(value.steps, (item) => orderedItem(item) && "occlusionIDs" in item && isFlashcardV2Strings(item.occlusionIDs)) ||
        !optionalList(value.options, orderedItem)) {
        return false;
    }
    if (!optionalList(value.shapes, (item) => isFlashcardV2Object(item) && typeof item.id === "string" &&
        ["rectangle", "ellipse", "polygon"].includes(String(item.type)) &&
        [item.label, item.answer, item.explanationBlockID].every(field => field === undefined || typeof field === "string") &&
        [item.x, item.y, item.width, item.height].every((number) => number === undefined || typeof number === "number") &&
        optionalList(item.points, (point) => isFlashcardV2Object(point) &&
            typeof point.x === "number" && typeof point.y === "number"))) {
        return false;
    }
    return [value.assetID, value.frontMode, value.mode, value.revealMode].every((item) => item === undefined || typeof item === "string") &&
        [value.randomize, value.caseSensitive, value.ignoreDiacritics, value.trimWhitespace, value.collapseWhitespace]
            .every((item) => item === undefined || typeof item === "boolean") &&
        [value.dynamicDistractorCount, value.fuzzyMaxDistance, value.fuzzyMaxRatio]
            .every((item) => item === undefined || typeof item === "number") &&
        (value.correctOptionIDs === undefined || isFlashcardV2Strings(value.correctOptionIDs)) &&
        (value.distractorQuery === undefined || isFlashcardQuery(value.distractorQuery));
};

interface IFlashcardV2AdvancedEdit {
    sourceID: string;
    expectedRevisionID: string;
    sourceType: string;
    generationConfig: IFlashcardV2AdvancedGenerationConfig;
    references: Array<{ entityID: string, role: string, sort: number }>;
    modeHint?: string;
    quickMarkReview?: "together" | "individual";
}

interface IFlashcardV2AdvancedCandidate {
    edit: IFlashcardV2AdvancedEdit;
    updatedAt: number;
}

interface IFlashcardV2AdvancedRenderModel {
    schema?: {builtinType?: string};
    source: {sourceType: string, generationConfig: unknown};
    card: {variantData?: unknown};
    references: Array<{entityType: string, entityID: string, role: string, sort: number}>;
    template: {generationRule: {mode: string}};
}

const flashcardV2AdvancedEditMode = (edit?: IFlashcardV2AdvancedEdit) => {
    if (!edit) {
        return "cloze";
    }
    const config = edit.generationConfig;
    switch (edit.sourceType) {
        case "ordered":
            return edit.modeHint === "orderedCards" ? "orderedCards" : "orderedSingle";
        case "image-occlusion":
            return "imageOcclusion";
        case "choice":
            return config.mode === "multiple" ? "choiceMultiple" : "choiceSingle";
        case "multi-line":
            return config.revealMode === "steps" ? "multiLineSteps" : "multiLineAll";
        case "typed-answer":
            return "typedAnswer";
        default:
            return "cloze";
    }
};

const flashcardV2AdvancedModeLabel = (edit: IFlashcardV2AdvancedEdit) => {
    if (edit.sourceType === "block") {
        return window.siyuan.languages.flashcardBlockCard;
    }
    const labels: Record<string, string> = {
        cloze: window.siyuan.languages.flashcardClozeCards,
        orderedSingle: window.siyuan.languages.flashcardOrderedSingle,
        orderedCards: window.siyuan.languages.flashcardOrderedCards,
        imageOcclusion: window.siyuan.languages.flashcardImageOcclusion,
        choiceSingle: window.siyuan.languages.flashcardChoiceSingle,
        choiceMultiple: window.siyuan.languages.flashcardChoiceMultiple,
        multiLineAll: window.siyuan.languages.flashcardMultiLineAll,
        multiLineSteps: window.siyuan.languages.flashcardMultiLineSteps,
        typedAnswer: window.siyuan.languages.flashcardTypedAnswer,
    };
    return labels[flashcardV2AdvancedEditMode(edit)] || edit.sourceType;
};

const fetchFlashcardV2Data = <T>(url: string, data: unknown) => new Promise<T | undefined>((resolve) => {
    let completed = false;
    fetchPost(url, data, (response) => {
        completed = true;
        resolve(response.data as T);
    }).finally(() => {
        if (!completed) {
            resolve(undefined);
        }
    });
});

const getMarkReviewMode = (variantData: unknown) => {
    if (isFlashcardV2Object(variantData) && (variantData.reviewMode === "together" || variantData.reviewMode === "individual")) {
        return variantData.reviewMode;
    }
};

const confirmMarkReview = async (sourceID: string, blockID: string, mode: "together" | "individual",
    label: string, isCurrent: () => boolean, refreshed: () => void) => {
    const lang = window.siyuan.languages;
    const canChange = () => isCurrent() && !window.siyuan.config.readonly;
    if (!canChange()) { return; }
    const request = {sourceID, blockID, mode, updatedAt: Date.now()};
    const preview = await fetchFlashcardV2Data<FlashcardMarkReviewResult>("/api/flashcard/changeMarkReview", request);
    if (!preview || !canChange()) { return; }
    if (!preview.confirmation) {
        showMessage(lang.flashcardMarkReviewUnavailable);
        return;
    }
    confirmDialog({
        titleIcon: "iconRiffCard",
        title: label, confirmLabel: lang.confirm,
        text: escapeHtml(lang.flashcardMarkReviewImpact.replace("${kept}", String(preview.kept))
            .replace("${created}", String(preview.created)).replace("${retired}", String(preview.retired))),
        confirm: async () => {
            if (!canChange()) { return; }
            const result = await fetchFlashcardV2Data<FlashcardMarkReviewResult>("/api/flashcard/changeMarkReview",
                {...request, confirmation: preview.confirmation});
            if (result?.applied) { refreshed(); }
        },
    });
};

const markReviewMenu = (sourceID: string, blockID: string, isCurrent: () => boolean, refreshed: () => void,
    variantData?: unknown): IMenu => {
    const lang = window.siyuan.languages;
    const currentMode = getMarkReviewMode(variantData);
    return {
        label: lang.flashcardMarkReview, icon: "iconSettings",
        submenu: (["together", "individual"] as const).map(mode => {
            const label = mode === "together" ? lang.flashcardMarksTogether : lang.flashcardMarksIndividually;
            return {label, checked: currentMode === mode,
                click: () => confirmMarkReview(sourceID, blockID, mode, label, isCurrent, refreshed)};
        }),
    };
};

const advancedSourceTypes = ["cloze", "ordered", "image-occlusion", "choice", "multi-line", "typed-answer"];

const loadFlashcardV2AdvancedCandidate = async (card: IFlashcardSearchResult): Promise<IFlashcardV2AdvancedCandidate | undefined> => {
    const [model, entity] = await Promise.all([
        fetchFlashcardV2Data<IFlashcardV2AdvancedRenderModel>("/api/flashcard/getRenderModel", {cardID: card.card.id}),
        fetchFlashcardV2Data<{found: boolean, revision: IFlashcardEntityRevision<unknown>}>(
            "/api/flashcard/getEntity", {entityType: "cardSource", entityID: card.card.sourceID}),
    ]);
    if (!model || !entity?.found) {
        return;
    }
    const quick = model.source.sourceType === "block" && model.schema?.builtinType === "block-flashcard";
    const config = model.source.generationConfig;
    if (!quick && (model.source.sourceType === "block" || !isFlashcardV2AdvancedGenerationConfig(config))) {
        return;
    }
    const references = model.references.filter((reference) => reference.entityType === "block")
        .sort((left, right) => left.sort - right.sort);
    if (quick && (references.length !== 1 || references[0].role !== "content")) {
        return;
    }
    return {
        edit: {
            sourceID: card.card.sourceID,
            expectedRevisionID: entity.revision.revisionID,
            sourceType: model.source.sourceType,
            generationConfig: isFlashcardV2AdvancedGenerationConfig(config) ? config : {},
            references,
            modeHint: model.template.generationRule.mode,
            quickMarkReview: quick ? getMarkReviewMode(model.card?.variantData) : undefined,
        },
        updatedAt: entity.revision.updatedAt,
    };
};

const openFlashcardV2ExistingQuickSource = async (card: IFlashcardSearchResult, isCurrent: () => boolean, refreshed?: () => void) => {
    const candidate = await loadFlashcardV2AdvancedCandidate(card);
    if (candidate && isCurrent() && !window.siyuan.config.readonly) {
        await openFlashcardV2QuickSourceEditor(candidate.edit, refreshed, isCurrent);
    }
};

const quickSourceReviewOptions = (block: Element | null, currentMode: IFlashcardV2AdvancedEdit["quickMarkReview"], markEnabled: boolean) => {
    const paragraph = block?.getAttribute("data-type") === "NodeParagraph";
    const textBlock = paragraph || block?.getAttribute("data-type") === "NodeHeading";
    const editableMarks = textBlock && Boolean(block?.querySelector('span[data-type~="mark"]'));
    return {
        editableMarks,
        currentMode: currentMode ?? (paragraph && editableMarks && markEnabled ? "together" : undefined),
        readsOriginal: paragraph && (!editableMarks || !markEnabled),
    };
};

const openFlashcardV2QuickSourceEditor = async (edit: IFlashcardV2AdvancedEdit, refreshed?: () => void,
    isCurrent = () => true) => {
    const blockID = edit.references[0]?.entityID;
    if (!blockID || window.siyuan.config.readonly) { return; }
    const data = await fetchFlashcardV2Data<{dom: string}>("/api/block/getBlockDOM", {id: blockID});
    if (!data?.dom || !isCurrent() || window.siyuan.config.readonly) { return; }
    const snapshot = document.createElement("template");
    snapshot.innerHTML = window.DOMPurify.sanitize(data.dom);
    const block = snapshot.content.querySelector(`[data-node-id="${CSS.escape(blockID)}"]`);
    const lang = window.siyuan.languages;
    const {currentMode, editableMarks, readsOriginal} = quickSourceReviewOptions(block, edit.quickMarkReview,
        window.siyuan.config.flashcard.mark);
    const automatic = readsOriginal ? lang.flashcardQuickReadOriginal : lang.flashcardQuickAutomatic;
    const modes = editableMarks ? [
        {mode: "together" as const, label: lang.flashcardMarksTogether},
        {mode: "individual" as const, label: lang.flashcardMarksIndividually},
    ] : edit.quickMarkReview ? [{mode: "together" as const, label: automatic}] : [];
    const currentLabel = currentMode === "together" ? lang.flashcardMarksTogether :
        currentMode === "individual" ? lang.flashcardMarksIndividually : automatic;
    const fieldID = genUUID();
    const dialog = new Dialog({
        titleIcon: "iconSettings",
        title: `${lang.configGroupAdvanced} - ${lang.flashcardBlockCard}`,
        width: isMobile() ? "92vw" : "520px",
        content: `<div class="b3-dialog__content card__v2-form">
<div class="fn__flex-center">
${modes.length ? `<label for="${fieldID}">${escapeHtml(lang.flashcardQuickReviewMode)}</label>` :
        `<span>${escapeHtml(lang.flashcardQuickReviewMode)}</span>`}
<span class="fn__space"></span>
${modes.length ? `<select id="${fieldID}" class="b3-select fn__flex-1">
<option value="" selected>${escapeHtml(currentLabel)}</option>
${modes.filter(({mode}) => !editableMarks || mode !== currentMode).map(({mode, label}) =>
        `<option value="${mode}">${escapeHtml(label)}</option>`).join("")}</select>` : escapeHtml(currentLabel)}
</div></div><div class="b3-dialog__action">
<button class="b3-button b3-button--cancel">${escapeHtml(modes.length ? lang.cancel : lang.close)}</button>
${modes.length ? `<button class="b3-button b3-button--text" data-type="save" disabled>${escapeHtml(lang.save)}</button>` : ""}</div>`,
    });
    dialog.element.querySelector(".b3-button--cancel").addEventListener("click", () => dialog.destroy());
    const select = dialog.element.querySelector<HTMLSelectElement>("select");
    const save = dialog.element.querySelector<HTMLButtonElement>('[data-type="save"]');
    if (!select || !save) { return; }
    select.addEventListener("change", () => { save.disabled = !select.value; });
    save.addEventListener("click", () => {
        const selected = modes.find(({mode}) => mode === select.value);
        if (!selected || save.disabled) { return; }
        save.disabled = select.disabled = true;
        void confirmMarkReview(edit.sourceID, blockID, selected.mode, selected.label,
            () => isCurrent() && dialog.element.isConnected && dialog.element.dataset.dialogClosing !== "true", () => {
                dialog.destroy();
                void refreshFlashcardV2Badges();
                if (isCurrent()) { refreshed?.(); }
            }).finally(() => {
                select.disabled = false;
                save.disabled = !select.value;
            });
    });
};

const loadFlashcardV2AdvancedCandidates = async (blockIDs: string[], sourceType?: "image-occlusion" | "cloze",
    activeCardsOnly = false) => {
    const queryData = await fetchFlashcardV2Data<{cards: IFlashcardSearchResult[]}>("/api/flashcard/queryCards", {
        query: {
            version: 1,
            root: {
                operator: "and",
                children: [
                    {operator: "predicate", field: "blockID", comparator: "equal", value: blockIDs[0]},
                    {operator: "predicate", field: "sourceType", comparator: "in",
                        value: sourceType ? [sourceType] : blockIDs.length === 1 ? ["block", ...advancedSourceTypes] : advancedSourceTypes},
                ],
            },
        },
        options: {
            now: Date.now(),
            includeInactive: !activeCardsOnly,
            includeSuspended: true,
            includeBuried: true,
            includePaused: true,
            groupBySource: true,
            limit: 1000,
            offset: 0,
        },
    });
    if (sourceType && !queryData) {
        return;
    }
    const cardBySource = new Map<string, IFlashcardSearchResult>();
    (queryData?.cards || []).forEach((card) => {
        if (card.sourceStatus === "active" && !cardBySource.has(card.card.sourceID)) {
            cardBySource.set(card.card.sourceID, card);
        }
    });
    const candidates = await Promise.all([...cardBySource.values()].map(loadFlashcardV2AdvancedCandidate));
    if (sourceType && candidates.some(candidate => !candidate)) {
        return;
    }
    return candidates.filter(candidate => candidate?.edit.references.length === blockIDs.length &&
        candidate.edit.references.every((reference, index) => reference.entityID === blockIDs[index]))
        .sort((left, right) => right.updatedAt - left.updatedAt);
};

export const loadFlashcardV2ImageCandidates = async (blockID: string, asset: string) => {
    const candidates = await loadFlashcardV2AdvancedCandidates([blockID], "image-occlusion");
    return candidates?.filter(({edit}) => edit.sourceType === "image-occlusion" && edit.generationConfig.assetID === asset);
};

const flashcardV2ImageSource = (blockID: string, dom: string, selectedAsset?: string) => {
    const template = document.createElement("template");
    template.innerHTML = window.DOMPurify.sanitize(dom, {
        FORBID_TAGS: ["script", "style", "iframe", "frame", "frameset", "object", "embed"],
    });
    const assets = [...template.content.querySelectorAll("img")].map(image =>
        image.getAttribute("data-src") || image.getAttribute("src") || "");
    const assetID = selectedAsset ? assets.find(asset => asset === selectedAsset) : assets[0];
    if (!assetID || /^(?:javascript|data|blob):/i.test(assetID)) {
        return;
    }
    return {assetID, blockID};
};

const flashcardV2BlockText = (blockID: string, dom: string) => {
    const template = document.createElement("template");
    template.innerHTML = window.DOMPurify.sanitize(dom, {
        FORBID_TAGS: ["script", "style", "iframe", "frame", "frameset", "object", "embed"],
    });
    const formula = template.content.firstElementChild?.matches('[data-type="NodeMathBlock"]') ?
        template.content.firstElementChild.getAttribute("data-content") : "";
    const text = (formula || template.content.textContent)?.replace(/\s+/g, " ").trim();
    return text || blockID;
};

const bindFlashcardV2ImageEditor = (element: Element, assetID: string,
    onChange: (hasShapes: boolean) => void, initial?: IFlashcardV2AdvancedEdit["generationConfig"], sourceBlockID?: string): IFlashcardV2ImageEditor => {
    const image = element.querySelector("img") as HTMLImageElement;
    const canvas = element.querySelector("canvas") as HTMLCanvasElement;
    const viewport = element.querySelector<HTMLElement>(".card__v2-image-viewport");
    const context = canvas.getContext("2d");
    const labelField = element.querySelector<HTMLElement>('[data-type="imageMaskLabelField"]');
    const labelInput = labelField.querySelector("input");
    const answerInput = labelField.querySelector<HTMLInputElement>('[data-type="imageMaskAnswer"]');
    const explanationSearch = labelField.querySelector<HTMLButtonElement>('[data-type="searchImageExplanation"]');
    const explanationUnlink = labelField.querySelector<HTMLButtonElement>('[data-type="unlinkImageExplanation"]');
    const explanationSummary = labelField.querySelector<HTMLElement>('[data-type="imageExplanationSummary"]');
    const explanationSummaries = new Map<string, string>();
    let editingField = false;
    let activeTool = "rectangle";
    const tools = element.querySelectorAll<HTMLButtonElement>("[data-image-tool]");
    const drawingTools = element.querySelector<HTMLButtonElement>('[data-type="imageDrawingTools"]');
    const groupLocations = element.querySelector<HTMLElement>('[data-type="imageGroupLocations"]');
    const selectionTools = element.querySelector<HTMLElement>(".card__v2-image-selection-tools");
    const maskControls = element.querySelector<HTMLElement>(".card__v2-image-mask-controls");
    const maskBadges = new Map<string, {badge: HTMLElement, checkbox: HTMLInputElement}>();
    const imageDialog = element.closest<HTMLElement>(".card__v2-advanced-dialog");
    const groupSelect = element.querySelector('[data-type="imageGroup"]') as HTMLSelectElement;
    const frontMode = element.querySelector<HTMLInputElement>('[data-type="imageFrontMode"]');
    const polygonButton = element.querySelector('[data-type="finishPolygon"]') as HTMLButtonElement;
    const undoButton = element.querySelector('[data-type="undoImageShape"]') as HTMLButtonElement;
    const deleteButton = element.querySelector<HTMLButtonElement>('[data-type="deleteImageShape"]');
    const mergeButton = element.querySelector<HTMLButtonElement>('[data-type="mergeImageShapes"]');
    const splitButton = element.querySelector<HTMLButtonElement>('[data-type="splitImageShapes"]');
    const drawRegionButton = element.querySelector<HTMLButtonElement>('[data-type="drawImageRegion"]');
    const resetRegionButton = element.querySelector<HTMLButtonElement>('[data-type="resetImageRegion"]');
    const recognizeButton = element.querySelector<HTMLButtonElement>('[data-type="recognizeImageMasks"]');
    const recognizeAnswers = element.querySelector<HTMLInputElement>('[data-type="recognizeImageAnswers"]');
    const pauseSelected = element.querySelector<HTMLButtonElement>('[data-type="pauseImageGroups"]');
    const resumeSelected = element.querySelector<HTMLButtonElement>('[data-type="resumeImageGroups"]');
    const pauseAll = element.querySelector<HTMLButtonElement>('[data-type="pauseAllImageGroups"]');
    const resumeAll = element.querySelector<HTMLButtonElement>('[data-type="resumeAllImageGroups"]');
    const initialSuspensions = new Map<string, boolean>();
    const suspensionChanges = new Map<string, boolean>();
    let suspensionReady = !initial;
    let currentAsset = assetID;
    const recognition = new AbortController();
    const orderField = element.querySelector<HTMLElement>('[data-type="imageStepOrder"]');
    const orderToggle = orderField.querySelector<HTMLInputElement>("input");
    const orderUp = orderField.querySelector<HTMLButtonElement>('[data-type="imageStepUp"]');
    const orderDown = orderField.querySelector<HTMLButtonElement>('[data-type="imageStepDown"]');
    const stepNumber = orderField.querySelector<HTMLElement>('[data-type="imageStepNumber"]');
    const zoomIn = element.querySelector<HTMLButtonElement>('[data-type="zoomImageIn"]');
    const zoomOut = element.querySelector<HTMLButtonElement>('[data-type="zoomImageOut"]');
    const zoomReset = element.querySelector<HTMLButtonElement>('[data-type="resetImageZoom"]');
    const originalButton = element.querySelector<HTMLButtonElement>('[data-type="actualImageSize"]');
    const fullscreenButton = element.querySelector<HTMLButtonElement>('[data-type="fullscreenImageEditor"]');
    const shapes: IFlashcardV2ImageShape[] = [];
    const groupOrder: string[] = [];
    const regions = new Map<string, IFlashcardV2ImageRegion>();
    const orders = new Map<string, string[]>();
    const history: {shapes: IFlashcardV2ImageShape[], groups: string[], regions: typeof regions, orders: typeof orders,
        suspensions: typeof suspensionChanges, asset: string}[] = [];
    let zoom = 1;
    let spaceHeld = false;
    let pointerID: number | undefined;
    let selected = -1;
    const selectedIDs = new Set<string>();
    type Handle = {x: number, y: number, horizontal: number, vertical: number, rotate?: boolean};
    let editDrag: {origin: IFlashcardV2ImagePoint, shape: IFlashcardV2ImageShape, handle?: Handle,
        draft?: IFlashcardV2ImageShape} | undefined;
    let pan: {x: number, y: number, left: number, top: number} | undefined;
    let start: IFlashcardV2ImagePoint | undefined;
    let current: IFlashcardV2ImagePoint | undefined;
    let boxSelecting = false;
    let clickedShape = -1;
    let extendSelection = false;
    let drawRegionFor: string | undefined;
    let polygon: IFlashcardV2ImagePoint[] = [];
    let touchPolygonPoint: number | undefined;
    let destroyed = false;
    if (initial?.groups && initial?.shapes) {
        [...initial.groups].sort((left, right) => left.displayOrder - right.displayOrder).forEach((group) => {
            groupOrder.push(group.id);
            if (group.visibleRegion) {
                regions.set(group.id, group.visibleRegion);
            }
            if (group.stepOrder?.length > 1) {
                orders.set(group.id, group.stepOrder);
            }
            group.shapeIDs?.forEach((shapeID) => {
                const shape = initial.shapes.find((item) => item.id === shapeID);
                if (shape) {
                    // 内核可能省略值为 0 的 x/y，编辑时仍按图片边缘定位。
                    const geometry = shape.type === "rectangle" || shape.type === "ellipse" ? {
                        x: shape.x === undefined ? 0 : shape.x,
                        y: shape.y === undefined ? 0 : shape.y,
                    } : {};
                    shapes.push({...shape, ...geometry, groupID: group.id});
                }
            });
        });
    }
    const preferredMode = initial ? initial.frontMode : window.siyuan.config.flashcard.showOtherImageMasks ? "hideCurrent" : "hideAllAnswerOne";
    frontMode.checked = preferredMode !== "hideCurrent";
    const originallyHideOther = frontMode.checked;

    const point = (event: PointerEvent) => {
        const rect = canvas.getBoundingClientRect();
        return {
            x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
            y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
        };
    };
    const bounds = (shape: IFlashcardV2ImageShape) => {
        if (shape.type !== "polygon") {
            return {x: shape.x, y: shape.y, width: shape.width, height: shape.height};
        }
        const xs = shape.points.map(({x}) => x);
        const ys = shape.points.map(({y}) => y);
        const x = Math.min(...xs);
        const y = Math.min(...ys);
        return {x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y};
    };
    const dragBounds = () => ({
        x: Math.min(start.x, current.x), y: Math.min(start.y, current.y),
        width: Math.abs(start.x - current.x), height: Math.abs(start.y - current.y),
    });
    const fitRegionToShape = (shape: IFlashcardV2ImageShape) => {
        const region = regions.get(shape.groupID);
        if (region) {
            regions.set(shape.groupID, extendFlashcardV2ImageRegion(region, bounds(shape)));
        }
    };
    const handles = (box: ReturnType<typeof bounds>, width: number, height: number): Handle[] => {
        const controls: Handle[] = [{x: box.x + box.width / 2,
            y: Math.max(10 / height, box.y - 22 / height), horizontal: 0, vertical: 0, rotate: true}];
        for (const horizontal of [-1, 0, 1]) {
            for (const vertical of [-1, 0, 1]) {
                if (horizontal || vertical) {
                    controls.push({horizontal, vertical, x: box.x + (horizontal + 1) * box.width / 2,
                        y: box.y + (vertical + 1) * box.height / 2});
                }
            }
        }
        return width < 18 || height < 18 ? [] : controls;
    };
    const rotateShape = (shape: IFlashcardV2ImageShape, origin: IFlashcardV2ImagePoint, current: IFlashcardV2ImagePoint) => {
        const box = bounds(shape);
        const rect = canvas.getBoundingClientRect();
        const x = box.x + box.width / 2;
        const y = box.y + box.height / 2;
        const angle = (point: IFlashcardV2ImagePoint) => Math.atan2((point.y - y) * rect.height, (point.x - x) * rect.width);
        const delta = angle(current) - angle(origin);
        if (Math.abs(Math.sin(delta)) < .001 && Math.cos(delta) > 0) {
            return;
        }
        let points = shape.points;
        if (shape.type === "rectangle") {
            points = [{x: box.x, y: box.y}, {x: box.x + box.width, y: box.y},
                {x: box.x + box.width, y: box.y + box.height}, {x: box.x, y: box.y + box.height}];
        } else if (shape.type === "ellipse") {
            points = Array.from({length: 32}, (_, index) => {
                const theta = index * Math.PI / 16;
                return {x: x + Math.cos(theta) * box.width / 2, y: y + Math.sin(theta) * box.height / 2};
            });
        }
        const cos = Math.cos(delta);
        const sin = Math.sin(delta);
        const rotated = points.map(point => {
            const dx = (point.x - x) * rect.width;
            const dy = (point.y - y) * rect.height;
            return {x: (dx * cos - dy * sin) / rect.width, y: (dx * sin + dy * cos) / rect.height};
        });
        const xs = rotated.map(point => point.x);
        const ys = rotated.map(point => point.y);
        const minX = Math.min(...xs);
        const minY = Math.min(...ys);
        const maxX = Math.max(...xs);
        const maxY = Math.max(...ys);
        const factor = Math.min(1, 1 / (maxX - minX), 1 / (maxY - minY));
        const centerX = Math.max(-minX * factor, Math.min(1 - maxX * factor, x));
        const centerY = Math.max(-minY * factor, Math.min(1 - maxY * factor, y));
        return {id: shape.id, groupID: shape.groupID, label: shape.label, answer: shape.answer,
            explanationBlockID: shape.explanationBlockID, type: "polygon" as const,
            points: rotated.map(point => ({x: point.x * factor + centerX, y: point.y * factor + centerY}))};
    };
    const contains = (shape: IFlashcardV2ImageShape, point: IFlashcardV2ImagePoint) => {
        const {x, y, width, height} = bounds(shape);
        if (point.x < x || point.x > x + width || point.y < y || point.y > y + height) {
            return false;
        }
        if (shape.type === "ellipse") {
            return ((point.x - x) / width - .5) ** 2 + ((point.y - y) / height - .5) ** 2 <= .25;
        }
        if (shape.type !== "polygon") {
            return true;
        }
        let inside = false;
        shape.points.forEach((a, index) => {
            const b = shape.points[(index + 1) % shape.points.length];
            if ((a.y > point.y) !== (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) {
                inside = !inside;
            }
        });
        return inside;
    };
    const record = () => {
        history.push({shapes: [...shapes], groups: [...groupOrder], regions: new Map(regions), orders: new Map(orders),
            suspensions: new Map(suspensionChanges), asset: currentAsset});
    };
    const suspended = (groupID: string) => suspensionChanges.get(groupID) ?? initialSuspensions.get(groupID) ?? false;
    const groupColor = (groupID: string, alpha: number) => {
        const index = Math.max(0, groupOrder.indexOf(groupID));
        return `hsla(${(index * 67 + 210) % 360}, 72%, 48%, ${alpha})`;
    };
    const drawShape = (shape: IFlashcardV2ImageShape, width: number, height: number, alpha = .22) => {
        context.beginPath();
        if (shape.type === "polygon") {
            shape.points?.forEach((item, index) => {
                if (index === 0) {
                    context.moveTo(item.x * width, item.y * height);
                } else {
                    context.lineTo(item.x * width, item.y * height);
                }
            });
            context.closePath();
        } else if (shape.type === "ellipse") {
            context.ellipse((shape.x + shape.width / 2) * width, (shape.y + shape.height / 2) * height,
                shape.width * width / 2, shape.height * height / 2, 0, 0, Math.PI * 2);
        } else {
            context.rect(shape.x * width, shape.y * height, shape.width * width, shape.height * height);
        }
        const paused = suspended(shape.groupID);
        context.save();
        context.fillStyle = groupColor(shape.groupID, paused ? alpha * .45 : alpha);
        context.strokeStyle = groupColor(shape.groupID, paused ? .65 : 1);
        if (paused) { context.setLineDash([5, 4]); }
        context.lineWidth = 2;
        context.fill();
        context.stroke();
        context.restore();
    };
    const positionMaskControls = (width: number, height: number) => {
        if (!maskControls) { return; }
        const ids = new Set(shapes.map(shape => shape.id));
        for (const [id, {badge, checkbox}] of maskBadges) {
            if (ids.has(id)) { continue; }
            badge.remove();
            checkbox.remove();
            maskBadges.delete(id);
        }
        const canCheck = selectedIDs.size > 0 && activeTool !== "pan" && !drawRegionFor && polygon.length === 0;
        shapes.forEach((shape, index) => {
            let controls = maskBadges.get(shape.id);
            if (!controls) {
                const badge = document.createElement("span");
                badge.className = "card__v2-image-mask-badge";
                badge.setAttribute("aria-hidden", "true");
                const checkbox = document.createElement("input");
                checkbox.type = "checkbox";
                checkbox.dataset.imageMask = shape.id;
                maskControls.append(badge, checkbox);
                controls = {badge, checkbox};
                maskBadges.set(shape.id, controls);
            }
            const {badge, checkbox} = controls;
            const group = groupOrder.indexOf(shape.groupID) + 1;
            const box = bounds(index === selected ? editDrag?.draft || shape : shape);
            const top = Math.max(0, Math.min(height - 22, box.y * height + 4));
            const left = Math.max(0, Math.min(width - Math.max(18, String(group).length * 8 + 8), box.x * width + 4));
            const right = Math.max(0, Math.min(width - 24, (box.x + box.width) * width + 4));
            badge.textContent = String(group);
            badge.classList.toggle("card__v2-image-mask-badge--paused", suspended(shape.groupID));
            badge.style.left = `${left}px`;
            badge.style.top = `${top}px`;
            checkbox.setAttribute("aria-label", window.siyuan.languages.flashcardSelectImageMask.replace("${index}", String(index + 1)));
            checkbox.checked = selectedIDs.has(shape.id);
            checkbox.classList.toggle("fn__none", !canCheck || selectedIDs.size === 1 && checkbox.checked);
            checkbox.style.left = `${right}px`;
            checkbox.style.top = `${left + 22 > right ? Math.max(0, Math.min(height - 24, top + 22)) : top}px`;
        });
    };
    const positionSelectionTools = () => {
        if (!selectionTools || selected < 0) {
            return;
        }
        const box = bounds(editDrag?.draft || shapes[selected]);
        const stage = image.parentElement;
        const width = image.clientWidth;
        const height = image.clientHeight;
        const left = viewport.scrollLeft - stage.offsetLeft;
        const top = viewport.scrollTop - stage.offsetTop;
        const right = left + viewport.clientWidth;
        const bottom = top + viewport.clientHeight;
        const boxRight = (box.x + box.width) * width;
        const boxBottom = (box.y + box.height) * height;
        const visible = boxRight > left && box.x * width < right && boxBottom > top && box.y * height < bottom;
        selectionTools.style.visibility = visible ? "" : "hidden";
        const inset = 4;
        selectionTools.style.setProperty("--card-image-tools-width", `${Math.max(0, viewport.clientWidth - inset * 2)}px`);
        const above = box.y * height - selectionTools.offsetHeight - 6;
        selectionTools.style.left = `${Math.max(left + inset, Math.min(right - inset - selectionTools.offsetWidth, box.x * width))}px`;
        selectionTools.style.top = `${Math.max(top + inset,
            Math.min(bottom - inset - selectionTools.offsetHeight, above >= top + inset ? above : boxBottom + 6))}px`;
    };
    const redraw = () => {
        if (destroyed) {
            return;
        }
        // 画布与图片共享父级变换，使用布局尺寸避免将弹窗缩放重复应用到画布。
        const width = Math.max(1, image.clientWidth);
        const height = Math.max(1, image.clientHeight);
        const ratio = Math.min(window.devicePixelRatio || 1, 4096 / width, 4096 / height);
        if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
            canvas.width = Math.round(width * ratio);
            canvas.height = Math.round(height * ratio);
        }
        canvas.style.width = `${width}px`;
        canvas.style.height = `${height}px`;
        context.setTransform(ratio, 0, 0, ratio, 0, 0);
        context.clearRect(0, 0, width, height);
        shapes.forEach((shape, index) => drawShape(index === selected ? editDrag?.draft || shape : shape, width, height));
        if (selected >= 0) {
            const shape = editDrag?.draft || shapes[selected];
            const box = bounds(shape);
            context.strokeStyle = groupColor(shape.groupID, 1);
            context.strokeRect(box.x * width, box.y * height, box.width * width, box.height * height);
            context.fillStyle = context.strokeStyle;
            if (selectedIDs.size === 1 && activeTool !== "edit") {
                handles(box, width, height).forEach(handle => {
                    if (handle.rotate) {
                        context.beginPath();
                        context.arc(handle.x * width, handle.y * height, 6, 0, Math.PI * 2);
                        context.stroke();
                    } else {
                        context.fillRect(handle.x * width - 3, handle.y * height - 3, 6, 6);
                    }
                });
            }
        }
        shapes.forEach(shape => {
            if (selectedIDs.has(shape.id) && shape.id !== shapes[selected]?.id) {
                const box = bounds(shape);
                context.strokeStyle = groupColor(shape.groupID, 1);
                context.strokeRect(box.x * width, box.y * height, box.width * width, box.height * height);
            }
        });
        const activeOrder = orders.get(shapes[selected]?.groupID);
        if (activeOrder) {
            context.save();
            for (const [index, id] of activeOrder.entries()) {
                const shape = shapes.find(item => item.id === id);
                if (!shape) { continue; }
                const box = bounds(shape);
                const x = box.x * width;
                const y = Math.max(14, Math.min(height - 2, (box.y + box.height) * height - 4));
                context.font = "bold 14px sans-serif";
                context.lineWidth = 3;
                context.strokeStyle = "#000";
                context.fillStyle = "#fff";
                context.strokeText(String(index + 1), x + 4, y);
                context.fillText(String(index + 1), x + 4, y);
            }
            context.restore();
        }
        const regionGroup = drawRegionFor || shapes[selected]?.groupID;
        const region = drawRegionFor && start && current ? dragBounds() : regions.get(regionGroup);
        if (region) {
            context.save();
            context.strokeStyle = groupColor(regionGroup, 1);
            context.setLineDash([6, 4]);
            context.lineWidth = 3;
            context.strokeRect(region.x * width, region.y * height, region.width * width, region.height * height);
            context.restore();
        }
        if (boxSelecting && start && current) {
            const box = dragBounds();
            context.save();
            context.strokeStyle = groupColor("", 1);
            context.setLineDash([4, 3]);
            context.strokeRect(box.x * width, box.y * height, box.width * width, box.height * height);
            context.restore();
        } else if (!drawRegionFor && start && current && activeTool !== "polygon") {
            drawShape({id: "", groupID: groupSelect.value || "", type: activeTool as TFlashcardV2ImageShapeType,
                ...dragBounds()}, width, height, .35);
        }
        if (polygon.length > 0) {
            drawShape({id: "", groupID: groupSelect.value || "", type: "polygon", points: polygon}, width, height,
                .35);
            polygon.forEach((item) => {
                context.beginPath();
                context.arc(item.x * width, item.y * height, 4, 0, Math.PI * 2);
                context.fillStyle = groupColor(groupSelect.value || "", 1);
                context.fill();
            });
        }
        positionMaskControls(width, height);
        positionSelectionTools();
    };
    const updateRegionControls = () => {
        const groupID = shapes[selected]?.groupID;
        drawRegionButton.disabled = !groupID;
        drawRegionButton.classList.toggle("fn__none", selectedIDs.size !== 1);
        drawRegionButton.setAttribute("aria-pressed", String(!!drawRegionFor));
        drawRegionButton.classList.toggle("b3-button--primary", !!drawRegionFor);
        drawRegionButton.classList.toggle("b3-button--outline", !drawRegionFor);
        resetRegionButton.disabled = !regions.has(groupID);
        resetRegionButton.classList.toggle("fn__none", selectedIDs.size !== 1 || resetRegionButton.disabled);
        canvas.dataset.mode = drawRegionFor ? "region" : activeTool;
    };
    const updateOrderControls = () => {
        const groupID = shapes[selected]?.groupID;
        const order = orders.get(groupID);
        const index = order?.indexOf(shapes[selected]?.id) ?? -1;
        orderField.classList.toggle("fn__none", selectedIDs.size !== 1 ||
            shapes.filter(shape => shape.groupID === groupID).length < 2);
        orderToggle.checked = !!order;
        stepNumber.textContent = index >= 0 ? `${index + 1} / ${order.length}` : "";
        orderUp.disabled = index <= 0;
        orderDown.disabled = index < 0 || index === order.length - 1;
    };
    const selectedGroups = () => [...new Set(shapes.filter(shape => selectedIDs.has(shape.id)).map(shape => shape.groupID))];
    const updateSuspensionControls = () => {
        for (const [button, groups, pause] of [[pauseSelected, selectedGroups(), true], [resumeSelected, selectedGroups(), false],
            [pauseAll, groupOrder, true], [resumeAll, groupOrder, false]] as const) {
            if (!button) { continue; }
            button.disabled = !suspensionReady || !groups.some(id => suspended(id) !== pause);
            if (button === pauseSelected || button === resumeSelected) { button.classList.toggle("fn__none", button.disabled); }
        }
    };
    const refreshSelection = () => {
        selected = shapes.findIndex(shape => shape.id === [...selectedIDs].at(-1));
        editingField = false;
        labelField.classList.toggle("fn__none", selectedIDs.size !== 1);
        labelInput.value = shapes[selected]?.label || "";
        answerInput.value = shapes[selected]?.answer || "";
        const explanationID = shapes[selected]?.explanationBlockID;
        explanationSearch?.classList.toggle("fn__none", !!explanationID);
        explanationUnlink?.classList.toggle("fn__none", !explanationID);
        if (explanationSummary) {
            explanationSummary.textContent = explanationSummaries.get(explanationID) || explanationID || "";
            if (explanationID && !explanationSummaries.has(explanationID)) {
                explanationSummaries.set(explanationID, explanationID);
                void readFlashcardImageExplanationSummary(explanationID).then(summary => {
                    explanationSummaries.set(explanationID, summary || explanationID);
                    if (!destroyed && shapes[selected]?.explanationBlockID === explanationID) {
                        explanationSummary.textContent = summary || explanationID;
                    }
                });
            }
        }
        selectionTools?.classList.toggle("fn__none", selected < 0);
        const selectedGroups = new Set(shapes.filter(shape => selectedIDs.has(shape.id)).map(shape => shape.groupID));
        deleteButton.disabled = selected < 0;
        mergeButton.disabled = selectedGroups.size < 2;
        mergeButton.classList.toggle("fn__none", mergeButton.disabled);
        const seenGroups = new Set<string>();
        splitButton.disabled = !shapes.some(({groupID}) => {
            if (!selectedGroups.has(groupID)) { return false; }
            if (seenGroups.has(groupID)) { return true; }
            seenGroups.add(groupID);
            return false;
        });
        splitButton.classList.toggle("fn__none", splitButton.disabled);
        updateRegionControls();
        updateOrderControls();
        updateSuspensionControls();
        redraw();
    };
    const select = (index: number, toggle = false) => {
        if (!toggle) {
            selectedIDs.clear();
        }
        if (index >= 0) {
            const id = shapes[index].id;
            if (selectedIDs.has(id)) {
                selectedIDs.delete(id);
            } else {
                selectedIDs.add(id);
            }
        }
        refreshSelection();
    };
    const fitWidth = () => Math.min(image.naturalWidth, viewport.clientWidth,
        viewport.clientHeight * image.naturalWidth / image.naturalHeight);
    const actualZoom = () => {
        const width = fitWidth();
        return width > 0 ? image.naturalWidth / width : 1;
    };
    const zoomLimit = () => Math.max(8, actualZoom());
    const layoutImage = () => {
        if (destroyed) {
            return;
        }
        const width = fitWidth();
        image.style.width = width > 0 ? `${width * zoom}px` : "";
        zoomIn.disabled = zoom >= zoomLimit();
        zoomOut.disabled = zoom <= 1;
        zoomReset.disabled = zoom === 1;
        zoomReset.textContent = `${Math.round(zoom * 100 / actualZoom())}%`;
        originalButton.disabled = !image.naturalWidth || Math.abs(zoom - actualZoom()) < .001;
        redraw();
    };
    const changeZoom = (value: number, anchorX = viewport.clientWidth / 2, anchorY = viewport.clientHeight / 2) => {
        const next = Math.max(1, Math.min(zoomLimit(), value));
        if (next === zoom || !Number.isFinite(next) || pointerID !== undefined) {
            return;
        }
        const stage = image.parentElement;
        const x = (viewport.scrollLeft + anchorX - stage.offsetLeft) / Math.max(1, image.clientWidth);
        const y = (viewport.scrollTop + anchorY - stage.offsetTop) / Math.max(1, image.clientHeight);
        zoom = next;
        layoutImage();
        viewport.scrollLeft = stage.offsetLeft + x * image.clientWidth - anchorX;
        viewport.scrollTop = stage.offsetTop + y * image.clientHeight - anchorY;
    };
    const updateGroups = () => {
        const selected = groupSelect.value;
        groupSelect.innerHTML = `<option value="">${window.siyuan.languages.new}</option>${groupOrder.map((groupID, index) =>
            `<option value="${escapeAttr(groupID)}">${index + 1}</option>`).join("")}`;
        if (groupOrder.includes(selected)) {
            groupSelect.value = selected;
        }
        if (groupLocations) {
            groupLocations.innerHTML = groupOrder.map((id, index) =>
                `<button type="button" class="b3-button b3-button--outline${suspended(id) ? " card__v2-image-group-paused" : ""}" data-image-group-location="${escapeAttr(id)}">${index + 1}${suspended(id) ? `<svg aria-label="${escapeAttr(window.siyuan.languages.flashcardSuspendedCards || "")}"><use xlink:href="#iconPause"></use></svg>` : ""}</button>`).join("");
        }
    };
    const updateAfterEdit = () => {
        const remainingGroups = new Set(shapes.map(shape => shape.groupID));
        groupOrder.splice(0, groupOrder.length, ...groupOrder.filter(id => remainingGroups.has(id)));
        for (const groupID of regions.keys()) {
            if (!remainingGroups.has(groupID)) {
                regions.delete(groupID);
            }
        }
        for (const [groupID, order] of orders) {
            const memberIDs = shapes.filter(shape => shape.groupID === groupID).map(shape => shape.id);
            if (memberIDs.length < 2) {
                orders.delete(groupID);
            } else {
                orders.set(groupID, order.filter(id => memberIDs.includes(id)).concat(memberIDs.filter(id => !order.includes(id))));
            }
        }
        drawRegionFor = undefined;
        updateGroups();
        select(-1);
        onChange(shapes.length > 0);
    };
    const mergeSelected = () => {
        if (mergeButton.disabled || pointerID !== undefined) {
            return;
        }
        const groupID = shapes[selected].groupID;
        record();
        shapes.forEach((shape, index) => {
            if (selectedIDs.has(shape.id) && shape.groupID !== groupID) {
                shapes[index] = {...shape, groupID};
                fitRegionToShape(shapes[index]);
            }
        });
        updateAfterEdit();
    };
    const splitSelected = () => {
        if (splitButton.disabled || pointerID !== undefined) {
            return;
        }
        const selectedGroups = new Set(shapes.filter(shape => selectedIDs.has(shape.id)).map(shape => shape.groupID));
        record();
        for (const groupID of selectedGroups) {
            const indices = shapes.flatMap((shape, index) => shape.groupID === groupID ? [index] : []);
            const retained = indices.includes(selected) ? selected : indices[0];
            const newGroups: string[] = [];
            for (const index of indices) {
                if (index !== retained) {
                    const newID = genUUID();
                    shapes[index] = {...shapes[index], groupID: newID};
                    newGroups.push(newID);
                }
            }
            groupOrder.splice(groupOrder.indexOf(groupID) + 1, 0, ...newGroups);
        }
        updateAfterEdit();
    };
    updateGroups();
    const addShape = (shape: Omit<IFlashcardV2ImageShape, "id" | "groupID">) => {
        record();
        let groupID = groupSelect.value;
        if (!groupID) {
            groupID = genUUID();
            groupOrder.push(groupID);
        }
        shapes.push({...shape, id: genUUID(), groupID});
        fitRegionToShape(shapes.at(-1));
        if (orders.has(groupID)) {
            orders.set(groupID, [...orders.get(groupID), shapes.at(-1).id]);
        }
        updateGroups();
        groupSelect.value = "";
        onChange(true);
        select(shapes.length - 1);
    };
    const finishPolygon = () => {
        if (polygon.length >= 3) {
            addShape({type: "polygon", points: polygon});
        }
        polygon = [];
        polygonButton.disabled = true;
        redraw();
    };
    const undo = () => {
        if (pointerID !== undefined) {
            return;
        }
        if (polygon.length > 0) {
            polygon.pop();
            polygonButton.disabled = polygon.length < 3;
        } else {
            const previous = history.pop();
            if (!previous) {
                return;
            }
            shapes.splice(0, shapes.length, ...previous.shapes);
            groupOrder.splice(0, groupOrder.length, ...previous.groups);
            regions.clear();
            previous.regions.forEach((region, groupID) => regions.set(groupID, region));
            orders.clear();
            previous.orders.forEach((order, groupID) => orders.set(groupID, order));
            suspensionChanges.clear();
            previous.suspensions.forEach((paused, groupID) => suspensionChanges.set(groupID, paused));
            if (currentAsset !== previous.asset) {
                currentAsset = previous.asset;
                image.src = currentAsset;
            }
            drawRegionFor = undefined;
            updateGroups();
            select(-1);
        }
        onChange(shapes.length > 0);
        redraw();
    };
    const deleteShape = () => {
        if (selected < 0 || pointerID !== undefined) {
            return;
        }
        record();
        const retained = shapes.filter(shape => !selectedIDs.has(shape.id));
        shapes.splice(0, shapes.length, ...retained);
        updateAfterEdit();
    };
    const keydown = (event: KeyboardEvent) => {
        const target = event.target as HTMLElement;
        if (element.classList.contains("fn__none") || event.isComposing) { return; }
        if (event.key === "Escape" && (element.contains(target) || imageDialog?.contains(target))) {
            if (!event.repeat && !element.closest('[aria-busy="true"]')) {
                if (polygon.length > 0 || drawRegionFor || pointerID !== undefined) {
                    if (polygon.length) {
                        polygon = [];
                        touchPolygonPoint = undefined;
                        polygonButton.disabled = true;
                    } else {
                        drawRegionFor = undefined;
                    }
                    clearPointer();
                    updateRegionControls();
                } else if (selectedIDs.size) {
                    select(-1);
                } else if (fullscreenButton.getAttribute("aria-pressed") === "true") {
                    toggleExpanded(false);
                } else {
                    return;
                }
            }
            event.preventDefault();
            event.stopPropagation();
            return;
        }
        if (!element.contains(target) || element.closest('[aria-busy="true"]') ||
            event.altKey || !(event.ctrlKey || event.metaKey)) {
            return;
        }
        const key = event.key.toLowerCase();
        if (key === "a" && !event.shiftKey && (target === canvas || target?.matches?.("input[data-image-mask]"))) {
            event.preventDefault();
            event.stopPropagation();
            if (pointerID === undefined && !drawRegionFor && !polygon.length) {
                shapes.forEach(shape => selectedIDs.add(shape.id));
                refreshSelection();
            }
            return;
        }
        if (key !== "z" || target?.matches?.('input:not([type="checkbox"]), textarea, [contenteditable=true]')) { return; }
        event.preventDefault();
        event.stopPropagation();
        if (!event.shiftKey) {
            undo();
        }
    };
    document.addEventListener("keydown", keydown, true);
    canvas.addEventListener("keydown", event => {
        if (element.closest('[aria-busy="true"]')) { return; }
        const tool = {v: "edit", r: "rectangle", o: "ellipse", p: "polygon"}[event.key?.toLowerCase()];
        if (tool && !event.altKey && !event.ctrlKey && !event.metaKey && !event.isComposing && pointerID === undefined) {
            changeTool(tool);
            event.preventDefault();
            event.stopPropagation();
        }
        if (event.code === "Space") {
            spaceHeld = true;
            event.preventDefault();
            event.stopPropagation();
        }
        if (event.key === "Delete" && selected >= 0 && !drawRegionFor) {
            event.preventDefault();
            event.stopPropagation();
            deleteShape();
        }
    });
    const resetSpace = () => { spaceHeld = false; };
    canvas.addEventListener("keyup", resetSpace);
    canvas.addEventListener("blur", resetSpace);
    maskControls?.addEventListener("change", event => {
        const checkbox = event.target as HTMLInputElement;
        const index = shapes.findIndex(shape => shape.id === checkbox.dataset.imageMask);
        if (index < 0 || pointerID !== undefined) { return; }
        select(index, true);
        if (checkbox.classList.contains("fn__none")) { canvas.focus({preventScroll: true}); }
    });
    canvas.addEventListener("pointerdown", (event) => {
        if (event.button !== 0 || pointerID !== undefined) {
            return;
        }
        canvas.focus({preventScroll: true});
        const at = point(event);
        const multi = event.shiftKey;
        const marquee = activeTool === "edit";
        if (spaceHeld || activeTool === "pan") {
            pan = {x: event.clientX, y: event.clientY, left: viewport.scrollLeft, top: viewport.scrollTop};
        } else if (drawRegionFor) {
            start = current = at;
        } else {
            const box = selected >= 0 && polygon.length === 0 ? bounds(shapes[selected]) : undefined;
            const rect = canvas.getBoundingClientRect();
            const handle = box && !marquee && !event.altKey && !multi && selectedIDs.size === 1 ? handles(box, rect.width, rect.height)
                .find(item => Math.abs(at.x - item.x) * rect.width <= 9 && Math.abs(at.y - item.y) * rect.height <= 9) : undefined;
            let existing = -1;
            if (polygon.length === 0 && (marquee || !event.altKey)) {
                existing = shapes.length - 1;
                while (existing >= 0 && !contains(shapes[existing], at)) { existing--; }
            }
            if (marquee) {
                start = current = at;
                boxSelecting = true;
                extendSelection = multi;
                clickedShape = existing;
            } else if (multi && existing >= 0) {
                select(existing, true);
                return;
            } else if (handle || existing >= 0 && existing === selected) {
                if (!handle) {
                    select(existing);
                }
                editDrag = {origin: at, shape: shapes[selected], handle};
            } else if (activeTool === "polygon") {
                if (existing >= 0) {
                    select(existing);
                    return;
                }
                polygon.push(at);
                touchPolygonPoint = event.pointerType === "touch" ? event.pointerId : undefined;
                polygonButton.disabled = polygon.length < 3;
                redraw();
                return;
            } else {
                start = current = at;
                clickedShape = existing;
            }
        }
        pointerID = event.pointerId;
        canvas.setPointerCapture(event.pointerId);
        redraw();
    });
    const movePointer = (event: PointerEvent) => {
        if (pan) {
            viewport.scrollLeft = pan.left + pan.x - event.clientX;
            viewport.scrollTop = pan.top + pan.y - event.clientY;
        } else if (editDrag) {
            const at = point(event);
            const {origin, shape, handle} = editDrag;
            const box = bounds(shape);
            const dx = at.x - origin.x;
            const dy = at.y - origin.y;
            if (!dx && !dy) {
                editDrag.draft = undefined;
            } else {
                if (handle?.rotate) {
                    editDrag.draft = rotateShape(shape, origin, at);
                    return;
                }
                const x = handle ? (handle.horizontal < 0 ? Math.max(0, Math.min(box.x + box.width - .005, box.x + dx)) : box.x) :
                    Math.max(0, Math.min(1 - box.width, box.x + dx));
                const y = handle ? (handle.vertical < 0 ? Math.max(0, Math.min(box.y + box.height - .005, box.y + dy)) : box.y) :
                    Math.max(0, Math.min(1 - box.height, box.y + dy));
                const width = handle?.horizontal > 0 ? Math.min(1 - x, Math.max(.005, box.width + dx)) :
                    box.width + (handle?.horizontal < 0 ? box.x - x : 0);
                const height = handle?.vertical > 0 ? Math.min(1 - y, Math.max(.005, box.height + dy)) :
                    box.height + (handle?.vertical < 0 ? box.y - y : 0);
                editDrag.draft = shape.type === "polygon" ? {...shape, points: shape.points.map(point => ({
                    x: box.width ? x + (point.x - box.x) * width / box.width : x,
                    y: box.height ? y + (point.y - box.y) * height / box.height : y,
                }))} : {...shape, x, y, width, height};
            }
        } else if (start) {
            current = point(event);
        }
    };
    const clearPointer = () => {
        pointerID = undefined;
        start = undefined;
        current = undefined;
        boxSelecting = false;
        clickedShape = -1;
        extendSelection = false;
        editDrag = undefined;
        pan = undefined;
        redraw();
    };
    canvas.addEventListener("pointermove", event => {
        if (event.pointerId === pointerID) {
            movePointer(event);
            redraw();
        }
    });
    canvas.addEventListener("pointerup", (event) => {
        if (touchPolygonPoint === event.pointerId) {
            touchPolygonPoint = undefined;
        }
        if (event.pointerId !== pointerID) {
            return;
        }
        movePointer(event);
        if (editDrag?.draft) {
            record();
            shapes[selected] = editDrag.draft;
            fitRegionToShape(shapes[selected]);
            onChange(true);
        } else if (start) {
            const region = dragBounds();
            if (boxSelecting) {
                const rect = canvas.getBoundingClientRect();
                if (Math.hypot(region.width * rect.width, region.height * rect.height) < 4) {
                    select(clickedShape, extendSelection);
                    clearPointer();
                    return;
                }
                if (!extendSelection) {
                    selectedIDs.clear();
                }
                shapes.forEach(shape => {
                    const box = bounds(shape);
                    if (box.x < region.x + region.width && box.x + box.width > region.x &&
                        box.y < region.y + region.height && box.y + box.height > region.y) {
                        selectedIDs.add(shape.id);
                    }
                });
                refreshSelection();
            } else if (region.width >= .005 && region.height >= .005) {
                if (drawRegionFor) {
                    if (shapes.some(shape => shape.groupID === drawRegionFor &&
                        !flashcardV2ImageRegionContains(region, bounds(shape)))) {
                        showMessage(window.siyuan.languages.flashcardImageRegionMustContainMasks);
                    } else {
                        record();
                        regions.set(drawRegionFor, region);
                        drawRegionFor = undefined;
                        updateRegionControls();
                        onChange(true);
                    }
                } else {
                    addShape({type: activeTool as TFlashcardV2ImageShapeType, ...region});
                }
            } else if (clickedShape >= 0) {
                select(clickedShape);
            } else if (!drawRegionFor) {
                const rect = canvas.getBoundingClientRect();
                if (Math.hypot(region.width * rect.width, region.height * rect.height) < 4) { select(-1); }
            }
        }
        clearPointer();
    });
    const cancelPointer = (event: PointerEvent) => {
        if (touchPolygonPoint === event.pointerId) {
            polygon.pop();
            touchPolygonPoint = undefined;
            polygonButton.disabled = polygon.length < 3;
            redraw();
        }
        if (event.pointerId === pointerID) {
            clearPointer();
        }
    };
    canvas.addEventListener("pointercancel", cancelPointer);
    canvas.addEventListener("lostpointercapture", cancelPointer);
    bindFlashcardV2Pinch(canvas, () => {
        if (touchPolygonPoint !== undefined) {
            polygon.pop();
            touchPolygonPoint = undefined;
            polygonButton.disabled = polygon.length < 3;
        }
        clearPointer();
    }, (scale, x, y, dx, dy) => {
        const rect = viewport.getBoundingClientRect();
        changeZoom(zoom * scale, x - rect.left, y - rect.top);
        viewport.scrollLeft -= dx;
        viewport.scrollTop -= dy;
    });
    const updateToolButtons = () => {
        const drawing = ["rectangle", "ellipse", "polygon"].includes(activeTool);
        drawingTools?.classList.toggle("b3-button--primary", drawing);
        drawingTools?.classList.toggle("b3-button--outline", !drawing);
        tools.forEach(button => {
            const active = button.dataset.imageTool === activeTool;
            button.setAttribute("aria-pressed", String(active));
            button.classList.toggle("b3-button--primary", active);
            button.classList.toggle("b3-button--outline", !active);
        });
    };
    const changeTool = (tool: string) => {
        activeTool = tool;
        clearPointer();
        polygon = [];
        drawRegionFor = undefined;
        polygonButton.disabled = true;
        updateToolButtons();
        select(-1);
    };
    tools.forEach(button => button.addEventListener("click", () => {
        changeTool(button.dataset.imageTool);
        canvas.focus({preventScroll: true});
    }));
    drawingTools?.addEventListener("click", () => toggleMenu({target: drawingTools, build: (_menu, session) => {
        const menu = new Menu();
        tools.forEach(button => {
            if (["rectangle", "ellipse", "polygon"].includes(button.dataset.imageTool)) {
                menu.addItem({label: button.textContent, checked: button.dataset.imageTool === activeTool, click: () => button.click()});
            }
        });
        const rect = drawingTools.getBoundingClientRect();
        session.show(() => isMobile() ? menu.fullscreen() : menu.open({x: rect.left, y: rect.bottom}));
    }}));
    groupSelect.addEventListener("change", redraw);
    groupLocations?.addEventListener("click", event => {
        const target = (event.target as HTMLElement).closest<HTMLElement>("[data-image-group-location]");
        const index = shapes.findIndex(shape => shape.groupID === target?.dataset.imageGroupLocation);
        if (index < 0) {
            return;
        }
        select(index);
        const box = bounds(shapes[index]);
        const stage = image.parentElement;
        viewport.scrollTo({
            left: stage.offsetLeft + (box.x + box.width / 2) * image.clientWidth - viewport.clientWidth / 2,
            top: stage.offsetTop + (box.y + box.height / 2) * image.clientHeight - viewport.clientHeight / 2,
        });
        if (window.innerWidth < 840) {
            const options = groupLocations.closest("details");
            if (options) {
                options.open = false;
            }
        }
        canvas.focus({preventScroll: true});
    });
    viewport.addEventListener("scroll", positionSelectionTools);
    polygonButton.addEventListener("click", finishPolygon);
    undoButton.addEventListener("click", undo);
    deleteButton.addEventListener("click", deleteShape);
    const fields = {label: labelInput, answer: answerInput} as const;
    for (const field of ["label", "answer"] as const) {
        const input = fields[field];
        input.addEventListener("input", () => {
            if (selectedIDs.size !== 1) { return; }
            if (!editingField) {
                record();
                editingField = true;
            }
            shapes[selected] = {...shapes[selected], [field]: input.value.trim() || undefined};
            onChange(true);
        });
        input.addEventListener("blur", () => { editingField = false; });
    }
    explanationSearch?.addEventListener("click", () => {
        const shapeID = shapes[selected]?.id;
        openFlashcardBlockSearch(sourceBlockID, (id, summary) => {
            const index = shapes.findIndex(shape => shape.id === shapeID);
            if (destroyed || index < 0) {
                return;
            }
            record();
            explanationSummaries.set(id, summary);
            shapes[index] = {...shapes[index], explanationBlockID: id};
            refreshSelection();
            explanationUnlink?.focus({preventScroll: true});
            onChange(true);
        });
    });
    explanationUnlink?.addEventListener("click", () => {
        if (selectedIDs.size !== 1 || !shapes[selected].explanationBlockID) { return; }
        record();
        shapes[selected] = {...shapes[selected], explanationBlockID: undefined};
        refreshSelection();
        explanationSearch?.focus({preventScroll: true});
        onChange(true);
    });
    mergeButton.addEventListener("click", mergeSelected);
    splitButton.addEventListener("click", splitSelected);
    const changeSuspension = (groups: string[], pause: boolean) => {
        if (!suspensionReady || pointerID !== undefined || !groups.some(id => suspended(id) !== pause)) { return; }
        record();
        groups.forEach(id => {
            if ((initialSuspensions.get(id) ?? false) === pause) { suspensionChanges.delete(id); }
            else { suspensionChanges.set(id, pause); }
        });
        updateGroups();
        refreshSelection();
        onChange(true);
    };
    pauseSelected?.addEventListener("click", () => changeSuspension(selectedGroups(), true));
    resumeSelected?.addEventListener("click", () => changeSuspension(selectedGroups(), false));
    pauseAll?.addEventListener("click", () => changeSuspension(groupOrder, true));
    resumeAll?.addEventListener("click", () => changeSuspension(groupOrder, false));
    drawRegionButton.addEventListener("click", () => {
        if (pointerID === undefined && selected >= 0) {
            drawRegionFor = drawRegionFor ? undefined : shapes[selected].groupID;
            updateRegionControls();
            canvas.focus({preventScroll: true});
            redraw();
        }
    });
    resetRegionButton.addEventListener("click", () => {
        const groupID = shapes[selected]?.groupID;
        if (pointerID === undefined && regions.has(groupID)) {
            record();
            regions.delete(groupID);
            drawRegionFor = undefined;
            updateRegionControls();
            onChange(true);
            redraw();
        }
    });
    recognizeButton?.addEventListener("click", () => {
        const asset = currentAsset;
        if (destroyed || !image.naturalWidth || !image.naturalHeight || pointerID !== undefined || !asset.startsWith("assets/")) { return; }
        const fillAnswers = recognizeAnswers.checked;
        recognizeButton.disabled = true;
        recognizeAnswers.disabled = true;
        void fetchPost("/api/asset/ocr", {path: asset, localOnly: true}, ({data}) => {
            if (destroyed || pointerID !== undefined || currentAsset !== asset) { return; }
            const newRegions = flashcardImageOCRRegions(data.ocrJSON || [], image.naturalWidth, image.naturalHeight)
                .filter(region => !shapes.some(shape => shape.type === "rectangle" &&
                    flashcardV2ImageRegionContains(region, bounds(shape)) &&
                    flashcardV2ImageRegionContains(bounds(shape), region)));
            if (newRegions.length === 0) {
                showMessage(window.siyuan.languages.emptyContent);
                return;
            }
            record();
            for (const {text, ...region} of newRegions) {
                const groupID = genUUID();
                groupOrder.push(groupID);
                shapes.push({...region, type: "rectangle", id: genUUID(), groupID,
                    ...(fillAnswers ? {answer: text.slice(0, answerInput.maxLength)} : {})});
            }
            updateAfterEdit();
        }, undefined, undefined, recognition.signal, 120000).catch(error => {
            if (!destroyed) { console.error("Flashcard OCR failed", error); }
        }).finally(() => {
            if (!destroyed) {
                recognizeButton.disabled = false;
                recognizeAnswers.disabled = false;
            }
        });
    });
    orderToggle.addEventListener("change", () => {
        if (selected < 0 || pointerID !== undefined) {
            updateOrderControls();
            return;
        }
        const groupID = shapes[selected].groupID;
        record();
        if (orderToggle.checked) {
            orders.set(groupID, shapes.filter(shape => shape.groupID === groupID).map(shape => shape.id));
        } else {
            orders.delete(groupID);
        }
        updateOrderControls();
        onChange(true);
        redraw();
    });
    const moveStep = (direction: number) => {
        const groupID = shapes[selected]?.groupID;
        const order = orders.get(groupID);
        const index = order?.indexOf(shapes[selected]?.id) ?? -1;
        const next = index + direction;
        if (pointerID !== undefined || index < 0 || next < 0 || next >= order.length) { return; }
        record();
        const copy = [...order];
        [copy[index], copy[next]] = [copy[next], copy[index]];
        orders.set(groupID, copy);
        updateOrderControls();
        onChange(true);
        redraw();
    };
    orderUp.addEventListener("click", () => moveStep(-1));
    orderDown.addEventListener("click", () => moveStep(1));
    zoomIn.addEventListener("click", () => changeZoom(zoom + .5));
    zoomOut.addEventListener("click", () => changeZoom(zoom - .5));
    zoomReset.addEventListener("click", () => changeZoom(1));
    originalButton.addEventListener("click", () => changeZoom(actualZoom()));
    const toggleExpanded = (expanded: boolean) => {
        imageDialog?.toggleAttribute("data-image-expanded", expanded);
        fullscreenButton.setAttribute("aria-pressed", String(expanded));
        const lang = window.siyuan.languages;
        fullscreenButton.setAttribute("aria-label", expanded ? lang.exitFullscreen : lang.fullscreen);
        fullscreenButton.querySelector("use")?.setAttribute("xlink:href", expanded ? "#iconFullscreenExit" : "#iconFullscreen");
    };
    fullscreenButton.addEventListener("click", () => toggleExpanded(fullscreenButton.getAttribute("aria-pressed") !== "true"));
    viewport.addEventListener("wheel", event => {
        if (event.ctrlKey || event.metaKey) {
            event.preventDefault();
            const rect = viewport.getBoundingClientRect();
            changeZoom(zoom * (event.deltaY < 0 ? 1.25 : .8), event.clientX - rect.left, event.clientY - rect.top);
        }
        if (event.shiftKey && !event.ctrlKey && !event.metaKey && event.deltaX === 0) {
            event.preventDefault();
            viewport.scrollLeft += event.deltaY;
        }
    }, {passive: false});
    updateToolButtons();
    updateRegionControls();
    updateSuspensionControls();
    image.addEventListener("load", layoutImage);
    window.addEventListener("resize", layoutImage);
    const observer = new ResizeObserver(redraw);
    observer.observe(image);
    const viewportObserver = new ResizeObserver(layoutImage);
    viewportObserver.observe(viewport);
    const frame = requestAnimationFrame(layoutImage);
    return {
        getConfig: () => ({
            assetID: currentAsset,
            shapes: shapes.map((shape) => ({
                id: shape.id,
                type: shape.type,
                label: shape.label,
                answer: shape.answer,
                explanationBlockID: shape.explanationBlockID,
                x: shape.x,
                y: shape.y,
                width: shape.width,
                height: shape.height,
                points: shape.points,
            })),
            groups: groupOrder.map((groupID, displayOrder) => ({
                id: groupID,
                shapeIDs: shapes.filter((shape) => shape.groupID === groupID).map((shape) => shape.id),
                displayOrder,
                ...(regions.has(groupID) ? {visibleRegion: regions.get(groupID)} : {}),
                ...(orders.has(groupID) ? {stepOrder: orders.get(groupID)} : {}),
            })),
            frontMode: frontMode.checked ? "hideAllAnswerOne" : "hideCurrent",
        }),
        hasShapes: () => shapes.length > 0,
        hasChanges: () => history.length > 0 || frontMode.checked !== originallyHideOther,
        changeImage: async (asset, available) => {
            if (asset === currentAsset) { return true; }
            const next = new Image();
            next.src = asset;
            await next.decode();
            if (destroyed || pointerID !== undefined || !element.isConnected || !available()) { return false; }
            if (image.naturalWidth && Math.abs(next.naturalWidth / next.naturalHeight - image.naturalWidth / image.naturalHeight) > .01) {
                showMessage(window.siyuan.languages.flashcardImageAspectChanged);
            }
            record();
            currentAsset = asset;
            image.src = asset;
            zoom = 1;
            onChange(shapes.length > 0);
            return true;
        },
        groupSuspensions: () => new Map([...suspensionChanges].filter(([id]) => groupOrder.includes(id))),
        loadSuspensions: groups => {
            groups.forEach((card, id) => initialSuspensions.set(id, card.suspended));
            suspensionReady = true;
            updateGroups();
            refreshSelection();
        },
        redraw,
        destroy: () => {
            destroyed = true;
            recognition.abort();
            observer.disconnect();
            viewportObserver.disconnect();
            cancelAnimationFrame(frame);
            image.removeEventListener("load", layoutImage);
            viewport.removeEventListener("scroll", positionSelectionTools);
            window.removeEventListener("resize", layoutImage);
            document.removeEventListener("keydown", keydown, true);
        },
    };
};

const openFlashcardV2AdvancedSourceEditor = (blockIDs: string[], edit?: IFlashcardV2AdvancedEdit,
    callback?: () => void, selectedImageAsset?: string, initialMode?: Exclude<TFlashcardAuthoringMode, "qa">,
    clozeDraft?: IFlashcardV2ClozeDraft, membershipCardIDs?: string[]) => {
    if (blockIDs.length === 0) {
        return;
    }
    ensureFlashcardV2(() => {
        void fetchPost("/api/flashcard/listEntities", {
            entityType: "reviewSet",
            options: {limit: 1000, offset: 0},
        }, (response) => {
            if (clozeDraft && !clozeDraft.isCurrent()) { return; }
            const revisions = sortFlashcardDecks(response.data.entities.map((revision) => readFlashcardV2Revision(revision, isFlashcardReviewSet)));
            const openDialog = (doms: Record<string, string>, imageSource?: { assetID: string, blockID: string }) => {
                const pluginTypes = listFlashcardV2PluginTypes().filter((item) => item.registration.create);
                const preparedInline = prepareFlashcardV2InlineOcclusions(blockIDs,
                    clozeDraft ? {...doms, [clozeDraft.blockID]: clozeDraft.dom} : doms, () => Lute.NewNodeID());
                const initialOcclusionIDs = new Set([
                    ...(edit?.generationConfig.occlusions || []).map((occlusion) => occlusion.id),
                    ...(edit?.generationConfig.steps || []).flatMap((step) => step.occlusionIDs),
                ]);
                const referenceOcclusionByBlock = new Map(edit?.references
                    .filter((reference) => reference.role.startsWith("occlusion:"))
                    .map((reference) => [reference.entityID, reference.role.slice("occlusion:".length)]) || []);
                const editingInlineOcclusions = !!edit && initialOcclusionIDs.size > 0 &&
                    referenceOcclusionByBlock.size === 0;
                const selectedTarget = preparedInline.targets.find(target => target.id === clozeDraft?.occlusionID);
                const preparedTargets = edit && referenceOcclusionByBlock.size > 0 ? [] :
                    edit && initialOcclusionIDs.size > 0 ? preparedInline.targets.filter((target) =>
                        initialOcclusionIDs.has(target.id) || target === selectedTarget ||
                        initialOcclusionIDs.has(referenceOcclusionByBlock.get(target.blockID) || "")) :
                        selectedTarget ? [selectedTarget] : preparedInline.targets;
                const usesInlineTargets = preparedTargets.length > 0 || editingInlineOcclusions;
                const newInlineTargets = edit?.sourceType === "cloze" && editingInlineOcclusions ?
                    preparedInline.targets.filter((target) => !initialOcclusionIDs.has(target.id) && target !== selectedTarget) : [];
                const clozeTargets = preparedTargets.length > 0 ? preparedTargets : editingInlineOcclusions ? [] :
                    blockIDs.map((blockID, displayOrder) => ({
                    id: blockID,
                    blockID,
                    displayOrder,
                    label: flashcardV2BlockText(blockID, doms[blockID] || ""),
                }));
                const initialGroups = edit?.sourceType === "cloze" ?
                    [...(edit.generationConfig.groups || [])].sort((left, right) => left.displayOrder - right.displayOrder) : [];
                const clozeGroupOrder = initialGroups.map((group) => group.id);
                const selectedGroup = selectedTarget && initialGroups.length > 0 ? genUUID() : undefined;
                if (selectedGroup) { clozeGroupOrder.push(selectedGroup); }
                const initialGroupIDs = clozeTargets.map((target, index) => {
                    if (initialGroups.length === 0) {
                        if (edit || index === 0 || !preparedInline.continuations.has(target.id)) {
                            clozeGroupOrder.push(genUUID());
                        }
                        return new Set([clozeGroupOrder[clozeGroupOrder.length - 1]]);
                    }
                    if (target === selectedTarget && selectedGroup) { return new Set([selectedGroup]); }
                    const occlusionID = usesInlineTargets ? target.id : referenceOcclusionByBlock.get(target.blockID);
                    if (!occlusionID) { return new Set<string>(); }
                    const groups = edit.generationConfig.occlusions?.find((occlusion) => occlusion.id === occlusionID)?.groupIDs;
                    return new Set(groups?.length ? groups : [clozeGroupOrder[index]]);
                });
                const clozeTargetHTML = (target: IFlashcardV2InlineOcclusion, targetIndex: number,
                    selected: ReadonlySet<string>) =>
                    `<label class="b3-label b3-label--inner card__v2-advanced-field"><div class="b3-label__text">${escapeHtml(target.label)}</div><select data-type="clozeGroups" data-target-index="${targetIndex}" class="b3-select fn__block" multiple size="${Math.min(6, Math.max(2, clozeTargets.length))}">${clozeGroupOrder.map((groupID, groupIndex) => `<option value="${escapeAttr(groupID)}"${selected.has(groupID) ? " selected" : ""}>${groupIndex + 1}</option>`).join("")}</select></label>`;
                const clozeEditorHTML = `<div data-type="clozeEditor" class="card__v2-advanced-section">
${!usesInlineTargets && clozeTargets.length > 1 ? `<div class="b3-label__text">${window.siyuan.languages.flashcardClozeContextHint}</div>` : ""}
<div data-type="clozeTargets" class="card__v2-advanced-targets">
${clozeTargets.map((target, index) => clozeTargetHTML(target, index, initialGroupIDs[index])).join("")}
</div>
${clozeTargets.length === 0 ? `<div data-type="clozeEmpty" class="card__empty">${window.siyuan.languages.emptyContent}</div>` : ""}
${newInlineTargets.length > 0 ? `<div class="card__v2-advanced-section-action"><button data-type="includeNewMarks" class="b3-button b3-button--outline">${window.siyuan.languages.flashcardIncludeNewMarks} (${newInlineTargets.length})</button></div>` : ""}
<div data-type="clozeGroupOrder" class="b3-list b3-list--background card__v2-advanced-groups"></div>
<div class="card__v2-advanced-section-action"><button data-type="addClozeGroup" class="b3-button b3-button--outline"><svg><use xlink:href="#iconAdd"></use></svg>${window.siyuan.languages.group}</button></div>
</div>`;
                const imageEditorHTML = imageSource ? `<div data-type="imageEditor" class="fn__none card__v2-advanced-section">
<div class="card__v2-advanced-image-toolbar card__v2-image-tools">
    ${[
        ["edit", window.siyuan.languages.flashcardImageSelectTool, "V"],
        ["rectangle", window.siyuan.languages.flashcardRectangle, "R"],
        ["ellipse", window.siyuan.languages.flashcardEllipse, "O"],
        ["polygon", window.siyuan.languages.flashcardPolygon, "P"],
        ["pan", window.siyuan.languages.move, "Space"],
    ].map(([tool, label, key]) => `<button type="button" class="b3-button ${tool === "rectangle" ? "b3-button--primary" : "b3-button--outline"} ariaLabel" data-image-tool="${tool}" aria-pressed="${tool === "rectangle"}" aria-keyshortcuts="${key}" aria-label="${escapeAttr(label + " (" + key + ")")}">${label}</button>`).join("")}
    <button type="button" data-type="imageDrawingTools" class="b3-button b3-button--outline" aria-haspopup="menu">${window.siyuan.languages.flashcardImageDrawingTools}<svg aria-hidden="true"><use xlink:href="#iconDown"></use></svg></button>
    <span class="fn__space"></span>
    <button type="button" data-type="finishPolygon" class="b3-button b3-button--outline" disabled>${window.siyuan.languages.confirm}</button>
    <button type="button" data-type="undoImageShape" class="b3-button b3-button--outline">${window.siyuan.languages.undo}</button>
    <button type="button" data-type="replaceImageMaskAsset" class="b3-button b3-button--outline fn__none" disabled>${window.siyuan.languages.flashcardReplaceImage}</button>
    ${/^assets\//.test(imageSource.assetID) ? `<div class="card__v2-image-ocr"><button type="button" data-type="recognizeImageMasks" class="b3-button b3-button--outline"><svg aria-hidden="true"><use xlink:href="#iconOCR"></use></svg>${window.siyuan.languages.performOCR}</button>
    <label><input type="checkbox" data-type="recognizeImageAnswers"><span>${window.siyuan.languages.flashcardOCRFillAnswers}</span></label></div>` : ""}
</div>
<div class="card__v2-image-viewport">
    <div class="card__v2-image-editor">
        <img src="${escapeAttr(imageSource.assetID)}" alt=""><canvas tabindex="0" aria-label="${escapeAttr(window.siyuan.languages.flashcardImageOcclusion)}"></canvas>
        <div class="card__v2-image-mask-controls"></div>
        <div class="card__v2-image-selection-tools fn__none">
            <button type="button" data-type="drawImageRegion" class="b3-button b3-button--outline b3-button--overlay b3-button--wrap" aria-pressed="false" disabled>${window.siyuan.languages.flashcardDrawImageRegion}</button>
            <button type="button" data-type="resetImageRegion" class="b3-button b3-button--outline b3-button--overlay b3-button--wrap" disabled>${window.siyuan.languages.flashcardResetImageRegion}</button>
            <button type="button" data-type="mergeImageShapes" class="b3-button b3-button--outline b3-button--overlay b3-button--wrap" disabled>${window.siyuan.languages.merge}</button>
            <button type="button" data-type="splitImageShapes" class="b3-button b3-button--outline b3-button--overlay b3-button--wrap" disabled>${window.siyuan.languages.flashcardImageSplitGroups}</button>
            <button type="button" data-type="deleteImageShape" class="b3-button b3-button--remove b3-button--overlay b3-button--wrap" disabled>${window.siyuan.languages.delete}</button>
            <button type="button" data-type="pauseImageGroups" class="b3-button b3-button--outline b3-button--overlay b3-button--wrap fn__none" title="${escapeAttr(window.siyuan.languages.flashcardSuspendUntilResumed)}" disabled>${window.siyuan.languages.flashcardPauseImageGroups}</button>
            <button type="button" data-type="resumeImageGroups" class="b3-button b3-button--outline b3-button--overlay b3-button--wrap fn__none" disabled>${window.siyuan.languages.flashcardResumeReview}</button>
        </div>
    </div>
</div>
<details class="card__v2-details card__v2-disclosure card__v2-image-options"${window.innerWidth >= 840 ? " open" : ""}>
<summary>${flashcardV2DisclosureIcon}<span>${window.siyuan.languages.config}</span></summary>
<div class="card__v2-form-section card__v2-image-options-body">
<label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.group}</div>
    <select data-type="imageGroup" class="b3-select fn__block"><option value="">${window.siyuan.languages.new}</option></select>
</label>
<div data-type="imageGroupLocations" class="card__v2-image-group-locations" role="group" aria-label="${escapeAttr(window.siyuan.languages.group)}"></div>
<div class="card__v2-image-group-locations">
    <button type="button" data-type="pauseAllImageGroups" class="b3-button b3-button--outline" disabled>${window.siyuan.languages.flashcardSuspendAllImageGroups}</button>
    <button type="button" data-type="resumeAllImageGroups" class="b3-button b3-button--outline" disabled>${window.siyuan.languages.flashcardResumeAllImageGroups}</button>
</div>
<div data-type="imageMaskLabelField" class="card__v2-image-mask-fields fn__none">
    <label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.flashcardImageMaskLabel}</div><input type="text" class="b3-text-field fn__block"></label>
    <label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.flashcardTypedAnswer}</div><input data-type="imageMaskAnswer" type="text" maxlength="2048" class="b3-text-field fn__block"></label>
    <div class="card__v2-image-explanation-link">
        <div class="b3-label__text">${window.siyuan.languages.flashcardImageExplanationBlock}</div>
        <div class="card__v2-image-explanation-actions">
            <div data-type="imageExplanationSummary" class="b3-label__text"></div>
            <button type="button" data-type="unlinkImageExplanation" class="b3-button b3-button--outline fn__none">${window.siyuan.languages.flashcardImageUnlinkBlock}</button>
        </div>
        <button type="button" data-type="searchImageExplanation" class="b3-button b3-button--outline" title="${escapeAttr(window.siyuan.languages.flashcardImageLinkBlockTip)}">${window.siyuan.languages.flashcardImageLinkBlock}</button>
    </div>
</div>
<div data-type="imageStepOrder" class="card__v2-advanced-image-toolbar card__v2-image-step-order fn__none">
    <label class="fn__flex-center"><input class="b3-switch" type="checkbox"><span class="fn__space"></span><span>${window.siyuan.languages.flashcardImageSequential}</span></label>
    <div class="fn__flex fn__flex-center card__v2-image-step-actions">
        <span data-type="imageStepNumber"></span>
        <button type="button" data-type="imageStepUp" class="block__icon block__icon--show ariaLabel" aria-label="${escapeAttr(window.siyuan.languages.moveToUp)}"><svg aria-hidden="true"><use xlink:href="#iconUp"></use></svg></button>
        <button type="button" data-type="imageStepDown" class="block__icon block__icon--show ariaLabel" aria-label="${escapeAttr(window.siyuan.languages.moveToDown)}"><svg aria-hidden="true"><use xlink:href="#iconDown"></use></svg></button>
    </div>
</div>
<label class="b3-label">
    <span><input data-type="imageFrontMode" class="b3-switch" type="checkbox"><span class="fn__space"></span><span>${window.siyuan.languages.flashcardImageHideOtherMasks}</span></span>
    <span class="b3-label__text">${window.siyuan.languages.flashcardImageHideOtherMasksTip}</span>
</label>
</div>
</details>
<div class="card__v2-advanced-image-toolbar card__v2-image-zoom">
    <button data-type="zoomImageOut" class="block__icon block__icon--show ariaLabel" aria-label="${escapeAttr(window.siyuan.languages.zoomOut)}" disabled><svg aria-hidden="true"><use xlink:href="#iconZoomOut"></use></svg></button>
    <button data-type="resetImageZoom" class="b3-button b3-button--text ariaLabel" aria-label="${escapeAttr(window.siyuan.languages.fitImage)}" disabled>100%</button>
    <button data-type="actualImageSize" class="b3-button b3-button--outline">100%</button>
    <button data-type="zoomImageIn" class="block__icon block__icon--show ariaLabel" aria-label="${escapeAttr(window.siyuan.languages.zoomIn)}"><svg aria-hidden="true"><use xlink:href="#iconZoomIn"></use></svg></button>
    <button type="button" data-type="fullscreenImageEditor" class="block__icon block__icon--show ariaLabel" aria-pressed="false" aria-label="${escapeAttr(window.siyuan.languages.fullscreen)}"><svg aria-hidden="true"><use xlink:href="#iconFullscreen"></use></svg></button>
</div>
</div>` : "";
                const choiceEditorHTML = blockIDs.length >= 3 ? `<div data-type="choiceEditor" class="fn__none card__v2-advanced-section">
<div class="b3-label b3-label--inner card__v2-advanced-field"><div class="b3-label__text">${window.siyuan.languages.flashcardChoiceQuestion}</div>${escapeHtml(flashcardV2BlockText(blockIDs[0], doms[blockIDs[0]] || ""))}</div>
<div data-type="choiceOptions" class="b3-label b3-label--inner card__v2-advanced-field"></div>
<div class="b3-label b3-label--inner card__v2-advanced-switch card__v2-choice-switch">
    <label class="fn__flex fn__flex-center"><input data-type="choiceRandomize" class="b3-switch" type="checkbox" checked><span>${window.siyuan.languages.flashcardRandomizeOptions}</span></label>
</div>
<div class="b3-label b3-label--inner card__v2-advanced-switch card__v2-choice-switch">
    <label class="fn__flex fn__flex-center"><input data-type="choiceDynamic" class="b3-switch" type="checkbox"><span>${window.siyuan.languages.flashcardDynamicDistractors}</span></label>
    <input data-type="choiceDynamicCount" class="b3-text-field" aria-label="${escapeAttr(window.siyuan.languages.flashcardDynamicDistractors)}" type="number" min="1" max="50" value="3" disabled>
</div>
</div>` : "";
                const typedFuzzyDistance = edit?.generationConfig.fuzzyMaxDistance;
                const typedFuzzyRatio = edit?.generationConfig.fuzzyMaxRatio ?? 0.1;
                const typedFuzzyEnabled = (Number.isInteger(typedFuzzyDistance) && typedFuzzyDistance > 0) ||
                    (Number.isFinite(typedFuzzyRatio) && typedFuzzyRatio > 0 && typedFuzzyRatio <= 1);
                const typedEditorHTML = blockIDs.length >= 2 ? `<div data-type="typedEditor" class="fn__none card__v2-advanced-section">
<label class="b3-label b3-label--inner fn__flex-center card__v2-advanced-switch"><input data-type="typedCaseSensitive" class="b3-switch fn__flex-center" type="checkbox"><span class="fn__space"></span>${window.siyuan.languages.searchCaseSensitive}</label>
<label class="b3-label b3-label--inner fn__flex-center card__v2-advanced-switch"><input data-type="typedMatchDiacritics" class="b3-switch fn__flex-center" type="checkbox" checked><span class="fn__space"></span>${window.siyuan.languages.matchDiacritics}</label>
${typedFuzzyEnabled ? `<div class="b3-label__text ft__on-surface">${window.siyuan.languages.flashcardTypedFuzzyTip}</div>` : ""}
</div>` : "";
                let imageEditor: IFlashcardV2ImageEditor | undefined;
                let persistedImageAsset = imageSource?.assetID;
                let imageSavedRevision: string;
                let imageSavedPayload: string;
                let allowClose = false;
                let discardPrompt = false;
                let clozePending = !!clozeDraft;
                const draftPreview = new FlashcardV2DraftPreview();
                const dialog = new Dialog({
                    titleIcon: "iconSettings",
                    title: window.siyuan.languages.configGroupAdvanced,
                    width: imageSource ? `var(--card-image-dialog-width, ${isMobile() ? "96vw" : "720px"})` :
                        isMobile() ? "96vw" : "720px",
                    height: imageSource ? "var(--card-image-dialog-height, auto)" : blockIDs.length >= 3 ? "82vh" : undefined,
                    containerClassName: "card__v2-advanced-dialog",
                    beforeClose: () => {
                        if (!allowClose && dialog.element.getAttribute("aria-busy") === "true") { return false; }
                        if (!allowClose && imageEditor?.hasChanges()) {
                            if (!discardPrompt) {
                                discardPrompt = true;
                                confirmDialog({
                                    titleIcon: "iconTriangleAlert",
                                    title: window.siyuan.languages.confirm,
                                    text: window.siyuan.languages.discardUnsavedChanges,
                                    confirm: () => { allowClose = true; dialog.destroy(); },
                                    cancel: () => { discardPrompt = false; },
                                });
                            }
                            return false;
                        }
                        draftPreview.close();
                        return true;
                    },
                    destroyCallback: () => {
                        imageEditor?.destroy();
                        if (!allowClose) {
                            if (clozeDraft?.canRestore()) {
                                void clozeDraft.restore().catch(error => console.error("Flashcard draft rollback failed", error));
                            }
                        }
                    },
                    content: `<div class="b3-dialog__content card__v2-advanced">
${edit ? `<div class="ft__on-surface">${window.siyuan.languages.flashcardSourceActionTip}</div>
<div class="card__v2-advanced-section-action"><button type="button" data-type="sourceTags" class="b3-button b3-button--outline"><svg><use xlink:href="#iconTag"></use></svg>${window.siyuan.languages.flashcardSourceTags}</button></div>` : ""}
${membershipCardIDs?.length ? `<div class="card__v2-advanced-section-action"><button type="button" data-type="sourceMembership" class="b3-button b3-button--outline">${escapeHtml(window.siyuan.languages.flashcardReviewSet)}</button></div>` : ""}
<label class="b3-label b3-label--inner card__v2-advanced-field">
    <div class="b3-label__text">${window.siyuan.languages.type}</div>
    <select data-type="mode" class="b3-select fn__block">
        <option value="cloze">${window.siyuan.languages.flashcardClozeCards}</option>
        <option value="orderedSingle">${window.siyuan.languages.flashcardOrderedSingle}</option>
        <option value="orderedCards">${window.siyuan.languages.flashcardOrderedCards}</option>
        ${blockIDs.length >= 2 ? `<option value="multiLineSteps">${window.siyuan.languages.flashcardMultiLineSteps}</option><option value="multiLineAll">${window.siyuan.languages.flashcardMultiLineAll}</option>` : ""}
        ${blockIDs.length >= 2 ? `<option value="typedAnswer">${window.siyuan.languages.flashcardTypedAnswer}</option>` : ""}
        ${imageSource ? `<option value="imageOcclusion">${window.siyuan.languages.flashcardImageOcclusion}</option>` : ""}
        ${blockIDs.length >= 3 ? `<option value="choiceSingle">${window.siyuan.languages.flashcardChoiceSingle}</option><option value="choiceMultiple">${window.siyuan.languages.flashcardChoiceMultiple}</option>` : ""}
        ${pluginTypes.map((item) => `<option value="${escapeAttr(item.sourceType)}">${escapeHtml(item.registration.displayName || item.registration.typeName)}</option>`).join("")}
    </select>
</label>
<div data-type="richCellWarning" class="b3-label__text ft__error fn__none">${window.siyuan.languages.flashcardRichCellUnsupported}</div>
${clozeEditorHTML}
${imageEditorHTML}
${choiceEditorHTML}
${typedEditorHTML}
${blockIDs.length >= 2 ? "<div data-type=\"multiLineEditor\" class=\"fn__none card__v2-advanced-section\"></div>" : ""}
<div class="card__v2-advanced-summary"><span>${window.siyuan.languages.blockCount}</span><strong>${blockIDs.length}</strong></div>
${edit ? "" : `<label class="b3-label b3-label--inner card__v2-advanced-field">
    <div class="b3-label__text">${window.siyuan.languages.flashcardReviewSet}</div>
    <select data-type="reviewSets" class="b3-select fn__block" multiple size="${Math.min(6, Math.max(2, revisions.length))}">
        ${revisions.map((revision) => `<option value="${escapeAttr(revision.entityID)}">${escapeHtml(getFlashcardDeckDisplayName(revision.payload))}</option>`).join("")}
    </select>
</label>`}
</div>
<div class="b3-dialog__action">
    <button class="b3-button b3-button--cancel">${window.siyuan.languages.cancel}</button><div class="fn__space"></div>
    <button class="b3-button b3-button--text">${window.siyuan.languages.confirm}</button><div class="fn__space"></div>
    <button data-type="draftPreview" class="b3-button b3-button--outline">${window.siyuan.languages.flashcardPreview}</button>
</div>`,
                });
                const sourceID = edit?.sourceID || genUUID();
                dialog.element.querySelector('[data-type="sourceTags"]')?.addEventListener("click", () => {
                    openFlashcardV2SourceTags(sourceID, () => dialog.element.isConnected && dialog.element.dataset.dialogClosing !== "true");
                });
                const operationFor = createFlashcardV2Operation();
                const reviewSets = dialog.element.querySelector<HTMLSelectElement>('[data-type="reviewSets"]');
                if (reviewSets) {
                    enhanceFlashcardV2MultiSelect(reviewSets);
                }
                const buttons = dialog.element.querySelectorAll<HTMLButtonElement>(".b3-dialog__action .b3-button");
                const previewButton = buttons[2];
                ["input", "change", "click", "pointerup"].forEach((type) =>
                    dialog.element.addEventListener(type, () => draftPreview.invalidate(), true));
                const modeElement = dialog.element.querySelector('[data-type="mode"]') as HTMLSelectElement;
                const clozeElement = dialog.element.querySelector('[data-type="clozeEditor"]');
                const imageElement = dialog.element.querySelector('[data-type="imageEditor"]');
                const choiceElement = dialog.element.querySelector('[data-type="choiceEditor"]');
                const typedElement = dialog.element.querySelector('[data-type="typedEditor"]');
                const pointsElement = dialog.element.querySelector<HTMLElement>('[data-type="multiLineEditor"]');
                const multiLineMode = () => modeElement.value === "multiLineSteps" || modeElement.value === "multiLineAll";
                const isChoiceMode = () => modeElement.value === "choiceSingle" || modeElement.value === "choiceMultiple";
                let points: ReturnType<typeof bindFlashcardPoints>;
                let choices: ReturnType<typeof bindFlashcardPoints>;
                const selectedIDs = () => {
                    if (multiLineMode() && points) { return points.ids(); }
                    if (isChoiceMode() && choices) { return choices.ids(); }
                    return blockIDs;
                };
                const updateCount = () => {
                    dialog.element.querySelector(".card__v2-advanced-summary strong").textContent = String(selectedIDs().length);
                };
                const dynamicChoice = dialog.element.querySelector('[data-type="choiceDynamic"]') as HTMLInputElement;
                const dynamicChoiceCount = dialog.element.querySelector('[data-type="choiceDynamicCount"]') as HTMLInputElement;
                const clozeSelects = [...dialog.element.querySelectorAll<HTMLSelectElement>('[data-type="clozeGroups"]')];
                const clozeChoices = new Map(clozeSelects.map((select) =>
                    [select, enhanceFlashcardV2MultiSelect(select)]));
                dialog.element.querySelector('[data-type="sourceMembership"]')?.addEventListener("click",
                    () => openFlashcardV2Membership(membershipCardIDs, () => undefined));
                const hasUnwrittenMarks = () => clozePending || clozeTargets.some(target => preparedInline.pending.has(target.id));
                const usesInlineMarks = (mode: string) => usesInlineTargets &&
                    (mode === "cloze" || mode === "orderedSingle" || mode === "orderedCards");
                const hasRichCellMarks = (mode: string) => usesInlineMarks(mode) && clozeTargets.some(target => preparedInline.richCellIDs.has(target.id));
                const richCellWarning = dialog.element.querySelector('[data-type="richCellWarning"]');
                const hasValidClozeGroups = () => usesInlineTargets ?
                    clozeSelects.length > 0 && clozeSelects.every((select) => select.selectedOptions.length > 0) :
                    clozeSelects.some((select) => select.selectedOptions.length > 0);
                const updateConfirm = () => {
                    draftPreview.invalidate();
                    const clozeMode = modeElement.value === "cloze";
                    const orderedMode = modeElement.value === "orderedSingle" || modeElement.value === "orderedCards";
                    const imageMode = modeElement.value === "imageOcclusion";
                    const choiceMode = isChoiceMode();
                    const unsupported = hasRichCellMarks(modeElement.value);
                    richCellWarning.classList.toggle("fn__none", !unsupported);
                    buttons[1].disabled = dialog.element.getAttribute("aria-busy") === "true" || unsupported ||
                        (clozeMode || orderedMode) && clozeTargets.length === 0 ||
                        clozeMode && !hasValidClozeGroups() ||
                        imageMode && !imageEditor?.hasShapes() ||
                        choiceMode && !choices?.correctOptionIndexes().length;
                    const unavailable = modeElement.value.startsWith("plugin:") || choiceMode && dynamicChoice?.checked ||
                        imageMode && imageEditor?.getConfig().assetID !== persistedImageAsset;
                    previewButton.disabled = buttons[1].disabled || previewButton.dataset.busy === "true" || unavailable;
                    previewButton.title = unavailable ? window.siyuan.languages.flashcardDraftPreviewUnsupported : "";
                };
                dialog.element.querySelector<HTMLButtonElement>('[data-type="includeNewMarks"]')
                    ?.addEventListener("click", (event) => {
                        const previousLength = clozeTargets.length;
                        const appended = appendFlashcardV2ClozeTargets({
                            targets: clozeTargets,
                            groupOrder: clozeGroupOrder,
                            assignments: Object.fromEntries(clozeSelects.map((select) =>
                                [clozeTargets[Number(select.dataset.targetIndex)].id,
                                    [...select.selectedOptions].map((option) => option.value)])),
                        }, newInlineTargets, genUUID);
                        clozeTargets.push(...appended.targets.slice(previousLength));
                        clozeGroupOrder.splice(0, clozeGroupOrder.length, ...appended.groupOrder);
                        const holder = dialog.element.querySelector('[data-type="clozeTargets"]');
                        holder.insertAdjacentHTML("beforeend", clozeTargets.slice(previousLength)
                            .map((target, index) => clozeTargetHTML(target, previousLength + index,
                                new Set(appended.assignments[target.id]))).join(""));
                        const addedSelects = [...holder.querySelectorAll<HTMLSelectElement>('[data-type="clozeGroups"]')]
                            .slice(previousLength);
                        addedSelects.forEach((select) => {
                            select.addEventListener("change", updateConfirm);
                            clozeChoices.set(select, enhanceFlashcardV2MultiSelect(select));
                        });
                        clozeSelects.push(...addedSelects);
                        dialog.element.querySelector('[data-type="clozeEmpty"]')?.remove();
                        (event.currentTarget as HTMLButtonElement).disabled = true;
                        renderClozeGroupOptions();
                    });
                const groupList = dialog.element.querySelector<HTMLElement>('[data-type="clozeGroupOrder"]');
                const refreshGroupHandles = bindFlashcardReorder(groupList, (from, to) => {
                    clozeGroupOrder.splice(to, 0, ...clozeGroupOrder.splice(from, 1));
                    renderClozeGroupOptions();
                });
                const updateGroupLabels = () => {
                    const labels = new Map<string, string[]>();
                    clozeSelects.forEach(select => {
                        const target = clozeTargets[Number(select.dataset.targetIndex)];
                        for (const option of select.selectedOptions) {
                            if (!labels.has(option.value)) { labels.set(option.value, []); }
                            labels.get(option.value).push(target.label);
                        }
                    });
                    clozeGroupOrder.forEach((id, index) => {
                        const text = groupList.children[index].querySelector(".b3-list-item__text");
                        text.textContent = [window.siyuan.languages.group + " " + (index + 1), ...(labels.get(id) || [])].join(" · ");
                    });
                    refreshGroupHandles();
                };
                dialog.element.querySelector('[data-type="clozeTargets"]').addEventListener("change", event => {
                    if ((event.target as HTMLElement).dataset.type === "clozeGroups") { updateGroupLabels(); }
                });
                const renderClozeGroupOptions = () => {
                    clozeSelects.forEach((select) => {
                        const selected = new Set([...select.selectedOptions].map((option) => option.value));
                        select.innerHTML = clozeGroupOrder.map((groupID, groupIndex) =>
                            `<option value="${escapeAttr(groupID)}"${selected.has(groupID) ? " selected" : ""}>${groupIndex + 1}</option>`).join("");
                    });
                    clozeChoices.forEach((render) => render());
                    groupList.innerHTML =
                        clozeGroupOrder.map(groupID => `<div class="b3-list-item b3-list-item--narrow" data-group-id="${escapeAttr(groupID)}">
<span class="b3-list-item__text"></span>
<button type="button" data-type="removeClozeGroup" class="block__icon block__icon--show block__icon--inset block__icon--warning ariaLabel" aria-label="${escapeAttr(window.siyuan.languages.delete)}"><svg aria-hidden="true"><use xlink:href="#iconTrashcan"></use></svg></button>
</div>`).join("");
                    updateGroupLabels();
                    updateConfirm();
                };
                groupList.addEventListener("click", (event) => {
                    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-type]");
                    const groupID = button?.closest<HTMLElement>("[data-group-id]")?.dataset.groupId;
                    const groupIndex = clozeGroupOrder.indexOf(groupID);
                    if (button?.dataset.type !== "removeClozeGroup" || button.disabled || groupIndex < 0) { return; }
                    clozeGroupOrder.splice(groupIndex, 1);
                    renderClozeGroupOptions();
                });
                renderClozeGroupOptions();
                const replacementAllowed = async () => {
                    const candidates = await loadFlashcardV2ImageCandidates(imageSource.blockID, persistedImageAsset);
                    if (candidates?.length === 1 && candidates[0].edit.sourceID === sourceID) { return true; }
                    showMessage(candidates && candidates.length > 1 ? window.siyuan.languages.flashcardReplaceImageShared :
                        window.siyuan.languages.flashcardLoadFailed);
                    return false;
                };
                if (imageSource) {
                    imageEditor = bindFlashcardV2ImageEditor(imageElement, imageSource.assetID, updateConfirm,
                        edit?.sourceType === "image-occlusion" ? edit.generationConfig : undefined, imageSource.blockID);
                    if (edit?.sourceType === "image-occlusion") {
                        const attached = () => dialog.element.isConnected && dialog.element.dataset.dialogClosing !== "true";
                        void loadFlashcardImageGroupCards(sourceID).then(groups => {
                            if (attached()) { imageEditor.loadSuspensions(groups); }
                        }).catch(error => {
                            if (attached()) { console.error(error); showMessage(window.siyuan.languages.flashcardLoadFailed); }
                        });
                        const replace = imageElement.querySelector<HTMLButtonElement>('[data-type="replaceImageMaskAsset"]');
                        replace.classList.remove("fn__none");
                        void flashcardImageBlockWritable(imageSource.blockID).then(writable => {
                            if (attached()) { replace.disabled = !writable; }
                        }).catch(error => console.error(error));
                        replace.addEventListener("click", () => {
                            replace.disabled = true;
                            void replacementAllowed().then(allowed => {
                                if (allowed && attached()) { openFlashcardImageReplacement(imageSource.blockID, imageEditor.changeImage); }
                            }).catch(error => {
                                if (attached()) { console.error(error); showMessage(window.siyuan.languages.flashcardLoadFailed); }
                            }).finally(() => {
                                if (attached()) { replace.disabled = false; }
                            });
                        });
                    }
                }
                modeElement.addEventListener("change", () => {
                    const clozeMode = modeElement.value === "cloze";
                    const imageMode = modeElement.value === "imageOcclusion";
                    const choiceMode = isChoiceMode();
                    dialog.element.querySelector(".card__v2-advanced-dialog")?.toggleAttribute("data-image-mode", imageMode);
                    clozeElement.classList.toggle("fn__none", !clozeMode);
                    imageElement?.classList.toggle("fn__none", !imageMode);
                    choiceElement?.classList.toggle("fn__none", !choiceMode);
                    typedElement?.classList.toggle("fn__none", modeElement.value !== "typedAnswer");
                    pointsElement?.classList.toggle("fn__none", !multiLineMode());
                    const summary = (id: string) => flashcardV2BlockText(id, doms[id] || "");
                    const changed = () => {
                        updateCount();
                        updateConfirm();
                    };
                    if (multiLineMode() && !points) {
                        points = bindFlashcardPoints(pointsElement, blockIDs, summary, changed);
                    }
                    if (choiceMode) {
                        const multiple = modeElement.value === "choiceMultiple";
                        if (!choices) {
                            const correct = new Set(edit?.generationConfig.correctOptionIDs);
                            const correctIDs = edit?.references.filter(ref => ref.role.startsWith("option:") &&
                                correct.has(ref.role.slice("option:".length))).map(ref => ref.entityID) || [];
                            choices = bindFlashcardPoints(choiceElement.querySelector('[data-type="choiceOptions"]'),
                                blockIDs, summary, changed, {multiple, correctIDs, name: genUUID()});
                        } else {
                            choices.setMultiple(multiple);
                        }
                    }
                    updateCount();
                    updateConfirm();
                    if (imageMode) {
                        requestAnimationFrame(() => imageEditor?.redraw());
                    }
                });
                clozeSelects.forEach((select) => select.addEventListener("change", updateConfirm));
                dialog.element.querySelector('[data-type="addClozeGroup"]').addEventListener("click", () => {
                    clozeGroupOrder.push(genUUID());
                    renderClozeGroupOptions();
                });
                dynamicChoice?.addEventListener("change", () => {
                    dynamicChoiceCount.disabled = !dynamicChoice.checked;
                    updateConfirm();
                });
                modeElement.value = selectedImageAsset ? "imageOcclusion" : initialMode || flashcardV2AdvancedEditMode(edit);
                if (edit?.sourceType === "choice") {
                    (dialog.element.querySelector('[data-type="choiceRandomize"]') as HTMLInputElement).checked =
                        edit.generationConfig.randomize !== false;
                    if (dynamicChoice && dynamicChoiceCount) {
                        dynamicChoice.checked = !!edit.generationConfig.distractorQuery;
                        dynamicChoiceCount.value = String(edit.generationConfig.dynamicDistractorCount || 3);
                        dynamicChoiceCount.disabled = !dynamicChoice.checked;
                    }
                }
                if (edit?.sourceType === "typed-answer") {
                    (dialog.element.querySelector('[data-type="typedCaseSensitive"]') as HTMLInputElement).checked =
                        !!edit.generationConfig.caseSensitive;
                    (dialog.element.querySelector('[data-type="typedMatchDiacritics"]') as HTMLInputElement).checked =
                        !edit.generationConfig.ignoreDiacritics;
                }
                modeElement.dispatchEvent(new Event("change"));
                buttons[0].addEventListener("click", () => dialog.destroy());
                const submit = (preview = false) => {
                    const mode = modeElement.value;
                    if (!validateFlashcardV2Fields(dialog.element) ||
                        hasRichCellMarks(mode) ||
                        mode === "cloze" && !hasValidClozeGroups() ||
                        isChoiceMode() && !choices?.correctOptionIndexes().length ||
                        mode === "imageOcclusion" && !imageEditor?.hasShapes()) {
                        return;
                    }
                    const reviewSets = dialog.element.querySelector('[data-type="reviewSets"]') as HTMLSelectElement;
                    const reviewSetIDs = reviewSets ? [...reviewSets.selectedOptions].map((option) => option.value) : [];
                    const contextBlockIDs = mode === "cloze" && !usesInlineTargets ?
                        clozeSelects.filter((select) => select.selectedOptions.length === 0)
                            .map((select) => clozeTargets[Number(select.dataset.targetIndex)].blockID) : [];
                    const clozeGroups = mode === "cloze" ? clozeGroupOrder.map((groupID, displayOrder) => ({
                        id: groupID,
                        displayOrder,
                        ...(usesInlineTargets ? {
                            occlusionIDs: clozeSelects.filter((select) =>
                                [...select.selectedOptions].some((option) => option.value === groupID))
                                .map((select) => clozeTargets[Number(select.dataset.targetIndex)].id),
                        } : {
                            blockIDs: clozeSelects.filter((select) =>
                                [...select.selectedOptions].some((option) => option.value === groupID))
                                .map((select) => clozeTargets[Number(select.dataset.targetIndex)].blockID),
                        }),
                    })) : undefined;
                    if (preview && (mode.startsWith("plugin:") ||
                        (mode === "choiceSingle" || mode === "choiceMultiple") && dynamicChoice?.checked ||
                        mode === "imageOcclusion" && imageEditor.getConfig().assetID !== persistedImageAsset)) {
                        showMessage(window.siyuan.languages.flashcardDraftPreviewUnsupported);
                        return;
                    }
                    if (mode.startsWith("plugin:")) {
                        const pluginType = pluginTypes.find((item) => item.sourceType === mode);
                        if (pluginType?.registration.create) {
                            void submitFlashcardV2Form(dialog.element, async () => {
                                await pluginType.registration.create({blockIDs, reviewSetIDs});
                                allowClose = true;
                                dialog.destroy();
                                return true;
                            });
                        }
                        return;
                    }
                    const payload = {
                        sourceID,
                        expectedRevisionID: imageSavedRevision || edit?.expectedRevisionID,
                        mode,
                        blockIDs: mode === "imageOcclusion" ? [imageSource.blockID] : selectedIDs(),
                        contextBlockIDs: contextBlockIDs.length ? contextBlockIDs : undefined,
                        clozeGroups,
                        inlineOcclusions: !usesInlineMarks(mode) || !clozeTargets.length ? undefined : mode === "cloze" ?
                            clozeTargets.map(({id, blockID, displayOrder}) => ({id, blockID, displayOrder})) :
                            flashcardV2OrderedOcclusions(clozeTargets, preparedInline.previousIDs,
                                edit ? edit.generationConfig.steps || [] : undefined),
                        imageConfig: mode === "imageOcclusion" ? imageEditor.getConfig() : undefined,
                        correctOptionIndexes: mode === "choiceSingle" || mode === "choiceMultiple" ?
                            choices.correctOptionIndexes() :
                            undefined,
                        randomizeOptions: mode === "choiceSingle" || mode === "choiceMultiple" ?
                            (dialog.element.querySelector('[data-type="choiceRandomize"]') as HTMLInputElement).checked :
                            undefined,
                        distractorQuery: (mode === "choiceSingle" || mode === "choiceMultiple") &&
                        dynamicChoice?.checked ? edit?.generationConfig.distractorQuery ||
                            {version: 1, root: {operator: "matchAll"}} : undefined,
                        dynamicDistractors: (mode === "choiceSingle" || mode === "choiceMultiple") &&
                        dynamicChoice?.checked ? Math.min(50, Math.max(1, Number(dynamicChoiceCount.value) || 1)) :
                            undefined,
                        typedConfig: mode === "typedAnswer" ? {
                            caseSensitive: (dialog.element.querySelector('[data-type="typedCaseSensitive"]') as
                                HTMLInputElement).checked,
                            ignoreDiacritics: !(dialog.element.querySelector('[data-type="typedMatchDiacritics"]') as
                                HTMLInputElement).checked,
                            fuzzyMaxDistance: edit?.generationConfig.fuzzyMaxDistance,
                            fuzzyMaxRatio: edit?.generationConfig.fuzzyMaxRatio ?? 0.1,
                            trimWhitespace: edit?.generationConfig.trimWhitespace ?? true,
                            collapseWhitespace: edit?.generationConfig.collapseWhitespace ?? true,
                        } : undefined,
                        reviewSetIDs: edit || imageSavedRevision ? undefined : reviewSetIDs,
                    };
                    if (preview) {
                        previewButton.dataset.busy = "true";
                        previewButton.disabled = true;
                        void draftPreview.run(async () => {
                            const pending = payload.inlineOcclusions?.map(mark => mark.id).filter(id =>
                                preparedInline.pending.has(id) || clozePending && id === clozeDraft.occlusionID);
                            const request = {...payload, pendingInlineOcclusionIDs: pending?.length ? pending : undefined};
                            delete request.expectedRevisionID;
                            delete request.reviewSetIDs;
                            let result: {models: ReturnType<typeof readFlashcardV2RenderModel>[], doms: Record<string, string>};
                            let failed = false;
                            await fetchPost("/api/flashcard/previewAdvancedSource", request, (response) => {
                                result = {models: response.data.models.map(readFlashcardV2RenderModel), doms: response.data.doms};
                            }, undefined, () => { failed = true; }, undefined, 30000);
                            if (result && pending?.length) {
                                let snapshots = result.doms;
                                if (clozePending) {
                                    const id = clozeDraft.blockID;
                                    if (!clozeDraft.isCurrent() || snapshots[id] !== doms[id]) {
                                        return {changed: true};
                                    }
                                    snapshots = {...snapshots, [id]: clozeDraft.dom};
                                }
                                result.doms = preparedInline.previewDOMs(new Set(pending), snapshots);
                                if (!result.doms) { return {changed: true}; }
                            }
                            return {result, failed};
                        }, ({result, failed, changed}) => {
                            if (changed) {
                                showMessage(window.siyuan.languages.flashcardMarksChanged);
                                return;
                            }
                            if (failed) {
                                showMessage(window.siyuan.languages.flashcardLoadFailed);
                                return;
                            }
                            if (result?.models.length) {
                                openFlashcardV2Preview(result.models.map((model) => model.card.id), 0, result);
                            }
                        }, () => dialog.element.isConnected).catch((error) => {
                            console.error("Flashcard draft preview failed", error);
                        }).finally(() => {
                            delete previewButton.dataset.busy;
                            updateConfirm();
                        });
                        return;
                    }
                    const operation = operationFor(payload);
                    void submitFlashcardV2Form(dialog.element, async () => {
                        if (usesInlineMarks(mode) && hasUnwrittenMarks()) {
                            const selected = new Set(clozeTargets.map(target => target.id));
                            const changes = preparedInline.changesFor(selected);
                            if (!changes) { return window.siyuan.languages.flashcardMarksChanged; }
                            if (clozePending) {
                                const draft = changes.get(clozeDraft.blockID);
                                if (changes.size !== (draft ? 1 : 0)) { return window.siyuan.languages.flashcardMarksChanged; }
                                if (!await clozeDraft.save(draft?.after.outerHTML || clozeDraft.dom)) { return false; }
                            } else {
                                const current = await fetchSyncPost("/api/block/getBlockDOMs", {ids: [...changes.keys()]});
                                if (current.code !== 0 || !current.data) { return false; }
                                const blocks = flashcardV2MarkUpdates(changes, current.data);
                                if (!blocks) { return window.siyuan.languages.flashcardMarksChanged; }
                                if (blocks.length && (await fetchSyncPost("/api/block/batchUpdateBlock", {blocks})).code !== 0) {
                                    return false;
                                }
                            }
                            // 卡源保存重试不重复覆盖已经写入的标记。
                            clozePending = false;
                            selected.forEach(id => preparedInline.pending.delete(id));
                        }
                        let saved = false;
                        const onSaved = () => {
                            saved = true;
                            allowClose = true;
                            payload.blockIDs.forEach(id => markFlashcardV2SourceBlock(id));
                            if (edit) { void refreshFlashcardV2Badges(); }
                            if (!edit && payload.imageConfig) {
                                const showOther = payload.imageConfig.frontMode === "hideCurrent";
                                if (showOther !== !!window.siyuan.config.flashcard.showOtherImageMasks) {
                                    void flashcardConfigApi.patch("showOtherImageMasks", showOther)
                                        .catch(error => console.error("Flashcard image preference save failed", error));
                                }
                            }
                            dialog.destroy();
                            callback?.();
                        };
                        const request = {...payload, operationID: operation.operationID};
                        if (payload.imageConfig) {
                            const signature = JSON.stringify({...payload, expectedRevisionID: undefined, reviewSetIDs: undefined});
                            if (signature !== imageSavedPayload) {
                                const nextAsset = payload.imageConfig.assetID;
                                const result = edit || imageSavedRevision ? await saveFlashcardImageSource({
                                    ...request, updatedAt: operation.changedAt,
                                }, nextAsset !== persistedImageAsset ? {
                                    blockID: imageSource.blockID, from: persistedImageAsset, to: nextAsset, checkSource: replacementAllowed,
                                } : undefined) : await fetchSyncPost("/api/flashcard/createAdvancedSource", {
                                    ...request, createdAt: operation.changedAt,
                                }).then(response => response.code === 0 ? response.data : undefined);
                                if (!result) { return false; }
                                imageSavedRevision = result.sourceRevision.revisionID;
                                imageSavedPayload = signature;
                                persistedImageAsset = nextAsset;
                            }
                            if (!await saveFlashcardImageGroupSuspensions(sourceID, imageEditor.groupSuspensions())) { return false; }
                            onSaved();
                            return true;
                        }
                        if (edit) {
                            await fetchPost("/api/flashcard/updateAdvancedSource", {
                                ...request, updatedAt: operation.changedAt,
                            }, onSaved);
                        } else {
                            await fetchPost("/api/flashcard/createAdvancedSource", {
                                ...request, createdAt: operation.changedAt,
                            }, onSaved);
                        }
                        return saved;
                    });
                };
                buttons[1].addEventListener("click", () => submit());
                previewButton.addEventListener("click", () => submit(true));
            };
            void fetchPost("/api/block/getBlockDOMs", {ids: blockIDs}, (domResponse) => {
                if (clozeDraft && !clozeDraft.isCurrent()) { return; }
                const doms = domResponse.data as Record<string, string>;
                const asset = selectedImageAsset || (edit?.sourceType === "image-occlusion" ? edit.generationConfig.assetID : undefined);
                const imageSource = blockIDs.length === 1 ?
                    flashcardV2ImageSource(blockIDs[0], doms[blockIDs[0]] || "", asset) : undefined;
                if (asset && !imageSource) {
                    showMessage(window.siyuan.languages.refExpired);
                    return;
                }
                openDialog(doms, imageSource);
            });
        });
    });
};

const openFlashcardV2AdvancedSourcePicker = (blockIDs: string[], candidates: IFlashcardV2AdvancedCandidate[],
    callback?: () => void, clozeDraft?: IFlashcardV2ClozeDraft, imageAsset?: string) => {
    const dialog = new Dialog({
        titleIcon: "iconSettings",
        title: window.siyuan.languages.configGroupAdvanced,
        width: isMobile() ? "92vw" : "520px",
        content: `<div class="b3-dialog__content card__v2-review-picker"><ul class="b3-list b3-list--background">
<li><button type="button" data-type="newAdvancedSource" class="b3-list-item b3-list-item--narrow">
<svg class="b3-list-item__graphic"><use xlink:href="#iconAdd"></use></svg>
<span class="b3-list-item__text">${window.siyuan.languages.new}</span>
</button></li>
${candidates.map((candidate, index) => `<li><button type="button" data-candidate-index="${index}" class="b3-list-item b3-list-item--narrow">
<svg class="b3-list-item__graphic"><use xlink:href="#iconEdit"></use></svg>
<span class="b3-list-item__text">${window.siyuan.languages.edit} - ${escapeHtml(flashcardV2AdvancedModeLabel(candidate.edit))}</span>
<span class="b3-list-item__meta">${escapeHtml(new Date(candidate.updatedAt).toLocaleString())}</span>
</button></li>`).join("")}
</ul></div>
<div class="b3-dialog__action"><button class="b3-button b3-button--cancel">${window.siyuan.languages.cancel}</button></div>`,
    });
    dialog.element.querySelector(".b3-button--cancel").addEventListener("click", () => dialog.destroy());
    dialog.element.addEventListener("click", (event) => {
        const item = (event.target as HTMLElement).closest<HTMLElement>("[data-type='newAdvancedSource'], [data-candidate-index]");
        if (!item) {
            return;
        }
        const candidateIndex = item.dataset.candidateIndex;
        dialog.destroy();
        if (candidateIndex === undefined) {
            openFlashcardV2AdvancedSourceEditor(blockIDs, undefined, callback, imageAsset,
                clozeDraft ? "cloze" : undefined, clozeDraft);
        } else {
            const edit = candidates[Number(candidateIndex)].edit;
            if (edit.sourceType === "block") {
                void openFlashcardV2QuickSourceEditor(edit, callback);
            } else {
                openFlashcardV2AdvancedSourceEditor(blockIDs, clozeDraft && !clozeSourceSupportsInlineGroups(edit) ? undefined : edit,
                    callback, undefined, clozeDraft ? "cloze" : undefined, clozeDraft);
            }
        }
    });
};

export const openFlashcardV2ImageSource = (blockID: string, asset: string) => {
    ensureFlashcardV2(() => {
        void loadFlashcardV2ImageCandidates(blockID, asset).then(candidates => {
            if (!candidates) {
                showMessage(window.siyuan.languages.flashcardLoadFailed);
            } else if (candidates.length > 1) {
                openFlashcardV2AdvancedSourcePicker([blockID], candidates, undefined, undefined, asset);
            } else {
                openFlashcardV2AdvancedSourceEditor([blockID], candidates[0]?.edit, undefined, asset);
            }
        });
    });
};

export const getFlashcardV2BadgeMenuItems = async (blocks: ReadonlyMap<string, Element>, writable: boolean,
    isCurrent: () => boolean): Promise<IMenu[]> => {
    const lang = window.siyuan.languages;
    const now = Date.now();
    const results = await Promise.all(Array.from(blocks.keys(), async blockID => ({
        blockID,
        data: await fetchFlashcardV2Data<{cards: IFlashcardSearchResult[]}>("/api/flashcard/queryCards", {
            query: {
                version: 1,
                root: {operator: "predicate", field: "blockID", comparator: "equal", value: blockID},
            },
            options: {
                now, includeInactive: true, includeSuspended: true, includeBuried: true,
                includePaused: true,
            },
        }),
    })));
    const menuItems: IMenu[] = [];
    const showImageMasks = isMobile() || window.matchMedia("(any-pointer: coarse)").matches;
    const sources = new Map<string, IFlashcardSearchResult[]>();
    const sourceBlocks = new Map<string, string>();
    for (const {blockID, data} of results) {
        for (const card of data?.cards || []) {
            if (card.sourceStatus !== "active" ||
                !["active", "disabledByTemplate"].includes(card.card.generationStatus)) {
                continue;
            }
            const sourceID = card.card.sourceID;
            if (!sources.has(sourceID)) {
                sources.set(sourceID, []);
                sourceBlocks.set(sourceID, blockID);
            }
            // 同行合并的多个来源块可能引用同一卡源，只保留首个命中块的查询结果。
            if (sourceBlocks.get(sourceID) === blockID) {
                sources.get(sourceID).push(card);
            }
        }
    }
    const typeLabels = flashcardV2SourceTypeLabels();
    const blockNumbers = new Map(results.map(({blockID}, index) => [blockID, index + 1]));
    const activeSources = [...sources].filter(([, cards]) => cards.some(card => card.card.generationStatus === "active"));
    const openSources = (ids: string[], blockID?: string) => {
        const context: IFlashcardQueryExpression = {operator: "predicate", field: "sourceID", comparator: "in", value: ids};
        const scopeSwitch: IFlashcardManagementScopeSwitch | undefined = blockID ? {
            label: "flashcardIncludeOtherBlockSources", expanded: false, narrow: context,
            wide: {operator: "predicate", field: "blockID", comparator: "equal", value: blockID},
        } : undefined;
        openFlashcardManagement("", lang.flashcardManageCards, `sources:${[...ids].sort().join(",")}`, {context},
            undefined, undefined, scopeSwitch);
    };
    let position = 0;
    for (const [sourceID, cards] of sources) {
        const active = cards.filter(card => card.card.generationStatus === "active");
        if (!active.length) {
            continue;
        }
        const {sourceType} = cards[0];
        const matchedBlock = sourceBlocks.get(sourceID);
        const items: IMenu[] = [{
            label: lang.flashcardPreview,
            icon: "iconPreview",
            click: () => openFlashcardV2Preview(active.map(card => card.card.id)),
        }, {
            label: lang.flashcardViewInManagement,
            icon: "iconList",
            click: () => openSources([sourceID], activeSources.some(([id]) =>
                id !== sourceID && sourceBlocks.get(id) === matchedBlock) ? matchedBlock : undefined),
        }];
        if (showImageMasks && sourceType === "image-occlusion") {
            items.push({
                label: lang.flashcardImageShowMasks,
                icon: "iconImage",
                click: () => {
                    void loadFlashcardV2AdvancedCandidate(active[0]).then(candidate => {
                        if (!isCurrent()) {
                            return;
                        }
                        const config = candidate?.edit.generationConfig;
                        const image = Array.from(blocks.get(cards[0].sourceBlockID)?.querySelectorAll<HTMLImageElement>(
                            "img[data-src]") || []).find(item => item.getAttribute("data-src") === config?.assetID);
                        if (image) {
                            showFlashcardImageOutline(image, config.shapes || []);
                        }
                    });
                },
            });
        }
        if (writable) {
            items.unshift({label: lang.new, icon: "iconAdd", click: () => {
                void fetchPost("/api/flashcard/getRenderModel", {cardID: active[0].card.id}, ({data}) => {
                    if (!isCurrent() || window.siyuan.config.readonly) {
                        return;
                    }
                    const sourceBlocks = [...new Set(data.references.filter(reference => reference.entityType === "block")
                        .sort((left, right) => left.sort - right.sort).map(reference => reference.entityID))];
                    if (sourceBlocks.length > 0) {
                        openFlashcardV2AdvancedSourceEditor(sourceBlocks);
                    } else {
                        showMessage(lang.emptyContent);
                    }
                });
            }});
            if (sourceType === "anki") {
                // 一条笔记可以生成多张卡片，同一模板的多个挖空只显示一次。
                const templates = [...new Map(active.map(({card}) => [card.templateID, card.id])).values()];
                const openFields = (id: string) => openFlashcardAnkiFields(id, isCurrent);
                items.push({
                    label: lang.flashcardAnkiFields,
                    icon: "iconFilter",
                    click: templates.length === 1 ? () => openFields(templates[0]) : undefined,
                    submenu: templates.length > 1 ? await Promise.all(templates.map(async (cardID, index) => {
                        const model = await fetchFlashcardV2Data<FlashcardV2CardRenderModel>("/api/flashcard/getRenderModel", {cardID});
                        return {
                            label: escapeHtml(model?.template.name || String(index + 1)),
                            click: () => openFields(cardID),
                        };
                    })) : undefined,
                });
            }
            if (["block", "cloze"].includes(sourceType) && cards[0].sourceBlockID) {
                items.push(markReviewMenu(sourceID, cards[0].sourceBlockID, isCurrent,
                    () => { void refreshFlashcardV2Badges(); }, active[0].card.variantData));
            }
            if (sourceType === "qa") {
                const directions = [
                    {direction: "forward", label: lang.flashcardDirectionForward},
                    {direction: "reverse", label: lang.flashcardDirectionReverse},
                    {direction: "bidirectional", label: lang.flashcardDirectionBidirectional},
                ] as const;
                const current = basicSourceDirection(cards);
                items.push({
                    label: lang.flashcardDirectionSettings,
                    icon: "iconBoth",
                    submenu: directions.map(({direction, label}) => ({
                        label, checked: direction === current,
                        click: () => {
                            if (direction !== current) {
                                void fetchPost("/api/flashcard/updateBasicDirection", {
                                    operationID: genUUID(), sourceID, direction, updatedAt: Date.now(),
                                });
                            }
                        },
                    })),
                });
            }
            const variantLabel = (card: IFlashcardSearchResult, index: number) =>
                card.card.variantKey === "forward" ? lang.flashcardDirectionForward :
                    card.card.variantKey === "reverse" ? lang.flashcardDirectionReverse : String(index + 1);
            const suspensionItems: IMenu[] = active.map((card, index) => {
                const suspended = card.reviewState.suspended;
                const label = suspended ? lang.flashcardResumeReview : lang.flashcardReviewSuspend;
                return {
                    label: active.length > 1 ? variantLabel(card, index) + " - " + label : label,
                    icon: suspended ? "iconPlayOutline" : "iconPause",
                    bind: suspended ? undefined : (element) => { element.title = lang.flashcardReviewSuspendTip; },
                    click: () => {
                        void fetchPost("/api/flashcard/manageCards", {
                            operationID: genUUID(), cardIDs: [card.card.id],
                            action: suspended ? "resume" : "suspend", changedAt: Date.now(),
                        });
                    },
                };
            });
            items.push(...suspensionItems);
            items.push({
                label: lang.flashcardSourcePreset,
                icon: "iconSettings",
                click: () => {
                    fetchPost("/api/flashcard/listEntities", {
                        entityType: "schedulerPreset", options: {limit: 1000, offset: 0},
                    }, (response) => {
                        if (!isCurrent() || window.siyuan.config.readonly) { return; }
                        const presets = response.data.entities.map(revision =>
                            readFlashcardV2Revision(revision, isFlashcardPreset).payload);
                        openFlashcardV2SourcePreset(sourceID, cards[0].defaultPresetID, presets, undefined,
                            () => isCurrent() && !window.siyuan.config.readonly);
                    });
                },
            });
            if (sourceType === "block") {
                items.push({label: lang.configGroupAdvanced, icon: "iconSettings", click: () => {
                    void openFlashcardV2ExistingQuickSource(active[0], isCurrent);
                }});
            } else if (advancedSourceTypes.includes(sourceType)) {
                items.push({label: lang.configGroupAdvanced, icon: "iconSettings", click: () => {
                    void loadFlashcardV2AdvancedCandidate(active[0]).then(candidate => {
                        if (!candidate?.edit.references.length || !isCurrent()) {
                            return;
                        }
                        openFlashcardV2AdvancedSource(candidate.edit.references.map(reference => reference.entityID),
                            candidate.edit);
                    });
                }});
            }
            items.push({label: lang.flashcardSourceTags, icon: "iconTag",
                click: () => openFlashcardV2SourceTags(sourceID, isCurrent)});
            const openDecks = (cardID: string) => {
                const canEdit = () => isCurrent() && !window.siyuan.config.readonly;
                if (!canEdit()) { return; }
                void openFlashcardV2CardDecks(cardID, undefined, canEdit).catch(() => {
                    if (canEdit()) { showMessage(lang.flashcardLoadFailed); }
                });
            };
            items.push({
                label: lang.flashcardCurrentCardDecks, icon: "iconDeck",
                click: active.length === 1 ? () => openDecks(active[0].card.id) : undefined,
                submenu: active.length > 1 ? active.map((card, index) => ({
                    label: variantLabel(card, index), click: () => openDecks(card.card.id),
                })) : undefined,
            });
            items.push({label: lang.flashcardRemoveSource, icon: "iconTrashcan", click: () => {
                void confirmFlashcardSourceRemoval(sourceID, undefined, undefined, () => isCurrent() && !window.siyuan.config.readonly);
            }});
        }
        if (activeSources.length > 1) {
            const number = blocks.size > 1 ? blockNumbers.get(matchedBlock) : ++position;
            menuItems.push({label: `${number}. ${escapeHtml(typeLabels[sourceType] || sourceType)}`, submenu: items});
        } else {
            menuItems.push(...items);
        }
    }
    if (activeSources.length > 1) {
        menuItems.push({type: "separator"}, {
            label: lang.flashcardViewAllInManagement,
            icon: "iconList",
            click: () => openSources(activeSources.map(([id]) => id)),
        });
    }
    if (results.some(result => !result.data)) {
        menuItems.push({label: lang.flashcardLoadFailed, disabled: true});
    } else if (!menuItems.length) {
        menuItems.push({label: lang.emptyContent, disabled: true});
    }
    return menuItems;
};

const clozeSourceSupportsInlineGroups = (edit: IFlashcardV2AdvancedEdit) =>
    edit.generationConfig.occlusions?.length > 0 && !edit.references.some(reference => reference.role.startsWith("occlusion:"));

const showFlashcardV2CreationMessage = (messageID: string, title: string, addPoint?: string) => {
    const lang = window.siyuan.languages;
    showMessage(`<div class="b3-snackbar__actions"><div class="b3-snackbar__body">${escapeHtml(title)}</div>
${addPoint ? `<button type="button" data-type="addFlashcardPoint" class="b3-button b3-button--white b3-button--wrap b3-snackbar__action">${escapeHtml(addPoint)}</button>` : ""}
<button type="button" data-type="undoFlashcardSource" class="b3-button b3-button--white b3-button--wrap b3-snackbar__action">${escapeHtml(lang.undo)}</button>
<button type="button" data-type="adjustFlashcardSource" class="b3-button b3-button--white b3-button--wrap b3-snackbar__action">${escapeHtml(lang.flashcardAdjustClozeGroup)}</button></div>`, addPoint ? 0 : 6000, "info", messageID);
    const message = document.querySelector<HTMLElement>(`#message [data-id="${messageID}"] .b3-snackbar__actions`);
    message?.addEventListener("mousedown", event => {
        if (event.target instanceof HTMLButtonElement) { event.preventDefault(); }
    });
    return message;
};

const createQuickFlashcardV2ClozeGroup = async (draft: IFlashcardV2ClozeDraft, edit?: IFlashcardV2AdvancedEdit) => {
    const blockIDs = [draft.blockID];
    const occlusions = edit?.generationConfig.occlusions || [];
    if (occlusions.length > 0) {
        const snapshot = document.createElement("template");
        snapshot.innerHTML = draft.dom;
        const marks = new Set(Array.from(snapshot.content.querySelectorAll<HTMLElement>('span[data-type~="mark"][data-occlusion-id]'),
            mark => mark.dataset.occlusionId));
        if (occlusions.some(({id}) => !marks.has(id))) {
            openFlashcardV2AdvancedSourceEditor(blockIDs, edit, undefined, undefined, "cloze", draft);
            return;
        }
    }
    const sourceID = edit?.sourceID || genUUID();
    const groups = edit?.generationConfig.groups || [];
    const previous = {
        sourceID, blockIDs, mode: "cloze",
        inlineOcclusions: occlusions.map(({id, displayOrder}) => ({id, blockID: draft.blockID, displayOrder})),
        clozeGroups: groups.map(({id, displayOrder}) => ({
            id, displayOrder, occlusionIDs: occlusions.filter(occlusion => occlusion.groupIDs.includes(id)).map(item => item.id),
        })),
    };
    const next = {
        ...previous,
        inlineOcclusions: [...previous.inlineOcclusions, {id: draft.occlusionID, blockID: draft.blockID,
            displayOrder: Math.max(-1, ...occlusions.map(item => item.displayOrder)) + 1}],
        clozeGroups: [...previous.clozeGroups, {id: genUUID(), occlusionIDs: [draft.occlusionID],
            displayOrder: Math.max(-1, ...groups.map(item => item.displayOrder)) + 1}],
    };
    const retry = async <T>(send: () => Promise<T>) => {
        try { return await send(); } catch { return send(); }
    };
    const update = (payload: typeof next, expectedRevisionID: string) => {
        const request = {...payload, operationID: genUUID(), expectedRevisionID, updatedAt: Date.now()};
        return retry(() => fetchSyncPost("/api/flashcard/updateAdvancedSource", request));
    };
    const lifecycle = (action: "delete" | "restore", expectedRevision: string) => {
        const request = {sourceID, expectedRevision, action, operationID: genUUID(), changedAt: Date.now()};
        return retry(() => fetchSyncPost("/api/flashcard/manageSourceLifecycle", request));
    };
    const lang = window.siyuan.languages;
    if (!await draft.save(draft.dom)) { throw new Error(lang.flashcardSaveFailed); }
    const request = {...next, operationID: genUUID(), createdAt: Date.now()};
    const result = edit ? await update(next, edit.expectedRevisionID) :
        await retry(() => fetchSyncPost("/api/flashcard/createAdvancedSource", request));
    if (result.code !== 0) {
        await draft.restore();
        throw new Error(lang.flashcardSaveFailed);
    }
    const revisionID = result.data.sourceRevision.revisionID;
    markFlashcardV2SourceBlock(draft.blockID);
    const messageID = "flashcard-quick-cloze";
    const message = showFlashcardV2CreationMessage(messageID, lang.flashcardClozeGroupCreated);
    if (!message) { return; }
    message.querySelector('[data-type="undoFlashcardSource"]')?.addEventListener("click", () => {
        void submitFlashcardV2Form(message, async () => {
            if (!draft.canRestore()) { return false; }
            const undone = edit ? await update(previous, revisionID) : await lifecycle("delete", revisionID);
            if (undone.code !== 0) { return false; }
            let restored = false;
            try {
                restored = await draft.restore();
            } finally {
                if (!restored) {
                    const current = undone.data.sourceRevision.revisionID;
                    await (edit ? update(next, current) : lifecycle("restore", current));
                }
            }
            if (!restored) { return false; }
            if (message.isConnected) { hideMessage(messageID); }
            await refreshFlashcardV2Badges();
            return true;
        });
    });
    message.querySelector('[data-type="adjustFlashcardSource"]')?.addEventListener("click", () => {
        void submitFlashcardV2Form(message, async () => {
            const candidates = await loadFlashcardV2AdvancedCandidates(blockIDs, "cloze");
            const current = candidates?.find(candidate => candidate.edit.sourceID === sourceID);
            if (!current || !message.isConnected) { return false; }
            hideMessage(messageID);
            openFlashcardV2AdvancedSourceEditor(blockIDs, current.edit, undefined, undefined, "cloze",
                undefined, result.data.cards.created || []);
            return true;
        });
    });
};

const createQuickFlashcardV2TextSource = async (blockIDs: string[], mode: Exclude<TFlashcardAuthoringMode, "cloze">,
    draft: IFlashcardV2SlashDraft) => {
    if (!draft.isCurrent()) {
        draft.cancelled();
        return;
    }
    const lang = window.siyuan.languages;
    const sourceID = genUUID();
    const base = {sourceID, blockIDs, operationID: genUUID(), createdAt: Date.now()};
    const isChoice = mode === "choiceSingle" || mode === "choiceMultiple";
    const choiceDefaults = isChoice ? {correctOptionIndexes: [0], randomizeOptions: true} : {};
    const payload = mode === "qa" ? {...base, direction: "forward" as const} : {...base, mode,
        ...choiceDefaults,
        ...(mode === "typedAnswer" ? {typedConfig: {fuzzyMaxRatio: 0.1, trimWhitespace: true, collapseWhitespace: true}} : {}),
    };
    const retry = async <T>(send: () => Promise<T>) => {
        try { return await send(); } catch { return send(); }
    };
    const endpoint = mode === "qa" ? "/api/flashcard/createBasicSource" : "/api/flashcard/createAdvancedSource";
    const response = await retry(() => fetchSyncPost(endpoint, payload));
    if (response.code !== 0) {
        draft.failed();
        return;
    }
    let revisionID = response.data.sourceRevision.revisionID;
    blockIDs.forEach(id => markFlashcardV2SourceBlock(id));
    const messageID = "flashcard-quick-text";
    const message = showFlashcardV2CreationMessage(messageID, lang.flashcardQuickTextCreated,
        draft.bindPoints ? (isChoice ? lang.flashcardAddOption : lang.flashcardAddPoint) : undefined);
    if (!message) { return; }
    const finishPoints = draft.bindPoints?.(message, async ids => {
        const request = {sourceID, mode, blockIDs: ids, expectedRevisionID: revisionID,
            ...choiceDefaults,
            operationID: genUUID(), updatedAt: Date.now()};
        const updated = await retry(() => fetchSyncPost("/api/flashcard/updateAdvancedSource", request));
        if (updated.code !== 0) { throw new Error(lang.flashcardSaveFailed); }
        revisionID = updated.data.sourceRevision.revisionID;
        ids.forEach(id => markFlashcardV2SourceBlock(id));
    }, () => hideMessage(messageID));
    const lifecycle = (action: "delete" | "restore", expectedRevision: string) => {
        const request = {sourceID, action, expectedRevision, operationID: genUUID(), changedAt: Date.now()};
        return retry(() => fetchSyncPost("/api/flashcard/manageSourceLifecycle", request));
    };
    message.querySelector('[data-type="undoFlashcardSource"]')?.addEventListener("click", () => {
        void submitFlashcardV2Form(message, async () => {
            await finishPoints?.();
            const removed = await lifecycle("delete", revisionID);
            if (removed.code !== 0) { return false; }
            try {
                await draft.restore();
            } catch (error) {
                const restored = await lifecycle("restore", removed.data.sourceRevision.revisionID);
                if (restored.code === 0) { revisionID = restored.data.sourceRevision.revisionID; }
                throw error;
            }
            if (message.isConnected) { hideMessage(messageID); }
            await refreshFlashcardV2Badges();
            return true;
        });
    });
    message.querySelector('[data-type="adjustFlashcardSource"]')?.addEventListener("click", () => {
        void submitFlashcardV2Form(message, async () => {
            await finishPoints?.();
            const result = await fetchFlashcardV2Data<{cards: IFlashcardSearchResult[]}>("/api/flashcard/queryCards", {
                query: {version: 1, root: {operator: "predicate", field: "sourceID", comparator: "equal", value: sourceID}},
                options: {now: Date.now(), includeInactive: true, includeSuspended: true, includeBuried: true, includePaused: true},
            });
            if (!result?.cards.length || !message.isConnected || !draft.isCurrent()) { return false; }
            if (mode === "qa") {
                hideMessage(messageID);
                openFlashcardV2Direction(sourceID, result.cards, () => { void refreshFlashcardV2Badges(); });
                return true;
            }
            const candidate = await loadFlashcardV2AdvancedCandidate(result.cards[0]);
            if (!candidate || !message.isConnected || !draft.isCurrent()) { return false; }
            hideMessage(messageID);
            const ids = draft.bindPoints ? candidate.edit.references.map(reference => reference.entityID) : blockIDs;
            openFlashcardV2AdvancedSourceEditor(ids, candidate.edit, undefined, undefined, mode,
                undefined, response.data.cards.created || []);
            return true;
        });
    });
};

const quickClozeBlocks = new Set<string>();

export const openFlashcardV2SourceMode = (blockIDs: string[], mode: TFlashcardAuthoringMode, clozeDraft?: IFlashcardV2ClozeDraft,
    slashDraft?: IFlashcardV2SlashDraft) => {
    if (mode !== "cloze" && slashDraft) {
        ensureFlashcardV2(() => {
            void createQuickFlashcardV2TextSource(blockIDs, mode, slashDraft).catch(error => {
                console.error("Quick flashcard creation failed", error);
                showMessage(window.siyuan.languages.flashcardSaveFailed, 6000, "error");
            });
        }, slashDraft);
    } else if (mode === "qa") {
        openFlashcardV2BasicSource(blockIDs);
    } else if (mode === "cloze") {
        ensureFlashcardV2(() => {
            void loadFlashcardV2AdvancedCandidates(blockIDs, "cloze", !!clozeDraft).then(async candidates => {
                if (!candidates) {
                    showMessage(window.siyuan.languages.flashcardLoadFailed);
                    return;
                }
                const matching = candidates.filter(candidate => candidate.edit.sourceType === "cloze");
                if (matching.length > 1) {
                    if (!clozeDraft || clozeDraft.isCurrent()) {
                        openFlashcardV2AdvancedSourcePicker(blockIDs, matching, undefined, clozeDraft);
                    }
                } else if (!clozeDraft) {
                    openFlashcardV2AdvancedSourceEditor(blockIDs, matching[0]?.edit, undefined, undefined, mode, clozeDraft);
                } else if (clozeDraft.isCurrent() && !quickClozeBlocks.has(clozeDraft.blockID)) {
                    const edit = matching[0]?.edit;
                    quickClozeBlocks.add(clozeDraft.blockID);
                    try {
                        await createQuickFlashcardV2ClozeGroup(clozeDraft, edit && clozeSourceSupportsInlineGroups(edit) ? edit : undefined);
                    } finally {
                        quickClozeBlocks.delete(clozeDraft.blockID);
                    }
                }
            }).catch(error => {
                console.error("Flashcard cloze creation failed", error);
                showMessage(window.siyuan.languages.flashcardSaveFailed, 6000, "error");
            });
        });
    } else {
        openFlashcardV2AdvancedSourceEditor(blockIDs, undefined, undefined, undefined, mode);
    }
};

export const openFlashcardV2AdvancedSource = (blockIDs: string[], edit?: IFlashcardV2AdvancedEdit,
    callback?: () => void) => {
    if (blockIDs.length === 0) {
        return;
    }
    if (edit) {
        if (edit.sourceType === "block") {
            void openFlashcardV2QuickSourceEditor(edit, callback);
        } else {
            openFlashcardV2AdvancedSourceEditor(blockIDs, edit, callback);
        }
        return;
    }
    ensureFlashcardV2(() => {
        void loadFlashcardV2AdvancedCandidates(blockIDs).then((candidates) => {
            if (candidates.length === 0) {
                openFlashcardV2AdvancedSourceEditor(blockIDs, undefined, callback);
                return;
            }
            openFlashcardV2AdvancedSourcePicker(blockIDs, candidates, callback);
        });
    });
};

export const openFlashcardV2AnkiPreview = () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".apkg,application/zip";
    input.multiple = true;
    input.addEventListener("change", () => {
        const selected = Array.from(input.files || []);
        if (!selected.length) { return; }
        if (input.webkitdirectory || selected.length > 1) {
            const packages = selected.filter(file => /\.apkg$/i.test(file.name))
                .sort((a, b) => (a.webkitRelativePath || a.name).localeCompare(b.webkitRelativePath || b.name));
            if (!packages.length) {
                showMessage(window.siyuan.languages.emptyContent + " (.apkg)");
                return;
            }
            void openAnkiBatch(packages);
            return;
        }
        const file = selected[0];
        const formData = new ContractFormData({file});
        fetchPost("/api/flashcard/previewAnkiPackage", formData, (response) => {
            const preview = response.data as IAnkiPackagePreview;
            const unsupported = preview.unsupported ?? [];
            const notebooks = window.siyuan.notebooks.filter((notebook) => !notebook.closed && !notebook.encrypted);
            const importState = createFlashcardV2AnkiImportState();
            const dialog = new Dialog({
                beforeClose: () => { importState.close(); return true; },
                titleIcon: "iconDatabaseBackup",
                title: `Anki - ${window.siyuan.languages.dataMigration}`,
                width: isMobile() ? "92vw" : "720px",
                height: "70vh",
                content: `<div class="b3-dialog__content card__v2-panel">
${statisticsItem(window.siyuan.languages.total, preview.noteCount)}
${statisticsItem(window.siyuan.languages.riffCard, preview.cardCount)}
${statisticsItem(window.siyuan.languages.revisionCount, preview.reviewCount)}
${statisticsItem(window.siyuan.languages.assets, preview.mediaCount)}
<div class="card__v2-section-title">${window.siyuan.languages.template}</div>
<ul class="b3-list b3-list--background card__v2-panel-list">
${(preview.noteTypes ?? []).map((noteType) => `<li class="b3-list-item"><span class="b3-list-item__text">${escapeHtml(noteType.name)}</span><span class="b3-list-item__meta">${escapeHtml(noteType.conversion)} · ${noteType.noteCount}</span></li>`).join("")}
</ul>
<div class="card__v2-section-title">${window.siyuan.languages.flashcardReviewSet}</div>
<ul class="b3-list b3-list--background card__v2-panel-list">
${(preview.decks ?? []).map((deck) => `<li class="b3-list-item"><span class="b3-list-item__text">${escapeHtml(deck.name)}</span><span class="b3-list-item__meta">${deck.cardCount}</span></li>`).join("")}
</ul>
${unsupported.length === 0 ? "" : `<div class="ft__error">${unsupported.map(escapeHtml).join("<br>")}</div>`}
<label class="b3-label"><div class="b3-label__text">${window.siyuan.languages.targetNotebook}</div>
<select data-type="notebook" class="b3-select fn__block"${notebooks.length === 0 ? " disabled" : ""}>
${notebooks.map((notebook) => `<option value="${escapeAttr(notebook.id)}">${escapeHtml(notebook.name)}</option>`).join("")}
</select></label>
</div>
<div class="b3-dialog__action">
    <button class="b3-button b3-button--cancel">${window.siyuan.languages.cancel}</button><div class="fn__space"></div>
    <button data-type="import" class="b3-button b3-button--text"${notebooks.length === 0 ? " disabled" : ""}>${window.siyuan.languages.import}</button>
</div>`,
            });
            const buttons = dialog.element.querySelectorAll<HTMLButtonElement>(".b3-dialog__action .b3-button");
            buttons[0].addEventListener("click", () => {
                dialog.destroy();
            });
            buttons[1].addEventListener("click", () => {
                const notebookID = (dialog.element.querySelector('[data-type="notebook"]') as HTMLSelectElement).value;
                const attempt = importState.begin(file, notebookID);
                if (!attempt) {
                    return;
                }
                buttons[1].disabled = true;
                const target = dialog.element.querySelector<HTMLSelectElement>('[data-type="notebook"]');
                target.disabled = true;
                const finish = (saved: boolean) => {
                    attempt.finish(saved);
                    if (!importState.closed && !importState.pending) {
                        buttons[0].textContent = window.siyuan.languages.cancel;
                        buttons[1].disabled = false;
                        target.disabled = false;
                    }
                };
                const reportFailure = () => {
                    if (!importState.closed) {
                        showMessage(window.siyuan.languages.flashcardSaveFailed, 6000, "error");
                    }
                };
                ensureFlashcardV2(() => {
                    if (!attempt.start()) {
                        finish(false);
                        return;
                    }
                    buttons[0].textContent = window.siyuan.languages.close;
                    const importData = new ContractFormData({file: attempt.file, notebookID: attempt.notebookID,
                        operationID: attempt.operationID});
                    let saved = false;
                    fetchPost("/api/flashcard/importAnkiPackage", importData, (importResponse) => {
                        saved = true;
                        if (importState.closed) {
                            return;
                        }
                        const report = importResponse.data as IAnkiImportReport;
                        dialog.destroy();
                        new Dialog({
                            titleIcon: "iconCheck",
                            title: window.siyuan.languages.imported,
                            width: isMobile() ? "92vw" : "520px",
                            content: `<div class="b3-dialog__content">
${statisticsItem(window.siyuan.languages.doc, report.notes)}
${statisticsItem(window.siyuan.languages.riffCard, report.cards)}
${statisticsItem(window.siyuan.languages.revisionCount, report.reviewEvents)}
${statisticsItem(window.siyuan.languages.flashcardReviewSet, report.reviewSets)}
${statisticsItem(window.siyuan.languages.flashcardTag, report.tags)}
${statisticsItem(window.siyuan.languages.assets, report.media)}
${statisticsItem(window.siyuan.languages.update, report.updatedSources)}
${statisticsItem(window.siyuan.languages.remove, report.retiredSources)}
</div>`,
                        });
                    }, undefined, reportFailure).finally(() => finish(saved));
                }, {cancelled: () => finish(false), failed: reportFailure, isCurrent: () => !importState.closed});
            });
        });
    }, {once: true});
    if (typeof input.webkitdirectory !== "boolean") {
        input.click();
        return;
    }
    const lang = window.siyuan.languages;
    const picker = new Dialog({
        title: lang.flashcardImportAnki,
        titleIcon: "iconUpload",
        width: isMobile() ? "92vw" : "420px",
        content: `<div class="b3-dialog__content fn__flex-column">
    <button class="b3-button b3-button--outline b3-button--touch">${lang.chooseFile} (.apkg)</button>
    <div class="fn__hr"></div>
    <button class="b3-button b3-button--outline b3-button--touch">${lang.markdownOpenFolder}</button>
</div>`,
    });
    picker.element.querySelectorAll("button.b3-button").forEach((button, index) => {
        button.addEventListener("click", () => {
            picker.destroy();
            input.webkitdirectory = index === 1;
            input.click();
        });
    });
};

const openAnkiBatch = async (files: File[]) => {
    const lang = window.siyuan.languages;
    const notebooks = window.siyuan.notebooks.filter(notebook => !notebook.closed && !notebook.encrypted);
    const items = files.map(file => ({file, ready: false, saved: false, operationID: genUUID()}));
    let closed = false;
    const dialog = new Dialog({
        beforeClose: () => { closed = true; return true; },
        titleIcon: "iconUpload",
        title: lang.flashcardImportAnki,
        width: isMobile() ? "92vw" : "720px",
        height: "70vh",
        content: `<div class="b3-dialog__content card__v2-panel card__v2-panel--with-actions">
<label class="b3-label"><div class="b3-label__text">${lang.targetNotebook}</div>
<select data-type="notebook" class="b3-select fn__block"${notebooks.length ? "" : " disabled"}>
${notebooks.map(notebook => `<option value="${escapeAttr(notebook.id)}">${escapeHtml(notebook.name)}</option>`).join("")}
</select></label>
<div data-type="progress" aria-live="polite"></div>
<ul class="b3-list b3-list--background card__v2-panel-list">
${files.map(file => `<li class="b3-list-item"><div class="fn__flex-1 ft__breakword">${escapeHtml(file.webkitRelativePath || file.name)}<div data-type="status"></div></div></li>`).join("")}
</ul></div>
<div class="b3-dialog__action">
    <button class="b3-button b3-button--cancel">${lang.cancel}</button><div class="fn__space"></div>
    <button class="b3-button b3-button--text" disabled>${lang.import}</button>
</div>`,
    });
    const [cancel, submit] = Array.from(dialog.element.querySelectorAll<HTMLButtonElement>(".b3-dialog__action .b3-button"));
    const target = dialog.element.querySelector<HTMLSelectElement>('[data-type="notebook"]');
    const progress = dialog.element.querySelector<HTMLElement>('[data-type="progress"]');
    const rows = dialog.element.querySelectorAll<HTMLElement>('[data-type="status"]');
    cancel.addEventListener("click", () => dialog.destroy());
    const update = (index: number, message: string, error = false) => {
        rows[index].textContent = message;
        rows[index].classList.toggle("ft__error", error);
    };
    // 只串行上传卡包，关闭后停止队列，已经开始的写入仍由内核完成。
    for (const [index, item] of items.entries()) {
        progress.textContent = `${lang.loading} ${index + 1} / ${items.length}`;
        const response = await fetchSyncPost("/api/flashcard/previewAnkiPackage",
            new ContractFormData({file: item.file}), undefined, false).catch((): undefined => undefined);
        if (closed) { return; }
        if (response?.code !== 0) {
            update(index, response?.msg || lang.flashcardLoadFailed, true);
            continue;
        }
        item.ready = true;
        const warnings = response.data.unsupported || [];
        update(index, [`${lang.riffCard} ${response.data.cardCount}`, ...warnings].join(" · "), warnings.length > 0);
    }
    const ready = items.filter(item => item.ready);
    progress.textContent = `${lang.import} ${ready.length} / ${items.length}`;
    submit.disabled = !ready.length || !notebooks.length;
    const run = async (notebookID: string) => {
        cancel.textContent = lang.close;
        let saved = ready.filter(item => item.saved).length;
        for (const [index, item] of items.entries()) {
            if (!item.ready || item.saved) { continue; }
            progress.textContent = `${lang.imported} ${saved} / ${ready.length}`;
            update(index, lang.loading);
            const response = await fetchSyncPost("/api/flashcard/importAnkiPackage", new ContractFormData({
                file: item.file, notebookID, operationID: item.operationID, preserveMissing: "true",
            }), undefined, false).catch((): undefined => undefined);
            if (closed) { return; }
            if (response?.code !== 0) {
                update(index, response?.msg || lang.flashcardSaveFailed, true);
                continue;
            }
            item.saved = true;
            saved++;
            update(index, `${lang.imported} · ${lang.riffCard} ${response.data.cards}`);
        }
        progress.textContent = `${lang.imported} ${saved} / ${items.length}`;
        if (saved < ready.length) {
            submit.textContent = lang.retry;
            submit.disabled = false;
        } else {
            submit.remove();
        }
    };
    submit.addEventListener("click", () => {
        if (closed || submit.disabled || !target.value) { return; }
        const wasLocked = target.disabled;
        submit.disabled = true;
        target.disabled = true;
        ensureFlashcardV2(() => { void run(target.value); }, {
            isCurrent: () => !closed,
            cancelled: () => {
                submit.disabled = false;
                target.disabled = wasLocked;
            },
            failed: () => {
                if (!closed) { showMessage(lang.flashcardSaveFailed, 6000, "error"); }
            },
        });
    });
};

const statisticsItem = (label: string, value: string | number) =>
    `<div class="b3-list-item"><span class="b3-list-item__text">${escapeHtml(label)}</span><span class="b3-list-item__meta">${escapeHtml(String(value))}</span></div>`;

const loadFlashcardDeckOptions = async (signal?: AbortSignal, withCounts = false, requireComplete = false) => {
    const decks: {id: string; name: string; count?: number}[] = [];
    const limit = 200;
    for (let offset = 0; !signal?.aborted; offset += limit) {
        const response = await fetchSyncPost("/api/flashcard/listEntities", {
            entityType: "reviewSet", options: {limit, offset},
        }, undefined, false, signal);
        if (response.code !== 0) {
            if (requireComplete) { throw new Error(window.siyuan.languages.flashcardLoadFailed); }
            break;
        }
        const entities = response.data.entities;
        const summary = withCounts && entities.length ? await fetchSyncPost("/api/flashcard/summarizeReviewSets", {
            reviewSetIDs: entities.map(entity => entity.entityID), now: Date.now(),
        }, undefined, false, signal).catch((): undefined => undefined) : undefined;
        decks.push(...entities.map(entity => ({
            count: summary?.code === 0 ? summary.data?.summaries?.[entity.entityID]?.cards : undefined,
            id: entity.entityID,
            name: getFlashcardDeckDisplayName(readFlashcardV2Revision(entity, isFlashcardReviewSet).payload),
        })));
        if (response.data.entities.length < limit) { break; }
    }
    return sortFlashcardDecks(decks);
};

const flashcardDeckMode = (input: HTMLInputElement) =>
    input.indeterminate ? "automatic" : input.checked ? "include" : "exclude";

// 只写入用户修改的卡包，避免把动态筛选命中的卡片固定为手动成员。换包时先加入再移出。
const saveFlashcardV2CardDecks = async (cardID: string, inputs: Map<HTMLInputElement, ReturnType<typeof flashcardDeckMode>>,
    submission: ReturnType<typeof createFlashcardV2MembershipSubmission>, onSaved: () => void) => {
    for (const mode of ["include", "automatic", "exclude"] as const) {
        for (const [input, previous] of inputs) {
            if (previous === mode || flashcardDeckMode(input) !== mode) { continue; }
            if (!await submission.submit(input.value, cardID, mode, () => {
                inputs.set(input, mode);
                onSaved();
            })) { return false; }
        }
    }
    return true;
};

export const openFlashcardV2CardDecks = async (cardID: string, signal: AbortSignal | undefined, isCurrent: () => boolean,
    onClose?: (changed: boolean) => void) => {
    const lang = window.siyuan.languages;
    const [decks, result] = await Promise.all([
        loadFlashcardDeckOptions(signal, false, true),
        fetchSyncPost("/api/flashcard/queryCards", {
            query: {version: 1, root: {operator: "predicate", field: "cardID", comparator: "equal", value: cardID}},
            options: {now: Date.now(), includeInactive: true, includeSuspended: true, includeBuried: true,
                includePaused: true, includeConflicts: true, includeReviewSetIDs: true, limit: 1},
        }, undefined, false, signal),
    ]);
    if (!isCurrent() || signal?.aborted) { return; }
    const card = result.code === 0 ? result.data.cards?.[0] : undefined;
    if (card?.card.id !== cardID) { throw new Error(lang.flashcardLoadFailed); }
    const members = new Set(card.reviewSetIDs);
    const submission = createFlashcardV2MembershipSubmission();
    let changed = false;
    let saving = false;
    const dialog = new Dialog({
        titleIcon: "iconDeck", title: lang.flashcardCurrentCardDecks, width: isMobile() ? "92vw" : "460px",
        beforeClose: () => !saving || !!signal?.aborted,
        destroyCallback: () => {
            if (changed) { notifyFlashcardV2ReviewChange("flashcard-review-decks-changed"); }
            onClose?.(changed);
        },
        content: `<div class="b3-dialog__content card__v2-form card__v2-deck-form">
<input type="search" class="b3-text-field" placeholder="${escapeAttr(lang.search)}" aria-label="${escapeAttr(lang.search)}">
<div class="card__v2-deck-list"><span class="ft__on-surface" data-empty>${escapeHtml(lang.emptyContent)}</span></div>
<div class="ft__on-surface fn__none" data-tip>${escapeHtml(lang.flashcardMembershipAutomaticTip)}</div>
</div><div class="b3-dialog__action">
<button type="button" data-type="createDeck" class="b3-button b3-button--outline">${escapeHtml(lang.createDeck)}</button>
<span class="fn__flex-1"></span><button type="button" data-type="cancel" class="b3-button b3-button--cancel">${escapeHtml(lang.cancel)}</button>
<div class="fn__space"></div><button type="button" data-type="save" class="b3-button b3-button--text" disabled>${escapeHtml(lang.confirm)}</button></div>`,
    });
    const root = dialog.element;
    const alive = () => isCurrent() && root.isConnected && root.dataset.dialogClosing !== "true";
    const search = root.querySelector<HTMLInputElement>('input[type="search"]');
    const list = root.querySelector<HTMLElement>(".card__v2-deck-list");
    const save = root.querySelector<HTMLButtonElement>('[data-type="save"]');
    const inputs = new Map<HTMLInputElement, ReturnType<typeof flashcardDeckMode>>();
    const filter = () => {
        const text = search.value.trim().toLowerCase();
        let found = false;
        for (const row of list.querySelectorAll("div")) {
            const match = row.querySelector("label").textContent.toLowerCase().includes(text);
            row.classList.toggle("fn__none", !match);
            found ||= match;
        }
        list.querySelector("[data-empty]").classList.toggle("fn__none", found);
    };
    const update = () => {
        root.querySelector("[data-tip]").classList.toggle("fn__none", ![...inputs.keys()].some(input => input.indeterminate));
        save.disabled = ![...inputs].some(([input, previous]) => flashcardDeckMode(input) !== previous);
    };
    const add = (id: string, name: string) => {
        const row = document.createElement("div");
        row.innerHTML = `<label class="card__v2-checkbox"><input type="checkbox"><span>${escapeHtml(name)}</span></label>
<button type="button" class="block__icon block__icon--show block__icon--touch ariaLabel" aria-pressed="false"
aria-label="${escapeAttr(lang.flashcardMembershipAutomatic)}"><svg><use xlink:href="#iconRefresh"></use></svg></button>`;
        const input = row.querySelector("input");
        const automatic = row.querySelector("button");
        input.value = id;
        input.checked = members.has(id);
        inputs.set(input, flashcardDeckMode(input));
        input.addEventListener("change", () => {
            automatic.setAttribute("aria-pressed", "false");
            update();
        });
        automatic.addEventListener("click", () => {
            input.indeterminate = !input.indeterminate;
            automatic.setAttribute("aria-pressed", String(input.indeterminate));
            update();
        });
        list.append(row);
        return input;
    };
    decks.forEach(deck => add(deck.id, deck.name));
    filter();
    search.addEventListener("input", filter);
    const create = root.querySelector<HTMLButtonElement>('[data-type="createDeck"]');
    create.addEventListener("click", async () => {
        create.disabled = true;
        try {
            await openFlashcardV2ReviewSetEditor(undefined, (saved, canContinue) => {
                if (!canContinue || !alive()) { return; }
                const previous = [...inputs.keys()].find(input => input.value === saved.entityID);
                const name = getFlashcardDeckDisplayName(saved.payload);
                const input = previous || add(saved.entityID, name);
                input.nextElementSibling.textContent = name;
                input.indeterminate = false;
                input.closest("div").querySelector("button").setAttribute("aria-pressed", "false");
                input.checked = true;
                search.value = "";
                filter();
                update();
                input.scrollIntoView({block: "nearest"});
            }, "", undefined, alive);
        } finally {
            create.disabled = false;
        }
    });
    root.querySelector('[data-type="cancel"]').addEventListener("click", () => dialog.destroy());
    save.addEventListener("click", () => {
        if (!alive() || window.siyuan.config.readonly || create.disabled) { return; }
        void submitFlashcardV2Form(root, async () => {
            saving = true;
            try {
                const saved = await saveFlashcardV2CardDecks(cardID, inputs, submission, () => { changed = true; });
                if (!saved) { return false; }
            } finally {
                saving = false;
            }
            dialog.destroy();
            return true;
        });
    });
    if (!isMobile()) { search.focus(); }
    return dialog;
};

export const openFlashcardV2Statistics = (reviewSetID = "", query?: IFlashcardQueryAST) => {
    ensureFlashcardV2(() => {
        const presentation: Parameters<typeof openFlashcardStatisticsDashboard>[3] = {};
        /// #if !MOBILE
        if (!isMobile()) {
            presentation.openTab = async (data) => {
                const {openFile} = await import("../editor/util");
                return openFile({app: window.siyuan.ws.app, openNewTab: true, removeCurrentTab: false, custom: {
                    id: "siyuan-card-statistics", icon: "iconChartColumnIncreasing",
                    title: window.siyuan.languages.flashcardStatistics, data,
                }});
            };
        }
        /// #endif
        openFlashcardStatisticsDashboard(reviewSetID, query, loadFlashcardDeckOptions, presentation);
    });
};

export const mountFlashcardStatistics = (data: IFlashcardStatisticsTabData, mount: IFlashcardStatisticsMount) => {
    ensureFlashcardV2(() => openFlashcardStatisticsDashboard(data.reviewSetID, data.query, loadFlashcardDeckOptions,
        {initial: data, mount}));
};
