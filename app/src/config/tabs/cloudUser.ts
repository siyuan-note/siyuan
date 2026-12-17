export type TCloudUser = NonNullable<typeof window.siyuan.user>;

interface ICloudUserRefreshAction {
    apply: boolean;
    user: TCloudUser | null;
    userName: string;
}

let cloudLoginUserName = "";
let cloudUserSession = 0;

export const CLOUD_USER_CHANGED_EVENT = "siyuan-cloud-user-changed";
export const getCloudLoginUserName = () => cloudLoginUserName;
export const getCloudUserSession = () => cloudUserSession;

export const setCloudUser = (user: TCloudUser | null, userName = "") => {
    // 重复的响应和推送保持登录状态，新增登录或切换账号时报告状态变化。
    const loggedIn = Boolean(user && (!window.siyuan.user || window.siyuan.user.userId !== user.userId));
    const changed = window.siyuan.user?.userId !== user?.userId;
    if (changed) {
        cloudUserSession++;
    }
    window.siyuan.user = user;
    cloudLoginUserName = user ? "" : userName;
    if (changed) {
        window.dispatchEvent?.(new Event(CLOUD_USER_CHANGED_EVENT));
    }
    return loggedIn;
};

export const resolveCloudUserRefresh = (
    code: number,
    user: TCloudUser | {closeTimeout: number} | null,
    previousUserName: string,
): ICloudUserRefreshAction => {
    const cloudUser = user && "userName" in user ? user : null;
    if (code === 0) {
        return {apply: true, user: cloudUser, userName: ""};
    }
    if (code === 255) {
        return {apply: true, user: null, userName: previousUserName};
    }
    return {apply: false, user: cloudUser, userName: ""};
};

// 同一会话合并进行中的刷新，手动刷新跳过自动冷却。
export const createCloudUserRefresh = <T>(request: (key: string) => Promise<T>, now = Date.now, cooldownMs = 60_000) => {
    type RefreshState = {key: string; attemptedAt: number; pending?: Promise<T>};
    let state: RefreshState | undefined;
    return (key: string, force = false): Promise<T | undefined> => {
        if (state?.key === key) {
            if (state.pending) {
                return state.pending;
            }
            if (!force && now() - state.attemptedAt < cooldownMs) {
                return Promise.resolve(undefined);
            }
        }
        const current: RefreshState = {key, attemptedAt: now()};
        state = current;
        current.pending = Promise.resolve().then(() => request(key)).finally(() => {
            current.pending = undefined;
        });
        return current.pending;
    };
};
