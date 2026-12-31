/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { parseFormula } from './parser-service'
import type { FormulaNode } from './ast'

const node = (dialect: 'airtable' | 'notion', source: string): FormulaNode | undefined => {
  const parsed = parseFormula(dialect, source)
  return parsed.ok ? parsed.node : undefined
}

const num = (value: number): FormulaNode => ({ kind: 'number', value, text: String(value) })

describe('parseFormula: Airtable', () => {
  test('binds * tighter than +, + tighter than &, & tighter than =', () => {
    expect(node('airtable', '1 + 2 * 3 & "x" = "7x"')).toEqual({
      kind: 'binary',
      operator: '=',
      left: {
        kind: 'binary',
        operator: '&',
        left: {
          kind: 'binary',
          operator: '+',
          left: num(1),
          right: { kind: 'binary', operator: '*', left: num(2), right: num(3) },
        },
        right: { kind: 'string', value: 'x' },
      },
      right: { kind: 'string', value: '7x' },
    })
  })

  test('reads a bare word as a field, and TRUE/FALSE as booleans', () => {
    expect(node('airtable', 'Price')).toEqual({ kind: 'field', ref: 'Price' })
    expect(node('airtable', 'TRUE')).toEqual({ kind: 'boolean', value: true })
  })

  test('upper-cases function names and reads <> as !=', () => {
    expect(node('airtable', 'if({A} <> 1, 2)')).toEqual({
      kind: 'call',
      name: 'IF',
      args: [
        { kind: 'binary', operator: '!=', left: { kind: 'field', ref: 'A' }, right: num(1) },
        num(2),
      ],
    })
  })

  test('refuses Notion-only syntax', () => {
    expect(parseFormula('airtable', '{A} ? 1 : 2').ok).toBe(false)
    expect(parseFormula('airtable', '[1]').ok).toBe(false)
  })
})

describe('parseFormula: Notion', () => {
  test('reads prop("Name") as a field', () => {
    expect(node('notion', 'prop("Due date")')).toEqual({ kind: 'field', ref: 'Due date' })
  })

  test('reads a method call as a call on its receiver', () => {
    expect(node('notion', 'prop("Name").lower().length()')).toEqual({
      kind: 'call',
      name: 'LENGTH',
      args: [{ kind: 'call', name: 'LOWER', args: [{ kind: 'field', ref: 'Name' }] }],
    })
  })

  test('the ternary binds loosest, and ^ is right-associative', () => {
    expect(node('notion', '2 ^ 3 ^ 2 > 1 ? 1 : 0')).toEqual({
      kind: 'conditional',
      test: {
        kind: 'binary',
        operator: '>',
        left: {
          kind: 'binary',
          operator: '^',
          left: num(2),
          right: { kind: 'binary', operator: '^', left: num(3), right: num(2) },
        },
        right: num(1),
      },
      then: num(1),
      otherwise: num(0),
    })
  })

  test('reads and/or/not and their symbol forms alike', () => {
    expect(node('notion', 'not true and false || true')).toEqual(
      node('notion', '!true && false or true')
    )
  })

  test('expands let and lets by substitution, each value seeing the names before it', () => {
    expect(node('notion', 'lets(a, 2, b, a * 3, a + b)')).toEqual({
      kind: 'binary',
      operator: '+',
      left: num(2),
      right: { kind: 'binary', operator: '*', left: num(2), right: num(3) },
    })
    expect(node('notion', 'let(x, prop("Qty"), x * x)')).toEqual({
      kind: 'binary',
      operator: '*',
      left: { kind: 'field', ref: 'Qty' },
      right: { kind: 'field', ref: 'Qty' },
    })
  })

  test('reads a list literal', () => {
    expect(node('notion', '[1, 2]')).toEqual({ kind: 'list', items: [num(1), num(2)] })
  })
})

describe('parseFormula: refusals', () => {
  test.each([
    ['airtable', 'IF({A} > 1, 2', 'Expected ")"'],
    ['airtable', '1 2', 'Unexpected "2" after a complete expression'],
    ['airtable', '1 +', 'The formula ends where a value was expected'],
    ['notion', 'prop(Name)', 'prop() takes the property name as one string'],
    ['notion', 'let(1, 2, 3)', 'a let binding must be a plain name'],
    ['notion', 'lets(a, 1)', 'let and lets take name/value pairs followed by one expression'],
    ['notion', 'prop("A").', 'A method name must follow "."'],
  ] as const)('%s %s', (dialect, source, reason) => {
    expect(parseFormula(dialect, source)).toEqual({
      ok: false,
      reason: expect.stringContaining(reason),
    })
  })
})
