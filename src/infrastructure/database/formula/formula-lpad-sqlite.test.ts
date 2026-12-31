/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { translateFormulaToSqlite } from './formula-sqlite-translation'
import { translateFormulaToPostgres } from './formula-utils'

const fields = [
  { name: 'code', type: 'single-line-text' },
  { name: 'invoice_number', type: 'integer' },
]

/** Evaluate a translated formula on Bun's SQLite over one row. */
const evaluate = (formula: string, code: string | null, invoice: number | null = 1): unknown => {
  const db = new Database(':memory:')
  const sql = translateFormulaToSqlite(formula, fields)
  const row = db
    .query(`SELECT ${sql} AS value FROM (SELECT ?1 AS code, ?2 AS invoice_number)`)
    .get(code, invoice) as { readonly value: unknown }
  db.close()
  return row.value
}

describe('lpad on SQLite', () => {
  test('rewrites lpad into SQLite functions, leaving PostgreSQL its own', () => {
    expect(translateFormulaToSqlite("lpad(code, 6, '*')", fields)).not.toMatch(/lpad/i)
    expect(translateFormulaToPostgres("lpad(code, 6, '*')", fields)).toBe("lpad(code, 6, '*')")
  })

  test.each([
    ["lpad(code, 6, '*-')", 'ab', '*-*-ab'],
    ["lpad(code, 6, '*-')", 'abcdefgh', 'abcdef'],
    ["lpad(code, 6, '*-')", 'é', '*-*-*é'],
    ["lpad(code, 6, '*-')", 'abcdef', 'abcdef'],
    ['lpad(code, 4)', 'ab', '  ab'],
    ["lpad(code, 5, '')", 'ab', 'ab'],
    ["lpad(code, -2, '0')", 'ab', ''],
  ])('%s over %p answers %p, as PostgreSQL does', (formula, code, expected) => {
    expect(evaluate(formula, code)).toBe(expected)
  })

  test('a blank text, length or fill gives blank', () => {
    expect(evaluate("lpad(code, 6, '0')", null)).toBeNull()
    expect(evaluate('lpad(code, NULL)', 'ab')).toBeNull()
    expect(evaluate('lpad(code, 6, NULL)', 'ab')).toBeNull()
  })

  test('pads the manual invoice reference and a nested lpad', () => {
    expect(evaluate("'INV-' || LPAD(CAST(invoice_number AS TEXT), 5, '0')", null, 42)).toBe(
      'INV-00042'
    )
    expect(evaluate("lpad(lpad(code, 3, '0'), 5, '#')", 'a')).toBe('##00a')
  })
})

describe('SQLite refusals with a portable pointer', () => {
  test('date_add names SQLite and add_days', () => {
    expect(() => translateFormulaToSqlite("date_add(code, INTERVAL '3 days')", fields)).toThrow(
      /SQLite[\s\S]*add_days/
    )
  })

  test('the array conversions are refused by name', () => {
    expect(() =>
      translateFormulaToSqlite("array_to_string(string_to_array(code, ','), ' / ')", fields)
    ).toThrow(/string_to_array, array_to_string|array_to_string, string_to_array/)
  })
})
