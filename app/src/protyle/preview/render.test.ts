import * as assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import {runInNewContext} from "node:vm";
import {compile, Logger} from "sass";
import {ModuleKind, ScriptTarget, transpileModule} from "../../testSupport/typescript.mjs";
import {browserSources, canRunBrowser, runBrowserCase} from "../../datePicker/test/browser";

test("preview keeps keyboard focus separate from device selection on a narrow toolbar", {
    timeout: 45000, skip: !canRunBrowser,
}, async () => {
    const css = readFileSync("appearance/themes/midnight/theme.css", "utf8") +
        compile("src/assets/scss/base.scss", {logger: Logger.silent}).css;
    const result = await runBrowserCase(async (sources, style) => {
        document.head.innerHTML = "<style>" + style + "</style>";
        Object.assign(window, {siyuan: {languages: {desktop: "Desktop", tablet: "Tablet", mobile: "Mobile"}}});
        const api = {} as {Preview: new (options: unknown) => {element: HTMLElement}};
        new Function("exports", "require", sources.preview)(api, () => ({hasTopClosestByAttribute: (): null => null}));
        let customClicked = false;
        const actions = ["desktop", "tablet", "mobile", "mp-wechat", "zhihu", "yuque",
            {key: "custom", className: "custom", text: "Custom", click: () => { customClicked = true; }}];
        const {element} = new api.Preview({options: {classes: {}, preview: {actions}}});
        element.classList.remove("fn__none");
        document.body.append(element);
        const toolbar = element.querySelector<HTMLElement>(".protyle-preview__action");
        const [desktop, tablet, mobile, copy, , , custom] = toolbar.querySelectorAll("button");
        tablet.focus();
        if (desktop.getAttribute("aria-pressed") !== "true" || tablet.getAttribute("aria-pressed") !== "false" ||
            getComputedStyle(tablet).outlineStyle !== "solid" || getComputedStyle(desktop).color === getComputedStyle(tablet).color) {
            throw Error("Focusing the next device should not hide or change the selected device");
        }
        mobile.click();
        if (element.dataset.device !== "mobile" || desktop.getAttribute("aria-pressed") !== "false" ||
            mobile.getAttribute("aria-pressed") !== "true" || !mobile.classList.contains("protyle-preview__action--current") ||
            copy.hasAttribute("aria-pressed") || copy.offsetHeight < 24 || toolbar.scrollWidth > toolbar.clientWidth) {
            throw Error("Device selection, copy buttons or wrapping regressed");
        }
        custom.click();
        return String(customClicked && custom.classList.contains("custom") && !custom.hasAttribute("aria-pressed"));
    }, browserSources({preview: "src/protyle/preview/index.ts"}), css, {width: 320, show: false});
    assert.match(result, /true/);
});

test("preview completion waits for its delayed request and database rendering and reports request failures", async () => {
    for (const failure of [false, true]) {
        let render: () => void;
        let reply: (response: unknown) => void;
        let completeDatabase: () => void;
        let completed = false;
        let failed = false;
        const database = new Promise<void>(resolve => completeDatabase = resolve);
        const noop = () => {};
        const api = {} as {Preview: typeof import("./index").Preview};
        runInNewContext(transpileModule(readFileSync("src/protyle/preview/index.ts", "utf8"), {
            compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2021},
        }).outputText, {exports: api,
            window: {setTimeout: (callback: () => void) => { render = callback; return 1; },
                siyuan: {languages: {}, config: {editor: {}, appearance: {}}}},
            CSS: {escape: (id: string) => id},
            require: (name: string) => {
                if (name === "../../util/fetch") return {fetchPost: (_url: string, _data: unknown, callback: typeof reply) => {
                    reply = callback;
                    return Promise.resolve();
                }};
                if (name === "../render/av/render") return {avRender: () => database};
                if (name === "../../util/hostCapabilities") return {getHostCapabilities: () => ({remoteKernel: false})};
                return new Proxy({}, {get: () => noop});
            },
        });
        const preview = Object.create(api.Preview.prototype) as import("./index").Preview;
        preview.element = {style: {}, querySelector: () => ({remove: noop})} as unknown as HTMLElement;
        preview.previewElement = {scrollTop: 23, querySelector: (): null => null} as unknown as HTMLElement;
        preview.updatePadding = noop;
        preview.render({preview, block: {rootID: "root"}, options: {preview: {delay: 50}}} as IProtyle,
            () => completed = true, () => failed = true);
        assert.equal(completed, false);
        render();
        reply(failure ? {code: -1} : {code: 0, data: {html: "fresh content"}});
        assert.equal(completed, false);
        if (failure) {
            assert.equal(failed, true);
        } else {
            completeDatabase();
            await Promise.resolve();
            assert.equal(completed, true);
            assert.equal(failed, false);
            assert.equal(preview.previewElement.innerHTML, "fresh content");
            assert.equal(preview.previewElement.scrollTop, 23);
        }
    }
});
