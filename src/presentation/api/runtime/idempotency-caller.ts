/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whose an idempotency key is (`idempotency.ts`): a signed-in user's, or an
 * anonymous visitor's browser's — the random id the server minted for it and
 * handed back in a cookie. Visitors behind one address each hold their own
 * keys, and no visitor can name another's browser: the id is the server's,
 * random and unreadable by a page script.
 *
 * Where the app requires a passkey of its administrators, one account's
 * sessions are not all answered alike, so the way a session was opened is part
 * of whose key it is ({@link accountScope}).
 */

import { generateCookie, getCookie } from 'hono/cookie'
import {
  adminPlaneNeedsPasskey,
  DESKTOP_SIGN_IN_METHOD,
  PASSKEY_SIGN_IN_METHOD,
} from '@/domain/models/app/auth/passkeys-service'
import { publishedReach } from '@/infrastructure/logging/request-effect'
import { getRequestRateLimitKey } from '@/presentation/api/middleware/client-ip'
import { getSessionContext } from './context-helpers'
import type { Context } from 'hono'

/** The cookie that names an anonymous visitor's browser to the keys it sends. */
export const IDEMPOTENCY_VISITOR_COOKIE = 'sovrium_visitor_key'

/** A browser id the server could have minted: 32 random bytes, base64url. */
const VISITOR_ID_PATTERN = /^[A-Za-z0-9_-]{43}$/

const mintVisitorId = (): string =>
  Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url')

/** What of the app decides whose a key is: its sign-in rules. */
export type KeyedApp = { readonly auth?: object }

/** Who a key belongs to, and what a browser that had no id yet is handed. */
export interface CallerScope {
  readonly scope: string
  /** The cookie handing a browser its newly minted id. */
  readonly setCookie?: string
  /**
   * Where a browser with no id yet meets a duplicate of its own still in flight:
   * its address (the rate-limit key, an IPv6 address widened to its /64).
   */
  readonly joinScope?: string
}

/** The sessions of one account the passkey rule may answer differently, by how they were opened. */
const OWN_ANSWERS: ReadonlySet<string> = new Set([PASSKEY_SIGN_IN_METHOD, DESKTOP_SIGN_IN_METHOD])

/**
 * The scope of a signed-in account's keys: the account. Where the app requires
 * a passkey of its administrators, a session a passkey opened and the desktop
 * app's own session each hold their own keys, apart from every other session of
 * the account and its API keys: an answer given to one is never repeated to
 * another that would not have been given it.
 */
const accountScope = (app: KeyedApp, userId: string, signInMethod: string | undefined): string =>
  adminPlaneNeedsPasskey(app, undefined) &&
  signInMethod !== undefined &&
  OWN_ANSWERS.has(signInMethod)
    ? `${userId}@${signInMethod}`
    : userId

/**
 * The caller a key is scoped to: the signed-in user ({@link accountScope}), else the anonymous
 * visitor's browser — the id its cookie carries, or one minted now when it
 * carries none (or one the server could not have minted).
 */
export const callerScope = (c: Context, app: KeyedApp, userId: string | undefined): CallerScope => {
  if (userId !== undefined) {
    return { scope: accountScope(app, userId, getSessionContext(c)?.signInMethod ?? undefined) }
  }
  const sent = getCookie(c, IDEMPOTENCY_VISITOR_COOKIE)
  if (sent !== undefined && VISITOR_ID_PATTERN.test(sent)) return { scope: `anonymous:${sent}` }
  const fresh = mintVisitorId()
  return {
    scope: `anonymous:${fresh}`,
    setCookie: generateCookie(IDEMPOTENCY_VISITOR_COOKIE, fresh, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: new URL(c.req.url).protocol === 'https:',
      path: '/api',
    }),
    joinScope: `unidentified@${getRequestRateLimitKey(c)}`,
  }
}

/**
 * What a key is scoped to beside its caller: the organisation the request works
 * in, in an app serving several. Nothing elsewhere, nor for who works in none.
 */
export const organizationScope = (c: Context): string => {
  const reach = publishedReach(c)
  return reach?.kind === 'one' ? `:${reach.organizationId}` : ''
}

/** `response` handing the browser its newly minted id, or `response` itself. */
export const withVisitorCookie = (response: Response, setCookie: string | undefined): Response => {
  if (setCookie === undefined) return response
  const headers = new Headers(response.headers)
  headers.append('set-cookie', setCookie)
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}
