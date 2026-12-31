/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  emptySheetDocument,
  emptySheetSummary,
  keepsSheetSummaries,
  recordedSheetSummaryOf,
  SHEET_SUMMARIES_COLUMN,
  sheetCellCount,
  sheetCellText,
  sheetFieldNamesOf,
  sheetFieldKeysOf,
  sheetFieldSetOf,
  sheetSummaryKeyOf,
  sheetSummaryOfStored,
  storedSheetBytes,
  type StoredSheetDocument,
} from './sheet-document-service'

const STORED: StoredSheetDocument = {
  version: 3,
  sheets: [
    {
      id: 'sheet1',
      name: 'Costs',
      rowCount: 1000,
      columnCount: 26,
      cells: { A1: { v: 'Rent' }, B1: { v: 2400 } },
    },
    { id: 'notes', name: 'Notes', rowCount: 1000, columnCount: 26, cells: { A1: { v: 'Call' } } },
  ],
  edits: [{ version: 3, structural: false, ranges: { notes: ['A1'] } }],
}

describe('the stored document', () => {
  test('the empty document is one empty sheet at version 0', () => {
    expect(emptySheetDocument()).toEqual({
      version: 0,
      sheets: [{ id: 'sheet1', name: 'Sheet1', rowCount: 1000, columnCount: 26, cells: {} }],
    })
  })

  test('counts cells and weighs the stored text in UTF-8 bytes', () => {
    expect(sheetCellCount(STORED)).toBe(3)
    expect(storedSheetBytes(STORED)).toBe(new TextEncoder().encode(JSON.stringify(STORED)).length)
  })

  test('names the sheet fields of a table', () => {
    const fields = [
      { name: 'title', type: 'single-line-text' },
      { name: 'workbook', type: 'sheet' },
    ]
    expect(sheetFieldNamesOf(fields)).toEqual(['workbook'])
    const tables = [{ name: 'journals', fields: [{ id: 2, name: 'workbook', type: 'sheet' }] }]
    expect(sheetFieldSetOf(tables, 'journals')).toEqual(new Map([['workbook', '2']]))
    expect(sheetFieldSetOf(tables, 'other').size).toBe(0)
  })
})

describe('the summary recorded beside the document', () => {
  const summary = sheetSummaryOfStored(STORED)

  test('is computed from the stored document a batch gave, its bytes the stored text', () => {
    expect(summary).toEqual({
      version: 3,
      cells: 3,
      bytes: storedSheetBytes(STORED),
      sheets: [
        { id: 'sheet1', name: 'Costs', cells: 2 },
        { id: 'notes', name: 'Notes', cells: 1 },
      ],
    })
  })

  test('is read from the summaries column, text or object, without the document', () => {
    const recorded = { workbook: summary }
    const broken = { workbook: 'lost in a restore' }
    expect(
      recordedSheetSummaryOf({ ...broken, [SHEET_SUMMARIES_COLUMN]: recorded }, 'workbook')
    ).toEqual(summary)
    expect(
      recordedSheetSummaryOf({ [SHEET_SUMMARIES_COLUMN]: JSON.stringify(recorded) }, 'workbook')
    ).toEqual(summary)
  })

  test('a field never written, or a name every object inherits, reads as the empty document', () => {
    expect(recordedSheetSummaryOf({ [SHEET_SUMMARIES_COLUMN]: null }, 'workbook')).toEqual(
      emptySheetSummary()
    )
    expect(recordedSheetSummaryOf({}, 'constructor')).toEqual(emptySheetSummary())
    expect(recordedSheetSummaryOf({ [SHEET_SUMMARIES_COLUMN]: '{}' }, 'toString')).toEqual(
      emptySheetSummary()
    )
  })

  test('is keyed by the field id: a renamed field keeps its summary, an undeclared id is ignored', () => {
    const keys = sheetFieldKeysOf([
      { id: 2, name: 'ledger', type: 'sheet' },
      { id: 3, name: 'notes', type: 'json' },
    ])
    expect(keys).toEqual(new Map([['ledger', '2']]))
    const row = { [SHEET_SUMMARIES_COLUMN]: { '2': summary, '3': summary } }
    expect(recordedSheetSummaryOf(row, keys.get('ledger'))).toEqual(summary)
    expect(recordedSheetSummaryOf(row, keys.get('notes'))).toEqual(emptySheetSummary())
    expect(sheetSummaryKeyOf(keys, 'ledger')).toBe('2')
    expect(sheetSummaryKeyOf(new Set(['ledger']), 'ledger')).toBeUndefined()
  })

  test('a table keeps the column when it declares a sheet field', () => {
    expect(keepsSheetSummaries({ fields: [{ type: 'sheet' }] })).toBe(true)
    expect(keepsSheetSummaries({ fields: [{ type: 'single-line-text' }] })).toBe(false)
  })
})

describe('what a cell shows as text', () => {
  test('a formula with no value shows as typed; a stored value, even null, is shown instead', () => {
    expect(sheetCellText({ f: '=B2+B4' })).toBe('=B2+B4')
    expect(sheetCellText({ v: 2520, f: '=B2+B4' })).toBe('2520')
    expect(sheetCellText({ v: null, f: '=A9' })).toBe('')
    expect(sheetCellText({ v: 'Rent' })).toBe('Rent')
    expect(sheetCellText(undefined)).toBe('')
  })
})

describe('the module', () => {
  test('loads no schema library, so the editor in the browser can use it', async () => {
    const source = await Bun.file(new URL('./sheet-document-service.ts', import.meta.url)).text()
    expect(source).not.toContain("from 'effect'")
  })
})
