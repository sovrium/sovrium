/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  applySheetBatch,
  keepFormulasAsStored,
  sheetBatchWork,
  type SheetBatchApplied,
  type SheetBatchRefusal,
} from './sheet-batch-service'
import {
  detectedSeparatorOf,
  duplicateRowsOf,
  mulberry32,
  shuffledOrderOf,
  splitColumnsOf,
  splitReplacesOf,
  trimmedCellsOf,
  trimmedTextOf,
  typedPieceOf,
} from './sheet-clean-up-service'
import { emptySheetDocument, type StoredSheetDocument } from './sheet-document-service'
import { SHEET_ENGINES } from './sheet-engines-service'
import type { SheetCell } from './sheet-field-document'
import type { SheetOperation } from './sheet-field-operations'

const LIMITS = { maxCells: 50_000, maxBytes: 5 * 1024 * 1024 }

/** A one-sheet document holding `cells`, at version 1. */
const documentOf = (cells: Readonly<Record<string, SheetCell>>): StoredSheetDocument => {
  const [sheet] = emptySheetDocument().sheets
  return { version: 1, edits: [], sheets: [{ ...sheet!, cells }] }
}

/** Text and number values keyed by address, as cells. */
const valued = (values: Readonly<Record<string, string | number | boolean>>) =>
  Object.fromEntries(Object.entries(values).map(([address, v]) => [address, { v }]))

const run = (
  stored: StoredSheetDocument,
  operations: readonly SheetOperation[]
): SheetBatchApplied | SheetBatchRefusal =>
  applySheetBatch(stored, operations, LIMITS, keepFormulasAsStored, SHEET_ENGINES)

const valuesAfter = (stored: StoredSheetDocument, operations: readonly SheetOperation[]) => {
  const result = run(stored, operations)
  if (result.kind !== 'applied') throw new Error(`refused: ${result.message}`)
  return Object.fromEntries(
    Object.entries(result.document.sheets[0]!.cells).map(([address, cell]) => [address, cell.v])
  )
}

const refusalOf = (stored: StoredSheetDocument, operations: readonly SheetOperation[]) => {
  const result = run(stored, operations)
  if (result.kind !== 'refused') throw new Error('applied')
  return { code: result.code, message: result.message }
}

describe('the draw', () => {
  test('mulberry32 gives the numbers its seed decides', () => {
    const draw = mulberry32(42)
    expect([draw(), draw(), draw()]).toEqual([
      0.601_103_751_920_163_6, 0.448_290_558_997_541_67, 0.852_465_793_490_409_9,
    ])
  })

  test.each([
    [42, 5, [1, 5, 3, 2, 4]],
    [0, 5, [5, 3, 4, 1, 2]],
    [1, 10, [8, 9, 4, 3, 2, 6, 10, 5, 1, 7]],
    [20_261_116, 6, [5, 3, 4, 6, 1, 2]],
    [7, 6, [5, 2, 3, 4, 6, 1]],
  ])('seed %p shuffles %p rows in its own order', (seed, rows, order) => {
    expect([...shuffledOrderOf(seed, rows)].map((index) => index + 1)).toEqual(order)
  })

  test('a randomized range takes that order, each row keeping its cells, the rest in place', () => {
    const cells = Object.fromEntries(
      [1, 2, 3, 4, 5, 6].flatMap((n) => [
        [`A${n}`, { v: `Speaker ${n}` }],
        [`B${n}`, { v: n }],
        [`C${n}`, { v: `Room ${n}` }],
      ])
    )
    const values = valuesAfter(documentOf(cells), [
      { op: 'randomizeRange', sheet: 'sheet1', range: 'A1:B6', seed: 20_261_116 },
    ])
    expect([1, 2, 3, 4, 5, 6].map((row) => [values[`A${row}`], values[`B${row}`]])).toEqual([
      ['Speaker 5', 5],
      ['Speaker 3', 3],
      ['Speaker 4', 4],
      ['Speaker 6', 6],
      ['Speaker 1', 1],
      ['Speaker 2', 2],
    ])
    expect(values['C1']).toBe('Room 1')
  })
})

describe('split text to columns', () => {
  test.each([
    ['0123', '0123'],
    ['00', '00'],
    ['0', 0],
    ['0.5', 0.5],
    ['.5', '.5'],
    ['1.', '1.'],
    ['1e5', '1e5'],
    ['-0', '-0'],
    ['-0.0', '-0.0'],
    ['-12.50', '-12.50'],
    ['1.0', '1.0'],
    ['0.0', '0.0'],
    ['2.50', '2.50'],
    ['12.5', 12.5],
    ['-3.25', -3.25],
    ['0.000001', 0.000_001],
    ['123456789012345', 123_456_789_012_345],
    ['1234567890123456', '1234567890123456'],
    ['000123456789012345', '000123456789012345'],
    ['+5', '+5'],
    [' 12', ' 12'],
    ['1,5', '1,5'],
    ['TRUE', true],
    ['FALSE', false],
    ['true', 'true'],
    ['False', 'False'],
  ])('the piece %p is stored as %p', (piece, stored) => {
    expect(typedPieceOf(piece)).toBe(stored)
  })

  test('detect picks the separator found in the most cells: the comma', () => {
    const stored = documentOf(valued({ A1: 'a,b;c', A2: 'd,e', A3: 'f' }))
    expect(
      valuesAfter(stored, [
        { op: 'splitText', sheet: 'sheet1', range: 'A1:A3', separator: 'detect', columns: 2 },
      ])
    ).toEqual({ A1: 'a', B1: 'b;c', A2: 'd', B2: 'e', A3: 'f' })
  })

  test('a tie goes comma, semicolon, tab, space: the semicolon before the space', () => {
    const stored = documentOf(valued({ A1: 'a;b', A2: 'c d' }))
    expect(
      valuesAfter(stored, [
        { op: 'splitText', sheet: 'sheet1', range: 'A1:A2', separator: 'detect', columns: 2 },
      ])
    ).toEqual({ A1: 'a', B1: 'b', A2: 'c d' })
  })

  test('detect finding no separator splits nothing, and the batch applies', () => {
    const result = run(documentOf(valued({ A1: 'solo' })), [
      { op: 'splitText', sheet: 'sheet1', range: 'A1', separator: 'detect', columns: 2 },
    ])
    expect(result.kind).toBe('applied')
  })

  test('two separators side by side empty the cell between them', () => {
    const stored = documentOf(valued({ A1: 'a,,b', B1: 'old' }))
    const result = run(stored, [
      { op: 'splitText', sheet: 'sheet1', range: 'A1', separator: 'comma', columns: 3 },
    ])
    if (result.kind !== 'applied') throw new Error(result.message)
    expect(result.document.sheets[0]!.cells).toEqual({ A1: { v: 'a' }, C1: { v: 'b' } })
    expect(result.reached['sheet1']!['B1']).toBeNull()
  })

  test('a custom separator is cut at literally, never as a pattern', () => {
    const stored = documentOf(valued({ A1: 'x.y.z', A2: 'a*b' }))
    expect(
      valuesAfter(stored, [
        {
          op: 'splitText',
          sheet: 'sheet1',
          range: 'A1:A2',
          separator: 'custom',
          custom: '.',
          columns: 3,
        },
        {
          op: 'splitText',
          sheet: 'sheet1',
          range: 'A2',
          separator: 'custom',
          custom: '*',
          columns: 2,
        },
      ])
    ).toEqual({ A1: 'x', B1: 'y', C1: 'z', A2: 'a', B2: 'b' })
  })

  test('a range two columns wide and a cell giving too many pieces refuse the batch', () => {
    const stored = documentOf(valued({ A1: 'a,b,c' }))
    expect(
      refusalOf(stored, [
        { op: 'splitText', sheet: 'sheet1', range: 'A1:B2', separator: 'comma', columns: 2 },
      ])
    ).toEqual({
      code: 'sheet-split-one-column',
      message: 'Text is split one column at a time; A1:B2 spans 2 columns',
    })
    expect(
      refusalOf(stored, [
        { op: 'splitText', sheet: 'sheet1', range: 'A1', separator: 'comma', columns: 2 },
      ])
    ).toEqual({
      code: 'sheet-split-columns',
      message: 'Cell A1 splits into more than 2 pieces, the columns the operation names',
    })
  })

  test('the pieces grow the sheet past its last column, and a reach past XFD is refused', () => {
    const [sheet] = emptySheetDocument().sheets
    const narrow: StoredSheetDocument = {
      version: 1,
      edits: [],
      sheets: [{ ...sheet!, columnCount: 2, cells: valued({ A1: 'a b c' }) }],
    }
    const result = run(narrow, [
      { op: 'splitText', sheet: 'sheet1', range: 'A1', separator: 'space', columns: 3 },
    ])
    if (result.kind !== 'applied') throw new Error(result.message)
    expect(result.document.sheets[0]!.columnCount).toBe(3)
    const wide = { ...narrow, sheets: [{ ...narrow.sheets[0]!, columnCount: 16_384 }] }
    expect(
      refusalOf(wide, [
        { op: 'splitText', sheet: 'sheet1', range: 'XFC1', separator: 'space', columns: 3 },
      ]).code
    ).toBe('sheet-outside')
  })

  test('the editor reads how many columns a split needs', () => {
    const stored = documentOf(valued({ A1: 'a;b;c;d', A2: 'e;f', A3: 'solo', A4: 7 }))
    expect(
      splitColumnsOf(stored, {
        op: 'splitText',
        sheet: 'sheet1',
        range: 'A1:A4',
        separator: 'semicolon',
      })
    ).toBe(4)
    expect(
      splitColumnsOf(stored, { op: 'splitText', sheet: 'sheet1', range: 'A3', separator: 'comma' })
    ).toBe(2)
  })
})

describe('remove duplicates', () => {
  test('letter case is ignored, a number differs from its text, an empty row is kept', () => {
    const stored = documentOf({
      ...valued({
        A1: 'Ana@x.example',
        A2: 'ana@x.example',
        A3: 1,
        A4: '1',
        A6: 1,
        B6: 'kept beside',
        C2: 'outside the range',
      }),
      B3: { v: 'x' },
    })
    const op = {
      op: 'removeDuplicates' as const,
      sheet: 'sheet1',
      range: 'A1:B7',
      columns: ['A'],
    }
    expect(valuesAfter(stored, [op])).toEqual({
      A1: 'Ana@x.example',
      A2: 1,
      B2: 'x',
      A3: '1',
      C2: 'outside the range',
    })
    expect(duplicateRowsOf(stored, op)).toEqual({ removed: 2, remaining: 5 })
  })

  test('an empty cell equals an empty cell; a row empty in every compared column is kept', () => {
    const stored = documentOf(valued({ A1: 'Name', B1: 'Note', B2: 'a', B3: 'a', A5: 'z' }))
    const op = {
      op: 'removeDuplicates' as const,
      sheet: 'sheet1',
      range: 'A1:B5',
      header: true,
    }
    expect(valuesAfter(stored, [op])).toEqual({ A1: 'Name', B1: 'Note', B2: 'a', A4: 'z' })
    expect(duplicateRowsOf(stored, op)).toEqual({ removed: 1, remaining: 3 })
  })

  test('a compared column outside the range is refused, and so is a range holding a formula', () => {
    const stored = documentOf({ ...valued({ A1: 'a' }), C2: { f: '=1', v: 1 } })
    expect(
      refusalOf(stored, [
        { op: 'removeDuplicates', sheet: 'sheet1', range: 'A1:B2', columns: ['C'] },
      ])
    ).toEqual({ code: 'sheet-outside', message: 'Column C is outside the range A1:B2' })
    expect(
      refusalOf(stored, [{ op: 'randomizeRange', sheet: 'sheet1', range: 'A1:C2', seed: 1 }])
    ).toEqual({
      code: 'sheet-range-holds-formula',
      message:
        'Range A1:C2 holds a formula (C2): its rows cannot be removed or shuffled while it does',
    })
  })

  test('a range of a million rows holding 20 cells costs 20 cells walked', () => {
    const cells = Object.fromEntries(
      Array.from({ length: 20 }, (_row, r) => [`A${r * 1000 + 1}`, { v: r % 2 }])
    )
    const stored = documentOf(cells)
    const op = {
      op: 'removeDuplicates' as const,
      sheet: 'sheet1',
      range: 'A1:A1000000',
    }
    expect(sheetBatchWork(stored, [op], SHEET_ENGINES)).toBe(20)
  })
})

describe('trim whitespace', () => {
  test.each([
    ['  a   b ', 'a b'],
    [' a ', 'a'],
    ['a \n  b', 'a\nb'],
    ['a\t\tb', 'a b'],
    [' a  b ', 'a b'],
    ['a\r\n\r\nb', 'a\nb'],
    ['   ', ''],
  ])('%p becomes %p', (text, trimmed) => {
    expect(trimmedTextOf(text)).toBe(trimmed)
  })

  test('a text of spaces empties its cell; numbers and formulas are left; the count says it', () => {
    const stored = documentOf({
      ...valued({ A1: ' a ', A2: '   ', A3: 42, A4: 'clean' }),
      A5: { f: '=LEN(A1)', v: 3 },
    })
    const op = { op: 'trimWhitespace' as const, sheet: 'sheet1', range: 'A1:A5' }
    expect(valuesAfter(stored, [op])).toEqual({ A1: 'a', A3: 42, A4: 'clean', A5: 3 })
    expect(trimmedCellsOf(stored, op)).toBe(2)
  })
})

describe('settings', () => {
  test('setSettings keeps the document’s settings across batches, touching no cell', () => {
    const first = run(documentOf(valued({ A1: 'a' })), [
      { op: 'setSettings', settings: { spellcheck: false } },
    ])
    if (first.kind !== 'applied') throw new Error(first.message)
    expect(first.document.settings).toEqual({ spellcheck: false })
    expect(first.reached).toEqual({})
    const second = run(first.document, [
      { op: 'setCells', sheet: 'sheet1', cells: { A2: { value: 'b' } } },
    ])
    if (second.kind !== 'applied') throw new Error(second.message)
    expect(second.document.settings).toEqual({ spellcheck: false })
  })
})

describe('nothing is built before it is needed', () => {
  test('a text of a million commas split into 3 columns is refused having built 4 pieces', () => {
    const stored = documentOf(valued({ A1: ','.repeat(1_000_000) }))
    expect(
      refusalOf(stored, [
        { op: 'splitText', sheet: 'sheet1', range: 'A1', separator: 'comma', columns: 3 },
      ])
    ).toEqual({
      code: 'sheet-split-columns',
      message: 'Cell A1 splits into more than 3 pieces, the columns the operation names',
    })
  })

  test('detect reads each of 1,000 texts once', () => {
    const reads = { count: 0 }
    function* texts() {
      for (let at = 0; at < 1000; at += 1) {
        reads.count += 1
        yield at % 2 === 0 ? `a;b ${at}` : `c;d`
      }
    }
    expect(detectedSeparatorOf(texts())).toBe(';')
    expect(reads.count).toBe(1000)
  })

  test('a trim of texts with nothing to remove changes no cell', () => {
    const stored = documentOf(valued({ A1: 'Lyon', A2: 'Camille Roux', A3: 'a\nb' }))
    expect(trimmedCellsOf(stored, { op: 'trimWhitespace', sheet: 'sheet1', range: 'A1:A3' })).toBe(
      0
    )
    expect(trimmedTextOf('Camille Roux')).toBe('Camille Roux')
  })
})

describe('a split that keeps every piece as text', () => {
  test('stores each piece as the text it was', () => {
    const stored = documentOf(valued({ A1: '0123;TRUE;42' }))
    expect(
      valuesAfter(stored, [
        {
          op: 'splitText',
          sheet: 'sheet1',
          range: 'A1',
          separator: 'semicolon',
          columns: 3,
          asText: true,
        },
      ])
    ).toEqual({ A1: '0123', B1: 'TRUE', C1: '42' })
  })
})

describe('a split never replaces a formula', () => {
  test('a piece landing on a formula refuses the batch, naming the formula and the text', () => {
    const stored = documentOf({ ...valued({ A2: 'a;b', A3: 'c;d' }), B3: { f: '=1', v: 1 } })
    expect(
      refusalOf(stored, [
        { op: 'splitText', sheet: 'sheet1', range: 'A2:A3', separator: 'semicolon', columns: 2 },
      ])
    ).toEqual({
      code: 'sheet-split-over-formula',
      message: 'Cell B3 holds a formula, which the pieces of A3 would replace',
    })
  })

  test('the editor counts the cells a split would replace', () => {
    const stored = documentOf(valued({ A2: 'a,b', B2: 'old', A3: 'c,d' }))
    expect(
      splitReplacesOf(stored, {
        op: 'splitText',
        sheet: 'sheet1',
        range: 'A2:A3',
        separator: 'comma',
      })
    ).toBe(1)
  })
})

/** Whether removing duplicates takes `second` for a repeat of `first`. */
const sameText = (first: string, second: string): boolean =>
  duplicateRowsOf(documentOf(valued({ A1: first, A2: second })), {
    op: 'removeDuplicates',
    sheet: 'sheet1',
    range: 'A1:A2',
  })?.removed === 1

describe('Unicode case and zero-width ends', () => {
  test.each([
    ['caf\u00E9', 'cafe\u0301'],
    ['Οδός', 'ΟΔΌΣ'],
    ['\u1E9E', '\u00DF'],
    ['\uFF21', '\uFF41'],
    ['\u2167', '\u2177'],
    ['\u01C5', '\u01C6'],
    ['\u212A', 'K'],
    ['\u2126', '\u03A9'],
    ['\u212B', '\u00C5'],
    ['\u0130', 'i\u0307'],
  ])('%p and %p are the same text', (first, second) => {
    expect(sameText(first, second)).toBe(true)
  })

  test.each([
    ['Straße', 'STRASSE'],
    ['\u00DF', 'ss'],
    ['\uFB01', 'fi'],
    ['\uFB00', 'ff'],
    ['\u017F', 's'],
    ['\u1FB3', '\u03B1\u03B9'],
    ['\u03C3', '\u03C2'],
    ['\u0149', '\u02BCn'],
    ['\uFF21', 'a'],
    ['\uFF11', '1'],
    ['\u0131', 'i'],
    ['\u0131', 'I'],
    ['\u0130', 'i'],
  ])('%p and %p are different texts', (first, second) => {
    expect(sameText(first, second)).toBe(false)
  })

  test.each([
    ['\u200BLyon\uFEFF', 'Lyon'],
    ['Ly\u200Bon', 'Ly\u200Bon'],
    ['\u2060 Paris', 'Paris'],
  ])('a trim of %p gives %p', (text, trimmed) => {
    expect(trimmedTextOf(text)).toBe(trimmed)
  })
})
