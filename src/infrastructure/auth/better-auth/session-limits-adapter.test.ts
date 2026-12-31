/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { makeDesktopSessionLedger } from './desktop-session-ledger'
import { withSessionLimits } from './session-limits-adapter'
import type { buildAuthDatabaseAdapter } from './auth-drizzle-adapter'

type Factory = ReturnType<typeof buildAuthDatabaseAdapter>

const NOW = Date.parse('2026-11-11T12:00:00Z')
const ago = (minutes: number) => new Date(NOW - minutes * 60_000)

const row = (id: string, opened: number, used: number, extra: Record<string, unknown> = {}) => ({
  id,
  token: `token-${id}`,
  userId: 'claire',
  createdAt: ago(opened),
  updatedAt: ago(used),
  expiresAt: new Date(NOW + 86_400_000),
  impersonatedBy: null,
  ...extra,
})

/** Every list read the adapter was asked, newest last. */
const asked: { model: string; where: unknown[]; limit?: number }[] = []

/** Whether `candidate` holds one clause, as the library's adapter reads it. */
const holds =
  (candidate: object) =>
  ({ field, value, operator }: { field: string; value: unknown; operator?: string }) => {
    const held = (candidate as Record<string, unknown>)[field]
    if (operator === 'gt') return (held as Date) > (value as Date)
    if (operator === 'ne') return held !== null && held !== undefined && held !== value
    return value === null ? held === null || held === undefined : held === value
  }

/**
 * An adapter holding `rows`, answering a session read by token and a filtered
 * list: the AND clauses, then the OR group.
 */
const factoryOver = (rows: readonly ReturnType<typeof row>[]): Factory =>
  (() => ({
    findOne: async (query: { where: { field: string; value: unknown }[] }) =>
      rows.find((candidate) => candidate.token === query.where[0]?.value) ?? null,
    findMany: async (query: {
      model: string
      where: { field: string; value: unknown; operator?: string; connector?: 'AND' | 'OR' }[]
      limit?: number
    }) => {
      asked.push(query)
      if (query.model !== 'session') return [{ model: query.model }]
      const anyOf = query.where.filter((clause) => clause.connector === 'OR')
      const matches = rows.filter(
        (candidate) =>
          query.where.filter((clause) => clause.connector !== 'OR').every(holds(candidate)) &&
          (anyOf.length === 0 || anyOf.some(holds(candidate)))
      )
      return matches.slice(0, query.limit ?? matches.length)
    },
    count: async () => rows.length,
  })) as unknown as Factory

const read = async (factory: Factory, token: string) => {
  const adapter = factory({} as never) as unknown as {
    findOne: (query: unknown) => Promise<{ expiresAt: Date } | null>
  }
  return adapter.findOne({ model: 'session', where: [{ field: 'token', value: token }] })
}

describe('withSessionLimits', () => {
  test('without limits an ordinary session reads as stored, however long ago it was used', async () => {
    const factory = withSessionLimits(factoryOver([row('old', 6000, 5000)]), undefined, () => NOW)
    expect((await read(factory, 'token-old'))?.expiresAt.getTime()).toBe(NOW + 86_400_000)
  })

  test('without limits a desktop session last used more than 12 hours ago reads expired', async () => {
    const ledger = makeDesktopSessionLedger()
    ledger.record('token-desktop-idle')
    ledger.record('token-desktop-used')
    ledger.arm()
    const factory = withSessionLimits(
      factoryOver([
        row('desktop-idle', 800, 12 * 60 + 1, { signInMethod: 'desktop' }),
        row('desktop-used', 800, 11 * 60, { signInMethod: 'desktop' }),
      ]),
      undefined,
      () => NOW,
      ledger
    )
    expect((await read(factory, 'token-desktop-idle'))?.expiresAt.getTime()).toBe(0)
    expect((await read(factory, 'token-desktop-used'))?.expiresAt.getTime()).toBeGreaterThan(NOW)
  })

  test('a session idle past the timeout reads expired, one used within it does not', async () => {
    const factory = withSessionLimits(
      factoryOver([row('idle', 40, 31), row('used', 40, 29)]),
      { idleMs: 30 * 60_000, single: false },
      () => NOW
    )
    expect((await read(factory, 'token-idle'))?.expiresAt.getTime()).toBe(0)
    expect((await read(factory, 'token-used'))?.expiresAt.getTime()).toBeGreaterThan(NOW)
  })

  test('with one session per account, the older session reads expired, an impersonation never', async () => {
    const factory = withSessionLimits(
      factoryOver([
        row('desk', 60, 1),
        row('laptop', 10, 1),
        row('acting', 5, 1, { impersonatedBy: 'admin' }),
      ]),
      { single: true },
      () => NOW
    )
    expect((await read(factory, 'token-desk'))?.expiresAt.getTime()).toBe(0)
    expect((await read(factory, 'token-laptop'))?.expiresAt.getTime()).toBeGreaterThan(NOW)
    expect((await read(factory, 'token-acting'))?.expiresAt.getTime()).toBeGreaterThan(NOW)
  })

  test('the newer own session is one question, one row at most, whatever the account holds', async () => {
    const many = Array.from({ length: 120 }, (_, index) => row(`old-${index}`, 200 + index, 1))
    const factory = withSessionLimits(
      factoryOver([...many, row('newest', 10, 1)]),
      { single: true },
      () => NOW
    )
    asked.length = 0
    expect((await read(factory, 'token-old-0'))?.expiresAt.getTime()).toBe(0)
    expect(asked).toEqual([
      {
        model: 'session',
        where: [
          { field: 'userId', value: 'claire' },
          { field: 'createdAt', value: ago(200), operator: 'gt' },
          { field: 'impersonatedBy', value: null },
          { field: 'signInMethod', value: null, connector: 'OR' },
          { field: 'signInMethod', value: 'desktop', operator: 'ne', connector: 'OR' },
        ],
        limit: 1,
      },
    ])
  })

  test("with one session per account, the desktop app's session neither ends nor is ended", async () => {
    const ledger = makeDesktopSessionLedger()
    ledger.record('token-pane')
    ledger.record('token-pane-again')
    ledger.arm()
    const factory = withSessionLimits(
      factoryOver([
        row('pane', 60, 1, { signInMethod: 'desktop' }),
        row('browser', 30, 1),
        row('passkey', 20, 1, { signInMethod: 'passkey' }),
        row('pane-again', 10, 1, { signInMethod: 'desktop' }),
      ]),
      { single: true },
      () => NOW,
      ledger
    )
    // A newer browser session does not end the older pane session.
    expect((await read(factory, 'token-pane'))?.expiresAt.getTime()).toBeGreaterThan(NOW)
    // A newer pane session does not end a browser session, but a newer browser session does.
    expect((await read(factory, 'token-browser'))?.expiresAt.getTime()).toBe(0)
    expect((await read(factory, 'token-passkey'))?.expiresAt.getTime()).toBeGreaterThan(NOW)
    expect((await read(factory, 'token-pane-again'))?.expiresAt.getTime()).toBeGreaterThan(NOW)
  })

  test('reads of other models pass through unjudged', async () => {
    const adapter = withSessionLimits(
      factoryOver([]),
      { single: true },
      () => NOW
    )({} as never) as unknown as {
      findMany: (query: unknown) => Promise<unknown>
      count: () => Promise<number>
    }
    expect(await adapter.findMany({ model: 'user', where: [] })).toEqual([{ model: 'user' }])
    expect(await adapter.count()).toBe(0)
  })

  test('a missing session stays missing', async () => {
    const factory = withSessionLimits(factoryOver([]), { single: true }, () => NOW)
    expect(await read(factory, 'token-none')).toBeNull()
  })

  test('a desktop session this process did not make reads expired; one it made is accepted', async () => {
    const ledger = makeDesktopSessionLedger()
    ledger.record('token-made-here')
    ledger.arm()
    const factory = withSessionLimits(
      factoryOver([
        row('made-here', 10, 1, { signInMethod: 'desktop' }),
        row('made-elsewhere', 10, 1, { signInMethod: 'desktop' }),
      ]),
      undefined,
      () => NOW,
      ledger
    )
    expect((await read(factory, 'token-made-elsewhere'))?.expiresAt.getTime()).toBe(0)
    expect((await read(factory, 'token-made-here'))?.expiresAt.getTime()).toBeGreaterThan(NOW)
  })

  test('no desktop session is accepted while the desktop channel is not armed', async () => {
    const ledger = makeDesktopSessionLedger()
    ledger.record('token-made-here')
    const factory = withSessionLimits(
      factoryOver([row('made-here', 10, 1, { signInMethod: 'desktop' })]),
      undefined,
      () => NOW,
      ledger
    )
    expect((await read(factory, 'token-made-here'))?.expiresAt.getTime()).toBe(0)
  })
})
