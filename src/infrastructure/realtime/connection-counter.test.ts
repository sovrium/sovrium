/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, it, expect, beforeEach } from 'bun:test'
import { REALTIME_TRANSPORT_CONFIG } from '@/domain/models/api/realtime/realtime'
import {
  makeConnectionRegistry,
  SESSION_ENDED,
  type ConnectionRegistry,
} from './connection-counter'
import type { ConnectionRegistration } from '@/application/ports/services/live-connections'

type Recheck = Parameters<Extract<ConnectionRegistration, { accepted: true }>['bind']>[0]['recheck']

/** Register a connection that records whether it was closed, and with which code. */
const openConnection = (userId: string, recheck?: Recheck, sessionId = `${userId}-session`) => {
  const registration = registerConnection(userId, sessionId)
  if (!registration.accepted) throw new Error('connection refused')
  const state = { closed: 0, codes: [] as number[] }
  registration.bind({
    close: (cause) => {
      state.closed += 1
      state.codes.push(cause.code)
      registration.release()
    },
    ...(recheck === undefined ? {} : { recheck }),
  })
  return state
}

/** A session reader that finds every session alive. */
const allAlive = async (ids: readonly string[]) => new Set(ids)

/** A session reader that finds alive exactly `alive`. */
const onlyAlive =
  (...alive: readonly string[]) =>
  async () =>
    new Set(alive)

/** A fresh registry per test: the state is the hub's, never the module's. */
const state: { registry: ConnectionRegistry } = { registry: makeConnectionRegistry() }

beforeEach(() => {
  state.registry = makeConnectionRegistry()
})

const registerConnection: ConnectionRegistry['register'] = (...args) =>
  state.registry.register(...args)
const closeUserConnections: ConnectionRegistry['closeUser'] = (...args) =>
  state.registry.closeUser(...args)
const closeSessionConnections: ConnectionRegistry['closeSession'] = (sessionId) =>
  state.registry.closeSession(sessionId)
const recheckConnections: ConnectionRegistry['recheck'] = (reader) => state.registry.recheck(reader)
const getConnectionCount: ConnectionRegistry['count'] = (...args) => state.registry.count(...args)

describe('registerConnection — per-user concurrent connection cap', () => {
  it('accepts new connections until the configured cap is reached', () => {
    const limit = REALTIME_TRANSPORT_CONFIG.maxConnectionsPerUser
    for (let i = 0; i < limit; i += 1) {
      const result = registerConnection('user-1', 's')
      expect(result.accepted).toBe(true)
    }
    expect(getConnectionCount('user-1')).toBe(limit)
  })

  it('rejects the (cap+1)-th connection with the observed count and limit', () => {
    const limit = REALTIME_TRANSPORT_CONFIG.maxConnectionsPerUser
    for (let i = 0; i < limit; i += 1) {
      registerConnection('user-2', 's')
    }
    const overflow = registerConnection('user-2', 's')
    expect(overflow.accepted).toBe(false)
    if (!overflow.accepted) {
      expect(overflow.current).toBe(limit)
      expect(overflow.limit).toBe(limit)
    }
  })

  it('release() decrements the counter and lets a new connection through', () => {
    const limit = REALTIME_TRANSPORT_CONFIG.maxConnectionsPerUser
    const accepted: Array<{ readonly release: () => void }> = []
    for (let i = 0; i < limit; i += 1) {
      const result = registerConnection('user-3', 's')
      if (result.accepted) accepted.push(result)
    }
    expect(getConnectionCount('user-3')).toBe(limit)
    expect(registerConnection('user-3', 's').accepted).toBe(false)

    // Release one — a new connection should now be accepted.
    accepted[0]?.release()
    expect(getConnectionCount('user-3')).toBe(limit - 1)
    expect(registerConnection('user-3', 's').accepted).toBe(true)
  })

  it('release() is idempotent — double-call does not double-decrement', () => {
    const a = registerConnection('user-4', 's')
    const b = registerConnection('user-4', 's')
    expect(getConnectionCount('user-4')).toBe(2)
    if (a.accepted) {
      a.release()
      a.release() // intentionally double-released
    }
    expect(getConnectionCount('user-4')).toBe(1)
    if (b.accepted) b.release()
    expect(getConnectionCount('user-4')).toBe(0)
  })

  it('a presence stream counts against its own pool, not the subscriptions, and is still closed by every door', () => {
    const limit = REALTIME_TRANSPORT_CONFIG.maxConnectionsPerUser
    const capped = Array.from({ length: limit }, () => registerConnection('user-5', 'user-5-tab'))
    expect(capped.every((registration) => registration.accepted)).toBe(true)
    const presence = registerConnection('user-5', 'user-5-tab', { pool: 'presence' })
    expect(presence.accepted).toBe(true)
    expect(getConnectionCount('user-5')).toBe(limit)
    expect(getConnectionCount('user-5', 'presence')).toBe(1)
    expect(registerConnection('user-5', 'user-5-tab').accepted).toBe(false)
    const closes: string[] = []
    if (presence.accepted) presence.bind({ close: (cause) => closes.push(cause.reason) })
    expect(closeSessionConnections('user-5-tab')).toBe(1)
    expect(closes).toEqual(['session-ended'])
  })

  it('caps presence streams per user, and leaves another user’s presence pool alone', () => {
    const limit = REALTIME_TRANSPORT_CONFIG.maxConnectionsPerUser
    const streams = Array.from({ length: limit }, () =>
      registerConnection('user-6', 'user-6-tab', { pool: 'presence' })
    )
    expect(streams.every((registration) => registration.accepted)).toBe(true)
    const refused = registerConnection('user-6', 'user-6-tab', { pool: 'presence' })
    expect(refused).toEqual({ accepted: false, current: limit, limit })
    expect(registerConnection('user-7', 'user-7-tab', { pool: 'presence' }).accepted).toBe(true)
    // The subscription pool is untouched by a full presence pool.
    expect(registerConnection('user-6', 'user-6-tab').accepted).toBe(true)
    const [first] = streams
    if (first?.accepted) first.release()
    expect(registerConnection('user-6', 'user-6-tab', { pool: 'presence' }).accepted).toBe(true)
  })

  it('isolates counters per user', () => {
    const limit = REALTIME_TRANSPORT_CONFIG.maxConnectionsPerUser
    for (let i = 0; i < limit; i += 1) {
      registerConnection('user-A', 's')
    }
    // user-A is at cap; user-B is fresh.
    expect(registerConnection('user-A', 's').accepted).toBe(false)
    expect(registerConnection('user-B', 's').accepted).toBe(true)
  })
})

describe('closeUserConnections — a grant change closes every connection of that user', () => {
  it('runs the bound close of each of the user’s connections and no one else’s', () => {
    const first = openConnection('nadia')
    const second = openConnection('nadia')
    const other = openConnection('sami')

    expect(closeUserConnections('nadia')).toBe(2)
    expect([first.closed, second.closed, other.closed]).toEqual([1, 1, 0])
    expect(getConnectionCount('nadia')).toBe(0)
    expect(getConnectionCount('sami')).toBe(1)
  })

  it('leaves a connection still in its handshake (nothing bound yet) alone', () => {
    registerConnection('theo', 's')
    expect(closeUserConnections('theo')).toBe(0)
    expect(getConnectionCount('theo')).toBe(1)
  })

  it('keeps closing the others when one close throws', () => {
    const failing = registerConnection('alice', 's')
    if (!failing.accepted) throw new Error('connection refused')
    failing.bind({
      close: () => {
        throw new Error('socket already gone')
      },
    })
    const healthy = openConnection('alice')
    expect(closeUserConnections('alice')).toBe(1)
    expect(healthy.closed).toBe(1)
  })
})

describe('recheckConnections — the periodic grant re-check', () => {
  it('closes the connections whose grant no longer matches and keeps the others', async () => {
    const revoked = openConnection('alice', async () => false)
    const kept = openConnection('bruno', async () => true)
    const noRecheck = openConnection('carla')

    expect(await recheckConnections(allAlive)).toBe(1)
    expect([revoked.closed, kept.closed, noRecheck.closed]).toEqual([1, 0, 0])
  })

  it('closes a connection whose re-check cannot be answered', async () => {
    const faulty = openConnection('dora', async () => {
      throw new Error('grant store unreachable')
    })
    expect(await recheckConnections(allAlive)).toBe(1)
    expect(faulty.closed).toBe(1)
  })

  it('resolves a key shared by several connections once per sweep', async () => {
    let resolutions = 0
    const recheck = (sweep: { memo: <A>(key: string, compute: () => Promise<A>) => Promise<A> }) =>
      sweep.memo('grant:emma:tickets', async () => {
        resolutions += 1
        return true
      })
    openConnection('emma', recheck)
    openConnection('emma', recheck)
    openConnection('emma', recheck)

    await recheckConnections(allAlive)
    expect(resolutions).toBe(1)
    await recheckConnections(allAlive)
    expect(resolutions).toBe(2)
  })
})

describe('recheckConnections — a sweep bounds the re-checks it runs at once', () => {
  it('never runs more than a batch of re-checks concurrently, and still judges every one', async () => {
    const state = { running: 0, peak: 0, judged: 0 }
    const recheck = async () => {
      state.running += 1
      state.peak = Math.max(state.peak, state.running)
      await new Promise((resolve) => setTimeout(resolve, 1))
      state.running -= 1
      state.judged += 1
      return true
    }
    const users = Array.from({ length: 50 }, (_, index) => `sweep-user-${index}`)
    users.forEach((userId) => openConnection(userId, recheck))

    expect(await recheckConnections(allAlive)).toBe(0)
    expect(state.judged).toBe(50)
    expect(state.peak).toBeLessThanOrEqual(16)
    expect(state.peak).toBeGreaterThan(1)
  })
})

const GRANT_CHANGED_CODE = REALTIME_TRANSPORT_CONFIG.grantChangedCloseCode
const SESSION_ENDED_CODE = REALTIME_TRANSPORT_CONFIG.sessionEndedCloseCode

describe('closeSessionConnections — a session that ends closes only its own connections', () => {
  it('closes the connections opened with that session, with the session-ended code', () => {
    const laptop = openConnection('nadia', undefined, 'nadia-laptop')
    const laptopSecondTab = openConnection('nadia', undefined, 'nadia-laptop')
    const phone = openConnection('nadia', undefined, 'nadia-phone')

    expect(closeSessionConnections('nadia-laptop')).toBe(2)
    expect(laptop.codes).toEqual([SESSION_ENDED_CODE])
    expect(laptopSecondTab.codes).toEqual([SESSION_ENDED_CODE])
    expect(phone.closed).toBe(0)
    expect(getConnectionCount('nadia')).toBe(1)
  })

  it('closes nothing for a session with no connection', () => {
    openConnection('sami', undefined, 'sami-desk')
    expect(closeSessionConnections('someone-else')).toBe(0)
  })

  it('forgets a released connection', () => {
    const registration = registerConnection('lina', 'lina-desk')
    if (!registration.accepted) throw new Error('connection refused')
    const state = { closed: 0 }
    registration.bind({ close: () => (state.closed += 1) })
    registration.release()
    expect(closeSessionConnections('lina-desk')).toBe(0)
    expect(state.closed).toBe(0)
  })
})

describe('closing is idempotent — the first door to reach a connection decides its code', () => {
  it('a session end followed by a grant change closes once, with the session-ended code', () => {
    const registration = registerConnection('nadia', 'nadia-laptop')
    if (!registration.accepted) throw new Error('connection refused')
    const codes: number[] = []
    // Unlike `openConnection`, this transport does not release on close: its
    // socket is still closing when the second door arrives.
    registration.bind({ close: (cause) => codes.push(cause.code) })

    expect(closeSessionConnections('nadia-laptop')).toBe(1)
    expect(closeUserConnections('nadia')).toBe(0)
    expect(codes).toEqual([SESSION_ENDED_CODE])
  })

  it('a grant change closes with the grant-changed code by default', () => {
    const connection = openConnection('bruno')
    expect(closeUserConnections('bruno')).toBe(1)
    expect(connection.codes).toEqual([GRANT_CHANGED_CODE])
  })

  it('a door that ends every session of the account can say so', () => {
    const connection = openConnection('carla')
    expect(closeUserConnections('carla', SESSION_ENDED)).toBe(1)
    expect(connection.codes).toEqual([SESSION_ENDED_CODE])
  })
})

describe('recheckConnections — the session is judged before the grant', () => {
  it('closes a dead session with the session-ended code without resolving its grant', async () => {
    let resolved = 0
    const recheck = async () => {
      resolved += 1
      return true
    }
    const expired = openConnection('nadia', recheck, 'nadia-expired')
    const living = openConnection('nadia', recheck, 'nadia-living')

    const closed = await recheckConnections(async () => new Set(['nadia-living']))

    expect(closed).toBe(1)
    expect(expired.codes).toEqual([SESSION_ENDED_CODE])
    expect(living.closed).toBe(0)
    expect(resolved).toBe(1)
  })

  it('closes a living session whose grant changed with the grant-changed code', async () => {
    const connection = openConnection('sami', async () => false, 'sami-desk')
    expect(await recheckConnections(allAlive)).toBe(1)
    expect(connection.codes).toEqual([GRANT_CHANGED_CODE])
  })

  it('closes with the grant-changed code when the session read fails, resolving no grant', async () => {
    let resolved = 0
    const connection = openConnection(
      'dora',
      async () => {
        resolved += 1
        return true
      },
      'dora-desk'
    )
    const closed = await recheckConnections(async () => {
      throw new Error('database unreachable')
    })
    expect(closed).toBe(1)
    expect(connection.codes).toEqual([GRANT_CHANGED_CODE])
    expect(resolved).toBe(0)
  })

  it('reads the sessions once per batch, and a session shared across batches once per sweep', async () => {
    const reads: (readonly string[])[] = []
    const reader = async (ids: readonly string[]) => {
      reads.push(ids)
      return new Set(ids)
    }
    // 20 connections: 16 in the first batch, 4 in the second. Every one of the
    // second batch shares the session of a first-batch connection.
    Array.from({ length: 16 }, (_, index) =>
      openConnection(`batch-user-${index}`, async () => true, `batch-session-${index % 8}`)
    )
    Array.from({ length: 4 }, (_, index) =>
      openConnection(`late-user-${index}`, async () => true, `batch-session-${index}`)
    )

    expect(await recheckConnections(reader)).toBe(0)
    expect(reads).toHaveLength(1)
    expect([...(reads[0] ?? [])].toSorted()).toEqual(
      Array.from({ length: 8 }, (_, index) => `batch-session-${index}`).toSorted()
    )
  })

  it('under session limits, judges a connection with no re-check of its own by its session alone', async () => {
    const living = openConnection('emma')
    const ended = openConnection('noah')
    expect(await state.registry.recheck(onlyAlive('emma-session'), { everyConnection: true })).toBe(
      1
    )
    expect(living.closed).toBe(0)
    expect(ended.codes).toEqual([REALTIME_TRANSPORT_CONFIG.sessionEndedCloseCode])
  })

  it('without session limits, leaves a connection with no re-check of its own alone', async () => {
    let reads = 0
    // A presence stream or the app connection opened with an API key: its
    // "session" is the key's id, which no session row answers.
    const keyHeld = openConnection('emma', undefined, 'key-id')
    const closed = await recheckConnections(async () => {
      reads += 1
      return new Set<string>()
    })
    expect(closed).toBe(0)
    expect(keyHeld.closed).toBe(0)
    expect(reads).toBe(0)
  })

  it('under session limits, leaves a signed-out visitor alone: she holds no session to end', async () => {
    let reads = 0
    // The visitor's synthetic principal carries no session id at all.
    const registration = registerConnection('guest', undefined as unknown as string)
    if (!registration.accepted) throw new Error('connection refused')
    const visitor = { closed: 0 }
    registration.bind({
      close: () => {
        visitor.closed += 1
      },
    })
    const closed = await state.registry.recheck(
      async () => {
        reads += 1
        return new Set<string>()
      },
      { everyConnection: true }
    )
    expect(closed).toBe(0)
    expect(visitor.closed).toBe(0)
    expect(reads).toBe(0)
  })

  it('under session limits, keeps a stream held through a live API key open', async () => {
    const keyHeld = openConnection('emma', undefined, 'key-id')
    const subscription = openConnection('emma', async () => true, 'key-id')
    // The liveness reader answers a live key's id as alive.
    expect(await state.registry.recheck(onlyAlive('key-id'), { everyConnection: true })).toBe(0)
    expect(keyHeld.closed).toBe(0)
    expect(subscription.closed).toBe(0)
  })

  it('under session limits, closes the streams of a timed-out session', async () => {
    const presence = openConnection('noah', undefined, 'noah-timed-out')
    const subscription = openConnection('noah', async () => true, 'noah-timed-out')
    // A timed-out session is not answered as alive.
    expect(await state.registry.recheck(onlyAlive(), { everyConnection: true })).toBe(2)
    expect(presence.codes).toEqual([SESSION_ENDED_CODE])
    expect(subscription.codes).toEqual([SESSION_ENDED_CODE])
  })

  it('asks nothing when no connection is open', async () => {
    let reads = 0
    await recheckConnections(async (ids) => {
      reads += 1
      return new Set(ids)
    })
    expect(reads).toBe(0)
  })
})
