/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { summariseRunError } from './failure-summary-service'
import { unrecordedRunError } from './unrecorded-run-service'

/** The error line an alert email prints for a refused start whose driver said `message`. */
const emailed = (message: string): string =>
  summariseRunError(unrecordedRunError({ cause: new Error(message) }))

describe('unrecordedRunError', () => {
  test("says the run did not start, then gives the database's own reason", () => {
    const driver = new Error('could not extend file: No space left on device')
    const wrapper = Object.assign(
      new Error('Failed query: insert into "system"."automation_runs"'),
      {
        query: 'insert into "system"."automation_runs" ...',
        cause: driver,
      }
    )
    const refusal = { _tag: 'AutomationRunDatabaseError', cause: wrapper }

    expect(unrecordedRunError(refusal)).toBe(
      'The run could not be recorded, so it did not start. The run history could not be written: could not extend file: No space left on device'
    )
  })

  test('never prints the statement a query wrapper names', () => {
    const wrapper = Object.assign(new Error('Failed query: insert into runs values ($1)'), {
      query: 'insert into runs values ($1)',
    })

    expect(unrecordedRunError({ cause: wrapper })).not.toContain('insert into')
  })

  test("never prints the values a query wrapper binds: they are the trigger's data", () => {
    const wrapper = Object.assign(
      new Error('Failed query: insert into runs values ($1, $2)\nparams: ada@example.com,tok_123'),
      {
        query: 'insert into runs values ($1, $2)',
        params: ['ada@example.com', 'tok_123'],
        // A driver error that says nothing leaves the wrapper's message the deepest one.
        cause: Object.assign(new Error(''), { code: 'SQLITE_FULL' }),
      }
    )

    const said = unrecordedRunError({ cause: wrapper })

    expect(said).not.toContain('ada@example.com')
    expect(said).not.toContain('tok_123')
  })

  test('the line an email prints keeps no row value nor connection password', () => {
    expect(
      emailed(
        'duplicate key value violates unique constraint "runs_pkey" DETAIL: Key (id)=(ada@example.com) already exists.'
      )
    ).not.toContain('ada@example.com')
    expect(
      emailed(
        'new row violates check constraint "runs_status"\nFailing row contains (ada@example.com)'
      )
    ).not.toContain('ada@example.com')
    expect(emailed('could not connect to postgres://app:hunter2@db:5432/app')).not.toContain(
      'hunter2'
    )
  })

  test('with no reason to give, still says why the run did not start', () => {
    expect(unrecordedRunError(undefined)).toBe(
      'The run could not be recorded, so it did not start. The run history could not be written.'
    )
  })
})
