/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { endOtherSessions, makeOpenedSessions } from './session-replacement'

const limits = { idleMs: 30 * 60_000, single: true }
const now = new Date()
const session = (token: string, extra: Record<string, unknown> = {}) => ({
  token,
  createdAt: now,
  updatedAt: now,
  impersonatedBy: null,
  ...extra,
})

const contextFor = (
  newSession: Record<string, unknown> | null,
  listed: readonly ReturnType<typeof session>[]
) => {
  const deleted: string[] = []
  return {
    deleted,
    ctx: {
      context: {
        newSession: newSession === null ? null : { session: newSession },
        internalAdapter: {
          listSessions: async () => listed,
          deleteSession: async (token: string) => {
            deleted.push(token)
          },
        },
      },
    },
  }
}

describe('makeOpenedSessions', () => {
  test('a token is taken once', () => {
    const opened = makeOpenedSessions()
    opened.add('a')
    expect(opened.take('a')).toBe(true)
    expect(opened.take('a')).toBe(false)
  })

  test('a forgotten token is not taken, and the set stays bounded', () => {
    const opened = makeOpenedSessions()
    opened.add('a')
    opened.forget('a')
    expect(opened.take('a')).toBe(false)
    Array.from({ length: 1001 }, (_, index) => opened.add(`t${index}`))
    expect(opened.take('t0')).toBe(false)
    expect(opened.take('t1000')).toBe(true)
  })
})

describe('endOtherSessions', () => {
  test('a session this request opened ends the account other sessions, never an impersonation', async () => {
    const opened = makeOpenedSessions()
    opened.add('new')
    const { ctx, deleted } = contextFor({ token: 'new', userId: 'claire' }, [
      session('new'),
      session('desk'),
      session('acting', { impersonatedBy: 'admin' }),
      session('stale', { updatedAt: new Date(now.getTime() - 31 * 60_000) }),
    ])
    expect(await endOtherSessions(ctx, opened, limits)).toEqual({ userId: 'claire', ended: 1 })
    expect(deleted).toEqual(['desk'])
  })

  test('a refreshed session, an impersonation, or no session ends nothing', async () => {
    const opened = makeOpenedSessions()
    const refreshed = contextFor({ token: 'old', userId: 'claire' }, [session('desk')])
    expect(await endOtherSessions(refreshed.ctx, opened, limits)).toBeUndefined()
    opened.add('acting')
    const acting = contextFor({ token: 'acting', userId: 'claire', impersonatedBy: 'admin' }, [
      session('desk'),
    ])
    expect(await endOtherSessions(acting.ctx, opened, limits)).toBeUndefined()
    expect(acting.deleted).toEqual([])
    const none = contextFor(null, [session('desk')])
    expect(await endOtherSessions(none.ctx, opened, limits)).toBeUndefined()
  })
  test("a browser sign-in leaves the desktop app's session, and a desktop session ends nothing", async () => {
    const opened = makeOpenedSessions()
    opened.add('browser')
    const browser = contextFor({ token: 'browser', userId: 'claire' }, [
      session('browser'),
      session('pane', { signInMethod: 'desktop' }),
      session('laptop'),
    ])
    expect(await endOtherSessions(browser.ctx, opened, limits)).toEqual({
      userId: 'claire',
      ended: 1,
    })
    expect(browser.deleted).toEqual(['laptop'])
    opened.add('pane-again')
    const pane = contextFor({ token: 'pane-again', userId: 'claire', signInMethod: 'desktop' }, [
      session('browser'),
    ])
    expect(await endOtherSessions(pane.ctx, opened, limits)).toBeUndefined()
    expect(pane.deleted).toEqual([])
  })
})
