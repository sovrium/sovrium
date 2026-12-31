/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { FormulaIfArityError, rewriteIfToCase } from './formula-if-case'
import { translateFormulaToSqlite } from './formula-sqlite-translation'
import { translateFormulaToPostgres } from './formula-utils'

describe('rewriteIfToCase', () => {
  test('rewrites a three-argument IF into CASE … ELSE … END', () => {
    expect(rewriteIfToCase("IF(prep_minutes > 60, 'long', 'quick')")).toBe(
      "CASE WHEN prep_minutes > 60 THEN 'long' ELSE 'quick' END"
    )
  })

  test('rewrites a two-argument IF into CASE without ELSE', () => {
    expect(rewriteIfToCase("IF(prep_minutes > 120, 'plan ahead')")).toBe(
      "CASE WHEN prep_minutes > 120 THEN 'plan ahead' END"
    )
  })

  test('rewrites a multi-branch IF into one WHEN per pair, an odd tail as ELSE', () => {
    expect(rewriteIfToCase("IF(a > 2, 'high', a > 1, 'mid', 'low')")).toBe(
      "CASE WHEN a > 2 THEN 'high' WHEN a > 1 THEN 'mid' ELSE 'low' END"
    )
    expect(rewriteIfToCase("IF(a > 2, 'high', a > 1, 'mid')")).toBe(
      "CASE WHEN a > 2 THEN 'high' WHEN a > 1 THEN 'mid' END"
    )
  })

  test('rewrites nested IF calls from the outside in', () => {
    expect(rewriteIfToCase("IF(servings >= 8, 'party', IF(servings >= 4, 'family', 'solo'))")).toBe(
      "CASE WHEN servings >= 8 THEN 'party' ELSE CASE WHEN servings >= 4 THEN 'family' ELSE 'solo' END END"
    )
  })

  test('rewrites an IF nested in the condition and every sibling call', () => {
    expect(rewriteIfToCase("IF(IF(a, b, c) = 1, 'x', 'y') || IF(d, 'e')")).toBe(
      "CASE WHEN CASE WHEN a THEN b ELSE c END = 1 THEN 'x' ELSE 'y' END || CASE WHEN d THEN 'e' END"
    )
  })

  test('matches a lowercase or spaced call token', () => {
    expect(rewriteIfToCase("if (a > 1, 'yes')")).toBe("CASE WHEN a > 1 THEN 'yes' END")
  })

  test('leaves an IF( inside a string literal untouched', () => {
    expect(rewriteIfToCase("CONCAT('IF(a, b)', name)")).toBe("CONCAT('IF(a, b)', name)")
    expect(rewriteIfToCase("IF(a, 'it''s IF(x, y)', 'no')")).toBe(
      "CASE WHEN a THEN 'it''s IF(x, y)' ELSE 'no' END"
    )
  })

  test('leaves a quoted name and commas inside literals as written', () => {
    expect(rewriteIfToCase(`IF("order" > 1, 'a, b', 'c')`)).toBe(
      `CASE WHEN "order" > 1 THEN 'a, b' ELSE 'c' END`
    )
  })

  test('never rewrites a longer or qualified name ending in if', () => {
    expect(rewriteIfToCase("motif || endif || 'x'")).toBe("motif || endif || 'x'")
    expect(rewriteIfToCase('motif(a, b)')).toBe('motif(a, b)')
    expect(rewriteIfToCase('endif(a, b)')).toBe('endif(a, b)')
    expect(rewriteIfToCase('t.if(a, b)')).toBe('t.if(a, b)')
  })

  test('leaves a formula without IF exactly as written', () => {
    expect(rewriteIfToCase('ROUND(price * 1.2, 2)')).toBe('ROUND(price * 1.2, 2)')
  })

  test('refuses an IF with fewer than two arguments, naming IF', () => {
    expect(() => rewriteIfToCase('IF(a)')).toThrow(FormulaIfArityError)
    expect(() => rewriteIfToCase('IF()')).toThrow(/IF needs a condition and a value/)
    expect(() => rewriteIfToCase("IF(a, 'x', IF(b))")).toThrow(/IF\(b\)/)
  })
})

describe('both translators rewrite IF into CASE', () => {
  const fields = [
    { name: 'prep_minutes', type: 'integer' },
    { name: 'pace', type: 'formula' },
  ]

  test('PostgreSQL computes IF through CASE', () => {
    expect(translateFormulaToPostgres("IF(prep_minutes > 60, 'long', 'quick')", fields)).toBe(
      "CASE WHEN prep_minutes > 60 THEN 'long' ELSE 'quick' END"
    )
  })

  test('SQLite computes IF through CASE', () => {
    expect(translateFormulaToSqlite("if(prep_minutes > 120, 'plan ahead')", fields)).toBe(
      "CASE WHEN prep_minutes > 120 THEN 'plan ahead' END"
    )
  })
})
