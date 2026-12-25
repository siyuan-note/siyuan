import {isEncryptedBox} from "../../util/pathName";
import {buildSemanticInlineHTML, getSemanticInlineVisibleText} from "./inlineElementMarker";
import {escapeHtmlTextAndAttr} from "../../util/escape";

const enabled = (protyle: IProtyle) => window.siyuan.config.editor.tagAsRef && protyle.notebookId &&
    !protyle.disabled && !protyle.lite && !isEncryptedBox(protyle.notebookId);

export const newTagHTML = (protyle: IProtyle, text: string) => {
    const html = buildSemanticInlineHTML("tag", escapeHtmlTextAndAttr(text));
    if (!enabled(protyle)) return html;
    return html.replace('data-type="tag"', () => `data-type="tag pre-block-ref" data-notebook="${protyle.notebookId}" data-subtype="d" data-target="${escapeHtmlTextAndAttr(text)}"`);
};

// 只标记本次闭合产生的标签，不扫描并转换段落中已有的标签。
export const markClosedTag = (protyle: IProtyle, fragment: DocumentFragment, original: HTMLElement) => {
    if (!enabled(protyle)) return false;
    const caret = fragment.querySelector("wbr");
    const tag = caret?.closest<HTMLElement>('[data-type~="tag"]') || caret?.previousElementSibling;
    if (!(tag instanceof HTMLElement) || !tag.matches('[data-type="tag"]') ||
        fragment.querySelectorAll('[data-type~="tag"]').length <= original.querySelectorAll('[data-type~="tag"]').length) return false;
    const label = getSemanticInlineVisibleText(tag).trim();
    if (!label) return false;
    Object.assign(tag.dataset, {type: "tag pre-block-ref", notebook: protyle.notebookId, subtype: "d", target: label});
    return true;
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
