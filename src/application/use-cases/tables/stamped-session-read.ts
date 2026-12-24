/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  IdentityStamp,
  type CallerFacts,
  type StampedSession,
} from '@/application/ports/services/identity-stamp'
import {
  sessionCredentialIn,
  type SessionCredential,
} from '@/domain/models/app/auth/identity-memo-service'
import { carriesKeyOrToken } from '@/domain/models/app/auth/session-cookie'
import { logError } from '@/infrastructure/logging/logger'

/**
 * The session cookie a request carries, read with the identity stamp ([internal ref]
 * D8): the ONE rule both roads ask, the API's session middleware and a page's
 * reader, so they never disagree on when the stamp may vouch.
 *
 * The stamp is not read at all for a request presenting an API key or an
 * `Authorization` header (the auth library alone resolves those), for one
 * carrying no session cookie or more than one, or for an app that limits its
 * sessions. The memory it finds stands only for the same session and account,
 * under the same stamp, within its ceiling, a session neither expired nor due
 * for its refresh, and not opened through single sign-on. Anything else, a
 * failure included (logged, never with the token), answers that the auth
 * library must be asked.
 */

/** What the auth library's settings say of the session cookie and its refresh. */
export interface SessionCookieSettings {
  readonly sessionCookieName: string
  readonly dontRememberCookieName: string
  readonly expiresInSeconds: number
  readonly updateAgeSeconds: number
}

/** A session read with the stamp, and what is remembered for it when it still stands. */
export interface StampedCookieSession extends SessionCredential {
  readonly read: StampedSession
  readonly facts: CallerFacts | undefined
}

/** Whether the `Cookie` header carries a cookie named `name`. */
const hasCookie = (cookieHeader: string | undefined, name: string): boolean =>
  (cookieHeader ?? '').split(';').some((pair) => pair.split('=')[0]?.trim() === name)

/**
 * The request's session cookie read with the stamp, read through `header`;
 * `undefined` when the stamp is not to be read for it. `facts` is what is
 * remembered for it when the memory still stands, `undefined` when the auth
 * library must be asked.
 */
export const readStampedCookieSession = (
  header: (name: string) => string | undefined,
  settings: SessionCookieSettings
): Effect.Effect<StampedCookieSession | undefined, never, IdentityStamp> =>
  Effect.gen(function* () {
    // The one rule that also tells a browser's kept read from a key's or a token's.
    if (carriesKeyOrToken(header)) return undefined
    const found = sessionCredentialIn(header('cookie'), settings.sessionCookieName)
    if (found === undefined) return undefined
    const window = {
      expiresInSeconds: settings.expiresInSeconds,
      updateAgeSeconds: settings.updateAgeSeconds,
      // The library refreshes no "don't remember me" session; a forged marker can only
      // postpone a refresh, which the next library read (the memory ceiling) makes.
      refreshes: !hasCookie(header('cookie'), settings.dontRememberCookieName),
    }
    const stamp = yield* IdentityStamp
    if (!stamp.remembers) return undefined
    const read = yield* stamp.readSession(found.token, found.credential)
    if (read === undefined) return undefined
    const facts = yield* stamp.recall(found.credential, read, window)
    return { ...found, read, facts }
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError('[AUTH] Identity stamp unreadable; asking the auth library instead', cause)
      )
    ),
    // effect-swallow: the auth library's own session read answers instead, exactly as before the stamp existed.
    Effect.orElseSucceed(() => undefined),
    Effect.withSpan('tables.read-stamped-cookie-session')
  )

/** The auth library's answer for a session, as far as proving the stamped one goes. */
export interface LibrarySessionAnswer {
  readonly session?: { readonly token?: unknown; readonly id?: unknown; readonly userId?: unknown }
  readonly user?: { readonly id?: unknown }
}

/**
 * Whether the auth library's answer proves the very session the stamp was read
 * with: the same token, session and account. Only then does a road start
 * remembering the cookie's reader.
 */
export const provesStamped = (
  answer: LibrarySessionAnswer | null | undefined,
  stamped: StampedCookieSession
): boolean =>
  answer?.session?.token === stamped.token &&
  answer.session.id === stamped.read.session.id &&
  answer.session.userId === stamped.read.session.userId &&
  answer.user?.id === stamped.read.session.userId
