/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { FormulaDatePartArityError, rewriteDatePartsToPortable } from './formula-date-parts'
import { formulaNeedsUtcSession } from './formula-postgres-stability'
import { translateFormulaToSqlite } from './formula-sqlite-translation'
import { translateFormulaToPostgres } from './formula-utils'

describe('rewriteDatePartsToPortable', () => {
  test.each([
    ['YEAR(stay_on)', "date_part_utc('year', stay_on)"],
    ['Month(stay_on)', "date_part_utc('month', stay_on)"],
    ['day (stay_on)', "date_part_utc('day', stay_on)"],
    ['HOUR(booked_at)', "date_part_utc('hour', booked_at)"],
    ['minute(booked_at)', "date_part_utc('minute', booked_at)"],
    ['SECOND(booked_at)', "date_part_utc('second', booked_at)"],
  ])('rewrites %s into date_part_utc', (formula, expected) => {
    expect(rewriteDatePartsToPortable(formula)).toBe(expected)
  })

  test('rewrites nested calls and siblings, keeping other functions as written', () => {
    expect(rewriteDatePartsToPortable('YEAR(add_days(stay_on, 1)) * 100 + MONTH(stay_on)')).toBe(
      "date_part_utc('year', add_days(stay_on, 1)) * 100 + date_part_utc('month', stay_on)"
    )
    expect(rewriteDatePartsToPortable('day(add_days(stay_on, day(stay_on)))')).toBe(
      "date_part_utc('day', add_days(stay_on, date_part_utc('day', stay_on)))"
    )
  })

  test('leaves a field named like a part, a literal and a longer name untouched', () => {
    expect(rewriteDatePartsToPortable("day || ' ' || 'YEAR(x)'")).toBe("day || ' ' || 'YEAR(x)'")
    expect(rewriteDatePartsToPortable('birthday(x) + t.year(x)')).toBe('birthday(x) + t.year(x)')
    expect(rewriteDatePartsToPortable('EXTRACT(day FROM stay_on)')).toBe(
      'EXTRACT(day FROM stay_on)'
    )
  })

  test('refuses a date part with other than one argument, naming it', () => {
    expect(() => rewriteDatePartsToPortable('YEAR(a, b)')).toThrow(FormulaDatePartArityError)
    expect(() => rewriteDatePartsToPortable('minute( )')).toThrow(/MINUTE reads one date/)
  })
})

describe('both translators read a date part through date_part_utc', () => {
  const fields = [
    { name: 'stay_on', type: 'date' },
    { name: 'booked_at', type: 'datetime' },
    { name: 'note', type: 'single-line-text' },
  ]

  test('SQLite reads the part with strftime, in UTC', () => {
    expect(translateFormulaToSqlite('MINUTE(booked_at)', fields)).toBe(
      "CAST(strftime('%M', booked_at) AS INTEGER)"
    )
  })

  test('PostgreSQL reads the part of an instant in UTC', () => {
    expect(translateFormulaToPostgres('YEAR(booked_at)', fields)).toBe(
      "CAST(FLOOR(EXTRACT(year FROM (booked_at AT TIME ZONE 'UTC'))) AS INTEGER)"
    )
  })

  test('a part of an untyped argument goes to the UTC-pinned trigger on PostgreSQL', () => {
    expect(formulaNeedsUtcSession('YEAR(note)', fields)).toBe(true)
    expect(formulaNeedsUtcSession('YEAR(stay_on)', fields)).toBe(false)
  })
})
