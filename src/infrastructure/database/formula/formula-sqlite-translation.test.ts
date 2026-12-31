/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, test, expect } from 'bun:test'
import { UnsupportedInSqliteError } from '@/infrastructure/database/unsupported-in-sqlite'
import { translateFormulaToSqlite } from './formula-sqlite-translation'

/**
 * Pure-function unit tests for the SQLite arm of the formula translator.
 *
 * The rejection half has no E2E counterpart on purpose: an unsupported function
 * makes the app refuse to boot, which a spec cannot assert without a dedicated
 * failed-boot harness. These tests are the coverage for that branch, and for
 * the exact function-token matching that keeps a FIELD named after a function
 * from being mistaken for a call.
 */

/** Run `fn` and hand back the error it threw, or `undefined` when it did not. */
const captureError = (fn: () => unknown): UnsupportedInSqliteError | undefined => {
  try {
    fn()
    return undefined
  } catch (caught) {
    return caught as UnsupportedInSqliteError
  }
}

/**
 * Evaluate a translated formula on a real in-memory SQLite, over one row whose
 * `code` and `rank` columns hold the given values. The translation's text is an
 * implementation detail; what SQLite answers for it is the contract.
 */
const evaluateOnSqlite = (
  formula: string,
  row: { readonly code: number | null; readonly rank: number | null }
): unknown => {
  const database = new Database(':memory:')
  try {
    const sql = `SELECT ${translateFormulaToSqlite(formula)} AS value FROM (SELECT ? AS code, ? AS rank)`
    const result = database.query(sql).get(row.code, row.rank) as { readonly value: unknown }
    return result.value
  } finally {
    database.close()
  }
}

/** Hoisted so the message assertions can apply three matchers to one call. */
const translateUnsupported = (): string => translateFormulaToSqlite('REPEAT(label, 3)')

describe('translateFormulaToSqlite', () => {
  describe('scalar equivalents', () => {
    test('maps GREATEST to the two-argument scalar max', () => {
      expect(translateFormulaToSqlite('GREATEST(0, sum_heures - prepaid)')).toBe(
        'max(0, sum_heures - prepaid)'
      )
    })

    test('maps LEAST to the two-argument scalar min', () => {
      expect(translateFormulaToSqlite('LEAST(quota, used)')).toBe('min(quota, used)')
    })

    test('is case-insensitive and tolerates whitespace before the paren', () => {
      expect(translateFormulaToSqlite('greatest (a, b) + Least  (c, d)')).toBe(
        'max(a, b) + min(c, d)'
      )
    })

    test('translates nested and repeated calls', () => {
      expect(translateFormulaToSqlite('GREATEST(0, LEAST(a, b) - GREATEST(c, d))')).toBe(
        'max(0, min(a, b) - max(c, d))'
      )
    })

    test('leaves a field whose name merely contains the token alone', () => {
      // `greatest_hits` is not a call — no paren follows the token boundary.
      expect(translateFormulaToSqlite('greatest_hits * 2')).toBe('greatest_hits * 2')
    })
  })

  describe('chr, as SQLite char', () => {
    test('is translated rather than refused', () => {
      expect(() => translateFormulaToSqlite('CHR(code)')).not.toThrow()
    })

    test('turns an ASCII code into its character', () => {
      expect(evaluateOnSqlite('CHR(code)', { code: 65, rank: null })).toBe('A')
    })

    test('turns a code point above 127 into one character, as PostgreSQL does', () => {
      expect(evaluateOnSqlite('chr(code)', { code: 233, rank: null })).toBe('é')
      expect(evaluateOnSqlite('chr(code)', { code: 8364, rank: null })).toBe('€')
    })

    test('reads an arithmetic argument, nested parentheses included', () => {
      expect(evaluateOnSqlite('CHR(64 + rank)', { code: null, rank: 26 })).toBe('Z')
      expect(evaluateOnSqlite("CHR((rank * 2) + 63) || '!'", { code: null, rank: 1 })).toBe('A!')
    })

    test('stays blank when the code is blank, as PostgreSQL chr(NULL) does', () => {
      // SQLite's char(NULL) answers a NUL character, not NULL: a bare rename
      // of the token is not enough.
      expect(evaluateOnSqlite('CHR(code)', { code: null, rank: null })).toBeNull()
      expect(evaluateOnSqlite('CHR(64 + rank)', { code: null, rank: null })).toBeNull()
    })

    test('leaves a field whose name merely starts with chr alone', () => {
      expect(translateFormulaToSqlite('chr_count * 2')).toBe('chr_count * 2')
    })

    test('still refuses ascii, whose blank-text answer differs between the engines', () => {
      // PostgreSQL ascii('') is 0, SQLite unicode('') is NULL: not a rename.
      expect(() => translateFormulaToSqlite('ASCII(initial)')).toThrow(UnsupportedInSqliteError)
    })
  })

  describe('unsupported-function rejection', () => {
    test('rejects a function SQLite does not provide, naming it', () => {
      expect(() => translateFormulaToSqlite("TO_CHAR(due_date, 'YYYY-MM-DD')")).toThrow(
        UnsupportedInSqliteError
      )
    })

    test('the message names both the function and the remedy', () => {
      expect(translateUnsupported).toThrow(/repeat/i)
      expect(translateUnsupported).toThrow(/SQLite runtime does not provide/i)
      expect(translateUnsupported).toThrow(/DATABASE_URL/)
    })

    test('names every unsupported function in one pass, de-duplicated', () => {
      const error = captureError(() =>
        translateFormulaToSqlite('TO_CHAR(a) || REPEAT(b, 2) || TO_CHAR(d)')
      )
      expect(error).toBeInstanceOf(UnsupportedInSqliteError)
      expect(error?.feature).toBe('formula-function:to_char+repeat')
    })

    test('does NOT reject math functions Bun ships with the SQLite math extension', () => {
      // POWER/SQRT/CEIL/FLOOR/MOD/EXP/LN/LOG/SIGN/TRUNC all resolve on bun:sqlite.
      expect(() =>
        translateFormulaToSqlite('ROUND(SQRT(POWER(a, 2) + MOD(b, 3)), 2)')
      ).not.toThrow()
    })

    test('does NOT reject a FIELD that shares an unsupported function name', () => {
      // A column called `day` is a bare reference, not a `day(` call.
      expect(() => translateFormulaToSqlite('day + hour * 60')).not.toThrow()
    })
  })

  describe('passes deliberately NOT inherited from the Postgres arm', () => {
    test('keeps SUBSTR rather than emitting the Postgres SUBSTRING ... FROM ... FOR form', () => {
      // SQLite has a native substr() and no SUBSTRING ... FROM ... FOR syntax.
      expect(translateFormulaToSqlite('SUBSTR(title, 1, 10)')).toBe('SUBSTR(title, 1, 10)')
    })

    test('does not add a Postgres ::NUMERIC cast around ROUND arguments', () => {
      expect(translateFormulaToSqlite('ROUND(SQRT(value), 2)')).not.toContain('::NUMERIC')
    })
  })

  describe('shared reserved-word escaping', () => {
    test('quotes a field name containing a reserved word', () => {
      const fields = [{ name: 'order_num', type: 'integer' }]
      expect(translateFormulaToSqlite('order_num * 2', fields)).toBe('"order_num" * 2')
    })
  })

  describe('a cast to a date', () => {
    test('reads the day through date(), which SQLite has in place of a DATE type', () => {
      expect(translateFormulaToSqlite('CAST(starts_at AS DATE)')).toBe('date(starts_at)')
      expect(translateFormulaToSqlite('cast( starts_at as date )')).toBe('date(starts_at)')
    })

    test('leaves every other cast as it is', () => {
      expect(translateFormulaToSqlite('CAST(quantity AS TEXT)')).toBe('CAST(quantity AS TEXT)')
    })
  })
})
