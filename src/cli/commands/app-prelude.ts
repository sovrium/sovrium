/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The prelude every data-touching CLI command runs before it does its own work:
 * resolve the app config, then bring the database's schema forward.
 *
 * ## Why this is shared rather than copied
 *
 * `sovrium seed` owned this privately first, and `sovrium migrate` needs the
 * byte-identical sequence. Two copies would drift, and only one of them would
 * receive the next fix — the cause-restoration work the two-machine `sovrium migrate` design calls for lands in
 * exactly these functions.
 *
 * ## The one property that must not regress
 *
 * Every import below is DYNAMIC. `createAppLayer(...)` sits as an *argument
 * expression* at `src/index.ts:123`, so it performs database I/O while the
 * program value is being built — before any Effect runs. A single eager import
 * that reaches `src/infrastructure/layers/app-layer.ts` from here would
 * reintroduce the v0.23.0 deadlock: the process would die constructing the auth
 * instance, on precisely the databases these commands exist to repair.
 * A CLI migrate spec pins that as a behaviour by running with `DATABASE_URL` and
 * nothing else.
 */

import { Cause, Effect } from 'effect'
import { lazyImportSchema } from '@/cli/runtime/lazy-modules'
import { stopCommand } from '@/cli/runtime/run-command'
import { formatDiscoveredConfigNotice } from '@/domain/kernel/config-parsing/default-config-files'
import { printStderr } from '@/infrastructure/logging/cli-output'
import type { App } from '@/domain/models/app'
import type { AuthoredTableIds } from '@/domain/models/app/tables/authored-table-ids-service'

/**
 * The path reported when discovery finds nothing.
 *
 * Terminal rather than a refusal of its own: `requireApp` then prints the
 * byte-identical `Error: File not found: ./app.yaml` it printed before
 * discovery existed, so the failure contract is untouched.
 */
export const DEFAULT_CONFIG_FILE = './app.yaml'

/**
 * Stop the command with `message` on stderr and exit 1. There is no
 * partial-success exit code. The stop carries the message, which is what
 * `sovrium seed --report` records as `error`.
 */
export const refuse = (message: string): never => stopCommand(1, message)

/**
 * Resolve the config when no positional one was given.
 *
 * The change discovery made is purely additive — `app.yaml` still resolves (it
 * is candidate #1) and `app.yml` / `app.ts` now resolve too.
 */
export const discoverConfigFile = async (): Promise<string> => {
  const { discoverDefaultConfigFile } = await lazyImportSchema()
  const discovered = await discoverDefaultConfigFile(process.cwd())
  if (discovered === undefined) return DEFAULT_CONFIG_FILE

  printStderr(formatDiscoveredConfigNotice(discovered))
  return discovered
}

/**
 * A decoded config and the table ids its author WROTE — the second half is
 * what the decode alone can tell, and every migration needs it to read a table
 * rename (`rename-detection.ts`).
 */
export interface LoadedApp {
  readonly app: App
  readonly authoredTableIds: AuthoredTableIds
}

/** Load and decode the app config, refusing with the path the operator typed. */
export const requireApp = async (configFile: string): Promise<LoadedApp> => {
  if (!(await Bun.file(configFile).exists())) {
    return refuse(`Error: File not found: ${configFile}`)
  }

  const { loadSchemaFromFile } = await lazyImportSchema()
  const parsed = await loadSchemaFromFile(configFile).catch((error: unknown) =>
    refuse(
      `Error: Failed to parse ${configFile}: ${error instanceof Error ? error.message : String(error)}`
    )
  )

  const { decodeAppConfigObject } = await import('@/application/use-cases/config/decode-app-config')
  const decoded = decodeAppConfigObject(parsed)
  return decoded.valid
    ? { app: decoded.app, authoredTableIds: decoded.authoredTableIds }
    : refuse(
        `Error: ${configFile} is not a valid configuration:\n` +
          decoded.errors.map((error) => `  ${error}`).join('\n')
      )
}

/**
 * The two boot steps, and only those two.
 *
 * `runMigrations` must precede `initializeSchema` — the app's own tables carry
 * foreign keys into `auth.user`, which the migrations create.
 *
 * Deliberately NOT included: boot's best-effort post-schema steps
 * (attachment-URL backfill, connection seeding, agent-user sync, RAG
 * embedding). Those are startup concerns, and a command named `seed` or
 * `migrate` would then have side effects its name does not promise.
 *
 * `allowDestructive` is `sovrium migrate --allow-destructive`'s one-shot consent
 * to drop a table the config no longer declares while it still holds rows.
 * Every other caller omits it, so they refuse such a drop. `authoredTableIds`
 * is the decode's, handed on so a rename under an author-written id is read.
 * `env` names the app's database: the process's own, or that of an app an edit
 * is made on from outside its project.
 */
export const applyDatabaseMigrations = async (
  app: App,
  options: {
    readonly allowDestructive?: boolean
    readonly authoredTableIds?: AuthoredTableIds
    /** Called with the keys of the files a destructive drop owed a delete. */
    readonly onDroppedFiles?: (keys: readonly string[]) => void
  } = {},
  env: Readonly<Record<string, string | undefined>> = process.env
): Promise<void> => {
  const { parseDatabaseDialectConfig } =
    await import('@/domain/models/process-env/database/database-dialect')
  const { runMigrations } = await import('@/infrastructure/database/drizzle/migrate')
  const { initializeSchema } = await import('@/infrastructure/database/schema/schema-initializer')
  const { withOwnTablesOnly } = await import('@/domain/models/app/tables/source-service')
  const { ProcessEnv } = await import('@/application/ports/services/process-env')
  // A Promise helper every database verb awaits; the run stays here for them.
  return Effect.runPromise(
    Effect.gen(function* () {
      yield* runMigrations(parseDatabaseDialectConfig(env))
      // As at start: the engine's database never holds a table whose rows live
      // in an outside database, so the CLI creates none for it either.
      yield* initializeSchema(withOwnTablesOnly(app), options)
    }).pipe(Effect.provideService(ProcessEnv, env))
  )
}

/**
 * Why {@link applyDatabaseMigrations} would REFUSE this config, asked without
 * applying anything.
 *
 * Read-only against the live database, and the same planner
 * `sovrium migrate --dry-run` reports from — the two must not be able to
 * disagree about whether a change is possible, and the words an operator reads
 * from a `--watch` refusal are the words they would read from the command.
 *
 * ## Why it lives in the prelude rather than beside its caller
 *
 * This file and `migrate*.ts` are the enumerated set of CLI files permitted to
 * open the database (`cli-database` in `eslint/boundaries.config.ts`), and that
 * enumeration is the enforcement mechanism rather than an accident of history:
 * a directory glob would admit a new database-touching command silently. The
 * `--watch` pre-flight needs exactly this one read, so it asks for it HERE and
 * the set of files that may open a database is unchanged.
 *
 * ## A planner that could not RUN answers UNKNOWN, not "nothing in the way"
 *
 * An unreachable or unreadable database has not refused a change; it has failed
 * to answer. Those two are different verdicts and must not be the same value —
 * resolving `[]` on any error is something a caller cannot tell from
 * "nothing knowable stands in the way".
 *
 * If the `--watch` pre-flight read an empty list as a pass, `restartServer` would
 * stop the listener, the boot would fail on the same unreadable database, and so
 * would the rollback, which reads it too.
 *
 * So the outcome is a union, and the caller decides. Refusing is strictly better
 * on both branches: if the obstruction is transient the operator still has a
 * serving port and saves again, and if it is not, they get a message naming the
 * cause instead of a dead socket.
 *
 * @public
 */
export type DatabasePlanOutcome =
  /** The planner ran. `refusals` may be empty, and empty means what it says. */
  | { readonly kind: 'planned'; readonly refusals: readonly string[] }
  /** The planner could not ask the database. `cause` is what stopped it. */
  | { readonly kind: 'unanswerable'; readonly cause: string }

/** The sentence a cause carries, without its tag. */
const describePlanCause = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause)

export const planDatabaseRefusals = async (
  app: App,
  authoredTableIds: AuthoredTableIds,
  env: Readonly<Record<string, string | undefined>> = process.env,
  connectTimeoutSeconds?: number
): Promise<DatabasePlanOutcome> => {
  const { parseDatabaseDialectConfig } =
    await import('@/domain/models/process-env/database/database-dialect')
  const { planConfigTableChanges } = await import('@/infrastructure/database/schema/schema-dry-run')

  // `planConfigTableChanges` declares `E = never` — it opens its own read-only
  // handle inside `Effect.sync`, so a database that cannot be opened arrives as a
  // DEFECT rather than a typed failure. `catchCause` is therefore the one arm that
  // sees it, and `tapCause` sits BEFORE the recovery so the cause is logged rather
  // than only summarised into a sentence (standing rule E6).
  // Awaited by the reload pre-flight, which is no command: the run stays here.
  return Effect.runPromise(
    // Suspended: settings naming no database Sovrium reads are one more unanswerable question.
    Effect.suspend(() =>
      planConfigTableChanges(app, parseDatabaseDialectConfig(env), {
        authoredTableIds,
        ...(connectTimeoutSeconds === undefined ? {} : { connectTimeoutSeconds }),
      })
    ).pipe(
      Effect.map((changes): DatabasePlanOutcome => ({
        kind: 'planned',
        refusals: changes.flatMap((change) => change.refusals),
      })),
      Effect.tapCause((cause) =>
        Effect.logError('The migration pre-flight could not read the database', cause)
      ),
      Effect.catchCause((cause) =>
        Effect.succeed<DatabasePlanOutcome>({
          kind: 'unanswerable',
          cause: describePlanCause(Cause.squash(cause)),
        })
      )
    )
  )
}

/**
 * Whether the database `env` names answers, asked with the short time limit its
 * other readings have, before a plan that would wait much longer for it. Asked
 * within one change, which then remembers it (`unanswered-database.ts`).
 */
export const databaseAnswers = async (
  env: Readonly<Record<string, string | undefined>>
): Promise<boolean> => {
  const { parseDatabaseDialectConfig } =
    await import('@/domain/models/process-env/database/database-dialect')
  const config = (() => {
    try {
      return parseDatabaseDialectConfig(env)
    } catch {
      // Settings that name no database Sovrium reads: the plan says so itself.
      return undefined
    }
  })()
  if (config?.dialect !== 'postgres') return true
  const { answersOf } = await import('@/infrastructure/database/unanswered-database')
  const { readTakenTables } = await import('@/infrastructure/database/live-taken-schema')
  // Awaited by the guarded writer, which is no command: the run stays here.
  await Effect.runPromise(readTakenTables(config))
  return !answersOf(config.databaseUrl).isUnanswered()
}

/** What `sovrium refresh` learned of one view: refreshed, or the reason it was not. */
export interface ViewRefreshOutcome {
  readonly viewId: string
  readonly failure: string | undefined
}

/**
 * Recompute each of `views` on the PostgreSQL database `DATABASE_URL` names,
 * one after the other, then close the connection. A view PostgreSQL refuses to
 * recompute, or that runs past the recompute's time limit, keeps its rows; its
 * reason is reported and the next view still runs. Gated on the engine itself,
 * whatever its caller checked: on SQLite there is nothing to recompute, and
 * every view answers that it is always current. Here because this file is the
 * one CLI file that may open the database without the runtime (`cli-database`).
 */
export const refreshMaterializedViews = async (
  views: ReadonlyArray<{ readonly viewId: string; readonly concurrently: boolean }>
): Promise<readonly ViewRefreshOutcome[]> => {
  const { parseDatabaseDialectConfig } =
    await import('@/domain/models/process-env/database/database-dialect')
  if (parseDatabaseDialectConfig(process.env).dialect !== 'postgres') {
    return views.map((view) => ({ viewId: view.viewId, failure: undefined }))
  }
  const { getDb, releaseDbClient } = await import('@/infrastructure/database/drizzle/db-bun')
  const { getPgDb } = await import('@/infrastructure/database/drizzle/portable-db')
  const { describeRefreshFailure, refreshMaterializedView } =
    await import('@/infrastructure/database/views/materialized-view-refresh')
  const client = getPgDb({ client: getDb(), dialect: { kind: 'postgres' } })
  const refreshOne = (view: (typeof views)[number]) =>
    Effect.runPromise(
      refreshMaterializedView(client, view).pipe(
        Effect.match({
          onSuccess: (): ViewRefreshOutcome => ({ viewId: view.viewId, failure: undefined }),
          onFailure: (error): ViewRefreshOutcome => ({
            viewId: view.viewId,
            failure: describeRefreshFailure(error),
          }),
        })
      )
    )
  try {
    return await views.reduce<Promise<readonly ViewRefreshOutcome[]>>(
      async (done, view) => [...(await done), await refreshOne(view)],
      Promise.resolve([])
    )
  } finally {
    await releaseDbClient()
  }
}
