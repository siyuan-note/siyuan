import * as assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import * as path from "node:path";
import {test} from "node:test";
import {promisify} from "node:util";
import {ModuleKind, ScriptTarget, transpileModule} from "../../../testSupport/typescript.mjs";
import * as sass from "sass";
import type {AIBuiltinAccount, AIBuiltinGrantBills, AIBuiltinRecharge, AIBuiltinUsage} from "../../../types/api";

const browserCases = async (sources: Record<string, string>, languages: Record<string, string>, echartsPath: string) => {
    const check: typeof assert = require("node:assert/strict");
    const compile = (source: string, load: (name: string) => unknown = () => ({})) => {
        const exports = {};
        new Function("exports", "require", source)(exports, load);
        return exports;
    };
    const money = compile(sources.money);
    const escape = compile(sources.escape);
    const echarts = require(echartsPath);
    const charts = compile(sources.charts, (name: string) => {
        if (name.endsWith("/protyle/util/echarts")) return {loadECharts: async () => {
            window.echarts = echarts;
            return true;
        }};
        if (name.endsWith("/builtinMoney")) return money;
        if (name.endsWith("/escape")) return escape;
        return {};
    });
    const calls: string[] = [];
    const messages: string[] = [];
    let connected: boolean;
    let session: string;
    let account: AIBuiltinAccount | undefined;
    let surface: HTMLElement;
    let dialog: {element: HTMLElement; destroy: () => void};
    const listeners = new Set<() => void>();
    const dispatch = (next: AIBuiltinAccount | undefined) => {
        account = next;
        listeners.forEach(listener => listener());
    };
    class Dialog {
        element: HTMLElement;
        constructor(private options: {content: string; destroyCallback?: () => void}) {
            this.element = document.createElement("section");
            this.element.setAttribute("role", "dialog");
            this.element.innerHTML = options.content;
            surface.append(this.element);
            dialog = {element: this.element, destroy: () => this.destroy()};
        }
        destroy() {
            this.options.destroyCallback?.();
            this.element.remove();
        }
        invalidate() {
            this.destroy();
        }
    }
    const period = {
        from: "2026-12-01", to: "2026-12-03", requestCount: 3, totalTokens: 9250, chargedUnits: "3000000",
        giftChargedUnits: "2000000", cashChargedUnits: "1000000", debtIncurredUnits: "0",
    };
    const noCharge = {chargedUnits: "0", giftChargedUnits: "0", cashChargedUnits: "0", debtIncurredUnits: "0"};
    const response: AIBuiltinUsage = {
        timeZone: "Asia/Shanghai", asOf: Date.UTC(2026, 11, 3), availableUnits: "999000000", lifetimeChargedUnits: "2401000000", period, models: [],
        daily: [
            {day: "2026-12-01", ...period, requestCount: 1, totalTokens: 6000},
            {day: "2026-12-02", ...noCharge, requestCount: 1, totalTokens: 3250},
            {day: "2026-12-03", ...noCharge, requestCount: 1, totalTokens: null},
        ],
    };
    let usageResponse: Promise<AIBuiltinUsage>;
    let grantsResponse: Promise<AIBuiltinGrantBills>;
    const recharge: AIBuiltinRecharge = {
        id: "R-0011", orderState: "CREDITED", paymentChannel: "appstore", orderAmountFen: 1200, paidAmount: "15.00",
        paidCurrency: "CNY", transactionId: "test-transaction", creditedUnits: "1200000000", debtRepaidAtCreditUnits: "1000000",
        alipayPayDeadlineAt: null,
        availableAfterCreditUnits: "1199000000", paidAt: Date.UTC(2026, 11, 3), createdAt: Date.UTC(2026, 11, 3),
    };
    const alipayPending: AIBuiltinRecharge = {
        ...recharge, id: "R-0012", paymentChannel: "alipay", orderState: "PENDING", orderAmountFen: 300,
        paidAmount: null, paidCurrency: null, transactionId: null, paidAt: null,
        creditedUnits: "0", debtRepaidAtCreditUnits: "0", availableAfterCreditUnits: null, alipayPayDeadlineAt: Date.now() - 60000,
    };
    const bills = [
        recharge, alipayPending,
        {...alipayPending, id: "R-0013", alipayPayDeadlineAt: Date.now() + 60000},
        {...alipayPending, id: "R-0014", alipayPayDeadlineAt: null},
        {...alipayPending, id: "R-0015", orderState: "CREDITED", paidAmount: "3.00", paidCurrency: "CNY", creditedUnits: "300000000"},
        {...alipayPending, id: "R-0016", orderState: "CLOSED"},
        {...alipayPending, id: "R-0017", orderState: "PAID_UNCREDITED", paidAmount: "3.00", paidCurrency: "CNY"},
    ];
    const wallet = compile(sources.wallet, (name: string) => {
        if (name === "./builtinAIUsageCharts") return charts;
        if (name.endsWith("/builtinAccount")) return {
            getBuiltinAIAccount: () => account ? {account, session} : undefined,
            getBuiltinAISession: () => session,
            subscribeBuiltinAIAccount: (listener: () => void) => {
                listeners.add(listener);
                listener();
                return () => listeners.delete(listener);
            },
            requestBuiltinAI: async (action: string, input?: {id: string}) => {
                calls.push(action);
                if (action === "getUsage") return usageResponse ?? response;
                if (action === "listRechargeBills" || action === "listGrantBills") {
                    check.deepEqual(input, {limit: 24});
                    return action === "listGrantBills" ? grantsResponse : {items: bills, nextCursor: "older"};
                }
                if (action === "getRecharge") return bills.find(bill => bill.id === input.id);
                throw new Error(action);
            },
        };
        if (name.endsWith("/builtinPending")) return {getPendingBuiltinAIRequests: () => ["unsettled-test"]};
        if (name.endsWith("/builtinModelTest")) return {testBuiltinAIModel: () => Promise.resolve(connected)};
        if (name.endsWith("/dialog/message")) return {showMessage: (message: string) => messages.push(message)};
        if (name.endsWith("/builtinSelection")) return {getBuiltinAIModels: () => [{id: "builtin:deepseek/deepseek-flash"}]};
        if (name.endsWith("/compatibility")) return {isInIOS: () => false};
        if (name.endsWith("/util/functions")) return {isMobile: () => document.documentElement.dataset.themeMode === "dark"};
        if (name.endsWith("/adaptiveDialog")) return {AdaptiveDialog: Dialog};
        if (name.endsWith("/escape")) return escape;
        if (name.endsWith("/builtinMoney")) return money;
        return {};
    }) as typeof import("./builtinAIWallet");
    const providers = compile(sources.providers, (name: string) => {
        if (name === "./builtinAIWallet") return wallet;
        if (name.endsWith("/escape")) return escape;
        return {};
    }) as typeof import("./aiProviderUi");
    Object.assign(window, {siyuan: {languages, user: {userId: "scope-test"}}});
    const baseline = {contractVersion: 121, statusVersion: 1, hasAIHistory: false};
    const checkTableBorders = (container: Element) => {
        for (const element of container.querySelectorAll("table, th, td")) {
            const css = getComputedStyle(element);
            check.deepEqual([css.borderTopWidth, css.borderRightWidth, css.borderBottomWidth, css.borderLeftWidth],
                ["0px", "0px", "0px", "0px"]);
        }
    };
    for (const [theme, css] of [["light", sources.desktop], ["dark", sources.mobile]]) {
        usageResponse = undefined;
        const style = document.createElement("style");
        document.documentElement.dataset.themeMode = theme;
        style.textContent = (theme === "light" ? sources.daylight : sources.midnight) + css;
        document.head.append(style);
        surface = document.createElement("div");
        surface.style.width = theme === "light" ? "760px" : "320px";
        surface.style.position = "relative";
        surface.style.overflow = "hidden";
        surface.innerHTML = '<div data-builtin-ai-wallet></div><div data-history class="fn__none"><button data-builtin-ai-history></button></div>';
        document.body.append(surface);
        const card = surface.querySelector<HTMLElement>("[data-builtin-ai-wallet]");
        const history = surface.querySelector<HTMLElement>("[data-history]");
        providers.mountBuiltinAIProviderCard(surface);
        wallet.mountBuiltinAIHistoryEntry(surface);
        dispatch(undefined);
        check.equal(card.childElementCount, 0);
        session = "0:test:1";
        dispatch({...baseline, accountStatus: 0});
        check.equal(card.childElementCount, 0);
        dispatch({...baseline, accountStatus: 1, availableUnits: "-1", models: [{
            modelKey: "deepseek-flash", providerKey: "deepseek", name: "DeepSeek Flash",
            capabilities: {text: true, reasoning: true, vision: false, tools: true},
            defaultReasoningEffort: "high", reasoningEfforts: ["high"],
        }]});
        const provider = card.querySelector<HTMLElement>("[data-wallet-provider]");
        const [siyuanIcon, deepseekBadge] = provider.querySelectorAll<HTMLImageElement>(".b3-card__img > img");
        check.equal(siyuanIcon.getAttribute("src"), "/stage/icon.png");
        check.equal(deepseekBadge.getAttribute("src"), "/stage/images/ai-providers/deepseek.svg");
        const base = siyuanIcon.getBoundingClientRect();
        const badge = deepseekBadge.getBoundingClientRect();
        check.ok(badge.left > base.left && badge.top > base.top && badge.right <= base.right && badge.bottom <= base.bottom);
        check.ok(badge.width < base.width && badge.height < base.height);
        check.equal(provider.querySelector(".config-name").textContent, languages.aiBuiltinProvider);
        const description = provider.querySelector(".b3-card__desc");
        check.equal(description.firstChild.textContent, languages.aiBuiltinMetered);
        const modelLine = description.querySelector("[data-wallet-model-names]");
        check.equal(modelLine.textContent, "deepseek-flash");
        check.ok(modelLine.querySelector("br"));
        check.equal(provider.querySelector(".b3-card__actions"), null);
        check.equal(provider.querySelector("[data-wallet]"), null);
        provider.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true}));
        const details = surface.querySelector<HTMLElement>(".config-ai-provider__view.config__view--show");
        check.ok(details.textContent.includes("−¥<0.01"));
        check.ok(details.textContent.includes("−¥0.00000001"));
        check.equal(details.querySelector('[data-wallet="test"]'), null);
        dispatch({...baseline, accountStatus: 1, availableUnits: "0"});
        check.equal(details.querySelector('[data-wallet="test"]'), null);
        dispatch({...baseline, accountStatus: 1, availableUnits: response.availableUnits,
            channels: [{paymentChannel: "alipay", enabled: true}],
            prices: ["OFF_PEAK", "PEAK"].map(priceSlot => ({
                priceSlot, providerKey: "deepseek", modelKey: "deepseek-flash", currency: "CNY",
                meteringMode: "CACHE_INPUT_OUTPUT", tokensPerUnit: 1000000, timeZone: "Asia/Shanghai", effectiveAt: 0,
                hitPriceUnits: priceSlot === "PEAK" ? "4400000" : "2200000",
                missPriceUnits: priceSlot === "PEAK" ? "220000000" : "110000000",
                outputPriceUnits: priceSlot === "PEAK" ? "880000000" : "440000000",
            }))});
        check.equal(details.querySelector<HTMLAnchorElement>("a").href, "https://ld246.com/ai/recharge?expectedUserId=scope-test");
        check.ok(details.textContent.includes("¥9.99"));
        const testConnection = details.querySelector<HTMLButtonElement>('[data-wallet="test"]');
        check.ok(testConnection);
        check.equal(details.querySelector('[data-wallet="pending"]'), null);
        messages.length = 0;
        connected = false;
        testConnection.click();
        await new Promise(resolve => setTimeout(resolve, 0));
        check.deepEqual(messages, []);
        connected = true;
        testConnection.click();
        await new Promise(resolve => setTimeout(resolve, 0));
        check.deepEqual(messages, [languages.testConnectionSuccess]);
        check.equal(details.querySelector('[data-wallet="pending"]'), null);
        check.ok(card.scrollWidth <= card.clientWidth + 1);
        check.equal(calls.filter(action => action === "prepare").length, 0);
        await new Promise(resolve => setTimeout(resolve, 0));
        check.equal(details.querySelectorAll("details, summary").length, 0);
        const prices = details.querySelector('[data-wallet-section="prices"]');
        check.equal(surface.scrollLeft, 0);
        check.equal(prices.querySelectorAll("tbody tr").length, 2);
        checkTableBorders(prices);
        check.equal(prices.querySelectorAll("h3").length, 1);
        check.ok(prices.textContent.includes("¥0.022"));
        check.ok(prices.textContent.includes("¥0.044"));
        check.ok(prices.textContent.includes("09:00–12:00") && prices.textContent.includes("14:00–18:00"));
        check.ok(prices.textContent.includes("Holidays and makeup workdays follow the same day-of-week rule"));
        const usage = details.querySelector('[data-wallet-section="usage"]');
        check.equal(usage.querySelector('[data-wallet="reload"]').classList.contains("b3-button--touch"), theme === "dark");
        const chartElements = [...usage.querySelectorAll(".config-ai-wallet__chart")];
        check.equal(chartElements.length, 3);
        check.equal(chartElements[2].getBoundingClientRect().top > chartElements[1].getBoundingClientRect().top, theme === "dark");
        const chartInstances = chartElements.map(element => echarts.getInstanceByDom(element));
        check.deepEqual(chartInstances.map(instance => instance.getOption().series[0].type), ["bar", "line", "bar"]);
        check.deepEqual(chartInstances[0].getOption().series[0].data, [0.03, 0, 0]);
        check.deepEqual(chartInstances[2].getOption().series[0].data, [6000, 3250, null]);
        check.match(chartInstances[2].getOption().tooltip[0].formatter([{dataIndex: 2}]), /2026-12-03[\s\S]*—/);
        check.equal(usage.querySelector("table"), null);
        const tokens = usage.querySelector(`[role="list"][aria-label="${languages.aiBuiltinVerifiedTokens}"]`);
        check.equal(tokens.querySelectorAll('[role="listitem"]').length, 3);
        check.equal(tokens.lastElementChild.textContent, "2026-12-03 · —");
        check.ok(usage.textContent.includes("9,250"));
        check.ok(usage.textContent.includes("¥0.03"));
        check.ok(usage.textContent.includes("¥24.01"));
        let resolveUsage: (data: AIBuiltinUsage) => void;
        usageResponse = new Promise(resolve => { resolveUsage = resolve; });
        usage.querySelector<HTMLButtonElement>('[data-wallet="reload"]').click();
        check.equal(usage.querySelector(`[role="list"][aria-label="${languages.aiBuiltinVerifiedTokens}"]`), tokens);
        check.ok(usage.textContent.includes("9,250"));
        resolveUsage({...response, period: {...period, totalTokens: 9251}});
        await new Promise(resolve => setTimeout(resolve, 0));
        check.ok(usage.textContent.includes("9,251"));
        check.deepEqual(chartElements.map(element => echarts.getInstanceByDom(element)), chartInstances);
        const initialChartWidth = chartInstances[0].getWidth();
        surface.style.width = theme === "light" ? "680px" : "375px";
        await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        check.notEqual(chartInstances[0].getWidth(), initialChartWidth);
        check.equal(chartInstances[0].getWidth(), chartElements[0].clientWidth);
        const billsPage = details.querySelector('[data-wallet-section="bills"]');
        check.deepEqual([...billsPage.querySelectorAll<HTMLButtonElement>("[data-wallet-order]")].map(order => order.dataset.walletOrder),
            ["R-0011", "R-0015"]);
        checkTableBorders(billsPage);
        check.equal(billsPage.querySelector('[data-wallet="more"]'), null);
        check.equal(billsPage.querySelector("[data-wallet-order]").classList.contains("b3-button--touch"), theme === "dark");
        check.ok(billsPage.textContent.includes("¥15.00") && billsPage.textContent.includes("¥12.00"));
        const rechargeTable = billsPage.querySelector("table");
        const grants = billsPage.querySelector<HTMLButtonElement>('[data-wallet="grants"]');
        check.equal(billsPage.querySelector('[data-wallet="recharge"]').textContent, languages.aiBuiltinBillRecharges);
        check.equal(grants.textContent, languages.aiBuiltinBillGifts);
        let resolveGrants: (data: AIBuiltinGrantBills) => void;
        grantsResponse = new Promise(resolve => { resolveGrants = resolve; });
        grants.click();
        check.equal(billsPage.querySelector("table"), rechargeTable);
        check.equal(grants.getAttribute("aria-pressed"), "false");
        resolveGrants({nextCursor: "older", items: [{id: "G-0001", createdAt: Date.UTC(2026, 11, 1),
            grantReason: "ANNUAL_CURRENT", grantState: "ACTIVE", grantedUnits: "800000000", remainingUnits: "800000000"}]});
        await new Promise(resolve => setTimeout(resolve, 0));
        check.equal(grants.getAttribute("aria-pressed"), "true");
        check.ok(billsPage.textContent.includes("¥8.00"));
        checkTableBorders(billsPage);
        check.equal(billsPage.querySelector('[data-wallet="more"]'), null);
        dispatch({...baseline, accountStatus: 2, hasAIHistory: true});
        check.ok(chartElements.every(element => !echarts.getInstanceByDom(element)));
        check.equal(card.childElementCount, 0);
        check.equal(details.classList.contains("config__view--show"), false);
        check.equal(history.classList.contains("fn__none"), false);
        history.querySelector("button").click();
        await new Promise(resolve => setTimeout(resolve, 0));
        const billsDialog = dialog;
        check.ok(dialog.element.textContent.includes("¥15.00") && dialog.element.textContent.includes("¥12.00"));
        check.deepEqual([...dialog.element.querySelectorAll<HTMLButtonElement>("[data-wallet-order]")].map(order => order.dataset.walletOrder),
            ["R-0011", "R-0015"]);
        billsDialog.element.querySelector<HTMLButtonElement>('[data-wallet-order="R-0011"]').click();
        await new Promise(resolve => setTimeout(resolve, 0));
        check.ok(dialog.element.textContent.includes("¥0.01") && dialog.element.textContent.includes("¥11.99"));
        session = "0:other:2";
        dispatch(undefined);
        check.equal(dialog.element.isConnected, false);
        check.equal(history.classList.contains("fn__none"), true);
        surface.remove();
        style.remove();
        await new Promise(resolve => setTimeout(resolve, 0));
    }
    const expectedCalls = ["getUsage", "listRechargeBills", "getUsage", "listGrantBills", "listRechargeBills", "getRecharge"];
    check.deepEqual(calls, [...expectedCalls, ...expectedCalls]);
    return "Managed AI desktop/mobile fixture checks passed";
};

test("managed AI draws read-only wallet and usage states at desktop and 320px mobile widths", {timeout: 60000}, async () => {
    const compile = (file: string) => transpileModule(readFileSync(file, "utf8"), {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2022},
    }).outputText;
    const sources = {
        wallet: compile("src/config/tabs/ai/builtinAIWallet.ts"),
        charts: compile("src/config/tabs/ai/builtinAIUsageCharts.ts"),
        providers: compile("src/config/tabs/ai/aiProviderUi.ts"),
        money: compile("src/ai/builtinMoney.ts"),
        escape: compile("src/util/escape.ts"),
        desktop: sass.compile("src/assets/scss/base.scss", {logger: sass.Logger.silent}).css,
        mobile: sass.compile("src/assets/scss/mobile.scss", {logger: sass.Logger.silent}).css,
        daylight: readFileSync("appearance/themes/daylight/theme.css", "utf8"),
        midnight: readFileSync("appearance/themes/midnight/theme.css", "utf8"),
    };
    const languages = JSON.parse(readFileSync("appearance/langs/en.json", "utf8"));
    const echartsPath = path.resolve("stage/protyle/js/echarts/echarts.min.js");
    const temporary = mkdtempSync(path.join(tmpdir(), "siyuan-ai-wallet-"));
    try {
        const script = path.join(temporary, "run.cjs");
        const page = `const __name = value => value; (${browserCases.toString()})(${JSON.stringify(sources)}, ${JSON.stringify(languages)}, ${JSON.stringify(echartsPath)})`;
        writeFileSync(script, `const {app, BrowserWindow} = require("electron");
app.setPath("userData", ${JSON.stringify(path.join(temporary, "profile"))});
app.commandLine.appendSwitch("disable-gpu");
app.whenReady().then(async () => {
    const win = new BrowserWindow({show: false, webPreferences: {
        nodeIntegration: true, contextIsolation: false, offscreen: true, backgroundThrottling: false,
    }});
    try {
        await win.loadURL("data:text/html,<html><body></body></html>");
        console.log(await win.webContents.executeJavaScript(${JSON.stringify(page)}));
        win.destroy();
        app.exit(0);
    } catch (error) {
        console.error(error);
        win.destroy();
        app.exit(1);
    }
});`, "utf8");
        const electron = require("electron") as string;
        const result = await promisify(execFile)(electron, [script]);
        assert.match(result.stdout, /Managed AI desktop\/mobile fixture checks passed/);
    } finally {
        rmSync(temporary, {recursive: true, force: true});
    }
});
