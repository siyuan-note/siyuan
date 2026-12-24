import {hideElements} from "../ui/hideElements";
import {setFold} from "../util/blockFold";

export const bindCalloutActions = (protyle: IProtyle, root: HTMLElement) => {
    const render = (header: HTMLElement) => {
        const block = header.parentElement;
        if (block?.dataset.type !== "NodeCallout" || !block.dataset.nodeId ||
            header.closest(".protyle-wysiwyg") !== root ||
            header.closest('[data-type="NodeBlockQueryEmbed"], .table__cell-rich, .mindmap-view__preview-block')) {
            return;
        }
        let fold = header.querySelector<HTMLButtonElement>(':scope > button[data-callout-action="fold"]');
        if (!block.querySelector(":scope > .callout-content > [data-node-id]")) {
            fold?.remove();
            return;
        }
        if (!fold) {
            fold = document.createElement("button");
            fold.type = "button";
            fold.className = "block__icon block__icon--show block__icon--tap block__icon--touch ariaLabel";
            fold.dataset.calloutAction = "fold";
            fold.dataset.position = "north";
            fold.innerHTML = '<svg aria-hidden="true"><use></use></svg>';
            header.append(fold);
        }
        const expanded = block.getAttribute("fold") !== "1";
        fold.setAttribute("aria-label", expanded ? window.siyuan.languages.collapse : window.siyuan.languages.expand);
        fold.setAttribute("aria-expanded", String(expanded));
        fold.querySelector("use").setAttribute("href", expanded ? "#iconDown" : "#iconRight");
        // 保留正文选区，并让键盘激活按钮时的回车和空格由浏览器处理。
        fold.onmousedown = event => {
            event.preventDefault();
            event.stopPropagation();
        };
        fold.onkeydown = event => event.stopPropagation();
        fold.onkeyup = event => event.stopPropagation();
        fold.onclick = event => {
            event.stopPropagation();
            if (!protyle.toolbar.isMultiSelectMode()) {
                setFold(protyle, block);
                hideElements(["gutter"], protyle);
            }
        };
    };
    // 转换、撤销和标题重排都会替换提示块 DOM，只处理新增的标题栏和折叠状态变化。
    const scan = (element: Element) => {
        if (element.classList.contains("callout-info")) {
            render(element as HTMLElement);
        }
        if (element.childElementCount) {
            element.querySelectorAll<HTMLElement>(".callout-info").forEach(render);
        }
    };
    scan(root);
    const observer = new MutationObserver(records => {
        for (const record of records) {
            if (record.type === "childList" && record.target instanceof Element && record.target.classList.contains("callout-content")) {
                record.target.parentElement?.querySelectorAll<HTMLElement>(":scope > .callout-info").forEach(render);
            }
            if (record.type === "attributes") {
                const block = record.target as HTMLElement;
                if (block.dataset.type === "NodeCallout") {
                    block.querySelectorAll<HTMLElement>(":scope > .callout-info").forEach(render);
                }
            } else {
                record.addedNodes.forEach(node => {
                    if (node instanceof Element && root.contains(node)) {
                        scan(node);
                    }
                });
            }
        }
    });
    observer.observe(root, {childList: true, subtree: true, attributes: true, attributeFilter: ["fold"]});
    return () => observer.disconnect();
};
