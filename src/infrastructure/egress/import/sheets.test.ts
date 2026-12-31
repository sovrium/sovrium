/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { gridSheetsOf, refuseSheetsSource, rowsRange } from './sheets'

describe('the Google Sheets fetcher', () => {
  test('lists the sheets that hold rows, with their size', () => {
    const spreadsheet = {
      sheets: [
        {
          properties: {
            sheetId: 0,
            title: 'A',
            sheetType: 'GRID',
            gridProperties: { rowCount: 50 },
          },
        },
        { properties: { sheetId: 1, title: 'Chart', sheetType: 'OBJECT' } },
      ],
    }
    expect(gridSheetsOf(spreadsheet)).toEqual([{ id: '0', title: 'A', rows: 50 }])
  })

  test('quotes the sheet name of a row range', () => {
    expect(rowsRange("Q1 '24", 1, 1000)).toBe("'Q1 ''24'!1:1000")
  })

  test('accepts a spreadsheet id and refuses a link', () => {
    expect(refuseSheetsSource('1SyntheticSpreadsheetId0000000000000000000000')).toBeUndefined()
    expect(refuseSheetsSource('https://docs.google.com/x')).toContain('sheets:<spreadsheetId>')
  })
})
