import {getBuiltinAIAccount} from "./builtinAccount";
import {isDisabledFeature} from "../protyle/util/compatibility";

export const isBuiltinAIModelID = (id?: string) => Boolean(id?.startsWith("builtin:"));

const getBuiltinAIWorkspace = () => {
    const config = window.siyuan.config;
    const workspaceDir = config.system?.workspaceDir;
    const deviceId = config.system?.id;
    const userId = window.siyuan.user?.userId;
    return config.cloudRegion === 0 && !!userId && !!workspaceDir && !!deviceId ?
        {userId, cloudRegion: config.cloudRegion, workspaceDir, deviceId} : undefined;
};

export const getBuiltinAISelectionScope = () => {
    const snapshot = getBuiltinAIAccount();
    const workspace = getBuiltinAIWorkspace();
    return workspace && snapshot?.account?.accountStatus === 1 && Number.isSafeInteger(snapshot.account.statusVersion) ?
        JSON.stringify([snapshot.session, snapshot.account.statusVersion, workspace.workspaceDir, workspace.deviceId]) : "";
};

export const getBuiltinAIModels = () => {
    const account = getBuiltinAIAccount()?.account;
    return account?.accountStatus === 1 && !isDisabledFeature("ai") ? (account.models || []).map(model => ({
        ...model,
        id: `builtin:${model.providerKey}/${model.modelKey}`,
        label: model.providerKey === "deepseek" && model.modelKey === "deepseek-flash"
            ? "siyuan-dsf"
            : window.siyuan.languages.aiBuiltinModelLabel.replace("${model}", model.name),
    })) : [];
};

type BuiltinDefaultScene = "agent" | "editing" | "memory";

export const getConfiguredBuiltinAIDefault = (scene: BuiltinDefaultScene) => {
    const selected = window.siyuan.config.ai[scene]?.builtinDefault;
    const workspace = getBuiltinAIWorkspace();
    return workspace && selected && isBuiltinAIModelID(selected.modelId) &&
        selected.userId === workspace.userId && selected.cloudRegion === workspace.cloudRegion &&
        selected.workspaceDir === workspace.workspaceDir && selected.deviceId === workspace.deviceId ? selected : undefined;
};

export const getBuiltinAIDefault = (scene: BuiltinDefaultScene) => {
    const selected = getConfiguredBuiltinAIDefault(scene);
    return selected && getBuiltinAISelectionScope() && selected.statusVersion === getBuiltinAIAccount()?.account?.statusVersion &&
        getBuiltinAIModels().some(model => model.id === selected.modelId && model.capabilities.text) ? selected.modelId : "";
};

export const createBuiltinAIDefault = (modelId: string): Config.IBuiltinAIDefault | undefined => {
    const workspace = getBuiltinAIWorkspace();
    const snapshot = getBuiltinAIAccount();
    if (workspace && snapshot?.account && getBuiltinAISelectionScope() &&
        getBuiltinAIModels().some(model => model.id === modelId && model.capabilities.text)) {
        return {...workspace, modelId, statusVersion: snapshot.account.statusVersion};
    }
};
