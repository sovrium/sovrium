/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { App } from '@/domain/models/app'
import type { AuthoredTableIds } from '@/domain/models/app/tables/authored-table-ids-service'

/**
 * The questions a restart-class `--watch` reload can answer BEFORE it stops the
 * running server.
 *
 * ## Why a pre-flight exists at all
 *
 * `restartServer` stops the listener and only then builds its replacement, so
 * everything that fails between those two moments costs the operator their
 * port — and, until this campaign, was reported as "the previous server is
 * still serving" while nothing was listening. Rolling the last-good app back is
 * the net that catches whatever gets through; refusing BEFORE the stop is
 * better than both, because the browser tab never even blinks.
 *
 * ## What belongs here, and what deliberately does not
 *
 * A check earns its place here when it is READ-ONLY, CHEAP, and decidable
 * against the same state the boot will see. Two are:
 *
 * - the migration plan, which `planConfigTableChanges` computes read-only
 *   against the live database — a column drop without `allowDestructive: true`
 *   is knowable without touching a row. It has THREE answers rather than two,
 *   and the third is why it belongs here: a planner that could not open the
 *   database at all is an unanswered question, and an unanswered question is
 *   refused on this side of the stop (see {@link unanswerableRefusal});
 * - the boot's environment gates (`validateBootEnvironment`: the required-env
 *   declaration, the operator's forms audience and the other switches), pure
 *   functions of the config and `process.env`, the same ones a hot save asks.
 *
 * CSS compilation is NOT here, and that is a judgement rather than an
 * oversight. Compiling a stylesheet is the single most expensive step of a
 * boot, so pre-flighting it would pay that cost twice on every successful
 * restart to save it on the rare failing one — and the rollback already returns
 * the operator a working port when it fails. A CLI start watch spec covers the
 * hot half of the same question, where a stylesheet failure never reaches a
 * stop at all because `design` is not a restart key.
 *
 * Everything reported here is a REFUSAL, in the words the operator has to act
 * on. An empty list means "nothing knowable stands in the way", never "this
 * will work".
 */

/** The sentence a tagged error carries, without its tag. */
const describeCause = (cause: unknown): string =>
  typeof cause === 'string' ? cause : cause instanceof Error ? cause.message : String(cause)

/**
 * A pre-flight that could not ask the database refuses, in the words the operator
 * has to act on.
 *
 * NOT "proceed and warn". The pre-flight's whole job is to keep a failure on the
 * safe side of `restartServer`'s stop, and a question nobody could answer is the
 * one case where proceeding costs the port outright: whatever stopped the planner
 * reading the database will stop the last-good app booting against it, so the
 * rollback is made of the same material as the fall. Measured, before this
 * existed: `[server] stopped` followed by "the previous configuration could not
 * be restored either" — a total outage nobody was told about.
 *
 * The cause is IN the sentence rather than only in the log. A refusal that says
 * "the pre-flight could not run" leaves the operator with nothing to fix, and the
 * two verdicts call for different actions: fix the config, or fix the database.
 */
const unanswerableRefusal = (cause: string): string =>
  `The migration pre-flight could not read the database, so this reload was refused before\n` +
  `anything was stopped — the server you have is still serving. Fix the database and save\n` +
  `again.\n  ${cause}`

/** The innermost sentence a refusal carries, through the wrappers around it. */
const innermostMessage = (error: unknown, depth = 0): string | undefined => {
  if (typeof error === 'string') return error === '' ? undefined : error
  if (typeof error !== 'object' || error === null || depth > 8) return undefined
  const { message, cause } = error as { readonly message?: unknown; readonly cause?: unknown }
  return typeof message === 'string' && message !== ''
    ? message
    : innermostMessage(cause, depth + 1)
}

/**
 * Why a hot `--watch` save must not swap in, or an empty list: the gates a
 * start runs over the decoded config (the operator's switches and the boot's
 * environment checks), asked BEFORE the swap. A refusal here is a refused
 * configuration in the gate's own words, never a fault: the running server
 * keeps serving the last good config.
 */
export const preflightHotReload = async (
  app: App,
  env: Readonly<Record<string, string | undefined>>
): Promise<readonly string[]> => {
  const { servedReloadApp } = await import('@/infrastructure/server/server-reload')
  const { Effect } = await import('effect')
  // The reload pre-flight is a Promise pipeline of the watcher, not a command.
  const result = await Effect.runPromise(servedReloadApp(app, env).pipe(Effect.result))
  if (result._tag !== 'Failure') return []
  return [innermostMessage(result.failure.cause) ?? describeCause(result.failure.cause)]
}

/** Why a restart-class reload must not proceed, or an empty list. */
export const preflightRestartReload = async (
  app: App,
  authoredTableIds: AuthoredTableIds
): Promise<readonly string[]> => {
  const { planDatabaseRefusals } = await import('./app-prelude')
  // The boot's own environment gates (required variables, the operator's forms
  // audience and the rest), asked once, as the hot path asks them.
  const [migration, gates] = await Promise.all([
    planDatabaseRefusals(app, authoredTableIds),
    preflightHotReload(app, process.env),
  ])
  return [
    ...(migration.kind === 'planned' ? migration.refusals : [unanswerableRefusal(migration.cause)]),
    ...gates,
  ]
}
