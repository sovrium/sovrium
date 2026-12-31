/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  parseSheetFormula,
  sheetFormulaCeilingOf,
  type SheetFormulaNode,
} from './formula-sheet-parser'

const tree = (text: string) => {
  const parsed = parseSheetFormula(text)
  if (!parsed.ok) throw new Error(`unreadable: ${text}`)
  return parsed.tree
}

const cell = (
  column: number,
  row: number,
  sheet?: string,
  anchors: readonly [boolean, boolean] = [false, false]
) => ({
  kind: 'cell' as const,
  reference: { sheet, column, row, columnAnchored: anchors[0], rowAnchored: anchors[1] },
})

describe('parseSheetFormula', () => {
  test('reads a sum of two cells as a run of two cells', () => {
    expect(tree('B2+B4')).toEqual({
      kind: 'binary',
      operators: ['+'],
      operands: [cell(2, 2), cell(2, 4)],
    })
  })

  test('reads an address in any letter case, with its anchors kept', () => {
    expect(tree('b2')).toEqual(cell(2, 2))
    expect(tree('$B$2')).toEqual(cell(2, 2, undefined, [true, true]))
    expect(tree('B$2')).toEqual(cell(2, 2, undefined, [false, true]))
    expect(tree('$B2')).toEqual(cell(2, 2, undefined, [true, false]))
  })

  test('reads a range in either order as the rectangle it spans', () => {
    for (const text of ['B2:D9', 'D9:B2']) {
      expect(tree(text)).toMatchObject({
        kind: 'range',
        reference: { top: 2, left: 2, bottom: 9, right: 4 },
      })
    }
  })

  test('reads a sheet qualifier, bare or quoted, a quote inside written twice', () => {
    expect(tree('Costs!B2')).toMatchObject({ reference: { sheet: 'Costs' } })
    expect(tree('costs!b2:c3')).toMatchObject({ kind: 'range', reference: { sheet: 'costs' } })
    expect(tree("'Q4 costs'!A1")).toMatchObject({ reference: { sheet: 'Q4 costs' } })
    expect(tree("'Bob''s'!A1")).toMatchObject({ reference: { sheet: "Bob's" } })
  })

  test('reads a text with doubled quotes, the spreadsheet’s rule', () => {
    expect(tree('"say ""hi"""')).toEqual({ kind: 'text', value: 'say "hi"' })
  })

  test('reads a word past an address’s bounds as a name', () => {
    for (const text of ['price', 'AAAA1', 'XFE1', 'A0']) {
      expect(tree(text)).toEqual({ kind: 'name', name: text })
    }
  })

  test('reads a call in any letter case, and an address-like name followed by ( as a call', () => {
    expect(tree('sum(B2:B4)')).toMatchObject({ kind: 'call', name: 'sum' })
    expect(tree('LOG10(100)')).toMatchObject({ kind: 'call', name: 'LOG10' })
  })

  test.each([
    '{title}',
    'CASE WHEN TRUE THEN 1 END',
    'B2 || B3',
    'B2 % 2',
    'B2 == 1',
    'B2 != 1',
    '!TRUE',
    'B2::text',
    'TRUE ? 1 : 2',
    'B2.ROUND(1)',
    'B2 AND B3',
    '1 +',
    'SUM(B2',
    '',
    '1=2=3',
  ])('does not take the form %p', (text) => {
    expect(parseSheetFormula(text).ok).toBe(false)
  })

  test('a single-quoted text qualifying nothing parses as a form a sheet does not read', () => {
    expect(tree("to_char(B2, '9999')")).toMatchObject({
      kind: 'call',
      args: [cell(2, 2), { kind: 'unsupported' }],
    })
  })

  test('binds -2^2 as (-2)^2, 2^3^2 left to right, and & below +', () => {
    expect(tree('-2^2')).toMatchObject({ kind: 'binary', operators: ['^'] })
    expect(tree('2^3^2')).toMatchObject({ operators: ['^', '^'] })
    expect(tree('1+2&3')).toMatchObject({ operators: ['&'] })
  })

  test('counts its tokens', () => {
    expect(parseSheetFormula('SUM(Sheet1!A1:Z1000)')).toMatchObject({ ok: true, tokens: 8 })
  })

  test('a nesting past the reader’s guard is unreadable as nested, without overflowing', () => {
    const deep = `${'('.repeat(5000)}1${')'.repeat(5000)}`
    expect(parseSheetFormula(deep)).toEqual({ ok: false, tokens: 10_001, nested: true })
    expect(parseSheetFormula(`${'('.repeat(2040)}1${')'.repeat(2040)}`).ok).toBe(true)
  })
})

const ceiling = (text: string) => sheetFormulaCeilingOf(text, parseSheetFormula(text))

describe('sheetFormulaCeilingOf', () => {
  test('a run of one level is one level; nesting counts each call and prefix', () => {
    expect(ceiling(`${'1+'.repeat(4095)}11`)).toBeUndefined()
    expect(ceiling(`${'-('.repeat(64)}1${')'.repeat(64)}`)).toBeUndefined()
    expect(ceiling(`${'-('.repeat(65)}1${')'.repeat(65)}`)).toEqual({ ceiling: 'depth', depth: 65 })
  })

  test('names the length, a nesting past the guard and a range over 100000 cells', () => {
    expect(ceiling(`${'1+'.repeat(4096)}1`)).toEqual({ ceiling: 'length', length: 8193 })
    expect(ceiling(`${'('.repeat(2100)}1${')'.repeat(2100)}`)).toEqual({
      ceiling: 'depth',
      depth: 'more than 2048',
    })
    expect(ceiling('SUM(A1:Z4000)')).toEqual({ ceiling: 'range', range: 'A1:Z4000', area: 104_000 })
    expect(ceiling('SUM(A1:J10000)')).toBeUndefined()
  })
})

/** A sheet's tree written back fully parenthesised, as formula-parser.test.ts writes a table's. */
const shape = (node: SheetFormulaNode): string => {
  if (node.kind === 'number') return String(node.value)
  if (node.kind === 'text') return JSON.stringify(node.value)
  if (node.kind === 'cell') return `R${node.reference.row}C${node.reference.column}`
  if (node.kind === 'prefix') return `(${node.operator} ${shape(node.operand)})`
  if (node.kind === 'call') return `${node.name}(${node.args.map(shape).join(', ')})`
  if (node.kind !== 'binary') return node.kind
  const [first, ...rest] = node.operands
  return rest.reduce(
    (left, operand, index) => `(${left} ${node.operators[index]} ${shape(operand)})`,
    first === undefined ? '' : shape(first)
  )
}

const grouped = (text: string): string => shape(tree(text))

describe('parseSheetFormula — the binding powers the table grammar holds', () => {
  test('power above multiplication, & below +, power to the left', () => {
    expect(grouped('A1 + B1 * 2 ^ 2')).toBe('(R1C1 + (R1C2 * (2 ^ 2)))')
    expect(grouped('2 ^ 3 ^ 2')).toBe('((2 ^ 3) ^ 2)')
    expect(grouped('A1 + B1 & " EUR"')).toBe('((R1C1 + R1C2) & " EUR")')
    expect(grouped('A1 + 1 & "" = "4"')).toBe('(((R1C1 + 1) & "") = "4")')
  })

  test('prefix minus binds tighter than power', () => {
    expect(grouped('-A1 ^ 2')).toBe('((- R1C1) ^ 2)')
  })

  test('comparisons do not chain', () => {
    expect(parseSheetFormula('A1 < B1 < C1').ok).toBe(false)
  })
})
