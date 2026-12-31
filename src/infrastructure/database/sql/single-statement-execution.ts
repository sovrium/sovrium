/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Data, Effect } from 'effect'
import { ConfigRejectedError } from '@/domain/errors/config-rejected'
import { driverErrorCodeOf } from '@/domain/errors/driver-failure'
import { SQLExecutionError, type TransactionLike } from './sql-execution'
import { prepareOneSqliteStatement } from './sqlite-statement-prepare'
import type { Database as BunSqlite } from 'bun:sqlite'

/**
 * A DDL text the single-statement executor refused: it holds more than one
 * statement or a NUL (`several`), or it does not start with a word the engine writes
 * (`first-word`), so the driver could take a path that runs every statement.
 */
export class SeveralStatementsError extends Data.TaggedError('SeveralStatementsError')<{
  readonly sql: string
  readonly reason: 'several' | 'first-word'
}> {}

/**
 * The words a DDL text the engine writes starts with (`GRANT` and `REVOKE` for
 * the privileges of the database functions' roles). `COPY`, which Bun's driver
 * sends whole, is not one.
 */
const ENGINE_FIRST_WORD = /^\s*(?:CREATE|ALTER|DROP|COMMENT|REFRESH|GRANT|REVOKE)\b/i

/** The value bound to every text: it makes Bun's driver parse, never send whole. */
const ONE_TYPED_VALUE: readonly unknown[] = [0]

/** PostgreSQL's code for a text it refused to parse as one prepared statement. */
const SYNTAX_ERROR = '42601'

const failedWith =
  (sql: string) =>
  (error: unknown): SQLExecutionError =>
    new SQLExecutionError({ message: `SQL execution failed: ${String(error)}`, sql, cause: error })

/**
 * On PostgreSQL: the text with exactly one typed bound value, which it never
 * references. Bun's driver then uses the extended protocol (an empty array, or
 * none, selects the simple protocol, which runs every statement), and the
 * server parses the whole text before running anything: a text holding a
 * second statement is refused (`cannot insert multiple commands into a
 * prepared statement`), and so is one referencing a parameter.
 */
const runOnPostgres = (
  tx: TransactionLike,
  sql: string
): Effect.Effect<readonly unknown[], SQLExecutionError | SeveralStatementsError> =>
  Effect.tryPromise({ try: () => tx.unsafe(sql, ONE_TYPED_VALUE), catch: failedWith(sql) }).pipe(
    Effect.mapError((error): SQLExecutionError | SeveralStatementsError =>
      driverErrorCodeOf(error.cause) === SYNTAX_ERROR && /multiple commands/i.test(error.message)
        ? new SeveralStatementsError({ sql, reason: 'several' })
        : error
    )
  )

/**
 * On SQLite: prepare the text (which compiles its first statement only), refuse
 * when that statement is not the start of the text or the rest of the text
 * holds another, then run the statement prepared, never the text.
 */
const runOnSqlite = (
  client: Readonly<BunSqlite>,
  sql: string
): Effect.Effect<readonly unknown[], SQLExecutionError | SeveralStatementsError> =>
  Effect.try({
    try: () => {
      const statement = prepareOneSqliteStatement(client, sql)
      if (statement === undefined) return 'several' as const
      try {
        statement.run()
      } finally {
        statement.finalize()
      }
      return 'ran' as const
    },
    catch: failedWith(sql),
  }).pipe(
    Effect.flatMap((outcome) =>
      outcome === 'ran'
        ? Effect.succeed([] as readonly unknown[])
        : Effect.fail(new SeveralStatementsError({ sql, reason: 'several' }))
    )
  )

/**
 * Run a DDL text carrying configuration text as exactly ONE statement, decided
 * by the database itself. Every execution of configuration SQL goes through
 * here: never `TransactionLike.unsafe` with no value, never `exec` or `run` on
 * the text. A text whose first word is not one the engine writes is refused
 * without reaching the driver.
 */
export const executeSingleStatement = (
  tx: TransactionLike,
  sql: string
): Effect.Effect<readonly unknown[], SQLExecutionError | SeveralStatementsError> => {
  // A NUL ends the text for both drivers' parsers: never one statement as written.
  if (sql.includes('\u0000'))
    return Effect.fail(new SeveralStatementsError({ sql, reason: 'several' }))
  if (!ENGINE_FIRST_WORD.test(sql)) {
    return Effect.fail(new SeveralStatementsError({ sql, reason: 'first-word' }))
  }
  if (tx.dialect === 'postgres') return runOnPostgres(tx, sql)
  return tx.sqliteClient === undefined
    ? Effect.fail(failedWith(sql)(new Error('no SQLite handle to prepare the statement on')))
    : runOnSqlite(tx.sqliteClient, sql)
}

/** {@link executeSingleStatement} for engine DDL that carries configuration text, in order. */
export const executeSingleStatements = (
  tx: TransactionLike,
  statements: readonly string[]
): Effect.Effect<void, SQLExecutionError | SeveralStatementsError> =>
  Effect.forEach(statements, (sql) => executeSingleStatement(tx, sql), { discard: true })

/**
 * A refusal of the boot, carrying the sentence the operator reads. The cause
 * is a config refusal: the start prints it as prose, never as a crash to report.
 */
export const refuseBoot = (message: string): SQLExecutionError =>
  new SQLExecutionError({ message, cause: new ConfigRejectedError(message) })

/**
 * {@link executeSingleStatement} for a DDL text the `postgres` block's steps
 * write from validated names and spellings: a refusal of the executor (which
 * the reading at load leaves no room for) is reported as a failed statement.
 */
export const executeBlockDdl = (
  tx: TransactionLike,
  sql: string
): Effect.Effect<void, SQLExecutionError> =>
  executeSingleStatement(tx, sql).pipe(
    Effect.asVoid,
    Effect.catchTag('SeveralStatementsError', (error) =>
      Effect.fail(
        new SQLExecutionError({
          message: `SQL execution failed: the database refused the statement as more than one (${error.reason})`,
          sql: error.sql,
        })
      )
    )
  )
