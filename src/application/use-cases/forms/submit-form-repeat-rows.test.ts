/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Result } from 'effect'
import { checkRepeatRows } from './submit-form-repeat-rows'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

const columns = Array.from({ length: 20 }, (_, n) => ({
  id: n + 1,
  name: `q${n}`,
  type: n === 0 ? 'email' : 'single-line-text',
  required: true,
}))
const app = {
  name: 'teams',
  tables: [{ id: 1, name: 'rows', fields: columns }],
} as unknown as App
const form = {
  id: 1,
  name: 'team',
  title: 'Team',
  submitTo: { table: 'teams' },
  fields: [
    {
      kind: 'repeat',
      name: 'rows',
      label: 'Attendees',
      table: 'rows',
      link: 'team',
      maxRows: 50,
      fields: columns.map((column) => ({
        kind: 'table-field',
        column: column.name,
        label: column.name === 'q0' ? 'Email' : column.name,
      })),
    },
  ],
} as unknown as Form
const reader = { app, lang: undefined }
const row = Object.fromEntries(columns.map((c) => [c.name, c.name === 'q0' ? 'a@x.example' : 'x']))
const check = (body: Record<string, unknown>) =>
  Effect.runSync(Effect.result(checkRepeatRows(reader, form, body)))

describe('checkRepeatRows', () => {
  test('names the group, the row and the question of a refused answer', () => {
    const result = check({ rows: [row, { ...row, q0: 'not an address' }] })
    expect(Result.isFailure(result)).toBe(true)
    if (Result.isFailure(result)) {
      expect(result.failure.fieldName).toBe('rows.1.q0')
      expect(result.failure.message).toBe('Attendees, row 2: Email must be a valid email address')
    }
  })

  test('refuses too many rows before reading any', () => {
    const result = check({ rows: Array.from({ length: 51 }, () => ({})) })
    expect(Result.isFailure(result) && result.failure.message).toBe(
      'Attendees accepts at most 50 rows'
    )
  })

  // The work a submission can ask for is bounded by `maxRows`, refused above
  // before any row is read (the test before); at the bound no cost class can
  // be told apart by the clock, so this checks the answer, not the time.
  test('accepts the most rows a group takes, 50 rows of 20 questions', () => {
    const rows = Array.from({ length: 50 }, () => row)
    expect(Result.isSuccess(check({ rows }))).toBe(true)
  })
})
