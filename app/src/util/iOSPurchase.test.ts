import * as assert from "node:assert/strict";
import {test} from "node:test";
import {loadModule} from "../testSupport/loadModule";

const productId = "fixture-ai-consumable";
const order = {
    id: "123456789012345abcd",
    appAccountToken: "21339f34-defa-489b-0001-123456789012",
    productId,
    orderAmountFen: 1200,
};
const bridgeEvent = "siyuan-ai-appstore";
const cloudEvent = "siyuan-cloud-user-changed";

const setup = (recoverOrder = false) => {
    let session = "0:1123456789012:1";
    let click: () => Promise<void>;
    let checkPayment: () => Promise<void>;
    let close: () => void;
    let resolveOrder: (value: typeof order) => void;
    let rejectOrder: (error: Error) => void;
    const preparing = new Promise<typeof order>((resolve, reject) => { resolveOrder = resolve; rejectOrder = reject; });
    const posted: Array<Record<string, string>> = [];
    const preparedKeys: string[] = [];
    const nextOrder = {...order, id: "223456789012345abcd", appAccountToken: "31339f34-defa-489b-0001-123456789012"};
    let nextKey = 0;
    let refreshes = 0;
    const button = {
        disabled: true, textContent: "",
        addEventListener: (_event: string, listener: () => Promise<void>) => { click = listener; },
    };
    const status = {textContent: ""};
    const review = {textContent: "", classList: new Set(["fn__none"])};
    const check = {
        disabled: false, classList: new Set(["fn__none"]),
        addEventListener: (_event: string, listener: () => Promise<void>) => { checkPayment = listener; },
    };
    for (const control of [review, check]) {
        const classes = control.classList;
        Object.assign(classes, {contains: classes.has.bind(classes), remove: classes.delete.bind(classes)});
    }
    const window = Object.assign(new EventTarget(), {
        webkit: {messageHandlers: {purchase: {postMessage: (text: string) => { posted.push(JSON.parse(text)); }}}},
        siyuan: {user: {userId: "1123456789012", userName: "Alice"},
            languages: {aiBuiltinBuy: "Buy ${price}", aiBuiltinPending: "Pending", aiBuiltinReadFailed: "Try again",
                aiBuiltinCredited: "Credited", retry: "Retry", loading: "Loading", cancel: "Cancelled", refresh: "Refresh",
                aiBuiltinAppStorePendingHelp: "Give order ${id} to Support"}},
    });
    class AdaptiveDialog {
        element = {
            isConnected: true,
            querySelector: (selector: string) => {
                switch (selector) {
                    case "[data-recharge-buy]": return button;
                    case "[data-recharge-status]": return status;
                    case "[data-recharge-review]": return review;
                    case "[data-recharge-check]": return check;
                    default: return {replaceChildren: () => {}};
                }
            },
        };

        constructor(options: {destroyCallback: () => void}) {
            close = () => {
                this.element.isConnected = false;
                options.destroyCallback();
            };
        }

        invalidate() { close(); }
    }
    const {openBuiltinAIAppStoreRecharge} = loadModule<typeof import("./iOSPurchase")>("src/util/iOSPurchase.ts", {
        window,
        require: () => ({
            AdaptiveDialog,
            CLOUD_USER_CHANGED_EVENT: cloudEvent,
            escapeHtmlTextAndAttr: (value: string) => value,
            formatBuiltinAIMoney: (value: string) => value,
            genUUID: () => "stable-key-" + ++nextKey,
            getBuiltinAISession: () => session,
            refreshBuiltinAIAccount: async () => { refreshes++; },
            requestBuiltinAI: async (action: string, request: {id?: string; productId?: string; requestKey?: string}) => {
                assert.equal(action, "prepareAppStoreRecharge");
                assert.equal(request.productId, productId);
                preparedKeys.push(request.requestKey);
                return preparedKeys.length === 1 ? preparing : recoverOrder ? order : nextOrder;
            },
        }),
    });
    const receive = (detail: Record<string, string>) => {
        window.dispatchEvent(new CustomEvent(bridgeEvent, {detail: {productId, ...detail}}));
    };
    const open = () => {
        openBuiltinAIAppStoreRecharge(productId, "1200000000");
        receive({kind: "product", price: "¥15.00"});
    };
    open();
    return {
        button, posted, preparedKeys, nextOrder, status, receive, open, close: () => close(), click: () => click(), reply: () => resolveOrder(order),
        discardResponse: () => rejectOrder(new Error("response lost")),
        refreshCount: () => refreshes,
        checkPayment: () => checkPayment(),
        review,
        check,
        changeAccount: () => { session = "0:bob:2"; window.dispatchEvent(new Event(cloudEvent)); },
    };
};

test("a known prepare returned after dismissal or identity change queues only the unused order", async () => {
    for (const invalidate of ["close", "changeAccount"] as const) {
        const fixture = setup();
        const pending = fixture.click();
        fixture[invalidate]();
        fixture.reply();
        await pending;
        assert.deepEqual(fixture.posted, [
            {type: "aiProduct", productId},
            {type: "aiCancelUnlaunched", productId, orderId: order.id, appAccountToken: order.appAccountToken},
        ]);
    }
});

test("a pending original can be refreshed and unlocks only when the server confirms a terminal state", async () => {
    const fixture = setup();
    const pending = fixture.click();
    fixture.reply();
    await pending;
    fixture.receive({kind: "pending", id: order.id});
    assert.equal(fixture.review.textContent, "Give order " + order.id + " to Support");
    assert.equal(fixture.check.classList.has("fn__none"), false);
    assert.equal(fixture.button.disabled, true);
    await fixture.checkPayment();
    assert.deepEqual(fixture.posted.at(-1), {
        type: "aiCheckRecharge", productId, orderId: order.id, appAccountToken: order.appAccountToken,
    });
    const receipt = {kind: "orderStatus", id: order.id, appAccountToken: order.appAccountToken};
    fixture.receive({...receipt, appAccountToken: fixture.nextOrder.appAccountToken, orderState: "CLOSED"});
    assert.equal(fixture.check.disabled, true);
    fixture.receive({...receipt, orderState: "PENDING"});
    assert.equal(fixture.button.disabled, true);
    assert.equal(fixture.preparedKeys.length, 1);
    await fixture.checkPayment();
    fixture.receive({...receipt, orderState: "CLOSED"});
    assert.equal(fixture.button.disabled, false);
    assert.equal(fixture.check.classList.has("fn__none"), true);
    assert.equal(fixture.status.textContent, "Cancelled");
    await fixture.click();
    assert.equal(fixture.posted.at(-1).orderId, fixture.nextOrder.id);
    fixture.close();
});

test("when native still blocks a new order, refresh targets the original order", async () => {
    const fixture = setup();
    const pending = fixture.click();
    fixture.reply();
    await pending;
    fixture.receive({kind: "unlaunched", id: order.id, canRetry: "0",
        waitingForId: fixture.nextOrder.id, waitingForToken: fixture.nextOrder.appAccountToken});
    assert.equal(fixture.button.disabled, true);
    assert.equal(fixture.check.classList.has("fn__none"), false);
    await fixture.checkPayment();
    assert.deepEqual(fixture.posted.at(-1), {
        type: "aiCheckRecharge", productId, orderId: fixture.nextOrder.id, appAccountToken: fixture.nextOrder.appAccountToken,
    });
    fixture.receive({kind: "orderStatus", id: fixture.nextOrder.id, appAccountToken: fixture.nextOrder.appAccountToken,
        orderState: "CLOSED"});
    assert.equal(fixture.button.disabled, false);
    fixture.close();
});

test("the reopened window uses the original order recovered by the kernel", async () => {
    const fixture = setup(true);
    const pending = fixture.click();
    fixture.discardResponse();
    await pending;
    fixture.close();
    fixture.open();
    await fixture.click();
    assert.deepEqual(fixture.preparedKeys, ["stable-key-1", "stable-key-2"]);
    assert.deepEqual(fixture.posted.filter(result => result.type === "aiPurchase"), [{
        type: "aiPurchase", productId, orderId: order.id, appAccountToken: order.appAccountToken, fresh: "1",
    }]);
    fixture.close();
});

test("an original order can finish while the reopened window is waiting for its prepare response", async () => {
    const fixture = setup();
    const awaiting = fixture.click();
    fixture.receive({kind: "delivery", id: order.id, appAccountToken: order.appAccountToken, orderState: "CREDITED"});
    fixture.reply();
    await awaiting;
    assert.equal(fixture.posted.length, 1);
    assert.equal(fixture.button.disabled, false);
    assert.equal(fixture.status.textContent, "Credited");
    assert.equal(fixture.refreshCount(), 1);
    fixture.close();
});

test("a failed preflight product read can reload for another purchase in the same window", async () => {
    const fixture = setup();
    const pending = fixture.click();
    fixture.reply();
    await pending;
    fixture.receive({kind: "productUnavailable", id: "another-order"});
    assert.equal(fixture.button.disabled, true);
    fixture.receive({kind: "productUnavailable", id: order.id});
    assert.equal(fixture.button.disabled, false);
    assert.equal(fixture.button.textContent, "Retry");
    assert.equal(fixture.status.textContent, "Try again");
    assert.equal(fixture.refreshCount(), 0);
    await fixture.click();
    assert.equal(fixture.posted.at(-1).type, "aiProduct");
    assert.equal(fixture.preparedKeys.length, 1);
    assert.equal(fixture.button.disabled, true);
    fixture.receive({kind: "unavailable"});
    assert.equal(fixture.button.disabled, false);
    await fixture.click();
    fixture.receive({kind: "product", price: "¥15.00"});
    assert.equal(fixture.button.disabled, false);
    assert.equal(fixture.button.textContent, "Buy ¥15.00");
    await fixture.click();
    assert.equal(fixture.preparedKeys.length, 2);
    assert.equal(fixture.posted.at(-1).orderId, fixture.nextOrder.id);
    fixture.close();
});

test("a lost first reply leaves the purchase available with the same request key", async () => {
    const fixture = setup();
    const pending = fixture.click();
    fixture.discardResponse();
    await pending;
    assert.equal(fixture.button.disabled, false);
    assert.equal(fixture.posted.length, 1);
    await fixture.click();
    assert.deepEqual(fixture.preparedKeys, ["stable-key-1", "stable-key-1"]);
    assert.equal(fixture.posted.at(-1).fresh, "1");
    fixture.close();
});

test("a window waiting for an old transaction resumes on that transaction's delivery alone", async () => {
    for (const deliveryBeforeWait of [false, true]) {
        const fixture = setup();
        const pending = fixture.click();
        fixture.reply();
        await pending;
        const previous = {...fixture.nextOrder};
        const delivery = {kind: "delivery", id: previous.id, appAccountToken: previous.appAccountToken, orderState: "CREDITED"};
        if (deliveryBeforeWait) fixture.receive(delivery);
        fixture.receive({kind: "unlaunched", id: order.id, canRetry: "0", waitingForToken: previous.appAccountToken});
        if (!deliveryBeforeWait) {
            for (const other of [
                {...delivery, appAccountToken: "31339f34-defa-489b-0002-123456789012"},
                {...delivery, productId: "different-product"},
                {...delivery, appAccountToken: "41339f34-defa-489b-0001-123456789012"},
            ]) {
                fixture.receive(other);
                fixture.receive({kind: "product", price: "¥15.00"});
                assert.equal(fixture.button.disabled, true);
                assert.equal(fixture.refreshCount(), 0);
            }
            fixture.receive(delivery);
        }
        fixture.receive(delivery);
        assert.equal(fixture.button.disabled, false);
        assert.equal(fixture.status.textContent, "Credited");
        assert.equal(fixture.refreshCount(), 1);
        fixture.close();
    }
});

test("only a definitive unpaid failure releases the button and retry prepares a new order", async () => {
    const fixture = setup();
    const pending = fixture.click();
    fixture.reply();
    await pending;
    for (const kind of ["pending", "failed"]) {
        fixture.receive({kind, id: order.id});
        assert.equal(fixture.button.disabled, true);
        await fixture.click();
        assert.equal(fixture.preparedKeys.length, 1);
    }
    fixture.receive({kind: "retryableFailure", id: "other-order"});
    assert.equal(fixture.button.disabled, true);
    fixture.receive({kind: "retryableFailure", id: order.id});
    assert.equal(fixture.button.disabled, false);
    assert.equal(fixture.status.textContent, "Try again");
    await fixture.click();
    assert.deepEqual(fixture.preparedKeys, ["stable-key-1", "stable-key-2"]);
    assert.equal(fixture.posted.at(-1).orderId, fixture.nextOrder.id);
    fixture.close();
});

test("native events for other orders and late product updates do not restart an active purchase", async () => {
    const fixture = setup();
    const pending = fixture.click();
    fixture.reply();
    await pending;
    assert.deepEqual(fixture.posted.at(-1), {
        type: "aiPurchase", productId, orderId: order.id, appAccountToken: order.appAccountToken, fresh: "1",
    });
    fixture.receive({kind: "product", price: "¥15.00"});
    for (const kind of ["ready", "pending", "cancelled", "delivery", "unlaunched"]) {
        fixture.receive({kind, id: "different-order", canRetry: "1"});
        assert.equal(fixture.button.disabled, true);
    }
    await fixture.click();
    assert.equal(fixture.posted.length, 2);
    fixture.receive({kind: "unlaunched", id: order.id, canRetry: "1"});
    assert.equal(fixture.button.disabled, false);
    fixture.close();
});
