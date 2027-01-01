// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	"time"

	"github.com/gin-gonic/gin"
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/model"
)

func searchBlockContracts(blocks []*model.Block) []*apicontract.SearchBlock {
	return searchBlockContractsWithReader(blocks, nil)
}

// 同一请求中的搜索、书签和嵌套块共用访问规则。非读者不需要过滤。
type searchReader struct {
	ctx    *gin.Context
	access model.PublishAccess
}

func searchReaderContext(c *gin.Context) *searchReader {
	if model.IsReadOnlyRoleContext(c) {
		return &searchReader{ctx: c, access: model.GetPublishAccess()}
	}
	return nil
}

func searchBlockContractsWithReader(blocks []*model.Block, reader *searchReader) []*apicontract.SearchBlock {
	if blocks == nil {
		return nil
	}
	result := make([]*apicontract.SearchBlock, len(blocks))
	for i, block := range blocks {
		if block == nil {
			continue
		}
		memo, markdown, ial := block.Memo, block.Markdown, block.IAL
		if reader != nil {
			memo, markdown = "", ""
			if ial != nil {
				ial = model.FilterBlockAttrsByPublishAccess(reader.ctx, reader.access, ial)
			}
		}
		converted := &apicontract.SearchBlock{
			Box: block.Box, Path: block.Path, HPath: block.HPath, ID: block.ID, RootID: block.RootID,
			ParentID: block.ParentID, Name: block.Name, Alias: block.Alias, Memo: memo, Tag: block.Tag,
			Content: block.Content, Number: block.Number, FContent: block.FContent, Markdown: markdown,
			Folded: block.Folded, Type: block.Type, SubType: block.SubType, RefText: block.RefText,
			Refs: searchBlockContractsWithReader(block.Refs, reader), DefID: block.DefID, DefPath: block.DefPath, IAL: ial,
			Children: searchBlockContractsWithReader(block.Children, reader), Depth: block.Depth, Count: block.Count,
			RefCount: block.RefCount, Sort: block.Sort, Created: block.Created, Updated: block.Updated,
			RiffCardID: block.RiffCardID,
		}
		if card := block.RiffCard; card != nil {
			converted.RiffCard = &apicontract.SearchBlockCard{Due: card.Due.Format(time.RFC3339Nano),
				Reps: card.Reps, Lapses: card.Lapses, State: int(card.State), LastReview: card.LastReview.Format(time.RFC3339Nano)}
		}
		result[i] = converted
	}
	return result
}

func searchPathContracts(values []*model.Path) []*apicontract.SearchPath {
	return searchPathContractsWithReader(values, nil)
}

func searchPathContractsWithReader(values []*model.Path, reader *searchReader) []*apicontract.SearchPath {
	if values == nil {
		return nil
	}
	result := make([]*apicontract.SearchPath, len(values))
	for i, value := range values {
		if value != nil {
			result[i] = &apicontract.SearchPath{ID: value.ID, Box: value.Box, Name: value.Name, NameIsHTML: value.NameIsHTML, Number: value.Number, HPath: value.HPath, Type: value.Type, NodeType: value.NodeType, SubType: value.SubType, Blocks: searchBlockContractsWithReader(value.Blocks, reader), Children: searchPathContractsWithReader(value.Children, reader), Depth: value.Depth, Count: value.Count, Folded: value.Folded, Updated: value.Updated, Created: value.Created}
		}
	}
	return result
}
