/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Duration, Effect, Exit } from 'effect'
import { builtDriverHandles } from '@/infrastructure/database/drizzle/db-bun'
import { logError } from '@/infrastructure/logging/logger'
import { installWriteNotifier } from './write-generations'
import {
  readNotificationKey,
  signedAllNotice,
  signedWriteNotice,
  WriteNoticeError,
  WRITES_CHANNEL,
} from './write-notice'
import type { NotificationKey } from '@/infrastructure/database/notification-signature'
import type { SQL } from 'bun'
import type { Scope } from 'effect'

/**
 * The write notices of a writing command on PostgreSQL: how `sovrium seed`,
 * `sovrium import --apply` and a hosted seed tell the role-`all` server on the
 * same database what they wrote, within the second.
 *
 * While the command writes, every bump of its write generations sends a
 * signed notice on `sovrium_writes` naming the tables of that commit: the
 * bump runs after the commit, so the notice is the first statement after it,
 * and PostgreSQL never delivers a notice for a write a reader cannot yet see.
 * When the command ends, its finalizer sends ONE closing notice: the tables
 * its notices named when it succeeded and every notice went out, otherwise
 * `all` (it failed, was stopped by a signal it handles, or a notice was lost),
 * so a commit whose own notice never left is still announced.
 *
 * A command killed outright (`SIGKILL`, a crash) between a commit and its
 * notice leaves that one commit to the ceiling: the one edge ADR-070 D11
 * states and accepts. Keep the notice the first statement after its commit;
 * batching or deferring notices widens that edge.
 *
 * On SQLite there is nothing to send: the server's `data_version` probe sees
 * any other connection's commit.
 */

/** How long one notice may take before it counts as lost. */
const NOTICE_TIMEOUT = Duration.seconds(5)

/** What the notifier remembers of the run. */
interface NoticeRun {
  readonly pool: SQL
  readonly key: NotificationKey
  /** Every table a notice named. */
  readonly named: Set<string>
  /** Whether every notice went out. */
  lost: boolean
}

/** Send one signed payload on the channel, within the timeout. */
const send = (pool: SQL, payload: string): Effect.Effect<void, unknown> =>
  Effect.tryPromise({
    try: () => pool.notify(WRITES_CHANNEL, payload),
    catch: (cause) => new WriteNoticeError({ cause }),
  }).pipe(Effect.timeout(NOTICE_TIMEOUT), Effect.withSpan('cache.send-write-notice'))

/** The notice of one commit: its tables, remembered for the closing notice. */
const noticeOf =
  (run: NoticeRun) =>
  (tables: readonly string[]): Effect.Effect<void, unknown> => {
    const payload = signedWriteNotice(run.key, tables)
    if (payload === undefined) return Effect.void
    tables.forEach((table) => run.named.add(table))
    return send(run.pool, payload).pipe(
      Effect.tapCause(() =>
        Effect.sync(() => {
          run.lost = true
        })
      )
    )
  }

/**
 * The closing notice: the tables named when the command succeeded and nothing
 * was lost, else `all`. Nothing when the command wrote nothing and succeeded.
 * Never fails: what could not be sent is logged with its cause.
 */
const closingNotice = (run: NoticeRun, exit: Exit.Exit<unknown, unknown>): Effect.Effect<void> => {
  const complete = Exit.isSuccess(exit) && !run.lost
  const payload = complete ? signedWriteNotice(run.key, [...run.named]) : signedAllNotice(run.key)
  if (payload === undefined) return Effect.void
  return send(run.pool, payload).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError(
          '[write-notices] the closing notice could not be sent: a running server shows these writes within five minutes, or at once after a restart',
          cause
        )
      )
    ),
    Effect.ignoreCause
  )
}

/** The same as `commandWriteNotices`, on `pool`: for a writer that opened no database of its own. */
export const commandWriteNoticesOn = (pool: SQL): Effect.Effect<boolean, never, Scope.Scope> =>
  Effect.gen(function* () {
    const key = yield* readNotificationKey(pool).pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() =>
          logError(
            '[write-notices] the notice signing key could not be read: a running server shows this command’s writes within five minutes, or at once after a restart',
            cause
          )
        )
      ),
      Effect.option
    )
    if (key._tag === 'None') return false
    const run: NoticeRun = { pool, key: key.value, named: new Set(), lost: false }
    yield* Effect.acquireRelease(
      Effect.sync(() => installWriteNotifier(noticeOf(run))),
      (remove, exit) => Effect.sync(remove).pipe(Effect.andThen(closingNotice(run, exit)))
    )
    return true
  }).pipe(Effect.withSpan('cache.command-write-notices'))

/**
 * Send the command's write notices for as long as the scope is open, and its
 * closing notice when it closes, however it closes. Answers whether notices
 * are sent: `false` on SQLite, and when the signing key cannot be read (logged:
 * the server then shows these writes within five minutes).
 */
export const commandWriteNotices: Effect.Effect<boolean, never, Scope.Scope> = Effect.suspend(
  () => {
    const pool = builtDriverHandles().primary
    return pool === undefined ? Effect.succeed(false) : commandWriteNoticesOn(pool)
  }
)
