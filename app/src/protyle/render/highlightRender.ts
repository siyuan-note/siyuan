import {getEditorContextFontSize} from "../util/backlinkFontSize";
import {addScript} from "../util/addScript";
import {Constants} from "../../constants";
import {createRangeByOffsets, focusByRange, getSelectionOffset} from "../util/selectionOffsets";
import {getContenteditableElement} from "../wysiwyg/getBlock";
import {setCodeTheme} from "./util";
import {escapeHtml} from "../../util/escape";
import {isFoldedRenderContent} from "./foldedContent";
import {isHiddenTabContent} from "./tabsVisibility";

const focusCodeByOffset = (element: Element, start: number, end: number) => {
    const range = createRangeByOffsets(getContenteditableElement(element) || element, start, end);
    if (range) {
        focusByRange(range);
    }
    return range;
};

export const highlightRender = (element: Element, cdn = Constants.PROTYLE_CDN, zoom = 1) => {
    let codeElements: NodeListOf<Element> | Element[];
    let isPreview = false;
    if (element.classList.contains("code-block")) {
        // 编辑器内代码块编辑渲染
        codeElements = element.querySelectorAll(".hljs");
    } else {
        if (element.classList.contains("item__readme")) {
            // bazaar reademe
            codeElements = element.querySelectorAll("pre code");
            codeElements.forEach(item => {
                item.parentElement.setAttribute("linenumber", "false");
            });
        } else if (element.classList.contains("b3-typography")) {
            // preview & export html markdown
            codeElements = element.querySelectorAll(".code-block code");
            isPreview = true;
        } else {
            codeElements = element.querySelectorAll(".code-block .hljs");
        }
    }
    codeElements = Array.from(codeElements).filter(item => !isFoldedRenderContent(item));
    if (codeElements.length === 0) {
        return;
    }

    setCodeTheme(cdn);

    addScript(`${cdn}/js/highlight.js/highlight.min.js?v=11.12.0`, "protyleHljsScript").then(() => {
        addScript(`${cdn}/js/highlight.js/third-languages.js?v=2.0.2`, "protyleHljsThirdScript").then(() => {
            codeElements.forEach((block: HTMLElement) => {
                if (block.getAttribute("data-render") === "true") {
                    return;
                }
                block.setAttribute("data-render", "true");
                const iconElements = block.parentElement.querySelectorAll(".protyle-icon");
                if (iconElements.length === 2) {
                    iconElements[0].setAttribute("aria-label", window.siyuan.languages.copy);
                    iconElements[1].setAttribute("aria-label", window.siyuan.languages.more);
                }
                const wbrElement = block.querySelector("wbr");
                const editable = block.querySelector<HTMLElement>('[contenteditable="true"]');
                const selection = getSelection();
                // 高亮会重建文本节点，需保留已恢复到代码正文中的选区。
                const codeRange = !wbrElement && editable && selection.rangeCount &&
                    editable.contains(selection.anchorNode) && editable.contains(selection.focusNode) ?
                    selection.getRangeAt(0) : undefined;
                const codeSelection = codeRange ? getSelectionOffset(editable, undefined, codeRange) : undefined;
                const backward = codeRange && !codeRange.collapsed && selection.anchorNode === codeRange.endContainer &&
                    selection.anchorOffset === codeRange.endOffset;
                let startIndex = 0;
                if (wbrElement) {
                    // 从代码正文起点计算偏移，包含高亮嵌套节点之前的所有文本。
                    const prefixRange = document.createRange();
                    prefixRange.selectNodeContents(editable || block);
                    prefixRange.setEndBefore(wbrElement);
                    startIndex = prefixRange.toString().length;
                    wbrElement.remove();
                }

                let language;
                if (isPreview) {
                    language = block.parentElement.getAttribute("data-language"); // preview
                } else if (block.previousElementSibling) {
                    language = block.previousElementSibling.firstElementChild.textContent;
                } else {
                    // bazaar readme
                    language = block.className.replace("language-", "");
                }
                if (!window.hljs.getLanguage(language)) {
                    language = "plaintext";
                }
                block.classList.add("hljs");
                const autoEnter = block.parentElement.getAttribute("linewrap");
                const ligatures = block.parentElement.getAttribute("ligatures");
                const lineNumber = block.parentElement.getAttribute("linenumber");
                const hljsElement = block.lastElementChild ? block.lastElementChild as HTMLElement : block;
                if (autoEnter === "true" || (autoEnter !== "false" && window.siyuan.config.editor.codeLineWrap)) {
                    hljsElement.style.setProperty("white-space", "pre-wrap");
                    hljsElement.style.setProperty("word-break", "break-word");
                } else {
                    // https://ld246.com/article/1684031600711 该属性会导致有 tab 后光标跳至末尾，目前无解
                    hljsElement.style.setProperty("white-space", "pre");
                    hljsElement.style.setProperty("word-break", "initial");
                }
                if (ligatures === "true" || (ligatures !== "false" && window.siyuan.config.editor.codeLigatures)) {
                    hljsElement.style.fontVariantLigatures = "normal";
                } else {
                    hljsElement.style.fontVariantLigatures = "none";
                }
                const codeText = hljsElement.textContent;
                if (block.firstElementChild) {
                    if (!isPreview && (lineNumber === "true" || (lineNumber !== "false" && window.siyuan.config.editor.codeSyntaxHighlightLineNum))) {
                        // 需要先添加 class 以防止抖动 https://ld246.com/article/1648116585443
                        block.firstElementChild.className = "protyle-linenumber__rows";
                        block.firstElementChild.setAttribute("contenteditable", "false");
                        lineNumberRender(block, zoom);
                        block.style.display = "";
                    } else {
                        block.firstElementChild.className = "fn__none";
                        block.firstElementChild.innerHTML = "";
                        hljsElement.style.paddingLeft = "";
                        block.style.display = "block";
                    }
                }
                hljsElement.innerHTML = window.hljs.highlight(
                    codeText + (codeText.endsWith("\n") ? "" : "\n"), // https://github.com/siyuan-note/siyuan/issues/4609
                    {
                        language,
                        ignoreIllegals: true
                    }).value;
                if (wbrElement && getSelection().rangeCount > 0) {
                    focusCodeByOffset(block, startIndex, startIndex);
                } else if (codeSelection) {
                    const range = focusCodeByOffset(editable, codeSelection.start, codeSelection.end);
                    if (backward && range) {
                        selection.setBaseAndExtent(range.endContainer, range.endOffset, range.startContainer, range.startOffset);
                    }
                }
            });
        });
    });
};

export const lineNumberRender = (hljsElement: HTMLElement, zoom = 1) => {
    // 隐藏页签没有布局尺寸，显示时由页签的 shown 回调测量行号。
    if (isHiddenTabContent(hljsElement)) {
        return;
    }
    const lineNumber = hljsElement.parentElement.getAttribute("lineNumber");
    if (lineNumber === "false") {
        return;
    }
    if (!window.siyuan.config.editor.codeSyntaxHighlightLineNum && lineNumber !== "true") {
        return;
    }
    const codeElement = hljsElement.lastElementChild as HTMLElement;
    const block = hljsElement.parentElement;
    const lineHeight = `${((parseInt(block.style.fontSize) || getEditorContextFontSize(hljsElement)) * 1.625 * 0.85).toFixed(0)}px`;
    if (block.style.lineHeight === lineHeight && hljsElement.firstElementChild.clientHeight === codeElement.clientHeight &&
        codeElement.style.wordBreak !== "break-word") {
        return;
    }
    // clientHeight 总是取的整数
    block.style.lineHeight = lineHeight;
    const lineList = codeElement.textContent.split(/\r\n|\r|\n|\u2028|\u2029/g);
    if (lineList[lineList.length - 1] === "" && lineList.length > 1) {
        lineList.pop();
    }
    hljsElement.firstElementChild.innerHTML = `<span>${lineList.length}</span>`;
    codeElement.style.paddingLeft = `${hljsElement.firstElementChild.clientWidth + 16}px`;
    let lineNumberHTML = "";
    if (codeElement.style.wordBreak === "break-word") {
        // 代码块开启了换行
        const codeElementStyle = window.getComputedStyle(codeElement);
        const lineNumberTemp = document.createElement("div");
        lineNumberTemp.className = "hljs";
        // 不能使用 codeElement.clientWidth，被忽略小数点导致宽度不一致
        // 需要手动复制字体样式 https://ld246.com/article/1762527296449
        lineNumberTemp.innerHTML = `<div contenteditable="true" style="padding-left:${codeElement.style.paddingLeft};
width: ${codeElement.getBoundingClientRect().width / zoom}px;
white-space:${codeElementStyle.whiteSpace};
word-break:${codeElementStyle.wordBreak};
font-variant-ligatures:${codeElementStyle.fontVariantLigatures};
font-family:${codeElementStyle.fontFamily};
font-size:${codeElementStyle.fontSize};
line-height:${codeElementStyle.lineHeight};
font-weight:${codeElementStyle.fontWeight};
padding-right:0;max-height: none;box-sizing: border-box;position: absolute;padding-top:0 !important;padding-bottom:0 !important;min-height:auto !important;"></div>`;
        lineNumberTemp.firstElementChild.innerHTML = lineList.map(line =>
            `<div>${line.trim() ? escapeHtml(line) : "&nbsp;" }</div>`
        ).join("");
        hljsElement.insertAdjacentElement("afterend", lineNumberTemp);

        const childNodes = lineNumberTemp.firstElementChild.children;
        for (let i = 0; i < childNodes.length; i++) {
            lineNumberHTML += `<span style="height:${childNodes[i].clientHeight}px"></span>`;
        }
        lineNumberTemp.remove();
    } else {
        lineNumberHTML = "<span></span>".repeat(lineList.length);
    }
    hljsElement.firstElementChild.innerHTML = lineNumberHTML;
    // https://github.com/siyuan-note/siyuan/issues/12726
    if (hljsElement.scrollHeight > hljsElement.clientHeight) {
        if (getSelection().rangeCount > 0) {
            const range = getSelection().getRangeAt(0);
            if (hljsElement.contains(range.startContainer)) {
                const brElement = document.createElement("br");
                range.insertNode(brElement);
                brElement.scrollIntoView({block: "nearest"});
                brElement.remove();
            }
        }
    }
};
