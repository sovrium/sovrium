/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Layer, type Result } from 'effect'
import { RecordChangeFeed } from '@/application/ports/services/record-change-feed'
import {
  Database,
  DatabaseUnownedLive,
  type DatabaseService,
} from '@/infrastructure/database/drizzle/layer'
import { UserAccessRepositoryLive } from '@/infrastructure/database/repositories/auth/user-access-repository-live'
import {
  repositoriesOver,
  runInOneTransaction,
} from '@/infrastructure/database/repositories/tables/record-write-unit-repository-live'
import { TableLive } from '@/infrastructure/database/table-live-layers'
import { makeServerState, ServerState } from '@/infrastructure/server/server-state'
import type { DatabaseError } from '@/domain/errors'

/**
 * The CLI's state: a process that runs no server holds one set of bounds for
 * every program it runs, as a server holds one for every request it answers.
 */
const CliServerState = Layer.succeed(ServerState, makeServerState())

/**
 * The services `TableLive` builds — `TableRepository`, `BatchRepository`,
 * `CommentRepository`, `ActivityRepository`.
 *
 * Exported so a caller that RUNS a provided program can pin its requirement
 * channel to exactly this set instead of asserting it away.
 */
export type TableServices = Layer.Success<typeof TableLive>

/**
 * How the seeder's writes are run. The seeder is the only caller of these
 * runners, and it announces none of its rows on the tables' change streams: a
 * seed run is one operator act on the app's state, not a series of record
 * changes. Its deletes are plain deletes not known row by row, and a reset of
 * thousands of rows must not become thousands of frames per open page. Inside
 * the server, the run ends by telling each table it wrote or emptied, once, to
 * be read again (`app-self-seeder-live.ts`). Everything else a record write
 * does is kept: its write generation moves, its links and previews are written.
 */
const SeedTableLive = <ROut>(base: Layer.Layer<ROut>) =>
  Layer.merge(
    Layer.provideMerge(TableLive, base),
    // Wins over the live feed `TableLive` carries: deferred work runs on this context too.
    Layer.succeed(RecordChangeFeed, { announce: () => Effect.void })
  )

/**
 * Composite layer for the user_access (Z-2) endpoints. The route is
 * mounted at `/api/tables/user_access/records` BEFORE the table-record
 * routes (different middleware chain), so it gets its own provider.
 */
const UserAccessLive = UserAccessRepositoryLive.pipe(Layer.provide(DatabaseUnownedLive))

/**
 * Run an Effect program with TableLive layer
 *
 * This utility consolidates the common pattern of providing TableLive, converting to a Result,
 * and running as Promise. It's used by all table-related route handlers.
 *
 * TableLive provides: TableRepository, BatchRepository, CommentRepository, ActivityRepository
 *
 * @param program - The Effect program to run (may require repository services from TableLive)
 * @returns Promise resolving to a Result (Failure for errors, Success for success)
 *
 * @example
 * const result = await runTableProgram(createCommentProgram({ session, tableId, content }))
 * if (result._tag === 'Failure') {
 *   return handleError(c, result.failure)
 * }
 * return c.json(result.success, 201)
 */
export async function runTableProgram<A, E>(
  program: Effect.Effect<A, E, TableServices>
): Promise<Result.Result<A, E>> {
  // The requirement channel is PINNED to what `TableLive` builds rather than
  // being generic and then asserted away. Effect's R channel is covariant, so a
  // program needing a SUBSET of these services still fits, while one reaching
  // for a service this layer does not build fails to compile at the call site
  // instead of dying as a missing-service defect at runtime.
  // These runners serve the CLI's seeding, where no server runtime owns the
  // client: the repositories read the unowned database.
  const provided = Effect.provide(
    program,
    SeedTableLive(Layer.mergeAll(DatabaseUnownedLive, CliServerState))
  )
  return Effect.runPromise(Effect.result(provided))
}

/**
 * What the body of a {@link runTableUnit} reaches: the services `TableLive`
 * builds, plus the `Database` itself. Inside the unit that `Database` IS the
 * transaction's handle, so a read the body makes on its own (a seed reference
 * looked up by its values) runs inside the transaction instead of waiting for
 * it on the shared client.
 */
export type TableUnitServices = TableServices | Database

/** The record repositories and the `Database` itself, bound to one transaction handle. */
const unitServicesOver = (database: DatabaseService) =>
  Layer.merge(repositoriesOver(database), Layer.succeed(Database, database))

/**
 * `program` as ONE transaction over `database`: every record it writes is a
 * savepoint of that transaction, so the whole is kept or none of it is, and
 * the work its writes defer runs once, after the commit. Exported for its unit
 * test, which hands it a database of its own.
 */
export const inOneTableUnit = (database: DatabaseService) =>
  runInOneTransaction(database, unitServicesOver)

/**
 * {@link runTableProgram} as one unit: `TableLive` is built once for the whole
 * program, and the program runs in one transaction ({@link inOneTableUnit}).
 * The seeder writes each table this way: one commit per table instead of one
 * per row, and a row refused anywhere in it keeps none of the table's rows.
 */
export async function runTableUnit<A, E>(
  program: Effect.Effect<A, E, TableUnitServices>
): Promise<Result.Result<A, E | DatabaseError>> {
  const unit = Effect.flatMap(Database, (database) => inOneTableUnit(database)(program))
  const provided = Effect.provide(
    unit,
    SeedTableLive(Layer.mergeAll(DatabaseUnownedLive, CliServerState))
  )
  return Effect.runPromise(Effect.result(provided))
}

/**
 * Run an Effect program with the user_access layer (Z-2 multi-tenant
 * junction). Used by the user-access route handlers, which are mounted
 * outside the regular table-route middleware chain.
 */
export async function runUserAccessProgram<A, E>(
  program: Effect.Effect<A, E, Layer.Success<typeof UserAccessLive>>
): Promise<Result.Result<A, E>> {
  const provided = Effect.provide(program, UserAccessLive)
  return Effect.runPromise(Effect.result(provided))
}
