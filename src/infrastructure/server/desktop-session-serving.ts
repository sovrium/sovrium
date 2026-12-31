/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { eq } from 'drizzle-orm'
import { Cause, Data, Effect, Schema, Semaphore } from 'effect'
import {
  DESKTOP_FIRST_ACCOUNT_PATH,
  DesktopFirstAccountGrantedFrameSchema,
} from '@/domain/models/api/config/desktop-session'
import { DESKTOP_SIGN_IN_METHOD } from '@/domain/models/app/auth/passkeys-service'
import { isDesktopEnv } from '@/domain/models/process-env/browser'
import {
  isDesktopSessionArmed,
  literalLoopbackOrigin,
  type BoundAddress,
} from '@/domain/models/process-env/desktop-session'
import { processDesktopSessionLedger } from '@/infrastructure/auth/better-auth/desktop-session-ledger'
import {
  processDesktopChannel,
  type DesktopChannel,
} from '@/infrastructure/computer/computer-desktop-channel'
import { authSessionsTable } from '@/infrastructure/database/drizzle/dialect-schema'
import { logError } from '@/infrastructure/logging/logger'
import { boundServerOrigin } from '@/infrastructure/server/server-origin-live'
import type { FirstAccountTokenResult } from '@/application/use-cases/auth/bootstrap-token'
import type { DesktopFirstAccountAnswer } from '@/infrastructure/computer/computer-desktop-frames'
import type {
  DesktopSessionIssuer,
  DesktopSessionsRelease,
} from '@/infrastructure/computer/computer-desktop-sessions'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'
import type { ResolvedAppAuth } from '@/infrastructure/server/compose-hono-app'

/**
 * The desktop app's sessions, as the real server boot handles them (a static
 * build and a `--watch` swap never do):
 *
 * - **Before the listener binds**, every desktop session an earlier run left
 *   is deleted, under the desktop app or not: a killed engine's sessions sign
 *   no one in again. A `--watch` restart in the same process (a server taking
 *   over the state of the one it replaces) deletes nothing: the sessions are
 *   this process's own, handed over. Unless it will not serve them itself
 *   (sign-in turned off in the new config): then the process forgets them and
 *   their rows are deleted.
 * - **Under the desktop marker**, the process's desktop channel answers
 *   session requests through this server's auth instance, or, for an app
 *   nobody signs in to, with `no-sign-in`. The arming reads the environment
 *   and the address the server actually listens on.
 * - **The owner's first account**, under the same arming: after `no-owner`
 *   the desktop asks for it, and the server mints the claim token (replacing
 *   any unspent one) and answers the address of its first-account page with
 *   the token after `#token=`. One ask at a time, so two tokens never live.
 * - **At the server's stop**, the channel stops serving through it and its
 *   desktop sessions are deleted, awaited before the process exits. A stop for
 *   a `--watch` restart hands them over instead: the ledger stops vouching for
 *   them until the next server's issuer arms it again, and the pane stays
 *   signed in across the restart.
 */

type Env = Readonly<Record<string, string | undefined>>

/** An app nobody signs in to: no session, ever (`refused` when the channel is not armed). */
const noSignInIssuer = (armed: boolean): DesktopSessionIssuer => ({
  issue: () =>
    Effect.succeed(
      armed
        ? ({ ok: false, code: 'no-sign-in' } as const)
        : ({ ok: false, code: 'refused' } as const)
    ),
  endAll: Effect.void,
  handOver: Effect.void,
})

/** Nothing to release: the server does not serve the desktop app. */
const NOTHING_SERVED: DesktopSessionsRelease = { end: Effect.void, handOver: Effect.void }

/** Delete the desktop sessions an earlier run left; nothing for an app nobody signs in to. */
const endLeftoverDesktopSessions = (auth: ResolvedAppAuth): Effect.Effect<void> =>
  auth.runtime === undefined || auth.authInstance === undefined
    ? Effect.void
    : auth.runtime.endLeftoverDesktopSessions(auth.authInstance)

/** The longest a boot waits for handed-over desktop session rows to be deleted. */
const HANDED_OVER_END_WAIT_MS = 2000

/** The database refused to delete the desktop session rows. */
class DesktopSessionRowsError extends Data.TaggedError('DesktopSessionRowsError')<{
  readonly cause: unknown
}> {}

/** Delete every desktop session row through the database, for a server with no auth instance. */
const deleteDesktopSessionRows = (database: DatabaseService): Effect.Effect<void> =>
  Effect.tryPromise({
    try: () => {
      const sessions = authSessionsTable()
      return database.client
        .delete(sessions)
        .where(eq(sessions.signInMethod, DESKTOP_SIGN_IN_METHOD))
    },
    catch: (cause) => new DesktopSessionRowsError({ cause }),
  }).pipe(
    Effect.timeout(HANDED_OVER_END_WAIT_MS),
    // The statement carries no token, only the sign-in mark: its cause is safe to log.
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[auth] handed-over desktop sessions not deleted', cause))
    ),
    // effect-swallow: logged by the tapCause just above; a boot never fails on a clean-up
    Effect.ignore
  )

/**
 * A `--watch` restart whose server will not serve desktop sessions: the
 * process forgets the sessions handed to it, and their rows are deleted
 * (through the auth instance when the new config has one). Nothing when this
 * process never made one.
 */
const endHandedOverDesktopSessions = (
  auth: ResolvedAppAuth,
  database: DatabaseService
): Effect.Effect<void> =>
  Effect.suspend(() => {
    if (!processDesktopSessionLedger.forget()) return Effect.void
    return auth.runtime === undefined || auth.authInstance === undefined
      ? deleteDesktopSessionRows(database)
      : auth.runtime.endLeftoverDesktopSessions(auth.authInstance)
  })

/** Whether this server will make desktop sessions: the marker, the local origin, an auth instance. */
const servesDesktopSessions = (
  auth: ResolvedAppAuth,
  env: Env,
  bound: BoundAddress | undefined
): boolean =>
  isDesktopSessionArmed(env, bound) && auth.runtime !== undefined && auth.authInstance !== undefined

/** The server's mint of the owner's first-account token, its services provided. */
export type FirstAccountMint = Effect.Effect<FirstAccountTokenResult, unknown>

const FIRST_ACCOUNT_REFUSED: DesktopFirstAccountAnswer = { ok: false, code: 'refused' }

/** The tag of a failure, never its cause: a statement's parameters can carry a token's hash. */
const failureTagOf = (cause: Cause.Cause<unknown>): string => {
  const error = Cause.squash(cause)
  const tag =
    typeof error === 'object' && error !== null ? (error as { _tag?: unknown })._tag : undefined
  return typeof tag === 'string' ? tag : 'an unexpected failure'
}

/** Whether an address passes the contract's own pattern for a first-account address. */
const isFirstAccountUrl = Schema.is(DesktopFirstAccountGrantedFrameSchema.fields.url)

/**
 * The address a minted token opens, on the literal loopback address this
 * server bound (`127.0.0.1` or `[::1]`); `refused` before it bound, on any
 * other host, or for an address the contract would not carry.
 */
const firstAccountAnswerOf = (result: FirstAccountTokenResult): DesktopFirstAccountAnswer => {
  if (result.kind === 'has-owner') return { ok: false, code: 'has-owner' }
  const origin = literalLoopbackOrigin(boundServerOrigin())
  if (result.kind === 'closed' || origin === undefined) return FIRST_ACCOUNT_REFUSED
  const url = `${origin}${DESKTOP_FIRST_ACCOUNT_PATH}#token=${result.plaintext}`
  return isFirstAccountUrl(url) ? { ok: true, url } : FIRST_ACCOUNT_REFUSED
}

/**
 * The owner's first account, armed exactly as the sessions are: `refused`
 * when the channel is not armed or nothing can mint, `no-sign-in` for an app
 * nobody signs in to, else the address, one ask at a time. A failure is
 * logged by its tag, never its cause (a statement's parameters), and answered
 * `refused`.
 */
const firstAccountDoor = (
  auth: ResolvedAppAuth,
  armed: boolean,
  mint: FirstAccountMint | undefined
): Effect.Effect<DesktopFirstAccountAnswer> => {
  if (!armed || mint === undefined) return Effect.succeed(FIRST_ACCOUNT_REFUSED)
  if (auth.runtime === undefined || auth.authInstance === undefined)
    return Effect.succeed({ ok: false, code: 'no-sign-in' })
  const oneAtATime = Semaphore.makeUnsafe(1)
  return mint.pipe(
    oneAtATime.withPermits(1),
    Effect.map(firstAccountAnswerOf),
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError(
          `[auth] desktop first account not minted; answered refused: ${failureTagOf(cause)}`
        )
      )
    ),
    // effect-swallow: logged by the tapCause just above; the contract answers refused
    Effect.catchCause(() => Effect.succeed(FIRST_ACCOUNT_REFUSED))
  )
}

/**
 * Serve the desktop app's session requests through this server, under the
 * desktop marker. The release returned ends this server's desktop sessions,
 * or hands them to the next server of the process.
 */
const serveDesktopSessions = (
  auth: ResolvedAppAuth,
  env: Env,
  bound: BoundAddress | undefined,
  served: { readonly channel: () => DesktopChannel; readonly mint: FirstAccountMint | undefined }
): DesktopSessionsRelease => {
  if (!isDesktopEnv(env)) return NOTHING_SERVED
  const armed = isDesktopSessionArmed(env, bound)
  const { runtime, authInstance } = auth
  const issuer =
    runtime === undefined || authInstance === undefined
      ? noSignInIssuer(armed)
      : runtime.makeDesktopSessionIssuer(authInstance, armed)
  return served
    .channel()
    .serveSessions({ ...issuer, firstAccount: firstAccountDoor(auth, armed, served.mint) })
}

/**
 * At the real server boot, before its listener binds: delete an earlier run's
 * desktop sessions (none when the boot takes over a server of this process,
 * `takesOver`, and serves them itself), then serve the desktop app's
 * requests. Succeeds with the server's release.
 */
export const desktopSessionsAtBoot = (
  auth: ResolvedAppAuth,
  env: Env,
  boot: {
    readonly bound: BoundAddress | undefined
    readonly takesOver: boolean
    readonly database: DatabaseService
    /** The desktop channel served: the process's own, or a test's. */
    readonly channel?: () => DesktopChannel
    /** How this server mints the owner's first-account token; absent, every ask is refused. */
    readonly firstAccount?: FirstAccountMint
  }
): Effect.Effect<DesktopSessionsRelease> => {
  const { bound, takesOver, database, channel = processDesktopChannel, firstAccount } = boot
  const atStart = !takesOver
    ? endLeftoverDesktopSessions(auth)
    : servesDesktopSessions(auth, env, bound)
      ? Effect.void
      : endHandedOverDesktopSessions(auth, database)
  return atStart.pipe(
    Effect.andThen(
      Effect.sync(() => serveDesktopSessions(auth, env, bound, { channel, mint: firstAccount }))
    )
  )
}
