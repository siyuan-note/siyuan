// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"io"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
	"github.com/sashabaranov/go-openai"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func EnabledUserSkills() []string {
	confAIReadSnapshot := Conf.LoadAI()

	if Conf == nil || confAIReadSnapshot == nil || confAIReadSnapshot.Agent == nil || confAIReadSnapshot.Agent.Skills == nil {
		return nil
	}
	return append([]string(nil), confAIReadSnapshot.Agent.Skills.UserEnabled...)
}

func DisabledBuiltinSkills() []string {
	confAIReadSnapshot := Conf.LoadAI()

	if Conf == nil || confAIReadSnapshot == nil || confAIReadSnapshot.Agent == nil || confAIReadSnapshot.Agent.Skills == nil {
		return nil
	}
	return append([]string(nil), confAIReadSnapshot.Agent.Skills.BuiltinDisabled...)
}

func ChatGPT(msg string) (ret string) {
	scope := newLegacyAIChatScope()
	cfg := scope.ai.EffectiveAI(scope.policy)
	if !isOpenAIAPIEnabled(cfg, false) {
		return
	}
	if msg == "Clear context" {
		legacyAIChat.clear()
		return
	}
	ret, _ = chatGPTComplete(context.Background(), cfg, msg, false, nil, &scope)
	return
}

func ChatGPTWithAction(ids []string, action string, background bool) (ret string) {
	cfg := Conf.LoadAI()
	if !isOpenAIAPIEnabled(cfg, background) {
		return
	}

	if "Clear context" == action {
		// AI clear context action https://github.com/siyuan-note/siyuan/issues/10255
		legacyAIChat.clear()
		return
	}

	msg := getBlocksContent(ids)
	ret, _ = chatGPTComplete(context.Background(), cfg, BuildAIEditorPrompt(msg, action), background, nil, nil)
	return
}

// ChatGPTWithBuiltinRound 使用已授权的原请求键，并将按量调用与旧版共享上下文隔离。
func ChatGPTWithBuiltinRound(ctx context.Context, prompt string, round BuiltinAIRound, background bool) (string, error) {
	return chatGPTComplete(ctx, Conf.LoadAI(), prompt, background, &round, nil)
}

type legacyAIChatScope struct {
	config    *AppConf
	ai        *conf.AI
	workspace string
	userEpoch uint64
	policy    util.AIModelPolicy
	recipient [32]byte
	modelID   string
}

func newLegacyAIChatScope() legacyAIChatScope {
	config := Conf
	if config == nil {
		return legacyAIChatScope{}
	}
	config.userLock.RLock()
	defer config.userLock.RUnlock()
	return legacyAIChatScope{config: config, ai: config.AI.Load(), workspace: util.WorkspaceDir,
		userEpoch: config.builtinAIUserEpoch, policy: util.CurrentAIModelPolicy()}
}

func (scope legacyAIChatScope) current() bool {
	if scope.config == nil || Conf != scope.config || scope.workspace != util.WorkspaceDir || scope.ai != scope.config.AI.Load() ||
		scope.policy != util.CurrentAIModelPolicy() {
		return false
	}
	scope.config.userLock.RLock()
	defer scope.config.userLock.RUnlock()
	return scope.userEpoch == scope.config.builtinAIUserEpoch
}

type legacyAIChatHistory struct {
	sync.Mutex
	scope      legacyAIChatScope
	generation uint64
	messages   []string
}

var legacyAIChat legacyAIChatHistory

func (history *legacyAIChatHistory) begin(scope legacyAIChatScope) ([]string, uint64, bool) {
	history.Lock()
	defer history.Unlock()
	if !scope.current() {
		return nil, 0, false
	}
	if history.scope != scope {
		history.scope = scope
		history.generation++
		history.messages = nil
	}
	return slices.Clone(history.messages), history.generation, true
}

func (history *legacyAIChatHistory) remember(scope legacyAIChatScope, generation uint64, msg, reply string) {
	history.Lock()
	defer history.Unlock()
	if history.scope == scope && history.generation == generation && scope.current() {
		history.messages = append(history.messages, msg, reply)
	}
}

func (history *legacyAIChatHistory) clear() {
	history.Lock()
	defer history.Unlock()
	history.scope = legacyAIChatScope{}
	history.generation++
	history.messages = nil
}

// BuildAIEditorPrompt 将编辑器输入填充到操作模板中。没有占位符时保持现有的操作前缀格式。
func BuildAIEditorPrompt(input, action string) string {
	action = strings.TrimSpace(action)
	if "" == action {
		return input
	}
	if strings.Contains(action, "{{input}}") {
		return strings.ReplaceAll(action, "{{input}}", input)
	}
	return action + ":\n\n" + input
}

const aiEditorSystemPrompt = `You are an inline editing engine, not a conversational assistant.
Complete the user's request directly and output only the final content to insert.
Never ask the user for clarification or additional information.
If the request is ambiguous or information is incomplete, choose a reasonable interpretation and produce the best possible result using only the supplied content.
Do not explain your process, mention missing context, add conversational preambles, or offer follow-up help.
Preserve the source language and Markdown structure unless the user requests otherwise.
Questions are allowed when they are part of the requested output; do not ask questions to clarify the task.`

type AIEditorMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

func buildAIEditorMessages(prompt string, history []AIEditorMessage, maxHistoryMessages int) []openai.ChatCompletionMessage {
	if maxHistoryMessages < len(history) {
		history = history[len(history)-maxHistoryMessages:]
	}
	messages := make([]openai.ChatCompletionMessage, 0, len(history)+2)
	messages = append(messages, openai.ChatCompletionMessage{Role: openai.ChatMessageRoleSystem, Content: aiEditorSystemPrompt})
	for _, item := range history {
		role := strings.TrimSpace(item.Role)
		content := strings.TrimSpace(item.Content)
		if "" == content || (openai.ChatMessageRoleUser != role && openai.ChatMessageRoleAssistant != role) {
			continue
		}
		messages = append(messages, openai.ChatCompletionMessage{Role: role, Content: content})
	}
	return append(messages, openai.ChatCompletionMessage{Role: openai.ChatMessageRoleUser, Content: prompt})
}

type AIEditorChatStream struct {
	Prompt      string
	stream      *util.OpenAICompletionStream
	cancel      context.CancelFunc
	idleTimeout time.Duration
}

func (stream *AIEditorChatStream) Recv() (response openai.ChatCompletionStreamResponse, err error) {
	timer, timerDone := startAIEditorCancelTimer(stream.idleTimeout, stream.cancel)
	response, err = stream.stream.Recv()
	if stopAIEditorCancelTimer(timer, timerDone) {
		err = errors.New("AI editor stream idle timeout")
	}
	return
}

func (stream *AIEditorChatStream) Close() {
	stream.cancel()
	stream.stream.Close()
}

type AIEditorChatOptions struct {
	ModelID         string
	ReasoningEffort *string
	Builtin         *AIEditorBuiltinMaterial
}

// AIEditorBuiltinMaterial 只携带编辑器快照已经核对的材料和本次调用授权。
type AIEditorBuiltinMaterial struct {
	Prompt string
	Round  BuiltinAIRound
}

// ResolveAIEditorPrompt 使用显式输入，或按原编辑器规则读取所选区块并生成提示词。
func ResolveAIEditorPrompt(ids []string, input, action string) string {
	if input == "" && len(ids) > 0 {
		input = getBlocksContent(ids)
	}
	return BuildAIEditorPrompt(input, action)
}

func resolveAIEditingProvider(cfg *conf.AI, modelID string, round *BuiltinAIRound) (*conf.Provider, *conf.Model, error) {
	if modelID == BuiltinAIModelID {
		if round == nil || !ValidBuiltinAIRequestKey(round.RequestKey) {
			return nil, nil, &BuiltinAICloudError{Reason: "FORBIDDEN"}
		}
		provider, model := BuiltinAIProviderModel()
		return provider, model, nil
	}
	if round != nil {
		return nil, nil, &BuiltinAICloudError{Reason: "FORBIDDEN"}
	}
	if cfg == nil || !cfg.HasAnyProvider() {
		return nil, nil, errors.New("no AI provider configured")
	}

	provider, model := cfg.GetEditingModel()
	if modelID != "" {
		provider, model = cfg.GetModel(modelID)
		if model == nil || model.ID != modelID {
			return nil, nil, errors.New("AI editing model unavailable")
		}
	}
	if provider == nil || model == nil {
		return nil, nil, errors.New("no AI editing model configured")
	}
	return provider, model, nil
}

func newAIEditingProviderClient(provider *conf.Provider, model *conf.Model, round *BuiltinAIRound) *util.AIClient {
	if round == nil {
		return NewAIProviderClient(provider, model.Name)
	}
	authorized := *round
	return NewBuiltinAIProviderClient(func(context.Context, openai.ChatCompletionRequest) (BuiltinAIRound, error) {
		return authorized, nil
	})
}

// NewAIEditorChatStream 创建绑定到编辑器请求生命周期的模型流。
func NewAIEditorChatStream(ctx context.Context, ids []string, input, action string, history []AIEditorMessage, options AIEditorChatOptions) (*AIEditorChatStream, error) {
	confAISnapshot := Conf.LoadAI()
	var round *BuiltinAIRound
	if options.Builtin != nil {
		round = &options.Builtin.Round
	}
	prov, m, err := resolveAIEditingProvider(confAISnapshot, options.ModelID, round)
	if err != nil {
		return nil, err
	}
	editing := confAISnapshot.Editing
	if nil == editing {
		return nil, errors.New("no AI editing config")
	}
	effort := editing.ReasoningEffort
	if round != nil {
		effort = round.ReasoningEffort
	} else if options.ReasoningEffort != nil {
		effort = *options.ReasoningEffort
	}
	if round == nil && !conf.IsAIReasoningEffort(effort) {
		return nil, errors.New("invalid AI editing reasoning effort")
	}

	var prompt string
	if options.Builtin != nil {
		prompt = options.Builtin.Prompt
	} else {
		prompt = ResolveAIEditorPrompt(ids, input, action)
	}
	if "" == strings.TrimSpace(prompt) {
		return nil, errors.New("AI editor input is empty")
	}

	messages := buildAIEditorMessages(prompt, history, editing.MaxHistoryMessages)
	if round == nil {
		// 编辑器的按量发送快照只授权本次材料和编辑历史。
		memoryContext, memoryErr := BuildAIMemoryContext(ctx, prompt, ids, 6000)
		if memoryErr == nil && memoryContext != "" {
			messages = append(messages[:1], append([]openai.ChatCompletionMessage{{Role: openai.ChatMessageRoleUser, Content: memoryContext}}, messages[1:]...)...)
		}
	}

	req := openai.ChatCompletionRequest{
		Model:               m.Name,
		MaxCompletionTokens: editing.MaxCompletionTokens,
		Temperature:         float32(editing.Temperature),
		ReasoningEffort:     effort,
		Messages:            messages,
		Stream:              true,
	}
	streamCtx, cancel := context.WithCancel(ctx)
	streamCtx = util.ContextWithOpenAIResponsesBaseURL(streamCtx, prov.BaseURL)
	streamCtx = util.ContextWithOpenAIChatTemperature(streamCtx, req.Temperature)
	requestTimeout := time.Duration(prov.RequestTimeout) * time.Second
	requestTimer, requestTimerDone := startAIEditorCancelTimer(requestTimeout, cancel)
	client := newAIEditingProviderClient(prov, m, round)
	completionStream, err := util.CreateOpenAICompletionStream(streamCtx, client, prov.Protocol, req, nil)
	requestTimedOut := stopAIEditorCancelTimer(requestTimer, requestTimerDone)
	if requestTimedOut {
		err = errors.New("AI editor request timeout")
	}
	if nil != err {
		cancel()
		return nil, err
	}
	if nil == completionStream {
		cancel()
		return nil, errors.New("AI editor model returned nil stream")
	}
	return &AIEditorChatStream{
		Prompt:      prompt,
		stream:      completionStream,
		cancel:      cancel,
		idleTimeout: 120 * time.Second,
	}, nil
}

func startAIEditorCancelTimer(timeout time.Duration, cancel context.CancelFunc) (*time.Timer, <-chan struct{}) {
	if 0 >= timeout {
		return nil, nil
	}
	done := make(chan struct{})
	timer := time.AfterFunc(timeout, func() {
		cancel()
		close(done)
	})
	return timer, done
}

func stopAIEditorCancelTimer(timer *time.Timer, done <-chan struct{}) bool {
	if nil == timer {
		return false
	}
	if timer.Stop() {
		return false
	}
	<-done
	return true
}

func IsAIEditorStreamDone(err error) bool {
	return errors.Is(err, io.EOF)
}

var aiRequestProgress struct {
	sync.Mutex
	active int
}

func updateAIRequestProgress(start bool) {
	aiRequestProgress.Lock()
	defer aiRequestProgress.Unlock()
	if start {
		aiRequestProgress.active++
		util.BroadcastByType("main", "progress", util.PushProgressCodeEndless, "Requesting...",
			map[string]any{"scope": "ai", "current": 1, "total": 1})
		return
	}
	aiRequestProgress.active--
	if aiRequestProgress.active == 0 {
		util.BroadcastByType("main", "progress", util.PushProgressCodeEnd, "",
			map[string]any{"scope": "ai", "current": 100, "total": 100})
	}
}

func chatGPTComplete(ctx context.Context, cfg *conf.AI, msg string, background bool, round *BuiltinAIRound, history *legacyAIChatScope) (string, error) {
	if !background {
		updateAIRequestProgress(true)
		defer updateAIRequestProgress(false)
	}

	modelID := ""
	if round != nil {
		modelID = BuiltinAIModelID
	}
	prov, m, err := resolveAIEditingProvider(cfg, modelID, round)
	if err != nil {
		return "", err
	}
	if cfg == nil || cfg.Editing == nil {
		return "", errors.New("no AI editing config")
	}
	editing := cfg.Editing

	var client *util.AIClient
	var contextMsgs []string
	var generation uint64
	if history == nil {
		client = newAIEditingProviderClient(prov, m, round)
	} else {
		// 接收方指纹和实际客户端使用同一份已解析的请求头。
		resolved := *prov
		resolved.Headers = ResolveAIProviderHeaders(prov)
		recipient, err := json.Marshal(&resolved)
		if err != nil {
			return "", err
		}
		history.recipient, history.modelID = sha256.Sum256(recipient), m.ID
		var current bool
		contextMsgs, generation, current = legacyAIChat.begin(*history)
		if !current {
			return "", context.Canceled
		}
		client = newAIProviderClientWithHeaders(prov, m.Name, resolved.Headers)
	}
	if editing.MaxHistoryMessages < len(contextMsgs) {
		contextMsgs = contextMsgs[len(contextMsgs)-editing.MaxHistoryMessages:]
	}

	timeout := prov.RequestTimeout
	if round != nil && timeout <= 0 {
		timeout = 300
		if round.Limits.MaxStreamSeconds > 0 {
			timeout = min(timeout, round.Limits.MaxStreamSeconds)
		}
	}
	gpt := &OpenAIGPT{c: client, apiBaseURL: prov.BaseURL, protocol: prov.Protocol, m: m,
		timeout: timeout, maxCompletionTokens: editing.MaxCompletionTokens, temperature: editing.Temperature}
	if history != nil && !history.current() {
		return "", context.Canceled
	}
	part, stop, err := gpt.chat(ctx, msg, contextMsgs)
	if history != nil && !history.current() {
		return "", context.Canceled
	}
	if err != nil {
		if !background {
			util.PushErrMsg("Requesting failed, please check kernel log for more details", 3000)
		}
		return "", err
	}

	// 模型达到输出上限时返回已生成的内容，并提示前台调用方。https://github.com/siyuan-note/siyuan/issues/17797
	if !stop && !background {
		util.PushMsg(Conf.Language(297), 5000)
	}
	ret := strings.TrimSpace(part)
	if history != nil && ret != "" {
		legacyAIChat.remember(*history, generation, msg, ret)
	}
	return ret, nil
}

func isOpenAIAPIEnabled(cfg *conf.AI, background bool) bool {
	if cfg == nil || !cfg.HasAnyProvider() {
		if !background {
			util.PushMsg(Conf.Language(193), 5000)
		}
		return false
	}
	return true
}

func getBlocksContent(ids []string) string {
	var nodes []*ast.Node
	trees := map[string]*parse.Tree{}
	for _, id := range ids {
		bt := treenode.GetBlockTree(id)
		if nil == bt {
			continue
		}

		var tree *parse.Tree
		if tree = trees[bt.RootID]; nil == tree {
			tree, _ = LoadTreeByBlockID(bt.RootID)
			if nil == tree {
				continue
			}

			trees[bt.RootID] = tree
		}

		if node := treenode.GetNodeInTree(tree, id); nil != node {
			if ast.NodeDocument == node.Type {
				for child := node.FirstChild; nil != child; child = child.Next {
					nodes = append(nodes, child)
				}
			} else {
				nodes = append(nodes, node)
			}
		}
	}

	luteEngine := util.NewLute()
	buf := bytes.Buffer{}
	for _, node := range nodes {
		md := treenode.ExportNodeStdMd(node, luteEngine)
		buf.WriteString(md)
		buf.WriteString("\n\n")
	}
	return buf.String()
}

type GPT interface {
	chat(ctx context.Context, msg string, contextMsgs []string) (partRet string, stop bool, err error)
}

type OpenAIGPT struct {
	c                   *util.AIClient
	apiBaseURL          string
	m                   *conf.Model
	protocol            string
	timeout             int
	maxCompletionTokens int
	temperature         float64
}

func (gpt *OpenAIGPT) chat(ctx context.Context, msg string, contextMsgs []string) (partRet string, stop bool, err error) {
	return util.ChatGPTWithContext(ctx, msg, contextMsgs, gpt.c, gpt.apiBaseURL, gpt.protocol, gpt.m.Name, gpt.maxCompletionTokens,
		gpt.temperature, gpt.timeout)
}

type CloudGPT struct {
}

func (gpt *CloudGPT) chat(_ context.Context, msg string, contextMsgs []string) (partRet string, stop bool, err error) {
	return CloudChatGPT(msg, contextMsgs)
}
