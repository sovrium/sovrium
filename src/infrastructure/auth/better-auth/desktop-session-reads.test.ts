/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { runWithRequestState } from '@better-auth/core/context'
import { getShouldSkipSessionRefresh } from 'better-auth/api'
import { describe, expect, test } from 'bun:test'
import { makeDesktopSessionLedger } from './desktop-session-ledger'
import {
  browserSessionCookies,
  desktopSessionIdle,
  desktopSessionRefreshDue,
  inheritedDesktopMark,
  judgedDesktopRead,
  keepDesktopCookieForTheBrowserSession,
} from './desktop-session-reads'
import type { AuthMiddlewareCtx } from './hook-context'

const HOUR = 60 * 60 * 1000
const NOW = Date.parse('2026-12-19T12:00:00.000Z')
const NAME = 'sovrium.session_token'

/** A ledger that made `tok123` and is armed. */
const madeHere = () => {
  const ledger = makeDesktopSessionLedger()
  ledger.record('tok123')
  ledger.arm()
  return ledger
}

const desktopRow = (lastUse: number, expiresAt: number) => ({
  token: 'tok123',
  userId: 'u1',
  signInMethod: 'desktop',
  updatedAt: new Date(lastUse),
  expiresAt: new Date(expiresAt),
})

const inRequest = async <A>(run: () => Promise<A>): Promise<A> =>
  (await runWithRequestState(new WeakMap(), run)) as A

/** A hook context whose response sets `lines`. */
const ctxSetting = (lines: readonly string[]) => {
  const responseHeaders = new Headers()
  lines.forEach((line) => responseHeaders.append('set-cookie', line))
  const ctx = {
    context: { responseHeaders, authCookies: { sessionToken: { name: NAME } } },
  } as unknown as AuthMiddlewareCtx
  return { ctx, responseHeaders }
}

const REFRESHED = `${NAME}=${encodeURIComponent('tok123.sig')}; Max-Age=604800; Path=/; HttpOnly; SameSite=Lax; Expires=Sat, 26 Dec 2026 12:00:00 GMT`

describe('judgedDesktopRead', () => {
  test('a desktop session idle for more than 12 hours reads expired', async () => {
    const judged = await judgedDesktopRead(
      desktopRow(NOW - 13 * HOUR, NOW + HOUR),
      NOW,
      true,
      madeHere()
    )
    expect(new Date(judged.expiresAt as Date).getTime()).toBe(0)
  })

  test('a session moved forward within the last minutes is not written again by this request', async () => {
    const skipped = await inRequest(async () => {
      await judgedDesktopRead(
        desktopRow(NOW - 60_000, NOW + 12 * HOUR - 60_000),
        NOW,
        true,
        madeHere()
      )
      return getShouldSkipSessionRefresh()
    })
    expect(skipped).toBe(true)
  })

  test('a session last moved forward an hour ago is moved forward by the library', async () => {
    const skipped = await inRequest(async () => {
      await judgedDesktopRead(desktopRow(NOW - HOUR, NOW + 11 * HOUR), NOW, true, madeHere())
      return getShouldSkipSessionRefresh()
    })
    expect(skipped).toBe(false)
  })

  test('a list read of the account sessions leaves the refresh alone', async () => {
    const skipped = await inRequest(async () => {
      await judgedDesktopRead(desktopRow(NOW - 60_000, NOW + 12 * HOUR), NOW, false, madeHere())
      return getShouldSkipSessionRefresh()
    })
    expect(skipped).toBe(false)
  })
})

describe('judgedDesktopRead and the ledger', () => {
  test('a desktop session this process did not make reads expired', async () => {
    const judged = await judgedDesktopRead(
      desktopRow(NOW - 60_000, NOW + 11 * HOUR),
      NOW,
      true,
      makeDesktopSessionLedger()
    )
    expect(new Date(judged.expiresAt as Date).getTime()).toBe(0)
  })

  test('a desktop session this process made reads as stored while the channel is armed', async () => {
    const row = desktopRow(NOW - 60_000, NOW + 11 * HOUR)
    expect(await judgedDesktopRead(row, NOW, false, madeHere())).toEqual(row)
  })

  test('a desktop session this process made reads expired once the channel is disarmed', async () => {
    const ledger = makeDesktopSessionLedger()
    ledger.record('tok123')
    ledger.arm()()
    const judged = await judgedDesktopRead(
      desktopRow(NOW - 60_000, NOW + 11 * HOUR),
      NOW,
      true,
      ledger
    )
    expect(new Date(judged.expiresAt as Date).getTime()).toBe(0)
  })
})

/** A session the library opens for `userId` (the desktop session's account by default). */
const opened = (expiresAt: Date, userId = 'u1', impersonatedBy?: string) => ({
  token: 'new456',
  userId,
  expiresAt,
  ...(impersonatedBy === undefined ? {} : { impersonatedBy }),
})

describe('inheritedDesktopMark', () => {
  test('a session opened from a desktop session is marked, capped at 12 hours and recorded', async () => {
    const ledger = madeHere()
    const mark = await inRequest(async () => {
      await judgedDesktopRead(desktopRow(NOW - HOUR, NOW + 11 * HOUR), NOW, true, ledger)
      return inheritedDesktopMark(opened(new Date(NOW + 7 * 24 * HOUR)), NOW, ledger)
    })
    expect(mark).toEqual({ signInMethod: 'desktop', expiresAt: new Date(NOW + 12 * HOUR) })
    expect(ledger.accepts('new456')).toBe(true)
  })

  test('a shorter expiry, an impersonation hour, is kept', async () => {
    const ledger = madeHere()
    const mark = await inRequest(async () => {
      await judgedDesktopRead(desktopRow(NOW - HOUR, NOW + 11 * HOUR), NOW, true, ledger)
      return inheritedDesktopMark(opened(new Date(NOW + HOUR)), NOW, ledger)
    })
    expect(mark.expiresAt).toEqual(new Date(NOW + HOUR))
  })

  test('an impersonation by the desktop session account is marked', async () => {
    const ledger = madeHere()
    const mark = await inRequest(async () => {
      await judgedDesktopRead(desktopRow(NOW - HOUR, NOW + 11 * HOUR), NOW, true, ledger)
      return inheritedDesktopMark(opened(new Date(NOW + HOUR), 'member9', 'u1'), NOW, ledger)
    })
    expect(mark).toEqual({ signInMethod: 'desktop', expiresAt: new Date(NOW + HOUR) })
    expect(ledger.accepts('new456')).toBe(true)
  })

  test('a session for another account, a guest sign-in from the pane, stays ordinary', async () => {
    const ledger = madeHere()
    const { mark, cookie } = await inRequest(async () => {
      await judgedDesktopRead(desktopRow(NOW - HOUR, NOW + 11 * HOUR), NOW, true, ledger)
      const result = await inheritedDesktopMark(
        opened(new Date(NOW + 7 * 24 * HOUR), 'guest7'),
        NOW,
        ledger
      )
      // Its cookie keeps the lifetime the library gave it.
      const guestLine = `${NAME}=${encodeURIComponent('new456.sig')}; Max-Age=604800; Path=/`
      const { ctx, responseHeaders } = ctxSetting([guestLine])
      await keepDesktopCookieForTheBrowserSession(ctx)
      return { mark: result, cookie: responseHeaders.getSetCookie()[0] }
    })
    expect(mark).toEqual({})
    expect(ledger.accepts('new456')).toBe(false)
    expect(cookie).toMatch(/max-age=604800/i)
  })

  test('an impersonation by another account is not marked', async () => {
    const ledger = madeHere()
    const mark = await inRequest(async () => {
      await judgedDesktopRead(desktopRow(NOW - HOUR, NOW + 11 * HOUR), NOW, true, ledger)
      return inheritedDesktopMark(opened(new Date(NOW + HOUR), 'member9', 'other3'), NOW, ledger)
    })
    expect(mark).toEqual({})
  })

  test('a session opened in a request with no desktop session is left as it is', async () => {
    const ledger = madeHere()
    const mark = await inRequest(() =>
      inheritedDesktopMark(opened(new Date(NOW + 7 * 24 * HOUR)), NOW, ledger)
    )
    expect(mark).toEqual({})
    expect(ledger.accepts('new456')).toBe(false)
  })
})

describe('browserSessionCookies', () => {
  test('the desktop session cookie loses Max-Age and Expires and keeps the rest', () => {
    const [line] = browserSessionCookies([REFRESHED], NAME, new Set(['tok123']))
    expect(line).toBe(`${NAME}=${encodeURIComponent('tok123.sig')}; Path=/; HttpOnly; SameSite=Lax`)
  })

  test('another session cookie, another cookie and a deletion are left as they are', () => {
    const other = `${NAME}=${encodeURIComponent('other.sig')}; Max-Age=604800; Path=/`
    const theme = 'theme=dark; Max-Age=60'
    const deletion = `${NAME}=; Max-Age=0; Path=/`
    expect(browserSessionCookies([other, theme, deletion], NAME, new Set(['tok123']))).toEqual([
      other,
      theme,
      deletion,
    ])
  })
})

describe('keepDesktopCookieForTheBrowserSession', () => {
  test('after a refreshing read of a desktop session, its Set-Cookie carries no lifetime', async () => {
    const { ctx, responseHeaders } = ctxSetting([REFRESHED])
    await inRequest(async () => {
      await judgedDesktopRead(desktopRow(NOW - HOUR, NOW + 11 * HOUR), NOW, true, madeHere())
      await keepDesktopCookieForTheBrowserSession(ctx)
    })
    const [line] = responseHeaders.getSetCookie()
    expect(line).not.toMatch(/max-age/i)
    expect(line).not.toMatch(/expires/i)
  })

  test('with no desktop session read, the response is left as it is', async () => {
    const { ctx, responseHeaders } = ctxSetting([REFRESHED])
    await inRequest(() => keepDesktopCookieForTheBrowserSession(ctx))
    expect(responseHeaders.getSetCookie()).toEqual([REFRESHED])
  })
})

describe('desktopSessionIdle', () => {
  test('a session used within 12 hours has not ended', () => {
    const times = { updatedAt: new Date(NOW - 11 * HOUR), expiresAt: new Date(NOW + HOUR) }
    expect(desktopSessionIdle(times, NOW)).toBe(false)
  })

  test('a session last used more than 12 hours ago has ended, whatever its expiry says', () => {
    const times = {
      updatedAt: new Date(NOW - 12 * HOUR - 1),
      expiresAt: new Date(NOW + 6 * 24 * HOUR),
    }
    expect(desktopSessionIdle(times, NOW)).toBe(true)
  })

  test('an unreadable last use counts as ended', () => {
    expect(desktopSessionIdle({ updatedAt: 'not a date', expiresAt: NOW }, NOW)).toBe(true)
  })
})

describe('desktopSessionRefreshDue', () => {
  test('an expiry within five minutes of the cap is left as it is', () => {
    const times = { updatedAt: NOW, expiresAt: new Date(NOW + 12 * HOUR - 4 * 60 * 1000) }
    expect(desktopSessionRefreshDue(times, NOW)).toBe(false)
  })

  test('an expiry further from the cap is moved forward', () => {
    const times = { updatedAt: NOW - HOUR, expiresAt: new Date(NOW + 11 * HOUR) }
    expect(desktopSessionRefreshDue(times, NOW)).toBe(true)
  })
})
