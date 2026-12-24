/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  carriesCredentialHeader,
  carriesOneSessionCookieOnly,
  hasSessionCookie,
} from '@/domain/models/app/auth/session-cookie'
import type { Context } from 'hono'

/**
 * Whether a request carries anything a session could be resolved from.
 *
 * Three things make Better Auth look a session up: the session cookie (by
 * name — a language or consent cookie resolves nothing), an `Authorization`
 * header, or an `x-api-key` (the API-key plugin's hook matches any
 * `getSession` carrying it, and resolving it is a database lookup). A request
 * with none of the three resolves no session.
 *
 * The cookie name comes from the same constant the auth instance pins its
 * `advanced.cookiePrefix` to (`session-cookie.ts`), so the name the server
 * sets and the name recognised here cannot drift apart.
 *
 * ONE predicate ({@link carriesCredentialHeader}) for decisions that must
 * agree: `authMiddleware` skips the lookup when it is false, the per-address
 * ceiling counts a page, `.md` twin or console request only when it is true —
 * the requests that can cause a lookup are exactly the ones counted — and the
 * instance's admission ranks a request carrying none with page loads.
 */

const present = (value: string | undefined): boolean => (value ?? '') !== ''

export const carriesCredential = (c: Context): boolean =>
  carriesCredentialHeader((name) => c.req.header(name))

/**
 * Whether the request is carried by ONE session cookie and nothing else: a
 * person's browser, never a key, a bearer token or a request carrying two
 * session cookies ({@link carriesOneSessionCookieOnly}).
 */
export const presentsOneSessionCookieOnly = (c: Context): boolean =>
  carriesOneSessionCookieOnly((name) => c.req.header(name))

/**
 * Whether the request's ONLY credential is an API key: an `x-api-key`, and
 * neither a session cookie nor an `Authorization` header. A session resolved
 * from such a request is the key's — a machine's — and never a person's
 * browser session, which a signed-in caller's cookie would carry beside any
 * key. The session context does not record where it came from, so a route
 * that answers a machine differently from a person asks the request here.
 */
export const presentsApiKeyOnly = (c: Context): boolean =>
  present(c.req.header('x-api-key')) &&
  !hasSessionCookie(c.req.header('cookie')) &&
  !present(c.req.header('authorization'))

/**
 * Whether the session a request resolves stands for an API key rather than a
 * sign-in: an `x-api-key` with no `Authorization` header. The API-key plugin
 * resolves the key whenever the header is present, a session cookie beside it
 * or not, and refuses the request when the key is not accepted; an
 * `Authorization` header sends the request down the bearer road, which drops
 * the key. Such a session's id is the key's, never a session row's, so the
 * limits that bound sign-in sessions (`auth.sessions`) do not judge it.
 */
export const resolvesApiKeySession = (c: Context): boolean =>
  present(c.req.header('x-api-key')) && !present(c.req.header('authorization'))

/**
 * Whether the session a request resolves through the auth library is a key's:
 * any `x-api-key`. The API-key plugin resolves the key whenever the header is
 * present, a session cookie beside it or not, so a cookie sent alongside a key
 * never makes the session a person's. A route that judges a person's own acts
 * (a key may not act as her) asks this, never {@link presentsApiKeyOnly}.
 */
export const resolvesKeyThroughLibrary = (c: Context): boolean => present(c.req.header('x-api-key'))
