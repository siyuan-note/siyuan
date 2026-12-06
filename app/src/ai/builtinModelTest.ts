import {fetchWithAppId} from "../util/fetchWithAppId";
import {CLOUD_USER_CHANGED_EVENT} from "../config/tabs/cloudUser";
import type {APIPOSTRoutes, AIModelRequestInput} from "../types/api";
import {getBuiltinAISession, refreshBuiltinAIAccount} from "./builtinAccount";
import {BuiltinAISendCancelled, prepareBuiltinAISend} from "./builtinDisclosure";
import {lookupBuiltinAIRequest, trackBuiltinAIRequest} from "./builtinPending";
import {getBuiltinAIModels} from "./builtinSelection";

export const testBuiltinAIModel = async (modelId: string) => {
    const session = getBuiltinAISession();
    const model = getBuiltinAIModels().find(item => item.id === modelId);
    if (!model) throw new BuiltinAISendCancelled();
    const {snapshotId, builtinRequestKey} = await prepareBuiltinAISend("modelTest", modelId);
    if (session !== getBuiltinAISession()) return;
    await trackBuiltinAIRequest(builtinRequestKey);
    if (session !== getBuiltinAISession()) return;
    const abort = new AbortController();
    const accountChanged = () => {
        if (session !== getBuiltinAISession()) abort.abort();
    };
    let testFailure: string;
    let requestFailure: unknown;
    window.addEventListener(CLOUD_USER_CHANGED_EVENT, accountChanged);
    try {
        const request: AIModelRequestInput = {model: model.modelKey, modelId, snapshotId, builtinRequestKey};
        const response = await fetchWithAppId("/api/ai/testModel", {
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify(request),
            signal: abort.signal,
        });
        const result: APIPOSTRoutes["/api/ai/testModel"]["response"] = await response.json();
        if (!response.ok || result.code !== 0 || !result.data?.matched) {
            testFailure = (result.code === 0 ? result.data?.msg : result.msg) || window.siyuan.languages.aiBuiltinReadFailed;
        }
    } catch (error) {
        requestFailure = error;
    } finally {
        window.removeEventListener(CLOUD_USER_CHANGED_EVENT, accountChanged);
        if (session === getBuiltinAISession()) void refreshBuiltinAIAccount();
    }
    if (session !== getBuiltinAISession()) return;
    const state = await lookupBuiltinAIRequest(builtinRequestKey);
    if (session !== getBuiltinAISession()) return;
    if (state?.billingState === "WAIVED") return state;
    if (testFailure) throw new Error(testFailure);
    if (!state && requestFailure) throw requestFailure;
    return state;
};
