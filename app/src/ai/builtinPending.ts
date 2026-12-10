import {Constants} from "../constants";
import {setStorageVal} from "../protyle/util/compatibility";
import {BuiltinAIError, getBuiltinAISession, requestBuiltinAI} from "./builtinAccount";
import {withFetchTimeout} from "../util/fetchTimeout";

const setting = Constants.LOCAL_BUILTIN_AI_REQUESTS;
const journal = Constants.LOCAL_BUILTIN_AI_AGENT_REQUESTS;
const owner = () => getBuiltinAISession() ? `0:${window.siyuan.user.userId}` : "";
const resolvedJournal = new Map<string, Map<string, number>>();
const journalMissAge = 10 * 60 * 1000;
const recoveryConcurrency = 4;
let writes = Promise.resolve();

const validKey = (key: unknown): key is string => typeof key === "string" && key.length > 0 && key.length <= 96;

const trackedKeys = (account: string): string[] => {
    const keys: unknown = window.siyuan.storage?.[setting]?.[account];
    return Array.isArray(keys) ? keys.filter(validKey) : [];
};

const journalEntries = (account: string): Array<[string, number]> => {
    const entries: unknown = window.siyuan.storage?.[journal]?.[account];
    if (!entries || typeof entries !== "object" || Array.isArray(entries)) return [];
    return Object.entries(entries).filter((entry): entry is [string, number] =>
        validKey(entry[0]) && typeof entry[1] === "number" && Number.isSafeInteger(entry[1]) && entry[1] > 0);
};

const journalMarker = (account: string, key: string) => journalEntries(account).find(([candidate]) => candidate === key)?.[1];

export const getPendingBuiltinAIRequests = (): string[] => {
    const account = owner();
    if (!account) return [];
    const resolved = resolvedJournal.get(account);
    const recovery = journalEntries(account).filter(([key, marker]) => resolved?.get(key) !== marker).map(([key]) => key);
    return [...new Set([...trackedKeys(account), ...recovery])];
};

const save = (keys: string[]) => {
    const account = owner();
    if (!account) return;
    const all: Record<string, string[]> = {...window.siyuan.storage[setting]};
    if (keys.length) {
        all[account] = keys;
    } else {
        delete all[account];
    }
    window.siyuan.storage[setting] = all;
    const write = async () => { await setStorageVal(setting, all); };
    writes = writes.then(write, write);
    return writes;
};

export const trackBuiltinAIRequest = (key: string) => save([...new Set([...trackedKeys(owner()), key])]);

const retirePending = async (account: string, key: string, marker?: number) => {
    if (marker !== undefined) {
        // 内核负责写入和清理日志；当前窗口仅隐藏启动时读到的那一条旧记录。
        const resolved = resolvedJournal.get(account) || new Map<string, number>();
        resolved.set(key, marker);
        resolvedJournal.set(account, resolved);
    }
    const keys = trackedKeys(account);
    if (keys.includes(key)) await save(keys.filter(candidate => candidate !== key));
};

// 主动停止先通知结算，短暂等待后由调用方断开原流；账单仍可按原键查询。
export const cancelBuiltinAIRequest = async (requestKey: string, session: string) => {
    if (!requestKey || !session || session !== getBuiltinAISession()) return;
    try {
        await withFetchTimeout(async signal => {
            if (session === getBuiltinAISession()) {
                await requestBuiltinAI("cancelRequest", {requestKey}, signal);
            }
        }, undefined, 1200);
    } catch {
        // 取消响应丢失时仍须及时停止本地流，保留原请求键供后续核对。
    }
};

// 终态和经核实的长期未受理记录可以清理；切换账号或会话后不处理旧回包。
export const lookupBuiltinAIRequest = async (requestKey: string) => {
    const session = getBuiltinAISession();
    const account = owner();
    const before = journalMarker(account, requestKey);
    try {
        const state = await requestBuiltinAI("getRequest", {requestKey});
        if (state.terminal && session === getBuiltinAISession()) {
            await retirePending(account, requestKey, journalMarker(account, requestKey));
        }
        return state;
    } catch (error) {
        if (error instanceof BuiltinAIError && error.reason === "REQUEST_NOT_FOUND" && session === getBuiltinAISession()) {
            const latest = journalMarker(account, requestKey);
            if (latest === undefined || (before === latest && Date.now() - latest >= journalMissAge)) {
                await retirePending(account, requestKey, latest);
            }
            return;
        }
        throw error;
    }
};

let restoredSession: string;

export const restorePendingBuiltinAIRequests = () => {
    const session = getBuiltinAISession();
    if (!session || restoredSession === session) return;
    const keys = getPendingBuiltinAIRequests();
    if (keys.length === 0) return;
    restoredSession = session;
    let next = 0;
    let failed = false;
    const reconcile = async () => {
        while (next < keys.length && session === getBuiltinAISession()) {
            const key = keys[next++];
            try {
                await lookupBuiltinAIRequest(key);
            } catch {
                failed = true;
            }
        }
    };
    void Promise.all(Array.from({length: Math.min(recoveryConcurrency, keys.length)}, reconcile)).then(() => {
        if (restoredSession === session && failed) restoredSession = undefined;
    });
};
