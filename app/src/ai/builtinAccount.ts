import {getCloudUserSession, CLOUD_USER_CHANGED_EVENT} from "../config/tabs/cloudUser";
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
    "prepare" | "authorizeOCR" | "authorizeMemory" | "getRequest" | "cancelRequest";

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
    pending?: Promise<void>;
}
let current: AccountSnapshot;
const listeners = new Set<() => void>();

const notify = () => listeners.forEach(listener => listener());

const invalidate = () => {
    current = undefined;
    notify();
    void refreshBuiltinAIAccount();
};

export const getBuiltinAIAccount = () => {
    const session = getBuiltinAISession();
    return session && current?.session === session ? current : undefined;
};

export const refreshBuiltinAIAccount = async () => {
    const session = getBuiltinAISession();
    if (!session) {
        return;
    }
    if (current?.session !== session) {
        current = {session};
    }
    const snapshot = current;
    if (!snapshot.pending) {
        snapshot.pending = requestBuiltinAI("getAccount", {}).then(account => {
            snapshot.account = account;
            snapshot.failed = false;
        }, (error: unknown) => {
            snapshot.failed = true;
            if (error instanceof BuiltinAIError && ["AUTH_REQUIRED", "AI_NOT_ENABLED", "AI_RESTRICTED", "STATUS_CHANGED"].includes(error.reason)) {
                snapshot.account = undefined;
            }
        }).finally(() => {
            snapshot.pending = undefined;
            if (getBuiltinAIAccount() === snapshot) {
                notify();
            }
        });
    }
    return snapshot.pending;
};

const refreshVisible = () => {
    if (!document.hidden) {
        void refreshBuiltinAIAccount();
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
    void refreshBuiltinAIAccount();
    return () => {
        listeners.delete(listener);
        if (!listeners.size) {
            window.removeEventListener(CLOUD_USER_CHANGED_EVENT, invalidate);
            window.removeEventListener("focus", refreshVisible);
            document.removeEventListener("visibilitychange", refreshVisible);
        }
    };
};
