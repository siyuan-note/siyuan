// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package plugin

import (
	"context"
	"path/filepath"
	"sync"
	"sync/atomic"
	"time"

	"github.com/fsnotify/fsnotify"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/model"
	"github.com/siyuan-note/siyuan/kernel/util"
)

type PluginManagerState int64

const (
	PluginManagerStateStopped PluginManagerState = iota
	PluginManagerStateRunning
)

// PluginManager discovers, loads, starts, and stops kernel plugins.
type PluginManager struct {
	state       PluginManagerState // protected by lifecycleMu
	lifecycleMu sync.RWMutex       // protects the lifecycle state of the manager (starting/stopping), allowing concurrent start/stop of different plugins while preventing concurrent start/stop of the entire manager
	cancelStart context.CancelFunc // 使 Start 尚未开始启动的插件不再启动，protected by lifecycleMu
	stopped     atomic.Bool        // 调用 Stop 之后、再次启动全部插件之前为 true，此时不启动任何插件

	pluginsDir string // base directory for plugins (e.g. /path/to/workspace/data/plugins)

	context context.Context // Context for managing plugin manager lifecycle

	sourceWatch     pluginSourceWatchState
	sourceWatchMode pluginSourceWatchMode
	sourceWatchers  sync.Map // 插件名称 -> *fsnotify.Watcher，每个插件使用单独的监听器，在源码变更时重新加载

	plugins   sync.Map // map[string]*KernelPlugin
	pluginsMu sync.Map // map[string]*pluginLock, one per plugin name, to serialize start/stop of the same plugin while allowing concurrent start/stop of different plugins

}

// pluginLock 使同一个插件的启动与停止依次执行。
type pluginLock struct {
	sync.Mutex
	waiting atomic.Int32                // 正在等待的启动与停止操作数，不包括按列表启动与 reload，见 lockPlugin
	reload  atomic.Pointer[model.Petal] // 最近等待重新加载的内容，见 lockPluginForReload
	handled atomic.Bool                 // 开始读取插件列表后，又单独启动、停止或重新加载过，见 startAll
}

// supersedes 返回是否有操作正在等待停止尚未启动的实例 p，或以不同的内容替换它。
func (l *pluginLock) supersedes(p *KernelPlugin) bool {
	reload := l.reload.Load()
	return l.waiting.Load() > 0 || reload != nil && !p.loadedFrom(reload)
}

// pluginsStartTimeout 是启动全部插件时等待它们完成启动的最长时间，超过后其余插件在后台继续启动。测试会缩短此时限。
var pluginsStartTimeout = 10 * time.Second

type PluginInfo struct {
	Name      string           `json:"name"`
	State     string           `json:"state"`
	StateCode int              `json:"stateCode"`
	Methods   []*RpcMethodInfo `json:"methods"`
}

var (
	manager     *PluginManager
	managerOnce sync.Once
)

// InitManager initializes the global PluginManager singleton and starts it.
func InitManager() {
	m := GetManager()
	m.setModelHooks()
	m.Start()
}

// setModelHooks 使 model 通过 m 启动、停止与重新加载内核插件。
func (m *PluginManager) setModelHooks() {
	model.OnKernelPluginStart = func(petal *model.Petal) { m.StartPlugin(petal) }
	model.OnKernelPluginStop = func(petal *model.Petal) { m.StopPlugin(petal) }
	model.OnKernelPluginReload = m.ReloadPlugin
	model.PrepareKernelPluginReload = m.prepareStorageReload

	model.OnKernelPluginsStart = m.Start
	model.OnKernelPluginsStop = m.Stop
}

// GetManager returns the singleton PluginManager.
func GetManager() *PluginManager {
	managerOnce.Do(func() {
		manager = newPluginManager()
		if manager.sourceWatchMode == pluginSourceWatchPolling {
			go manager.pollPluginSources(manager.context)
		}
	})
	return manager
}

func newPluginManager() *PluginManager {
	m := &PluginManager{
		state: PluginManagerStateStopped,

		pluginsDir: filepath.Join(util.DataDir, "plugins"),

		context:         context.Background(),
		sourceWatchMode: currentPluginSourceWatchMode(),
	}
	m.sourceWatch = newPluginSourceWatchState(m.reloadChangedSource)
	return m
}

func (m *PluginManager) State() PluginManagerState {
	m.lifecycleMu.RLock()
	defer m.lifecycleMu.RUnlock()
	return m.state
}

// Start loads and starts all kernel-eligible plugins.
// Called from main.go after model initialization.
// 插件的 onload 可能执行很长时间甚至永不完成，因此只等待有限的时间，并且等待期间不持有 lifecycleMu，不影响停止插件与退出内核。
func (m *PluginManager) Start() {
	defer func() {
		if r := recover(); r != nil {
			logging.LogErrorf("kernel plugin manager failed to start: %v", r)
		}
	}()

	if m.State() == PluginManagerStateRunning {
		logging.LogInfof("kernel plugin manager is already running, skipping start")
		return
	}

	if !model.IsPetalsEnabled() {
		logging.LogInfof("kernel plugins are disabled by configuration, skipping start")
		return
	}

	started := m.startAll()
	select {
	case <-started:
	case <-time.After(pluginsStartTimeout):
		logging.LogWarnf("some kernel plugins are still starting after %s, continuing in the background", pluginsStartTimeout)
	}
}

// startAll 开始启动全部插件，返回的通道在它们都完成启动或启动失败后关闭。
func (m *PluginManager) startAll() (started chan struct{}) {
	started = make(chan struct{})

	m.lifecycleMu.Lock()
	defer m.lifecycleMu.Unlock()

	if m.state == PluginManagerStateRunning {
		close(started)
		return
	}

	logging.LogInfof("kernel plugin manager starting")
	m.stopped.Store(false)

	// 读取列表需要一段时间，期间与之后都可能停用、卸载或更新其中的插件，这样的插件以单独的操作为准，不再按列表启动。
	m.pluginsMu.Range(func(_, pluginMu any) bool {
		pluginMu.(*pluginLock).handled.Store(false)
		return true
	})
	petals := model.LoadKernelPetals()

	all := len(petals)
	counter := int64(0)

	ctx, cancel := context.WithCancel(m.context)
	wg := sync.WaitGroup{}
	for _, petal := range petals {
		wg.Go(func() {
			obsolete := func() bool { return ctx.Err() != nil || m.getPluginMu(petal.Name).handled.Load() }
			if ok := m.startPlugin(petal, obsolete); ok {
				atomic.AddInt64(&counter, 1)
			}
		})
	}
	m.state, m.cancelStart = PluginManagerStateRunning, cancel

	go func() {
		wg.Wait()
		logging.LogInfof("kernel plugin manager started, %d/%d plugin(s) loaded", counter, all)
		close(started)
	}()
	return
}

// Stop shuts down all running kernel plugins.
// Called from model.Close() before process exit.
func (m *PluginManager) Stop() {
	defer func() {
		if r := recover(); r != nil {
			logging.LogErrorf("kernel plugin manager failed to stop: %v", r)
		}
	}()

	if m.State() == PluginManagerStateStopped {
		logging.LogInfof("kernel plugin manager is already stopped, skipping stop")
		return
	}

	m.lifecycleMu.Lock()
	defer m.lifecycleMu.Unlock()

	logging.LogInfof("kernel plugin manager stopping")

	all := int64(0)
	counter := int64(0)

	m.stopped.Store(true)
	if m.cancelStart != nil {
		m.cancelStart()
	}
	wg := sync.WaitGroup{}
	// 遍历锁而不是插件：正在启动的插件可能尚未加入 plugins。
	m.pluginsMu.Range(func(name, _ any) bool {
		wg.Go(func() {
			if m.GetPlugin(name.(string)) != nil {
				atomic.AddInt64(&all, 1)
			}
			if ok := m.StopPlugin(&model.Petal{Name: name.(string)}); ok {
				atomic.AddInt64(&counter, 1)
			}
		})
		return true
	})
	wg.Wait()

	m.state = PluginManagerStateStopped
	logging.LogInfof("kernel plugin manager stopped, %d/%d plugin(s) unloaded", counter, all)
}

// StartPlugin starts a single kernel plugin.
// Called when a petal is enabled via SetPetalEnabled.
func (m *PluginManager) StartPlugin(petal *model.Petal) (ok bool) {
	m.getPluginMu(petal.Name).handled.Store(true)
	return m.startPlugin(petal, nil)
}

// startPlugin 启动插件。obsolete 不为 nil 表示按列表启动，获得插件的锁之后它返回 true 时不启动。
func (m *PluginManager) startPlugin(petal *model.Petal, obsolete func() bool) (ok bool) {
	defer func() {
		if r := recover(); r != nil {
			logging.LogErrorf("[plugin:%s] panic during start: %v", petal.Name, r)
			ok = false
		}
	}()

	if !model.IsPetalsEnabled() {
		ok = false
		return
	}

	if petal.Kernel.Incompatible || !petal.Kernel.Existed {
		ok = false
		return
	}

	pluginMu := m.getPluginMu(petal.Name)
	if obsolete == nil {
		m.lockPlugin(petal.Name)
	} else {
		// 不使用 lockPlugin：正在启动的实例可能来自单独的启动，它放弃启动后，这里也不再启动，插件就不会运行。
		pluginMu.Lock()
	}
	defer pluginMu.Unlock()
	if m.stopped.Load() || obsolete != nil && obsolete() {
		return
	}

	return m.startLocked(petal, pluginMu)
}

// startLocked 停止正在运行的实例并启动新的实例。调用者必须持有插件的锁 pluginMu。
func (m *PluginManager) startLocked(petal *model.Petal, pluginMu *pluginLock) (ok bool) {
	// Stop any running instance inside the same lock so that concurrent hot-reload goroutines queue here and each one sees the instance started by the previous.
	m.stopLocked(petal.Name)

	p := NewKernelPlugin(m.context, petal)

	m.plugins.Store(p.Name, p)
	if pluginMu.supersedes(p) {
		p.requestStop() // 等待者可能在上一行之前查找插件，见 lockPlugin 与 lockPluginForReload
	}

	// 在启动之前注册，使无法完成启动的插件在修改源码后也能重新加载。
	m.addPluginSourceWatch(petal.Name, petal.Kernel.JS)
	startErr := p.start()
	if startErr == errPluginStopped {
		logging.LogInfof("[plugin:%s] start cancelled", p.Name)
		return
	}
	if startErr != nil {
		logging.LogErrorf("[plugin:%s] start failed: %s", p.Name, startErr)
		ok = false
		return
	}

	ok = true
	return
}

// StopPlugin stops a single kernel plugin.
// Called when a petal is disabled via SetPetalEnabled.
func (m *PluginManager) StopPlugin(petal *model.Petal) (ok bool) {
	defer func() {
		if r := recover(); r != nil {
			logging.LogErrorf("[plugin:%s] panic during stop: %v", petal.Name, r)
			ok = false
		}
	}()

	m.getPluginMu(petal.Name).handled.Store(true)
	pluginMu := m.lockPlugin(petal.Name)
	defer pluginMu.Unlock()

	return m.stopLocked(petal.Name)
}

// ReloadPlugin 使插件的运行状态与磁盘上的内容一致：按需启动、停止，或在内容变化后重新启动。内容没有变化时不影响正在运行的实例，因此源码
// 监听与仓库操作报告同一次变更时只重新启动一次。
func (m *PluginManager) ReloadPlugin(name string) {
	defer func() {
		if r := recover(); r != nil {
			logging.LogErrorf("[plugin:%s] panic during reload: %v", name, r)
		}
	}()

	var requested *model.Petal
	var superseded *KernelPlugin
	var pluginMu *pluginLock
	var release func()
	for release == nil {
		// 写保护期间插件的文件可能只到达一部分，onunload 也无法保存数据。
		model.WaitWorkspaceWritable()
		// 没有启动全部插件时不处理，之后启动时会读取最新的内容。
		if m.State() != PluginManagerStateRunning || !model.IsPetalsEnabled() {
			return
		}
		petal, err := model.LoadKernelPetal(name)
		if err == nil {
			requested = petal
			pluginMu, superseded = m.lockPluginForReload(name, requested)
		} else if requested == nil {
			logging.LogWarnf("[plugin:%s] not reloaded: %s", name, err)
			return
		} else {
			// 上一轮可能已经为 requested 放弃了正在进行的启动，见下面读取失败时的处理。不再登记，避免放弃此后以更新的内容开始的启动。
			pluginMu = m.getPluginMu(name)
			pluginMu.Lock()
		}
		// 等待锁期间可能又有操作开始写入。持有插件的锁时不能等待它结束，否则可能与持有读租约并等待此锁的请求互相等待。
		if release = model.TryKeepWorkspaceWritable(); release == nil {
			pluginMu.Unlock()
		}
	}
	defer pluginMu.Unlock()
	release = sync.OnceFunc(release)
	defer release()
	if m.stopped.Load() {
		return
	}

	// 等待锁期间内容可能再次变化，以持有锁时读取的内容为准：此后修改启用状态的操作会等待锁并再次启动或停止插件。
	petal, err := model.LoadKernelPetal(name)
	p := m.GetPlugin(name)
	if err != nil {
		logging.LogWarnf("[plugin:%s] changed again and cannot be read: %s", name, err)
		// 旧内容的重复通知可能比更新通知更早取得锁，但它并未放弃旧插件的启动，不能重新启动旧内容并阻塞后续更新。
		// 仅模块发生变化时，petal 内容可能相同，因此还要允许确实为此请求放弃启动的实例。
		if requested == nil || p == nil || p.State() != PluginStateStopped || (superseded != p && p.loadedFrom(requested)) {
			return
		}
		petal = requested // 已经为它放弃了正在进行的启动，不能使插件一直停止
	}
	pluginMu.handled.Store(true)
	if petal != nil && p != nil && p.State() != PluginStateStopped && p.upToDate(petal) {
		return
	}

	if p != nil {
		p.storageChangesMu.Lock()
		p.storageReload.stopping = true
		p.storageChangesMu.Unlock()
	}
	watched := m.sourceWatch.registered(name)
	stopped := m.stopLocked(name)
	release() // onload 没有时限，不能使仓库操作一直无法写入
	if petal == nil || !petal.Kernel.Existed {
		if stopped {
			logging.LogInfof("[plugin:%s] stopped because it is disabled, removed or not supported", name)
		}
		if petal != nil && watched {
			m.addPluginSourceWatch(name, "") // 构建工具可能先删除 kernel.js，稍后才重新写入
		}
		return
	}
	logging.LogInfof("[plugin:%s] reloading because its files or state changed", name)
	m.startLocked(petal, pluginMu)
}

// reloadChangedSource 在源码监听发现 kernel.js 变更后重新加载插件。
func (m *PluginManager) reloadChangedSource(name string) {
	logging.LogInfof("[plugin:%s] source file kernel.js changed", name)
	m.ReloadPlugin(name)
}

// lockPluginForReload 为重新加载插件获取它的锁，petal 为 nil 表示停止插件。与 lockPlugin 不同，由相同内容启动的实例继续完成启动，否则同一次
// 变更的多个报告会使插件反复重新启动。同样先登记再查找实例。superseded 是本次请求要求放弃启动的实例。
func (m *PluginManager) lockPluginForReload(name string, petal *model.Petal) (pluginMu *pluginLock, superseded *KernelPlugin) {
	if petal == nil {
		return m.lockPlugin(name), nil
	}
	pluginMu = m.getPluginMu(name)
	pluginMu.reload.Store(petal)
	if p := m.GetPlugin(name); p != nil && !p.upToDate(petal) {
		superseded = p
		p.requestStop()
	}
	pluginMu.Lock()
	pluginMu.reload.CompareAndSwap(petal, nil)
	return pluginMu, superseded
}

// lockPlugin 为启动或停止插件获取它的锁。正在启动的实例会放弃启动，因此无法完成启动的插件也可以随时停用或重新加载：先增加 waiting 再查找实例，
// 而启动过程先存储实例再检查 waiting，两者至少有一方能看到对方。
func (m *PluginManager) lockPlugin(name string) *pluginLock {
	pluginMu := m.getPluginMu(name)
	pluginMu.waiting.Add(1)
	if p := m.GetPlugin(name); p != nil {
		p.requestStop()
	}
	pluginMu.Lock()
	pluginMu.waiting.Add(-1)
	return pluginMu
}

// stopLocked stops a running plugin by name. The caller must hold the per-plugin mutex.
func (m *PluginManager) stopLocked(name string) (ok bool) {
	m.removePluginSourceWatch(name)

	value, loaded := m.plugins.LoadAndDelete(name)
	if !loaded {
		return false
	}

	p := value.(*KernelPlugin)
	success, err := p.stop()
	if err != nil {
		logging.LogErrorf("[plugin:%s] stop failed: %s", name, err)
		return false
	}
	return success || p.State() == PluginStateStopped // 放弃启动的插件已经停止
}

// failPlugin 使运行中的插件转入错误状态，释放其运行时与全部资源。不能在插件的事件循环上调用。
func (m *PluginManager) failPlugin(p *KernelPlugin) {
	pluginMu := m.getPluginMu(p.Name)
	pluginMu.Lock()
	defer pluginMu.Unlock()
	if p.State() == PluginStateRunning {
		p.error()
	}
}

// getPluginMu returns the per-plugin mutex for the given name, creating it if needed.
func (m *PluginManager) getPluginMu(name string) *pluginLock {
	v, _ := m.pluginsMu.LoadOrStore(name, &pluginLock{})
	return v.(*pluginLock)
}

// GetPlugin returns a loaded KernelPlugin by name, or nil.
func (m *PluginManager) GetPlugin(name string) *KernelPlugin {
	value, loaded := m.plugins.Load(name)
	if loaded {
		return value.(*KernelPlugin)
	}
	return nil
}

// GetLoadedPlugin returns the plugin info for a loaded KernelPlugin by name, or nil.
func (m *PluginManager) GetLoadedPlugin(name string) (plugin *PluginInfo, found bool) {
	p := m.GetPlugin(name)
	if p != nil {
		return &PluginInfo{
			Name:      p.Name,
			State:     p.State().String(),
			StateCode: int(p.State()),
			Methods:   p.GetRpcMethodsInfo(),
		}, true
	}
	return nil, false
}

// GetLoadedPluginInfo returns a list of all loaded plugins with their RPC method info.
func (m *PluginManager) GetLoadedPluginsInfo() (plugins []*PluginInfo) {
	m.plugins.Range(func(key, value any) bool {
		p := value.(*KernelPlugin)
		plugins = append(plugins, &PluginInfo{
			Name:      p.Name,
			State:     p.State().String(),
			StateCode: int(p.State()),
			Methods:   p.GetRpcMethodsInfo(),
		})
		return true
	})
	return plugins
}

// addPluginSourceWatch 注册插件源码监听，用于 kernel.js 热重载。
func (m *PluginManager) addPluginSourceWatch(name, source string) {
	if m.sourceWatchMode == pluginSourceWatchDisabled {
		return
	}
	path := filepath.Join(m.pluginsDir, name)
	if m.sourceWatchMode == pluginSourceWatchEvents {
		watcher, err := fsnotify.NewWatcher()
		if err != nil {
			logging.LogErrorf("failed to create kernel plugin source file watcher: %s", err)
			return
		}
		go m.receivePluginSourceEvents(watcher)
		if err = watcher.Add(path); err != nil {
			watcher.Close()
			logging.LogErrorf("failed to add kernel plugin source path [%s] to watcher: %s", path, err)
			return
		}
		m.sourceWatchers.Store(name, watcher)
	}
	m.sourceWatch.register(name, filepath.Join(path, "kernel.js"), source)
}

// receivePluginSourceEvents 处理一个插件的源码变更，直到监听器关闭。
func (m *PluginManager) receivePluginSourceEvents(watcher *fsnotify.Watcher) {
	for {
		select {
		case event, ok := <-watcher.Events:
			if !ok {
				return
			}
			m.handlePluginSourceEvent(event)
		case err, ok := <-watcher.Errors:
			if !ok {
				return
			}
			logging.LogErrorf("kernel plugin source file watcher error: %s", err)
		}
	}
}

// removePluginSourceWatch 在插件停止时移除源码监听。每个插件使用单独的监听器并在此关闭，而不是从共用的监听器中移除路径，原因见
// removeStorageWatch。
func (m *PluginManager) removePluginSourceWatch(name string) {
	m.sourceWatch.unregister(name)
	if watcher, ok := m.sourceWatchers.LoadAndDelete(name); ok {
		watcher.(*fsnotify.Watcher).Close()
	}
}

// pollPluginSources 在 macOS 上集中轮询已注册的 kernel.js。
func (m *PluginManager) pollPluginSources(ctx context.Context) {
	ticker := time.NewTicker(pluginSourcePollInterval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			m.sourceWatch.scan()
		}
	}
}
