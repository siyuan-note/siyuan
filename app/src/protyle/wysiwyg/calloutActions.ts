import {enterBack, zoomOut} from "../../menus/protyle";
import {hideElements} from "../ui/hideElements";
import {setFold} from "../util/blockFold";

const actionButton = (header: HTMLElement, action: "fold" | "focus", label: string, icon: string) => {
    let button = header.querySelector<HTMLButtonElement>(`:scope > button[data-callout-action="${action}"]`);
    if (!button) {
        button = document.createElement("button");
        button.type = "button";
        button.className = "block__icon block__icon--show block__icon--tap block__icon--touch ariaLabel";
        button.dataset.calloutAction = action;
        button.dataset.position = "north";
        button.innerHTML = '<svg aria-hidden="true"><use></use></svg>';
        if (action === "fold") {
            header.prepend(button);
        } else {
            header.append(button);
        }
    }
    button.setAttribute("aria-label", label);
    button.querySelector("use").setAttribute("href", "#" + icon);
    // 保留正文选区，并让键盘激活按钮时的回车和空格由浏览器处理。
    button.onmousedown = event => {
        event.preventDefault();
        event.stopPropagation();
    };
    button.onkeydown = event => event.stopPropagation();
    button.onkeyup = event => event.stopPropagation();
    return button;
};

export const bindCalloutActions = (protyle: IProtyle, root: HTMLElement) => {
    const render = (header: HTMLElement) => {
        const block = header.parentElement;
        if (block?.dataset.type !== "NodeCallout" || !block.dataset.nodeId ||
            header.closest(".protyle-wysiwyg") !== root ||
            header.closest('[data-type="NodeBlockQueryEmbed"], .table__cell-rich, .mindmap-view__preview-block')) {
            return;
        }
        const expanded = block.getAttribute("fold") !== "1";
        const fold = actionButton(header, "fold", window.siyuan.languages.fold, expanded ? "iconDown" : "iconRight");
        fold.setAttribute("aria-expanded", String(expanded));
        fold.onclick = event => {
            event.stopPropagation();
            if (!protyle.toolbar.isMultiSelectMode()) {
                setFold(protyle, block);
                hideElements(["gutter"], protyle);
            }
        };
        if (protyle.options.backlinkData) {
            header.querySelector(':scope > [data-callout-action="focus"]')?.remove();
            return;
        }
        const focused = protyle.block.showAll && protyle.block.id === block.dataset.nodeId;
        const focus = actionButton(header, "focus", focused ? window.siyuan.languages.enterBack : window.siyuan.languages.enter,
            focused ? "iconEnterBack" : "iconEnter");
        focus.onclick = event => {
            event.stopPropagation();
            if (protyle.toolbar.isMultiSelectMode()) {
                return;
            }
            if (focused) {
                enterBack(protyle, block.dataset.nodeId);
            } else {
                zoomOut({protyle, id: block.dataset.nodeId});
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
    observer.observe(root, {childList: true, subtree: true, attributes: true, attributeFilter: ["fold", "data-view-fold-source"]});
    return () => observer.disconnect();
};
