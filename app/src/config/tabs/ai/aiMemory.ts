import type {SettingTabBuilder} from "../../setting/builder";
import {escapeHtmlTextAndAttr as escapeHtml} from "../../../util/escape";
import {fetchSyncPost} from "../../../util/fetch";
import {showMessage} from "../../../dialog/message";
import {aiConfigApi, AI_CONFIG_CHANGED_EVENT} from "./aiRuntime";
import {openMemoryManager} from "../../../ai/memory/manager";
import {memoryModelOptions} from "../../../ai/memory/state";
import {getReasoningEffortOptions} from "../../../ai/reasoningEffort";
import {genConfigItemMainHtml} from "../../render/fragments";
import {requestBuiltinAI, subscribeBuiltinAIAccount} from "../../../ai/builtinAccount";
import {BuiltinAISendCancelled, prepareBuiltinAISend} from "../../../ai/builtinDisclosure";
import {createBuiltinAIDefault, getBuiltinAIDefault, getBuiltinAIModels, getBuiltinAISelectionScope, getConfiguredBuiltinAIDefault, isBuiltinAIModelID} from "../../../ai/builtinSelection";
import {CLOUD_USER_CHANGED_EVENT} from "../cloudUser";

const enabledID = "ai.memory.enabled";
let changing = false;

const saveMemory = async (patch: Partial<Config.IMemory>, field?: "enabled" | "reasoningEffort") => {
    if (changing) return;
    const read = () => window.siyuan.config.ai.memory;
    const previous = {...read()};
    const next = {...previous, ...patch};
    changing = true;
    try {
        if (next.enabled && isBuiltinAIModelID(next.modelId)) {
            if (patch.builtinDefault?.modelId !== next.modelId && getBuiltinAIDefault("memory") !== next.modelId) return;
            const scope = getBuiltinAISelectionScope();
            const current = () => {
                const config = read();
                return scope && scope === getBuiltinAISelectionScope() && previous.enabled === config.enabled &&
                    previous.modelId === config.modelId && previous.reasoningEffort === config.reasoningEffort &&
                    previous.builtinDefault?.userId === config.builtinDefault?.userId &&
                    previous.builtinDefault?.statusVersion === config.builtinDefault?.statusVersion;
            };
            const {snapshotId, builtinRequestKey} = await prepareBuiltinAISend("automaticMemory", next.modelId, {
                reasoningEffort: next.reasoningEffort,
            });
            if (!current()) throw new BuiltinAISendCancelled();
            await requestBuiltinAI("authorizeMemory", {snapshotId, requestKey: builtinRequestKey});
            if (!current()) throw new BuiltinAISendCancelled();
        }
        await aiConfigApi.patch(field ? `memory.${field}` : "memory", field ? patch[field] : patch);
    } catch (error) {
        if (!(error instanceof BuiltinAISendCancelled)) showMessage(error instanceof Error ? error.message : String(error));
    } finally {
        changing = false;
    }
};

const canManageMemory = () => {
    const memory = window.siyuan.config.ai.memory;
    return memory?.enabled && (!memory.modelId || !isBuiltinAIModelID(memory.modelId) ||
        getConfiguredBuiltinAIDefault("memory")?.modelId === memory.modelId);
};

const mountMemoryControls = (root: HTMLElement) => {
    const manage = root.querySelector<HTMLButtonElement>("#manageMemory");
    const update = () => {
        if (!manage.isConnected) {
            window.removeEventListener(AI_CONFIG_CHANGED_EVENT, update);
            window.removeEventListener(CLOUD_USER_CHANGED_EVENT, update);
            return;
        }
        manage.classList.toggle("fn__none", !canManageMemory());
    };
    manage.addEventListener("click", () => {
        if (manage.isConnected && canManageMemory()) {
            openMemoryManager();
        }
    });
    update();
    window.addEventListener(AI_CONFIG_CHANGED_EVENT, update);
    window.addEventListener(CLOUD_USER_CHANGED_EVENT, update);
};

const mountMemorySelection = (root: HTMLElement, builtinOnly: boolean) => {
    const model = root.querySelector<HTMLSelectElement>("[data-memory-model]");
    const effort = root.querySelector<HTMLSelectElement>("[data-memory-effort]");
    const lang = window.siyuan.languages;
    let generation = 0;
    const updateEfforts = async () => {
        const current = ++generation;
        effort.disabled = true;
        const configured = window.siyuan.config.ai.memory?.modelId;
        if (configured && isBuiltinAIModelID(configured) && getBuiltinAIDefault("memory") !== configured) {
            effort.value = "";
            return;
        }
        const result = await fetchSyncPost("/api/ai/memory/capabilities", {});
        if (current !== generation || !root.isConnected || (configured && isBuiltinAIModelID(configured) &&
            getBuiltinAIDefault("memory") !== configured)) {
            return;
        }
        const selected = window.siyuan.config.ai.memory?.reasoningEffort || "";
        const supported = result.code === 0 ? result.data.efforts || [] : [];
        const options = getReasoningEffortOptions(lang).filter(option => !option.value || supported.includes(option.value));
        effort.innerHTML = options.map(option => `<option value="${option.value}">${escapeHtml(option.label)}</option>`).join("");
        if (selected && !options.some(option => option.value === selected)) {
            const unavailable = document.createElement("option");
            unavailable.value = selected;
            unavailable.textContent = `${selected} (${lang.disable})`;
            unavailable.disabled = true;
            effort.add(unavailable);
        }
        effort.value = selected;
        effort.disabled = result.code !== 0 || supported.length === 0;
        if (result.code !== 0 && model.value) {
            showMessage(result.msg);
        }
    };
    const renderModels = () => {
        const config = window.siyuan.config.ai;
        const builtin = getBuiltinAIModels().filter(option => option.capabilities.text);
        const configured = config.memory?.modelId || "";
        const selected = isBuiltinAIModelID(configured) ?
            getBuiltinAIDefault("memory") : (builtinOnly ? "" : configured);
        model.innerHTML = `<option value="">${escapeHtml(lang.aiSelectModel)}</option>` +
            memoryModelOptions(builtinOnly ? [] : config.providers || [], selected, builtin).map(option =>
                `<option value="${escapeHtml(option.id)}" ${option.unavailable ? "disabled" : ""}>${escapeHtml(option.label)}</option>`).join("");
        model.value = selected;
    };
    renderModels();
    model.addEventListener("focus", renderModels);
    const stopWatch = subscribeBuiltinAIAccount(() => {
        if (!model.disabled) {
            const before = model.value;
            renderModels();
            if (before !== model.value) void updateEfforts().catch(error => showMessage(String(error)));
        }
    });
    const observer = new MutationObserver(() => {
        if (!model.isConnected) {
            stopWatch();
            observer.disconnect();
        }
    });
    observer.observe(document.body, {childList: true, subtree: true});
    model.addEventListener("change", () => {
        const modelId = model.value;
        const paid = isBuiltinAIModelID(modelId);
        const builtinDefault = paid ? createBuiltinAIDefault(modelId) : null;
        if (paid && !builtinDefault) {
            renderModels();
            return;
        }
        model.disabled = true;
        effort.disabled = true;
        generation++;
        const patch = {modelId, reasoningEffort: "", ...(paid || window.siyuan.config.ai.memory?.builtinDefault ? {builtinDefault} : {})};
        void saveMemory(patch).finally(() => {
            model.disabled = false;
            renderModels();
            void updateEfforts().catch(error => showMessage(String(error)));
        });
    });
    effort.addEventListener("change", () => {
        if (!model.disabled && !effort.disabled) {
            if (isBuiltinAIModelID(model.value)) {
                effort.disabled = true;
                void saveMemory({reasoningEffort: effort.value}, "reasoningEffort").finally(() => {
                    void updateEfforts().catch(error => showMessage(String(error)));
                });
            } else {
                void saveMemory({reasoningEffort: effort.value}, "reasoningEffort");
            }
        }
    });
    void updateEfforts().catch(error => showMessage(String(error)));
};

export const registerAiMemoryGroup = (tab: SettingTabBuilder, builtinOnly = false) => {
    const lang = window.siyuan.languages;
    const group = tab.group("memory", lang.aiMemory);
    group.stack({
        key: "memoryControls",
        keywords: [lang.aiMemory, lang.aiMemoryEnabledTip, lang.aiMemoryServiceTip, lang.manage],
        afterMount: mountMemoryControls,
    }, stack => {
        stack.switch(enabledID, {
            desc: lang.aiMemoryEnabledTip,
            save: async value => {
                const control = document.getElementById(enabledID) as HTMLInputElement;
                if (control) control.disabled = true;
                if (!builtinOnly || value !== true || getBuiltinAIDefault("memory")) {
                    await saveMemory({enabled: value === true}, "enabled");
                }
                if (control?.isConnected) {
                    control.checked = window.siyuan.config.ai.memory?.enabled === true;
                    control.disabled = false;
                }
            },
        });
        stack.desc(lang.aiMemoryServiceTip).button({
            id: "manageMemory", label: lang.manage, icon: "iconSettings", hidden: () => !canManageMemory(),
        });
    });
    group.slot({
        key: "memorySelection",
        keywords: [lang.aiMemory, lang.apiModel],
        html: () => `<label class="fn__flex b3-label config-item">${genConfigItemMainHtml(lang.apiModel)}
<span class="fn__space"></span><select class="b3-select fn__flex-center fn__size200" data-memory-model></select></label>`,
    });
    group.slot({
        key: "memoryReasoningEffort",
        keywords: [lang.aiMemory, lang.reasoningEffortTooltip],
        html: () => `<label class="fn__flex b3-label config-item">${genConfigItemMainHtml(lang.reasoningEffortTooltip)}
<span class="fn__space"></span><select class="b3-select fn__flex-center fn__size200" data-memory-effort disabled></select></label>`,
        afterMount: root => mountMemorySelection(root, builtinOnly),
    });
};
