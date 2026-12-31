/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isRefusedValue,
  parseInternalListArguments,
  WHERE_COLUMN_REFUSAL,
  WHERE_VALUE_REFUSAL,
} from './internal-list-arguments'
import type {
  McpInternalColumn,
  McpInternalColumnKind,
} from '@/application/ports/repositories/mcp/mcp-internals-repository'

const textColumns = (...names: ReadonlyArray<string>): ReadonlyArray<McpInternalColumn> =>
  names.map((name) => ({ name, kind: 'text' }))

const RUN_COLUMNS = textColumns('id', 'automation_id', 'status', 'created_at')
const SESSION_COLUMNS = textColumns('id', 'user_id', 'token', 'ip_address', 'user_agent')
const SESSION_DENYLIST = ['token', 'ipAddress', 'userAgent']

/** The user table, typed as each engine's catalogue declares it. */
const userColumns = (
  flag: McpInternalColumnKind,
  time: McpInternalColumnKind
): ReadonlyArray<McpInternalColumn> => [
  { name: 'id', kind: 'text' },
  { name: 'email', kind: 'text' },
  { name: 'email_verified', kind: flag },
  { name: 'created_at', kind: time },
  { name: 'metadata', kind: 'json' },
  { name: 'org_id', kind: 'uuid' },
  { name: 'score', kind: 'number' },
]
const POSTGRES_USER = userColumns('boolean', 'time')
const SQLITE_USER = userColumns('number-or-boolean', 'number-or-boolean')

describe('parseInternalListArguments', () => {
  test('defaults: 50 rows, ordered by created_at, no filter', () => {
    expect(parseInternalListArguments({}, RUN_COLUMNS, [])).toEqual({
      _tag: 'Valid',
      query: { limit: 50, timeColumn: 'created_at', since: undefined, where: [], after: undefined },
    })
  })

  test('the time column falls back to the table event time, then to none', () => {
    const submitted = parseInternalListArguments({}, textColumns('id', 'submitted_at'), [])
    const none = parseInternalListArguments({}, textColumns('id', 'user_id', 'secret'), [])
    expect(submitted._tag === 'Valid' && submitted.query.timeColumn).toBe('submitted_at')
    expect(none._tag === 'Valid' && none.query.timeColumn).toBeUndefined()
  })

  test('since must be an instant, and needs a time column', () => {
    const ok = parseInternalListArguments({ since: '2026-10-06T08:00:00Z' }, RUN_COLUMNS, [])
    expect(ok._tag === 'Valid' && ok.query.since?.toISOString()).toBe('2026-10-06T08:00:00.000Z')
    expect(parseInternalListArguments({ since: 'the last hour' }, RUN_COLUMNS, [])._tag).toBe(
      'Invalid'
    )
    expect(parseInternalListArguments({ since: '2026-10-06T08:00:00' }, RUN_COLUMNS, [])._tag).toBe(
      'Invalid'
    )
    expect(
      parseInternalListArguments({ since: '2026-10-06T08:00:00Z' }, textColumns('id', 'secret'), [])
        ._tag
    ).toBe('Invalid')
  })

  test('where resolves either spelling of a real column', () => {
    const parsed = parseInternalListArguments(
      { where: { status: 'failed', automationId: 'a-1' } },
      RUN_COLUMNS,
      []
    )
    expect(parsed._tag === 'Valid' && parsed.query.where).toEqual([
      { column: 'status', kind: 'text', value: 'failed' },
      { column: 'automation_id', kind: 'text', value: 'a-1' },
    ])
  })

  test('a withheld column is refused exactly like an unknown one, whatever the value', () => {
    const messages = [
      { token: 'real-token' },
      { token: { nested: true } },
      { ip_address: '203.0.113.42' },
      { ipAddress: '203.0.113.42' },
      { favourite_colour: 'teal' },
    ].map((where) => parseInternalListArguments({ where }, SESSION_COLUMNS, SESSION_DENYLIST))
    for (const parsed of messages) {
      expect(parsed).toEqual({ _tag: 'Invalid', message: WHERE_COLUMN_REFUSAL })
    }
  })

  test('after takes an id as text, and refuses anything else', () => {
    const parsed = parseInternalListArguments({ after: 42 }, RUN_COLUMNS, [])
    expect(parsed._tag === 'Valid' && parsed.query.after).toBe('42')
    expect(parseInternalListArguments({ after: '' }, RUN_COLUMNS, [])._tag).toBe('Invalid')
  })

  test('limit is clamped to 1000', () => {
    const parsed = parseInternalListArguments({ limit: 5000 }, RUN_COLUMNS, [])
    expect(parsed._tag === 'Valid' && parsed.query.limit).toBe(1000)
  })

  test('a value its column cannot hold is refused on either engine, in one message', () => {
    const mistyped = [
      { emailVerified: 'yes-please' },
      { email_verified: 'maybe' },
      { createdAt: 'last tuesday' },
      { metadata: 'anything' },
      { org_id: 'not-a-uuid' },
      { score: 'twelve' },
      { email: true },
      { email: { nested: true } },
    ]
    for (const columns of [POSTGRES_USER, SQLITE_USER]) {
      for (const where of mistyped) {
        const parsed = parseInternalListArguments({ where }, columns, [])
        // `metadata`, `org_id` and `score` share their kinds across both fixtures
        expect(parsed).toEqual({ _tag: 'Invalid', message: WHERE_VALUE_REFUSAL })
      }
    }
    expect(WHERE_VALUE_REFUSAL).not.toMatch(/email|created|verified|metadata/i)
  })

  test('a value that fits its column is bound, a number on a text column as its text', () => {
    const postgres = parseInternalListArguments(
      {
        where: {
          email: 42,
          email_verified: true,
          createdAt: '2026-10-06T08:00:00Z',
          org_id: '3f1c2a9e-7b4d-4e2a-9c1f-0a1b2c3d4e5f',
          score: '12.5',
          metadata: null,
        },
      },
      POSTGRES_USER,
      []
    )
    expect(postgres._tag === 'Valid' && postgres.query.where.map((e) => e.value)).toEqual([
      '42',
      true,
      '2026-10-06T08:00:00Z',
      '3f1c2a9e-7b4d-4e2a-9c1f-0a1b2c3d4e5f',
      '12.5',
      null,
    ])
    const sqlite = parseInternalListArguments(
      { where: { email_verified: 1, createdAt: 1_760_000_000_000 } },
      SQLITE_USER,
      []
    )
    expect(sqlite._tag).toBe('Valid')
    expect(
      parseInternalListArguments({ where: { email_verified: true } }, SQLITE_USER, [])._tag
    ).toBe('Valid')
    expect(parseInternalListArguments({ where: { email_verified: 1 } }, POSTGRES_USER, [])).toEqual(
      { _tag: 'Invalid', message: WHERE_VALUE_REFUSAL }
    )
  })

  test('an unknown column is refused before its value is judged', () => {
    const parsed = parseInternalListArguments({ where: { session_id: { x: 1 } } }, RUN_COLUMNS, [])
    expect(parsed).toEqual({ _tag: 'Invalid', message: WHERE_COLUMN_REFUSAL })
  })
})

const driver = (errno: string) => ({
  name: 'PostgresError',
  code: 'ERR_POSTGRES_SERVER_ERROR',
  errno,
})

describe('isRefusedValue', () => {
  test('a PostgreSQL data exception is the caller value, anything else is not', () => {
    expect(isRefusedValue({ cause: { cause: driver('22P02') } })).toBe(true)
    expect(isRefusedValue({ cause: driver('42703') })).toBe(false)
    expect(isRefusedValue({ cause: driver('42P01') })).toBe(false)
    expect(isRefusedValue(new Error('boom'))).toBe(false)
  })
})
