/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { withCauseInMessage } from './with-cause-in-message'

/**
 * These tests pin the MECHANISM, at the level where it is actually decidable.
 *
 * `specs/migrations/boot-migration-ordering.spec.ts` proves the boot survives,
 * but it cannot say WHY: a boot that never queries before migrating and a boot
 * whose early query is tolerated look identical from outside. That spec would
 * stay green if this tolerance were replaced by a re-ordering, and vice versa.
 *
 * The two regexes below are copied verbatim from
 * `@better-auth/oauth-provider`'s `seedResources`, so these tests assert the
 * precise property its safety nets rest on: the string Better Auth matches them
 * against must contain the driver's words. Delete the `withCauseInMessage` call
 * and the first two tests fail here, at the unit level, without needing a
 * Postgres container.
 */
const MISSING_TABLE_PATTERN =
  /no such table|relation.*does not exist|table.*does(?: not|n[''']?t) exist/i
const UNIQUE_CONFLICT_PATTERN = /unique|duplicate|UNIQUE/i

/** The shape `drizzle-orm` throws: driver detail on `.cause`, never in `.message`. */
const drizzleQueryError = (sql: string, cause: Error): Error =>
  new Error(`Failed query: ${sql}\nparams: `, { cause })

describe('withCauseInMessage', () => {
  test("re-arms Better Auth's missing-table tolerance for a Postgres 42P01", () => {
    const driver = Object.assign(new Error('relation "auth.oauth_resource" does not exist'), {
      errno: '42P01',
    })
    const thrown = drizzleQueryError('select … from "auth"."oauth_resource"', driver)

    // As thrown, upstream's safety net cannot see the driver's words.
    expect(MISSING_TABLE_PATTERN.test(thrown.message)).toBe(false)

    const restored = withCauseInMessage(thrown)

    expect(MISSING_TABLE_PATTERN.test((restored as Error).message)).toBe(true)
  })

  test("re-arms Better Auth's concurrent-seed tolerance for a Postgres 23505 (DEC-099)", () => {
    const driver = Object.assign(
      new Error(
        'duplicate key value violates unique constraint "oauth_resource_identifier_unique"'
      ),
      { errno: '23505' }
    )
    const thrown = drizzleQueryError('insert into "auth"."oauth_resource"', driver)

    expect(UNIQUE_CONFLICT_PATTERN.test(thrown.message)).toBe(false)

    const restored = withCauseInMessage(thrown)

    expect(UNIQUE_CONFLICT_PATTERN.test((restored as Error).message)).toBe(true)
  })

  test('preserves the error identity, its cause, and the driver SQLSTATE callers read', () => {
    const driver = Object.assign(new Error('relation "x" does not exist'), { errno: '42P01' })
    const thrown = drizzleQueryError('select 1', driver)

    const restored = withCauseInMessage(thrown)

    // Augmented in place — replacing it would strip `.cause` and `errno`, which
    // the HTTP status mapping downstream reads off the driver error.
    expect(restored).toBe(thrown)
    expect((restored as Error).cause).toBe(driver)
    expect((driver as Error & { errno: string }).errno).toBe('42P01')
  })

  test('is idempotent — a second pass does not duplicate the cause', () => {
    const thrown = drizzleQueryError('select 1', new Error('relation "x" does not exist'))

    const once = (withCauseInMessage(thrown) as Error).message
    const twice = (withCauseInMessage(thrown) as Error).message

    expect(twice).toBe(once)
  })

  test('folds a DEPTH-3 chain, whatever the number of wrappers', () => {
    // With a depth-2 cap the driver's words would be dropped once one more
    // wrapper sits between drizzle and the driver, and NOTHING would fail: the
    // real chain is depth 1, so a cap stays invisible until a wrapper is added.
    const driver = new Error('relation "auth.oauth_resource" does not exist')
    const adapter = new Error('adapter layer', { cause: driver })
    const wrapper = new Error('wrapper layer', { cause: adapter })
    const thrown = new Error('Failed query: select 1', { cause: wrapper })

    const restored = withCauseInMessage(thrown) as Error

    expect(MISSING_TABLE_PATTERN.test(restored.message)).toBe(true)
    expect(restored.message).toContain('wrapper layer')
    expect(restored.message).toContain('adapter layer')
  })

  test('terminates on a cyclic cause chain instead of recursing forever', () => {
    const a: Error & { cause?: unknown } = new Error('outer')
    const b: Error & { cause?: unknown } = new Error('inner', { cause: a })
    a.cause = b // cycle: a -> b -> a

    const restored = withCauseInMessage(a) as Error

    expect(restored.message).toBe('outer\ninner')
  })

  test('does not repeat a message two wrappers happen to share', () => {
    const root = new Error('boom')
    const middle = new Error('boom', { cause: root })
    const thrown = new Error('outer', { cause: middle })

    expect((withCauseInMessage(thrown) as Error).message).toBe('outer\nboom')
  })

  test('folds a nested cause chain', () => {
    const root = new Error('no such table: auth_oauth_resource')
    const middle = new Error('adapter failed', { cause: root })
    const thrown = new Error('Failed query: select 1', { cause: middle })

    const restored = withCauseInMessage(thrown) as Error

    expect(restored.message).toContain('adapter failed')
    expect(MISSING_TABLE_PATTERN.test(restored.message)).toBe(true)
  })

  test('leaves an error with no cause untouched', () => {
    const thrown = new Error('plain failure')

    expect((withCauseInMessage(thrown) as Error).message).toBe('plain failure')
  })

  test('passes a non-Error through unchanged', () => {
    expect(withCauseInMessage('boom')).toBe('boom')
    expect(withCauseInMessage(undefined)).toBe(undefined)
  })
})
