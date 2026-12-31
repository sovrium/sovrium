/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a server's stop needs beyond the socket and the runtime
 * (`bun-listener.ts`), and the step of it that closes the automation runs this
 * server owns (`closeRunsAtStop`).
 */

import { Context, Effect } from 'effect'
import { RunOwner } from '@/application/ports/services/run-owner'
import { closeRunsAtStop } from '@/application/use-cases/automations/reap-interrupted-runs'
import type { App } from '@/domain/models/app'
import type { DomainContext } from '@/infrastructure/server/domain-runtime'

/**
 * What a stop needs to know beyond the socket and the runtime.
 */
export interface StopOptions {
  /**
   * End the desktop app's sessions this server made, first: before the drain,
   * so the shutdown watchdog never cuts it. It carries its own time limit.
   * Absent, nothing is ended.
   */
  readonly endDesktopSessions?: Effect.Effect<void>
  /**
   * Close the automation runs this server owns, given the grace each run still
   * executing gets to end on its own; run once the socket is closed, while the
   * services the runs write through are still up. Absent, nothing is closed.
   */
  readonly closeOwnRuns?: (graceMs: number) => Effect.Effect<unknown, unknown>
  /**
   * The telemetry teardown itself, injected so a test can observe whether it
   * was reached. Defaults to the real one. It is a parameter rather than a
   * `mock.module()` because that call contaminates Bun's module cache for every
   * other test file in the process (CLAUDE.md).
   */
  readonly telemetryShutdown?: () => Promise<void>
  /**
   * Where a swallowed teardown failure is reported. Defaults to `logError`.
   *
   * It exists for the same reason `telemetryShutdown` does, and only for that
   * reason: the failure below is absorbed, so the ONLY evidence it happened is
   * the log line — and a test cannot observe a line written by the module-level
   * `logError` helper without `mock.module()`, which is banned. Injecting the
   * sink is what makes "it is logged, with its cause" an assertion rather than
   * a claim in a comment.
   */
  readonly logFailure?: (message: string, cause: unknown) => void
}

/**
 * The most the close of this server's own runs may take, well inside the
 * shutdown watchdog (`lifecycle.ts`, 5 s). Cut there, a run is left to the
 * lapse of its hold (on SQLite, where no hold lapses and the next runtime of
 * the same process spares it, to the stuck-run sweep while it is `running`, to
 * the next process's boot while it is `queued`), never half closed: its
 * journal is settled before its row is closed, and the close's statements are
 * one transaction. Cut after that
 * commit, only the history level of a closed run and the stop's one email are
 * left undone.
 */
const OWN_RUN_CLOSE_DEADLINE_MS = 3000

/** Run the stop's close of its own runs, bounded, its failure logged and absorbed. */
export const closeOwnRunsWithin = (
  options: StopOptions,
  graceMs: number,
  logFailure: (message: string, cause: unknown) => void
): Effect.Effect<void> =>
  options.closeOwnRuns === undefined
    ? Effect.void
    : options.closeOwnRuns(graceMs).pipe(
        Effect.timeoutOption(OWN_RUN_CLOSE_DEADLINE_MS),
        Effect.tapCause((cause) =>
          Effect.sync(() => logFailure("[server] this server's runs were not closed", cause))
        ),
        // effect-swallow: logged above; an unclosed run is closed once its hold lapses.
        Effect.ignoreCause
      )

/**
 * The stop's close of this server's own automation runs, read against the app
 * it served last: a `--watch` swap replaces it in `served`.
 */
export const ownRunCloser = (served: ReadonlyMap<'app', App>, context: DomainContext) => {
  // This runtime's own name, drawn with it: a later boot in the same process has another.
  const owner = Context.get(context, RunOwner).name
  return (graceMs: number) =>
    Effect.suspend(() => {
      const app = served.get('app')
      return app === undefined
        ? Effect.succeed<readonly string[]>([])
        : closeRunsAtStop(app, { graceMs, owner })
    }).pipe(Effect.provide(context))
}
