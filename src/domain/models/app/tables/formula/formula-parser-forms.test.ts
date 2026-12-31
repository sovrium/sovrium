/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseFormula } from './formula-parser'
import type { FormulaNode } from './formula-tree'

/** The tree of a formula that reads, or a failure in the test's face. */
const tree = (text: string): FormulaNode => {
  const parsed = parseFormula(text)
  if (!parsed.ok) return { kind: 'text', value: JSON.stringify(parsed.failure), at: 0 }
  return parsed.tree
}

describe('the primary forms', () => {
  test('literals keep their value and where they start', () => {
    expect(tree('12.5')).toEqual({ kind: 'number', value: 12.5, raw: '12.5', at: 1 })
    expect(tree('TRUE')).toEqual({ kind: 'boolean', value: true, at: 1 })
    expect(tree('null')).toEqual({ kind: 'blank', at: 1 })
  })

  test('TRUE() and NULL() are calls, as the catalogue spells them', () => {
    expect(tree('TRUE()')).toMatchObject({ kind: 'call', name: 'TRUE', args: [] })
    expect(tree('NULL()')).toMatchObject({ kind: 'call', name: 'NULL', args: [] })
  })

  test('CASE in both forms, ELSE optional', () => {
    expect(tree("CASE WHEN a THEN 'x' END")).toMatchObject({
      kind: 'case',
      subject: undefined,
      otherwise: undefined,
    })
    expect(tree("CASE s WHEN 1 THEN 'a' WHEN 2 THEN 'b' ELSE 'c' END")).toMatchObject({
      kind: 'case',
      subject: { kind: 'reference', name: 's' },
      branches: [{ when: { value: 1 } }, { when: { value: 2 } }],
      otherwise: { value: 'c' },
    })
  })

  test('CAST and :: keep the type as written', () => {
    expect(tree('CAST(n AS numeric(10, 2))')).toMatchObject({
      kind: 'cast',
      type: 'numeric(10,2)',
      form: 'cast',
    })
    expect(tree('n::text')).toMatchObject({ kind: 'cast', type: 'text', form: 'colon' })
  })

  test('SUBSTRING and OVERLAY with keywords, and as ordinary calls with commas', () => {
    expect(tree('SUBSTRING(code FROM 2)')).toMatchObject({ kind: 'substring', length: undefined })
    expect(tree('SUBSTRING(code, 2, 3)')).toMatchObject({ kind: 'call', name: 'SUBSTRING' })
    expect(tree("OVERLAY(code PLACING 'x' FROM 2)")).toMatchObject({
      kind: 'overlay',
      length: undefined,
    })
  })

  test('EXTRACT reads its part, INTERVAL its text, and the clock words stand alone', () => {
    expect(tree('EXTRACT(dow FROM d)')).toMatchObject({ kind: 'extract', part: 'dow' })
    expect(tree("INTERVAL '2 days'")).toEqual({ kind: 'interval', text: '2 days', at: 1 })
    expect(tree('current_timestamp')).toEqual({ kind: 'clock', name: 'CURRENT_TIMESTAMP', at: 1 })
  })

  test('prop() and field() with a text are references; with anything else, calls', () => {
    expect(tree('prop("Due")')).toMatchObject({ kind: 'reference', form: 'prop', name: 'Due' })
    expect(tree('field(x)')).toMatchObject({ kind: 'call', name: 'field' })
  })

  test('a cell range and a sheet cell read as cells', () => {
    expect(tree('A1:C3')).toMatchObject({ kind: 'cell', reference: 'A1:C3' })
    expect(tree('Sheet1!A1')).toMatchObject({ kind: 'cell', reference: 'Sheet1!A1' })
  })
})

describe('the postfix forms', () => {
  test('x.f(a) is f(x, a)', () => {
    expect(tree('tags.join(", ")')).toMatchObject({
      kind: 'call',
      name: 'join',
      method: true,
      args: [
        { kind: 'reference', name: 'tags' },
        { kind: 'text', value: ', ' },
      ],
    })
  })

  test('a subscript and a slice', () => {
    expect(tree('items[2]')).toMatchObject({ kind: 'subscript', upper: undefined })
    expect(tree('items[1:2]')).toMatchObject({ kind: 'subscript', upper: { value: 2 } })
  })
})
