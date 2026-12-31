/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Effect } from 'effect'
import { pastTheAnswer } from '@/application/ports/services/write-context'

/**
 * Turns the services a piece of deferred work captured INSIDE a transaction
 * into the services it runs on once that transaction committed: the
 * transaction's own handles are swapped back for the ordinary ones.
 */
export type CommittedServices = <S>(services: Context.Context<S>) => Context.Context<S>

/** What an {@link AfterCommit} scope does with the work a write defers. */
export interface AfterCommitShape {
  /**
   * Keep `work` for when the enclosing transaction commits; outside one, run
   * it at once. `work` is handed the rebasing of its captured services.
   * Work deferred inside a transaction that rolls back never runs.
   */
  readonly defer: (
    work: (committed: CommittedServices) => Effect.Effect<void>
  ) => Effect.Effect<void>
  /**
   * Keep `first` for the very start of what the commit releases: once the
   * enclosing transaction commits, every piece of work kept this way runs, in
   * the order it was kept, BEFORE any work kept by {@link defer}; outside one,
   * run it at once. It is how the write generations move first after a
   * commit, before the automations, webhooks and AI signals that commit
   * starts (`record-change-announcement.ts`). Dropped on a rollback.
   */
  readonly deferFirst: (first: Effect.Effect<void>) => Effect.Effect<void>
}

/** Outside any enclosing transaction, deferred work runs where it stands. */
const RUN_AT_ONCE: AfterCommitShape = {
  defer: (work) => work((services) => services),
  deferFirst: (first) => first,
}

/**
 * The scope the side effects of a record write — its record automations, its
 * webhook deliveries, its AI-compute signal — are started in.
 *
 * A write normally commits its own transaction and starts them at once (the
 * default). When several writes are made in ONE transaction (a form
 * submission: the ledger row, the form's record, every row of every group),
 * the transaction's owner installs a scope that keeps them and starts them,
 * in the order they were deferred, only after the commit: a refused
 * submission starts nothing. Whatever was kept with `deferFirst` (the write
 * generations' bump) runs before all of them.
 */
export const AfterCommit = Context.Reference<AfterCommitShape>('sovrium/AfterCommit', {
  defaultValue: () => RUN_AT_ONCE,
})

/**
 * Run `work` once the enclosing transaction commits (at once outside one), on
 * the services it was given here, the transaction's handles swapped back for
 * the ordinary ones. Never fails.
 */
export const afterCommit = <R>(
  work: Effect.Effect<void, never, R>
): Effect.Effect<void, never, R> =>
  Effect.flatMap(Effect.context<R>(), (services) =>
    Effect.flatMap(AfterCommit, (scope) =>
      scope.defer((committed) =>
        // The write it follows is kept: what it starts is never stopped for the request's answer.
        Effect.provideContext(pastTheAnswer(work), committed(services))
      )
    )
  ).pipe(Effect.withSpan('records.after-commit'))

/**
 * Whether the current write already runs inside an enclosing transaction's
 * scope (a write made as one): a step that would open a transaction of its own
 * joins it instead.
 */
export const insideWriteUnit: Effect.Effect<boolean> = Effect.map(
  AfterCommit,
  (scope) => scope !== RUN_AT_ONCE
)
