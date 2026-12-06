import * as assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import * as path from "node:path";
import {test} from "node:test";
import {promisify} from "node:util";
import {ModuleKind, ScriptTarget, transpileModule} from "typescript";
import * as sass from "sass";
import type {AIBuiltinAccount, AIBuiltinRecharge, AIBuiltinUsage} from "../../../types/api";

const browserCases = async (sources: Record<string, string>, languages: Record<string, string>) => {
    const check: typeof assert = require("node:assert/strict");
    const compile = (source: string, load: (name: string) => unknown = () => ({})) => {
        const exports = {};
        new Function("exports", "require", source)(exports, load);
        return exports;
    };
    const money = compile(sources.money);
    const escape = compile(sources.escape);
    const calls: string[] = [];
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
        {...alipayPending, id: "R-0015", orderState: "CREDITED", paidAmount: "3.00", paidCurrency: "CNY"},
    ];
    const wallet = compile(sources.wallet, (name: string) => {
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
                if (action === "getUsage") return response;
                if (action === "listRechargeBills") return {items: bills};
                if (action === "getRecharge") return bills.find(bill => bill.id === input.id);
                throw new Error(action);
            },
        };
        if (name.endsWith("/builtinPending")) return {getPendingBuiltinAIRequests: (): string[] => []};
        if (name.endsWith("/compatibility")) return {isInIOS: () => false};
        if (name.endsWith("/adaptiveDialog")) return {AdaptiveDialog: Dialog};
        if (name.endsWith("/escape")) return escape;
        if (name.endsWith("/builtinMoney")) return money;
        return {};
    }) as typeof import("./builtinAIWallet");
    Object.assign(window, {siyuan: {languages, user: {userId: "scope-test"}}});
    const baseline = {contractVersion: 121, statusVersion: 1, hasAIHistory: false};
    for (const [theme, css] of [["light", sources.desktop], ["dark", sources.mobile]]) {
        const style = document.createElement("style");
        document.documentElement.dataset.themeMode = theme;
        style.textContent = (theme === "light" ? sources.daylight : sources.midnight) + css;
        document.head.append(style);
        surface = document.createElement("div");
        surface.style.width = theme === "light" ? "760px" : "320px";
        surface.innerHTML = '<div data-card></div><div data-history class="fn__none"><button data-builtin-ai-history></button></div>';
        document.body.append(surface);
        const card = surface.querySelector<HTMLElement>("[data-card]");
        const history = surface.querySelector<HTMLElement>("[data-history]");
        wallet.mountBuiltinAIWalletCard(card, () => {});
        wallet.mountBuiltinAIHistoryEntry(surface);
        dispatch(undefined);
        check.equal(card.childElementCount, 0);
        session = "0:test:1";
        dispatch({...baseline, accountStatus: 0});
        check.equal(card.childElementCount, 0);
        dispatch({...baseline, accountStatus: 1, availableUnits: "-1"});
        check.ok(card.textContent.includes("−¥<0.01"));
        check.ok(card.textContent.includes("−¥0.00000001"));
        dispatch({...baseline, accountStatus: 1, availableUnits: response.availableUnits,
            channels: [{paymentChannel: "alipay", enabled: true}],
            prices: ["OFF_PEAK", "PEAK"].map(priceSlot => ({
                priceSlot, providerKey: "deepseek", modelKey: "deepseek-flash", currency: "CNY",
                meteringMode: "CACHE_INPUT_OUTPUT", tokensPerUnit: 1000000, timeZone: "Asia/Shanghai", effectiveAt: 0,
                hitPriceUnits: priceSlot === "PEAK" ? "4400000" : "2200000",
                missPriceUnits: priceSlot === "PEAK" ? "220000000" : "110000000",
                outputPriceUnits: priceSlot === "PEAK" ? "880000000" : "440000000",
            }))});
        check.equal(card.querySelector<HTMLAnchorElement>("a").href, "https://ld246.com/ai/recharge?expectedUserId=scope-test");
        check.ok(card.textContent.includes("¥9.99"));
        check.ok(card.scrollWidth <= card.clientWidth + 1);
        check.equal(calls.filter(action => action === "prepare").length, 0);
        card.querySelector<HTMLButtonElement>('[data-wallet="prices"]').click();
        check.ok(dialog.element.textContent.includes("¥0.022"));
        check.ok(dialog.element.textContent.includes("¥0.044"));
        check.ok(dialog.element.textContent.includes("09:00–12:00") && dialog.element.textContent.includes("14:00–18:00"));
        check.ok(dialog.element.textContent.includes("Holidays and makeup workdays follow the same day-of-week rule"));
        check.ok(dialog.element.scrollWidth <= dialog.element.clientWidth + 1);
        dialog.destroy();
        const use = card.querySelector<HTMLButtonElement>('[data-wallet="usage"]');
        if (theme === "dark") check.ok(use.getBoundingClientRect().height >= 44);
        use.click();
        await new Promise(resolve => setTimeout(resolve, 0));
        const table = dialog.element.querySelector("table");
        check.equal(table.querySelectorAll("tbody tr").length, 3);
        check.equal(table.querySelector("tbody tr:last-child td:last-child").textContent, "—");
        check.ok(dialog.element.textContent.includes("9,250"));
        check.ok(dialog.element.textContent.includes("¥0.03"));
        check.ok(dialog.element.textContent.includes("¥24.01"));
        check.ok(dialog.element.scrollWidth <= dialog.element.clientWidth + 1);
        dialog.destroy();
        dispatch({...baseline, accountStatus: 2, hasAIHistory: true});
        check.equal(card.childElementCount, 0);
        check.equal(history.classList.contains("fn__none"), false);
        history.querySelector("button").click();
        await new Promise(resolve => setTimeout(resolve, 0));
        const billsDialog = dialog;
        check.ok(dialog.element.textContent.includes("¥15.00") && dialog.element.textContent.includes("¥12.00"));
        check.equal(dialog.element.textContent.split(languages.aiBuiltinPaymentWindowExpired).length - 1, 1);
        check.equal(dialog.element.textContent.split(languages.aiBuiltinPending).length - 1, 2);
        dialog.element.querySelector<HTMLButtonElement>('[data-wallet-order="R-0012"]').click();
        await new Promise(resolve => setTimeout(resolve, 0));
        check.ok(dialog.element.textContent.includes(languages.aiBuiltinPaymentWindowExpired));
        dialog.destroy();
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
    const expectedCalls = ["getUsage", "listRechargeBills", "getRecharge", "getRecharge"];
    check.deepEqual(calls, [...expectedCalls, ...expectedCalls]);
    return "Managed AI desktop/mobile fixture checks passed";
};

test("managed AI draws read-only wallet and usage states at desktop and 320px mobile widths", {timeout: 60000}, async () => {
    const compile = (file: string) => transpileModule(readFileSync(file, "utf8"), {
        compilerOptions: {module: ModuleKind.CommonJS, target: ScriptTarget.ES2022},
    }).outputText;
    const sources = {
        wallet: compile("src/config/tabs/ai/builtinAIWallet.ts"),
        money: compile("src/ai/builtinMoney.ts"),
        escape: compile("src/util/escape.ts"),
        desktop: sass.compile("src/assets/scss/base.scss", {logger: sass.Logger.silent}).css,
        mobile: sass.compile("src/assets/scss/mobile.scss", {logger: sass.Logger.silent}).css,
        daylight: readFileSync("appearance/themes/daylight/theme.css", "utf8"),
        midnight: readFileSync("appearance/themes/midnight/theme.css", "utf8"),
    };
    const languages = JSON.parse(readFileSync("appearance/langs/en.json", "utf8"));
    const temporary = mkdtempSync(path.join(tmpdir(), "siyuan-ai-wallet-"));
    try {
        const script = path.join(temporary, "run.cjs");
        const page = `const __name = value => value; (${browserCases.toString()})(${JSON.stringify(sources)}, ${JSON.stringify(languages)})`;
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
