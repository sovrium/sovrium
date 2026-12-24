/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One session per account (`auth.sessions.single`): a session that opens
 * ends every other session of its account, at once.
 *
 * WHEN a session opens is the hard part. The auth library sets the request's
 * new session (`newSession`) on every road that opens one: a password, a
 * mailed link or code, a passkey, a social provider, single sign-on (OIDC and
 * SAML), a sign-up or a confirmation that signs in, an accepted invitation
 * (which signs in through the password road), and the second step of a
 * two-factor sign-in. On that last road the password step also creates a
 * session, and the two-factor plugin deletes it again in its own `after` hook
 * and clears `newSession`: the person has not signed in yet. So the rule runs
 * in an `after` hook of a plugin registered LAST, where `newSession` is the
 * session the request actually kept, and only for a session this very request
 * created (the create hook writes its token to {@link OpenedSessions}) — a
 * session the library merely refreshed is not a sign-in.
 *
 * The other sessions are deleted through the library, so the session-delete
 * hook closes their realtime connections. An impersonation and the desktop
 * app's own session are outside the rule both ways (`outsideOneSessionRule`):
 * opening one ends nothing, and a sign-in of the person never ends one.
 * When anything was ended, `user.sessions.replaced` is recorded with how many,
 * and once the entry is stored, `auth.session.replaced` reaches the operator's
 * security event stream. A session a timeout ended records nothing.
 *
 * The read-side half of the rule (a session opened before the setting, or one
 * a sign-in somehow missed, ends once a newer session of the account exists)
 * is the session read's own: `session-limits-adapter.ts`.
 */

import { createAuthMiddleware } from 'better-auth/api'
import {
  outsideOneSessionRule,
  sessionLimitsOf,
  sessionTimedOut,
  type SessionLimits,
} from '@/domain/models/app/auth/session-limits-service'
import { eventPublisherOf } from './hook-event-publisher'
import type { AuthHookContext } from './auth-database-hooks'
import type { Auth } from '@/domain/models/app/auth'
import type { BetterAuthPlugin } from 'better-auth'

/** At most this many tokens are remembered between a session's creation and its request's end. */
const OPENED_SESSIONS_HELD = 1000

/**
 * The tokens of the sessions created by requests still under way, per auth
 * instance (so per server lifetime), bounded: the oldest is dropped past
 * {@link OPENED_SESSIONS_HELD}. A token leaves when its request's `after`
 * hook reads it, or when the session is deleted.
 */
export interface OpenedSessions {
  readonly add: (token: string) => void
  /** Whether `token` was opened and not yet read; reading it forgets it. */
  readonly take: (token: string) => boolean
  readonly forget: (token: string) => void
}

export const makeOpenedSessions = (): OpenedSessions => {
  const held = new Set<string>()
  return {
    add: (token) => {
      held.add(token)
      if (held.size > OPENED_SESSIONS_HELD) {
        const oldest = held.values().next().value
        if (oldest !== undefined) held.delete(oldest)
      }
    },
    take: (token) => held.delete(token),
    forget: (token) => {
      held.delete(token)
    },
  }
}

/** The token a session row carries, or `undefined`. */
export const sessionToken = (session: unknown): string | undefined => {
  const token = (session as { readonly token?: unknown } | null | undefined)?.token
  return typeof token === 'string' ? token : undefined
}

/** A session as the library hands it back from `listSessions`. */
interface ListedSession {
  readonly token: string
  readonly createdAt: Date
  readonly updatedAt: Date
  readonly impersonatedBy?: string | null
  readonly signInMethod?: string | null
}

/** What the `after` hook reads of the library's endpoint context. */
interface ReplacementContext {
  readonly context: {
    readonly newSession?: {
      readonly session?: {
        readonly token?: unknown
        readonly userId?: unknown
        readonly impersonatedBy?: string | null
        readonly signInMethod?: string | null
      }
    } | null
    readonly internalAdapter: {
      readonly listSessions: (userId: string) => Promise<readonly ListedSession[]>
      readonly deleteSession: (token: string) => Promise<unknown>
    }
  }
}

/**
 * End every other session of the account the request just opened a session
 * for, and say how many were ended; `0` when there was nothing to end.
 */
export const endOtherSessions = async (
  ctx: ReplacementContext,
  opened: OpenedSessions,
  limits: SessionLimits
): Promise<{ readonly userId: string; readonly ended: number } | undefined> => {
  const session = ctx.context.newSession?.session
  const token = sessionToken(session)
  const userId = session?.userId
  if (token === undefined || typeof userId !== 'string' || !opened.take(token)) return undefined
  if (outsideOneSessionRule(session ?? {})) return undefined
  const now = Date.now()
  // A session its idle or absolute timeout already ended is not counted: that
  // end records nothing. (The session read hands every other session back
  // expired as soon as this one exists, so its expiry is not what is read.)
  const others = (await ctx.context.internalAdapter.listSessions(userId)).filter(
    (other) =>
      other.token !== token && !outsideOneSessionRule(other) && !sessionTimedOut(limits, other, now)
  )
  await Promise.all(others.map((other) => ctx.context.internalAdapter.deleteSession(other.token)))
  return { userId, ended: others.length }
}

/**
 * The plugin that keeps one session per account, or none when the app does
 * not ask for it. Registered after every other plugin (see the module note).
 */
export const buildSessionReplacementPlugin = (
  authConfig: Auth | undefined,
  hookContext: AuthHookContext | undefined,
  opened: OpenedSessions
): readonly BetterAuthPlugin[] => {
  // Only `single` is read here: the session judge itself reads the providers.
  const limits = sessionLimitsOf(authConfig, undefined)
  return limits?.single === true && hookContext !== undefined
    ? [
        {
          id: 'sovrium-session-replacement',
          hooks: {
            after: [
              {
                matcher: () => true,
                handler: createAuthMiddleware(async (ctx) => {
                  const replaced = await endOtherSessions(ctx as ReplacementContext, opened, limits)
                  if (replaced === undefined || replaced.ended === 0) return
                  await hookContext.policies.recordSessionsReplaced(replaced)
                  eventPublisherOf(hookContext).publish({
                    name: 'auth.session.replaced',
                    outcome: 'success',
                    userId: replaced.userId,
                    surface: 'auth',
                  })
                }),
              },
            ],
          },
        } satisfies BetterAuthPlugin,
      ]
    : []
}
