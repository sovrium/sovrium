/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { isDatabaseUnreachable } from './unreachable-database-error'

describe('isDatabaseUnreachable', () => {
  test('recognises a real bun:sql refused connection (its message says only "Failed to connect")', async () => {
    const { SQL } = await import('bun')
    const thrown = await (async () => {
      try {
        // Loopback, no listener: fails immediately and touches no network.
        await new SQL('postgres://u:p@127.0.0.1:59999/nope')`select 1`
        return undefined
      } catch (error) {
        return error
      }
    })()

    expect(thrown).toBeInstanceOf(Error)
    // A heuristic over message fragments could never fire: the words
    // `econnrefused` / `enotfound` / `getaddrinfo` appear nowhere in it.
    expect((thrown as Error).message.toLowerCase()).not.toContain('econnrefused')
    expect(isDatabaseUnreachable(thrown)).toBe(true)
  })

  test('recognises a real bun:sqlite unopenable database file', () => {
    const thrown = (() => {
      try {
        new Database('/proc/nope/does-not-exist.db', { create: true }).query('select 1').get()
        return undefined
      } catch (error) {
        return error
      }
    })()

    expect(isDatabaseUnreachable(thrown)).toBe(true)
  })

  test('recognises SQLSTATE class 08 and 57P03 so a driver swap keeps the diagnostic', () => {
    expect(isDatabaseUnreachable(Object.assign(new Error('x'), { errno: '08006' }))).toBe(true)
    expect(isDatabaseUnreachable(Object.assign(new Error('x'), { code: '08001' }))).toBe(true)
    expect(isDatabaseUnreachable(Object.assign(new Error('x'), { errno: '57P03' }))).toBe(true)
  })

  test('finds the driver code through a drizzle wrapper chain', () => {
    const driver = Object.assign(new Error('Failed to connect'), {
      code: 'ERR_POSTGRES_CONNECTION_REFUSED',
    })
    expect(isDatabaseUnreachable(new Error('Failed query: select 1', { cause: driver }))).toBe(true)
  })

  test('is FALSE for a reachable database that refused the statement', () => {
    // 42501 permission denied — a GRANT problem, not a reachability problem. A
    // reading of the message by fragments would tell operators to set
    // DATABASE_URL for a database the CLI has just reached.
    const denied = Object.assign(new Error('permission denied for table "user"'), {
      errno: '42501',
    })
    expect(isDatabaseUnreachable(denied)).toBe(false)
    expect(
      isDatabaseUnreachable(new Error('Failed query: insert into "auth"."user"', { cause: denied }))
    ).toBe(false)

    // Neither is a missing table, a constraint conflict, or a plain error.
    expect(isDatabaseUnreachable(Object.assign(new Error('x'), { errno: '42P01' }))).toBe(false)
    expect(isDatabaseUnreachable(Object.assign(new Error('x'), { errno: '23505' }))).toBe(false)
    expect(isDatabaseUnreachable(new Error('boom'))).toBe(false)
    expect(isDatabaseUnreachable(undefined)).toBe(false)
  })
})
