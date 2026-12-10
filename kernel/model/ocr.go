// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"context"
	"errors"
	"fmt"
	"html"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/88250/lute/ast"
	"github.com/siyuan-note/filelock"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/siyuan/kernel/cache"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/ocr"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/task"
	"github.com/siyuan-note/siyuan/kernel/util"
)

var ocrRegistry = ocr.NewRegistry()
var ocrInit sync.Once
var nativePaddle = &ocr.PaddleProvider{Config: currentPaddleConfig}

func notifyOCRModelsChanged() {
	util.BroadcastByType("main", "ocrChanged", 0, "", nil)
}

// 同步路径相对于 data 目录，仅模型目录变化需要刷新 OCR 选项。
func ocrModelFilesChanged(changes ...[]string) bool {
	for _, paths := range changes {
		for _, value := range paths {
			value = strings.TrimPrefix(strings.ReplaceAll(value, "\\", "/"), "/")
			if value == "ocr/models" || strings.HasPrefix(value, "ocr/models/") {
				return true
			}
		}
	}
	return false
}

// normalizeOCRConfig 按工作空间新旧补全默认值：新工作空间使用内置 PaddleOCR，已有工作空间沿用 Tesseract 自动识别。
func normalizeOCRConfig(value *conf.OCR, confFileExists bool) *conf.OCR {
	missing := nil == value
	if missing {
		value = conf.NewOCR()
	}
	if confFileExists && (missing || "" == value.Provider) {
		value.Provider = string(ocr.Tesseract)
		value.Auto = true
	}
	if "" == value.Model {
		value.Model = "tiny"
	}
	return conf.NormalizeOCR(value)
}

func InitOCR() {
	ocrInit.Do(func() {
		if err := ocrRegistry.Register(ocr.Tesseract, util.TesseractProvider{}); err != nil {
			panic(err)
		}
		if err := ocrRegistry.Register(ocr.PaddleOCR, nativePaddle); err != nil {
			panic(err)
		}
	})
}

func (config *AppConf) GetOCR() conf.OCR {
	config.m.RLock()
	defer config.m.RUnlock()
	if config.OCR.Load() == nil {
		return *conf.NewOCR()
	}
	return *config.OCR.Load()
}

func validateOCRSetting(value *conf.OCR) error {
	switch value.ReasoningEffort {
	case "", "none", "low", "medium", "high", "xhigh", "max":
	default:
		return errors.New("invalid OCR reasoning effort")
	}
	if err := (ocr.Thresholds(value.Thresholds)).Validate(); err != nil {
		return err
	}
	if value.Provider != string(ocr.Tesseract) && value.Provider != string(ocr.PaddleOCR) && value.Provider != "ai" {
		return errors.New("unknown OCR provider")
	}
	if value.Model != "tiny" {
		if len(value.Model) != 64 || strings.Trim(value.Model, "0123456789abcdef") != "" {
			return errors.New("invalid OCR model ID")
		}
	}
	if value.Provider == string(ocr.PaddleOCR) {
		if err := ocr.ValidateModels(ocrModelDirectory(value.Model)); err != nil {
			return err
		}
	}
	if value.Provider == "ai" && value.AIModelID == BuiltinAIModelID {
		if value.Auto && !HasBuiltinAutomaticOCRScope(value.ReasoningEffort) {
			return &BuiltinAICloudError{Reason: "FORBIDDEN"}
		}
		return nil
	}
	previous := Conf.OCR.Load()
	if value.Provider == "ai" && (previous == nil || previous.AIModelID == "" || previous.AIModelID != value.AIModelID) {
		provider, model := getOCRAIModel(*value)
		if provider == nil || model == nil {
			return errors.New(Conf.Language(414))
		}
	}
	return nil
}

func (config *AppConf) SetOCR(value conf.OCR) error {
	previous := config.OCR.Load()
	if value.Provider == "ai" && value.AIModelID != BuiltinAIModelID && (previous == nil || previous.Provider != "ai") {
		value.Auto = false
	}
	_, err := ApplyConfSection("ocr", &value)
	return err
}

func ocrSectionSpec() *SectionSpec[*conf.OCR] {
	spec := newSectionSpec("ocr", &Conf.OCR, conf.NormalizeOCR,
		Reaction[*conf.OCR]{Name: "provider", Changed: func(old, next *conf.OCR) bool { return old.Provider != next.Provider || old.Model != next.Model }, Apply: func(old, next *conf.OCR) { go nativePaddle.Close() }},
		Reaction[*conf.OCR]{Name: "retry", Changed: func(old, next *conf.OCR) bool { return automaticOCRRetryConfig(*old) != automaticOCRRetryConfig(*next) }, Apply: func(old, next *conf.OCR) { ocrRetry.reset() }},
		Reaction[*conf.OCR]{Name: "builtinScope", Changed: func(old, next *conf.OCR) bool {
			return old.Provider == "ai" && old.AIModelID == BuiltinAIModelID && old.Auto &&
				(next.Provider != "ai" || next.AIModelID != BuiltinAIModelID || !next.Auto)
		}, Apply: func(old, next *conf.OCR) {
			if err := RevokeBuiltinAutomaticOCRScope(); err != nil {
				logging.LogWarnf("revoke automatic AI OCR authorization: %s", err)
			}
		}})
	spec.Validate = func(value *conf.OCR) []Issue {
		if err := validateOCRSetting(value); err != nil {
			return []Issue{{Field: "ocr", Severity: "error", Message: err.Error()}}
		}
		return nil
	}
	return spec
}

func ocrModelDirectory(id string) string {
	if id == "tiny" {
		return filepath.Join(util.WorkingDir, "stage", "ocr", "models", id)
	}
	return filepath.Join(util.DataDir, "ocr", "models", id)
}

func currentPaddleConfig() ocr.PaddleConfig {
	value := Conf.GetOCR()
	directory := filepath.Join(util.WorkingDir, "stage", "ocr", "runtime", runtime.GOOS+"-"+runtime.GOARCH)
	filename := "libonnxruntime.so"
	switch runtime.GOOS {
	case "windows":
		filename = "onnxruntime.dll"
	case "darwin":
		filename = "libonnxruntime.dylib"
	}
	result := ocr.PaddleConfig{Directory: ocrModelDirectory(value.Model), Library: filepath.Join(directory, filename), Thresholds: ocr.Thresholds(value.Thresholds)}
	if runtime.GOOS == "linux" && linuxOCRWorker {
		result.Worker = filepath.Join(directory, "siyuan-ocr")
	}
	if runtime.GOOS == "android" {
		result.Library = "libonnxruntime.so"
	}
	return result
}

// IsEncryptedOCRAsset 保留笔记本查询参数并忽略链接片段，不依赖资源已下载或笔记本已解锁。
func IsEncryptedOCRAsset(path string) bool {
	path = strings.SplitN(path, "#", 2)[0]
	_, boxID, err := assetPathAndBox(path, "")
	if err == nil && boxID != "" && IsEncryptedBox(boxID) {
		return true
	}
	absPath, err := GetAssetAbsPathInBox(path, "")
	return err == nil && IsEncryptedAssetPath(absPath)
}

// OCRAsset 与自动任务共用内核识别和存储流程，失败时保留已有结果。
func OCRAsset(ctx context.Context, path string) (string, []map[string]string, error) {
	return ocrAsset(ctx, path, Conf.GetOCR(), false)
}

func OCRAssetLocal(ctx context.Context, path string) (string, []map[string]string, error) {
	value := Conf.GetOCR()
	if value.Provider == "ai" {
		return "", nil, errors.New("a local OCR provider is required")
	}
	return ocrAsset(ctx, path, value, false)
}

func ocrAsset(ctx context.Context, path string, value conf.OCR, automatic bool) (_ string, _ []map[string]string, resultErr error) {
	if value.Provider == "ai" {
		text, err := aiOCRAsset(ctx, path, value, automatic)
		return text, []map[string]string{}, err
	}
	path = strings.SplitN(strings.TrimSpace(path), "#", 2)[0]
	canonical, boxID, err := assetPathAndBox(path, "")
	if err != nil {
		return "", nil, err
	}
	if boxID != "" {
		canonical += "?box=" + url.QueryEscape(boxID)
	}
	request := beginOCRRequest(canonical)
	defer func() { request.finish(value, automatic, resultErr) }()
	InitOCR()
	if IsEncryptedOCRAsset(path) {
		return "", nil, errors.New(Conf.Language(380))
	}
	absPath, err := GetAssetAbsPathInBox(path, "")
	if err != nil {
		return "", nil, err
	}
	if IsEncryptedAssetPath(absPath) {
		return "", nil, errors.New(Conf.Language(380))
	}
	if err = EnsureAssetLocal(absPath); err != nil {
		return "", nil, err
	}
	if value.Provider == string(ocr.Tesseract) {
		if err = util.WaitForTesseractInitContext(ctx); err != nil {
			return "", nil, err
		}
	}
	rows, err := ocrRegistry.Recognize(ctx, ocr.ProviderID(value.Provider), absPath)
	if err != nil {
		return "", nil, err
	}
	text := util.GetOcrJsonText(rows)
	if !request.save(text, value, automatic) {
		return "", nil, context.Canceled
	}
	return text, rows, nil
}

func SetOCRAssetText(path, text string) {
	if IsEncryptedOCRAsset(path) {
		return
	}
	path = util.OCRAssetKey(strings.TrimSpace(path))
	ocrRequests.Lock()
	delete(ocrRequests.active, path)
	util.SetAssetText(path, text)
	clearOCRFailure(path)
	ocrRequests.Unlock()
	indexOCRAssetText(path)
}

func indexOCRAssetText(path string) {
	indexOCRAssetTexts(map[string]bool{path: true}, false)
}

func indexOCRAssetTexts(paths map[string]bool, refreshAll bool) {
	if len(paths) == 0 && !refreshAll {
		return
	}
	documents, err := sql.QueryOCRAssetDocuments(paths, refreshAll)
	if err != nil {
		logging.LogErrorf("query OCR asset documents failed: %s", err)
		return
	}
	for _, document := range documents {
		if IsEncryptedBox(document.Box) {
			continue
		}
		tree, loadErr := LoadTreeByBlockIDInExactBox(document.RootID, document.Box)
		if loadErr != nil {
			logging.LogWarnf("load OCR asset document failed: %s", loadErr)
			continue
		}
		ids := map[string]bool{}
		ast.Walk(tree.Root, func(node *ast.Node, entering bool) ast.WalkStatus {
			if !entering || node.Type != ast.NodeImage {
				return ast.WalkContinue
			}
			destination := node.ChildByType(ast.NodeLinkDest)
			if destination == nil || !refreshAll && !paths[util.OCRAssetKey(destination.TokensStr())] {
				return ast.WalkContinue
			}
			for parent := node.Parent; parent != nil && parent.Type != ast.NodeDocument; parent = parent.Parent {
				if parent.IsBlock() && !ids[parent.ID] {
					ids[parent.ID] = true
					sql.IndexNodeQueue(parent.ID)
				}
			}
			return ast.WalkSkipChildren
		})
	}
}

func OCRAssetsJob() {
	value := Conf.GetOCR()
	if !value.Auto {
		return
	}
	if value.Provider == string(ocr.Tesseract) {
		util.WaitForTesseractInit()
	}
	if !OCRProviderAvailable(value.Provider) {
		return
	}
	task.AppendTaskWithTimeout(task.OCRImage, automaticOCRTimeout(value), autoOCRAssets)
}

var ocrRetry automaticOCRRetryCache

func automaticOCRAssets(ctx context.Context, provider string) map[string]*cache.Asset {
	matchName := util.IsTesseractExtractable
	if provider == "ai" {
		matchName = isAIOCRPath
	}
	scan := func(root string) map[string]*cache.Asset {
		assets, err := cache.ScanAssets(ctx, root, matchName)
		if err != nil && ctx.Err() == nil && !os.IsNotExist(err) {
			logging.LogWarnf("scan automatic OCR assets [%s] failed: %s", root, err)
		}
		return assets
	}

	var assets map[string]*cache.Asset
	if util.IsMobileContainer() {
		assets = scan(util.GetDataAssetsAbsPath())
	} else {
		assets = cache.FilterAssets(func(path string, _ *cache.Asset) bool { return matchName(path) })
	}
	entries, err := os.ReadDir(util.DataDir)
	if err != nil {
		logging.LogWarnf("list notebooks for automatic OCR failed: %s", err)
		return assets
	}
	for _, entry := range entries {
		if ctx.Err() != nil {
			break
		}
		boxID := entry.Name()
		if !entry.IsDir() || !ast.IsNodeIDPattern(boxID) {
			continue
		}
		root := filepath.Join(util.DataDir, boxID, "assets")
		if !filelock.IsExist(root) || !filelock.IsExist(filepath.Join(util.DataDir, boxID, ".siyuan", "conf.json")) || IsEncryptedBox(boxID) {
			continue
		}
		// 普通笔记本图片使用不带 box 参数的链接，与手动识别及全文索引使用同一个资源键。
		for path, asset := range scan(root) {
			if _, exists := assets[path]; !exists {
				assets[path] = asset
			}
		}
	}
	return assets
}

func autoOCRAssets() {
	defer logging.Recover()
	value := Conf.GetOCR()
	if !value.Auto || !OCRProviderAvailable(value.Provider) {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), automaticOCRTimeout(value))
	defer cancel()
	assets := automaticOCRAssets(ctx, value.Provider)
	if ctx.Err() != nil {
		return
	}
	generation := ocrRetry.prepare(value, assets)
	limit := 7
	if value.Provider == "ai" {
		limit = 1
	}
	processed := 0
	for _, asset := range assets {
		if ctx.Err() != nil || processed >= limit || !automaticOCRMatches(value) {
			break
		}
		if util.ExistsAssetText(asset.Path) {
			continue
		}
		absPath, err := GetAssetAbsPathInBox(asset.Path, "")
		if err != nil || IsEncryptedAssetPath(absPath) {
			continue
		}
		if util.BoxIDFromDataPath(absPath) != "" {
			relativePath, err := filepath.Rel(util.DataDir, absPath)
			if err != nil {
				continue
			}
			if _, _, err = ResolveDataAssetPath(relativePath); err != nil {
				continue
			}
		}
		info, err := os.Stat(absPath)
		if err != nil {
			continue
		}
		// 资源索引的更新时间只有秒精度，额外比较文件大小和纳秒时间以识别同秒替换。
		version := automaticOCRAssetVersion{Modified: info.ModTime().UnixNano(), Size: info.Size()}
		if !ocrRetry.ready(generation, asset, version, time.Now()) {
			continue
		}
		processed++
		if _, _, err = ocrAsset(ctx, asset.Path, value, true); err != nil {
			if ocrRetry.record(generation, asset, version, err, time.Now()) && !errors.Is(err, ocr.ErrUnsupportedImage) {
				logging.LogWarnf("automatic OCR [provider=%s, path=%s] failed: %s", value.Provider, asset.Path, err)
				if value.Provider == "ai" && automaticOCRProviderFailure(err) {
					provider, _ := getOCRAIModel(value)
					if provider != nil {
						name := provider.DisplayName
						if name == "" {
							name = provider.ID
						}
						util.PushErrMsg(html.EscapeString(fmt.Sprintf(Conf.Language(466), name, err)), 0)
					}
				}
			}
		} else {
			ocrRetry.record(generation, asset, version, nil, time.Now())
		}
	}
	if _, err := DeferredSyncAssets(); err != nil {
		logging.LogWarnf("skip OCR text cleanup: %s", err)
	} else {
		util.CleanNotExistAssetsTexts(func(path string) bool {
			_, err := GetAssetAbsPathInBox(strings.SplitN(path, "#", 2)[0], "")
			return err == nil
		})
	}
	util.NodeOCRQueueLock.Lock()
	for _, id := range util.NodeOCRQueue {
		sql.IndexNodeQueue(id)
	}
	util.NodeOCRQueue = nil
	util.NodeOCRQueueLock.Unlock()
}

func OCRModels() []string {
	result := []string{"tiny"}
	entries, _ := os.ReadDir(filepath.Join(util.DataDir, "ocr", "models"))
	for _, entry := range entries {
		id := entry.Name()
		if entry.IsDir() && len(id) == 64 && strings.Trim(id, "0123456789abcdef") == "" && ocr.ValidateModels(ocrModelDirectory(id)) == nil {
			result = append(result, id)
		}
	}
	return result
}

func OCRProviderAvailable(id string) bool {
	if id == "ai" {
		value := Conf.GetOCR()
		if value.Provider != "ai" {
			return len(OCRAIModels()) > 0
		}
		if value.AIModelID == BuiltinAIModelID {
			return value.Auto && HasBuiltinAutomaticOCRScope(value.ReasoningEffort)
		}
		provider, model := getOCRAIModel(value)
		return provider != nil && model != nil
	}
	InitOCR()
	return ocrRegistry.Available(ocr.ProviderID(id))
}

func automaticOCRTimeout(value conf.OCR) time.Duration {
	if value.Provider == "ai" {
		return 2 * time.Minute
	}
	return 30 * time.Second
}

func automaticOCRMatches(value conf.OCR) bool {
	current := Conf.GetOCR()
	return current.Auto && current.Provider == value.Provider && current.Model == value.Model && current.AIModelID == value.AIModelID && current.ReasoningEffort == value.ReasoningEffort
}

// 自动识别仅提交仍为空的结果，关闭自动识别、切换配置或手动编辑后丢弃在途响应。
func canSaveAutomaticOCR(value conf.OCR, path string) bool {
	return automaticOCRMatches(value) && OCRProviderAvailable(value.Provider) && !util.ExistsAssetText(path)
}

func FlushAssetsTextsJob() { util.SaveAssetsTexts() }
