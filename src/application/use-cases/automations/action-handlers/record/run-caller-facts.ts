/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Who a run acts for, read once per run rather than once per record call.
 *
 * A record step a person started reads her standing (not banned, still an
 * account), her role, her groups, her `user_access` roles and the records
 * assigned to her before it reads or writes anything, so a code step listing
 * records twenty times would read all of it twenty times, identically. Each
 * run keeps what it read in a cell of its own ({@link RunCallerFacts}) and its
 * later record calls reuse it:
 *
 * - only for the run's own caller, never for anyone else a step names (the cell
 *   is the run's, and its caller never changes within it);
 * - only inside the run: the cell lives on the run's context and is gone
 *   with it, so every run reads its caller afresh and a change to someone's
 *   role or grants applies from the next run;
 * - for at most {@link RUN_CALLER_REUSE_MS}: a run still working after that
 *   reads its caller again before its next call;
 * - a failed reading is never kept, so it is read again next time.
 *
 * What is kept are the FACTS, never a verdict: every read and write still goes
 * through the one authorisation evaluator, with the table's row rules, field
 * rules and not-found answer, exactly as before.
 */

import { Clock, Effect, MutableRef } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type { ActionHandler } from '../shared'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'

/** How long a run reuses what it read about its caller, in milliseconds. */
export const RUN_CALLER_REUSE_MS = 30_000

/** One reading about the caller as the run made it, and when. */
interface Kept {
  readonly value: unknown
  readonly at: number
}

/**
 * One run's cell of what it read about its caller, each reading under a key
 * naming the fact and its arguments (`role`, `assignments:tickets:reviewer`).
 */
export interface RunCallerFacts {
  /** The reading kept under `key` at most {@link RUN_CALLER_REUSE_MS} before `now`, if any. */
  readonly recall: (key: string, now: number) => { readonly value: unknown } | undefined
  /** Keep a reading under `key`. */
  readonly keep: (key: string, kept: Kept) => void
}

/** An empty cell, for one run. */
export const createRunCallerFacts = (): RunCallerFacts => {
  // A cell is the point: the run's record calls write it as they read, and
  // later calls read it. Each reading kept replaces the map.
  const facts = MutableRef.make<ReadonlyMap<string, Kept>>(new Map())
  return {
    recall: (key, now) => {
      const kept = MutableRef.get(facts).get(key)
      return kept !== undefined && now - kept.at < RUN_CALLER_REUSE_MS
        ? { value: kept.value }
        : undefined
    },
    keep: (key, kept) => MutableRef.update(facts, (known) => new Map([...known, [key, kept]])),
  }
}

/**
 * `read` for `userId`, through the run's cell: the reading kept under `key`
 * within the reuse window when there is one, else read now and kept when it
 * succeeded. Any other user than the run's caller is read every time.
 */
const recalled =
  (cell: RunCallerFacts, caller: string) =>
  <A, E, R>(key: string, userId: string, read: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    userId !== caller
      ? read
      : Effect.flatMap(Clock.currentTimeMillis, (now) => {
          const kept = cell.recall(key, now)
          return kept !== undefined
            ? // The cell holds under `key` only what this same read answered.
              Effect.succeed(kept.value as A)
            : Effect.tap(read, (value) => Effect.sync(() => cell.keep(key, { value, at: now })))
        })

/**
 * `program` with the run's caller read through `cell`: the account repository
 * and the data-source repository it sees answer the caller's standing, role,
 * groups, `user_access` roles and assigned records from what the run already
 * read, and every other question from the repositories themselves.
 */
export const withRunCallerFacts = <A, E, R>(
  cell: RunCallerFacts,
  caller: string,
  program: Effect.Effect<A, E, R>
): Effect.Effect<A, E, R | AuthRepository | DataSourceRepository | OrganizationBoundary> =>
  Effect.gen(function* () {
    const auth = yield* AuthRepository
    const source = yield* DataSourceRepository
    const recall = recalled(cell, caller)
    return yield* program.pipe(
      Effect.provideService(AuthRepository, {
        ...auth,
        isActiveUser: (userId) => recall('active', userId, auth.isActiveUser(userId)),
        getUserRole: (userId) => recall('role', userId, auth.getUserRole(userId)),
        getUserGroups: (userId) => recall('groups', userId, auth.getUserGroups(userId)),
      }),
      Effect.provideService(DataSourceRepository, {
        ...source,
        fetchUserAccessRoles: (userId) =>
          recall('accessRoles', userId, source.fetchUserAccessRoles(userId)),
        fetchUserAssignments: (userId, tableSlug, role) =>
          recall(
            `assignments:${tableSlug}:${role ?? ''}`,
            userId,
            source.fetchUserAssignments(userId, tableSlug, role)
          ),
      })
    )
  }).pipe(Effect.withSpan('automations.with-run-caller-facts'))

/**
 * A record handler whose calls read the run's caller once per run
 * ({@link withRunCallerFacts}). A run nobody started by hand, or one whose
 * context carries no cell, runs the handler unchanged.
 */
export const readingCallerOncePerRun =
  (handler: ActionHandler): ActionHandler =>
  (action, app, automation, runContext) => {
    const program = handler(action, app, automation, runContext)
    const { callerFacts, userId } = automation
    return callerFacts === undefined || userId === undefined || automation.startedByHand !== true
      ? program
      : withRunCallerFacts(callerFacts, userId, program)
  }
