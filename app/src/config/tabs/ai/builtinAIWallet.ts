import {
    getBuiltinAIAccount,
    getBuiltinAISession,
    refreshBuiltinAIAccount,
    requestBuiltinAI,
    subscribeBuiltinAIAccount,
} from "../../../ai/builtinAccount";
import type {AIBuiltinAccount, AIBuiltinGrantBill, AIBuiltinRecharge, AIBuiltinUsage} from "../../../types/api";
import {formatBuiltinAIMoney} from "../../../ai/builtinMoney";
import {testBuiltinAIModel} from "../../../ai/builtinModelTest";
import {BuiltinAISendCancelled} from "../../../ai/builtinDisclosure";
import {getBuiltinAIModels} from "../../../ai/builtinSelection";
import {getPendingBuiltinAIRequests, lookupBuiltinAIRequest} from "../../../ai/builtinPending";
import {AdaptiveDialog} from "../../../dialog/adaptiveDialog";
import {showMessage} from "../../../dialog/message";
import {isInIOS} from "../../../protyle/util/compatibility";
import {escapeHtmlTextAndAttr as escape} from "../../../util/escape";
import {openBuiltinAIAppStoreRecharge} from "../../../util/iOSPurchase";

const money = (units: string | null | undefined, exact = false) => units == null ? "—" : formatBuiltinAIMoney(units, exact);
const moneyHTML = (units: string | null | undefined) => {
    const display = money(units);
    const exact = escape(money(units, true));
    return `<span title="${exact}">${escape(display)}${display.includes("<") ? ` <small class="ft__secondary">(${exact})</small>` : ""}</span>`;
};
const control = (action: string, label: string, modifier = "outline") =>
    `<button type="button" class="b3-button b3-button--${modifier} b3-button--touch" data-wallet="${action}">${escape(label)}</button>`;

const purchaseControl = (account: AIBuiltinAccount | undefined) => {
    const channel = account?.channels?.find(item => item.enabled && item.paymentChannel === (isInIOS() ? "appstore" : "alipay"));
    if (account?.accountStatus !== 1 || !channel) {
        return "";
    }
    const label = window.siyuan.languages.aiBuiltinRecharge;
    if (channel.paymentChannel === "appstore") {
        return channel.productId ? control("appstore", label) : "";
    }
    const snapshot = getBuiltinAIAccount();
    const userId = window.siyuan.user?.userId;
    if (!userId || snapshot?.session !== getBuiltinAISession() || snapshot.account !== account) return "";
    const url = new URL("https://ld246.com/ai/recharge");
    url.searchParams.set("expectedUserId", userId);
    return `<a class="b3-button b3-button--outline b3-button--touch" href="${escape(url.toString())}" target="_blank" rel="noopener">${escape(label)}</a>`;
};

const localDate = (instant: number) => new Intl.DateTimeFormat(undefined, {
    timeZone: "Asia/Shanghai", dateStyle: "medium", timeStyle: "short",
}).format(instant);

const textAmount = (bill: AIBuiltinRecharge) => bill.paidAmount && bill.paidCurrency
    ? (bill.paidCurrency === "CNY" ? "¥" : bill.paidCurrency + " ") + bill.paidAmount : "—";

const statusText = (bill: AIBuiltinRecharge) => {
    const lang = window.siyuan.languages;
    const state = bill.orderState;
    if (state === "PENDING" && bill.paymentChannel === "alipay" &&
        bill.alipayPayDeadlineAt != null && Date.now() >= bill.alipayPayDeadlineAt) {
        return lang.aiBuiltinPaymentWindowExpired;
    }
    const names: Record<string, string> = {CREDITED: lang.aiBuiltinCredited, PAID_UNCREDITED: lang.aiBuiltinUncredited, PENDING: lang.aiBuiltinPending, CLOSED: lang.close};
    return names[state] || state;
};

const channelText = (channel: AIBuiltinRecharge["paymentChannel"]) =>
    channel === "appstore" ? window.siyuan.languages.aiBuiltinAppStore : channel === "alipay" ? window.siyuan.languages.aiBuiltinAlipay : channel;

const grantText = (reason: AIBuiltinGrantBill["grantReason"]) => {
    const lang = window.siyuan.languages;
    const sources: Record<string, string> = {
        ANNUAL_FIRST: lang.aiBuiltinAnnualFirst, ANNUAL_RENEWAL: lang.aiBuiltinAnnualRenewal, ANNUAL_CURRENT: lang.aiBuiltinAnnualCurrent,
        ONE_TIME_FEATURE: lang.onepay, LEGACY_LIFETIME: lang.aiBuiltinLifetime,
    };
    return sources[reason] || reason;
};

const metric = (label: string, value: string) => `<div class="config-ai-wallet__metric"><span class="b3-label__text">${escape(label)}</span><strong>${value}</strong></div>`;
const walletBody = '<div class="b3-dialog__content config-ai-wallet"></div>';
const closeOnAccountChange = (dialog: AdaptiveDialog) => {
    const session = getBuiltinAISession();
    return subscribeBuiltinAIAccount(() => {
        if (session !== getBuiltinAISession()) {
            dialog.element.querySelector(".config-ai-wallet")?.replaceChildren();
            dialog.invalidate();
        }
    });
};

const makeWalletDialog = (title: string, cleanup?: () => void) => {
    const dialog = new AdaptiveDialog({
        title: escape(title),
        content: walletBody,
        width: "min(760px, calc(100vw - 24px))",
        destroyCallback: () => { closeListener?.(); cleanup?.(); },
    });
    const closeListener = closeOnAccountChange(dialog);
    return {dialog, body: dialog.element.querySelector<HTMLElement>(".config-ai-wallet")};
};

const renderKeyboardError = (host: HTMLElement, retry: () => void, message?: string) => {
    const lang = window.siyuan.languages;
    host.innerHTML = `<p role="status">${escape(message || lang.aiBuiltinReadFailed)}</p>${control("retry", lang.retry)}`;
    host.querySelector<HTMLButtonElement>("[data-wallet=retry]").onclick = retry;
};

export const showBuiltinAIRecharge = (account: AIBuiltinAccount) => {
    const channel = account.channels?.find(item => item.enabled && item.paymentChannel === "appstore");
    if (account.accountStatus === 1 && isInIOS() && channel?.productId && channel.orderAmountFen != null) {
        openBuiltinAIAppStoreRecharge(channel.productId, String(BigInt(channel.orderAmountFen) * 1000000n));
    }
};

export const showBuiltinAIInsufficientFunds = async () => {
    const session = getBuiltinAISession();
    await refreshBuiltinAIAccount();
    const account = getBuiltinAIAccount()?.account;
    if (!session || session !== getBuiltinAISession() || account?.accountStatus !== 1 ||
        !account.availableUnits || BigInt(account.availableUnits) > 0n) return;
    const lang = window.siyuan.languages;
    const {body} = makeWalletDialog(lang.aiBuiltinRecharge);
    body.innerHTML = `<div class="config-ai-wallet__metrics">
${metric(lang.aiBuiltinBalance, moneyHTML(account.availableUnits))}
${account.debtUnits && BigInt(account.debtUnits) > 0n ? metric(lang.aiBuiltinDebt, moneyHTML(account.debtUnits)) : ""}
</div><div class="config-ai-wallet__actions">${purchaseControl(account)}</div>`;
    const appStore = body.querySelector<HTMLButtonElement>('[data-wallet="appstore"]');
    if (appStore) appStore.onclick = () => showBuiltinAIRecharge(account);
};

const showPrices = (account: AIBuiltinAccount, body: HTMLElement) => {
    const lang = window.siyuan.languages;
    const pricesByModel = new Map<string, NonNullable<AIBuiltinAccount["prices"]>>();
    for (const price of account.prices || []) {
        const key = `${price.providerKey}/${price.modelKey}`;
        const prices = pricesByModel.get(key) || [];
        prices.push(price);
        pricesByModel.set(key, prices);
    }
    const groups = [...pricesByModel.values()].map(prices => {
        const {providerKey, modelKey} = prices[0];
        const model = account.models?.find(item => item.providerKey === providerKey && item.modelKey === modelKey);
        return `<section class="config-ai-wallet">
<h3 class="config-item__main">${escape(model?.name || modelKey)}</h3>
<div class="config-ai-wallet__table b3-typography"><table>
<thead><tr><th scope="col"></th><th scope="col">${escape(lang.aiBuiltinCacheHit)}</th>
<th scope="col">${escape(lang.aiBuiltinCacheMiss)}</th><th scope="col">${escape(lang.aiBuiltinOutput)}</th></tr></thead>
<tbody>${prices.map(price => `<tr><th scope="row">${escape(price.priceSlot === "PEAK" ? lang.aiBuiltinPeak : lang.aiBuiltinOffPeak)}</th>
<td>${escape(money(price.hitPriceUnits, true))}</td><td>${escape(money(price.missPriceUnits, true))}</td>
<td>${escape(money(price.outputPriceUnits, true))}</td></tr>`).join("")}</tbody>
</table></div></section>`;
    }).join("");
    body.innerHTML = `${groups || escape(lang.empty)}<div class="b3-label__text">${escape(lang.aiBuiltinPriceBasis)}</div>`;
};

const showPending = () => {
    const lang = window.siyuan.languages;
    const {dialog, body} = makeWalletDialog(lang.aiBuiltinPending);
    const refresh = async () => {
        body.textContent = lang.loading;
        const keys = getPendingBuiltinAIRequests();
        const rows = await Promise.allSettled(keys.map(lookupBuiltinAIRequest));
        if (!dialog.element.isConnected) return;
        body.innerHTML = rows.flatMap((result, index) => {
            if (result.status === "rejected") {
                return [`<p>${escape(keys[index])} · ${escape(lang.aiBuiltinReadFailed)}</p>`];
            }
            const state = result.value;
            return state ? [`<p>${escape(state.requestId)} · ${escape(state.terminal ? lang.aiBuiltinCharged : lang.aiBuiltinPending)} ${moneyHTML(state.chargedUnits)}</p>`] : [];
        }).join("") || `<p>${escape(lang.empty)}</p>`;
        body.insertAdjacentHTML("beforeend", control("reload", lang.refresh));
        body.querySelector<HTMLButtonElement>("[data-wallet=reload]").onclick = () => void refresh();
    };
    void refresh();
};

const billDetail = (id: string) => {
    const lang = window.siyuan.languages;
    const {dialog, body} = makeWalletDialog(lang.aiBuiltinRechargeBills);
    const render = async () => {
        body.textContent = lang.loading;
        try {
            const bill = await requestBuiltinAI("getRecharge", {id});
            if (!dialog.element.isConnected) return;
            body.innerHTML = `<h3 class="config-title">${escape(channelText(bill.paymentChannel))} · ${escape(statusText(bill))}</h3>
<div class="config-items"><div class="b3-label config-item config-ai-wallet__metrics">${[
                metric(lang.aiBuiltinPaid, escape(textAmount(bill))),
                metric(lang.aiBuiltinOrderFace, moneyHTML(String(BigInt(bill.orderAmountFen) * 1000000n))),
                metric(lang.aiBuiltinCreditedAmount, moneyHTML(bill.creditedUnits)),
                ...(bill.availableAfterCreditUnits == null ? [] : [
                    metric(lang.aiBuiltinDebtRepaid, moneyHTML(bill.debtRepaidAtCreditUnits)),
                    metric(lang.aiBuiltinAfterCredit, moneyHTML(bill.availableAfterCreditUnits)),
                ]),
            ].join("")}</div>
<div class="b3-label config-item"><div class="config-item__main">${escape(bill.id)}</div>
<div class="b3-label__text">${escape(localDate(bill.paidAt || bill.createdAt))}</div></div>
</div>`;
        } catch {
            if (dialog.element.isConnected) renderKeyboardError(body, () => void render());
        }
    };
    void render();
};

export const showBuiltinAIBills = (host?: HTMLElement) => {
    const lang = window.siyuan.languages;
    const refresh = () => { if (!document.hidden) void load(); };
    const body = host || makeWalletDialog(lang.aiBuiltinBills, () => document.removeEventListener("visibilitychange", refresh)).body;
    body.innerHTML = `<div class="config-ai-wallet__actions">
${control("recharge", lang.aiBuiltinRechargeBills)}${control("grants", lang.aiBuiltinGrantBills)}
</div><div data-wallet-list class="config-ai-wallet__table b3-typography"></div><div data-wallet-more></div>`;
    const list = body.querySelector<HTMLElement>("[data-wallet-list]");
    const footer = body.querySelector<HTMLElement>("[data-wallet-more]");
    let active: "recharge" | "grants" = "recharge";
    let generation = 0;
    let cursor: string;
    const load = async (append = false) => {
        const request = ++generation;
        body.querySelectorAll<HTMLButtonElement>("button[data-wallet=recharge], button[data-wallet=grants]").forEach(button => {
            const selected = button.dataset.wallet === active;
            button.setAttribute("aria-pressed", String(selected));
            button.classList.toggle("b3-button--outline", selected);
            button.classList.toggle("b3-button--text", !selected);
        });
        if (!append) list.innerHTML = `<div class="b3-label config-item" role="status">${escape(lang.loading)}</div>`;
        footer.textContent = "";
        try {
            const page = await requestBuiltinAI(
                active === "recharge" ? "listRechargeBills" : "listGrantBills", append ? {cursor} : {});
            if (request !== generation || !body.isConnected) return;
            const headings = active === "recharge" ? [
                lang.aiBuiltinRechargeBills, lang.aiBuiltinStatus, lang.aiBuiltinPaid, lang.aiBuiltinCreditedAmount, lang.type, lang.date,
            ] : [lang.type, lang.aiBuiltinStatus, lang.aiBuiltinGranted, lang.aiBuiltinRemaining, lang.date];
            const pageHTML = (page.items || []).map(item => "orderState" in item
                ? `<tr><th scope="row"><button type="button" class="b3-button b3-button--text b3-button--touch" data-wallet-order="${escape(item.id)}">${escape(item.id)}</button></th>
<td>${escape(statusText(item))}</td><td>${escape(textAmount(item))}</td>
<td>${moneyHTML(item.orderState === "CREDITED" ? item.creditedUnits : null)}</td>
<td>${escape(channelText(item.paymentChannel))}</td><td>${escape(localDate(item.paidAt || item.createdAt))}</td></tr>`
                : `<tr><th scope="row">${escape(grantText(item.grantReason))}</th>
<td>${escape(BigInt(item.remainingUnits) === 0n ? lang.aiBuiltinExhausted : lang.enable)}</td>
<td>${moneyHTML(item.grantedUnits)}</td><td>${moneyHTML(item.remainingUnits)}</td>
<td>${escape(localDate(item.createdAt))}</td></tr>`).join("");
            if (append) {
                list.querySelector("tbody")?.insertAdjacentHTML("beforeend", pageHTML);
            } else {
                list.innerHTML = pageHTML ? `<table><thead><tr>${headings.map(label => `<th scope="col">${escape(label)}</th>`).join("")}
</tr></thead><tbody>${pageHTML}</tbody></table>` : `<div class="b3-label config-item">${escape(lang.empty)}</div>`;
            }
            cursor = page.nextCursor;
            if (cursor) footer.innerHTML = control("more", lang.more);
        } catch {
            if (request === generation && body.isConnected) {
                renderKeyboardError(append ? footer : list, () => void load(append));
            }
        }
    };
    body.addEventListener("click", event => {
        const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button");
        const name = button?.dataset.wallet;
        if (name === "recharge" || name === "grants") {
            active = name;
            void load();
        } else if (name === "more") {
            void load(true);
        } else if (button?.dataset.walletOrder) {
            billDetail(button.dataset.walletOrder);
        }
    });
    if (!host) document.addEventListener("visibilitychange", refresh);
    void load();
};

const usageChart = (label: string, days: AIBuiltinUsage["daily"], value: (day: AIBuiltinUsage["daily"][number]) => bigint | null,
                    format: (amount: bigint | null) => string) => {
    const amounts = days.map(value);
    const max = amounts.reduce((max, amount) => amount != null && amount > max ? amount : max, 0n);
    return `<section class="config-items b3-label config-item">
<h4 class="config-item__main">${escape(label)}</h4>
<div aria-hidden="true">
<div class="config-ai-wallet__chart">
${days.map((day, index) => {
        const amount = amounts[index];
        const height = max > 0n && amount != null ? Number(amount * 10000n / max) / 100 : 0;
        return `<span class="config-ai-wallet__bar" title="${escape(day.day)} · ${escape(format(amount))}" style="--ai-usage-height: ${height}%"></span>`;
    }).join("")}
</div>
<div class="config-ai-wallet__chart-dates b3-label__text"><span>${escape(days[0]?.day.slice(5) || "")}</span>
${days.length > 1 ? `<span>${escape(days.at(-1).day.slice(5))}</span>` : ""}</div>
</div></section>`;
};

const showUsage = (account: AIBuiltinAccount, body: HTMLElement) => {
    const lang = window.siyuan.languages;
    const ranges = [
        ["month", lang.aiBuiltinMonth], ["today", lang.calendarToday], ["yesterday", lang.aiBuiltinYesterday],
        ["7d", lang.aiBuiltinWeek], ["30d", lang.aiBuiltin30Days], ["lastMonth", lang.aiBuiltinLastMonth], ["custom", lang.aiBuiltinCustom],
    ];
    const models = account.models || [];
    body.innerHTML = `<div class="config-ai-wallet__usage-overview" data-wallet-usage-overview></div>
<div class="config-items"><div class="b3-label config-item config-ai-wallet__actions">
<select class="b3-select" aria-label="${escape(lang.date)}" data-wallet-range>${ranges.map(([range, label]) => `<option value="${range}">${escape(label)}</option>`).join("")}</select>
${models.length > 1 ? `<select class="b3-select" aria-label="${escape(lang.apiModel)}" data-wallet-model><option value="">${escape(lang.all)}</option>
${models.map((model, index) => `<option value="${index}">${escape(model.name)}</option>`).join("")}</select>` : ""}
${control("reload", lang.refresh, "text")} <span class="b3-label__text">UTC+8</span>
</div>
<div class="b3-label config-item config-ai-wallet__actions fn__none" data-wallet-dates>
<label>${escape(lang.startDate)} <input class="b3-text-field" type="date" data-wallet-from></label>
<label>${escape(lang.endDate)} <input class="b3-text-field" type="date" data-wallet-to></label>
</div></div>
<div class="config-ai-wallet" data-wallet-result></div>`;
    const range = body.querySelector<HTMLSelectElement>("[data-wallet-range]");
    const modelFilter = body.querySelector<HTMLSelectElement>("[data-wallet-model]");
    const from = body.querySelector<HTMLInputElement>("[data-wallet-from]");
    const to = body.querySelector<HTMLInputElement>("[data-wallet-to]");
    const overview = body.querySelector<HTMLElement>("[data-wallet-usage-overview]");
    const result = body.querySelector<HTMLElement>("[data-wallet-result]");
    let generation = 0;
    let inFlight: {key: string; promise: Promise<AIBuiltinUsage>};
    const load = async () => {
        const request = ++generation;
        const custom = range.value === "custom";
        body.querySelector("[data-wallet-dates]").classList.toggle("fn__none", !custom);
        if (custom && (!from.value || !to.value)) return;
        const model = modelFilter?.value ? models[Number(modelFilter.value)] : undefined;
        const input = {
            range: range.value,
            ...(custom ? {from: from.value, to: to.value} : {}),
            ...(model ? {providerKey: model.providerKey, modelKey: model.modelKey} : {}),
        };
        const key = JSON.stringify(input);
        if (inFlight?.key !== key) {
            const pending = {key, promise: requestBuiltinAI("getUsage", input)};
            inFlight = pending;
            const clear = () => { if (inFlight === pending) inFlight = undefined; };
            void pending.promise.then(clear, clear);
        }
        result.textContent = lang.loading;
        try {
            const usage = await inFlight.promise;
            if (request !== generation || !body.isConnected) return;
            const count = (value: number | null) => value == null ? "—" : value.toLocaleString();
            const {period} = usage;
            const daily = usage.daily || [];
            const name = model?.name || (models.length === 1 && models[0].name) || lang.aiBuiltinDailyUsage;
            const cards = (metrics: string[]) => metrics.map(html => `<div class="config-items b3-label config-item">${html}</div>`).join("");
            const formatCount = (amount: bigint | null) => amount == null ? "—" : amount.toLocaleString();
            overview.innerHTML = cards([
                metric(lang.aiBuiltinBalance, moneyHTML(usage.availableUnits)),
                metric(lang.aiBuiltinLifetimeCharged, moneyHTML(usage.lifetimeChargedUnits)),
            ]);
            result.innerHTML = `<div class="config-ai-wallet__usage-overview">
${cards([
                metric(lang.aiBuiltinCharged, moneyHTML(period.chargedUnits)),
                metric(lang.aiBuiltinRequestCount, escape(count(period.requestCount))),
                metric(lang.aiBuiltinVerifiedTokens, escape(count(period.totalTokens))),
            ])}</div>
${usageChart(lang.aiBuiltinCharged, daily, day => BigInt(day.chargedUnits), amount => money(amount?.toString(), true))}
<div class="config-ai-wallet__usage-overview">
${usageChart(lang.aiBuiltinRequestCount, daily, day => BigInt(day.requestCount), formatCount)}
${usageChart(lang.aiBuiltinVerifiedTokens, daily, day => day.totalTokens == null ? null : BigInt(day.totalTokens), formatCount)}
</div>
<details class="config-items">
<summary class="b3-label config-item fn__pointer">${escape(lang.aiBuiltinDailyUsage)}</summary>
<div class="b3-label config-item">
<div class="b3-label__text">${escape(name)} · ${escape(period.from)} – ${escape(period.to)}</div>
<div class="config-ai-wallet__metrics">
${metric(lang.aiBuiltinGiftDeducted, moneyHTML(period.giftChargedUnits))}
${metric(lang.aiBuiltinCashDeducted, moneyHTML(period.cashChargedUnits))}
${metric(lang.aiBuiltinDebt, moneyHTML(period.debtIncurredUnits))}
</div>
<div class="config-ai-wallet__table b3-typography"><table>
<thead><tr><th scope="col">${escape(lang.date)}</th><th scope="col">${escape(lang.aiBuiltinCharged)}</th>
<th scope="col">${escape(lang.aiBuiltinRequestCount)}</th><th scope="col">${escape(lang.aiBuiltinVerifiedTokens)}</th></tr></thead>
<tbody>${daily.map(day => `<tr><th scope="row">${escape(day.day)}</th><td>${moneyHTML(day.chargedUnits)}</td>
<td>${escape(count(day.requestCount))}</td><td>${escape(count(day.totalTokens))}</td></tr>`).join("")}</tbody>
</table></div><div class="b3-label__text">${escape(lang.aiBuiltinUnknownTokens)}</div>
</div></details>`;
        } catch {
            if (request === generation && body.isConnected) {
                renderKeyboardError(result, () => void load());
            }
        }
    };
    body.addEventListener("change", () => void load());
    body.querySelector<HTMLButtonElement>('[data-wallet="reload"]').onclick = () => void load();
    void load();
};

export const mountBuiltinAIWalletCard = (
    host: HTMLElement,
    onUpdate: () => void,
    openDetails: (onBack: () => void) => {body: HTMLElement; close: () => void},
) => {
    const lang = window.siyuan.languages;
    let detail: ReturnType<typeof openDetails>;
    let openedSession: ReturnType<typeof getBuiltinAISession>;
    const closeDetails = (restoreFocus = false) => {
        const current = detail;
        detail = undefined;
        if (current?.body.isConnected) {
            if (!restoreFocus) current.body.replaceChildren();
            current.close();
        }
        if (restoreFocus) host.querySelector<HTMLElement>("[data-wallet-provider]")?.focus({preventScroll: true});
    };
    const renderDetails = () => {
        const snapshot = getBuiltinAIAccount();
        const account = snapshot?.account;
        if (!detail?.body.isConnected || account?.accountStatus !== 1) return;
        const overview = detail.body.querySelector<HTMLElement>("[data-wallet-overview]");
        overview.innerHTML = `
<div class="b3-label config-item config-ai-wallet__overview">
<div>
<div class="config-item__main">${escape(lang.aiBuiltinBalance)}</div>
<div class="config-ai-wallet__balance">${moneyHTML(snapshot.failed ? null : account.availableUnits)}</div>
<div class="b3-label__text">${escape(account.debtUnits && BigInt(account.debtUnits) > 0n ? lang.aiBuiltinDebt : lang.aiBuiltinGiftFirst)}</div>
</div>
<div class="config-ai-wallet__actions">
${snapshot.failed ? control("retry", lang.retry) : ""}
${purchaseControl(account)}
${account.models?.length && getBuiltinAIModels().length ? control("test", lang.testConnection, "text") : ""}
${getPendingBuiltinAIRequests().length ? control("pending", lang.aiBuiltinPending) : ""}
</div></div>`;
    };
    const observer = new MutationObserver(() => {
        if (!host.isConnected) {
            closeDetails();
            unsubscribe();
            observer.disconnect();
        }
    });
    observer.observe(document.body, {childList: true, subtree: true});
    const unsubscribe = subscribeBuiltinAIAccount(() => {
        const snapshot = getBuiltinAIAccount();
        if (snapshot?.account?.accountStatus === 1) {
            if (!host.firstElementChild) host.innerHTML = `<div class="b3-card config-ai-wallet__card" role="button" tabindex="0" data-wallet-provider>
<div class="b3-card__img"><img src="/stage/icon.png" alt=""></div>
<div class="fn__flex-1 fn__flex-column">
    <div class="b3-card__info b3-card__info--left fn__flex-1">
        <div class="fn__ellipsis config-name">${escape(lang.aiBuiltinProvider)}</div>
        <div class="b3-card__desc">${escape(lang.aiBuiltinMetered)}</div>
    </div>
</div>
<div class="b3-card__actions b3-card__actions--right" aria-hidden="true">
    <span class="block__icon block__icon--show"><svg><use xlink:href="#iconRight"></use></svg></span>
</div>
</div>`;
        } else {
            host.replaceChildren();
        }
        if (snapshot?.account?.accountStatus !== 1 || snapshot.session !== openedSession) closeDetails();
        else renderDetails();
        onUpdate();
    });
    const handleDetailClick = (event: MouseEvent) => {
        const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-wallet]");
        const account = getBuiltinAIAccount()?.account;
        if (!button || account?.accountStatus !== 1) return;
        switch (button.dataset.wallet) {
            case "retry": void refreshBuiltinAIAccount(); break;
            case "appstore": showBuiltinAIRecharge(account); break;
            case "pending": showPending(); break;
            case "test": {
                const model = getBuiltinAIModels()[0];
                const session = getBuiltinAISession();
                if (!model || button.disabled) break;
                button.disabled = true;
                void testBuiltinAIModel(model.id).then(state => {
                    if (state && session === getBuiltinAISession() && state.billingState !== "WAIVED") {
                        showMessage(state.terminal ? lang.testConnectionSuccess : lang.aiBuiltinPending);
                    }
                }, (error: Error) => {
                    if (error.message === "INSUFFICIENT_FUNDS" && session === getBuiltinAISession()) {
                        void showBuiltinAIInsufficientFunds();
                    } else if (!(error instanceof BuiltinAISendCancelled) && session === getBuiltinAISession()) {
                        showMessage(error.message);
                    }
                }).finally(() => { button.disabled = false; });
                break;
            }
        }
    };
    const showDetails = () => {
        const snapshot = getBuiltinAIAccount();
        if (snapshot?.account?.accountStatus !== 1 || detail?.body.isConnected) return;
        openedSession = snapshot.session;
        detail = openDetails(() => closeDetails(true));
        const panels = [["prices", lang.aiBuiltinPrices], ["usage", lang.aiBuiltinUsage], ["bills", lang.aiBuiltinBills]];
        detail.body.innerHTML = `<div class="config-ai-wallet__sections">
<div>
<h2 class="config-item__main">${escape(lang.aiBuiltinProvider)}</h2>
<div class="config-items" data-wallet-overview></div>
</div>${panels.map(([type, label]) => `<details class="config-items" data-wallet-section="${type}">
<summary class="b3-label config-item fn__pointer">${escape(label)}</summary>
<div class="b3-label config-item config-ai-wallet"></div></details>`).join("")}</div>`;
        detail.body.querySelectorAll<HTMLDetailsElement>("[data-wallet-section]").forEach(section => {
            const content = section.querySelector<HTMLElement>(".config-ai-wallet");
            section.addEventListener("toggle", () => {
                const account = getBuiltinAIAccount()?.account;
                if (!section.open || content.childNodes.length || account?.accountStatus !== 1 || openedSession !== getBuiltinAISession()) return;
                switch (section.dataset.walletSection) {
                    case "prices": showPrices(account, content); break;
                    case "usage": showUsage(account, content); break;
                    case "bills": showBuiltinAIBills(content); break;
                }
            });
        });
        detail.body.addEventListener("click", handleDetailClick);
        renderDetails();
    };
    host.addEventListener("click", event => {
        if ((event.target as HTMLElement).closest("[data-wallet-provider]")) showDetails();
    });
    host.addEventListener("keydown", event => {
        if ((event.key === "Enter" || event.key === " ") && (event.target as HTMLElement).matches("[data-wallet-provider]")) {
            event.preventDefault();
            showDetails();
        }
    });
};

export const mountBuiltinAIHistoryEntry = (root: HTMLElement) => {
    const entry = root.querySelector<HTMLButtonElement>("[data-builtin-ai-history]");
    if (!entry) return;
    const observer = new MutationObserver(() => {
        if (!entry.isConnected) {
            unsubscribe();
            observer.disconnect();
        }
    });
    const unsubscribe = subscribeBuiltinAIAccount(() => {
        const account = getBuiltinAIAccount()?.account;
        entry.parentElement.classList.toggle("fn__none", !account?.hasAIHistory);
    });
    observer.observe(document.body, {childList: true, subtree: true});
    entry.onclick = () => {
        if (getBuiltinAIAccount()?.account?.hasAIHistory) showBuiltinAIBills();
    };
};
