/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  clockReadOf,
  formulasComputedAtRead,
  readTimeFormulas,
  savedClockFormulaNotices,
} from './formula-clock-notice-service'

describe('clockReadOf', () => {
  test('names the clock keyword a formula reads', () => {
    expect(clockReadOf('days_between(due_at, current_date)')).toBe('CURRENT_DATE')
    expect(clockReadOf('CAST(CURRENT_TIMESTAMP AS TEXT)')).toBe('CURRENT_TIMESTAMP')
    expect(clockReadOf('now() - created_at')).toBe('NOW')
  })

  test('ignores a clock word inside a string literal or as part of a name', () => {
    expect(clockReadOf("CONCAT(subject, ' CURRENT_DATE')")).toBeUndefined()
    expect(clockReadOf('current_date_label + now_count')).toBeUndefined()
    expect(clockReadOf('known + 1')).toBeUndefined()
  })
})

describe('readTimeFormulas', () => {
  test('a formula over a lookup, and a formula over that one, are read-time', () => {
    const fields = [
      { name: 'due_at', type: 'date' },
      { name: 'client_name', type: 'lookup' },
      { name: 'flag', type: 'formula', formula: 'client_name IS NULL' },
      { name: 'label', type: 'formula', formula: "CASE WHEN flag THEN 'x' END" },
      { name: 'plain', type: 'formula', formula: 'due_at' },
    ]
    expect([...readTimeFormulas(fields)].toSorted()).toEqual(['flag', 'label'])
  })

  test('a name counts wherever it stands in the text, as the database reads it', () => {
    const fields = [
      { name: 'Client_Name', type: 'lookup' },
      { name: 'Quoted', type: 'formula', formula: "CONCAT('client_name: ', CURRENT_DATE)" },
      { name: 'over', type: 'formula', formula: 'UPPER(quoted)' },
      { name: 'apart', type: 'formula', formula: 'client_names + 1' },
    ]
    expect([...formulasComputedAtRead(fields)].toSorted()).toEqual(['Quoted', 'over'])
    expect([...readTimeFormulas(fields)].toSorted()).toEqual(['over', 'quoted'])
  })
})

describe('savedClockFormulaNotices', () => {
  const app = {
    tables: [
      {
        name: 'tasks',
        fields: [
          { name: 'due_at', type: 'date' },
          { name: 'registrations_count', type: 'count' },
          { name: 'state', type: 'formula', formula: 'days_between(due_at, CURRENT_DATE)' },
          { name: 'live', type: 'formula', formula: 'registrations_count + 1 - CURRENT_DATE' },
          { name: 'calm', type: 'formula', formula: 'UPPER(due_at)' },
        ],
      },
    ],
  }

  test('names each saved formula that reads the clock, and only those', () => {
    expect(savedClockFormulaNotices(app)).toEqual([
      'Formula "state" on table "tasks" reads the clock (CURRENT_DATE): its value is computed when the row is saved and does not change until the row is saved again.',
    ])
  })

  test('an app without tables has no notice', () => {
    expect(savedClockFormulaNotices({})).toEqual([])
  })
})
