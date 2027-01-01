import type {bindFlashcardV2ImageViewport} from "./flashcardV2ImageViewport";
import type {IFlashcardV2ImageRegion} from "./flashcardV2ImageRegion";
import {escapeAttr, escapeHtml} from "../util/escape";
import {genUUID} from "../util/genID";
import type {FlashcardV2CardRenderModel} from "../types/api";
import {isFlashcardV2Object, isFlashcardV2Strings, readFlashcardV2Payload} from "./flashcardV2Contract";

export interface IFlashcardV2SourceReference {
    id?: string;
    sourceID?: string;
    fieldID?: string;
    entityType: string;
    entityID: string;
    role: string;
    sort: number;
}

export interface IFlashcardV2RenderSpec {
    type?: string;
    markup?: string;
    fieldID?: string;
    fieldIDs?: string[];
    role?: string;
    roles?: string[];
    answerCheck?: IFlashcardV2AnswerCheckConfig;
    mediaAutoplay?: boolean;
    tts?: {
        enabled?: boolean;
        autoPlay?: boolean;
        lang?: string;
        rate?: number;
        pitch?: number;
        fieldIDs?: string[];
    };
}

export interface IFlashcardV2AnswerCheckConfig {
    acceptedAnswers?: string[];
    caseSensitive?: boolean;
    trimWhitespace?: boolean;
    collapseWhitespace?: boolean;
    ignorePunctuation?: boolean;
    ignoreDiacritics?: boolean;
    fuzzyMaxDistance?: number;
    fuzzyMaxRatio?: number;
}

export interface IFlashcardV2AnswerDiff {
    type: "equal" | "extra" | "missing";
    value: string;
}

export interface IFlashcardV2AnswerCheckResult {
    correct: boolean;
    exact: boolean;
    acceptedAnswer: string;
    normalizedInput: string;
    normalizedAnswer: string;
    distance: number;
    distanceRatio: number;
    suggestedRating: "again" | "good";
    diff: IFlashcardV2AnswerDiff[];
}

interface IClozeGenerationConfig {
    occlusions: Array<{ id: string, groupIDs: string[], displayOrder: number }>;
}

interface IOrderedGenerationConfig {
    steps: Array<{ id: string, displayOrder: number, occlusionIDs: string[] }>;
}

interface IImageOcclusionConfig {
    assetID: string;
    shapes: Array<{
        id: string,
        type: "rectangle" | "ellipse" | "polygon",
        label?: string,
        answer?: string,
        explanationBlockID?: string,
        x?: number,
        y?: number,
        width?: number,
        height?: number,
        points?: Array<{ x: number, y: number }>
    }>;
    groups: Array<{ id: string, shapeIDs: string[], visibleRegion?: IFlashcardV2ImageRegion, stepOrder?: string[] }>;
    frontMode: "hideAllAnswerOne" | "hideCurrent";
}

interface IChoiceGenerationConfig {
    mode: "single" | "multiple";
    options: Array<{ id: string, displayOrder: number }>;
    correctOptionIDs: string[];
    randomize: boolean;
    dynamicDistractorCount?: number;
}

interface IMultiLineGenerationConfig {
    answers: Array<{ id: string, displayOrder: number }>;
    revealMode: "all" | "steps";
}

interface ITypedAnswerGenerationConfig extends IFlashcardV2AnswerCheckConfig {
    trimWhitespace: boolean;
    collapseWhitespace: boolean;
}

export interface IFlashcardV2RenderModel {
    hiddenAnkiFields?: ReadonlySet<string>;
    ratingIntervals?: Record<string, string>;
    card: {
        id: string;
        sourceID?: string;
        flag?: number;
        editLater?: FlashcardV2CardRenderModel["card"]["editLater"];
        variantKey: string;
        variantData?: Record<string, unknown>;
    };
    source: {
        id?: string;
        primaryRefID?: string;
        sourceType: string;
        generationConfig?: IClozeGenerationConfig | IOrderedGenerationConfig | IImageOcclusionConfig |
            IChoiceGenerationConfig | IMultiLineGenerationConfig | ITypedAnswerGenerationConfig | Record<string, unknown>;
        pluginNamespace?: string;
        pluginDataVersion?: number;
        pluginData?: {
            textFallback?: string;
            [key: string]: unknown;
        };
    };
    references: IFlashcardV2SourceReference[];
    template: {
        answerMode?: string;
        frontSpec?: IFlashcardV2RenderSpec;
        backSpec?: IFlashcardV2RenderSpec;
        style?: string;
        contextPolicy?: {
            anki?: unknown;
            breadcrumb?: boolean;
            documentTitle?: boolean;
            ancestorDepth?: number;
            adjacentBefore?: number;
            adjacentAfter?: number;
        };
    };
    schema?: {
        builtinType?: string;
        fields: Array<{ id: string, name: string }>;
    };
}

const optionalField = (value: unknown, kind: "string" | "number" | "boolean") =>
    value === undefined || typeof value === kind;

const isFlashcardV2RenderSpec = (value: unknown): value is IFlashcardV2RenderSpec => {
    if (!isFlashcardV2Object(value)) {
        return false;
    }
    if (![value.type, value.markup, value.fieldID, value.role].every((item) => optionalField(item, "string")) ||
        ![value.fieldIDs, value.roles].every((item) => item === undefined || isFlashcardV2Strings(item)) ||
        !optionalField(value.mediaAutoplay, "boolean")) {
        return false;
    }
    if (value.answerCheck !== undefined) {
        const check = value.answerCheck;
        if (!isFlashcardV2Object(check) ||
            check.acceptedAnswers !== undefined && !isFlashcardV2Strings(check.acceptedAnswers) ||
            ![check.caseSensitive, check.trimWhitespace, check.collapseWhitespace, check.ignorePunctuation,
                check.ignoreDiacritics].every((item) => optionalField(item, "boolean")) ||
            ![check.fuzzyMaxDistance, check.fuzzyMaxRatio].every((item) => optionalField(item, "number"))) {
            return false;
        }
    }
    if (value.tts !== undefined) {
        const tts = value.tts;
        if (!isFlashcardV2Object(tts) || !optionalField(tts.lang, "string") ||
            ![tts.enabled, tts.autoPlay].every((item) => optionalField(item, "boolean")) ||
            ![tts.rate, tts.pitch].every((item) => optionalField(item, "number")) ||
            tts.fieldIDs !== undefined && !isFlashcardV2Strings(tts.fieldIDs)) {
            return false;
        }
    }
    return true;
};

const isFlashcardV2ContextPolicy = (value: unknown): value is IFlashcardV2RenderModel["template"]["contextPolicy"] =>
    isFlashcardV2Object(value) && [value.breadcrumb, value.documentTitle]
        .every((item) => optionalField(item, "boolean")) &&
    [value.ancestorDepth, value.adjacentBefore, value.adjacentAfter].every((item) => optionalField(item, "number"));

const isFlashcardV2PluginData = (value: unknown): value is IFlashcardV2RenderModel["source"]["pluginData"] =>
    isFlashcardV2Object(value) && optionalField(value.textFallback, "string");

export const getHiddenAnkiFields = (hiddenByTemplate: unknown, templateID: string) => {
    const ids = isFlashcardV2Object(hiddenByTemplate) ? hiddenByTemplate[templateID] : undefined;
    return new Set(isFlashcardV2Strings(ids) ? ids : []);
};

// 接口的扩展 JSON 保留原值，内置渲染字段在使用前检查形状。
export const readFlashcardV2RenderModel = (model: FlashcardV2CardRenderModel, hiddenByTemplate?: unknown): IFlashcardV2RenderModel => ({
    ...model,
    hiddenAnkiFields: model.source.sourceType === "anki" ? getHiddenAnkiFields(hiddenByTemplate, model.template.id) : undefined,
    card: {...model.card, variantData: model.card.variantData == null ? undefined :
        readFlashcardV2Payload(model.card.variantData, isFlashcardV2Object)},
    source: {
        ...model.source,
        generationConfig: model.source.generationConfig == null ? undefined :
            readFlashcardV2Payload(model.source.generationConfig, isFlashcardV2Object),
        pluginData: model.source.pluginData == null ? undefined :
            readFlashcardV2Payload(model.source.pluginData, isFlashcardV2PluginData),
    },
    template: {
        ...model.template,
        frontSpec: model.template.frontSpec == null ? undefined :
            readFlashcardV2Payload(model.template.frontSpec, isFlashcardV2RenderSpec),
        backSpec: model.template.backSpec == null ? undefined :
            readFlashcardV2Payload(model.template.backSpec, isFlashcardV2RenderSpec),
        contextPolicy: model.template.contextPolicy == null ? undefined :
            readFlashcardV2Payload(model.template.contextPolicy, isFlashcardV2ContextPolicy),
    },
});

export interface IFlashcardV2OcclusionPlan {
    steps: string[][];
    persistent: string[][];
}

export interface IFlashcardV2RevealController {
    revealNext: () => boolean;
    destroy?: () => void;
    checkedAnswers?: IFlashcardV2AnswerCheckResult[];
    concealedContent?: {blockIDs: string[], texts: string[]};
}

type TImageExplanation = (blockID: string, target: HTMLElement) => void;

export interface IFlashcardV2TypedAnswerController {
    check: () => IFlashcardV2AnswerCheckResult[];
}

let flashcardV2StyleScopeSequence = 0;

export const flashcardV2TemplateURI = /^(?:assets\/[a-z0-9._~%/-]+(?:\?box=[a-z0-9._~%-]+)?|data:image\/(?:avif|gif|jpeg|png|webp);base64,[a-z0-9+/=]+|#[a-z0-9_-]+)$/i;

const splitFlashcardV2CSSSelectors = (value: string) => {
    const ret: string[] = [];
    let start = 0;
    let depth = 0;
    let quote = "";
    for (let index = 0; index < value.length; index++) {
        const character = value[index];
        if (quote) {
            if (character === quote && value[index - 1] !== "\\") {
                quote = "";
            }
            continue;
        }
        if (character === "\"" || character === "'") {
            quote = character;
        } else if (character === "(" || character === "[") {
            depth++;
        } else if (character === ")" || character === "]") {
            depth = Math.max(0, depth - 1);
        } else if (character === "," && depth === 0) {
            ret.push(value.substring(start, index));
            start = index + 1;
        }
    }
    ret.push(value.substring(start));
    return ret;
};

const scopeFlashcardV2CSSSelector = (value: string, scope: string) => {
    let selector = value.trim();
    if (!selector) {
        return "";
    }
    const root = selector.match(/^(?::root|html|body)(?=$|[\s.#:[>+~])/i);
    if (root) {
        selector = selector.substring(root[0].length);
    }
    const card = selector.match(/^\.card(?=$|[\s.#:[>+~])/);
    if (card) {
        selector = selector.substring(card[0].length);
    }
    if (root || card) {
        if (!selector) {
            return scope;
        }
        return /^[.#:[>+~]/.test(selector) ? scope + selector : `${scope} ${selector.trimStart()}`;
    }
    return `${scope} ${selector}`;
};

export const isSafeFlashcardV2CSSValue = (value: string) => {
    let unsafe = false;
    const remaining = value.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi,
        (_match, doubleQuoted: string, singleQuoted: string, unquoted: string) => {
            const url = (doubleQuoted ?? singleQuoted ?? unquoted ?? "").trim();
            if (url.includes("\\") || [...url].some((character) => {
                const code = character.charCodeAt(0);
                return code < 32 || code === 127;
            }) ||
                !flashcardV2TemplateURI.test(url)) {
                unsafe = true;
            }
            return "";
        });
    return !unsafe && !/url\s*\(/i.test(remaining) && !/\b(?:expression|var)\s*\(/i.test(value);
};

const safeFlashcardV2CSSDeclarations = (style: CSSStyleDeclaration) => {
    const declarations: string[] = [];
    for (let index = 0; index < style.length; index++) {
        const property = style.item(index);
        const value = style.getPropertyValue(property).trim();
        if (!property || !value || property.startsWith("--") || property === "behavior" || property === "-moz-binding" ||
            property === "position" && !/^(?:static|relative)$/i.test(value) || !isSafeFlashcardV2CSSValue(value)) {
            continue;
        }
        declarations.push(`${property}: ${value}${style.getPropertyPriority(property) ? " !important" : ""};`);
    }
    return declarations.join(" ");
};

const serializeFlashcardV2CSSRules = (rules: CSSRuleList, scope: string): string => {
    return [...rules].map((rule) => {
        if (rule.type === CSSRule.STYLE_RULE) {
            const styleRule = rule as CSSStyleRule;
            const selectors = splitFlashcardV2CSSSelectors(styleRule.selectorText)
                .map((selector) => scopeFlashcardV2CSSSelector(selector, scope)).filter(Boolean);
            const declarations = safeFlashcardV2CSSDeclarations(styleRule.style);
            return selectors.length > 0 && declarations ? `${selectors.join(", ")} { ${declarations} }` : "";
        }
        const groupingRule = rule as CSSGroupingRule;
        if (!("cssRules" in groupingRule) || !/^@(media|supports|layer|container)\b/i.test(rule.cssText)) {
            return "";
        }
        const openingBrace = rule.cssText.indexOf("{");
        if (openingBrace < 0) {
            return "";
        }
        const nested = serializeFlashcardV2CSSRules(groupingRule.cssRules, scope);
        return nested ? `${rule.cssText.substring(0, openingBrace).trim()} { ${nested} }` : "";
    }).filter(Boolean).join("\n");
};

export const createFlashcardV2TemplateStyle = (value: string, target: HTMLElement) => {
    target.removeAttribute("data-flashcard-style-scope");
    if (!value?.trim() || value.length > 512 * 1024 || typeof CSSStyleSheet === "undefined") {
        return;
    }
    const sheet = new CSSStyleSheet();
    try {
        sheet.replaceSync(value.replace(/@import\s+[\s\S]*?;/gi, ""));
    } catch (error) {
        console.warn("Parse flashcard template style failed", error);
        return;
    }
    const scopeID = `flashcard-${++flashcardV2StyleScopeSequence}`;
    const scope = `[data-flashcard-style-scope="${scopeID}"]`;
    const scopedStyle = serializeFlashcardV2CSSRules(sheet.cssRules, scope);
    if (!scopedStyle) {
        return;
    }
    target.dataset.flashcardStyleScope = scopeID;
    const style = document.createElement("style");
    style.dataset.flashcardTemplateStyle = scopeID;
    style.textContent = scopedStyle;
    return style;
};

export interface IFlashcardV2ChoiceAnswerResult {
    type: "choice";
    correct: boolean;
    mode: "single" | "multiple";
    selectedOptionIDs: string[];
    correctOptionIDs: string[];
    suggestedRating: "again" | "good";
}

export interface IFlashcardV2ChoiceController {
    check: () => IFlashcardV2ChoiceAnswerResult;
}

interface IAnkiTemplateTextNode {
    type: "text";
    value: string;
}

interface IAnkiTemplateFieldNode {
    type: "field";
    value: string;
}

interface IAnkiTemplateSectionNode {
    type: "section";
    value: string;
    inverse: boolean;
    children: IAnkiTemplateNode[];
}

type IAnkiTemplateNode = IAnkiTemplateTextNode | IAnkiTemplateFieldNode | IAnkiTemplateSectionNode;

const unique = (values: string[]) => [...new Set(values)];

const maximumAnswerLength = 2048;
const maximumDiffLength = 512;

const normalizeFlashcardV2Answer = (value: string, config: IFlashcardV2AnswerCheckConfig) => {
    // 在规范化前移除编辑器的零宽空格占位符，保留可能改变文字或表情含义的连接符。
    let normalized = value.replace(/\u200b/g, "").normalize("NFKC");
    if (config.trimWhitespace !== false) {
        normalized = normalized.trim();
    }
    if (config.collapseWhitespace !== false) {
        normalized = normalized.replace(/\s+/gu, " ");
    }
    if (config.ignorePunctuation) {
        normalized = normalized.replace(/\p{P}+/gu, "");
    }
    if (config.ignoreDiacritics) {
        normalized = normalized.normalize("NFD").replace(/\p{M}+/gu, "").normalize("NFC");
    }
    if (!config.caseSensitive) {
        normalized = normalized.toLowerCase();
    }
    return normalized;
};

const flashcardV2AnswerDistance = (left: string[], right: string[]): number => {
    if (left.length > maximumAnswerLength || right.length > maximumAnswerLength) {
        return maximumAnswerLength + 1;
    }
    if (left.length > right.length) {
        return flashcardV2AnswerDistance(right, left);
    }
    let previous = Array.from({length: left.length + 1}, (_, index) => index);
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex++) {
        const current = [rightIndex];
        for (let leftIndex = 1; leftIndex <= left.length; leftIndex++) {
            current[leftIndex] = Math.min(
                current[leftIndex - 1] + 1,
                previous[leftIndex] + 1,
                previous[leftIndex - 1] + (left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1),
            );
        }
        previous = current;
    }
    return previous[left.length];
};

const appendAnswerDiff = (diff: IFlashcardV2AnswerDiff[], type: IFlashcardV2AnswerDiff["type"], value: string) => {
    const previous = diff.at(-1);
    if (previous?.type === type) {
        previous.value += value;
    } else {
        diff.push({type, value});
    }
};

const flashcardV2AnswerDiff = (input: string, answer: string) => {
    const left = Array.from(input);
    const right = Array.from(answer);
    if (left.length > maximumDiffLength || right.length > maximumDiffLength) {
        return [
            {type: "extra", value: input},
            {type: "missing", value: answer},
        ] as IFlashcardV2AnswerDiff[];
    }
    const width = right.length + 1;
    const lengths = new Uint16Array((left.length + 1) * width);
    for (let leftIndex = left.length - 1; leftIndex >= 0; leftIndex--) {
        for (let rightIndex = right.length - 1; rightIndex >= 0; rightIndex--) {
            const offset = leftIndex * width + rightIndex;
            lengths[offset] = left[leftIndex] === right[rightIndex] ? lengths[offset + width + 1] + 1 :
                Math.max(lengths[offset + width], lengths[offset + 1]);
        }
    }
    const diff: IFlashcardV2AnswerDiff[] = [];
    let leftIndex = 0;
    let rightIndex = 0;
    while (leftIndex < left.length || rightIndex < right.length) {
        if (leftIndex < left.length && rightIndex < right.length && left[leftIndex] === right[rightIndex]) {
            appendAnswerDiff(diff, "equal", left[leftIndex]);
            leftIndex++;
            rightIndex++;
        } else if (leftIndex < left.length && (rightIndex >= right.length ||
            lengths[(leftIndex + 1) * width + rightIndex] >= lengths[leftIndex * width + rightIndex + 1])) {
            appendAnswerDiff(diff, "extra", left[leftIndex]);
            leftIndex++;
        } else {
            appendAnswerDiff(diff, "missing", right[rightIndex]);
            rightIndex++;
        }
    }
    return diff;
};

export const checkFlashcardV2Answer = (input: string, acceptedAnswers: string[],
    config: IFlashcardV2AnswerCheckConfig = {}): IFlashcardV2AnswerCheckResult => {
    const candidates = unique(acceptedAnswers.length > 0 ? acceptedAnswers : [""]).slice(0, 100);
    const normalizedInput = normalizeFlashcardV2Answer(input, config);
    const inputCharacters = Array.from(normalizedInput);
    let bestAnswer = candidates[0];
    let bestNormalizedAnswer = normalizeFlashcardV2Answer(bestAnswer, config);
    let bestDistance = flashcardV2AnswerDistance(inputCharacters, Array.from(bestNormalizedAnswer));
    candidates.slice(1).forEach((candidate) => {
        const normalized = normalizeFlashcardV2Answer(candidate, config);
        const distance = flashcardV2AnswerDistance(inputCharacters, Array.from(normalized));
        if (distance < bestDistance) {
            bestAnswer = candidate;
            bestNormalizedAnswer = normalized;
            bestDistance = distance;
        }
    });
    const length = Math.max(inputCharacters.length, Array.from(bestNormalizedAnswer).length, 1);
    const distanceRatio = bestDistance / length;
    const fuzzyDistance = Number.isInteger(config.fuzzyMaxDistance) && config.fuzzyMaxDistance > 0 &&
        bestDistance <= Math.min(config.fuzzyMaxDistance, 64);
    const fuzzyRatio = Number.isFinite(config.fuzzyMaxRatio) && config.fuzzyMaxRatio > 0 &&
        config.fuzzyMaxRatio <= 1 && distanceRatio <= config.fuzzyMaxRatio;
    const withinLimit = inputCharacters.length <= maximumAnswerLength &&
        Array.from(bestNormalizedAnswer).length <= maximumAnswerLength;
    const correct = withinLimit && (bestDistance === 0 || fuzzyDistance || fuzzyRatio);
    return {
        correct,
        exact: input === bestAnswer,
        acceptedAnswer: bestAnswer,
        normalizedInput,
        normalizedAnswer: bestNormalizedAnswer,
        distance: bestDistance,
        distanceRatio,
        suggestedRating: correct ? "good" : "again",
        diff: flashcardV2AnswerDiff(normalizedInput, bestNormalizedAnswer),
    };
};

const parseAnkiTemplate = (markup: string) => {
    const root: IAnkiTemplateNode[] = [];
    const stack: Array<{ name: string, children: IAnkiTemplateNode[] }> = [{name: "", children: root}];
    const pattern = /{{\s*([#^/]?)([^{}]+?)\s*}}/g;
    let offset = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(markup)) !== null) {
        if (match.index > offset) {
            stack.at(-1).children.push({type: "text", value: markup.substring(offset, match.index)});
        }
        const marker = match[1];
        const value = match[2].trim();
        if (marker === "#" || marker === "^") {
            const section: IAnkiTemplateSectionNode = {
                type: "section",
                value,
                inverse: marker === "^",
                children: [],
            };
            stack.at(-1).children.push(section);
            stack.push({name: value, children: section.children});
        } else if (marker === "/") {
            if (stack.length > 1 && stack.at(-1).name === value) {
                stack.pop();
            }
        } else {
            stack.at(-1).children.push({type: "field", value});
        }
        offset = pattern.lastIndex;
    }
    if (offset < markup.length) {
        stack.at(-1).children.push({type: "text", value: markup.substring(offset)});
    }
    return root;
};

const ankiFieldToken = (value: string) => {
    const parts = value.split(":").map((part) => part.trim()).filter(Boolean);
    return {filter: parts.length > 1 ? parts[0] : "", name: parts.at(-1) || ""};
};

const ankiReferenceHasContent = (dom: string) => {
    if (/<(?:img|audio|video)\b/i.test(dom)) {
        return true;
    }
    return dom.replace(/<[^>]*>/g, "").replace(/&nbsp;|\u200b/g, "").trim() !== "";
};

export const selectFlashcardV2References = (references: IFlashcardV2SourceReference[], spec?: IFlashcardV2RenderModel["template"]["frontSpec"]) => {
    if (!spec) {
        return [];
    }
    const fieldIDs = new Set(spec.fieldIDs || []);
    if (spec.fieldID) {
        fieldIDs.add(spec.fieldID);
    }
    const roles = new Set(spec.roles || []);
    if (spec.role) {
        roles.add(spec.role);
    }
    if (fieldIDs.size === 0 && roles.size === 0) {
        return [];
    }
    return references.filter((reference) => fieldIDs.has(reference.fieldID) || roles.has(reference.role));
};

export const flashcardV2ReferenceHTML = (reference: IFlashcardV2SourceReference, doms: Record<string, string>) => {
    const dom = doms[reference.entityID];
    const occlusionID = flashcardV2OcclusionIDForReference(reference);
    const occlusionAttr = occlusionID ? ` data-flashcard-occlusion-id="${escapeAttr(occlusionID)}"` : "";
    if (dom) {
        return `<div data-flashcard-reference="${escapeAttr(reference.entityID)}"${occlusionAttr}>${dom}</div>`;
    }
    return `<div class="ft__secondary" data-flashcard-reference="${escapeAttr(reference.entityID)}"${occlusionAttr}>${escapeHtml(reference.entityID)}</div>`;
};

export const makeFlashcardV2ContentReadOnly = (element: Element) => {
    // 引用块中的显式编辑属性会覆盖外层卡面的只读状态。
    element.querySelectorAll('[contenteditable]:not([contenteditable="false"])').forEach(child => {
        child.setAttribute("contenteditable", "false");
    });
};

const ankiLayoutProperties = {
    "text-align": /^(left|right|center|start|end|justify)$/,
    "font-family": /^(sans-serif|serif|monospace)$/,
    "font-size": /^(?:[89]|[1-9]\d)(?:\.\d+)?px$/,
    "font-weight": /^(normal|bold|[1-9]00)$/,
    "line-height": /^[1-3](?:\.\d+)?$/,
    "max-width": /^\d{1,4}px$/,
    "margin-top": /^\d{1,2}px$/,
    "margin-bottom": /^\d{1,2}px$/,
    "margin-left": /^auto$/,
    "margin-right": /^auto$/,
};

// 导入时保存的原始模板只用于提取排版属性。渲染仍使用已净化的模板，样式限制在当前卡面内。
export const prepareFlashcardV2AnkiLayout = (model: IFlashcardV2RenderModel): IFlashcardV2RenderModel => {
    const original = model.template.contextPolicy?.anki;
    if (!isFlashcardV2Object(original)) {
        return model;
    }
    const template = {...model.template};
    const rules: string[] = [];
    for (const side of ["frontSpec", "backSpec"] as const) {
        const spec = template[side];
        const raw = original[side === "frontSpec" ? "qfmt" : "afmt"];
        if (spec?.type !== "anki" || !spec.markup || typeof raw !== "string" || raw.length > 512 * 1024) {
            continue;
        }
        const start = rules.length;
        const source = document.createElement("template");
        const target = document.createElement("template");
        source.innerHTML = raw;
        target.innerHTML = spec.markup;
        const elements = [...source.content.querySelectorAll("*")];
        const targets = target.content.querySelectorAll("*");
        if (elements.length !== targets.length || elements.some((node, index) => node.tagName !== targets[index].tagName)) {
            continue;
        }
        elements.forEach((node, index) => {
            if (!node.hasAttribute("style") || !(node instanceof HTMLElement)) {
                return;
            }
            const declarations: string[] = [];
            for (const [name, pattern] of Object.entries(ankiLayoutProperties)) {
                const value = node.style.getPropertyValue(name);
                if (pattern.test(value)) {
                    declarations.push(`${name}: ${value}`);
                }
            }
            if (declarations.length) {
                if (declarations.includes("margin-left: auto") && declarations.includes("margin-right: auto") &&
                    declarations.some(value => value.startsWith("max-width:"))) {
                    declarations.push("width: 100%");
                }
                const key = `${side}-${index}`;
                targets[index].setAttribute("data-anki-layout", key);
                rules.push(`[data-anki-layout="${key}"] { ${declarations.join("; ")} }`);
            }
        });
        if (rules.length > start) {
            template[side] = {...spec, markup: target.innerHTML};
        }
    }
    if (!rules.length) {
        return model;
    }
    template.style = [template.style, ...rules].join("\n");
    return {...model, template};
};

// 单段字段跟随模板中的前后文字排版，保留段内标记和随附音频。复杂字段仍按原块结构显示。
const ankiFieldHTML = (reference: IFlashcardV2SourceReference, doms: Record<string, string>) => {
    const dom = doms[reference.entityID];
    if (dom?.includes('data-type="NodeSuperBlock"')) {
        const template = document.createElement("template");
        template.innerHTML = dom;
        const field = template.content.firstElementChild;
        if (template.content.childElementCount === 1 && field?.matches('[data-type="NodeSuperBlock"]')) {
            const blocks = [...field.children].filter(block => !block.classList.contains("protyle-attr"));
            const paragraph = blocks[0]?.matches('[data-type="NodeParagraph"]') && blocks[0].firstElementChild;
            const audio = blocks[1]?.matches('[data-type="NodeAudio"]') &&
                blocks[1].querySelector(":scope > .iframe-content > audio:only-child");
            if (paragraph && !paragraph.querySelector("img, video, iframe") &&
                (blocks.length === 1 || blocks.length === 2 && audio)) {
                return `<span class="card__v2-anki-field" data-flashcard-reference="${escapeAttr(reference.entityID)}">` +
                    paragraph.innerHTML + (audio ? " " + audio.outerHTML : "") + "</span>";
            }
        }
    }
    return flashcardV2ReferenceHTML(reference, doms);
};

export const renderFlashcardV2AnkiTemplate = (model: IFlashcardV2RenderModel, side: "front" | "back",
    doms: Record<string, string>, frontHTML = "") => {
    const spec = side === "front" ? model.template.frontSpec : model.template.backSpec;
    if (model.source.sourceType !== "anki" || spec?.type !== "anki" || typeof spec.markup !== "string") {
        return;
    }
    const sanitize = (html: string) => window.DOMPurify.sanitize(html, {
        FORBID_TAGS: ["script", "style", "iframe", "frame", "frameset", "object", "embed"],
        FORBID_ATTR: ["style"],
        // Anki 导入的 controls="controls" 是布尔属性，不能按媒体地址过滤。
        ADD_URI_SAFE_ATTR: ["controls"],
        ALLOWED_URI_REGEXP: flashcardV2TemplateURI,
    });
    const fields = new Map((model.schema?.fields || []).map((field) => [field.name, field.id]));
    // 未显示和已删除的字段都按空值处理，条件区段、输入题和普通占位符使用同一规则。
    const references = new Map(model.references.filter(reference => reference.fieldID &&
        !model.hiddenAnkiFields?.has(reference.fieldID) && doms[reference.entityID])
        .map(reference => [reference.fieldID, reference]));
    const renderNodes = (nodes: IAnkiTemplateNode[]): string => nodes.map((node) => {
        if (node.type === "text") {
            return node.value;
        }
        const token = ankiFieldToken(node.value);
        if (node.type === "section") {
            const fieldID = fields.get(token.name);
            const reference = fieldID ? references.get(fieldID) : undefined;
            const hasContent = Boolean(reference && ankiReferenceHasContent(doms[reference.entityID] || ""));
            return hasContent !== node.inverse ? renderNodes(node.children) : "";
        }
        if (token.name === "FrontSide") {
            return frontHTML;
        }
        if (token.name.startsWith("!")) {
            return "";
        }
        const fieldID = fields.get(token.name);
        const reference = fieldID ? references.get(fieldID) : undefined;
        if (!reference) {
            return "";
        }
        if (token.filter === "type" && side === "front") {
            return `<input class="b3-text-field b3-text-field--editor-font fn__block" data-anki-type-answer="${escapeAttr(fieldID)}" autocomplete="off">`;
        }
        return ankiFieldHTML(reference, doms);
    }).join("");
    // 字段替换和条件分支会改变 HTML 结构，插入页面前需重新净化完整卡面。
    return sanitize(renderNodes(parseAnkiTemplate(sanitize(spec.markup))));
};

const flashcardV2ReferenceText = (dom: string) => {
    const template = document.createElement("template");
    template.innerHTML = window.DOMPurify.sanitize(dom, {
        FORBID_TAGS: ["script", "style", "iframe", "frame", "frameset", "object", "embed"],
    });
    return template.content.textContent || "";
};

const renderFlashcardV2AnswerResult = (input: HTMLInputElement, result: IFlashcardV2AnswerCheckResult) => {
    input.disabled = true;
    input.classList.toggle("card__v2-answer-input--correct", result.correct);
    input.classList.toggle("card__v2-answer-input--incorrect", !result.correct);
    const resultElement = document.createElement("div");
    resultElement.className = `card__v2-answer-result card__v2-answer-result--${result.correct ? "correct" : "incorrect"}`;
    resultElement.innerHTML = `<svg><use xlink:href="#icon${result.correct ? "Check" : "CloseRound"}"></use></svg>`;
    const diffElement = document.createElement("span");
    diffElement.className = "card__v2-answer-diff";
    result.diff.forEach((part) => {
        const element = document.createElement("span");
        element.className = `card__v2-answer-diff--${part.type}`;
        element.textContent = part.type === "equal" ? part.value :
            part.value.replace(/[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Cc}]/gu, (char) =>
                `[U+${char.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}]`);
        diffElement.appendChild(element);
    });
    resultElement.appendChild(diffElement);
    input.insertAdjacentElement("afterend", resultElement);
};

export const prepareFlashcardV2TypedAnswers = (element: Element, model: IFlashcardV2RenderModel,
    doms: Record<string, string>): IFlashcardV2TypedAnswerController | undefined => {
    const inputs = [...element.querySelectorAll<HTMLInputElement>(
        "[data-anki-type-answer], [data-flashcard-type-answer]")];
    if (inputs.length === 0) {
        return;
    }
    const references = new Map(model.references.filter((reference) => reference.fieldID)
        .map((reference) => [reference.fieldID, reference]));
    return {
        check: () => inputs.map((input) => {
            if (input.hasAttribute("data-flashcard-type-answer")) {
                const acceptedAnswers = model.references.filter((reference) => reference.role.startsWith("answer:"))
                    .map((reference) => flashcardV2ReferenceText(doms[reference.entityID] || ""));
                const config = model.source.generationConfig as ITypedAnswerGenerationConfig;
                const result = checkFlashcardV2Answer(input.value, acceptedAnswers, config);
                renderFlashcardV2AnswerResult(input, result);
                return result;
            }
            const fieldID = input.dataset.ankiTypeAnswer || "";
            const reference = references.get(fieldID);
            const expected = reference ? flashcardV2ReferenceText(doms[reference.entityID] || "") : "";
            const config = model.template.frontSpec?.answerCheck || {};
            const acceptedAnswers = [expected, ...(config.acceptedAnswers || [])];
            const result = checkFlashcardV2Answer(input.value, acceptedAnswers, config);
            renderFlashcardV2AnswerResult(input, result);
            return result;
        }),
    };
};

export const renderFlashcardV2Choice = (model: IFlashcardV2RenderModel, doms: Record<string, string>,
    optionOrder: string[]) => {
    if (model.source.sourceType !== "choice") {
        return;
    }
    const config = model.source.generationConfig as IChoiceGenerationConfig;
    if (!Array.isArray(config?.options) || !Array.isArray(config.correctOptionIDs) ||
        (config.mode !== "single" && config.mode !== "multiple")) {
        return;
    }
    const question = model.references.find((reference) => reference.role === "question");
    const optionReferences = new Map(model.references.filter((reference) => reference.role.startsWith("option:"))
        .map((reference) => [reference.role.substring("option:".length), reference]));
    const configuredOrder = [...config.options].sort((left, right) => left.displayOrder - right.displayOrder)
        .map((option) => option.id);
    const dynamicOrder = [...optionReferences.keys()].filter((optionID) => !configuredOrder.includes(optionID)).sort();
    const fallbackOrder = configuredOrder.concat(dynamicOrder);
    const configuredIDs = new Set(fallbackOrder);
    const orderedIDs = optionOrder.length === fallbackOrder.length && new Set(optionOrder).size === optionOrder.length &&
        optionOrder.every((optionID) => configuredIDs.has(optionID) && optionReferences.has(optionID)) ?
        optionOrder : fallbackOrder;
    const type = config.mode === "single" ? "radio" : "checkbox";
    const questionHTML = question ? flashcardV2ReferenceHTML(question, doms) : "";
    const optionsHTML = orderedIDs.map((optionID) => {
        const reference = optionReferences.get(optionID);
        if (!reference) {
            return "";
        }
        return `<label class="card__v2-choice-option" data-choice-option="${escapeAttr(optionID)}"><input type="${type}" name="choice-${escapeAttr(model.card.id)}" value="${escapeAttr(optionID)}"><span>${flashcardV2ReferenceHTML(reference, doms)}</span></label>`;
    }).join("");
    return `<div class="card__v2-choice-question">${questionHTML}</div><div class="card__v2-choice-options">${optionsHTML}</div>`;
};

export const prepareFlashcardV2Choice = (element: Element,
    model: IFlashcardV2RenderModel): IFlashcardV2ChoiceController | undefined => {
    if (model.source.sourceType !== "choice") {
        return;
    }
    const config = model.source.generationConfig as IChoiceGenerationConfig;
    const inputs = [...element.querySelectorAll<HTMLInputElement>("[data-choice-option] input")];
    if (inputs.length === 0 || !Array.isArray(config?.correctOptionIDs)) {
        return;
    }
    let summary = element.querySelector<HTMLElement>("[data-choice-result]");
    if (!summary) {
        summary = document.createElement("div");
        summary.dataset.choiceResult = "true";
        summary.className = "b3-label__text ft__on-surface";
        summary.setAttribute("role", "status");
        element.appendChild(summary);
    }
    return {
        check: () => {
            const selectedOptionIDs = inputs.filter((input) => input.checked).map((input) => input.value).sort();
            const correctOptionIDs = [...config.correctOptionIDs].sort();
            const correct = selectedOptionIDs.length === correctOptionIDs.length &&
                selectedOptionIDs.every((optionID, index) => optionID === correctOptionIDs[index]);
            const correctSet = new Set(correctOptionIDs);
            inputs.forEach((input) => {
                input.disabled = true;
                const option = input.closest("[data-choice-option]");
                option?.classList.toggle("card__v2-choice-option--correct", correctSet.has(input.value));
                option?.classList.toggle("card__v2-choice-option--incorrect", input.checked &&
                    !correctSet.has(input.value));
                if (option) {
                    let feedback = option.nextElementSibling as HTMLElement;
                    if (!correctSet.has(input.value) && !input.checked && !feedback?.hasAttribute("data-choice-feedback")) {
                        return;
                    }
                    if (!feedback?.hasAttribute("data-choice-feedback")) {
                        feedback = document.createElement("div");
                        feedback.dataset.choiceFeedback = "true";
                        feedback.id = `choice-feedback-${genUUID()}`;
                        feedback.className = "b3-label__text ft__on-surface";
                        option.insertAdjacentElement("afterend", feedback);
                    }
                    const lang = window.siyuan.languages;
                    feedback.textContent = correctSet.has(input.value) ?
                        input.checked ? lang.flashcardChoiceCorrectSelected : lang.flashcardChoiceCorrectUnselected :
                        input.checked ? lang.flashcardChoiceIncorrectSelected : "";
                    feedback.classList.toggle("fn__none", !feedback.textContent);
                    const descriptions = new Set((input.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean));
                    descriptions.add(feedback.id);
                    input.setAttribute("aria-describedby", [...descriptions].join(" "));
                }
            });
            summary.textContent = correct ? window.siyuan.languages.flashcardChoiceAnswerCorrect :
                window.siyuan.languages.flashcardChoiceAnswerIncorrect;
            return {
                type: "choice",
                correct,
                mode: config.mode,
                selectedOptionIDs,
                correctOptionIDs,
                suggestedRating: correct ? "good" : "again",
            };
        },
    };
};

export const renderFlashcardV2MultiLine = (model: IFlashcardV2RenderModel, doms: Record<string, string>) => {
    if (model.source.sourceType !== "multi-line") {
        return;
    }
    const config = model.source.generationConfig as IMultiLineGenerationConfig;
    if (!Array.isArray(config?.answers) || (config.revealMode !== "all" && config.revealMode !== "steps")) {
        return;
    }
    const question = model.references.find((reference) => reference.role === "question");
    const answerReferences = new Map(model.references.filter((reference) => reference.role.startsWith("answer:"))
        .map((reference) => [reference.role.substring("answer:".length), reference]));
    const answers = [...config.answers].sort((left, right) => left.displayOrder - right.displayOrder)
        .map((answer) => {
            const reference = answerReferences.get(answer.id);
            if (!reference) {
                return "";
            }
            return `<div class="card__v2-multi-line-answer card__v2-multi-line-answer--hidden" data-multi-line-answer="${escapeAttr(answer.id)}">${flashcardV2ReferenceHTML(reference, doms)}</div>`;
        }).join("");
    const questionHTML = question ? flashcardV2ReferenceHTML(question, doms) : "";
    return `<div class="card__v2-multi-line-question">${questionHTML}</div><div class="card__v2-multi-line-answers">${answers}</div>`;
};

const prepareMultiLineAnswers = (element: Element, model: IFlashcardV2RenderModel) => {
    const config = model.source.generationConfig as IMultiLineGenerationConfig;
    const answers = [...element.querySelectorAll("[data-multi-line-answer]")];
    if (answers.length === 0 || (config?.revealMode !== "all" && config?.revealMode !== "steps")) {
        return;
    }
    let index = 0;
    return {
        revealNext: () => {
            if (config.revealMode === "all") {
                answers.forEach((answer) => answer.classList.remove("card__v2-multi-line-answer--hidden"));
                return true;
            }
            answers[index]?.classList.remove("card__v2-multi-line-answer--hidden");
            index++;
            return index >= answers.length;
        },
    };
};

const textBoundary = (nodes: Text[], offset: number) => {
    let start = 0;
    for (const node of nodes) {
        const end = start + node.data.length;
        if (offset <= end) {
            return {node, offset: Math.max(0, offset - start)};
        }
        start = end;
    }
};

export const applyFlashcardV2AnkiCloze = (element: Element | DocumentFragment, target: number, revealed: boolean) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    let current = walker.nextNode();
    while (current) {
        nodes.push(current as Text);
        current = walker.nextNode();
    }
    const text = nodes.map((node) => node.data).join("");
    const matches = [...text.matchAll(/{{c(\d+)::([\s\S]*?)(?:::(.*?))?}}/gi)];
    for (let index = matches.length - 1; index >= 0; index--) {
        const match = matches[index];
        const start = textBoundary(nodes, match.index);
        const end = textBoundary(nodes, match.index + match[0].length);
        if (!start || !end) {
            continue;
        }
        const cloze = Number(match[1]);
        const span = document.createElement("span");
        span.className = cloze === target ? "card__v2-anki-cloze" : "";
        span.textContent = !revealed && cloze === target ? (match[3] || "...") : match[2];
        const range = document.createRange();
        range.setStart(start.node, start.offset);
        range.setEnd(end.node, end.offset);
        range.deleteContents();
        range.insertNode(span);
    }
};

export const flashcardV2OcclusionIDForReference = (reference: IFlashcardV2SourceReference) => {
    const prefix = "occlusion:";
    if (!reference.role.startsWith(prefix) || reference.role.length === prefix.length) {
        return;
    }
    return reference.role.substring(prefix.length);
};

export const buildFlashcardV2OcclusionPlan = (model: IFlashcardV2RenderModel): IFlashcardV2OcclusionPlan | undefined => {
    const variant = model.card.variantData || {};
    if (variant.mode === "reviewMarks" && Array.isArray(variant.occlusionIDs) &&
        (model.source.sourceType === "block" || model.source.sourceType === "cloze")) {
        return {steps: [variant.occlusionIDs.filter((id): id is string => typeof id === "string")], persistent: []};
    }
    if (model.source.sourceType === "cloze") {
        const config = model.source.generationConfig as IClozeGenerationConfig;
        if (!Array.isArray(config?.occlusions) || !Array.isArray(variant.groupIDs)) {
            return;
        }
        const groupIDs = new Set(variant.groupIDs.filter((value): value is string => typeof value === "string"));
        const hideSelected = variant.mode !== "showGroups";
        const occlusionIDs = config.occlusions.filter((occlusion) => {
            const selected = occlusion.groupIDs.some((groupID) => groupIDs.has(groupID));
            return hideSelected ? selected : !selected;
        }).sort((left, right) => left.displayOrder - right.displayOrder).map((occlusion) => occlusion.id);
        return {steps: occlusionIDs.length === 0 ? [] : [unique(occlusionIDs)], persistent: []};
    }
    if (model.source.sourceType !== "ordered") {
        return;
    }
    const config = model.source.generationConfig as IOrderedGenerationConfig;
    if (!Array.isArray(config?.steps)) {
        return;
    }
    const steps = [...config.steps].sort((left, right) => left.displayOrder - right.displayOrder);
    if (variant.mode === "single") {
        const requested = new Set(Array.isArray(variant.stepIDs) ? variant.stepIDs : []);
        return {
            steps: steps.filter((step) => requested.has(step.id)).map((step) => unique(step.occlusionIDs)),
            persistent: [],
        };
    }
    if (variant.mode === "progressive" && typeof variant.stepID === "string") {
        const currentIndex = steps.findIndex((step) => step.id === variant.stepID);
        if (currentIndex < 0) {
            return;
        }
        const current = unique(steps[currentIndex].occlusionIDs);
        const persistent = steps.slice(currentIndex + 1).map(step =>
            step.occlusionIDs.filter(id => !current.includes(id)));
        return {steps: [current], persistent};
    }
};

// 历史数据可能在取消高亮后仍保留挖空 ID。整块遮挡由引用决定，行内遮挡还必须有标记。
const inlineOcclusionSelector = 'span[data-type~="mark"][data-occlusion-id]';

const findOcclusionElements = (element: Element, occlusionID: string) => {
    return [...element.querySelectorAll(`[data-flashcard-occlusion-id],${inlineOcclusionSelector}`)]
        .filter((item) => (item.getAttribute("data-flashcard-occlusion-id") ||
            item.getAttribute("data-occlusion-id")) === occlusionID);
};

const hideTextOcclusion = (element: Element, occlusionID: string) => {
    const elements = findOcclusionElements(element, occlusionID);
    elements.forEach((item) => {
        item.classList.add("card__v2-occlusion");
        item.setAttribute("inert", "");
    });
    return elements.length > 0;
};

const revealTextOcclusion = (element: Element, occlusionID: string) => {
    findOcclusionElements(element, occlusionID).forEach((item) => {
        item.classList.remove("card__v2-occlusion", "card__v2-occlusion--join-start", "card__v2-occlusion--join-end");
        item.removeAttribute("inert");
    });
};

const joinAdjacentTextOcclusions = (element: Element, steps: string[][]) => {
    // 有序多空会同时遮住后续答案，只连接在同一步揭晓的相邻行内标记。
    const stepByID = new Map<string, string[]>();
    steps.forEach(step => step.forEach(id => stepByID.set(id, step)));
    const marks = element.querySelectorAll(inlineOcclusionSelector);
    marks.forEach((mark, index) => {
        const previous = marks[index - 1];
        if (!previous || mark.previousSibling !== previous) { return; }
        const step = stepByID.get(mark.getAttribute("data-occlusion-id"));
        if (step && step === stepByID.get(previous.getAttribute("data-occlusion-id"))) {
            previous.classList.add("card__v2-occlusion--join-end");
            mark.classList.add("card__v2-occlusion--join-start");
        }
    });
};

const prepareTextOcclusions = (element: Element, plan: IFlashcardV2OcclusionPlan) => {
    const hidden = unique(plan.steps.concat(plan.persistent).flat())
        .filter((occlusionID) => hideTextOcclusion(element, occlusionID));
    if (hidden.length === 0) {
        return;
    }
    const pending = new Set(hidden);
    const steps = plan.steps.map((step) => step.filter((occlusionID) => pending.delete(occlusionID)))
        .filter((step) => step.length > 0);
    joinAdjacentTextOcclusions(element, steps.concat(plan.persistent));
    let index = 0;
    return {
        revealNext: () => {
            steps[index]?.forEach((occlusionID) => revealTextOcclusion(element, occlusionID));
            index++;
            return index >= steps.length;
        },
    };
};

const normalized = (value: number) => Number.isFinite(value) && value >= 0 && value <= 1;

const shapeStyle = (shape: IImageOcclusionConfig["shapes"][number]) => {
    if (shape.type === "polygon") {
        if (!Array.isArray(shape.points) || shape.points.length < 3 || !shape.points.every((point) => normalized(point.x) && normalized(point.y))) {
            return;
        }
        return `inset:0;clip-path:polygon(${shape.points.map((point) => `${point.x * 100}% ${point.y * 100}%`).join(",")})`;
    }
    if (!normalized(shape.x) || !normalized(shape.y) || !normalized(shape.width) || !normalized(shape.height)) {
        return;
    }
    return `left:${shape.x * 100}%;top:${shape.y * 100}%;width:${shape.width * 100}%;height:${shape.height * 100}%${shape.type === "ellipse" ? ";border-radius:50%" : ""}`;
};

const prepareImageOcclusions = (element: Element, model: IFlashcardV2RenderModel,
    bindViewport?: typeof bindFlashcardV2ImageViewport, showExplanation?: TImageExplanation) => {
    const config = model.source.generationConfig as IImageOcclusionConfig;
    const variant = model.card.variantData || {};
    if (!Array.isArray(config?.shapes) || !Array.isArray(config.groups) || typeof variant.groupID !== "string") {
        return;
    }
    const group = config.groups.find((item) => item.id === variant.groupID);
    if (!group) {
        return;
    }
    const images = [...element.querySelectorAll("img")];
    const image = images.find(item => item.getAttribute("data-src") === config.assetID) ||
        images.find(item => item.getAttribute("src")?.includes(config.assetID)) || images[0];
    if (!image || image.closest(".card__v2-image-occlusion")) {
        return;
    }
    const targetShapeIDs = new Set(group.shapeIDs);
    const visibleShapes = config.frontMode === "hideAllAnswerOne" ? config.shapes :
        config.shapes.filter((shape) => targetShapeIDs.has(shape.id));
    if (visibleShapes.length === 0) {
        return;
    }
    const wrapper = document.createElement("span");
    wrapper.className = "card__v2-image-occlusion";
    image.parentElement.insertBefore(wrapper, image);
    wrapper.appendChild(image);
    const overlays = new Map<string, {element: HTMLElement, shape: IImageOcclusionConfig["shapes"][number]}>();
    for (const storedShape of visibleShapes) {
        // 内核可能省略值为 0 的 x/y，描画遮挡和定位使用同一组坐标。
        const shape = storedShape.type === "rectangle" || storedShape.type === "ellipse" ? {
            ...storedShape,
            x: storedShape.x === undefined ? 0 : storedShape.x,
            y: storedShape.y === undefined ? 0 : storedShape.y,
        } : storedShape;
        const style = shapeStyle(shape);
        if (!style) { continue; }
        const overlay = document.createElement("span");
        overlay.className = "card__v2-image-shape";
        overlay.dataset.shapeId = shape.id;
        overlay.setAttribute("style", style);
        overlay.setAttribute("aria-hidden", "true");
        wrapper.appendChild(overlay);
        overlays.set(shape.id, {element: overlay, shape});
    }
    const targets = group.shapeIDs.filter(id => overlays.has(id));
    const order = Array.isArray(group.stepOrder) ? unique(group.stepOrder).filter(id => targets.includes(id)) : [];
    const steps = order.length > 1 && order.length === targets.length ? order.map(id => [id]) : [targets];
    let step = 0;
    const hint = document.createElement("div");
    hint.className = "b3-label__text ft__on-surface";
    if (steps.length > 1) {
        hint.setAttribute("aria-live", "polite");
    }
    (image.closest(".img") || wrapper).insertAdjacentElement("afterend", hint);
    const numbered = new Set(steps.filter(ids => ids.length > 1 &&
        ids.some(id => overlays.get(id).shape.answer || overlays.get(id).shape.explanationBlockID)).flat());
    const reviewFields = new Map<string, { row: HTMLElement, input?: HTMLInputElement }>();
    const fields = document.createElement("div");
    fields.className = "card__v2-image-review-fields";
    for (const id of steps.flat()) {
        const {shape} = overlays.get(id);
        if (!shape.answer?.trim() && !shape.explanationBlockID) {
            continue;
        }
        const row = document.createElement("div");
        row.className = "fn__none";
        let input: HTMLInputElement | undefined;
        if (shape.answer?.trim()) {
            const label = document.createElement("div");
            label.className = "b3-label__text";
            label.textContent = (numbered.has(id) ? (targets.indexOf(id) + 1) + ". " : "") +
                window.siyuan.languages.flashcardTypedAnswer;
            input = document.createElement("input");
            input.type = "text";
            input.maxLength = maximumAnswerLength;
            input.autocomplete = "off";
            input.className = "b3-text-field b3-text-field--editor-font fn__block";
            input.setAttribute("aria-label", label.textContent);
            input.setAttribute("data-flashcard-image-answer", "");
            row.append(label, input);
        }
        fields.appendChild(row);
        reviewFields.set(id, {row, input});
    }
    if (reviewFields.size) {
        element.appendChild(fields);
    }
    const maskLabels: HTMLElement[] = [];
    const highlightStep = () => {
        hint.textContent = window.siyuan.languages.flashcardImageTargetTip +
            (steps.length > 1 ? " " + (step + 1) + " / " + steps.length : "");
        let targetBounds: {left: number, top: number, right: number, bottom: number} | undefined;
        for (const id of steps[step]) {
            const {element, shape} = overlays.get(id);
            const reviewField = reviewFields.get(id);
            if (reviewField?.input) {
                reviewField.row.classList.remove("fn__none");
            }
            element.classList.add("card__v2-image-shape--target");
            element.removeAttribute("aria-hidden");
            element.setAttribute("role", "img");
            const labelText = [numbered.has(id) ? String(targets.indexOf(id) + 1) : "", shape.label].filter(Boolean).join(" ");
            element.setAttribute("aria-label", labelText || window.siyuan.languages.flashcardImageTarget);
            const points = shape.type === "polygon" ? shape.points :
                [{x: shape.x, y: shape.y}, {x: shape.x + shape.width, y: shape.y + shape.height}];
            const xs = points.map(point => point.x);
            const ys = points.map(point => point.y);
            const box = {left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys)};
            targetBounds = targetBounds ? {
                left: Math.min(targetBounds.left, box.left), top: Math.min(targetBounds.top, box.top),
                right: Math.max(targetBounds.right, box.right), bottom: Math.max(targetBounds.bottom, box.bottom),
            } : box;
            if (labelText) {
                const label = document.createElement("span");
                label.className = "card__v2-image-mask-label";
                label.setAttribute("aria-hidden", "true");
                label.setAttribute("style", "left:" + (box.left + box.right) * 50 + "%;top:" + (box.top + box.bottom) * 50 + "%");
                label.textContent = labelText;
                wrapper.appendChild(label);
                maskLabels.push(label);
            }
        }
        return targetBounds;
    };
    const initialTarget = highlightStep();
    const display = bindViewport?.(wrapper, image, initialTarget, group.visibleRegion);
    if (display) { element.classList.add("card__v2-image-review-face"); }
    const otherShapes = Array.from(overlays.values(), ({element}) => element)
        .filter(shape => !targetShapeIDs.has(shape.dataset.shapeId));
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "block__icon block__icon--show ariaLabel" +
        (window.siyuan.mobile ? " block__icon--touch block__icon--large" : "");
    toggle.dataset.imageOtherMasks = "";
    if (otherShapes.length && display) {
        let uncovered = false;
        const updateToggle = () => {
            toggle.setAttribute("aria-pressed", String(uncovered));
            toggle.setAttribute("aria-label", window.siyuan.languages[uncovered ? "flashcardCoverOtherMasks" : "flashcardPeekOtherMasks"]);
            toggle.innerHTML = `<svg aria-hidden="true"><use xlink:href="#icon${uncovered ? "Eyeoff" : "Eye"}"></use></svg>`;
        };
        updateToggle();
        display.controls.appendChild(toggle);
        toggle.addEventListener("click", () => {
            uncovered = !uncovered;
            otherShapes.forEach(shape => shape.classList.toggle("fn__none", uncovered));
            updateToggle();
        });
    }
    const checkedAnswers: IFlashcardV2AnswerCheckResult[] = [];
    const targetShapes = targets.map(id => overlays.get(id).shape);
    const polygonOutlines: SVGSVGElement[] = [];
    return {
        destroy: display?.destroy,
        checkedAnswers,
        concealedContent: {
            blockIDs: targetShapes.map(shape => shape.explanationBlockID).filter(Boolean),
            texts: targetShapes.map(shape => shape.answer).filter(Boolean),
        },
        revealNext: () => {
            if (step >= steps.length) { return true; }
            maskLabels.splice(0).forEach(label => label.remove());
            polygonOutlines.splice(0).forEach(outline => outline.remove());
            overlays.forEach(({element}) => element.classList.remove("card__v2-image-shape--located"));
            for (const id of steps[step++]) {
                const {element, shape} = overlays.get(id);
                const reviewField = reviewFields.get(id);
                if (reviewField?.input) {
                    const result = checkFlashcardV2Answer(reviewField.input.value, [shape.answer],
                        model.template.frontSpec?.answerCheck || {});
                    checkedAnswers.push(result);
                    renderFlashcardV2AnswerResult(reviewField.input, result);
                }
                if (reviewField && shape.explanationBlockID && showExplanation) {
                    const explanation = document.createElement("div");
                    if (numbered.has(id)) {
                        explanation.dataset.imageExplanationNumber = String(targets.indexOf(id) + 1);
                    }
                    reviewField.row.classList.remove("fn__none");
                    reviewField.row.appendChild(explanation);
                    showExplanation(shape.explanationBlockID, explanation);
                }
                element.classList.remove("card__v2-image-shape--target");
                element.classList.add("card__v2-image-shape--revealed");
                if (shape.type === "polygon") {
                    const namespace = "http://www.w3.org/2000/svg";
                    const outline = document.createElementNS(namespace, "svg");
                    const polygon = document.createElementNS(namespace, "polygon");
                    outline.classList.add("card__v2-image-outline-shape");
                    outline.setAttribute("viewBox", "0 0 100 100");
                    outline.setAttribute("preserveAspectRatio", "none");
                    outline.setAttribute("aria-hidden", "true");
                    polygon.setAttribute("vector-effect", "non-scaling-stroke");
                    polygon.setAttribute("points", shape.points.map(({x, y}) => (x * 100) + "," + (y * 100)).join(" "));
                    outline.appendChild(polygon);
                    wrapper.appendChild(outline);
                    polygonOutlines.push(outline);
                } else {
                    element.classList.add("card__v2-image-shape--located");
                }
                element.removeAttribute("role");
                element.removeAttribute("aria-label");
                element.setAttribute("aria-hidden", "true");
            }
            if (step < steps.length) {
                const nextTarget = highlightStep();
                display?.setTarget(nextTarget);
                reviewFields.get(steps[step][0])?.input?.focus({preventScroll: true});
                return false;
            }
            hint.remove();
            return true;
        },
    };
};

export const prepareFlashcardV2Reveal = (element: Element, model: IFlashcardV2RenderModel,
    imageViewport?: typeof bindFlashcardV2ImageViewport, showExplanation?: TImageExplanation): IFlashcardV2RevealController | undefined => {
    if (model.source.sourceType === "image-occlusion") {
        return prepareImageOcclusions(element, model, imageViewport, showExplanation);
    }
    if (model.source.sourceType === "multi-line") {
        return prepareMultiLineAnswers(element, model);
    }
    const plan = buildFlashcardV2OcclusionPlan(model);
    if (model.card.variantData?.mode === "reviewMarks" && plan &&
        !plan.steps.flat().every(id => findOcclusionElements(element, id).length > 0)) {
        return;
    }
    return plan ? prepareTextOcclusions(element, plan) : undefined;
};
