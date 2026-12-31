/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  declaredTriggerFailureOf,
  declaredTriggerOriginOf,
  TRIGGER_GUARD_SQLSTATE,
  TRIGGER_RAISED_MAX,
  triggerGuardRefusalOf,
  triggerRaisedSentenceOf,
  writtenRelationOf,
} from './declared-trigger-error'
import { classifyDriverFailure, readSqlState } from './driver-failure'

const CONTEXT = 'sovrium_trg_0123456789ab'

/** A driver error as `bun:sql` raises it, under drizzle's query wrapper. */
const wrapped = (
  driver: Record<string, unknown>,
  query = 'insert into "probes" ("probe") values ($1)'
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
    where: `SQL statement "SELECT count(*) FROM ledger"\nPL/pgSQL function ${CONTEXT}.probe_road() line 6 at EXECUTE`,
  })

describe('declaredTriggerFailureOf', () => {
  test('reads the context, the function, the code and the message of a failure inside a declared trigger', () => {
    expect(
      declaredTriggerFailureOf(inTrigger('42P01', 'relation "ledger" does not exist'), readSqlState)
    ).toEqual({
      context: CONTEXT,
      functionName: 'probe_road',
      sqlState: '42P01',
      message: 'relation "ledger" does not exist',
    })
  })

  test('is undefined outside a declared trigger, in a function context, and for a statement timeout', () => {
    expect(
      declaredTriggerFailureOf(wrapped({ errno: '42P01', message: 'x' }), readSqlState)
    ).toBeUndefined()
    expect(
      declaredTriggerFailureOf(
        wrapped({
          errno: 'P0001',
          message: 'x',
          where: 'PL/pgSQL function sovrium_fn_0123456789ab.f() line 1 at RAISE',
        }),
        readSqlState
      )
    ).toBeUndefined()
    expect(
      declaredTriggerFailureOf(inTrigger('57014', 'canceling statement'), readSqlState)
    ).toBeUndefined()
  })
})

describe('the class of a failure inside a declared trigger', () => {
  test('a raised sentence is the writer answer, cut at its bound', () => {
    const long = `Refused: ${'x'.repeat(600)}`
    expect(triggerRaisedSentenceOf(inTrigger('P0001', long), readSqlState)).toBe(
      long.slice(0, TRIGGER_RAISED_MAX)
    )
    expect(classifyDriverFailure(inTrigger('P0001', 'A contact needs an @.'))).toEqual({
      origin: 'trigger-refusal',
      message: 'A contact needs an @.',
    })
  })

  test('any other failure is an operator fault, even one the records path reads as caller input', () => {
    expect(declaredTriggerOriginOf(inTrigger('22012', 'division by zero'), readSqlState)).toEqual({
      origin: 'operator',
    })
    expect(classifyDriverFailure(inTrigger('42703', 'column does not exist'))).toEqual({
      origin: 'operator',
    })
    expect(classifyDriverFailure(wrapped({ errno: '42703', message: 'x' }))).toEqual({
      origin: 'caller-input',
      rejection: 'undefined-column',
    })
  })
})

describe('a failure wrapped many times', () => {
  test('is still read nine wrappers deep, with its relation', () => {
    const deep = Array.from({ length: 9 }).reduce<unknown>(
      (inner, _, index) => ({ name: 'Wrapper', message: `layer ${index}`, cause: inner }),
      inTrigger('22P02', 'invalid input syntax for type integer: "x"')
    )
    expect(declaredTriggerFailureOf(deep, readSqlState)).toMatchObject({
      context: CONTEXT,
      functionName: 'probe_road',
      sqlState: '22P02',
    })
    expect(writtenRelationOf(deep)).toBe('probes')
    expect(declaredTriggerOriginOf(deep, readSqlState)).toEqual({ origin: 'operator' })
  })

  test('a chain that loops on itself ends', () => {
    const looped: { message: string; cause?: unknown } = { message: 'loop' }
    looped.cause = looped
    expect(declaredTriggerFailureOf(looped, readSqlState)).toBeUndefined()
  })
})

describe('triggerGuardRefusalOf and writtenRelationOf', () => {
  test("reads the guard's sentence by its code", () => {
    const sentence = 'A database trigger of "probes" kept something past the write.'
    expect(
      triggerGuardRefusalOf(
        wrapped({ errno: TRIGGER_GUARD_SQLSTATE, message: sentence }),
        readSqlState
      )
    ).toBe(sentence)
    expect(
      triggerGuardRefusalOf(wrapped({ errno: '23505', message: 'x' }), readSqlState)
    ).toBeUndefined()
  })

  test('reads the relation an insert or an update wrote', () => {
    expect(writtenRelationOf(wrapped({ errno: 'P0001' }))).toBe('probes')
    expect(
      writtenRelationOf(wrapped({ errno: 'P0001' }, 'update "public"."contacts" set "email" = $1'))
    ).toBe('contacts')
    expect(writtenRelationOf(wrapped({ errno: 'P0001' }, 'select 1'))).toBeUndefined()
  })
})
