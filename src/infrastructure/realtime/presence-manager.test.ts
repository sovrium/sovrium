/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, it, expect } from 'bun:test'
import { PRESENCE_ORGANIZATION } from '@/domain/models/app/auth/organization-presence-service'
import { addChannelListener } from './channel-manager'
import { installRealtimeHub } from './current-realtime-hub'
import { joinPresence, makePresenceRegistry, presenceChannel } from './presence-manager'
import { makeRealtimeHubState } from './realtime-hub-live'
import type { RealtimePresenceEntry } from '@/domain/models/api/realtime/realtime'

const makeEntry = (id: string, pagePath: string): RealtimePresenceEntry => ({
  id,
  name: `user-${id}`,
  pagePath,
  joinedAt: '2026-01-01T00:00:00.000Z',
})

/** Each test runs against its own server hub, as each server boot does. */
const hub: { uninstall: () => void } = { uninstall: () => undefined }

beforeEach(() => {
  hub.uninstall = installRealtimeHub(makeRealtimeHubState())
})

afterEach(() => {
  hub.uninstall()
})

describe('presenceChannel — multi-tenant key namespacing', () => {
  it('encodes both the appId and the pagePath in the channel key', () => {
    expect(presenceChannel('app-a', '/tasks')).toBe('app:app-a:presence:/tasks')
    expect(presenceChannel('app-b', '/tasks')).toBe('app:app-b:presence:/tasks')
  })

  it('produces distinct channel keys for two apps sharing a page path', () => {
    expect(presenceChannel('app-a', '/projects')).not.toBe(presenceChannel('app-b', '/projects'))
  })
})

describe('joinPresence / leave — cross-tenant isolation', () => {
  it('does not deliver app-A join/leave events to app-B subscribers on the same pagePath', () => {
    // GIVEN: Two apps subscribe to presence on the same page path `/tasks`.
    const appAEvents: Array<Record<string, unknown>> = []
    const appBEvents: Array<Record<string, unknown>> = []
    const unsubA = addChannelListener(presenceChannel('app-a', '/tasks'), (event) =>
      appAEvents.push(event)
    )
    const unsubB = addChannelListener(presenceChannel('app-b', '/tasks'), (event) =>
      appBEvents.push(event)
    )

    try {
      // WHEN: A user joins app-A's `/tasks` presence channel.
      const memberA = joinPresence({
        appId: 'app-a',
        connectionId: 'conn-a-1',
        pagePath: '/tasks',
        entry: makeEntry('user-a', '/tasks'),
      })
      const snapshotA = memberA.snapshot

      // THEN: Only app-A's subscriber observes the join; app-B sees nothing.
      // The snapshot the joining user receives contains app-A's entries only.
      expect(snapshotA).toHaveLength(1)
      expect(snapshotA[0]?.id).toBe('user-a')
      expect(appAEvents).toHaveLength(1)
      expect(appAEvents[0]?.['type']).toBe('join')
      expect(appBEvents).toHaveLength(0)

      // AND: A join on app-B's `/tasks` is invisible to app-A.
      const snapshotB = joinPresence({
        appId: 'app-b',
        connectionId: 'conn-b-1',
        pagePath: '/tasks',
        entry: makeEntry('user-b', '/tasks'),
      }).snapshot
      expect(snapshotB).toHaveLength(1)
      expect(snapshotB[0]?.id).toBe('user-b')
      expect(appAEvents).toHaveLength(1) // still only the app-A join
      expect(appBEvents).toHaveLength(1)
      expect(appBEvents[0]?.['type']).toBe('join')

      // AND: A leave on app-A's channel does not surface to app-B.
      memberA.leave()
      expect(appAEvents).toHaveLength(2)
      expect(appAEvents[1]?.['type']).toBe('leave')
      expect(appBEvents).toHaveLength(1)
    } finally {
      unsubA()
      unsubB()
    }
  })
})

describe('reapStale — the entries of connections that stopped answering', () => {
  it('reaps an entry last seen before the window and broadcasts its leave', () => {
    const published: Array<{ channel: string; event: Readonly<Record<string, unknown>> }> = []
    const registry = makePresenceRegistry(
      { publish: (channel, event) => published.push({ channel, event }) },
      50
    )
    const member = registry.join({
      appId: 'app-a',
      connectionId: 'conn-1',
      pagePath: '/a:b',
      entry: makeEntry('user-a', '/a:b'),
    })
    expect(registry.reapStale(Date.now() - 1000, 0)).toBe(0)
    expect(registry.reapStale(Date.now() + 1000, 0)).toBe(1)
    expect(published.at(-1)).toEqual({
      channel: presenceChannel('app-a', '/a:b'),
      event: { type: 'leave', userId: 'user-a', pagePath: '/a:b' },
    })
    // Already gone: leaving after the reap broadcasts nothing more.
    member.leave()
    expect(published).toHaveLength(2)
  })
})

describe('watch — looking at a page without being shown on it', () => {
  it('answers who is there, registers nobody and broadcasts nothing', () => {
    const published: Array<{ channel: string; event: Readonly<Record<string, unknown>> }> = []
    const registry = makePresenceRegistry(
      { publish: (channel, event) => published.push({ channel, event }) },
      50
    )
    registry.join({
      appId: 'app-a',
      connectionId: 'conn-1',
      pagePath: '/board',
      entry: makeEntry('pablo', '/board'),
    })
    const watcher = registry.watch({ appId: 'app-a', pagePath: '/board' })
    expect(watcher.snapshot.map((entry) => entry.id)).toEqual(['pablo'])
    expect(published).toHaveLength(1)
    watcher.touch()
    watcher.leave()
    expect(published).toHaveLength(1)
    // A later joiner's snapshot still lists only the people who joined.
    const next = registry.join({
      appId: 'app-a',
      connectionId: 'conn-2',
      pagePath: '/board',
      entry: makeEntry('lena', '/board'),
    })
    expect(next.snapshot.map((entry) => entry.id)).toEqual(['pablo', 'lena'])
  })

  it('answers an empty page as nobody', () => {
    const registry = makePresenceRegistry({ publish: () => undefined }, 50)
    expect(registry.watch({ appId: 'app-a', pagePath: '/empty' }).snapshot).toEqual([])
  })
})

const entryOf = (id: string, organization: string) => ({
  ...makeEntry(id, '/board'),
  [PRESENCE_ORGANIZATION]: organization,
})

const boardWith = (cap: number) => {
  const published: Array<Readonly<Record<string | symbol, unknown>>> = []
  const registry = makePresenceRegistry({ publish: (_, event) => published.push(event) }, cap)
  const join = (id: string, organization: string) =>
    registry.join({
      appId: 'app-a',
      connectionId: `conn-${id}`,
      pagePath: '/board',
      entry: entryOf(id, organization),
    })
  return { published, join }
}

describe('entries of several organisations on one page', () => {
  it('carries the organisation on each join and leave, and never serialises it', () => {
    const { published, join } = boardWith(50)
    join('lena', 'first').leave()
    expect(published.map((event) => event[PRESENCE_ORGANIZATION])).toEqual(['first', 'first'])
    expect(JSON.stringify(published)).not.toContain('first')
  })

  it('makes room among the entries of the joining one, never among those of another', () => {
    const { join } = boardWith(1)
    join('lena', 'first')
    join('pablo', 'second')
    expect(join('ines', 'second').snapshot.map(({ id }) => id)).toEqual(['lena', 'ines'])
  })
})
