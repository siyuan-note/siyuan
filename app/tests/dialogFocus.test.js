const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const runCases = async (source) => {
    const assert = require("node:assert/strict");
    const tick = () => new Promise(resolve => setTimeout(resolve, 20));
    let id = 0;
    window.siyuan = {dialogs: [], zIndex: 1, menus: {menu: {element: document.createElement("div"), remove() {}}}};
    const modules = {
        "../util/genID": {genUUID: () => String(++id)},
        "../util/zIndex": {isAbove: () => false},
        "./moveResize": {moveResize() {}},
        "../util/functions": {isMobile: () => false},
        "../protyle/util/compatibility": {isNotCtrl: () => true},
        "../constants": {Constants: {TIMEOUT_OPENDIALOG: 0, TIMEOUT_DBLCLICK: 0}},
        "../block/panelOwnership": {getDialogBlockPanel() {}, destroyDialogBlockPanels() {}},
    };
    const exports = {};
    new Function("require", "exports", source)(name => {
        assert.ok(name in modules, name);
        return modules[name];
    }, exports);
    const {Dialog} = exports;
    const trigger = document.createElement("button");
    trigger.textContent = "Open";
    document.body.append(trigger);
    const open = (options = {}) => {
        const dialog = new Dialog({content: "<input>", ...options});
        dialog.element.querySelector("input").focus();
        return dialog;
    };
    trigger.focus();
    let dialog = open();
    dialog.destroy();
    await tick();
    assert.equal(document.activeElement, trigger);

    const parent = open();
    const parentInput = document.activeElement;
    const child = open();
    child.destroy();
    await tick();
    assert.equal(document.activeElement, parentInput);

    const menu = window.siyuan.menus.menu;
    const anchor = document.createElement("button");
    anchor.dataset.menu = "true";
    parentInput.after(anchor);
    const item = document.createElement("button");
    menu.data = anchor;
    menu.element.append(item);
    document.body.append(menu.element);
    item.focus();
    const fromMenu = open();
    menu.element.replaceChildren();
    menu.data = undefined;
    fromMenu.destroy();
    await tick();
    assert.equal(document.activeElement, anchor, "a removed menu item returns focus to its trigger in the parent dialog");
    parent.destroy();
    await tick();
    assert.equal(document.activeElement, trigger);

    menu.data = trigger;
    menu.element.append(item);
    item.focus();
    dialog = open();
    dialog.destroy();
    await tick();
    assert.equal(document.activeElement, item, "a menu that stays open keeps its own focus");
    menu.element.remove();
    menu.data = undefined;

    const other = document.createElement("button");
    document.body.append(other);
    dialog = open({destroyCallback: () => other.focus()});
    dialog.destroy();
    await tick();
    assert.equal(document.activeElement, other);

    trigger.focus();
    dialog = open();
    dialog.destroy();
    other.focus();
    await tick();
    assert.equal(document.activeElement, other);

    trigger.focus();
    const lower = open();
    const upper = open();
    const upperInput = document.activeElement;
    lower.destroy();
    await tick();
    assert.equal(document.activeElement, upperInput);
    upper.destroy();
    await tick();
    assert.equal(document.activeElement, document.body);

    for (const unavailable of ["hidden", "disabled", "removed"]) {
        trigger.hidden = false;
        trigger.disabled = false;
        document.body.append(trigger);
        trigger.focus();
        dialog = open();
        if (unavailable === "removed") {
            trigger.remove();
        } else {
            trigger[unavailable] = true;
        }
        dialog.destroy();
        await tick();
        assert.equal(document.activeElement, document.body);
    }

    const editor = document.createElement("div");
    editor.contentEditable = "true";
    editor.textContent = "Editor content";
    document.body.append(editor);
    editor.focus();
    const range = document.createRange();
    range.setStart(editor.firstChild, 3);
    range.collapse(true);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
    let callbacks = 0;
    dialog = open({destroyCallback: () => callbacks++});
    dialog.destroy();
    dialog.destroy();
    await tick();
    assert.equal(callbacks, 1);
    assert.equal(document.activeElement, editor);
    assert.equal(window.getSelection().anchorOffset, 3);
    assert.equal(window.siyuan.dialogs.length, 0);

    const errors = [];
    document.body.append(trigger);
    const onError = event => {
        errors.push(event.error);
        event.preventDefault();
    };
    window.addEventListener("error", onError);
    const drag = document.createElement("div");
    drag.id = "drag";
    document.body.append(drag);
    try {
        for (const replacement of [false, true]) {
            trigger.focus();
            drag.classList.add("fn__hidden");
            const error = new Error("Dialog cleanup failed");
            let next;
            let calls = 0;
            dialog = open({destroyCallback: () => {
                calls++;
                if (replacement) {
                    next = open();
                }
                throw error;
            }});
            dialog.destroy();
            dialog.destroy();
            await tick();
            assert.equal(errors.pop(), error);
            assert.equal(calls, 1);
            assert.equal(dialog.element.isConnected, false);
            assert.equal(window.siyuan.dialogs.includes(dialog), false);
            assert.equal(drag.classList.contains("fn__hidden"), false);
            assert.equal(document.activeElement, replacement ? next.element.querySelector("input") : trigger);
            assert.equal(window.siyuan.dialogs.length, replacement ? 1 : 0);
            next?.destroy();
            await tick();
        }
    } finally {
        window.removeEventListener("error", onError);
        drag.remove();
    }

    dialog = new Dialog({content: '<button id="first">First</button><input disabled><button hidden>Hidden</button><button id="last">Last</button>'});
    const container = dialog.element.querySelector(".b3-dialog__container");
    assert.equal(document.activeElement, container);
    const tab = (shiftKey = false) => document.activeElement.dispatchEvent(new KeyboardEvent("keydown", {
        key: "Tab", shiftKey, bubbles: true, cancelable: true,
    }));
    tab();
    assert.equal(document.activeElement.id, "first");
    tab(true);
    assert.equal(document.activeElement.id, "last");
    tab();
    assert.equal(document.activeElement.id, "first");
    editor.focus();
    tab();
    assert.equal(document.activeElement.id, "first");
    for (const shift of [false, true]) {
        for (let i = 0; i < 6; i++) {
            await require("electron").ipcRenderer.invoke("dialog-test-tab", shift);
            assert.ok(container.contains(document.activeElement));
        }
    }
    assert.equal(editor.textContent, "Editor content");
    const empty = new Dialog({content: "No controls"});
    tab(true);
    assert.equal(document.activeElement, empty.element.querySelector(".b3-dialog__container"));
    empty.destroy();
    await tick();
    assert.equal(document.activeElement.id, "first");
    dialog.destroy();
    await tick();
};

const runPositionCases = async (dialogSource, positionSource, dialogCSS) => {
    const assert = require("node:assert/strict");
    const style = document.createElement("style");
    style.textContent = dialogCSS;
    document.head.append(style);
    window.siyuan = {dialogs: [], zIndex: 1, menus: {menu: {element: document.createElement("div"), remove() {}}}};
    const modules = {
        "../util/genID": {genUUID: () => "position"},
        "../util/zIndex": {isAbove: () => false},
        "./moveResize": {moveResize() {}},
        "../util/functions": {isMobile: () => false},
        "../constants": {Constants: {TIMEOUT_OPENDIALOG: 0, TIMEOUT_DBLCLICK: 0}},
        "../block/panelOwnership": {getDialogBlockPanel() {}, destroyDialogBlockPanels() {}},
        "../layout/getTopBarHeight": {getTopBarHeight: () => 0},
        "../protyle/util/compatibility": {isNotCtrl: () => true},
    };
    const load = source => {
        const exports = {};
        new Function("require", "exports", source)(name => {
            assert.ok(Object.hasOwn(modules, name), `Unexpected fixture module: ${name}`);
            return modules[name];
        }, exports);
        return exports;
    };
    const {Dialog} = load(dialogSource);
    const {setPosition} = load(positionSource);
    try {
        for (const position of [
            {x: 80, y: 100},
            {x: window.innerWidth - 180, y: 100},
            {x: window.innerWidth - 180, y: window.innerHeight - 10},
        ]) {
            const dialog = new Dialog({content: "<input>", width: "368px", height: "50vh", disableAnimation: true});
            const container = dialog.element.querySelector(".b3-dialog__container");
            const panel = dialog.element.querySelector(".b3-dialog");
            panel.style.justifyContent = "inherit";
            panel.style.alignItems = "inherit";
            assert.equal(document.activeElement, container);
            assert.equal(container.getBoundingClientRect().width, container.offsetWidth);
            assert.equal(getComputedStyle(container).transform, "none");
            setPosition(container, position.x, position.y, 24, 24);
            await new Promise(resolve => setTimeout(resolve, 200));
            const rect = container.getBoundingClientRect();
            assert.equal(rect.width, container.offsetWidth);
            assert.ok(rect.left >= 0 && rect.right <= window.innerWidth, JSON.stringify(rect));
            assert.ok(rect.top >= 0 && rect.bottom <= window.innerHeight, JSON.stringify(rect));
            dialog.destroy();
            await new Promise(resolve => setTimeout(resolve, 20));
        }
        const animated = new Dialog({content: "<input>", width: "368px"});
        const container = animated.element.querySelector(".b3-dialog__container");
        assert.ok(container.getBoundingClientRect().width < container.offsetWidth);
        assert.notEqual(getComputedStyle(container).transitionDuration, "0s");
        animated.destroy();
        await new Promise(resolve => setTimeout(resolve, 20));
        assert.equal(window.siyuan.dialogs.length, 0);
    } finally {
        style.remove();
    }
};

const runFlashcardReviewHeaderCases = async (sources, mobile, mobileRuntimeSource) => {
    const assert = require("node:assert/strict");
    let id = 0;
    const Constants = {TIMEOUT_OPENDIALOG: 0, TIMEOUT_DBLCLICK: 0, DIALOG_OPENCARD: "card", LOCAL_DIALOGPOSITION: "positions"};
    window.siyuan = {dialogs: [], zIndex: 1, storage: {positions: {}}, config: {},
        menus: {menu: {element: document.createElement("div"), remove() {}}},
        languages: {flashcardNewCard: "New cards", flashcardReviewCard: "Review cards", flashcardSessionProgress: "Progress",
            flashcardHideSessionCount: "Hide count", flashcardShowSessionCount: "Show count", breadcrumb: "Breadcrumb",
            cardShowAnswer: "Show answer", flashcardStudyLater: "Study later", cardRatingAgain: "Again",
            cardRatingHard: "Hard to remember", cardRatingGood: "Good", cardRatingEasy: "Easy", ...sources.completionLanguages}};
    const load = (source, modules) => {
        const exports = {};
        new Function("require", "exports", source)(name => modules[name], exports);
        return exports;
    };
    const move = load(sources.move, {
        "../constants": {Constants}, "../protyle/ui/hideElements": {hideAllElements() {}},
        "../protyle/util/compatibility": {setStorageVal() {}}, "../layout/getTopBarHeight": {getTopBarHeight: () => 0},
        "../protyle/util/hasClosest": {hasClosestByClassName: (node, name) => node.closest("." + name)},
    });
    const {Dialog} = load(sources.dialog, {
        "../constants": {Constants}, "../util/functions": {isMobile: () => mobile}, "../util/genID": {genUUID: () => `review-${++id}`},
        "./moveResize": move, "../util/zIndex": {isAbove: () => false}, "../protyle/util/compatibility": {isNotCtrl: () => true},
        "../block/panelOwnership": {getDialogBlockPanel() {}, destroyDialogBlockPanels() {}},
    });
    const {AdaptiveDialog} = new Function("Dialog", "mobile", "return " + mobileRuntimeSource)(Dialog, mobile);
    const escape = load(sources.escape, {});
    const counter = load(sources.counter, {"../dialog/message": {showMessage() {}}, "../dialog/adaptiveDialog": {AdaptiveDialog},
        "../dialog/tooltip": {showTooltip() {}, hideTooltip() {}, isTooltipOpenFor: () => false}, "../util/escape": escape,
        "../util/fetch": {}, "./flashcardV2Study": {reviewStateLabel: state => state}});
    const form = load(sources.form, {"../protyle/util/compatibility": {updateHotkeyTip: () => "Ctrl+Enter"}, "../util/escape": escape});
    const render = new Function("Dialog", "AdaptiveDialog", "Constants", "escapeHtml", "escapeAriaLabel", "flashcardV2ReviewCounterHTML",
        "flashcardV2DisclosureIcon", "flashcardV2SaveShortcut",
        sources.session + "\nreturn {sessionContent, sessionCompletionContent, createSessionSurface, createMovableSessionSurface};")(
        Dialog, AdaptiveDialog, Constants, escape.escapeHtml, escape.escapeAriaLabel, counter.flashcardV2ReviewCounterHTML,
        form.flashcardV2DisclosureIcon, form.flashcardV2SaveShortcut);
    const layoutCSS = mobile ? sources.mobileCSS : sources.css;
    const style = document.createElement("style");
    style.textContent = sources.themes[0][1] + "\n" + layoutCSS;
    document.head.append(style);
    const tick = () => new Promise(resolve => setTimeout(resolve, 40));
    const open = mobile ? render.createSessionSurface : render.createMovableSessionSurface;
    const surface = open({title: mobile ? undefined : "Review", mobileSheet: mobile ? {initiallyExpanded: true} : undefined,
        ...sources.bounds, content: render.sessionContent(mobile, "Review", false), disableAnimation: true});
    const progress = counter.bindFlashcardV2ReviewCounter(surface.element, mobile, () => undefined);
    try {
        const modal = document.querySelector(".b3-dialog__container");
        const visibleTitle = modal.querySelector("[data-flashcard-title]");
        const toolbar = modal.querySelector("[data-flashcard-toolbar]");
        const path = modal.querySelector("[data-flashcard-path]");
        const breadcrumb = path.parentElement;
        const card = modal.querySelector(".card__v2-session-content");
        const header = modal.querySelector(".card__v2-session-header");
        const meta = modal.querySelector(".card__v2-session-meta");
        const infoToggle = meta?.querySelector('[data-type="review-info"]');
        const info = modal.querySelector("[data-flashcard-info]");
        const button = modal.querySelector("[data-flashcard-counter]");
        const count = button.querySelector("[data-flashcard-count]");
        const marks = header.querySelector("[data-flashcard-marks]");
        const footer = modal.querySelector(".card__v2-session-footer");
        const flag = marks.querySelector('[data-type="flag"]');
        progress.update({total: 8, remaining: 6, completed: 2, new: 4, learning: 0, review: 2, relearning: 0,
            newCards: {position: 2, total: 5}, oldCards: {position: 1, total: 3}});
        assert.equal(count.textContent, "2 / 5 + 1 / 3");
        assert.equal(count.nextElementSibling.querySelector("use").getAttribute("xlink:href"), "#iconInfo");
        assert.equal(button.getAttribute("aria-description"), "New cards 2 / 5, Review cards 1 / 3");
        assert.equal(getComputedStyle(modal.querySelector(".b3-dialog__header")).display, "none");
        await tick();
        if (mobile) {
            const deadline = performance.now() + 2000;
            // 抽屉滑入的最后一帧仍可能有小数位移，等过渡结束后再测量 44px 触控区。
            const settled = () => modal.getBoundingClientRect().bottom <= innerHeight + 1 &&
                !modal.getAnimations().some(animation => animation.transitionProperty === "transform");
            while (!settled() && performance.now() < deadline) {
                await tick();
            }
            assert.ok(settled(),
                JSON.stringify({rect: modal.getBoundingClientRect(), viewport: innerHeight,
                    transform: getComputedStyle(modal).transform, parent: modal.parentElement.getBoundingClientRect()}));
        }
        const center = node => node.getBoundingClientRect().top + node.getBoundingClientRect().height / 2;
        modal.style.width = mobile ? "360px" : "min(800px, 96vw)";
        for (const [theme, css] of sources.themes) {
            style.textContent = css + "\n" + layoutCSS;
            const title = mobile ? header.querySelector(".toolbar__title") : visibleTitle;
            assert.ok(title && flag, "the title and flag are in the review header");
            assert.ok(Math.abs(center(title) - center(flag)) <= 2,
                JSON.stringify({mobile, theme, title: center(title), flag: center(flag)}));
            const contentTop = card.getBoundingClientRect().top;
            path.innerHTML = '<button class="protyle-breadcrumb__item"><span class="protyle-breadcrumb__text">Topic</span></button>'.repeat(30);
            if (mobile) {
                assert.ok(infoToggle && meta.contains(button), "the disclosure and progress are in the metadata row");
                assert.ok(meta.getBoundingClientRect().top >= header.getBoundingClientRect().bottom - 1);
                assert.ok(Math.abs(center(infoToggle) - center(button)) <= 2);
                assert.ok(!toolbar.contains(flag));
                assert.equal(getComputedStyle(flag.querySelector("svg")).width, "20px");
                assert.ok(flag.getBoundingClientRect().bottom <= contentTop + 1);
                assert.ok(header.scrollWidth <= header.clientWidth + 1);
                assert.equal(info.hidden, true);
                assert.equal(infoToggle.getAttribute("aria-expanded"), "false");
                infoToggle.click();
                assert.equal(info.hidden, false);
                assert.equal(infoToggle.getAttribute("aria-expanded"), "true");
                assert.equal(path.checkVisibility(), true);
                assert.ok(info.getBoundingClientRect().top >= meta.getBoundingClientRect().bottom - 1);
                assert.ok(card.getBoundingClientRect().top > contentTop);
                infoToggle.click();
                assert.equal(path.checkVisibility(), false);
                assert.equal(card.getBoundingClientRect().top, contentTop);
            } else {
                assert.ok(Math.abs(center(button) - center(flag)) <= 2);
                const titleText = visibleTitle.querySelector(".fn__ellipsis");
                const original = titleText.textContent;
                for (const width of ["600px", "340px"]) {
                    const beforeWidth = modal.style.width;
                    modal.style.width = width;
                    const before = flag.getBoundingClientRect();
                    const beforeCount = button.getBoundingClientRect();
                    titleText.textContent = "Long flashcard deck title ".repeat(12);
                    const after = flag.getBoundingClientRect();
                    const afterCount = button.getBoundingClientRect();
                    assert.ok(Math.abs(before.left - after.left) <= 1 && Math.abs(before.top - after.top) <= 1,
                        JSON.stringify({width, theme, before, after}));
                    assert.ok(Math.abs(beforeCount.left - afterCount.left) <= 1, "The counter stays in its slot");
                    assert.ok(titleText.scrollWidth > titleText.clientWidth, "Long titles are truncated");
                    titleText.textContent = original;
                    modal.style.width = beforeWidth;
                }
                assert.ok(breadcrumb.getBoundingClientRect().top >= toolbar.getBoundingClientRect().bottom - 1);
                assert.ok(breadcrumb.getBoundingClientRect().width > toolbar.getBoundingClientRect().width);
                assert.ok(path.scrollWidth > path.clientWidth);
                const withPathTop = card.getBoundingClientRect().top;
                assert.ok(Math.abs(withPathTop - contentTop) <= breadcrumb.getBoundingClientRect().height + 1);
            }
            path.replaceChildren();
        }
        const undo = modal.querySelector("[data-flashcard-undo]");
        const reveal = modal.querySelector('[data-flashcard-action="reveal"]');
        const ratings = modal.querySelector('[data-flashcard-action="ratings"]');
        const later = footer.querySelector('[data-type="study-later"]');
        const checkUndoArea = (actions, stacked = mobile) => {
            const row = actions.getBoundingClientRect();
            const rect = undo.getBoundingClientRect();
            const laterRect = later.getBoundingClientRect();
            assert.ok(rect.width >= 44);
            assert.ok(rect.right <= laterRect.left);
            assert.ok(Math.abs(rect.top - laterRect.top) <= 1);
            if (stacked) {
                assert.ok(rect.top >= row.bottom - 1);
                assert.ok(rect.height >= 44);
            } else {
                assert.ok(rect.right <= row.left);
                assert.ok(Math.abs(rect.top - row.top) <= 1);
                assert.ok(Math.abs(rect.bottom - row.bottom) <= 1);
            }
            for (const y of [rect.top + 1, Math.min(innerHeight - 2, rect.bottom - (stacked ? 1 : 8))]) {
                const hit = document.elementFromPoint(rect.left + rect.width / 2, y);
                assert.ok(undo.contains(hit), JSON.stringify({mobile, y, rect, viewport: [innerWidth, innerHeight],
                    hit: hit?.className}));
            }
        };
        undo.classList.remove("fn__none");
        checkUndoArea(reveal);
        assert.ok(reveal.querySelector('[data-type="show"]').offsetWidth >
            footer.querySelector('[data-type="study-later"]').offsetWidth);
        reveal.classList.add("fn__none");
        ratings.classList.remove("fn__none");
        checkUndoArea(ratings);
        modal.style.width = "300px";
        modal.style.fontSize = "24px";
        assert.ok(toolbar.scrollWidth <= toolbar.clientWidth + 1);
        checkUndoArea(ratings, true);
        assert.equal(getComputedStyle(footer).paddingBlockEnd, mobile ? "0px" : "8px");
        for (const action of [later, footer.querySelector('[data-type="schedule"]')]) {
            const rect = action.getBoundingClientRect();
            assert.ok(rect.width >= 44 && rect.height >= 44);
            assert.ok(action.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.bottom - 1)));
        }
        assert.ok(undo.getBoundingClientRect().bottom <= modal.getBoundingClientRect().bottom + 1);
        if (mobile) {
            infoToggle.click();
            assert.equal(button.getAttribute("aria-haspopup"), "dialog");
            button.click();
            assert.equal(window.siyuan.dialogs.length, 2);
            assert.ok(document.querySelector("[data-flashcard-queue-details]"));
            window.siyuan.dialogs.at(-1).destroy();
            infoToggle.click();
        } else {
            assert.equal(modal.getAttribute("aria-label"), "Review");
            assert.equal(modal.style.height, "70vh");
            assert.equal(sources.bounds.width, "min(80vw, 1024px)");
            button.click();
            assert.equal(getComputedStyle(count).display, "none");
            button.click();
            assert.notEqual(getComputedStyle(count).display, "none");
            const {left, top} = visibleTitle.getBoundingClientRect();
            visibleTitle.dispatchEvent(new MouseEvent("mousedown", {bubbles: true, clientX: left + 3, clientY: top + 3}));
            document.dispatchEvent(new MouseEvent("mousemove", {bubbles: true, clientX: left + 35, clientY: top + 14}));
            document.dispatchEvent(new MouseEvent("mouseup", {bubbles: true}));
            assert.ok(window.siyuan.storage.positions.card);
        }
        toolbar.classList.add("fn__none");
        marks.classList.add("fn__none");
        header.parentElement.classList.add("card__v2-session--complete");
        if (mobile) {
            assert.equal(meta.checkVisibility(), false);
            assert.equal(infoToggle.checkVisibility(), false);
        } else {
            assert.notEqual(getComputedStyle(visibleTitle).display, "none");
        }
        breadcrumb.classList.add("fn__none");
        ratings.classList.add("fn__none");
        card.classList.add("card__v2-session-content--complete");
        const front = card.querySelector("[data-flashcard-front]");
        front.className = "card__empty card__empty--space card__v2-completion";
        front.innerHTML = render.sessionCompletionContent("normal");
        const tip = front.querySelector(".card__v2-completion-tip");
        assert.equal(getComputedStyle(tip).whiteSpace, "pre-line");
        const lines = [tip.previousElementSibling.textContent, ...tip.textContent.split("\n")];
        assert.equal(lines.length, 3);
        assert.ok(lines.every(line => line && !/\p{P}$/u.test(line)));
        for (const width of [mobile ? "360px" : "min(800px, 96vw)", "300px"]) {
            modal.style.width = width;
            for (const canUndo of [false, true]) {
                undo.classList.toggle("fn__none", !canUndo);
                card.scrollTop = 0;
                const groupCenter = (front.firstElementChild.getBoundingClientRect().top +
                    front.lastElementChild.getBoundingClientRect().bottom) / 2;
                const cardStyle = getComputedStyle(card);
                const availableHeight = card.clientHeight - parseFloat(cardStyle.paddingTop) - parseFloat(cardStyle.paddingBottom);
                const fits = front.getBoundingClientRect().height <= availableHeight + 1;
                if (width !== "300px") {
                    assert.ok(fits, "the completion message fits at the usual review width");
                }
                const expected = fits ? center(card) + (parseFloat(cardStyle.paddingTop) - parseFloat(cardStyle.paddingBottom)) / 2 : center(front);
                assert.ok(Math.abs(groupCenter - expected) <= 1, JSON.stringify({mobile, width, canUndo, groupCenter, expected}));
                if (!fits) {
                    assert.ok(card.scrollHeight > card.clientHeight);
                    card.scrollTop = card.scrollHeight;
                    assert.ok(front.lastElementChild.getBoundingClientRect().bottom <= card.getBoundingClientRect().bottom + 1);
                }
            }
        }
    } finally {
        progress.destroy();
        surface.destroy();
        await tick();
        style.remove();
    }
};

const runFlashcardCases = async (dialogSource, cardSource, mobile, mobileRuntimeSource) => {
    const assert = require("node:assert/strict");
    const tick = () => new Promise(resolve => setTimeout(resolve, 20));
    let id = 0;
    const constants = {TIMEOUT_OPENDIALOG: 0, TIMEOUT_DBLCLICK: 0, DIALOG_OPENCARD: "card", LOCAL_DIALOGPOSITION: "positions"};
    window.siyuan = {
        dialogs: [], zIndex: 1, config: {}, storage: {positions: {}},
        mobile: mobile ? {popEditor: null} : undefined,
        menus: {menu: {element: document.createElement("div"), remove() {}}},
    };
    const modules = {
        "../util/genID": {genUUID: () => String(++id)},
        "../util/zIndex": {isAbove: () => false},
        "./moveResize": {moveResize() {}},
        "../util/functions": {isMobile: () => mobile},
        "../protyle/util/compatibility": {isNotCtrl: () => true},
        // 复习正文由 bindCardEvent 夹具隔离，意外访问这些依赖时立即失败。
        ...Object.fromEntries([
            "../menus/menuToggle", "../dialog/inputDialog", "../util/fetch", "./fetchDueCards", "../protyle",
            "../protyle/util/onGet", "../protyle/util/hasClosest", "../protyle/ui/hideElements",
            "../protyle/breadcrumb/action", "../menus/Menu", "../util/escape", "../editor/util", "dayjs",
            "../util/pathName", "../protyle/util/resize", "../dialog/message", "../plugin/Menu",
            "../protyle/wysiwyg/transaction", "./flashcardMode", "../protyle/util/blockFold", "../plugin/EventBusCore",
            "./flashcardV2Session", "./flashcardV2", "./flashcardV2Query", "./flashcardLocate", "../util/hostCapabilities",
            "./flashcardDeckName", "./flashcardV2Resume", "./flashcardV2Contract", "./flashcardLoading",
        ].map(name => [name, new Proxy({}, {get: (_target, key) => {
            if (key === "__esModule") return false;
            throw new Error(`Unexpected flashcard fixture dependency: ${name}.${String(key)}`);
        }})])),
        "../constants": {Constants: constants},
        "../block/panelOwnership": {getDialogBlockPanel() {}, destroyDialogBlockPanels() {}},
        "../protyle/util/selectionOffsets": {focusByRange: range => {
            window.getSelection().removeAllRanges();
            window.getSelection().addRange(range);
        }},
        "./util": {updateCardHV() {}},
    };
    const load = source => {
        const exports = {};
        new Function("require", "exports", source)(name => {
            assert.ok(Object.hasOwn(modules, name), `Unexpected fixture module: ${name}`);
            return modules[name];
        }, exports);
        return exports;
    };
    modules["../dialog"] = load(dialogSource);
    const runtime = new Function("Dialog", "mobile", "return " + mobileRuntimeSource)(modules["../dialog"].Dialog, mobile);
    modules["../dialog/adaptiveDialog"] = runtime;
    modules["../dialog/inputDialog"] = runtime;
    modules["../mobile/util/secondaryEditors"] = runtime.secondaryEditors;
    modules["./pendingAction"] = runtime.pendingCardAction;
    const cards = load(cardSource);
    const app = {plugins: []};
    const data = {cards: []};
    const errors = [];
    const error = new Error("Flashcard editor cleanup failed");
    let destroyError = error;
    let destroyCount = 0;
    let replacement;
    cards.genCardHTML = () => '<div class="block__icons"><button class="block__icon">Review</button></div>';
    cards.bindCardEvent = async ({element}) => {
        element.setAttribute("data-key", constants.DIALOG_OPENCARD);
        const editor = {protyle: {element: document.createElement("div")}, resize() {}, isUploading: () => false,
            async flushPendingTransactions() {}, destroy() {
            runtime.secondaryEditors.unregisterMobileSecondaryEditor(this);
            destroyCount++;
            if (replacement) {
                window.siyuan.mobile.popEditor = replacement;
            }
            if (destroyError) {
                throw destroyError;
            }
        }};
        if (mobile) {
            window.siyuan.mobile.popEditor = editor;
        }
        return editor;
    };
    const onError = event => {
        errors.push(event.error);
        event.preventDefault();
    };
    window.addEventListener("error", onError);
    try {
        await cards.openCardByData(app, data, "all");
        const first = window.siyuan.dialogs[0];
        first.destroy();
        first.destroy();
        await tick();
        assert.equal(errors.pop(), error);
        assert.equal(destroyCount, 1);
        assert.equal(first.element.isConnected, false);
        assert.equal(window.siyuan.dialogs.length, 0);
        if (mobile) {
            assert.equal(window.siyuan.mobile.popEditor, null);
        }

        destroyError = undefined;
        await cards.openCardByData(app, data, "all");
        const second = window.siyuan.dialogs[0];
        assert.notEqual(second, first);
        assert.equal(second.element.isConnected, true);
        await cards.openCardByData(app, data, "all", undefined, undefined, true);
        assert.equal(window.siyuan.dialogs[0], second);
        assert.equal(destroyCount, 1);
        if (mobile) {
            replacement = {};
        }
        await cards.openCardByData(app, data, "all");
        await tick();
        assert.equal(destroyCount, 2);
        assert.equal(window.siyuan.dialogs.length, 0);
        if (mobile) {
            assert.equal(window.siyuan.mobile.popEditor, replacement);
        }
        assert.equal(errors.length, 0);
    } finally {
        window.removeEventListener("error", onError);
    }
};

const runSearchCases = async (dialogSource, focusSource, searchSource, mobileSource, openOptionsSource, navigationSource, mobileRuntimeSource) => {
    const assert = require("node:assert/strict");
    const tick = () => new Promise(resolve => setTimeout(resolve, 20));
    const constants = {TIMEOUT_OPENDIALOG: 0, TIMEOUT_DBLCLICK: 0, DIALOG_SEARCH: "search",
        LOCAL_SEARCHDATA: "search", LOCAL_DIALOGPOSITION: "positions"};
    window.siyuan = {dialogs: [], zIndex: 1, config: {}, storage: {search: {}, positions: {}},
        menus: {menu: {element: document.createElement("div"), remove() {}}}};
    const editor = document.createElement("div");
    editor.className = "protyle-wysiwyg";
    editor.contentEditable = "true";
    editor.textContent = "before after";
    const other = document.createElement("input");
    document.body.append(editor, other);
    const placeCaret = () => {
        editor.focus();
        getSelection().setBaseAndExtent(editor.firstChild, 7, editor.firstChild, 7);
    };
    let resolvePath;
    let rejectPath;
    let ios = true;
    let mobileOpened = false;
    window.webkit = {messageHandlers: {finishKeyboardComposition: {postMessage: async () => true}}};
    const modules = {
        "../util/genID": {genUUID: () => String(Math.random())},
        "../util/zIndex": {isAbove: () => false},
        "./moveResize": {moveResize() {}},
        "../util/functions": {isMobile: () => false},
        "../constants": {Constants: constants},
        "../block/panelOwnership": {getDialogBlockPanel() {}, destroyDialogBlockPanels() {}},
        "../protyle/util/compatibility": {isInIOS: () => ios, isDisabledFeature: () => false},
        "../protyle/util/selectionOffsets": {focusByRange: range => {
            getSelection().removeAllRanges();
            getSelection().addRange(range);
        }},
        "../util/fetch": {fetchSyncPost: () => new Promise((resolve, reject) => {
            resolvePath = resolve;
            rejectPath = reject;
        })},
        "../util/pathName": {getNotebookName: () => "Notebook", pathPosix: () => ({join: (...parts) => parts.join("/")})},
        "./config": {hasExplicitSearchScope: () => true, setSearchConfigTemporaryPath() {}},
        "./request": {cancelSearchRequest() {}},
        // 当前用例只覆盖搜索入口，不应访问其他命令或复用窗口的路径更新。
        ...Object.fromEntries(["./path", "../protyle/render/av/addToDatabase", "../protyle/util/hasClosest",
            "../protyle/hint/extend", "./contextTargets", "../menus/navigationSelection"].map(name => [name, new Proxy({}, {get: (_target, key) => {
            throw new Error(`Unexpected search fixture dependency: ${name}.${String(key)}`);
        }})])),
        "./util": {genSearch: (_app, _config, element) => {
            element.innerHTML = '<input id="searchInput" value="previous query"><div id="searchList"></div>';
            return {edit: {destroy() {}}, unRefEdit: {destroy() {}}};
        }},
        "../boot/globalEvent/command/global": {globalCommand: () => false},
        "../boot/globalEvent/command/protyle": {onlyProtyleCommand: () => false},
        "../mobile/menu/search": {popSearch: (_app, config, focusInput) => {
            assert.equal(document.activeElement, editor);
            assert.equal(focusInput, true);
            assert.deepEqual(config.idPath, ["box//doc.sy"]);
            mobileOpened = true;
        }},
    };
    const load = source => {
        const exports = {};
        new Function("require", "exports", source)(name => {
            assert.ok(Object.hasOwn(modules, name), `Unexpected fixture module: ${name}`);
            return modules[name];
        }, exports);
        return exports;
    };
    modules["../dialog"] = load(dialogSource);
    modules["../dialog/adaptiveDialog"] = new Function("Dialog", "mobile", "return " + mobileRuntimeSource)(modules["../dialog"].Dialog, false);
    modules["./focus"] = modules["../search/focus"] = load(focusSource);
    modules["./openOptions"] = load(openOptionsSource);
    modules["./databaseRowNavigation"] = load(navigationSource);
    const {openSearch} = load(searchSource);
    const mobile = load(mobileSource);
    const search = () => openSearch({app: {}, hotkey: "search", notebookId: "box", searchPath: "/doc.sy"});
    const mobileSearch = () => mobile.executeLegacyNativeCommand("search", {
        app: {}, source: "shortcut", focus: "editor", range: getSelection().getRangeAt(0),
        protyle: {notebookId: "box", path: "/doc.sy"},
    });
    for (const start of [search]) {
        for (const failure of ["invalid", "network", "changed-focus"]) {
            placeCaret();
            const pending = start();
            assert.equal(document.activeElement, editor);
            if (failure === "changed-focus") {
                other.focus();
            }
            if (failure === "network") {
                rejectPath(new Error("offline"));
                await assert.rejects(pending, /offline/);
            } else {
                resolvePath({code: -1, data: null});
                await pending;
            }
            assert.equal(document.activeElement, failure === "changed-focus" ? other : editor);
            if (failure !== "changed-focus") {
                assert.equal(getSelection().anchorOffset, 7);
            }
            assert.equal(editor.textContent, "before after");
        }
    }
    placeCaret();
    const pending = search();
    assert.equal(document.activeElement, editor);
    assert.equal(window.siyuan.dialogs.length, 0);
    // 异步期间原生选区可以变化，关闭搜索仍需恢复按键时的位置。
    getSelection().collapse(editor.firstChild, 0);
    resolvePath({code: 0, data: "/Document"});
    await pending;
    const dialog = window.siyuan.dialogs[0];
    assert.ok(dialog.element.contains(document.activeElement));
    dialog.destroy();
    await tick();
    assert.equal(document.activeElement, editor);
    assert.equal(getSelection().anchorOffset, 7);
    assert.equal(editor.textContent, "before after");

    // iOS 外接键盘必须在按键事件内接管焦点，不能等待路径名称接口。
    placeCaret();
    const keyboardPending = openSearch({app: {}, hotkey: "search", notebookId: "box",
        searchPath: "/doc.sy", focusInput: true});
    assert.equal(window.siyuan.dialogs.length, 1);
    const keyboardDialog = window.siyuan.dialogs[0];
    assert.equal(document.activeElement.id, "searchInput");
    assert.deepEqual(keyboardDialog.data.idPath, ["box//doc.sy"]);
    assert.equal(document.activeElement.selectionStart, 0);
    assert.equal(document.activeElement.selectionEnd, "previous query".length);
    const input = document.activeElement;
    const compositionCalls = [];
    window.webkit.messageHandlers.finishKeyboardComposition.postMessage = async data => {
        compositionCalls.push(data);
        if (data === "") {
            // WKWebView 结束原生会话会通知 blur，但仍保留网页 activeElement。
            input.dispatchEvent(new FocusEvent("blur"));
        }
        return true;
    };
    let inputs = 0;
    input.addEventListener("input", () => inputs++);
    input.value = "f";
    input.dispatchEvent(new InputEvent("input", {bubbles: true, isComposing: true}));
    assert.equal(inputs, 0);
    input.dispatchEvent(new KeyboardEvent("keyup", {key: "Meta"}));
    await tick();
    assert.equal(input.value, "previous query");
    assert.equal(document.activeElement, input);
    assert.deepEqual(compositionCalls, ["", "restore"]);
    input.dispatchEvent(new KeyboardEvent("keydown", {key: "n"}));
    input.value = "new query";
    input.dispatchEvent(new InputEvent("input", {bubbles: true, isComposing: true}));
    assert.equal(input.value, "new query");
    assert.equal(inputs, 1);
    // 原生回调返回前用户继续输入时，不覆盖新输入，也不继续拦截组词事件。
    let finishComposition;
    window.webkit.messageHandlers.finishKeyboardComposition.postMessage = () => new Promise(resolve => {
        finishComposition = resolve;
    });
    modules["./focus"].focusSearchInput(input);
    input.value = "p";
    input.dispatchEvent(new InputEvent("input", {bubbles: true, isComposing: true}));
    input.dispatchEvent(new KeyboardEvent("keyup", {key: "Meta"}));
    input.dispatchEvent(new KeyboardEvent("keydown", {key: "n"}));
    input.value = "newer query";
    input.dispatchEvent(new InputEvent("input", {bubbles: true, isComposing: true}));
    finishComposition(true);
    await tick();
    assert.equal(input.value, "newer query");
    assert.equal(inputs, 2);
    await keyboardPending;
    keyboardDialog.destroy();
    await tick();
    assert.equal(document.activeElement, editor);
    assert.equal(getSelection().anchorOffset, 7);

    placeCaret();
    const mobilePending = mobileSearch();
    assert.equal(document.activeElement, editor);
    await mobilePending;
    assert.equal(mobileOpened, true);

    ios = false;
    placeCaret();
    const desktopPending = search();
    assert.equal(document.activeElement, editor);
    resolvePath({code: -1, data: null});
    await desktopPending;
    assert.equal(document.activeElement, editor);
    editor.remove();
    other.remove();
};

if (process.versions.electron && process.type === "browser") {
    const {app, BrowserWindow, ipcMain} = require("electron");
    app.setPath("userData", process.argv[2]);
    app.whenReady().then(async () => {
        const win = new BrowserWindow({show: false, webPreferences: {
            nodeIntegration: true, contextIsolation: false, backgroundThrottling: false,
        }});
        let code = 0;
        try {
            await win.loadURL("data:text/html,<html><body></body></html>");
            win.webContents.debugger.attach("1.3");
            await win.webContents.debugger.sendCommand("Emulation.setFocusEmulationEnabled", {enabled: true});
            ipcMain.handle("dialog-test-tab", async (_event, shift) => {
                for (const type of ["keyDown", "keyUp"]) {
                    await win.webContents.debugger.sendCommand("Input.dispatchKeyEvent", {
                        type, key: "Tab", code: "Tab", windowsVirtualKeyCode: 9, modifiers: shift ? 8 : 0,
                    });
                }
            });
            const ts = require("../src/testSupport/typescript.mts");
            const {withAnchoredInputRuntime} = require("./fixtures/anchoredInputRuntime.cjs");
            const source = withAnchoredInputRuntime(ts.transpileModule(fs.readFileSync(path.join(__dirname, "../src/dialog/index.ts"), "utf8"), {
                compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020},
            }).outputText);
            await win.webContents.executeJavaScript(`(${runCases.toString()})(${JSON.stringify(source)})`);
            const positionSource = ts.transpileModule(fs.readFileSync(path.join(__dirname, "../src/util/setPosition.ts"), "utf8"), {
                compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020},
            }).outputText;
            const dialogCSS = require("sass").compile(path.join(__dirname, "../src/assets/scss/component/_dialog.scss")).css;
            await win.webContents.executeJavaScript(
                `(${runPositionCases.toString()})(${JSON.stringify(source)}, ${JSON.stringify(positionSource)}, ${JSON.stringify(dialogCSS)})`);
            const {parse} = require("ifdef-loader/preprocessor");
            const mobileRuntimeSource = require("./fixtures/dialogRuntime.cjs").dialogRuntimeSource();
            const compileSearch = (file, mobile = false) => ts.transpileModule(parse(
                fs.readFileSync(path.join(__dirname, "../src", file), "utf8"),
                {MOBILE: mobile, BROWSER: true}, false, true), {
                compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020},
            }).outputText;
            await win.webContents.executeJavaScript(`(${runSearchCases.toString()})(
                ${JSON.stringify(source)}, ${JSON.stringify(compileSearch("search/focus.ts"))},
                ${JSON.stringify(compileSearch("search/spread.ts"))},
                ${JSON.stringify(compileSearch("command/nativeRuntime.ts", true))},
                ${JSON.stringify(compileSearch("search/openOptions.ts"))},
                ${JSON.stringify(compileSearch("command/databaseRowNavigation.ts"))}, ${JSON.stringify(mobileRuntimeSource)})`);
            const cardSource = fs.readFileSync(path.join(__dirname, "../src/card/openCard.ts"), "utf8");
            const reviewSource = fs.readFileSync(path.join(__dirname, "../src/card/flashcardV2Session.ts"), "utf8");
            const reviewHeaderSource = [
                reviewSource.slice(reviewSource.indexOf("const createSessionSurface ="), reviewSource.indexOf("let flashcardV2ReviewOpening")),
                reviewSource.slice(reviewSource.indexOf("const sessionCompletionActions ="), reviewSource.indexOf("const renderFlashcardV2Card =")),
            ].join("\n");
            const layoutOptions = reviewSource.match(/positionId: Constants\.DIALOG_OPENCARD,\s*width: "([^"]+)",\s*height: "([^"]+)"/);
            assert.ok(layoutOptions);
            const {flashcardNoEligibleCards, flashcardNoEligibleCardsTip, flashcardPendingEdits, flashcardFinishSession} =
                JSON.parse(fs.readFileSync(path.join(__dirname, "../appearance/langs/zh-CN.json"), "utf8"));
            const reviewHeaderFixture = {dialog: source, move: compileSearch("dialog/moveResize.ts"),
                escape: compileSearch("util/escape.ts"), counter: compileSearch("card/flashcardV2ReviewCounter.ts"),
                form: compileSearch("card/flashcardV2Form.ts"),
                bounds: {width: layoutOptions[1], height: layoutOptions[2]},
                session: ts.transpileModule(reviewHeaderSource, {compilerOptions: {target: ts.ScriptTarget.ES2020}}).outputText,
                css: require("sass").compile(path.join(__dirname, "../src/assets/scss/base.scss")).css,
                mobileCSS: require("sass").compile(path.join(__dirname, "../src/assets/scss/mobile.scss")).css,
                completionLanguages: {flashcardNoEligibleCards, flashcardNoEligibleCardsTip, flashcardPendingEdits, flashcardFinishSession},
                themes: ["daylight", "midnight"].map(name => [name,
                    fs.readFileSync(path.join(__dirname, "../appearance/themes", name, "theme.css"), "utf8")]),
            };
            for (const mobile of [false, true]) {
                if (mobile) win.showInactive();
                const compiled = ts.transpileModule(parse(cardSource, {MOBILE: mobile, BROWSER: true}, false, true), {
                    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020},
                }).outputText;
                await win.webContents.executeJavaScript(
                    `(${runFlashcardCases.toString()})(${JSON.stringify(source)}, ${JSON.stringify(compiled)}, ${mobile}, ${JSON.stringify(mobileRuntimeSource)})`);
                await win.webContents.executeJavaScript(
                    `(${runFlashcardReviewHeaderCases.toString()})(${JSON.stringify(reviewHeaderFixture)}, ${mobile}, ${JSON.stringify(mobileRuntimeSource)})`);
            }
        } catch (error) {
            console.error(error);
            code = 1;
        } finally {
            win.destroy();
            app.exit(code);
        }
    });
} else {
    const {test} = require("node:test");
    const {execFile} = require("node:child_process");
    const {promisify} = require("node:util");
    test("dialogs preserve positioning and focus, and flashcard review headers and reopening work on desktop and mobile", async () => {
        const profile = fs.mkdtempSync(path.join(os.tmpdir(), "siyuan-dialog-focus-"));
        const env = {...process.env};
        delete env.ELECTRON_RUN_AS_NODE;
        try {
            await promisify(execFile)(require("electron"), [__filename, profile], {env, windowsHide: true, timeout: 30000});
        } finally {
            assert.equal(path.dirname(path.resolve(profile)), path.resolve(os.tmpdir()));
            fs.rmSync(profile, {recursive: true, force: true, maxRetries: 5, retryDelay: 100});
        }
    });
}
