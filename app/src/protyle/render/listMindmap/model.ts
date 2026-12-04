import {Constants} from "../../../constants";
import {getOrderedListMarkerUpdates, isListConversionType} from "../../wysiwyg/listContext";
import type {MindmapManualRoute, MindmapRelationAnchor} from "./routing";
import {getListMindmapSiblingIDs, getListMindmapSummaryParentID, isListMindmapSummaryCrossing, normalizeListMindmapSummaries} from "./summary";
import type {ListMindmapSummary} from "./summary";
import {LIST_MINDMAP_CONNECTOR_STYLES} from "./connectors";
import type {ListMindmapConnectorStyle} from "./connectors";
import {isListMindmapAppearance, setListMindmapTheme} from "./appearance";
import type {ListMindmapAppearance, ListMindmapNodeShape, ListMindmapPalette} from "./appearance";
import {MINDMAP_RELATION_PATHS, MINDMAP_RELATION_STROKES} from "./relationGeometry";
import type {MindmapRelationCurve, MindmapRelationPathStyle, MindmapRelationStrokeStyle} from "./relationGeometry";

export interface ListMindmapNodeStyle {
    width?: number;
    branchColor?: number;
    textColor?: string;
    backgroundColor?: string;
    borderColor?: string;
    fontSize?: number;
    borderWidth?: number;
    borderRadius?: number;
    bold?: boolean;
    italic?: boolean;
    lineColor?: string;
    lineWidth?: number;
    lineDash?: boolean;
    connectorStyle?: ListMindmapConnectorStyle;
    shape?: ListMindmapNodeShape;
}

export interface ListMindmapRelation {
    id: string;
    from: string;
    to: string;
    label: string;
    color?: string;
    width?: number;
    dash?: boolean;
    pathStyle?: MindmapRelationPathStyle;
    strokeStyle?: MindmapRelationStrokeStyle;
    curve?: MindmapRelationCurve;
    freeRoute?: MindmapManualRoute;
    arrowDirection?: "forward" | "reverse" | "both" | "none";
    route?: MindmapManualRoute;
    fromAnchor?: MindmapRelationAnchor;
    toAnchor?: MindmapRelationAnchor;
}

export interface ListMindmapMetadata {
    version: 1 | 2;
    rootTitle?: string;
    viewLocked?: boolean;
    connectorStyle?: ListMindmapConnectorStyle;
    appearance?: ListMindmapAppearance;
    nodes: Record<string, ListMindmapNodeStyle>;
    relations: ListMindmapRelation[];
    summaries?: ListMindmapSummary[];
}

export interface ListMindmapNode {
    id: string;
    parentId?: string;
    element?: HTMLElement;
    contentBlocks: HTMLElement[];
    children: ListMindmapNode[];
    collapsed: boolean;
    virtual: boolean;
    taskMarker?: string;
}

export interface ListMindmapModel {
    list: HTMLElement;
    root: ListMindmapNode;
    nodes: Map<string, ListMindmapNode>;
    metadata: ListMindmapMetadata;
}

export interface ListMindmapLayoutNode {
    id: string;
    width: number;
    height: number;
    children: ListMindmapLayoutNode[];
    collapsed?: boolean;
}

export interface ListMindmapPosition {
    id: string;
    parentId?: string;
    x: number;
    y: number;
    width: number;
    height: number;
}

export type ListMindmapPlacement = "child" | "before" | "after";

const isRecord = (value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === "object" && !Array.isArray(value);

const invalidMetadata = () => new Error("Invalid list mindmap metadata");

// 校验已知字段并保留扩展字段，防止损坏或较新版本的配置被编辑操作覆盖。
export const parseListMindmapMetadata = (value: string | null): ListMindmapMetadata => {
    if (value === null) {
        return {version: 1, nodes: Object.create(null), relations: []};
    }
    let data: unknown;
    try {
        data = JSON.parse(value);
    } catch {
        throw invalidMetadata();
    }
    if (!isRecord(data) || (data.version !== 1 && data.version !== 2) ||
        !isRecord(data.nodes) || !Array.isArray(data.relations)) {
        throw invalidMetadata();
    }
    const stringKeys = ["textColor", "backgroundColor", "borderColor", "lineColor"];
    if (data.rootTitle !== undefined && typeof data.rootTitle !== "string") {
        throw invalidMetadata();
    }
    if (data.viewLocked !== undefined && typeof data.viewLocked !== "boolean") {
        throw invalidMetadata();
    }
    if ("connectorStyle" in data && !LIST_MINDMAP_CONNECTOR_STYLES.some(style => style === data.connectorStyle)) {
        throw invalidMetadata();
    }
    const numberKeys = ["width", "fontSize", "borderWidth", "borderRadius", "lineWidth"];
    if ("appearance" in data && !isListMindmapAppearance(data.appearance)) {
        throw invalidMetadata();
    }
    const booleanKeys = ["bold", "italic", "lineDash"];
    for (const [id, style] of Object.entries(data.nodes)) {
        if (!id || !isRecord(style) ||
            ("branchColor" in style && (!Number.isSafeInteger(style.branchColor) || Number(style.branchColor) < 0)) ||
            stringKeys.some(key => key in style && typeof style[key] !== "string") ||
            numberKeys.some(key => key in style && (typeof style[key] !== "number" ||
                !Number.isFinite(style[key]) || Number(style[key]) < 0)) ||
            booleanKeys.some(key => key in style && typeof style[key] !== "boolean")) {
            throw invalidMetadata();
        }
    }
    const relationIds = new Set<string>();
    for (const relation of data.relations) {
        if (!isRecord(relation) || typeof relation.id !== "string" || !relation.id ||
            relationIds.has(relation.id) || typeof relation.from !== "string" || !relation.from ||
            typeof relation.to !== "string" || !relation.to || typeof relation.label !== "string" ||
            ("color" in relation && typeof relation.color !== "string") ||
            ("width" in relation && (typeof relation.width !== "number" ||
                !Number.isFinite(relation.width) || relation.width < 0)) ||
            ("dash" in relation && typeof relation.dash !== "boolean") ||
            ("pathStyle" in relation && !MINDMAP_RELATION_PATHS.some(style => style === relation.pathStyle)) ||
            ("strokeStyle" in relation && !MINDMAP_RELATION_STROKES.some(style => style === relation.strokeStyle)) ||
            ("arrowDirection" in relation && (typeof relation.arrowDirection !== "string" ||
                !["forward", "reverse", "both", "none"].includes(relation.arrowDirection)))) {
            throw invalidMetadata();
        }
        for (const key of ["fromAnchor", "toAnchor"]) {
            if (key in relation) {
                const anchor = relation[key];
                if (!isRecord(anchor) || typeof anchor.side !== "string" ||
                    !["left", "right", "top", "bottom"].includes(anchor.side) ||
                    typeof anchor.ratio !== "number" || !Number.isFinite(anchor.ratio) || anchor.ratio < 0 || anchor.ratio > 1) {
                    throw invalidMetadata();
                }
            }
        }
        if ("curve" in relation) {
            const curve = relation.curve;
            if (!isRecord(curve) || curve.version !== 1 || [curve.from, curve.to].some(point =>
                !isRecord(point) || ["x", "y"].some(key => typeof point[key] !== "number" ||
                    !Number.isFinite(point[key]) || Math.abs(Number(point[key])) > 1000000))) {
                throw invalidMetadata();
            }
        }
        for (const key of ["route", "freeRoute"]) {
            if (!(key in relation)) {
                continue;
            }
            const route = relation[key];
            if (!isRecord(route) || route.version !== 1 || !Array.isArray(route.points) ||
                !route.points.length || route.points.length > 64 || route.points.some(point =>
                    !isRecord(point) || ["x", "y", "t"].some(key => typeof point[key] !== "number" ||
                        !Number.isFinite(point[key]) || Math.abs(Number(point[key])) > 1000000) ||
                    Number(point.t) < 0 || Number(point.t) > 1)) {
                throw invalidMetadata();
            }
        }
        relationIds.add(relation.id);
    }
    if ("summaries" in data) {
        if (!Array.isArray(data.summaries)) {
            throw invalidMetadata();
        }
        const summaryIds = new Set<string>();
        const members = new Set<string>();
        for (const summary of data.summaries) {
            if (!isRecord(summary) || typeof summary.id !== "string" || !summary.id || summaryIds.has(summary.id) ||
                typeof summary.parentId !== "string" || !summary.parentId || typeof summary.label !== "string" ||
                !Array.isArray(summary.nodeIds) || !summary.nodeIds.length ||
                ("color" in summary && typeof summary.color !== "string")) {
                throw invalidMetadata();
            }
            summaryIds.add(summary.id);
            const localMembers = new Set<string>();
            for (const id of summary.nodeIds) {
                if (typeof id !== "string" || !id || id === summary.parentId || localMembers.has(id) ||
                    data.version === 1 && members.has(id)) {
                    throw invalidMetadata();
                }
                members.add(id);
                localMembers.add(id);
            }
        }
        const summaries = data.summaries;
        if (data.version === 2 && summaries.some((a, index) => summaries.slice(index + 1).some(b =>
            a.parentId === b.parentId && isListMindmapSummaryCrossing(a.nodeIds, b.nodeIds)))) {
            throw invalidMetadata();
        }
    }
    return data as unknown as ListMindmapMetadata;
};

export const writeListMindmapMetadata = (list: HTMLElement, metadata: ListMindmapMetadata) => {
    parseListMindmapMetadata(list.getAttribute(Constants.CUSTOM_SY_LIST_MINDMAP_DATA));
    const value = JSON.stringify(metadata);
    parseListMindmapMetadata(value);
    list.setAttribute(Constants.CUSTOM_SY_LIST_MINDMAP_DATA, value);
};

// 仅首次创建配置时写入样式，已有脑图配置继续按自身的样式或固定缺省值显示。
export const initializeListMindmapMetadata = (list: Element, style: ListMindmapConnectorStyle, theme?: ListMindmapPalette) => {
    if (!list.hasAttribute(Constants.CUSTOM_SY_LIST_MINDMAP_DATA)) {
        const metadata = {...parseListMindmapMetadata(null), connectorStyle: style};
        if (theme) {
            setListMindmapTheme(metadata, theme);
        }
        writeListMindmapMetadata(list as HTMLElement, metadata);
    }
};

// 退出脑图时移除画布高度，让列表按正文撑开，同时保留其他块样式。
export const clearListMindmapHeight = (element: Element) => {
    const style = (element as HTMLElement).style;
    if (!style.height) {
        return;
    }
    style.removeProperty("height");
    if (!style.cssText) {
        element.removeAttribute("style");
    }
};

export const retagMindmapBranch = (root: Element, toMindmap: boolean) => {
    if (!toMindmap) {
        if (root.getAttribute("data-type") === "NodeMindmap") {
            initializeListMindmapMetadata(root, "bezier");
        }
        clearListMindmapHeight(root);
    }
    const sourceBranch = toMindmap ? "NodeList" : "NodeMindmap";
    const sourceItem = toMindmap ? "NodeListItem" : "NodeMindmapItem";
    const pending = [root];
    while (pending.length > 0) {
        const branch = pending.pop();
        if (branch.getAttribute("data-type") !== sourceBranch) {
            continue;
        }
        branch.setAttribute("data-type", toMindmap ? "NodeMindmap" : "NodeList");
        branch.classList.replace(toMindmap ? "list" : "mindmap", toMindmap ? "mindmap" : "list");
        Array.from(branch.children).filter(item => item.getAttribute("data-type") === sourceItem).forEach(item => {
            item.setAttribute("data-type", toMindmap ? "NodeMindmapItem" : "NodeListItem");
            item.classList.replace(toMindmap ? "li" : "mindmap-item", toMindmap ? "mindmap-item" : "li");
            pending.push(...Array.from(item.children).filter(child => child.getAttribute("data-type") === sourceBranch));
        });
    }
};

// 复制块树时同步替换节点样式和关系线端点，先校验全部配置再写入，避免出现部分改写。
export const remapListMindmapIDs = (root: Element, ids: Map<string, string>) => {
    const lists = Array.from(root.querySelectorAll<HTMLElement>(`[${Constants.CUSTOM_SY_LIST_MINDMAP_DATA}]`)).filter(list =>
        !list.closest(".mindmap-view"));
    if (root.hasAttribute(Constants.CUSTOM_SY_LIST_MINDMAP_DATA)) {
        lists.unshift(root as HTMLElement);
    }
    const updates = lists.map(list => {
        const metadata = parseListMindmapMetadata(list.getAttribute(Constants.CUSTOM_SY_LIST_MINDMAP_DATA));
        const validIds = new Set(readListMindmap(list).nodes.keys());
        validIds.add(list.dataset.nodeId);
        const nodes: Record<string, ListMindmapNodeStyle> = Object.create(null);
        Object.entries(metadata.nodes).forEach(([id, style]) => {
            const mappedId = ids.get(id) || id;
            if (!validIds.has(mappedId)) {
                return;
            }
            if (Object.prototype.hasOwnProperty.call(nodes, mappedId)) {
                throw new Error("Duplicate copied list mindmap identity");
            }
            nodes[mappedId] = style;
        });
        const copied = {...metadata, nodes, relations: metadata.relations.map(relation => ({
            ...relation,
            from: ids.get(relation.from) || relation.from,
            to: ids.get(relation.to) || relation.to,
        })).filter(relation => validIds.has(relation.from) && validIds.has(relation.to))};
        if (metadata.summaries) {
            copied.summaries = metadata.summaries.map(summary => ({...summary,
                parentId: ids.get(summary.parentId) || summary.parentId,
                nodeIds: summary.nodeIds.map(id => ids.get(id) || id).filter(id => validIds.has(id)),
            })).filter(summary => validIds.has(summary.parentId) && summary.nodeIds.length > 0);
        }
        return {list, metadata: copied};
    });
    updates.forEach(({list, metadata}) => list.setAttribute(Constants.CUSTOM_SY_LIST_MINDMAP_DATA, JSON.stringify(metadata)));
    cleanListMindmapDOM(root);
};

const directBlocks = (element: HTMLElement) => Array.from(element.children).filter(child =>
    child.hasAttribute("data-node-id")) as HTMLElement[];

const sourceBlocks = (element: HTMLElement) => Array.from(element.querySelectorAll<HTMLElement>("[data-node-id]")).filter(child =>
    !child.closest(".mindmap-view"));

const branchType = (list: HTMLElement) => list.getAttribute("data-type") === "NodeMindmap" ? "NodeMindmap" : "NodeList";
const itemType = (list: HTMLElement) => branchType(list) === "NodeMindmap" ? "NodeMindmapItem" : "NodeListItem";

const directItems = (list: HTMLElement) => directBlocks(list).filter(child =>
    child.getAttribute("data-type") === itemType(list));

export const readListMindmap = (list: HTMLElement): ListMindmapModel => {
    if (!["NodeList", "NodeMindmap"].includes(list.getAttribute("data-type")) || !list.getAttribute("data-node-id")) {
        throw new Error("A mindmap requires a container block");
    }
    const metadata = parseListMindmapMetadata(list.getAttribute(Constants.CUSTOM_SY_LIST_MINDMAP_DATA));
    const nodes = new Map<string, ListMindmapNode>();
    const virtualRoot: ListMindmapNode = {
        id: list.getAttribute("data-node-id"),
        contentBlocks: [],
        children: [],
        collapsed: false,
        virtual: true,
    };
    const pending = [{list, parent: virtualRoot}];
    while (pending.length > 0) {
        const current = pending.pop();
        for (const item of directItems(current.list)) {
            const id = item.getAttribute("data-node-id");
            if (!id || nodes.has(id) || id === virtualRoot.id) {
                throw new Error("Invalid list mindmap node identity");
            }
            const blocks = directBlocks(item);
            const node: ListMindmapNode = {
                id,
                parentId: current.parent.id,
                element: item,
                contentBlocks: blocks.filter(block => block.getAttribute("data-type") !== branchType(list)),
                children: [],
                collapsed: item.getAttribute("fold") === "1",
                virtual: false,
                taskMarker: item.getAttribute("data-subtype") === "t" ?
                    item.getAttribute("data-task") ?? item.querySelector(":scope > .protyle-action--task")?.getAttribute("data-task") ??
                    (item.classList.contains("protyle-task--done") ? "X" : " ") : undefined,
            };
            current.parent.children.push(node);
            nodes.set(id, node);
            // 子分支可以与正文块交错出现，只将直属分支映射为下一级节点。
            blocks.filter(block => block.getAttribute("data-type") === branchType(list)).reverse().forEach(child => {
                pending.push({list: child, parent: node});
            });
        }
    }
    const root = virtualRoot.children.length === 1 ? virtualRoot.children[0] : virtualRoot;
    if (root.virtual) {
        nodes.set(root.id, root);
    } else {
        delete root.parentId;
    }
    return {list, root, nodes, metadata};
};

const cleanListMindmapDOM = (root: Element | DocumentFragment) => {
    root.querySelectorAll(".mindmap-view, .list-mindmap, .protyle-image-resize").forEach(element => element.remove());
    root.querySelectorAll(".img--select, .img--drag, .protyle-image-container--compact").forEach(element => {
        element.classList.remove("img--select", "img--drag", "protyle-image-container--compact");
    });
    // 说明字号取决于当前显示宽度，隐藏源节点和编辑器的布局差异不能成为正文冲突。
    root.querySelectorAll<HTMLElement>(".img .img__name, .img .protyle-action__title, .img .img__alt").forEach(element => {
        if (element.style.getPropertyValue("--protyle-image-font-size")) {
            element.style.removeProperty("--protyle-image-font-size");
            if (element.style.length === 0) {
                element.removeAttribute("style");
            }
        }
    });
    // 页签导航和面板标识由渲染器生成，不参与正文比较或脑图节点事务。
    root.querySelectorAll(".tabs-header, .tabs-divider, .tabs-attributes").forEach(element => element.remove());
    root.querySelectorAll('[data-type="NodeTabs"], [data-type="NodeTabItem"]').forEach(element => {
        ["data-tabs-ready", "data-tabs-orientation", "data-tabs-hidden", "data-tabs-editing", "data-tabs-attributes"]
            .forEach(name => element.removeAttribute(name));
    });
    root.querySelectorAll(".tab-item-content").forEach(element => {
        ["id", "role", "aria-labelledby", "tabindex"].forEach(name => element.removeAttribute(name));
    });
    root.querySelectorAll(".tab-item-info").forEach(element => {
        element.classList.remove("tabs-title-editor");
        element.removeAttribute("style");
    });
    const elements = Array.from(root.querySelectorAll("[data-mindmap-view-rendered], [data-mindmap-view-editing]"));
    if (root.nodeType === 1) {
        elements.push(root as Element);
    }
    elements.forEach(element => {
        element.removeAttribute("data-mindmap-view-rendered");
        element.removeAttribute("data-mindmap-view-editing");
    });
    const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_COMMENT);
    const markers: Comment[] = [];
    while (walker.nextNode()) {
        if (["mindmap-view", "list-mindmap"].includes(walker.currentNode.nodeValue)) {
            markers.push(walker.currentNode as Comment);
        }
    }
    markers.forEach(marker => marker.remove());
};

export const cleanListMindmapHTML = (html: string): string => {
    if (!html.includes("mindmap-view") && !html.includes("list-mindmap") && !html.includes("NodeTabs") &&
        !html.includes("protyle-image") && !html.includes("img--select") && !html.includes("img--drag")) {
        return html;
    }
    const template = document.createElement("template");
    template.innerHTML = html;
    cleanListMindmapDOM(template.content);
    return template.innerHTML;
};

export const updateListMindmapTimestamps = (list: HTMLElement, before: string, after: string, updated: string) => {
    const snapshot = (html: string) => {
        const template = list.ownerDocument.createElement("template");
        template.innerHTML = html;
        return template.content.firstElementChild as HTMLElement;
    };
    const previous = snapshot(before);
    const current = snapshot(after);
    const previousBlocks = new Map(sourceBlocks(previous).map(block => [block.dataset.nodeId, block]));
    const liveBlocks = new Map(sourceBlocks(list).map(block => [block.dataset.nodeId, block]));
    const changed = new Set<Element>();
    for (const block of sourceBlocks(current).reverse()) {
        if (!changed.has(block) && block.isEqualNode(previousBlocks.get(block.dataset.nodeId) ?? null)) {
            continue;
        }
        liveBlocks.get(block.dataset.nodeId)?.setAttribute("updated", updated);
        changed.add(block.parentElement.closest("[data-node-id]"));
    }
    list.setAttribute("updated", updated);
};

// 转换前将思维导图块还原为列表结构，并移除视图节点。
export const listMindmapConversionSource = (element: Element): Element => {
    const template = document.createElement("template");
    template.innerHTML = cleanListMindmapHTML(element.outerHTML);
    const source = template.content.firstElementChild;
    if (source.getAttribute(Constants.CUSTOM_SY_LIST_MINDMAP) === "1") {
        initializeListMindmapMetadata(source, "bezier");
    }
    if (source.getAttribute("data-type") === "NodeMindmap") {
        retagMindmapBranch(source, false);
    }
    clearListMindmapHeight(source);
    source.removeAttribute(Constants.CUSTOM_SY_LIST_MINDMAP);
    return source;
};

export const hasListMindmapRootTitle = (element: Element) =>
    !!parseListMindmapMetadata(element.getAttribute(Constants.CUSTOM_SY_LIST_MINDMAP_DATA)).rootTitle?.trim();

// 将有标题的虚拟根转为真实父项，已有块及其身份保持不变。
export const materializeListMindmapRoot = (list: HTMLElement, lute: Lute): boolean => {
    const model = readListMindmap(list);
    const title = model.metadata.rootTitle;
    if (!model.root.virtual || !title?.trim()) {
        return false;
    }
    const marker = list.dataset.subtype === "o" ? "1." : list.dataset.subtype === "t" ? "* [ ]" : "*";
    const template = list.ownerDocument.createElement("template");
    template.innerHTML = lute.Md2BlockDOM(`${marker} x\n`);
    const nested = template.content.firstElementChild as HTMLElement;
    const item = directItems(nested)[0];
    const titleElement = list.ownerDocument.createElement("span");
    titleElement.setAttribute("data-type", "text");
    titleElement.textContent = title;
    item.querySelector<HTMLElement>('[data-type="NodeParagraph"] > [contenteditable]').replaceChildren(titleElement);
    item.remove();
    const children = directItems(list);
    if (children.length) {
        const attr = nested.querySelector(":scope > .protyle-attr");
        children.forEach(child => nested.insertBefore(child, attr));
        item.insertBefore(nested, item.querySelector(":scope > .protyle-attr"));
    }
    list.insertBefore(item, list.querySelector(":scope > .protyle-attr"));
    const rootID = model.root.id;
    const itemID = item.dataset.nodeId;
    const metadata = model.metadata;
    delete metadata.rootTitle;
    if (Object.prototype.hasOwnProperty.call(metadata.nodes, rootID)) {
        metadata.nodes[itemID] = metadata.nodes[rootID];
        delete metadata.nodes[rootID];
    }
    metadata.relations.forEach(relation => {
        if (relation.from === rootID) {
            relation.from = itemID;
        }
        if (relation.to === rootID) {
            relation.to = itemID;
        }
    });
    metadata.summaries?.forEach(summary => {
        if (summary.parentId === rootID) {
            summary.parentId = itemID;
        }
    });
    writeListMindmapMetadata(list, metadata);
    return true;
};

export const isListMindmapListConversion = (element: Element, type: string) =>
    (element.getAttribute("data-type") === "NodeMindmap" ||
        element.getAttribute(Constants.CUSTOM_SY_LIST_MINDMAP) === "1") &&
    isListConversionType(type);

// 转换列表类型时退出脑图显示，保留节点、连接元数据及原 DOM 供撤销使用。
export const convertListMindmapToList = (element: Element, type: string, lute: Lute): string | undefined => {
    if (!isListMindmapListConversion(element, type)) {
        return;
    }
    const source = listMindmapConversionSource(element);
    const from = {o: "OL", t: "TL", u: "UL"}[source.getAttribute("data-subtype")] || "UL";
    const to = type.split("2")[1];
    // 同类型转换也规范化块 DOM，清除脑图遗留的块选中状态并保留正文光标。
    // @ts-expect-error Lute 的类型声明未包含列表转换方法。
    const converted = from === to ? lute.SpinBlockDOM(source.outerHTML) : lute[`${from}2${to}`](source.outerHTML);
    if (!hasListMindmapRootTitle(source)) {
        return converted;
    }
    const template = source.ownerDocument.createElement("template");
    template.innerHTML = converted;
    const list = template.content.firstElementChild as HTMLElement;
    return materializeListMindmapRoot(list, lute) ? lute.SpinBlockDOM(list.outerHTML) : converted;
};

// 按父节点宽度排列分支，保留节点下方控件的操作空间，避免富文本节点相互遮挡。
export const layoutListMindmap = (root: ListMindmapLayoutNode, options: {
    horizontalGap?: number;
    verticalGap?: number;
    padding?: number;
    horizontalGaps?: Map<string, number>;
    verticalGaps?: Map<string, number>;
    summaries?: {nodeIds: string[], height: number}[];
} = {}) => {
    // 横向间距容纳右侧两枚按钮，纵向间距避开节点下方 14px 的悬停区域。
    const horizontalGap = options.horizontalGap ?? 40;
    const verticalGap = options.verticalGap ?? 16;
    const padding = options.padding ?? 32;
    const gapBefore = (id: string) => Math.max(verticalGap, options.verticalGaps?.get(id) || 0);
    if ([horizontalGap, verticalGap, padding].some(value => !Number.isFinite(value) || value < 0)) {
        throw new Error("Invalid list mindmap layout spacing");
    }
    const ordered: {node: ListMindmapLayoutNode, depth: number, parentId?: string}[] = [];
    const pending = [{node: root, depth: 0, parentId: undefined as string | undefined}];
    const seen = new Set<string>();
    while (pending.length > 0) {
        const current = pending.pop();
        if (!current.node.id || seen.has(current.node.id) ||
            !Number.isFinite(current.node.width) || current.node.width <= 0 ||
            !Number.isFinite(current.node.height) || current.node.height <= 0) {
            throw new Error("Invalid list mindmap layout node");
        }
        seen.add(current.node.id);
        ordered.push(current);
        if (!current.node.collapsed) {
            [...current.node.children].reverse().forEach(node => {
                pending.push({node, depth: current.depth + 1, parentId: current.node.id});
            });
        }
    }
    const heights = new Map<string, number>();
    const summaries = [...(options.summaries || [])].sort((a, b) =>
        a.nodeIds.length - b.nodeIds.length || a.height - b.height);
    [...ordered].reverse().forEach(({node}) => {
        const children = node.collapsed ? [] : node.children;
        summaries.forEach(summary => {
            const start = children.findIndex(child => child.id === summary.nodeIds[0]);
            if (start < 0 || !summary.nodeIds.every((id, index) => children[start + index]?.id === id)) {
                return;
            }
            const total = summary.nodeIds.reduce((sum, id, index) => sum + heights.get(id) + (index ? gapBefore(id) : 0), 0);
            if (summary.height + 16 > total) {
                const extra = (summary.height + 16 - total) / 2;
                const first = summary.nodeIds[0];
                const last = summary.nodeIds[summary.nodeIds.length - 1];
                heights.set(first, heights.get(first) + extra);
                heights.set(last, heights.get(last) + extra);
            }
        });
        const childHeight = children.reduce((sum, child, index) => sum + heights.get(child.id) +
            (index ? gapBefore(child.id) : 0), 0);
        heights.set(node.id, Math.max(node.height, childHeight));
    });
    (options.summaries || []).filter(summary => summary.nodeIds.length === 1 && summary.nodeIds[0] === root.id)
        .forEach(summary => heights.set(root.id, Math.max(heights.get(root.id), summary.height + 16)));
    const tops = new Map([[root.id, padding]]);
    const nodes = new Map<string, ListMindmapPosition>();
    const edges: {from: string, to: string}[] = [];
    let width = padding;
    ordered.forEach(({node, parentId}) => {
        const top = tops.get(node.id);
        const height = heights.get(node.id);
        const parent = nodes.get(parentId);
        const position = {
            id: node.id,
            parentId,
            x: parent ? parent.x + parent.width + Math.max(horizontalGap, options.horizontalGaps?.get(node.id) || 0) : padding,
            y: top + (height - node.height) / 2,
            width: node.width,
            height: node.height,
        };
        nodes.set(node.id, position);
        width = Math.max(width, position.x + position.width);
        if (parentId) {
            edges.push({from: parentId, to: node.id});
        }
        const children = node.collapsed ? [] : node.children;
        const childHeight = children.reduce((sum, child, index) => sum + heights.get(child.id) +
            (index ? gapBefore(child.id) : 0), 0);
        let childTop = top + (height - childHeight) / 2;
        children.forEach((child, index) => {
            if (index) {
                childTop += gapBefore(child.id);
            }
            tops.set(child.id, childTop);
            childTop += heights.get(child.id);
        });
    });
    return {nodes, edges, width: width + padding, height: heights.get(root.id) + padding * 2};
};

const getListStart = (list: HTMLElement) => {
    const start = Number.parseInt(directItems(list)[0]?.getAttribute("data-marker"), 10);
    return Number.isFinite(start) ? start : 1;
};

const normalizeList = (list: HTMLElement, start: number) => {
    const subtype = list.getAttribute("data-subtype") || "u";
    const items = directItems(list);
    const markers = getOrderedListMarkerUpdates(items.map(item => item.getAttribute("data-marker")), start);
    items.forEach((item, index) => {
        const previousSubtype = item.getAttribute("data-subtype");
        item.setAttribute("data-subtype", subtype);
        let action = Array.from(item.children).find(child => child.classList.contains("protyle-action")) as HTMLElement;
        if (previousSubtype !== subtype || !action) {
            const replacement = list.ownerDocument.createElement("div");
            replacement.setAttribute("draggable", "true");
            replacement.setAttribute("contenteditable", "false");
            replacement.className = "protyle-action";
            if (subtype === "o") {
                replacement.classList.add("protyle-action--order");
            } else {
                if (subtype === "t") {
                    replacement.classList.add("protyle-action--task");
                    if (!item.hasAttribute("data-task")) {
                        item.setAttribute("data-task", " ");
                    }
                }
                const icon = subtype === "t" ? (item.getAttribute("data-task") === " " ? "iconUncheck" : "iconCheck") : "iconDot";
                replacement.innerHTML = `<svg><use xlink:href="#${icon}"></use></svg>`;
            }
            if (action) {
                action.replaceWith(replacement);
            } else {
                item.insertBefore(replacement, item.firstElementChild);
            }
            action = replacement;
        }
        if (subtype === "o") {
            const marker = markers[index] || item.getAttribute("data-marker");
            item.setAttribute("data-marker", marker);
            action.textContent = marker;
        } else {
            item.setAttribute("data-marker", "*");
        }
        if (subtype !== "t") {
            item.removeAttribute("data-task");
            item.classList.remove("protyle-task--done");
        } else {
            item.classList.toggle("protyle-task--done", item.getAttribute("data-task") !== " ");
        }
    });
};

const getDestinationList = (model: ListMindmapModel, targetId: string, placement: ListMindmapPlacement,
                            createListId: () => string): HTMLElement | undefined => {
    if (placement !== "child" && targetId === model.root.id) {
        return;
    }
    if (targetId === model.list.getAttribute("data-node-id")) {
        return placement === "child" ? model.list : undefined;
    }
    const target = model.nodes.get(targetId)?.element;
    if (!target) {
        return;
    }
    if (placement !== "child") {
        return target.parentElement;
    }
    let childList = directBlocks(target).find(child => child.getAttribute("data-type") === branchType(model.list));
    if (!childList) {
        const id = createListId();
        if (!id || model.nodes.has(id) || id === model.list.getAttribute("data-node-id") ||
            sourceBlocks(model.list).some(element => element.getAttribute("data-node-id") === id)) {
            throw new Error("Invalid new list identity");
        }
        childList = model.list.ownerDocument.createElement("div");
        childList.className = branchType(model.list) === "NodeMindmap" ? "mindmap" : "list";
        childList.setAttribute("data-type", branchType(model.list));
        childList.setAttribute("data-node-id", id);
        childList.setAttribute("data-subtype", target.getAttribute("data-subtype") || "u");
        const attr = model.list.ownerDocument.createElement("div");
        attr.className = "protyle-attr";
        attr.setAttribute("contenteditable", "false");
        childList.appendChild(attr);
        target.insertBefore(childList, Array.from(target.children).find(child =>
            child.classList.contains("protyle-attr")) || null);
    }
    target.removeAttribute("fold");
    return childList;
};

const insertItem = (list: HTMLElement, item: HTMLElement, target: HTMLElement | undefined,
                    placement: ListMindmapPlacement) => {
    const reference = placement === "before" ? target : placement === "after" ? target.nextElementSibling :
        Array.from(list.children).find(child => child.classList.contains("protyle-attr")) || null;
    list.insertBefore(item, reference);
};

export const moveListMindmapNode = (list: HTMLElement, sourceId: string, targetId: string,
                                    placement: ListMindmapPlacement, createListId = () => Lute.NewNodeID()): boolean => {
    const model = readListMindmap(list);
    const source = model.nodes.get(sourceId)?.element;
    const target = model.nodes.get(targetId)?.element;
    if (!source || sourceId === targetId || (target && source.contains(target)) ||
        (!target && targetId !== list.getAttribute("data-node-id"))) {
        return false;
    }
    const oldList = source.parentElement;
    const oldStart = getListStart(oldList);
    const destination = getDestinationList(model, targetId, placement, createListId);
    if (!destination) {
        return false;
    }
    const destinationStart = getListStart(destination);
    insertItem(destination, source, target, placement);
    normalizeList(destination, destinationStart);
    if (oldList !== destination) {
        if (directItems(oldList).length === 0 && oldList !== list) {
            oldList.remove();
        } else {
            normalizeList(oldList, oldStart);
        }
    }
    normalizeListMindmapSummaryMetadata(list, getListMindmapSiblingIDs(model), new Set([sourceId]));
    return true;
};

export const moveListMindmapNodes = (list: HTMLElement, sourceIds: readonly string[], targetId: string,
                                     placement: ListMindmapPlacement, createListId = () => Lute.NewNodeID()): boolean => {
    const model = readListMindmap(list);
    const selected = new Set(sourceIds);
    if (!selected.size || [...selected].some(id => !model.nodes.get(id)?.element) || selected.has(model.root.id)) {
        return false;
    }
    const roots: ListMindmapNode[] = [];
    const pending = [model.root];
    while (pending.length) {
        const node = pending.pop();
        if (selected.has(node.id)) {
            roots.push(node);
        } else {
            pending.push(...node.children.slice().reverse());
        }
    }
    const target = model.nodes.get(targetId)?.element;
    if (!roots.length || (!target && targetId !== list.dataset.nodeId) ||
        roots.some(node => target && node.element.contains(target))) {
        return false;
    }
    const previous = getListMindmapSiblingIDs(model);
    const moved = new Set(roots.map(node => node.id));
    const origins = new Map(roots.map(({element}) => [element.parentElement, getListStart(element.parentElement)]));
    const destination = getDestinationList(model, targetId, placement, createListId);
    if (!destination) {
        return false;
    }
    const destinationStart = getListStart(destination);
    let reference = placement === "before" ? target : placement === "after" ? target.nextElementSibling :
        Array.from(destination.children).find(child => child.classList.contains("protyle-attr")) || null;
    // 插入点位于选区中时，沿用第一个不会被移走的同级节点，避免颠倒原顺序。
    while (reference && moved.has(reference.getAttribute("data-node-id"))) {
        reference = reference.nextElementSibling;
    }
    roots.forEach(({element}) => destination.insertBefore(element, reference));
    normalizeList(destination, destinationStart);
    origins.forEach((start, oldList) => {
        if (oldList !== destination) {
            if (oldList !== list && directItems(oldList).length === 0) {
                oldList.remove();
            } else {
                normalizeList(oldList, start);
            }
        }
    });
    // 完整搬走的概括随范围迁移；部分搬走仍按现有规则重算原范围。
    const parentId = destination === list ? list.dataset.nodeId : destination.parentElement.dataset.nodeId;
    if (model.metadata.summaries?.some(summary => summary.parentId !== parentId &&
        summary.nodeIds.every(id => moved.has(id) && getListMindmapSummaryParentID(model, id) === summary.parentId))) {
        model.metadata.summaries = model.metadata.summaries.map(summary =>
            summary.nodeIds.every(id => moved.has(id) && getListMindmapSummaryParentID(model, id) === summary.parentId) ?
                {...summary, parentId} : summary);
        writeListMindmapMetadata(list, model.metadata);
    }
    normalizeListMindmapSummaryMetadata(list, previous, moved);
    return true;
};

export const normalizeListMindmapSummaryMetadata = (list: HTMLElement, previous: Map<string, string[]>,
                                                   moved?: Set<string>) => {
    const model = readListMindmap(list);
    if (!model.metadata.summaries) {
        return;
    }
    const summaries = normalizeListMindmapSummaries(model.metadata.summaries, getListMindmapSiblingIDs(model),
        previous, moved, model.metadata.version);
    if (JSON.stringify(summaries) !== JSON.stringify(model.metadata.summaries)) {
        model.metadata.summaries = summaries;
        writeListMindmapMetadata(list, model.metadata);
    }
};

export const addListMindmapNode = (list: HTMLElement, targetId: string, placement: ListMindmapPlacement,
                                   item: HTMLElement, options: {createListId?: () => string; shape?: ListMindmapNodeShape} = {}): boolean => {
    const model = readListMindmap(list);
    const id = item.getAttribute("data-node-id");
    if (item.getAttribute("data-type") !== itemType(list) || !id || model.nodes.has(id) ||
        id === list.getAttribute("data-node-id") || list.contains(item) || item.contains(list)) {
        return false;
    }
    const existingIds = new Set([list.getAttribute("data-node-id")]);
    sourceBlocks(list).forEach(block => existingIds.add(block.getAttribute("data-node-id")));
    const incomingIds = new Set<string>();
    for (const block of [item, ...Array.from(item.querySelectorAll("[data-node-id]"))]) {
        const blockId = block.getAttribute("data-node-id");
        if (!blockId || existingIds.has(blockId) || incomingIds.has(blockId)) {
            return false;
        }
        incomingIds.add(blockId);
    }
    const destination = getDestinationList(model, targetId, placement, options.createListId ?? (() => Lute.NewNodeID()));
    if (!destination) {
        return false;
    }
    const start = getListStart(destination);
    insertItem(destination, item, model.nodes.get(targetId)?.element, placement);
    normalizeList(destination, start);
    if (options.shape) {
        model.metadata.nodes[id] = {...model.metadata.nodes[id], shape: options.shape};
        writeListMindmapMetadata(list, model.metadata);
    }
    normalizeListMindmapSummaryMetadata(list, getListMindmapSiblingIDs(model));
    return true;
};

export const deleteListMindmapNode = (list: HTMLElement, id: string): boolean => {
    const model = readListMindmap(list);
    const node = model.nodes.get(id);
    if (!node?.element || (node === model.root && !model.root.virtual)) {
        return false;
    }
    const removedIds = new Set<string>([id]);
    node.element.querySelectorAll("[data-node-id]").forEach(element => {
        removedIds.add(element.getAttribute("data-node-id"));
    });
    const parent = node.element.parentElement;
    const start = getListStart(parent);
    node.element.remove();
    if (directItems(parent).length === 0 && parent !== list) {
        parent.remove();
    } else {
        normalizeList(parent, start);
    }
    removedIds.forEach(removedId => delete model.metadata.nodes[removedId]);
    model.metadata.relations = model.metadata.relations.filter(relation =>
        !removedIds.has(relation.from) && !removedIds.has(relation.to));
    if (list.hasAttribute(Constants.CUSTOM_SY_LIST_MINDMAP_DATA)) {
        writeListMindmapMetadata(list, model.metadata);
        normalizeListMindmapSummaryMetadata(list, getListMindmapSiblingIDs(model));
    }
    return true;
};

// 按原正文槽位写入编辑结果，保留穿插在正文之间的子列表及未改写的持久属性。
export const replaceListMindmapContent = (list: HTMLElement, nodeId: string, blockHTML: string): boolean => {
    const node = readListMindmap(list).nodes.get(nodeId);
    if (!node?.element) {
        return false;
    }
    const template = list.ownerDocument.createElement("template");
    template.innerHTML = cleanListMindmapHTML(blockHTML);
    template.content.querySelectorAll("wbr").forEach(element => element.remove());
    const incoming = Array.from(template.content.children) as HTMLElement[];
    if (list.dataset.type === "NodeMindmap") {
        incoming.filter(block => block.dataset.type === "NodeList").forEach(block => retagMindmapBranch(block, true));
    }
    if (incoming.length === 0 || incoming.some(block => !block.hasAttribute("data-node-id") ||
        !block.getAttribute("data-type") || ["NodeListItem", "NodeMindmapItem"].includes(block.getAttribute("data-type")))) {
        return false;
    }
    const originals = new Map<string, HTMLElement>();
    node.contentBlocks.forEach(block => {
        originals.set(block.getAttribute("data-node-id"), block);
        block.querySelectorAll<HTMLElement>("[data-node-id]").forEach(child => {
            originals.set(child.getAttribute("data-node-id"), child);
        });
    });
    const existingIds = new Set([list.getAttribute("data-node-id")]);
    sourceBlocks(list).forEach(block => existingIds.add(block.getAttribute("data-node-id")));
    const incomingIds = new Set<string>();
    for (const block of Array.from(template.content.querySelectorAll<HTMLElement>("[data-node-id]"))) {
        const id = block.getAttribute("data-node-id");
        if (!id || incomingIds.has(id) || (existingIds.has(id) && !originals.has(id))) {
            return false;
        }
        incomingIds.add(id);
        const original = originals.get(id);
        if (original) {
            Array.from(original.attributes).forEach(attribute => {
                if (!block.hasAttribute(attribute.name) &&
                    !["data-type", "data-subtype", "class", "updated", "contenteditable", "data-task", "data-marker", "fold",
                        Constants.CUSTOM_SY_CODE_TAB_SPACES]
                        .includes(attribute.name) &&
                    !attribute.name.startsWith("data-mindmap-view-")) {
                    block.setAttribute(attribute.name, attribute.value);
                }
            });
        }
    }
    let lastInserted: HTMLElement;
    node.contentBlocks.forEach((block, index) => {
        if (incoming[index]) {
            block.replaceWith(incoming[index]);
            lastInserted = incoming[index];
        } else {
            block.remove();
        }
    });
    incoming.slice(node.contentBlocks.length).forEach(block => {
        if (lastInserted) {
            lastInserted.after(block);
        } else {
            node.element.insertBefore(block, Array.from(node.element.children).find(child =>
                child.classList.contains("protyle-attr")) || null);
        }
        lastInserted = block;
    });
    return true;
};

// 仅返回该节点正文中的源页签，预览副本和其他分支不参与保存。
export const getListMindmapTabItem = (list: HTMLElement, nodeId: string, itemId: string): HTMLElement | undefined => {
    const node = readListMindmap(list).nodes.get(nodeId);
    return node?.contentBlocks.flatMap(block => Array.from(block.querySelectorAll<HTMLElement>('[data-type="NodeTabItem"]')))
        .find(item => item.dataset.nodeId === itemId);
};
