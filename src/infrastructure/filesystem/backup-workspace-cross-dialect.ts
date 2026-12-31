/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { join } from 'node:path'
import { Effect } from 'effect'
import {
  CrossDialectCopyFailure,
  SchemaBuildFailure,
  type ArchivedUploadsInput,
  type SchemaBuildRequest,
} from '@/application/ports/services/backup-workspace'
import {
  openedPostgresAddress,
  withoutOpenedPassword,
} from '@/infrastructure/database/postgres-address'
import { copySqliteIntoPostgres } from '@/infrastructure/database/sqlite-to-postgres-copy'
import { SqliteToPostgresCopyError } from '@/infrastructure/database/sqlite-to-postgres-copy-statements'
import { startMigrateChild, stopMigrateChild } from '@/infrastructure/process/migrate-child'

/**
 * The two long-running steps of a SQLite-to-PostgreSQL restore, as the backup
 * port runs them: each schema build in a child process, and the row copy.
 * Both settle before an interruption completes — the child is stopped and
 * awaited, the copy aborted and rolled back — so nothing either holds on the
 * database outlives the restore that started it.
 */

/** What `cause` says, the password of the database's address left out. */
const shown = (databaseUrl: string, cause: unknown): string =>
  withoutOpenedPassword(databaseUrl, cause instanceof Error ? cause.message : String(cause))

/**
 * Run `sovrium migrate` against one database in a child process; its output on
 * failure. Interrupting the build stops the child and waits for it to exit.
 * A PostgreSQL build is given the whole address Sovrium's own connection resolved,
 * and starts no program of `project`.
 */
export const buildSchemaInChild = (request: SchemaBuildRequest, project: string) =>
  Effect.acquireUseRelease(
    // Starting can throw — the child's directories cannot be created, or the
    // program cannot be spawned — and that is a build that did not happen.
    Effect.try({
      try: () =>
        startMigrateChild({
          databaseUrl:
            request.dialect === 'postgres'
              ? openedPostgresAddress(request.databaseUrl).whole
              : request.databaseUrl,
          configPath: request.configPath,
          project,
          dataDirectory: join(request.scratchDirectory, `${request.dialect}-data`),
        }),
      catch: (cause) =>
        new SchemaBuildFailure({
          dialect: request.dialect,
          output: shown(request.databaseUrl, cause),
        }),
    }),
    (child) =>
      Effect.tryPromise({
        try: () => child.outcome,
        catch: (cause) =>
          new SchemaBuildFailure({
            dialect: request.dialect,
            output: shown(request.databaseUrl, cause),
          }),
      }).pipe(
        Effect.flatMap((outcome) =>
          outcome.ok
            ? Effect.void
            : Effect.fail(
                new SchemaBuildFailure({
                  dialect: request.dialect,
                  output: shown(request.databaseUrl, outcome.output),
                })
              )
        )
      ),
    // effect-promise: total -- stopMigrateChild only kills and awaits `exited`, which never rejects
    (child) => Effect.promise(() => stopMigrateChild(child))
  )

const asCopyFailure = (databaseUrl: string, cause: unknown): CrossDialectCopyFailure =>
  cause instanceof SqliteToPostgresCopyError
    ? new CrossDialectCopyFailure({
        table: cause.table,
        column: cause.column,
        rowId: cause.rowId,
        problem: cause.problem,
      })
    : new CrossDialectCopyFailure({
        table: 'the database',
        column: undefined,
        rowId: undefined,
        problem: shown(databaseUrl, cause),
      })

/**
 * Copy the rows, naming the table, column and row a failure stopped at, and
 * answer the archived uploads the copy left in the backup.
 * Interrupting the copy aborts it between batches and waits until its
 * transaction has rolled back, so nothing it holds outlives it.
 */
export const copyRows = (sqlitePath: string, databaseUrl: string, uploads: ArchivedUploadsInput) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const controller = new AbortController()
      const copy = copySqliteIntoPostgres(sqlitePath, databaseUrl, uploads, controller.signal)
      // Observed here so an abandoned copy never surfaces as an unhandled rejection.
      copy.catch(() => undefined)
      return { controller, copy }
    }),
    ({ copy }) =>
      Effect.tryPromise({
        try: () => copy,
        catch: (cause) => asCopyFailure(databaseUrl, cause),
      }).pipe(
        Effect.map(({ tables, leftBehind, undescribed, folderStore }) => ({
          rows: tables.reduce((total, table) => total + table.rows, 0),
          leftBehind,
          undescribed,
          folderStore,
        }))
      ),
    ({ controller, copy }) =>
      // effect-promise: total -- both branches of the settled copy resolve to undefined
      Effect.promise(() => {
        controller.abort()
        return copy.then(
          () => undefined,
          () => undefined
        )
      })
  )
