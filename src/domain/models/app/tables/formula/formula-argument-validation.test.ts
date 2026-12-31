/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { catalogueEntriesFor } from './catalogue/catalogue-index'
import {
  callArgumentProblem,
  chooseOverload,
  FORMULA_LOCALES,
  valueTypeOfField,
} from './formula-argument-validation'
import { parseFormula } from './formula-parser'
import type { FormulaNode } from './formula-tree'

const subject = { field: 'f', table: 't' }
const fieldTypes = new Map([
  ['due_on', 'date' as const],
  ['note', 'text' as const],
  ['tags', 'list' as const],
])

const call = (text: string): Extract<FormulaNode, { readonly kind: 'call' }> => {
  const parsed = parseFormula(text)
  return parsed.ok && parsed.tree.kind === 'call'
    ? parsed.tree
    : { kind: 'call', name: '', args: [], method: false, at: 0 }
}

const problem = (text: string): string | undefined => {
  const node = call(text)
  const [signature] = catalogueEntriesFor(node.name)
  return signature === undefined
    ? 'no entry'
    : callArgumentProblem(signature, node, { subject, fieldTypes })
}

describe('valueTypeOfField', () => {
  test('maps field types to what a formula reads', () => {
    expect(valueTypeOfField('currency')).toBe('number')
    expect(valueTypeOfField('checkbox')).toBe('boolean')
    expect(valueTypeOfField('created-at')).toBe('datetime')
    expect(valueTypeOfField('multi-select')).toBe('list')
    expect(valueTypeOfField('formula', 'decimal')).toBe('number')
    expect(valueTypeOfField('formula')).toBe('any')
    expect(valueTypeOfField('json')).toBe('any')
  })
})

describe('callArgumentProblem', () => {
  test('refuses a text literal or a date field where a number is taken', () => {
    expect(problem("ROUND('abc', 2)")).toBe(
      "Formula field 'f' of table 't' gives ROUND() a text where it takes a number."
    )
    expect(problem('ROUND(due_on)')).toBe(
      "Formula field 'f' of table 't' gives ROUND() a date where it takes a number."
    )
  })

  test('lets through what only a row can tell: a numeric text, a text field, a boolean', () => {
    expect(problem("ROUND('12.5', 1)")).toBeUndefined()
    expect(problem('ROUND(note, 1)')).toBeUndefined()
    expect(problem('ROUND(TRUE)')).toBeUndefined()
    expect(problem('UPPER(due_on)')).toBeUndefined()
  })

  test('keeps refusing a repeated group holding a repeat in a table formula, which the database runs', () => {
    expect(problem(String.raw`REGEX_MATCH(note, '^\d+(\.\d{1,2})?$')`)).toContain(
      'a pattern a formula cannot run'
    )
    expect(problem(String.raw`REGEX_MATCH(note, '^\d+(\.\d|\.\d\d)?$')`)).toBeUndefined()
  })

  test('checks a pattern, a locale and a time zone written as text', () => {
    expect(problem("REGEX_MATCH(note, '(a+)+')")).toContain('a pattern a formula cannot run')
    expect(problem("REGEX_MATCH(note, '^a+$')")).toBeUndefined()
    expect(problem("DATETIME_FORMAT(due_on, 'LL', 'fr')")).toBeUndefined()
    expect(problem("SET_LOCALE(due_on, 'ja')")).toContain("asks for the locale 'ja'")
    expect(problem("SET_TIMEZONE(due_on, 'UTC')")).toBeUndefined()
    expect(problem("TODATE_TZ(note, 'YYYY', 'Nowhere/Here')")).toContain(
      "'Nowhere/Here', which is not an IANA time zone"
    )
  })

  test('knows the seven locales', () => {
    expect([...FORMULA_LOCALES].sort()).toEqual(['de', 'en', 'es', 'fr', 'it', 'nl', 'pt'])
  })
})

describe('chooseOverload', () => {
  test('a list first argument picks the list entry, anything else the other', () => {
    const entries = catalogueEntriesFor('find')
    const scope = { subject, fieldTypes }
    expect(chooseOverload(entries, call('find(tags, current = 1)').args, scope).family).toBe(
      'lists'
    )
    expect(chooseOverload(entries, call('find("a", note)').args, scope).family).toBe('text')
  })
})
