/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  formulaIsStableOnPostgres,
  formulaNeedsUtcSession,
  formulaReadsClock,
} from './formula-postgres-stability'

const fields = [
  { name: 'holder', type: 'single-line-text' },
  { name: 'quantity', type: 'integer' },
  { name: 'issued_on', type: 'created-at' },
  { name: 'edited_on', type: 'updated-at' },
  { name: 'starts_at', type: 'datetime' },
  { name: 'slot_start', type: 'formula', formula: 'starts_at', resultType: 'datetime' },
  { name: 'due_copy', type: 'formula', formula: 'starts_at', resultType: 'date' },
  { name: 'total', type: 'formula', formula: 'quantity * 2', resultType: 'integer' },
]

describe('formulaNeedsUtcSession', () => {
  test('a created-at or updated-at stamp read as text is pinned (and is not a generated column)', () => {
    expect(formulaNeedsUtcSession('substr(CAST(issued_on AS TEXT), 12, 2)', fields)).toBe(true)
    expect(formulaNeedsUtcSession("edited_on || ' edited'", fields)).toBe(true)
    expect(formulaIsStableOnPostgres('substr(CAST(issued_on AS TEXT), 12, 2)', fields)).toBe(true)
  })

  test('a stamp converted through the time zone is pinned', () => {
    expect(formulaNeedsUtcSession('EXTRACT(HOUR FROM issued_on)', fields)).toBe(true)
    expect(formulaNeedsUtcSession('DATE(edited_on)', fields)).toBe(true)
  })

  test('a formula whose result is a date or a datetime reads as one', () => {
    expect(formulaNeedsUtcSession('substr(CAST(slot_start AS TEXT), 1, 10)', fields)).toBe(true)
    expect(formulaNeedsUtcSession("CAST(due_copy AS TEXT) || ''", fields)).toBe(true)
    expect(formulaNeedsUtcSession('CAST(total AS TEXT)', fields)).toBe(false)
  })

  test('a read of the clock is pinned', () => {
    expect(formulaNeedsUtcSession('CURRENT_DATE', fields)).toBe(true)
    expect(formulaNeedsUtcSession('NOW()', fields)).toBe(true)
    expect(formulaNeedsUtcSession('LOCALTIMESTAMP', fields)).toBe(true)
  })

  test('a stamp compared, not converted, is left alone', () => {
    expect(formulaNeedsUtcSession('issued_on IS NULL', fields)).toBe(false)
    expect(formulaNeedsUtcSession('edited_on > issued_on', fields)).toBe(false)
    expect(formulaNeedsUtcSession("holder || ' x'", fields)).toBe(false)
  })
})

describe('formulaReadsClock', () => {
  test('finds the clock outside string literals only', () => {
    expect(formulaReadsClock('CURRENT_TIMESTAMP')).toBe(true)
    expect(formulaReadsClock('clock_timestamp()')).toBe(true)
    expect(formulaReadsClock("'CURRENT_DATE'")).toBe(false)
    expect(formulaReadsClock('now_count + 1')).toBe(false)
  })

  test('decides as one pattern naming every clock read does', () => {
    // The same decision spelled as one pattern, independent of the shared list.
    const before =
      /\b(?:CURRENT_DATE|CURRENT_TIMESTAMP|CURRENT_TIME|LOCALTIMESTAMP|LOCALTIME)\b|\b(?:NOW|TRANSACTION_TIMESTAMP|STATEMENT_TIMESTAMP|CLOCK_TIMESTAMP|TIMEOFDAY)\s*\(/i
    for (const formula of [
      'CURRENT_DATE - due_on',
      'current_time',
      'LOCALTIMESTAMP(0)',
      'localtime',
      'NOW() - created',
      'transaction_timestamp ()',
      'STATEMENT_TIMESTAMP()',
      'CLOCK_TIMESTAMP()',
      'TIMEOFDAY()',
      'price * quantity',
      'AGE(born)',
      "CAST('no' || 'w' AS timestamptz)",
      "date('now')",
      "strftime('%s')",
      'julianday()',
      'now_count + NOWHERE(x)',
      'my_current_date',
    ]) {
      expect(formulaReadsClock(formula)).toBe(before.test(formula.replace(/'(?:[^']|'')*'/g, "''")))
    }
    // Where a formula is computed is not widened by what a kept answer refuses.
    expect(formulaReadsClock("CAST('no' || 'w' AS timestamptz)")).toBe(false)
    expect(formulaReadsClock('julianday()')).toBe(false)
  })

  test('nor by a conversion of a text column or a day word with a time beside it', () => {
    const fields = [
      { name: 'title', type: 'single-line-text' },
      { name: 'due_on', type: 'date' },
    ]
    for (const formula of [
      'CAST(title AS timestamptz)',
      'title::date',
      'date(title)',
      'julianday(title)',
      "strftime('%Y', title)",
      "CAST('today 04:05' AS timestamp)",
      "'tomorrow 9am'::timestamptz",
      'CAST(due_on AS timestamp)',
    ]) {
      expect(formulaReadsClock(formula)).toBe(false)
      expect(formulaIsStableOnPostgres(formula, fields)).toBe(false)
    }
  })
})

describe('formulaIsStableOnPostgres over a date an expression gives', () => {
  // PostgreSQL 16 refuses each shape of the first list as a generated column
  // ("generation expression is not immutable") and accepts each of the second,
  // so a deployed database may hold one and none may move.
  const dated = [
    { name: 'd', type: 'date' },
    { name: 'd2', type: 'date' },
    { name: 'ca', type: 'created-at' },
    { name: 'dt', type: 'datetime' },
    { name: 't1', type: 'time' },
    { name: 't2', type: 'time' },
    { name: 's', type: 'single-line-text' },
    { name: 'n', type: 'integer' },
    { name: 'b', type: 'checkbox' },
  ]

  test.each([
    'CAST(COALESCE(d, d2, ca) AS TEXT)',
    'SUBSTR(CAST(COALESCE(d, d2, ca) AS TEXT), 1, 10)',
    'CAST(COALESCE(d, d2) AS TEXT)',
    'CAST(COALESCE(ca, d) AS TEXT)',
    'CAST(COALESCE(dt, ca) AS TEXT)',
    'CAST(CASE WHEN b THEN d ELSE d2 END AS TEXT)',
    'CAST(CASE WHEN b THEN d END AS TEXT)',
    'CAST(IF(b, d, d2) AS TEXT)',
    'CAST(NULLIF(d, d2) AS TEXT)',
    'CAST(LEAST(d, d2) AS TEXT)',
    'CAST(GREATEST(d, d2) AS TEXT)',
    'CAST((d) AS TEXT)',
    'CAST(add_days(d, n) AS TEXT)',
    'CAST(d + 1 AS TEXT)',
    'CAST(COALESCE(d, d2) AS VARCHAR)',
    'COALESCE(d, d2)::TEXT',
    'ca::TEXT',
    "COALESCE(d, d2) || ''",
    "'x' || COALESCE(d, d2)",
    "'Due' || CHR(10) || COALESCE(d, d2)",
    "'x' || (CASE WHEN b THEN d END)",
    "'x' || LEAST(d, d2)",
    "'x' || add_days(d, n)",
    'COALESCE(d, d2, ca)',
    'CASE WHEN b THEN d ELSE ca END',
    'CAST(COALESCE(dt, ca) AS DATE)',
    'CAST(COALESCE(dt, ca) AS TIME)',
    'CAST(d AS TIMESTAMPTZ)',
    'EXTRACT(YEAR FROM COALESCE(dt, ca))',
    'd > ca',
    'd > dt',
    'd BETWEEN d2 AND ca',
    'd IN (d2, ca)',
    "CASE d WHEN ca THEN 'a' ELSE 'b' END",
  ])('computes %s by the trigger: PostgreSQL refuses it as a generated column', (shape) => {
    expect(formulaIsStableOnPostgres(shape, dated)).toBe(true)
  })

  test.each([
    'CAST(EXTRACT(YEAR FROM d) AS TEXT)',
    'CAST(YEAR(d) AS TEXT)',
    'CAST(d - d2 AS TEXT)',
    "CAST(d - '2026-01-01' AS TEXT)",
    "CAST(d - DATE('2026-01-01') AS TEXT)",
    'CAST(days_between(d, d2) AS TEXT)',
    'CAST(d IS NULL AS TEXT)',
    'CAST(d > d2 AS TEXT)',
    'CAST(CASE WHEN d IS NULL THEN 1 ELSE 2 END AS TEXT)',
    "CASE WHEN d > d2 THEN s ELSE 'x' END",
    "CAST(CASE WHEN d > d2 THEN s ELSE 'x' END AS TEXT)",
    'EXTRACT(YEAR FROM COALESCE(d, d2))',
    'COALESCE(d, d2)',
    'COALESCE(dt, ca)',
    'ca',
    'd',
    'd = d2',
    'dt > ca',
    "dt > '2026-01-01'",
    "'2026-01-01' BETWEEN dt AND d2",
    'CAST(COALESCE(d, d2) AS TIMESTAMP)',
    'GREATEST(n, 5)',
    "'Open ' || COALESCE(t1, t2)",
    'CAST(COALESCE(t1, t2) AS TEXT)',
  ])('keeps %s a generated column, which PostgreSQL accepts', (shape) => {
    expect(formulaIsStableOnPostgres(shape, dated)).toBe(false)
  })

  test.each([
    'IF(true, 1, EXTRACT(YEAR FROM COALESCE(dt, ca)))',
    'false AND d > ca',
    "COALESCE('2026-01-01', d) > ca OR true",
    'NULL || COALESCE(d, d2)',
    'NULLIF(NULL, COALESCE(d, ca))',
    'd > ca AND LAST_DAY(d',
    "CONVERTS_SOMEHOW(d) || ' x'",
  ])('leaves %s as it is: a constant may drop the conversion, or it cannot be told', (shape) => {
    expect(formulaIsStableOnPostgres(shape, dated)).toBe(false)
  })
})
