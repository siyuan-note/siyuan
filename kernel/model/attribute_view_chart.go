// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package model

import (
	"encoding/json"
	"errors"

	"github.com/siyuan-note/siyuan/kernel/av"
)

func newAttributeViewChartSettings(database *av.AttributeView) *av.ChartSettings {
	settings := av.NewChartSettings()
	var groupType av.KeyType
	for _, kv := range database.KeyValues {
		if kv.Key.Type == av.KeyTypeNumber && settings.NumberKeyID == "" {
			settings.NumberKeyID = kv.Key.ID
		}
		if av.IsChartGroupType(kv.Key.Type) && (settings.GroupKeyID == "" || kv.Key.Type == av.KeyTypeSelect && groupType != av.KeyTypeSelect) {
			groupType, settings.GroupKeyID = kv.Key.Type, kv.Key.ID
		}
	}
	return settings
}

func (tx *Transaction) doSetAttrViewChart(operation *Operation) *TxErr {
	if err := tx.setAttrViewChart(operation); err != nil {
		return &TxErr{code: TxErrHandleAttributeView, id: operation.AvID, msg: err.Error()}
	}
	return nil
}

func (tx *Transaction) setAttrViewChart(operation *Operation) error {
	data, err := json.Marshal(operation.Data)
	if err != nil {
		return err
	}
	var settings av.ChartSettings
	if err = json.Unmarshal(data, &settings); err != nil {
		return err
	}
	if !settings.Valid() {
		return errors.New("invalid database chart settings")
	}
	database, err := tx.parseAttributeViewForOperation(operation.AvID, operation.BlockID)
	if err != nil {
		return err
	}
	view, err := getAttrViewOperationView(database, operation)
	if err != nil {
		return err
	}
	if view.LayoutType != av.LayoutTypeChart {
		return av.ErrWrongLayoutType
	}
	if err = tx.rememberAttributeViewMutationTree(operation.BlockID); err != nil {
		return err
	}
	_, boxID := database.StoragePath()
	key := boxID + "/" + database.ID
	if tx.attributeViewRollback == nil || tx.attributeViewRollback.views[key] == nil {
		original, readErr := tx.readAttributeViewForMutation(database.ID, operation.BlockID, boxID)
		if readErr != nil {
			return readErr
		}
		tx.attributeViewRollback.views[key] = original
	}
	view.Chart = &settings
	return avSaveView(database, operation.BlockID)
}
