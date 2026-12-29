export const bindSelectionCopy = (messages: HTMLElement, lute: Lute) => {
    const doc = messages.ownerDocument;
    const copy = (event: ClipboardEvent) => {
        if (event.defaultPrevented || !event.clipboardData) return;
        const selection = doc.getSelection();
        if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return;
        const range = selection.getRangeAt(0);
        const common = range.commonAncestorContainer;
        if (!messages.contains(common) || common.nodeType !== Node.ELEMENT_NODE ||
            !(common as Element).closest(".agent-chat__msg--ai > .agent-chat__body")) return;

        // 行间公式的 KaTeX 渲染结果不可选，从选区副本中取回源码，保留周围的富文本。
        const fragment = range.cloneContents();
        if (!fragment.querySelector('div[data-subtype="math"][data-content]')) return;
        fragment.querySelectorAll(".protyle-icons").forEach(icons => icons.remove());
        fragment.querySelectorAll('[data-subtype="math"][data-content]').forEach(math => {
            const source = doc.createElement(math.tagName === "DIV" ? "div" : "span");
            source.className = "language-math";
            source.textContent = math.getAttribute("data-content");
            math.replaceWith(source);
        });
        const container = doc.createElement("div");
        container.append(fragment);
        const html = container.innerHTML;
        const markdown = lute.HTML2Md(html).trimEnd();
        event.clipboardData.setData("text/plain", markdown);
        event.clipboardData.setData("text/html", html);
        event.preventDefault();
    };
    // 非编辑区的复制事件可能以 body 为目标。
    doc.addEventListener("copy", copy);
    return () => doc.removeEventListener("copy", copy);
};
