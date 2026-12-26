// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package api

import (
	"github.com/siyuan-note/siyuan/kernel/apicontract"
	"github.com/siyuan-note/siyuan/kernel/av"
)

func fromContractAVTimelineRange(value *apicontract.AVTimelineRange) *av.TimelineRange {
	if nil == value {
		return nil
	}
	return &av.TimelineRange{Start: value.Start, End: value.End, TimeZone: value.TimeZone}
}

func toContractAVTimelineRange(value *av.TimelineRange) *apicontract.AVTimelineRange {
	if nil == value {
		return nil
	}
	return &apicontract.AVTimelineRange{Start: value.Start, End: value.End, TimeZone: value.TimeZone}
}

func toContractAVTimelineSettings(value *av.TimelineSettings) *apicontract.AVTimelineSettings {
	if nil == value {
		return nil
	}
	return &apicontract.AVTimelineSettings{DateKeyID: value.DateKeyID, EndDateKeyID: value.EndDateKeyID, ColorKeyID: value.ColorKeyID,
		DisplayFieldName: value.DisplayFieldName}
}

func toContractAVLayoutTimeline(value *av.LayoutTimeline) *apicontract.AVLayoutTimeline {
	if nil == value {
		return nil
	}
	return &apicontract.AVLayoutTimeline{
		AVBaseLayout: toContractAVBaseLayout(value.BaseLayout),
		Columns:      avContractSlice(value.Columns, toContractAVViewTableColumn),
		RowIDs:       value.RowIDs,
		Settings:     *toContractAVTimelineSettings(&value.Settings),
	}
}
