/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Unit tests for the vendor behaviours the fake vendor server reproduces:
 * Google field masks and A1 row ranges, and Notion's windowed, capped query.
 */

import { describe, expect, test } from 'bun:test'
import {
  applyFieldMask,
  notionQueryProblem,
  notionValidationError,
  notionWindow,
  parseFieldMask,
  parseSheetRange,
  sheetsGrid,
} from './import-vendor-behaviours'

describe('Google field masks', () => {
  test('parse nested selections, slash paths and merges', () => {
    const mask = parseFieldMask('a,b(c,d(e)),f/g,b(h)')
    expect(
      applyFieldMask(
        { a: 1, b: { c: 2, d: { e: 3, x: 0 }, h: 4, z: 0 }, f: { g: 5, y: 0 }, q: 0 },
        mask
      )
    ).toEqual({
      a: 1,
      b: { c: 2, d: { e: 3 }, h: 4 },
      f: { g: 5 },
    })
  })

  test('apply to every element of an array, and refuse an unclosed parenthesis', () => {
    expect(applyFieldMask({ s: [{ k: 1, x: 0 }, { k: 2 }] }, parseFieldMask('s(k)'))).toEqual({
      s: [{ k: 1 }, { k: 2 }],
    })
    expect(() => parseFieldMask('s(k')).toThrow('unclosed')
  })
})

const sheet = (title: string, rows: number) => ({
  properties: { sheetId: title, title },
  data: [{ startRow: 0, rowData: Array.from({ length: rows }, (_, index) => ({ n: index + 1 })) }],
})

describe('A1 ranges', () => {
  test('quoted and bare sheet names, with and without a row block', () => {
    expect(parseSheetRange("'Q1 ''24'!1:1000")).toEqual({ sheet: "Q1 '24", first: 1, last: 1000 })
    expect(parseSheetRange('Deals!1001:1500')).toEqual({ sheet: 'Deals', first: 1001, last: 1500 })
    expect(parseSheetRange('Contacts')).toEqual({ sheet: 'Contacts' })
    expect(() => parseSheetRange('Contacts!A1:B2')).toThrow('row blocks only')
  })

  const spreadsheet = { spreadsheetId: 'x', sheets: [sheet('A', 5), sheet('B', 2)] }

  test('ranges keep only the named sheets, cut to the requested rows', () => {
    expect(sheetsGrid(spreadsheet, ['A!2:3'], undefined)).toEqual({
      spreadsheetId: 'x',
      sheets: [
        {
          properties: { sheetId: 'A', title: 'A' },
          data: [{ startRow: 1, rowData: [{ n: 2 }, { n: 3 }] }],
        },
      ],
    })
    const empty = sheetsGrid(spreadsheet, ['B!1001:2000'], 'sheets(data(startRow,rowData))')
    expect(empty).toEqual({ sheets: [{ data: [{ startRow: 1000 }] }] })
  })

  test('an unknown sheet is a range Google cannot parse', () => {
    expect(() => sheetsGrid(spreadsheet, ['Nope!1:2'], undefined)).toThrow(
      'Unable to parse range: Nope'
    )
  })
})

describe('Notion created_time windows', () => {
  const rows = [1, 2, 3, 4, 5].map((day) => ({
    id: `r${day}`,
    created_time: `2025-01-0${day}T00:00:00.000Z`,
  }))
  const sorted = { sorts: [{ timestamp: 'created_time', direction: 'ascending' }] }

  test('a body must sort by created_time and may only filter on_or_after it', () => {
    expect(notionQueryProblem(sorted)).toBeUndefined()
    expect(notionQueryProblem({})).toContain('sorts')
    expect(
      notionQueryProblem({ ...sorted, filter: { property: 'Status', select: { equals: 'x' } } })
    ).toContain('filter')
    expect(notionValidationError('m')).toMatchObject({ status: 400, code: 'validation_error' })
  })

  test('the cap and each window, starting at the last row of the previous one', () => {
    expect(notionWindow(rows, sorted, 2)).toEqual({ rows: rows.slice(0, 2), capped: true })
    const filter = {
      timestamp: 'created_time',
      created_time: { on_or_after: rows[3]?.created_time },
    }
    expect(notionWindow(rows, { ...sorted, filter }, 2)).toEqual({
      rows: rows.slice(3),
      capped: false,
    })
  })
})
