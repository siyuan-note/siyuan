import type {AgentSessionRun} from "./AgentSessionRuns";
import type {AIReference} from "../../../types/api";
import {fetchWithAppId} from "../../../util/fetchWithAppId";
import {buildAgentConfirmEvent, IToolEffects} from "./agentConfirmEvent";
import {BuiltinAIError, getBuiltinAISession, refreshBuiltinAIAccount} from "../../../ai/builtinAccount";
import {BuiltinAISendCancelled} from "../../../ai/builtinDisclosure";
import {genUUID} from "../../../util/genID";
import {isBuiltinAIModelID} from "../../../ai/builtinSelection";
import {cancelBuiltinAIRequest, lookupBuiltinAIRequest, trackBuiltinAIRequest} from "../../../ai/builtinPending";
import {CLOUD_USER_CHANGED_EVENT} from "../../../config/tabs/cloudUser";

export const AGENT_USER_STOP = "agent-user-stop";

export interface BuiltinAgentTitleScope {
    session: string;
    snapshotId: string;
    builtinRequestKey: string;
    model: string;
    message: string;
}

export type {IToolEffects} from "./agentConfirmEvent";

export type ISSEResult = {
    type: "interaction_closed";
    id: string;
    status: string;
} | {
    type: "turn";
    turnID: string;
} | {
    type: "content";
    token: string;
} | {
    type: "thinking";
    reasoning: string;
    roundID?: string;
} | {
    type: "tool_call";
    name: string;
    callID?: string;
    roundID?: string;
    arguments: Record<string, unknown>;
} | {
    type: "confirm";
    name: string;
    arguments: Record<string, unknown>;
    confirmID: string;
    effects?: IToolEffects;
    forced?: boolean;
} | {
    type: "tool_result";
    name: string;
    callID?: string;
    roundID?: string;
    result: string;
} | {
    type: "error";
    message: string;
    snapshotFailed?: boolean;
} | {
    type: "interrupted";
    message: string;
} | {
    type: "done";
    turnID: string;
} | {
    type: "usage";
    promptTokens: number;
    completionTokens: number;
    lastPromptTokens: number;
    tokenBreakdown: Record<string, number>;
    cachedTokens: number;
    contextLimit: number;
    compactionThreshold?: number;
} | {
    type: "retry";
    attempt: number;
    maxRetries: number;
} | {
    type: "question";
    questionID: string;
    roundID?: string;
    arguments: Record<string, unknown>;
} | {
    type: "reasoning";
    token: string;
} | {
    type: "snapshot";
    snapshotID: string;
    roundID?: string;
} | {
    type: "permission";
    permissionMode: "confirm" | "allowSession";
} | {
    type: "browser_capability_call";
    callID: string;
    name: string;
    capabilityID: string;
    generation: number;
    arguments: Record<string, unknown>;
};

import {Constants} from "../../../constants";

export type IEditorContext = {
    activeDocID?: string;
    activeDocTitle?: string;
    notebookID?: string;
    focusedBlockID?: string;
    selectedBlockIDs?: string[];
    visibleBlockIDs?: string[];
};

// AgentHttpError 承载 HTTP 状态码，调用方可据此区分"互斥拒绝"(409) 等语义错误。
export class AgentHttpError extends Error {
    public status: number;
    constructor(message: string, status: number) {
        super(message);
        this.name = "AgentHttpError";
        this.status = status;
    }
}

export async function watchAgentRun(run: AgentSessionRun, onEvent: (event: ISSEResult) => void | Promise<void>,
                                    onError: (err: Error) => void | Promise<void>) {
    if (!run.operationID) {
        return;
    }
    return streamAgentEvents(onEvent, onError, run.controller.signal, run, {
        sessionID: run.sessionID,
        operationID: run.operationID,
    });
}

export async function fetchAgentSSE(
    message: string,
    language: string,
    references: AIReference[],
    onEvent: (event: ISSEResult) => void | Promise<void>,
    onError: (err: Error) => void | Promise<void>,
    signal?: AbortSignal,
    sessionID?: string,
    model?: string,
    reasoningEffort?: string,
    regenerate?: boolean,
    editorContext?: IEditorContext,
    frontendCapabilities?: Array<{
        id: string;
        title?: string;
        description: string;
        inputSchema: Record<string, unknown>;
        outputSchema?: Record<string, unknown>;
        effects?: IToolEffects;
        actionEffects?: Record<string, IToolEffects>;
        source: "native" | "plugin";
        ownerId?: string;
        ownerName?: string;
        generation: number;
    }>,
    userEntryID?: string,
    contentRevision?: number,
    blockHTML?: string,
    run?: AgentSessionRun,
): Promise<BuiltinAgentTitleScope | void> {
    // 已有操作只重订阅。绝不因断流重发用户消息、模型请求或浏览器工具。
    if (run?.operationID) {
        return watchAgentRun(run, onEvent, onError);
    }
    const body: Record<string, unknown> = {message: message, language: language, references: references};
    if (sessionID) { body.sessionID = sessionID; }
    if (model) { body.model = model; }
    if (reasoningEffort) { body.reasoningEffort = reasoningEffort; }
    if (regenerate) { body.regenerate = regenerate; }
    if (editorContext) { body.editorContext = editorContext; }
    if (frontendCapabilities && frontendCapabilities.length > 0) { body.frontendCapabilities = frontendCapabilities; }
    if (userEntryID) { body.userEntryID = userEntryID; }
    if (typeof contentRevision === "number") { body.contentRevision = contentRevision; }
    if (blockHTML !== undefined) { body.blockHTML = blockHTML; }
    return streamAgentEvents(onEvent, onError, signal, run, body, {message, model});
}

async function streamAgentEvents(
    onEvent: (event: ISSEResult) => void | Promise<void>,
    onError: (err: Error) => void | Promise<void>,
    signal: AbortSignal | undefined,
    run: AgentSessionRun | undefined,
    body: Record<string, unknown>,
    chat?: {message: string; model?: string},
): Promise<BuiltinAgentTitleScope | void> {
    let errorReported = false;
    const resume = !chat;
    const model = chat?.model;
    let paidKey: string;
    let paidSession: string;
    let paidSnapshot: string;
    let cancellation: Promise<void>;
    let paidNetwork: AbortController;
    const paidRequests = new Set<string>();
    const canDispatch = () => !signal?.aborted && !paidNetwork?.signal.aborted &&
        (!paidKey || paidSession === getBuiltinAISession());
    const forwardAbort = () => {
        const abort = () => paidNetwork.abort(signal?.reason);
        if (signal?.reason?.message === AGENT_USER_STOP && paidSession === getBuiltinAISession()) {
            cancellation = cancelBuiltinAIRequest(paidKey, paidSession).finally(abort);
        } else {
            abort();
        }
    };
    const abortOnAccountChange = () => {
        if (paidSession !== getBuiltinAISession()) {
            if (run?.operationID) run.disconnected = true;
            paidNetwork.abort();
        }
    };
    const reportError = async (err: Error) => {
        if (errorReported || (paidKey && !canDispatch())) {
            return;
        }
        errorReported = true;
        try {
            await onError(err);
        } catch (handlerErr) {
            console.error("agent SSE error handler failed:", handlerErr);
        }
    };
    try {
        if (run && !resume) {
            run.operationID = genUUID();
            body.operationID = run.operationID;
        }
        if (!resume && isBuiltinAIModelID(model)) {
            paidSession = getBuiltinAISession();
            if (!paidSession || signal?.aborted) throw new BuiltinAISendCancelled();
            paidKey = genUUID();
            paidNetwork = new AbortController();
            signal?.addEventListener("abort", forwardAbort, {once: true});
            window.addEventListener(CLOUD_USER_CHANGED_EVENT, abortOnAccountChange);
            body.builtinRequestKey = paidKey;
        }

        const response = await fetchWithAppId(resume ? "/api/ai/agent/watchRun" : "/api/ai/agent/chat", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                // 标识发起者 app，后端据此排除发起者自身的 ws 广播，并做实例级互斥。
                "X-SiYuan-App-ID": Constants.SIYUAN_APPID,
            },
            body: JSON.stringify(body),
            signal: paidNetwork?.signal || signal,
        });

        // 代理错误无法证明内核未受理请求。订阅暂时不可用时同样只刷新会话，不重发消息。
        if (run && (response.status >= 500 || response.status === 408 || (resume && [409, 429].includes(response.status)))) {
            run.disconnected = true;
            return;
        }
        if (run && !resume && !response.headers.get("X-SiYuan-Agent-Operation")) {
            // 旧内核忽略 operationID，保留原来的停止和恢复行为。
            run.operationID = undefined;
        }
        if (!response.ok) {
            if (paidKey) {
                const failure = await response.json().catch((): null => null);
                if (failure?.data?.reason || failure?.msg === "INSUFFICIENT_FUNDS") {
                    await reportError(new BuiltinAIError(failure.msg, failure.data?.reason || failure.msg));
                    return;
                }
            }
            // 409 表示该会话正在其他实例对话中（实例级互斥）。优先用后端返回的 msg，否则用 i18n 兜底。
            let msg = window.siyuan.languages._kernel[28];
            if (response.status === 409) {
                try {
                    const data = await response.json();
                    if (data && data.msg) { msg = data.msg; }
                } catch (e) {
                    // 读取 JSON 失败时使用 i18n
                }
                msg = window.siyuan.languages.agentChatBusy || msg;
            }
            await reportError(new AgentHttpError(msg, response.status));
            return;
        }

        // 后端在无 provider/无模型等前置错误时返回 HTTP 200 + JSON 包络 {code:-1, msg}（非 SSE 流），
        // 此时 Content-Type 为 application/json 而非 text/event-stream。检测并转 onError，避免静默卡死。
        const contentType = response.headers.get("Content-Type") || "";
        if (contentType.indexOf("text/event-stream") === -1) {
            try {
                const text = await response.text();
                const data = text ? JSON.parse(text) : null;
                const errMsg = (data && (data.msg || data.message)) || window.siyuan.languages._kernel[28];
                const err = paidKey && (data?.data?.reason || errMsg === "INSUFFICIENT_FUNDS")
                    ? new BuiltinAIError(errMsg, data?.data?.reason || errMsg) : new AgentHttpError(errMsg, response.status);
                await reportError(err);
            } catch (e) {
                await reportError(new Error(window.siyuan.languages._kernel[28]));
            }
            return;
        }

        const reader = response.body ? response.body.getReader() : null;
        if (!reader) {
            await reportError(new Error(window.siyuan.languages._kernel[28]));
            return;
        }

        const decoder = new TextDecoder();
        let buffer = "";
        let currentEvent = "";
        let terminalReceived = false;
        let done = false;
        const onPayload = async (event: string, text: string) => {
            let data: Record<string, unknown>;
            try {
                data = JSON.parse(text);
                if (!data || typeof data !== "object") return;
            } catch {
                return;
            }
            if (event === "builtin_request") {
                const key = data.requestKey;
                if (paidKey && paidSession === getBuiltinAISession() && typeof key === "string" &&
                    key.length > 0 && key.length <= 96 && !paidRequests.has(key)) {
                    if (key === paidKey && typeof data.titleSnapshotId === "string") {
                        paidSnapshot = data.titleSnapshotId;
                    }
                    paidRequests.add(key);
                    void trackBuiltinAIRequest(key)?.catch((): void => {});
                }
                return;
            }
            if (!canDispatch()) return;
            let result: ISSEResult;
            try {
                result = buildSSEResult(event, data);
            } catch {
                return;
            }
            if (!result) return;
            if (result.type === "browser_capability_call" && run?.operationID) {
                // 发起端可能挂起很久，收到缓存事件时另一端可能已经停止了任务。
                if (resume || run.stopping) return;
                try {
                    const claim = await fetchWithAppId("/api/ai/agent/claimBrowserCapability", {
                        method: "POST",
                        headers: {"Content-Type": "application/json"},
                        body: JSON.stringify({sessionID: run.sessionID, operationID: run.operationID, callID: result.callID}),
                        signal: AbortSignal.timeout(10000),
                    });
                    if (!claim.ok || (await claim.json()).code !== 0 || run.stopping || !canDispatch()) return;
                } catch {
                    // 无法确认领取结果时保留订阅，等待内核的超时或终止通知。
                    return;
                }
            }
            await onEvent(result);
            done ||= result.type === "done";
            terminalReceived ||= result.type === "done" || result.type === "error" || result.type === "interrupted";
        };

        const readFrame = async () => {
            if (!run?.operationID) {
                return reader.read();
            }
            // 移动设备唤醒后旧连接可能没有 EOF。连续错过三次心跳后仅关闭本次订阅。
            const timer = window.setTimeout(() => { void reader.cancel().catch((): void => {}); }, 45000);
            try {
                return await reader.read();
            } finally {
                window.clearTimeout(timer);
            }
        };
        while (true) {
            const readResult = await readFrame();
            if (readResult.done) {
                break;
            }

            buffer += decoder.decode(readResult.value, {stream: true});
            const lines = buffer.split("\n");
            buffer = lines.pop() || "";

            for (let i = 0; i < lines.length; i++) {
                const line = lines[i];
                if (line.indexOf("event:") === 0) {
                    currentEvent = line.slice(6).trim();
                } else if (line.indexOf("data:") === 0) {
                    const dataStr = line.slice(5).trim();
                    if (currentEvent && dataStr) {
                        await onPayload(currentEvent, dataStr);
                    }
                    currentEvent = "";
                }
            }
        }

        buffer += decoder.decode();
        if (buffer) {
            const line = buffer.trim();
            if (line.indexOf("data:") === 0 && currentEvent) {
                const dataStr = line.slice(5).trim();
                if (dataStr) {
                    await onPayload(currentEvent, dataStr);
                }
            }
        }
        if (!terminalReceived && canDispatch() && run?.operationID) {
            run.disconnected = true;
            return;
        }
        if (!terminalReceived && canDispatch()) {
            await reportError(new Error(window.siyuan.languages._kernel[28]));
        }
        if (done && paidKey && paidSnapshot && canDispatch()) {
            const state = await lookupBuiltinAIRequest(paidKey).catch((): undefined => undefined);
            if (state?.terminal && state.billingState === "SETTLED" && canDispatch()) {
                return {session: paidSession, snapshotId: paidSnapshot, builtinRequestKey: paidKey + ":title", model, message: chat.message};
            }
        }
    } catch (err) {
        if (err instanceof BuiltinAISendCancelled || err instanceof BuiltinAIError) {
            await reportError(err);
            return;
        }
        if (signal?.aborted || paidNetwork?.signal.aborted) return;
        if (run?.operationID) {
            run.disconnected = true;
            return;
        }
        const e = err as Error;
        if (e.name !== "AbortError") {
            const msg = e.message.toLowerCase();
            if (msg.indexOf("timeout") !== -1 || msg.indexOf("deadline") !== -1) {
                await reportError(new Error(window.siyuan.languages._kernel[24]));
            } else {
                await reportError(new Error(window.siyuan.languages._kernel[28]));
            }
        }
    } finally {
        if (paidNetwork) {
            signal?.removeEventListener("abort", forwardAbort);
            window.removeEventListener(CLOUD_USER_CHANGED_EVENT, abortOnAccountChange);
        }
        await cancellation;
        if (paidKey && paidSession === getBuiltinAISession()) {
            void Promise.allSettled([...paidRequests].map(lookupBuiltinAIRequest));
            void refreshBuiltinAIAccount();
        }
    }
}

function buildSSEResult(event: string, data: Record<string, unknown>): ISSEResult | null {
    switch (event) {
        case "interaction_closed":
            if (typeof data.id === "string" && typeof data.status === "string") {
                return {type: "interaction_closed", id: data.id, status: data.status};
            }
            return null;
        case "turn":
            return {type: "turn", turnID: data.turnID as string};
        case "content":
            return {type: "content", token: data.token as string};
        case "thinking":
            return {
                type: "thinking",
                reasoning: data.reasoning as string,
                roundID: data.roundID as string || undefined,
            };
        case "tool_call":
            return {
                type: "tool_call",
                name: data.name as string,
                callID: data.callID as string || undefined,
                roundID: data.roundID as string || undefined,
                arguments: (data.arguments || {}) as Record<string, unknown>,
            };
        case "confirm":
            return buildAgentConfirmEvent(data);
        case "permission":
            return {
                type: "permission",
                permissionMode: data.permissionMode as "confirm" | "allowSession",
            };
        case "tool_result":
            return {
                type: "tool_result",
                name: data.name as string,
                callID: data.callID as string || undefined,
                roundID: data.roundID as string || undefined,
                result: data.result as string,
            };
        case "error":
            return {type: "error", message: data.message as string, snapshotFailed: data.snapshotFailed === true};
        case "interrupted":
            return {type: "interrupted", message: data.message as string};
        case "done":
            return {type: "done", turnID: data.turnID as string};
        case "usage":
            return {
                type: "usage",
                promptTokens: (data.promptTokens as number) || 0,
                completionTokens: (data.completionTokens as number) || 0,
                lastPromptTokens: (data.lastPromptTokens as number) || 0,
                tokenBreakdown: (data.tokenBreakdown as Record<string, number>) || {},
                cachedTokens: (data.cachedTokens as number) || 0,
                contextLimit: (data.contextLimit as number) || 0,
                compactionThreshold: (data.compactionThreshold as number) || 0,
            };
        case "retry":
            return {
                type: "retry",
                attempt: (data.attempt as number) || 1,
                maxRetries: (data.maxRetries as number) || 1,
            };
        case "question":
            return {
                type: "question",
                questionID: data.questionID as string,
                roundID: data.roundID as string || undefined,
                arguments: (data.arguments || {}) as Record<string, unknown>,
            };
        case "reasoning":
            return {type: "reasoning", token: data.token as string};
        case "snapshot":
            return {
                type: "snapshot",
                snapshotID: data.snapshotID as string,
                roundID: data.roundID as string || undefined,
            };
        case "browser_capability_call":
            return {
                type: "browser_capability_call",
                callID: data.callID as string,
                name: data.name as string,
                capabilityID: data.capabilityID as string,
                generation: data.generation as number,
                arguments: (data.arguments || {}) as Record<string, unknown>,
            };
        default:
            return null;
    }
}
