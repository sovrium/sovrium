/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { emptySheetDocument, emptySheetSummary } from './sheet-document-service'
import { firstClientSheetWrite, markedSheetWrite, sheetWriteMarkOf } from './sheet-write-validation'

const FIELDS = [
  { name: 'title', type: 'single-line-text' },
  { name: 'workbook', type: 'sheet' },
]

const mark = {
  expectedVersion: 0,
  history: { fromVersion: 0, toVersion: 1, operations: [] },
  summary: emptySheetSummary(),
  summaryKey: '2',
  summaryKeys: ['2'],
  serialized: JSON.stringify({ ...emptySheetDocument(), edits: [] }),
}

describe('one road for a sheet', () => {
  test('a marked document carries its mark, which JSON never writes', () => {
    const marked = markedSheetWrite({ ...emptySheetDocument(), edits: [] }, mark)
    expect(sheetWriteMarkOf(marked)).toEqual(mark)
    expect(JSON.parse(JSON.stringify(marked))).toEqual({ ...emptySheetDocument(), edits: [] })
    expect(sheetWriteMarkOf(JSON.parse(JSON.stringify(marked)))).toBeUndefined()
  })

  test('refuses any other value for a sheet field, naming it and its record', () => {
    const refusal = firstClientSheetWrite(FIELDS, [
      { title: 'Fine' },
      { title: 'Forged', workbook: { version: 40, sheets: [] } },
    ])
    expect(refusal?.message).toContain('workbook')
    expect(refusal?.details).toEqual([
      { record: 1, field: 'workbook', error: 'A sheet is written by batches of operations only' },
    ])
    expect(firstClientSheetWrite(FIELDS, [{ workbook: null }])).toBeDefined()
  })

  test('lets through a write naming no sheet field, and the engine’s own document', () => {
    const marked = markedSheetWrite({ ...emptySheetDocument(), edits: [] }, mark)
    expect(firstClientSheetWrite(FIELDS, [{ title: 'Fine' }])).toBeUndefined()
    expect(firstClientSheetWrite(FIELDS, [{ workbook: marked }])).toBeUndefined()
    expect(
      firstClientSheetWrite([{ name: 'title', type: 'single-line-text' }], [{}])
    ).toBeUndefined()
  })
})
