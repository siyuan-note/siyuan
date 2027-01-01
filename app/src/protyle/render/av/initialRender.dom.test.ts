import * as assert from "node:assert/strict";
import test from "node:test";
import {browserSources, canRunBrowser, runBrowserCase} from "../../../datePicker/test/browser";

test("database first paint survives tab switches, API refreshes and socket cancellation", {
    timeout: 45000, skip: !canRunBrowser,
}, async () => {
    const sources = browserSources({
        template: "src/template/http.ts", fetch: "src/util/fetch.ts", timeout: "src/util/fetchTimeout.ts",
        http: "src/protyle/render/av/httpRender.ts", data: "src/protyle/render/av/renderData.ts",
        locate: "src/protyle/render/av/locate.ts", container: "src/protyle/render/av/container.ts",
        render: "src/protyle/render/av/render.ts",
    });
    const result = await runBrowserCase(async sources => {
        const check = (condition: boolean, message: string) => { if (!condition) throw Error(message); };
        Object.assign(window, {siyuan: {config: {editor: {spellcheck: false}}, languages: {_kernel: {}, retry: "Retry"},
            ws: {ws: {url: "ws://localhost/ws?id=session&type=main", readyState: WebSocket.OPEN}}}});
        const requests: Array<{finish: (name: string) => void; fail: () => void; error: () => void}> = [];
        let mobile = false;
        let sequence = 0;
        const dependencies: Record<string, unknown> = {
            Constants: {}, locateRequests: new WeakMap(), genUUID: () => String(++sequence),
            getAVSelectedItemPoints: (): [] => [], getPageSize: () => ({}), getFieldsByData: (): [] => [],
            getAVHeaderEditingState: () => ({}), getAVVisibleViewIDs: () => ["view"], isMobile: () => mobile,
            escapeHtmlTextAndAttr: (value: string) => value,
            trackSettingRequest: (_url: string, promise: Promise<unknown>) => promise,
            trackEditorSaveRequest: (_url: string, _data: unknown, promise: Promise<unknown>) => promise,
            fetchWithAppId: (url: string, init: RequestInit) => {
                if (url === "/api/template/cancelHTTP") return Promise.resolve();
                check(url === "/api/av/renderAttributeView", url);
                return new Promise((resolve, reject) => {
                    init.signal?.addEventListener("abort", () => reject(new DOMException("Cancelled", "AbortError")));
                    requests.push({
                        finish: name => resolve({json: async () => ({code: 0, data: {name, viewID: "view", viewType: "table",
                            views: [{id: "view"}], view: {rows: [] as [], columns: [] as [], sorts: [] as []}}})}),
                        error: () => resolve({json: async () => ({code: -1, msg: "unavailable"})}),
                        fail: () => reject(new TypeError("offline")),
                    });
                });
            },
        };
        const imports = new Proxy(dependencies, {get: (target, key: string) => target[key] || (() => {})});
        for (const source of Object.values(sources)) {
            const api = {};
            new Function("exports", "require", source)(api, () => imports);
            Object.assign(dependencies, api);
        }
        const {avRender, cancelTemplateHTTPExecutions} = dependencies as typeof import("./render") & typeof import("../../../template/http");
        const editor = {options: {action: []}, block: {}, contentElement: document.body} as IProtyle;
        const tick = () => new Promise(resolve => setTimeout(resolve, 0));
        for (mobile of [false, true]) {
            for (const scenario of ["visible", "hidden", "disconnect", "refresh", "refresh-disconnect", "offline", "api-error"]) {
                document.body.innerHTML = '<div class="av" data-type="NodeAttributeView" data-av-id="db" data-av-type="table"><div></div></div>';
                const block = document.body.firstElementChild as HTMLElement;
                const initial = avRender(block, editor);
                await tick();
                check(!!block.querySelector(".av__pulse"), "missing initial placeholder");
                check(requests.length === 1, "expected one initial request");
                const first = requests.shift();
                if (scenario.startsWith("refresh")) {
                    // 外部写入广播 refreshAttributeView，在原请求返回之前启动自动刷新。
                    const refresh = avRender(block, editor, undefined, true, undefined, true);
                    await tick();
                    if (scenario === "refresh-disconnect") cancelTemplateHTTPExecutions();
                    requests.shift().finish("ready");
                    await refresh;
                    first.finish("stale");
                } else if (scenario === "api-error") {
                    first.error();
                } else if (scenario === "offline") {
                    first.fail();
                } else {
                    if (scenario === "hidden") block.classList.add("fn__none");
                    if (scenario === "disconnect") cancelTemplateHTTPExecutions();
                    first.finish("ready");
                    await tick();
                    block.classList.remove("fn__none");
                }
                await initial;
                if (scenario === "offline" || scenario === "api-error") {
                    const retry = block.querySelector("button");
                    check(!!retry && !block.querySelector(".av__pulse"), "missing retry");
                    check(retry.classList.contains("b3-button--touch") === mobile, "retry touch target");
                    retry.click();
                    await tick();
                    requests.shift().finish("ready");
                    await tick();
                }
                if (scenario === "visible") {
                    block.removeAttribute("data-render");
                    const refresh = avRender(block, editor, undefined, true, undefined, true);
                    await tick();
                    requests.shift().error();
                    await refresh;
                }
                check(!block.querySelector(".av__pulse") && block.querySelector(".av__title")?.textContent === "ready",
                    (mobile ? "mobile " : "desktop ") + scenario);
            }
        }
        return "ok";
    }, sources, "", {show: false});
    assert.equal(result.trim(), "ok");
});
