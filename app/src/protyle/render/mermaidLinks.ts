import {isNodeID} from "../../util/nodeID";

interface IMermaidLink {
    uri: string;
    label?: string;
}

// 只信任本次渲染关联的元素，不能从图表提供的 HTML 属性直接取出跳转地址。
const targets = new WeakMap<Element, IMermaidLink[]>();

const mark = (element: Element, links: IMermaidLink[]) => {
    targets.set(element, links);
    element.setAttribute("data-mermaid-link", "true");
    element.setAttribute("role", links.length > 1 ? "button" : "link");
    element.setAttribute("tabindex", "0");
    element.addEventListener("keydown", (event: KeyboardEvent) => {
        if ((event.key === "Enter" || (links.length > 1 && event.key === " ")) && !event.repeat) {
            event.stopPropagation();
            event.preventDefault();
            element.dispatchEvent(new MouseEvent("click", {bubbles: true, cancelable: true}));
        }
    });
};

export const getMermaidLinks = (element: Element) => targets.get(element);

export const prepareMermaidLinks = (content: string, id: string) => {
    const type = /^[ \t]*(flowchart|graph|classDiagram(?:-v2)?|stateDiagram(?:-v2)?|gantt|sequenceDiagram)\b/m.exec(content)?.[1];
    if (!type) {
        return;
    }
    const anchors = new Map<string, string>();
    const tasks = new Map<string, string>();
    const gantt = type === "gantt";
    const sequence = type === "sequenceDiagram";
    // Mermaid 严格模式会先移除自定义协议。只替换链接指令中的目标，保留源码和其他链接。
    const placeholder = (uri: string) => {
        const block = /^(?:web\+)?siyuan:\/\/blocks\/([^?#]+)(?:[?#].*)?$/.exec(uri);
        if (!block || !isNodeID(block[1])) {
            return uri;
        }
        // 时序图的参与者菜单会丢弃片段链接。
        const key = (sequence ? "https://mermaid.invalid/" : "#") + id + "-" + anchors.size;
        anchors.set(key, uri);
        return key;
    };
    const source = sequence ? content.replace(/^[ \t]*links?[ \t]+[^:\n]+:[^\n]*/gm, line =>
        line.replace(/(@[ \t]*|:[ \t]*")((?:web\+)?siyuan:\/\/blocks\/[^"\s;]+)/g,
            (_match, prefix, uri) => prefix + placeholder(uri))) :
        content.replace(/(^|;)([ \t]*(?:click|link)[ \t]+([^\s;]+)[ \t]+(?:href[ \t]+)?")([^"\r\n]+)"/gm,
            (match, separator, prefix, node, uri) => {
                const key = placeholder(uri);
                if (key === uri) {
                    return match;
                }
                if (gantt) {
                    tasks.set(id + "-" + node, uri);
                }
                return separator + prefix + key + '"';
            });

    const bind = (root: Element) => {
        if (!anchors.size) {
            return;
        }
        // 甘特图只通过回调打开链接，直接关联任务条和文字，避免执行图表回调。
        if (gantt) {
            root.querySelectorAll("rect.task, text.clickable").forEach(element => {
                const task = element.localName === "text" ? element.id.replace(/-text$/, "") : element.id;
                const uri = tasks.get(task);
                if (uri) {
                    mark(element, [{uri}]);
                }
            });
            return;
        }
        const actors = new Map<string, IMermaidLink[]>();
        root.querySelectorAll("svg a").forEach(anchor => {
            const uri = anchors.get(anchor.getAttribute("href") || anchor.getAttribute("xlink:href"));
            if (!uri) {
                return;
            }
            anchor.removeAttribute("href");
            anchor.removeAttribute("xlink:href");
            anchor.removeAttribute("target");
            const menu = anchor.closest(".actorPopupMenu");
            if (sequence && menu) {
                const actor = menu.id.replace(/_popup$/, "");
                const links = actors.get(actor) || [];
                links.push({uri, label: anchor.textContent.trim()});
                actors.set(actor, links);
            } else {
                mark(anchor, [{uri}]);
            }
        });
        if (actors.size) {
            // 通过生命线的参与者标识定位图中的节点，不能用显示名称匹配别名。
            const participants = new Map<string, IMermaidLink[]>();
            root.querySelectorAll(".actor-line").forEach(line => {
                const links = actors.get(line.id);
                const name = line.getAttribute("data-id");
                if (links && name) {
                    participants.set(name, links);
                }
            });
            root.querySelectorAll('[data-et="participant"]').forEach(actor => {
                const links = participants.get(actor.getAttribute("data-id"));
                if (links) {
                    mark(actor, links);
                }
            });
        }
    };
    return {source, bind};
};
