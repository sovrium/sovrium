/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  applyCellColorsWrite,
  applyCellPaintWrite,
  CELL_COLORS_SIZE_REFUSAL,
  cellColorsRefusal,
  exceedsCellColorsSize,
  isCellColor,
  keepsCellColors,
  MAX_CELL_COLORS_BYTES,
  MAX_STORED_CELL_COLORS_LENGTH,
  parseStoredCellColors,
  parseStoredCellPaint,
  readableCellColors,
  serializeCellColors,
  serializeCellPaint,
  undeclaredCellColorFields,
  withKeptCellColorsColumn,
} from './cell-colors-service'

const declared = new Set(['line', 'spent', 'owner'])

describe('isCellColor', () => {
  test('accepts #rrggbb only', () => {
    expect(isCellColor('#fde68a')).toBe(true)
    expect(isCellColor('#FDE68A')).toBe(true)
  })

  test('refuses anything a style could be steered with', () => {
    const hostile = [
      'red',
      '#fff',
      '#fde68a;',
      '#fde68a; background: url(x)',
      'url(https://example.com/x.png)',
      'var(--evil)',
      'expression(alert(1))',
      ' #fde68a',
      '#fde68a ',
      '#fde68a\n',
      `#${'f'.repeat(600)}`,
      '#fde68a00',
      42,
      null,
    ]
    expect(hostile.filter(isCellColor)).toEqual([])
  })
})

describe('parseStoredCellColors', () => {
  test('reads the JSON text SQLite keeps and the object PostgreSQL returns alike', () => {
    expect(parseStoredCellColors('{"line":"#FDE68A"}', declared)).toEqual({ line: '#fde68a' })
    expect(parseStoredCellColors({ line: '#fde68a' }, declared)).toEqual({ line: '#fde68a' })
  })

  test('drops an entry that is not a declared field or not a colour', () => {
    expect(
      parseStoredCellColors(
        { line: 'url(x)', spent: '#bfdbfe;', owner: '#e9d5ff', ghost: '#000000' },
        declared
      )
    ).toEqual({ owner: '#e9d5ff' })
  })

  test('reads nothing from an empty, malformed or oversized value', () => {
    expect(parseStoredCellColors(null, declared)).toEqual({})
    expect(parseStoredCellColors('not json', declared)).toEqual({})
    expect(parseStoredCellColors('["#fde68a"]', declared)).toEqual({})
    const oversized = `{"line":"#fde68a","pad":"${'x'.repeat(MAX_STORED_CELL_COLORS_LENGTH)}"}`
    expect(parseStoredCellColors(oversized, declared)).toEqual({})
  })
})

describe('applyCellColorsWrite', () => {
  test('a colour sets its cell, null clears it, the rest is kept', () => {
    expect(
      applyCellColorsWrite({ line: '#fde68a', spent: '#bfdbfe' }, { line: null, owner: '#E9D5FF' })
    ).toEqual({ spent: '#bfdbfe', owner: '#e9d5ff' })
  })

  test('stores nothing for a record left with no colour', () => {
    expect(
      serializeCellColors(applyCellColorsWrite({ line: '#fde68a' }, { line: null }))
    ).toBeUndefined()
    expect(serializeCellColors({ line: '#fde68a' })).toBe('{"line":"#fde68a"}')
  })
})

describe('parseStoredCellPaint', () => {
  test('a stored string reads as a fill, an object as a fill and a text colour', () => {
    expect(
      parseStoredCellPaint(
        '{"line":"#FDE68A","spent":{"fill":"#bfdbfe","text":"#7F1D1D"},"owner":{"text":"#1e3a8a"}}',
        declared
      )
    ).toEqual({
      fills: { line: '#fde68a', spent: '#bfdbfe' },
      texts: { spent: '#7f1d1d', owner: '#1e3a8a' },
    })
    expect(
      parseStoredCellColors({ spent: { fill: '#bfdbfe', text: '#7f1d1d' } }, declared)
    ).toEqual({ spent: '#bfdbfe' })
  })

  test('drops an entry of any other shape, whole', () => {
    const hostile: readonly unknown[] = [
      { fill: '#fde68a', text: '#7f1d1d', extra: '#000000' },
      { fill: '#fde68a', border: '#000000' },
      { text: '#7f1d1d;' },
      { text: '#7f1d1d; background: url(x)' },
      { text: 'url(https://example.com/x.png)' },
      { text: 'var(--evil)' },
      { text: 'expression(alert(1))' },
      { text: ' #7f1d1d' },
      { text: '#7f1d1d00' },
      { text: 42 },
      { text: null },
      { text: { fill: '#7f1d1d' } },
      { text: ['#7f1d1d'] },
      { text: `#${'f'.repeat(600)}` },
      ['#7f1d1d'],
      {},
      true,
    ]
    for (const entry of hostile) {
      expect(parseStoredCellPaint({ line: entry }, declared)).toEqual({ fills: {}, texts: {} })
    }
  })
})

describe('applyCellPaintWrite and serializeCellPaint', () => {
  const stored = { fills: { line: '#fde68a' }, texts: {} }

  test('a text colour keeps the fill, and a fill keeps the text colour', () => {
    const texted = applyCellPaintWrite(stored, { texts: { line: '#7F1D1D' } })
    expect(texted).toEqual({ fills: { line: '#fde68a' }, texts: { line: '#7f1d1d' } })
    expect(applyCellPaintWrite(texted, { fills: { line: '#bfdbfe' } })).toEqual({
      fills: { line: '#bfdbfe' },
      texts: { line: '#7f1d1d' },
    })
    expect(serializeCellPaint(texted)).toBe('{"line":{"fill":"#fde68a","text":"#7f1d1d"}}')
  })

  test('clearing one keeps the other, clearing both removes the entry', () => {
    const both = { fills: { line: '#fde68a' }, texts: { line: '#7f1d1d' } }
    const noText = applyCellPaintWrite(both, { texts: { line: null } })
    expect(serializeCellPaint(noText)).toBe('{"line":"#fde68a"}')
    const noFill = applyCellPaintWrite(both, { fills: { line: null } })
    expect(serializeCellPaint(noFill)).toBe('{"line":{"text":"#7f1d1d"}}')
    expect(
      serializeCellPaint(
        applyCellPaintWrite(both, { fills: { line: null }, texts: { line: null } })
      )
    ).toBeUndefined()
  })

  test('the stored form reads back as written', () => {
    const paint = { fills: { line: '#fde68a', spent: '#bfdbfe' }, texts: { owner: '#1e3a8a' } }
    expect(parseStoredCellPaint(serializeCellPaint(paint), declared)).toEqual(paint)
  })
})

describe('the table and the reader', () => {
  test('only a table declaring cellColors keeps them, and the refusal names it', () => {
    expect(keepsCellColors({ cellColors: true })).toBe(true)
    expect(keepsCellColors({})).toBe(false)
    expect(keepsCellColors(undefined)).toBe(false)
    expect(cellColorsRefusal('vendors')).toBe('Table "vendors" does not keep cell colours')
  })

  test('names the fields a write colours that the table does not declare', () => {
    expect(undeclaredCellColorFields({ line: '#fde68a', margin: null }, declared)).toEqual([
      'margin',
    ])
  })

  test('a reader receives only the colours of the fields she may read', () => {
    const colors = { line: '#fde68a', owner: '#e9d5ff' }
    expect(readableCellColors(colors, (field) => field === 'line')).toEqual({ line: '#fde68a' })
    expect(readableCellColors(colors, () => false)).toBeUndefined()
  })
})

describe('withKeptCellColorsColumn', () => {
  const holding = new Set(['id', 'line', '_cell_colors'])

  test('a table that stopped keeping colours is rebuilt with their column', () => {
    const stopped: { readonly name: string; readonly cellColors?: boolean } = { name: 'budgets' }
    expect(withKeptCellColorsColumn(stopped, holding)).toEqual({
      name: 'budgets',
      cellColors: true,
    })
  })

  test('any other table is rebuilt as declared', () => {
    const keeping = { name: 'budgets', cellColors: true }
    const plain = { name: 'budgets' }
    expect(withKeptCellColorsColumn(keeping, holding)).toBe(keeping)
    expect(withKeptCellColorsColumn(plain, new Set(['id', 'line']))).toBe(plain)
  })
})

describe("the size of one record's colours", () => {
  test('a stored form within 64 KiB is accepted, one byte past it is refused with the fixed sentence', () => {
    const within = 'x'.repeat(MAX_CELL_COLORS_BYTES)
    expect(exceedsCellColorsSize(within)).toBe(false)
    expect(exceedsCellColorsSize(`${within}x`)).toBe(true)
    expect(exceedsCellColorsSize(undefined)).toBe(false)
    expect(CELL_COLORS_SIZE_REFUSAL).toBe('The colours of one record may hold at most 64 KiB')
  })

  test('the bound counts bytes, not characters', () => {
    expect(exceedsCellColorsSize('é'.repeat(MAX_CELL_COLORS_BYTES / 2 + 1))).toBe(true)
  })
})
