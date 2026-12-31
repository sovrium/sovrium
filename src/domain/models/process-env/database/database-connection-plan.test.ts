/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import {
  describeDatabaseConnectionRefusal,
  describeWriteListenerOmission,
  describeWriteListenerUnavailable,
  planDatabaseConnections,
  writeListenerMinimum,
} from './database-connection-plan'

describe('planDatabaseConnections', () => {
  test('the default budget of 10 leaves 9 to the request pool when no listener is used', () => {
    expect(planDatabaseConnections({ poolMax: 10, listeners: 0 })).toEqual({
      ok: true,
      plan: { requestPool: 9, maintenance: 1, listeners: 0, writeListener: 0, replicaPool: 0 },
    })
  })

  test('each listener is taken out of the request pool, never added on top', () => {
    expect(planDatabaseConnections({ poolMax: 10, listeners: 2 })).toEqual({
      ok: true,
      plan: { requestPool: 7, maintenance: 1, listeners: 2, writeListener: 0, replicaPool: 0 },
    })
  })

  test('the parts always add up to the budget', () => {
    const cases = [2, 3, 4, 7, 10, 50].flatMap((poolMax) =>
      [0, 1, 2]
        .filter((listeners) => poolMax >= 2 + listeners)
        .map((listeners) => ({ poolMax, result: planDatabaseConnections({ poolMax, listeners }) }))
    )
    expect(cases.length).toBe(15)
    expect(
      cases.every(
        ({ poolMax, result }) =>
          result.ok &&
          result.plan.requestPool >= 1 &&
          result.plan.requestPool + result.plan.maintenance + result.plan.listeners === poolMax
      )
    ).toBe(true)
  })

  test('the minimum is 2 plus the listeners: one request connection and the maintenance slot', () => {
    expect(planDatabaseConnections({ poolMax: 2, listeners: 0 }).ok).toBe(true)
    expect(planDatabaseConnections({ poolMax: 1, listeners: 0 })).toEqual({
      ok: false,
      refusal: { poolMax: 1, minimum: 2, listeners: 0, replicas: 0 },
    })
    expect(planDatabaseConnections({ poolMax: 3, listeners: 2 })).toEqual({
      ok: false,
      refusal: { poolMax: 3, minimum: 4, listeners: 2, replicas: 0 },
    })
  })
})

test('planDatabaseConnections counts only whole connections of a fractional budget', () => {
  expect(planDatabaseConnections({ poolMax: 3.7, listeners: 0 })).toEqual({
    ok: true,
    plan: { requestPool: 2, maintenance: 1, listeners: 0, writeListener: 0, replicaPool: 0 },
  })
  expect(planDatabaseConnections({ poolMax: 2.5, listeners: 1 }).ok).toBe(false)
})

describe('describeDatabaseConnectionRefusal', () => {
  test('names the value, the minimum and what the connections are for', () => {
    const sentence = describeDatabaseConnectionRefusal({
      poolMax: 1,
      minimum: 2,
      listeners: 0,
      replicas: 0,
    })
    expect(sentence).toContain('DATABASE_POOL_MAX=1')
    expect(sentence).toContain('at least 2')
    expect(sentence).not.toContain('listener')
  })

  test('mentions the AI listeners when there are any', () => {
    expect(
      describeDatabaseConnectionRefusal({
        poolMax: 3,
        minimum: 4,
        listeners: 2,
        replicas: 0,
      })
    ).toContain('2 for the AI listeners')
  })
})

describe('planDatabaseConnections with read replicas', () => {
  test('the primary keeps half the budget, rounded up, and the replicas share the rest', () => {
    expect(planDatabaseConnections({ poolMax: 4, listeners: 0, replicas: 1 })).toEqual({
      ok: true,
      plan: { requestPool: 1, maintenance: 1, listeners: 0, writeListener: 0, replicaPool: 2 },
    })
    expect(planDatabaseConnections({ poolMax: 11, listeners: 0, replicas: 2 })).toEqual({
      ok: true,
      plan: { requestPool: 5, maintenance: 1, listeners: 0, writeListener: 0, replicaPool: 2 },
    })
  })

  test('never exceeds the budget, and leaves every replica at least two connections', () => {
    const cases = [3, 4, 5, 6, 9, 10, 17, 50].flatMap((poolMax) =>
      [0, 1, 2].flatMap((listeners) =>
        [1, 2, 3, 8]
          .filter((replicas) => poolMax >= 2 + listeners + 2 * replicas)
          .map((replicas) => ({
            poolMax,
            replicas,
            result: planDatabaseConnections({ poolMax, listeners, replicas }),
          }))
      )
    )
    expect(cases.length).toBeGreaterThan(20)
    expect(
      cases.every(
        ({ poolMax, replicas, result }) =>
          result.ok &&
          result.plan.requestPool >= 1 &&
          result.plan.replicaPool >= 2 &&
          result.plan.requestPool +
            result.plan.maintenance +
            result.plan.listeners +
            result.plan.replicaPool * replicas <=
            poolMax
      )
    ).toBe(true)
  })

  test('refuses a budget below the minimum plus two per replica, naming the minimum', () => {
    const planned = planDatabaseConnections({ poolMax: 7, listeners: 0, replicas: 3 })
    expect(planned).toEqual({
      ok: false,
      refusal: { poolMax: 7, minimum: 8, listeners: 0, replicas: 3 },
    })
    if (planned.ok) return
    const sentence = describeDatabaseConnectionRefusal(planned.refusal)
    expect(sentence).toContain('at least 8')
    expect(sentence).toContain('2 for each of its 3 read replicas')
  })
})

describe('planDatabaseConnections with the write listener', () => {
  test('the default budget of 10 holds it and leaves 8 to the request pool', () => {
    expect(planDatabaseConnections({ poolMax: 10, listeners: 0, writeListener: true })).toEqual({
      ok: true,
      plan: { requestPool: 8, maintenance: 1, listeners: 0, writeListener: 1, replicaPool: 0 },
    })
  })

  test('it opens from 3, and at 2 the server starts without it rather than being refused', () => {
    expect(planDatabaseConnections({ poolMax: 3, listeners: 0, writeListener: true })).toEqual({
      ok: true,
      plan: { requestPool: 1, maintenance: 1, listeners: 0, writeListener: 1, replicaPool: 0 },
    })
    expect(planDatabaseConnections({ poolMax: 2, listeners: 0, writeListener: true })).toEqual({
      ok: true,
      plan: { requestPool: 1, maintenance: 1, listeners: 0, writeListener: 0, replicaPool: 0 },
    })
  })

  test('the smallest accepted budget does not move: the refusal stays at 2 plus the AI listeners', () => {
    expect(planDatabaseConnections({ poolMax: 1, listeners: 0, writeListener: true })).toEqual({
      ok: false,
      refusal: { poolMax: 1, minimum: 2, listeners: 0, replicas: 0 },
    })
    expect(planDatabaseConnections({ poolMax: 3, listeners: 2, writeListener: true }).ok).toBe(
      false
    )
  })

  test('a command, which wants none, never takes the slot', () => {
    expect(planDatabaseConnections({ poolMax: 10, listeners: 0 })).toEqual({
      ok: true,
      plan: { requestPool: 9, maintenance: 1, listeners: 0, writeListener: 0, replicaPool: 0 },
    })
  })

  test('its room is 3 plus one per AI listener and two per replica', () => {
    expect(writeListenerMinimum(0, 0)).toBe(3)
    expect(writeListenerMinimum(2, 1)).toBe(7)
    expect(
      planDatabaseConnections({ poolMax: 6, listeners: 2, replicas: 1, writeListener: true })
    ).toMatchObject({ ok: true, plan: { writeListener: 0 } })
    expect(
      planDatabaseConnections({ poolMax: 7, listeners: 2, replicas: 1, writeListener: true })
    ).toMatchObject({ ok: true, plan: { writeListener: 1, requestPool: 1, replicaPool: 2 } })
  })

  test('whenever it opens, the request pool keeps one connection and the total holds', () => {
    const cases = [2, 3, 4, 5, 7, 9, 10, 17, 50].flatMap((poolMax) =>
      [0, 1, 2].flatMap((listeners) =>
        [0, 1, 2, 3]
          .filter((replicas) => poolMax >= 2 + listeners + 2 * replicas)
          .map((replicas) => ({
            poolMax,
            replicas,
            result: planDatabaseConnections({ poolMax, listeners, replicas, writeListener: true }),
          }))
      )
    )
    expect(cases.length).toBeGreaterThan(30)
    expect(
      cases.every(
        ({ poolMax, replicas, result }) =>
          result.ok &&
          result.plan.requestPool >= 1 &&
          (replicas === 0 || result.plan.replicaPool >= 2) &&
          result.plan.writeListener ===
            (poolMax >= writeListenerMinimum(result.plan.listeners, replicas) ? 1 : 0) &&
          result.plan.requestPool +
            result.plan.maintenance +
            result.plan.listeners +
            result.plan.writeListener +
            result.plan.replicaPool * replicas <=
            poolMax
      )
    ).toBe(true)
  })
})

describe('the write listener warnings', () => {
  test('without room, it names the value read and the one that would open the listener', () => {
    expect(describeWriteListenerOmission(2, 3)).toBe(
      'DATABASE_POOL_MAX=2 leaves no connection to hear what other processes write: this server reads every answer from the database. Set DATABASE_POOL_MAX to 3 or more to open it.'
    )
  })

  test('a listener that could not open gives the reason, never a connection string', () => {
    const sentence = describeWriteListenerUnavailable(
      'connect ECONNREFUSED to postgres://sovrium:s3cret@db.internal:5432/app'
    )
    expect(sentence).toBe(
      'The connection that hears what other processes write could not open (connect ECONNREFUSED to <url>): this server reads every answer from the database until it does.'
    )
    expect(sentence).not.toContain('s3cret')
  })

  test('a password holding @, : and /, or given as a key/value pair, never reaches the warning', () => {
    const sentences = [
      'failed at postgres://app:p@ss:w/rd@db.internal:5432/app?sslmode=require',
      'failed at "postgresql://app:p@ss:w/rd@db:5432/app"',
      'failed with host=db password=p@ss:w/rd user=app',
      "failed with host=db password='p@ss w/rd' user=app",
    ].map(describeWriteListenerUnavailable)
    sentences.forEach((sentence) => {
      expect(sentence).not.toContain('p@ss')
      expect(sentence).not.toContain('w/rd')
    })
  })
})
