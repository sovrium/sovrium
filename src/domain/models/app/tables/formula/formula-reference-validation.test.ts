/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseFormula } from './formula-parser'
import { fieldNamed, resolveNode, type FormulaTableField } from './formula-reference-validation'

const fields: readonly FormulaTableField[] = [
  { name: 'unit_price', label: 'Unit Price', type: 'decimal' },
  { name: 'qty', type: 'integer' },
  { name: 'tags', type: 'multi-select' },
]

const resolve = (text: string) => {
  const parsed = parseFormula(text)
  if (!parsed.ok) return { ok: false as const, sentence: 'unreadable' }
  return resolveNode(parsed.tree, {
    subject: { field: 'total', table: 'lines' },
    formula: text,
    fields,
    fieldTypes: new Map(),
    inList: false,
    lets: new Set(),
  })
}

describe('fieldNamed', () => {
  test('finds by name in any case, and by label only when asked', () => {
    expect(fieldNamed(fields, 'QTY', false)?.name).toBe('qty')
    expect(fieldNamed(fields, 'unit price', true)?.name).toBe('unit_price')
    expect(fieldNamed(fields, 'unit price', false)).toBeUndefined()
  })
})

describe('resolveNode', () => {
  test('answers the fields read, in reading order, repeats kept', () => {
    expect(resolve('{Unit Price} * qty + qty')).toEqual({
      ok: true,
      reads: ['unit_price', 'qty', 'qty'],
    })
  })

  test('reads the engine columns without counting them', () => {
    expect(resolve('id + 1')).toEqual({ ok: true, reads: [] })
  })

  test('a function name never reads as a field, and a field name never as a function', () => {
    expect(resolve('qty(1)')).toMatchObject({ ok: false })
    expect(resolve('LEN(qty)')).toEqual({ ok: true, reads: ['qty'] })
  })

  test('index and current are the list element only inside a list function', () => {
    expect(resolve('map(tags, current & index)')).toEqual({ ok: true, reads: ['tags'] })
    expect(resolve('current')).toMatchObject({ ok: false })
  })

  test('the first refusal in reading order wins', () => {
    const resolved = resolve('missing + B2')
    expect(resolved.ok ? '' : resolved.sentence).toBe(
      "Invalid field reference: field 'missing' not found in formula 'missing + B2'"
    )
  })

  test('the arity of every overload of a spelling is named together', () => {
    const resolved = resolve('REPLACE(qty)')
    expect(resolved.ok ? '' : resolved.sentence).toBe(
      "Formula field 'total' of table 'lines' calls REPLACE() with 1 arguments; REPLACE() takes 3 or 4."
    )
  })

  test('DATE_DIFF is a function with three arguments, and refused with two', () => {
    expect(resolve("DATE_DIFF('days', qty, qty)")).toMatchObject({ ok: true })
    expect(resolve('date_diff(qty, qty)')).toMatchObject({ ok: false })
  })
})
