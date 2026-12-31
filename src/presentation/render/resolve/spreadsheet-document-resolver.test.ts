/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { stampedSpreadsheetProps } from './spreadsheet-document-resolver'

const forged = {
  className: 'mt-4',
  _sheetDocument: { version: 9, sheets: [] },
  _sheetUnavailable: false,
  _sheetUnreadable: false,
  _sheetRecordId: '7',
  _sheetWritable: true,
}

describe('the spreadsheet pass', () => {
  test("removes the author's engine keys before stamping its own", () => {
    expect(stampedSpreadsheetProps(forged, { _sheetUnavailable: true })).toEqual({
      className: 'mt-4',
      _sheetUnavailable: true,
    })
    expect(stampedSpreadsheetProps(forged, { _sheetUnreadable: true })).toEqual({
      className: 'mt-4',
      _sheetUnreadable: true,
    })
  })

  test('a reader of the field gets the record document, never the one the page wrote', () => {
    const document = { version: 1, sheets: [] }
    expect(
      stampedSpreadsheetProps(forged, { _sheetDocument: document, _sheetRecordId: '3' })
    ).toEqual({ className: 'mt-4', _sheetDocument: document, _sheetRecordId: '3' })
  })

  test('a page cannot make a reader a writer: only the pass stamps the editing controls', () => {
    const document = { version: 1, sheets: [] }
    const stamped = stampedSpreadsheetProps(forged, {
      _sheetDocument: document,
      _sheetRecordId: '3',
      _sheetWritable: true,
    })
    expect(stamped['_sheetWritable']).toBe(true)
    expect(
      stampedSpreadsheetProps(forged, { _sheetDocument: document, _sheetRecordId: '3' })
    ).not.toHaveProperty('_sheetWritable')
  })
})
