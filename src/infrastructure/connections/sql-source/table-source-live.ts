/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The outside SQL adapter of the table source port: one
 * scoped pool per declared connection a table reads from, closed with the
 * server's runtime, and the health check that brings an unavailable source
 * back without a restart.
 *
 * At build (the server's start) it refuses the start on a connection that
 * would send its password in clear text toward a host the operator has not
 * listed, and on an outside table whose columns do not hold the declared
 * fields. A source it cannot reach does not stop the start: its tables answer
 * "source unavailable" until the check, every thirty seconds, reaches it.
 */

import { Data, Effect, Layer } from 'effect'
import {
  TableSource,
  type AuthorisedQuery,
  type OutsidePage,
  type OutsideRow,
  type SourcedTableRef,
} from '@/application/ports/repositories/tables/table-source'
import { ProcessEnv } from '@/application/ports/services/process-env'
import {
  SourceRefusedStatement,
  SourceRefusedWrite,
  SourceTimedOut,
  SourceUnavailable,
  type TableSourceError,
} from '@/domain/errors/table-source-error'
import { outsideTablesOf } from '@/domain/models/app/tables/source-service'
import { outsideRowOf } from './outside-columns'
import {
  countStatement,
  deleteStatement,
  getStatement,
  insertStatement,
  listStatement,
  updateStatement,
} from './postgres-statements'
import {
  connectionStartRefusal,
  isSqlSourceConnection,
  resolveSqlConnection,
} from './sql-source-connection'
import { makeSourcePool, type SourcePool } from './sql-source-pool'
import type { PoolOperation } from './sql-source-transaction'
import type { App } from '@/domain/models/app'

/** The start was refused for an outside source; the message names what to fix. */
export class TableSourceStartRefusal extends Data.TaggedError('TableSourceStartRefusal')<{
  readonly message: string
}> {}

/** How often an unavailable source is tried again. */
const HEALTH_CHECK_INTERVAL_MS = 30_000

const isSourceError = (value: unknown): value is TableSourceError =>
  value instanceof SourceUnavailable ||
  value instanceof SourceTimedOut ||
  value instanceof SourceRefusedStatement ||
  value instanceof SourceRefusedWrite

/** The port when the app declares no outside table: never reached, it answers unavailable. */
const unavailable = (query: { readonly table: SourcedTableRef }) =>
  Effect.fail(
    new SourceUnavailable({ connection: query.table.source.connection, kind: 'unreachable' })
  )

/** No column was read: the app declares no outside table. */
const UNREAD_COLUMN_TYPE: string | undefined = undefined

const INERT = TableSource.of({
  list: unavailable,
  get: unavailable,
  create: unavailable,
  update: unavailable,
  delete: unavailable,
  keyColumnType: () => Effect.succeed(UNREAD_COLUMN_TYPE),
})

/** The pools of the app's outside tables, one per connection they name. */
const poolsOf = (
  app: App,
  env: Readonly<Record<string, string | undefined>>
): Effect.Effect<ReadonlyMap<string, SourcePool>, TableSourceStartRefusal> => {
  const tables = outsideTablesOf(app.tables)
  const named = new Set(tables.map((table) => table.source.connection))
  const connections = (app.connections ?? [])
    .filter(isSqlSourceConnection)
    .filter((connection) => named.has(connection.name))
    .map((connection) => resolveSqlConnection(connection, env))
  const refusal = connections.map(connectionStartRefusal).find((message) => message !== undefined)
  if (refusal !== undefined) return Effect.fail(new TableSourceStartRefusal({ message: refusal }))
  return Effect.succeed(
    new Map(
      connections.map((connection) => [
        connection.name,
        makeSourcePool(
          connection,
          tables
            .filter((table) => table.source.connection === connection.name)
            .map((table) => ({
              name: table.name,
              source: table.source,
              fields: table.fields.map((field) => ({ name: field.name, type: field.type })),
            }))
        ),
      ])
    )
  )
}

/** Run one operation on its connection's pool, its outcome read into the port's union. */
const runOn = <T>(
  pools: ReadonlyMap<string, SourcePool>,
  table: SourcedTableRef,
  operation: PoolOperation<T>
): Effect.Effect<T, TableSourceError> => {
  const pool = pools.get(table.source.connection)
  if (pool === undefined) return unavailable({ table })
  return Effect.tryPromise({
    // The pool answers its failures as values; they are thrown here to reach the typed catch.
    // The fiber's interruption (its caller gone) aborts `signal`: the statement is cancelled.
    try: async (signal) => {
      const outcome = await pool.run(operation, signal)
      if (isSourceError(outcome)) throw outcome
      return outcome
    },
    catch: (failure) =>
      isSourceError(failure)
        ? failure
        : new SourceUnavailable({ connection: pool.connection, kind: 'unreachable' }),
  }).pipe(
    Effect.withSpan(`tables.outside-source.${operation.operation}`, {
      attributes: { table: table.name },
    })
  )
}

const rowsOf = (
  query: { readonly table: SourcedTableRef; readonly projection: readonly string[] },
  rows: readonly (readonly unknown[])[]
): readonly OutsideRow[] => rows.map((row) => outsideRowOf(query.table, query.projection, row))

/** The type of a table's key column as the start read it: no statement is sent. */
const keyColumnTypeOn = (pools: ReadonlyMap<string, SourcePool>) => (table: SourcedTableRef) =>
  Effect.sync(() =>
    pools.get(table.source.connection)?.columnType(table.name, table.source.primaryKey)
  )

const sourceOf = (pools: ReadonlyMap<string, SourcePool>) =>
  TableSource.of({
    list: (query: AuthorisedQuery<'list'>) =>
      runOn<OutsidePage>(pools, query.table, {
        table: query.table.name,
        operation: 'list',
        readOnly: true,
        work: async (execute) => {
          const rows = await execute(listStatement(query), { streamed: true })
          const [[count] = [0]] = await execute(countStatement(query))
          return { rows: rowsOf(query, rows), total: Number(count) }
        },
      }),
    get: (query: AuthorisedQuery<'get'>) =>
      runOn(pools, query.table, {
        table: query.table.name,
        operation: 'read',
        readOnly: true,
        work: async (execute) => rowsOf(query, await execute(getStatement(query)))[0],
      }),
    create: (query: AuthorisedQuery<'create'>) =>
      runOn(pools, query.table, {
        table: query.table.name,
        operation: 'create',
        readOnly: false,
        work: async (execute) => {
          const [row] = rowsOf(query, await execute(insertStatement(query)))
          if (row !== undefined) return row
          throw new SourceRefusedStatement({
            connection: query.table.source.connection,
            kind: 'refused statement',
          })
        },
      }),
    update: (query: AuthorisedQuery<'update'>) =>
      runOn(pools, query.table, {
        table: query.table.name,
        operation: 'update',
        readOnly: false,
        work: async (execute) => rowsOf(query, await execute(updateStatement(query)))[0],
      }),
    delete: (query: AuthorisedQuery<'delete'>) =>
      runOn(pools, query.table, {
        table: query.table.name,
        operation: 'delete',
        readOnly: false,
        work: async (execute) => (await execute(deleteStatement(query))).length > 0,
      }),
    keyColumnType: keyColumnTypeOn(pools),
  })

/**
 * The table source of `app`: inert when it declares no outside table, else the
 * pools of the connections its tables read, checked at build and closed with
 * the runtime that built them.
 */
export const makeTableSourceLayer = (
  app: App | undefined
): Layer.Layer<TableSource, TableSourceStartRefusal> =>
  Layer.effect(
    TableSource,
    Effect.gen(function* () {
      if (app === undefined || outsideTablesOf(app.tables).length === 0) return INERT
      const env = yield* ProcessEnv
      const closeAll = (opened: ReadonlyMap<string, SourcePool>) =>
        // effect-promise: total -- every `close` absorbs its own failure (`sql-source-pool.ts`)
        Effect.promise(() => Promise.all([...opened.values()].map((pool) => pool.close())))
      const pools = yield* Effect.acquireRelease(poolsOf(app, env), closeAll)
      const checkAll = () => Promise.all([...pools.values()].map((pool) => pool.startCheck()))
      // effect-promise: total -- `startCheck` resolves a refusal or nothing; a failure marks the source unavailable
      const refusals = yield* Effect.promise(checkAll)
      const refusal = refusals.find((message) => message !== undefined)
      if (refusal !== undefined) return yield* new TableSourceStartRefusal({ message: refusal })
      yield* Effect.acquireRelease(
        Effect.sync(() =>
          setInterval(() => {
            // Each check absorbs its own failure: a source that stays away stays unavailable.
            ;[...pools.values()].forEach((pool) => void pool.healthCheck().catch(() => undefined))
          }, HEALTH_CHECK_INTERVAL_MS)
        ),
        (timer) => Effect.sync(() => clearInterval(timer))
      )
      return sourceOf(pools)
    })
  )
