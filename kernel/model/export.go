// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"bytes"
	"context"
	"encoding/csv"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/88250/go-humanize"
	"github.com/88250/gulu"
	"github.com/88250/lute/ast"
	"github.com/88250/lute/editor"
	"github.com/88250/lute/html"
	"github.com/88250/lute/lex"
	"github.com/88250/lute/parse"
	"github.com/88250/lute/render"
	"github.com/emirpasic/gods/sets/hashset"
	"github.com/emirpasic/gods/stacks/linkedliststack"
	"github.com/imroc/req/v3"
	shellquote "github.com/kballard/go-shellquote"
	"github.com/pdfcpu/pdfcpu/pkg/api"
	"github.com/pdfcpu/pdfcpu/pkg/font"
	"github.com/pdfcpu/pdfcpu/pkg/pdfcpu"
	"github.com/pdfcpu/pdfcpu/pkg/pdfcpu/model"
	"github.com/pdfcpu/pdfcpu/pkg/pdfcpu/types"
	"github.com/siyuan-note/filelock"
	"github.com/siyuan-note/httpclient"
	"github.com/siyuan-note/logging"
	"github.com/siyuan-note/riff"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/conf"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	flashcardv2 "github.com/siyuan-note/siyuan/kernel/flashcard"
	"github.com/siyuan-note/siyuan/kernel/sql"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

// .sy.zip stores the block links in riff format so older versions can still import an exported quick card.
func addExportSYFlashcards(deck *riff.Deck, trees map[string]*parse.Tree) error {
	ctx := context.Background()
	status, err := GetFlashcardV2MigrationStatus(ctx)
	if err != nil {
		return err
	}
	if status.State != flashcardv2.MigrationStateActive {
		for _, tree := range trees {
			for _, card := range getTreeFlashcards(tree.ID) {
				deck.AddCard(card.ID(), card.BlockID())
			}
		}
		return nil
	}
	store, err := requireFlashcardV2Store(ctx, false)
	if err != nil {
		return err
	}
	var blockIDs []string
	for _, tree := range trees {
		ast.Walk(tree.Root, func(node *ast.Node, entering bool) ast.WalkStatus {
			if entering && node.IsBlock() && node.ID != "" {
				blockIDs = append(blockIDs, node.ID)
			}
			return ast.WalkContinue
		})
	}
	exportedIDs, err := store.Projection().ExportableQuickCardBlockIDs(ctx, blockIDs)
	if err != nil {
		return err
	}
	for _, blockID := range exportedIDs {
		deck.AddCard(blockID, blockID)
	}
	return nil
}

func getExportBlockTree(id string) *treenode.BlockTree {
	if bt := treenode.GetBlockTree(id); bt != nil {
		return bt
	}
	for _, boxID := range treenode.GetOpenedEncryptedBoxIDs() {
		if bt := treenode.GetBlockTreeInBox(id, boxID); bt != nil {
			return bt
		}
	}
	return nil
}

func getExportBlockTreeInBox(id, boxID string) *treenode.BlockTree {
	if boxID == "" {
		return getExportBlockTree(id)
	}
	return treenode.GetBlockTreeInExactBox(id, boxID)
}

func getExportBlockTrees(ids []string) (ret []*treenode.BlockTree) {
	for _, id := range ids {
		if bt := getExportBlockTree(id); bt != nil {
			ret = append(ret, bt)
		}
	}
	return
}

func ExportCodeBlock(blockID string) (filePath string, err error) {
	// Supports exporting a code block as a file https://github.com/siyuan-note/siyuan/pull/16774

	err = withExportReadLockByBlockID(blockID, func() error {
		tree, _ := LoadTreeByBlockID(blockID)
		if nil == tree {
			return ErrBlockNotFound
		}

		node := treenode.GetNodeInTree(tree, blockID)
		if nil == node {
			return ErrBlockNotFound
		}

		if ast.NodeCodeBlock != node.Type {
			return errors.New("not a code block")
		}

		code := node.ChildByType(ast.NodeCodeBlockCode)
		if nil == code {
			return errors.New("code block has no code node")
		}

		name := treenode.ReadDocumentTitle(tree.Root).Text + "-" + util.CurrentTimeSecondsStr() + ".txt"
		name = util.FilterFileName(name)
		exportFolder := filepath.Join(util.TempDir, "export")
		// 加密笔记本的导出归入 boxID 子目录，确保 LockBox 清理和服务端校验锁定状态
		if IsEncryptedBox(tree.Box) {
			exportFolder = filepath.Join(exportFolder, tree.Box)
		}
		exportFolder = filepath.Join(exportFolder, "code")
		if mkdirErr := os.MkdirAll(exportFolder, 0755); mkdirErr != nil {
			return mkdirErr
		}

		code.Tokens = bytes.ReplaceAll(code.Tokens, []byte(editor.Zwj+"```"), []byte("```"))

		writePath := filepath.Join(exportFolder, name)
		if writeErr := util.WriteUserFile(writePath, code.Tokens); writeErr != nil {
			return writeErr
		}

		// 加密笔记本的导出须注册托管 token，否则服务端守卫拒绝下载
		if IsEncryptedBox(tree.Box) {
			filePath = "/export/" + registerManagedEncryptedExport(tree.Box, "code", writePath)
		} else {
			filePath = "/export/code/" + url.PathEscape(name)
		}
		return nil
	})
	return
}

func getAttrViewCSVRenderedValue(table *av.Table, value *av.Value) (ret string, ok bool) {
	if nil == table || nil == value {
		return
	}
	column := table.GetColumn(value.KeyID)
	if nil == column || "" == strings.TrimSpace(column.RenderTemplate) {
		return
	}
	return value.RenderedContent, true
}

func ExportAv2CSV(avID, blockID string) (zipPath string, err error) {
	if err = prepareExportBlockAssets(blockID, false); err != nil {
		return
	}
	// Database block supports export as CSV https://github.com/siyuan-note/siyuan/issues/10072

	err = withExportReadLockByBlockID(blockID, func() error {
		bt := getExportBlockTree(blockID)
		if nil == bt {
			return ErrBlockNotFound
		}
		node, _, nodeErr := getNodeByBlockID(nil, blockID)
		if nil != nodeErr {
			return nodeErr
		}
		if nil == node || ast.NodeAttributeView != node.Type || node.AttributeViewID != avID {
			return av.ErrAttributeViewNotFound
		}

		avBoxID := ""
		if IsEncryptedBox(bt.BoxID) {
			avBoxID = bt.BoxID
			av.SetAVBoxID(avID, avBoxID)
		}

		attrView, parseErr := av.ParseAttributeViewInBox(avID, avBoxID)
		err = parseErr
		if err != nil {
			return err
		}

		viewID := node.IALAttr(av.NodeAttrView)
		view, viewErr := resolveAttributeViewView(attrView, viewID, "", "")
		if viewErr != nil {
			return viewErr
		}

		name := util.FilterFileName(getAttrViewName(attrView))
		renderContext := sql.NewAttributeViewRenderContext()
		renderContext.ReadGlobalAttributes = true
		table := getAttrViewTable(attrView, view, "", renderContext)
		if renderContext.GlobalAttributeError != nil {
			return renderContext.GlobalAttributeError
		}

		// 遵循视图过滤和排序规则 Use filtering and sorting of current view settings when exporting database blocks https://github.com/siyuan-note/siyuan/issues/10474
		cachedAttrViews := map[string]*av.AttributeView{}
		rollupFurtherCollections := sql.GetFurtherCollectionsWithContext(attrView, cachedAttrViews, renderContext)
		if renderContext.GlobalAttributeError != nil {
			return renderContext.GlobalAttributeError
		}
		filterContext, contextErr := resolveAttributeViewFilterContext(attrView, view, blockID)
		if nil != contextErr {
			return contextErr
		}
		av.FilterWithContext(table, attrView, rollupFurtherCollections, cachedAttrViews, filterContext)
		av.Sort(table, attrView)

		exportFolder := filepath.Join(util.TempDir, "export")
		// 加密笔记本的导出归入 boxID 子目录，确保 LockBox 清理和服务端校验锁定状态
		if avBoxID != "" {
			exportFolder = filepath.Join(exportFolder, avBoxID)
		}
		exportFolder = filepath.Join(exportFolder, "csv", name)
		if mkdirErr := os.MkdirAll(exportFolder, 0755); mkdirErr != nil {
			return mkdirErr
		}
		csvPath := filepath.Join(exportFolder, name+".csv")

		f, openErr := os.OpenFile(csvPath, os.O_RDWR|os.O_CREATE|os.O_TRUNC, 0644)
		if openErr != nil {
			return openErr
		}

		if _, err = f.WriteString("\xEF\xBB\xBF"); err != nil { // 写入 UTF-8 BOM，避免使用 Microsoft Excel 打开乱码
			f.Close()
			return err
		}

		writer := csv.NewWriter(f)
		var header []string
		for _, col := range table.Columns {
			header = append(header, col.Name)
		}
		if err = writer.Write(header); err != nil {
			f.Close()
			return err
		}

		var assets []string
		rowNum := 1
		for _, row := range table.Rows {
			var rowVal []string
			for _, cell := range row.Cells {
				var val string
				if nil != cell.Value {
					if rendered, ok := getAttrViewCSVRenderedValue(table, cell.Value); ok {
						rowVal = append(rowVal, rendered)
						continue
					}
					if av.KeyTypeDate == cell.Value.Type {
						if nil != cell.Value.Date {
							key, _ := attrView.GetKey(cell.Value.KeyID)
							if nil != key {
								cell.Value.Date.FormatDate(key.DateFormat)
							}
						}
					} else if av.KeyTypeCreated == cell.Value.Type {
						if nil != cell.Value.Created {
							key, _ := attrView.GetKey(cell.Value.KeyID)
							isNotTime := false
							if nil != key && nil != key.Created {
								isNotTime = !key.Created.IncludeTime
							}

							if nil != key {
								cell.Value.Created.FormatDate(key.DateFormat, isNotTime)
							}
						}
					} else if av.KeyTypeUpdated == cell.Value.Type {
						if nil != cell.Value.Updated {
							key, _ := attrView.GetKey(cell.Value.KeyID)
							isNotTime := false
							if nil != key && nil != key.Updated {
								isNotTime = !key.Updated.IncludeTime
							}

							if nil != key {
								cell.Value.Updated.FormatDate(key.DateFormat, isNotTime)
							}
						}
					} else if av.KeyTypeMAsset == cell.Value.Type {
						if nil != cell.Value.MAsset {
							buf := &bytes.Buffer{}
							for _, a := range cell.Value.MAsset {
								if av.AssetTypeImage == a.Type {
									buf.WriteString("![")
									buf.WriteString(a.Name)
									buf.WriteString("](")
									buf.WriteString(a.Content)
									buf.WriteString(") ")
									if util.IsAssetLinkDest([]byte(a.Content), true) {
										assets = append(assets, a.Content)
									}
								} else if av.AssetTypeFile == a.Type {
									buf.WriteString("[")
									buf.WriteString(a.Name)
									buf.WriteString("](")
									buf.WriteString(a.Content)
									buf.WriteString(") ")
									if util.IsAssetLinkDest([]byte(a.Content), true) {
										assets = append(assets, a.Content)
									}
								} else {
									buf.WriteString(a.Content)
									buf.WriteString(" ")
								}
							}
							val = strings.TrimSpace(buf.String())
						}
					} else if av.KeyTypeLineNumber == cell.Value.Type {
						val = strconv.Itoa(rowNum)
					} else if av.KeyTypeRollup == cell.Value.Type {
						for _, content := range cell.Value.Rollup.Contents {
							if av.KeyTypeMAsset == content.Type {
								buf := &bytes.Buffer{}
								for _, a := range content.MAsset {
									if av.AssetTypeImage == a.Type {
										buf.WriteString("![")
										buf.WriteString(a.Name)
										buf.WriteString("](")
										buf.WriteString(a.Content)
										buf.WriteString(") ")
										if util.IsAssetLinkDest([]byte(a.Content), true) {
											assets = append(assets, a.Content)
										}
									} else if av.AssetTypeFile == a.Type {
										buf.WriteString("[")
										buf.WriteString(a.Name)
										buf.WriteString("](")
										buf.WriteString(a.Content)
										buf.WriteString(") ")
										if util.IsAssetLinkDest([]byte(a.Content), true) {
											assets = append(assets, a.Content)
										}
									} else {
										buf.WriteString(a.Content)
										buf.WriteString(" ")
									}
								}
								val = strings.TrimSpace(buf.String())
							}
						}
					}

					if "" == val {
						val = cell.Value.String(true)
					}
				}

				rowVal = append(rowVal, val)
			}
			if err = writer.Write(rowVal); err != nil {
				logging.LogErrorf("write csv row [%s] failed: %s", rowVal, err)
				f.Close()
				return err
			}
			rowNum++
		}
		writer.Flush()

		for _, asset := range assets {
			srcAbsPath, getErr := GetAssetAbsPathInBox(asset, avBoxID)
			if getErr != nil {
				logging.LogWarnf("resolve path of asset [%s] failed: %s", asset, getErr)
				continue
			}
			targetAbsPath := filepath.Join(exportFolder, AssetPathWithoutQuery(asset))
			if copyErr := copyAssetDecryptIfEncrypted(srcAbsPath, targetAbsPath); copyErr != nil {
				logging.LogWarnf("copy asset from [%s] to [%s] failed: %s", srcAbsPath, targetAbsPath, copyErr)
				f.Close()
				return copyErr
			}
		}

		absZipPath := exportFolder + ".db.zip"
		zip, createErr := gulu.Zip.Create(absZipPath)
		if createErr != nil {
			f.Close()
			return createErr
		}

		if err = zip.AddDirectory("", exportFolder); err != nil {
			f.Close()
			return err
		}

		if err = zip.Close(); err != nil {
			f.Close()
			return err
		}

		f.Close()
		os.RemoveAll(exportFolder)

		// 加密笔记本的导出须注册托管 token，否则服务端守卫拒绝下载
		if avBoxID != "" {
			zipPath = "/export/" + registerManagedEncryptedExport(avBoxID, "csv", absZipPath)
		} else {
			zipPath = "/export/csv/" + url.PathEscape(filepath.Base(absZipPath))
		}
		return nil
	})
	return
}

func Export2Liandi(id string) (err error) {
	if err = prepareExportBlockAssets(id, false); err != nil {
		return
	}
	err = withExportReadLockByBlockID(id, func() error {
		tree, loadErr := LoadTreeByBlockID(id)
		if loadErr != nil {
			logging.LogErrorf("load tree by block id [%s] failed: %s", id, loadErr)
			return loadErr
		}

		if IsUserGuide(tree.Box) {
			// Doc in the user guide no longer supports one-click sending to the community https://github.com/siyuan-note/siyuan/issues/8388
			return errors.New(Conf.Language(204))
		}

		assets := getAssetsLinkDests(tree.Root, false)
		embedAssets := getQueryEmbedNodesAssetsLinkDests(tree.Root)
		assets = append(assets, embedAssets...)
		assets = gulu.Str.RemoveDuplicatedElem(assets)
		_, err = uploadAssets2Cloud(assets, bizTypeExport2Liandi, false)
		if err != nil {
			return err
		}

		msgId := util.PushMsg(Conf.Language(182), 15000)
		defer util.PushClearMsg(msgId)

		// 判断帖子是否已经存在，存在则使用更新接口
		const liandiArticleIdAttrName = "custom-liandi-articleid"
		const liandiArticleIdAttrNameOld = "custom-liandi-articleId" // 兼容旧属性名
		foundArticle := false
		// 优先使用新属性名，如果不存在则尝试旧属性名
		articleId := tree.Root.IALAttr(liandiArticleIdAttrName)
		if "" == articleId {
			articleId = tree.Root.IALAttr(liandiArticleIdAttrNameOld)
		}
		if "" != articleId {
			result := gulu.Ret.NewResult()
			request := httpclient.NewCloudRequest30s()
			resp, getErr := request.
				SetSuccessResult(result).
				SetCookies(&http.Cookie{Name: "symphony", Value: Conf.GetUser().UserToken}).
				Get(util.GetCloudAccountServer() + "/api/v2/article/update/" + articleId)
			if nil != getErr {
				logging.LogErrorf("get liandi article info failed: %s", getErr)
				return getErr
			}

			switch resp.StatusCode {
			case 200:
				if 0 == result.Code {
					foundArticle = true
				} else if 1 == result.Code {
					foundArticle = false
				}
			case 404:
				foundArticle = false
			default:
				return fmt.Errorf("get liandi article info failed [sc=%d]", resp.StatusCode)
			}
		}

		apiURL := util.GetCloudAccountServer() + "/api/v2/article"
		if foundArticle {
			apiURL += "/" + articleId
		}

		title := treenode.ReadDocumentTitle(tree.Root).Text
		tags := tree.Root.IALAttr("tags")
		content := exportMarkdownContent0(id, tree, markdownExportOptions{
			Config: conf.Export{
				BlockRefMode:          3,
				BlockEmbedMode:        1,
				FileAnnotationRefMode: 1,
				TagOpenMarker:         "#",
				TagCloseMarker:        "#",
				BlockRefTextLeft:      "",
				BlockRefTextRight:     "",
				AddTitle:              false,
				InlineMemo:            false,
			},
			CloudAssetsBase:            util.GetCloudForumAssetsServer() + time.Now().Format("2006/01") + "/siyuan/" + Conf.GetUser().UserId + "/",
			AssetsDestSpace2Underscore: true,
			AdjustHeadingLevel:         false,
			ImgTag:                     false,
			Ext:                        ".md",
			DefBlockIDs:                nil,
			References:                 nil,
			FillCSSVar:                 false,
			BoxPaths:                   nil,
			AVPublishFilter:            nil,
		})
		result := gulu.Ret.NewResult()
		request := httpclient.NewCloudRequest30s()
		request = request.
			SetSuccessResult(result).
			SetCookies(&http.Cookie{Name: "symphony", Value: Conf.GetUser().UserToken}).
			SetBody(map[string]any{
				"articleTitle":   title,
				"articleTags":    tags,
				"articleContent": content})
		var resp *req.Response
		var sendErr error
		if foundArticle {
			resp, sendErr = request.Put(apiURL)
		} else {
			resp, sendErr = request.Post(apiURL)
		}
		if nil != sendErr {
			logging.LogErrorf("send article to liandi failed: %s", sendErr)
			return sendErr
		}
		if 200 != resp.StatusCode {
			msg := fmt.Sprintf("send article to liandi failed [sc=%d]", resp.StatusCode)
			logging.LogError(msg)
			return errors.New(msg)
		}

		if 0 != result.Code {
			msg := fmt.Sprintf("send article to liandi failed [code=%d, msg=%s]", result.Code, result.Msg)
			logging.LogError(msg)
			util.PushClearMsg(msgId)
			return errors.New(result.Msg)
		}

		if !foundArticle {
			articleId = result.Data.(string)
			tree, _ = LoadTreeByBlockID(id) // 这里必须重新加载，因为前面导出时已经修改了树结构
			tree.Root.SetIALAttr(liandiArticleIdAttrName, articleId)
			if err = writeTreeUpsertQueue(tree); err != nil {
				return err
			}
		}

		util.PushMsg(fmt.Sprintf(Conf.Language(181), util.GetCloudAccountServer()+"/article/"+articleId), 7000)
		return nil
	})
	return
}

func ExportSystemLog() (zipPath string) {
	exportFolder := filepath.Join(util.TempDir, "export", "system-log")
	os.RemoveAll(exportFolder)
	if err := os.MkdirAll(exportFolder, 0755); err != nil {
		logging.LogErrorf("create export temp folder failed: %s", err)
		return
	}

	if err := writeSystemGoroutineLog(exportFolder); err != nil {
		logging.LogErrorf("export goroutine log failed: %s", err)
	}
	for _, name := range []string{util.OperationStallLogName, util.KernelCrashLogName} {
		source := filepath.Join(util.TempDir, name)
		if info, err := os.Lstat(source); err == nil && info.Mode().IsRegular() {
			copyOptionalSystemLog(source, filepath.Join(exportFolder, name), 0)
		}
	}

	appLog := filepath.Join(util.HomeDir, ".config", "siyuan", "app.log")
	if gulu.File.IsExist(appLog) {
		to := filepath.Join(exportFolder, "app.log")
		if err := util.CopyUserFile(appLog, to); err != nil {
			logging.LogErrorf("copy app log from [%s] to [%s] failed: %s", err, appLog, to)
		}
	}

	kernelLog := filepath.Join(util.HomeDir, ".config", "siyuan", "kernel.log")
	if gulu.File.IsExist(kernelLog) {
		to := filepath.Join(exportFolder, "kernel.log")
		if err := util.CopyUserFile(kernelLog, to); err != nil {
			logging.LogErrorf("copy kernel log from [%s] to [%s] failed: %s", err, kernelLog, to)
		}
	}

	siyuanLog := filepath.Join(util.TempDir, "siyuan.log")
	if gulu.File.IsExist(siyuanLog) {
		to := filepath.Join(exportFolder, "siyuan.log")
		if err := util.CopyUserFile(siyuanLog, to); err != nil {
			logging.LogErrorf("copy kernel log from [%s] to [%s] failed: %s", err, siyuanLog, to)
		}
	}

	mobileLog := filepath.Join(util.TempDir, "mobile.log")
	if gulu.File.IsExist(mobileLog) {
		to := filepath.Join(exportFolder, "mobile.log")
		if err := util.CopyUserFile(mobileLog, to); err != nil {
			logging.LogErrorf("copy mobile log from [%s] to [%s] failed: %s", err, mobileLog, to)
		}
	}

	collectOptionalSystemLogs(filepath.Join(util.HomeDir, ".config", "siyuan"),
		util.SystemTempDir, exportFolder, gulu.OS.IsWindows())

	zipPath = exportFolder + ".zip"
	zip, err := gulu.Zip.Create(zipPath)
	if err != nil {
		logging.LogErrorf("create export log zip [%s] failed: %s", exportFolder, err)
		return ""
	}

	if err = zip.AddDirectory("log", exportFolder); err != nil {
		logging.LogErrorf("create export log zip [%s] failed: %s", exportFolder, err)
		return ""
	}

	if err = zip.Close(); err != nil {
		logging.LogErrorf("close export log zip failed: %s", err)
	}

	os.RemoveAll(exportFolder)
	zipPath = "/export/" + url.PathEscape(filepath.Base(zipPath))
	return
}

// withExportReadLockByBlockID 由 blockID 反查 boxID，若属于加密笔记本则全程持读锁执行 fn。
// 持锁期间 LockBox（自动锁定）会阻塞等待，避免操作中途清 DEK/删导出目录导致部分明文写出。
// 准入租约先于读锁取得，确保嵌套资源读取期间不会出现等待中的写锁。
func withExportReadLockByBlockID(id string, fn func() error) error {
	bt := getExportBlockTree(id)
	if nil == bt || !IsEncryptedBox(bt.BoxID) {
		return fn()
	}
	if !IsBoxUnlocked(bt.BoxID) {
		return errors.New(Conf.Language(314))
	}
	if err := AcquireEncryptedBoxOperation(bt.BoxID); err != nil {
		return errors.New(Conf.Language(314))
	}
	defer ReleaseEncryptedBoxOperation(bt.BoxID)
	HoldBoxReadLock(bt.BoxID)
	defer ReleaseBoxReadLock(bt.BoxID)
	dek, dekErr := GetDEKIfUnlocked(bt.BoxID)
	if dekErr != nil {
		return errors.New(Conf.Language(314))
	}
	clear(dek)
	return fn()
}

func ExportNotebookSY(id string) (zipPath string) {
	// 加密笔记本必须已解锁才能导出（DEK 在内存才能读 .sy/assets/AV 明文）
	if IsEncryptedBox(id) && !IsBoxUnlocked(id) {
		logging.LogErrorf("export encrypted notebook [%s] failed: locked", id)
		return
	}
	zipPath = exportBoxSYZip(id, resolveExportOptions(nil))
	return
}

// ExportNotebooksSY 将多个笔记本打包到同一个可批量导入的 .sy.zip 中。
func ExportNotebooksSY(ids []string) (zipPath string) {
	return exportNotebooksSYBundle(ids)
}

func exportNotebooksBaseName(boxes []*Box) string {
	if len(boxes) < 1 {
		return "notebooks"
	}
	name := exportDocumentFileName(boxes[0].Name, boxes[0].ID)
	if len(boxes) > 1 {
		name += "-" + strconv.Itoa(len(boxes))
	}
	return name
}

func ExportSYs(ids []string) (zipPath string) {
	if len(ids) == 0 {
		return
	}
	block := getExportBlockTree(ids[0])
	if block == nil {
		return
	}
	if IsEncryptedBox(block.BoxID) && !IsBoxUnlocked(block.BoxID) {
		logging.LogErrorf("export encrypted doc [%s] failed: box [%s] locked", ids[0], block.BoxID)
		return
	}
	box := Conf.Box(block.BoxID)
	baseFolderName := documentTitleText(block.BoxID, block.RootID)
	if "." == baseFolderName {
		baseFolderName = path.Base(block.Path)
	}

	var docPaths []string
	bts := getExportBlockTrees(ids)
	for _, bt := range bts {
		docPaths = append(docPaths, bt.Path)

		if Conf.Export.Load().IncludeSubDocs {
			listPath := strings.TrimSuffix(bt.Path, ".sy")
			if IsBoxDoc(bt.BoxID, bt.RootID) {
				listPath = "/"
			}
			docFiles := box.ListFiles(listPath)
			for _, docFile := range docFiles {
				if docFile.path == bt.Path {
					continue
				}
				docPaths = append(docPaths, docFile.path)
			}
		}
	}
	zipPath = exportSYZip(block.BoxID, path.Dir(block.Path), baseFolderName, docPaths, false)
	return
}

func ExportDataInFolder(exportFolder string) (name string, err error) {
	if err = EnsureAllSyncAssets(); err != nil {
		return
	}
	util.PushEndlessProgress(Conf.Language(65))
	defer util.ClearPushProgress(100)

	data := filepath.Join(util.WorkspaceDir, "data")
	if util.ContainerStd == util.Container {
		// 桌面端检查磁盘可用空间

		dataSize, sizeErr := util.SizeOfDirectory(data)
		if sizeErr != nil {
			logging.LogErrorf("get size of data dir [%s] failed: %s", data, sizeErr)
			err = sizeErr
			return
		}

		_, _, tempExportFree := util.GetDiskUsage(util.TempDir)
		if int64(tempExportFree) < dataSize*2 { // 压缩 zip 文件时需要 data 的两倍空间
			err = fmt.Errorf(Conf.Language(242), humanize.BytesCustomCeil(tempExportFree, 2), humanize.BytesCustomCeil(uint64(dataSize)*2, 2))
			return
		}

		_, _, targetExportFree := util.GetDiskUsage(exportFolder)
		if int64(targetExportFree) < dataSize { // 复制 zip 最多需要 data 一样的空间
			err = fmt.Errorf(Conf.Language(242), humanize.BytesCustomCeil(targetExportFree, 2), humanize.BytesCustomCeil(uint64(dataSize), 2))
			return
		}
	}

	zipPath, err := ExportData()
	if err != nil {
		return
	}
	name = filepath.Base(zipPath)
	name, err = url.PathUnescape(name)
	if err != nil {
		logging.LogErrorf("url unescape [%s] failed: %s", name, err)
		return
	}

	util.PushEndlessProgress(Conf.Language(65))
	defer util.ClearPushProgress(100)

	targetZipPath := filepath.Join(exportFolder, name)
	zipAbsPath := filepath.Join(util.TempDir, "export", name)
	err = util.CopyUserFile(zipAbsPath, targetZipPath)
	if err != nil {
		logging.LogErrorf("copy export zip from [%s] to [%s] failed: %s", zipAbsPath, targetZipPath, err)
		return
	}
	if removeErr := os.Remove(zipAbsPath); nil != removeErr {
		logging.LogErrorf("remove export zip failed: %s", removeErr)
	}
	return
}

func ExportData() (zipPath string, err error) {
	util.PushEndlessProgress(Conf.Language(65))
	defer util.ClearPushProgress(100)

	name := util.FilterFileName(util.WorkspaceName) + "-" + util.CurrentTimeSecondsStr()
	exportFolder := filepath.Join(util.TempDir, "export", name)
	zipPath, err = exportData(exportFolder)
	if err != nil {
		return
	}
	zipPath = "/export/" + url.PathEscape(filepath.Base(zipPath))
	return
}

func exportData(exportFolder string) (zipPath string, err error) {
	FlushTxQueue()
	if err = recoverSortConfAppends(); err != nil {
		return
	}
	if err = EnsureAllSyncAssets(); err != nil {
		return
	}

	logging.LogInfof("exporting data...")

	baseFolderName := "data-" + util.CurrentTimeSecondsStr()
	if err = os.MkdirAll(exportFolder, 0755); err != nil {
		logging.LogErrorf("create export temp folder failed: %s", err)
		return
	}

	data := filepath.Join(util.WorkspaceDir, "data")
	if err = util.CopyUserFile(data, exportFolder); err != nil {
		logging.LogErrorf("copy data dir from [%s] to [%s] failed: %s", data, baseFolderName, err)
		err = fmt.Errorf(Conf.Language(14), err.Error())
		return
	}

	// 只读工作空间或尚未完成迁移时，导出副本中也不能包含旧版本机状态。
	legacy, err := legacyLocalStateFiles(exportFolder)
	if err != nil {
		return "", err
	}
	for _, file := range legacy {
		if err = os.Remove(file); err != nil {
			return "", err
		}
	}

	zipPath = exportFolder + ".zip"
	zip, err := gulu.Zip.Create(zipPath)
	if err != nil {
		logging.LogErrorf("create export data zip [%s] failed: %s", exportFolder, err)
		return
	}

	zipCallback := func(filename string) {
		util.PushEndlessProgress(Conf.language(65) + " " + fmt.Sprintf(Conf.language(253), filename))
	}

	if err = zip.AddDirectory(baseFolderName, exportFolder, zipCallback); err != nil {
		logging.LogErrorf("create export data zip [%s] failed: %s", exportFolder, err)
		return
	}

	if err = zip.Close(); err != nil {
		logging.LogErrorf("close export data zip failed: %s", err)
	}

	os.RemoveAll(exportFolder)
	logging.LogInfof("export data done [%s]", zipPath)
	return
}

func ExportResources(resourcePaths []string, mainName string) (exportFilePath string, err error) {
	FlushTxQueue()

	encryptedBoxID, detectErr := exportResourcesEncryptedBox(resourcePaths)
	if detectErr != nil {
		return "", detectErr
	}
	if encryptedBoxID != "" && !IsBoxUnlocked(encryptedBoxID) {
		return "", errors.New(Conf.Language(314))
	}
	for _, resourcePath := range resourcePaths {
		source := filepath.Join(util.WorkspaceDir, resourcePath)
		if gulu.File.IsSubPath(util.DataDir, source) {
			if err = EnsureAssetPrefixLocal(source); err != nil {
				return
			}
		}
	}

	exportBasePath := filepath.Join(util.TempDir, "export")
	if encryptedBoxID != "" {
		// 加密资源导出全程持有读锁。LockBox 会等待导出结束后再删除该 box 的导出目录，避免锁定后写回明文。
		HoldBoxReadLock(encryptedBoxID)
		defer ReleaseBoxReadLock(encryptedBoxID)
		if _, dekErr := GetDEKIfUnlocked(encryptedBoxID); dekErr != nil {
			return "", errors.New(Conf.Language(314))
		}
		exportBasePath = filepath.Join(exportBasePath, encryptedBoxID, "resources")
	}

	// 加密笔记本的物理导出目录使用随机标识，mainName 仅用于用户可见的压缩包名称和包内顶层目录。
	exportID, err := newManagedEncryptedExportID()
	if err != nil {
		return "", err
	}
	exportFolderPath := filepath.Join(exportBasePath, exportID)
	zipBaseName := util.FilterFileName(filepath.Base(mainName))
	if zipBaseName == "" || zipBaseName == "." || zipBaseName == ".." {
		zipBaseName = "resources"
	}
	zipFileName := zipBaseName + ".zip"
	// 普通和加密导出统一使用随机 exportID 作为物理目录，zipBaseName 仅用于 ZIP 内顶层目录名和下载文件名
	zipFilePath := filepath.Join(exportBasePath, exportID+"-"+zipFileName)
	if err = os.MkdirAll(exportFolderPath, 0755); err != nil {
		logging.LogErrorf("create export temp folder failed: %s", err)
		return
	}
	defer func() {
		os.RemoveAll(exportFolderPath)
		if err != nil {
			os.Remove(zipFilePath)
			os.Remove(zipFilePath + ".partial")
		}
	}()

	// 将需要导出的文件/文件夹复制到临时文件夹
	for _, resourcePath := range resourcePaths {
		resourceFullPath := filepath.Join(util.WorkspaceDir, resourcePath) // 资源完整路径
		if !util.IsAbsPathInWorkspace(resourceFullPath) {
			logging.LogErrorf("resource path [%s] is not in workspace", resourceFullPath)
			err = errors.New("resource path [" + resourcePath + "] is not in workspace")
			return
		}

		resourceBaseName := filepath.Base(resourceFullPath)                   // 资源名称
		resourceCopyPath := filepath.Join(exportFolderPath, resourceBaseName) // 资源副本完整路径
		if err = copyExportResource(resourceFullPath, resourceCopyPath); err != nil {
			logging.LogErrorf("copy resource will be exported from [%s] to [%s] failed: %s", resourcePath, resourceCopyPath, err)
			err = fmt.Errorf(Conf.Language(14), err.Error())
			return
		}
	}

	zipPartialPath := zipFilePath + ".partial"
	zip, err := gulu.Zip.Create(zipPartialPath)
	if err != nil {
		logging.LogErrorf("create export zip [%s] failed: %s", zipFilePath, err)
		return
	}
	zipClosed := false
	defer func() {
		if !zipClosed {
			_ = zip.Close()
		}
	}()

	if err = zip.AddDirectory(zipBaseName, exportFolderPath); err != nil {
		logging.LogErrorf("create export zip [%s] failed: %s", exportFolderPath, err)
		return
	}

	err = zip.Close()
	zipClosed = true
	if err != nil {
		logging.LogErrorf("close export zip failed: %s", err)
		return
	}
	if err = os.Rename(zipPartialPath, zipFilePath); err != nil {
		logging.LogErrorf("publish export zip [%s] failed: %s", zipFilePath, err)
		return
	}

	exportFilePath = path.Join("temp", "export")
	if encryptedBoxID != "" {
		exportFilePath = path.Join("temp", "export", registerManagedEncryptedExport(encryptedBoxID, "resources", zipFilePath))
	} else {
		exportFilePath = path.Join(exportFilePath, filepath.Base(zipFilePath))
	}
	return
}

// copyExportResource 复制导出资源，目录逐文件处理以避免将加密资源作为普通文件读取。
func copyExportResource(source, destination string) error {
	info, err := os.Lstat(source)
	if err != nil {
		return err
	}
	if info.Mode()&os.ModeSymlink != 0 {
		return errors.New("exporting symbolic links is not supported")
	}
	if !info.IsDir() {
		return copyExportFile(source, destination)
	}

	return filepath.WalkDir(source, func(current string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if entry.Type()&os.ModeSymlink != 0 {
			return errors.New("exporting symbolic links is not supported")
		}
		relativePath, relErr := filepath.Rel(source, current)
		if relErr != nil {
			return relErr
		}
		target := filepath.Join(destination, relativePath)
		if entry.IsDir() {
			return os.MkdirAll(target, 0755)
		}
		if !entry.Type().IsRegular() {
			return errors.New("exporting special files is not supported")
		}
		return copyExportFile(current, target)
	})
}

// copyExportFile 复制单个导出文件，并从加密资源容器恢复用户可见名称。
func copyExportFile(source, destination string) error {
	boxID := util.BoxIDFromDataPath(source)
	if boxID != "" && IsEncryptedBox(boxID) {
		diskName := filepath.Base(source)
		if originalName := LookupAssetOriginalName(boxID, diskName); originalName != "" {
			fileName := util.FilterFileName(filepath.Base(originalName))
			if fileName != "" && fileName != "." {
				destination = uniqueExportFilePath(filepath.Join(filepath.Dir(destination), fileName))
			}
		}
	}
	return copyAssetDecryptIfEncrypted(source, destination)
}

// uniqueExportFilePath 在同一导出目录中为同名文件生成稳定的序号后缀。
func uniqueExportFilePath(destination string) string {
	if _, err := os.Lstat(destination); err != nil {
		return destination
	}
	extension := filepath.Ext(destination)
	base := strings.TrimSuffix(destination, extension)
	for index := 2; ; index++ {
		candidate := fmt.Sprintf("%s (%d)%s", base, index, extension)
		if _, err := os.Lstat(candidate); err != nil {
			return candidate
		}
	}
}

// exportResourcesEncryptedBox 校验资源导出是否跨越加密边界，并返回唯一允许的加密来源 boxID。
func exportResourcesEncryptedBox(resourcePaths []string) (encryptedBoxID string, err error) {
	hasNormalResource := false
	for _, resourcePath := range resourcePaths {
		resourceFullPath := filepath.Join(util.WorkspaceDir, resourcePath)
		if !util.IsAbsPathInWorkspace(resourceFullPath) {
			return "", errors.New("resource path [" + resourcePath + "] is not in workspace")
		}
		boxID := util.BoxIDFromDataPath(resourceFullPath)
		if boxID == "" || !IsEncryptedBox(boxID) {
			hasNormalResource = true
			continue
		}

		assetsPath := filepath.Join(util.DataDir, boxID, "assets")
		if !gulu.File.IsSubPath(assetsPath, resourceFullPath) {
			return "", errors.New("exporting non-asset files from encrypted notebooks is not supported")
		}
		if encryptedBoxID == "" {
			encryptedBoxID = boxID
		} else if encryptedBoxID != boxID {
			return "", errors.New("exporting resources across encrypted notebook boundaries is not supported")
		}
	}
	if encryptedBoxID != "" && hasNormalResource {
		return "", errors.New("exporting encrypted and normal notebook resources together is not supported")
	}
	return
}

func ExportPreview(id string, fillCSSVar bool, role Role, avPublishFilter AVExportPublishFilter,
	accessChecker ...EmbedBlockAccessChecker) string {
	return exportPreview(id, fillCSSVar, role, avPublishFilter, nil, accessChecker...)
}

func ExportPreviewForPublish(id string, fillCSSVar bool, role Role, avPublishFilter AVExportPublishFilter, access *BlockDOMPublishAccess) string {
	return exportPreview(id, fillCSSVar, role, avPublishFilter, access, access.allowsRoot)
}

func exportPreview(id string, fillCSSVar bool, role Role, avPublishFilter AVExportPublishFilter, access *BlockDOMPublishAccess,
	accessChecker ...EmbedBlockAccessChecker) (retStdHTML string) {
	if access != nil && !access.allowsRoot(id) {
		return
	}
	if exportErr := withExportReadLockByBlockID(id, func() error {
		confExportSnapshot := Conf.LoadExport()

		blockRefMode := confExportSnapshot.BlockRefMode
		bt := getExportBlockTree(id)
		if nil == bt {
			return nil
		}

		tree, err := filesys.LoadTree(bt.BoxID, bt.Path, NewLute())
		if err != nil {
			return err
		}
		if access != nil {
			if !access.allowsNode(treenode.GetNodeInTree(tree, bt.ID)) {
				return nil
			}
			access.removeDeniedDescendants(tree.Root)
			if numberErr := applyHeadingNumbersForExport(tree, nil, false); numberErr != nil {
				return numberErr
			}
		}
		tree = selectExportTree(tree, bt)
		if access == nil {
			if numberErr := applyHeadingNumbersForExport(tree, bt, false); numberErr != nil {
				return numberErr
			}
		}
		tree, exportTreeErr := exportTree(tree, treeExportOptions{
			// 这里固定使用 # 包裹标签，否则无法正确解析标签 https://github.com/siyuan-note/siyuan/issues/13857
			Config: conf.Export{
				BlockRefMode:          blockRefMode,
				BlockEmbedMode:        confExportSnapshot.BlockEmbedMode,
				FileAnnotationRefMode: confExportSnapshot.FileAnnotationRefMode,
				TagOpenMarker:         "#",
				TagCloseMarker:        "#",
				BlockRefTextLeft:      confExportSnapshot.BlockRefTextLeft,
				BlockRefTextRight:     confExportSnapshot.BlockRefTextRight,
				AddTitle:              confExportSnapshot.AddTitle,
				InlineMemo:            !IsReadOnlyRole(role) && confExportSnapshot.InlineMemo,
			},
			WYSIWYG:          false,
			RichTableCells:   true,
			KeepFold:         false,
			AVHiddenCol:      true,
			CustomTitle:      "",
			AddDocAnchorSpan: true,
			References:       nil,
			AVPublishFilter:  avPublishFilter,
			AccessCheckers:   accessChecker,
			BlockAccess:      access,
		})
		if nil != exportTreeErr {
			return exportTreeErr
		}
		if IsReadOnlyRole(role) {
			// 脚注定义等节点在行级备注导出选项生效后加入，预览渲染前统一清理其备注。
			clearPublishDOMMemos(tree.Root)
		}
		luteEngine := NewLute()
		enableLuteInlineSyntax(luteEngine)
		luteEngine.SetFootnotes(true)
		addBlockIALNodes(tree, false)

		adjustHeadingLevel(bt, tree, confExportSnapshot.AddTitle)

		// 移除超级块的属性列表 https://github.com/siyuan-note/siyuan/issues/13451
		var unlinks []*ast.Node
		ast.Walk(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
			if entering && ast.NodeKramdownBlockIAL == n.Type && nil != n.Previous && ast.NodeSuperBlock == n.Previous.Type {
				unlinks = append(unlinks, n)
			}
			return ast.WalkContinue
		})
		for _, unlink := range unlinks {
			unlink.Unlink()
		}

		ast.Walk(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
			if !entering {
				return ast.WalkContinue
			}

			if ast.NodeFootnotesRef == n.Type && nil != n.Next {
				// https://github.com/siyuan-note/siyuan/issues/15654
				nextText := n.NextNodeText()
				if strings.HasPrefix(nextText, "(") && strings.HasSuffix(nextText, ")") {
					n.InsertAfter(&ast.Node{Type: ast.NodeText, Tokens: []byte(editor.Zwsp)})
				}
			}
			return ast.WalkContinue
		})

		tree = normalizeExportPreviewTree(tree, luteEngine)
		// 预览 HTML 会直接写入前端 innerHTML，Markdown 往返还会把属性列表文本提升为元素属性，
		// 因此这里必须移除事件处理器属性 https://github.com/siyuan-note/siyuan/security/advisories/GHSA-x62v-7955-xx6v
		filterHandlerIALInTree(tree.Root)
		// 使用实际主题样式值替换样式变量 Use real theme style value replace var in preview mode https://github.com/siyuan-note/siyuan/issues/11458
		if fillCSSVar {
			fillThemeStyleVar(tree)
		}
		luteEngine.RenderOptions.ProtyleMarkNetImg = false
		retStdHTML = luteEngine.ProtylePreview(tree, luteEngine.RenderOptions, luteEngine.ParseOptions)

		if footnotesDefBlock := tree.Root.ChildByType(ast.NodeFootnotesDefBlock); nil != footnotesDefBlock {
			footnotesDefBlock.Unlink()
		}
		return nil
	}); exportErr != nil {
		logging.LogErrorf("export preview [%s] failed: %s", id, exportErr)
		return
	}
	return
}

func ExportDocx(id, savePath string, removeAssets, merge bool, mergeHeadingOptions ...MergeHeadingOptions) (fullPath string, err error) {
	if err = prepareExportBlockAssets(id, merge); err != nil {
		return
	}
	err = withExportReadLockByBlockID(id, func() error {
		confExportSnapshot := Conf.LoadExport()

		pandocRuntime := util.GetPandocRuntime()
		if !util.IsValidPandocBin(pandocRuntime.BinPath) {
			util.InitPandoc(confExportSnapshot.PandocBin)
			pandocRuntime = util.GetPandocRuntime()
			if !util.IsValidPandocBin(pandocRuntime.BinPath) {
				return errors.New(Conf.Language(115))
			}
		}

		tmpDir := filepath.Join(util.TempDir, "export", gulu.Rand.String(7))
		if bt := getExportBlockTree(id); bt != nil && IsEncryptedBox(bt.BoxID) {
			exportID, idErr := newManagedEncryptedExportID()
			if idErr != nil {
				return idErr
			}
			tmpDir = filepath.Join(util.TempDir, "export", bt.BoxID, "docx", exportID)
		}
		if mkdirErr := os.MkdirAll(tmpDir, 0755); mkdirErr != nil {
			return mkdirErr
		}
		defer os.RemoveAll(tmpDir)
		name, content, exportErr := exportMarkdownHTML(id, tmpDir, true, merge, mergeHeadingOptions...)
		if exportErr != nil {
			return exportErr
		}
		content = strings.ReplaceAll(content, "  \n", "<br>\n")

		tmpDocxPath := filepath.Join(tmpDir, name+".docx")
		args := []string{
			"-f", "html+tex_math_dollars",
			"--resource-path", tmpDir,
			"-o", tmpDocxPath,
		}

		params := util.ReplaceNewline(confExportSnapshot.PandocParams, " ")
		if "" != params {
			customArgs, parseErr := shellquote.Split(params)
			if nil != parseErr {
				logging.LogErrorf("parse pandoc custom params [%s] failed: %s", params, parseErr)
			} else {
				args = append(args, customArgs...)
			}
		}

		filterPath, filterErr := writePandocDocxFilter(tmpDir)
		if nil != filterErr {
			return filterErr
		}
		args = appendBuiltinPandocDocxFilter(args, filterPath)

		args, templateErr := appendPandocDocxTemplate(args, tmpDir, pandocRuntime.TemplatePath, confExportSnapshot.ParagraphBeginningSpace)
		if templateErr != nil {
			return templateErr
		}

		pandoc := exec.Command(pandocRuntime.BinPath, args...)
		gulu.CmdAttr(pandoc)
		pandoc.Stdin = bytes.NewBufferString(content)
		output, pandocErr := pandoc.CombinedOutput()
		if pandocErr != nil {
			argStr := strings.Join(args, " ")
			msg := gulu.DecodeCmdOutput(output)
			logging.LogErrorf("export docx [%s] failed: %s", argStr, msg)
			return fmt.Errorf(Conf.Language(14), msg)
		}

		fullPath = filepath.Join(savePath, name+".docx")
		fullPath = util.GetUniqueFilename(fullPath)
		if copyErr := util.CopyUserFile(tmpDocxPath, fullPath); copyErr != nil {
			logging.LogErrorf("export docx failed: %s", copyErr)
			return fmt.Errorf(Conf.Language(14), copyErr)
		}

		if tmpAssets := filepath.Join(tmpDir, "assets"); !removeAssets && gulu.File.IsDir(tmpAssets) {
			if copyErr := util.CopyUserFile(tmpAssets, filepath.Join(savePath, "assets")); copyErr != nil {
				logging.LogErrorf("export docx failed: %s", copyErr)
				return fmt.Errorf(Conf.Language(14), copyErr)
			}
		}
		return nil
	})
	if err != nil {
		fullPath = ""
	}
	return
}

func ExportMarkdownHTML(id, savePath string, docx, merge bool, mergeHeadingOptions ...MergeHeadingOptions) (name, dom string) {
	if err := prepareExportBlockAssets(id, merge); err != nil {
		util.PushErrMsg(err.Error(), 7000)
		return
	}
	name, dom, err := exportMarkdownHTML(id, savePath, docx, merge, mergeHeadingOptions...)
	if err != nil {
		logging.LogErrorf("export markdown html [%s] failed: %s", id, err)
		util.PushErrMsg(err.Error(), 7000)
		return "", ""
	}
	return name, dom
}

func exportMarkdownHTML(id, savePath string, docx, merge bool, mergeHeadingOptions ...MergeHeadingOptions) (name, dom string, err error) {
	err = withExportReadLockByBlockID(id, func() error {
		confAppearanceSnapshot := Conf.LoadAppearance()

		confExportSnapshot := Conf.LoadExport()

		bt := getExportBlockTree(id)
		if nil == bt {
			return ErrBlockNotFound
		}

		tree := prepareExportTree(bt)

		if merge {
			var mergeErr error
			tree, mergeErr = mergeSubDocs(tree, mergeHeadingOptionsOrDefault(mergeHeadingOptions), confExportSnapshot.AddTitle)
			if nil != mergeErr {
				logging.LogErrorf("merge sub docs failed: %s", mergeErr)
				return mergeErr
			}
		}

		if numberErr := applyHeadingNumbersForExport(tree, bt, merge); nil != numberErr {
			return numberErr
		}

		blockRefMode := confExportSnapshot.BlockRefMode
		tree, exportTreeErr := exportTree(tree, treeExportOptions{
			Config: conf.Export{
				BlockRefMode:          blockRefMode,
				BlockEmbedMode:        confExportSnapshot.BlockEmbedMode,
				FileAnnotationRefMode: confExportSnapshot.FileAnnotationRefMode,
				TagOpenMarker:         confExportSnapshot.TagOpenMarker,
				TagCloseMarker:        confExportSnapshot.TagCloseMarker,
				BlockRefTextLeft:      confExportSnapshot.BlockRefTextLeft,
				BlockRefTextRight:     confExportSnapshot.BlockRefTextRight,
				AddTitle:              confExportSnapshot.AddTitle,
				InlineMemo:            confExportSnapshot.InlineMemo,
			},
			WYSIWYG:          true,
			RichTableCells:   true,
			KeepFold:         false,
			AVHiddenCol:      true,
			DOCX:             docx,
			CustomTitle:      "",
			AddDocAnchorSpan: true,
			References:       nil,
			AVPublishFilter:  nil,
		})
		if nil != exportTreeErr {
			return exportTreeErr
		}
		name = treenode.ReadDocumentTitle(tree.Root).Text
		name = util.FilterFileName(name) // 导出 PDF、HTML 和 Word 时未移除不支持的文件名符号 https://github.com/siyuan-note/siyuan/issues/5614
		savePath = strings.TrimSpace(savePath)

		if err := os.MkdirAll(savePath, 0755); err != nil {
			logging.LogErrorf("mkdir [%s] failed: %s", savePath, err)
			return err
		}

		if docx {
			netAssets2LocalAssets0(tree, true, "", filepath.Join(savePath, "assets"), false)
		}

		assets := getAssetsLinkDests(tree.Root, docx)
		for _, asset := range assets {
			if !util.IsAssetLinkDest([]byte(asset), docx) {
				continue
			}

			srcAbsPath, err := GetAssetAbsPathInBox(asset, tree.Box)
			if err != nil {
				logging.LogWarnf("resolve path of asset [%s] failed: %s", asset, err)
				continue
			}
			targetAbsPath := filepath.Join(savePath, AssetPathWithoutQuery(asset))
			if err = copyAssetDecryptIfEncrypted(srcAbsPath, targetAbsPath); err != nil {
				logging.LogWarnf("copy asset from [%s] to [%s] failed: %s", srcAbsPath, targetAbsPath, err)
				return err
			}
		}

		srcs := []string{"stage/build/export", "stage/protyle"}
		for _, src := range srcs {
			from := filepath.Join(util.WorkingDir, src)
			to := filepath.Join(savePath, src)
			if err := util.CopyUserFile(from, to); err != nil {
				logging.LogWarnf("copy stage from [%s] to [%s] failed: %s", from, savePath, err)
			}
		}

		theme := confAppearanceSnapshot.ThemeLight
		if 1 == confAppearanceSnapshot.Mode {
			theme = confAppearanceSnapshot.ThemeDark
		}
		if err := copyExportAppearance(savePath, theme, confAppearanceSnapshot.Icon); err != nil {
			return err
		}

		// 复制自定义表情图片
		emojis := emojisInTree(tree)
		for _, emoji := range emojis {
			from := filepath.Join(util.DataDir, emoji)
			to := filepath.Join(savePath, emoji)
			if err := util.CopyUserFile(from, to); err != nil {
				logging.LogErrorf("copy emojis from [%s] to [%s] failed: %s", from, to, err)
			}
		}

		if docx {
			processIFrame(tree)
			fillThemeStyleVar(tree)
		}

		luteEngine := NewLute()
		luteEngine.SetFootnotes(true)
		luteEngine.SetExportNormalizeTaskListMarker(true)

		ast.Walk(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
			if !entering {
				return ast.WalkContinue
			}
			if ast.NodeEmojiImg == n.Type {
				// 自定义表情图片地址去掉开头的 /
				n.Tokens = bytes.ReplaceAll(n.Tokens, []byte("src=\"/emojis"), []byte("src=\"emojis"))
			} else if ast.NodeList == n.Type {
				if nil != n.ListData && 1 == n.ListData.Typ {
					if 0 == n.ListData.Start {
						n.ListData.Start = 1
					}
					if li := n.ChildByType(ast.NodeListItem); nil != li && nil != li.ListData {
						n.ListData.Start = li.ListData.Num
					}
				}
			} else if docx && ast.NodeImage == n.Type {
				// Pandoc 会将图片两侧用于定位光标的零宽空格各自转换成一个段落。
				next := n.Next
				if nil != next && ast.NodeKramdownSpanIAL == next.Type {
					next = next.Next
				}
				for _, sibling := range []*ast.Node{n.Previous, next} {
					if nil != sibling && ast.NodeText == sibling.Type && 0 == len(bytes.Trim(sibling.Tokens, editor.Zwsp)) {
						sibling.Tokens = nil
					}
				}
			} else if n.IsTextMarkType("code") {
				if nil != n.Next && ast.NodeText == n.Next.Type {
					// 行级代码导出 word 之后会有多余的零宽空格 https://github.com/siyuan-note/siyuan/issues/14825
					n.Next.Tokens = bytes.TrimPrefix(n.Next.Tokens, []byte(editor.Zwsp))
				}
			}
			return ast.WalkContinue
		})

		if docx {
			// Word 的首行缩进由模板段落样式控制，避免在正文中重复插入全角空格。
			luteEngine.SetChineseParagraphBeginningSpace(false)
			renderer := render.NewProtyleExportDocxRenderer(tree, luteEngine.RenderOptions, luteEngine.ParseOptions)
			output := renderer.Render()
			dom = gulu.Str.FromBytes(output)
		} else {
			dom = luteEngine.ProtylePreview(tree, luteEngine.RenderOptions, luteEngine.ParseOptions)
		}
		return nil
	})
	if err != nil {
		return "", "", err
	}
	return
}

func ExportHTML(id, savePath string, pdf, keepFold, merge bool, mergeHeadingOptions ...MergeHeadingOptions) (name, dom string, node *ast.Node) {
	return ExportHTMLWithTitle(id, savePath, pdf, keepFold, merge, Conf.Export.Load().AddTitle, "", mergeHeadingOptions...)
}

func ExportHTMLWithTitle(id, savePath string, pdf, keepFold, merge, addTitle bool, customTitle string,
	mergeHeadingOptions ...MergeHeadingOptions) (name, dom string, node *ast.Node) {
	return exportHTMLWithTitle(id, savePath, pdf, keepFold, merge, addTitle, customTitle, false, false, nil, mergeHeadingOptions...)
}

func ExportPreviewHTMLWithTitle(id string, keepFold, merge, addTitle bool, customTitle string, keepJSEmbed, excludeTitleImage bool,
	blockRefMode *int, mergeHeadingOptions ...MergeHeadingOptions) (name, dom string, node *ast.Node) {
	return exportHTMLWithTitle(id, "", true, keepFold, merge, addTitle, customTitle, keepJSEmbed, excludeTitleImage, blockRefMode, mergeHeadingOptions...)
}

func exportHTMLWithTitle(id, savePath string, pdf, keepFold, merge, addTitle bool, customTitle string, keepJSEmbed, excludeTitleImage bool,
	blockRefModeOverride *int, mergeHeadingOptions ...MergeHeadingOptions) (name, dom string, node *ast.Node) {
	if err := prepareExportBlockAssets(id, merge); err != nil {
		util.PushErrMsg(err.Error(), 7000)
		return
	}
	if exportErr := withExportReadLockByBlockID(id, func() error {
		confAppearanceSnapshot := Conf.LoadAppearance()

		confExportSnapshot := Conf.LoadExport()

		savePath = strings.TrimSpace(savePath)

		bt := getExportBlockTree(id)
		if nil == bt {
			return ErrBlockNotFound
		}

		tree := prepareExportTree(bt)
		node = treenode.GetNodeInTree(tree, id)
		if ast.NodeDocument == node.Type {
			node.RemoveIALAttr("style")
		}

		if merge {
			var mergeErr error
			tree, mergeErr = mergeSubDocs(tree, mergeHeadingOptionsOrDefault(mergeHeadingOptions), addTitle)
			if nil != mergeErr {
				logging.LogErrorf("merge sub docs failed: %s", mergeErr)
				return mergeErr
			}
		}

		if numberErr := applyHeadingNumbersForExport(tree, bt, merge); nil != numberErr {
			return numberErr
		}

		blockRefMode := confExportSnapshot.BlockRefMode
		var headings []*ast.Node
		if blockRefModeOverride != nil {
			blockRefMode = *blockRefModeOverride
		}
		if pdf { // 导出 PDF 需要标记目录书签
			headings = collectOutlineHeadings(tree)
			for _, h := range headings {
				link := &ast.Node{Type: ast.NodeLink}
				link.AppendChild(&ast.Node{Type: ast.NodeOpenBracket})
				link.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(" ")})
				link.AppendChild(&ast.Node{Type: ast.NodeCloseBracket})
				link.AppendChild(&ast.Node{Type: ast.NodeOpenParen})
				link.AppendChild(&ast.Node{Type: ast.NodeLinkDest, Tokens: []byte(PdfOutlineScheme + "://" + h.ID)})
				link.AppendChild(&ast.Node{Type: ast.NodeCloseParen})
				h.PrependChild(link)
			}
		}

		if keepJSEmbed {
			preserveExportJSEmbeds(tree)
		}
		tree, exportTreeErr := exportTree(tree, treeExportOptions{
			Config: conf.Export{
				BlockRefMode:          blockRefMode,
				BlockEmbedMode:        confExportSnapshot.BlockEmbedMode,
				FileAnnotationRefMode: confExportSnapshot.FileAnnotationRefMode,
				TagOpenMarker:         confExportSnapshot.TagOpenMarker,
				TagCloseMarker:        confExportSnapshot.TagCloseMarker,
				BlockRefTextLeft:      confExportSnapshot.BlockRefTextLeft,
				BlockRefTextRight:     confExportSnapshot.BlockRefTextRight,
				AddTitle:              addTitle,
				InlineMemo:            confExportSnapshot.InlineMemo,
			},
			WYSIWYG:           true,
			RichTableCells:    true,
			KeepFold:          keepFold,
			AVHiddenCol:       true,
			CustomTitle:       customTitle,
			ExcludeTitleImage: excludeTitleImage,
			MarkQueryEmbeds:   pdf,
			AddDocAnchorSpan:  true,
			References:        nil,
			AVPublishFilter:   nil,
		})
		if nil != exportTreeErr {
			return exportTreeErr
		}
		adjustHeadingLevel(bt, tree, addTitle)
		name = treenode.ReadDocumentTitle(tree.Root).Text
		name = util.FilterFileName(name) // 导出 PDF、HTML 和 Word 时未移除不支持的文件名符号 https://github.com/siyuan-note/siyuan/issues/5614

		if "" != savePath {
			if err := os.MkdirAll(savePath, 0755); err != nil {
				logging.LogErrorf("mkdir [%s] failed: %s", savePath, err)
				return err
			}

			assets := getAssetsLinkDests(tree.Root, false)
			for _, asset := range assets {
				srcAbsPath, err := GetAssetAbsPathInBox(asset, tree.Box)
				if err != nil {
					logging.LogWarnf("resolve path of asset [%s] failed: %s", asset, err)
					continue
				}
				targetAbsPath := filepath.Join(savePath, AssetPathWithoutQuery(asset))
				if err = copyAssetDecryptIfEncrypted(srcAbsPath, targetAbsPath); err != nil {
					logging.LogWarnf("copy asset from [%s] to [%s] failed: %s", srcAbsPath, targetAbsPath, err)
					return err
				}
			}
		}

		if !pdf && "" != savePath { // 导出 HTML 需要复制静态资源
			srcs := []string{"stage/build/export", "stage/protyle"}
			for _, src := range srcs {
				from := filepath.Join(util.WorkingDir, src)
				to := filepath.Join(savePath, src)
				if err := util.CopyUserFile(from, to); err != nil {
					logging.LogErrorf("copy stage from [%s] to [%s] failed: %s", from, savePath, err)
					return err
				}
			}

			theme := confAppearanceSnapshot.ThemeLight
			if 1 == confAppearanceSnapshot.Mode {
				theme = confAppearanceSnapshot.ThemeDark
			}
			if err := copyExportAppearance(savePath, theme, confAppearanceSnapshot.Icon); err != nil {
				return err
			}

			// 复制自定义表情图片
			emojis := emojisInTree(tree)
			for _, emoji := range emojis {
				from := filepath.Join(util.DataDir, emoji)
				to := filepath.Join(savePath, emoji)
				if err := util.CopyUserFile(from, to); err != nil {
					logging.LogErrorf("copy emojis from [%s] to [%s] failed: %s", from, to, err)
				}
			}
		}

		if pdf {
			processIFrame(tree)
		} else {
			processHTMLFileIFrame(tree)
		}

		luteEngine := NewLute()
		luteEngine.SetFootnotes(true)
		luteEngine.RenderOptions.ProtyleContenteditable = false
		luteEngine.SetProtyleMarkNetImg(false)

		// 不进行安全过滤，因为导出时需要保留所有的 HTML 标签
		// 使用属性 `data-export-html` 导出时 `<style></style>` 标签丢失 https://github.com/siyuan-note/siyuan/issues/6228
		luteEngine.SetSanitize(false)
		// 导出的 HTML 会在桌面端本地页面中打开，仍需移除 IAL 中的事件处理器属性
		// https://github.com/siyuan-note/siyuan/security/advisories/GHSA-x62v-7955-xx6v
		filterHandlerIALInTree(tree.Root)

		renderer := render.NewProtyleExportRenderer(tree, luteEngine.RenderOptions, luteEngine.ParseOptions)
		if keepJSEmbed {
			renderHTML := renderer.RendererFuncs[ast.NodeHTMLBlock]
			renderer.RendererFuncs[ast.NodeHTMLBlock] = func(n *ast.Node, entering bool) ast.WalkStatus {
				if n.IALAttr("data-export-js-embed") != "true" {
					return renderHTML(n, entering)
				}
				if entering {
					renderer.Write(n.Tokens)
				}
				return ast.WalkSkipChildren
			}
		}
		dom = gulu.Str.FromBytes(renderer.Render())
		return nil
	}); exportErr != nil {
		logging.LogErrorf("export html [%s] failed: %s", id, exportErr)
		util.PushErrMsg(exportErr.Error(), 7000)
		return "", "", nil
	}
	return
}

func prepareExportTree(bt *treenode.BlockTree) (ret *parse.Tree) {
	luteEngine := NewLute()
	ret, _ = filesys.LoadTree(bt.BoxID, bt.Path, luteEngine)
	return selectExportTree(ret, bt)
}

// selectExportTree 保留文档身份，仅将正文限制为目标块及其所属的标题内容。
func selectExportTree(tree *parse.Tree, bt *treenode.BlockTree) (ret *parse.Tree) {
	ret = tree
	if "d" != bt.Type {
		node := treenode.GetNodeInTree(ret, bt.ID)
		nodes := []*ast.Node{node}
		if "h" == bt.Type {
			children := treenode.HeadingChildren(node)
			for _, child := range children {
				nodes = append(nodes, child)
			}
		}

		oldRoot := ret.Root
		ret = parse.Parse("", []byte(""), NewLute().ParseOptions)
		first := ret.Root.FirstChild
		for _, n := range nodes {
			first.InsertBefore(n)
		}
		ret.Root.KramdownIAL = oldRoot.KramdownIAL
	}
	ret.Path = bt.Path
	ret.HPath = bt.HPath
	ret.Box = bt.BoxID
	ret.ID = bt.RootID
	return
}

func applyHeadingNumbersForExport(tree *parse.Tree, bt *treenode.BlockTree, merged bool) (err error) {
	confEditorSnapshot := Conf.LoadEditor()

	if nil == tree || nil == tree.Root {
		return
	}

	numberingTree := tree
	if !merged && nil != bt && "d" != bt.Type {
		luteEngine := NewLute()
		if numberingTree, err = filesys.LoadTree(bt.BoxID, bt.Path, luteEngine); err != nil {
			return
		}
	}

	if !headingNumberEnabled(numberingTree, confEditorSnapshot.HeadingNumber) {
		return
	}
	materializeHeadingNumbers(tree, headingNumberLabels(numberingTree, confEditorSnapshot.HeadingNumberFormat))
	return
}

func materializeHeadingNumbers(tree *parse.Tree, numbers map[string]string) {
	for _, heading := range collectOutlineHeadings(tree) {
		if number := numbers[heading.ID]; "" != number {
			heading.PrependChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(headingNumberPrefix(number))})
		}
	}
}

func processIFrame(tree *parse.Tree) {
	// 导出 PDF/Word 时 IFrame 块使用超链接 https://github.com/siyuan-note/siyuan/issues/4035
	processIFrameWithFilter(tree, nil)
}

func processHTMLFileIFrame(tree *parse.Tree) {
	// 导出 HTML 时将 HTML 文件组件转换为链接。
	processIFrameWithFilter(tree, func(src string) bool {
		return IsLocalHTMLAssetPath(src)
	})
}

func processIFrameWithFilter(tree *parse.Tree, filter func(src string) bool) {
	ast.Walk(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
		if !entering || ast.NodeIFrame != n.Type {
			return ast.WalkContinue
		}

		src := treenode.GetNodeSrcTokens(n)
		if filter != nil && !filter(src) {
			return ast.WalkContinue
		}
		n.Type = ast.NodeParagraph
		if src == "" {
			n.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: n.Tokens})
		} else {
			src := html.UnescapeHTML([]byte(src))
			link := &ast.Node{Type: ast.NodeLink}
			link.AppendChild(&ast.Node{Type: ast.NodeOpenBracket})
			link.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: src})
			link.AppendChild(&ast.Node{Type: ast.NodeCloseBracket})
			link.AppendChild(&ast.Node{Type: ast.NodeOpenParen})
			link.AppendChild(&ast.Node{Type: ast.NodeLinkDest, Tokens: src})
			link.AppendChild(&ast.Node{Type: ast.NodeCloseParen})
			n.AppendChild(link)
		}
		return ast.WalkContinue
	})
}

func ProcessPDF(id, p string, merge, removeAssets, watermark, exportAssets bool, mergeHeadingOptions ...MergeHeadingOptions) (err error) {
	if err = prepareExportBlockAssets(id, merge); err != nil {
		return
	}
	err = withExportReadLockByBlockID(id, func() error {
		confEditorSnapshot := Conf.LoadEditor()

		tree, _ := LoadTreeByBlockID(id)
		if nil == tree {
			if exportAssets {
				return ErrBlockNotFound
			}
			return nil
		}
		numberHeadings := headingNumberEnabled(tree, confEditorSnapshot.HeadingNumber)

		if merge {
			var mergeErr error
			tree, mergeErr = mergeSubDocs(tree, mergeHeadingOptionsOrDefault(mergeHeadingOptions), Conf.Export.Load().AddTitle)
			if nil != mergeErr {
				logging.LogErrorf("merge sub docs failed: %s", mergeErr)
				if exportAssets {
					return mergeErr
				}
				return nil
			}
		}

		assetDests := getAssetsLinkDests(tree.Root, false)
		headings := collectOutlineHeadings(tree)
		var headingNumbers map[string]string
		if numberHeadings {
			headingNumbers = headingNumberLabels(tree, confEditorSnapshot.HeadingNumberFormat)
		}

		api.DisableConfigDir()
		font.UserFontDir = filepath.Join(util.HomeDir, ".config", "siyuan", "fonts")
		if mkdirErr := os.MkdirAll(font.UserFontDir, 0755); nil != mkdirErr {
			logging.LogErrorf("mkdir [%s] failed: %s", font.UserFontDir, mkdirErr)
			if exportAssets {
				return mkdirErr
			}
			return nil
		}
		if loadErr := api.LoadUserFonts(); nil != loadErr {
			logging.LogErrorf("load user fonts failed: %s", loadErr)
		}

		pdfCtx, ctxErr := api.ReadContextFile(p)
		if nil != ctxErr {
			logging.LogErrorf("read pdf context failed: %s", ctxErr)
			if exportAssets {
				return ctxErr
			}
			return nil
		}

		var exported *pdfExportAssets
		if exportAssets {
			exported = &pdfExportAssets{directory: filepath.Join(filepath.Dir(p), "assets"), boxID: tree.Box}
		}
		completed := false
		defer func() {
			if !completed && exported != nil {
				exported.rollback()
			}
		}()
		processPDFBookmarks(pdfCtx, headings, headingNumbers, tree.Box)
		if assetErr := processPDFLinkEmbedAssets(pdfCtx, assetDests, tree.Box, removeAssets, exported); assetErr != nil {
			return assetErr
		}
		processPDFWatermark(pdfCtx, watermark)

		pdfcpuVer := model.VersionStr
		model.VersionStr = "SiYuan v" + util.Ver + " (pdfcpu " + pdfcpuVer + ")"
		var writeErr error
		if exportAssets {
			temporary, createErr := os.CreateTemp(filepath.Dir(p), ".siyuan-pdf-*")
			if createErr != nil {
				return createErr
			}
			temporaryPath := temporary.Name()
			defer os.Remove(temporaryPath)
			if writeErr = temporary.Close(); writeErr == nil {
				writeErr = api.WriteContextFile(pdfCtx, temporaryPath)
			}
			if writeErr == nil {
				writeErr = os.Rename(temporaryPath, p)
			}
		} else {
			writeErr = api.WriteContextFile(pdfCtx, p)
		}
		if writeErr != nil {
			logging.LogErrorf("write pdf context failed: %s", writeErr)
			if exportAssets {
				return writeErr
			}
			return nil
		}
		completed = true
		return nil
	})
	return
}

func processPDFWatermark(pdfCtx *model.Context, watermark bool) {
	confExportSnapshot := Conf.LoadExport()

	// Support adding the watermark on export PDF https://github.com/siyuan-note/siyuan/issues/9961
	// https://pdfcpu.io/core/watermark

	if !watermark {
		return
	}

	str := confExportSnapshot.PDFWatermarkStr
	if "" == str {
		return
	}

	mode := "text"
	if gulu.File.IsExist(str) {
		if ".pdf" == strings.ToLower(filepath.Ext(str)) {
			mode = "pdf"
		} else {
			mode = "image"
		}
	}

	desc := confExportSnapshot.PDFWatermarkDesc
	if "text" == mode && util.ContainsCJK(str) {
		// 中日韩文本水印需要安装字体文件
		descParts := strings.Split(desc, ",")
		m := map[string]string{}
		for _, descPart := range descParts {
			kv := strings.Split(descPart, ":")
			if 2 != len(kv) {
				continue
			}
			m[kv[0]] = kv[1]
		}

		useDefaultFont := true
		if "" != m["fontname"] {
			listFonts, e := api.ListFonts()
			var builtInFontNames []string
			if nil != e {
				logging.LogInfof("listFont failed: %s", e)
			} else {
				for _, f := range listFonts {
					if strings.Contains(f, "(") {
						f = f[:strings.Index(f, "(")]
					}
					f = strings.TrimSpace(f)
					if strings.Contains(f, ":") || "" == f || strings.Contains(f, "Corefonts") || strings.Contains(f, "Userfonts") {
						continue
					}

					builtInFontNames = append(builtInFontNames, f)
				}

				if slices.Contains(builtInFontNames, m["fontname"]) {
					useDefaultFont = false
				}
			}
		}
		if useDefaultFont {
			m["fontname"] = "LXGWWenKaiGBLite-Regular"
			fontPath := filepath.Join(util.AppearancePath, "fonts", "LxgwWenKaiGB-Lite-1.521", "LXGWWenKaiGBLite-Regular.ttf")
			err := api.InstallFonts([]string{fontPath})
			if err != nil {
				logging.LogErrorf("install font [%s] failed: %s", fontPath, err)
			}
		}

		descBuilder := bytes.Buffer{}
		for k, v := range m {
			descBuilder.WriteString(k)
			descBuilder.WriteString(":")
			descBuilder.WriteString(v)
			descBuilder.WriteString(",")
		}
		desc = descBuilder.String()
		desc = desc[:len(desc)-1]
	}

	logging.LogInfof("add PDF watermark [mode=%s, str=%s, desc=%s]", mode, str, desc)

	var wm *model.Watermark
	var err error
	switch mode {
	case "text":
		wm, err = pdfcpu.ParseTextWatermarkDetails(str, desc, false, types.POINTS)
	case "image":
		wm, err = pdfcpu.ParseImageWatermarkDetails(str, desc, false, types.POINTS)
	case "pdf":
		wm, err = pdfcpu.ParsePDFWatermarkDetails(str, desc, false, types.POINTS)
	}

	if err != nil {
		logging.LogErrorf("parse watermark failed: %s", err)
		util.PushErrMsg(err.Error(), 7000)
		return
	}

	wm.OnTop = true // Export PDF and add watermarks no longer covered by images https://github.com/siyuan-note/siyuan/issues/10818
	err = pdfcpu.AddWatermarks(pdfCtx, nil, wm)
	if err != nil {
		logging.LogErrorf("add watermark failed: %s", err)
		return
	}
}

func processPDFBookmarks(pdfCtx *model.Context, headings []*ast.Node, headingNumbers map[string]string, boxID string) {
	links, err := PdfListToCLinks(pdfCtx)
	if err != nil {
		return
	}

	sort.Slice(links, func(i, j int) bool {
		return links[i].Page < links[j].Page
	})

	titles := map[string]bool{}
	bms := map[string]*pdfcpu.Bookmark{}
	for _, link := range links {
		linkID := link.URI[strings.LastIndex(link.URI, "/")+1:]
		b := sql.GetBlockInBox(linkID, boxID)
		if nil == b {
			logging.LogWarnf("pdf outline block [%s] not found", linkID)
			continue
		}
		title := b.Content
		title, _ = url.QueryUnescape(title)
		title = headingTitleWithNumber(title, linkID, headingNumbers)
		for {
			if _, ok := titles[title]; ok {
				title += "\x01"
			} else {
				titles[title] = true
				break
			}
		}
		bm := &pdfcpu.Bookmark{
			Title:    title,
			PageFrom: link.Page,
			AbsPos:   link.Rect.UR.Y,
		}
		bms[linkID] = bm
	}

	if 1 > len(bms) {
		return
	}

	var topBms []*pdfcpu.Bookmark
	stack := linkedliststack.New()
	for _, h := range headings {
	L:
		for ; ; stack.Pop() {
			cur, ok := stack.Peek()
			if !ok {
				bm, ok := bms[h.ID]
				if !ok {
					break L
				}
				bm.Level = h.HeadingLevel
				stack.Push(bm)
				topBms = append(topBms, bm)
				break L
			}

			tip := cur.(*pdfcpu.Bookmark)
			if tip.Level < h.HeadingLevel {
				bm, ok := bms[h.ID]
				if !ok {
					break L
				}
				bm.Level = h.HeadingLevel
				bm.Parent = tip
				tip.Kids = append(tip.Kids, bm)
				stack.Push(bm)
				break L
			}
		}
	}

	err = pdfcpu.AddBookmarks(pdfCtx, topBms, true)
	if err != nil {
		logging.LogErrorf("add bookmark failed: %s", err)
		return
	}
}

func headingTitleWithNumber(title, headingID string, headingNumbers map[string]string) string {
	if number := headingNumbers[headingID]; "" != number {
		return headingNumberPrefix(number) + title
	}
	return title
}

// processPDFLinkEmbedAssets 处理资源文件超链接，根据 removeAssets 参数决定是否将资源文件嵌入到 PDF 中。
// 导出 PDF 时支持将资源文件作为附件嵌入 https://github.com/siyuan-note/siyuan/issues/7414
func processPDFLinkEmbedAssets(pdfCtx *model.Context, assetDests []string, boxID string, removeAssets bool, exported *pdfExportAssets) error {
	var assetAbsPaths []string
	for _, dest := range assetDests {
		if absPath, _ := GetAssetAbsPathInBox(dest, boxID); "" != absPath {
			assetAbsPaths = append(assetAbsPaths, absPath)
		}
	}

	if 1 > len(assetAbsPaths) && exported == nil {
		return nil
	}

	assetLinks := pdfListAssetLinks(pdfCtx)
	if 1 > len(assetLinks) {
		return nil
	}
	if exported != nil {
		sort.Slice(assetLinks, func(i, j int) bool {
			if assetLinks[i].annotation.Page != assetLinks[j].annotation.Page {
				return assetLinks[i].annotation.Page < assetLinks[j].annotation.Page
			}
			return assetLinks[i].objectNumber < assetLinks[j].objectNumber
		})
	}

	assetLinkObjectNumbers := map[int][]int{}
	for _, assetLink := range assetLinks {
		if 1 > assetLink.objectNumber {
			logging.LogWarnf("asset link annotation on page [%d] is not an indirect object", assetLink.annotation.Page)
			if exported != nil {
				return fmt.Errorf("invalid PDF asset link on page %d", assetLink.annotation.Page)
			}
			return nil
		}
		assetLinkObjectNumbers[assetLink.annotation.Page] = append(
			assetLinkObjectNumbers[assetLink.annotation.Page], assetLink.objectNumber)
	}

	// 只移除资源链接注解，保留 PDF 原有的内部跳转和其他注解。
	for page, objectNumbers := range assetLinkObjectNumbers {
		removed, removeErr := pdfcpu.RemoveAnnotations(
			pdfCtx, types.IntSet{page: true}, nil, objectNumbers, false)
		if nil != removeErr {
			logging.LogWarnf("remove asset link annotations on page [%d] failed: %s", page, removeErr)
			if exported != nil {
				return removeErr
			}
			return nil
		}
		if !removed {
			logging.LogWarnf("no asset link annotation removed on page [%d]", page)
			if exported != nil {
				return fmt.Errorf("PDF asset link not removed on page %d", page)
			}
			return nil
		}
	}

	linkMap := map[int][]model.AnnotationRenderer{}
	attachmentMap := map[int][]*types.IndirectRef{}
	now := types.StringLiteral(types.DateString(time.Now()))
	for _, assetLink := range assetLinks {
		link := assetLink.annotation
		for _, scheme := range []string{"http", "https"} {
			link.URI = strings.ReplaceAll(link.URI, scheme+"://"+util.LocalHost+":"+util.ServerPort+"/export/temp/", "")
			link.URI = strings.ReplaceAll(link.URI, scheme+"://"+util.LocalHost+":6806/export/temp/", "")
			// 将本地资源 URL 转换为导出目录中的相对路径。
			link.URI = strings.ReplaceAll(link.URI, scheme+"://"+util.LocalHost+":"+util.ServerPort+"/", "")
			link.URI = strings.ReplaceAll(link.URI, scheme+"://"+util.LocalHost+":6806/", "")
		}
		link.URI, _ = url.PathUnescape(link.URI)
		sourceURI := link.URI
		if exported != nil {
			var sourceErr error
			sourceURI, sourceErr = pdfAssetSourceURI(assetLink.annotation.URI)
			if sourceErr != nil {
				return sourceErr
			}
		}
		if idx := strings.Index(link.URI, "?"); 0 < idx {
			link.URI = link.URI[:idx]
		}

		if !removeAssets {
			if exported != nil {
				var copyErr error
				link.URI, copyErr = exported.copy(sourceURI)
				if copyErr != nil {
					return copyErr
				}
				if parsed, parseErr := url.Parse(assetLink.annotation.URI); parseErr == nil && parsed.Fragment != "" {
					link.URI += "#" + parsed.EscapedFragment()
				}
			}
			// 不移除资源文件夹的话将超链接指向资源文件夹
			// 加密资源的 link.URI 需要保留 ?box= 上下文，否则导出的 PDF 链接无法解析
			if idx := strings.Index(sourceURI, "?"); exported == nil && 0 < idx {
				if strings.Contains(sourceURI[idx:], "box=") {
					link.URI = sourceURI
				}
			}
			if 1 > len(linkMap[link.Page]) {
				linkMap[link.Page] = []model.AnnotationRenderer{link}
			} else {
				linkMap[link.Page] = append(linkMap[link.Page], link)
			}

			continue
		}

		// 移除资源文件夹的话使用内嵌附件

		absPath, getErr := GetAssetAbsPathInBox(sourceURI, boxID)
		if nil != getErr {
			if exported != nil {
				return getErr
			}
			continue
		}
		embedPath := absPath
		if IsEncryptedAssetPath(absPath) {
			assetBoxID := util.BoxIDFromDataPath(absPath)
			plain, readErr := readAssetBytesInBox(assetBoxID, sourceURI, false)
			if nil != readErr {
				logging.LogWarnf("read encrypted asset [%s] failed: %s", sourceURI, readErr)
				if exported != nil {
					return readErr
				}
				continue
			}
			// 加密笔记本的临时资源归入 boxID 子目录，确保 LockBox 清理和服务端校验锁定状态
			pdfAssetsDir := filepath.Join(util.TempDir, "export", assetBoxID, "pdf-assets")
			if mkErr := os.MkdirAll(pdfAssetsDir, 0755); mkErr != nil {
				logging.LogWarnf("mkdir pdf-assets [%s] failed: %s", pdfAssetsDir, mkErr)
				if exported != nil {
					return mkErr
				}
				continue
			}
			embedPath = filepath.Join(pdfAssetsDir, gulu.Rand.String(7)+"-"+filepath.Base(AssetPathWithoutQuery(sourceURI)))
			if writeErr := util.WriteUserFile(embedPath, plain); nil != writeErr {
				logging.LogWarnf("write temp embedded asset [%s] failed: %s", embedPath, writeErr)
				if exported != nil {
					return writeErr
				}
				continue
			}
			defer os.Remove(embedPath)
		}

		ir, newErr := pdfCtx.XRefTable.NewEmbeddedFileStreamDict(embedPath)
		if nil != newErr {
			logging.LogWarnf("new embedded file stream dict failed: %s", newErr)
			if exported != nil {
				return newErr
			}
			continue
		}

		fn := filepath.Base(AssetPathWithoutQuery(sourceURI))
		fileSpecDict, newErr := pdfCtx.XRefTable.NewFileSpecDict(fn, fn, "attached by SiYuan", *ir)
		if nil != newErr {
			logging.LogWarnf("new file spec dict failed: %s", newErr)
			if exported != nil {
				return newErr
			}
			continue
		}

		ir, indErr := pdfCtx.XRefTable.IndRefForNewObject(fileSpecDict)
		if nil != indErr {
			logging.LogWarnf("ind ref for new object failed: %s", indErr)
			if exported != nil {
				return indErr
			}
			continue
		}

		// 附件注解放在前端预留的链接尾部空间内。
		lx := link.Rect.LL.X + link.Rect.Width() - link.Rect.Height()
		ly := link.Rect.LL.Y
		w := link.Rect.Height()
		h := link.Rect.Height()

		d := types.Dict(
			map[string]types.Object{
				"Type":         types.Name("Annot"),
				"Subtype":      types.Name("FileAttachment"),
				"Contents":     types.StringLiteral(""),
				"Rect":         types.RectForWidthAndHeight(lx, ly, w, h).Array(),
				"P":            link.P,
				"M":            now,
				"F":            types.Integer(0),
				"Border":       types.NewIntegerArray(0, 0, 1),
				"C":            types.NewNumberArray(0.5, 0.0, 0.5),
				"CA":           types.Float(0.95),
				"CreationDate": now,
				"Name":         types.Name("Paperclip"),
				"FS":           *ir,
				"NM":           types.StringLiteral(""),
			})

		ann, indErr := pdfCtx.XRefTable.IndRefForNewObject(d)
		if nil != indErr {
			logging.LogWarnf("ind ref for new object failed: %s", indErr)
			if exported != nil {
				return indErr
			}
			continue
		}

		pageDictIndRef, pageErr := pdfCtx.PageDictIndRef(link.Page)
		if nil != pageErr {
			logging.LogWarnf("page dict ind ref failed: %s", pageErr)
			if exported != nil {
				return pageErr
			}
			continue
		}

		d, defErr := pdfCtx.DereferenceDict(*pageDictIndRef)
		if nil != defErr {
			logging.LogWarnf("dereference dict failed: %s", defErr)
			if exported != nil {
				return defErr
			}
			continue
		}

		if 1 > len(attachmentMap[link.Page]) {
			attachmentMap[link.Page] = []*types.IndirectRef{ann}
		} else {
			attachmentMap[link.Page] = append(attachmentMap[link.Page], ann)
		}
	}

	if 0 < len(linkMap) {
		if _, addErr := pdfcpu.AddAnnotationsMap(pdfCtx, linkMap, false); nil != addErr {
			logging.LogErrorf("add annotations map failed: %s", addErr)
			if exported != nil {
				return addErr
			}
		}
	}

	// 添加附件注解指向内嵌的附件
	for page, anns := range attachmentMap {
		pageDictIndRef, pageErr := pdfCtx.PageDictIndRef(page)
		if nil != pageErr {
			logging.LogWarnf("page dict ind ref failed: %s", pageErr)
			if exported != nil {
				return pageErr
			}
			continue
		}

		pageDict, defErr := pdfCtx.DereferenceDict(*pageDictIndRef)
		if nil != defErr {
			logging.LogWarnf("dereference dict failed: %s", defErr)
			if exported != nil {
				return defErr
			}
			continue
		}

		array := types.Array{}
		for _, ann := range anns {
			array = append(array, *ann)
		}

		obj, found := pageDict.Find("Annots")
		if !found {
			pageDict.Insert("Annots", array)
			pdfCtx.EnsureVersionForWriting()
			continue
		}

		ir, ok := obj.(types.IndirectRef)
		if !ok {
			pageDict.Update("Annots", append(obj.(types.Array), array...))
			pdfCtx.EnsureVersionForWriting()
			continue
		}

		// Annots array is an IndirectReference.

		o, err := pdfCtx.Dereference(ir)
		if err != nil || o == nil {
			if exported != nil {
				return fmt.Errorf("invalid PDF annotation array: %v", err)
			}
			continue
		}

		annots, _ := o.(types.Array)
		entry, ok := pdfCtx.FindTableEntryForIndRef(&ir)
		if !ok {
			if exported != nil {
				return fmt.Errorf("PDF annotation array not found")
			}
			continue
		}
		entry.Object = append(annots, array...)
		pdfCtx.EnsureVersionForWriting()
	}
	return nil
}

func ExportStdMarkdown(id string, opts *ExportOptions) string {
	config := resolveExportOptions(opts)
	formatOpts := exportRenderOptions(opts)
	access := formatOpts.BlockPublishAccess
	if access != nil {
		if !access.allowsRoot(id) || !access.allowsID(id) {
			return ""
		}
		config.InlineMemo = false
	}

	var ret string
	if exportErr := withExportReadLockByBlockID(id, func() error {
		bt := getExportBlockTree(id)
		if nil == bt {
			logging.LogErrorf("block tree [%s] not found", id)
			return nil
		}

		tree, err := filesys.LoadTree(bt.BoxID, bt.Path, NewLute())
		if err != nil {
			return err
		}
		if access != nil {
			access.removeDeniedDescendants(tree.Root)
			if "d" != bt.Type && treenode.GetNodeInTree(tree, bt.ID) == nil {
				return nil
			}
		}
		tree = selectExportTree(tree, bt)
		cloudAssetsBase := ""
		if IsSubscriber() {
			cloudAssetsBase = util.GetCloudAssetsServer() + Conf.GetUser().UserId + "/"
		}

		var defBlockIDs []string
		if 4 == config.BlockRefMode { // 脚注+锚点哈希
			// 导出锚点哈希，这里先记录下所有定义块的 ID
			ast.Walk(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
				if !entering {
					return ast.WalkContinue
				}

				var defID string
				if treenode.IsBlockLink(n) {
					defID = strings.TrimPrefix(n.TextMarkAHref, "siyuan://blocks/")
				} else if treenode.IsBlockRef(n) {
					defID, _, _ = treenode.GetBlockRef(n)
				}

				if "" != defID {
					if defBt := getExportBlockTreeInBox(defID, tree.Box); nil != defBt {
						defBlockIDs = append(defBlockIDs, defID)
						defBlockIDs = gulu.Str.RemoveDuplicatedElem(defBlockIDs)
					}
				}
				return ast.WalkContinue
			})
		}
		defBlockIDs = gulu.Str.RemoveDuplicatedElem(defBlockIDs)

		ret = exportMarkdownContent0(id, tree, markdownExportOptions{
			Config:                     config,
			CloudAssetsBase:            cloudAssetsBase,
			AssetsDestSpace2Underscore: formatOpts.AssetsDestSpace2Underscore,
			AdjustHeadingLevel:         formatOpts.AdjustHeadingLevel,
			ImgTag:                     formatOpts.ImgTag,
			Ext:                        ".md",
			DefBlockIDs:                defBlockIDs,
			References:                 nil,
			FillCSSVar:                 formatOpts.FillCSSVar,
			BoxPaths:                   nil,
			AVPublishFilter:            formatOpts.AVPublishFilter,
			AccessCheckers:             formatOpts.AccessCheckers,
		})
		return nil
	}); exportErr != nil {
		logging.LogErrorf("export std markdown [%s] failed: %s", id, exportErr)
		return ""
	}
	return ret
}

// ExportOptions 为单次导出提供的临时选项，缺省字段（nil）使用全局 Conf.Export 的值。
// 通用部分可被各导出格式复用，Markdown 专属部分仅 Markdown 导出使用。
// 用于「导出 Markdown 参数对话框」https://github.com/siyuan-note/siyuan/issues/17031
type ExportOptions struct {
	Render ExportRenderOptions `json:"-"`
	// 通用部分（PDF/Word/HTML/Markdown 均读取）
	AddTitle              *bool   `json:"addTitle"`              // 是否添加文档标题
	InlineMemo            *bool   `json:"inlineMemo"`            // 是否导出行级备注
	BlockRefMode          *int    `json:"blockRefMode"`          // 内容块引用导出模式
	BlockEmbedMode        *int    `json:"blockEmbedMode"`        // 内容块嵌入导出模式
	FileAnnotationRefMode *int    `json:"fileAnnotationRefMode"` // 文件标注引用导出模式
	BlockRefTextLeft      *string `json:"blockRefTextLeft"`      // 块引锚文本左侧符号
	BlockRefTextRight     *string `json:"blockRefTextRight"`     // 块引锚文本右侧符号
	TagOpenMarker         *string `json:"tagOpenMarker"`         // 标签开始标记符
	TagCloseMarker        *string `json:"tagCloseMarker"`        // 标签结束标记符
	// Markdown 专属部分
	HeadingNumber      *bool `json:"headingNumber"`      // false 省略本次 Markdown 的标题编号，nil 沿用导出设置，true 保留文档编号
	IncludeSubDocs     *bool `json:"includeSubDocs"`     // 是否包含子文档
	IncludeRelatedDocs *bool `json:"includeRelatedDocs"` // 是否包含关联文档
	MarkdownYFM        *bool `json:"markdownYFM"`        // 是否添加 YAML Front Matter
	RemoveAssetsID     *bool `json:"removeAssetsID"`     // 是否移除资源文件名中的 ID
}

// resolveExportOptions 解析单次导出的独立配置快照，缺省选项沿用当前配置，不写入全局配置。
func resolveExportOptions(opts *ExportOptions) (ret conf.Export) {
	ret = *Conf.Export.Load()
	ret.MarkdownHeadingNumber = nil
	if nil != opts {
		if nil != opts.HeadingNumber {
			ret.MarkdownHeadingNumber = new(*opts.HeadingNumber)
		}
		if nil != opts.AddTitle {
			ret.AddTitle = *opts.AddTitle
		}
		if nil != opts.InlineMemo {
			ret.InlineMemo = *opts.InlineMemo
		}
		if nil != opts.BlockRefMode {
			ret.BlockRefMode = *opts.BlockRefMode
		}
		if nil != opts.BlockEmbedMode {
			ret.BlockEmbedMode = *opts.BlockEmbedMode
		}
		if nil != opts.FileAnnotationRefMode {
			ret.FileAnnotationRefMode = *opts.FileAnnotationRefMode
		}
		if nil != opts.BlockRefTextLeft {
			ret.BlockRefTextLeft = *opts.BlockRefTextLeft
		}
		if nil != opts.BlockRefTextRight {
			ret.BlockRefTextRight = *opts.BlockRefTextRight
		}
		if nil != opts.TagOpenMarker {
			ret.TagOpenMarker = *opts.TagOpenMarker
		}
		if nil != opts.TagCloseMarker {
			ret.TagCloseMarker = *opts.TagCloseMarker
		}
		if nil != opts.IncludeSubDocs {
			ret.IncludeSubDocs = *opts.IncludeSubDocs
		}
		if nil != opts.IncludeRelatedDocs {
			ret.IncludeRelatedDocs = *opts.IncludeRelatedDocs
		}
		if nil != opts.MarkdownYFM {
			ret.MarkdownYFM = *opts.MarkdownYFM
		}
		if nil != opts.RemoveAssetsID {
			ret.RemoveAssetsID = *opts.RemoveAssetsID
		}
	}
	return
}

func ExportPandocConvertZipWithOptions(ids []string, pandocTo, ext string, opts *ExportOptions) (name, zipPath string) {
	return exportPandocConvertZipWithConfig(ids, pandocTo, ext, resolveExportOptions(opts))
}

func ExportNotebookMarkdownWithOptions(boxID string, opts *ExportOptions) (zipPath string) {
	return exportNotebookMarkdownWithConfig(boxID, resolveExportOptions(opts))
}

func ExportNotebooksMarkdownWithOptions(boxIDs []string, opts *ExportOptions) (zipPath string) {
	return exportNotebooksMarkdownWithConfig(boxIDs, resolveExportOptions(opts))
}

// ParseExportOptions 从 JSON 请求参数中解析导出选项，未传入的字段保持 nil（沿用全局配置）#17031。
func ParseExportOptions(arg map[string]any) (opts *ExportOptions) {
	opts = &ExportOptions{}
	// 通用部分
	if nil != arg["addTitle"] {
		opts.AddTitle = new(arg["addTitle"].(bool))
	}
	if nil != arg["inlineMemo"] {
		opts.InlineMemo = new(arg["inlineMemo"].(bool))
	}
	if nil != arg["blockRefMode"] {
		opts.BlockRefMode = new(int(arg["blockRefMode"].(float64)))
	}
	if nil != arg["blockEmbedMode"] {
		opts.BlockEmbedMode = new(int(arg["blockEmbedMode"].(float64)))
	}
	if nil != arg["fileAnnotationRefMode"] {
		opts.FileAnnotationRefMode = new(int(arg["fileAnnotationRefMode"].(float64)))
	}
	if nil != arg["blockRefTextLeft"] {
		opts.BlockRefTextLeft = new(arg["blockRefTextLeft"].(string))
	}
	if nil != arg["blockRefTextRight"] {
		opts.BlockRefTextRight = new(arg["blockRefTextRight"].(string))
	}
	if nil != arg["tagOpenMarker"] {
		opts.TagOpenMarker = new(arg["tagOpenMarker"].(string))
	}
	if nil != arg["tagCloseMarker"] {
		opts.TagCloseMarker = new(arg["tagCloseMarker"].(string))
	}
	// Markdown 专属部分
	if nil != arg["headingNumber"] {
		opts.HeadingNumber = new(arg["headingNumber"].(bool))
	}
	if nil != arg["includeSubDocs"] {
		opts.IncludeSubDocs = new(arg["includeSubDocs"].(bool))
	}
	if nil != arg["includeRelatedDocs"] {
		opts.IncludeRelatedDocs = new(arg["includeRelatedDocs"].(bool))
	}
	if nil != arg["markdownYFM"] {
		opts.MarkdownYFM = new(arg["markdownYFM"].(bool))
	}
	if nil != arg["removeAssetsID"] {
		opts.RemoveAssetsID = new(arg["removeAssetsID"].(bool))
	}
	return
}

func exportPandocConvertZipWithConfig(ids []string, pandocTo, ext string, config conf.Export) (name, zipPath string) {
	if len(ids) == 0 {
		return
	}
	block := getExportBlockTree(ids[0])
	if block == nil {
		return
	}
	if IsEncryptedBox(block.BoxID) && !IsBoxUnlocked(block.BoxID) {
		logging.LogErrorf("export pandoc zip [%s] failed: encrypted notebook locked", ids[0])
		return
	}
	box := Conf.Box(block.BoxID)
	baseFolderName := documentTitleText(block.BoxID, block.RootID)
	if "." == baseFolderName {
		baseFolderName = path.Base(block.Path)
	}

	var docPaths []string
	bts := getExportBlockTrees(ids)
	for _, bt := range bts {
		docPaths = append(docPaths, bt.Path)

		if config.IncludeSubDocs {
			listPath := strings.TrimSuffix(bt.Path, ".sy")
			if IsBoxDoc(bt.BoxID, bt.RootID) {
				listPath = "/"
			}
			docFiles := box.ListFiles(listPath)
			for _, docFile := range docFiles {
				if docFile.path == bt.Path {
					continue
				}
				docPaths = append(docPaths, docFile.path)
			}
		}
	}

	defBlockIDs, docPaths := prepareExportTreesWithConfig(docPaths, config, block.BoxID)
	zipPath = exportPandocConvertZip0(archiveExportOptions{
		BoxID:          block.BoxID,
		BaseFolderName: baseFolderName,
		DocPaths:       docPaths,
		DefBlockIDs:    defBlockIDs,
		PandocFrom:     "gfm+footnotes+hard_line_breaks",
		PandocTo:       pandocTo,
		Ext:            ext,
		BoxPaths:       nil,
		Config:         config,
	})
	name = util.GetTreeID(block.Path)
	return
}

func exportNotebookMarkdownWithConfig(boxID string, config conf.Export) (zipPath string) {
	if IsEncryptedBox(boxID) && !IsBoxUnlocked(boxID) {
		logging.LogErrorf("export notebook markdown [%s] failed: encrypted notebook locked", boxID)
		return
	}
	util.PushEndlessProgress(Conf.Language(65))
	defer util.ClearPushProgress(100)

	box := Conf.Box(boxID)
	if nil == box {
		logging.LogErrorf("not found box [%s]", boxID)
		return
	}

	var docPaths []string
	docFiles := box.ListFiles("/")
	for _, docFile := range docFiles {
		docPaths = append(docPaths, docFile.path)
	}

	defBlockIDs, docPaths := prepareExportTreesWithConfig(docPaths, config, boxID)
	zipPath = exportPandocConvertZip0(archiveExportOptions{
		BoxID:          boxID,
		BaseFolderName: box.Name,
		DocPaths:       docPaths,
		DefBlockIDs:    defBlockIDs,
		PandocFrom:     "",
		PandocTo:       "",
		Ext:            ".md",
		BoxPaths:       nil,
		Config:         config,
	})
	return
}

func exportNotebooksMarkdownWithConfig(boxIDs []string, config conf.Export) (zipPath string) {
	boxIDs = gulu.Str.RemoveDuplicatedElem(boxIDs)
	if len(boxIDs) < 1 {
		return
	}

	util.PushEndlessProgress(Conf.Language(65))
	defer util.ClearPushProgress(100)

	var boxes []*Box
	trees := map[string]*parse.Tree{}
	defBlockIDs := []string{}
	for _, boxID := range boxIDs {
		box := Conf.Box(boxID)
		if nil == box || IsEncryptedBox(boxID) {
			return
		}
		boxes = append(boxes, box)
		for _, docFile := range box.ListFiles("/") {
			if docFile.path == boxDocPath(boxID) {
				continue
			}
			rootID := util.GetTreeID(docFile.path)
			tree, err := LoadTreeByBlockIDInExactBox(rootID, boxID)
			if nil != err {
				continue
			}
			exportRefTreesWithConfig(tree, &defBlockIDs, trees, config)
		}
	}
	if len(trees) < 1 {
		return
	}

	boxPaths := exportNotebookMarkdownPaths(boxes, trees)
	rootIDs := make([]string, 0, len(trees))
	for rootID := range trees {
		rootIDs = append(rootIDs, "/"+rootID+".sy")
	}
	sort.Strings(rootIDs)
	zipPath = exportPandocConvertZip0(archiveExportOptions{
		BoxID:          "",
		BaseFolderName: exportNotebooksBaseName(boxes),
		DocPaths:       rootIDs,
		DefBlockIDs:    defBlockIDs,
		PandocFrom:     "",
		PandocTo:       "",
		Ext:            ".md",
		BoxPaths:       boxPaths,
		Config:         config,
	})
	return
}

func exportNotebookMarkdownPaths(boxes []*Box, trees map[string]*parse.Tree) map[string]string {
	ret := map[string]string{}
	used := map[string]struct{}{}
	addBox := func(boxID, name string) {
		name = exportDocumentFileName(name, boxID)
		if name == "" {
			name = boxID
		}
		candidate := name
		if _, ok := used[exportPathComparison(candidate)]; ok {
			candidate = name + "-" + boxID
		}
		for index := 2; ; index++ {
			if _, ok := used[exportPathComparison(candidate)]; !ok {
				break
			}
			candidate = name + "-" + boxID + "-" + strconv.Itoa(index)
		}
		used[exportPathComparison(candidate)] = struct{}{}
		ret[boxID] = candidate
	}
	for _, box := range boxes {
		addBox(box.ID, box.Name)
	}
	var relatedBoxIDs []string
	for _, tree := range trees {
		if _, ok := ret[tree.Box]; !ok {
			relatedBoxIDs = append(relatedBoxIDs, tree.Box)
		}
	}
	relatedBoxIDs = gulu.Str.RemoveDuplicatedElem(relatedBoxIDs)
	sort.Strings(relatedBoxIDs)
	for _, boxID := range relatedBoxIDs {
		if box := Conf.Box(boxID); nil != box {
			addBox(boxID, box.Name)
		}
	}
	return ret
}

func yfm(docIAL map[string]string) string {
	// 导出 Markdown 文件时开头附上一些元数据 https://github.com/siyuan-note/siyuan/issues/6880

	buf := bytes.Buffer{}
	buf.WriteString("---\n")
	var title, created, updated, tags string
	for k, v := range docIAL {
		if "id" == k {
			createdTime, parseErr := time.ParseInLocation("20060102150405", util.TimeFromID(v), time.Local)
			if nil == parseErr {
				created = createdTime.Format(time.RFC3339)
			}
			continue
		}
		if "title" == k {
			title = v
			continue
		}
		if "updated" == k {
			updatedTime, parseErr := time.ParseInLocation("20060102150405", v, time.Local)
			if nil == parseErr {
				updated = updatedTime.Format(time.RFC3339)
			}
			continue
		}
		if "tags" == k {
			tags = v
			continue
		}
	}
	if "" != title {
		buf.WriteString("title: ")
		buf.WriteString(title)
		buf.WriteString("\n")
	}
	if "" == updated {
		updated = time.Now().Format(time.RFC3339)
	}
	if "" == created {
		created = updated
	}
	buf.WriteString("date: ")
	buf.WriteString(created)
	buf.WriteString("\n")
	buf.WriteString("lastmod: ")
	buf.WriteString(updated)
	buf.WriteString("\n")
	if "" != tags {
		buf.WriteString("tags:\n")
		tagLines := strings.SplitSeq(tags, ",")
		for tag := range tagLines {
			buf.WriteString("  - '")
			tag = strings.ReplaceAll(tag, "'", "''")
			buf.WriteString(tag)
			buf.WriteString("'\n")
		}
	}
	buf.WriteString("---\n\n")
	return buf.String()
}

// treeToSYJSON 把内存中的 tree 序列化为 .sy 格式的明文 JSON 字节。
// 用于导出 .sy.zip：加密笔记本的 tree 已被 filesys.LoadTree 透明解密成明文，
// 这里重新序列化（而非 filelock.ReadFile 直接读盘，那会拿到密文）。
// 与 filesys.prepareWriteTree 的区别：无 UpsertBlockTree 写库副作用、路径无关，纯序列化。
func treeToSYJSON(tree *parse.Tree) (data []byte) {
	treenode.UpgradeSpec(tree)
	luteEngine := util.NewLute()
	renderer := render.NewJSONRenderer(tree, luteEngine.RenderOptions, luteEngine.ParseOptions)
	data = renderer.Render()
	if !util.UseSingleLineSave.Load() {
		buf := bytes.Buffer{}
		buf.Grow(1024 * 1024 * 2)
		if err := json.Indent(&buf, data, "", "\t"); err != nil {
			logging.LogErrorf("json indent failed: %s", err)
			return
		}
		data = buf.Bytes()
	}
	return
}

// exportBoxSYZip 使用调用方给定的导出配置导出整个笔记本，不改写全局导出配置。
func exportBoxSYZip(boxID string, config conf.Export) (zipPath string) {
	util.PushEndlessProgress(Conf.Language(65))
	defer util.ClearPushProgress(100)

	box := Conf.Box(boxID)
	if nil == box {
		logging.LogErrorf("not found box [%s]", boxID)
		return
	}
	baseFolderName := box.Name

	var docPaths []string
	docFiles := box.ListFiles("/")
	for _, docFile := range docFiles {
		docPaths = append(docPaths, docFile.path)
	}
	zipPath = exportSYZipWithConfig(boxID, "/", baseFolderName, docPaths, true, config)
	return
}

func exportSYZip(boxID, rootDirPath, baseFolderName string, docPaths []string, includeBoxConf bool) (zipPath string) {
	return exportSYZipWithConfig(boxID, rootDirPath, baseFolderName, docPaths, includeBoxConf, resolveExportOptions(nil))
}

func exportSYZipWithConfig(boxID, rootDirPath, baseFolderName string, docPaths []string, includeBoxConf bool, config conf.Export) (zipPath string) {
	if err := filesys.CheckDocumentAddressing(boxID); err != nil {
		util.PushErrMsg(err.Error(), 7000)
		return
	}
	confFlashcardSnapshot := Conf.LoadFlashcard()

	defer util.ClearPushProgress(100)
	if err := recoverSortConfAppend(filepath.Join(util.DataDir, boxID, ".siyuan", "sort.json")); err != nil {
		logging.LogErrorf("recover export sort conf failed: %s", err)
		return
	}
	if err := prepareExportAssets(boxID, docPaths); err != nil {
		util.PushErrMsg(err.Error(), 7000)
		return
	}

	baseFolderName = exportDocumentFileName(baseFolderName, boxID)
	box := Conf.Box(boxID)

	// 加密笔记本的导出全程持读锁，并把明文中间目录与产物写到 temp/export/<boxID>/sy/<exportID>/ 受控目录下，
	// 以便 LockBox 清理与托管下载校验。普通笔记本保持既有以 boxName 为名的导出路径，行为不变。
	encrypted := IsEncryptedBox(boxID)
	var exportID string
	if encrypted {
		HoldBoxReadLock(boxID)
		defer ReleaseBoxReadLock(boxID)
		if _, dekErr := GetDEKIfUnlocked(boxID); dekErr != nil {
			logging.LogErrorf("export .sy.zip of encrypted box [%s] failed: locked", boxID)
			return
		}
		var idErr error
		exportID, idErr = newManagedEncryptedExportID()
		if idErr != nil {
			logging.LogErrorf("new export id failed: %s", idErr)
			return
		}
	}
	exportDir := filepath.Join(util.TempDir, "export", normalExportTempName(baseFolderName))
	if encrypted {
		exportDir = filepath.Join(util.TempDir, "export", boxID, "sy", exportID)
	} else {
		// 同名导出共享暂存路径，串行处理以免清理其他请求正在写入的文件。
		filelock.Lock(exportDir)
		defer filelock.Unlock(exportDir)
		if err := os.RemoveAll(exportDir); err != nil {
			logging.LogErrorf("clear export temp folder [%s] failed: %s", exportDir, err)
			return
		}
	}
	if err := os.MkdirAll(exportDir, 0755); err != nil {
		logging.LogErrorf("create export temp folder failed: %s", err)
		return
	}
	defer os.RemoveAll(exportDir)
	if includeBoxConf {
		boxConf := box.GetConf()
		boxConf.Sort = 0
		boxConf.Closed = true
		boxConf.RefCreateSaveBox = ""
		boxConf.DocCreateSaveBox = ""
		boxConf.Encrypted = false
		boxConf.BoxCrypt = nil
		// 分享用的明文导出仅包含可识别的笔记本设置。
		boxConf.Extra = nil
		confData, marshalErr := gulu.JSON.MarshalIndentJSON(boxConf, "", "  ")
		if marshalErr != nil {
			logging.LogErrorf("marshal export notebook conf failed: %s", marshalErr)
			return
		}
		confDir := filepath.Join(exportDir, ".siyuan")
		if mkdirErr := os.MkdirAll(confDir, 0755); mkdirErr != nil {
			logging.LogErrorf("create export notebook conf dir failed: %s", mkdirErr)
			return
		}
		if writeErr := os.WriteFile(filepath.Join(confDir, "conf.json"), confData, 0644); writeErr != nil {
			logging.LogErrorf("write export notebook conf failed: %s", writeErr)
			return
		}
		sourceBoxDocMetaPath := boxDocMetaPath(boxID)
		if filelock.IsExist(sourceBoxDocMetaPath) {
			if copyErr := util.CopyUserFile(sourceBoxDocMetaPath, filepath.Join(confDir, boxDocMetaName)); copyErr != nil {
				logging.LogErrorf("copy export notebook document metadata failed: %s", copyErr)
				return
			}
		}
	}

	trees := map[string]*parse.Tree{}
	refTrees := map[string]*parse.Tree{}
	luteEngine := util.NewLute()
	for i, p := range docPaths {
		if !strings.HasSuffix(p, ".sy") {
			continue
		}

		tree, err := filesys.LoadTree(boxID, p, luteEngine)
		if err != nil {
			continue
		}
		trees[tree.ID] = tree

		util.PushEndlessProgress(Conf.language(65) + " " + fmt.Sprintf(Conf.language(70), fmt.Sprintf("%d/%d %s", i+1, len(docPaths), treenode.ReadDocumentTitle(tree.Root).Text)))
	}

	count := 1
	for _, tree := range trees {
		util.PushEndlessProgress(Conf.language(65) + " " + fmt.Sprintf(Conf.language(70), fmt.Sprintf("%d/%d %s", count, len(docPaths), treenode.ReadDocumentTitle(tree.Root).Text)))

		refs := map[string]*parse.Tree{}
		exportRefTreesWithConfig(tree, &[]string{}, refs, config)
		for refTreeID, refTree := range refs {
			if nil == trees[refTreeID] {
				refTrees[refTreeID] = refTree
			}
		}
		count++
	}

	util.PushEndlessProgress(Conf.Language(65))
	count = 0

	// 按文件夹结构复制选择的树
	// 注意：tree 已被 filesys.LoadTree 透明解密成明文，这里序列化为明文 JSON 写盘
	// （不可 filelock.ReadFile 直接读盘，加密笔记本的磁盘 .sy 是密文）。
	portableAssetOptions := assetReferenceRewriteOptions{rewriteUnmapped: true}
	total := len(trees) + len(refTrees)
	for _, tree := range trees {
		if encrypted {
			rewriteTreeAssetReferences(tree, portableAssetOptions)
			removeFlashcardAttrs(tree)
		}
		writePath := strings.TrimPrefix(tree.Path, rootDirPath)
		writePath = filepath.Join(exportDir, writePath)
		writeFolder := filepath.Dir(writePath)
		if mkdirErr := os.MkdirAll(writeFolder, 0755); nil != mkdirErr {
			logging.LogErrorf("create export temp folder [%s] failed: %s", writeFolder, mkdirErr)
			continue
		}
		if writeErr := os.WriteFile(writePath, treeToSYJSON(tree), 0644); nil != writeErr {
			logging.LogErrorf("write export file [%s] failed: %s", writePath, writeErr)
			continue
		}
		count++

		util.PushEndlessProgress(Conf.language(65) + " " + fmt.Sprintf(Conf.Language(66), fmt.Sprintf("%d/%d ", count, total)+tree.HPath))
	}

	count = 0
	// 引用树放在导出文件夹根路径下
	for treeID, tree := range refTrees {
		if IsEncryptedBox(tree.Box) {
			rewriteTreeAssetReferences(tree, portableAssetOptions)
			removeFlashcardAttrs(tree)
		}
		writePath := filepath.Join(exportDir, treeID+".sy")
		if writeErr := os.WriteFile(writePath, treeToSYJSON(tree), 0644); nil != writeErr {
			logging.LogErrorf("write export file [%s] failed: %s", writePath, writeErr)
			continue
		}
		count++

		util.PushEndlessProgress(Conf.language(65) + " " + fmt.Sprintf(Conf.Language(66), fmt.Sprintf("%d/%d ", count, total)+tree.HPath))
	}

	// 将引用树合并到选择树中，以便后面一次性导出资源文件
	maps.Copy(trees, refTrees)

	// 导出引用的资源文件
	assetPathMap, err := allAssetAbsPaths()
	if nil != err {
		logging.LogWarnf("get assets abs path failed: %s", err)
		return
	}
	copiedAssets := hashset.New()
	for _, tree := range trees {
		var assets []string
		assets = append(assets, getAssetsLinkDests(tree.Root, false)...)
		titleImgPath := treenode.GetDocTitleImgPath(tree.Root) // Export .sy.zip doc title image is not exported https://github.com/siyuan-note/siyuan/issues/8748
		if "" != titleImgPath {
			if util.IsAssetLinkDest([]byte(titleImgPath), false) {
				assets = append(assets, titleImgPath)
			}
		}

		for _, asset := range assets {
			util.PushEndlessProgress(Conf.language(65) + " " + fmt.Sprintf(Conf.language(70), asset))

			asset = string(html.DecodeDestination([]byte(asset)))
			cleanAsset := AssetPathWithoutQuery(asset)

			copyKey := tree.Box + "\x00" + cleanAsset
			if copiedAssets.Contains(copyKey) {
				continue
			}

			srcPath := ""
			if IsEncryptedBox(tree.Box) {
				srcPath, _ = GetAssetAbsPathInBox(asset, tree.Box)
			}
			if "" == srcPath {
				_, srcPath, _ = lookupAssetPath(assetPathMap, cleanAsset)
			}
			if "" == srcPath {
				logging.LogWarnf("get asset [%s] abs path failed", asset)
				continue
			}

			destPath := filepath.Join(exportDir, cleanAsset)
			assetErr := copyAssetDecryptIfEncrypted(srcPath, destPath)
			if nil != assetErr {
				logging.LogErrorf("copy asset from [%s] to [%s] failed: %s", srcPath, destPath, assetErr)
				util.PushErrMsg(assetErr.Error(), 7000)
				return
			}
			copiedAssets.Add(copyKey)

			if !gulu.File.IsDir(srcPath) && strings.HasSuffix(strings.ToLower(srcPath), ".pdf") {
				sya := srcPath + ".sya"
				if filelock.IsExist(sya) {
					// Related PDF annotation information is not exported when exporting .sy.zip https://github.com/siyuan-note/siyuan/issues/7836
					if syaErr := copyAssetDecryptIfEncrypted(sya, destPath+".sya"); nil != syaErr {
						logging.LogErrorf("copy sya from [%s] to [%s] failed: %s", sya, destPath+".sya", syaErr)
					}
				}
			}

			copiedAssets.Add(asset)
		}

		// 复制自定义表情图片
		emojis := emojisInTree(tree)
		for _, emoji := range emojis {
			from := filepath.Join(util.DataDir, emoji)
			to := filepath.Join(exportDir, emoji)
			if copyErr := util.CopyUserFile(from, to); copyErr != nil {
				logging.LogErrorf("copy emojis from [%s] to [%s] failed: %s", from, to, copyErr)
			}
		}
	}

	// 导出数据库 Attribute View export https://github.com/siyuan-note/siyuan/issues/8710
	exportStorageAvDir := filepath.Join(exportDir, "storage", "av")
	var avIDs []string
	avBoxes := map[string]string{}
	for _, tree := range trees {
		ast.Walk(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
			if !entering || !n.IsBlock() {
				return ast.WalkContinue
			}

			if ast.NodeAttributeView == n.Type {
				avIDs = append(avIDs, n.AttributeViewID)
				if IsEncryptedBox(tree.Box) {
					avBoxes[n.AttributeViewID] = tree.Box
				}
			}

			avs := n.IALAttr(av.NodeAttrNameAvs)
			if "" == avs {
				return ast.WalkContinue
			}

			for avID := range strings.SplitSeq(avs, ",") {
				avID = strings.TrimSpace(avID)
				avIDs = append(avIDs, avID)
				if IsEncryptedBox(tree.Box) {
					avBoxes[avID] = tree.Box
				}
			}
			return ast.WalkContinue
		})
	}
	avIDs = gulu.Str.RemoveDuplicatedElem(avIDs)
	for _, avID := range avIDs {
		if !ast.IsNodeIDPattern(avID) {
			continue
		}

		if exportErr := exportAv(avID, avBoxes[avID], exportStorageAvDir, exportDir, assetPathMap); exportErr != nil {
			util.PushErrMsg(exportErr.Error(), 7000)
			return
		}
	}

	if err := exportGlobalAttributeCatalog(box.ID, exportDir, trees); err != nil {
		util.PushErrMsg(err.Error(), 7000)
		return
	}
	if !IsEncryptedBox(box.ID) {
		// 导出闪卡 Export related flashcard data when exporting .sy.zip https://github.com/siyuan-note/siyuan/issues/9372
		exportStorageRiffDir := filepath.Join(exportDir, "storage", "riff")
		deck, loadErr := riff.LoadDeck(exportStorageRiffDir, builtinDeckID, confFlashcardSnapshot.RequestRetention, confFlashcardSnapshot.MaximumInterval, confFlashcardSnapshot.Weights)
		if nil != loadErr {
			logging.LogErrorf("load deck [%s] failed: %s", baseFolderName, loadErr)
		} else {
			if flashcardErr := addExportSYFlashcards(deck, trees); flashcardErr != nil {
				logging.LogErrorf("export flashcards [%s] failed: %s", baseFolderName, flashcardErr)
				util.PushErrMsg(flashcardErr.Error(), 7000)
				return
			}
			if 0 < deck.CountCards() {
				if saveErr := deck.Save(); nil != saveErr {
					logging.LogErrorf("save deck [%s] failed: %s", baseFolderName, saveErr)
					util.PushErrMsg(saveErr.Error(), 7000)
					return
				}
			}
		}
	}

	// 导出自定义排序
	sortPath := filepath.Join(util.DataDir, box.ID, ".siyuan", "sort.json")
	fullSortIDs := map[string]int{}
	sortIDs := map[string]int{}
	var sortData []byte
	var sortErr error
	if filelock.IsExist(sortPath) {
		fullSortIDs, sortErr = readSortConfMap(sortPath)
		if nil != sortErr {
			logging.LogErrorf("read sort conf failed: %s", sortErr)
			return
		}

		if 0 < len(fullSortIDs) {
			for _, tree := range trees {
				if v, ok := fullSortIDs[tree.ID]; ok {
					sortIDs[tree.ID] = v
				}
			}
		}

		if 0 < len(sortIDs) {
			sortData, sortErr = gulu.JSON.MarshalJSON(sortIDs)
			if nil != sortErr {
				logging.LogErrorf("marshal sort conf failed: %s", sortErr)
			}
			if 0 < len(sortData) {
				confDir := filepath.Join(exportDir, ".siyuan")
				if mkdirErr := os.MkdirAll(confDir, 0755); nil != mkdirErr {
					logging.LogErrorf("create export conf folder [%s] failed: %s", confDir, mkdirErr)
				} else {
					sortPath = filepath.Join(confDir, "sort.json")
					if writeErr := os.WriteFile(sortPath, sortData, 0644); nil != writeErr {
						logging.LogErrorf("write sort conf failed: %s", writeErr)
					}
				}
			}
		}
	}

	// 加密笔记本先写 .partial 再原子 rename，并把产物登记为托管下载令牌；普通笔记本保持原行为。
	zipBaseName := baseFolderName + ".sy.zip"
	zipPath = exportDir + ".sy.zip"
	zipPartialPath := zipPath + ".partial"
	if encrypted {
		zipPath = filepath.Join(util.TempDir, "export", boxID, "sy", exportID+"-"+zipBaseName)
		zipPartialPath = zipPath + ".partial"
	}
	defer os.Remove(zipPartialPath)
	zip, err := gulu.Zip.Create(zipPartialPath)
	if err != nil {
		logging.LogErrorf("create export .sy.zip [%s] failed: %s", exportDir, err)
		return ""
	}
	defer zip.Close()

	zipCallback := func(filename string) {
		util.PushEndlessProgress(Conf.language(65) + " " + fmt.Sprintf(Conf.language(253), filename))
	}

	if err = zip.AddDirectory(baseFolderName, exportDir, zipCallback); err != nil {
		logging.LogErrorf("create export .sy.zip [%s] failed: %s", exportDir, err)
		return ""
	}

	if err = zip.Close(); err != nil {
		logging.LogErrorf("close export .sy.zip failed: %s", err)
		return ""
	}
	if err = os.Rename(zipPartialPath, zipPath); err != nil {
		logging.LogErrorf("publish export .sy.zip [%s] failed: %s", zipPath, err)
		return ""
	}

	if encrypted {
		zipPath = "/export/" + registerManagedEncryptedExport(boxID, "sy", zipPath)
	} else {
		zipPath = "/export/" + url.PathEscape(filepath.Base(zipPath))
	}
	return
}

func attributeViewExportError(avID string, err error) error {
	return fmt.Errorf("%s: %w", fmt.Sprintf(Conf.Language(382), avID), err)
}

func exportAv(avID, boxID, exportStorageAvDir, exportFolder string, assetPathMap map[string]string) error {
	// 用 box-aware 路径解析 + 自动解密读取 AV 定义明文（加密笔记本的 AV 在 <boxID>/storage/av/，
	// GetAttributeViewDataPath 只查全局路径会漏；filelock.Copy 会拷密文）。
	avData, readErr := av.ReadAttributeViewDataInBox(avID, boxID)
	if readErr != nil {
		logging.LogErrorf("read attribute view [%s] failed: %s", avID, readErr)
		return attributeViewExportError(avID, readErr)
	}
	if boxID != "" && avData != nil {
		avData, readErr = rewriteAttributeViewDataAssetReferences(avData, assetReferenceRewriteOptions{rewriteUnmapped: true})
		if readErr != nil {
			logging.LogErrorf("rewrite exported attribute view assets [%s] failed: %s", avID, readErr)
			return readErr
		}
	}
	if avData != nil {
		if mkdirErr := os.MkdirAll(exportStorageAvDir, 0755); mkdirErr != nil {
			logging.LogErrorf("create export av folder [%s] failed: %s", exportStorageAvDir, mkdirErr)
			return mkdirErr
		}
		if writeErr := os.WriteFile(filepath.Join(exportStorageAvDir, avID+".json"), avData, 0644); writeErr != nil {
			logging.LogErrorf("write av json failed: %s", writeErr)
			return writeErr
		}
	}

	var attrView *av.AttributeView
	var parseErr error
	if avData == nil {
		parseErr = av.ErrViewNotFound
	} else {
		attrView, parseErr = av.ParseAttributeViewData(avID, avData)
	}
	if parseErr != nil {
		logging.LogErrorf("parse attribute view [%s] failed: %s", avID, parseErr)
		return attributeViewExportError(avID, parseErr)
	}

	if err := copyExportAttributeViewAssets(attrView, boxID, exportFolder, assetPathMap); err != nil {
		return err
	}

	// 级联导出关联列关联的数据库
	return exportRelationAvs(avID, boxID, exportStorageAvDir, exportFolder, assetPathMap)
}

func copyExportAttributeViewAssets(attrView *av.AttributeView, boxID, exportFolder string, assetPathMap map[string]string) error {
	// 导出资源文件列、指向本地资源的 URL 列和富文本中的本地资源 https://github.com/siyuan-note/siyuan/issues/9919
	for _, assetPath := range getAttributeViewAssetsLinkDests(attrView, false, nil) {
		destPath := filepath.Join(exportFolder, AssetPathWithoutQuery(assetPath))
		srcPath := ""
		if boxID != "" {
			srcPath, _ = GetAssetAbsPathInBox(assetPath, boxID)
		}
		if "" == srcPath {
			_, srcPath, _ = lookupAssetPath(assetPathMap, AssetPathWithoutQuery(assetPath))
		}
		if "" == srcPath {
			logging.LogWarnf("get asset [%s] abs path failed", assetPath)
			continue
		}

		if copyErr := copyAssetDecryptIfEncrypted(srcPath, destPath); nil != copyErr {
			logging.LogErrorf("copy asset failed: %s", copyErr)
			return copyErr
		}
	}
	return nil
}

func exportRelationAvs(avID, boxID, exportStorageAvDir, exportFolder string, assetPathMap map[string]string) error {
	avIDs := hashset.New()
	if err := walkRelationAvs(avID, boxID, avIDs); err != nil {
		return err
	}

	for _, v := range avIDs.Values() {
		relAvID := v.(string)
		if relAvID == avID {
			continue
		}
		relAvData, readErr := av.ReadAttributeViewDataInBox(relAvID, boxID)
		if readErr != nil {
			logging.LogErrorf("read relation attribute view [%s] failed: %s", relAvID, readErr)
			return attributeViewExportError(relAvID, readErr)
		}
		if boxID != "" && relAvData != nil {
			relAvData, readErr = rewriteAttributeViewDataAssetReferences(relAvData,
				assetReferenceRewriteOptions{rewriteUnmapped: true})
			if readErr != nil {
				logging.LogErrorf("rewrite exported relation attribute view assets [%s] failed: %s", relAvID, readErr)
				return attributeViewExportError(relAvID, readErr)
			}
		}
		if relAvData == nil {
			return attributeViewExportError(relAvID, av.ErrViewNotFound)
		}
		if writeErr := os.WriteFile(filepath.Join(exportStorageAvDir, relAvID+".json"), relAvData, 0644); writeErr != nil {
			logging.LogErrorf("write av json failed: %s", writeErr)
			return attributeViewExportError(relAvID, writeErr)
		}

		attrView, parseErr := av.ParseAttributeViewData(relAvID, relAvData)
		if parseErr != nil {
			logging.LogErrorf("parse relation attribute view [%s] failed: %s", relAvID, parseErr)
			return attributeViewExportError(relAvID, parseErr)
		}
		if err := copyExportAttributeViewAssets(attrView, boxID, exportFolder, assetPathMap); err != nil {
			return err
		}
	}
	return nil
}

func walkRelationAvs(avID, boxID string, exportAvIDs *hashset.Set) error {
	if exportAvIDs.Contains(avID) || !ast.IsNodeIDPattern(avID) {
		return nil
	}

	data, err := av.ReadAttributeViewDataInBox(avID, boxID)
	if err != nil {
		return attributeViewExportError(avID, err)
	}
	if data == nil {
		// Missing targets and targets outside this storage boundary are not exported.
		return nil
	}
	attrView, err := av.ParseAttributeViewData(avID, data)
	if err != nil {
		return attributeViewExportError(avID, err)
	}

	exportAvIDs.Add(avID)
	for _, keyValues := range attrView.KeyValues {
		switch keyValues.Key.Type {
		case av.KeyTypeRelation: // 导出关联列
			if nil == keyValues.Key.Relation {
				break
			}

			if err := walkRelationAvs(keyValues.Key.Relation.AvID, boxID, exportAvIDs); err != nil {
				return err
			}
		}
	}
	return nil
}

func ExportMarkdownContent(id string, opts *ExportOptions) (hPath, exportedMd string) {
	config := resolveExportOptions(opts)
	formatOpts := exportRenderOptions(opts)

	if exportErr := withExportReadLockByBlockID(id, func() error {
		bt := getExportBlockTree(id)
		if nil == bt {
			return nil
		}

		tree := prepareExportTree(bt)
		hPath = tree.HPath
		exportedMd = exportMarkdownContent0(id, tree, markdownExportOptions{
			Config:                     config,
			CloudAssetsBase:            "",
			AssetsDestSpace2Underscore: false,
			AdjustHeadingLevel:         formatOpts.AdjustHeadingLevel,
			ImgTag:                     formatOpts.ImgTag,
			Ext:                        ".md",
			DefBlockIDs:                nil,
			References:                 nil,
			FillCSSVar:                 formatOpts.FillCSSVar,
			PreserveTaskMarkers:        formatOpts.PreserveTaskMarkers,
			BoxPaths:                   nil,
			AVPublishFilter:            nil,
		})
		docIAL := parse.IAL2Map(tree.Root.KramdownIAL)
		if config.MarkdownYFM {
			exportedMd = yfm(docIAL) + exportedMd
		}
		return nil
	}); exportErr != nil {
		logging.LogErrorf("export markdown content [%s] failed: %s", id, exportErr)
		return
	}
	return
}

func exportMarkdownContent(rootID string, exportOpts markdownExportOptions) (tree *parse.Tree, exportedMd string, isEmpty bool) {
	config := exportOpts.Config
	ext, exportRefMode := exportOpts.Ext, config.BlockRefMode
	defBlockIDs, references, boxPaths := exportOpts.DefBlockIDs, exportOpts.References, exportOpts.BoxPaths
	tree, err := LoadTreeByBlockID(rootID)
	if err != nil {
		logging.LogErrorf("load tree by block id [%s] failed: %s", rootID, err)
		return
	}

	refCount := sql.QueryRootChildrenRefCountInBox(tree.ID, tree.Box)
	if !config.MarkdownYFM && treenode.ContainOnlyDefaultIAL(tree) && 1 > len(refCount) {
		for c := tree.Root.FirstChild; nil != c; c = c.Next {
			if ast.NodeParagraph == c.Type {
				isEmpty = nil == c.FirstChild
				if !isEmpty {
					break
				}
			} else {
				isEmpty = false
				break
			}
		}
	}

	exportedMd = exportMarkdownContent0(rootID, tree, markdownExportOptions{
		Config: conf.Export{
			MarkdownHeadingNumber: config.MarkdownHeadingNumber,
			HeadingNumber:         config.HeadingNumber,
			BlockRefMode:          exportRefMode,
			BlockEmbedMode:        config.BlockEmbedMode,
			FileAnnotationRefMode: config.FileAnnotationRefMode,
			TagOpenMarker:         config.TagOpenMarker,
			TagCloseMarker:        config.TagCloseMarker,
			BlockRefTextLeft:      config.BlockRefTextLeft,
			BlockRefTextRight:     config.BlockRefTextRight,
			AddTitle:              config.AddTitle,
			InlineMemo:            config.InlineMemo,
		},
		CloudAssetsBase:            "",
		AssetsDestSpace2Underscore: false,
		AdjustHeadingLevel:         false,
		ImgTag:                     false,
		Ext:                        ext,
		DefBlockIDs:                defBlockIDs,
		References:                 references,
		FillCSSVar:                 false,
		BoxPaths:                   boxPaths,
		DocumentPaths:              exportOpts.DocumentPaths,
		AVPublishFilter:            nil,
	})
	docIAL := parse.IAL2Map(tree.Root.KramdownIAL)
	if config.MarkdownYFM {
		// 导出 Markdown 时在文档头添加 YFM 开关 https://github.com/siyuan-note/siyuan/issues/7727
		exportedMd = yfm(docIAL) + exportedMd
	}
	return
}

func exportMarkdownContent0(id string, tree *parse.Tree, exportOpts markdownExportOptions) (ret string) {
	numberHeadings := exportOpts.Config.MarkdownHeadingNumber
	if numberHeadings == nil {
		numberHeadings = exportOpts.Config.HeadingNumber
	}
	// Pandoc 格式复用 Markdown 中间态，但不使用 Markdown 编号偏好。
	if exportOpts.Ext != ".md" || (numberHeadings != nil && *numberHeadings) {
		if numberErr := applyHeadingNumbersForExport(tree, getExportBlockTreeInBox(id, tree.Box), false); nil != numberErr {
			logging.LogErrorf("prepare Markdown heading numbers failed: %s", numberErr)
			return ""
		}
	}
	tree, exportTreeErr := exportTree(tree, treeExportOptions{
		Config:           exportOpts.Config,
		WYSIWYG:          false,
		RichTableCells:   false,
		KeepFold:         false,
		AVHiddenCol:      false,
		CustomTitle:      "",
		AddDocAnchorSpan: 0 < len(exportOpts.DefBlockIDs),
		References:       exportOpts.References,
		AVPublishFilter:  exportOpts.AVPublishFilter,
		AccessCheckers:   exportOpts.AccessCheckers,
	})
	if nil != exportTreeErr {
		logging.LogErrorf("prepare Markdown export failed: %s", exportTreeErr)
		return ""
	}
	finishInlineTitles := treenode.MaterializeInlineTitlesForExport(tree.Root)
	defer finishInlineTitles()
	if exportOpts.AdjustHeadingLevel {
		bt := treenode.GetBlockTreeInBox(id, tree.Box)
		adjustHeadingLevel(bt, tree, exportOpts.Config.AddTitle)
	}

	luteEngine := NewLute()
	luteEngine.SetFootnotes(true)
	luteEngine.SetKramdownIAL(false)
	luteEngine.RenderOptions.OmitTableCellIAL = true
	luteEngine.SetExportNormalizeTaskListMarker(!exportOpts.PreserveTaskMarkers)
	if "" != exportOpts.CloudAssetsBase {
		luteEngine.RenderOptions.LinkBase = exportOpts.CloudAssetsBase
	}
	if exportOpts.AssetsDestSpace2Underscore { // 上传到社区图床的资源文件会将空格转为下划线，所以这里也需要将文档内容做相应的转换
		ast.Walk(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
			if !entering {
				return ast.WalkContinue
			}

			if ast.NodeLinkDest == n.Type {
				if util.IsAssetLinkDest(n.Tokens, false) {
					n.Tokens = bytes.ReplaceAll(n.Tokens, []byte(" "), []byte("_"))
				}
			} else if n.IsTextMarkType("a") {
				href := n.TextMarkAHref
				if util.IsAssetLinkDest([]byte(href), false) {
					n.TextMarkAHref = strings.ReplaceAll(href, " ", "_")
				}
			} else if ast.NodeIFrame == n.Type || ast.NodeAudio == n.Type || ast.NodeVideo == n.Type {
				dest := treenode.GetNodeSrcTokens(n)
				if util.IsAssetLinkDest([]byte(dest), false) {
					setAssetsLinkDest(n, dest, strings.ReplaceAll(dest, " ", "_"))
				}
			}
			return ast.WalkContinue
		})
	}

	currentDocPath := exportMarkdownHPath(tree.Box, tree.HPath, exportOpts.BoxPaths)
	if allocated := exportOpts.DocumentPaths.get(tree.Box, tree.ID); allocated != "" {
		currentDocPath = allocated
	}
	currentDocDir := path.Dir(currentDocPath)
	currentDocDir = util.FilterFilePath(currentDocDir)

	var unlinks []*ast.Node
	ast.Walk(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
		if !entering {
			return ast.WalkContinue
		}

		if ast.NodeBr == n.Type {
			if !n.ParentIs(ast.NodeTableCell) {
				// When exporting Markdown, `<br />` nodes in non-tables are replaced with `\n` text nodes https://github.com/siyuan-note/siyuan/issues/9509
				n.InsertBefore(&ast.Node{Type: ast.NodeText, Tokens: []byte("\n")})
				unlinks = append(unlinks, n)
			}
		}

		if 4 == exportOpts.Config.BlockRefMode { // 脚注+锚点哈希
			if n.IsBlock() && (gulu.Str.Contains(n.ID, exportOpts.DefBlockIDs) || exportOpts.References != nil && exportOpts.References.anchorIDs[n.ID]) {
				// 如果是定义块，则在开头处添加锚点
				anchorSpan := treenode.NewSpanAnchor(n.ID)
				if ast.NodeDocument != n.Type {
					firstLeaf := treenode.FirstLeafBlock(n)
					if nil != firstLeaf {
						if ast.NodeTable == firstLeaf.Type {
							firstLeaf.InsertBefore(anchorSpan)
							firstLeaf.InsertBefore(&ast.Node{Type: ast.NodeHardBreak})
						} else {
							if nil != firstLeaf.FirstChild {
								firstLeaf.FirstChild.InsertBefore(anchorSpan)
							} else {
								firstLeaf.AppendChild(anchorSpan)
							}
						}
					} else {
						n.AppendChild(anchorSpan)
					}
				}
			}

			if treenode.IsBlockRef(n) {
				// 如果是引用元素，则将其转换为超链接，指向 xxx.md#block-id
				defID, linkText := getExportBlockRefLinkText(n, exportOpts.Config.BlockRefTextLeft, exportOpts.Config.BlockRefTextRight, tree.Box, nil)
				if exportOpts.References.contains(defID, tree.Box) || exportOpts.References == nil && gulu.Str.Contains(defID, exportOpts.DefBlockIDs) {
					var href string
					bt := getExportBlockTreeInBox(defID, tree.Box)
					if len(exportOpts.BoxPaths) > 0 || exportOpts.References != nil && !IsEncryptedBox(tree.Box) {
						bt = getExportBlockTree(defID)
					}
					if nil != bt {
						href = exportMarkdownHPath(bt.BoxID, bt.HPath+exportOpts.Ext, exportOpts.BoxPaths)
						if allocated := exportOpts.DocumentPaths.get(bt.BoxID, bt.RootID); allocated != "" {
							href = allocated
						}
						if "d" != bt.Type {
							href += "#" + defID
						}
						if tree.ID == bt.RootID {
							href = "#" + defID
						}
					}

					href = exportMarkdownRelativePath(currentDocDir, href)
					blockRefLink := &ast.Node{Type: ast.NodeTextMark, TextMarkType: "a", TextMarkTextContent: linkText, TextMarkAHref: href}
					blockRefLink.KramdownIAL = n.KramdownIAL
					n.InsertBefore(blockRefLink)
					unlinks = append(unlinks, n)
				}
			}
		}
		return ast.WalkContinue
	})
	for _, unlink := range unlinks {
		unlink.Unlink()
	}

	if exportOpts.FillCSSVar {
		fillThemeStyleVar(tree)
	}

	luteEngine.SetUnorderedListMarker("-")
	luteEngine.SetImgTag(exportOpts.ImgTag)
	prepareMarkdownFontFamilyTextMarks(tree.Root)
	finishInlineTitles()
	renderer := render.NewProtyleExportMdRenderer(tree, luteEngine.RenderOptions, luteEngine.ParseOptions)
	ret = gulu.Str.FromBytes(renderer.Render())
	return
}

func exportMarkdownHPath(boxID, hPath string, boxPaths map[string]string) string {
	if boxPath := boxPaths[boxID]; boxPath != "" {
		return path.Join("/", boxPath, strings.TrimPrefix(hPath, "/"))
	}
	return hPath
}

func exportMarkdownRelativePath(currentDocDir, href string) string {
	sameDir := path.Dir(href) == currentDocDir || strings.HasPrefix(href, "#")
	href = util.FilterFilePath(href)
	if sameDir {
		return strings.TrimPrefix(href, strings.TrimRight(currentDocDir, "/")+"/")
	}
	relative, err := filepath.Rel(currentDocDir, href)
	if nil != err {
		logging.LogWarnf("get relative path from [%s] to [%s] failed: %s", currentDocDir, href, err)
		return href
	}
	return filepath.ToSlash(relative)
}

func firstEmbedBlockAccessChecker(checkers []EmbedBlockAccessChecker) EmbedBlockAccessChecker {
	for _, checker := range checkers {
		if nil != checker {
			return checker
		}
	}
	return nil
}

func exportTree(tree *parse.Tree, exportOpts treeExportOptions) (ret *parse.Tree, err error) {
	luteEngine := NewLute()
	accessChecker := firstEmbedBlockAccessChecker(exportOpts.AccessCheckers)
	if access := exportOpts.BlockAccess; access != nil {
		checked := map[string]bool{}
		accessChecker = func(id string) bool {
			if allowed, ok := checked[id]; ok {
				return allowed
			}
			allowed := false
			if access.allowsRoot(id) {
				if bt := treenode.GetBlockTree(id); bt != nil {
					if source, err := filesys.LoadTree(bt.BoxID, bt.Path, luteEngine); err == nil {
						allowed = access.allowsNode(treenode.GetNodeInTree(source, id))
					}
				}
			}
			checked[id] = allowed
			return allowed
		}
	}
	cloned := *tree
	cloned.Root = cloneRenderNode(tree.Root)
	ret = &cloned
	id := tree.Root.ID
	// 标题成为导出副本中的真实标题块，随后与正文一起转换引用、附件和脚注。
	// 不把转换后的脚注节点写回持久化标题源，也不让临时标题片段重复出现在正文。
	if exportOpts.Config.AddTitle {
		title, titleErr := exportDocumentHeading(ret.Root, 1, exportOpts.CustomTitle)
		if titleErr != nil {
			return nil, titleErr
		}
		ret.Root.PrependChild(title)
		title.InsertAfter(&ast.Node{Type: ast.NodeKramdownBlockIAL, Tokens: parse.IAL2Tokens(title.KramdownIAL)})
	}
	ret.Root.DocumentTitle = nil

	// 解析查询嵌入节点
	depth := 0
	resolveEmbedWithPublishAccess(ret.Root, exportOpts.Config.BlockEmbedMode, luteEngine, &[]string{}, &depth, exportOpts.BlockAccess, exportOpts.MarkQueryEmbeds, exportOpts.AccessCheckers...)
	if exportOpts.RichTableCells {
		if err = treenode.MaterializeTableCellRichExport(ret.Root); nil != err {
			return nil, err
		}
	}
	finishInlineTitles := treenode.MaterializeInlineTitlesForExport(ret.Root)
	defer finishInlineTitles()

	// 将当前文档的块超链接转换为引用
	blockLink2Ref(ret)

	// 收集引用转脚注+锚点哈希（可能跨文档递归）
	var refFootnoteOrder []string // 按顺序存储 defID
	refFootnotesByID := make(map[string]*refAsFootnotes)
	if 4 == exportOpts.Config.BlockRefMode {
		depth = 0
		collectFootnotesDefs0(ret, ret.Root, &refFootnoteOrder, refFootnotesByID, &depth, exportOpts.References, accessChecker)
	}

	currentTreeNodeIDs := map[string]bool{}
	ast.Walk(ret.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
		if !entering {
			return ast.WalkContinue
		}

		if treenode.IsPreBlockRef(n) {
			replacePreRef(n, "", "")
		}
		if "" != n.ID {
			currentTreeNodeIDs[n.ID] = true
		}
		return ast.WalkContinue
	})

	var unlinks []*ast.Node
	ast.Walk(ret.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
		if !entering {
			return ast.WalkContinue
		}

		switch n.Type {
		case ast.NodeSuperBlockOpenMarker, ast.NodeSuperBlockLayoutMarker, ast.NodeSuperBlockCloseMarker:
			if !exportOpts.WYSIWYG {
				unlinks = append(unlinks, n)
				return ast.WalkContinue
			}
		case ast.NodeHeading:
			n.SetIALAttr("id", n.ID)
		case ast.NodeMathBlockContent:
			n.Tokens = bytes.TrimSpace(n.Tokens) // 导出 Markdown 时去除公式内容中的首尾空格 https://github.com/siyuan-note/siyuan/issues/4666
			return ast.WalkContinue
		case ast.NodeTextMark:
			if n.IsTextMarkType("inline-memo") {
				if !exportOpts.Config.InlineMemo {
					n.TextMarkInlineMemoContent = ""
				}
			}

			if n.IsTextMarkType("inline-math") {
				n.TextMarkInlineMathContent = strings.TrimSpace(n.TextMarkInlineMathContent)
				return ast.WalkContinue
			} else if treenode.IsFileAnnotationRef(n) {
				refID := n.TextMarkFileAnnotationRefID
				if err = processFileAnnotationRef(refID, n, exportOpts.Config.FileAnnotationRefMode, tree.Box); nil != err {
					return ast.WalkStop
				}
				unlinks = append(unlinks, n)
				return ast.WalkSkipChildren
			} else if n.IsTextMarkType("tag") {
				if !exportOpts.WYSIWYG {
					n.Type = ast.NodeText
					n.Tokens = []byte(exportOpts.Config.TagOpenMarker + n.TextMarkTextContent + exportOpts.Config.TagCloseMarker)
					return ast.WalkContinue
				}
			}
		}

		if !treenode.IsBlockRef(n) {
			return ast.WalkContinue
		}

		defID, _, _ := treenode.GetBlockRef(n)
		if "" != defID && nil != accessChecker && !currentTreeNodeIDs[defID] && !accessChecker(defID) {
			// 不可访问的块引用降级为公开文档中已存储的锚文本，避免加载受保护目标。
			if anchorText := util.UnescapeHTML(n.TextMarkTextContent); "" != anchorText {
				n.InsertBefore(&ast.Node{Type: ast.NodeText, Tokens: []byte(anchorText)})
			}
			unlinks = append(unlinks, n)
			return ast.WalkSkipChildren
		}

		// 处理引用节点
		defID, linkText := getExportBlockRefLinkText(n, exportOpts.Config.BlockRefTextLeft, exportOpts.Config.BlockRefTextRight, tree.Box, exportOpts.BlockAccess)

		switch exportOpts.Config.BlockRefMode {
		case 2: // 锚文本块链
			blockRefLink := &ast.Node{Type: ast.NodeTextMark, TextMarkTextContent: linkText, TextMarkAHref: "siyuan://blocks/" + defID}
			blockRefLink.KramdownIAL = n.KramdownIAL
			blockRefLink.TextMarkType = "a " + n.TextMarkType
			blockRefLink.TextMarkInlineMemoContent = n.TextMarkInlineMemoContent
			n.InsertBefore(blockRefLink)
			unlinks = append(unlinks, n)
		case 3: // 仅锚文本
			blockRefLink := &ast.Node{Type: ast.NodeTextMark, TextMarkType: strings.TrimSpace(strings.ReplaceAll(n.TextMarkType, "block-ref", "")), TextMarkTextContent: linkText}
			blockRefLink.KramdownIAL = n.KramdownIAL
			blockRefLink.TextMarkInlineMemoContent = n.TextMarkInlineMemoContent
			n.InsertBefore(blockRefLink)
			unlinks = append(unlinks, n)
		case 4: // 脚注+锚点哈希
			if currentTreeNodeIDs[defID] {
				// 当前文档内不转换脚注，直接使用锚点哈希 https://github.com/siyuan-note/siyuan/issues/13283
				n.TextMarkType = "a " + n.TextMarkType
				n.TextMarkTextContent = linkText
				n.TextMarkAHref = "#" + defID
				return ast.WalkContinue
			}

			refFoot := refFootnotesByID[defID]
			if nil == refFoot {
				return ast.WalkContinue
			}

			text := &ast.Node{Type: ast.NodeText, Tokens: []byte(linkText)}
			if "block-ref" != n.TextMarkType {
				text.Type = ast.NodeTextMark
				text.TextMarkType = strings.TrimSpace(strings.ReplaceAll(n.TextMarkType, "block-ref", ""))
				text.TextMarkTextContent = linkText
				text.TextMarkInlineMemoContent = n.TextMarkInlineMemoContent
			}
			n.InsertBefore(text)
			n.InsertBefore(&ast.Node{Type: ast.NodeFootnotesRef, Tokens: []byte("^" + refFoot.refNum), FootnotesRefId: refFoot.refNum, FootnotesRefLabel: []byte("^" + refFoot.refNum)})
			unlinks = append(unlinks, n)
		}
		return ast.WalkSkipChildren
	})
	if nil != err {
		return nil, err
	}
	for _, n := range unlinks {
		n.Unlink()
	}

	var footnotesDefBlock *ast.Node
	if 4 == exportOpts.Config.BlockRefMode { // 脚注+锚点哈希
		unlinks = nil
		var footnotesErr error
		footnotesDefBlock, footnotesErr = resolveFootnotesDefs(&refFootnoteOrder, refFootnotesByID, ret, currentTreeNodeIDs, exportOpts.Config.BlockRefTextLeft, exportOpts.Config.BlockRefTextRight, exportOpts.RichTableCells, accessChecker, exportOpts.BlockAccess)
		if nil != footnotesErr {
			return nil, footnotesErr
		}
		if nil != footnotesDefBlock {
			ret.Root.AppendChild(footnotesDefBlock)
		}
	}

	if !exportOpts.Config.AddTitle {
		if 4 == exportOpts.Config.BlockRefMode { // 脚注+锚点哈希
			refRoot := slices.Contains(refFootnoteOrder, id)

			footnotesDefs := ret.Root.ChildrenByType(ast.NodeFootnotesDef)
			for _, footnotesDef := range footnotesDefs {
				ast.Walk(footnotesDef, func(n *ast.Node, entering bool) ast.WalkStatus {
					if !entering {
						return ast.WalkContinue
					}

					if id == n.TextMarkBlockRefID {
						refRoot = true
						return ast.WalkStop
					}
					return ast.WalkContinue
				})
			}

			if refRoot && exportOpts.AddDocAnchorSpan {
				anchorSpan := treenode.NewSpanAnchor(id)
				ret.Root.PrependChild(anchorSpan)
			}
		}
	}

	// 导出时支持导出题头图 https://github.com/siyuan-note/siyuan/issues/4372
	titleImgPath := treenode.GetDocTitleImgPath(ret.Root)
	if "" != titleImgPath && !exportOpts.ExcludeTitleImage {
		p := &ast.Node{Type: ast.NodeParagraph}
		titleImg := &ast.Node{Type: ast.NodeImage}
		titleImg.AppendChild(&ast.Node{Type: ast.NodeBang})
		titleImg.AppendChild(&ast.Node{Type: ast.NodeOpenBracket})
		titleImg.AppendChild(&ast.Node{Type: ast.NodeLinkText, Tokens: []byte("image")})
		titleImg.AppendChild(&ast.Node{Type: ast.NodeCloseBracket})
		titleImg.AppendChild(&ast.Node{Type: ast.NodeOpenParen})
		titleImg.AppendChild(&ast.Node{Type: ast.NodeLinkDest, Tokens: []byte(titleImgPath)})
		titleImg.AppendChild(&ast.Node{Type: ast.NodeCloseParen})
		p.AppendChild(titleImg)
		ret.Root.PrependChild(p)
	}

	unlinks = nil
	var emptyParagraphs []*ast.Node
	foldHidden := map[*ast.Node]bool{}
	ast.Walk(ret.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
		if entering && n.IsBlock() {
			treenode.ClearLegacyHeadingFold(n)
		}
		return ast.WalkContinue
	})
	if exportOpts.KeepFold {
		for _, n := range treenode.CollectFoldHiddenNodes(ret.Root) {
			foldHidden[n] = true
		}
	}
	ast.Walk(ret.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
		if !entering {
			return ast.WalkContinue
		}

		// 支持按照现有折叠状态导出 PDF https://github.com/siyuan-note/siyuan/issues/5941
		if !exportOpts.KeepFold {
			// 块折叠以后导出 HTML/PDF 固定展开 https://github.com/siyuan-note/siyuan/issues/4064
			n.RemoveIALAttr("fold")
		} else if foldHidden[n] {
			unlinks = append(unlinks, n)
			return ast.WalkSkipChildren
		}

		// 导出时去掉内容块闪卡样式 https://github.com/siyuan-note/siyuan/issues/7374
		if n.IsBlock() {
			n.RemoveIALAttr(NodeAttrRiffDecks)
		}

		switch n.Type {
		case ast.NodeParagraph:
			if nil == n.FirstChild {
				// 空的段落块需要补全文本展位，否则后续格式化后再解析树会语义不一致 https://github.com/siyuan-note/siyuan/issues/5806
				emptyParagraphs = append(emptyParagraphs, n)
			}
		case ast.NodeWidget:
			// 挂件块导出 https://github.com/siyuan-note/siyuan/issues/3834 https://github.com/siyuan-note/siyuan/issues/6188

			if exportOpts.WYSIWYG {
				exportHtmlVal := n.IALAttr("data-export-html")
				if "" != exportHtmlVal {
					htmlBlock := &ast.Node{Type: ast.NodeHTMLBlock, Tokens: []byte(exportHtmlVal)}
					n.InsertBefore(htmlBlock)
					unlinks = append(unlinks, n)
					return ast.WalkContinue
				}
			}

			exportMdVal := n.IALAttr("data-export-md")
			exportMdVal = html.UnescapeString(exportMdVal) // 导出 `data-export-md` 时未解析代码块与行内代码内的转义字符 https://github.com/siyuan-note/siyuan/issues/4180
			if "" != exportMdVal {
				luteEngine0 := util.NewLute()
				luteEngine0.SetYamlFrontMatter(true) // 挂件导出属性 `data-export-md` 支持 YFM https://github.com/siyuan-note/siyuan/issues/7752
				exportMdTree := parse.Parse("", []byte(exportMdVal), luteEngine0.ParseOptions)
				var insertNodes []*ast.Node
				for c := exportMdTree.Root.FirstChild; nil != c; c = c.Next {
					if ast.NodeKramdownBlockIAL != c.Type {
						insertNodes = append(insertNodes, c)
					}
				}
				for _, insertNode := range insertNodes {
					n.InsertBefore(insertNode)
				}
				unlinks = append(unlinks, n)
			}
		case ast.NodeSuperBlockOpenMarker, ast.NodeSuperBlockLayoutMarker, ast.NodeSuperBlockCloseMarker:
			if !exportOpts.WYSIWYG {
				unlinks = append(unlinks, n)
			}
		}

		if ast.NodeText != n.Type {
			return ast.WalkContinue
		}

		// Shift+Enter 换行在导出为 Markdown 时使用硬换行 https://github.com/siyuan-note/siyuan/issues/3458
		n.Tokens = bytes.ReplaceAll(n.Tokens, []byte("\n"), []byte("  \n"))
		return ast.WalkContinue
	})
	for _, n := range unlinks {
		n.Unlink()
	}
	for _, emptyParagraph := range emptyParagraphs {
		if exportOpts.DOCX {
			// 空 span 让 Pandoc 保留段落，无需在 Word 正文中写入占位字符或换行。
			emptyParagraph.AppendChild(&ast.Node{Type: ast.NodeInlineHTML, Tokens: []byte("<span></span>")})
			continue
		}
		emptyParagraph.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(editor.Zwj)})
	}

	unlinks = nil
	// Attribute View export https://github.com/siyuan-note/siyuan/issues/8710
	var attrViewRichErr error
	ast.Walk(ret.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
		if !entering {
			return ast.WalkContinue
		}

		if ast.NodeAttributeView != n.Type {
			return ast.WalkContinue
		}

		avID := n.AttributeViewID
		avBoxID := ""
		if IsEncryptedBox(tree.Box) {
			avBoxID = tree.Box
		}
		// 数据库定义只能从文档所在的加密边界读取，普通文档不能回退到已解锁的加密笔记本。
		if avJSONPath, _ := av.FindAttributeViewPathInBox(avID, avBoxID); "" == avJSONPath {
			return ast.WalkContinue
		}

		attrView, err := av.ParseAttributeViewInBox(avID, avBoxID)
		if err != nil {
			logging.LogErrorf("parse attribute view [%s] failed: %s", avID, err)
			return ast.WalkContinue
		}

		viewID := n.IALAttr(av.NodeAttrView)
		view, err := resolveAttributeViewView(attrView, viewID, "", "")
		if err != nil {
			logging.LogErrorf("get attribute view [%s] failed: %s", avID, err)
			return ast.WalkContinue
		}

		renderContext := sql.NewAttributeViewRenderContext()
		renderContext.ReadGlobalAttributes = exportOpts.AVPublishFilter == nil
		table := getAttrViewTable(attrView, view, "", renderContext)
		if attrViewRichErr = renderContext.GlobalAttributeError; attrViewRichErr != nil {
			return ast.WalkStop
		}

		// 遵循视图过滤和排序规则 Use filtering and sorting of current view settings when exporting database blocks https://github.com/siyuan-note/siyuan/issues/10474
		cachedAttrViews := map[string]*av.AttributeView{}
		rollupFurtherCollections := sql.GetFurtherCollectionsWithContext(attrView, cachedAttrViews, renderContext)
		if attrViewRichErr = renderContext.GlobalAttributeError; attrViewRichErr != nil {
			return ast.WalkStop
		}
		filterContext, contextErr := resolveAttributeViewFilterContext(attrView, view, n.ID)
		if nil != contextErr {
			logging.LogErrorf("resolve attribute view [%s] filter context failed: %s", avID, contextErr)
			table.Rows = nil
		} else {
			av.FilterWithContext(table, attrView, rollupFurtherCollections, cachedAttrViews, filterContext)
		}
		av.Sort(table, attrView)

		// 发布读者的导出结果不得包含绑定到不可访问文档的行和单元格，与渲染路径保持同一套过滤规则
		table = filterExportAttributeViewTableRows(exportOpts.AVPublishFilter, table, avID, n.ID)

		aligns := getAttrViewTableAligns(table, exportOpts.AVHiddenCol)
		mdTable := &ast.Node{Type: ast.NodeTable, TableAligns: aligns}
		if exportOpts.WYSIWYG {
			if !view.HideAttrViewName && "" != strings.TrimSpace(attrView.Name) {
				caption := "<caption>" + html.EscapeHTMLStr(attrView.Name) + "</caption>"
				mdTable.SetIALAttr("caption", html.EscapeHTMLStr(caption))
			}
			var colStyles []string
			for _, col := range table.Columns {
				if exportOpts.AVHiddenCol && col.Hidden {
					continue
				}
				style := ""
				if width := av.FilterWidthValue(col.Width); "" != width {
					style = "width: " + width + ";"
				}
				colStyles = append(colStyles, style)
			}
			mdTable.SetIALAttr("colgroup", strings.Join(colStyles, "|"))
		}
		mdTableHead := &ast.Node{Type: ast.NodeTableHead}
		mdTable.AppendChild(mdTableHead)
		mdTableHeadRow := &ast.Node{Type: ast.NodeTableRow, TableAligns: aligns}
		mdTableHead.AppendChild(mdTableHeadRow)
		alignIndex := 0
		for _, col := range table.Columns {
			if exportOpts.AVHiddenCol && col.Hidden {
				// 按需跳过隐藏列 Improve database table view exporting https://github.com/siyuan-note/siyuan/issues/12232
				continue
			}

			cell := &ast.Node{Type: ast.NodeTableCell, TableCellAlign: aligns[alignIndex]}
			if exportOpts.WYSIWYG {
				cell.SetIALAttr("style", "white-space: nowrap;")
			}
			alignIndex++
			name := col.Name
			if !exportOpts.WYSIWYG {
				name = string(lex.EscapeProtyleMarkers([]byte(col.Name)))
				name = strings.ReplaceAll(name, "\\|", "|")
				name = strings.ReplaceAll(name, "|", "\\|")
			}
			cell.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(name)})
			mdTableHeadRow.AppendChild(cell)
		}

		rowNum := 1
		for _, row := range table.Rows {
			mdTableRow := &ast.Node{Type: ast.NodeTableRow, TableAligns: aligns}
			mdTable.AppendChild(mdTableRow)
			alignIndex = 0
			for columnIndex, cell := range row.Cells {
				if exportOpts.AVHiddenCol {
					if columnIndex < len(table.Columns) && table.Columns[columnIndex].Hidden {
						continue
					}
					if nil != cell.Value {
						if col := table.GetColumn(cell.Value.KeyID); nil != col && col.Hidden {
							continue
						}
					}
				}

				cellAlign := 0
				if alignIndex < len(aligns) {
					cellAlign = aligns[alignIndex]
				}
				mdTableCell := &ast.Node{Type: ast.NodeTableCell, TableCellAlign: cellAlign}
				alignIndex++
				mdTableRow.AppendChild(mdTableCell)
				var val string
				if nil != cell.Value {
					col := table.GetColumn(cell.Value.KeyID)
					if nil != col && "" != strings.TrimSpace(col.RenderTemplate) {
						val = cell.Value.RenderedContent
						val = strings.ReplaceAll(val, "\\|", "|")
						val = strings.ReplaceAll(val, "|", "\\|")
						if col.Wrap {
							lines := strings.SplitSeq(val, "\n")
							for line := range lines {
								mdTableCell.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(line)})
								mdTableCell.AppendChild(&ast.Node{Type: ast.NodeHardBreak})
							}
						} else {
							val = strings.ReplaceAll(val, "\n", " ")
							mdTableCell.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(val)})
						}
						continue
					}
					if av.KeyTypeBlock == cell.Value.Type {
						if nil != cell.Value.Block {
							if cell.Value.Block.Rich != nil {
								if attrViewRichErr = appendAttributeViewPrimaryRichExport(mdTableCell, cell.Value, exportOpts.RichTableCells); attrViewRichErr != nil {
									return ast.WalkStop
								}
								continue
							}
							val = cell.Value.Block.Content
							if !exportOpts.WYSIWYG {
								val = string(lex.EscapeProtyleMarkers([]byte(val)))
								val = strings.ReplaceAll(val, "\\|", "|")
								val = strings.ReplaceAll(val, "|", "\\|")
							}
							col := table.GetColumn(cell.Value.KeyID)
							if nil != col && col.Wrap {
								lines := strings.SplitSeq(val, "\n")
								for line := range lines {
									mdTableCell.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(line)})
									mdTableCell.AppendChild(&ast.Node{Type: ast.NodeHardBreak})
								}
							} else {
								val = strings.ReplaceAll(val, "\n", " ")
								mdTableCell.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(val)})
							}
							continue
						}
					} else if av.KeyTypeText == cell.Value.Type {
						if nil != cell.Value.Text {
							if cell.Value.Text.IsRich() {
								if attrViewRichErr = appendAttributeViewRichTextExport(mdTableCell, cell.Value.Text, exportOpts.RichTableCells); attrViewRichErr != nil {
									return ast.WalkStop
								}
								continue
							}
							val = cell.Value.Text.Content
							if !exportOpts.WYSIWYG {
								val = string(lex.EscapeProtyleMarkers([]byte(val)))
								val = strings.ReplaceAll(val, "\\|", "|")
								val = strings.ReplaceAll(val, "|", "\\|")
							}
							col := table.GetColumn(cell.Value.KeyID)
							if nil != col && col.Wrap {
								lines := strings.SplitSeq(val, "\n")
								for line := range lines {
									mdTableCell.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(line)})
									mdTableCell.AppendChild(&ast.Node{Type: ast.NodeHardBreak})
								}
							} else {
								val = strings.ReplaceAll(val, "\n", " ")
								mdTableCell.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(val)})
							}
							continue
						}
					} else if av.KeyTypeTemplate == cell.Value.Type {
						if nil != cell.Value.Template {
							val = cell.Value.Template.Content
							val = strings.ReplaceAll(val, "\\|", "|")
							val = strings.ReplaceAll(val, "|", "\\|")
							col := table.GetColumn(cell.Value.KeyID)
							if nil != col && col.Wrap {
								lines := strings.SplitSeq(val, "\n")
								for line := range lines {
									mdTableCell.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(line)})
									mdTableCell.AppendChild(&ast.Node{Type: ast.NodeHardBreak})
								}
							} else {
								val = strings.ReplaceAll(val, "\n", " ")
								mdTableCell.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(val)})
							}
							continue
						}
					} else if av.KeyTypeDate == cell.Value.Type {
						if nil != cell.Value.Date {
							key, _ := attrView.GetKey(cell.Value.KeyID)
							if nil != key {
								cell.Value.Date.FormatDate(key.DateFormat)
							}
						}
					} else if av.KeyTypeCreated == cell.Value.Type {
						if nil != cell.Value.Created {
							key, _ := attrView.GetKey(cell.Value.KeyID)
							isNotTime := false
							if nil != key && nil != key.Created {
								isNotTime = !key.Created.IncludeTime
							}

							if nil != key {
								cell.Value.Created.FormatDate(key.DateFormat, isNotTime)
							}
						}
					} else if av.KeyTypeUpdated == cell.Value.Type {
						if nil != cell.Value.Updated {
							key, _ := attrView.GetKey(cell.Value.KeyID)
							isNotTime := false
							if nil != key && nil != key.Updated {
								isNotTime = !key.Updated.IncludeTime
							}

							if nil != key {
								cell.Value.Updated.FormatDate(key.DateFormat, isNotTime)
							}
						}
					} else if av.KeyTypeURL == cell.Value.Type {
						if nil != cell.Value.URL {
							if "" != strings.TrimSpace(cell.Value.URL.Content) {
								link := &ast.Node{Type: ast.NodeLink}
								link.AppendChild(&ast.Node{Type: ast.NodeOpenBracket})
								link.AppendChild(&ast.Node{Type: ast.NodeLinkText, Tokens: []byte(cell.Value.URL.Content)})
								link.AppendChild(&ast.Node{Type: ast.NodeCloseBracket})
								link.AppendChild(&ast.Node{Type: ast.NodeOpenParen})
								link.AppendChild(&ast.Node{Type: ast.NodeLinkDest, Tokens: []byte(cell.Value.URL.Content)})
								link.AppendChild(&ast.Node{Type: ast.NodeCloseParen})
								mdTableCell.AppendChild(link)
							}
							continue
						}
					} else if av.KeyTypeMAsset == cell.Value.Type {
						if nil != cell.Value.MAsset {
							for i, a := range cell.Value.MAsset {
								if av.AssetTypeImage == a.Type {
									img := &ast.Node{Type: ast.NodeImage}
									img.AppendChild(&ast.Node{Type: ast.NodeBang})
									img.AppendChild(&ast.Node{Type: ast.NodeOpenBracket})
									img.AppendChild(&ast.Node{Type: ast.NodeLinkText, Tokens: []byte(a.Name)})
									img.AppendChild(&ast.Node{Type: ast.NodeCloseBracket})
									img.AppendChild(&ast.Node{Type: ast.NodeOpenParen})
									img.AppendChild(&ast.Node{Type: ast.NodeLinkDest, Tokens: []byte(a.Content)})
									img.AppendChild(&ast.Node{Type: ast.NodeCloseParen})
									mdTableCell.AppendChild(img)
									img.SetIALAttr("style", "max-height: 128px;")

									width, height := GetAssetImgSizeInBox(a.Content, tree.Box)
									if height > 128 {
										img.SetIALAttr("height", "128px")
										newWidth := int(float64(width) * (128.0 / float64(height)))
										img.SetIALAttr("width", strconv.Itoa(newWidth)+"px")
									}
								} else if av.AssetTypeFile == a.Type {
									linkText := strings.TrimSpace(a.Name)
									if "" == linkText {
										linkText = a.Content
									}

									if "" != strings.TrimSpace(a.Content) {
										file := &ast.Node{Type: ast.NodeLink}
										file.AppendChild(&ast.Node{Type: ast.NodeOpenBracket})
										file.AppendChild(&ast.Node{Type: ast.NodeLinkText, Tokens: []byte(linkText)})
										file.AppendChild(&ast.Node{Type: ast.NodeCloseBracket})
										file.AppendChild(&ast.Node{Type: ast.NodeOpenParen})
										file.AppendChild(&ast.Node{Type: ast.NodeLinkDest, Tokens: []byte(a.Content)})
										file.AppendChild(&ast.Node{Type: ast.NodeCloseParen})
										mdTableCell.AppendChild(file)
									} else {
										mdTableCell.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(linkText)})
									}
								}
								if i < len(cell.Value.MAsset)-1 {
									mdTableCell.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(" ")})
								}
							}
							continue
						}
					} else if av.KeyTypeLineNumber == cell.Value.Type {
						val = strconv.Itoa(rowNum)
						rowNum++
					} else if av.KeyTypeRelation == cell.Value.Type {
						for i, v := range cell.Value.Relation.Contents {
							if nil == v {
								continue
							}

							if av.KeyTypeBlock == v.Type && nil != v.Block {
								if v.Block.Rich != nil {
									if attrViewRichErr = appendAttributeViewPrimaryRichExport(mdTableCell, v, exportOpts.RichTableCells); attrViewRichErr != nil {
										return ast.WalkStop
									}
									if i < len(cell.Value.Relation.Contents)-1 {
										mdTableCell.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(", ")})
									}
									continue
								}
								val = v.Block.Content
								if !exportOpts.WYSIWYG {
									val = string(lex.EscapeProtyleMarkers([]byte(val)))
									val = strings.ReplaceAll(val, "\\|", "|")
									val = strings.ReplaceAll(val, "|", "\\|")
								}

								col := table.GetColumn(cell.Value.KeyID)
								if nil != col && col.Wrap {
									lines := strings.SplitSeq(val, "\n")
									for line := range lines {
										mdTableCell.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(line)})
										mdTableCell.AppendChild(&ast.Node{Type: ast.NodeHardBreak})
									}
								} else {
									val = strings.ReplaceAll(val, "\n", " ")
									mdTableCell.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(val)})
								}
							}
							if i < len(cell.Value.Relation.Contents)-1 {
								mdTableCell.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(", ")})
							}
						}
						continue
					} else if av.KeyTypeRollup == cell.Value.Type {
						for i, v := range cell.Value.Rollup.Contents {
							if nil == v {
								continue
							}
							if av.KeyTypeText == v.Type && v.Text.IsRich() {
								if attrViewRichErr = appendAttributeViewRichTextExport(mdTableCell, v.Text, exportOpts.RichTableCells); attrViewRichErr != nil {
									return ast.WalkStop
								}
								if i < len(cell.Value.Rollup.Contents)-1 {
									mdTableCell.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(", ")})
								}
								continue
							}

							if av.KeyTypeBlock == v.Type {
								if nil != v.Block {
									if v.Block.Rich != nil {
										if attrViewRichErr = appendAttributeViewPrimaryRichExport(mdTableCell, v, exportOpts.RichTableCells); attrViewRichErr != nil {
											return ast.WalkStop
										}
										if i < len(cell.Value.Rollup.Contents)-1 {
											mdTableCell.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(", ")})
										}
										continue
									}
									val = v.Block.Content
									if !exportOpts.WYSIWYG {
										val = string(lex.EscapeProtyleMarkers([]byte(val)))
										val = strings.ReplaceAll(val, "\\|", "|")
										val = strings.ReplaceAll(val, "|", "\\|")
									}

									col := table.GetColumn(cell.Value.KeyID)
									if nil != col && col.Wrap {
										lines := strings.SplitSeq(val, "\n")
										for line := range lines {
											mdTableCell.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(line)})
											mdTableCell.AppendChild(&ast.Node{Type: ast.NodeHardBreak})
										}
									} else {
										val = strings.ReplaceAll(val, "\n", " ")
										mdTableCell.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(val)})
									}
								}
							} else if av.KeyTypeText == v.Type {
								val = v.Text.Content
								if !exportOpts.WYSIWYG {
									val = string(lex.EscapeProtyleMarkers([]byte(val)))
									val = strings.ReplaceAll(val, "\\|", "|")
									val = strings.ReplaceAll(val, "|", "\\|")
								}

								col := table.GetColumn(cell.Value.KeyID)
								if nil != col && col.Wrap {
									lines := strings.SplitSeq(val, "\n")
									for line := range lines {
										mdTableCell.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(line)})
										mdTableCell.AppendChild(&ast.Node{Type: ast.NodeHardBreak})
									}
								} else {
									val = strings.ReplaceAll(val, "\n", " ")
									mdTableCell.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(val)})
								}
							} else {
								mdTableCell.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(v.String(true))})
							}

							if i < len(cell.Value.Rollup.Contents)-1 {
								mdTableCell.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(", ")})
							}
						}
						continue
					}

					if "" == val {
						val = cell.Value.String(true)
					}
				}
				mdTableCell.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(val)})
			}
		}

		n.InsertBefore(mdTable)
		unlinks = append(unlinks, n)
		return ast.WalkContinue
	})
	if attrViewRichErr != nil {
		return nil, attrViewRichErr
	}
	for _, n := range unlinks {
		n.Unlink()
	}
	pruneExportFootnotes(ret.Root, footnotesDefBlock, nil)
	return ret, nil
}

func resolveFootnotesDefs(refFootnoteOrder *[]string, refFootnotesByID map[string]*refAsFootnotes, currentTree *parse.Tree, currentTreeNodeIDs map[string]bool, blockRefTextLeft, blockRefTextRight string, richTableCells bool, accessChecker EmbedBlockAccessChecker, publishBlocks ...*BlockDOMPublishAccess) (footnotesDefBlock *ast.Node, err error) {
	if 1 > len(*refFootnoteOrder) {
		return nil, nil
	}

	footnotesDefBlock = &ast.Node{Type: ast.NodeFootnotesDefBlock}
	var rendered []string
	var access *BlockDOMPublishAccess
	if len(publishBlocks) > 0 {
		access = publishBlocks[0]
	}

	for _, defID := range *refFootnoteOrder {
		foot := refFootnotesByID[defID]
		if nil == foot {
			continue
		}
		// 按引用目标所属笔记本加载脚注，同时保留源笔记本的加密边界限制。
		t, err := loadExportRelatedTree(defID, currentTree.Box)
		if nil != err {
			logging.LogWarnf("load tree for footnote def [%s] refNum [%s] failed: %s", defID, foot.refNum, err)
			continue
		}

		defNode := treenode.GetNodeInTree(t, defID)
		if nil == defNode {
			logging.LogErrorf("not found node [%s] in tree for footnote refNum [%s]", defID, foot.refNum)
			continue
		}
		if access != nil {
			if !access.allowsRoot(defID) || !access.allowsNode(defNode) {
				continue
			}
			access.removeDeniedDescendants(t.Root)
		}

		docID := util.GetTreeID(defNode.Path)
		var nodes []*ast.Node
		if ast.NodeHeading == defNode.Type {
			nodes = append(nodes, defNode)
			if currentTree.ID != docID {
				// 同文档块引转脚注缩略定义考虑容器块和标题块 https://github.com/siyuan-note/siyuan/issues/5917
				children := treenode.HeadingChildren(defNode)
				nodes = append(nodes, children...)
			}
		} else if ast.NodeDocument == defNode.Type {
			docTitle, titleErr := exportDocumentHeading(defNode, 1, "")
			if titleErr != nil {
				return nil, titleErr
			}
			nodes = append(nodes, docTitle)
			for c := defNode.FirstChild; nil != c; c = c.Next {
				nodes = append(nodes, c)
			}
		} else {
			nodes = append(nodes, defNode)
		}

		var newNodes []*ast.Node
		for _, node := range nodes {
			if richTableCells {
				if err = treenode.MaterializeTableCellRichExport(node); nil != err {
					return nil, err
				}
			}
			var unlinks []*ast.Node

			ast.Walk(node, func(n *ast.Node, entering bool) ast.WalkStatus {
				confSearchSnapshot := Conf.LoadSearch()

				if !entering {
					return ast.WalkContinue
				}

				if treenode.IsBlockRef(n) {
					defID, _, _ := treenode.GetBlockRef(n)
					if f := refFootnotesByID[defID]; nil != f {
						n.InsertBefore(&ast.Node{Type: ast.NodeText, Tokens: []byte(blockRefTextLeft + f.refAnchorText + blockRefTextRight)})
						n.InsertBefore(&ast.Node{Type: ast.NodeFootnotesRef, Tokens: []byte("^" + f.refNum), FootnotesRefId: f.refNum, FootnotesRefLabel: []byte("^" + f.refNum)})
						unlinks = append(unlinks, n)
					} else {
						if isNodeInTree(defID, currentTree) {
							if currentTreeNodeIDs[defID] {
								// 当前文档内不转换脚注，直接使用锚点哈希 https://github.com/siyuan-note/siyuan/issues/13283
								n.TextMarkType = "a"
								n.TextMarkTextContent = blockRefTextLeft + n.TextMarkTextContent + blockRefTextRight
								n.TextMarkAHref = "#" + defID
								return ast.WalkSkipChildren
							}
						}
						if nil != accessChecker && !isNodeInTree(defID, currentTree) && !accessChecker(defID) {
							// 嵌套的不可访问引用同样降级为已存锚文本，不保留块 ID。
							if anchorText := util.UnescapeHTML(n.TextMarkTextContent); "" != anchorText {
								n.InsertBefore(&ast.Node{Type: ast.NodeText, Tokens: []byte(anchorText)})
							}
							unlinks = append(unlinks, n)
						}
					}
					return ast.WalkSkipChildren
				} else if ast.NodeBlockQueryEmbed == n.Type {
					stmt := n.ChildByType(ast.NodeBlockQueryEmbedScript).TokensStr()
					stmt = html.UnescapeString(stmt)
					stmt = strings.ReplaceAll(stmt, editor.IALValEscNewLine, "\n")
					var sqlBlocks []*sql.Block
					if IsEncryptedBox(currentTree.Box) {
						sqlBlocks = sql.SelectBlocksRawStmtInBox(stmt, 1, confSearchSnapshot.Limit, currentTree.Box)
					} else {
						sqlBlocks = sql.SelectBlocksRawStmt(stmt, 1, confSearchSnapshot.Limit)
					}
					for _, b := range filterEmbedBlocksByAccess(sqlBlocks, accessChecker) {
						subNodes := renderBlockMarkdownR(b.ID, &rendered, currentTree.Box, access)
						for _, subNode := range subNodes {
							if richTableCells {
								if err = treenode.MaterializeTableCellRichExport(subNode); nil != err {
									return ast.WalkStop
								}
							}
							if ast.NodeListItem == subNode.Type {
								parentList := &ast.Node{Type: ast.NodeList, ListData: &ast.ListData{Typ: subNode.ListData.Typ}}
								parentList.AppendChild(subNode)
								newNodes = append(newNodes, parentList)
							} else {
								newNodes = append(newNodes, subNode)
							}
						}
					}
					unlinks = append(unlinks, n)
					return ast.WalkSkipChildren
				}
				return ast.WalkContinue
			})
			if nil != err {
				return nil, err
			}
			for _, n := range unlinks {
				n.Unlink()
			}

			if ast.NodeBlockQueryEmbed != node.Type {
				if ast.NodeListItem == node.Type {
					parentList := &ast.Node{Type: ast.NodeList, ListData: &ast.ListData{Typ: node.ListData.Typ}}
					parentList.AppendChild(node)
					newNodes = append(newNodes, parentList)
				} else {
					newNodes = append(newNodes, node)
				}
			}
		}

		footnotesDef := &ast.Node{Type: ast.NodeFootnotesDef, Tokens: []byte("^" + foot.refNum), FootnotesRefId: foot.refNum, FootnotesRefLabel: []byte("^" + foot.refNum)}
		for _, node := range newNodes {
			ast.Walk(node, func(n *ast.Node, entering bool) ast.WalkStatus {
				if !entering {
					return ast.WalkContinue
				}
				if ast.NodeParagraph != n.Type {
					return ast.WalkContinue
				}

				docID := util.GetTreeID(n.Path)
				if currentTree.ID == docID {
					// 同文档块引转脚注缩略定义 https://github.com/siyuan-note/siyuan/issues/3299
					var text string
					if IsEncryptedBox(currentTree.Box) {
						text = GetBlockRefTextInBox(n.ID, currentTree.Box)
					} else {
						text = sql.GetRefText(n.ID)
					}
					if 64 < utf8.RuneCountInString(text) {
						var unlinkChildren []*ast.Node
						for c := n.FirstChild; nil != c; c = c.Next {
							unlinkChildren = append(unlinkChildren, c)
						}
						for _, c := range unlinkChildren {
							c.Unlink()
						}
						text = gulu.Str.SubStr(text, 64) + "..."
						n.AppendChild(&ast.Node{Type: ast.NodeText, Tokens: []byte(text)})
						return ast.WalkSkipChildren
					}
				}
				return ast.WalkContinue
			})

			footnotesDef.AppendChild(node)
		}
		footnotesDefBlock.AppendChild(footnotesDef)
	}
	return
}

func blockLink2Ref(currentTree *parse.Tree) {
	ast.Walk(currentTree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
		if !entering {
			return ast.WalkContinue
		}

		if treenode.IsBlockLink(n) {
			n.TextMarkType = strings.TrimSpace(strings.TrimPrefix(n.TextMarkType, "a") + " block-ref")
			n.TextMarkBlockRefID = strings.TrimPrefix(n.TextMarkAHref, "siyuan://blocks/")
			n.TextMarkBlockRefSubtype = "s"
		}
		return ast.WalkContinue
	})
}

func collectFootnotesDefs(currentTree *parse.Tree, id string, refFootnoteOrder *[]string, refFootnotesByID map[string]*refAsFootnotes, depth *int, references *markdownExportReferences, accessChecker EmbedBlockAccessChecker) {
	*depth++
	if 4096 < *depth {
		return
	}
	if nil != accessChecker && !accessChecker(id) {
		return
	}
	t, err := loadExportRelatedTree(id, currentTree.Box)
	if nil != err {
		return
	}

	node := treenode.GetNodeInTree(t, id)
	if nil == node {
		logging.LogErrorf("not found node [%s] in tree [%s]", id, t.Root.ID)
		return
	}
	collectFootnotesDefs0(currentTree, node, refFootnoteOrder, refFootnotesByID, depth, references, accessChecker)
	if ast.NodeHeading == node.Type {
		children := treenode.HeadingChildren(node)
		for _, c := range children {
			collectFootnotesDefs0(currentTree, c, refFootnoteOrder, refFootnotesByID, depth, references, accessChecker)
		}
	}
}

func addRefFootnoteAndRecurse(currentTree *parse.Tree, defID, anchorText string, refFootnoteOrder *[]string, refFootnotesByID map[string]*refAsFootnotes, depth *int, references *markdownExportReferences, accessChecker EmbedBlockAccessChecker) {
	confEditorSnapshot := Conf.LoadEditor()

	if references.contains(defID, currentTree.Box) {
		references.anchorIDs[defID] = true
		return
	}
	if nil != refFootnotesByID[defID] {
		return
	}
	if isNodeInTree(defID, currentTree) {
		if references != nil {
			references.anchorIDs[defID] = true
		}
		// 当前文档内不转换脚注，直接使用锚点哈希 https://github.com/siyuan-note/siyuan/issues/13283
		return
	}
	if nil != accessChecker && !accessChecker(defID) {
		return
	}
	if confEditorSnapshot.BlockRefDynamicAnchorTextMaxLen < utf8.RuneCountInString(anchorText) {
		anchorText = gulu.Str.SubStr(anchorText, confEditorSnapshot.BlockRefDynamicAnchorTextMaxLen) + "..."
	}
	*refFootnoteOrder = append(*refFootnoteOrder, defID)
	refFootnotesByID[defID] = &refAsFootnotes{
		refNum:        strconv.Itoa(len(*refFootnoteOrder)),
		refAnchorText: anchorText,
	}
	collectFootnotesDefs(currentTree, defID, refFootnoteOrder, refFootnotesByID, depth, references, accessChecker)
}

func collectFootnotesDefs0(currentTree *parse.Tree, node *ast.Node, refFootnoteOrder *[]string, refFootnotesByID map[string]*refAsFootnotes, depth *int, references *markdownExportReferences, accessChecker EmbedBlockAccessChecker) {
	treenode.WalkWithInlineTitles(node, func(n *ast.Node, entering bool) ast.WalkStatus {
		if !entering {
			return ast.WalkContinue
		}

		if treenode.IsBlockRef(n) {
			defID, refText, _ := treenode.GetBlockRef(n)
			addRefFootnoteAndRecurse(currentTree, defID, refText, refFootnoteOrder, refFootnotesByID, depth, references, accessChecker)
			return ast.WalkSkipChildren
		} else if treenode.IsBlockLink(n) {
			defID := strings.TrimPrefix(n.TextMarkAHref, "siyuan://blocks/")
			if nil != accessChecker && !accessChecker(defID) {
				return ast.WalkSkipChildren
			}
			anchorText := n.TextMarkTextContent
			if "" == anchorText {
				if IsEncryptedBox(currentTree.Box) {
					anchorText = GetBlockRefTextInBox(defID, currentTree.Box)
				} else {
					anchorText = sql.GetRefText(defID)
				}
			}
			addRefFootnoteAndRecurse(currentTree, defID, anchorText, refFootnoteOrder, refFootnotesByID, depth, references, accessChecker)
			return ast.WalkSkipChildren
		}
		return ast.WalkContinue
	})
}

func isNodeInTree(id string, tree *parse.Tree) (ret bool) {
	ast.Walk(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
		if !entering {
			return ast.WalkContinue
		}

		if n.ID == id {
			ret = true
			return ast.WalkStop
		}
		return ast.WalkContinue
	})
	return
}

type refAsFootnotes struct {
	refNum        string
	refAnchorText string
}

func processFileAnnotationRef(refID string, n *ast.Node, fileAnnotationRefMode int, boxID string) error {
	assetLink, annotationID := util.SplitFileAnnotationRef(refID)
	if "" == annotationID {
		return fmt.Errorf("invalid file annotation reference [%s]", refID)
	}
	p, query, _ := splitAssetReference(assetLink)
	assetLink = p
	if "" != query {
		assetLink += "?" + query
	}
	lookupLink := p
	if decodedPath, decodeErr := url.PathUnescape(p); nil == decodeErr {
		lookupLink = decodedPath
	}
	if "" != query {
		lookupLink += "?" + query
	}
	absPath, err := GetAssetAbsPathInBox(lookupLink, boxID)
	if err != nil {
		return fmt.Errorf("resolve file annotation asset [%s]: %w", assetLink, err)
	}
	sya := absPath + ".sya"
	// 以实际资源所属笔记本认证标注密文，读取已有标注失败时保留源文件并中止导出。
	assetBoxID := util.BoxIDFromDataPath(absPath)
	var dek []byte
	if IsEncryptedBox(assetBoxID) {
		HoldBoxReadLock(assetBoxID)
		defer ReleaseBoxReadLock(assetBoxID)
		dek, err = GetDEKIfUnlocked(assetBoxID)
		if err != nil {
			return err
		}
		defer clear(dek)
	}
	syaData, readErr := os.ReadFile(sya)
	if readErr != nil {
		if os.IsNotExist(readErr) {
			// 删除最后一个标注会移除标注文件，导出时仍保留引用文字。
			n.InsertBefore(&ast.Node{Type: ast.NodeText, Tokens: []byte(n.TextMarkTextContent)})
			return nil
		}
		return fmt.Errorf("read file annotation [%s]: %w", sya, readErr)
	}
	if nil != dek {
		plain, decErr := DecryptAsset(assetBoxID, filepath.Base(sya), dek, syaData)
		if decErr != nil {
			return fmt.Errorf("decrypt file annotation [%s]: %w", sya, decErr)
		}
		syaData = plain
	}
	syaJSON := map[string]struct {
		Pages []struct {
			Index *int `json:"index"`
		} `json:"pages"`
		Page *int `json:"page"`
	}{}
	if err = gulu.JSON.UnmarshalJSON(syaData, &syaJSON); err != nil {
		return fmt.Errorf("parse file annotation [%s]: %w", sya, err)
	}
	if nil == syaJSON {
		return fmt.Errorf("invalid file annotation data in [%s]", sya)
	}
	annotationData, found := syaJSON[annotationID]
	if !found {
		// 标注已删除时保留引用文字，不生成无法定位页码的链接。
		n.InsertBefore(&ast.Node{Type: ast.NodeText, Tokens: []byte(n.TextMarkTextContent)})
		return nil
	}
	pageIndex := annotationData.Page
	if 0 < len(annotationData.Pages) {
		pageIndex = annotationData.Pages[0].Index
	}
	if nil == pageIndex || *pageIndex < 0 {
		return fmt.Errorf("missing or invalid annotation [%s] in [%s]", annotationID, sya)
	}
	pageStr := strconv.Itoa(*pageIndex + 1)

	refText := n.TextMarkTextContent
	ext := filepath.Ext(p)
	file := strings.TrimPrefix(strings.TrimSuffix(p, ext), "assets/")
	// 仅剥离完整的节点 ID 后缀，无后缀文件及短文件名保持原样。
	if len(file) > 23 && file[len(file)-23] == '-' && ast.IsNodeIDPattern(file[len(file)-22:]) {
		file = file[:len(file)-23]
	}
	file += ext
	fileAnnotationRefLink := &ast.Node{Type: ast.NodeLink}
	fileAnnotationRefLink.AppendChild(&ast.Node{Type: ast.NodeOpenBracket})
	if 0 == fileAnnotationRefMode {
		fileAnnotationRefLink.AppendChild(&ast.Node{Type: ast.NodeLinkText, Tokens: []byte(file + " - p" + pageStr + " - " + refText)})
	} else {
		fileAnnotationRefLink.AppendChild(&ast.Node{Type: ast.NodeLinkText, Tokens: []byte(refText)})
	}
	fileAnnotationRefLink.AppendChild(&ast.Node{Type: ast.NodeCloseBracket})
	fileAnnotationRefLink.AppendChild(&ast.Node{Type: ast.NodeOpenParen})
	dest := assetLink + "#page=" + pageStr // https://github.com/siyuan-note/siyuan/issues/11780
	fileAnnotationRefLink.AppendChild(&ast.Node{Type: ast.NodeLinkDest, Tokens: []byte(dest)})
	fileAnnotationRefLink.AppendChild(&ast.Node{Type: ast.NodeCloseParen})
	n.InsertBefore(fileAnnotationRefLink)
	return nil
}

func exportPandocConvertZip0(exportOpts archiveExportOptions) (zipPath string) {
	defer util.ClearPushProgress(100)
	if err := prepareExportAssets(exportOpts.BoxID, exportOpts.DocPaths, true); err != nil {
		util.PushErrMsg(err.Error(), 7000)
		return
	}

	exportOpts.BaseFolderName = exportDocumentFileName(exportOpts.BaseFolderName, exportOpts.BoxID)

	// 加密笔记本的导出全程持读锁，并把明文中间目录与产物写到 temp/export/<boxID>/markdown/<exportID>/ 受控目录下，
	// 以便 LockBox 清理与托管下载校验。普通笔记本保持既有以 baseFolderName 为名的导出路径，行为不变。
	encrypted := IsEncryptedBox(exportOpts.BoxID)
	var exportID string
	if encrypted {
		HoldBoxReadLock(exportOpts.BoxID)
		defer ReleaseBoxReadLock(exportOpts.BoxID)
		if _, dekErr := GetDEKIfUnlocked(exportOpts.BoxID); dekErr != nil {
			logging.LogErrorf("export markdown of encrypted box [%s] failed: locked", exportOpts.BoxID)
			return
		}
		var idErr error
		exportID, idErr = newManagedEncryptedExportID()
		if idErr != nil {
			logging.LogErrorf("new export id failed: %s", idErr)
			return
		}
	}
	exportFolder := filepath.Join(util.TempDir, "export", normalExportTempName(exportOpts.BaseFolderName+exportOpts.Ext))
	if encrypted {
		exportFolder = filepath.Join(util.TempDir, "export", exportOpts.BoxID, "markdown", exportID)
	}
	os.RemoveAll(exportFolder)
	if err := os.MkdirAll(exportFolder, 0755); err != nil {
		logging.LogErrorf("create export temp folder failed: %s", err)
		return
	}

	exportRefMode := exportOpts.Config.BlockRefMode
	var references *markdownExportReferences
	if exportRefMode == 4 {
		var err error
		references, err = prepareMarkdownExportReferences(exportOpts.DocPaths, exportOpts.DefBlockIDs, exportOpts.Config)
		if err != nil {
			logging.LogErrorf("prepare Markdown export references failed: %s", err)
			util.PushErrMsg(err.Error(), 7000)
			return ""
		}
	}
	documentPaths, err := prepareExportDocumentPaths(exportOpts.DocPaths, exportOpts.BoxPaths, exportOpts.Ext)
	if err != nil {
		logging.LogErrorf("prepare document export paths failed: %s", err)
		util.PushErrMsg(err.Error(), 7000)
		return ""
	}
	assetsPathMap, err := allAssetAbsPaths()
	if nil != err {
		logging.LogWarnf("get assets abs path failed: %s", err)
		return
	}

	assetsOldNew, assetsNewOld := map[string]string{}, map[string]string{}
	luteEngine := util.NewLute()
	luteEngine.SetExportNormalizeTaskListMarker(true)
	for i, p := range exportOpts.DocPaths {
		rootID := util.GetTreeID(p)
		tree, md, isEmpty := exportMarkdownContent(rootID, markdownExportOptions{
			Config: exportOpts.Config, Ext: exportOpts.Ext, DefBlockIDs: exportOpts.DefBlockIDs,
			References: references, BoxPaths: exportOpts.BoxPaths, DocumentPaths: documentPaths,
		})
		if nil == tree {
			continue
		}
		p = documentPaths.get(tree.Box, rootID)
		if p == "" {
			return ""
		}
		writePath := filepath.Join(exportFolder, p)
		writeFolder := filepath.Dir(writePath)
		if err := os.MkdirAll(writeFolder, 0755); err != nil {
			logging.LogErrorf("create export temp folder [%s] failed: %s", writeFolder, err)
			continue
		}

		if isEmpty {
			entries, readErr := os.ReadDir(filepath.Join(util.DataDir, tree.Box, strings.TrimSuffix(tree.Path, ".sy")))
			if nil == readErr && 0 < len(entries) {
				// 如果文档内容为空并且存在子文档则仅导出文件夹
				// Improve export of empty documents with subdocuments https://github.com/siyuan-note/siyuan/issues/15009
				continue
			}
		}

		// 解析导出后的标准 Markdown，汇总 assets
		treeBoxID := tree.Box
		tree = parse.Parse("", gulu.Str.ToBytes(md), luteEngine.ParseOptions)
		removeAssetsID(tree, assetsOldNew, assetsNewOld, exportOpts.Config.RemoveAssetsID)

		newAssets := getAssetsLinkDests(tree.Root, false)
		for _, newAsset := range newAssets {
			oldAsset, newAsset := resolveExportAssetPaths(newAsset, assetsOldNew, assetsNewOld)
			if "" == oldAsset {
				logging.LogWarnf("get asset old path for new asset [%s] failed", newAsset)
				continue
			}

			newAsset = string(html.DecodeDestination([]byte(newAsset)))
			cleanNewAsset := AssetPathWithoutQuery(newAsset)

			if !strings.HasPrefix(cleanNewAsset, "assets/") {
				continue
			}

			spaceDecodedOldAsset := strings.ReplaceAll(oldAsset, "%20", " ")
			srcPath := ""
			if IsEncryptedBox(treeBoxID) {
				srcPath, _ = GetAssetAbsPathInBox(spaceDecodedOldAsset, treeBoxID)
			}
			if "" == srcPath {
				_, srcPath, _ = lookupAssetPath(assetsPathMap, AssetPathWithoutQuery(spaceDecodedOldAsset))
			}
			if "" == srcPath {
				logging.LogWarnf("get asset [%s] abs path failed", spaceDecodedOldAsset)
				continue
			}

			destPath := filepath.Join(writeFolder, cleanNewAsset)
			if copyErr := copyAssetDecryptIfEncrypted(srcPath, destPath); copyErr != nil {
				logging.LogErrorf("copy asset from [%s] to [%s] failed: %s", srcPath, destPath, copyErr)
				util.PushErrMsg(copyErr.Error(), 7000)
				return
			}
		}

		md = rewriteExportMarkdownAssets(md, assetsOldNew)

		// 调用 Pandoc 进行格式转换
		pandocErr := util.Pandoc(exportOpts.PandocFrom, exportOpts.PandocTo, writePath, md)
		if pandocErr != nil {
			logging.LogErrorf("pandoc failed: %s", pandocErr)
			continue
		}

		util.PushEndlessProgress(Conf.language(65) + " " + fmt.Sprintf(Conf.language(70), fmt.Sprintf("%d/%d %s", i+1, len(exportOpts.DocPaths), exportOpts.BaseFolderName)))
	}

	// 加密笔记本先写 .partial 再原子 rename，并把产物登记为托管下载令牌；普通笔记本保持原行为。
	zipBaseName := exportOpts.BaseFolderName + exportOpts.Ext + ".zip"
	zipPath = exportFolder + ".zip"
	zipPartialPath := zipPath + ".partial"
	if encrypted {
		zipPath = filepath.Join(util.TempDir, "export", exportOpts.BoxID, "markdown", exportID+"-"+zipBaseName)
		zipPartialPath = zipPath + ".partial"
	}
	zip, err := gulu.Zip.Create(zipPartialPath)
	if err != nil {
		logging.LogErrorf("create export markdown zip [%s] failed: %s", exportFolder, err)
		return ""
	}

	// 导出 Markdown zip 包内不带文件夹 https://github.com/siyuan-note/siyuan/issues/6869
	entries, err := os.ReadDir(exportFolder)
	if err != nil {
		logging.LogErrorf("read export markdown folder [%s] failed: %s", exportFolder, err)
		return ""
	}

	zipCallback := func(filename string) {
		util.PushEndlessProgress(Conf.language(65) + " " + fmt.Sprintf(Conf.language(253), filename))
	}
	for _, entry := range entries {
		entryName := entry.Name()
		entryPath := filepath.Join(exportFolder, entryName)
		if gulu.File.IsDir(entryPath) {
			err = zip.AddDirectory(entryName, entryPath, zipCallback)
		} else {
			err = zip.AddEntry(entryName, entryPath, zipCallback)
		}
		if err != nil {
			logging.LogErrorf("add entry [%s] to zip failed: %s", entryName, err)
			return ""
		}
	}

	if err = zip.Close(); err != nil {
		logging.LogErrorf("close export markdown zip failed: %s", err)
		return ""
	}
	if err = os.Rename(zipPartialPath, zipPath); err != nil {
		logging.LogErrorf("publish export markdown zip [%s] failed: %s", zipPath, err)
		return ""
	}

	os.RemoveAll(exportFolder)
	if encrypted {
		zipPath = "/export/" + registerManagedEncryptedExport(exportOpts.BoxID, "markdown", zipPath)
	} else {
		zipPath = "/export/" + url.PathEscape(filepath.Base(zipPath))
	}
	return
}

// 查表时使用重新解析后的原始路径，兼容 Markdown 链接中的 `%20` 和 HTML 资源路径中的字面空格。
// 修复 Markdown.zip 遗漏文件名包含空格的音视频资源 https://github.com/siyuan-note/siyuan/issues/18351
func resolveExportAssetPaths(asset string, assetsOldNew, assetsNewOld map[string]string) (oldAsset, newAsset string) {
	newAsset = asset
	if renamedAsset := assetsOldNew[asset]; "" != renamedAsset {
		newAsset = renamedAsset
	}
	oldAsset = assetsNewOld[newAsset]
	return
}

func rewriteExportHTMLAssets(tokens []byte, replacements map[string]string) []byte {
	// 属性按解码后的值匹配，写回时由 HTML 序列化器转义；未修改的标签保留原始格式。
	tokenizer := html.NewTokenizer(bytes.NewReader(tokens))
	var result bytes.Buffer
	for {
		typ := tokenizer.Next()
		raw := append([]byte(nil), tokenizer.Raw()...)
		if typ == html.StartTagToken || typ == html.SelfClosingTagToken {
			token := tokenizer.Token()
			updated := false
			for i, attr := range token.Attr {
				if dest, ok := replacements[strings.TrimSpace(attr.Val)]; ok && dest != strings.TrimSpace(attr.Val) {
					token.Attr[i].Val = dest
					updated = true
				}
			}
			if updated {
				result.WriteString(token.String())
			} else {
				result.Write(raw)
			}
		} else {
			result.Write(raw)
		}
		if typ == html.ErrorToken {
			return result.Bytes()
		}
	}
}

func rewriteExportMarkdownAssets(markdown string, replacements map[string]string) string {
	markdown = string(rewriteExportHTMLAssets([]byte(markdown), replacements))
	for oldDest, dest := range replacements {
		markdown = strings.ReplaceAll(markdown, oldDest, dest)
	}
	return markdown
}

func setExportAssetLinkDest(node *ast.Node, oldDest, dest string) {
	switch node.Type {
	case ast.NodeHTMLBlock, ast.NodeInlineHTML, ast.NodeIFrame, ast.NodeAudio, ast.NodeVideo:
		node.Tokens = rewriteExportHTMLAssets(node.Tokens, map[string]string{oldDest: dest})
	default:
		setAssetsLinkDest(node, oldDest, dest)
	}
}

func removeAssetsID(tree *parse.Tree, assetsOldNew, assetsNewOld map[string]string, enabled bool) {
	finishInlineTitles := treenode.MaterializeInlineTitles(tree.Root)
	defer finishInlineTitles()
	assetNodes := getAssetsLinkDestsInTree(tree, false)
	for _, node := range assetNodes {
		dests := getAssetsLinkDests(node, false)
		if 1 > len(dests) {
			continue
		}

		for _, dest := range dests {
			if !enabled {
				assetsOldNew[dest] = dest
				assetsNewOld[dest] = dest
				continue
			}

			if newDest := assetsOldNew[dest]; "" != newDest {
				setExportAssetLinkDest(node, dest, newDest)
				continue
			}

			assetPath, query, fragment := splitAssetReference(dest)
			name := path.Base(assetPath)
			name = util.RemoveID(name)
			newDest := "assets/" + name
			if "" != query {
				newDest += "?" + query
			}
			newDest += fragment
			if existOld := assetsNewOld[newDest]; "" != existOld {
				if existOld == dest { // 已存在相同资源路径
					setExportAssetLinkDest(node, dest, newDest)
				} else {
					// 存在同名但内容不同的资源文件，保留 ID
					assetsNewOld[dest] = dest
					assetsOldNew[dest] = dest
				}
				continue
			}

			setExportAssetLinkDest(node, dest, newDest)
			assetsOldNew[dest] = newDest
			assetsNewOld[newDest] = dest
		}
	}
}

func getExportBlockRefLinkText(blockRef *ast.Node, blockRefTextLeft, blockRefTextRight, boxID string, access *BlockDOMPublishAccess) (defID, linkText string) {
	confEditorSnapshot := Conf.LoadEditor()

	defID, linkText, _ = treenode.GetBlockRef(blockRef)
	if "" == linkText {
		if access != nil {
			if access.allowsRoot(defID) {
				if tree := loadTreeForBlockDOM(defID, boxID); tree != nil {
					if node := treenode.GetNodeInTree(tree, defID); access.allowsNode(node) {
						access.removeDeniedDescendants(tree.Root)
						linkText = renderBlockTextWithoutOCRAssets(node, nil, true)
					}
				}
			}
		} else if IsEncryptedBox(boxID) {
			linkText = GetBlockRefTextInBox(defID, boxID)
		} else {
			linkText = sql.GetRefText(defID)
		}
	}
	linkText = util.UnescapeHTML(linkText) // 块引锚文本导出时 `&` 变为实体 `&amp;` https://github.com/siyuan-note/siyuan/issues/7659
	if confEditorSnapshot.BlockRefDynamicAnchorTextMaxLen < utf8.RuneCountInString(linkText) {
		linkText = gulu.Str.SubStr(linkText, confEditorSnapshot.BlockRefDynamicAnchorTextMaxLen) + "..."
	}
	linkText = blockRefTextLeft + linkText + blockRefTextRight
	return
}

func prepareExportTreesWithConfig(docPaths []string, config conf.Export, boxIDs ...string) (defBlockIDs []string, relatedDocPaths []string) {
	trees := map[string]*parse.Tree{}
	defBlockIDs = []string{}
	boxID := ""
	if len(boxIDs) > 0 {
		boxID = boxIDs[0]
	}
	for i, p := range docPaths {
		rootID := strings.TrimSuffix(path.Base(p), ".sy")
		if !ast.IsNodeIDPattern(rootID) {
			continue
		}

		var tree *parse.Tree
		var err error
		if boxID == "" {
			tree, err = LoadTreeByBlockID(rootID)
		} else {
			tree, err = LoadTreeByBlockIDInExactBox(rootID, boxID)
		}
		if err != nil {
			continue
		}
		exportRefTreesWithConfig(tree, &defBlockIDs, trees, config)

		util.PushEndlessProgress(Conf.language(65) + " " + fmt.Sprintf(Conf.language(70), fmt.Sprintf("%d/%d %s", i+1, len(docPaths), treenode.ReadDocumentTitle(tree.Root).Text)))
	}

	for _, tree := range trees {
		relatedDocPaths = append(relatedDocPaths, tree.Path)
	}
	relatedDocPaths = gulu.Str.RemoveDuplicatedElem(relatedDocPaths)
	return
}

func loadExportRelatedTree(blockID, sourceBoxID string) (ret *parse.Tree, err error) {
	var block *treenode.BlockTree
	if IsEncryptedBox(sourceBoxID) {
		block = treenode.GetBlockTreeInExactBox(blockID, sourceBoxID)
	} else {
		block = treenode.GetBlockTree(blockID)
	}
	if nil == block || !IsSameCryptoBoundary(sourceBoxID, block.BoxID) {
		return nil, ErrTreeNotFound
	}
	return LoadTreeByBlockIDInExactBox(block.RootID, block.BoxID)
}

func exportRefTreesWithConfig(tree *parse.Tree, defBlockIDs *[]string, retTrees map[string]*parse.Tree, config conf.Export) {
	if nil != retTrees[tree.ID] {
		return
	}
	retTrees[tree.ID] = tree

	treenode.WalkWithInlineTitles(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
		if !entering {
			return ast.WalkContinue
		}

		if treenode.IsBlockRef(n) {
			defID, _, _ := treenode.GetBlockRef(n)
			if "" == defID {
				return ast.WalkContinue
			}
			defTree, err := loadExportRelatedTree(defID, tree.Box)
			if err != nil {
				return ast.WalkSkipChildren
			}
			*defBlockIDs = append(*defBlockIDs, defID)

			if !config.IncludeRelatedDocs {
				return ast.WalkSkipChildren
			}
			exportRefTreesWithConfig(defTree, defBlockIDs, retTrees, config)
		} else if treenode.IsBlockLink(n) {
			defID := strings.TrimPrefix(n.TextMarkAHref, "siyuan://blocks/")
			if "" == defID {
				return ast.WalkContinue
			}
			defTree, err := loadExportRelatedTree(defID, tree.Box)
			if err != nil {
				return ast.WalkSkipChildren
			}
			*defBlockIDs = append(*defBlockIDs, defID)

			if !config.IncludeRelatedDocs {
				return ast.WalkSkipChildren
			}
			exportRefTreesWithConfig(defTree, defBlockIDs, retTrees, config)
		} else if ast.NodeAttributeView == n.Type {
			// 导出数据库所在文档时一并导出绑定块所在文档
			// Export the binding block docs when exporting the doc where the database is located https://github.com/siyuan-note/siyuan/issues/11486

			avID := n.AttributeViewID
			if "" == avID {
				return ast.WalkContinue
			}

			avBoxID := ""
			if IsEncryptedBox(tree.Box) {
				avBoxID = tree.Box
			}
			attrView, _ := av.ParseAttributeViewInBox(avID, avBoxID)
			if nil == attrView {
				return ast.WalkContinue
			}

			blockKeyValues := attrView.GetBlockKeyValues()
			if nil == blockKeyValues || nil == blockKeyValues.Values {
				return ast.WalkContinue
			}

			for _, val := range blockKeyValues.Values {
				if val.IsDetached || nil == val.Block {
					continue
				}

				blockID := val.Block.ID
				if "" == blockID {
					continue
				}

				defTree, err := loadExportRelatedTree(blockID, tree.Box)
				if err != nil {
					continue
				}
				*defBlockIDs = append(*defBlockIDs, val.BlockID)

				if !config.IncludeRelatedDocs {
					return ast.WalkSkipChildren
				}
				exportRefTreesWithConfig(defTree, defBlockIDs, retTrees, config)
			}
		}
		return ast.WalkContinue
	})

	*defBlockIDs = gulu.Str.RemoveDuplicatedElem(*defBlockIDs)
}

func getAttrViewTable(attrView *av.AttributeView, view *av.View, query string, context *sql.AttributeViewRenderContext) (ret *av.Table) {
	if context.ReadGlobalAttributes {
		if err := sql.ProjectGlobalAttributes(attrView, true, ""); err != nil {
			context.GlobalAttributeError = err
			return nil
		}
	}
	defer context.PushTemplateErrors()
	switch view.LayoutType {
	case av.LayoutTypeList, av.LayoutTypeCalendar:
		// 复用行列导出，读取各布局的字段顺序和显隐设置。
	case av.LayoutTypeGallery:
		view.Table = av.NewLayoutTable()
		for _, field := range view.Gallery.CardFields {
			view.Table.Columns = append(view.Table.Columns, &av.ViewTableColumn{BaseField: &av.BaseField{ID: field.ID}})
		}
	case av.LayoutTypeKanban:
		view.Table = av.NewLayoutTable()
		for _, field := range view.Kanban.Fields {
			view.Table.Columns = append(view.Table.Columns, &av.ViewTableColumn{BaseField: &av.BaseField{ID: field.ID}})
		}
	}

	depth := 1
	ret = sql.RenderAttributeViewTableWithContext(attrView, view, query, &depth, map[string]*av.AttributeView{}, false, context)
	return
}

func getAttrViewTableAligns(table *av.Table, hiddenCol bool) (ret []int) {
	for _, column := range table.Columns {
		if hiddenCol && column.Hidden {
			continue
		}

		align := 0
		switch column.Align {
		case av.TableColumnAlignLeft:
			align = 1
		case av.TableColumnAlignCenter:
			align = 2
		case av.TableColumnAlignRight:
			align = 3
		}
		ret = append(ret, align)
	}
	return
}

// filterExportAttributeViewTableRows 按发布访问规则过滤导出用的表格，filter 为 nil 时原样返回。
// 过滤在表格副本上进行，发布读者导出数据库时不会看到绑定到不可访问文档的行和单元格。
func filterExportAttributeViewTableRows(filter AVExportPublishFilter, table *av.Table,
	avID, blockID string) *av.Table {
	if nil == filter || nil == table {
		return table
	}

	cloned := *table
	cloned.Groups = nil
	viewable := filter(&cloned, avID, blockID)
	if filtered, ok := viewable.(*av.Table); ok {
		return filtered
	}
	return table
}

// adjustHeadingLevel 聚焦导出（即非文档块）的情况下，将第一个标题层级提升为一级（如果开启了添加文档标题的话提升为二级）。
// Export preview mode supports focus use https://github.com/siyuan-note/siyuan/issues/15340
func adjustHeadingLevel(bt *treenode.BlockTree, tree *parse.Tree, addTitle bool) {
	if "d" == bt.Type {
		return
	}

	level := 1
	var firstHeading *ast.Node
	if !addTitle {
		for n := tree.Root.FirstChild; nil != n; n = n.Next {
			if ast.NodeHeading == n.Type && !n.ParentIs(ast.NodeBlockquote) && !n.ParentIs(ast.NodeCallout) {
				firstHeading = n
				break
			}
		}
	} else {
		for n := tree.Root.FirstChild.Next; nil != n; n = n.Next {
			if ast.NodeHeading == n.Type && !n.ParentIs(ast.NodeBlockquote) && !n.ParentIs(ast.NodeCallout) {
				firstHeading = n
				break
			}
		}
		level = 2
	}
	if nil != firstHeading {
		hLevel := firstHeading.HeadingLevel
		diff := level - hLevel
		var children, childrenHeadings []*ast.Node
		children = append(children, firstHeading)
		children = append(children, treenode.HeadingChildren(firstHeading)...)
		for _, c := range children {
			ccH := c.ChildrenByType(ast.NodeHeading)
			childrenHeadings = append(childrenHeadings, ccH...)
		}
		for _, h := range childrenHeadings {
			h.HeadingLevel += diff
			if 6 < h.HeadingLevel {
				h.HeadingLevel = 6
			} else if 1 > h.HeadingLevel {
				h.HeadingLevel = 1
			}
		}
	}
}
