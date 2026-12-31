/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  everyMergeHoldsTwoCells,
  SheetCellValueSchema,
  SheetDocumentSchema,
  SheetRangeSchema,
} from './sheet-field-document'

const budget = {
  version: 3,
  sheets: [
    {
      id: 'costs',
      name: 'Costs',
      rowCount: 1000,
      columnCount: 26,
      cells: {
        A1: { v: 'Item' },
        B1: { v: 'Amount' },
        A2: { v: 'Rent' },
        B2: { v: 2400 },
        B5: { v: 2400, f: '=SUM(B2:B4)' },
        C2: { v: true },
        D2: { v: null },
      },
    },
    { id: 'notes', name: 'Notes', rowCount: 1000, columnCount: 26, cells: {} },
  ],
} as const

describe('SheetDocumentSchema', () => {
  const decode = Schema.decodeUnknownSync(SheetDocumentSchema)

  test('accepts a document of two sheets with values and a formula cell', () => {
    expect(decode(budget)).toEqual(budget)
  })

  test('refuses a sheet name holding a direction character, and two names alike after NFKC', () => {
    const [costs, notes] = budget.sheets
    expect(() => decode({ ...budget, sheets: [{ ...costs, name: '\u200FCosts' }, notes] })).toThrow(
      /A sheet name may not hold control, direction or invisible characters/
    )
    expect(() => decode({ ...budget, sheets: [costs, { ...notes, name: 'ＣＯＳＴＳ' }] })).toThrow(
      /share a name/
    )
  })

  test('refuses a cell keyed by something other than an A1 address, by name', () => {
    const stray = {
      ...budget,
      sheets: [{ ...budget.sheets[0], cells: { b2: { v: 1 } } }],
    }
    expect(() => decode(stray)).toThrow(/"b2" is not a cell address/)
  })

  test('refuses a document with no sheet', () => {
    expect(() => decode({ version: 0, sheets: [] })).toThrow()
  })

  test('refuses two sheets sharing a name, whatever its case', () => {
    const twins = {
      version: 0,
      sheets: [
        { id: 'a', name: 'Costs', rowCount: 10, columnCount: 5, cells: {} },
        { id: 'b', name: 'costs', rowCount: 10, columnCount: 5, cells: {} },
      ],
    }
    expect(() => decode(twins)).toThrow(/share a name/)
  })

  test('refuses two sheets sharing an id', () => {
    const twins = {
      version: 0,
      sheets: [
        { id: 'a', name: 'Costs', rowCount: 10, columnCount: 5, cells: {} },
        { id: 'a', name: 'Notes', rowCount: 10, columnCount: 5, cells: {} },
      ],
    }
    expect(() => decode(twins)).toThrow(/share an id/)
  })

  test('refuses more than 200 sheets', () => {
    const sheets = Array.from({ length: 201 }, (_, index) => ({
      id: `s${index}`,
      name: `Sheet ${index}`,
      rowCount: 10,
      columnCount: 5,
      cells: {},
    }))
    expect(() => decode({ version: 0, sheets })).toThrow()
  })

  test('refuses a formula that does not begin with =', () => {
    const bare = {
      ...budget,
      sheets: [{ ...budget.sheets[0], cells: { B5: { v: 0, f: 'SUM(B2:B4)' } } }],
    }
    expect(() => decode(bare)).toThrow()
  })

  test('refuses a negative version', () => {
    expect(() => decode({ ...budget, version: -1 })).toThrow()
  })

  test('keeps a formula cell whose value is an error with the code of that error', () => {
    const failing = {
      ...budget,
      sheets: [
        { ...budget.sheets[0], cells: { C5: { v: '#DIV/0!', f: '=B2/B9', e: 'div0' as const } } },
      ],
    }
    expect(decode(failing)).toEqual(failing)
  })

  test('refuses an error code a formula never gives', () => {
    const made = {
      ...budget,
      sheets: [{ ...budget.sheets[0], cells: { C5: { v: '#OOPS', f: '=B2', e: 'oops' } } }],
    }
    expect(() => decode(made)).toThrow()
  })
})

describe('SheetCellValueSchema', () => {
  test('keeps text beginning with = as text', () => {
    expect(Schema.decodeSync(SheetCellValueSchema)('=1+1')).toBe('=1+1')
  })

  test('refuses an object', () => {
    expect(() => Schema.decodeUnknownSync(SheetCellValueSchema)({ html: '<b>x</b>' })).toThrow()
  })
})

describe('SheetRangeSchema', () => {
  test('accepts one cell and a rectangle', () => {
    expect(Schema.is(SheetRangeSchema)('B2')).toBe(true)
    expect(Schema.is(SheetRangeSchema)('B2:D9')).toBe(true)
  })

  test('refuses a row 0 and a lowercase column', () => {
    expect(Schema.is(SheetRangeSchema)('A0')).toBe(false)
    expect(Schema.is(SheetRangeSchema)('b2')).toBe(false)
  })
})

describe('SheetDocumentSchema settings', () => {
  const decode = Schema.decodeUnknownSync(SheetDocumentSchema)

  test('keeps a document without settings, and one whose spelling suggestions are off', () => {
    expect(decode(budget)).not.toHaveProperty('settings')
    expect(decode({ ...budget, settings: { spellcheck: false } })).toMatchObject({
      settings: { spellcheck: false },
    })
  })

  test('refuses a spellcheck setting that is not true or false', () => {
    expect(() => decode({ ...budget, settings: { spellcheck: 'no' } })).toThrow()
  })
})

/** The budget with its first sheet given a layout. */
const laidOut = (layout: Readonly<Record<string, unknown>>) => ({
  ...budget,
  sheets: [{ ...budget.sheets[0], ...layout }],
})

describe('SheetDocumentSchema layout', () => {
  const decode = Schema.decodeUnknownSync(SheetDocumentSchema)
  test('keeps a sheet without a layout, and every layout key a sheet may hold', () => {
    expect(decode(budget).sheets[0]).not.toHaveProperty('merges')
    const layout = {
      merges: ['A1:D1', 'A2:A5'],
      frozen: { rows: 2, columns: 1 },
      hiddenRows: [{ from: 40, count: 3 }],
      hiddenColumns: [{ from: 'F', count: 1 }],
      rowGroups: [
        { from: 6, count: 12 },
        { from: 8, count: 4, collapsed: true },
      ],
      columnGroups: [{ from: 'B', count: 3 }],
      rowHeights: [{ from: 1, count: 1, size: 48 }],
      columnWidths: [{ from: 'A', count: 1, size: 220 }],
    }
    expect(decode(laidOut(layout)).sheets[0]).toMatchObject(layout)
  })

  test('refuses a merged range of a single cell, by name', () => {
    expect(() => decode(laidOut({ merges: ['A1:B1', 'C3'] }))).toThrow(
      /A merged range covers at least two cells; C3 covers one/
    )
    expect(everyMergeHoldsTwoCells(['D4:D4'])).toBe(
      'A merged range covers at least two cells; D4:D4 covers one'
    )
    expect(everyMergeHoldsTwoCells(['A1:A2', 'B1:C1'])).toBe(true)
  })

  test('refuses more than 5000 merges and more than 1000 spans of one kind', () => {
    const merges = Array.from({ length: 5001 }, (_, index) => `A${index * 2 + 1}:B${index * 2 + 1}`)
    expect(() => decode(laidOut({ merges }))).toThrow()
    const spans = Array.from({ length: 1001 }, (_, index) => ({ from: index * 2 + 1, count: 1 }))
    expect(() => decode(laidOut({ hiddenRows: spans }))).toThrow()
    expect(decode(laidOut({ hiddenRows: spans.slice(0, 1000) })).sheets[0]).toHaveProperty(
      'hiddenRows'
    )
  })

  test('refuses a freeze past 100 rows or 26 columns, and a negative one', () => {
    expect(() => decode(laidOut({ frozen: { rows: 101 } }))).toThrow()
    expect(() => decode(laidOut({ frozen: { columns: 27 } }))).toThrow()
    expect(() => decode(laidOut({ frozen: { rows: -1 } }))).toThrow()
    expect(decode(laidOut({ frozen: { rows: 100, columns: 26 } })).sheets[0]).toMatchObject({
      frozen: { rows: 100, columns: 26 },
    })
  })

  test('refuses a size out of bounds and a span of no line', () => {
    expect(() => decode(laidOut({ rowHeights: [{ from: 1, count: 1, size: 19 }] }))).toThrow()
    expect(() => decode(laidOut({ rowHeights: [{ from: 1, count: 1, size: 501 }] }))).toThrow()
    expect(() => decode(laidOut({ columnWidths: [{ from: 'A', count: 1, size: 1001 }] }))).toThrow()
    expect(() => decode(laidOut({ hiddenRows: [{ from: 0, count: 1 }] }))).toThrow()
    expect(() => decode(laidOut({ hiddenColumns: [{ from: 'b', count: 1 }] }))).toThrow()
    expect(() => decode(laidOut({ rowGroups: [{ from: 2, count: 0 }] }))).toThrow()
  })
})

/** The budget with the given settings. */
const withSettings = (settings: unknown) => ({ ...budget, settings })

/** `count` one-cell names on Costs. */
const manyNames = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    name: `n${index}`,
    sheet: 'costs',
    range: 'A1',
  }))

/** `count` functions with no placeholder. */
const manyFunctions = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    name: `F${index}`,
    params: [],
    formula: '=1',
  }))

describe('the named ranges and named functions of a document', () => {
  const decode = Schema.decodeUnknownSync(SheetDocumentSchema)

  test('keeps names and functions in its settings, in the order written', () => {
    const settings = {
      spellcheck: false,
      names: [
        { name: 'amounts', sheet: 'costs', range: 'B2:B4' },
        { name: 'vat_rate', sheet: 'costs', range: 'E1' },
      ],
      functions: [
        {
          name: 'WITH_VAT',
          params: ['amount'],
          formula: '=amount*(1+vat_rate)',
          description: 'An amount with VAT added',
        },
        { name: 'ZERO', params: [], formula: '=0' },
      ],
    }
    expect(decode(withSettings(settings)).settings).toEqual(settings)
  })

  test('refuses a name that starts with a digit, holds a space or a letter outside ASCII, or runs past 250 characters', () => {
    for (const name of ['2024_total', 'total amount', 'montant_dû', '', `a${'b'.repeat(250)}`]) {
      expect(() =>
        decode(withSettings({ names: [{ name, sheet: 'costs', range: 'A1' }] }))
      ).toThrow()
    }
    expect(
      decode(
        withSettings({ names: [{ name: `a${'b'.repeat(249)}`, sheet: 'costs', range: 'A1' }] })
      ).settings?.names
    ).toHaveLength(1)
  })

  test('refuses a name whose range is written with a sheet or with $', () => {
    for (const range of ['Costs!B2', '$B$2', 'B2:']) {
      expect(() =>
        decode(withSettings({ names: [{ name: 'rent', sheet: 'costs', range }] }))
      ).toThrow()
    }
  })

  test('refuses a function whose formula does not begin with =, or with more than 30 placeholders', () => {
    expect(() =>
      decode(withSettings({ functions: [{ name: 'F', params: [], formula: '1+1' }] }))
    ).toThrow()
    const params = Array.from({ length: 31 }, (_, index) => `p${index}`)
    expect(() =>
      decode(withSettings({ functions: [{ name: 'F', params, formula: '=1' }] }))
    ).toThrow()
    expect(
      decode(
        withSettings({ functions: [{ name: 'F', params: params.slice(0, 30), formula: '=1' }] })
      ).settings?.functions?.[0]?.params
    ).toHaveLength(30)
  })

  test('refuses a placeholder past 64 characters and a description past 500', () => {
    expect(() =>
      decode(
        withSettings({ functions: [{ name: 'F', params: [`p${'x'.repeat(64)}`], formula: '=1' }] })
      )
    ).toThrow()
    expect(() =>
      decode(
        withSettings({
          functions: [{ name: 'F', params: [], formula: '=1', description: 'x'.repeat(501) }],
        })
      )
    ).toThrow()
  })

  test('holds at most 1000 names and 100 functions', () => {
    expect(decode(withSettings({ names: manyNames(1000) })).settings?.names).toHaveLength(1000)
    expect(() => decode(withSettings({ names: manyNames(1001) }))).toThrow()
    expect(
      decode(withSettings({ functions: manyFunctions(100) })).settings?.functions
    ).toHaveLength(100)
    expect(() => decode(withSettings({ functions: manyFunctions(101) }))).toThrow()
  })
})
