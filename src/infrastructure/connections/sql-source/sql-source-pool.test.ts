/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { makeSourcePool, type PoolDialer } from './sql-source-pool'
import type { ResolvedSqlConnection } from './sql-source-connection'

const connection = {
  name: 'ops-db',
  host: 'db.example',
  port: 5432,
  database: 'operations',
  username: 'reader',
  password: 'kept-out-of-the-test',
  tls: 'verify-full',
  poolMax: 1,
  idleTimeoutSeconds: 30,
  statementBoundMs: 10_000,
} as unknown as ResolvedSqlConnection

/** A statement the fake answers: never, or with no row. */
interface FakeQuery {
  readonly cancel: () => void
  readonly then: Promise<readonly unknown[]>['then']
}

/** A fake client recording what the pool asks of it. */
const fakeClient = (options: { readonly hang?: (text: string) => boolean } = {}) => {
  const seen = { reserved: 0, cancelled: 0, closed: 0, released: 0 }
  const statement = (text: string): FakeQuery => {
    const hangs = options.hang?.(text) === true
    const control: { reject: (reason: Error) => void } = { reject: () => undefined }
    const answer = hangs
      ? new Promise<readonly unknown[]>((_resolve, reject) => {
          control.reject = reject
        })
      : Promise.resolve([])
    const cancel = () => {
      seen.cancelled += 1
      // As the driver does: a cancelled statement rejects.
      control.reject(new Error('canceling statement due to user request'))
    }
    return { cancel, then: answer.then.bind(answer) }
  }
  const reserved = {
    unsafe: (text: string) => {
      const query = statement(text)
      return { ...query, values: () => query }
    },
    release: async () => void (seen.released += 1),
    close: async () => void (seen.closed += 1),
  }
  const client = {
    reserve: async () => {
      seen.reserved += 1
      return reserved
    },
    unsafe: () => Promise.resolve([]),
    close: async () => undefined,
  }
  return { client, seen }
}

const dialerOf = (client: unknown, builds: { count: number }): PoolDialer => ({
  judge: async () => {
    builds.count += 1
    await Bun.sleep(10)
    return { kind: 'address', address: '203.0.113.7' } as never
  },
  open: () => client as never,
})

const quiet = { warn: () => undefined, info: () => undefined }

const read = {
  table: 'customers',
  operation: 'list',
  readOnly: true,
  work: async (execute: (statement: { text: string; params: readonly unknown[] }) => unknown) =>
    execute({ text: 'SELECT 1', params: [] }),
}

describe('the source pool', () => {
  test('concurrent requests that find no client build one between them', async () => {
    const { client } = fakeClient()
    const builds = { count: 0 }
    const pool = makeSourcePool(connection, [], quiet, dialerOf(client, builds))
    await Promise.all(Array.from({ length: 5 }, () => pool.run(read)))
    expect(builds.count).toBe(1)
  })

  test('a request whose caller goes away cancels its statement and discards the connection', async () => {
    const { client, seen } = fakeClient({ hang: (text) => text === 'SELECT 1' })
    const pool = makeSourcePool(connection, [], quiet, dialerOf(client, { count: 0 }))
    const caller = new AbortController()
    const running = pool.run(read, caller.signal)
    await Bun.sleep(50)
    const releasedBefore = seen.released
    caller.abort()
    await Promise.race([running, Bun.sleep(1000)])
    expect(seen.cancelled).toBeGreaterThan(0)
    expect(seen.closed).toBeGreaterThan(0)
    expect(seen.released).toBe(releasedBefore)
  })

  test('a request that cannot wait any longer is answered unavailable, the source still served', async () => {
    const hung = { left: 1 }
    const { client } = fakeClient({
      hang: (text) => text === 'SELECT 1' && hung.left-- > 0,
    })
    const pool = makeSourcePool(connection, [], quiet, dialerOf(client, { count: 0 }))
    const holder = new AbortController()
    const held = pool.run(read, holder.signal)
    await Bun.sleep(20)
    const waiter = new AbortController()
    const waiting = pool.run(read, waiter.signal)
    waiter.abort()
    expect(((await waiting) as { _tag?: string })._tag).toBe('SourceUnavailable')
    holder.abort()
    await held
    expect(await pool.run(read)).toEqual([])
  })
})
