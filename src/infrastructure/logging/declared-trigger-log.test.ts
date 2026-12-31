/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { beforeAll, describe, expect, test } from 'bun:test'
import { TRIGGER_GUARD_SQLSTATE } from '@/domain/errors/declared-trigger-error'
import {
  boundedTriggerLine,
  declaredTriggerLogLine,
  registerDeclaredTriggers,
} from './declared-trigger-log'

const CONTEXT = 'sovrium_trg_0123456789ab'

/** A driver error as `bun:sql` raises it, under drizzle's query wrapper. */
const wrapped = (
  driver: Record<string, unknown>,
  query = 'update "parcels" set "deleted_at" = $1 where "id" = $2'
) =>
  ({
    name: 'DrizzleQueryError',
    message: `Failed query: ${query}`,
    query,
    params: [],
    cause: { name: 'PostgresError', code: 'ERR_POSTGRES_SERVER_ERROR', ...driver },
  }) as const

const inTrigger = (errno: string, message: string) =>
  wrapped({
    errno,
    message,
    where: `PL/pgSQL function ${CONTEXT}.parcel_road() line 14 at RAISE`,
  })

const GUARD_LINE =
  'A database trigger of "parcels" kept something past the write (a session setting, a temporary table, a large object or an advisory lock): the write was refused and nothing was stored.'

beforeAll(() => {
  registerDeclaredTriggers(CONTEXT, [
    { name: 'parcels_road', table: 'parcels', relation: 'parcels', functionName: 'parcel_road' },
  ])
})

describe('declaredTriggerLogLine', () => {
  test('names the trigger and the code of a failure inside it, never the message', () => {
    const line = declaredTriggerLogLine(
      inTrigger('22P02', 'invalid input syntax for type integer: "P-HEAVY-7781"')
    )
    expect(line).toBe('The database trigger "parcels_road" of "parcels" failed (22P02).')
  })

  test('leaves a raised sentence to the answer', () => {
    expect(declaredTriggerLogLine(inTrigger('P0001', 'The parcel stays'))).toBeUndefined()
  })

  test("reads a failure inside a trigger before the guard: the guard's code raised by a trigger is the trigger's", () => {
    const line = declaredTriggerLogLine(
      inTrigger(TRIGGER_GUARD_SQLSTATE, 'The parcel P-TWICE-9034 was weighed twice')
    )
    expect(line).toBe(
      `The database trigger "parcels_road" of "parcels" failed (${TRIGGER_GUARD_SQLSTATE}).`
    )
  })

  test("builds the guard's line from its sentence and the written relation, never from the message", () => {
    const line = declaredTriggerLogLine(
      wrapped({ errno: TRIGGER_GUARD_SQLSTATE, message: 'anything the error said' })
    )
    expect(line).toBe(GUARD_LINE)
    expect(
      declaredTriggerLogLine(
        wrapped({ errno: TRIGGER_GUARD_SQLSTATE, message: 'anything' }, 'select 1')
      )
    ).toBe(GUARD_LINE.replace('"parcels"', '"a table"'))
  })

  test('answers nothing for any other error', () => {
    expect(
      declaredTriggerLogLine(wrapped({ errno: '23505', message: 'duplicate' }))
    ).toBeUndefined()
    expect(declaredTriggerLogLine(new Error('boom'))).toBeUndefined()
  })
})

describe('boundedTriggerLine', () => {
  test('names the trigger and the code of a raised sentence, never the sentence', () => {
    expect(
      boundedTriggerLine(inTrigger('P0001', 'The fragile parcel P-FRAGILE-4410 stays on its shelf'))
    ).toBe('The database trigger "parcels_road" of "parcels" refused the write (P0001).')
  })

  test('names the trigger and the code of any other failure inside it', () => {
    expect(
      boundedTriggerLine(
        inTrigger('22P02', 'invalid input syntax for type integer: "P-HEAVY-7781"')
      )
    ).toBe('The database trigger "parcels_road" of "parcels" failed (22P02).')
    expect(boundedTriggerLine(inTrigger(TRIGGER_GUARD_SQLSTATE, 'weighed twice'))).toBe(
      `The database trigger "parcels_road" of "parcels" failed (${TRIGGER_GUARD_SQLSTATE}).`
    )
  })

  test("answers the guard's line for the guard's own refusal", () => {
    expect(boundedTriggerLine(wrapped({ errno: TRIGGER_GUARD_SQLSTATE, message: 'x' }))).toBe(
      GUARD_LINE
    )
  })

  test('names the function when no trigger of that context is registered', () => {
    const elsewhere = wrapped({
      errno: '22012',
      message: 'division by zero',
      where: 'PL/pgSQL function sovrium_trg_ffffffffffff.split() line 2 at assignment',
    })
    expect(boundedTriggerLine(elsewhere)).toBe(
      'The database trigger running "split" of "parcels" failed (22012).'
    )
  })

  test('answers nothing for an unrelated cause', () => {
    expect(boundedTriggerLine(wrapped({ errno: '23505', message: 'duplicate' }))).toBeUndefined()
    expect(boundedTriggerLine(new Error('boom', { cause: new Error('root') }))).toBeUndefined()
  })
})
