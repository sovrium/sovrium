/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Schema } from 'effect'
import {
  FindReplaceOperationSchema,
  GroupColumnsOperationSchema,
  GroupRowsOperationSchema,
  HideColumnsOperationSchema,
  HideRowsOperationSchema,
  MergeCellsOperationSchema,
  GoalSeekOperationSchema,
  RandomizeRangeOperationSchema,
  RemoveDuplicatesOperationSchema,
  ResizeColumnsOperationSchema,
  ResizeRowsOperationSchema,
  SetFrozenOperationSchema,
  SetGroupCollapsedOperationSchema,
  SetSettingsOperationSchema,
  SheetCellInputSchema,
  SheetOperationSchema,
  ShowColumnsOperationSchema,
  ShowRowsOperationSchema,
  SplitTextOperationSchema,
  TrimWhitespaceOperationSchema,
  UngroupColumnsOperationSchema,
  UngroupRowsOperationSchema,
  UnmergeCellsOperationSchema,
} from './sheet-field-operations'

describe('SheetOperationSchema', () => {
  const decode = Schema.decodeUnknownSync(SheetOperationSchema)

  test('accepts every operation a first batch of a budget uses', () => {
    const operations = [
      {
        op: 'setCells',
        sheet: 'costs',
        cells: { B2: { value: 2400 }, B5: { formula: '=SUM(B2:B4)' } },
      },
      { op: 'clearRange', sheet: 'costs', range: 'D2:D9' },
      { op: 'insertRows', sheet: 'costs', at: 2, count: 1 },
      { op: 'deleteRows', sheet: 'costs', at: 7, count: 2 },
      { op: 'moveRows', sheet: 'costs', from: 3, count: 1, to: 6 },
      { op: 'insertColumns', sheet: 'costs', at: 'C', count: 1 },
      { op: 'deleteColumns', sheet: 'costs', at: 'E', count: 1 },
      { op: 'moveColumns', sheet: 'costs', from: 'B', count: 1, to: 'D' },
      { op: 'insertCells', sheet: 'costs', range: 'B2:B3', shift: 'down' },
      { op: 'deleteCells', sheet: 'costs', range: 'C4', shift: 'left' },
      { op: 'moveRange', sheet: 'costs', range: 'A1:B2', to: 'F10' },
      { op: 'addSheet', id: 'q2', name: 'Q2' },
      { op: 'renameSheet', sheet: 'q2', name: 'Second quarter' },
      { op: 'deleteSheet', sheet: 'q2' },
    ] as const
    expect(operations.map((operation) => decode(operation))).toEqual([...operations])
  })

  test('refuses an operation it does not know', () => {
    expect(() => decode({ op: 'runMacro', sheet: 'costs', name: 'cleanup' })).toThrow()
  })

  test('refuses a row 0 and a column given as a number', () => {
    expect(() => decode({ op: 'insertRows', sheet: 'costs', at: 0, count: 1 })).toThrow()
    expect(() => decode({ op: 'insertColumns', sheet: 'costs', at: 3, count: 1 })).toThrow()
  })

  test('refuses a setCells key that is not an address, by name', () => {
    expect(() =>
      decode({ op: 'setCells', sheet: 'costs', cells: { total: { value: 1 } } })
    ).toThrow(/"total" is not a cell address/)
  })

  test('leaves what a sheet name holds to the batch, which refuses it with its code', () => {
    expect(decode({ op: 'addSheet', id: 'q3', name: 'Q3\u202Etxt' })).toMatchObject({
      name: 'Q3\u202Etxt',
    })
    expect(() => decode({ op: 'renameSheet', sheet: 'q3', name: '' })).toThrow()
  })

  test('refuses an insertCells that would shift up', () => {
    expect(() => decode({ op: 'insertCells', sheet: 'costs', range: 'B2', shift: 'up' })).toThrow()
  })
})

describe('SheetCellInputSchema', () => {
  const decode = Schema.decodeUnknownSync(SheetCellInputSchema)

  test('keeps a value beginning with = as a value', () => {
    expect(decode({ value: '=1+1' })).toEqual({ value: '=1+1' })
  })

  test('refuses a cell given both a value and a formula, and a cell given neither', () => {
    expect(() => decode({ value: 3, formula: '=1+2' })).toThrow(/not both/)
    expect(() => decode({})).toThrow(/not both/)
  })

  test('refuses a formula that does not begin with =', () => {
    expect(() => decode({ formula: 'SUM(B2:B4)' })).toThrow()
  })
})

describe('the data clean-up operations', () => {
  const split = Schema.decodeUnknownSync(SplitTextOperationSchema)
  const dedupe = Schema.decodeUnknownSync(RemoveDuplicatesOperationSchema)
  const trim = Schema.decodeUnknownSync(TrimWhitespaceOperationSchema)
  const shuffle = Schema.decodeUnknownSync(RandomizeRangeOperationSchema)
  const settings = Schema.decodeUnknownSync(SetSettingsOperationSchema)

  test('accept the operations a guest list is cleaned with', () => {
    const operations = [
      { op: 'splitText', sheet: 'guests', range: 'A2:A40', separator: 'semicolon', columns: 4 },
      {
        op: 'splitText',
        sheet: 'guests',
        range: 'B2:B40',
        separator: 'custom',
        custom: ' - ',
        columns: 2,
      },
    ] as const
    expect(operations.map((operation) => split(operation))).toEqual([...operations])
    expect(
      dedupe({
        op: 'removeDuplicates',
        sheet: 'guests',
        range: 'A1:D40',
        header: true,
        columns: ['B'],
      })
    ).toEqual({
      op: 'removeDuplicates',
      sheet: 'guests',
      range: 'A1:D40',
      header: true,
      columns: ['B'],
    })
    expect(trim({ op: 'trimWhitespace', sheet: 'guests', range: 'A1:D40' })).toEqual({
      op: 'trimWhitespace',
      sheet: 'guests',
      range: 'A1:D40',
    })
    expect(
      shuffle({ op: 'randomizeRange', sheet: 'guests', range: 'A2:D40', seed: 4_294_967_295 })
    ).toMatchObject({ seed: 4_294_967_295 })
    expect(settings({ op: 'setSettings', settings: { spellcheck: false } })).toEqual({
      op: 'setSettings',
      settings: { spellcheck: false },
    })
  })

  test('a custom separator comes with the separator custom, and only then', () => {
    const base = { op: 'splitText', sheet: 'guests', range: 'A2:A9', columns: 3 }
    expect(() => split({ ...base, separator: 'custom' })).toThrow(/custom separator/)
    expect(() => split({ ...base, separator: 'comma', custom: ',' })).toThrow(/custom separator/)
    expect(() => split({ ...base, separator: 'custom', custom: 'a\tb' })).toThrow(/control/)
    expect(() => split({ ...base, separator: 'custom', custom: 'eleven-char' })).toThrow()
  })

  test('a custom separator is whole characters, and a split may keep every piece as text', () => {
    const base = { op: 'splitText', sheet: 'guests', range: 'A2:A9', columns: 3 }
    expect(() => split({ ...base, separator: 'custom', custom: '\uD83D' })).toThrow(
      /half of a character/
    )
    expect(split({ ...base, separator: 'custom', custom: '🙂' })).toMatchObject({ custom: '🙂' })
    expect(split({ ...base, separator: 'comma', asText: true })).toMatchObject({ asText: true })
    expect(() => split({ ...base, separator: 'comma', asText: 'yes' })).toThrow()
  })

  test('a split names between 2 and 1000 columns', () => {
    const base = { op: 'splitText', sheet: 'guests', range: 'A2:A9', separator: 'comma' }
    expect(() => split({ ...base, columns: 1 })).toThrow()
    expect(() => split({ ...base, columns: 1001 })).toThrow()
    expect(split({ ...base, columns: 1000 })).toMatchObject({ columns: 1000 })
  })

  test('remove duplicates compares each column once, at least one', () => {
    const base = { op: 'removeDuplicates', sheet: 'guests', range: 'A1:D9' }
    expect(() => dedupe({ ...base, columns: ['B', 'B'] })).toThrow(/once/)
    expect(() => dedupe({ ...base, columns: [] })).toThrow()
  })

  test('a seed is an unsigned 32-bit integer', () => {
    const base = { op: 'randomizeRange', sheet: 'guests', range: 'A2:D9' }
    expect(() => shuffle({ ...base, seed: -1 })).toThrow()
    expect(() => shuffle({ ...base, seed: 4_294_967_296 })).toThrow()
    expect(() => shuffle({ ...base, seed: 1.5 })).toThrow()
  })

  test('settings name at least one setting', () => {
    expect(() => settings({ op: 'setSettings', settings: {} })).toThrow(/At least one/)
  })

  test('settings carry the named ranges and named functions, written whole', () => {
    const definitions = {
      names: [{ name: 'amounts', sheet: 'guests', range: 'B2:B40' }],
      functions: [{ name: 'WITH_VAT', params: ['amount'], formula: '=amount*1.2' }],
    }
    expect(settings({ op: 'setSettings', settings: definitions })).toEqual({
      op: 'setSettings',
      settings: definitions,
    })
    expect(settings({ op: 'setSettings', settings: { names: [] } })).toEqual({
      op: 'setSettings',
      settings: { names: [] },
    })
  })
})

describe('the layout operations', () => {
  test('accept each operation a budget is laid out with', () => {
    const cases = [
      [MergeCellsOperationSchema, { op: 'mergeCells', sheet: 'costs', range: 'A1:D1', how: 'all' }],
      [
        MergeCellsOperationSchema,
        { op: 'mergeCells', sheet: 'costs', range: 'A2:C5', how: 'horizontally' },
      ],
      [UnmergeCellsOperationSchema, { op: 'unmergeCells', sheet: 'costs', range: 'A1:D5' }],
      [SetFrozenOperationSchema, { op: 'setFrozen', sheet: 'costs', rows: 2, columns: 1 }],
      [SetFrozenOperationSchema, { op: 'setFrozen', sheet: 'costs', rows: 0 }],
      [HideRowsOperationSchema, { op: 'hideRows', sheet: 'costs', at: 40, count: 3 }],
      [ShowRowsOperationSchema, { op: 'showRows', sheet: 'costs', at: 40, count: 3 }],
      [HideColumnsOperationSchema, { op: 'hideColumns', sheet: 'costs', at: 'F', count: 1 }],
      [ShowColumnsOperationSchema, { op: 'showColumns', sheet: 'costs', at: 'F', count: 1 }],
      [GroupRowsOperationSchema, { op: 'groupRows', sheet: 'costs', at: 6, count: 12 }],
      [UngroupRowsOperationSchema, { op: 'ungroupRows', sheet: 'costs', at: 6, count: 12 }],
      [GroupColumnsOperationSchema, { op: 'groupColumns', sheet: 'costs', at: 'B', count: 3 }],
      [UngroupColumnsOperationSchema, { op: 'ungroupColumns', sheet: 'costs', at: 'B', count: 3 }],
      [
        SetGroupCollapsedOperationSchema,
        {
          op: 'setGroupCollapsed',
          sheet: 'costs',
          dimension: 'rows',
          at: 8,
          count: 4,
          collapsed: true,
        },
      ],
      [
        SetGroupCollapsedOperationSchema,
        {
          op: 'setGroupCollapsed',
          sheet: 'costs',
          dimension: 'columns',
          at: 'B',
          count: 3,
          collapsed: false,
        },
      ],
      [ResizeRowsOperationSchema, { op: 'resizeRows', sheet: 'costs', at: 1, count: 1, size: 48 }],
      [
        ResizeColumnsOperationSchema,
        { op: 'resizeColumns', sheet: 'costs', at: 'A', count: 2, size: null },
      ],
    ] as const
    for (const [schema, operation] of cases) {
      expect(Schema.decodeSync(schema as Schema.Codec<unknown>)(operation)).toEqual(operation)
    }
  })

  test('refuse a merge of an unknown kind', () => {
    expect(() =>
      Schema.decodeUnknownSync(MergeCellsOperationSchema)({
        op: 'mergeCells',
        sheet: 'costs',
        range: 'A1:B2',
        how: 'diagonally',
      })
    ).toThrow()
  })

  test('refuse a freeze naming nothing, past 100 rows or past 26 columns', () => {
    const freeze = Schema.decodeUnknownSync(SetFrozenOperationSchema)
    expect(() => freeze({ op: 'setFrozen', sheet: 'costs' })).toThrow(
      /Freeze names rows, columns, or both/
    )
    expect(() => freeze({ op: 'setFrozen', sheet: 'costs', rows: 101 })).toThrow()
    expect(() => freeze({ op: 'setFrozen', sheet: 'costs', columns: 27 })).toThrow()
  })

  test('refuse a group named by the wrong kind of line', () => {
    const collapse = Schema.decodeUnknownSync(SetGroupCollapsedOperationSchema)
    expect(() =>
      collapse({
        op: 'setGroupCollapsed',
        sheet: 'costs',
        dimension: 'rows',
        at: 'B',
        count: 2,
        collapsed: true,
      })
    ).toThrow(/A group of rows is named by a row number/)
    expect(() =>
      collapse({
        op: 'setGroupCollapsed',
        sheet: 'costs',
        dimension: 'columns',
        at: 3,
        count: 2,
        collapsed: true,
      })
    ).toThrow(/a group of columns by its letters/)
  })

  test('refuse a size out of bounds, and take null for the default', () => {
    const rows = Schema.decodeUnknownSync(ResizeRowsOperationSchema)
    const columns = Schema.decodeUnknownSync(ResizeColumnsOperationSchema)
    expect(() => rows({ op: 'resizeRows', sheet: 'costs', at: 1, count: 1, size: 19 })).toThrow()
    expect(() => rows({ op: 'resizeRows', sheet: 'costs', at: 1, count: 1, size: 501 })).toThrow()
    expect(() =>
      columns({ op: 'resizeColumns', sheet: 'costs', at: 'A', count: 1, size: 1001 })
    ).toThrow()
    expect(rows({ op: 'resizeRows', sheet: 'costs', at: 1, count: 1, size: null })).toMatchObject({
      size: null,
    })
  })

  test('refuse a hidden run of no line and a row 0', () => {
    const hide = Schema.decodeUnknownSync(HideRowsOperationSchema)
    expect(() => hide({ op: 'hideRows', sheet: 'costs', at: 3, count: 0 })).toThrow()
    expect(() => hide({ op: 'hideRows', sheet: 'costs', at: 0, count: 1 })).toThrow()
  })
})

describe('FindReplaceOperationSchema', () => {
  const findReplace = Schema.decodeUnknownSync(FindReplaceOperationSchema)
  const base = { op: 'findReplace', find: 'Lyon', replacement: 'Lyon 2e' } as const

  test('takes every sheet, one sheet, or a range of one sheet, with its switches', () => {
    const everywhere = { ...base, allSheets: true, matchCase: true, matchEntireCell: true } as const
    expect(findReplace(everywhere)).toEqual(everywhere)
    expect(findReplace({ ...base, sheet: 'costs' })).toEqual({ ...base, sheet: 'costs' })
    const ranged = {
      ...base,
      sheet: 'costs',
      range: 'A1:C20',
      searchByRegex: true,
      includeFormulas: true,
    } as const
    expect(findReplace(ranged)).toEqual(ranged)
    expect(findReplace({ ...base, replacement: '', sheet: 'costs' })).toMatchObject({
      replacement: '',
    })
  })

  test('refuses no scope, two scopes, and a range without its sheet', () => {
    expect(() => findReplace(base)).toThrow(/allSheets, or a sheet, never both/)
    expect(() => findReplace({ ...base, allSheets: true, sheet: 'costs' })).toThrow(
      /allSheets, or a sheet, never both/
    )
    expect(() => findReplace({ ...base, allSheets: true, range: 'A1:B2' })).toThrow(
      /A range is given with its sheet/
    )
    expect(() => findReplace({ ...base, allSheets: false, sheet: 'costs' })).toThrow()
  })

  test('refuses an empty find, a find over 256 characters and a replacement over 1000', () => {
    expect(() => findReplace({ ...base, find: '', sheet: 'costs' })).toThrow()
    expect(() => findReplace({ ...base, find: 'a'.repeat(257), sheet: 'costs' })).toThrow()
    expect(findReplace({ ...base, find: 'a'.repeat(256), sheet: 'costs' })).toMatchObject({
      find: 'a'.repeat(256),
    })
    expect(() => findReplace({ ...base, replacement: 'b'.repeat(1001), sheet: 'costs' })).toThrow()
  })

  test('refuses half a character in the find text or the replacement', () => {
    expect(() => findReplace({ ...base, find: '\uD83D', sheet: 'costs' })).toThrow(
      /A find text may not hold half of a character/
    )
    expect(() => findReplace({ ...base, replacement: 'x\uDE00', sheet: 'costs' })).toThrow(
      /A replacement may not hold half of a character/
    )
    expect(findReplace({ ...base, find: '🙂', sheet: 'costs' })).toMatchObject({ find: '🙂' })
  })
})

describe('SheetOperationSchema with the layout operations', () => {
  test.each([
    { op: 'mergeCells', sheet: 'costs', range: 'A1:B1', how: 'all' },
    { op: 'unmergeCells', sheet: 'costs', range: 'A1:B1' },
    { op: 'setFrozen', sheet: 'costs', rows: 1 },
    { op: 'hideRows', sheet: 'costs', at: 3, count: 2 },
    { op: 'showColumns', sheet: 'costs', at: 'B', count: 1 },
    { op: 'groupRows', sheet: 'costs', at: 2, count: 3 },
    {
      op: 'setGroupCollapsed',
      sheet: 'costs',
      dimension: 'rows',
      at: 2,
      count: 3,
      collapsed: true,
    },
    { op: 'resizeColumns', sheet: 'costs', at: 'A', count: 1, size: null },
    { op: 'findReplace', sheet: 'costs', find: 'Lyon', replacement: 'Paris' },
  ])('takes $op', (operation) => {
    expect(Schema.decodeSync(SheetOperationSchema)(operation)).toEqual(operation)
  })
})

describe('GoalSeekOperationSchema', () => {
  const seek = Schema.decodeUnknownSync(GoalSeekOperationSchema)
  const decode = Schema.decodeUnknownSync(SheetOperationSchema)
  const base = { op: 'goalSeek', sheet: 'budget', set: 'B5', to: 1200, changing: 'B2' } as const

  test('accepts a goal seek, with or without its tries, as an operation of a batch', () => {
    expect(seek(base)).toEqual(base)
    expect(seek({ ...base, tries: 100 })).toEqual({ ...base, tries: 100 })
    expect(decode({ ...base, tries: 1 })).toEqual({ ...base, tries: 1 })
    expect(seek({ ...base, to: -0.25 })).toMatchObject({ to: -0.25 })
  })

  test('takes from 1 to 100 tries, whole', () => {
    expect(() => seek({ ...base, tries: 0 })).toThrow()
    expect(() => seek({ ...base, tries: 101 })).toThrow()
    expect(() => seek({ ...base, tries: 2.5 })).toThrow()
  })

  test('seeks a finite number', () => {
    expect(() => seek({ ...base, to: '1200' })).toThrow()
    expect(() => seek({ ...base, to: Number.POSITIVE_INFINITY })).toThrow()
    expect(() => seek({ ...base, to: Number.NaN })).toThrow()
    const { to: _to, ...withoutTarget } = base
    expect(() => seek(withoutTarget)).toThrow()
  })

  test('names its two cells by address, never by a name or a range', () => {
    expect(() => seek({ ...base, set: 'total' })).toThrow()
    expect(() => seek({ ...base, changing: 'B2:B3' })).toThrow()
    expect(() => seek({ ...base, changing: '$B$2' })).toThrow()
    expect(() => seek({ ...base, set: 'Costs!B5' })).toThrow()
  })
})
