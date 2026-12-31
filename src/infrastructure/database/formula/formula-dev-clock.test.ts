/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { DEV_CLOCK_MARKER, pinFormulaClock } from './formula-dev-clock'

const NOW = new Date('2026-09-24T08:00:00.000Z')
const FORMULA = "CASE WHEN due_on < CURRENT_DATE THEN 'Overdue' ELSE 'On time' END"

describe('pinFormulaClock', () => {
  test('leaves the formula untouched when no clock is pinned', () => {
    expect(pinFormulaClock(FORMULA, 'postgres', undefined)).toBe(FORMULA)
  })

  test('writes the pinned day as a typed date on PostgreSQL, and marks it', () => {
    expect(pinFormulaClock(FORMULA, 'postgres', NOW)).toBe(
      `CASE WHEN due_on < DATE '2026-09-24' THEN 'Overdue' ELSE 'On time' END /* ${DEV_CLOCK_MARKER} */`
    )
  })

  test('writes the pinned day as SQLite date text', () => {
    expect(pinFormulaClock(FORMULA, 'sqlite', NOW)).toContain("due_on < '2026-09-24'")
  })

  test('pins the instant for CURRENT_TIMESTAMP and NOW()', () => {
    expect(pinFormulaClock('NOW() - created_at', 'postgres', NOW)).toContain(
      "TIMESTAMPTZ '2026-09-24T08:00:00.000Z' - created_at"
    )
    expect(pinFormulaClock('current_timestamp', 'sqlite', NOW)).toContain("'2026-09-24 08:00:00'")
  })

  test('pins every PostgreSQL clock function, not only NOW()', () => {
    for (const call of ['CLOCK_TIMESTAMP()', 'statement_timestamp( )', 'TRANSACTION_TIMESTAMP()']) {
      expect(pinFormulaClock(`${call} - created_at`, 'postgres', NOW)).toContain(
        "TIMESTAMPTZ '2026-09-24T08:00:00.000Z' - created_at"
      )
    }
    expect(pinFormulaClock('LOCALTIMESTAMP', 'postgres', NOW)).toContain(
      "TIMESTAMP '2026-09-24 08:00:00.000'"
    )
    expect(pinFormulaClock('CURRENT_TIME', 'postgres', NOW)).toContain("TIMETZ '08:00:00.000+00'")
    expect(pinFormulaClock('LOCALTIME', 'postgres', NOW)).toContain("TIME '08:00:00.000'")
    expect(pinFormulaClock('current_time', 'sqlite', NOW)).toContain("'08:00:00'")
  })

  test('replaces a precision argument with the keyword, leaving no dangling call', () => {
    expect(pinFormulaClock('CURRENT_TIMESTAMP(0) > due_at', 'postgres', NOW)).toBe(
      `TIMESTAMPTZ '2026-09-24T08:00:00.000Z' > due_at /* ${DEV_CLOCK_MARKER} */`
    )
  })

  test('never rewrites an identifier that merely starts with a clock keyword', () => {
    expect(pinFormulaClock('current_date_override + 1', 'postgres', NOW)).toBe(
      'current_date_override + 1'
    )
  })

  test('never rewrites text inside a string literal', () => {
    const labelled = "'CURRENT_DATE' || ' today'"
    expect(pinFormulaClock(labelled, 'postgres', NOW)).toBe(labelled)
  })

  test('adds no marker to a formula that reads no clock', () => {
    expect(pinFormulaClock('price * quantity', 'sqlite', NOW)).toBe('price * quantity')
  })
})
