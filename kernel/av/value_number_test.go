// SiYuan - https://github.com/siyuan-note/siyuan
// Copyright (c) 2020-present, b3log.org
// SPDX-License-Identifier: AGPL-3.0-or-later

package av

import "testing"

func TestFormattedValueNumberPrecision(t *testing.T) {
	for _, test := range []struct {
		name    string
		content float64
		format  NumberFormat
		want    string
	}{
		{"decimal", 1.2345678, NumberFormatNone, "1.2345678"},
		{"sum", 1.2345678 + 2.3456789, NumberFormatNone, "3.5802467"},
		{"small positive", 0.000001, NumberFormatNone, "0.000001"},
		{"small negative", -0.000001, NumberFormatNone, "-0.000001"},
		{"zero", 0, NumberFormatNone, "0"},
		{"integer", 42, NumberFormatNone, "42"},
		{"commas", 1234.5, NumberFormatCommas, "1,234.5"},
		{"percent", 0.12345678, NumberFormatPercent, "12.35%"},
		{"currency", 1234.5678, NumberFormatUSD, "$1,234.57"},
		{"currency euro", 1234.5678, NumberFormatEUR, "1.234,57\u00a0€"},
		{"currency euro negative", -42.5, NumberFormatEUR, "-42,50\u00a0€"},
		{"currency ruble", 1234.5678, NumberFormatRUB, "1\u00a0234,57\u00a0₽"},
		{"currency franc", 1234.5678, NumberFormatCHF, "1'234.57\u00a0CHF"},
		{"currency franc negative", -1234567.5, NumberFormatCHF, "-1'234'567.50\u00a0CHF"},
		{"currency franc legacy format", 1234.5, "franc", "1'234.50\u00a0CHF"},
		{"currency franc zero", 0, NumberFormatCHF, "0.00\u00a0CHF"},
		{"currency zloty", 12345.5678, NumberFormatPLN, "12\u00a0345,57\u00a0zł"},
		{"currency zloty negative", -42.5, NumberFormatPLN, "-42,50\u00a0zł"},
		{"currency zloty zero", 0, NumberFormatPLN, "0,00\u00a0zł"},
		{"currency koruna", 1234.5678, NumberFormatSKK, "1\u00a0234,57\u00a0SKK"},
		{"currency lira", 1234.5678, NumberFormatTRY, "₺1.234,57"},
	} {
		t.Run(test.name, func(t *testing.T) {
			result := NewFormattedValueNumber(test.content, test.format)
			if result.FormattedContent != test.want {
				t.Errorf("formatted content = %q, want %q", result.FormattedContent, test.want)
			}
			cell := &ValueNumber{Content: test.content, Format: test.format, IsNotEmpty: true}
			cell.FormatNumber()
			if result.FormattedContent != cell.FormattedContent {
				t.Errorf("calculation = %q, cell = %q", result.FormattedContent, cell.FormattedContent)
			}
			if result.Content != test.content || result.Format != test.format || !result.IsNotEmpty {
				t.Errorf("unexpected number metadata: %+v", result)
			}
		})
	}
}

func TestFormattedValueNumberCurrencySign(t *testing.T) {
	for _, test := range []struct {
		content float64
		format  NumberFormat
		want    string
	}{
		{-42.5, NumberFormatUSD, "-$42.50"},
		{-1234.5, NumberFormatGBP, "-£1,234.50"},
		{-1234, NumberFormatJPY, "-¥1,234"},
		{-42.5, NumberFormatHKD, "-HK$42.50"},
		{-42.5, NumberFormatRUB, "-42,50\u00a0₽"},
		{-42.5, NumberFormatSKK, "-42,50\u00a0SKK"},
		{1234.5, NumberFormatILS, "₪1,234.50"},
		{-42.5, NumberFormatILS, "-₪42.50"},
		{-42.5, NumberFormatCommas, "-42.5"},
		{-0.125, NumberFormatPercent, "-12.5%"},
		{-42.5, NumberFormatNone, "-42.5"},
	} {
		if got := NewFormattedValueNumber(test.content, test.format).FormattedContent; got != test.want {
			t.Errorf("format %q of %v = %q, want %q", test.format, test.content, got, test.want)
		}
	}
}

func TestCalcNumberSwissFrancDisplay(t *testing.T) {
	column := &TableColumn{BaseInstanceField: &BaseInstanceField{
		Type: KeyTypeNumber, NumberFormat: NumberFormatCHF, Calc: &FieldCalc{Operator: CalcOperatorSum},
	}}
	table := &Table{BaseInstance: &BaseInstance{}, Columns: []*TableColumn{column}}
	for _, number := range []float64{-1250, 15.5} {
		table.Rows = append(table.Rows, &TableRow{Cells: []*TableCell{{BaseValue: &BaseValue{
			Value: calculationValue(number, KeyTypeNumber), ValueType: KeyTypeNumber,
		}}}})
	}
	Calc(table, &AttributeView{})
	result := column.Calc.Result
	if result == nil || result.Number == nil || result.Number.Content != -1234.5 ||
		result.Number.FormattedContent != "-1'234.50\u00a0CHF" {
		t.Fatalf("unexpected Swiss franc sum: %+v", result)
	}
}
