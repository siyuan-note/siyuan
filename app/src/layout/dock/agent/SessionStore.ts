import type {AIReference} from "../../../types/api";
import {fetchSyncPost} from "../../../util/fetch";
import {Constants} from "../../../constants";

const API = "/api/ai/agent";
const sessionRevisions = new Map<string, number>();
const sessionRuntimeRevisions = new Map<string, number>();
const sessionReadGenerations = new Map<string, number>();
const sessionSaveQueues = new Map<string, Promise<SessionSaveResult>>();

export type AgentPermissionMode = "confirm" | "allowSession";

interface SessionSaveResult {
    revision: number;
    session?: AgentSession;
}

export class SessionRevisionConflict extends Error {
    constructor(message: string, readonly expectedRevision: number, readonly revision: number) {
        super(message);
    }
}

async function waitForPendingSave(id: string) {
    const pending = sessionSaveQueues.get(id);
    if (pending) {
        try {
            await pending;
        } catch (e) {
            // 后续读取或删除以服务端当前状态为准。
        }
    }
}

// 标识发起者 app，后端据此排除自身、向其他实例广播会话变更。
const APP_HEADER = {
    "Content-Type": "application/json",
    "X-SiYuan-App-ID": Constants.SIYUAN_APPID,
    "X-SiYuan-Agent-Checkpoint": "2",
};

export interface SessionIndexItem {
    id: string;
    title: string;
    createdAt: number;
    updatedAt: number;
    pinnedAt?: number;
    agentRunning?: boolean;
}

export interface SessionListResult {
    sessions: SessionIndexItem[];
    total: number;
    page: number;
    pageSize: number;
}

export interface AgentSession {
    id: string;
    title: string;
    pinnedAt?: number;
    titled?: boolean;
    model?: string;
    permissionMode?: AgentPermissionMode;
    messages?: Array<{role: string; content: string; toolCalls?: Array<{name: string; arguments?: Record<string, unknown>; result?: string}>}>;
    entries?: Array<{
        id?: string;
        type: "user" | "thinking" | "assistant" | "confirm" | "question" | "snapshot" | "rollback";
        content?: string;
        blockHTML?: string;
        references?: AIReference[];
        editorContext?: {
            activeDocID?: string;
            activeDocTitle?: string;
            notebookID?: string;
            focusedBlockID?: string;
            selectedBlockIDs?: string[];
            visibleBlockIDs?: string[];
        };
        // thinking step：新格式只含 reasoning/reasoningContent/roundID/toolNames/toolCallIDs/content；
        // text/toolCalls 仅为读取老数据而保留为可选（渲染时归一化）。
        steps?: Array<{
            reasoning: string;
            reasoningContent: string;
            roundID?: string;
            toolNames?: string[];
            toolCallIDs?: string[];
            content?: string;
            text?: string;
            toolCalls?: Array<{name: string; result?: string}>
        }>;
        reasoningContent?: string;
        nativeContent?: {protocol: string; version: number; blocks: Array<Record<string, unknown>>};
        responseOutput?: Array<Record<string, unknown>>;
        responseOutputTokens?: number;
        roundID?: string;
        toolCalls?: Array<{
            id?: string;
            name: string;
            arguments?: Record<string, unknown>;
            argumentsJSON?: string;
            result?: string;
            state?: string;
            providerData?: {
                google?: {
                    thoughtSignature?: string
                }
            }
        }>;
        duration?: number;
        timestamp?: number;
        name?: string;
        args?: Record<string, unknown>;
        confirmID?: string;
        status?: string;
        questionID?: string;
        questions?: Array<Record<string, unknown>>;
        answers?: string[];
        snapshotID?: string;
    }>;
    snapshots?: string[];
    promptTokens?: number;
    completionTokens?: number;
    totalDuration?: number;
    contextTokens?: number;
    contextTokenBreakdown?: Record<string, number>;
    contextCachedTokens?: number;
    contextLimit?: number;
    compactionThreshold?: number;
    messageHistory?: string[];
    createdAt: number;
    updatedAt: number;
    revision?: number;
    expectedRevision?: number;
    commitTurnID?: string;
    lastCommittedTurnID?: string;
    lastAgentOperationID?: string;
    recoveryTurnID?: string;
    recoveryState?: string;
    recoveryRevision?: number;
    agentOperationID?: string;
    lastAgentFailure?: {userEntryID: string; reason: string};
    agentRunning?: boolean;
}

function newSessionId(): string {
    return (window as any).Lute ? (window as any).Lute.NewNodeID() : Date.now().toString(36);
}

export const SessionStore = {
    async init(): Promise<SessionIndexItem[]> {
        const result = await this.list({page: 1, pageSize: 1});
        return result.sessions;
    },

    async list(opts?: {page?: number, pageSize?: number, keyword?: string}): Promise<SessionListResult> {
        const resp = await fetchSyncPost(API + "/lsSessions", {
            page: opts?.page || 1,
            pageSize: opts?.pageSize || 30,
            keyword: opts?.keyword || "",
        }) as {code: number, data: SessionListResult};
        if (resp && resp.code === 0) { return resp.data; }
        return {sessions: [], total: 0, page: 1, pageSize: opts?.pageSize || 30};
    },

    async load(id: string, conflict?: SessionRevisionConflict): Promise<AgentSession | null> {
        for (let attempt = 0; attempt < 3; attempt++) {
            await waitForPendingSave(id);
            const generation = sessionReadGenerations.get(id) ?? 0;
            const resp = await fetchSyncPost(API + "/getSession", {id}) as {code: number, data: AgentSession};
            if (generation !== (sessionReadGenerations.get(id) ?? 0)) {
                continue;
            }
            if (!resp || resp.code !== 0) {
                return null;
            }
            const revision = resp.data.revision ?? 0;
            const runtimeRevision = resp.data.recoveryRevision ?? 0;
            const knownRevision = sessionRevisions.get(id) ?? 0;
            const knownRuntimeRevision = sessionRuntimeRevisions.get(id) ?? 0;
            // 同步可能恢复较早的会话。只有内核拒绝已知版本后才接受回退，仍需读取完整会话。
            const revisionFloor = conflict?.expectedRevision === knownRevision ? conflict.revision : knownRevision;
            if (revision < revisionFloor ||
                (revision === knownRevision && runtimeRevision < knownRuntimeRevision)) {
                continue;
            }
            if (revision < knownRevision) {
                sessionReadGenerations.set(id, generation + 1);
            }
            sessionRevisions.set(id, revision);
            sessionRuntimeRevisions.set(id, runtimeRevision);
            return resp.data;
        }
        // 连续写入期间若三次读取都落后于本地已知版本，则不返回旧数据覆盖界面。
        return null;
    },

    async save(session: AgentSession): Promise<SessionSaveResult> {
        const snapshot = JSON.parse(JSON.stringify(session)) as AgentSession;
        snapshot.updatedAt = Date.now();
        const baseRevision = snapshot.expectedRevision ?? sessionRevisions.get(snapshot.id) ?? snapshot.revision ?? 0;
        const previous = sessionSaveQueues.get(snapshot.id);
        const persist = async (expectedRevision: number) => {
            snapshot.expectedRevision = expectedRevision;
            const resp = await fetchSyncPost(API + "/saveSession", snapshot, APP_HEADER) as {
                code: number;
                msg?: string;
                data?: {revision?: number; session?: AgentSession};
            };
            if (!resp || resp.code !== 0) {
                const revision = resp?.data?.revision;
                if (resp?.msg === "agent session revision conflict" && typeof revision === "number" &&
                    revision !== expectedRevision) {
                    throw new SessionRevisionConflict(resp.msg, expectedRevision, revision);
                }
                throw new Error(resp?.msg || "Failed to save agent session");
            }
            const revision = resp.data?.revision ?? expectedRevision;
            sessionRevisions.set(snapshot.id, revision);
            if (snapshot.commitTurnID || snapshot.recoveryTurnID) {
                sessionRuntimeRevisions.set(snapshot.id, 0);
            }
            return {revision, session: resp.data?.session};
        };
        const save = previous ? previous.then((result) => persist(result.revision)) : persist(baseRevision);
        sessionSaveQueues.set(snapshot.id, save);
        try {
            return await save;
        } finally {
            if (sessionSaveQueues.get(snapshot.id) === save) {
                sessionSaveQueues.delete(snapshot.id);
            }
        }
    },

    async remove(id: string): Promise<void> {
        await waitForPendingSave(id);
        const resp = await fetchSyncPost(API + "/removeSession", {id}, APP_HEADER) as {code: number; msg?: string};
        if (!resp || resp.code !== 0) {
            throw new Error(resp?.msg || "Failed to remove agent session");
        }
        sessionRevisions.delete(id);
        sessionRuntimeRevisions.delete(id);
    },

    async removeMany(ids: string[]) {
        await Promise.all(ids.map(waitForPendingSave));
        const resp = await fetchSyncPost("/api/ai/agent/removeSessions", {ids}, APP_HEADER);
        if (!resp || resp.code !== 0 || !resp.data) {
            throw new Error(resp?.msg || "Failed to remove agent sessions");
        }
        for (const id of resp.data.deleted) {
            sessionRevisions.delete(id);
            sessionRuntimeRevisions.delete(id);
        }
        return resp.data;
    },

    async rename(id: string, newTitle: string): Promise<void> {
        const session = await this.load(id);
        if (!session) { return; }
        session.title = newTitle;
        await this.save(session);
    },

    async setPinned(id: string, pinned: boolean): Promise<number> {
        await waitForPendingSave(id);
        const resp = await fetchSyncPost("/api/ai/agent/setPinned", {id, pinned}, APP_HEADER);
        if (!resp || resp.code !== 0 || !resp.data) {
            throw new Error(resp?.msg || "Failed to update agent session pin");
        }
        return resp.data.pinnedAt;
    },

    async setPermission(id: string, permissionMode: AgentPermissionMode): Promise<AgentPermissionMode> {
        await waitForPendingSave(id);
        const resp = await fetchSyncPost(API + "/setPermission", {
            sessionID: id,
            permissionMode,
        }, APP_HEADER) as {code: number; msg?: string; data?: {permissionMode?: AgentPermissionMode}};
        if (!resp || resp.code !== 0) {
            throw new Error(resp?.msg || "Failed to update agent session permission");
        }
        return resp.data?.permissionMode || permissionMode;
    },

    getRevision(id: string): number {
        return sessionRevisions.get(id) ?? 0;
    },

    newSessionId,
};
