/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { recordDontRememberMeUse } from './session-use-record'
import type { AuthMiddlewareCtx } from './hook-context'

const NOW = Date.parse('2026-11-11T12:00:00Z')
const IDLE = { sessions: { idleTimeout: '30m' } } as never

/** A session read's hook context, recording the writes it is asked for. */
const readOf = (options: {
  readonly path?: string
  readonly dontRememberMe?: boolean
  readonly usedMinutesAgo?: number
  readonly query?: Record<string, unknown>
}) => {
  const writes: { token: string; data: { updatedAt: Date; expiresAt: Date } }[] = []
  const ctx = {
    path: options.path ?? '/get-session',
    query: options.query,
    getSignedCookie: async () => (options.dontRememberMe === false ? null : 'true'),
    context: {
      secret: 'secret',
      authCookies: { dontRememberToken: { name: 'sovrium.dont_remember' } },
      sessionConfig: { expiresIn: 7 * 24 * 3600 },
      returned: {
        session: {
          token: 'lea-token',
          updatedAt: new Date(NOW - (options.usedMinutesAgo ?? 20) * 60_000).toISOString(),
        },
        user: { id: 'lea' },
      },
      internalAdapter: {
        updateSession: async (token: string, data: { updatedAt: Date; expiresAt: Date }) => {
          writes.push({ token, data })
        },
      },
    },
  } as unknown as AuthMiddlewareCtx
  return { ctx, writes }
}

describe('recordDontRememberMeUse', () => {
  test("records a don't-remember-me session's use under an idle timeout", async () => {
    const { ctx, writes } = readOf({})
    await recordDontRememberMeUse(ctx, IDLE, () => NOW)
    expect(writes).toHaveLength(1)
    expect(writes[0]?.token).toBe('lea-token')
    expect(writes[0]?.data.updatedAt.getTime()).toBe(NOW)
    expect(writes[0]?.data.expiresAt.getTime()).toBe(NOW + 7 * 24 * 3600 * 1000)
  })

  test('writes nothing for a remembered session, a recent use, a read asked not to refresh, another path, or no idle timeout', async () => {
    const reads = [
      { read: readOf({ dontRememberMe: false }), auth: IDLE },
      { read: readOf({ usedMinutesAgo: 0.5 }), auth: IDLE },
      { read: readOf({ query: { disableRefresh: true } }), auth: IDLE },
      { read: readOf({ path: '/list-sessions' }), auth: IDLE },
      { read: readOf({}), auth: { sessions: { single: true } } as never },
      { read: readOf({}), auth: undefined },
    ]
    for (const { read, auth } of reads) {
      await recordDontRememberMeUse(read.ctx, auth, () => NOW)
      expect(read.writes).toHaveLength(0)
    }
  })
})
