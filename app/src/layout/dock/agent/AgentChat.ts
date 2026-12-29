import type {AIReference} from "../../../types/api";
import {toggleMenu} from "../../../menus/menuToggle";
import {fetchWithAppId} from "../../../util/fetchWithAppId";
import {Model} from "../../Model";
import type {App} from "../../../index";
import {AGENT_USER_STOP, AgentHttpError, type BuiltinAgentTitleScope, fetchAgentSSE, watchAgentRun, IEditorContext, ISSEResult, IToolEffects} from "./agentSSE";
import {genUUID} from "../../../util/genID";
import {AGENT_QUOTE_SELECTOR, AgentQuote, quotePreview, readAgentQuote} from "./agentQuote";
import {bindSelectionCopy} from "./selectionCopy";
import {bindSelectionQuote} from "./selectionQuote";
import {rangeMarkdown} from "../../../ai/selectionMarkdown";
import {mountComposer, type AgentComposerData} from "./AgentComposer";
import {bindAgentComposerResize} from "./AgentComposerResize";
import {disabledWYSIWYG} from "../../../protyle/util/disabledWYSIWYG";
import {getAllEditor} from "../../getAll";
import {isCapabilityEnabled, listCapabilityManifests, lookupCapability} from "./frontendCapabilities";
import {AgentPermissionMode, AgentSession, SessionRevisionConflict, SessionStore} from "./SessionStore";
import {genAgentConfirmActionButtons, renderAgentConfirmDetails} from "./agentConfirmActions";
import {AgentSessionPanel} from "./AgentSessionPanel";
import {isInAndroid, setStorageVal, updateHotkeyAfterTip} from "../../../protyle/util/compatibility";
import {getAgentLute} from "../../../protyle/render/setLute";
import {escapeAriaLabel, escapeHtml, escapeHtmlTextAndAttr} from "../../../util/escape";
import {hideTooltip, showTooltip} from "../../../dialog/tooltip";
import {setPosition} from "../../../util/setPosition";
import {fetchPost} from "../../../util/fetch";
import {confirmDialog} from "../../../dialog/confirmDialog";
import {showMessage} from "../../../dialog/message";
import dayjs from "dayjs";
import {sendNotification} from "../../../plugin/platformUtils";
import {
    applyAgentUserEdit,
    buildAgentPresentationEntries,
    findAgentUserEntryIndex,
    formatAgentThinkingStats,
    getAgentThinkingDisplaySeconds,
    getAgentThinkingToolGroups,
    getAgentTurnContent,
    hasAgentExecutedToolsAfter,
    hasAgentModelSpecificContext,
    hasAgentThinkingStepDetails,
    isAgentAssistantContentFinalInTurn,
    isAgentRegenerateStateCurrent
} from "./AgentHistory";
import {
    bindAgentMessageEvents,
    copyAgentText,
    postRender,
    renderQuestionCardHTML,
    renderRetryCardHTML,
    renderTodoList,
    renderToolsLineHTML,
    renderWelcomeHTML
} from "./AgentMessageRenderer";
import {bindThinkingCardToggle, updateThinkingBody} from "../../../ai/thinkingCard";
import {getAgentReasoningEffort, setAgentReasoningEffort} from "./AgentReasoning";
import {getReasoningEffortOptions} from "../../../ai/reasoningEffort";
import {mountGroupedModelPicker, saveDefaultAIModel, type IGroupedModelPicker} from "../../../config/tabs/ai/aiProviderUi";
import {AI_CONFIG_CHANGED_EVENT} from "../../../config/tabs/ai/aiRuntime";
import {
    AGENT_STREAMING_MARKDOWN_CHANGED_EVENT,
    isAgentStreamingMarkdownEnabled
} from "../../../config/tabs/ai/agentStreamingMarkdown";
import {AgentStreamingMarkdown} from "./AgentStreamingMarkdown";
import {isEncryptedBox} from "../../../util/pathName";
import {Menu} from "../../../plugin/Menu";
import {getAgentDefaultModelID, getUsableAgentModels} from "./agentModel";
import {BuiltinAIError, getBuiltinAIAccount, getBuiltinAISession, subscribeBuiltinAIAccount} from "../../../ai/builtinAccount";
import {BuiltinAISendCancelled} from "../../../ai/builtinDisclosure";
import {getBuiltinAIDefault, getBuiltinAIModels, getBuiltinAISelectionScope, isBuiltinAIModelID} from "../../../ai/builtinSelection";
import {lookupBuiltinAIRequest, restorePendingBuiltinAIRequests, trackBuiltinAIRequest} from "../../../ai/builtinPending";
import {showBuiltinAIInsufficientFunds} from "../../../config/tabs/ai/builtinAIWallet";
import {AgentScrollStateMode, resolveAgentScrollState, resolveThinkingCardAnchor} from "./AgentScrollState";
import {AgentSessionRuns} from "./AgentSessionRuns";
import {AgentRunController, ManagedAgentRun, PendingAgentInteraction} from "./AgentRunController";
import {fullscreen} from "../../../protyle/breadcrumb/action";
import {AgentWelcomeGreeting} from "./AgentWelcomeGreeting";
import {AgentMessageQueue} from "./AgentMessageQueue";
import {clearAgentInteractionNotifications, notifyAgentInteraction} from "./agentNotification";
import {AgentNotificationTarget, parseAgentNotificationTarget} from "./agentNotificationTarget";
import {Constants} from "../../../constants";
/// #if !BROWSER
import {ipcRenderer} from "electron";
/// #endif

// 限制注入用户轮次上下文的可见块 ID 数量，以控制 token 开销。
// 与 kernel/agent/agent.go 中的 maxVisibleBlockIDs 保持一致。
const maxVisibleBlockIDs = 50;

const getNewSessionPermissionMode = (): AgentPermissionMode =>
    window.siyuan.storage?.[Constants.LOCAL_AGENT_PERMISSION_MODE] === "allowSession" ? "allowSession" : "confirm";

// 助手回复中的块引用链接使用 siyuan: 协议，消毒时显式允许；内嵌框架一律禁止。
const agentSanitizeOptions = {
    FORBID_TAGS: ["iframe", "frame", "frameset"],
    ALLOWED_URI_REGEXP: /^(?:(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|matrix|siyuan|web\+siyuan):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i,
};

export type AgentChatStatus = "idle" | "running";
export type AgentChatNotification = "confirm" | "done";

interface QueuedAgentMessage {
    id: string;
    sessionID: string;
    data: AgentComposerData;
    editorContext?: IEditorContext;
    builtinModel?: string;
    builtinSession?: string;
}

export interface AgentChatHost {
    element: HTMLElement;
    mobile?: boolean;
    mobileSidebar?: boolean;
    close: () => void;
    focus?: () => void;
    reveal?: () => void;
    openAiSetting?: () => void;
    onNavigate?: () => void;
    notify?: (type: AgentChatNotification) => void;
    onStatusChange?: (status: AgentChatStatus) => void;
}

type EntryBase = { id?: string };

type UserEntry = EntryBase & {
    type: "user";
    content: string;
    blockHTML?: string;
    references?: AIReference[];
    editorContext?: IEditorContext;
    timestamp?: number
};
type AgentSessionError = {message: string; userEntryID?: string; snapshotFailed?: boolean; canContinue?: boolean};

type SessionEntry =
    | UserEntry
    | (EntryBase & {
    type: "thinking";
    steps: Array<{
        reasoning: string;
        reasoningContent: string;
        roundID?: string;
        toolNames?: string[];
        toolCallIDs?: string[];
        content?: string
    }>;
    duration?: number
})
    | (EntryBase & {
    type: "assistant";
    content?: string;
    reasoningContent?: string;
    nativeContent?: {protocol: string; version: number; blocks: Array<Record<string, unknown>>};
    responseOutput?: Array<Record<string, unknown>>;
    responseOutputTokens?: number;
    roundID?: string;
    toolCalls?: Array<{
        id?: string;
        name: string;
        arguments: Record<string, unknown>;
        argumentsJSON?: string;
        result?: string;
        state?: string;
        providerData?: {
            google?: {
                thoughtSignature?: string
            }
        }
    }>;
    timestamp?: number
})
    | (EntryBase & { type: "confirm"; name: string; args: Record<string, unknown>; confirmID: string; effects?: IToolEffects; status?: string })
    | (EntryBase & {
    type: "question";
    questionID: string;
    questions: Array<Record<string, unknown>>;
    roundID?: string;
    status?: string;
    answers?: string[]
})
    | (EntryBase & { type: "todo"; result: string; callID?: string; roundID?: string })
    | (EntryBase & { type: "snapshot"; snapshotID: string; roundID?: string })
    | (EntryBase & { type: "rollback"; snapshotID: string });

type AgentToolCall = {
    id?: string;
    name: string;
    roundID?: string;
    arguments: Record<string, unknown>;
    result?: string;
};

type AgentToolCallView = {
    element: HTMLElement;
    startedAt: number;
};

type AgentThinkingStep = {
    reasoning: string;
    reasoningContent: string;
    roundID?: string;
    toolNames?: string[];
    toolCallIDs?: string[];
};

type AgentSessionRunViewState = {
    view?: DocumentFragment;
    entries: SessionEntry[];
    hasTitled: boolean;
    currentAIElement: HTMLElement | null;
    currentAssistantEntryId: string;
    currentThinkingEntryId: string;
    currentRoundID: string;
    currentContent: string;
    fullContent: string;
    contextTokens: number;
    contextTokenBreakdown: Record<string, number>;
    contextCachedTokens: number;
    contextLimit: number;
    compactionThreshold: number;
    requestStartTime: number;
    currentToolCalls: AgentToolCall[];
    renderedToolCalls: WeakMap<AgentToolCall, AgentToolCallView>;
    currentThinkingText: string;
    currentThinkingReasoning: string;
    currentThinkingReasoningContent: string;
    currentThinkingSteps: AgentThinkingStep[];
    currentThinkingDuration: number;
    pendingConfirms: SessionEntry[];
    currentToolLine: HTMLElement | null;
    hasInterveningCard: boolean;
    lastStepToolCount: number;
    permissionMode: AgentPermissionMode;
};

type ManagedAgentSessionRun = ManagedAgentRun<AgentSessionRunViewState>;

export class AgentChat extends Model {
    private welcomeGreeting = new AgentWelcomeGreeting();
    private welcomeObserver: IntersectionObserver;
    private host: AgentChatHost;
    private panelElement: HTMLElement;
    private messagesContainer: HTMLElement;
    private unbindSelectionCopy: () => void;
    private unbindSelectionQuote: () => void;
    private composerHost: HTMLElement;
    private composerResize?: ReturnType<typeof bindAgentComposerResize>;
    private composer: ReturnType<typeof mountComposer> | null = null;
    private sendBtn: HTMLElement;
    private stopBtn: HTMLButtonElement;
    private queueElement: HTMLElement;
    private queueRenderState = "";
    private queuedMessages = new AgentMessageQueue<QueuedAgentMessage>();
    private startingSessionID = "";
    private runRefreshTimer = 0;
    private runRefreshDelay = 500;
    private disconnectedRuns = new Map<string, {
        operationID?: string;
        turnID?: string;
        edit?: {entryID: string; data: AgentComposerData};
    }>();
    private sessionViewChanging = false;
    private destroyed = false;
    private notifiedSessions = new Set<string>();
    private pendingNotificationTarget?: AgentNotificationTarget;
    private navigatingNotification = false;
    private preserveNotificationDrafts = false;
    private notificationDrafts = new Map<string, {
        data: AgentComposerData;
        edit?: {entryID: string; data: AgentComposerData};
    }>();
    private notificationClickHandler = (_event: unknown, value: unknown) => {
        const target = parseAgentNotificationTarget(value);
        if (target) {
            this.pendingNotificationTarget = target;
            void this.processNotificationNavigation();
        }
    };
    private imageUploadButton: HTMLButtonElement;
    private imageFileUploadButton: HTMLButtonElement | null;
    private imageUploadInput: HTMLInputElement;
    private newSessionBtn: HTMLElement;
    private titleElement: HTMLElement;
    private sessionMenuBtn: HTMLElement;
    private sessionPanel: AgentSessionPanel;
    private sessionId = "";
    private sessionTitle = "";
    private initialSession: Promise<void>;
    private editorInsertions = new Map<string, (content: string) => boolean>();
    private pendingSessionTitle: string | null = null;
    private pendingSessionTitles = new Map<string, string>();
    private sessionTitleSaveInFlight = new Set<string>();
    private entries: SessionEntry[] = [];
    private hasTitled = false;
    private isStreaming = false;
    private currentAIElement: HTMLElement | null = null;
    private currentAssistantEntryId = "";
    private currentThinkingEntryId = "";
    private currentTurnID = "";
    private currentRoundID = "";
    private recoveryCommitTurnIDs = new Map<string, string>();
    private pendingRecoverySessionIDs = new Set<string>();
    // 错误提示按会话和用户轮次保留，恢复重绘时重新显示，不参与模型上下文。
    private sessionErrors = new Map<string, AgentSessionError>();
    private recoveryInFlightSessionIDs = new Set<string>();
    private lute: Lute;
    private streamingMarkdownEnabled = isAgentStreamingMarkdownEnabled();
    private streamingMarkdown: AgentStreamingMarkdown | undefined;
    private streamingMarkdownBody: HTMLElement | undefined;
    private currentContent = "";
    private fullContent = "";
    private contextTokens = 0;
    private contextTokenBreakdown: Record<string, number> = {};
    private contextCachedTokens = 0;
    private contextLimit = 0;
    private compactionThreshold = 0;
    private tokenPopup: HTMLElement | null = null;
    private tokenPopupShowTimer = 0;
    private tokenPopupHideTimer = 0;
    private tokenPopupOutsideClickHandler: (() => void) | null = null;
    private tokenPopupResizeHandler: (() => void) | null = null;
    private sessionCreatedAt = 0;
    private requestStartTime = 0;
    private tokenDisplayEl: HTMLElement;
    private defaultTitle = "";
    private currentToolCalls: AgentToolCall[] = [];
    private renderedToolCalls = new WeakMap<AgentToolCall, AgentToolCallView>();
    private abortController: AbortController | null = null;
    private sessionRuns = new AgentSessionRuns<PendingAgentInteraction, ISSEResult, AgentSessionRunViewState>();
    private sessionViewChange = Promise.resolve();
    private currentThinkingText = "";
    private currentThinkingReasoning = "";
    private currentThinkingReasoningContent = "";
    private editingUserEntryID = "";
    private editingComposer: ReturnType<typeof mountComposer> | null = null;
    private pendingEditDraft: { entryID: string; data: AgentComposerData } | null = null;
    // thinking step 只保留工具名与调用 ID（去重：arguments/result 仅在 assistant entry 存一份），
    // 不再保存 text（"已思考：Xs" 由 i18n 在渲染时从 duration 生成）。
    private currentThinkingSteps: AgentThinkingStep[] = [];
    // 当前请求的思考耗时（秒）。持久化为 entry.duration，"已思考"文本不落盘。
    private currentThinkingDuration = 0;
    private pendingConfirms: SessionEntry[] = [];
    private currentToolLine: HTMLElement | null = null;
    private hasInterveningCard = false;
    private modelSelect: HTMLButtonElement;
    private groupedModelPicker?: IGroupedModelPicker;
    private selectedModel: string;
    private builtinSelectionSession: string;
    private builtinDefaultOwner?: string;
    private modelPickedForView = false;
    private stopBuiltinAccountWatch?: () => void;
    private defaultModelID = "";
    private modelOptions: Array<{ id: string; name: string }> = [];
    // 思考等级菜单使用本地保存的偏好初始化。
    private reasoningEffortButton: HTMLButtonElement;
    private selectedReasoningEffort = getAgentReasoningEffort();
    private permissionButton: HTMLButtonElement;
    private permissionMode: AgentPermissionMode = "confirm";
    private buttonOptions: HTMLElement;
    private buttonOptionsResizeObserver: ResizeObserver | null = null;
    private buttonOptionsLabelObserver: MutationObserver | null = null;
    private userScrolledUp = false;
    private programmaticScroll = false;
    private programmaticScrollGeneration = 0;
    private stickResizeObserver: ResizeObserver | null = null;
    // 按会话保存的距底部距离（scrollHeight - scrollTop），用于切换会话与开关 dock 面板后恢复滚动位置。
    // 用距底距离而非绝对 scrollTop：dock 展开/折叠有宽高过渡，期间 scrollHeight 变化，
    // 距底距离与之无关，恢复后能定位到同样的相对位置。
    private scrollBottomBySession: Map<string, number> = new Map();
    // 面板可见性：dock 关闭时容器尺寸归零、浏览器把 scrollTop 钳制到 0，折叠期间不记录滚动位置。
    private layoutVisible = true;
    private layoutResizeObserver: ResizeObserver | null = null;
    private settingDialogObserver: MutationObserver | null = null;
    private scrollBottomBtn: HTMLElement;
    private navRail: HTMLElement;
    // 导航预览按指针纵坐标解析，重复移入同一标记时不重建提示框。
    private navPointer: {y: number} | null = null;
    private navPreviewMarker: HTMLElement | null = null;
    private navPreviewId = "";
    private navPreviewShown = false;
    // 镜像态：当前会话正由其他实例流式对话，本实例处于只读占位锁定，期间不重绘当前视图。
    // 由 ws 的 streamStart/streamEnd 事件驱动，与发起者的 isStreaming 互斥（发起者走 SSE）。
    private mirrorLocked = false;
    private mirrorPlaceholderEl: HTMLElement | null = null;
    // 思考计时器：流式进行时每秒刷新未完成思考卡片的标题。
    private thinkingTimerId = 0;
    // 上一个 thinking step 快照时 currentToolCalls 的长度基准，
    // 用于计算本轮新增的工具（避免 step.toolNames 累积重复历史工具）。
    private lastStepToolCount = 0;

    constructor(app: App, host: AgentChatHost) {
        super({app: app});
        this.host = host;
        this.panelElement = host.element;
        this.lute = getAgentLute({
            emojiSite: "/emojis",
            emojis: {},
            sanitize: true
        });
        this.defaultTitle = window.siyuan.languages.agentChat || "Agent";
        this.sessionTitle = this.defaultTitle;
        this.initUI();
        this.bindEvents();
        this.stopBuiltinAccountWatch = subscribeBuiltinAIAccount(() => {
            if (getBuiltinAIAccount()?.account) restorePendingBuiltinAIRequests();
            this.checkConfigChanged();
        });
        // 接入 ws 以接收跨实例的会话变更通知（agentSessionChanged）。
        // AgentChat dock 是单例常驻，ws 随之常驻，与 Backlink/Bookmark 等现有 dock 一致。
        this.connect({
            id: genUUID(),
            type: "agentChat",
            msgCallback: (data) => this.onWsMessage(data),
        });
        // AI 配置保存后主动刷新模型列表；window focus 和设置对话框关闭监听用于兜底其他配置更新入口。
        window.addEventListener(AI_CONFIG_CHANGED_EVENT, this.checkConfigChangedHandler);
        window.addEventListener("focus", this.checkConfigChangedHandler);
        window.addEventListener(AGENT_STREAMING_MARKDOWN_CHANGED_EVENT, this.checkStreamingMarkdownChanged);
        // 设置对话框是 SiYuan 内部模态，关闭时 window 不失焦，focus 事件不触发。
        // 监听 body 子节点变化，当含 .config__panel 的设置 dialog 被移除时即时刷新。
        this.settingDialogObserver = new MutationObserver(() => {
            if (!document.querySelector(".config__panel")) {
                this.checkConfigChanged();
            }
        });
        this.settingDialogObserver.observe(document.body, {childList: true, subtree: false});
        // 桌面只观察聊天面板；移动端由侧栏确认展开状态驱动，避免将滑动预览记作打开。
        if (!host.mobile) {
            this.welcomeObserver = new IntersectionObserver(entries => {
                const entry = entries[entries.length - 1];
                this.setWelcomeVisible(entry.isIntersecting && entry.intersectionRatio >= 0.01 &&
                    entry.intersectionRect.width > 0 && entry.intersectionRect.height > 0);
            }, {threshold: 0.01});
            this.welcomeObserver.observe(this.panelElement);
        }
        /// #if !BROWSER
        if (process.platform === "win32") {
            ipcRenderer.on(Constants.SIYUAN_AGENT_NOTIFICATION, this.notificationClickHandler);
        }
        /// #endif
    }

    public destroy() {
        this.stopBuiltinAccountWatch?.();
        this.unbindSelectionCopy?.();
        this.unbindSelectionQuote?.();
        this.destroyed = true;
        window.clearTimeout(this.runRefreshTimer);
        this.sessionRuns.disconnect();
        this.pendingNotificationTarget = undefined;
        this.notifiedSessions.forEach(sessionID => clearAgentInteractionNotifications(sessionID));
        this.notifiedSessions.clear();
        this.notificationDrafts.clear();
        /// #if !BROWSER
        if (process.platform === "win32") {
            ipcRenderer.removeListener(Constants.SIYUAN_AGENT_NOTIFICATION, this.notificationClickHandler);
        }
        /// #endif
        this.queuedMessages = new AgentMessageQueue<QueuedAgentMessage>();
        this.composerResize?.destroy();
        this.welcomeObserver?.disconnect();
        super.destroy();
    }

    public setWelcomeVisible(visible: boolean) {
        if (this.welcomeGreeting.setVisible(visible, this.entries.length === 0) &&
            this.messagesContainer.querySelector(".agent-welcome")) {
            this.showWelcome();
        }
    }

    private checkConfigChangedHandler = () => {
        this.checkConfigChanged();
    };

    // 比较 window.siyuan.config.ai 的实际可用模型及默认模型与缓存，不一致则刷新。
    // 仅当处于欢迎页（无会话内容）时重渲染，以便从无模型提示块切回示例或反之；
    // 有会话内容时不重绘（避免破坏对话），refreshModelOptions 内已刷新 trigger 显示。
    private checkConfigChanged() {
        this.checkStreamingMarkdownChanged();
        if (this.builtinDefaultOwner === undefined && this.entries.length === 0 && !this.modelPickedForView) {
            this.builtinDefaultOwner = getBuiltinAISession() || undefined;
        }
        const {options: actualOptions, defaultID: actualDefaultModelID} = this.availableModels();
        const optionsChanged = actualOptions.length !== this.modelOptions.length || actualOptions.some((option, index) =>
            option.id !== this.modelOptions[index].id || option.name !== this.modelOptions[index].name);
        const defaultChanged = actualDefaultModelID !== this.defaultModelID;
        const paidScopeChanged = isBuiltinAIModelID(this.selectedModel) && this.builtinSelectionSession !== getBuiltinAISelectionScope();
        if (!optionsChanged && !defaultChanged && !paidScopeChanged) {
            return;
        }
        this.refreshModelOptions(defaultChanged && this.entries.length === 0 && !this.modelPickedForView);
        if (this.entries.length === 0 && this.messagesContainer.querySelector(".agent-welcome")) {
            this.showWelcome();
        }
    }

    private checkStreamingMarkdownChanged = () => {
        const enabled = isAgentStreamingMarkdownEnabled();
        if (enabled === this.streamingMarkdownEnabled) {
            return;
        }
        this.streamingMarkdownEnabled = enabled;
        this.cancelTokenUpdate();
        const body = this.currentAIElement?.querySelector<HTMLElement>(".agent-chat__body--streaming");
        if (!body) {
            return;
        }
        if (enabled) {
            this.updateStreamingMarkdown(body);
        } else {
            body.classList.remove("agent-chat__body--streaming-markdown");
            body.textContent = this.currentContent;
        }
    };

    private initUI() {
        const panel = this.panelElement;
        panel.classList.add("fn__flex-column", "file-tree", "sy__agentChat", "dockPanel");
        panel.classList.toggle("sy__agentChat--mobile", !!this.host.mobile);

        const L = window.siyuan.languages;

        panel.innerHTML = '<div class="block__icons fn__hidescrollbar">' +
            (this.host.mobile && !this.host.mobileSidebar ? '<span data-type="back" class="block__icon ariaLabel" aria-label="' + L.back + '">' +
                '<svg><use xlink:href="#iconLeft"></use></svg></span>' : "") +
            (this.host.mobile ? '<div class="block__logo fn__flex-1">' +
                '<span class="agent-chat__title fn__ellipsis">' + this.defaultTitle + "</span>" +
                '<span class="fn__space--small"></span>' +
                '<span class="b3-chip b3-chip--middle b3-chip--info fn__flex-shrink">' + escapeHtml(L.aiGeneratedContent) + "</span></div>" :
                '<div class="block__logo fn__flex-1 agent-chat__title">' + this.defaultTitle + "</div>") +
            '<span data-type="new-session" class="block__icon ariaLabel" data-position="north" aria-label="' + (L.agentNewSession || "New Session") + '">' +
            '<svg><use xlink:href="#iconAdd"></use></svg>' +
            "</span>" +
            '<span class="fn__space"></span>' +
            '<span data-type="session-menu" class="block__icon ariaLabel" data-position="north" aria-label="' + L.manageSessions + '">' +
            '<svg><use xlink:href="#iconFolderClock"></use></svg>' +
            "</span>" +
            '<span class="fn__space"></span>' +
            (!this.host.mobile ? '<span data-type="fullscreen" class="block__icon ariaLabel" data-position="north" aria-label="' + L.fullscreen + '">' +
                '<svg><use xlink:href="#iconFullscreen"></use></svg></span><span class="fn__space"></span>' : "") +
            (!this.host.mobile || !this.host.mobileSidebar ? '<span data-type="' + (this.host.mobile ? "close" : "min") +
                '" class="block__icon ariaLabel" data-position="north" aria-label="' +
                (this.host.mobile ? window.siyuan.languages.close : window.siyuan.languages.min +
                    updateHotkeyAfterTip(window.siyuan.config.keymap.general.closeTab.custom)) + '">' +
                '<svg><use xlink:href="#' + (this.host.mobile ? "iconCloseRound" : "iconMin") + '"></use></svg>' +
                "</span>" : "") +
            "</div>" +
            '<div class="agent-chat fn__flex-column fn__flex-1">' +
            '<div class="agent-chat__messages-wrap">' +
            '<div class="agent-chat__messages fn__flex-1"></div>' +
            '<span class="agent-chat__scroll-bottom ariaLabel" data-position="west" aria-label="' + L.scrollToBottom + '"><svg><use xlink:href="#iconArrowDown"></use></svg></span>' +
            "</div>" +
            '<div class="agent-chat__input-area">' +
            '<div class="agent-chat__queue fn__none" aria-live="polite"></div>' +
            '<div class="agent-chat__input-resize" data-prevent-swipe="true"><span class="protyle-block-resize" data-resize-axis="height" ' +
            'role="separator" aria-orientation="horizontal" tabindex="0" aria-label="' + escapeAriaLabel(L.height) + '"></span></div>' +
            '<div class="agent-chat__composer-host"></div>' +
            '<div class="agent-chat__buttons">' +
            '<div class="agent-chat__button-options">' +
            '<button type="button" class="b3-button b3-button--icon b3-button--cancel ariaLabel" data-type="agent-phrases" aria-label="' +
            escapeAriaLabel(L.agentQuickPhrases) + '"><svg><use xlink:href="#iconSparkles"></use></svg></button>' +
            '<button class="agent-chat__image-upload b3-button b3-button--icon b3-button--cancel ariaLabel" aria-label="' +
            escapeAriaLabel(L.insertImage) + '" type="button"><svg><use xlink:href="#iconImage"></use></svg></button>' +
            (isInAndroid() ? '<button class="b3-button b3-button--icon b3-button--cancel ariaLabel" data-type="image-file-upload" aria-label="' +
                escapeAriaLabel(L.agentImageFromFiles) + '" type="button"><svg><use xlink:href="#iconFolder"></use></svg></button>' : "") +
            '<input class="agent-chat__image-upload-input fn__none" type="file" multiple="multiple">' +
            '<button class="b3-select b3-select--noborder agent-chat__permission ariaLabel" data-menu="true" data-position="n" type="button">' +
            '<svg class="agent-chat__permission-icon"><use xlink:href="#iconShieldCheck"></use></svg>' +
            '<span class="agent-chat__permission-label"></span></button>' +
            '<span class="fn__flex-1"></span>' +
            '<span class="agent-chat__tokens fn__none b3-button b3-button--icon b3-button--cancel" aria-label="' + (L.tokenUsage || "Context Usage") + '">' +
            '<svg viewBox="0 0 24 24">' +
            '<circle class="agent-chat__tokens-track" cx="12" cy="12" r="9" stroke-width="3"></circle>' +
            '<circle class="agent-chat__tokens-arc" cx="12" cy="12" r="9" stroke-width="3" stroke-dasharray="0 56.55"></circle>' +
            "</svg>" +
            "</span>" +
            '<button class="b3-select b3-select--noborder agent-chat__model-picker ariaLabel" data-type="groupedModelPicker" data-group="agent" data-model-id="" data-menu="true" data-position="n" type="button">' +
            '<svg class="agent-chat__model-picker-icon"><use xlink:href="#iconAtom"></use></svg>' +
            '<span class="agent-chat__model-picker-label" data-type="groupedModelPickerLabel"></span></button>' +
            '<button class="b3-select b3-select--noborder agent-chat__reasoning-effort ariaLabel" data-menu="true" aria-label="' +
            (L.reasoningEffortTooltip || "Reasoning effort") + '" type="button">' +
            '<svg class="agent-chat__reasoning-effort-icon"><use xlink:href="#iconBrain"></use></svg>' +
            '<span class="agent-chat__reasoning-effort-label"></span></button>' +
            "</div>" +
            '<button class="agent-chat__send b3-button b3-button--icon b3-button--text ariaLabel" aria-label="' +
            escapeAriaLabel((L.agentSendTask || L.agentSend || "Send") +
                updateHotkeyAfterTip(window.siyuan.config.keymap.general.agentSend.custom)) +
            '"><svg><use xlink:href="#iconSend"></use></svg></button>' +
            '<button class="agent-chat__stop b3-button b3-button--icon b3-button--cancel fn__none ariaLabel" aria-label="' + (L.agentStop || "Stop") + '"><svg><use xlink:href="#iconSquareStop"></use></svg></button>' +
            "</div>" +
            "</div>" +
            "</div>";

        this.messagesContainer = panel.querySelector(".agent-chat__messages") as HTMLElement;
        this.composerHost = panel.querySelector(".agent-chat__composer-host") as HTMLElement;
        this.composerResize?.destroy();
        this.composerResize = bindAgentComposerResize(panel, this.composerHost,
            panel.querySelector(".agent-chat__input-resize .protyle-block-resize"));
        this.sendBtn = panel.querySelector(".agent-chat__send") as HTMLElement;
        this.stopBtn = panel.querySelector(".agent-chat__stop") as HTMLButtonElement;
        this.queueElement = panel.querySelector(".agent-chat__queue");
        this.queueRenderState = "";
        this.imageUploadButton = panel.querySelector(".agent-chat__image-upload") as HTMLButtonElement;
        this.imageFileUploadButton = panel.querySelector<HTMLButtonElement>('[data-type="image-file-upload"]');
        this.imageUploadInput = panel.querySelector(".agent-chat__image-upload-input") as HTMLInputElement;
        this.newSessionBtn = panel.querySelector('.block__icon[data-type="new-session"]') as HTMLElement;
        this.sessionMenuBtn = panel.querySelector('.block__icon[data-type="session-menu"]') as HTMLElement;
        this.titleElement = panel.querySelector(".agent-chat__title") as HTMLElement;
        this.tokenDisplayEl = panel.querySelector(".agent-chat__tokens") as HTMLElement;
        this.modelSelect = panel.querySelector('[data-type="groupedModelPicker"]') as HTMLButtonElement;
        this.reasoningEffortButton = panel.querySelector(".agent-chat__reasoning-effort") as HTMLButtonElement;
        this.permissionButton = panel.querySelector(".agent-chat__permission") as HTMLButtonElement;
        this.buttonOptions = panel.querySelector(".agent-chat__button-options") as HTMLElement;
        const phrases = panel.querySelector<HTMLElement>('[data-type="agent-phrases"]');
        phrases.addEventListener("click", async () => {
            const id = this.sessionId;
            const {openAgentPhrases} = await import("../../../ai/actions");
            openAgentPhrases(phrases, (instruction, send) => {
                if (this.sessionId !== id || !this.composer || this.editingComposer || this.composer.isUploading() ||
                    this.startingSessionID || this.sessionViewChanging) return;
                this.composer.applyPhrase(instruction);
                this.updateSendButtonState();
                if (send) {
                    void this.sendMessage();
                } else {
                    this.composer.focus(true);
                }
            });
        });
        this.initPermissionMenu();
        this.initReasoningEffortMenu();
        this.scrollBottomBtn = panel.querySelector(".agent-chat__scroll-bottom") as HTMLElement;
        this.messagesContainer.addEventListener("wheel", (event: WheelEvent) => {
            if (event.deltaY < 0) {
                this.programmaticScrollGeneration++;
                this.programmaticScroll = false;
                this.userScrolledUp = true;
            }
        }, {passive: true});
        this.messagesContainer.addEventListener("scroll", () => {
            const {scrollTop, scrollHeight, clientHeight} = this.messagesContainer;
            // 仅在面板有效展开时记录滚动位置：dock 折叠过渡期间容器尺寸归零、浏览器把 scrollTop
            // 钳制到 0，该过程会触发 scroll 事件；若不据尺寸排除，会污染保存的距底距离。
            // 用 clientHeight 判定（折叠时为 0），比 layoutVisible 标志更可靠——后者由
            // ResizeObserver 异步设置，可能与本事件交错。
            if (this.layoutVisible && clientHeight > 0 && this.sessionId) {
                this.scrollBottomBySession.set(this.sessionId, scrollHeight - scrollTop);
            }
            if (this.programmaticScroll) {
                return;
            }
            this.syncScrollState("user");
            this.updateActiveMarker();
        }, {passive: true});

        const messagesWrap = panel.querySelector(".agent-chat__messages-wrap") as HTMLElement;
        this.initNavRail(messagesWrap);
        panel.addEventListener("click", (event: MouseEvent) => {
            const element = (event.target as HTMLElement).closest(AGENT_QUOTE_SELECTOR);
            const quote = element && readAgentQuote(element);
            if (!quote) {
                return;
            }
            event.preventDefault();
            event.stopPropagation();
            const source = quote.source;
            if (source.kind === "selection") {
                this.host.onNavigate?.();
                void import("../../../ai/editorAgent").then(({openQuotedSelection}) => openQuotedSelection(this.app, quote));
            } else if (source.sessionID === this.sessionId) {
                this.jumpToMessage(source.id);
            } else {
                void this.switchSession(source.sessionID).then(() => {
                    if (this.sessionId === source.sessionID) this.jumpToMessage(source.id);
                });
            }
        }, true);

        this.initModelSelect();

        this.composer = mountComposer(this.composerHost, () => {
            this.sendMessage();
        }, () => {
            // 内容变化时刷新发送按钮可用性（含用户输入、IME、程序化 clear 等所有 doc 变更）。
            this.updateSendButtonState();
        }, {
            placeholder: this.host.mobile ? this.mobileComposerPlaceholder() : undefined,
        });
        this.sessionPanel = new AgentSessionPanel(
            this.sessionMenuBtn,
            this.panelElement,
            () => this.sessionId,
            () => this.defaultTitle,
            {
                onSwitch: (id) => this.switchSession(id),
                onDelete: (id) => this.deleteSession(id),
                onDeleteMany: (ids) => this.deleteSessions(ids),
                isBusy: (id) => this.isSessionBusy(id),
                onRename: async (id, title) => {
                    const sessionRunning = !!this.sessionRuns.get(id);
                    if (id === this.sessionId) {
                        this.sessionTitle = title;
                        this.titleElement.textContent = title;
                        // 当前轮次开始前后都依赖同一个内容修订号。流式中只更新本地标题，
                        // 由终止提交一并落盘，避免元数据保存抢先递增修订号。
                        if (sessionRunning || this.isStreaming || this.currentTurnID) {
                            this.pendingSessionTitle = title;
                            this.pendingSessionTitles.set(id, title);
                            return;
                        }
                    } else if (sessionRunning) {
                        this.pendingSessionTitles.set(id, title);
                        return;
                    }
                    this.pendingSessionTitles.delete(id);
                    await SessionStore.rename(id, title);
                },
                getStatus: (id) => this.sessionRuns.resolveStatus(id),
                getTitle: (id) => this.pendingSessionTitles.get(id),
            },
            !!this.host.mobile,
        );
        // 监听滚动容器尺寸：dock 面板折叠时容器尺寸归零、浏览器把 scrollTop 钳制到 0；
        // 面板重新展开后恢复当前会话的滚动位置，普通尺寸变化则重新校验按钮状态。
        // dock 展开/折叠有 CSS 宽高过渡（约 0.2s），过渡期间 scrollHeight 随尺寸变化，
        // 故在折叠→展开转换后用 rAF 循环持续校正约 320ms，覆盖过渡动画直到布局稳定。
        this.layoutResizeObserver = new ResizeObserver(() => {
            const collapsed = this.messagesContainer.clientWidth === 0 || this.messagesContainer.clientHeight === 0;
            if (collapsed) {
                this.streamingMarkdown?.cancel();
                this.layoutVisible = false;
                return;
            }
            // 仅在「刚从折叠恢复」时启动一次校正循环，避免干扰正常滚动 / 流式输出。
            if (!this.layoutVisible) {
                this.layoutVisible = true;
                const body = this.currentAIElement?.querySelector<HTMLElement>(".agent-chat__body--streaming");
                if (this.streamingMarkdownEnabled && body) {
                    this.updateStreamingMarkdown(body);
                }
                const saved = this.scrollBottomBySession.get(this.sessionId) ?? 0;
                this.restoreScrollToBottom(saved);
                return;
            }
            if (!this.programmaticScroll) {
                this.syncScrollState("reconcile");
            }
        });
        this.layoutResizeObserver.observe(this.messagesContainer);

        // 仅在三个选项的文字都能完整显示时保留标签，避免窄侧栏中出现零碎的截断文字。
        this.buttonOptionsResizeObserver = new ResizeObserver(() => this.updateButtonOptionsLayout());
        this.buttonOptionsResizeObserver.observe(this.buttonOptions);
        this.buttonOptionsLabelObserver = new MutationObserver(() => this.updateButtonOptionsLayout());
        this.buttonOptionsLabelObserver.observe(this.buttonOptions, {childList: true, characterData: true, subtree: true});
        this.updateButtonOptionsLayout();

        this.initialSession = this.initSessions();
    }

    private initModelSelect() {
        this.refreshModelOptions();
        this.groupedModelPicker = mountGroupedModelPicker(this.panelElement, "agent", {
            menuId: "agent-chat-model-picker",
            getSelectedModelId: () => this.selectedModel,
            onSelect: (nextModel) => {
                const previousModel = this.selectedModel;
                if (!nextModel || nextModel === previousModel) {
                    return;
                }
                if (!hasAgentModelSpecificContext(this.entries)) {
                    this.chooseModel(nextModel);
                    return;
                }
                const sessionID = this.sessionId;
                const builtinScope = isBuiltinAIModelID(nextModel) ? getBuiltinAISelectionScope() : "";
                confirmDialog({
                    titleIcon: "iconTriangleAlert",
                    title: window.siyuan.languages.confirm,
                    text: window.siyuan.languages.agentModelSwitchWarning,
                    confirm: () => {
                        if (this.sessionId !== sessionID || this.selectedModel !== previousModel ||
                            (isBuiltinAIModelID(nextModel) && (!builtinScope || builtinScope !== getBuiltinAISelectionScope())) ||
                            !this.modelOptions.some(option => option.id === nextModel)) {
                                this.updateModelLabel();
                                return;
                            }
                        this.chooseModel(nextModel);
                        this.updateModelLabel();
                    },
                    cancel: () => {
                        this.updateModelLabel();
                    },
                });
            },
        });
        // 无模型时拦截下拉展开，改为打开设置 - 人工智能面板（动态 import 避免循环依赖）。
        this.modelSelect.addEventListener("mousedown", (e: MouseEvent) => {
            if (this.modelOptions.length > 0) {
                return;
            }
            e.preventDefault();
            this.openAiSetting();
        });
    }

    // 打开设置面板并切换到「人工智能」tab。动态 import config 模块避免与 AgentChat 的循环依赖。
    private async openAiSetting() {
        if (this.host.openAiSetting) {
            this.host.openAiSetting();
            return;
        }
        const {openSetting} = await import("../../../config");
        // openSetting 若已有设置对话框会先销毁重建，先检测复用避免闪烁。
        const existing = window.siyuan.dialogs.find(d => d.element.querySelector(".config__tab-container"));
        if (!existing) {
            openSetting(this.app, "ai");
        } else {
            existing.element.querySelector<HTMLElement>(".config__tab-scroll [data-name='ai']")?.click();
        }
    }

    public async continueEditorTask(id: string, prompt: string, result: string, insert: (content: string) => boolean) {
        await this.initialSession;
        if (!this.editorInsertions.has(id)) {
            const timestamp = Date.now();
            await SessionStore.save({
                id, title: window.siyuan.languages.aiEdit, createdAt: timestamp, updatedAt: timestamp,
                permissionMode: "confirm", entries: [
                    {type: "user", id: SessionStore.newSessionId(), content: prompt, timestamp},
                    {type: "assistant", id: SessionStore.newSessionId(), content: result, timestamp},
                ],
            });
            this.editorInsertions.set(id, insert);
        }
        await this.switchSession(id);
        void this.sessionPanel?.refresh();
        if (this.sessionId !== id) return false;
        this.composer.focus();
        return true;
    }

    public async insertQuote(quote: AgentQuote, inBackground = false) {
        try {
            await this.initialSession;
            await this.sessionViewChange;
            if (!this.destroyed) {
                const count = (this.editingComposer || this.composer)?.insertQuote(quote, inBackground);
                if (count) return count;
            }
        } catch (error) {
            console.error(error);
        }
        showMessage(window.siyuan.languages.agentQuoteInsertFailed, 3000, "error");
    }

    private bindQuoteAction(actions: HTMLElement, message: HTMLElement, content: string) {
        const body = message.querySelector<HTMLElement>(".agent-chat__body");
        const id = message.dataset.messageId;
        if (!id || !body || !content) {
            return;
        }
        const button = document.createElement("button");
        button.type = "button";
        button.className = "block__icon block__icon--show ariaLabel";
        button.setAttribute("aria-label", window.siyuan.languages.agentQuote);
        button.innerHTML = '<svg><use xlink:href="#iconQuote"></use></svg>';
        const getPassage = () => {
            const sel = body.ownerDocument.getSelection();
            const range = sel?.rangeCount ? sel.getRangeAt(0) : undefined;
            if (range && !range.collapsed && body.contains(range.commonAncestorContainer)) {
                return {text: range.toString(), range: range.cloneRange()};
            }
        };
        let selected: ReturnType<typeof getPassage>;
        button.addEventListener("pointerdown", (event) => {
            selected = getPassage();
            event.preventDefault();
        });
        button.addEventListener("click", (event) => {
            event.stopPropagation();
            const passage = selected || getPassage();
            selected = undefined;
            this.quoteMessage(message, passage?.text || content, !passage?.text, passage?.range);
        });
        actions.prepend(button);
    }

    private quoteMessage(message: HTMLElement, text: string, whole: boolean, range?: Range) {
        const body = message.querySelector(".agent-chat__body");
        const markdown = !whole && range && body?.contains(range.commonAncestorContainer) && range.toString() === text ?
            rangeMarkdown(this.lute, range, body) : undefined;
        void this.insertQuote({text, markdown: markdown?.trim() !== text.trim() ? markdown : undefined, source: {
            id: message.dataset.messageId, sessionID: this.sessionId,
            kind: message.classList.contains("agent-chat__msg--user") ? "user" : "assistant", whole,
        }});
    }

    public async insertBlockMentions(mentions: Array<{ id: string; label: string }>) {
        await this.initialSession;
        await this.sessionViewChange;
        if (!this.destroyed) (this.editingComposer || this.composer)?.insertMentions(mentions);
    }

    public back(): boolean {
        if (!this.sessionPanel?.isOpen()) {
            return false;
        }
        this.sessionPanel.close();
        return true;
    }

    private mobileComposerPlaceholder() {
        const placeholder = window.siyuan.languages.agentInputPlaceholder || "";
        return placeholder.split(/[,，、،؛।]/)[0] || window.siyuan.languages.agentChat;
    }

    private availableModels() {
        const config = window.siyuan.config.ai;
        const owned = getUsableAgentModels(config).filter(model => !isBuiltinAIModelID(model.id));
        const builtin = getBuiltinAIModels().filter(model => model.capabilities.text).map(model => ({id: model.id, name: model.label}));
        const customDefault = getAgentDefaultModelID(config, owned);
        const builtinDefault = this.builtinDefaultOwner && this.builtinDefaultOwner === getBuiltinAISession() ? getBuiltinAIDefault("agent") : "";
        return {options: [...owned, ...builtin], customDefault, defaultID: builtinDefault || customDefault};
    }

    private selectModel(modelID: string) {
        this.selectedModel = modelID;
        this.builtinSelectionSession = isBuiltinAIModelID(modelID) ? getBuiltinAISelectionScope() : "";
        this.updateSendButtonState();
    }

    private chooseModel(modelID: string) {
        this.modelPickedForView = true;
        this.selectModel(modelID);
        saveDefaultAIModel("agent", modelID);
    }

    refreshModelOptions(resetToDefault = false) {
        const {options, defaultID, customDefault} = this.availableModels();
        this.defaultModelID = defaultID;
        this.modelOptions = options;
        const stillValid = this.selectedModel && options.some(o => o.id === this.selectedModel) &&
            (!isBuiltinAIModelID(this.selectedModel) || this.builtinSelectionSession === getBuiltinAISelectionScope());
        if (resetToDefault || !stillValid) {
            this.selectModel(resetToDefault ? defaultID : customDefault);
        }
        this.updateModelLabel();
        this.updateSendButtonState();
    }

    private updateModelLabel() {
        this.groupedModelPicker?.update();
    }

    private updateButtonOptionsLayout() {
        const options = [
            {
                button: this.permissionButton,
                label: this.permissionButton.querySelector<HTMLElement>(".agent-chat__permission-label"),
            },
            {
                button: this.modelSelect,
                label: this.modelSelect.querySelector<HTMLElement>(".agent-chat__model-picker-label"),
            },
            {
                button: this.reasoningEffortButton,
                label: this.reasoningEffortButton.querySelector<HTMLElement>(".agent-chat__reasoning-effort-label"),
            },
        ];
        options.forEach(({button, label}) => {
            const text = label?.textContent?.trim();
            if (text) {
                button.setAttribute("aria-label", text);
            }
        });

        // 每次都以完整标签布局测量，避免紧凑状态自身触发来回切换。
        this.buttonOptions.classList.remove("agent-chat__button-options--compact");
        const compact = options.some(({label}) => label && label.scrollWidth > label.clientWidth);
        this.buttonOptions.classList.toggle("agent-chat__button-options--compact", compact);
    }

    private getSelectedModel(): string {
        return this.selectedModel;
    }

    // 会话权限菜单显示后端当前状态，并允许在当前轮次中即时切换后续操作的确认策略。
    private permissionLabel(mode = this.permissionMode) {
        const L = window.siyuan.languages;
        return mode === "allowSession" ?
            (L.agentPermissionAllowSession || "Auto approve for this session") :
            (L.agentPermissionFollowApprovalSettings || "Follow approval settings");
    }

    private applyPermissionMode(mode: AgentPermissionMode) {
        this.permissionMode = mode;
        const label = this.permissionLabel();
        const labelElement = this.permissionButton.querySelector(".agent-chat__permission-label");
        if (labelElement) {
            labelElement.textContent = label;
        }
        const L = window.siyuan.languages;
        this.permissionButton.setAttribute("aria-label", L.agentPermission || "Permission");
    }

    private async changePermissionMode(mode: AgentPermissionMode) {
        const sessionID = this.sessionId;
        const updateSession = this.entries.length > 0 && mode !== this.permissionMode;
        if (updateSession) {
            this.permissionButton.disabled = true;
        }
        try {
            const selectedMode = updateSession ? await SessionStore.setPermission(sessionID, mode) : mode;
            if (this.sessionId === sessionID) {
                this.applyPermissionMode(selectedMode);
                const key = Constants.LOCAL_AGENT_PERMISSION_MODE;
                if (window.siyuan.storage[key] !== selectedMode) {
                    window.siyuan.storage[key] = selectedMode;
                    setStorageVal(key, selectedMode);
                }
            }
        } catch (e) {
            console.error("update agent session permission failed:", e);
            showMessage(window.siyuan.languages._kernel[28], 3000, "error");
        } finally {
            if (updateSession) {
                this.permissionButton.disabled = false;
            }
        }
    }

    private initPermissionMenu() {
        this.applyPermissionMode(this.permissionMode);
        this.permissionButton.addEventListener("click", (event: MouseEvent) => {
            toggleMenu({
                target: this.permissionButton,
                build: (_menu, session) => {
                    event.stopPropagation();
                    const menu = new Menu("agent-chat-permission");
                    if (menu.isOpen) {
                        return;
                    }
                    (["confirm", "allowSession"] as AgentPermissionMode[]).forEach(mode => {
                        menu.addItem({
                            iconHTML: "",
                            label: escapeHtml(this.permissionLabel(mode)),
                            current: mode === this.permissionMode,
                            click: () => {
                                void this.changePermissionMode(mode);
                            },
                        });
                    });
                    const rect = this.permissionButton.getBoundingClientRect();
                    menu.element.style.minWidth = `${rect.width}px`;
                    session.show(() => menu.open({x: rect.left, y: rect.bottom, h: rect.height, w: rect.width, target: this.permissionButton}));

                },
            });
        });
    }

    // 初始化思考强度菜单：提供各供应商使用的标准档位，并在本地保存选择结果。
    private initReasoningEffortMenu() {
        const options = getReasoningEffortOptions(window.siyuan.languages);
        const updateLabel = () => {
            const selected = options.find(option => option.value === this.selectedReasoningEffort) || options[0];
            this.reasoningEffortButton.querySelector(".agent-chat__reasoning-effort-label").textContent = selected.label;
        };
        updateLabel();
        this.reasoningEffortButton.addEventListener("click", (event: MouseEvent) => {
            toggleMenu({
                target: this.reasoningEffortButton,
                build: (_menu, session) => {
                    event.stopPropagation();
                    const menu = new Menu("agent-chat-reasoning-effort");
                    if (menu.isOpen) {
                        return;
                    }
                    const available = isBuiltinAIModelID(this.selectedModel)
                        ? options.filter(option => !["medium", "xhigh"].includes(option.value)) : options;
                    available.forEach(option => {
                        menu.addItem({
                            iconHTML: "",
                            label: escapeHtml(option.label),
                            current: option.value === this.selectedReasoningEffort,
                            click: () => {
                                this.selectedReasoningEffort = option.value;
                                setAgentReasoningEffort(option.value);
                                updateLabel();
                            },
                        });
                    });
                    const rect = this.reasoningEffortButton.getBoundingClientRect();
                    menu.element.style.minWidth = `${Math.max(rect.width, 120)}px`;
                    session.show(() => menu.open({x: rect.left, y: rect.bottom, h: rect.height, w: rect.width, target: this.reasoningEffortButton}));

                },
            });
        });
    }

    // 校验会话持久化的 model ID 是否仍存在于当前配置中。有效则赋值并刷新 label，无效则保持当前选择。
    // 避免加载旧会话时把已删除模型的 stale ID 透传给后端导致静默失败。
    private applySessionModelIfValid(modelId?: string) {
        if (modelId && !isBuiltinAIModelID(modelId) && this.modelOptions.some(o => o.id === modelId)) {
            this.selectedModel = modelId;
        }
        this.updateModelLabel();
    }

    private showWelcome() {
        this.destroyEditingComposer();
        const hasModel = this.modelOptions.length > 0;
        this.messagesContainer.innerHTML = renderWelcomeHTML(hasModel, this.welcomeGreeting.getKey(this.sessionId));
        if (!hasModel) {
            // 无模型：绑定「去配置」按钮，点击打开设置 - 人工智能面板。
            const goBtn = this.messagesContainer.querySelector(".agent-welcome__go-setting");
            if (goBtn) {
                goBtn.addEventListener("click", () => {
                    this.openAiSetting();
                });
            }
            this.messagesContainer.querySelector("[data-type='go-chatgpt']")?.addEventListener("click", async () => {
                if (this.host.openAiSetting || window.siyuan.dialogs.some(dialog => dialog.element.querySelector(".config__tab-container"))) {
                    await this.openAiSetting();
                    const {openChatGPTProvider} = await import("../../../config/tabs/ai/aiProviderUi");
                    openChatGPTProvider();
                } else {
                    const {openSetting} = await import("../../../config");
                    openSetting(this.app, "ai", {aiProvider: "chatgpt"});
                }
            });
            return;
        }
        const examples = this.messagesContainer.querySelectorAll(".agent-welcome__example");
        examples.forEach((example) => {
            const ex = example as HTMLElement;
            ex.addEventListener("click", async () => {
                const text = ex.getAttribute("data-text") || "";
                if (text && this.composer) {
                    this.messagesContainer.innerHTML = "";
                    const userEntryId = SessionStore.newSessionId();
                    this.entries.push({id: userEntryId, type: "user", content: text, timestamp: Date.now()});
                    this.appendUserMessage(text, Date.now(), userEntryId);
                    this.rebuildNavMarkers();
                    this.tryGenerateTitle();
                    this.setStreaming(true);
                    this.requestStartTime = Date.now();
                    this.currentThinkingDuration = 0;
                    this.currentTurnID = "";
                    this.currentRoundID = "";
                    const selectedModel = this.getSelectedModel();
                    const reasoningEffort = this.selectedReasoningEffort;
                    const run = this.runController.begin();
                    try {
                        await this.saveSession();
                    } catch (e) {
                        this.runController.discard(run);
                        if (this.sessionId === run.sessionID) {
                            this.rollbackUserEntry(userEntryId);
                            await this.reloadFromDisk(false, e);
                        }
                        return;
                    }
                    void this.sessionPanel?.refresh();
                    try {
                        await fetchAgentSSE(text, window.siyuan.config.appearance.lang, [],
                            (event: ISSEResult) => this.runController.handleEvent(run, event),
                            (err: Error) => this.handleSessionRunError(run, err, userEntryId),
                            run.controller.signal,
                            run.sessionID,
                            selectedModel,
                            reasoningEffort,
                            undefined,
                            undefined,
                            undefined,
                            userEntryId,
                            SessionStore.getRevision(run.sessionID), undefined, run);
                    } finally {
                        await this.runController.finish(run);
                    }
                }
            });
        });
    }

    private initNavRail(wrap: HTMLElement) {
        this.navRail = document.createElement("div");
        this.navRail.className = "agent-chat__nav-rail";
        this.navPointer = null;
        this.resetNavPreview();

        // 预览条目由指针纵坐标解析，不采信浏览器的命中测试：分数缩放下相邻标记的接缝会被反复改判，
        // 每次改判都重建提示框，表现为预览在两条消息之间高频闪烁。
        this.navRail.addEventListener("mouseover", (event: MouseEvent) => {
            // 指针落在标记之外的留白时，不能交给全局提示逻辑隐藏预览。
            event.stopPropagation();
        });
        this.navRail.addEventListener("mousemove", (event: MouseEvent) => {
            this.navPointer = {y: event.clientY};
            this.showNavPreview(event.clientY, event);
        });
        this.navRail.addEventListener("mouseleave", () => {
            this.navPointer = null;
            this.resetNavPreview();
        });
        this.navRail.addEventListener("scroll", () => {
            // 滚动改变标记位置，按新位置重新解析，避免预览停在已移走的条目上。
            if (this.navPointer && this.navRail.matches(":hover")) {
                this.showNavPreview(this.navPointer.y);
            }
        }, {passive: true});
        this.navRail.addEventListener("click", (e: MouseEvent) => {
            // 与预览共用坐标解析，接缝处不会出现「预览上一条、跳转下一条」。
            const marker = this.resolveNavMarker(e.clientY);
            if (!marker) {
                return;
            }
            this.jumpToMessage(marker.dataset.messageId || "");
        });

        wrap.appendChild(this.navRail);
    }

    private resolveNavMarker(clientY: number): HTMLElement | null {
        const markers = this.navRail.children;
        if (markers.length === 0) {
            return null;
        }
        // 取第一条底边越过指针的标记，接缝归下方条目；其余位置沿用相邻条目。
        for (let i = 0; i < markers.length; i++) {
            if (clientY < (markers[i] as HTMLElement).getBoundingClientRect().bottom) {
                return markers[i] as HTMLElement;
            }
        }
        return markers[markers.length - 1] as HTMLElement;
    }

    private showNavPreview(clientY: number, event?: MouseEvent) {
        const marker = this.resolveNavMarker(clientY);
        if (!marker) {
            this.resetNavPreview();
            return;
        }
        const id = marker.dataset.messageId || "";
        if (this.navPreviewShown && marker === this.navPreviewMarker && id === this.navPreviewId) {
            return;
        }
        this.navPreviewMarker = marker;
        this.navPreviewId = id;
        this.navPreviewShown = true;
        this.navRail.classList.add("agent-chat__nav-rail--expanded");
        this.updateNavEmphasis(marker);
        const index = this.entries.findIndex(entry => entry.type === "user" && entry.id === id);
        let answer = "";
        // 只取当前轮次最后一段可见回答，避免混入工具结果、思考内容或下一轮对话。
        for (let i = index + 1; index >= 0 && i < this.entries.length; i++) {
            const entry = this.entries[i];
            if (entry.type === "user") {
                break;
            }
            if (entry.type === "assistant" && entry.content?.trim()) {
                answer = entry.content;
            }
        }
        const title = escapeHtmlTextAndAttr(marker.getAttribute("aria-label") || "");
        const summary = escapeHtmlTextAndAttr(answer.slice(0, 600));
        // 提示框不接收鼠标事件，正文中的复制等操作仍可直接点击。
        showTooltip(`<strong class="agent-chat__nav-title">${title}</strong>` +
            (summary ? `<span class="agent-chat__nav-summary">${summary}</span>` : ""), marker, "agent-nav", event);
    }

    private updateNavEmphasis(selected: HTMLElement | null) {
        const markers = Array.from(this.navRail.children) as HTMLElement[];
        const index = selected ? markers.indexOf(selected) : -1;
        markers.forEach((marker, i) => {
            const distance = Math.abs(i - index);
            if (index < 0 || distance > 3) {
                marker.style.removeProperty("--nav-scale");
                marker.style.removeProperty("--nav-opacity");
                return;
            }
            marker.style.setProperty("--nav-scale", String(1 + (4 - distance) * 0.8));
            marker.style.setProperty("--nav-opacity", String(1 - distance * 0.2));
        });
    }

    private resetNavPreview() {
        this.navRail.classList.remove("agent-chat__nav-rail--expanded");
        this.updateNavEmphasis(null);
        this.navPreviewMarker = null;
        this.navPreviewId = "";
        if (!this.navPreviewShown) {
            return;
        }
        this.navPreviewShown = false;
        hideTooltip();
    }

    private rebuildNavMarkers() {
        const pointer = this.navPointer !== null && this.navRail.matches(":hover") ? this.navPointer : null;
        if (!pointer) {
            this.resetNavPreview();
        }
        this.navRail.innerHTML = "";
        const userEntries = this.entries.filter((entry): entry is UserEntry => entry.type === "user");
        if (userEntries.length === 0) {
            this.resetNavPreview();
            return;
        }

        const gap = Math.max(0.5, Math.min(3, 40 / userEntries.length));
        this.navRail.style.setProperty("--nav-gap", gap + "px");

        for (const entry of userEntries) {
            const marker = document.createElement("div");
            marker.className = "agent-chat__nav-rail-marker";
            marker.dataset.messageId = entry.id || "";
            marker.setAttribute("data-position", "36west");
            marker.setAttribute("aria-label", quotePreview(entry.content, entry.references));
            this.navRail.appendChild(marker);
        }
        this.updateActiveMarker();
        if (pointer) {
            // 标记元素已重建，按指针位置重新解析以保留预览。
            this.navPreviewMarker = null;
            this.navPreviewId = "";
            this.showNavPreview(pointer.y);
        }
    }

    private updateActiveMarker() {
        const userMsgs = this.messagesContainer.querySelectorAll(".agent-chat__msg--user[data-message-id]");
        if (userMsgs.length === 0) {
            return;
        }
        // 跳转把消息居中，当前轮次也按视区中线判断；坐标统一使用视口，兼容不同定位容器。
        const threshold = this.messagesContainer.getBoundingClientRect().top +
            this.messagesContainer.clientTop + this.messagesContainer.clientHeight / 2;
        let activeId = "";
        for (let i = 0; i < userMsgs.length; i++) {
            if (userMsgs[i].getBoundingClientRect().top <= threshold) {
                activeId = userMsgs[i].getAttribute("data-message-id") || "";
            } else {
                break;
            }
        }
        if (!activeId && userMsgs.length > 0) {
            activeId = userMsgs[0].getAttribute("data-message-id") || "";
        }
        const {scrollTop, scrollHeight, clientHeight} = this.messagesContainer;
        if (scrollHeight > clientHeight + 1 && scrollHeight - scrollTop - clientHeight <= 1) {
            activeId = userMsgs[userMsgs.length - 1].getAttribute("data-message-id") || "";
        }
        const markers = this.navRail.children;
        for (let i = 0; i < markers.length; i++) {
            markers[i].classList.toggle("agent-chat__nav-rail-marker--active",
                markers[i].getAttribute("data-message-id") === activeId);
        }
    }

    private jumpToMessage(messageId: string) {
        if (!messageId) {
            return;
        }
        const el = this.messagesContainer.querySelector('[data-message-id="' + messageId + '"]') as HTMLElement;
        if (!el) {
            return;
        }
        el.scrollIntoView({behavior: "smooth", block: "center"});
        el.classList.add("agent-chat__msg--jumped");
        setTimeout(() => {
            el.classList.remove("agent-chat__msg--jumped");
        }, 1500);
    }

    private bindImageUpload() {
        const input = this.imageUploadInput;
        const fileButton = this.imageFileUploadButton;
        const imageTypes = Constants.AGENT_IMAGE_MIME_TYPES.join(",");
        const nativePickerType = "application/x-siyuan-image-picker";
        const defaultAccept = fileButton ? "image/*," + nativePickerType : imageTypes;
        const openPicker = (event: MouseEvent, accept: string) => {
            event.stopPropagation();
            input.accept = accept;
            input.click();
        };
        input.accept = defaultAccept;
        this.imageUploadButton.addEventListener("click", event => openPicker(event, defaultAccept));
        // 通用文件选择请求包含非媒体类型时，Android 照片选择器会将其交给文件管理器。
        fileButton?.addEventListener("click", event => openPicker(event, imageTypes + "," + nativePickerType));
        input.addEventListener("change", () => {
            if (!input.files?.length || !this.composer) {
                return;
            }
            if (!fileButton) {
                this.composer.uploadImages(input.files, input);
                return;
            }
            const accepted: File[] = [];
            const rejected: string[] = [];
            for (const file of input.files) {
                const hasSpecificType = file.type && file.type !== "application/octet-stream";
                if (hasSpecificType ? Constants.AGENT_IMAGE_MIME_TYPES.includes(file.type) :
                    /\.(?:gif|jpe?g|jfif|jpe|pjp|pjpeg|png|webp)$/i.test(file.name)) {
                    accepted.push(file);
                } else {
                    rejected.push(`<li>${escapeHtml(file.name)} ${window.siyuan.languages.fileTypeError}</li>`);
                }
            }
            if (rejected.length) {
                showMessage(`<ul>${rejected.join("")}</ul>`, undefined, "error");
            }
            if (accepted.length) {
                this.composer.uploadImages(accepted, input);
            } else {
                input.value = "";
            }
        });
    }

    private bindEvents() {
        this.unbindSelectionCopy = bindSelectionCopy(this.messagesContainer, this.lute);
        this.unbindSelectionQuote = bindSelectionQuote(this.messagesContainer, (message, text, range) =>
            this.quoteMessage(message, text, false, range));
        // hover 底部 tokens 数字弹出分类明细面板。
        // 仅在支持 hover 的设备绑定 mouseenter/mouseleave（移动端 tap 会合成 mouse 事件导致闪烁）；
        // 不支持 hover 的设备（移动端）用 click 切换。
        const supportsHover = window.matchMedia("(hover: hover)").matches;
        if (supportsHover) {
            this.tokenDisplayEl.addEventListener("mouseenter", () => {
                window.clearTimeout(this.tokenPopupHideTimer);
                this.tokenPopupShowTimer = window.setTimeout(() => {
                    this.showTokenBreakdownPopup();
                }, 200);
            });
            this.tokenDisplayEl.addEventListener("mouseleave", () => {
                window.clearTimeout(this.tokenPopupShowTimer);
                this.tokenPopupHideTimer = window.setTimeout(() => {
                    this.closeTokenBreakdownPopup();
                }, 300);
            });
        }
        // 所有设备：点击 toggle 浮层。hover 设备上 stopPropagation 阻止冒泡到 document 的 outside click handler，
        // 避免悬浮显示后点击反而关闭（反直觉）。
        this.tokenDisplayEl.addEventListener("click", (e: MouseEvent) => {
            e.stopPropagation();
            if (this.tokenPopup) {
                this.closeTokenBreakdownPopup();
            } else {
                this.showTokenBreakdownPopup();
            }
        });
        this.sendBtn.addEventListener("click", (e: MouseEvent) => {
            e.stopPropagation();
            this.sendMessage();
        });
        this.bindImageUpload();
        this.stopBtn.addEventListener("click", (e: MouseEvent) => {
            e.stopPropagation();
            void this.stopGeneration();
        });
        this.newSessionBtn.addEventListener("click", (e: MouseEvent) => {
            e.stopPropagation();
            this.host.focus?.();
            this.createSession();
        });
        this.sessionMenuBtn.addEventListener("click", (e: MouseEvent) => {
            e.stopPropagation();
            this.host.focus?.();
            this.sessionPanel.toggle();
        });

        this.panelElement.addEventListener("click", (e: MouseEvent) => {
            this.host.focus?.();
            const t = e.target as HTMLElement;
            let target = t;
            while (target && !target.isEqualNode(this.panelElement)) {
                if (target.classList.contains("block__icon")) {
                    const type = target.getAttribute("data-type");
                    if (type === "fullscreen" && !this.host.mobile) {
                        e.stopPropagation();
                        fullscreen(this.panelElement, target);
                        const minElement = this.panelElement.querySelector('.block__icons [data-type="min"]') as HTMLElement;
                        const isFullscreen = this.panelElement.classList.contains("fullscreen");
                        minElement.style.transition = isFullscreen ? "none" : "";
                        minElement.classList.toggle("fn__none", isFullscreen);
                        minElement.previousElementSibling.classList.toggle("fn__none", isFullscreen);
                        return;
                    }
                    if (type === "back") {
                        e.stopPropagation();
                        this.host.close();
                        return;
                    }
                    if (type === "min" || type === "close") {
                        e.stopPropagation();
                        this.host.close();
                        return;
                    }
                    break;
                }
                target = target.parentElement;
            }
            if (t.closest(".block__icons")) {
                return;
            }
            if (t.closest(".agent-chat__msg")) {
                return;
            }
            if (t.closest(".agent-chat__header")) {
                return;
            }
            if (t.closest(".agent-session-popup")) {
                return;
            }
            if (t.closest(".b3-select")) {
                return;
            }
            // 编辑器及浮层内的点击保留原有焦点和选区，避免聚焦到不可编辑的滚动容器。
            if (t.closest(".protyle-util, .protyle-wysiwyg, .agent-chat__input-resize")) {
                return;
            }
            if (this.composer) {
                this.composer.focus();
            }
        });
        this.scrollBottomBtn.addEventListener("click", () => {
            this.scrollToBottom(true, true);
        });
    }

    private async initSessions() {
        // 启动时始终进入新会话界面（欢迎页），不自动加载上次会话内容。
        // 历史会话仍可通过会话面板点击切换查看。
        await SessionStore.init();
        this.sessionId = SessionStore.newSessionId();
        this.modelPickedForView = false;
        this.builtinDefaultOwner = getBuiltinAISession() || undefined;
        this.sessionCreatedAt = Date.now();
        this.sessionTitle = this.defaultTitle;
        this.pendingSessionTitle = null;
        this.entries = [];
        this.refreshModelOptions(true);
        this.applyPermissionMode(getNewSessionPermissionMode());
        this.showWelcome();
        this.scrollToBottom(true);
    }

    private async saveSession(commitTurnID?: string): Promise<AgentSession | null> {
        if (this.entries.length === 0 || this.disconnectedRuns.has(this.sessionId)) {
            return null;
        }
        const sessionID = this.sessionId;
        const recoveryTurnID = this.recoveryCommitTurnIDs.get(sessionID);
        const turnID = commitTurnID || recoveryTurnID;
        const pendingTitle = this.pendingSessionTitle;
        const session: AgentSession = {
            id: sessionID,
            title: this.sessionTitle,
            titled: this.hasTitled,
            entries: JSON.parse(JSON.stringify(this.entries.concat(this.pendingConfirms))) as AgentSession["entries"],
            contextTokens: this.contextTokens,
            contextTokenBreakdown: this.contextTokenBreakdown,
            contextCachedTokens: this.contextCachedTokens,
            contextLimit: this.contextLimit,
            compactionThreshold: this.compactionThreshold,
            createdAt: this.sessionCreatedAt,
            updatedAt: Date.now(),
            messageHistory: this.composer?.getHistory() || [],
            model: this.getSelectedModel(),
            permissionMode: this.permissionMode,
        };
        if (turnID) {
            session.commitTurnID = turnID;
        }
        const result = await SessionStore.save(session);
        if (this.pendingSessionTitles.get(sessionID) === session.title) {
            this.pendingSessionTitles.delete(sessionID);
        }
        if (turnID && this.recoveryCommitTurnIDs.get(sessionID) === turnID) {
            this.recoveryCommitTurnIDs.delete(sessionID);
        }
        if (turnID) {
            this.pendingRecoverySessionIDs.delete(sessionID);
        }
        if (this.sessionId !== sessionID) {
            return result.session ?? null;
        }
        if (pendingTitle !== null && pendingTitle === session.title && this.pendingSessionTitle === pendingTitle) {
            this.pendingSessionTitle = null;
        }
        if (turnID && this.currentTurnID === turnID) {
            this.currentTurnID = "";
        }
        if (this.pendingSessionTitle !== null && !this.isStreaming && !this.currentTurnID) {
            await this.saveSession();
        }
        return result.session ?? null;
    }

    private async saveSessionBeforeNavigation() {
        try {
            await this.saveSession();
        } catch (error) {
            if (!(error instanceof SessionRevisionConflict)) throw error;
        }
    }

    private sessionRunController: AgentRunController<AgentSessionRunViewState>;

    private get runController(): AgentRunController<AgentSessionRunViewState> {
        if (!this.sessionRunController) {
            this.sessionRunController = new AgentRunController(this.sessionRuns, {
                currentSessionID: () => this.sessionId,
                beforeBegin: () => {
                    this.sessionErrors.delete(this.sessionId);
                    this.messagesContainer.querySelectorAll(".agent-chat__msg--error").forEach(el => el.remove());
                },
                activate: run => { this.abortController = run.controller; },
                detached: run => {
                    this.queuedMessages.pause(run.sessionID);
                    this.pendingRecoverySessionIDs.add(run.sessionID);
                    this.clearRunAbortController(run);
                },
                completed: run => {
                    this.clearRunAbortController(run);
                    clearAgentInteractionNotifications(run.sessionID);
                    this.notifiedSessions.delete(run.sessionID);
                    if (run.disconnected) {
                        this.queuedMessages.pause(run.sessionID);
                        this.pendingRecoverySessionIDs.add(run.sessionID);
                        this.disconnectedRuns.set(run.sessionID, {
                            operationID: run.watching ? undefined : run.operationID,
                            turnID: run.turnID || (this.sessionId === run.sessionID ? this.currentTurnID : undefined),
                            edit: this.sessionId === run.sessionID ? this.pendingEditDraft || undefined : undefined,
                        });
                        if (this.sessionId === run.sessionID && !this.destroyed) {
                            this.mirrorLocked = true;
                            this.currentTurnID = "";
                            this.requestStartTime = 0;
                            this.setStreaming(false);
                            this.scheduleRunRefresh(run.sessionID);
                        }
                        return;
                    }
                    if (run.finishedNormally && !run.watching && !run.detached && this.sessionId === run.sessionID) {
                        void this.sendQueuedMessage();
                    }
                },
                discarded: (run, current) => {
                    this.clearRunAbortController(run);
                    if (current) {
                        this.setStreaming(false);
                    }
                },
                changed: () => {
                    this.updateRegenerateButtons();
                    this.updateHostRunStatus();
                    this.updateSendButtonState();
                    void this.sessionPanel?.refresh();
                },
                finishedDetached: (run, attached) => this.finishDetachedRunView(run, attached),
                snapshot: () => this.captureRunViewState(),
                prepareDetach: () => this.prepareRunViewForDetach(),
                captureView: state => this.captureRunView(state),
                restore: (state, consumed) => this.restoreRunView(state, consumed),
                notifyInteraction: (run, event) => this.notifyRunInteraction(event, run.sessionID),
                renderInteraction: event => this.renderRunInteractionView(event),
                handleEvent: event => this.handleSSEEvent(event),
                handleBrowserCall: event => this.handleBrowserCapabilityCall(event.callID, event.capabilityID, event.generation, event.arguments),
                startReplay: run => {
                    this.abortController = run.controller;
                    this.currentTurnID = run.turnID;
                    this.removeMirrorPlaceholder();
                    this.setStreaming(true);
                },
                prepareReplayContent: () => {
                    if (!this.currentContent.trim() && this.messagesContainer.querySelector(
                        ".agent-chat__msg--thinking:not(.agent-chat__msg--thinking-done)")) {
                        this.finishActiveThinking();
                        this.flushThinkingStep();
                    }
                },
                idleReplay: () => {
                    const activeThinking = this.messagesContainer.querySelector(
                        ".agent-chat__msg--thinking:not(.agent-chat__msg--thinking-done)"
                    );
                    if (this.isStreaming && activeThinking) {
                        this.startThinkingTimer();
                    }
                },
                recoverUnavailable: run => {
                    if (this.sessionId === run.sessionID && this.pendingRecoverySessionIDs.has(run.sessionID)) {
                        void this.recoverInterruptedTurn(run.sessionID, run.turnID);
                    }
                },
            });
        }
        return this.sessionRunController;
    }

    private clearRunAbortController(run: ManagedAgentSessionRun) {
        if (this.abortController === run.controller) {
            this.abortController = null;
        }
    }

    private notifyRunInteraction(event: PendingAgentInteraction, sessionID = this.sessionId) {
        if (this.host.notify) {
            this.host.notify("confirm");
        } else if (!document.hasFocus() || document.hidden) {
            const L = window.siyuan.languages;
            this.notifiedSessions.add(sessionID);
            notifyAgentInteraction(L.agentNotifyConfirm, {
                sessionID, kind: event.type,
                interactionID: event.type === "confirm" ? event.confirmID : event.questionID,
            });
        }
    }

    private saveNotificationDraft() {
        if (!this.preserveNotificationDrafts || !this.composer) {
            return;
        }
        this.notificationDrafts.set(this.sessionId, {
            data: this.composer.getSendData(),
            edit: this.editingComposer && this.editingUserEntryID ? {
                entryID: this.editingUserEntryID, data: this.editingComposer.getSendData(),
            } : this.pendingEditDraft || undefined,
        });
    }

    private restoreNotificationDraft() {
        if (!this.preserveNotificationDrafts || !this.composer) {
            return;
        }
        const draft = this.notificationDrafts.get(this.sessionId);
        this.composer.setData(draft?.data || {text: "", blockHTML: "", references: []});
        this.pendingEditDraft = draft?.edit || null;
        this.restorePendingEditDraft();
        this.updateSendButtonState();
    }

    private async processNotificationNavigation() {
        if (this.destroyed || this.navigatingNotification || !this.pendingNotificationTarget ||
            this.startingSessionID || this.sessionViewChanging || this.composer?.isUploading() ||
            this.editingComposer?.isUploading()) {
            return;
        }
        const target = this.pendingNotificationTarget;
        this.pendingNotificationTarget = undefined;
        this.navigatingNotification = true;
        try {
            this.preserveNotificationDrafts = true;
            this.host.reveal?.();
            if (this.sessionId !== target.sessionID) {
                await this.switchSession(target.sessionID);
            }
            if (this.destroyed) {
                return;
            }
            if (this.sessionId !== target.sessionID) {
                showMessage(window.siyuan.languages.agentNotificationExpired, 5000);
                return;
            }
            const run = this.sessionRuns.get(target.sessionID);
            if (run) {
                await this.runController.waitForView(run);
            }
            if (this.destroyed || this.sessionId !== target.sessionID) {
                return;
            }
            const card = Array.from(this.messagesContainer.querySelectorAll<HTMLElement>("[data-agent-interaction-id]"))
                .find(element => element.dataset.agentInteractionId === target.interactionID &&
                    element.dataset.agentInteractionType === target.kind);
            const pending = run && this.sessionRuns.get(target.sessionID) === run && !run.controller.signal.aborted &&
                !run.finishedNormally && run.pendingInteractions.some(event => event.type === target.kind &&
                    (event.type === "confirm" ? event.confirmID : event.questionID) === target.interactionID);
            if (card) {
                this.highlightNotificationCard(card);
            }
            if (!card || !pending || card.classList.contains("agent-chat__msg--confirmed")) {
                if (card) {
                    card.classList.add("agent-chat__msg--confirmed");
                    card.querySelectorAll<HTMLButtonElement | HTMLInputElement>("button,input").forEach(input => {
                        input.disabled = true;
                    });
                }
                showMessage(window.siyuan.languages.agentNotificationExpired, 5000);
            }
        } catch (error) {
            console.error("open agent notification target failed:", error);
            this.restoreNotificationDraft();
            showMessage(window.siyuan.languages.agentNotificationExpired, 5000);
        } finally {
            this.navigatingNotification = false;
            if (this.pendingNotificationTarget) {
                void this.processNotificationNavigation();
            }
        }
    }

    private highlightNotificationCard(card: HTMLElement) {
        const startedAt = Date.now();
        this.userScrolledUp = true;
        card.classList.add("agent-chat__msg--jumped");
        card.tabIndex = -1;
        card.focus({preventScroll: true});
        requestAnimationFrame(() => requestAnimationFrame(() => {
            if (this.destroyed || !card.isConnected) {
                return;
            }
            const generation = this.beginProgrammaticScroll();
            const tick = () => {
                if (this.destroyed || !card.isConnected || generation !== this.programmaticScrollGeneration) {
                    return;
                }
                card.scrollIntoView({block: "center"});
                if (Date.now() - startedAt < 320) {
                    requestAnimationFrame(tick);
                } else {
                    this.finishProgrammaticScroll(generation, "restore");
                }
            };
            tick();
        }));
        window.setTimeout(() => card.classList.remove("agent-chat__msg--jumped"), 1500);
    }

    private async renderRunInteractionView(event: PendingAgentInteraction) {
        this.removeMirrorPlaceholder();
        if (event.type === "confirm") {
            await this.appendConfirm(event.name, event.arguments, event.confirmID, event.effects, event.forced, false);
        } else {
            this.appendQuestion(event.questionID, event.arguments, event.roundID);
        }
    }

    private finishDetachedRunView(run: ManagedAgentSessionRun, attached: boolean) {
        this.pendingRecoverySessionIDs.add(run.sessionID);
        const failure = run.pendingEvents.find(event => event.type === "error" && event.snapshotFailed);
        if (failure?.type === "error") {
            const entries = run.viewState?.entries || [];
            const user = entries[findAgentUserEntryIndex(entries)];
            if (user?.id) {
                this.sessionErrors.set(run.sessionID, {message: failure.message, userEntryID: user.id, snapshotFailed: true});
            }
        }
        if (attached) {
            const pendingTitle = this.pendingSessionTitles.get(run.sessionID);
            if (pendingTitle) {
                this.sessionTitle = pendingTitle;
                this.pendingSessionTitle = pendingTitle;
                this.titleElement.textContent = pendingTitle;
            }
            this.currentTurnID = run.turnID;
            this.setStreaming(false);
            this.removeMirrorPlaceholder();
            void this.recoverInterruptedTurn(run.sessionID, run.turnID).then(() => {
                if (!this.pendingSessionTitles.has(run.sessionID)) {
                    return;
                }
                if (this.sessionId === run.sessionID && !this.isCurrentSessionRunning() &&
                    !this.pendingRecoverySessionIDs.has(run.sessionID) && !this.currentTurnID) {
                    void this.saveSession();
                } else if (this.sessionId !== run.sessionID) {
                    this.persistPendingSessionTitle(run.sessionID);
                }
            });
        } else {
            this.persistPendingSessionTitle(run.sessionID);
            if (this.host.notify) {
                this.host.notify("done");
            } else if (!document.hasFocus() || document.hidden) {
                const L = window.siyuan.languages;
                sendNotification({title: L.agentNotifyDone, timeoutType: "default"});
            }
        }
    }

    private captureRunViewState(): AgentSessionRunViewState {
        this.flushTokenUpdate();
        this.flushReasoningUpdate();
        return {
            entries: this.entries,
            hasTitled: this.hasTitled,
            currentAIElement: this.currentAIElement,
            currentAssistantEntryId: this.currentAssistantEntryId,
            currentThinkingEntryId: this.currentThinkingEntryId,
            currentRoundID: this.currentRoundID,
            currentContent: this.currentContent,
            fullContent: this.fullContent,
            contextTokens: this.contextTokens,
            contextTokenBreakdown: this.contextTokenBreakdown,
            contextCachedTokens: this.contextCachedTokens,
            contextLimit: this.contextLimit,
            compactionThreshold: this.compactionThreshold,
            requestStartTime: this.requestStartTime,
            currentToolCalls: this.currentToolCalls,
            renderedToolCalls: this.renderedToolCalls,
            currentThinkingText: this.currentThinkingText,
            currentThinkingReasoning: this.currentThinkingReasoning,
            currentThinkingReasoningContent: this.currentThinkingReasoningContent,
            currentThinkingSteps: this.currentThinkingSteps,
            currentThinkingDuration: this.currentThinkingDuration,
            pendingConfirms: this.pendingConfirms,
            currentToolLine: this.currentToolLine,
            hasInterveningCard: this.hasInterveningCard,
            lastStepToolCount: this.lastStepToolCount,
            permissionMode: this.permissionMode,
        };
    }

    private prepareRunViewForDetach() {
        this.flushTokenUpdate();
        this.flushReasoningUpdate();
        if (this.currentContent.trim()) {
            this.finishActiveThinking();
            this.flushThinkingStep();
        } else {
            this.stopThinkingTimer();
        }
    }

    private captureRunView(state: AgentSessionRunViewState) {
        this.cancelTokenUpdate();
        const view = document.createDocumentFragment();
        this.observeStickTarget(null);
        while (this.messagesContainer.firstChild) {
            view.appendChild(this.messagesContainer.firstChild);
        }
        state.view = view;
    }

    private restoreRunView(state: AgentSessionRunViewState, consumed: () => void): boolean {
        this.cancelTokenUpdate();
        this.observeStickTarget(null);
        if (state.view?.hasChildNodes()) {
            this.messagesContainer.innerHTML = "";
            this.messagesContainer.appendChild(state.view);
        }
        this.entries = state.entries;
        this.hasTitled = state.hasTitled;
        this.currentAIElement = state.currentAIElement;
        this.currentAssistantEntryId = state.currentAssistantEntryId;
        this.currentThinkingEntryId = state.currentThinkingEntryId;
        this.currentRoundID = state.currentRoundID;
        this.currentContent = state.currentContent;
        this.fullContent = state.fullContent;
        this.contextTokens = state.contextTokens;
        this.contextTokenBreakdown = state.contextTokenBreakdown;
        this.contextCachedTokens = state.contextCachedTokens;
        this.contextLimit = state.contextLimit;
        this.compactionThreshold = state.compactionThreshold;
        this.requestStartTime = state.requestStartTime;
        this.currentToolCalls = state.currentToolCalls;
        this.renderedToolCalls = state.renderedToolCalls;
        this.currentThinkingText = state.currentThinkingText;
        this.currentThinkingReasoning = state.currentThinkingReasoning;
        this.currentThinkingReasoningContent = state.currentThinkingReasoningContent;
        this.currentThinkingSteps = state.currentThinkingSteps;
        this.currentThinkingDuration = state.currentThinkingDuration;
        this.pendingConfirms = state.pendingConfirms;
        this.currentToolLine = state.currentToolLine;
        this.hasInterveningCard = state.hasInterveningCard;
        this.lastStepToolCount = state.lastStepToolCount;
        this.applyPermissionMode(state.permissionMode);
        consumed();
        this.updateTokenDisplay();
        this.rebuildNavMarkers();
        const body = this.currentAIElement?.querySelector<HTMLElement>(".agent-chat__body--streaming");
        if (body) {
            if (this.streamingMarkdownEnabled) {
                this.updateStreamingMarkdown(body);
            } else {
                body.classList.remove("agent-chat__body--streaming-markdown");
                body.textContent = this.currentContent;
            }
        }
        return true;
    }

    private persistPendingSessionTitle(sessionID: string) {
        const title = this.pendingSessionTitles.get(sessionID);
        if (!title || this.sessionTitleSaveInFlight.has(sessionID)) {
            return;
        }
        this.sessionTitleSaveInFlight.add(sessionID);
        void SessionStore.rename(sessionID, title).then(() => {
            if (this.pendingSessionTitles.get(sessionID) === title) {
                this.pendingSessionTitles.delete(sessionID);
            }
            return this.sessionPanel?.refresh();
        }).catch((e) => {
            console.error("save background agent title failed:", e);
        }).finally(() => {
            this.sessionTitleSaveInFlight.delete(sessionID);
            const nextTitle = this.pendingSessionTitles.get(sessionID);
            if (nextTitle && nextTitle !== title) {
                this.persistPendingSessionTitle(sessionID);
            }
        });
    }

    private async handleSessionRunError(run: ManagedAgentSessionRun, err: Error, userEntryId?: string,
                                        restoreSession = false) {
        this.queuedMessages.pause(run.sessionID);
        if (err instanceof AgentHttpError && err.status === 409) {
            // 先释放被拒绝的本地运行，再根据内核状态接管另一端已启动的任务。
            run.disconnected = true;
            if (!run.detached && this.sessionId === run.sessionID) {
                showMessage(window.siyuan.languages.agentChatBusy, 3000);
            }
            return;
        }
        if (run.detached || this.sessionId !== run.sessionID) {
            return;
        }
        await this.runController.processView(run, () => this.handleConfigError(err, userEntryId, restoreSession));
    }

    private updateHostRunStatus() {
        this.host.onStatusChange?.(this.isStreaming || this.sessionRuns.hasRunning() ? "running" : "idle");
    }

    private isCurrentSessionRunning(): boolean {
        return this.isStreaming || this.mirrorLocked || !!this.sessionRuns.get(this.sessionId);
    }

    // 处理 ws 推送的跨实例会话变更通知。核心时序控制：
    // - streamStart：其他实例开始流式。立即从磁盘拉取一次（发起者发消息时已把 user 消息落盘），
    //   让本轮用户新消息尽快可见，然后进入占位锁定显示"AI 回复生成中"。
    // - update：会话保存或未提交运行时进入可恢复状态。每次都读取后端权威视图；流式中途的保存
    //   只包含已完成历史和交互卡片，不会把半截 assistant 文本当成最终结果。
    // - streamEnd：后端 eventCh 关闭（流结束），只解除占位锁定；已提交内容由 saveSession 的 update
    //   同步，未提交内容由后端紧随其后的恢复 update 同步。
    // - permission：只刷新当前会话权限，不重绘正在流式生成的消息。
    // - pin：只刷新列表，不影响当前对话或输入草稿。
    // - delete：当前会话被删除则清空视图。
    private onWsMessage(data: IWebSocketData) {
        if (!data || data.cmd !== "agentSessionChanged") {
            return;
        }
        const payload = data.data as { sessionID?: string; sessionIDs?: string[]; action: string } | undefined;
        if (!payload) {
            return;
        }
        // 所有变更都刷新会话列表（标题/时间/增删）。
        this.sessionPanel?.refresh();
        // 批量删除也清理后台会话的本地状态，只有当前会话被删除才重置视图。
        if (payload.action === "delete" && payload.sessionIDs) {
            for (const id of payload.sessionIDs) {
                this.clearDeletedSession(id);
            }
            if (!payload.sessionIDs.includes(this.sessionId)) {
                return;
            }
        } else if (payload.sessionID !== this.sessionId) {
            return;
        }
        if (payload.action === "permission") {
            void SessionStore.load(payload.sessionID).then(session => {
                if (session && this.sessionId === payload.sessionID) {
                    this.applyPermissionMode(session.permissionMode || "confirm");
                }
            });
            return;
        }
        // 发起者自身流式中忽略（它走 SSE 自渲染）。
        if (this.isStreaming) {
            return;
        }
        switch (payload.action) {
            case "streamStart":
                // 标记处于其他实例流式中，reloadFromDisk 重绘后会据此保留占位条。
                this.mirrorLocked = true;
                this.updateRegenerateButtons();
                this.updateSendButtonState();
                // 立即拉取一次：发起者发消息时已 saveSession 写入 user 消息，让本轮新消息尽快可见。
                void this.reloadFromDisk();
                break;
            case "streamEnd":
                // 流结束，解除占位锁定并移除占位条。不重绘——完整内容由随后的 update 广播驱动。
                this.mirrorLocked = false;
                this.updateRegenerateButtons();
                this.updateSendButtonState();
                this.removeMirrorPlaceholder();
                this.restorePendingEditDraft();
                break;
            case "update":
                void this.reloadFromDisk().then(() => {
                    if (this.pendingRecoverySessionIDs.has(payload.sessionID)) {
                        void this.recoverInterruptedTurn(payload.sessionID, this.currentTurnID);
                    }
                    if (!this.mirrorLocked) {
                        this.restorePendingEditDraft();
                    }
                });
                break;
            case "delete":
                this.mirrorLocked = false;
                this.updateSendButtonState();
                this.handleCurrentSessionDeleted();
                break;
        }
    }

    // 显示"其他实例正在对话中…"只读占位条。不进入 setStreaming 态（不切换 stop 按钮、不置灰 composer）。
    private showMirrorPlaceholder(localRun = false) {
        if (this.mirrorPlaceholderEl) {
            return;
        }
        this.removeMirrorPlaceholder();
        const L = window.siyuan.languages;
        const message = localRun ? (L.agentThinking || "Thinking") :
            (L.agentMirrorStreaming || "Another instance is chatting...");
        const el = document.createElement("div");
        el.className = "agent-chat__msg agent-chat__msg--mirror";
        el.innerHTML = '<div class="agent-chat__body agent-chat__body--mirror">' +
            '<span class="b3-loading b3-loading--small agent-chat__mirror-spinner" aria-hidden="true"></span>' +
            "<span>" + escapeHtml(message) + "</span>" +
            "</div>";
        this.messagesContainer.appendChild(el);
        this.mirrorPlaceholderEl = el;
        this.scrollToBottom();
    }

    private removeMirrorPlaceholder() {
        if (this.mirrorPlaceholderEl) {
            this.mirrorPlaceholderEl.remove();
            this.mirrorPlaceholderEl = null;
            this.syncScrollState("reconcile");
        }
    }

    // 断线后只读取权威会话。即使首个 turn 事件未到达，也不能重发用户消息。
    private scheduleRunRefresh(sessionID: string) {
        window.clearTimeout(this.runRefreshTimer);
        this.runRefreshTimer = window.setTimeout(async () => {
            if (this.destroyed || this.sessionId !== sessionID || this.sessionRuns.get(sessionID)) {
                return;
            }
            try {
                await this.reloadFromDisk(true);
            } catch (e) {
                console.error("refresh agent run failed:", e);
            }
            if (this.sessionId === sessionID && !this.destroyed && !this.sessionRuns.get(sessionID) &&
                (this.mirrorLocked || this.disconnectedRuns.has(sessionID))) {
                this.runRefreshDelay = Math.min(this.runRefreshDelay * 2, 10000);
                this.scheduleRunRefresh(sessionID);
            }
        }, this.runRefreshDelay);
    }

    private reconcileDisconnectedRun(session: AgentSession) {
        const pending = this.disconnectedRuns.get(session.id);
        if (!pending || this.sessionId !== session.id || this.sessionRuns.get(session.id)) {
            return;
        }
        if (session.agentRunning && !session.agentOperationID) {
            // 内核已占用会话，但尚未建立可订阅的轮次。
            this.scheduleRunRefresh(session.id);
            return;
        }
        this.disconnectedRuns.delete(session.id);
        this.pendingRecoverySessionIDs.delete(session.id);
        const confirmed = (pending.operationID && (pending.operationID === session.agentOperationID ||
            pending.operationID === session.lastAgentOperationID)) || (pending.turnID &&
            (pending.turnID === session.lastCommittedTurnID || pending.turnID === session.recoveryTurnID));
        if (pending.operationID && !confirmed) {
            this.appendError(window.siyuan.languages.agentRunUnconfirmed);
        }
        if (pending.edit && !confirmed) {
            this.pendingEditDraft = pending.edit;
            if (!session.agentRunning) this.restorePendingEditDraft();
        } else {
            this.pendingEditDraft = null;
        }
    }

    private async watchRun(session: AgentSession) {
        if (!session.agentOperationID || !session.agentRunning || this.destroyed || this.sessionId !== session.id ||
            this.sessionRuns.get(session.id) || this.isStreaming) {
            return;
        }
        this.mirrorLocked = false;
        this.pendingRecoverySessionIDs.delete(session.id);
        this.removeMirrorPlaceholder();
        this.currentTurnID = "";
        this.requestStartTime = Date.now();
        const run = this.runController.begin();
        run.operationID = session.agentOperationID;
        run.watching = true;
        this.setStreaming(true);
        try {
            await watchAgentRun(run, event => this.runController.handleEvent(run, event),
                err => this.handleSessionRunError(run, err));
        } finally {
            await this.runController.finish(run);
        }
    }

    private async reloadFromDisk(forceRender = false, saveError?: unknown) {
        const conflict = saveError && saveError instanceof SessionRevisionConflict ? saveError : undefined;
        forceRender ||= !!conflict;
        const targetSessionId = this.sessionId;
        const session = await SessionStore.load(targetSessionId, conflict);
        // await 期间用户可能已切换会话，丢弃过期结果。
        if (targetSessionId !== this.sessionId) {
            return;
        }
        if (!session) {
            return;
        }
        if (this.sessionRuns.get(targetSessionId)?.operationID && this.isStreaming) {
            return;
        }
        if (session.agentOperationID || this.disconnectedRuns.has(targetSessionId)) {
            forceRender = true;
        } else if (this.pendingRecoverySessionIDs.has(targetSessionId) && session.agentRunning) {
            this.updateSessionRunLock(session);
            return;
        }
        const newEntries = this.buildEntriesFromSession(session);
        if (!forceRender && this.entriesEqual(newEntries, this.entries)) {
            // 内容未变，仅更新元数据（标题等）。
            this.updateMetaFromSession(session);
            return;
        }
        const atBottom = this.isScrolledToBottom();
        const savedScroll = this.messagesContainer.scrollTop;
        if (forceRender) {
            this.cancelTokenUpdate();
            this.currentAIElement = null;
            this.observeStickTarget(null);
            this.currentAssistantEntryId = "";
            this.currentContent = "";
            this.fullContent = "";
            this.currentToolCalls = [];
            this.currentRoundID = "";
            this.pendingConfirms = [];
            this.currentThinkingSteps = [];
            this.currentThinkingEntryId = "";
            this.currentThinkingText = "";
            this.currentThinkingReasoning = "";
            this.currentThinkingReasoningContent = "";
            this.currentThinkingDuration = 0;
            this.lastStepToolCount = 0;
            this.currentToolLine = null;
            this.hasInterveningCard = false;
        }
        this.entries = newEntries;
        this.updateMetaFromSession(session);
        this.messagesContainer.innerHTML = "";
        this.renderLoadedSession(session);
        this.rebuildNavMarkers();
        if (atBottom) {
            this.scrollToBottom(true);
        } else {
            this.restoreScrollTop(savedScroll);
        }
        this.reconcileDisconnectedRun(session);
        if (session.agentOperationID) {
            void this.watchRun(session);
        }
        // 重绘会清空 DOM（含占位条）；若仍处于其他实例的流式中，重新显示占位条。
        if (this.mirrorLocked) {
            this.showMirrorPlaceholder();
        } else {
            this.removeMirrorPlaceholder();
        }
    }

    private async recoverInterruptedTurn(sessionID: string, turnID = "") {
        // 断线任务由 scheduleRunRefresh 重新订阅，不能同时走旧客户端的检查点提交路径。
        if (this.disconnectedRuns.has(sessionID)) {
            return;
        }
        this.pendingRecoverySessionIDs.add(sessionID);
        if (this.recoveryInFlightSessionIDs.has(sessionID)) {
            return;
        }
        this.recoveryInFlightSessionIDs.add(sessionID);
        const retryDelays = [100, 200, 400, 800, 1600, 3200];
        try {
            for (const delay of retryDelays) {
                await new Promise((resolve) => window.setTimeout(resolve, delay));
                if (this.sessionId !== sessionID || this.isStreaming) {
                    return;
                }
                let session: AgentSession | null;
                try {
                    session = await SessionStore.load(sessionID);
                } catch (e) {
                    console.error("recover interrupted agent turn failed:", e);
                    continue;
                }
                if (this.sessionId !== sessionID || this.isStreaming) {
                    return;
                }
                if (session) {
                    this.updateSessionRunLock(session);
                }
                if (session?.agentRunning) {
                    continue;
                }
                if (!session?.recoveryTurnID) {
                    if (session && !session.agentRunning) {
                        this.pendingRecoverySessionIDs.delete(sessionID);
                        if (!turnID || this.currentTurnID === turnID) {
                            this.currentTurnID = "";
                        }
                        return;
                    }
                    continue;
                }
                if (turnID && session.recoveryTurnID !== turnID) {
                    continue;
                }
                try {
                    await this.reloadFromDisk(true);
                    if (this.sessionId !== sessionID) {
                        return;
                    }
                    if (this.recoveryCommitTurnIDs.get(sessionID) !== session.recoveryTurnID) {
                        continue;
                    }
                    this.currentTurnID = "";
                    await this.saveSession();
                    this.pendingRecoverySessionIDs.delete(sessionID);
                    return;
                } catch (e) {
                    console.error("commit recovered agent turn failed:", e);
                }
            }
        } finally {
            this.recoveryInFlightSessionIDs.delete(sessionID);
        }
    }

    private async prepareForNewTurn(): Promise<boolean> {
        const sessionID = this.sessionId;
        if (this.pendingRecoverySessionIDs.has(sessionID) && !this.recoveryCommitTurnIDs.has(sessionID)) {
            void this.recoverInterruptedTurn(sessionID, this.currentTurnID);
            const L = window.siyuan.languages;
            showMessage(L.agentChatBusy || "This session is busy in another instance", 3000);
            return false;
        }
        if (!this.recoveryCommitTurnIDs.has(sessionID)) {
            return true;
        }
        try {
            await this.saveSession();
            return this.sessionId === sessionID;
        } catch (e) {
            await this.reloadFromDisk(true, e);
            return false;
        }
    }

    // 从 session 更新运行锁、标题/时间戳/token 计数/model 等元数据，保留消息内容。
    private updateMetaFromSession(session: AgentSession) {
        this.updateSessionRunLock(session);
        this.sessionTitle = this.pendingSessionTitle || session.title || this.defaultTitle;
        this.hasTitled = session.titled !== false;
        this.sessionCreatedAt = session.createdAt || this.sessionCreatedAt;
        this.contextTokens = session.contextTokens ?? 0;
        this.contextTokenBreakdown = session.contextTokenBreakdown ?? {};
        this.contextCachedTokens = session.contextCachedTokens ?? 0;
        this.contextLimit = session.contextLimit ?? 0;
        this.compactionThreshold = session.compactionThreshold ?? 0;
        if (session.recoveryTurnID) {
            this.recoveryCommitTurnIDs.set(session.id, session.recoveryTurnID);
        } else {
            this.recoveryCommitTurnIDs.delete(session.id);
        }
        if (session.model) {
            this.applySessionModelIfValid(session.model);
        }
        this.applyPermissionMode(session.permissionMode || "confirm");
        this.titleElement.textContent = this.sessionTitle;
        this.updateTokenDisplay();
    }

    // 根据权威运行状态更新当前会话的镜像锁，本地运行由 sessionRuns 独立管理。
    private updateSessionRunLock(session: AgentSession) {
        if (session.id !== this.sessionId) {
            return;
        }
        const locked = !!session.agentRunning && !this.sessionRuns.get(session.id);
        if (this.mirrorLocked === locked) {
            return;
        }
        this.mirrorLocked = locked;
        this.updateRegenerateButtons();
        this.updateSendButtonState();
        if (!locked) {
            this.removeMirrorPlaceholder();
        }
    }

    // 浅比较两个 entries 数组是否等价（用于判断是否需要重绘）。用 JSON 序列化比较，简单可靠。
    private entriesEqual(a: SessionEntry[], b: SessionEntry[]): boolean {
        if (a === b) {
            return true;
        }
        if (a.length !== b.length) {
            return false;
        }
        return JSON.stringify(a) === JSON.stringify(b);
    }

    private isScrolledToBottom(): boolean {
        const {scrollTop, scrollHeight, clientHeight} = this.messagesContainer;
        return scrollHeight - scrollTop - clientHeight <= 60;
    }

    // 当前会话被其他实例删除时，清空到欢迎页。不调 saveSession（会话已不存在于磁盘）。
    private handleCurrentSessionDeleted() {
        this.cancelTokenUpdate();
        this.destroyEditingComposer();
        this.pendingEditDraft = null;
        const deletedSessionID = this.sessionId;
        this.removeMirrorPlaceholder();
        this.entries = [];
        this.sessionId = SessionStore.newSessionId();
        this.modelPickedForView = false;
        this.builtinDefaultOwner = getBuiltinAISession() || undefined;
        this.refreshModelOptions(true);
        this.currentTurnID = "";
        this.currentRoundID = "";
        this.sessionCreatedAt = Date.now();
        this.sessionTitle = this.defaultTitle;
        this.pendingSessionTitle = null;
        this.applyPermissionMode(getNewSessionPermissionMode());
        this.pendingRecoverySessionIDs.delete(deletedSessionID);
        this.disconnectedRuns.delete(deletedSessionID);
        this.sessionErrors.delete(deletedSessionID);
        this.recoveryCommitTurnIDs.delete(deletedSessionID);
        this.pendingSessionTitles.delete(deletedSessionID);
        this.hasTitled = false;
        this.currentAIElement = null;
        this.currentContent = "";
        this.fullContent = "";
        this.currentToolCalls = [];
        this.pendingConfirms = [];
        this.messagesContainer.innerHTML = "";
        this.rebuildNavMarkers();
        this.titleElement.textContent = this.defaultTitle;
        this.showWelcome();
        this.scrollToBottom(true);
    }

    private enqueueSessionViewChange(task: () => Promise<void>): Promise<void> {
        const change = this.sessionViewChange.then(async () => {
            this.sessionViewChanging = true;
            try {
                await task();
            } finally {
                this.sessionViewChanging = false;
                this.updateSendButtonState();
            }
        });
        this.sessionViewChange = change.catch((e) => {
            console.error("change agent session view failed:", e);
        });
        return change;
    }

    private switchSession(id: string): Promise<void> {
        return this.enqueueSessionViewChange(() => this.performSwitchSession(id));
    }

    private async performSwitchSession(id: string) {
        this.queuedMessages.pause(this.sessionId);
        if (id === this.sessionId) {
            return;
        }
        this.saveNotificationDraft();
        this.destroyEditingComposer();
        this.pendingEditDraft = null;
        const previousSessionID = this.sessionId;
        const previousRun = this.sessionRuns.get(previousSessionID);
        const hadActiveTurn = !!previousRun || this.isStreaming || this.mirrorLocked || !!this.currentTurnID;
        if (hadActiveTurn) {
            this.pendingRecoverySessionIDs.add(previousSessionID);
        }
        if (previousRun) {
            this.runController.detach(previousSessionID);
            await this.runController.waitForView(previousRun);
        }
        this.abortController = null;
        this.setStreaming(false);
        this.removeMirrorPlaceholder();
        if (previousRun) {
            this.runController.prepareForDetach(previousRun);
        } else {
            this.finishActiveThinking();
            this.flushThinkingStep();
        }
        if (!hadActiveTurn && !this.pendingRecoverySessionIDs.has(this.sessionId)) {
            await this.saveSessionBeforeNavigation();
        }
        const session = await SessionStore.load(id);
        if (!session) {
            if (previousRun) {
                this.sessionRuns.markRead(previousSessionID);
                this.runController.attach(previousRun);
                void this.sessionPanel?.refresh();
            }
            this.restoreNotificationDraft();
            return;
        }
        this.sessionId = session.id;
        this.modelPickedForView = false;
        this.builtinDefaultOwner = "";
        if (isBuiltinAIModelID(this.selectedModel)) {
            this.selectModel("");
            this.refreshModelOptions();
        }
        this.sessionRuns.markRead(session.id);
        void this.sessionPanel?.refresh();
        const sessionRun = this.sessionRuns.get(session.id);
        const pendingTitle = this.pendingSessionTitles.get(session.id);
        if (pendingTitle) {
            session.title = pendingTitle;
            session.titled = true;
        }
        this.currentTurnID = sessionRun?.turnID || "";
        this.currentRoundID = "";
        this.mirrorLocked = !!session.agentRunning && !sessionRun;
        if (session.recoveryTurnID) {
            this.recoveryCommitTurnIDs.set(session.id, session.recoveryTurnID);
        } else {
            this.recoveryCommitTurnIDs.delete(session.id);
        }
        if (this.composer) {
            this.composer.clearHistory();
            this.composer.restoreHistory(session.messageHistory || []);
        }
        this.sessionCreatedAt = session.createdAt || Date.now();
        this.sessionTitle = session.title;
        this.pendingSessionTitle = pendingTitle || null;
        this.titleElement.textContent = session.title || this.defaultTitle;
        this.entries = this.buildEntriesFromSession(session);
        this.hasTitled = session.titled !== false;
        this.currentAIElement = null;
        this.currentAssistantEntryId = "";
        this.currentThinkingEntryId = "";
        this.currentContent = "";
        this.fullContent = "";
        this.currentToolCalls = [];
        this.pendingConfirms = [];
        this.currentThinkingSteps = [];
        this.currentThinkingText = "";
        this.currentThinkingReasoning = "";
        this.currentThinkingReasoningContent = "";
        this.currentThinkingDuration = 0;
        this.requestStartTime = 0;
        this.renderedToolCalls = new WeakMap<AgentToolCall, AgentToolCallView>();
        this.lastStepToolCount = 0;
        this.currentToolLine = null;
        this.hasInterveningCard = false;
        this.contextTokens = session.contextTokens ?? 0;
        this.contextTokenBreakdown = session.contextTokenBreakdown ?? {};
        this.contextCachedTokens = session.contextCachedTokens ?? 0;
        this.contextLimit = session.contextLimit ?? 0;
        this.compactionThreshold = session.compactionThreshold ?? 0;
        if (session.model) {
            this.applySessionModelIfValid(session.model);
        }
        this.applyPermissionMode(session.permissionMode || "confirm");
        if (this.tokenDisplayEl) {
            this.updateTokenDisplay();
        }
        await new Promise<void>((resolve, reject) => {
            let finished = false;
            let fallbackTimer = 0;
            const finish = () => {
                if (finished) {
                    return;
                }
                finished = true;
                window.clearTimeout(fallbackTimer);
                this.messagesContainer.removeEventListener("transitionend", onTransitionEnd);
                try {
                    if (this.sessionId !== session.id) {
                        resolve();
                        return;
                    }
                    if (previousRun) {
                        this.runController.captureView(previousRun);
                    }
                    this.messagesContainer.innerHTML = "";
                    this.titleElement.textContent = session.title;
                    this.renderLoadedSession(session);
                    this.rebuildNavMarkers();
                    // 恢复该会话上次的滚动位置；新会话（无记录）默认贴底。
                    if (this.scrollBottomBySession.has(session.id)) {
                        this.restoreScrollToBottom(this.scrollBottomBySession.get(session.id) ?? 0);
                    } else {
                        this.scrollToBottom(true);
                    }
                    this.reconcileDisconnectedRun(session);
                    const activeRun = this.sessionRuns.get(session.id);
                    if (activeRun) {
                        this.runController.attach(activeRun);
                    } else if (session.agentOperationID) {
                        void this.watchRun(session);
                    } else if (this.mirrorLocked) {
                        this.showMirrorPlaceholder();
                    } else {
                        this.setStreaming(false);
                    }
                    if (!activeRun && this.pendingRecoverySessionIDs.has(session.id)) {
                        void this.recoverInterruptedTurn(session.id);
                    } else if (!activeRun && session.agentRunning && !this.mirrorLocked) {
                        void this.reloadFromDisk(true);
                    }
                    resolve();
                } catch (e) {
                    reject(e);
                } finally {
                    this.messagesContainer.classList.remove("agent-chat__messages--switching");
                }
            };
            const onTransitionEnd = (event: TransitionEvent) => {
                if (event.target === this.messagesContainer && event.propertyName === "opacity") {
                    finish();
                }
            };
            this.messagesContainer.addEventListener("transitionend", onTransitionEnd);
            this.messagesContainer.classList.add("agent-chat__messages--switching");
            fallbackTimer = window.setTimeout(finish, 250);
        });
        if (this.sessionId === id) {
            this.restoreNotificationDraft();
        }
    }

    private appendPersistedAssistant(content: string, timestamp?: number, entryId?: string, showActions = true) {
        if (!content || !content.trim()) {
            return;
        }
        const el = document.createElement("div");
        el.className = "agent-chat__msg agent-chat__msg--ai";
        if (entryId) {
            el.setAttribute("data-message-id", entryId);
        }
        el.innerHTML = '<div class="agent-chat__body b3-typography">' + this.renderAssistantBody(content) + "</div>";
        this.messagesContainer.appendChild(el);
        postRender(el, this.app, this.host.onNavigate);
        this.addAssistantActions(el, content, timestamp, showActions);
    }

    private createTodoElement(result: string, entryId?: string) {
        const el = document.createElement("div");
        el.className = "agent-chat__msg agent-chat__msg--tool";
        if (entryId) {
            el.setAttribute("data-message-id", entryId);
        }
        el.innerHTML = renderTodoList(result);
        return el;
    }

    private appendPersistedTodo(result: string, entryId?: string) {
        if (!result) {
            return;
        }
        this.messagesContainer.appendChild(this.createTodoElement(result, entryId));
    }

    private appendPersistedToolCalls(content: string, toolCalls: Array<{
        name: string;
        arguments: Record<string, unknown>;
        result?: string
    }>, timestamp?: number, entryId?: string, showActions = true) {
        let hasRendered = false;
        for (let i = 0; i < toolCalls.length; i++) {
            const tc = toolCalls[i];
            if (tc.result && tc.name === "todo_write") {
                // todo 卡片是 assistant entry 的附属展示，不单独持有 entryId
                // （entryId 属于后续的 AI 消息元素），避免多个 todo 共享同一 id。
                this.appendPersistedTodo(tc.result);
                hasRendered = true;
            }
        }
        if (content && content.trim()) {
            this.appendPersistedAssistant(content, timestamp, entryId, showActions);
            hasRendered = true;
        }
        if (!hasRendered) {
            return;
        }
    }

    private appendPersistedConfirm(entry: {
        id?: string;
        name: string;
        args: Record<string, unknown>;
        confirmID: string;
        effects?: IToolEffects;
        status?: string
    }) {
        const L = window.siyuan.languages;
        const el = document.createElement("div");
        el.className = "agent-chat__msg agent-chat__msg--confirm agent-chat__msg--confirmed";
        el.dataset.agentInteractionId = entry.confirmID;
        el.dataset.agentInteractionType = "confirm";
        if (entry.id) {
            el.setAttribute("data-message-id", entry.id);
        }
        const details = renderAgentConfirmDetails(entry.name, this.toolCategory(entry.name), entry.args, L);
        let statusLabel = "";
        if (entry.status === "approved") {
            statusLabel = L.agentConfirmApprove || "Approved";
        } else if (entry.status === "rejected") {
            statusLabel = L.agentConfirmReject || "Rejected";
        } else if (entry.status === "always") {
            statusLabel = L.agentConfirmAlways || "Session Allow";
        } else if (entry.status === "expired") {
            statusLabel = L.agentNotificationExpired;
        } else {
            // pending（用户未操作就切换/出错而落盘）：重载后无法再交互，
            // 至少显示一个状态提示，避免变成无按钮无文本的死卡片。
            statusLabel = L.agentConfirmPending || "Pending";
        }
        el.innerHTML = '<div class="agent-chat__confirm-card">' +
            '<div class="agent-chat__confirm-header"><svg class="agent-chat__confirm-icon"><use xlink:href="#iconInfo"></use></svg> ' + details.header + "</div>" +
            this.renderConfirmEffects(entry.effects) +
            details.parameters +
            (statusLabel ? '<div class="agent-chat__confirm-actions"><span class="agent-chat__confirm-done">' + statusLabel + "</span></div>" : "") +
            "</div>";
        bindAgentMessageEvents(el, this.app, this.host.onNavigate);
        this.messagesContainer.appendChild(el);
    }

    // 持久化前精简 toolCalls：question 工具的完整 questions 参数已由独立的 question entry 存储，
    // assistant entry 的 toolCalls 里只需保留工具名和结果（供 LLM 上下文恢复），避免重复存储。
    private slimToolCallsForPersistence(toolCalls: Array<{
        id?: string;
        name: string;
        roundID?: string;
        arguments: Record<string, unknown>;
        result?: string
    }>): Array<{
        id?: string;
        name: string;
        arguments: Record<string, unknown>;
        result?: string
    }> {
        return toolCalls.map(tc => {
            let args = tc.arguments;
            if (tc.name === "question" && tc.arguments && tc.arguments.questions) {
                args = {...tc.arguments};
                delete args.questions;
            }
            return {
                id: tc.id,
                name: tc.name,
                arguments: args,
                result: tc.result,
            };
        });
    }

    private appendPersistedQuestion(entry: {
        id?: string;
        questionID: string;
        questions: Array<Record<string, unknown>>;
        status?: string;
        answers?: string[];
    }) {
        const L = window.siyuan.languages;
        const el = document.createElement("div");
        // 重载后 question 不可再交互（后端已超时或会话已切换），统一显示为已确认态。
        el.className = "agent-chat__msg agent-chat__msg--question agent-chat__msg--confirmed";
        el.dataset.agentInteractionId = entry.questionID;
        el.dataset.agentInteractionType = "question";
        if (entry.id) {
            el.setAttribute("data-message-id", entry.id);
        }
        el.innerHTML = renderQuestionCardHTML(entry.questions, entry.questionID);
        // 用状态文本替换提交按钮区域，对齐实时提交后的呈现。
        const submit = el.querySelector(".agent-chat__question-submit") as HTMLElement;
        if (submit) {
            const submitted = entry.status === "submitted";
            submit.innerHTML = '<span class="agent-chat__confirm-done">' +
                (submitted ? (L.agentQuestionSubmitted || "Submitted") : (L.agentQuestionPending || "Awaiting answer")) +
                "</span>";
        }
        // 禁用所有输入，避免用户误以为还能提交。
        el.querySelectorAll("input").forEach((inp) => {
            (inp as HTMLInputElement).disabled = true;
        });
        // 恢复已提交的选中状态（answers 中存的是选项 value）。
        if (entry.answers && entry.answers.length > 0) {
            const optionInputs = Array.from(el.querySelectorAll<HTMLInputElement>("input[type=radio], input[type=checkbox]"));
            optionInputs.forEach((inp) => {
                inp.checked = entry.answers!.includes(inp.value);
            });
            const customInput = el.querySelector(".agent-chat__question-custom") as HTMLInputElement | null;
            if (customInput) {
                const customAnswer = entry.answers.find(a => !optionInputs.some(inp => inp.value === a));
                if (customAnswer) {
                    customInput.value = customAnswer;
                }
            }
        }
        this.messagesContainer.appendChild(el);
    }

    private renderLoadedSession(session: AgentSession) {
        this.destroyEditingComposer();
        const displayEntries = buildAgentPresentationEntries(session.entries || []) as SessionEntry[];
        for (let i = 0; i < displayEntries.length; i++) {
            const entry = displayEntries[i];
            const entryId = (entry as { id?: string }).id;
            switch (entry.type) {
                case "user":
                    this.appendUserMessage((entry as UserEntry).content, (entry as UserEntry).timestamp, entryId,
                        (entry as UserEntry).blockHTML, (entry as UserEntry).references);
                    break;
                case "thinking":
                    if (entry.steps && entry.steps.length > 0) {
                        // 老数据兼容：旧 step 可能含 text（"已思考：Xs"）和 toolCalls（{name,result}），
                        // 这里归一化为新格式（toolNames + entry.duration）。
                        const rawEntry = entry as {
                            steps: Array<{
                                reasoning: string;
                                reasoningContent?: string;
                                roundID?: string;
                                toolNames?: string[];
                                toolCalls?: Array<{ name: string; result?: string }>;
                                text?: string;
                                content?: string
                            }>;
                            duration?: number
                        };
                        const normSteps = rawEntry.steps.map(s => ({
                            reasoning: s.reasoning || "",
                            reasoningContent: s.reasoningContent || "",
                            roundID: s.roundID,
                            toolNames: (s.toolNames && s.toolNames.length > 0)
                                ? s.toolNames
                                : (s.toolCalls ? s.toolCalls.map(t => t.name) : undefined),
                            content: s.content,
                        }));
                        // entry.duration 优先；否则尝试从最后一个 step.text 提取（老格式）。
                        let dur: number | undefined = rawEntry.duration;
                        if (dur === undefined) {
                            const lastText = rawEntry.steps[rawEntry.steps.length - 1]?.text;
                            if (lastText) {
                                const m = lastText.match(/([\d.]+)\s*s/i);
                                if (m) {
                                    dur = parseFloat(m[1]);
                                }
                            }
                        }
                        this.renderMergedThinkingCard(normSteps, entryId, dur);
                    }
                    break;
                case "assistant": {
                    const a = entry as {
                        content: string;
                        toolCalls?: Array<{ name: string; arguments: Record<string, unknown>; result?: string }>;
                        timestamp?: number
                    };
                    const showActions = isAgentAssistantContentFinalInTurn(displayEntries, i);
                    if (a.toolCalls && a.toolCalls.length > 0) {
                        this.appendPersistedToolCalls(a.content, a.toolCalls, a.timestamp, entryId, showActions);
                    } else {
                        this.appendPersistedAssistant(a.content, a.timestamp, entryId, showActions);
                    }
                    break;
                }
                case "todo":
                    this.appendPersistedTodo((entry as { result: string }).result, entryId);
                    break;
                case "confirm":
                    this.appendPersistedConfirm(entry as unknown as {
                        id?: string;
                        name: string;
                        args: Record<string, unknown>;
                        confirmID: string;
                        status?: string
                    });
                    break;
                case "question":
                    this.appendPersistedQuestion(entry as unknown as {
                        id?: string;
                        questionID: string;
                        questions: Array<Record<string, unknown>>;
                        status?: string;
                        answers?: string[];
                    });
                    break;
                case "snapshot":
                    this.appendSnapshotInfo((entry as { snapshotID: string }).snapshotID, entryId);
                    break;
                case "rollback":
                    this.appendRollbackInfo((entry as { snapshotID: string }).snapshotID, entryId);
                    break;
            }
        }
        const failure = session.lastAgentFailure;
        if (failure && !session.agentRunning && !this.isStreaming && !this.sessionErrors.has(session.id)) {
            const labels = window.siyuan.languages;
            this.sessionErrors.set(session.id, {
                message: failure.reason === "timeout" ? labels._kernel[379] : labels.agentRunIncomplete,
                userEntryID: failure.userEntryID,
                snapshotFailed: failure.reason === "snapshot",
                canContinue: ["error", "interrupted", "timeout"].includes(failure.reason),
            });
        }
        const error = this.sessionErrors.get(session.id);
        if (error) {
            const lastUser = [...displayEntries].reverse().find(entry => entry.type === "user");
            if (error.userEntryID === lastUser?.id) {
                this.renderError(error);
            } else {
                this.sessionErrors.delete(session.id);
            }
        }
    }

    private buildEntriesFromSession(session: AgentSession): SessionEntry[] {
        if (session.messages && session.messages.length > 0) {
            const entriesLen = session.entries ? session.entries.length : 0;
            if (session.messages.length > entriesLen) {
                const entries: SessionEntry[] = [];
                for (let i = 0; i < session.messages.length; i++) {
                    const msg = session.messages[i];
                    if (msg.role === "user") {
                        entries.push({id: SessionStore.newSessionId(), type: "user", content: msg.content});
                    } else if (msg.role === "assistant") {
                        entries.push({
                            id: SessionStore.newSessionId(),
                            type: "assistant",
                            content: msg.content,
                            toolCalls: msg.toolCalls ? msg.toolCalls.map(tc => ({
                                name: tc.name,
                                arguments: tc.arguments || {},
                                result: tc.result,
                            })) : undefined,
                        });
                    }
                }
                return entries;
            }
        }
        if (session.entries && session.entries.length > 0) {
            return session.entries as any as SessionEntry[];
        }
        return [];
    }

    private createSession(): Promise<void> {
        return this.enqueueSessionViewChange(() => this.performCreateSession());
    }

    private async performCreateSession() {
        this.queuedMessages.pause(this.sessionId);
        this.saveNotificationDraft();
        this.destroyEditingComposer();
        this.pendingEditDraft = null;
        const previousSessionID = this.sessionId;
        const previousRun = this.sessionRuns.get(previousSessionID);
        const hadActiveTurn = !!previousRun || this.isStreaming || this.mirrorLocked || !!this.currentTurnID;
        if (hadActiveTurn) {
            this.pendingRecoverySessionIDs.add(previousSessionID);
        }
        if (previousRun) {
            this.runController.detach(previousSessionID);
            await this.runController.waitForView(previousRun);
        }
        this.abortController = null;
        this.setStreaming(false);
        this.mirrorLocked = false;
        this.removeMirrorPlaceholder();
        if (previousRun) {
            this.runController.prepareForDetach(previousRun);
        } else {
            this.finishActiveThinking();
            this.flushThinkingStep();
        }
        if (!hadActiveTurn && !this.pendingRecoverySessionIDs.has(this.sessionId)) {
            await this.saveSessionBeforeNavigation();
        }
        this.sessionId = SessionStore.newSessionId();
        this.modelPickedForView = false;
        this.builtinDefaultOwner = getBuiltinAISession() || undefined;
        this.sessionRuns.markRead(this.sessionId);
        this.currentTurnID = "";
        this.currentRoundID = "";
        this.sessionCreatedAt = Date.now();
        if (this.composer) {
            this.composer.clearHistory();
        }
        this.sessionTitle = this.defaultTitle;
        this.pendingSessionTitle = null;
        this.entries = [];
        this.refreshModelOptions(true);
        this.applyPermissionMode(getNewSessionPermissionMode());
        this.hasTitled = false;
        this.currentAIElement = null;
        this.currentAssistantEntryId = "";
        this.currentThinkingEntryId = "";
        this.currentContent = "";
        this.fullContent = "";
        this.contextTokens = 0;
        this.contextTokenBreakdown = {};
        this.contextCachedTokens = 0;
        this.contextLimit = 0;
        this.compactionThreshold = 0;
        this.currentToolCalls = [];
        this.renderedToolCalls = new WeakMap<AgentToolCall, AgentToolCallView>();
        this.currentThinkingText = "";
        this.currentThinkingReasoning = "";
        this.currentThinkingReasoningContent = "";
        this.currentThinkingDuration = 0;
        this.requestStartTime = 0;
        this.lastStepToolCount = 0;
        this.currentToolLine = null;
        this.hasInterveningCard = false;
        if (this.tokenDisplayEl) {
            this.tokenDisplayEl.classList.add("fn__none");
        }
        if (previousRun) {
            this.runController.captureView(previousRun);
        }
        this.messagesContainer.innerHTML = "";
        this.currentThinkingSteps = [];
        this.pendingConfirms = [];
        this.rebuildNavMarkers();
        this.titleElement.textContent = this.defaultTitle;
        if (this.composer) {
            this.composer.clear();
        }
        if (this.composer) {
            this.composer.focus();
        }
        // clear() 是程序化清空，不触发原生 input 事件，需显式刷新发送按钮（空输入 → 禁用）。
        this.updateSendButtonState();
        this.showWelcome();
        this.scrollToBottom(true);
    }

    private isSessionBusy(id: string) {
        return !!this.sessionRuns.get(id) || id === this.startingSessionID ||
            (id === this.sessionId && (this.isStreaming || !!this.currentTurnID || this.pendingRecoverySessionIDs.has(id)));
    }

    private async deleteSessions(ids: string[]) {
        await this.enqueueSessionViewChange(async () => {
            const ready = ids.filter(id => !this.isSessionBusy(id));
            const result = ready.length ? await SessionStore.removeMany(ready) : {deleted: [], running: [], failed: []};
            for (const id of result.deleted) {
                this.clearDeletedSession(id);
            }
            if (result.deleted.includes(this.sessionId)) {
                // 先清空已删除的会话，避免切换时将旧记录写回磁盘。
                this.mirrorLocked = false;
                this.handleCurrentSessionDeleted();
                this.composer?.clearHistory();
                this.composer?.clear();
                const next = (await SessionStore.list({pageSize: 1})).sessions[0];
                if (next) {
                    await this.performSwitchSession(next.id);
                }
            }
            if (result.deleted.length !== ids.length) {
                showMessage(window.siyuan.languages.agentSessionDeleteResult
                    .replace("${deleted}", String(result.deleted.length))
                    .replace("${busy}", String(ids.length - ready.length + result.running.length))
                    .replace("${failed}", String(result.failed.length)));
            }
        });
    }

    private async deleteSession(id: string) {
        if (this.isSessionBusy(id)) {
            const L = window.siyuan.languages;
            showMessage(L.agentChatBusy || "This session is busy in another instance", 3000);
            return;
        }
        const wasCurrent = id === this.sessionId;
        if (wasCurrent) {
            const result = await SessionStore.list({page: 1, pageSize: 2});
            const list = result.sessions.filter(s => s.id !== id);
            if (list.length > 0) {
                await this.switchSession(list[0].id);
                await SessionStore.remove(id);
            } else {
                this.entries = [];
                this.sessionId = SessionStore.newSessionId();
                await this.createSession();
                await SessionStore.remove(id);
            }
        } else {
            await SessionStore.remove(id);
        }
        this.clearDeletedSession(id);
    }

    private clearDeletedSession(id: string) {
        this.scrollBottomBySession.delete(id);
        this.notificationDrafts.delete(id);
        this.queuedMessages.clear(id);
        this.sessionRuns.markRead(id);
        this.notifiedSessions.delete(id);
        this.pendingRecoverySessionIDs.delete(id);
        this.disconnectedRuns.delete(id);
        this.sessionErrors.delete(id);
        this.editorInsertions?.delete(id);
        this.recoveryCommitTurnIDs.delete(id);
        this.pendingSessionTitles.delete(id);
    }

    private renderQueuedMessages() {
        if (!this.queueElement) {
            return;
        }
        const messages = this.queuedMessages.get(this.sessionId);
        const disabled = this.isCurrentSessionRunning() || !!this.startingSessionID ||
            this.sessionViewChanging || this.modelOptions.length === 0;
        const state = JSON.stringify([this.sessionId, messages.map(message => message.id), disabled]);
        if (state === this.queueRenderState) {
            return;
        }
        this.queueRenderState = state;
        this.queueElement.classList.toggle("fn__none", messages.length === 0);
        this.queueElement.replaceChildren();
        if (messages.length === 0) {
            return;
        }
        const L = window.siyuan.languages;
        const header = document.createElement("div");
        header.className = "fn__flex";
        const label = document.createElement("span");
        label.className = "fn__flex-1";
        label.textContent = L.agentQueuedMessages.replace("${count}", String(messages.length));
        const resume = document.createElement("button");
        resume.className = "b3-button b3-button--icon b3-button--text ariaLabel";
        resume.setAttribute("aria-label", L.agentSendQueuedMessages);
        resume.innerHTML = '<svg><use xlink:href="#iconSend"></use></svg>';
        resume.disabled = disabled;
        resume.addEventListener("click", () => { void this.sendQueuedMessage(true); });
        header.append(label, resume);
        this.queueElement.append(header);
        messages.forEach(message => {
            const row = document.createElement("div");
            row.className = "b3-list-item";
            const text = document.createElement("span");
            text.className = "b3-list-item__text";
            text.textContent = quotePreview(message.data.text, message.data.references);
            text.title = text.textContent;
            const cancel = document.createElement("button");
            cancel.className = "block__icon ariaLabel";
            cancel.setAttribute("aria-label", L.cancel);
            cancel.innerHTML = '<svg><use xlink:href="#iconCloseRound"></use></svg>';
            cancel.addEventListener("click", () => {
                this.queuedMessages.remove(message.sessionID, message.id);
                this.updateSendButtonState();
            });
            row.append(text, cancel);
            this.queueElement.append(row);
        });
    }

    private async sendQueuedMessage(resume = false) {
        if (this.destroyed || this.isCurrentSessionRunning() || this.startingSessionID || this.sessionViewChanging) {
            return;
        }
        if (resume) {
            this.queuedMessages.resume(this.sessionId);
        }
        if (this.queuedMessages.isPaused(this.sessionId)) {
            return;
        }
        const message = this.queuedMessages.get(this.sessionId)[0];
        if (!message) {
            return;
        }
        try {
            await this.sendMessage(message);
        } catch (error) {
            console.error("send queued agent message failed:", error);
        }
    }

    private async sendMessage(queued?: QueuedAgentMessage, continuation?: AgentSessionError) {
        if (this.destroyed || (!queued && (!this.composer || this.composer.isUploading())) ||
            this.startingSessionID || this.sessionViewChanging || this.sessionRuns.get(this.sessionId)?.controller?.signal.aborted) {
            return;
        }
        const sessionID = this.sessionId;
        const viewChange = this.sessionViewChange;
        const isCurrentFailure = () => !continuation || (continuation.canContinue && continuation.userEntryID &&
            this.sessionErrors.get(sessionID) === continuation && !this.isCurrentSessionRunning() &&
            this.entries[findAgentUserEntryIndex(this.entries)]?.id === continuation.userEntryID);
        if (!isCurrentFailure()) {
            return;
        }
        // 用新的会话消息保留检查点和工具结果，不截断历史，不附带当前编辑器内容或未发送的草稿。
        const sendData: AgentComposerData = continuation ?
            {text: window.siyuan.languages.agentContinueTask, blockHTML: "", references: []} :
            queued?.data || this.composer.getSendData();
        const text = sendData.text;
        const blockHTML = sendData.blockHTML;
        const refs = sendData.references;
        const editorContext = continuation ? undefined : queued ? queued.editorContext : this.captureEditorContext();
        const frontendCapabilities = listCapabilityManifests();
        const selectedModel = this.getSelectedModel();
        const builtin = isBuiltinAIModelID(selectedModel);
        const accountSession = builtin ? getBuiltinAISelectionScope() : "";
        if (!text || !selectedModel || this.modelOptions.length === 0 || (queued && queued.sessionID !== sessionID) ||
            (builtin && (!accountSession || this.builtinSelectionSession !== accountSession))) {
            return;
        }
        if (queued && (queued.builtinModel !== (builtin ? selectedModel : undefined) ||
            queued.builtinSession !== (builtin ? accountSession : undefined))) {
            this.queuedMessages.pause(sessionID);
            return;
        }
        if (!queued && !continuation && (this.isCurrentSessionRunning() || this.queuedMessages.get(sessionID).length > 0)) {
            const run = this.sessionRuns.get(sessionID);
            if (this.isCurrentSessionRunning() && (!run || run.watching || run.stopping)) {
                return;
            }
            this.queuedMessages.add(sessionID, {
                id: SessionStore.newSessionId(), sessionID, data: sendData, editorContext,
                ...(builtin ? {builtinModel: selectedModel, builtinSession: accountSession} : {}),
            });
            this.composer.clear();
            this.composerResize?.reset();
            this.updateSendButtonState();
            return;
        }
        if (this.isCurrentSessionRunning()) {
            return;
        }
        this.startingSessionID = sessionID;
        this.updateSendButtonState();
        let prepared = false;
        try {
            prepared = await this.prepareForNewTurn();
        } finally {
            this.startingSessionID = "";
            this.updateSendButtonState();
        }
        if (!prepared || this.destroyed || this.sessionId !== sessionID || this.sessionViewChange !== viewChange || !isCurrentFailure() ||
            (builtin && (accountSession !== getBuiltinAISelectionScope() || this.getSelectedModel() !== selectedModel)) ||
            this.sessionViewChanging || this.isCurrentSessionRunning() ||
            (queued && (this.queuedMessages.isPaused(sessionID) || this.queuedMessages.get(sessionID)[0]?.id !== queued.id))) {
            return;
        }
        if (queued) {
            this.queuedMessages.remove(sessionID, queued.id);
        }

        this.setStreaming(true);
        this.clearThinking();
        this.hasInterveningCard = false;
        this.currentRoundID = "";
        if (!queued && !continuation) {
            const currentDraft = this.composer.getSendData();
            if (currentDraft.text === text && currentDraft.blockHTML === blockHTML) {
                this.composer.clear();
                this.composerResize?.reset();
            }
        }
        const reasoningEffort = this.selectedReasoningEffort;

        const userEntryId = SessionStore.newSessionId();
        this.entries.push({
            id: userEntryId,
            type: "user",
            content: text,
            blockHTML,
            references: refs.length > 0 ? refs : undefined,
            editorContext,
            timestamp: Date.now(),
        });
        if (this.entries.length === 1) {
            this.messagesContainer.innerHTML = "";
        }
        this.appendUserMessage(text, Date.now(), userEntryId, blockHTML, refs);
        this.rebuildNavMarkers();
        this.tryGenerateTitle();
        if (this.composer) {
            this.composer.pushHistory(quotePreview(text, refs));
        }
        this.requestStartTime = Date.now();
        this.currentThinkingDuration = 0;
        this.currentTurnID = "";
        this.currentRoundID = "";
        const run = this.runController.begin();
        try {
            await this.saveSession();
        } catch (e) {
            if (queued) {
                this.queuedMessages.prepend(sessionID, queued);
            }
            this.queuedMessages.pause(sessionID);
            this.runController.discard(run);
            if (this.sessionId === run.sessionID) {
                this.rollbackUserEntry(userEntryId);
                if (continuation) {
                    this.sessionErrors.set(sessionID, continuation);
                } else if (!queued && e instanceof SessionRevisionConflict) {
                    const draft = this.composer.getSendData();
                    if (draft.text || draft.blockHTML || draft.references.length > 0 || this.composer.isUploading()) {
                        this.queuedMessages.prepend(sessionID, {id: userEntryId, sessionID, data: sendData, editorContext});
                        this.queuedMessages.pause(sessionID);
                    } else {
                        this.composer.setData(sendData);
                    }
                }
                await this.reloadFromDisk(!!continuation, e);
            }
            return;
        }
        void this.sessionPanel?.refresh();

        try {
            const title = await fetchAgentSSE(
                text,
                window.siyuan.config.appearance.lang,
                refs,
                (event: ISSEResult) => this.runController.handleEvent(run, event),
                async (err: Error) => {
                    if (err instanceof BuiltinAISendCancelled || err instanceof BuiltinAIError) {
                        this.queuedMessages.pause(run.sessionID);
                        if (!run.detached && this.sessionId === run.sessionID) {
                            this.rollbackUserEntry(userEntryId);
                            const draft = this.composer.getSendData();
                            if (continuation) {
                                this.sessionErrors.set(sessionID, continuation);
                                this.renderError(continuation);
                            } else if (queued || draft.text || draft.blockHTML || draft.references.length || this.composer.isUploading()) {
                                this.queuedMessages.prepend(run.sessionID, queued || {
                                    id: userEntryId, sessionID: run.sessionID, data: sendData, editorContext,
                                    builtinModel: selectedModel, builtinSession: accountSession,
                                });
                            } else {
                                this.composer.setData(sendData);
                            }
                            if (err instanceof BuiltinAIError && err.reason === "INSUFFICIENT_FUNDS") {
                                void showBuiltinAIInsufficientFunds();
                            } else if (err instanceof BuiltinAIError && err.message) {
                                showMessage(err.message);
                            }
                            await this.saveSession();
                        }
                        return;
                    }
                    await this.handleSessionRunError(run, err, userEntryId);
                },
                run.controller.signal,
                run.sessionID,
                selectedModel,
                reasoningEffort,
                undefined,
                editorContext,
                frontendCapabilities,
                userEntryId,
                SessionStore.getRevision(run.sessionID),
                undefined,
                run,
            );
            if (title && !run.detached && this.sessionId === run.sessionID) this.tryGenerateTitle(title);
        } finally {
            await this.runController.finish(run);
        }
    }

    private destroyEditingComposer() {
        this.editingComposer?.destroy();
        this.editingComposer = null;
        this.editingUserEntryID = "";
    }

    private restorePendingEditDraft() {
        const draft = this.pendingEditDraft;
        if (!draft) {
            return;
        }
        const userEl = this.messagesContainer.querySelector(
            '.agent-chat__msg--user[data-message-id="' + draft.entryID + '"]') as HTMLElement | null;
        if (userEl) {
            this.beginEditUserMessage(draft.entryID, userEl, draft.data);
        }
    }

    // 捕获发送消息时的只读编辑器快照，并注入对应的用户轮次上下文。
    // 扫描全部编辑器，优先选择可见且包含选中块的编辑器，以匹配用户所指的“这里选中的块”。
    // 若未找到，则依次使用 DOM 选区所在编辑器和最近激活的页签。
    private captureEditorContext(): IEditorContext | undefined {
        /// #if MOBILE
        const mobEditor = window.siyuan.mobile.editor || window.siyuan.mobile.popEditor;
        if (mobEditor?.protyle && !mobEditor.protyle.element.classList.contains("fn__none") &&
            !isEncryptedBox(mobEditor.protyle.notebookId)) {
            return this.readEditorContext(mobEditor);
        }
        return undefined;
        /// #else
        const allEditor = getAllEditor();
        if (!allEditor || allEditor.length === 0) {
            return undefined;
        }
        const isEditable = (e: { protyle: { element: HTMLElement; notebookId?: string } }) =>
            !e.protyle.element.classList.contains("fn__none") &&
            !isEncryptedBox(e.protyle.notebookId) &&
            e.protyle.element.closest(".layout__center") !== null;

        // Aggregate selected block IDs across ALL editors (user may have selected blocks
        // in one editor while a different one is "active").
        let allSelected: string[] = [];
        allEditor.forEach(e => {
            if (isEncryptedBox(e.protyle?.notebookId)) {
                return;
            }
            e.protyle?.wysiwyg?.element?.querySelectorAll("[data-node-id].protyle-wysiwyg--select")
                ?.forEach(el => {
                    const id = (el as HTMLElement).getAttribute("data-node-id");
                    if (id) {
                        allSelected.push(id);
                    }
                });
        });
        allSelected = Array.from(new Set(allSelected));

        // Candidate selection, in priority order:
        let candidate: {
            protyle: {
                block?: { id?: string; rootID?: string };
                wysiwyg?: { element?: HTMLElement };
                element: HTMLElement;
                contentElement?: HTMLElement;
                notebookId?: string;
                title?: { editElement?: HTMLElement };
                model?: { parent?: { headElement?: HTMLElement } }
            }
        } | undefined;

        // 1) An editable editor that has its own selected blocks.
        candidate = allEditor.find(e => isEditable(e) &&
            !!e.protyle?.wysiwyg?.element?.querySelector(".protyle-wysiwyg--select"));
        // 2) The editor hosting the current DOM selection.
        if (!candidate) {
            const domSel = window.getSelection();
            const range = domSel && domSel.rangeCount > 0 ? domSel.getRangeAt(0) : null;
            if (range) {
                candidate = allEditor.find(e => !isEncryptedBox(e.protyle.notebookId) &&
                    e.protyle.element.contains(range.startContainer));
            }
        }
        // 3) The most-recently-activated focused document tab (data-activetime).
        if (!candidate) {
            let activeTime = 0;
            allEditor.forEach(e => {
                if (isEncryptedBox(e.protyle.notebookId)) {
                    return;
                }
                let head = e.protyle.model?.parent?.headElement;
                if (!head && e.protyle.element.getBoundingClientRect().height > 0) {
                    const tabBody = e.protyle.element.closest(".fn__flex-1[data-id]");
                    if (tabBody) {
                        head = document.querySelector(
                            `.layout-tab-bar .item[data-id="${tabBody.getAttribute("data-id")}"]`);
                    }
                }
                if (head && head.classList.contains("item--focus") &&
                    parseInt(head.dataset.activetime || "0") > activeTime) {
                    activeTime = parseInt(head.dataset.activetime || "0");
                    candidate = e;
                }
            });
        }
        // 4) Any visible (non-fn__none) editor.
        if (!candidate) {
            candidate = allEditor.find(e => !e.protyle.element.classList.contains("fn__none") &&
                !isEncryptedBox(e.protyle.notebookId));
        }

        const ctx = candidate ? this.readEditorContext(candidate) : undefined;
        // Even if no candidate editor was located, surface the globally-collected selections.
        if ((!ctx || !ctx.selectedBlockIDs || ctx.selectedBlockIDs.length === 0) && allSelected.length > 0) {
            const merged: IEditorContext = ctx ? {...ctx} : {};
            merged.selectedBlockIDs = allSelected;
            return merged;
        }
        return ctx;
        /// #endif
    }

    private readEditorContext(editor: {
        protyle: {
            block?: { id?: string; rootID?: string };
            wysiwyg?: { element?: HTMLElement };
            contentElement?: HTMLElement;
            notebookId?: string;
            title?: { editElement?: HTMLElement };
        };
    }): IEditorContext | undefined {
        const p = editor.protyle;
        if (!p || isEncryptedBox(p.notebookId)) {
            return undefined;
        }
        const activeDocID = p.block?.rootID;
        const focusedBlockID = p.block?.id;
        const activeDocTitle = p.title?.editElement?.textContent?.trim() || undefined;
        const notebookID = p.notebookId || undefined;

        const selectedBlockIDs: string[] = [];
        p.wysiwyg?.element?.querySelectorAll("[data-node-id].protyle-wysiwyg--select")
            ?.forEach(el => {
                const id = (el as HTMLElement).getAttribute("data-node-id");
                if (id) {
                    selectedBlockIDs.push(id);
                }
            });

        // Visible blocks: top-level [data-node-id] children whose bounding rect intersects
        // the scroll container viewport. Long docs are lazily loaded, so wysiwyg.element's
        // children are already the loaded subset; this further narrows to what is on screen.
        const visibleBlockIDs: string[] = [];
        const scrollContainer = (p.contentElement || p.wysiwyg?.element?.parentElement as HTMLElement | undefined);
        if (scrollContainer && p.wysiwyg?.element) {
            const view = scrollContainer.getBoundingClientRect();
            const children = p.wysiwyg.element.children;
            for (let i = 0; i < children.length; i++) {
                const child = children[i] as HTMLElement;
                const id = child.getAttribute("data-node-id");
                if (!id) {
                    continue;
                }
                const rect = child.getBoundingClientRect();
                if (rect.height === 0) {
                    continue;
                }
                if (rect.bottom >= view.top && rect.top <= view.bottom) {
                    visibleBlockIDs.push(id);
                }
                if (visibleBlockIDs.length >= maxVisibleBlockIDs) {
                    break;
                }
            }
        }

        if (!activeDocID && !activeDocTitle && !notebookID &&
            !focusedBlockID && selectedBlockIDs.length === 0 && visibleBlockIDs.length === 0) {
            return undefined;
        }
        const ctx: IEditorContext = {};
        if (activeDocID) {
            ctx.activeDocID = activeDocID;
        }
        if (activeDocTitle) {
            ctx.activeDocTitle = activeDocTitle;
        }
        if (notebookID) {
            ctx.notebookID = notebookID;
        }
        if (focusedBlockID && focusedBlockID !== activeDocID) {
            ctx.focusedBlockID = focusedBlockID;
        }
        if (selectedBlockIDs.length > 0) {
            ctx.selectedBlockIDs = selectedBlockIDs;
        }
        if (visibleBlockIDs.length > 0) {
            ctx.visibleBlockIDs = visibleBlockIDs;
        }
        return ctx;
    }

    private async handleSSEEvent(event: ISSEResult) {
        try {
            switch (event.type) {
                case "interaction_closed":
                    this.closeRunInteraction(event.id, event.status);
                    break;
                case "turn":
                    this.runRefreshDelay = 500;
                    this.currentTurnID = event.turnID;
                    break;
                case "content":
                    this.appendToken(event.token);
                    break;
                case "thinking":
                    this.appendThinking(event.reasoning, event.roundID || "");
                    break;
                case "tool_call":
                    {
                        const toolCall: AgentToolCall = {
                            id: event.callID,
                            name: event.name,
                            roundID: event.roundID || this.currentRoundID || undefined,
                            arguments: event.arguments,
                        };
                        this.currentToolCalls.push(toolCall);
                        this.appendToolCall(toolCall);
                    }
                    break;
                case "confirm":
                    this.setToolCallRunning(event.name, false);
                    this.appendConfirm(event.name, event.arguments, event.confirmID, event.effects, event.forced);
                    break;
                case "permission":
                    this.applyPermissionMode(event.permissionMode);
                    break;
                case "tool_result":
                    {
                        const toolCall = this.currentToolCalls.find((item) =>
                            item.result === undefined && (event.callID ? item.id === event.callID : item.name === event.name));
                        if (toolCall) {
                            toolCall.result = event.result;
                            this.finishToolCall(toolCall);
                        }
                    }
                    this.appendToolResult(event.name, event.result);
                    break;
                case "done":
                    this.currentTurnID = event.turnID || this.currentTurnID;
                    this.flushTokenUpdate();
                    await this.finishResponse();
                    break;
                case "usage":
                    this.appendUsage(event.lastPromptTokens, event.tokenBreakdown, event.cachedTokens, event.contextLimit, event.compactionThreshold);
                    break;
                case "error": {
                    const sessionID = this.sessionId;
                    const userEntryID = event.snapshotFailed ? this.entries[findAgentUserEntryIndex(this.entries)]?.id : undefined;
                    this.queuedMessages.pause(this.sessionId);
                    this.flushTokenUpdate();
                    this.requestStartTime = 0;
                    if (this.currentTurnID) {
                        if (event.snapshotFailed) {
                            this.expirePendingConfirmations();
                        }
                        // 服务端 error 是终止事件：此前已完成运行时检查点和所有工具结果发送，
                        // 因此可复用正常收尾，把部分回复与工具调用写入 entries 后提交该 turn。
                        await this.finishResponse(false);
                        if (!this.destroyed) {
                            if (this.sessionId === sessionID) {
                                this.appendError(event.message, event.snapshotFailed, !this.sessionRuns.get(sessionID)?.disconnected);
                            } else if (event.snapshotFailed && userEntryID) {
                                this.sessionErrors.set(sessionID, {message: event.message, userEntryID, snapshotFailed: true});
                            }
                        }
                    } else {
                        // turn 建立前的错误没有可提交的运行时，直接恢复磁盘权威状态。
                        await this.handleError(new Error(event.message));
                    }
                    break;
                }
                case "interrupted":
                    this.queuedMessages.pause(this.sessionId);
                    await this.handleError(new Error(event.message), true);
                    break;
                case "retry":
                    this.appendRetry(event.attempt, event.maxRetries);
                    break;
                case "question":
                    this.appendQuestion(event.questionID, event.arguments, event.roundID);
                    this.notifyRunInteraction(event);
                    break;
                case "reasoning":
                    this.appendReasoning(event.token);
                    break;
                case "snapshot": {
                    const snapshotEntryId = SessionStore.newSessionId();
                    this.entries.push({
                        id: snapshotEntryId,
                        type: "snapshot",
                        snapshotID: event.snapshotID,
                        roundID: event.roundID,
                    });
                    this.appendSnapshotInfo(event.snapshotID, snapshotEntryId);
                }
                    break;
                case "browser_capability_call":
                    this.handleBrowserCapabilityCall(event.callID, event.capabilityID, event.generation, event.arguments);
                    break;
            }
        } catch (e) {
            console.error("agent SSE event handler error:", e, event);
            const run = this.sessionRuns.get(this.sessionId);
            if (this.abortController) {
                this.abortController.abort();
                this.abortController = null;
            }
            if (run?.operationID) {
                run.disconnected = true;
                return;
            }
            this.flushTokenUpdate();
            this.requestStartTime = 0;
            this.setStreaming(false);
            const sessionID = this.sessionId;
            const turnID = this.currentTurnID;
            this.pendingRecoverySessionIDs.add(sessionID);
            try {
                await this.reloadFromDisk(true, e);
            } catch (reloadError) {
                console.error("reload agent session after event failure failed:", reloadError);
            }
            if (this.sessionId === sessionID) {
                this.appendError((e as Error).message);
                if (turnID) {
                    void this.recoverInterruptedTurn(sessionID, turnID);
                }
            }
        }
    }

    private async handleError(err: Error, interrupted = false) {
        this.flushTokenUpdate();
        this.requestStartTime = 0;
        this.setStreaming(false);
        const sessionID = this.sessionId;
        const turnID = this.currentTurnID;
        this.pendingRecoverySessionIDs.add(sessionID);
        try {
            await this.reloadFromDisk(true);
        } catch (reloadError) {
            console.error("reload agent session after stream failure failed:", reloadError);
        }
        if (this.sessionId === sessionID) {
            if (!turnID) {
                this.restorePendingEditDraft();
            }
            this.appendError(err.message, false, interrupted);
            // 网络断流不等于服务端 turn 已终止，不能提交并清除 runtime。待后端释放运行实例后
            // 再合并 runtime，避免重复执行结果未知的外部调用。turn 事件也可能在断流前尚未来得及送达。
            void this.recoverInterruptedTurn(sessionID, turnID);
        }
    }

    // 统一处理 fetchAgentSSE 的 onError：若为"未配置模型/提供商"则渲染可操作错误卡，
    // 否则回退到普通错误卡。userEntryId 用于在"未配置"时回滚刚追加的 user 消息（避免留下空对话）。
    private async handleConfigError(err: Error, userEntryId?: string, restoreSession = false) {
        this.flushTokenUpdate();
        if (this.currentContent) {
            this.finalizeStreamingBody(this.currentContent, Date.now());
        }
        this.requestStartTime = 0;
        const configMsg = window.siyuan.languages._kernel[193] || "";
        const isConfigError = !!configMsg && err.message === configMsg;
        if (isConfigError) {
            if (restoreSession) {
                // 重新生成在 Agent 建立 runtime 前只截断了前端视图；配置错误时应恢复原回答，
                // 不能把这个临时截断状态保存到 session.json。
                await this.reloadFromDisk(true);
            } else {
                if (userEntryId) {
                    this.rollbackUserEntry(userEntryId);
                }
                if (this.entries.length === 0) {
                    await SessionStore.remove(this.sessionId);
                    this.sessionTitle = this.defaultTitle;
                    this.pendingSessionTitle = null;
                    this.hasTitled = false;
                    this.titleElement.textContent = this.defaultTitle;
                    void this.sessionPanel?.refresh();
                } else {
                    await this.saveSession();
                }
            }
            await this.appendConfigurableError(configMsg);
        } else {
            await this.handleError(err);
            return;
        }
        this.setStreaming(false);
        if (isConfigError && restoreSession) {
            this.restorePendingEditDraft();
        }
    }

    // 回滚刚追加的 user entry 与 DOM 元素（用于"未配置"错误时避免留下空对话）。
    private rollbackUserEntry(userEntryId: string) {
        const idx = this.entries.findIndex(e => e.id === userEntryId);
        if (idx >= 0) {
            this.entries.splice(idx, 1);
        }
        const userEl = this.messagesContainer.querySelector('.agent-chat__msg--user[data-message-id="' + userEntryId + '"]');
        if (userEl) {
            userEl.remove();
        }
        this.rebuildNavMarkers();
    }

    private async appendConfigurableError(message: string) {
        if (this.streamingMarkdownEnabled && this.currentContent &&
            this.currentAIElement?.querySelector(".agent-chat__body--streaming")) {
            this.finalizeStreamingBody(this.currentContent, Date.now());
        }
        this.cancelTokenUpdate();
        this.finishActiveThinking();
        this.clearThinking();
        if (this.currentAIElement && !this.currentContent) {
            this.currentAIElement.remove();
        }
        this.currentAIElement = null;
        const el = document.createElement("div");
        el.className = "agent-chat__msg agent-chat__msg--error";
        el.innerHTML = '<div class="agent-chat__body agent-chat__body--error">' +
            '<svg class="agent-chat__error-icon"><use xlink:href="#iconTriangleAlert"></use></svg>' +
            "<span>" + escapeHtml(message) + "</span>" +
            "</div>";
        this.messagesContainer.appendChild(el);
        this.scrollToBottom(true);
        this.flushThinkingStep();
    }

    private createUserMessage(text: string, timestamp?: number, entryId?: string, blockHTML?: string, refs?: AIReference[]): HTMLElement {
        const el = document.createElement("div");
        el.className = "agent-chat__msg agent-chat__msg--user";
        if (entryId) {
            el.setAttribute("data-message-id", entryId);
        }
        const body = document.createElement("div");
        body.className = "agent-chat__body protyle-wysiwyg";
        body.setAttribute("contenteditable", "false");
        body.setAttribute("data-readonly", "true");
        const preview = quotePreview(text, refs);
        body.innerHTML = blockHTML || this.lute.Md2BlockDOM(preview);
        el.appendChild(body);
        let actionsHTML = '<div class="agent-chat__msg-actions">';
        if (timestamp) {
            actionsHTML += '<span class="agent-chat__msg-meta agent-chat__msg-time">' + this.formatMessageTime(timestamp) + "</span>";
        }
        actionsHTML += '<span class="block__icon block__icon--show ariaLabel agent-chat__user-copy" data-position="north" aria-label="' + window.siyuan.languages.copy + '"><svg><use xlink:href="#iconCopy"></use></svg></span>' +
            '<span class="block__icon block__icon--show ariaLabel agent-chat__user-edit" data-position="north" aria-label="' + window.siyuan.languages.edit + '"><svg><use xlink:href="#iconEdit"></use></svg></span>' +
            "</div>";
        el.insertAdjacentHTML("beforeend", actionsHTML);
        this.bindQuoteAction(el.querySelector(".agent-chat__msg-actions"), el, preview);
        el.querySelector(".agent-chat__user-copy")?.addEventListener("click", (e) => {
            e.stopPropagation();
            void copyAgentText(preview);
        });
        const edit = (force = false) => {
            const selection = window.getSelection();
            const selectingMessageText = selection && !selection.isCollapsed && el.contains(selection.anchorNode);
            if (!entryId || this.isCurrentSessionRunning() || (!force && selectingMessageText)) {
                return;
            }
            this.beginEditUserMessage(entryId, el);
        };
        el.querySelector(".agent-chat__user-edit")?.addEventListener("click", (e) => {
            e.stopPropagation();
            edit(true);
        });
        body.addEventListener("click", (event) => {
            const target = event.target as HTMLElement;
            if (!target.closest('[data-type~="a"], [data-type~="block-ref"], ' +
                '[data-type~="file-annotation-ref"], [data-type~="tag"], [data-subtype], a[href], img')) {
                edit();
            }
        });
        return el;
    }

    private renderUserMessage(el: HTMLElement) {
        const body = el.querySelector(".agent-chat__body") as HTMLElement;
        postRender(el, this.app, this.host.onNavigate);
        this.composer?.renderBlockHTML(body, () => {
            disabledWYSIWYG(body);
        });
        disabledWYSIWYG(body);
    }

    private appendUserMessage(text: string, timestamp?: number, entryId?: string, blockHTML?: string, refs?: AIReference[]) {
        const el = this.createUserMessage(text, timestamp, entryId, blockHTML, refs);
        this.messagesContainer.appendChild(el);
        this.renderUserMessage(el);
        this.scrollToBottom(true);
    }

    private beginEditUserMessage(entryID: string, el: HTMLElement, initialData?: AgentComposerData) {
        if (this.editingUserEntryID || this.isCurrentSessionRunning()) {
            return;
        }
        const entry = this.entries.find((item): item is UserEntry => item.type === "user" && item.id === entryID);
        if (!entry) {
            return;
        }
        this.editingUserEntryID = entryID;
        el.classList.add("agent-chat__msg--editing");
        const body = el.querySelector(".agent-chat__body") as HTMLElement;
        const actions = el.querySelector(".agent-chat__msg-actions") as HTMLElement;
        const editorHost = document.createElement("div");
        editorHost.className = "agent-chat__edit-editor";
        body.classList.remove("protyle-wysiwyg");
        body.removeAttribute("contenteditable");
        body.removeAttribute("data-readonly");
        body.innerHTML = "";
        body.appendChild(editorHost);
        actions.innerHTML = "";

        const cancel = document.createElement("button");
        cancel.className = "b3-button b3-button--small b3-button--cancel";
        cancel.textContent = window.siyuan.languages.cancel;
        const submit = document.createElement("button");
        submit.className = "b3-button b3-button--small b3-button--text";
        submit.textContent = window.siyuan.languages.agentSend;
        actions.append(cancel, submit);

        const restore = () => {
            this.destroyEditingComposer();
            if (this.pendingEditDraft?.entryID === entryID) {
                this.pendingEditDraft = null;
            }
            const replacement = this.createUserMessage(entry.content, entry.timestamp, entry.id, entry.blockHTML, entry.references);
            el.replaceWith(replacement);
            this.renderUserMessage(replacement);
        };
        cancel.addEventListener("click", restore);
        let editComposer: ReturnType<typeof mountComposer> | null = null;
        const submitEdit = async () => {
            const data = editComposer?.getSendData();
            if (!data?.text) {
                editComposer?.focus();
                return;
            }
            await this.regenerateResponse(entryID, data);
        };
        submit.addEventListener("click", () => {
            void submitEdit();
        });
        editComposer = mountComposer(editorHost, () => {
            void submitEdit();
        }, () => { void this.processNotificationNavigation(); }, {
            initialContent: initialData?.text ?? entry.content,
            initialBlockHTML: initialData?.blockHTML ?? entry.blockHTML,
            onCancel: restore,
            enableHistory: false,
        });
        this.editingComposer = editComposer;
        editComposer.focus(true);
    }

    private createAIMessagePlaceholder(): HTMLElement {
        this.cancelTokenUpdate();
        this.currentContent = "";
        this.currentAssistantEntryId = SessionStore.newSessionId();
        const el = document.createElement("div");
        el.className = "agent-chat__msg agent-chat__msg--ai";
        el.setAttribute("data-message-id", this.currentAssistantEntryId);
        el.innerHTML = '<div class="agent-chat__body b3-typography agent-chat__body--streaming"></div>';
        this.messagesContainer.appendChild(el);
        this.scrollToBottom();
        this.observeStickTarget(el);
        return el;
    }

    private pendingTokenUpdate = false;
    private pendingReasoningUpdate = false;
    private rafId = 0;
    private reasoningRafId = 0;
    private pendingReasoningElement: Element | null = null;

    private appendToken(token: string) {
        if (!this.currentAIElement) {
            this.currentAIElement = this.createAIMessagePlaceholder();
        }
        this.currentContent += token;
        this.fullContent += token;

        if (this.streamingMarkdownEnabled) {
            const body = this.currentAIElement.querySelector<HTMLElement>(".agent-chat__body");
            if (body) {
                this.updateStreamingMarkdown(body);
            }
            return;
        }

        if (!this.pendingTokenUpdate) {
            this.pendingTokenUpdate = true;
            // 流式期间只用 textContent 写入纯文本，跳过 Lute 解析与 postRender 富渲染。
            // 富渲染（高亮/公式/图表）推迟到 finishResponse 一次性完成，避免每帧 O(n²) 重建。
            this.rafId = requestAnimationFrame(() => {
                this.pendingTokenUpdate = false;
                const bodyEl = this.currentAIElement?.querySelector(".agent-chat__body") as HTMLElement;
                if (bodyEl) {
                    bodyEl.textContent = this.currentContent;
                    this.scrollToBottom();
                }
            });
        }
    }

    private flushTokenUpdate() {
        this.streamingMarkdown?.flush();
        if (this.pendingTokenUpdate) {
            this.pendingTokenUpdate = false;
            cancelAnimationFrame(this.rafId);
            const bodyEl = this.currentAIElement?.querySelector(".agent-chat__body") as HTMLElement;
            if (bodyEl) {
                bodyEl.textContent = this.currentContent;
            }
        }
    }

    private updateStreamingMarkdown(body: HTMLElement) {
        if (!this.layoutVisible) {
            // 面板折叠时保留最新内容，重新展开后再解析，避免不可见预览占用主线程。
            return;
        }
        if (!this.streamingMarkdown || this.streamingMarkdownBody !== body) {
            this.streamingMarkdown?.cancel();
            this.streamingMarkdownBody = body;
            bindAgentMessageEvents(body, this.app, this.host.onNavigate);
            this.streamingMarkdown = new AgentStreamingMarkdown(body, () => this.scrollToBottom());
        }
        this.streamingMarkdown.update(this.currentContent);
    }

    private cancelTokenUpdate() {
        this.streamingMarkdown?.cancel();
        this.streamingMarkdown = undefined;
        this.streamingMarkdownBody = undefined;
        if (this.pendingTokenUpdate) {
            cancelAnimationFrame(this.rafId);
            this.pendingTokenUpdate = false;
        }
    }

    private getActiveThinkingCard(): HTMLElement | null {
        const cards = this.messagesContainer.querySelectorAll<HTMLElement>(
            ".agent-chat__msg--thinking:not(.agent-chat__msg--thinking-done)"
        );
        return cards[cards.length - 1] || null;
    }

    private appendToolCall(toolCall: AgentToolCall) {
        const body = this.getActiveThinkingCard()?.querySelector<HTMLElement>(".agent-chat__thinking-body");
        if (!body || this.renderedToolCalls.has(toolCall)) {
            return;
        }
        updateThinkingBody(body, () => {
            if (this.currentToolLine?.parentElement !== body || this.currentToolLine !== body.lastElementChild) {
                body.insertAdjacentHTML("beforeend", renderToolsLineHTML([]));
                this.currentToolLine = body.lastElementChild as HTMLElement;
            }
            const toolElement = document.createElement("span");
            toolElement.className = "agent-chat__thinking-tool";
            toolElement.classList.toggle("agent-chat__thinking-tool--running", toolCall.result === undefined);
            toolElement.textContent = toolCall.name;
            this.currentToolLine.appendChild(toolElement);
            this.renderedToolCalls.set(toolCall, {element: toolElement, startedAt: Date.now()});
        });
        this.refreshThinkingHeaderText();
        this.scrollToBottom();
    }

    private setToolCallRunning(name: string, running: boolean) {
        // 确认事件没有调用 ID，对应最近收到且尚未返回结果的同名调用。
        for (let i = this.currentToolCalls.length - 1; i >= 0; i--) {
            const toolCall = this.currentToolCalls[i];
            if (toolCall.name === name && toolCall.result === undefined) {
                this.renderedToolCalls.get(toolCall)?.element.classList.toggle("agent-chat__thinking-tool--running", running);
                return;
            }
        }
    }

    private finishToolCall(toolCall: AgentToolCall) {
        const view = this.renderedToolCalls.get(toolCall);
        if (!view) {
            return;
        }
        const remaining = Math.max(600 - (Date.now() - view.startedAt), 0);
        window.setTimeout(() => {
            // 保存调用与元素的对应关系，切换会话后仍只更新该次调用的标记。
            view.element.classList.remove("agent-chat__thinking-tool--running");
        }, remaining);
    }

    private appendToolResult(name: string, result: string) {
        if (name !== "todo_write") {
            return;
        }

        const el = this.createTodoElement(result, SessionStore.newSessionId());
        this.insertBeforeAI(el);
        this.scrollToBottom();
        this.hasInterveningCard = true;
    }

    private finishVisibleRound() {
        if (!this.currentContent.trim()) {
            return;
        }
        this.flushTokenUpdate();
        const content = this.currentContent;
        const timestamp = Date.now();
        const assistantEntryID = this.currentAssistantEntryId || SessionStore.newSessionId();
        const roundID = this.currentRoundID || this.currentToolCalls[0]?.roundID;

        // 新一轮思考开始前结束上一张思考卡片，使正文位于两轮思考之间，而不是回填进折叠区。
        this.currentThinkingText = "";
        this.finishActiveThinking();
        this.flushThinkingStep();
        if (this.currentAIElement) {
            this.finalizeStreamingBody(content, timestamp, false);
        } else {
            this.appendPersistedAssistant(content, timestamp, assistantEntryID, false);
        }
        this.entries.push({
            id: assistantEntryID,
            type: "assistant",
            content,
            roundID,
            toolCalls: this.currentToolCalls.length > 0
                ? this.slimToolCallsForPersistence(this.currentToolCalls)
                : undefined,
            timestamp,
        });

        this.currentAIElement = null;
        this.observeStickTarget(null);
        this.currentAssistantEntryId = "";
        this.currentContent = "";
        this.fullContent = "";
        this.currentToolCalls = [];
        this.currentRoundID = "";
        this.lastStepToolCount = 0;
        this.currentToolLine = null;
        this.currentThinkingDuration = 0;
        this.requestStartTime = Date.now();
    }

    private appendThinking(reasoning: string, roundID: string) {
        const L = window.siyuan.languages;
        this.flushReasoningUpdate();
        this.collectCurrentThinkingStep();
        this.finishVisibleRound();
        // 即使当前步骤没有 reasoning，工具调用也独立成行。
        this.currentToolLine = null;
        this.currentThinkingText = "";
        this.currentThinkingReasoning = reasoning;
        this.currentThinkingReasoningContent = "";
        this.currentRoundID = roundID;
        const text = L.agentThinking || "Thinking";

        this.currentThinkingText = text;

        const pendingTools = reasoning === "processing"
            ? this.currentToolCalls.slice(this.lastStepToolCount) : [];

        if (reasoning === "processing" && this.hasInterveningCard) {
            // 与 finishActiveThinking 对齐：先把本张思考卡片的耗时算出来，
            // 既用于 DOM 显示「已思考 Xs」，也用于落盘 entry.duration（重载后仍能显示正确耗时）。
            const durSec = this.currentThinkingDuration ||
                (this.requestStartTime ? (Date.now() - this.requestStartTime) / 1000 : 0);
            this.currentThinkingDuration = durSec;
            const oldCards = this.messagesContainer.querySelectorAll(".agent-chat__msg--thinking:not(.agent-chat__msg--thinking-done)");
            for (let i = 0; i < oldCards.length; i++) {
                const card = oldCards[i] as HTMLElement;
                const body = card.querySelector(".agent-chat__thinking-body");
                if (!body?.textContent?.trim() && !this.currentThinkingSteps.some(hasAgentThinkingStepDetails)) {
                    card.remove();
                    continue;
                }
                card.classList.add("agent-chat__msg--thinking-done");
                card.querySelector(".agent-chat__thinking-latest")?.classList.add("fn__none");
                const txtEl = card.querySelector(".agent-chat__thinking-text");
                if (txtEl) {
                    txtEl.textContent = this.formatThinkingHeader(durSec, card.querySelectorAll(".agent-chat__thinking-tool").length);
                }
            }
            if (this.currentThinkingSteps.length > 0) {
                this.entries.push({
                    id: this.currentThinkingEntryId || undefined,
                    type: "thinking",
                    steps: this.currentThinkingSteps.slice(),
                    duration: this.currentThinkingDuration || undefined
                });
            }
            this.currentThinkingSteps = [];
            this.currentThinkingEntryId = "";
            // 卡片边界：一张思考卡片已落盘，下一张卡片独立显示工具。
            this.currentToolLine = null;
            // Flush tool calls as assistant entry
            if (this.currentToolCalls.length > 0) {
                this.entries.push({
                    id: SessionStore.newSessionId(),
                    type: "assistant",
                    roundID: this.currentToolCalls[0].roundID,
                    toolCalls: this.slimToolCallsForPersistence(this.currentToolCalls)
                });
                this.currentToolCalls = [];
                this.lastStepToolCount = 0;
            }
            // Flush pending confirms
            if (this.pendingConfirms.length > 0) {
                for (const c of this.pendingConfirms) {
                    this.entries.push(c);
                }
                this.pendingConfirms = [];
            }
            // 确认、提问等交互卡片会中断思考，新卡片应从交互完成后重新计时。
            this.currentThinkingDuration = 0;
            this.requestStartTime = Date.now();
            this.hasInterveningCard = false;
        }

        const existingCard = this.getActiveThinkingCard();
        const existingBody = existingCard?.querySelector(".agent-chat__thinking-body");
        if (existingBody) {
            const textEl = existingCard.querySelector(".agent-chat__thinking-text");
            if (textEl) {
                textEl.textContent = text;
            }
            pendingTools.forEach(toolCall => this.appendToolCall(toolCall));
            this.scrollToBottom();
            this.startThinkingTimer();
            return;
        }
        if (existingCard) {
            existingCard.remove();
        }

        const bodyHTML = '<div class="agent-chat__thinking-body"></div>';

        const el = document.createElement("div");
        el.className = "agent-chat__msg agent-chat__msg--thinking";
        if (!this.currentThinkingEntryId) {
            this.currentThinkingEntryId = SessionStore.newSessionId();
        }
        el.setAttribute("data-message-id", this.currentThinkingEntryId);
        el.innerHTML = '<div class="agent-chat__thinking-card">' +
            '<div class="agent-chat__thinking-header">' +
            '<span class="agent-chat__thinking-arrow">' +
            '<svg class="agent-chat__thinking-arrow--expand"><use xlink:href="#iconExpand"></use></svg>' +
            '<svg class="agent-chat__thinking-arrow--contract fn__none"><use xlink:href="#iconContract"></use></svg>' +
            "</span>" +
            '<span class="agent-chat__thinking-text">' + escapeHtml(text) + "</span>" +
            '<span class="agent-chat__thinking-latest"></span>' +
            "</div>" +
            bodyHTML +
            "</div>";

        bindThinkingCardToggle(el, () => this.anchorThinkingCard(el));
        this.insertBeforeAI(el);
        pendingTools.forEach(toolCall => this.appendToolCall(toolCall));
        this.scrollToBottom();
        this.observeStickTarget(el);
        this.startThinkingTimer();
    }

    private appendReasoning(token: string) {
        const isNewRound = this.currentThinkingReasoningContent.length === 0;
        this.currentThinkingReasoningContent += token;
        const thinking = this.getActiveThinkingCard()?.querySelector<HTMLElement>(".agent-chat__thinking-body");
        if (!thinking) {
            return;
        }
        // 新轮次立即创建 reasoning 元素（保证多轮顺序），文本内容用 RAF 合并追加（减少 reflow）。
        if (isNewRound) {
            const reasoningEl = document.createElement("div");
            reasoningEl.className = "agent-chat__thinking-reasoning-text";
            thinking.appendChild(reasoningEl);
        }
        if (!this.pendingReasoningUpdate) {
            this.pendingReasoningUpdate = true;
            this.pendingReasoningElement = thinking;
            this.reasoningRafId = requestAnimationFrame(() => this.flushReasoningUpdate());
        }
    }

    private flushReasoningUpdate() {
        if (!this.pendingReasoningUpdate) {
            return;
        }
        this.pendingReasoningUpdate = false;
        cancelAnimationFrame(this.reasoningRafId);
        this.reasoningRafId = 0;
        const thinking = this.pendingReasoningElement as HTMLElement | null;
        this.pendingReasoningElement = null;
        if (!thinking) {
            return;
        }
        const allReasoning = thinking.querySelectorAll(".agent-chat__thinking-reasoning-text");
        const reasoningEl = allReasoning[allReasoning.length - 1] as HTMLElement;
        if (reasoningEl) {
            updateThinkingBody(thinking, () => {
                reasoningEl.textContent = this.currentThinkingReasoningContent;
            });
            const latestElement = thinking.parentElement?.querySelector(".agent-chat__thinking-latest") as HTMLElement | null;
            if (latestElement) {
                latestElement.textContent = this.currentThinkingReasoningContent.replace(/\s+/g, " ").trim();
                latestElement.scrollLeft = latestElement.scrollWidth;
            }
        }
    }

    private addAssistantActions(el: HTMLElement, contentOverride?: string, timestamp?: number, final = true) {
        const content = contentOverride || this.fullContent || el.querySelector(".agent-chat__body")?.textContent || "";
        const L = window.siyuan.languages;

        const actions = document.createElement("div");
        actions.className = "agent-chat__msg-actions";
        const messageContent = contentOverride || this.currentContent || content;
        this.bindQuoteAction(actions, el, messageContent);
        if (!final) {
            el.appendChild(actions);
            return;
        }

        if (timestamp) {
            const timeSpan = document.createElement("span");
            timeSpan.className = "agent-chat__msg-meta agent-chat__msg-time--ai";
            timeSpan.textContent = this.formatMessageTime(timestamp);
            actions.appendChild(timeSpan);
        }

        const copyBtn = document.createElement("span");
        copyBtn.className = "block__icon block__icon--show ariaLabel";
        copyBtn.setAttribute("data-position", "north");
        copyBtn.setAttribute("aria-label", L.copy);
        copyBtn.innerHTML = '<svg><use xlink:href="#iconCopy"></use></svg>';
        copyBtn.addEventListener("click", (e: Event) => {
            e.stopPropagation();
            const userEntryID = this.findUserEntryIDBeforeElement(el);
            const turnContent = userEntryID && getAgentTurnContent(buildAgentPresentationEntries(this.entries), userEntryID);
            void copyAgentText(turnContent || content);
        });
        actions.appendChild(copyBtn);

        const insert = this.editorInsertions?.get(this.sessionId);
        if (insert) {
            const apply = document.createElement("button");
            apply.type = "button";
            apply.className = "block__icon block__icon--show ariaLabel";
            apply.setAttribute("aria-label", L.aiInsertAtOriginal);
            apply.innerHTML = '<svg><use xlink:href="#iconAfter"></use></svg>';
            apply.addEventListener("click", () => {
                if (insert(messageContent)) {
                    this.host.onNavigate?.();
                } else {
                    showMessage(L.aiSourceChanged, 5000, "error");
                }
            });
            actions.appendChild(apply);
        }
        const regenBtn = document.createElement("span");
        regenBtn.className = "block__icon block__icon--show ariaLabel agent-chat__regenerate";
        regenBtn.setAttribute("data-position", "north");
        regenBtn.setAttribute("aria-label", L.agentRegenerate);
        regenBtn.innerHTML = '<svg><use xlink:href="#iconRefresh"></use></svg>';
        regenBtn.addEventListener("click", (e: Event) => {
            e.stopPropagation();
            this.regenerateResponse(this.findUserEntryIDBeforeElement(el));
        });
        actions.appendChild(regenBtn);
        regenBtn.classList.toggle("fn__none", this.isCurrentSessionRunning());

        el.appendChild(actions);
    }

    private updateRegenerateButtons() {
        const hidden = this.isCurrentSessionRunning();
        this.messagesContainer.querySelectorAll(".agent-chat__regenerate").forEach((element) => {
            element.classList.toggle("fn__none", hidden);
        });
        this.messagesContainer.querySelectorAll<HTMLButtonElement>(".agent-chat__recovery > button").forEach(button => {
            button.disabled = hidden;
        });
    }

    private findUserEntryIDBeforeElement(el: HTMLElement): string | undefined {
        let current: Element | null = el;
        while (current) {
            if (current.classList.contains("agent-chat__msg--user")) {
                return (current as HTMLElement).dataset.messageId;
            }
            current = current.previousElementSibling;
        }
        return undefined;
    }

    private async confirmHistoryTruncation(entryIndex: number): Promise<boolean> {
        if (!hasAgentExecutedToolsAfter(this.entries, entryIndex)) {
            return true;
        }
        return new Promise((resolve) => {
            confirmDialog({
                titleIcon: "iconTriangleAlert",
                title: window.siyuan.languages.confirm,
                text: window.siyuan.languages.agentEditHistoryWarning,
                confirm: () => resolve(true),
                cancel: () => resolve(false),
            });
        });
    }

    private async regenerateResponse(userEntryID?: string, editedData?: AgentComposerData) {
        if (this.isCurrentSessionRunning() || !this.selectedModel ||
            (isBuiltinAIModelID(this.selectedModel) && this.builtinSelectionSession !== getBuiltinAISelectionScope())) {
            return;
        }
        if (editedData !== undefined && userEntryID) {
            this.pendingEditDraft = {entryID: userEntryID, data: editedData};
        }
        if (!await this.prepareForNewTurn()) {
            this.restorePendingEditDraft();
            return;
        }
        const requestSessionID = this.sessionId;
        const requestRevision = SessionStore.getRevision(requestSessionID);
        let targetIndex = findAgentUserEntryIndex(this.entries, userEntryID);
        if (targetIndex < 0) {
            return;
        }
        if (!await this.confirmHistoryTruncation(targetIndex)) {
            this.restorePendingEditDraft();
            return;
        }
        if (!isAgentRegenerateStateCurrent(requestSessionID, this.sessionId, requestRevision,
            SessionStore.getRevision(requestSessionID), this.isStreaming, this.mirrorLocked)) {
            if (this.sessionId === requestSessionID) {
                this.restorePendingEditDraft();
            } else {
                this.pendingEditDraft = null;
            }
            return;
        }
        targetIndex = findAgentUserEntryIndex(this.entries, userEntryID);
        if (targetIndex < 0) {
            this.restorePendingEditDraft();
            return;
        }
        const targetEntry = this.entries[targetIndex];
        if (targetEntry.type !== "user") {
            return;
        }
        this.destroyEditingComposer();
        this.pendingEditDraft = editedData === undefined ? null : {
            entryID: targetEntry.id || "",
            data: editedData,
        };
        if (editedData !== undefined) {
            applyAgentUserEdit(targetEntry, editedData);
        }
        this.entries.splice(targetIndex + 1);

        const targetEl = this.messagesContainer.querySelector(
            '.agent-chat__msg--user[data-message-id="' + targetEntry.id + '"]') as HTMLElement | null;
        if (targetEl) {
            let sibling = targetEl.nextElementSibling;
            while (sibling) {
                const next = sibling.nextElementSibling;
                sibling.remove();
                sibling = next;
            }
            if (editedData !== undefined) {
                const replacement = this.createUserMessage(targetEntry.content, targetEntry.timestamp, targetEntry.id,
                    targetEntry.blockHTML, targetEntry.references);
                targetEl.replaceWith(replacement);
                this.renderUserMessage(replacement);
            }
        }
        this.currentAIElement = null;
        this.observeStickTarget(null);
        this.currentContent = "";
        this.fullContent = "";
        this.currentToolCalls = [];
        this.currentRoundID = "";
        this.lastStepToolCount = 0;
        this.currentToolLine = null;
        this.hasInterveningCard = false;
        this.currentThinkingSteps = [];
        this.currentThinkingText = "";
        this.currentThinkingReasoning = "";
        this.currentThinkingReasoningContent = "";
        this.rebuildNavMarkers();

        // Re-submit
        this.setStreaming(true);
        this.removeMirrorPlaceholder();
        this.requestStartTime = Date.now();
        this.currentThinkingDuration = 0;
        this.currentTurnID = "";
        this.currentRoundID = "";
        const lastUserEntry = targetEntry;
        const lastUserText = lastUserEntry.content;
        const editorContext = this.captureEditorContext();
        lastUserEntry.editorContext = editorContext;
        const frontendCapabilities = listCapabilityManifests();
        const run = this.runController.begin();
        try {
            await fetchAgentSSE(
                lastUserText,
                window.siyuan.config.appearance.lang,
                lastUserEntry.references || [],
                (event: ISSEResult) => this.runController.handleEvent(run, event),
                async (err: Error) => {
                    if (err instanceof BuiltinAISendCancelled || err instanceof BuiltinAIError) {
                        if (!run.detached && this.sessionId === run.sessionID) {
                            await this.reloadFromDisk(true);
                            this.restorePendingEditDraft();
                            if (err instanceof BuiltinAIError && err.reason === "INSUFFICIENT_FUNDS") {
                                void showBuiltinAIInsufficientFunds();
                            } else if (err instanceof BuiltinAIError && err.message) {
                                showMessage(err.message);
                            }
                        }
                        return;
                    }
                    await this.handleSessionRunError(run, err, undefined, true);
                },
                run.controller.signal,
                run.sessionID,
                this.getSelectedModel(),
                this.selectedReasoningEffort,
                true,
                editorContext,
                frontendCapabilities,
                lastUserEntry.id,
                SessionStore.getRevision(run.sessionID),
                editedData?.blockHTML,
                run,
            );
        } finally {
            await this.runController.finish(run);
        }
    }

    // 助手回复来自模型或外部材料，其中的 HTML 和内联事件属性都不可信，写入 DOM 前统一经 DOMPurify 消毒
    // https://github.com/siyuan-note/siyuan/security/advisories/GHSA-3rvg-qxwg-f3c6
    private renderAssistantBody(markdown: string) {
        const html = this.lute.ProtylePreviewStr("", markdown) || escapeHtml(markdown);
        return window.DOMPurify ? window.DOMPurify.sanitize(html, agentSanitizeOptions) : escapeHtml(markdown);
    }

    // 结束、停止和错误路径统一使用完整原文渲染，并只在收尾时执行高亮、公式和图表等增强。
    private finalizeStreamingBody(content: string, ts: number, showActions = true) {
        this.cancelTokenUpdate();
        if (!this.currentAIElement) {
            return;
        }
        const bodyEl = this.currentAIElement.querySelector(".agent-chat__body") as HTMLElement;
        if (!bodyEl) {
            return;
        }
        bodyEl.classList.remove("agent-chat__body--streaming", "agent-chat__body--streaming-markdown");
        if (content) {
            // 富渲染只在此处执行一次，避免流式期间每帧 O(n²) 重建带来的卡顿。
            bodyEl.innerHTML = this.renderAssistantBody(content);
            postRender(bodyEl, this.app, this.host.onNavigate);
            this.addAssistantActions(this.currentAIElement, content, ts, showActions);
            this.scrollToBottom();
        }
    }

    private async finishResponse(notify = true) {
        // 思考结束前先记录最后一张未完成的思考卡片，折叠后用于定位滚动锚点。
        const activeThinkCard = this.messagesContainer.querySelector(
            ".agent-chat__msg--thinking:not(.agent-chat__msg--thinking-done)"
        ) as HTMLElement | null;
        this.finishActiveThinking();
        const savedContent = this.currentContent;
        const savedFullContent = this.fullContent;
        const ts = Date.now();
        // 流式结束：从原始 Markdown 完整渲染，确保待处理预览或未闭合语法不影响最终结果。
        // 场景一：内容在流式期间落到了思考卡片里（currentAIElement 仍为空），需新建普通 AI 消息承载。
        if (!this.currentAIElement && savedContent) {
            const thinkBody = this.messagesContainer.querySelector(".agent-chat__msg--thinking:not(.agent-chat__msg--thinking-done) .agent-chat__thinking-body");
            if (thinkBody) {
                const streamingEl = thinkBody.querySelector(".agent-chat__thinking-chat--streaming") as HTMLElement;
                if (streamingEl) {
                    streamingEl.remove();
                }
            }
            this.currentAssistantEntryId = SessionStore.newSessionId();
            const el = document.createElement("div");
            el.className = "agent-chat__msg agent-chat__msg--ai";
            el.setAttribute("data-message-id", this.currentAssistantEntryId);
            el.innerHTML = '<div class="agent-chat__body b3-typography">' + this.renderAssistantBody(savedContent) + "</div>";
            this.messagesContainer.appendChild(el);
            postRender(el, this.app, this.host.onNavigate);
            this.currentAIElement = el;
            this.currentContent = savedContent;
            this.fullContent = savedFullContent;
            this.addAssistantActions(el, savedContent, ts);
            // 思考结束场景：定位到思考卡片下方（卡片贴顶、正文向下展开），而非直接滚到对话最底部。
            if (activeThinkCard?.isConnected) {
                this.scrollToThinkingCardBelow(activeThinkCard);
            } else {
                this.scrollToBottom();
            }
        } else if (this.currentAIElement) {
            // 场景二：普通流式元素，一次性完整渲染并补齐增强功能。
            this.finalizeStreamingBody(savedContent, ts);
        }
        this.flushThinkingStep();
        if (this.pendingConfirms.length > 0) {
            for (const c of this.pendingConfirms) {
                this.entries.push(c);
            }
            this.pendingConfirms = [];
        }
        if (this.currentContent) {
            this.entries.push({
                id: this.currentAssistantEntryId || undefined,
                type: "assistant",
                content: this.currentContent,
                roundID: this.currentRoundID || undefined,
                toolCalls: this.currentToolCalls.length > 0 ? this.slimToolCallsForPersistence(this.currentToolCalls) : undefined,
                timestamp: ts,
            });
        } else if (this.currentToolCalls.length > 0) {
            this.entries.push({
                id: SessionStore.newSessionId(),
                type: "assistant",
                roundID: this.currentToolCalls[0].roundID,
                toolCalls: this.slimToolCallsForPersistence(this.currentToolCalls)
            });
        }
        this.currentAIElement = null;
        this.observeStickTarget(null);
        this.currentAssistantEntryId = "";
        this.currentContent = "";
        this.fullContent = "";
        this.currentToolCalls = [];
        this.currentRoundID = "";
        this.lastStepToolCount = 0;
        this.currentToolLine = null;
        if (this.requestStartTime) {
            this.requestStartTime = 0;
        }
        this.updateTokenDisplay();
        const sessionID = this.sessionId;
        const run = this.sessionRuns.get(sessionID);
        const canonicalSession = run?.operationID ? await SessionStore.load(sessionID) : await this.saveSession(this.currentTurnID);
        if (run?.operationID && (!canonicalSession || canonicalSession.agentRunning)) {
            // 终止事件与读取结果之间也可能断网或开始下一轮。不能用旧版本继续发送排队消息。
            run.disconnected = true;
            return;
        }
        if (run?.operationID && this.sessionId === sessionID) {
            this.currentTurnID = "";
            this.pendingRecoverySessionIDs.delete(sessionID);
        }
        this.pendingEditDraft = null;
        if (this.sessionId === sessionID) {
            // 内核按检查点合并本轮结果。必须采用已提交的会话，避免下一轮保存覆盖工具结果。
            if (canonicalSession) {
                const atBottom = this.isScrolledToBottom();
                const savedScroll = this.messagesContainer.scrollTop;
                this.entries = this.buildEntriesFromSession(canonicalSession);
                this.updateMetaFromSession(canonicalSession);
                this.messagesContainer.innerHTML = "";
                this.renderLoadedSession(canonicalSession);
                if (atBottom) {
                    this.scrollToBottom(true);
                } else {
                    this.restoreScrollTop(savedScroll);
                }
            } else {
                await this.reloadFromDisk(true);
            }
        }
        this.setStreaming(false);
        if (this.pendingSessionTitle !== null && this.sessionId === sessionID) {
            await this.saveSession();
        }
        this.rebuildNavMarkers();
        if (notify && savedContent) {
            if (this.host.notify) {
                this.host.notify("done");
            } else if (!document.hasFocus() || document.hidden) {
                const L = window.siyuan.languages;
                sendNotification({title: L.agentNotifyDone, timeoutType: "default"});
            }
        }
    }

    private collectCurrentThinkingStep() {
        if (this.currentThinkingText) {
            const toolNames = this.currentToolCalls.slice(this.lastStepToolCount).map(function (t) {
                return t.name;
            });
            const toolCallIDs = this.currentToolCalls.slice(this.lastStepToolCount)
                .map(toolCall => toolCall.id || "").filter(Boolean);
            const step = {
                reasoning: this.currentThinkingReasoning,
                reasoningContent: this.currentThinkingReasoningContent,
                roundID: this.currentRoundID || undefined,
                toolNames: toolNames.length > 0 ? toolNames : undefined,
                toolCallIDs: toolCallIDs.length > 0 ? toolCallIDs : undefined,
            };
            if (hasAgentThinkingStepDetails(step)) {
                this.currentThinkingSteps.push(step);
            }
            this.lastStepToolCount = this.currentToolCalls.length;
            this.currentThinkingText = "";
        }
    }

    private flushThinkingStep() {
        this.collectCurrentThinkingStep();
        if (this.currentThinkingSteps.length > 0) {
            this.entries.push({
                id: this.currentThinkingEntryId || undefined,
                type: "thinking",
                steps: this.currentThinkingSteps.slice(),
                duration: this.currentThinkingDuration || undefined,
            });
        }
        this.currentThinkingSteps = [];
        this.currentThinkingEntryId = "";
        // 工具行属于当前思考卡片，后续步骤使用新的分组。
        this.currentToolLine = null;
    }

    private tryGenerateTitle(paid?: BuiltinAgentTitleScope) {
        if (this.hasTitled) {
            return;
        }
        if (paid ? paid.session !== getBuiltinAISession() : isBuiltinAIModelID(this.getSelectedModel())) {
            return;
        }
        this.hasTitled = true;
        const requestSessionID = this.sessionId;
        const userEntry = this.entries.find((e): e is UserEntry => e.type === "user");
        const userMsg = userEntry ? quotePreview(userEntry.content, userEntry.references).slice(0, 500) : "";
        const runTitle = async () => {
            if (paid) {
                if (paid.session !== getBuiltinAISession()) return;
                await trackBuiltinAIRequest(paid.builtinRequestKey);
                if (paid.session !== getBuiltinAISession()) return;
            }
            const response = await fetchWithAppId("/api/ai/agent/title", {
                method: "POST",
                headers: {"Content-Type": "application/json"},
                body: JSON.stringify({
                    message: paid?.message ?? userMsg,
                    model: paid?.model ?? this.getSelectedModel(),
                    language: window.siyuan.config.appearance.lang,
                    ...(paid ? {snapshotId: paid.snapshotId, builtinRequestKey: paid.builtinRequestKey} : {}),
                }),
            });
            return response.json();
        };
        void runTitle().then((data) => {
            if (!data || data.code !== 0 || !data.data || (paid && paid.session !== getBuiltinAISession())) {
                return;
            }
            const generatedTitle = data.data as string;
            this.pendingSessionTitles.set(requestSessionID, generatedTitle);
            void this.sessionPanel?.refresh();
            if (this.sessionId === requestSessionID) {
                this.sessionTitle = generatedTitle;
                this.pendingSessionTitle = generatedTitle;
                this.titleElement.textContent = generatedTitle;
                // 流式结束时的统一提交会包含最新标题；流式中单独保存会改变内容修订号，
                // 使尚未创建的 runtime turn 被误判为旧请求。
                if (!this.isCurrentSessionRunning() && !this.currentTurnID) {
                    void this.saveSession();
                }
            } else if (!this.sessionRuns.get(requestSessionID)) {
                this.persistPendingSessionTitle(requestSessionID);
            }
        }).catch((e) => {
            console.error("agent title request error:", e);
        }).finally(() => {
            if (paid && paid.session === getBuiltinAISession()) {
                void lookupBuiltinAIRequest(paid.builtinRequestKey).catch((): void => {});
            }
        });
    }

    private appendError(message: string, snapshotFailed?: boolean, canContinue = false) {
        if (this.streamingMarkdownEnabled && this.currentContent &&
            this.currentAIElement?.querySelector(".agent-chat__body--streaming")) {
            this.finalizeStreamingBody(this.currentContent, Date.now());
        }
        this.cancelTokenUpdate();
        const lastUser = [...this.entries].reverse().find(entry => entry.type === "user");
        const error = {message, userEntryID: lastUser?.id, snapshotFailed, canContinue: canContinue && !snapshotFailed};
        this.sessionErrors.set(this.sessionId, error);
        this.finishActiveThinking();
        this.clearThinking();
        if (this.currentAIElement && !this.currentContent) {
            this.currentAIElement.remove();
        }
        this.currentAIElement = null;
        this.renderError(error);
        this.scrollToBottom();
        this.flushThinkingStep();
    }

    private renderError(error: AgentSessionError) {
        this.messagesContainer.querySelectorAll(".agent-chat__msg--error").forEach(el => el.remove());
        const el = document.createElement("div");
        el.className = "agent-chat__msg agent-chat__msg--error";
        el.innerHTML = '<div class="agent-chat__body agent-chat__body--error"><svg class="agent-chat__error-icon"><use xlink:href="#iconTriangleAlert"></use></svg><span>' + escapeHtml(error.message) + "</span></div>";
        if ((error.snapshotFailed || error.canContinue) && error.userEntryID) {
            const L = window.siyuan.languages;
            const details = document.createElement("div");
            details.className = "agent-chat__recovery" + (error.snapshotFailed ? " agent-chat__snapshot-recovery" : "");
            if (error.snapshotFailed) {
                const notice = document.createElement("span");
                notice.textContent = L.agentSnapshotWriteBlocked;
                details.append(notice);
            }
            const button = document.createElement("button");
            button.type = "button";
            button.className = "b3-button b3-button--outline";
            button.textContent = error.snapshotFailed ? L.agentRestoreDraft : L.agentContinueTask;
            button.disabled = this.isCurrentSessionRunning();
            const sessionID = this.sessionId;
            button.addEventListener("click", () => {
                if (error.snapshotFailed) {
                    this.restoreFailedDraft(sessionID, error);
                } else if (this.sessionId === sessionID) {
                    void this.sendMessage(undefined, error);
                }
            });
            details.append(button);
            el.appendChild(details);
        }
        this.messagesContainer.appendChild(el);
    }

    private restoreFailedDraft(sessionID: string, error: AgentSessionError) {
        if (!this.composer || this.destroyed || this.sessionId !== sessionID || this.sessionViewChanging ||
            this.startingSessionID || this.isCurrentSessionRunning() || this.sessionErrors.get(sessionID) !== error) {
            return;
        }
        const entry = this.entries[findAgentUserEntryIndex(this.entries)];
        if (entry?.type !== "user" || entry.id !== error.userEntryID) {
            return;
        }
        const current = this.composer.getSendData();
        if (current.text || current.references.length || this.composer.isUploading()) {
            showMessage(window.siyuan.languages.agentRestoreDraftInUse);
            return;
        }
        this.composer.setData({text: entry.content, blockHTML: entry.blockHTML || "", references: entry.references || []});
        this.composer.focus(true);
    }

    private expirePendingConfirmations() {
        const start = findAgentUserEntryIndex(this.entries);
        const currentTurn = start < 0 ? this.pendingConfirms : this.entries.slice(start + 1).concat(this.pendingConfirms);
        for (const entry of currentTurn) {
            if (entry.type !== "confirm" || entry.status !== "pending") {
                continue;
            }
            entry.status = "expired";
            const card = entry.id ? this.messagesContainer.querySelector(`[data-message-id="${CSS.escape(entry.id)}"]`) : null;
            const actions = card?.querySelector(".agent-chat__confirm-actions");
            if (actions) {
                const label = document.createElement("span");
                label.className = "agent-chat__confirm-done";
                label.textContent = window.siyuan.languages.agentNotificationExpired;
                actions.replaceChildren(label);
            }
        }
    }

    private appendRetry(attempt: number, maxRetries: number) {
        const el = document.createElement("div");
        el.className = "agent-chat__msg agent-chat__msg--retry";
        el.innerHTML = renderRetryCardHTML(attempt, maxRetries);
        this.insertBeforeAI(el);
        this.scrollToBottom();
    }

    private appendSnapshotInfo(snapshotID: string, entryId?: string) {
        const L = window.siyuan.languages;
        const shortID = snapshotID.length > 7 ? snapshotID.substring(0, 7) : snapshotID;
        const el = document.createElement("div");
        el.className = "agent-chat__msg agent-chat__msg--snapshot";
        if (entryId) {
            el.setAttribute("data-message-id", entryId);
        }
        el.innerHTML = '<div class="agent-chat__snapshot-body">' +
            '<span class="agent-chat__snapshot-icon"><svg><use xlink:href="#iconHistory"></use></svg></span>' +
            '<span class="agent-chat__snapshot-text">' + escapeHtml((L.snapshotAutoCreated || "Auto snapshot created") + " " + shortID) + "</span>" +
            '<button class="b3-button b3-button--text agent-chat__snapshot-rollback ariaLabel" aria-label="' + (L.rollback || "Rollback") + '"><svg><use xlink:href="#iconUndo"></use></svg></button>' +
            "</div>";
        const rollbackBtn = el.querySelector(".agent-chat__snapshot-rollback") as HTMLButtonElement;
        rollbackBtn.addEventListener("click", () => {
            const confirmText = (L.rollbackConfirm || "Rollback cannot be undone").replace("${name}", L.dataSnapshot || "Snapshot").replace("${time}", shortID);
            confirmDialog({
                titleIcon: "iconTriangleAlert",
                title: (L.rollback || "Rollback"),
                text: confirmText,
                confirm: () => {
                    fetchPost("/api/repo/checkoutRepo", {id: snapshotID, sessionID: this.sessionId}, () => {
                        // 记录回滚操作，使重载会话后仍可见「已回滚」提示（激活 appendRollbackInfo 渲染分支）。
                        const rollbackEntryId = SessionStore.newSessionId();
                        this.entries.push({id: rollbackEntryId, type: "rollback", snapshotID: snapshotID});
                        this.appendRollbackInfo(snapshotID, rollbackEntryId);
                        void this.saveSession();
                    });
                },
            });
        });
        // 快照在工具执行前产生，应显示在触发写操作的思考和确认内容之后。
        this.insertBeforeAI(el);
        this.scrollToBottom();
        this.hasInterveningCard = true;
    }

    private appendRollbackInfo(snapshotID: string, entryId?: string) {
        const L = window.siyuan.languages;
        const shortID = snapshotID.length > 7 ? snapshotID.substring(0, 7) : snapshotID;
        const el = document.createElement("div");
        el.className = "agent-chat__msg agent-chat__msg--snapshot";
        if (entryId) {
            el.setAttribute("data-message-id", entryId);
        }
        el.innerHTML = '<div class="agent-chat__snapshot-body">' +
            '<span class="agent-chat__snapshot-icon"><svg><use xlink:href="#iconHistory"></use></svg></span>' +
            '<span class="agent-chat__snapshot-text">' + escapeHtml((L.rollbackCompleted || "Rollback completed") + " " + shortID) + "</span>" +
            "</div>";
        this.messagesContainer.appendChild(el);
        this.scrollToBottom(true);
    }

    private async stopGeneration() {
        const sessionID = this.sessionId;
        const sessionRun = this.sessionRuns.get(sessionID);
        if (sessionRun?.controller.signal.aborted || sessionRun?.stopping) return;
        this.queuedMessages.pause(sessionID);
        if (sessionRun?.operationID) {
            sessionRun.stopping = true;
            this.updateSendButtonState();
            try {
                const response = await fetchWithAppId("/api/ai/agent/stopRun", {
                    method: "POST",
                    headers: {"Content-Type": "application/json"},
                    body: JSON.stringify({sessionID, operationID: sessionRun.operationID}),
                    signal: AbortSignal.timeout(10000),
                });
                if (!response.ok || (await response.json()).code !== 0) {
                    throw new Error("stop agent operation failed");
                }
            } catch (error) {
                console.error("stop agent run failed:", error);
                if (this.sessionRuns.get(sessionID) === sessionRun) {
                    sessionRun.stopping = false;
                    this.updateSendButtonState();
                    showMessage(window.siyuan.languages.agentStopFailed);
                }
            }
            return;
        }
        this.pendingRecoverySessionIDs.add(sessionID);
        if (sessionRun?.detached) {
            this.sessionRuns.abort(sessionID, new DOMException(AGENT_USER_STOP, "AbortError"));
            if (this.abortController === sessionRun.controller) {
                this.abortController = null;
            }
            this.currentTurnID = sessionRun.turnID;
            this.pendingRecoverySessionIDs.add(sessionID);
            this.setStreaming(false);
            this.removeMirrorPlaceholder();
            if (this.sessionId === sessionID) {
                void this.recoverInterruptedTurn(sessionID, sessionRun.turnID);
            }
            return;
        }
        if (this.abortController) {
            this.abortController.abort(new DOMException(AGENT_USER_STOP, "AbortError"));
            this.abortController = null;
        }
        this.flushTokenUpdate();
        this.finishActiveThinking();
        const savedContent = this.currentContent;
        const savedFullContent = this.fullContent;
        const ts = Date.now();
        if (!this.currentAIElement && savedContent) {
            const thinkBody = this.messagesContainer.querySelector(".agent-chat__msg--thinking:not(.agent-chat__msg--thinking-done) .agent-chat__thinking-body");
            if (thinkBody) {
                const streamingEl = thinkBody.querySelector(".agent-chat__thinking-chat--streaming") as HTMLElement;
                if (streamingEl) {
                    streamingEl.remove();
                }
            }
            this.currentAssistantEntryId = SessionStore.newSessionId();
            const el = document.createElement("div");
            el.className = "agent-chat__msg agent-chat__msg--ai";
            el.setAttribute("data-message-id", this.currentAssistantEntryId);
            el.innerHTML = '<div class="agent-chat__body b3-typography">' + this.renderAssistantBody(savedContent) + "</div>";
            this.messagesContainer.appendChild(el);
            postRender(el, this.app, this.host.onNavigate);
            this.currentAIElement = el;
            this.currentContent = savedContent;
            this.fullContent = savedFullContent;
            this.addAssistantActions(el, savedContent, ts);
            this.scrollToBottom(true);
        } else if (this.currentAIElement && this.streamingMarkdownEnabled) {
            this.finalizeStreamingBody(savedContent, ts);
        }
        this.flushThinkingStep();
        if (this.currentContent) {
            this.entries.push({
                id: this.currentAssistantEntryId || undefined,
                type: "assistant",
                content: this.currentContent,
                roundID: this.currentRoundID || undefined,
                toolCalls: this.currentToolCalls.length > 0 ? this.slimToolCallsForPersistence(this.currentToolCalls) : undefined,
                timestamp: ts,
            });
        }
        this.currentAIElement = null;
        this.observeStickTarget(null);
        this.currentAssistantEntryId = "";
        this.currentContent = "";
        this.fullContent = "";
        this.currentToolCalls = [];
        this.currentRoundID = "";
        this.lastStepToolCount = 0;
        this.currentToolLine = null;
        if (this.requestStartTime) {
            this.requestStartTime = 0;
        }
        this.updateTokenDisplay();
        this.setStreaming(false);
        const turnID = this.currentTurnID;
        // abort 只中断前端连接；外部工具可能仍在返回途中。不能在这里直接保存并清除 runtime，
        // 等后端写完 interrupted 检查点后再恢复并提交。turn 事件可能尚未到达，因此空 ID 也要轮询。
        if (this.sessionId === sessionID) {
            void this.recoverInterruptedTurn(sessionID, turnID);
        }
        this.rebuildNavMarkers();
    }

    private insertBeforeAI(el: HTMLElement) {
        if (this.currentAIElement) {
            this.messagesContainer.insertBefore(el, this.currentAIElement);
        } else {
            this.messagesContainer.appendChild(el);
        }
    }

    private renderConfirmEffects(effects?: IToolEffects) {
        if (!effects) {
            return "";
        }
        const L = window.siyuan.languages;
        const items: string[] = [];
        if (effects.localRead) {
            items.push(L.agentEffectLocalRead);
        }
        if (effects.dataEgress) {
            items.push(L.agentEffectDataEgress);
        }
        if (effects.externalCost) {
            items.push(L.agentEffectExternalCost);
        }
        if (effects.localWrite) {
            items.push(L.agentEffectLocalWrite);
        }
        if (items.length === 0) {
            return "";
        }
        return '<ul class="agent-chat__confirm-effects">' + items.map((item) => `<li>${escapeHtml(item)}</li>`).join("") + "</ul>";
    }

    private async appendConfirm(name: string, args: Record<string, unknown>, confirmID: string, effects?: IToolEffects,
                                forced = false, notify = true) {
        this.finishActiveThinking();
        this.flushThinkingStep();
        const L = window.siyuan.languages;
        const el = document.createElement("div");
        el.className = "agent-chat__msg agent-chat__msg--confirm";
        el.dataset.agentInteractionId = confirmID;
        el.dataset.agentInteractionType = "confirm";
        const details = renderAgentConfirmDetails(name, this.toolCategory(name), args, L);
        el.innerHTML = '<div class="agent-chat__confirm-card">' +
            '<div class="agent-chat__confirm-header"><svg class="agent-chat__confirm-icon"><use xlink:href="#iconInfo"></use></svg> ' + details.header + "</div>" +
            this.renderConfirmEffects(effects) +
            details.parameters +
            '<div class="agent-chat__confirm-actions">' +
            genAgentConfirmActionButtons(forced, {
                reject: L.agentConfirmReject || "Reject",
                approve: L.agentConfirmApprove || "Approve",
                allowSession: L.agentConfirmAlways || "Session Allow",
                allowSessionDescription: L.agentConfirmAlwaysDesc || "Session Allow",
            }) +
            "</div>" +
            "</div>";
        bindAgentMessageEvents(el, this.app, this.host.onNavigate);
        const sessionID = this.sessionId;
        const confirmEntryId = SessionStore.newSessionId();
        el.querySelectorAll<HTMLElement>("[data-agent-block-target]").forEach(target => {
            const id = target.dataset.agentBlockTarget;
            void fetchPost("/api/block/getRefText", {id}, ({data}) => {
                if (target.isConnected && data && data !== id) {
                    target.prepend(document.createTextNode((data.length > 100 ? data.slice(0, 100) + "..." : data) + " "));
                }
            }, undefined, () => {});
        });
        const confirmEntry: SessionEntry = {
            id: confirmEntryId,
            type: "confirm",
            name,
            args,
            confirmID,
            effects,
            status: "pending",
        };
        el.setAttribute("data-message-id", confirmEntryId);
        this.pendingConfirms.push(confirmEntry);
        const submitConfirm = async (approved: boolean, always: boolean, doneText: string) => {
            if (confirmEntry.status !== "pending") {
                return;
            }
            const buttons = Array.from(el.querySelectorAll("button")) as HTMLButtonElement[];
            buttons.forEach((button) => button.disabled = true);
            const accepted = await this.postConfirm(confirmID, approved, always, sessionID, confirmEntryId);
            if (!accepted) {
                if (confirmEntry.status === "pending") {
                    buttons.forEach((button) => button.disabled = false);
                    showMessage(window.siyuan.languages._kernel[28], 3000);
                }
                return;
            }
            el.classList.add("agent-chat__msg--confirmed");
            const actions = el.querySelector(".agent-chat__confirm-actions") as HTMLElement;
            if (actions) {
                actions.innerHTML = '<span class="agent-chat__confirm-done">' + doneText + "</span>";
            }
        };
        const approveBtn = el.querySelector(".agent-chat__confirm-approve");
        if (approveBtn) {
            approveBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                void submitConfirm(true, false, L.agentConfirmApprove || "Approved");
            });
        }
        const rejectBtn = el.querySelector(".agent-chat__confirm-reject");
        if (rejectBtn) {
            rejectBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                void submitConfirm(false, false, L.agentConfirmReject || "Rejected");
            });
        }
        const alwaysBtn = el.querySelector(".agent-chat__confirm-always");
        if (alwaysBtn) {
            alwaysBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                void submitConfirm(true, true, L.agentConfirmAlways || "Session Allow");
            });
        }
        this.insertBeforeAI(el);
        this.scrollToBottom();
        this.hasInterveningCard = true;
        if (notify) {
            this.notifyRunInteraction({type: "confirm", name, arguments: args, confirmID, effects, forced}, sessionID);
        }
    }

    private closeRunInteraction(id: string, status: string) {
        const card = Array.from(this.messagesContainer.querySelectorAll<HTMLElement>("[data-agent-interaction-id]"))
            .find(element => element.dataset.agentInteractionId === id);
        if (!card) {
            return;
        }
        const kind = card.dataset.agentInteractionType === "question" ? "question" : "confirm";
        const entry = this.entries.find(item => item.id === card.dataset.messageId) ||
            this.pendingConfirms.find(item => item.id === card.dataset.messageId);
        if (entry?.type === "confirm" || entry?.type === "question") {
            entry.status = status;
        }
        clearAgentInteractionNotifications(this.sessionId, {sessionID: this.sessionId, kind, interactionID: id});
        const labels = window.siyuan.languages;
        const actions = card.querySelector(".agent-chat__confirm-actions, .agent-chat__question-submit");
        if (actions) {
            const label = document.createElement("span");
            label.className = "agent-chat__confirm-done";
            label.textContent = status === "submitted" ? labels.agentQuestionSubmitted :
                status === "approved" ? labels.agentConfirmApprove : status === "always" ? labels.agentConfirmAlways :
                    status === "rejected" ? labels.agentConfirmReject : labels.agentNotificationExpired;
            actions.replaceChildren(label);
        }
        card.classList.add("agent-chat__msg--confirmed");
        card.querySelectorAll<HTMLInputElement>("input, textarea, button").forEach(input => input.disabled = true);
    }

    private async postConfirm(confirmID: string, approved: boolean, always: boolean,
                              sessionID: string, confirmEntryID: string): Promise<boolean> {
        const hosted = this.sessionRuns.get(sessionID)?.operationID;
        const body: Record<string, unknown> = {confirmID: confirmID, approved: approved};
        if (always) {
            body.always = true;
        }
        try {
            const resp = await fetchWithAppId("/api/ai/agent/confirm", {
                method: "POST",
                headers: {"Content-Type": "application/json"},
                body: JSON.stringify(body),
            });
            const result = await resp.json() as {code?: number};
            if (!resp.ok || result?.code !== 0) {
                console.error("agent confirm request failed:", resp.status);
                return false;
            }
        } catch (e) {
            console.error("agent confirm request error:", e);
            return false;
        }
        this.runController.removeInteraction(sessionID, "confirm", confirmID);
        clearAgentInteractionNotifications(sessionID, {sessionID, kind: "confirm", interactionID: confirmID});
        if (this.sessionId !== sessionID) {
            return true;
        }
        const entry = (this.entries.find(e => e.id === confirmEntryID) ||
            this.pendingConfirms.find(e => e.id === confirmEntryID)) as {status?: string} | undefined;
        if (entry) {
            entry.status = always ? "always" : (approved ? "approved" : "rejected");
        }
        if (always) {
            this.applyPermissionMode("allowSession");
        }
        try {
            if (!hosted) {
                await this.saveSession();
            }
        } catch (e) {
            console.error("save agent confirmation state failed:", e);
        }
        const run = this.sessionRuns.get(sessionID);
        if (run?.detached && this.sessionId === sessionID) {
            this.showMirrorPlaceholder(true);
        }
        return true;
    }

    private async handleBrowserCapabilityCall(callID: string, capabilityID: string, generation: number,
                                              args: Record<string, unknown>) {
        const capability = lookupCapability(capabilityID, generation);
        if (!capability || !isCapabilityEnabled(capabilityID)) {
            await this.postBrowserCapabilityResult(
                callID, `Browser capability is unavailable: ${capabilityID}`, undefined, false, true,
            );
            return;
        }
        try {
            const outcome = await capability.handler(args, this.app);
            const result = outcome.result || "";
            const error = outcome.error || "";
            await this.postBrowserCapabilityResult(
                callID,
                error ? error : result,
                outcome.structuredContent,
                Object.prototype.hasOwnProperty.call(outcome, "structuredContent"),
                !!error,
            );
        } catch (e) {
            await this.postBrowserCapabilityResult(callID, `Browser capability threw: ${(e as Error).message}`, undefined, false, true);
        }
    }

    private async postBrowserCapabilityResult(callID: string, result: string, structuredContent: unknown,
                                              structuredContentSet: boolean, isError: boolean) {
        for (let attempt = 0; attempt < 3; attempt++) {
            try {
                const resp = await fetchWithAppId("/api/ai/agent/browserCapabilityResult", {
                    method: "POST",
                    headers: {"Content-Type": "application/json"},
                    body: JSON.stringify({callID, result, structuredContent, structuredContentSet, isError}),
                });
                const response = await resp.json() as {code?: number};
                if (resp.ok && response?.code === 0) {
                    return;
                }
                if (resp.status === 409) {
                    console.error("agent browser capability result expired:", callID);
                    return;
                }
            } catch (e) {
                if (attempt === 2) {
                    console.error("agent browser capability result request error:", e);
                }
            }
            await new Promise((resolve) => window.setTimeout(resolve, 200 * (attempt + 1)));
        }
    }

    private appendQuestion(questionID: string, args: Record<string, unknown>, roundID?: string) {
        this.flushTokenUpdate();
        const content = this.currentContent;
        this.finishActiveThinking();
        this.flushThinkingStep();
        const timestamp = Date.now();
        const assistantEntryID = this.currentAssistantEntryId || SessionStore.newSessionId();
        if (this.currentAIElement) {
            if (content.trim()) {
                this.finalizeStreamingBody(content, timestamp, false);
            } else {
                this.currentAIElement.remove();
            }
            this.currentAIElement = null;
            this.observeStickTarget(null);
        } else if (content.trim()) {
            this.appendPersistedAssistant(
                content,
                timestamp,
                assistantEntryID,
                false,
            );
        }
        if (content.trim()) {
            this.entries.push({
                id: assistantEntryID,
                type: "assistant",
                content,
                roundID: roundID || this.currentRoundID || undefined,
                timestamp,
            });
        }
        this.currentAssistantEntryId = "";
        this.currentContent = "";
        const L = window.siyuan.languages;
        const rawQuestions = args.questions as Array<Record<string, unknown>>;
        if (!rawQuestions || rawQuestions.length === 0) {
            return;
        }

        const el = document.createElement("div");
        el.className = "agent-chat__msg agent-chat__msg--question";
        el.setAttribute("data-question-id", questionID);
        el.dataset.agentInteractionId = questionID;
        el.dataset.agentInteractionType = "question";

        el.innerHTML = renderQuestionCardHTML(rawQuestions, questionID);
        const sessionID = this.sessionId;
        const questionEntryId = SessionStore.newSessionId();
        el.setAttribute("data-message-id", questionEntryId);
        this.entries.push({
            id: questionEntryId,
            type: "question",
            questionID: questionID,
            questions: rawQuestions,
            roundID: roundID || this.currentRoundID || undefined,
            status: "pending",
        });

        el.querySelectorAll(".agent-chat__question-option").forEach((option) => {
            const input = option.querySelector("input") as HTMLInputElement;
            if (!input) return;
            let wasChecked = false;
            option.addEventListener("pointerdown", () => {
                wasChecked = input.checked;
            });
            input.addEventListener("keydown", (e) => {
                if (e.key === " " && !e.repeat) {
                    wasChecked = input.checked;
                }
            });
            option.addEventListener("click", (e) => {
                if (input.disabled || el.classList.contains("agent-chat__msg--confirmed")) {
                    return;
                }
                if (input.type === "radio" && wasChecked) {
                    // 标签点击需阻止转发，直接点击单选框时保留默认行为，避免浏览器恢复选中状态。
                    if (e.target !== input) {
                        e.preventDefault();
                    }
                    input.checked = false;
                }
                wasChecked = false;
            });
        });

        const submitBtn = el.querySelector(".agent-chat__question-submit-btn");
        if (submitBtn) {
            submitBtn.addEventListener("click", async () => {
                const answers: string[] = [];
                for (let qi = 0; qi < rawQuestions.length; qi++) {
                    const optEl = el.querySelector('.agent-chat__question-options[data-qi="' + qi + '"]');
                    if (optEl) {
                        const selected = optEl.querySelectorAll("input:checked") as NodeListOf<HTMLInputElement>;
                        for (let si = 0; si < selected.length; si++) {
                            answers.push(selected[si].value);
                        }
                    }
                    const customInput = el.querySelector('.agent-chat__question-custom[data-qi="' + qi + '"]') as HTMLInputElement;
                    if (customInput && customInput.value.trim()) {
                        answers.push(customInput.value.trim());
                    }
                }
                const inputs = Array.from(el.querySelectorAll("input")) as HTMLInputElement[];
                (submitBtn as HTMLButtonElement).disabled = true;
                inputs.forEach((input) => input.disabled = true);
                const accepted = await this.postQuestionAnswer(questionID, answers, sessionID, questionEntryId);
                if (!accepted) {
                    if (el.classList.contains("agent-chat__msg--confirmed")) {
                        return;
                    }
                    (submitBtn as HTMLButtonElement).disabled = false;
                    inputs.forEach((input) => input.disabled = false);
                    showMessage(window.siyuan.languages._kernel[28], 3000);
                    return;
                }
                el.classList.add("agent-chat__msg--confirmed");
                const actions = el.querySelector(".agent-chat__question-submit");
                if (actions) {
                    (actions as HTMLElement).innerHTML = '<span class="agent-chat__confirm-done">' + (L.agentQuestionSubmitted || "Submitted") + "</span>";
                }
            });
        }

        this.insertBeforeAI(el);
        this.scrollToBottom();
        this.hasInterveningCard = true;
    }

    private async postQuestionAnswer(questionID: string, answers: string[],
                                     sessionID: string, questionEntryID: string): Promise<boolean> {
        const hosted = this.sessionRuns.get(sessionID)?.operationID;
        try {
            const resp = await fetchWithAppId("/api/ai/agent/question", {
                method: "POST",
                headers: {"Content-Type": "application/json"},
                body: JSON.stringify({questionID: questionID, answers: answers}),
            });
            const result = await resp.json() as {code?: number};
            if (!resp.ok || result?.code !== 0) {
                console.error("agent question request failed:", resp.status);
                return false;
            }
        } catch (e) {
            console.error("agent question request error:", e);
            return false;
        }
        this.runController.removeInteraction(sessionID, "question", questionID);
        clearAgentInteractionNotifications(sessionID, {sessionID, kind: "question", interactionID: questionID});
        if (this.sessionId !== sessionID) {
            return true;
        }
        const entry = this.entries.find(e => e.id === questionEntryID) as {
            status?: string; answers?: string[]
        } | undefined;
        if (entry) {
            entry.status = "submitted";
            entry.answers = answers;
        }
        try {
            if (!hosted) {
                await this.saveSession();
            }
        } catch (e) {
            console.error("save agent question state failed:", e);
        }
        const run = this.sessionRuns.get(sessionID);
        if (run?.detached && this.sessionId === sessionID) {
            this.showMirrorPlaceholder(true);
        }
        return true;
    }

    private renderMergedThinkingCard(steps: Array<{
        reasoning: string;
        reasoningContent: string;
        toolNames?: string[];
        content?: string
    }>, entryId?: string, duration?: number) {
        const visibleSteps = steps?.filter(hasAgentThinkingStepDetails) || [];
        if (visibleSteps.length === 0) {
            return;
        }
        let detail = "";
        const toolGroups = getAgentThinkingToolGroups(visibleSteps);
        for (let i = 0; i < visibleSteps.length; i++) {
            const step = visibleSteps[i];
            if (step.content) {
                detail += '<div class="agent-chat__thinking-chat b3-typography">' + this.renderAssistantBody(step.content) + "</div>";
            }
            if (step.reasoningContent) {
                detail += '<div class="agent-chat__thinking-reasoning-text">' + escapeHtml(step.reasoningContent) + "</div>";
            }
            // 每步的工具行紧随该步 reasoning，与实时调用到达时的分组和顺序一致。
            const names = toolGroups[i];
            if (names.length > 0) {
                detail += renderToolsLineHTML(names.map(name => ({name})));
            }
        }

        // 重载后按该卡片已落盘的工具名数量恢复调用次数。
        const toolCount = toolGroups.reduce((total, names) => total + names.length, 0);
        const headerText = this.formatThinkingHeader(duration, toolCount);

        const el = document.createElement("div");
        el.className = "agent-chat__msg agent-chat__msg--thinking agent-chat__msg--thinking-done";
        if (entryId) {
            el.setAttribute("data-message-id", entryId);
        }
        el.innerHTML = '<div class="agent-chat__thinking-card">' +
            '<div class="agent-chat__thinking-header">' +
            '<span class="agent-chat__thinking-arrow">' +
            '<svg class="agent-chat__thinking-arrow--expand"><use xlink:href="#iconExpand"></use></svg>' +
            '<svg class="agent-chat__thinking-arrow--contract fn__none"><use xlink:href="#iconContract"></use></svg>' +
            "</span>" +
            '<span class="agent-chat__thinking-text">' + escapeHtml(headerText) + "</span>" +
            "</div>" +
            '<div class="agent-chat__thinking-body">' +
            detail +
            "</div>" +
            "</div>";

        bindThinkingCardToggle(el, () => this.anchorThinkingCard(el));
        this.messagesContainer.appendChild(el);
        postRender(el, this.app, this.host.onNavigate);
    }

    // 由 duration 与工具调用次数经 i18n 生成"已思考 Xs，调用 n 次工具"标题文本；无 duration 时回退到"思考中"。
    private formatThinkingHeader(duration?: number, toolCount = 0): string {
        return formatAgentThinkingStats(getAgentThinkingDisplaySeconds(duration), toolCount, window.siyuan.languages);
    }

    // 刷新底部 token 圆环显示。contextTokens 为 0 时隐藏（含切换到无统计的旧会话场景）。
    private updateTokenDisplay() {
        if (!this.tokenDisplayEl) {
            return;
        }
        if (this.contextTokens === 0) {
            this.tokenDisplayEl.classList.add("fn__none");
            return;
        }
        this.tokenDisplayEl.classList.remove("fn__none");
        const arc = this.tokenDisplayEl.querySelector(".agent-chat__tokens-arc") as SVGCircleElement | null;
        if (!arc) {
            return;
        }
        const circumference = 2 * Math.PI * 9; // r=9 → ≈56.55
        const tokens = this.contextTokens;
        const limit = this.contextLimit;
        // 弧长：已知上限按真实占用率；未知上限（limit=0）不画弧（只留灰色轨道圈）。
        // 颜色统一主色，不再按占用率分档。
        const ratio = limit > 0 ? Math.min(tokens / limit, 1) : 0;
        const filled = circumference * ratio;
        arc.setAttribute("stroke-dasharray", filled.toFixed(2) + " " + circumference.toFixed(2));
    }

    // 记录最近一轮的 prompt tokens（= 当前上下文已用）+ 分类明细 + 缓存命中 + 模型上限，覆盖式更新而非累加。
    private appendUsage(lastPromptTokens: number, tokenBreakdown: Record<string, number>, cachedTokens: number, contextLimit: number, compactionThreshold = 0) {
        this.contextTokens = lastPromptTokens;
        this.contextTokenBreakdown = tokenBreakdown;
        this.contextCachedTokens = cachedTokens;
        this.contextLimit = contextLimit;
        this.compactionThreshold = compactionThreshold;
        this.updateTokenDisplay();
    }

    // 弹出 token 分类明细面板。breakdown 全 0 时不弹（无内容可显示）。
    private showTokenBreakdownPopup() {
        if (!this.formatTokenBreakdown().length && this.contextCachedTokens === 0 && !this.compactionThreshold) {
            return;
        }
        this.closeTokenBreakdownPopup();
        const L = window.siyuan.languages;
        const popup = document.createElement("div");
        popup.className = "agent-token-popup b3-menu";
        let html = '<div class="b3-menu__items">';
        // 第一行：已用 / 上限 · 占用百分比；未知上限时仅显示已用。
        const limitLine = this.contextLimit > 0
            ? this.formatTokenCount(this.contextTokens) + " / " + this.formatTokenCount(this.contextLimit) + " · " + Math.round(this.contextTokens / this.contextLimit * 100) + "%"
            : this.formatTokenCount(this.contextTokens);
        html += '<div class="agent-token-popup__total">' +
            '<span class="agent-token-popup__label">' + (L.tokenUsage || "Context Usage") + "</span>" +
            '<span class="agent-token-popup__value">' + limitLine + "</span>" +
            "</div>";
        // 第一行下方的占用横条：总长=上限，填充=已用占比，颜色统一主色。
        // 未知上限（contextLimit=0）时不画横条（无总长基线）。
        if (this.contextLimit > 0) {
            const ratio = Math.min(this.contextTokens / this.contextLimit, 1);
            html += '<div class="agent-token-popup__bar">' +
                '<span style="width:' + (ratio * 100).toFixed(1) + '%"></span>' +
                "</div>";
        } else {
            html += '<div class="agent-token-popup__divider"></div>';
        }
        if (this.compactionThreshold > 0) {
            html += '<div class="agent-token-popup__row">' +
                "<span>" + escapeHtml(L.compactionThreshold) + "</span>" +
                '<span class="agent-token-popup__value">' + this.compactionThreshold.toLocaleString() + "</span></div>";
        }
        // 各分类（0 值跳过），百分比格式。
        for (const row of this.formatTokenBreakdown()) {
            html += '<div class="agent-token-popup__row">' +
                '<span class="agent-token-popup__label">' + escapeHtml(row.label) + "</span>" +
                '<span class="agent-token-popup__value">' + row.percent + "</span>" +
                "</div>";
        }
        // 缓存命中（独立维度，分隔线隔开，为 0 不显示——不返回缓存字段的模型整行不出现）。
        if (this.contextCachedTokens > 0 && this.contextTokens > 0) {
            html += '<div class="agent-token-popup__divider"></div>';
            const cachedPercent = Math.round(this.contextCachedTokens / this.contextTokens * 1000) / 10;
            html += '<div class="agent-token-popup__row">' +
                '<span class="agent-token-popup__label">' + (L.tokenCatCached || "Cache Hits") + "</span>" +
                '<span class="agent-token-popup__value">' + cachedPercent + "%</span>" +
                "</div>";
        }
        html += "</div>";
        popup.innerHTML = html;
        document.body.appendChild(popup);
        popup.style.zIndex = (++window.siyuan.zIndex).toString();
        // 定位：与模型选择弹出一致——右对齐 trigger 右边缘（width 280px 固定），垂直在 trigger 下方。
        const rect = this.tokenDisplayEl.getBoundingClientRect();
        setPosition(popup, rect.right - 280, rect.bottom, rect.height, rect.width);
        // popup 自身 hover 保持显示（鼠标移入时取消关闭计时，移出时关闭）。
        popup.addEventListener("mouseenter", () => {
            window.clearTimeout(this.tokenPopupHideTimer);
        });
        popup.addEventListener("mouseleave", () => {
            this.tokenPopupHideTimer = window.setTimeout(() => {
                this.closeTokenBreakdownPopup();
            }, 300);
        });
        // 点击外部/resize/ESC 关闭。
        popup.addEventListener("click", (e: MouseEvent) => {
            e.stopPropagation();
        });
        // 点击外部/resize 关闭。监听器存为字段，closeTokenBreakdownPopup 统一清理，避免泄漏。
        this.tokenPopupOutsideClickHandler = () => {
            this.closeTokenBreakdownPopup();
        };
        this.tokenPopupResizeHandler = () => {
            this.closeTokenBreakdownPopup();
        };
        setTimeout(() => {
            if (this.tokenPopupOutsideClickHandler) {
                document.addEventListener("click", this.tokenPopupOutsideClickHandler);
            }
        }, 10);
        window.addEventListener("resize", this.tokenPopupResizeHandler);
        this.tokenPopup = popup;
    }

    private closeTokenBreakdownPopup() {
        // 统一清理外部监听器，避免多次开合 popup 累积监听器导致内存泄漏。
        if (this.tokenPopupOutsideClickHandler) {
            document.removeEventListener("click", this.tokenPopupOutsideClickHandler);
            this.tokenPopupOutsideClickHandler = null;
        }
        if (this.tokenPopupResizeHandler) {
            window.removeEventListener("resize", this.tokenPopupResizeHandler);
            this.tokenPopupResizeHandler = null;
        }
        if (this.tokenPopup) {
            this.tokenPopup.remove();
            this.tokenPopup = null;
        }
    }

    // 把 contextTokenBreakdown（后端估算的 9 类 + other）格式化为 [{label, percent}]，跳过 0 值。
    // percent = 各类 token / contextTokens * 100（contextTokens 为 0 时显示 "-")。
    private formatTokenBreakdown(): Array<{ label: string; percent: string }> {
        const L = window.siyuan.languages;
        // 固定顺序展示（与后端 key 对应）。
        const order: Array<{ key: string; labelKey: string }> = [
            {key: "system", labelKey: "tokenCatSystem"},
            {key: "skills", labelKey: "tokenCatSkills"},
            {key: "messages", labelKey: "tokenCatMessages"},
            {key: "nativeToolsDef", labelKey: "tokenCatNativeToolsDef"},
            {key: "pluginToolsDef", labelKey: "tokenCatPluginToolsDef"},
            {key: "mcpToolsDef", labelKey: "tokenCatMcpToolsDef"},
            {key: "nativeTool", labelKey: "tokenCatNativeTool"},
            {key: "pluginTool", labelKey: "tokenCatPluginTool"},
            {key: "mcpTool", labelKey: "tokenCatMcpTool"},
            {key: "other", labelKey: "tokenCatOther"},
        ];
        const result: Array<{ label: string; percent: string }> = [];
        for (const item of order) {
            const tokens = this.contextTokenBreakdown[item.key] || 0;
            if (tokens <= 0) {
                continue;
            }
            // 占比保留 1 位小数；四舍五入为 0 的类（占比极小）跳过不显示，避免无意义的 0%。
            const rounded = this.contextTokens > 0
                ? Math.round(tokens / this.contextTokens * 1000) / 10
                : 0;
            if (rounded <= 0) {
                continue;
            }
            const label = (L as Record<string, string>)[item.labelKey] || item.key;
            result.push({label, percent: rounded + "%"});
        }
        return result;
    }

    // token 数格式化：1024 进制值（2^N，如 131072=128×1024）转成业界惯称（128k、1M），
    // 仅当「能整除 1024 且商在白名单」时才用 1024 进制，避免 256000 这种 1000 进制值被误判为 250k。
    // 其余按 1000 进制（200000→200k、1048576→1.0M）。
    private formatTokenCount(n: number): string {
        if (n <= 0) {
            return String(n);
        }
        // 白名单：业界常见的 2^N 商（8k/16k/32k/64k/128k/256k/512k/1M）+ 200（200k=204800 少见但存在）。
        const niceMultiples = new Set([8, 16, 32, 64, 128, 200, 256, 512, 1024]);
        if (n >= 1024 && n % 1024 === 0 && niceMultiples.has(n / 1024)) {
            const quotient = n / 1024;
            if (quotient >= 1024) {
                return (quotient / 1024) + "M";
            }
            return quotient + "k";
        }
        // 1000 进制或其他：除以 1000 / 1000000，整除时省略小数（200000→200k，3500→3.5k）。
        if (n >= 1000000) {
            return (n / 1000000).toFixed(n % 1000000 === 0 ? 0 : 1) + "M";
        }
        if (n >= 1000) {
            return (n / 1000).toFixed(n % 1000 === 0 ? 0 : 1) + "k";
        }
        return String(n);
    }

    private clearThinking() {
        const items = this.messagesContainer.querySelectorAll(
            ".agent-chat__msg--thinking:not(.agent-chat__msg--thinking-done)"
        );
        for (let i = 0; i < items.length; i++) {
            items[i].remove();
        }
        if (items.length > 0) {
            this.syncScrollState("reconcile");
        }
    }

    // 启动思考计时器，每秒刷新当前未完成思考卡片的标题文本。
    private startThinkingTimer() {
        this.stopThinkingTimer();
        if (!this.requestStartTime) {
            return;
        }
        const tick = () => this.refreshThinkingHeaderText();
        tick();
        this.thinkingTimerId = window.setInterval(tick, 1000);
    }

    // 按当前耗时与工具调用次数刷新未完成思考卡的标题，工具调用到达时也立即刷新而不等待下一次计时。
    private refreshThinkingHeaderText() {
        const cards = this.messagesContainer.querySelectorAll<HTMLElement>(
            ".agent-chat__msg--thinking:not(.agent-chat__msg--thinking-done) .agent-chat__thinking-text"
        );
        if (cards.length === 0) {
            return;
        }
        const seconds = this.requestStartTime ? Math.floor((Date.now() - this.requestStartTime) / 1000) : 0;
        for (let i = 0; i < cards.length; i++) {
            if (this.messagesContainer.contains(cards[i])) {
                const toolCount = cards[i].closest(".agent-chat__msg--thinking")
                    .querySelectorAll(".agent-chat__thinking-tool").length;
                cards[i].textContent = formatAgentThinkingStats(seconds, toolCount, window.siyuan.languages, true);
            }
        }
    }

    // 停止思考计时器（思考结束/切换会话/停止生成时调用，避免泄漏）。
    private stopThinkingTimer() {
        if (this.thinkingTimerId) {
            clearInterval(this.thinkingTimerId);
            this.thinkingTimerId = 0;
        }
    }

    private finishActiveThinking() {
        this.stopThinkingTimer();
        this.flushReasoningUpdate();
        // 耗时存为数值（用于持久化 entry.duration），"已思考：Xs" 文本只在 DOM 显示、不落盘。
        const durSec = this.requestStartTime ? (Date.now() - this.requestStartTime) / 1000 : 0;
        this.currentThinkingDuration = durSec;

        const items = this.messagesContainer.querySelectorAll(
            ".agent-chat__msg--thinking:not(.agent-chat__msg--thinking-done)"
        );
        const hasCurrentDetails = this.currentThinkingSteps.some(hasAgentThinkingStepDetails) ||
            (this.currentThinkingText ? hasAgentThinkingStepDetails({
                reasoningContent: this.currentThinkingReasoningContent,
                toolNames: this.currentToolCalls.slice(this.lastStepToolCount).map(toolCall => toolCall.name),
            }) : false);
        let removedItem = false;
        for (let i = 0; i < items.length; i++) {
            const el = items[i] as HTMLElement;
            if (i === items.length - 1) {
                const streamingChat = el.querySelector(".agent-chat__thinking-chat--streaming");
                if (streamingChat) {
                    streamingChat.remove();
                }
            }
            const body = el.querySelector(".agent-chat__thinking-body");
            const isCurrentCard = el.getAttribute("data-message-id") === this.currentThinkingEntryId;
            if (!body?.textContent?.trim() && !(isCurrentCard && hasCurrentDetails)) {
                el.remove();
                removedItem = true;
                continue;
            }
            // 用户未手动操作且仍在预览态 → 思考完成后自动折叠（尊重用户已展开/折叠的最终状态）。
            if (!el.hasAttribute("data-user-interacted")) {
                body?.classList.remove("agent-chat__thinking-body--preview");
            }
            el.classList.add("agent-chat__msg--thinking-done");
            el.querySelector(".agent-chat__thinking-latest")?.classList.add("fn__none");
            const doneText = this.formatThinkingHeader(durSec, el.querySelectorAll(".agent-chat__thinking-tool").length);
            if (doneText) {
                const textEl = el.querySelector(".agent-chat__thinking-text");
                if (textEl) {
                    textEl.textContent = doneText;
                }
            }
        }
        if (removedItem) {
            this.syncScrollState("reconcile");
        }
    }

    private setStreaming(streaming: boolean) {
        if (!streaming) {
            this.flushTokenUpdate();
            this.cancelTokenUpdate();
        }
        this.isStreaming = streaming;
        this.updateRegenerateButtons();
        this.updateHostRunStatus();
        this.stopBtn.classList.toggle("fn__none", !streaming);
        this.updateSendButtonState();
    }

    // 本地运行期间允许编辑并排队；其他实例的运行只开放草稿编辑。
    private updateSendButtonState() {
        const sessionRunning = this.isCurrentSessionRunning();
        const modelUnavailable = this.modelOptions.length === 0;
        const uploading = this.composer?.isUploading() || false;
        const starting = this.startingSessionID === this.sessionId;
        const run = sessionRunning ? this.sessionRuns.get(this.sessionId) : undefined;
        if (this.stopBtn) {
            this.stopBtn.disabled = !!run?.stopping;
        }
        const disabled = (sessionRunning && (!run || run.watching || run.stopping || run.controller.signal.aborted)) || starting || !this.selectedModel ||
            this.sessionViewChanging || modelUnavailable || uploading || !this.hasComposerInput();
        if (disabled) {
            this.sendBtn.setAttribute("disabled", "disabled");
        } else {
            this.sendBtn.removeAttribute("disabled");
        }
        const uploadDisabled = starting || modelUnavailable || uploading;
        if (this.imageUploadButton) {
            this.imageUploadButton.disabled = uploadDisabled;
        }
        if (this.imageFileUploadButton) {
            this.imageFileUploadButton.disabled = uploadDisabled;
        }
        if (this.composerHost) {
            const composerDisabled = modelUnavailable;
            this.composerHost.classList.toggle("agent-chat__composer-host--disabled", composerDisabled);
        }
        const L = window.siyuan.languages;
        const sendLabel = sessionRunning || this.queuedMessages.get(this.sessionId).length > 0 ?
            L.agentQueueMessage : L.agentSendTask || L.agentSend;
        if (sendLabel) {
            this.sendBtn.setAttribute("aria-label", sendLabel +
                updateHotkeyAfterTip(window.siyuan.config.keymap.general.agentSend.custom));
        }
        this.renderQueuedMessages();
        if (this.pendingNotificationTarget) {
            void this.processNotificationNavigation();
        }
    }

    // 输入框当前是否有可发送内容（含 @引用也算）。无 composer 时返回 false。
    private hasComposerInput(): boolean {
        if (!this.composer) {
            return false;
        }
        return this.composer.getSendData().text.length > 0;
    }

    private syncScrollState(mode: AgentScrollStateMode) {
        const {scrollTop, scrollHeight, clientHeight} = this.messagesContainer;
        // dock 折叠期间无法得到有效视口尺寸，保留当前会话的用户滚动意图，待恢复完成后重新派生。
        if (!this.layoutVisible || clientHeight <= 0) {
            this.scrollBottomBtn.classList.remove("agent-chat__scroll-bottom--visible");
            return;
        }
        const state = resolveAgentScrollState({scrollTop, scrollHeight, clientHeight}, this.userScrolledUp, mode);
        this.userScrolledUp = state.userScrolledUp;
        this.scrollBottomBtn.classList.toggle("agent-chat__scroll-bottom--visible", state.buttonVisible);
    }

    private beginProgrammaticScroll(): number {
        this.programmaticScroll = true;
        this.programmaticScrollGeneration++;
        return this.programmaticScrollGeneration;
    }

    private finishProgrammaticScroll(generation: number, mode: AgentScrollStateMode = "reconcile") {
        if (generation !== this.programmaticScrollGeneration) {
            return;
        }
        this.programmaticScroll = false;
        this.syncScrollState(mode);
    }

    private restoreScrollTop(scrollTop: number) {
        const generation = this.beginProgrammaticScroll();
        this.messagesContainer.scrollTop = scrollTop;
        requestAnimationFrame(() => {
            this.finishProgrammaticScroll(generation, "restore");
        });
    }

    // 持续校正滚动位置约 duration ms（覆盖 dock 宽高过渡 / 异步富渲染期间 scrollHeight 变化），
    // 使 scrollTop 落到距底部 scrollBottom 的位置。scrollBottom 为 0 即贴底。
    // 供开关面板（layoutVisible 恢复）与切换会话（renderLoadedSession 后）共用。
    private restoreScrollToBottom(scrollBottom: number, duration = 320) {
        if (scrollBottom < 0) {
            return;
        }
        const startedAt = Date.now();
        const generation = this.beginProgrammaticScroll();
        const tick = () => {
            if (generation !== this.programmaticScrollGeneration) {
                return;
            }
            if (!this.layoutVisible) {
                this.finishProgrammaticScroll(generation);
                return;
            }
            const {scrollHeight} = this.messagesContainer;
            // 距底部同样的距离；距底为 0（贴底）时 target = scrollHeight。
            const target = Math.max(0, scrollHeight - scrollBottom);
            this.messagesContainer.scrollTop = target;
            if (Date.now() - startedAt < duration) {
                requestAnimationFrame(tick);
            } else {
                // 多留一帧再清标志，确保最后一次 scroll 事件已被吞掉。
                requestAnimationFrame(() => {
                    this.finishProgrammaticScroll(generation, "restore");
                });
            }
        };
        requestAnimationFrame(tick);
    }

    // 折叠思考卡片后把卡片顶沿对回滚动区上沿：粘性标题重新贴住面板顶部，卡片后面的输出正好落在它下面。
    // 用户在长思考中间点标题折叠时，正文那一整段高度被抽掉，卡片会整个滑到滚动区上沿之上，
    // 标题跟着离开视野、后面的输出也跳到看不见的位置；此时只有滚动位置能把它拉回来。
    // bindThinkingCardToggle 的 onLayoutChange 在点击后以及折叠过渡结束时各回调一次，重复调用是空操作。
    private anchorThinkingCard(card: HTMLElement) {
        this.syncScrollState("reconcile");
        if (!card.isConnected) {
            return;
        }
        const cardRect = card.getBoundingClientRect();
        const containerRect = this.messagesContainer.getBoundingClientRect();
        const target = resolveThinkingCardAnchor({
            cardTop: cardRect.top,
            cardBottom: cardRect.bottom,
            containerTop: containerRect.top,
            scrollTop: this.messagesContainer.scrollTop,
        });
        if (target === undefined) {
            return;
        }
        const generation = this.beginProgrammaticScroll();
        this.messagesContainer.scrollTop = target;
        requestAnimationFrame(() => {
            this.finishProgrammaticScroll(generation);
        });
    }

    // 思考结束后定位到思考卡片下方：让折叠后的思考卡片底部贴近容器视口顶部，
    // 其下方留出空间承载即将/已开始流式的正文。delay 用于等待卡片折叠的 max-height 过渡（约 0.2s）完成。
    private scrollToThinkingCardBelow(card: HTMLElement, delay = 220) {
        const align = () => {
            if (!card.isConnected || this.userScrolledUp) {
                return;
            }
            // 用 getBoundingClientRect 计算卡片底部相对滚动容器的偏移，
            // 避免依赖 offsetParent 是否为滚动容器（定位祖先可能不是 messagesContainer）。
            const containerRect = this.messagesContainer.getBoundingClientRect();
            const cardRect = card.getBoundingClientRect();
            // 卡片底部在文档中的位置 - 容器顶部在文档中的位置 + 当前已滚动量 = 卡片底部的 scrollTop 目标值。
            const target = this.messagesContainer.scrollTop + (cardRect.bottom - containerRect.top) + 8;
            const max = this.messagesContainer.scrollHeight - this.messagesContainer.clientHeight;
            const generation = this.beginProgrammaticScroll();
            this.messagesContainer.scrollTop = Math.min(target, max);
            requestAnimationFrame(() => {
                this.finishProgrammaticScroll(generation);
            });
        };
        if (delay > 0) {
            window.setTimeout(align, delay);
        } else {
            align();
        }
    }

    private scrollToBottom(force = false, smooth = false) {
        if (!force && this.userScrolledUp) {
            return;
        }
        if (force) {
            this.userScrolledUp = false;
            this.syncScrollState("reconcile");
        }
        // 递增序号保证只有最新滚动请求能够写入位置和解除保护，避免跨帧调用相互覆盖。
        const generation = this.beginProgrammaticScroll();
        requestAnimationFrame(() => {
            if (generation !== this.programmaticScrollGeneration) {
                return;
            }
            if (smooth) {
                // 平滑滚动会持续异步触发 scroll，直至 scrollend、超时或用户滚轮操作后才解除保护。
                let timer = 0;
                const finish = () => {
                    this.messagesContainer.removeEventListener("scrollend", finish);
                    this.messagesContainer.removeEventListener("wheel", onWheel);
                    clearTimeout(timer);
                    this.finishProgrammaticScroll(generation);
                };
                const onWheel = () => {
                    this.messagesContainer.removeEventListener("scrollend", finish);
                    clearTimeout(timer);
                    this.finishProgrammaticScroll(generation);
                };
                timer = window.setTimeout(finish, 1000);
                this.messagesContainer.addEventListener("scrollend", finish, {once: true});
                this.messagesContainer.addEventListener("wheel", onWheel, {once: true, passive: true});
                this.messagesContainer.scrollTo({top: this.messagesContainer.scrollHeight, behavior: "smooth"});
            } else {
                this.messagesContainer.scrollTop = this.messagesContainer.scrollHeight;
                // 多留一帧等待本次写入产生的 scroll 事件分发完毕。
                requestAnimationFrame(() => {
                    this.finishProgrammaticScroll(generation);
                });
            }
        });
    }

    // 观察流式消息卡片，让代码高亮、图片、图表和字体等异步内容增长也能在用户未向上滚动时保持贴底。
    // token 帧只会在新数据块到达时触发，此观察器用于覆盖两个数据块之间发生的尺寸变化。
    private observeStickTarget(el: HTMLElement | null) {
        if (this.stickResizeObserver) {
            this.stickResizeObserver.disconnect();
            this.stickResizeObserver = null;
        }
        if (!el) {
            return;
        }
        this.stickResizeObserver = new ResizeObserver(() => {
            this.syncScrollState("reconcile");
            if (!this.userScrolledUp) {
                this.scrollToBottom();
            }
        });
        this.stickResizeObserver.observe(el);
    }

    private toolCategory(name: string): string {
        const L = window.siyuan.languages;
        const m: Record<string, string | undefined> = {
            "block": L.agentCatBlock, "document": L.agentCatDoc,
            "notebook": L.agentCatNotebook, "tag": L.agentCatTag,
            "bookmark": L.agentCatBookmark, "file": L.agentCatFile,
            "asset": L.agentCatAsset, "attr": L.agentCatAttr,
            "dailynote": L.agentCatDailynote, "import": L.agentCatImport,
            "repo": L.agentCatRepo, "history": L.agentCatHistory,
            "sync": L.agentCatSync, "database": L.agentCatDatabase,
            "bazaar": L.bazaar, "web_search": L.agentConfirmWebSearch, "sql": L.agentConfirmSQL, "mcp": L.agentCapabilitiesMcp,
        };
        return (Object.hasOwn(m, name) && m[name]) || name || L.agentCatDefault;
    }

    private formatMessageTime(ts: number): string {
        const d = dayjs(ts);
        if (d.format("YYYY-MM-DD") === dayjs().format("YYYY-MM-DD")) {
            return d.format("HH:mm");
        }
        return d.format("YYYY-MM-DD HH:mm");
    }

}
