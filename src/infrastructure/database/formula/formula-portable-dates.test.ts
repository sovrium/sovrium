/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import {
  PortableDatePartError,
  dateKindOfField,
  formulaHasUntypedPortableDateArgument,
  translatePortableDates,
} from './formula-portable-dates'
import { translateFormulaToSqlite } from './formula-sqlite-translation'

const fields = [
  { name: 'ordered_on', type: 'date' },
  { name: 'delivered_on', type: 'date' },
  { name: 'picked_at', type: 'datetime' },
  { name: 'issued_on', type: 'created-at' },
  { name: 'offset_days', type: 'integer' },
  { name: 'slot_start', type: 'formula', formula: 'picked_at', resultType: 'datetime' },
  { name: 'due_copy', type: 'formula', formula: 'ordered_on', resultType: 'date' },
]

const refuse = () =>
  translatePortableDates("date_part_utc('fortnight', ordered_on)", fields, 'postgres')

const db = new Database(':memory:')

/** A translated formula evaluated by bun:sqlite over one row of bound values. */
const evaluate = (formula: string, row: Readonly<Record<string, string | number | null>>) => {
  const sql = translateFormulaToSqlite(formula, fields)
  const select = Object.keys(row)
    .map((name) => `? AS ${name}`)
    .join(', ')
  const query = db.query(`SELECT (${sql}) AS value FROM (SELECT ${select})`)
  return (query.get(...Object.values(row)) as { readonly value: unknown }).value
}

const between = (a: string | null, b: string | null) =>
  evaluate('days_between(delivered_on, ordered_on)', { delivered_on: a, ordered_on: b })
const shifted = (d: string | null, n: number | null) =>
  evaluate('add_days(ordered_on, offset_days)', { ordered_on: d, offset_days: n })
const part = (name: string, value: string | null) =>
  evaluate(`date_part_utc('${name}', ordered_on)`, { ordered_on: value })
const position = (text: string | null, needle: string | null) =>
  evaluate('strpos(title, needle)', { title: text, needle })

describe('dateKindOfField', () => {
  test('reads a day, an instant, or neither', () => {
    expect(dateKindOfField({ name: 'a', type: 'date' })).toBe('date')
    expect(dateKindOfField({ name: 'a', type: 'updated-at' })).toBe('instant')
    expect(dateKindOfField(fields[5] ?? { name: '', type: '' })).toBe('instant')
    expect(dateKindOfField(fields[6] ?? { name: '', type: '' })).toBe('date')
    expect(dateKindOfField({ name: 'a', type: 'integer' })).toBeUndefined()
  })
})

describe('translatePortableDates on PostgreSQL', () => {
  test('reads a date as it is and an instant at UTC', () => {
    expect(
      translatePortableDates('days_between(delivered_on, ordered_on)', fields, 'postgres')
    ).toBe('(CAST(delivered_on AS DATE) - CAST(ordered_on AS DATE))')
    expect(translatePortableDates('add_days(picked_at, offset_days)', fields, 'postgres')).toBe(
      "(CAST((picked_at AT TIME ZONE 'UTC') AS DATE) + CAST(TRUNC(CAST(offset_days AS NUMERIC)) AS INTEGER))"
    )
    expect(translatePortableDates("date_part_utc('week', ordered_on)", fields, 'postgres')).toBe(
      'CAST(FLOOR(EXTRACT(week FROM CAST(ordered_on AS TIMESTAMP))) AS INTEGER)'
    )
    expect(translatePortableDates("date_part_utc('HOUR', issued_on)", fields, 'postgres')).toBe(
      "CAST(FLOOR(EXTRACT(hour FROM (issued_on AT TIME ZONE 'UTC'))) AS INTEGER)"
    )
  })

  test('reads an untyped argument through TIMESTAMPTZ, which needs the UTC-pinned trigger', () => {
    expect(
      translatePortableDates("days_between('2026-01-02', ordered_on)", fields, 'postgres')
    ).toBe(
      "(CAST((CAST('2026-01-02' AS TIMESTAMPTZ) AT TIME ZONE 'UTC') AS DATE) - CAST(ordered_on AS DATE))"
    )
    expect(formulaHasUntypedPortableDateArgument('days_between(NOW(), ordered_on)', fields)).toBe(
      true
    )
    expect(
      formulaHasUntypedPortableDateArgument('days_between(delivered_on, ordered_on)', fields)
    ).toBe(false)
    expect(formulaHasUntypedPortableDateArgument("date_part_utc('dow', slot_start)", fields)).toBe(
      false
    )
    expect(
      formulaHasUntypedPortableDateArgument('add_days(ordered_on, offset_days + 1)', fields)
    ).toBe(false)
  })

  test('translates nested calls and leaves string literals and other text alone', () => {
    expect(
      translatePortableDates(
        "'days_between(a, b)' || days_between(add_days(ordered_on, 1), ordered_on)",
        fields,
        'postgres'
      )
    ).toBe(
      "'days_between(a, b)' || (CAST((CAST(ordered_on AS DATE) + CAST(TRUNC(CAST(1 AS NUMERIC)) AS INTEGER)) AS DATE) - CAST(ordered_on AS DATE))"
    )
    expect(translatePortableDates('quantity * 2', fields, 'postgres')).toBe('quantity * 2')
  })

  test('refuses a part it does not offer, naming it and the offered ones', () => {
    expect(refuse).toThrow(PortableDatePartError)
    expect(refuse).toThrow(/fortnight.*year, month, day, hour, minute, second, dow, week, isoyear/)
  })
})

describe('the SQLite arm, measured on bun:sqlite', () => {
  test('days_between counts calendar days in UTC', () => {
    expect(between('2024-03-01', '2024-02-28')).toBe(2)
    expect(between('2023-03-01', '2023-02-28')).toBe(1)
    expect(between('2026-05-07', '2026-05-10')).toBe(-3)
    expect(between('2026-04-01T00:30:00.000Z', '2026-03-31T23:30:00.000Z')).toBe(1)
    expect(between(null, '2026-05-10')).toBeNull()
  })

  test('add_days moves a UTC day, backwards for a negative count', () => {
    expect(shifted('2024-02-28', 1)).toBe('2024-02-29')
    expect(shifted('2026-03-01', -1)).toBe('2026-02-28')
    expect(shifted('2026-03-31T23:30:00.000Z', 1)).toBe('2026-04-01')
    expect(shifted(null, 3)).toBeNull()
    expect(shifted('2026-06-15', null)).toBeNull()
  })

  test('date_part_utc reads the ISO 8601 week and its year, the weekday from 0 for Sunday', () => {
    expect(part('week', '2021-01-01')).toBe(53)
    expect(part('isoyear', '2021-01-01')).toBe(2020)
    expect(part('week', '2024-12-30')).toBe(1)
    expect(part('isoyear', '2024-12-30')).toBe(2025)
    expect(part('dow', '2024-02-29')).toBe(4)
    expect(part('second', '2026-03-31T23:30:15.000Z')).toBe(15)
    expect(part('year', null)).toBeNull()
  })

  test('strpos is instr: characters, not bytes; 0 when absent; blank when blank', () => {
    expect(position('Café — Paris', 'Paris')).toBe(8)
    expect(position('Paris', 'paris')).toBe(0)
    expect(position(null, '-')).toBeNull()
  })
})
