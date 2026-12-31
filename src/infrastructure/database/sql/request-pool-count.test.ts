/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { withDbQueryCount } from '@/infrastructure/telemetry/db-query-counter'
import { countInFlight } from './request-pool-count'
import {
  abandonableStatement,
  closeStatementScope,
  openStatementScope,
  runInStatementScope,
} from './statement-abandonment'
import type { SQL } from 'bun'

/** A driver pool that records what it was sent, each statement answered when `answer` is called. */
const fakePool = (name: string) => {
  const sent: string[] = []
  const pending: Array<() => void> = []
  const query = (text: string) => {
    sent.push(text)
    const answered = new Promise<unknown>((resolve) => pending.push(() => resolve([name])))
    return { then: answered.then.bind(answered), values: () => answered, cancel: () => undefined }
  }
  const tagged = (strings: TemplateStringsArray) => query(strings.join('$'))
  const client = Object.assign(tagged, {
    unsafe: (text: string) => query(text),
    begin: async (...args: unknown[]) => {
      sent.push(`BEGIN ${typeof args[0] === 'string' ? args[0] : ''}`.trim())
      const body = args.findLast((arg) => typeof arg === 'function') as () => Promise<unknown>
      return body()
    },
    options: { name },
  }) as unknown as SQL
  return { client, sent, answerAll: () => pending.splice(0).forEach((answer) => answer()) }
}

/** Await a statement now: its `then` is called on the spot, as drizzle's `await` does. */
const sendNow = (statement: PromiseLike<unknown>): Promise<unknown> =>
  new Promise((resolve, reject) => void statement.then(resolve, reject))

describe('the statements in flight on a pool', () => {
  test('a statement counts from when it is sent until it has answered', async () => {
    const pool = fakePool('requests')
    const counted = countInFlight(pool.client)
    const first = counted.client.unsafe('SELECT 1')
    expect(counted.inFlight()).toBe(0)
    const answered = sendNow(first)
    const second = sendNow(counted.client`SELECT ${2}`)
    expect(counted.inFlight()).toBe(2)
    pool.answerAll()
    await Promise.all([answered, second])
    expect(counted.inFlight()).toBe(0)
  })

  test('a connection kept by reserve counts until it is released, once', async () => {
    const released = { count: 0 }
    const pool = Object.assign(() => undefined, {
      reserve: () =>
        Promise.resolve({
          release: () => {
            released.count += 1
          },
        }),
    }) as unknown as SQL
    const counted = countInFlight(pool)
    const kept = counted.client.reserve()
    expect(counted.inFlight()).toBe(1)
    const connection = await kept
    expect(counted.inFlight()).toBe(1)
    connection.release()
    connection.release()
    expect(counted.inFlight()).toBe(0)
    expect(released.count).toBe(2)
  })

  test('a transaction counts from its begin until it has ended', async () => {
    const pool = fakePool('requests')
    const counted = countInFlight(pool.client)
    const release: { end?: () => void } = {}
    const open = counted.client.begin(
      () => new Promise<void>((resolve) => (release.end = () => resolve()))
    )
    expect(counted.inFlight()).toBe(1)
    release.end?.()
    await open
    expect(counted.inFlight()).toBe(0)
  })

  test('a driver that throws as it builds a statement throws nothing at the caller: the statement refuses, nothing stays open', async () => {
    const throwing = Object.assign(
      () => {
        throw new Error('the driver refused the statement')
      },
      {
        unsafe: () => {
          throw new Error('the driver refused the statement')
        },
      }
    ) as unknown as SQL
    const counted = countInFlight(throwing)
    const scope = openStatementScope({ readRequest: true, deadlineStops: true })
    const { value, dbMs } = await withDbQueryCount(() =>
      runInStatementScope(scope, async () => {
        const refused = await sendNow(
          abandonableStatement('SELECT 1', () => counted.client.unsafe('SELECT 1'))()
        ).catch((cause: unknown) => cause)
        const tagged = await sendNow(counted.client`SELECT ${1}`).catch((cause: unknown) => cause)
        const later = abandonableStatement('SELECT 2', () => {
          const answered = Bun.sleep(20).then(() => 'answered')
          return { then: answered.then.bind(answered), values: () => answered }
        })
        return { refused, tagged, answer: await sendNow(later()) }
      })
    )
    closeStatementScope(scope)
    expect(value.refused).toBeInstanceOf(Error)
    expect(value.tagged).toBeInstanceOf(Error)
    expect(value.answer).toBe('answered')
    expect(counted.inFlight()).toBe(0)
    // Had the refused statement stayed open, the request's database time would never close.
    expect(dbMs).toBeGreaterThan(0)
  })

  test('a driver that throws as it sends leaves nothing counted', async () => {
    const throwing = Object.assign(() => undefined, {
      unsafe: () => ({
        then: () => {
          throw new Error('the driver refused the statement')
        },
        values: () => {
          throw new Error('the driver refused the statement')
        },
      }),
    }) as unknown as SQL
    const counted = countInFlight(throwing)
    const rows = await Promise.resolve(counted.client.unsafe('SELECT 1')).catch((e: unknown) => e)
    const values = await Promise.resolve(counted.client.unsafe('SELECT 1').values()).catch(
      (e: unknown) => e
    )
    expect(rows).toBeInstanceOf(Error)
    expect(values).toBeInstanceOf(Error)
    expect(counted.inFlight()).toBe(0)
  })
})
