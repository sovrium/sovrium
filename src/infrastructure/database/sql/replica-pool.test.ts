/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import * as replicaPool from './replica-health'
import { HEALTH_STATEMENT, replicaWithinLag } from './replica-health'
import * as replicaHealthCheck from './replica-health-check'
import * as replicaRouting from './replica-pool'

describe('replicaWithinLag', () => {
  test('a standby within the ceiling answers, one beyond it is left out', () => {
    expect(replicaWithinLag(1.2, 5)).toBe(true)
    expect(replicaWithinLag(5, 5)).toBe(true)
    expect(replicaWithinLag(5.01, 5)).toBe(false)
  })

  test('a replica reporting no lag (not a standby: pg_is_in_recovery() false) is taken as current', () => {
    expect(replicaWithinLag(null, 5)).toBe(true)
    expect(replicaWithinLag(undefined, 5)).toBe(true)
  })
})

/**
 * Contracts of the replica correction, read through the module's exports. The
 * end-to-end half needs a streaming standby in the harness (lag and health)
 * and is an end-to-end spec for the failures.
 */
type FailureAction = 'fall-back-and-leave-out' | 'fall-back' | 'raise'

const contract = <T>(name: string): T => {
  const exported: unknown = Reflect.get(replicaPool, name)
  if (typeof exported !== 'function') throw new TypeError(`replica-pool does not export ${name}`)
  return exported as T
}

describe('which replica failures fall back (replicaFailureAction)', () => {
  test("the replica's own failures fall back and leave it out", () => {
    const actionOf = contract<(cause: unknown) => FailureAction>('replicaFailureAction')
    // A connection that cannot open or was lost, a server shutting down,
    // a schema the replica does not hold yet.
    for (const code of ['08006', '08001', 'ECONNREFUSED', '57P01', '42P01', '42703', '42883']) {
      expect(actionOf({ code })).toBe('fall-back-and-leave-out')
    }
  })

  test('a read-only refusal or a recovery conflict falls back and keeps the replica', () => {
    const actionOf = contract<(cause: unknown) => FailureAction>('replicaFailureAction')
    expect(actionOf({ code: '25006' })).toBe('fall-back')
    expect(actionOf({ code: '40001' })).toBe('fall-back')
  })

  test('a read cut by the idle session timeout falls back and keeps the replica: it never ran', () => {
    const actionOf = contract<(cause: unknown) => FailureAction>('replicaFailureAction')
    expect(actionOf({ code: '57P05' })).toBe('fall-back')
    // As the driver reports a server's error: its own code, the SQLSTATE as errno.
    const cut = Object.assign(new Error('terminating connection due to idle-session timeout'), {
      code: 'ERR_POSTGRES_SERVER_ERROR',
      errno: '57P05',
    })
    expect(actionOf(cut)).toBe('fall-back')
  })

  test("any other error is the caller's answer, and keeps the replica", () => {
    const actionOf = contract<(cause: unknown) => FailureAction>('replicaFailureAction')
    // A division by zero, an invalid input, a statement timeout, a permission refused.
    for (const code of ['22012', '22P02', '57014', '42501']) {
      expect(actionOf({ code })).toBe('raise')
    }
  })
})

interface ProbeRow {
  readonly inRecovery: boolean
  readonly receiveLsn: string | null
  readonly replayLsn: string | null
  readonly receiverStreaming: boolean
  readonly secondsSinceReplay: number | null
}

describe('a replica health verdict (replicaHealthOf)', () => {
  test('a database not in recovery is current', () => {
    const healthOf = contract<(row: ProbeRow, maxLagSeconds: number) => boolean>('replicaHealthOf')
    expect(
      healthOf(
        {
          inRecovery: false,
          receiveLsn: null,
          replayLsn: null,
          receiverStreaming: false,
          secondsSinceReplay: null,
        },
        5
      )
    ).toBe(true)
  })

  test('a streaming standby that replayed all it received is current on a quiet primary', () => {
    const healthOf = contract<(row: ProbeRow, maxLagSeconds: number) => boolean>('replicaHealthOf')
    expect(
      healthOf(
        {
          inRecovery: true,
          receiveLsn: '0/3000148',
          replayLsn: '0/3000148',
          receiverStreaming: true,
          secondsSinceReplay: 600,
        },
        5
      )
    ).toBe(true)
  })

  test('a standby behind is judged by the age of its last replay', () => {
    const healthOf = contract<(row: ProbeRow, maxLagSeconds: number) => boolean>('replicaHealthOf')
    const behind = {
      inRecovery: true,
      receiveLsn: '0/3000300',
      replayLsn: '0/3000148',
      receiverStreaming: true,
    }
    expect(healthOf({ ...behind, secondsSinceReplay: 2 }, 5)).toBe(true)
    expect(healthOf({ ...behind, secondsSinceReplay: 9 }, 5)).toBe(false)
  })

  test('a standby reporting no replay at all is left out', () => {
    const healthOf = contract<(row: ProbeRow, maxLagSeconds: number) => boolean>('replicaHealthOf')
    expect(
      healthOf(
        {
          inRecovery: true,
          receiveLsn: null,
          replayLsn: null,
          receiverStreaming: false,
          secondsSinceReplay: null,
        },
        5
      )
    ).toBe(false)
  })
})

/**
 * A replica that stops answering without closing its connections: its reads
 * must not wait until the server's idle timeout cuts the request. The
 * end-to-end half needs a standby the harness can freeze (a paused container);
 * here the contract is read through the module's exports:
 * `readWithFallback(run, replica, primary, deadlineMs)` and
 * `probeReplica(replica, options, timeoutMs)`.
 */
interface FakeClient {
  readonly unsafe: (statement: string) => unknown
  readonly close: () => Promise<void>
}

interface SilentReplica {
  readonly position: number
  readonly url: string
  client: FakeClient | undefined
  down: boolean
  probed: boolean
  checkedAt: number
  probing: boolean
}

/** A driver query that never settles: what a frozen replica hands back. */
const neverAnswers = () => {
  const pending = new Promise<unknown>(() => undefined)
  return { then: pending.then.bind(pending), values: () => pending }
}

/** A replica in rotation whose connection stays open and answers nothing. */
const frozenReplica = (closed: { count: number }): SilentReplica => ({
  position: 1,
  url: 'postgresql://reader@replica-1.cornershop.example/catalog',
  client: {
    unsafe: neverAnswers,
    close: async () => {
      closed.count += 1
    },
  },
  down: false,
  probed: true,
  checkedAt: Date.now(),
  probing: false,
})

const routingContract = <T>(name: string): T => {
  const exported: unknown = Reflect.get(replicaRouting, name)
  if (typeof exported !== 'function') throw new TypeError(`replica-pool does not export ${name}`)
  return exported as T
}

/** `outcome`, or `'still waiting'` when it has not settled within `ms`. */
const within = <T>(outcome: PromiseLike<T>, ms: number): Promise<T | 'still waiting'> =>
  Promise.race([
    Promise.resolve(outcome),
    new Promise<'still waiting'>((resolve) => setTimeout(() => resolve('still waiting'), ms)),
  ])

describe('a replica that stops answering without closing', () => {
  test('a read it does not answer by the deadline is answered by the primary, and the replica is left out with its pool closed', async () => {
    const readWithFallback =
      routingContract<
        (
          run: (client: FakeClient) => unknown,
          replica: SilentReplica,
          primary: FakeClient,
          deadlineMs: number
        ) => PromiseLike<unknown>
      >('readWithFallback')
    const closed = { count: 0 }
    const replica = frozenReplica(closed)
    const primaryRows = [{ title: 'Copper kettle', price: 39 }]
    const primary: FakeClient = {
      unsafe: () => Promise.resolve(primaryRows),
      close: async () => undefined,
    }

    const answered = await within(
      readWithFallback(
        (client) => client.unsafe('select "title", "price" from "products"'),
        replica,
        primary,
        50
      ),
      1000
    )

    expect(answered).toEqual(primaryRows)
    expect(replica.down).toBe(true)
    expect(closed.count).toBe(1)
  })

  test('a probe it does not answer leaves it out and closes its pool, so the next probe opens a new one', async () => {
    const probeReplica =
      routingContract<
        (
          replica: SilentReplica,
          options: { readonly poolSize: number; readonly maxLagSeconds: number },
          timeoutMs: number
        ) => Promise<void>
      >('probeReplica')
    const closed = { count: 0 }
    const replica = frozenReplica(closed)

    expect(
      await within(probeReplica(replica, { poolSize: 2, maxLagSeconds: 5 }, 50), 1000)
    ).not.toBe('still waiting')

    expect(replica.down).toBe(true)
    expect(closed.count).toBe(1)
    expect(replica.client).toBeUndefined()
  })

  test('a replica that answers late is not the answer, and the primary answers the read once', async () => {
    const readWithFallback =
      routingContract<
        (
          run: (client: FakeClient) => unknown,
          replica: SilentReplica,
          primary: FakeClient,
          deadlineMs: number
        ) => PromiseLike<unknown>
      >('readWithFallback')
    const closed = { count: 0 }
    const late = {
      ...frozenReplica(closed),
      client: {
        unsafe: () =>
          new Promise((resolve) => setTimeout(() => resolve([{ title: 'Stale lantern' }]), 120)),
        close: async () => {
          closed.count += 1
        },
      },
    }
    const sent = { primary: 0 }
    const primary: FakeClient = {
      unsafe: () => {
        sent.primary += 1
        return Promise.resolve([{ title: 'Copper kettle' }])
      },
      close: async () => undefined,
    }

    const answered = await readWithFallback(
      (client) => client.unsafe('select 1'),
      late,
      primary,
      30
    )
    await new Promise((resolve) => setTimeout(resolve, 150))

    expect(answered).toEqual([{ title: 'Copper kettle' }])
    expect(sent.primary).toBe(1)
    expect(closed.count).toBe(1)
  })

  test('a replica that answers in time is the answer, and keeps its pool', async () => {
    const readWithFallback =
      routingContract<
        (
          run: (client: FakeClient) => unknown,
          replica: SilentReplica,
          primary: FakeClient,
          deadlineMs: number
        ) => PromiseLike<unknown>
      >('readWithFallback')
    const closed = { count: 0 }
    const answering = {
      ...frozenReplica(closed),
      client: {
        unsafe: () => Promise.resolve([{ title: 'Hand-thrown lantern' }]),
        close: async () => {
          closed.count += 1
        },
      },
    }
    const primary: FakeClient = {
      unsafe: () => Promise.reject(new Error('the primary is not asked')),
      close: async () => undefined,
    }

    const answered = await readWithFallback(
      (client) => client.unsafe('select 1'),
      answering,
      primary,
      1000
    )

    expect(answered).toEqual([{ title: 'Hand-thrown lantern' }])
    expect(answering.down).toBe(false)
    expect(closed.count).toBe(0)
  })
})

/**
 * A slow read is not a silent replica.
 * A read with no answer by the deadline asks whether its replica still
 * answers, on the pool the read was sent on: a replica that answers that
 * check within the bound is alive, keeps the read, stays in rotation and
 * keeps its pool; one that does not is left out and that pool alone is
 * closed. The end-to-end half needs a standby the harness can freeze.
 */
interface CheckedClient extends FakeClient {
  readonly reserve: () => Promise<FakeClient & { readonly release: () => void }>
}

/** What a current replica answers to the health statement (not in recovery). */
const CURRENT = [
  {
    in_recovery: false,
    receive_lsn: null,
    replay_lsn: null,
    receiver_streaming: false,
    seconds_since_replay: null,
    search_path: 'public',
    standard_conforming_strings: 'on',
  },
]

/** A replica that answers its health check at once and a report after `reportMs`. */
const busyReplicaClient = (
  reportRows: unknown,
  reportMs: number,
  closed: { count: number }
): CheckedClient => {
  const unsafe = (statement: string): unknown =>
    statement === HEALTH_STATEMENT
      ? Promise.resolve(CURRENT)
      : new Promise((resolve) => setTimeout(() => resolve(reportRows), reportMs))
  return {
    unsafe,
    close: async () => {
      closed.count += 1
    },
    reserve: async () => ({ unsafe, close: async () => undefined, release: () => undefined }),
  }
}

describe('a slow read on a replica that still answers', () => {
  test('is answered by the replica, never run again on the primary, and the replica keeps its place and its pool', async () => {
    const readWithFallback =
      routingContract<
        (
          run: (client: FakeClient) => unknown,
          replica: SilentReplica,
          primary: FakeClient,
          deadlineMs: number
        ) => PromiseLike<unknown>
      >('readWithFallback')
    const closed = { count: 0 }
    const report = [{ month: '2026-10', revenue: 18_240 }]
    const busy = { ...frozenReplica(closed), client: busyReplicaClient(report, 150, closed) }
    const sent = { primary: 0 }
    const primary: FakeClient = {
      unsafe: () => {
        sent.primary += 1
        return Promise.resolve([{ month: '2026-10', revenue: 18_240 }])
      },
      close: async () => undefined,
    }

    const answered = await within(
      readWithFallback(
        (client) => client.unsafe('select "month", sum("total") from "orders" group by 1'),
        busy,
        primary,
        30
      ),
      1000
    )

    // The primary is never asked to run the report a second time
    expect(sent.primary).toBe(0)
    expect(answered).toBe(report)
    expect(busy.down).toBe(false)
    expect(closed.count).toBe(0)
  })
})

describe('a late read timeout', () => {
  test('closes the pool the read was sent on, never a newer pool a probe has opened since', async () => {
    const readWithFallback =
      routingContract<
        (
          run: (client: FakeClient) => unknown,
          replica: SilentReplica,
          primary: FakeClient,
          deadlineMs: number
        ) => PromiseLike<unknown>
      >('readWithFallback')
    const closedOld = { count: 0 }
    const closedNew = { count: 0 }
    const replica = frozenReplica(closedOld)
    const reopened: FakeClient = {
      unsafe: () => Promise.resolve(CURRENT),
      close: async () => {
        closedNew.count += 1
      },
    }
    const primary: FakeClient = {
      unsafe: () => Promise.resolve([{ title: 'Copper kettle' }]),
      close: async () => undefined,
    }

    const read = readWithFallback(
      (client) => client.unsafe('select "title" from "products"'),
      replica,
      primary,
      60
    )
    // While the read waits, another read's timeout closed the old pool and a probe opened a new one.
    setTimeout(() => {
      replica.client = reopened
      replica.down = false
    }, 10)

    expect(await within(read, 1000)).toEqual([{ title: 'Copper kettle' }])
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(closedOld.count).toBe(1)
    expect(closedNew.count).toBe(0)
    expect(replica.client).toBe(reopened)
  })
})

/** A failure of the connection itself, as the driver reports a connection cut from outside. */
const connectionCut = (): Error =>
  Object.assign(new Error('Connection closed'), { code: 'ERR_POSTGRES_CONNECTION_CLOSED' })

/**
 * A pool whose kept connections answer the health statement as `answers`
 * says, in turn (the first reservation answers first), counting reservations
 * and the connections given back.
 */
const keptConnectionsPool = (answers: ReadonlyArray<() => Promise<unknown>>) => {
  const counted = { reserved: 0, released: 0 }
  const client: CheckedClient = {
    unsafe: () => Promise.reject(new Error('the pool itself is not asked')),
    close: async () => undefined,
    reserve: async () => {
      const answer = answers[counted.reserved] ?? (() => Promise.reject(connectionCut()))
      counted.reserved += 1
      return {
        unsafe: () => answer(),
        close: async () => undefined,
        release: () => {
          counted.released += 1
        },
      }
    },
  }
  return { client, counted }
}

type HealthCheck = (client: CheckedClient, maxLagSeconds: number) => Promise<boolean>

const healthCheckContract = (): HealthCheck => {
  const exported: unknown = Reflect.get(replicaHealthCheck, 'answersHealthCheck')
  if (typeof exported !== 'function') throw new TypeError('answersHealthCheck is not exported')
  return exported as HealthCheck
}

describe('a health check whose kept connection was cut from outside', () => {
  test('is asked again once, on a fresh connection, and the replica answers', async () => {
    const answersHealthCheck = healthCheckContract()
    const { client, counted } = keptConnectionsPool([
      () => Promise.reject(connectionCut()),
      () => Promise.resolve(CURRENT),
    ])

    expect(await answersHealthCheck(client, 5)).toBe(true)
    expect(counted.reserved).toBe(2)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(counted.released).toBe(1)
  })

  test('a second loss is the answer: no third connection is reserved', async () => {
    const answersHealthCheck = healthCheckContract()
    const { client, counted } = keptConnectionsPool([
      () => Promise.reject(connectionCut()),
      () => Promise.reject(connectionCut()),
    ])

    await expect(answersHealthCheck(client, 5)).rejects.toThrow('Connection closed')
    expect(counted.reserved).toBe(2)
  })

  test('any other failure is the answer at once, without another connection', async () => {
    const answersHealthCheck = healthCheckContract()
    const { client, counted } = keptConnectionsPool([
      () => Promise.reject(Object.assign(new Error('permission denied'), { code: '42501' })),
      () => Promise.resolve(CURRENT),
    ])

    await expect(answersHealthCheck(client, 5)).rejects.toThrow('permission denied')
    expect(counted.reserved).toBe(1)
  })

  test('a probe keeps the replica in rotation', async () => {
    const probeReplica =
      routingContract<
        (
          replica: SilentReplica,
          options: { readonly poolSize: number; readonly maxLagSeconds: number },
          timeoutMs: number
        ) => Promise<void>
      >('probeReplica')
    const closed = { count: 0 }
    const { client } = keptConnectionsPool([
      () => Promise.reject(connectionCut()),
      () => Promise.resolve(CURRENT),
    ])
    const replica = { ...frozenReplica(closed), client }

    await within(probeReplica(replica, { poolSize: 2, maxLagSeconds: 5 }, 1000), 2000)

    expect(replica.down).toBe(false)
    expect(replica.client).toBe(client)
  })
})

describe('the reads waiting on one replica', () => {
  test('share one health check in flight rather than each asking on the kept connection', async () => {
    const readWithFallback =
      routingContract<
        (
          run: (client: FakeClient) => unknown,
          replica: SilentReplica,
          primary: FakeClient,
          deadlineMs: number
        ) => PromiseLike<unknown>
      >('readWithFallback')
    const asked = { health: 0, primary: 0 }
    const report = [{ month: '2026-10', revenue: 18_240 }]
    const unsafe = (statement: string): unknown => {
      if (statement !== HEALTH_STATEMENT) {
        return new Promise((resolve) => setTimeout(() => resolve(report), 600))
      }
      asked.health += 1
      return new Promise((resolve) => setTimeout(() => resolve(CURRENT), 150))
    }
    const closed = { count: 0 }
    const client: CheckedClient = {
      unsafe,
      close: async () => {
        closed.count += 1
      },
      reserve: async () => ({ unsafe, close: async () => undefined, release: () => undefined }),
    }
    const busy = { ...frozenReplica(closed), client }
    const primary: FakeClient = {
      unsafe: () => {
        asked.primary += 1
        return Promise.resolve(report)
      },
      close: async () => undefined,
    }

    const reads = Array.from({ length: 10 }, () =>
      readWithFallback(
        (sent) => sent.unsafe('select "month", sum("total") from "orders" group by 1'),
        busy,
        primary,
        200
      )
    )
    const answered = await within(Promise.all(reads), 3000)

    expect(answered).toEqual(Array.from({ length: 10 }, () => report))
    // Ten reads past their deadline at once: one check, shared (two at most under load).
    expect(asked.health).toBeLessThanOrEqual(2)
    expect(asked.primary).toBe(0)
    expect(busy.down).toBe(false)
    expect(closed.count).toBe(0)
  })
})

describe('a late read timeout on a pool already replaced', () => {
  test('leaves the replica in rotation on its new pool', async () => {
    const readWithFallback =
      routingContract<
        (
          run: (client: FakeClient) => unknown,
          replica: SilentReplica,
          primary: FakeClient,
          deadlineMs: number
        ) => PromiseLike<unknown>
      >('readWithFallback')
    const replica = frozenReplica({ count: 0 })
    const reopened: FakeClient = {
      unsafe: () => Promise.resolve(CURRENT),
      close: async () => undefined,
    }
    const primary: FakeClient = {
      unsafe: () => Promise.resolve([{ title: 'Copper kettle' }]),
      close: async () => undefined,
    }

    const read = readWithFallback(
      (client) => client.unsafe('select "title" from "products"'),
      replica,
      primary,
      60
    )
    // A probe found the replica answering on a new pool while the read waited on the old one.
    setTimeout(() => {
      replica.client = reopened
      replica.down = false
    }, 10)

    expect(await within(read, 1000)).toEqual([{ title: 'Copper kettle' }])
    expect(replica.down).toBe(false)
    expect(replica.client).toBe(reopened)
  })
})

describe('a read with a fallback asked for its values', () => {
  test('is sent once, however often its values are asked for', async () => {
    const readWithFallback =
      routingContract<
        (
          run: (client: FakeClient) => { readonly values: () => PromiseLike<unknown> },
          replica: SilentReplica,
          primary: FakeClient,
          deadlineMs: number
        ) => { readonly values: () => PromiseLike<unknown> }
      >('readWithFallback')
    const sent = { count: 0 }
    const rows = [['Copper kettle', 39]]
    const replica = {
      ...frozenReplica({ count: 0 }),
      client: { unsafe: () => undefined, close: async () => undefined },
    }
    const primary: FakeClient = {
      unsafe: () => Promise.reject(new Error('the primary is not asked')),
      close: async () => undefined,
    }

    const read = readWithFallback(
      () => {
        sent.count += 1
        const answered = Promise.resolve(rows)
        return { then: answered.then.bind(answered), values: () => answered }
      },
      replica,
      primary,
      1000
    )

    expect(await read.values()).toBe(rows)
    expect(await read.values()).toBe(rows)
    expect(sent.count).toBe(1)
  })
})
