/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  forgetStaleUpgradeClaims,
  GUEST_UPGRADE_CLAIM_LIFETIME_MS,
  guestSessionStands,
  keepGuestAccount,
  makeGuestUpgrades,
  settleGuestUpgrade,
  type GuestSessionRead,
} from './guest-accounts'

const MINUTE = 60_000
const NOW = Date.UTC(2026, 10, 11, 12, 0, 0)

const session = (openedMinutesAgo: number, usedMinutesAgo: number): GuestSessionRead => ({
  userId: 'guest-1',
  token: 'guest-token',
  createdAt: new Date(NOW - openedMinutesAgo * MINUTE),
  updatedAt: new Date(NOW - usedMinutesAgo * MINUTE),
})

const noNewer = async (): Promise<boolean> => false
const aNewer = async (): Promise<boolean> => true

describe('the guest session that authorises an upgrade is judged by the session limits', () => {
  test('without limits, the session stands', async () => {
    expect(await guestSessionStands(undefined, session(10_000, 10_000), aNewer, NOW)).toBe(true)
  })

  test('past the idle timeout, it does not', async () => {
    const limits = { idleMs: 30 * MINUTE, single: false }
    expect(await guestSessionStands(limits, session(60, 31), noNewer, NOW)).toBe(false)
    expect(await guestSessionStands(limits, session(60, 5), noNewer, NOW)).toBe(true)
  })

  test('past the absolute timeout, it does not, however recently used', async () => {
    const limits = { absoluteMs: 60 * MINUTE, single: false }
    expect(await guestSessionStands(limits, session(61, 0), noNewer, NOW)).toBe(false)
  })

  test('with one session per account, a newer session of the account ends it', async () => {
    const limits = { single: true }
    expect(await guestSessionStands(limits, session(5, 1), aNewer, NOW)).toBe(false)
    expect(await guestSessionStands(limits, session(5, 1), noNewer, NOW)).toBe(true)
  })

  test('an impersonation is not ended by a newer session', async () => {
    const limits = { single: true }
    const impersonated = { ...session(5, 1), impersonatedBy: 'admin-1' }
    expect(await guestSessionStands(limits, impersonated, aNewer, NOW)).toBe(true)
  })
})

/** A store holding one guest row, its writes claimed by compare-and-set, and its sessions. */
const guestStore = () => {
  const row: Record<string, unknown> = {
    id: 'guest-1',
    isAnonymous: true,
    email: 'guest-x@guest.sovrium.invalid',
    scheduledErasureAt: null,
  }
  const opened = Date.now()
  const sessions = new Map([['guest-token', opened]])
  const writes = {
    update: async (query: {
      readonly where: readonly { readonly field: string; readonly value: unknown }[]
      readonly update: Readonly<Record<string, unknown>>
    }) => {
      // Let the other request reach its own write first: the two are interleaved.
      await Promise.resolve()
      // Compare-and-set: every clause must hold on the row as it is now.
      if (query.where.some((clause) => row[clause.field] !== clause.value)) return null
      Object.assign(row, query.update)
      return { ...row }
    },
  }
  const ctx = {
    context: {
      internalAdapter: {
        listSessions: async (userId: string) =>
          userId === row.id
            ? [...sessions].map(([token, at]) => ({ token, createdAt: new Date(at) }))
            : [],
        deleteSessions: async (tokens: string[]) => {
          for (const token of tokens) sessions.delete(token)
        },
      },
    },
  }
  return { row, sessions, writes, ctx }
}

describe('a guest the retention sweep has claimed', () => {
  test('is not upgraded: the write requires her unclaimed', async () => {
    const { row, writes } = guestStore()
    row['scheduledErasureAt'] = new Date(NOW)
    const upgrades = makeGuestUpgrades()
    upgrades.set('claim-a', { userId: 'guest-1', won: false, token: 'guest-token', at: NOW })
    await expect(
      keepGuestAccount(writes, upgrades, 'claim-a', { id: 'guest-1', isAnonymous: false })
    ).rejects.toThrow()
    expect(row['isAnonymous']).toBe(true)
    expect(upgrades.size).toBe(0)
  })
})

describe('two upgrades of one guest at once', () => {
  test('one wins; the other changes nothing and removes only its own claim', async () => {
    const { row, sessions, writes, ctx } = guestStore()
    const upgrades = makeGuestUpgrades()
    const at = Date.now()
    upgrades.set('claim-a', { userId: 'guest-1', won: false, token: 'guest-token', at })
    upgrades.set('claim-b', { userId: 'guest-1', won: false, token: 'guest-token', at })
    const recorded: string[] = []

    const [a, b] = await Promise.allSettled([
      keepGuestAccount(writes, upgrades, 'claim-a', {
        id: 'guest-1',
        email: 'maelle@boite-a-recettes.example',
        isAnonymous: false,
      }),
      keepGuestAccount(writes, upgrades, 'claim-b', {
        id: 'guest-1',
        email: 'quelquun@boite-a-recettes.example',
        isAnonymous: false,
      }),
    ])

    // The first write claimed the row; the second found it upgraded and failed.
    expect(a.status).toBe('fulfilled')
    expect(b.status).toBe('rejected')
    expect(row.email).toBe('maelle@boite-a-recettes.example')
    expect(row.isAnonymous).toBe(false)
    // The loser removed its own claim, and only it: the winner's is still there, won.
    expect(upgrades.has('claim-b')).toBe(false)
    expect(upgrades.get('claim-a')).toEqual({
      userId: 'guest-1',
      won: true,
      token: 'guest-token',
      at,
    })
    // The sign-up opens its own session after its write: it is kept.
    sessions.set('signed-up-token', Date.now() + MINUTE)

    // The winner settles: every session of the account ends, the upgrade is recorded once.
    const settled = await settleGuestUpgrade('guest-1', ctx, upgrades, {
      recordGuestAccountUpgrade: async (userId: string) => {
        recorded.push(userId)
      },
    })
    expect(settled).toBe(true)
    expect(recorded).toEqual(['guest-1'])
    expect(upgrades.size).toBe(0)
    // The old guest token is no session of the upgraded account.
    expect(sessions.has('guest-token')).toBe(false)
    expect(sessions.has('signed-up-token')).toBe(true)
  })

  test('a write that was not an upgrade settles nothing', async () => {
    const { ctx } = guestStore()
    const recorded: string[] = []
    const settled = await settleGuestUpgrade('someone-else', ctx, makeGuestUpgrades(), {
      recordGuestAccountUpgrade: async (userId: string) => {
        recorded.push(userId)
      },
    })
    expect(settled).toBe(false)
    expect(recorded).toEqual([])
  })
})

describe('the upgrade claims a sign-up never settled', () => {
  test('are forgotten once older than their lifetime, on the next claim', () => {
    const upgrades = makeGuestUpgrades()
    const claim = (userId: string, at: number) =>
      upgrades.set(userId, { userId, won: false, token: `t-${userId}`, at })
    claim('stale', NOW - GUEST_UPGRADE_CLAIM_LIFETIME_MS - 1)
    claim('recent', NOW - 1000)
    forgetStaleUpgradeClaims(upgrades, NOW)
    expect([...upgrades.keys()]).toEqual(['recent'])
  })
})
