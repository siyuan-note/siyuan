import {showMessage} from "../dialog/message";
import {fetchPost} from "./fetch";
import {genUUID} from "./genID";
import {progressLoading} from "../dialog/progress";
import {AdaptiveDialog} from "../dialog/adaptiveDialog";
import {getBuiltinAISession, refreshBuiltinAIAccount, requestBuiltinAI} from "../ai/builtinAccount";
import {formatBuiltinAIMoney} from "../ai/builtinMoney";
import {escapeHtmlTextAndAttr as escape} from "./escape";
import type {AIBuiltinAppStoreOrder} from "../types/api";
import {CLOUD_USER_CHANGED_EVENT} from "../config/tabs/cloudUser";
import {isInIOS} from "../protyle/util/compatibility";

const AI_APP_STORE_EVENT = "siyuan-ai-appstore";

export const bindBuiltinAIAppStoreRecovery = () => {
    if (!isInIOS()) return;
    window.addEventListener(CLOUD_USER_CHANGED_EVENT, () => {
        if (getBuiltinAISession()) {
            window.webkit.messageHandlers.purchase.postMessage(JSON.stringify({type: "aiRestore"}));
        }
    });
    window.addEventListener(AI_APP_STORE_EVENT, (event: CustomEvent<AppStoreAIEvent>) => {
        if (event.detail.kind === "delivery" && getBuiltinAISession()) void refreshBuiltinAIAccount();
    });
};

export const processIOSPurchaseResponse = (code: number) => {
    progressLoading({
        code: 2,
        msg: ""
    });
    if (code === 0) {
        /// #if MOBILE
        document.querySelector("#modelMain").dispatchEvent(new CustomEvent("click", {
            detail: document.querySelector("#modelMain #refresh")
        }));
        /// #else
        document.querySelector("#configAccountMain #refresh")?.dispatchEvent(new Event("click"));
        /// #endif
    } else {
        // -1：Invalid cloud region 云端区域无效
        // -2：Server communication failed, need to retry 服务器通讯失败，需要重试
        // -3：Non-iOS device 非 iOS 设备
        // -4：Account not logged in 账号未登录
        // -5：Account status abnormal 账号状态异常
        // -6：Parameter error 参数错误
        // -7：AccountToken verification failed 校验 accountToken 失败
        // -8：Transaction verification failed 校验 transaction 失败
        // -9：Unknown product 未知的商品
        // -10：用户取消交易
        // -11：购买交易被挂起
        // -12：其他情况
        let message = "";
        switch (code) {
            case -1:
                message = "Invalid cloud region.";
                break;
            case -2:
                message = "Server communication failed, need to retry.";
                break;
            case -3:
                message = "Non-iOS device.";
                break;
            case -4:
                message = "Account not logged in.";
                break;
            case -5:
                message = "Account status abnormal.";
                break;
            case -6:
                message = "Parameter error.";
                break;
            case -7:
                message = "AccountToken verification failed.";
                break;
            case -8:
                message = "Transaction verification failed.";
                break;
            case -9:
                message = "Unknown product.";
                break;
            case -10:
                message = "User canceled the transaction.";
                break;
            case -11:
                message = "Purchase transaction was suspended.";
                break;
            case -12:
                message = "Purchase failed.";
                break;
        }
        showMessage(message, 0, "error");
    }
};

export const iOSPurchase = (productType: string) => {
    if (window.siyuan.user) {
        const previousUser = window.siyuan.user;
        fetchPost("/api/setting/getCloudUser", {
            token: previousUser.userToken,
        }, response => {
            if (response.code !== 0) {
                showMessage(response.msg);
                return;
            }
            if (previousUser.userSiYuanOneTimePayStatus !== response.data.userSiYuanOneTimePayStatus ||
                previousUser.userSiYuanProExpireTime !== response.data.userSiYuanProExpireTime ||
                previousUser.userSiYuanSubscriptionPlan !== response.data.userSiYuanSubscriptionPlan ||
                previousUser.userSiYuanSubscriptionType !== response.data.userSiYuanSubscriptionType ||
                previousUser.userSiYuanSubscriptionStatus !== response.data.userSiYuanSubscriptionStatus) {
                showMessage(window.siyuan.languages["_kernel"][19]);
                return;
            }
            window.siyuan.user = response.data;
            let productID;
            if (window.siyuan.config.cloudRegion === 0) {
                productID = productType === "function" ? "china00" : "china02";
            } else {
                productID = productType === "function" ? "00" : "02";
            }
            window.webkit.messageHandlers.purchase.postMessage(`${productID} ${genUUID().substring(0, 19)}${window.siyuan.config.cloudRegion}00${window.siyuan.user.userId.substring(0, 1)}-${window.siyuan.user.userId.substring(1)}`);
            progressLoading({
                code: 1,
                msg: ""
            });
        });
    } else {
        showMessage(window.siyuan.languages.needLogin);
    }
};

interface AppStoreAIEvent {
    kind: "product" | "unavailable" | "productUnavailable" | "delivery" | "cancelled" | "pending" | "failed" |
        "ready" | "unlaunched" | "retryableFailure" | "orderStatus";
    productId: string;
    price?: string;
    id?: string;
    canRetry?: "1" | "0";
    appAccountToken?: string;
    waitingForId?: string;
    waitingForToken?: string;
    orderState?: "CREDITED" | "PAID_UNCREDITED" | "CLOSED" | "PENDING" | "";
}

const appStoreTokenMatchesUser = (token: string | undefined, userId: string) =>
    token?.length === 36 && token[19] === "0" && token.slice(22).replaceAll("-", "") === userId;

export const openBuiltinAIAppStoreRecharge = (productId: string, units: string) => {
    const session = getBuiltinAISession();
    const user = window.siyuan.user;
    if (!session || !user) return;
    const lang = window.siyuan.languages;
    const bridge = window.webkit.messageHandlers.purchase;
    let price = "";
    let order: AIBuiltinAppStoreOrder;
    let orderToReview: Pick<AIBuiltinAppStoreOrder, "id" | "appAccountToken">;
    let requestKey: string;
    let disposed = false;
    let busy = false;
    let retryProduct = false;
    let handedOff = false;
    let waitingForToken: string;
    const completedWhilePreparing = new Map<string, AppStoreAIEvent>();
    const dialog = new AdaptiveDialog({
        titleIcon: "iconSparkles",
        title: escape(lang.aiBuiltinProvider),
        content: `<div class="b3-dialog__content config-ai-wallet">
<p>${escape(user.userName)} · ${escape(user.userId.slice(-4))}</p>
<p>${escape(lang.aiBuiltinOrderFace)} <strong>${escape(formatBuiltinAIMoney(units))}</strong></p>
<p role="status" data-recharge-status>${escape(lang.loading)}</p>
<p class="ft__secondary fn__none" data-recharge-review></p>
<p class="ft__secondary">${escape(lang.aiBuiltinPurchaseTerms)}</p>
<div class="config-ai-wallet__actions">
<button class="b3-button b3-button--touch" type="button" data-recharge-buy disabled></button>
<button class="b3-button b3-button--outline b3-button--touch fn__none" type="button" data-recharge-check>${escape(lang.refresh)}</button>
</div>
</div>`,
        width: "min(450px, calc(100vw - 24px))",
        destroyCallback: () => {
            disposed = true;
            window.removeEventListener(AI_APP_STORE_EVENT, receive);
            window.removeEventListener(CLOUD_USER_CHANGED_EVENT, validateSession);
        },
    });
    const buy = dialog.element.querySelector<HTMLButtonElement>("[data-recharge-buy]");
    const check = dialog.element.querySelector<HTMLButtonElement>("[data-recharge-check]");
    const status = dialog.element.querySelector<HTMLElement>("[data-recharge-status]");
    const review = dialog.element.querySelector<HTMLElement>("[data-recharge-review]");
    const clearOrder = () => {
        order = undefined;
        orderToReview = undefined;
        requestKey = undefined;
        handedOff = false;
        check.classList.add("fn__none");
        check.disabled = false;
        review.classList.add("fn__none");
    };
    const loadProduct = () => {
        retryProduct = false;
        buy.disabled = true;
        status.textContent = lang.loading;
        bridge.postMessage(JSON.stringify({type: "aiProduct", productId}));
    };
    const showPending = (pendingOrder: typeof orderToReview = order) => {
        status.textContent = lang.aiBuiltinPending;
        if (pendingOrder) {
            orderToReview = pendingOrder;
            check.classList.remove("fn__none");
            review.classList.remove("fn__none");
            review.textContent = lang.aiBuiltinAppStorePendingHelp.replace("${id}", pendingOrder.id);
        }
    };
    const showCompletion = (result: AppStoreAIEvent) => {
        if (result.kind === "delivery") {
            status.textContent = result.orderState === "CREDITED" ? lang.aiBuiltinCredited : lang.aiBuiltinUncredited;
            void refreshBuiltinAIAccount();
        } else {
            status.textContent = result.kind === "cancelled" ? lang.cancel : lang.aiBuiltinReadFailed;
        }
        busy = false;
        buy.disabled = !price;
        waitingForToken = undefined;
        completedWhilePreparing.clear();
        clearOrder();
    };
    function validateSession() {
        if (getBuiltinAISession() !== session) {
            dialog.element.querySelector(".config-ai-wallet")?.replaceChildren();
            dialog.invalidate();
        }
    }
    function receive(event: CustomEvent<AppStoreAIEvent>) {
        const result = event.detail;
        if (disposed || !result || result.productId !== productId || getBuiltinAISession() !== session) return;
        if (result.kind === "orderStatus") {
            if (!check.disabled || !orderToReview || result.id !== orderToReview.id ||
                result.appAccountToken !== orderToReview.appAccountToken) return;
            check.disabled = false;
            if (result.orderState === "CLOSED") {
                showCompletion({kind: "cancelled", productId});
            } else if (result.orderState === "CREDITED" || result.orderState === "PAID_UNCREDITED") {
                showCompletion({kind: "delivery", productId, orderState: result.orderState});
            } else {
                status.textContent = result.orderState === "PENDING" ? lang.aiBuiltinPending : lang.aiBuiltinReadFailed;
            }
            return;
        }
        const completed = result.kind === "delivery" || result.kind === "cancelled" || result.kind === "retryableFailure";
        if (completed && appStoreTokenMatchesUser(result.appAccountToken, user.userId)) {
            if (result.appAccountToken === waitingForToken) {
                showCompletion(result);
                return;
            }
            // 建单重试或原生端关闭新单期间，同账号旧交易可能先完成。
            if (busy && result.id !== order?.id) {
                completedWhilePreparing.set(result.appAccountToken, result);
            }
        }
        if (result.kind !== "product" && (result.id ? result.id !== order?.id : result.kind !== "unavailable" || busy)) return;
        switch (result.kind) {
            case "product":
                price = result.price || "";
                retryProduct = false;
                buy.textContent = lang.aiBuiltinBuy.replace("${price}", price);
                buy.disabled = busy || !price;
                if (!busy) status.textContent = price ? "" : lang.aiBuiltinReadFailed;
                break;
            case "delivery":
            case "cancelled":
            case "retryableFailure":
                showCompletion(result);
                break;
            case "unlaunched": {
                const priorToken = result.waitingForToken;
                const completion = completedWhilePreparing.get(priorToken);
                if (completion) {
                    showCompletion(completion);
                    break;
                }
                busy = result.canRetry !== "1";
                waitingForToken = busy && appStoreTokenMatchesUser(priorToken, user.userId) ? priorToken : undefined;
                completedWhilePreparing.clear();
                buy.disabled = busy || !price;
                status.textContent = busy ? lang.aiBuiltinPending : "";
                clearOrder();
                if (waitingForToken && result.waitingForId) {
                    showPending({id: result.waitingForId, appAccountToken: waitingForToken});
                }
                break;
            }
            case "pending":
                showPending();
                break;
            case "ready":
                busy = false;
                status.textContent = "";
                buy.disabled = !price;
                check.classList.add("fn__none");
                review.classList.add("fn__none");
                break;
            case "unavailable":
            case "productUnavailable":
                busy = false;
                price = "";
                retryProduct = true;
                buy.textContent = lang.retry;
                buy.disabled = false;
                status.textContent = lang.aiBuiltinReadFailed;
                completedWhilePreparing.clear();
                clearOrder();
                break;
            case "failed":
                showPending();
                break;
        }
    }
    check.addEventListener("click", () => {
        const checking = orderToReview;
        if (disposed || check.classList.contains("fn__none") || check.disabled || !checking || getBuiltinAISession() !== session) return;
        check.disabled = true;
        try {
            bridge.postMessage(JSON.stringify({
                type: "aiCheckRecharge", productId, orderId: checking.id, appAccountToken: checking.appAccountToken,
            }));
        } catch {
            status.textContent = lang.aiBuiltinReadFailed;
            check.disabled = false;
        }
    });
    buy.addEventListener("click", async () => {
        if (disposed || buy.disabled || getBuiltinAISession() !== session) return;
        if (retryProduct) {
            loadProduct();
            return;
        }
        if (!price) return;
        busy = true;
        buy.disabled = true;
        status.textContent = lang.loading;
        requestKey ||= genUUID();
        try {
            order ||= await requestBuiltinAI("prepareAppStoreRecharge", {productId, requestKey});
            if (order.productId !== productId) throw new Error(lang.aiBuiltinReadFailed);
            const binding = {productId, orderId: order.id, appAccountToken: order.appAccountToken};
            if (disposed || !dialog.element.isConnected || getBuiltinAISession() !== session) {
                if (!handedOff) bridge.postMessage(JSON.stringify({type: "aiCancelUnlaunched", ...binding}));
                return;
            }
            const completion = completedWhilePreparing.get(order.appAccountToken);
            if (completion?.id === order.id) {
                showCompletion(completion);
                return;
            }
            const fresh = !handedOff;
            handedOff = true;
            bridge.postMessage(JSON.stringify({type: "aiPurchase", ...binding, fresh: fresh ? "1" : "0"}));
        } catch {
            if (!disposed && dialog.element.isConnected && getBuiltinAISession() === session) {
                busy = handedOff;
                if (handedOff) {
                    showPending();
                } else {
                    status.textContent = lang.aiBuiltinReadFailed;
                }
                buy.disabled = busy || !price;
            }
        }
    });
    window.addEventListener(AI_APP_STORE_EVENT, receive);
    window.addEventListener(CLOUD_USER_CHANGED_EVENT, validateSession);
    loadProduct();
};
