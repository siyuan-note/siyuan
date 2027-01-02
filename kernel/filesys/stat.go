// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package filesys

import (
	"bytes"
	"errors"

	"github.com/88250/lute"
	"github.com/88250/lute/ast"
	"github.com/88250/lute/parse"
	"github.com/siyuan-note/siyuan/kernel/av"
	"github.com/siyuan-note/siyuan/kernel/treenode"
	"github.com/siyuan-note/siyuan/kernel/util"
)

// 外部请求共用 BlockDOM 字节和嵌套上限，不限制内部生成的统计内容。
const (
	maxBlockDOMBytes = 8 << 20
	maxBlockDOMDepth = 256
)

var (
	errBlockDOMTooLarge = errors.New("content is too large")
	errBlockDOMTooDeep  = errors.New("content is too deeply nested")
)

// ParseRequestBlockDOM 在解析过程中限制嵌套，直接复用校验过的树。
func ParseRequestBlockDOM(content string, engine *lute.Lute) (*parse.Tree, error) {
	if len(content) > maxBlockDOMBytes {
		return nil, errBlockDOMTooLarge
	}
	tree := engine.BlockDOM2TreeWithMaxDepth(content, maxBlockDOMDepth)
	if tree == nil {
		return nil, errBlockDOMTooDeep
	}
	return tree, nil
}

func ContentStat(tree *parse.Tree) *util.BlockStatResult {
	runeCnt, wordCnt, linkCnt, imgCnt, refCnt := tree.Root.Stat()
	return &util.BlockStatResult{
		RuneCount:  runeCnt,
		WordCount:  wordCnt,
		LinkCount:  linkCnt,
		ImageCount: imgCnt,
		RefCount:   refCnt,
	}
}

func StatBlock(id string) (ret *util.BlockStatResult) {
	trees := LoadTrees([]string{id})
	if 1 > len(trees) {
		return
	}

	tree := trees[id]
	if nil == tree {
		return
	}

	node := treenode.GetNodeInTree(tree, id)
	if nil == node {
		return
	}

	if ast.NodeDocument == node.Type {
		return statTree(tree)
	}

	runeCnt, wordCnt, linkCnt, imgCnt, refCnt := node.Stat()
	ret = &util.BlockStatResult{
		RuneCount:  runeCnt,
		WordCount:  wordCnt,
		LinkCount:  linkCnt,
		ImageCount: imgCnt,
		RefCount:   refCnt,
		BlockCount: 1,
	}
	return
}

func StatTree(id string) (ret *util.BlockStatResult) {
	trees := LoadTrees([]string{id})
	if 1 > len(trees) {
		return
	}

	tree := trees[id]
	if nil == tree {
		return
	}

	return statTree(tree)
}

// StatTreeInBox 只统计指定笔记本边界内的文档。
func StatTreeInBox(id, boxID string) (ret *util.BlockStatResult) {
	bt := treenode.GetBlockTreeInExactBox(id, boxID)
	if bt == nil {
		return nil
	}
	tree, err := LoadTree(bt.BoxID, bt.Path, util.NewLute())
	if err != nil {
		return nil
	}
	return statTree(tree)
}

// StatTreeFromTree 统计整棵文档树。
func StatTreeFromTree(tree *parse.Tree) (ret *util.BlockStatResult) {
	if nil == tree || nil == tree.Root {
		return
	}
	return StatNodes(tree, []*ast.Node{tree.Root})
}

func statTree(tree *parse.Tree) (ret *util.BlockStatResult) {
	return StatTreeFromTree(tree)
}

// StatLocation 记录一次引用或图片出现的位置，BlockID 指向来源块。
type StatLocation struct {
	BlockID string
	Kind    string
	Text    string
}

// StatTreeWithLocations 只在请求明细时收集位置，数据库沿用计数时读取的同一份数据。
func StatTreeWithLocations(tree *parse.Tree) (*util.BlockStatResult, []StatLocation) {
	if tree == nil || tree.Root == nil {
		return nil, nil
	}
	database := make(map[string][]StatLocation)
	stat := statNodes(tree, []*ast.Node{tree.Root}, database)
	var locations []StatLocation
	ast.Walk(tree.Root, func(n *ast.Node, entering bool) ast.WalkStatus {
		if !entering {
			return ast.WalkContinue
		}
		var kind, text string
		// 与 Lute Node.Stat 的计数范围一致，保留重复出现的条目及文档顺序。
		switch {
		case ast.NodeAttributeView == n.Type:
			locations = append(locations, database[n.ID]...)
			return ast.WalkContinue
		case ast.NodeImage == n.Type:
			kind, text = "image", n.Text()
			if dest := n.ChildByType(ast.NodeLinkDest); "" == text && nil != dest {
				text = dest.TokensStr()
			}
		case treenode.IsBlockRef(n):
			kind, text = "ref", n.Text()
			if "" == text {
				text = n.TextMarkBlockRefID
				if id := n.ChildByType(ast.NodeBlockRefID); nil != id {
					text = id.TokensStr()
				}
			}
		case ast.NodeTextMark == n.Type && n.IsTextMarkType("file-annotation-ref"):
			kind, text = "ref", n.TextMarkTextContent
			if "" == text {
				text = n.TextMarkFileAnnotationRefID
			}
		default:
			return ast.WalkContinue
		}
		if block := treenode.ParentBlock(n); nil != block {
			locations = append(locations, StatLocation{BlockID: block.ID, Kind: kind, Text: text})
		}
		return ast.WalkContinue
	})
	return stat, locations
}

// StatNodes 统计指定节点及其子节点。
func StatNodes(tree *parse.Tree, nodes []*ast.Node) (ret *util.BlockStatResult) {
	return statNodes(tree, nodes, nil)
}

func statNodes(tree *parse.Tree, nodes []*ast.Node, database map[string][]StatLocation) (ret *util.BlockStatResult) {
	if nil == tree {
		return
	}

	blockCount := 0
	var databaseBlockNodes []*ast.Node
	for _, node := range nodes {
		if nil == node {
			continue
		}
		ast.Walk(node, func(n *ast.Node, entering bool) ast.WalkStatus {
			if !entering {
				return ast.WalkContinue
			}

			if n.IsBlock() && ast.NodeDocument != n.Type {
				blockCount++
			}

			if ast.NodeAttributeView == n.Type {
				databaseBlockNodes = append(databaseBlockNodes, n)
			}
			return ast.WalkContinue
		})
	}

	luteEngine := util.NewLute()
	var dbRuneCnt, dbWordCnt, dbLinkCnt, dbImgCnt, dbRefCnt int
	for _, n := range databaseBlockNodes {
		if "" == n.AttributeViewID {
			continue
		}

		var attrView *av.AttributeView
		if av.AVIsEncryptedBox != nil && av.AVIsEncryptedBox(tree.Box) {
			attrView, _ = av.ParseAttributeViewInBox(n.AttributeViewID, tree.Box)
		} else {
			attrView, _ = av.ParseAttributeView(n.AttributeViewID)
		}
		if nil == attrView {
			continue
		}

		content := bytes.Buffer{}
		for _, kValues := range attrView.KeyValues {
			for _, v := range kValues.Values {
				switch kValues.Key.Type {
				case av.KeyTypeURL:
					if v.IsBlank() {
						continue
					}

					dbLinkCnt++
					content.WriteString(v.URL.Content)
				case av.KeyTypeMAsset:
					if v.IsBlank() {
						continue
					}

					for _, asset := range v.MAsset {
						if av.AssetTypeImage == asset.Type {
							dbImgCnt++
							if database != nil {
								text := asset.Name
								if text == "" {
									text = asset.Content
								}
								database[n.ID] = append(database[n.ID], StatLocation{BlockID: n.ID, Kind: "image", Text: text})
							}
						}
					}
				case av.KeyTypeBlock:
					if v.IsBlank() {
						continue
					}

					if !v.IsDetached {
						dbRefCnt++
						if database != nil {
							database[n.ID] = append(database[n.ID], StatLocation{BlockID: n.ID, Kind: "ref", Text: v.Block.Content})
						}
					}
					content.WriteString(v.Block.Content)
				case av.KeyTypeText:
					if v.IsBlank() {
						continue
					}
					content.WriteString(v.Text.Content)
				case av.KeyTypeNumber:
					if v.IsBlank() {
						continue
					}
					v.Number.FormatNumber()
					content.WriteString(v.Number.FormattedContent)
				case av.KeyTypeEmail:
					if v.IsBlank() {
						continue
					}
					content.WriteString(v.Email.Content)
				case av.KeyTypeLocation:
					content.WriteString(v.String(false))
				case av.KeyTypePhone:
					if v.IsBlank() {
						continue
					}
					content.WriteString(v.Phone.Content)
				}
			}
		}

		dbStat := ContentStat(luteEngine.BlockDOM2Tree(content.String()))
		dbRuneCnt += dbStat.RuneCount
		dbWordCnt += dbStat.WordCount
	}

	var runeCnt, wordCnt, linkCnt, imgCnt, refCnt int
	for _, node := range nodes {
		if nil == node {
			continue
		}
		nodeRuneCnt, nodeWordCnt, nodeLinkCnt, nodeImgCnt, nodeRefCnt := node.Stat()
		runeCnt += nodeRuneCnt
		wordCnt += nodeWordCnt
		linkCnt += nodeLinkCnt
		imgCnt += nodeImgCnt
		refCnt += nodeRefCnt
	}
	runeCnt += dbRuneCnt
	wordCnt += dbWordCnt
	linkCnt += dbLinkCnt
	imgCnt += dbImgCnt
	refCnt += dbRefCnt
	return &util.BlockStatResult{
		RuneCount:  runeCnt,
		WordCount:  wordCnt,
		LinkCount:  linkCnt,
		ImageCount: imgCnt,
		RefCount:   refCnt,
		BlockCount: blockCount,
	}
}

func BlocksWordCount(ids []string) (ret *util.BlockStatResult) {
	ret = &util.BlockStatResult{}
	trees := LoadTrees(ids)
	for _, id := range ids {
		tree := trees[id]
		if nil == tree {
			continue
		}

		node := treenode.GetNodeInTree(tree, id)
		if nil == node {
			continue
		}

		runeCnt, wordCnt, linkCnt, imgCnt, refCnt := node.Stat()
		ret.RuneCount += runeCnt
		ret.WordCount += wordCnt
		ret.LinkCount += linkCnt
		ret.ImageCount += imgCnt
		ret.RefCount += refCnt
		ret.BlockCount++
	}
	return
}
