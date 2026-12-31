/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * {@link DatabaseFunctionRepository} over the app's PostgreSQL database.
 *
 * Each call is ONE transaction, and everything it changes about the
 * connection is local to that transaction:
 *  - `SET TRANSACTION READ ONLY`, so a body cannot write whatever it says;
 *  - `set_config('statement_timeout', '5s', true)`;
 *  - every declared secret's setting, its value for a role the secret lists
 *    and the empty string for any other, names and values bound
 *    (`secret-settings.ts`);
 *  - `set_config('role', <function role>, true)`, the transaction-local form
 *    of `SET LOCAL ROLE`, with the role bound as a value.
 * PostgreSQL undoes `SET LOCAL` and a local `set_config` at COMMIT and at
 * ROLLBACK alike, and the client hands a connection back to its pool only
 * once its transaction has ended, so a pooled connection never leaves a call
 * under the function role, read-only, or with the timeout: on success, on a
 * refusal, on a timeout (the statement is cancelled, the transaction rolled
 * back), and when the request is interrupted (the transaction still ends,
 * within the 5 seconds, before its connection is reused).
 *
 * What a body takes for the SESSION outlives a transaction: a setting changed
 * for the session (`set_config(…, false)`, a plain `SET`), which a call that
 * answers commits, an advisory lock, a temporary relation, and whatever else a
 * session can hold. So the call runs on a connection it reserves from the pool
 * and, once its transaction has ended however it ended, never hands it back:
 * it releases every session advisory lock (`pg_advisory_unlock_all()`) and
 * drops every temporary relation (`DISCARD TEMP`), so other sessions see
 * neither from that moment, then CLOSES the connection, which ends its session
 * and everything the session held, settings included. The pool forgets a
 * closed connection and opens a new one when a request needs it. A cleaning
 * that fails is followed by the close all the same; a close that fails is
 * logged with its cause, and the connection is still never released, so no
 * request is ever served it.
 *
 * At most half the request pool runs calls at once on an instance
 * (`concurrentCallBoundOf`): a call past that is refused before it reserves
 * anything, and the count of calls in flight is given back in the same
 * `finally` that closes the connection, whatever the call did. Proven
 * against a real server by `database-function-repository-live.pg.test.ts`.
 */

import { sql } from 'drizzle-orm'
import { Effect, Layer } from 'effect'
import {
  DatabaseFunctionCallError,
  DatabaseFunctionRepository,
  type DatabaseFunctionOutcome,
} from '@/application/ports/repositories/tables/database-function-repository'
import { driverErrorCodeOf } from '@/domain/errors/driver-failure'
import {
  concurrentCallBoundOf,
  functionCallRefusalOf,
  isDataException,
  RAISED_MESSAGE_MAX,
} from '@/domain/models/app/postgres/functions/function-call-service'
import { drizzleOverReserved } from '@/infrastructure/database/drizzle/counting-logger'
import { Database } from '@/infrastructure/database/drizzle/layer'
import { getPgDb, type PgDb } from '@/infrastructure/database/drizzle/portable-db'
import { callSql, castSql } from '@/infrastructure/database/schema/postgres-functions-ddl'
import { POSTGRES_OBJECTS_TABLE } from '@/infrastructure/database/schema/postgres-objects-record'
import { secretSettingsSql } from '@/infrastructure/database/secret-settings'
import { requestPoolSize } from '@/infrastructure/database/sql/postgres-connection-budget'
import { logError } from '@/infrastructure/logging/logger'
import type { PostgresFunction } from '@/domain/models/app/postgres'
import type { SecretSetting } from '@/domain/models/app/postgres/secrets/secret-setting-service'
import type { ReservedSQL } from 'bun'

/** How long a call may run. */
export const CALL_TIMEOUT = '5s'

const ROLE_NAME = /^sovrium_[0-9a-f]{16}$/
const CONTEXT_NAME = /^sovrium_fn_[0-9a-f]{12}$/

type Row = Readonly<Record<string, unknown>>

/** An argument the type refused, named, to tell it apart from a failure of the body. */
class RefusedArgument extends Error {
  constructor(readonly argument: string) {
    super(`argument ${argument}`)
  }
}

/** A call refused because the instance already runs as many as it may at once. */
class CallsBusy extends Error {}

/** The calls in flight on one instance, against the most it runs at once. */
export interface CallGate {
  /** Take a place, or `false` when every place is taken. */
  readonly enter: () => boolean
  /** Give a place back. */
  readonly leave: () => void
  readonly inFlight: () => number
}

/** A gate of `bound` places. */
export const makeCallGate = (bound: number): CallGate => {
  let running = 0
  return {
    enter: () => {
      if (running >= bound) return false
      running += 1
      return true
    },
    leave: () => {
      running = Math.max(0, running - 1)
    },
    inFlight: () => running,
  }
}

const rowsOf = (result: unknown): readonly Row[] =>
  Array.isArray(result)
    ? result.filter((row): row is Row => typeof row === 'object' && row !== null)
    : []

/** The database's own message, below the query wrapper the client adds. */
const driverMessageOf = (cause: unknown): string => {
  const inner = (cause as { readonly cause?: unknown } | undefined)?.cause
  return inner instanceof Error ? inner.message : cause instanceof Error ? cause.message : ''
}

/** The refusal a database failure answers, as the route reads it. */
export const callErrorOf = (cause: unknown): DatabaseFunctionCallError => {
  if (cause instanceof CallsBusy) return new DatabaseFunctionCallError({ reason: 'busy' })
  if (cause instanceof RefusedArgument) {
    return new DatabaseFunctionCallError({ reason: 'invalid-argument', argument: cause.argument })
  }
  const sqlState = driverErrorCodeOf(cause)
  const reason = functionCallRefusalOf(sqlState, driverMessageOf(cause))
  const raised =
    reason === 'raised' ? driverMessageOf(cause).slice(0, RAISED_MESSAGE_MAX) : undefined
  return new DatabaseFunctionCallError({
    reason,
    sqlState,
    raised,
    ...(reason === 'failed' ? { cause } : {}),
  })
}

/** The function role and the context schema the last start recorded for `appRole`. */
const recordedFence = async (
  tx: CallHandle,
  appRole: string
): Promise<{ readonly role: string; readonly context: string }> => {
  const rows = rowsOf(
    await tx.execute(
      // sql-literal: identifier -- the engine's record table, a module constant
      sql`SELECT "kind", "detail" FROM ${sql.raw(POSTGRES_OBJECTS_TABLE)}
           WHERE "name" = ${appRole} AND "kind" IN ('function-role', 'function-context')`
    )
  )
  const detail = (kind: string): string =>
    String(rows.find((row) => row['kind'] === kind)?.['detail'] ?? '')
  const role = detail('function-role')
  const context = detail('function-context')
  if (!ROLE_NAME.test(role) || !CONTEXT_NAME.test(context)) {
    throw new Error(`no database functions recorded for the role "${appRole}"`)
  }
  return { role, context }
}

/** The statements that leave a connection holding nothing a call took for its session. */
const SESSION_CLEANUP = ['SELECT pg_advisory_unlock_all()', 'DISCARD TEMP'] as const

/** What a call's statements are sent through: the transaction it runs in. */
type CallHandle = Pick<PgDb, 'execute'>

/** What {@link handBack} uses of a reserved connection: never `release`. */
export type ReservedCall = Pick<ReservedSQL, 'unsafe' | 'close'>

/**
 * Clean `reserved`, then close it: never handed back to the pool, so no setting
 * or other session state a call took reaches a later request. A cleaning or a
 * close that fails is logged with its cause, and the connection stays out of
 * the pool.
 */
export const handBack = async (
  reserved: ReservedCall,
  log: (message: string, cause: unknown) => void = logError
): Promise<void> => {
  try {
    for (const statement of SESSION_CLEANUP) await reserved.unsafe(statement)
  } catch (error) {
    // Logged, then left: the close below ends the session, which releases its
    // locks and drops its temporary relations, the one outcome the cleaning
    // was for. The statements are the engine's own and hold no value.
    log('[database-functions] could not clean the connection of a call', error)
  }
  try {
    await reserved.close()
  } catch (error) {
    log('[database-functions] could not close the connection of a call', error)
  }
}

/** Each argument cast on its own first, so a value its type refuses is named. */
const castArguments = async (
  tx: CallHandle,
  input: Parameters<typeof callDatabaseFunction>[1]
): Promise<void> => {
  const declaredArguments = input.declared.arguments ?? []
  for (const [index, argument] of declaredArguments.entries()) {
    try {
      await tx.execute(castSql(input.values[index] ?? null, argument.type))
    } catch (error) {
      if (isDataException(driverErrorCodeOf(error))) {
        throw new RefusedArgument(argument.name)
      }
      throw error
    }
  }
}

/**
 * The call's transaction: read-only, timed out, its secrets set, under the
 * function role. Begun read-only, so the write gate lets it run as written,
 * keeping no connection for the server's words while the call runs
 * (`own-write-admission.ts`).
 */
const callInTransaction = (
  connection: ReservedSQL,
  input: Parameters<typeof callDatabaseFunction>[1]
): Promise<DatabaseFunctionOutcome> =>
  connection.begin('read only', async (handle): Promise<DatabaseFunctionOutcome> => {
    const tx = drizzleOverReserved(handle)
    await tx.execute(sql`SET TRANSACTION READ ONLY`)
    await tx.execute(sql`SELECT set_config('statement_timeout', ${CALL_TIMEOUT}, true)`)
    const secrets = input.secrets ?? []
    if (secrets.length > 0) await tx.execute(secretSettingsSql(secrets))
    const fence = await recordedFence(tx, input.appRole)
    await tx.execute(sql`SELECT set_config('role', ${fence.role}, true)`)
    await castArguments(tx, input)
    const rows = rowsOf(await tx.execute(callSql(input.declared, fence.context, input.values)))
    return typeof input.declared.returns === 'string'
      ? { _tag: 'Value', value: rows[0]?.['result'] ?? null }
      : { _tag: 'Rows', rows: rows.map((row) => (row['row'] ?? {}) as Row) }
  })

/**
 * The call on a connection of its own, cleaned and closed once its transaction
 * has ended. Its place in `gate` is taken before the connection is reserved and
 * given back in the outer `finally`, after the connection is closed. Both
 * `finally`s run whatever the transaction did, and an interrupted request does
 * not stop them: the promise runs to its end.
 */
const callOnReservedConnection = async (
  client: PgDb,
  input: Parameters<typeof callDatabaseFunction>[1],
  gate: CallGate
): Promise<DatabaseFunctionOutcome> => {
  if (!gate.enter()) throw new CallsBusy()
  try {
    const reserved = await client.$client.reserve()
    try {
      return await callInTransaction(reserved, input)
    } finally {
      await handBack(reserved)
    }
  } finally {
    gate.leave()
  }
}

/**
 * One call, in a transaction of its own: read-only, timed out, under the
 * function role of `appRole`, all three local to the transaction; then the
 * session state it took released and its connection closed. Refused as `busy`
 * when `gate` has no place left.
 */
export const callDatabaseFunction = (
  client: PgDb,
  input: {
    readonly appRole: string
    readonly declared: Pick<PostgresFunction, 'name' | 'arguments' | 'returns'>
    readonly values: readonly (string | null)[]
    readonly secrets?: readonly SecretSetting[]
  },
  gate: CallGate
): Effect.Effect<DatabaseFunctionOutcome, DatabaseFunctionCallError> =>
  Effect.tryPromise({
    try: () => callOnReservedConnection(client, input, gate),
    catch: callErrorOf,
  })

/** {@link DatabaseFunctionRepository} over the app database (PostgreSQL only). */
export const DatabaseFunctionRepositoryLive = Layer.effect(
  DatabaseFunctionRepository,
  Effect.map(Database, (database) => {
    // One gate per instance, sized from the request pool this instance plans
    const gate = makeCallGate(concurrentCallBoundOf(requestPoolSize()))
    return DatabaseFunctionRepository.of({
      call: (input) =>
        database.dialect.sql.byEngine({
          sqlite: () => Effect.fail(new DatabaseFunctionCallError({ reason: 'failed' })),
          postgres: () =>
            callDatabaseFunction(getPgDb(database), input, gate).pipe(
              Effect.withSpan('tables.database-function-call')
            ),
        })(),
    })
  })
)
