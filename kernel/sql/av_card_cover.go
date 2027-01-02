// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package sql

import (
	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/filesys"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

func contentCover(from av.CoverFrom) bool {
	return from == av.CoverFromContentImage || from == av.CoverFromContentBlock
}

func prepareCardCoversAndAttrs(database *av.AttributeView, cards []av.Item, from av.CoverFrom, assetKeyID string,
	ids []string, context *AttributeViewRenderContext) map[string]map[string]string {
	if contentCover(from) {
		if !context.DeferCardCovers {
			trees := filesys.LoadTrees(ids)
			fillCardCovers(database, cards, from, assetKeyID, trees)
			return BatchGetBlockAttrsWitTrees(ids, trees)
		}
	} else if from == av.CoverFromAssetField {
		fillCardCovers(database, cards, from, assetKeyID, nil)
	}
	return BatchGetBlockAttrs(ids)
}

// FillAttributeViewPageCovers 只加载筛选和分页后保留的卡片。多选分组中的同一张卡片共享实例。
func FillAttributeViewPageCovers(database *av.AttributeView, viewable av.Viewable) {
	var from av.CoverFrom
	var groups []av.Viewable
	switch view := viewable.(type) {
	case *av.Gallery:
		from, groups = view.CoverFrom, view.Groups
	case *av.Kanban:
		from, groups = view.CoverFrom, view.Groups
	default:
		return
	}
	if !contentCover(from) {
		return
	}
	cards := viewable.(av.Collection).GetItems()
	for _, group := range groups {
		cards = append(cards, group.(av.Collection).GetItems()...)
	}
	seen := make(map[av.Item]bool, len(cards))
	ids := make([]string, 0, len(cards))
	unique := cards[:0]
	for _, card := range cards {
		if seen[card] {
			continue
		}
		seen[card] = true
		unique = append(unique, card)
		if block := card.GetBlockValue(); block.HasItemIdentity() && !block.IsDetached {
			ids = append(ids, block.Block.ID)
		}
	}
	trees := filesys.LoadTrees(indexedAttributeViewBlockIDs(database, ids))
	fillCardCovers(database, unique, from, "", trees)
}

func fillCardCovers(database *av.AttributeView, cards []av.Item, from av.CoverFrom, assetKeyID string, trees map[string]*parse.Tree) {
	source := av.CardCoverSource(from, assetKeyID)
	for _, card := range cards {
		var image, content string
		if from == av.CoverFromAssetField {
			if value := database.GetValue(assetKeyID, card.GetID()); value != nil {
				for _, asset := range value.MAsset {
					if asset.Type == av.AssetTypeImage && util.IsPossiblyImage(asset.Content) {
						image = asset.Content
						break
					}
				}
			}
		} else if block := card.GetBlockValue(); block.HasItemIdentity() && !block.IsDetached {
			if tree := trees[block.Block.ID]; tree != nil {
				if node := treenode.GetNodeInTree(tree, block.Block.ID); node != nil {
					if from == av.CoverFromContentImage {
						image = cardCoverImage(node)
					}
					if image == "" {
						content = renderCoverContentBlock(node, luteEngine)
					}
				}
			}
		}
		position := database.GetCardCoverPosition(card.GetID(), source, image)
		switch c := card.(type) {
		case *av.GalleryCard:
			c.CoverURL, c.CoverContent, c.CoverPosition = image, content, position
		case *av.KanbanCard:
			c.CoverURL, c.CoverContent, c.CoverPosition = image, content, position
		}
	}
}

func cardCoverImage(node *ast.Node) (image string) {
	if node.Type == ast.NodeDocument {
		if image = treenode.GetDocTitleImgPath(node); image != "" {
			return
		}
		if image = node.IALAttr("title-img"); image != "" {
			return
		}
	}
	ast.Walk(node, func(n *ast.Node, entering bool) ast.WalkStatus {
		if entering && n.Type == ast.NodeImage {
			if dest := n.ChildByType(ast.NodeLinkDest); dest != nil {
				image = dest.TokensStr()
				return ast.WalkStop
			}
		}
		return ast.WalkContinue
	})
	return
}
