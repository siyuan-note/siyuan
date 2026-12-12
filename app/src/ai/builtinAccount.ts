import {createCloudUserRefresh, getCloudUserSession, CLOUD_USER_CHANGED_EVENT} from "../config/tabs/cloudUser";
import {fetchWithAppId} from "../util/fetchWithAppId";
import {withFetchTimeout} from "../util/fetchTimeout";
import type {AIBuiltinAccount, APIPOSTRoutes} from "../types/api";

export class BuiltinAIError extends Error {
    constructor(message: string, readonly reason = "") {
        super(message);
    }
}

export const getBuiltinAISession = () => {
    const user = window.siyuan.user;
    if (window.siyuan.config.cloudRegion !== 0 || !user?.userId) {
        return "";
    }
    return `0:${user.userId}:${getCloudUserSession()}`;
};

type BuiltinAIAction = "getAccount" | "getUsage" | "listRechargeBills" | "listGrantBills" | "getRecharge" | "prepareAppStoreRecharge" |
    "authorizeOCR" | "authorizeMemory" | "getRequest" | "cancelRequest";

type BuiltinAIRoute<T extends BuiltinAIAction> = APIPOSTRoutes[`/api/ai/builtin/${T}`];
type BuiltinAIData<T extends BuiltinAIAction> = Extract<BuiltinAIRoute<T>["response"], {code: 0}>["data"];

export const requestBuiltinAI = async <T extends BuiltinAIAction>(action: T, data: BuiltinAIRoute<T>["request"], requestSignal?: AbortSignal): Promise<BuiltinAIData<T>> => {
    const session = getBuiltinAISession();
    if (!session) {
        throw new BuiltinAIError(window.siyuan.languages.needLogin, "AUTH_REQUIRED");
    }
    const {ok, result} = await withFetchTimeout(async signal => {
        if (session !== getBuiltinAISession()) {
            throw new BuiltinAIError("", "STATUS_CHANGED");
        }
        const response = await fetchWithAppId(`/api/ai/builtin/${action}`, {
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify(data),
            signal,
        });
        const result: {code: number; msg: string; data: BuiltinAIData<T> & {reason?: string}} = await response.json();
        return {ok: response.ok, result};
    }, requestSignal, 15000);
    if (session !== getBuiltinAISession()) {
        throw new BuiltinAIError("", "STATUS_CHANGED");
    }
    if (!ok || result.code !== 0) {
        throw new BuiltinAIError(result.msg, result.data?.reason);
    }
    return result.data;
};

interface AccountSnapshot {
    session: string;
    account?: AIBuiltinAccount;
    failed?: boolean;
}
let current: AccountSnapshot;
let rechargeSession = "";
const listeners = new Set<() => void>();

const notify = () => listeners.forEach(listener => listener());

const invalidate = () => {
    current = undefined;
    rechargeSession = "";
    notify();
    void refreshBuiltinAIAccount();
};

export const getBuiltinAIAccount = () => {
    const session = getBuiltinAISession();
    return session && current?.session === session ? current : undefined;
};

const requestAccountRefresh = createCloudUserRefresh(async (session) => {
    const snapshot = current;
    if (snapshot?.session !== session || session !== getBuiltinAISession()) {
        return;
    }
    try {
        snapshot.account = await requestBuiltinAI("getAccount", {});
        snapshot.failed = false;
    } catch (error) {
        snapshot.failed = true;
        if (error instanceof BuiltinAIError && ["AUTH_REQUIRED", "AI_NOT_ENABLED", "AI_RESTRICTED", "STATUS_CHANGED"].includes(error.reason)) {
            snapshot.account = undefined;
        }
    } finally {
        if (getBuiltinAIAccount() === snapshot) {
            notify();
        }
    }
}, Date.now, 5 * 60_000);

export const refreshBuiltinAIAccount = async (force = true) => {
    const session = getBuiltinAISession();
    if (!session) {
        return;
    }
    if (current?.session !== session) {
        current = {session};
    }
    return requestAccountRefresh(session, force);
};

export const markBuiltinAIRechargeOpened = () => {
    rechargeSession = getBuiltinAISession();
};

const refreshVisible = () => {
    if (!document.hidden) {
        const force = Boolean(rechargeSession && rechargeSession === getBuiltinAISession());
        rechargeSession = "";
        void refreshBuiltinAIAccount(force);
    }
};

export const subscribeBuiltinAIAccount = (listener: () => void) => {
    if (!listeners.size) {
        window.addEventListener(CLOUD_USER_CHANGED_EVENT, invalidate);
        window.addEventListener("focus", refreshVisible);
        document.addEventListener("visibilitychange", refreshVisible);
    }
    listeners.add(listener);
    listener();
    void refreshBuiltinAIAccount(false);
    return () => {
        listeners.delete(listener);
        if (!listeners.size) {
            window.removeEventListener(CLOUD_USER_CHANGED_EVENT, invalidate);
            window.removeEventListener("focus", refreshVisible);
            document.removeEventListener("visibilitychange", refreshVisible);
        }
    };
};
