/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { makeSignature } from 'better-auth/crypto'
import { Cause, Data, Effect } from 'effect'
import { DESKTOP_SESSION_MAX_AGE_MS } from '@/domain/models/api/config/desktop-session'
import { DESKTOP_SIGN_IN_METHOD } from '@/domain/models/app/auth/passkeys-service'
import { isAdminRole } from '@/domain/models/app/auth/permission-evaluation'
import { logError } from '@/infrastructure/logging/logger'
import { processDesktopSessionLedger } from './desktop-session-ledger'
import type { createAuthInstance } from './auth'
import type { DesktopSessionAnswer } from '@/infrastructure/computer/computer-desktop-frames'
import type { DesktopSessionIssuer } from '@/infrastructure/computer/computer-desktop-sessions'

/**
 * The sessions the desktop app asks for on its channel, made
 * in-process through the auth library: the library's own `createSession`, so
 * its session hooks (the network rules, the per-app organization) apply as to
 * any other session, and its own signed cookie format.
 *
 * - **Who.** The app's owner: the administrator the app was made with (the
 *   oldest administrator account), or the administrator `email` names. The
 *   session carries that account's real role. A member who is not an
 *   administrator, a banned account and an address no account holds are
 *   `refused`; an app with no administrator yet is `no-owner`, and no account
 *   is ever made here.
 * - **How long.** At most 12 hours on the server ({@link DESKTOP_SESSION_MAX_AGE_MS}),
 *   and never refreshed past 12 hours from its last use
 *   ({@link capDesktopSessionRefresh}).
 * - **Marked.** `signInMethod: 'desktop'`, the column the session hooks
 *   already keep (`session-database-hooks.ts`), so no column is added: the
 *   person's data export leaves these sessions out, and {@link endAll} finds
 *   them.
 * - **Ended.** When the channel ends, when the server stops (awaited before
 *   the process exits) and at every real server boot, every desktop session
 *   is deleted; a `--watch` restart in the same process hands them to the
 *   server it boots instead (`desktop-session-serving.ts`).
 */

type AuthInstance = Readonly<ReturnType<typeof createAuthInstance>>
type AuthLibrary = Awaited<AuthInstance['$context']>

/** The auth library refused or failed a step of a desktop session. */
export class DesktopSessionError extends Data.TaggedError('DesktopSessionError')<{
  readonly cause: unknown
}> {}

const attempt = <A>(step: () => Promise<A>): Effect.Effect<A, DesktopSessionError> =>
  Effect.tryPromise({ try: step, catch: (cause) => new DesktopSessionError({ cause }) })

interface OwnerCandidate {
  readonly id: string
  readonly role?: string | null
  readonly banned?: boolean | null
}

/** The account a session is for, or why there is none. */
const ownerOf = (
  library: AuthLibrary,
  email: string | undefined
): Effect.Effect<OwnerCandidate | 'no-owner' | 'refused', DesktopSessionError> =>
  Effect.gen(function* () {
    const admins = (yield* attempt(() =>
      library.internalAdapter.listUsers(1, 0, { field: 'createdAt', direction: 'asc' }, [
        { field: 'role', value: 'admin' },
      ])
    )) as readonly OwnerCandidate[]
    const first = admins[0]
    if (first === undefined) return 'no-owner'
    const picked =
      email === undefined
        ? first
        : ((yield* attempt(() => library.internalAdapter.findUserByEmail(email.toLowerCase())))
            ?.user as OwnerCandidate | undefined)
    if (picked === undefined || !isAdminRole(picked.role ?? undefined) || picked.banned === true) {
      return 'refused'
    }
    return picked
  })

/** A session for `owner`, marked, ending within 12 hours, as the cookie the library would set. */
const openSession = (
  library: AuthLibrary,
  owner: OwnerCandidate
): Effect.Effect<DesktopSessionAnswer, DesktopSessionError> =>
  Effect.gen(function* () {
    const expiresAt = new Date(Date.now() + DESKTOP_SESSION_MAX_AGE_MS)
    const session = yield* attempt(() =>
      // `overrideAll`: the library otherwise replaces `expiresAt` with its own (days).
      library.internalAdapter.createSession(
        owner.id,
        false,
        { expiresAt, signInMethod: DESKTOP_SIGN_IN_METHOD },
        true
      )
    )
    // A session hook refused it (the account's network rules, an open invitation).
    if (session === null || session === undefined) return { ok: false, code: 'refused' } as const
    // The reads accept a desktop session only when this process made it.
    processDesktopSessionLedger.record(session.token)
    const signature = yield* attempt(() => makeSignature(session.token, library.secret))
    return {
      ok: true,
      cookie: {
        name: library.authCookies.sessionToken.name,
        value: encodeURIComponent(`${session.token}.${signature}`),
      },
      expiresAt: new Date(session.expiresAt).toISOString(),
    } as const
  })

const deleteDesktopSessions = (library: AuthLibrary): Effect.Effect<void, DesktopSessionError> =>
  attempt(() =>
    library.adapter.deleteMany({
      model: 'session',
      where: [{ field: 'signInMethod', value: DESKTOP_SIGN_IN_METHOD }],
    })
  ).pipe(Effect.asVoid)

/** The longest a release waits for the desktop sessions to be deleted. */
export const DESKTOP_SESSION_END_WAIT_MS = 2000

/**
 * The tag of a failure, never its cause: a database error can carry the
 * statement's parameters, and a session's token is one of them.
 */
export const failureTag = (cause: Cause.Cause<unknown>): string => {
  const error = Cause.squash(cause)
  const tag =
    typeof error === 'object' && error !== null ? (error as { _tag?: unknown })._tag : undefined
  return typeof tag === 'string' ? tag : 'an unexpected failure'
}

/** Delete every desktop session, within {@link DESKTOP_SESSION_END_WAIT_MS}; a failure is logged by its tag. */
const loggedEnd = (
  library: Effect.Effect<AuthLibrary, DesktopSessionError>,
  when: string
): Effect.Effect<void> =>
  library.pipe(
    Effect.flatMap(deleteDesktopSessions),
    Effect.timeout(DESKTOP_SESSION_END_WAIT_MS),
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError(`[auth] desktop sessions not deleted ${when}: ${failureTag(cause)}`)
      )
    ),
    Effect.ignore
  )

/**
 * The issuer for one auth instance. `armed` is the real server boot's reading
 * of the environment and of the address it listens on (`isDesktopSessionArmed`).
 * An armed issuer arms the process's ledger from now until its `endAll`, which
 * disarms it first and then deletes the sessions: from then on no desktop
 * session signs anyone in, whether or not the deletion finishes. Its
 * `handOver` only disarms: the sessions stay, recorded in the process's
 * ledger, for the server a `--watch` restart boots next, whose issuer arms it
 * again.
 */
export const makeDesktopSessionIssuer = (
  auth: AuthInstance,
  armed: boolean
): DesktopSessionIssuer => {
  const library = attempt(() => auth.$context)
  const disarm = armed ? processDesktopSessionLedger.arm() : () => undefined
  return {
    issue: Effect.fn('auth.desktop-session')(
      function* (email: string | undefined) {
        if (!armed) return { ok: false, code: 'refused' } as const
        const ready = yield* library
        const owner = yield* ownerOf(ready, email)
        if (owner === 'no-owner' || owner === 'refused') return { ok: false, code: owner } as const
        return yield* openSession(ready, owner)
      },
      Effect.tapCause((cause) =>
        Effect.sync(() =>
          logError(`[auth] desktop session not made; answered refused: ${failureTag(cause)}`)
        )
      ),
      // effect-swallow: logged by the tapCause just above; the contract answers refused
      Effect.catchCause(() => Effect.succeed({ ok: false, code: 'refused' } as const))
    ),
    endAll: Effect.sync(disarm).pipe(
      Effect.andThen(loggedEnd(library, 'when the desktop app closed or the server stopped'))
    ),
    handOver: Effect.sync(disarm),
  }
}

/**
 * Delete every desktop session an earlier run left, at every real server boot
 * (one engine per data folder, so any such row is an earlier spawn's): a
 * killed engine's sessions, a copied data folder's, an engine the desktop app
 * no longer runs. None of them signs anyone in again.
 */
export const endLeftoverDesktopSessions = (auth: AuthInstance): Effect.Effect<void> =>
  loggedEnd(
    attempt(() => auth.$context),
    'at start'
  )

/**
 * The `session.update.before` hook: the library extends a session it reads
 * by its own expiry setting (days). When the session the request carries is a
 * desktop session, the new expiry is brought back to at most 12 hours from
 * now, so a desktop session lives 12 hours past its last use and no longer.
 * It only ever shortens an expiry, never lengthens one.
 */
export const capDesktopSessionRefresh = async (
  data: Readonly<Record<string, unknown>>,
  ctx: unknown
): Promise<{ readonly data: Record<string, unknown> } | undefined> => {
  const current = (
    ctx as {
      readonly context?: {
        readonly session?: { readonly session?: { readonly signInMethod?: unknown } }
      }
    } | null
  )?.context?.session?.session
  const proposed = data['expiresAt']
  if (current?.signInMethod !== DESKTOP_SIGN_IN_METHOD || !(proposed instanceof Date))
    return undefined
  const cap = Date.now() + DESKTOP_SESSION_MAX_AGE_MS
  return proposed.getTime() <= cap ? undefined : { data: { ...data, expiresAt: new Date(cap) } }
}
