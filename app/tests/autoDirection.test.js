const assert = require("node:assert/strict");
const {readFileSync, mkdtempSync, rmSync} = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const runCases = async () => {
    const assert = require("node:assert/strict");
    const settle = () => new Promise(resolve => setTimeout(resolve, 0));
    const lute = window.Lute.New();
    lute.SetProtyleWYSIWYG(true);
    const container = document.createElement("div");
    container.className = "protyle rtl";
    const root = document.createElement("div");
    root.className = "protyle-wysiwyg";
    container.append(root);
    document.body.append(container);
    root.innerHTML = lute.Md2BlockDOM("# عنوان English\n\nسلام world\n\nEnglish سلام\n\n- שלום world\n\n```\nسلام\n```\n");
    const original = root.innerHTML;
    const markdown = lute.BlockDOM2StdMd(original);
    const {destroyAutoDirection, setAutoDirection} = window.direction;
    const text = element => element.querySelector("[contenteditable]");
    const heading = text(root.querySelector('[data-type="NodeHeading"]'));
    const paragraphs = root.querySelectorAll('[data-type="NodeParagraph"]');
    const persian = text(paragraphs[0]);
    const english = text(paragraphs[1]);
    const hebrew = text(paragraphs[2]);
    const direction = element => getComputedStyle(element).direction;
    const {setTitleAutoDirection} = window.direction;
    const title = document.createElement("div");
    title.className = "protyle-title__input";
    title.contentEditable = "true";
    container.prepend(title);
    setTitleAutoDirection(undefined, true);
    for (const globalRTL of [false, true]) {
        container.classList.toggle("rtl", globalRTL);
        title.textContent = "English";
        setTitleAutoDirection(title, false);
        assert.equal(direction(title), globalRTL ? "rtl" : "ltr");
        setTitleAutoDirection(title, true);
        assert.equal(direction(title), "ltr");
        const titleText = title.firstChild;
        title.dispatchEvent(new CompositionEvent("compositionstart", {bubbles: true}));
        titleText.data = "123 😀 عنوان English";
        assert.equal(direction(title), "rtl");
        titleText.data = "English عنوان";
        assert.equal(direction(title), "ltr");
        title.dispatchEvent(new CompositionEvent("compositionend", {bubbles: true}));
        title.textContent = "";
        title.textContent = "שלום";
        assert.equal(direction(title), "rtl");
        setTitleAutoDirection(title, false);
        assert.equal(title.hasAttribute("dir"), false);
        assert.equal(direction(title), globalRTL ? "rtl" : "ltr");
        assert.equal(title.textContent, "שלום");
    }
    title.dir = "ltr";
    setTitleAutoDirection(title, true);
    assert.equal(direction(title), "ltr");
    setTitleAutoDirection(title, false);
    assert.equal(title.dir, "ltr");
    const mobileTitle = document.createElement("input");
    mobileTitle.id = "toolbarName";
    document.body.append(mobileTitle);
    setTitleAutoDirection(mobileTitle, true);
    mobileTitle.value = "عنوان";
    assert.equal(direction(mobileTitle), "rtl");
    mobileTitle.value = "English عنوان";
    assert.equal(direction(mobileTitle), "ltr");
    setTitleAutoDirection(mobileTitle, false);
    assert.equal(mobileTitle.hasAttribute("dir"), false);
    assert.equal(mobileTitle.value, "English عنوان");
    setAutoDirection(root, false);
    assert.equal(root.innerHTML, original);
    assert.equal(direction(english), "rtl");
    setAutoDirection(root, true);
    assert.equal(direction(heading), "rtl");
    assert.equal(direction(persian), "rtl");
    assert.equal(direction(english), "ltr");
    assert.equal(direction(hebrew), "rtl");
    assert.equal(root.querySelector('[data-type="NodeCodeBlock"] [dir]'), null);
    assert.equal(root.querySelector(".protyle-attr[dir]"), null);
    assert.equal(root.querySelector('[data-type="NodeListItem"]').dir, "rtl");
    assert.equal(lute.BlockDOM2StdMd(root.innerHTML), markdown, "automatic direction must not change stored content");
    assert.doesNotMatch(lute.SpinBlockDOM(root.innerHTML), /data-auto-direction|dir="auto"/);

    const range = document.createRange();
    range.setStart(persian.firstChild, 2);
    range.collapse(true);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    persian.dispatchEvent(new CompositionEvent("compositionstart", {bubbles: true}));
    persian.firstChild.data = "English سلام";
    assert.equal(direction(persian), "ltr");
    assert.equal(getSelection().anchorNode, persian.firstChild);
    persian.firstChild.data = "123 😀 (سلام world)";
    assert.equal(direction(persian), "rtl");
    persian.dispatchEvent(new CompositionEvent("compositionend", {bubbles: true}));
    persian.textContent = "https://example.com سلام";
    assert.equal(direction(persian), "ltr");
    persian.textContent = "";
    assert.equal(persian.dir, "auto");
    persian.innerHTML = '<span data-type="text" style="direction: rtl; unicode-bidi: isolate">שלום</span>English';
    assert.equal(direction(persian.querySelector("span")), "rtl");

    english.parentElement.style.direction = "rtl";
    await settle();
    assert.equal(english.dir, "rtl");
    assert.equal(direction(english), "rtl");
    assert.doesNotMatch(lute.SpinBlockDOM(root.innerHTML), /data-auto-direction|dir="rtl"/);
    english.parentElement.style.direction = "ltr";
    await settle();
    assert.equal(direction(english), "ltr");
    english.parentElement.style.direction = "";
    await settle();
    assert.equal(english.dir, "auto");
    const list = hebrew.closest('[data-type="NodeList"]');
    list.style.direction = "ltr";
    await settle();
    assert.equal(hebrew.dir, "ltr");
    assert.equal(direction(hebrew), "ltr");
    list.style.direction = "";
    await settle();
    assert.equal(direction(hebrew), "rtl");

    root.innerHTML = original;
    await settle();
    assert.equal(direction(text(root.querySelectorAll('[data-type="NodeParagraph"]')[1])), "ltr");
    const appended = document.createElement("div");
    appended.innerHTML = lute.Md2BlockDOM("مرحبا English\n");
    root.append(appended);
    await settle();
    assert.equal(direction(text(appended)), "rtl");
    const cached = appended.innerHTML;
    appended.remove();
    await settle();
    assert.equal(appended.querySelector("[data-auto-direction]"), null);
    setAutoDirection(root, false);
    assert.equal(root.querySelector("[dir=auto]"), null);
    root.insertAdjacentHTML("beforeend", cached);
    await settle();
    assert.equal(root.querySelector("[data-auto-direction]"), null);
    root.append(appended);
    appended.innerHTML = lute.Md2BlockDOM("English\n");
    await settle();
    assert.equal(appended.querySelector("[dir]"), null);

    // 预览及标准 HTML 导出与编辑器共用规则，显式对齐和方向保持不变。
    root.innerHTML = '<h2>שלום</h2><p>سلام English</p><p style="text-align:center">English سلام</p>' +
        '<blockquote style="direction:ltr"><p>سلام</p></blockquote>' +
        "<pre><code>سلام</code></pre><table><tbody><tr><td><p>שלום</p></td><td>English</td></tr></tbody></table>";
    setAutoDirection(root, true);
    assert.equal(direction(root.querySelector("h2")), "rtl");
    assert.equal(direction(root.querySelector("p")), "rtl");
    assert.equal(getComputedStyle(root.querySelector('[style="text-align:center"]')).textAlign, "center");
    assert.equal(direction(root.querySelector("blockquote p")), "ltr");
    assert.equal(root.querySelector("pre [dir]"), null);
    assert.equal(root.querySelector("table").hasAttribute("dir"), false);
    assert.equal(direction(root.querySelector("td p")), "rtl");
    destroyAutoDirection(root);
    assert.equal(root.querySelector("[data-auto-direction]"), null);
};

const runTitleObserverCases = async () => {
    const assert = require("node:assert/strict");
    const {setAutoDirection, destroyAutoDirection, setTitleAutoDirection} = window.direction;
    for (const mobile of [false, true]) {
        const container = document.createElement("div");
        container.className = "protyle";
        const root = document.createElement("div");
        root.className = "protyle-wysiwyg";
        const html = '<div data-type="NodeParagraph"><div contenteditable="true"><strong>English</strong></div></div>';
        root.innerHTML = mobile ? '<input value="English">' : html;
        container.append(root);
        document.body.append(container);
        const editable = () => root.querySelector(mobile ? "input" : "[contenteditable]");
        let enabled = true;
        let callbacks = 0;
        let overflow = false;
        // 标题片段的属性变更会刷新可编辑区域，并重新应用标题方向。
        const observer = new MutationObserver(() => {
            if (++callbacks > 20) {
                overflow = true;
                observer.disconnect();
                return;
            }
            setTitleAutoDirection(editable(), enabled);
        });
        observer.observe(root, {subtree: true, childList: true, characterData: true, attributes: true});
        const settle = async () => {
            await new Promise(resolve => setTimeout(resolve, 0));
            assert.equal(overflow, false, `${mobile ? "mobile" : "rich"} title direction must converge`);
            assert.ok(callbacks < 6, `${callbacks} title callbacks for one update`);
            callbacks = 0;
        };
        try {
            setAutoDirection(root, enabled);
            setTitleAutoDirection(editable(), enabled);
            await settle();
            assert.equal(editable().dir, "auto");
            setTitleAutoDirection(editable(), enabled);
            await settle();
            assert.equal(observer.takeRecords().length, 0);
            for (const text of ["שלום English", "English שלום"]) {
                if (mobile) {
                    editable().value = text;
                } else {
                    editable().firstElementChild.firstChild.data = text;
                }
                await settle();
                assert.equal(getComputedStyle(editable()).direction, text.startsWith("English") ? "ltr" : "rtl");
            }
            for (const direction of ["rtl", "ltr"]) {
                editable().dir = direction;
                await settle();
                setTitleAutoDirection(editable(), false);
                assert.equal(editable().dir, direction);
                assert.equal(getComputedStyle(editable()).direction, direction);
            }
            root.innerHTML = mobile ? '<input value="English">' : html;
            await settle();
            assert.equal(editable().dir, "auto");
            enabled = false;
            setAutoDirection(root, enabled);
            setTitleAutoDirection(editable(), enabled);
            await settle();
            assert.equal(editable().hasAttribute("dir"), false);
            enabled = true;
            setAutoDirection(root, enabled);
            setTitleAutoDirection(editable(), enabled);
            await settle();
            assert.equal(editable().dir, "auto");
        } finally {
            observer.disconnect();
            destroyAutoDirection(root);
            container.remove();
        }
    }
};

const runListCases = async () => {
    const assert = require("node:assert/strict");
    const settle = () => new Promise(resolve => setTimeout(resolve, 0));
    const {setAutoDirection, destroyAutoDirection, getAutoListDirection} = window.direction;
    const lute = window.Lute.New();
    lute.SetProtyleWYSIWYG(true);
    document.body.innerHTML = '<div class="protyle"><div class="protyle-wysiwyg"></div></div>';
    const container = document.querySelector(".protyle");
    const root = container.firstElementChild;
    const markdown = "- [ ] سلام task\n  - [ ] English child\n  - [ ] שלום child\n- [ ] English task\n\n" +
        "1. عنوان numbered\n2. English numbered\n\n- שלום bullet\n- English bullet\n";
    const original = lute.Md2BlockDOM(markdown);
    const expectedMarkdown = lute.BlockDOM2StdMd(original);
    const items = () => [...root.querySelectorAll('[data-type="NodeListItem"]')];
    const content = item => item.querySelector(':scope > [data-type="NodeParagraph"]');
    const editable = item => content(item).querySelector("[contenteditable]");
    const check = (item, direction) => {
        assert.equal(getComputedStyle(item).direction, direction, editable(item).textContent);
        const action = item.querySelector(":scope > .protyle-action");
        const itemRect = item.getBoundingClientRect();
        const actionRect = action.getBoundingClientRect();
        assert.ok(Math.abs(direction === "rtl" ? actionRect.right - itemRect.right :
            actionRect.left - itemRect.left) < 1, `marker ${direction}: ${editable(item).textContent}`);
        const style = getComputedStyle(content(item));
        assert.equal(style.marginLeft, direction === "rtl" ? "0px" : "34px");
        assert.equal(style.marginRight, direction === "rtl" ? "34px" : "0px");
        assert.equal(getAutoListDirection(action), direction);
    };
    for (const rtl of [false, true]) {
        container.classList.toggle("rtl", rtl);
        root.innerHTML = original;
        setAutoDirection(root, true);
        for (const [width, fontSize] of [[640, 16], [260, 28]]) {
            root.style.width = `${width}px`;
            root.style.fontSize = `${fontSize}px`;
            items().forEach((item, index) => check(item, ["rtl", "ltr", "rtl", "ltr", "rtl", "ltr", "rtl", "ltr"][index]));
        }
        assert.equal(lute.BlockDOM2StdMd(root.innerHTML), expectedMarkdown);
        assert.doesNotMatch(lute.SpinBlockDOM(root.innerHTML), /data-auto-(?:list-)?direction|dir="(?:auto|ltr|rtl)"/);

        const [parent, child, sibling] = items();
        editable(parent).firstChild.data = "English parent";
        await settle();
        check(parent, "ltr");
        check(child, "ltr");
        check(sibling, "rtl");
        editable(child).textContent = "123 😀 مرحبا";
        await settle();
        check(child, "rtl");
        check(parent, "ltr");
        editable(parent).textContent = "سلام parent";
        editable(child).textContent = "English child";
        await settle();
        const drag = window.listDrag.createListDragTarget();
        let rect = child.getBoundingClientRect();
        const childTarget = drag(child, {clientX: rect.left + 60, clientY: rect.bottom - 1});
        assert.equal(childTarget.isChild, true);
        childTarget.apply();
        assert.ok(parseFloat(child.style.getPropertyValue("--drag-guides")) > 0,
            "LTR child keeps its RTL parent's guide on the right");
        assert.equal(getComputedStyle(child, "::after").left, "34px");
        window.listDrag.cleanupDragIndicators(root);
        editable(child).firstChild.data = "שלום child";
        await settle();
        rect = child.getBoundingClientRect();
        const rtlChildTarget = drag(child, {clientX: rect.right - 60, clientY: rect.bottom - 1});
        assert.equal(rtlChildTarget.isChild, true);
        rtlChildTarget.apply();
        assert.equal(getComputedStyle(child, "::after").right, "34px");
        window.listDrag.cleanupDragIndicators(root);
        assert.equal(drag(child, {clientX: rect.right - 5, clientY: rect.bottom - 1}).isChild, false);

        parent.style.direction = "ltr";
        await settle();
        check(parent, "ltr");
        check(child, "ltr");
        sibling.style.direction = "rtl";
        await settle();
        check(sibling, "rtl");
        parent.style.direction = "";
        sibling.style.direction = "";
        await settle();
        check(parent, "rtl");
        const list = parent.parentElement;
        list.style.direction = "rtl";
        child.style.direction = "ltr";
        await settle();
        check(child, "ltr");
        check(items()[3], "rtl");
        list.style.direction = "";
        child.style.direction = "";
        content(parent).style.direction = "ltr";
        await settle();
        check(parent, "ltr");
        content(parent).style.direction = "";

        root.innerHTML = original;
        await settle();
        check(items()[0], "rtl");
        check(items()[1], "ltr");
        root.insertAdjacentHTML("beforeend", lute.Md2BlockDOM("- [ ] مرحبا new\n"));
        await settle();
        check(items().at(-1), "rtl");
        setAutoDirection(root, false);
        assert.equal(root.querySelector("[data-auto-direction]"), null);
        assert.equal(root.querySelector("[data-auto-list-direction]"), null);
        assert.equal(root.querySelector("[dir]"), null);
        const first = items()[0];
        const box = first.getBoundingClientRect();
        const marker = first.querySelector(".protyle-action").getBoundingClientRect();
        assert.ok(Math.abs(rtl ? marker.right - box.right : marker.left - box.left) < 1);
        first.style.direction = "rtl";
        await settle();
        const manualMarker = first.querySelector(".protyle-action").getBoundingClientRect();
        assert.ok(Math.abs(manualMarker.right - box.right) < 1);
        setAutoDirection(root, true);
        setAutoDirection(root, false);
        assert.equal(first.style.direction, "rtl");
    }
    destroyAutoDirection(root);
    container.classList.remove("rtl");
    for (const frontend of ["mobile", "browser-mobile", "desktop"]) {
        document.documentElement.dataset.frontend = frontend;
        const indent = frontend === "desktop" ? 34 : 16;
        for (const marker of ["-", "1.", "- [ ]"]) {
            root.innerHTML = lute.Md2BlockDOM(`${marker} Parent\n    ${marker} Child\n        ${marker} Grandchild\n`);
            const [parent, child, leaf] = items();
            assert.ok(leaf, marker);
            const left = el => el.getBoundingClientRect().left;
            assert.equal(left(child) - left(parent), indent);
            assert.equal(left(leaf) - left(child), indent);
            assert.equal(getComputedStyle(content(leaf)).marginLeft, "34px");
            const rect = leaf.getBoundingClientRect();
            const drag = window.listDrag.createListDragTarget();
            assert.equal(drag(leaf, {clientX: rect.left + 24, clientY: rect.bottom - 1}).isChild, false);
            const target = drag(leaf, {clientX: rect.left + 48, clientY: rect.bottom - 1});
            assert.ok(target.isChild);
            target.apply();
            assert.equal(getComputedStyle(leaf, "::after").left, indent + "px");
            assert.equal(parseFloat(leaf.style.getPropertyValue("--drag-guides")), -indent);
            window.listDrag.cleanupDragIndicators(root);
        }
        const cell = document.createElement("div");
        cell.className = "table__cell-rich";
        cell.innerHTML = root.innerHTML.replaceAll("data-node-id=", "data-table-cell-node=");
        container.appendChild(cell);
        assert.equal(getComputedStyle(cell.querySelector(".li > .list")).marginLeft, indent + "px");
        cell.remove();

        root.innerHTML = original;
        setAutoDirection(root, true);
        const nested = root.querySelector(".li > .list");
        assert.equal(getComputedStyle(nested).marginRight, indent + "px");
        assert.equal(getComputedStyle(nested).marginLeft, "0px");
        destroyAutoDirection(root);
    }
    delete document.documentElement.dataset.frontend;
    const preview = document.createElement("div");
    preview.className = "b3-typography";
    preview.innerHTML = "<ul><li><p>سلام</p><ul><li>English child</li></ul></li><li>English</li></ul>";
    document.body.append(preview);
    setAutoDirection(preview, true);
    const nativeItems = preview.querySelectorAll("li");
    assert.equal(getComputedStyle(nativeItems[0]).direction, "rtl");
    assert.equal(getComputedStyle(nativeItems[1]).direction, "ltr");
    assert.equal(getComputedStyle(nativeItems[2]).direction, "ltr");
    assert.equal(getComputedStyle(nativeItems[0]).marginLeft, "0px");
    assert.equal(getComputedStyle(nativeItems[2]).marginRight, "0px");
    document.documentElement.dataset.frontend = "mobile";
    assert.equal(getComputedStyle(nativeItems[1]).marginLeft, "16px");
    assert.equal(getComputedStyle(nativeItems[1].parentElement).paddingInlineStart, "0px");
    setAutoDirection(preview, false);
    assert.equal(getComputedStyle(nativeItems[1].parentElement).paddingInlineStart, "16px");
    delete document.documentElement.dataset.frontend;
    assert.equal(getComputedStyle(nativeItems[1].parentElement).paddingInlineStart,
        getComputedStyle(preview.firstElementChild).paddingInlineStart);
    setAutoDirection(preview, true);
    preview.innerHTML = "<ul><li>123<ul><li><p>שלום</p></li></ul></li><li><span>שלום</span></li></ul>";
    await settle();
    const fallbackItems = preview.querySelectorAll("li");
    assert.equal(fallbackItems[0].dir, "auto");
    assert.equal(fallbackItems[0].getAttribute("data-auto-list-direction"), "ltr");
    assert.equal(getComputedStyle(fallbackItems[1]).direction, "rtl");
    assert.equal(fallbackItems[2].dir, "auto");
    assert.equal(fallbackItems[2].getAttribute("data-auto-list-direction"), "rtl");
    preview.dir = "rtl";
    await settle();
    fallbackItems.forEach(item => assert.equal(getComputedStyle(item).direction, "rtl"));
    preview.removeAttribute("dir");
    await settle();
    assert.equal(fallbackItems[0].getAttribute("data-auto-list-direction"), "ltr");
    setAutoDirection(preview, false);
    assert.equal(preview.querySelector("[data-auto-direction]"), null);
    destroyAutoDirection(preview);
};

const runOrderedListCases = async () => {
    const assert = require("node:assert/strict");
    const {setAutoDirection, destroyAutoDirection} = window.direction;
    const lute = window.Lute.New();
    lute.SetProtyleWYSIWYG(true);
    document.body.innerHTML = '<div class="protyle"><div class="protyle-wysiwyg"></div></div>';
    const root = document.querySelector(".protyle-wysiwyg");
    root.style.cssText = "width: 360px; font: 36px Arial";
    const width = item => item.firstElementChild.getBoundingClientRect().width;
    const check = (item, rtl = false) => {
        const action = item.firstElementChild;
        const marker = action.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(action);
        const text = range.getBoundingClientRect();
        const content = action.nextElementSibling.getBoundingClientRect();
        assert.ok(text.left >= marker.left && text.right <= marker.right, action.textContent);
        assert.ok(rtl ? content.right <= marker.left : marker.right <= content.left);
        assert.ok(Math.abs(parseFloat(getComputedStyle(item, "::before")[rtl ? "right" : "left"]) - marker.width / 2) < 1);
    };
    const html = lute.Md2BlockDOM(Array.from({length: 200}, (_, i) => `${i + 1}. Item`).join("\n"));
    root.innerHTML = html;
    setAutoDirection(root, false);
    const items = root.querySelectorAll(".li");
    for (const item of [items[0], items[94], items[99], items[199]]) {
        item.style.contentVisibility = "auto";
        item.scrollIntoView();
        check(item);
        assert.equal(width(item), width(items[0]));
        item.style.removeProperty("content-visibility");
    }
    assert.doesNotMatch(lute.SpinBlockDOM(root.innerHTML), /data-ordered-list-digits/);
    root.innerHTML = lute.Md2BlockDOM("999. Parent\n     - Child\n1000. Last");
    await Promise.resolve();
    const [parent, child, last] = root.querySelectorAll(".li");
    check(last);
    const wide = width(parent);
    assert.equal(wide, width(last));
    assert.equal(width(child), 34);
    const rect = child.getBoundingClientRect();
    window.listDrag.createListDragTarget()(child, {clientX: rect.left, clientY: rect.bottom}).apply();
    assert.ok(Math.abs(parseFloat(child.style.getPropertyValue("--drag-guides")) + (wide + 34) / 2) < 1);
    window.listDrag.cleanupDragIndicators(root);
    last.remove();
    await Promise.resolve();
    assert.ok(width(parent) < wide);
    parent.setAttribute("data-marker", "123456789.");
    parent.firstElementChild.textContent = "123456789.";
    await Promise.resolve();
    root.parentElement.classList.add("rtl");
    check(parent, true);
    assert.ok(width(parent) > wide);
    const target = last.cloneNode(true);
    parent.after(target);
    await Promise.resolve();
    const box = target.getBoundingClientRect();
    const drag = window.listDrag.createListDragTarget();
    assert.equal(drag(target, {clientX: box.right - 50, clientY: box.bottom}).isChild, false);
    assert.equal(drag(target, {clientX: box.right - width(target) - 5, clientY: box.bottom}).isChild, true);
    destroyAutoDirection(root);
};

const runBatchedDirectionCases = async (kind, insert) => {
    const assert = require("node:assert/strict");
    const settle = () => new Promise(resolve => setTimeout(resolve, 0));
    const {setAutoDirection, destroyAutoDirection} = window.direction;
    document.body.innerHTML = '<div class="protyle"><div class="protyle-wysiwyg"></div></div>';
    const root = document.querySelector(".protyle-wysiwyg");
    const lute = window.Lute.New();
    lute.SetProtyleWYSIWYG(true);
    const list = kind === "list" || kind === "nested";
    const source = Array.from({length: 200}, (_, index) =>
        (kind === "nested" ? "  ".repeat(index % 4) : "") +
        (list ? "- " : "") + (index % 2 ? "English" : "שלום")).join(list ? "\n" : "\n\n");
    const html = lute.Md2BlockDOM(source);
    if (kind === "explicit") root.style.direction = "ltr";
    if (!insert) root.innerHTML = html;
    const originalGetComputedStyle = window.getComputedStyle;
    let ancestorReads = 0;
    window.getComputedStyle = (element, ...args) => {
        if (element === root) ancestorReads++;
        return originalGetComputedStyle.call(window, element, ...args);
    };
    try {
        setAutoDirection(root, true);
        if (insert) {
            const content = document.createElement("template");
            content.innerHTML = html;
            // 同一批中分别插入多个节点，覆盖彼此独立及重叠的观察范围。
            root.append(...content.content.childNodes);
        }
        await settle();
    } finally {
        window.getComputedStyle = originalGetComputedStyle;
    }
    assert.ok(ancestorReads <= 2, `${ancestorReads} repeated ancestor style reads`);
    const targets = Array.from(root.querySelectorAll(list ? '[data-type="NodeListItem"]' :
        '[data-type="NodeParagraph"] > div[contenteditable]:not(.protyle-attr)'));
    assert.equal(targets.length, 200);
    targets.forEach((element, index) => assert.equal(getComputedStyle(element).direction,
        kind === "explicit" || index % 2 ? "ltr" : "rtl"));
    if (kind === "explicit") root.style.direction = "";
    root.dir = "rtl";
    await settle();
    targets.forEach(element => assert.equal(getComputedStyle(element).direction, "rtl"));
    root.removeAttribute("dir");
    await settle();
    targets.forEach((element, index) => assert.equal(getComputedStyle(element).direction, index % 2 ? "ltr" : "rtl"));
    assert.equal(lute.BlockDOM2StdMd(root.innerHTML), lute.BlockDOM2StdMd(html));
    destroyAutoDirection(root);
};

const runManualDirectionCases = async (staticExport) => {
    const assert = require("node:assert/strict");
    const settle = () => new Promise(resolve => setTimeout(resolve, 0));
    const {setAutoDirection, destroyAutoDirection} = window.direction;
    const {renderBlockDirection} = window.blockDirection;
    const lute = window.Lute.New();
    lute.SetProtyleWYSIWYG(true);
    lute.SetKramdownIAL(true);
    const html = lute.Md2BlockDOM("- Parent\n  - Child\n- Sibling\n");
    const rtlClass = "protyle-block--rtl";
    for (const rich of [false, true]) {
        document.body.innerHTML = '<div class="protyle"><div></div></div>';
        const root = document.body.firstElementChild.firstElementChild;
        root.className = rich ? "table__cell-rich" : "protyle-wysiwyg";
        root.innerHTML = html;
        if (rich) {
            root.querySelectorAll("[data-node-id]").forEach(element => {
                element.removeAttribute("data-node-id");
                element.setAttribute("data-table-cell-node", "");
            });
        }
        let list = root.querySelector(".list");
        list.setAttribute("style", "direction: rtl; color: rgb(1, 2, 3)");
        const original = root.innerHTML;
        const markdown = lute.BlockDOM2Md(original);
        const check = (rtl) => {
            root.querySelectorAll(".li").forEach(item => {
                const content = item.querySelector(":scope > .p");
                const style = getComputedStyle(content);
                assert.equal(style.marginLeft, rtl ? "0px" : "34px");
                assert.equal(style.marginRight, rtl ? "34px" : "0px");
                const marker = item.querySelector(":scope > .protyle-action").getBoundingClientRect();
                const rect = item.getBoundingClientRect();
                assert.ok(Math.abs(rtl ? marker.right - rect.right : marker.left - rect.left) < 1);
            });
        };
        if (!staticExport) {
            setAutoDirection(root, false);
            assert.ok(list.classList.contains(rtlClass));
        }
        for (const [width, fontSize] of [[720, 16], [280, 32]]) {
            root.style.width = `${width}px`;
            root.style.fontSize = `${fontSize}px`;
            check(true);
        }
        assert.equal(list.getAttribute("style"), "direction: rtl; color: rgb(1, 2, 3)");
        assert.equal(lute.BlockDOM2Md(root.innerHTML), markdown);
        assert.doesNotMatch(lute.SpinBlockDOM(root.innerHTML), /protyle-block--rtl/);
        if (staticExport) {
            list.style.direction = "ltr";
            check(false);
            continue;
        }

        // 属性更新及删除不依赖自动方向开关，也不重写原始样式。
        list.style.direction = "ltr";
        await settle();
        check(false);
        assert.equal(list.classList.contains(rtlClass), false);
        list.setAttribute("style", "direction:rtl!important");
        await settle();
        check(true);
        assert.equal(list.getAttribute("style"), "direction:rtl!important");
        list.removeAttribute("style");
        await settle();
        check(false);

        // 菜单和快捷键共用的事务入口在调用返回前同步布局。
        if (!rich) {
            window.updateBatchTransaction([list], {}, element => { element.style.direction = "rtl"; });
            check(true);
            const transaction = window.directionTransactions.at(-1);
            assert.doesNotMatch(lute.SpinBlockDOM(transaction.operations[0].data), /protyle-block--rtl/);
            list.outerHTML = transaction.undoOperations[0].data;
            await settle();
            check(false);
            root.querySelector(".list").outerHTML = transaction.operations[0].data;
            await settle();
            check(true);
        }

        // 模拟重载、撤销重做和克隆粘贴；已有标记必须按恢复后的 style 重新推导。
        root.innerHTML = original;
        await settle();
        check(true);
        list = root.querySelector(".list");
        const clone = list.cloneNode(true);
        clone.style.direction = "ltr";
        list.replaceWith(clone);
        await settle();
        check(false);
        assert.equal(clone.classList.contains(rtlClass), false);
        clone.style.direction = "rtl";
        renderBlockDirection(clone);
        check(true);
        setAutoDirection(root, true);
        check(true);
        setAutoDirection(root, false);
        check(true);

        // 重复渲染及无关样式更新不能反复写入类名或造成观察器循环。
        let classChanges = 0;
        const observer = new MutationObserver(records => { classChanges += records.length; });
        observer.observe(root, {subtree: true, attributes: true, attributeFilter: ["class"]});
        renderBlockDirection(root);
        renderBlockDirection(root);
        root.style.outlineWidth = "1px";
        clone.style.color = "red";
        await settle();
        assert.equal(classChanges, 0);
        observer.disconnect();
        destroyAutoDirection(root);
        assert.equal(root.querySelector(`.${rtlClass}`), null);
        assert.equal(clone.style.direction, "rtl");
    }
};

const runElectron = async () => {
    const {app, BrowserWindow} = require("electron");
    app.setPath("userData", process.argv[2]);
    app.commandLine.appendSwitch("disable-gpu");
    await app.whenReady();
    const win = new BrowserWindow({show: false, webPreferences: {nodeIntegration: true, contextIsolation: false}});
    let exitCode = 0;
    try {
        const ts = require("../src/testSupport/typescript.mts");
        const source = readFileSync(path.join(__dirname, "../src/protyle/render/autoDirection.ts"), "utf8");
        const compiled = ts.transpileModule(source, {
            compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020},
        }).outputText;
        await win.loadURL("data:text/html,<html><body></body></html>");
        await win.webContents.insertCSS(require("sass").compile(
            path.join(__dirname, "../src/assets/scss/protyle/_content.scss")).css);
        await win.webContents.executeJavaScript(readFileSync(path.join(__dirname, "../stage/protyle/js/lute/lute.min.js"), "utf8"));
        await win.webContents.executeJavaScript(`(() => {
            const module = {exports: {}};
            new Function("exports", ${JSON.stringify(ts.transpileModule(
                readFileSync(path.join(__dirname, "../src/protyle/render/blockDirection.ts"), "utf8"), {
                    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020},
                }).outputText)})(module.exports);
            const markers = {};
            new Function("exports", ${JSON.stringify(ts.transpileModule(
                readFileSync(path.join(__dirname, "../src/protyle/render/orderedListMarker.ts"), "utf8"), {
                    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020},
                }).outputText)})(markers);
            const exports = {};
            new Function("exports", "require", ${JSON.stringify(compiled)})(exports, name => {
                if (name === "./blockDirection") return module.exports;
                if (name === "./orderedListMarker") return markers;
                throw new Error(name);
            });
            window.blockDirection = module.exports;
            window.direction = exports;
        })()`);
        await win.webContents.executeJavaScript(`(${runCases.toString()})()`);
        await win.webContents.executeJavaScript(`(${runTitleObserverCases.toString()})()`);
        for (const file of ["protyle/_wysiwyg.scss", "component/_typography.scss"]) {
            await win.webContents.insertCSS(require("sass").compile(path.join(__dirname, "../src/assets/scss", file)).css);
        }
        const dragSource = ts.transpileModule(readFileSync(path.join(__dirname, "../src/protyle/util/listDragTarget.ts"), "utf8"), {
            compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020},
        }).outputText;
        await win.webContents.executeJavaScript(`(() => {const exports = {}; ${dragSource}; window.listDrag = exports;})()`);
        await win.webContents.executeJavaScript(`(${runListCases.toString()})()`);
        await win.webContents.executeJavaScript(`(${runOrderedListCases.toString()})()`);
        win.webContents.debugger.attach("1.3");
        await win.webContents.debugger.sendCommand("Performance.enable");
        const styleCount = async () => (await win.webContents.debugger.sendCommand("Performance.getMetrics"))
            .metrics.find(metric => metric.name === "RecalcStyleCount").value;
        for (const kind of ["paragraph", "explicit", "list", "nested"]) {
            for (const insert of [false, true]) {
                const before = await styleCount();
                await win.webContents.executeJavaScript(`(${runBatchedDirectionCases.toString()})(${JSON.stringify(kind)}, ${insert})`);
                const count = await styleCount() - before;
                assert.ok(count < 20, `${kind}, insert=${insert}: ${count} style recalculations`);
                console.log(`Batched direction ${kind}, insert=${insert}: ${count} style recalculations`);
            }
        }
        win.webContents.debugger.detach();
        const transactionSource = ts.createSourceFile("transaction.ts", readFileSync(
            path.join(__dirname, "../src/protyle/wysiwyg/transaction.ts"), "utf8"));
        const batch = transactionSource.statements.find(statement => ts.isVariableStatement(statement) &&
            statement.declarationList.declarations.some(declaration => declaration.name.getText() === "updateBatchTransaction"));
        const batchJS = ts.transpileModule(batch.getText(), {
            compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020},
        }).outputText;
        await win.webContents.executeJavaScript(`(() => {
            window.directionTransactions = [];
            window.updateBatchTransaction = new Function("renderBlockDirection", "Constants", "cleanHeadingNumberHTML", "transaction",
                "const exports = {}; " + ${JSON.stringify(batchJS)} + "; return exports.updateBatchTransaction;")(
                window.blockDirection.renderBlockDirection, {ATTRIBUTE_EDITING: "data-editing"}, html => html,
                (protyle, operations, undoOperations) => window.directionTransactions.push({operations, undoOperations}));
        })()`);
        for (const entry of ["base", "mobile", "export"]) {
            const css = require("sass").compile(path.join(__dirname, "../src/assets/scss", `${entry}.scss`), {
                logger: require("sass").Logger.silent,
            }).css;
            const key = await win.webContents.insertCSS(css);
            for (const theme of ["daylight", "midnight"]) {
                const themeKey = await win.webContents.insertCSS(readFileSync(
                    path.join(__dirname, "../appearance/themes", theme, "theme.css"), "utf8"));
                await win.webContents.executeJavaScript(`(${runManualDirectionCases.toString()})(${entry === "export"})`);
                await win.webContents.removeInsertedCSS(themeKey);
            }
            await win.webContents.removeInsertedCSS(key);
        }
        console.log("Automatic direction cases passed");
    } catch (error) {
        console.error(error);
        exitCode = 1;
    } finally {
        win.destroy();
        app.exit(exitCode);
    }
};

if (process.versions.electron && process.type === "browser") {
    runElectron().catch(error => {
        console.error(error);
        require("electron").app.exit(1);
    });
} else {
    require("node:test").it("batches automatic direction updates and converges for observed titles while preserving content and layout", {
        skip: process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY,
        timeout: 45000,
    }, async () => {
        const env = {...process.env};
        delete env.ELECTRON_RUN_AS_NODE;
        const profile = mkdtempSync(path.join(os.tmpdir(), "siyuan-auto-direction-"));
        try {
            const {stdout} = await require("node:util").promisify(require("node:child_process").execFile)(
                require("electron"), [__filename, profile], {env, windowsHide: true, timeout: 40000});
            assert.match(stdout, /Automatic direction cases passed/);
        } finally {
            assert.equal(path.dirname(path.resolve(profile)), path.resolve(os.tmpdir()));
            assert.ok(path.basename(profile).startsWith("siyuan-auto-direction-"));
            rmSync(profile, {recursive: true, force: true, maxRetries: 5, retryDelay: 100});
        }
    });
}
