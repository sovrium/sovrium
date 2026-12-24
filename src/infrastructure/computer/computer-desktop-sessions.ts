/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Cause, Effect } from 'effect'
import {
  encodeFirstAccountAnswer,
  encodeSessionAnswer,
  type DesktopFirstAccountAnswer,
  type DesktopSessionAnswer,
} from './computer-desktop-frames'

/**
 * The session half of the desktop channel: the desktop asks for a
 * session with a keyed `session_request` on the engine's stdin, and the engine
 * answers one keyed `session` on its stdout. No HTTP route makes such a
 * session; this channel is the only door, and it opens only after the `hello`
 * of this spawn (a request before it, or under another key, is never read).
 *
 * The answer is written by the channel and nowhere else: the session's cookie
 * value is never logged, never written to a file, an environment variable or
 * an argument. A failure is logged by its cause, which never holds the value
 * (the value exists only once the session is made, and is then only encoded).
 */

/** What makes desktop sessions for the server this process serves. */
export interface DesktopSessionIssuer {
  /** A session for the app's owner, or the one `email` names: never fails, a failure is `refused`. */
  readonly issue: (email: string | undefined) => Effect.Effect<DesktopSessionAnswer>
  /** Delete every desktop session: the desktop app is gone. Never fails. */
  readonly endAll: Effect.Effect<void>
  /**
   * Stop vouching for the desktop sessions without deleting them: the server
   * a `--watch` restart boots in this process takes them over. Never fails.
   */
  readonly handOver: Effect.Effect<void>
  /**
   * The owner's first account: a one-time address of the app's own
   * first-account page, or why there is none. Never fails, a failure is
   * `refused`; absent, every ask is `refused`.
   */
  readonly firstAccount?: Effect.Effect<DesktopFirstAccountAnswer> | undefined
}

/** A server's release of the desktop sessions it served: at its stop, or handed to the next server. */
export interface DesktopSessionsRelease {
  /** Stop serving and wait for every desktop session to be deleted. */
  readonly end: Effect.Effect<void>
  /** Stop serving and keep the desktop sessions for the server booted in this one's place. */
  readonly handOver: Effect.Effect<void>
}

/** Answer when no server has said how to make sessions yet: the channel is not armed. */
const REFUSED: DesktopSessionAnswer = { ok: false, code: 'refused' }

/**
 * Answer one keyed request through `issuer` (or `refused` without one), and
 * write the answer with `writeFrame`. A defect in the issuer is logged by its
 * cause and answered `refused`, so a request always gets exactly one answer.
 */
export const answerSessionRequest = (
  issuer: DesktopSessionIssuer | undefined,
  request: { readonly key: string; readonly id: string; readonly email: string | undefined },
  io: { readonly writeFrame: (line: string) => void; readonly warn: (message: string) => void }
): Effect.Effect<void> =>
  (issuer === undefined ? Effect.succeed(REFUSED) : issuer.issue(request.email)).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        io.warn(
          `[auth] desktop session request failed; answered refused: ${Cause.pretty(cause).split('\n')[0] ?? ''}`
        )
      )
    ),
    Effect.catchCause(() => Effect.succeed(REFUSED)),
    Effect.flatMap((answer) =>
      Effect.sync(() => io.writeFrame(encodeSessionAnswer(request.key, request.id, answer)))
    ),
    Effect.withSpan('auth.desktop-session-request')
  )

/** Answer when no server says how to make the owner's first account. */
const NO_FIRST_ACCOUNT: DesktopFirstAccountAnswer = { ok: false, code: 'refused' }

/**
 * Answer one keyed `first_account_request` through `issuer` (or `refused`
 * without one), as exactly one `first_account` frame. The address carries a
 * one-time token: it is written by the channel and nowhere else, and a
 * failure is logged by its first line only, which never holds it.
 */
export const answerFirstAccountRequest = (
  issuer: DesktopSessionIssuer | undefined,
  request: { readonly key: string; readonly id: string },
  io: { readonly writeFrame: (line: string) => void; readonly warn: (message: string) => void }
): Effect.Effect<void> =>
  (issuer?.firstAccount ?? Effect.succeed(NO_FIRST_ACCOUNT)).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        io.warn(
          `[auth] desktop first-account request failed; answered refused: ${Cause.pretty(cause).split('\n')[0] ?? ''}`
        )
      )
    ),
    Effect.catchCause(() => Effect.succeed(NO_FIRST_ACCOUNT)),
    Effect.flatMap((answer) =>
      Effect.sync(() => io.writeFrame(encodeFirstAccountAnswer(request.key, request.id, answer)))
    ),
    Effect.withSpan('auth.desktop-first-account-request')
  )
