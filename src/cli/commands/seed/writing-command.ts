/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A seed run as a WRITING COMMAND: what `sovrium seed` and `sovrium import
 * --apply` wrap their write phase in, so a server running on the same
 * database shows what they wrote on its next read.
 *
 * On PostgreSQL the command sends a signed notice after each commit and a
 * closing one from a finalizer (`command-write-notices.ts`), and handles
 * `SIGINT` and `SIGTERM` so the closing notice still leaves: the write stops
 * at the next table, the closing notice says every table may have moved, and
 * the command ends with the signal's exit code and no success line. A second
 * signal is not handled: it stops the process at once, as a forced stop does.
 *
 * On SQLite nothing is added: the server sees any other connection's commit
 * through `PRAGMA data_version`, and a signal ends the command as it always did.
 *
 * Never wrapped around a server's own `app/seed` step: the role-`all` server
 * has no peer on its database to tell.
 */

import { Data, Effect } from 'effect'
import { SIGNAL_EXIT, type InterruptSignal } from '@/cli/commands/import/interrupt-signals'
import { CliExit } from '@/cli/runtime/run-command'
import { commandWriteNotices } from '@/infrastructure/server/cache/command-write-notices'
import type { Scope } from 'effect'

/** The reason a stopped run's write ends with: it carries the signal received. */
class StoppedBySignal extends Error {
  constructor(readonly signal: InterruptSignal) {
    super(`stopped by ${signal}`)
  }
}

/** How the write ended, carried through the scope so its closing notice leaves first. */
class WriteEnded extends Data.TaggedError('WriteEnded')<{ readonly outcome: unknown }> {}

/** A signal that never fires: a run nothing can stop. */
const NEVER_STOPPED = new AbortController().signal

/**
 * Route `SIGINT` and `SIGTERM` to an abort for as long as the scope is open,
 * each handled once: after the first, the default behaviour is back.
 */
const stopOnSignals: Effect.Effect<AbortSignal, never, Scope.Scope> = Effect.acquireRelease(
  Effect.sync(() => {
    const controller = new AbortController()
    const handlers = (['SIGINT', 'SIGTERM'] as const).map((signal) => {
      const handler = (): void => controller.abort(new StoppedBySignal(signal))
      process.once(signal, handler)
      return [signal, handler] as const
    })
    return { signal: controller.signal, handlers }
  }),
  ({ handlers }) =>
    Effect.sync(() => handlers.forEach(([signal, handler]) => process.off(signal, handler)))
).pipe(Effect.map(({ signal }) => signal))

/**
 * What a run the command was stopped in the middle of ends with: once a stop
 * was asked, whatever the write ended with is its consequence (a refusal may
 * have wrapped the abort), so the stop is what the command reports.
 */
const stopOf = (error: unknown, stop: AbortSignal): unknown => {
  const { reason } = stop
  return stop.aborted && reason instanceof StoppedBySignal
    ? new CliExit({
        code: SIGNAL_EXIT[reason.signal],
        stderr: `Seeding stopped by ${reason.signal}: the tables written before the stop are kept.`,
      })
    : error
}

/**
 * Run the write phase `write` as a writing command. `write` receives the
 * signal it checks between tables (`AbortSignal.throwIfAborted`); its outcome
 * is answered as it is, except a stop by signal, which becomes the command's
 * exit with the signal's code.
 */
export const asWritingCommand = <A>(write: (stop: AbortSignal) => Promise<A>): Promise<A> =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const notifying = yield* commandWriteNotices
        const stop = notifying ? yield* stopOnSignals : NEVER_STOPPED
        return yield* Effect.tryPromise({
          try: () => write(stop),
          catch: (error) => new WriteEnded({ outcome: stopOf(error, stop) }),
        })
      })
    )
  ).catch((error: unknown) => {
    // Once the closing notice left, the write's own outcome goes on as it was.
    throw error instanceof WriteEnded ? error.outcome : error
  })

/**
 * Run `write` as a command that writes without stopping between tables: a run
 * of an automation from the shell. Its notices leave as a seed's do, one after
 * each commit and a closing one however the run ends. A signal ends it as it
 * ends any command: every commit made before it has already sent its notice.
 */
export const asNotifyingCommand = <A>(write: () => Promise<A>): Promise<A> =>
  Effect.runPromise(
    Effect.scoped(
      Effect.andThen(
        commandWriteNotices,
        Effect.tryPromise({
          try: write,
          catch: (error) => new WriteEnded({ outcome: error }),
        })
      )
    )
  ).catch((error: unknown) => {
    throw error instanceof WriteEnded ? error.outcome : error
  })
