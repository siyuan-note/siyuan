import {isEncryptedBox} from "../../util/pathName";
import {buildSemanticInlineHTML, getSemanticInlineVisibleText} from "./inlineElementMarker";
import {escapeHtmlTextAndAttr} from "../../util/escape";

const enabled = (protyle: IProtyle) => window.siyuan.config.editor.tagAsRef && protyle.notebookId &&
    !protyle.disabled && !protyle.lite && !isEncryptedBox(protyle.notebookId);

// 返回的标签高亮已转义，按纯文本取值后再生成标签和目标属性。
export const tagHintText = (html: string) => {
    const template = document.createElement("template");
    template.innerHTML = html;
    return template.content.textContent;
};

export const newTagHTML = (protyle: IProtyle, text: string) => {
    const html = buildSemanticInlineHTML("tag", escapeHtmlTextAndAttr(text));
    if (!enabled(protyle)) return html;
    return html.replace('data-type="tag"', () => `data-type="tag pre-block-ref" data-notebook="${protyle.notebookId}" data-subtype="d" data-target="${escapeHtmlTextAndAttr(text)}"`);
};

const tagSelector = 'span[data-type~="tag"]';

export const clearTagReference = (tag: HTMLElement) => {
    tag.dataset.type = tag.dataset.type.split(" ").filter(t => t !== "pre-block-ref" && t !== "block-ref").join(" ");
    delete tag.dataset.subtype;
    delete tag.dataset.notebook;
    delete tag.dataset.target;
    delete tag.dataset.id;
    delete tag.dataset.kind;
    delete tag.dataset.preRefCount;
    delete tag.dataset.candidates;
};

const setTagTarget = (tag: HTMLElement, notebook: string, label: string) => {
    if (!label) return false;
    clearTagReference(tag);
    Object.assign(tag.dataset, {type: tag.dataset.type + " pre-block-ref", notebook, subtype: "d", target: label});
    return true;
};

export const markNewTag = (protyle: IProtyle, tag: HTMLElement) => {
    if (!enabled(protyle) || !tag.matches(tagSelector) ||
        tag.matches('[data-type~="block-ref"],[data-type~="pre-block-ref"],[data-type~="a"],[data-type~="file-annotation-ref"],[data-type~="inline-math"]')) return false;
    return setTagTarget(tag, protyle.notebookId, getSemanticInlineVisibleText(tag).trim());
};

// 只处理本次闭合的标签。带格式的标签之后，光标可能位于同样格式的空 span 内。
export const markClosedTag = (protyle: IProtyle, fragment: DocumentFragment, original: HTMLElement) => {
    if (!enabled(protyle)) return false;
    const caret = fragment.querySelector("wbr");
    const tag = caret?.closest<HTMLElement>(tagSelector) || caret?.previousElementSibling ||
        (!caret?.parentElement?.textContent ? caret?.parentElement?.previousElementSibling : null);
    if (!(tag instanceof HTMLElement) || fragment.querySelectorAll(tagSelector).length <= original.querySelectorAll(tagSelector).length) return false;
    return markNewTag(protyle, tag);
};

// 正文中编辑已有标签只改这一处。光标经过、修改样式、粘贴和历史普通标签均不重新匹配。
export const retargetEditedTag = (protyle: IProtyle, fragment: DocumentFragment, original: HTMLElement) => {
    const tag = fragment.querySelector("wbr")?.closest<HTMLElement>(tagSelector);
    if (!tag || !protyle.notebookId || isEncryptedBox(protyle.notebookId) || !tag.matches('[data-type~="block-ref"],[data-type~="pre-block-ref"]')) return false;
    const previous = protyle.wysiwyg.lastHTMLs[original.dataset.nodeId];
    if (!previous) return false;
    const template = document.createElement("template");
    template.innerHTML = previous;
    const tags = Array.from(fragment.querySelectorAll(tagSelector));
    const before = template.content.querySelectorAll<HTMLElement>(tagSelector);
    const old = before[tags.indexOf(tag)];
    if (!old || before.length !== tags.length || old.dataset.id !== tag.dataset.id || old.dataset.target !== tag.dataset.target) return false;
    const label = getSemanticInlineVisibleText(tag).trim();
    return label !== getSemanticInlineVisibleText(old).trim() && setTagTarget(tag, protyle.notebookId, label);
};

// 事务提交后只同步仍对应原标签的引用属性，不替换可编辑节点及其选区。
export const syncTagReferences = (root: HTMLElement, data: string) => {
    const fragment = document.createElement("template");
    fragment.innerHTML = data;
    fragment.content.querySelectorAll<HTMLElement>('[data-type~="tag"]').forEach(saved => {
        if (!saved.dataset.id && !saved.dataset.notebook) return;
        const parent = saved.closest<HTMLElement>("[data-node-id]");
        if (!parent?.dataset.nodeId) return;
        const index = Array.from(parent.querySelectorAll('[data-type~="tag"]')).indexOf(saved);
        const block = root.querySelector('[data-node-id="' + CSS.escape(parent.dataset.nodeId) + '"]');
        const current = block?.querySelectorAll<HTMLElement>('[data-type~="tag"]')[index];
        if (!current?.matches('[data-type~="pre-block-ref"]') ||
            current.dataset.target !== getSemanticInlineVisibleText(saved) ||
            current.dataset.target !== getSemanticInlineVisibleText(current)) return;
        if (saved.dataset.id) {
            current.dataset.type = current.dataset.type.replace("pre-block-ref", "block-ref");
            current.dataset.id = saved.dataset.id;
            delete current.dataset.notebook;
            delete current.dataset.target;
        } else {
            current.dataset.notebook = saved.dataset.notebook;
        }
    });
};
