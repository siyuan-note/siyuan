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

const metric = (label: string, value: string) => `<div class="config-ai-wallet__metric"><span class="ft__secondary">${escape(label)}</span><strong>${value}</strong></div>`;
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

const showPrices = (account: AIBuiltinAccount) => {
    const lang = window.siyuan.languages;
    const {body} = makeWalletDialog(lang.aiBuiltinPrices);
    body.innerHTML = `<p class="ft__secondary">${escape(lang.aiBuiltinPriceBasis)}</p>
<div class="config-ai-wallet__list">${(account.prices || []).map(price => {
        const model = account.models?.find(item => item.providerKey === price.providerKey && item.modelKey === price.modelKey);
        return `<section><strong>${escape(model?.name || price.modelKey)}</strong>
<div>${escape(price.priceSlot === "PEAK" ? lang.aiBuiltinPeak : lang.aiBuiltinOffPeak)}</div>
<div class="config-ai-wallet__metrics">${[
            metric(lang.aiBuiltinCacheHit, escape(money(price.hitPriceUnits, true))),
            metric(lang.aiBuiltinCacheMiss, escape(money(price.missPriceUnits, true))),
            metric(lang.aiBuiltinOutput, escape(money(price.outputPriceUnits, true))),
        ].join("")}</div></section>`;
    }).join("") || escape(lang.empty)}</div>`;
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
            body.innerHTML = `<h3>${escape(channelText(bill.paymentChannel))} · ${escape(statusText(bill))}</h3>
<div class="config-ai-wallet__metrics">${[
                metric(lang.aiBuiltinPaid, escape(textAmount(bill))),
                metric(lang.aiBuiltinOrderFace, moneyHTML(String(BigInt(bill.orderAmountFen) * 1000000n))),
                metric(lang.aiBuiltinCreditedAmount, moneyHTML(bill.creditedUnits)),
                ...(bill.availableAfterCreditUnits == null ? [] : [
                    metric(lang.aiBuiltinDebtRepaid, moneyHTML(bill.debtRepaidAtCreditUnits)),
                    metric(lang.aiBuiltinAfterCredit, moneyHTML(bill.availableAfterCreditUnits)),
                ]),
            ].join("")}</div>
<p>${escape(bill.id)} · ${escape(localDate(bill.paidAt || bill.createdAt))}</p>`;
        } catch {
            if (dialog.element.isConnected) renderKeyboardError(body, () => void render());
        }
    };
    void render();
};

export const showBuiltinAIBills = () => {
    const lang = window.siyuan.languages;
    const refresh = () => { if (!document.hidden) void load(); };
    const {dialog, body} = makeWalletDialog(lang.aiBuiltinBills, () => document.removeEventListener("visibilitychange", refresh));
    body.innerHTML = `<div class="config-ai-wallet__actions">
${control("recharge", lang.aiBuiltinRechargeBills)}${control("grants", lang.aiBuiltinGrantBills)}
</div><div data-wallet-list class="config-ai-wallet__list"></div><div data-wallet-more></div>`;
    const list = body.querySelector<HTMLElement>("[data-wallet-list]");
    const footer = body.querySelector<HTMLElement>("[data-wallet-more]");
    let active: "recharge" | "grants" = "recharge";
    let generation = 0;
    let cursor: string;
    const load = async (append = false) => {
        const request = ++generation;
        body.querySelectorAll<HTMLButtonElement>("button[data-wallet=recharge], button[data-wallet=grants]").forEach(button => {
            button.setAttribute("aria-pressed", String(button.dataset.wallet === active));
        });
        if (!append) list.textContent = lang.loading;
        footer.textContent = "";
        try {
            const page = await requestBuiltinAI(
                active === "recharge" ? "listRechargeBills" : "listGrantBills", append ? {cursor} : {});
            if (request !== generation || !dialog.element.isConnected) return;
            const pageHTML = (page.items || []).map(item => "orderState" in item
                ? `<section><button type="button" class="b3-button b3-button--text" data-wallet-order="${escape(item.id)}">${escape(item.id)}</button>
<div class="ft__secondary">${escape(localDate(item.paidAt || item.createdAt))} · ${escape(channelText(item.paymentChannel))}</div>
<div class="config-ai-wallet__metrics">${[
                    metric(lang.aiBuiltinPaid, escape(textAmount(item))),
                    metric(lang.aiBuiltinCreditedAmount, moneyHTML(item.orderState === "CREDITED" ? item.creditedUnits : null)),
                    metric(lang.aiBuiltinStatus, escape(statusText(item))),
                ].join("")}</div></section>`
                : `<section><strong>${escape(grantText(item.grantReason) || item.grantReason)}</strong>
<div class="ft__secondary">${escape(localDate(item.createdAt))}</div>
<div class="config-ai-wallet__metrics">${[
                    metric(lang.aiBuiltinGranted, moneyHTML(item.grantedUnits)),
                    metric(lang.aiBuiltinRemaining, moneyHTML(item.remainingUnits)),
                    metric(lang.aiBuiltinStatus, escape(BigInt(item.remainingUnits) === 0n ? lang.aiBuiltinExhausted : lang.enable)),
                ].join("")}</div></section>`).join("");
            if (append) {
                list.insertAdjacentHTML("beforeend", pageHTML);
            } else {
                list.innerHTML = pageHTML || escape(lang.empty);
            }
            cursor = page.nextCursor;
            if (cursor) footer.innerHTML = control("more", lang.more);
        } catch {
            if (request === generation && dialog.element.isConnected) {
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
    document.addEventListener("visibilitychange", refresh);
    void load();
};

const showUsage = (account: AIBuiltinAccount) => {
    const lang = window.siyuan.languages;
    const {dialog, body} = makeWalletDialog(lang.aiBuiltinUsage);
    const ranges = [
        ["month", lang.aiBuiltinMonth], ["today", lang.calendarToday], ["yesterday", lang.aiBuiltinYesterday],
        ["7d", lang.aiBuiltinWeek], ["30d", lang.aiBuiltin30Days], ["lastMonth", lang.aiBuiltinLastMonth], ["custom", lang.aiBuiltinCustom],
    ];
    const models = account.models || [];
    body.innerHTML = `<div class="config-ai-wallet__actions">
<select class="b3-select" aria-label="${escape(lang.calcResultRange)}" data-wallet-range>${ranges.map(([range, label]) => `<option value="${range}">${escape(label)}</option>`).join("")}</select>
${models.length > 1 ? `<select class="b3-select" aria-label="${escape(lang.apiModel)}" data-wallet-model><option value="">${escape(lang.all)}</option>
${models.map((model, index) => `<option value="${index}">${escape(model.name)}</option>`).join("")}</select>` : ""}
${control("reload", lang.refresh)} <span class="ft__secondary">UTC+8</span>
</div>
<div class="config-ai-wallet__actions fn__none" data-wallet-dates>
<label>${escape(lang.startDate)} <input class="b3-text-field" type="date" data-wallet-from></label>
<label>${escape(lang.endDate)} <input class="b3-text-field" type="date" data-wallet-to></label>
</div>
<div data-wallet-result></div>`;
    const range = body.querySelector<HTMLSelectElement>("[data-wallet-range]");
    const modelFilter = body.querySelector<HTMLSelectElement>("[data-wallet-model]");
    const from = body.querySelector<HTMLInputElement>("[data-wallet-from]");
    const to = body.querySelector<HTMLInputElement>("[data-wallet-to]");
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
            if (request !== generation || !dialog.element.isConnected) return;
            const count = (value: number | null) => value == null ? "—" : value.toLocaleString();
            const {period} = usage;
            const daily = usage.daily || [];
            const largest = daily.reduce((max, day) => BigInt(day.chargedUnits) > max ? BigInt(day.chargedUnits) : max, 1n);
            const name = model?.name || (models.length === 1 && models[0].name) || lang.aiBuiltinDailyUsage;
            result.innerHTML = `<div class="config-ai-wallet__metrics">
${metric(lang.aiBuiltinBalance, moneyHTML(usage.availableUnits))}
${metric(lang.aiBuiltinLifetimeCharged, moneyHTML(usage.lifetimeChargedUnits))}
</div>
<p>${escape(period.from)} – ${escape(period.to)}</p>
<div class="config-ai-wallet__metrics">
${metric(lang.aiBuiltinCharged, moneyHTML(period.chargedUnits))}
${metric(lang.aiBuiltinRequestCount, escape(count(period.requestCount)))}
${metric(lang.aiBuiltinVerifiedTokens, escape(count(period.totalTokens)))}
${metric(lang.aiBuiltinGiftDeducted, moneyHTML(period.giftChargedUnits))}
${metric(lang.aiBuiltinCashDeducted, moneyHTML(period.cashChargedUnits))}
${metric(lang.aiBuiltinDebt, moneyHTML(period.debtIncurredUnits))}
</div>
<h3>${escape(name)}</h3>
<div class="config-ai-wallet__table"><table>
<thead><tr><th scope="col">${escape(lang.date)}</th><th scope="col">${escape(lang.aiBuiltinCharged)}</th>
<th scope="col">${escape(lang.aiBuiltinRequestCount)}</th><th scope="col">${escape(lang.aiBuiltinVerifiedTokens)}</th></tr></thead>
<tbody>${daily.map(day => `<tr><th scope="row">${escape(day.day)}</th><td>${moneyHTML(day.chargedUnits)}
<meter aria-label="${escape(day.day)}" min="0" max="10000" value="${BigInt(day.chargedUnits) * 10000n / largest}"></meter></td>
<td>${escape(count(day.requestCount))}</td><td>${escape(count(day.totalTokens))}</td></tr>`).join("")}</tbody>
</table></div><p class="ft__secondary">${escape(lang.aiBuiltinUnknownTokens)}</p>`;
        } catch {
            if (request === generation && dialog.element.isConnected) {
                renderKeyboardError(result, () => void load());
            }
        }
    };
    body.addEventListener("change", () => void load());
    body.querySelector<HTMLButtonElement>('[data-wallet="reload"]').onclick = () => void load();
    void load();
};

export const mountBuiltinAIWalletCard = (host: HTMLElement, onUpdate: () => void) => {
    const lang = window.siyuan.languages;
    const observer = new MutationObserver(() => {
        if (!host.isConnected) {
            unsubscribe();
            observer.disconnect();
        }
    });
    observer.observe(document.body, {childList: true, subtree: true});
    const unsubscribe = subscribeBuiltinAIAccount(() => {
        const snapshot = getBuiltinAIAccount();
        const account = snapshot?.account;
        host.innerHTML = account?.accountStatus === 1 ? `<section class="b3-card config-ai-wallet config-ai-wallet__card">
<div class="config-ai-wallet__actions config-ai-wallet__heading">
<strong>${escape(lang.aiBuiltinProvider)}</strong><span class="ft__secondary">${escape(lang.aiBuiltinMetered)}</span>
${control("prices", lang.aiBuiltinPrices, "text")}
</div><div class="config-ai-wallet__actions">
${metric(lang.aiBuiltinBalance, moneyHTML(snapshot.failed ? null : account.availableUnits))}
${snapshot.failed ? control("retry", lang.retry) : ""}
${control("usage", lang.aiBuiltinUsage)}${control("bills", lang.aiBuiltinBills)}${purchaseControl(account)}
${account.models?.length && getBuiltinAIModels().length ? control("test", lang.testConnection, "text") : ""}
${getPendingBuiltinAIRequests().length ? control("pending", lang.aiBuiltinPending) : ""}
</div>
<div class="ft__secondary">${escape(account.debtUnits && BigInt(account.debtUnits) > 0n ? lang.aiBuiltinDebt : lang.aiBuiltinGiftFirst)}</div>
</section>` : "";
        onUpdate();
    });
    host.addEventListener("click", event => {
        const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-wallet]");
        const account = getBuiltinAIAccount()?.account;
        if (!button || account?.accountStatus !== 1) return;
        switch (button.dataset.wallet) {
            case "retry": void refreshBuiltinAIAccount(); break;
            case "prices": showPrices(account); break;
            case "usage": showUsage(account); break;
            case "bills": showBuiltinAIBills(); break;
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
