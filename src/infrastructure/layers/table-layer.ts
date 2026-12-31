/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Layer, type Result } from 'effect'
import {
  withinReach,
  type OrganizationBoundary,
} from '@/application/ports/services/organization-boundary'
import { RecordChangeFeed } from '@/application/ports/services/record-change-feed'
import {
  reachOfNobody,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import {
  Database,
  DatabaseUnownedLive,
  type DatabaseService,
} from '@/infrastructure/database/drizzle/layer'
import { UserAccessRepositoryLive } from '@/infrastructure/database/repositories/auth/user-access-repository-live'
import { AutomationApprovalRepositoryLive } from '@/infrastructure/database/repositories/automations/automation-approval-repository-live'
import { AutomationRunRepositoryLive } from '@/infrastructure/database/repositories/automations/automation-run-repository-live'
import { SignatureRequestRepositoryLive } from '@/infrastructure/database/repositories/signatures/signature-request-repository-live'
import {
  repositoriesOver,
  runInOneTransaction,
} from '@/infrastructure/database/repositories/tables/record-write-unit-repository-live'
import { TableLive } from '@/infrastructure/database/table-live-layers'
import { RunOwnerLive } from '@/infrastructure/process/server-life'
import { makeServerState, ServerState } from '@/infrastructure/server/server-state'
import { StorageServiceLive } from '@/infrastructure/storage/storage-service-live'
import type { AutomationApprovalRepository } from '@/application/ports/repositories/automations/automation-approval-repository'
import type { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import type { SignatureRequestRepository } from '@/application/ports/repositories/signatures/signature-request-repository'
import type { StorageService } from '@/application/ports/services/storage-service'
import type { DatabaseError } from '@/domain/errors'
import type { App } from '@/domain/models/app'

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

/** The storage a record write asks about the files it names, over the unowned database. */
const SeedFilesLive = Layer.orDie(Layer.provide(StorageServiceLive, DatabaseUnownedLive))

/**
 * What a record write reads about the files it names: the store, the requests
 * its signing files are for, and the runs its screenshots were taken by.
 */
type NamedFileServices =
  | StorageService
  | SignatureRequestRepository
  | AutomationApprovalRepository
  | AutomationRunRepository

/** The repositories saying who reads a file a feature of the engine keeps. */
const FileOwnersLive = Layer.mergeAll(
  SignatureRequestRepositoryLive,
  AutomationApprovalRepositoryLive,
  // The run repository names the runtime its runs are worked on by: the seeder works on none.
  Layer.provide(AutomationRunRepositoryLive, RunOwnerLive)
)

/** What the seeder's runners stand on: the unowned database, its bounds and its files. */
const SeedBaseLive = Layer.mergeAll(DatabaseUnownedLive, CliServerState, SeedFilesLive)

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
    Layer.provideMerge(Layer.merge(TableLive, FileOwnersLive), base),
    // Wins over the live feed `TableLive` carries: deferred work runs on this context too.
    Layer.succeed(RecordChangeFeed, { announce: () => Effect.void })
  )

/**
 * Composite layer for the user_access endpoints. The route is mounted at
 * `/api/tables/user_access/records` BEFORE the table-record routes (different
 * middleware chain), so it gets its own provider.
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
 * In an app serving several organisations, a row is written in the one `reach`
 * is of; without one, a table holding their records takes none.
 *
 * @param program - The Effect program to run (may require repository services from TableLive)
 * @returns Promise resolving to a Result (Failure for errors, Success for success)
 *
 * @example
 * const result = await runTableProgram(createCommentProgram({ session, tableId, content }), app)
 * if (result._tag === 'Failure') {
 *   return handleError(c, result.failure)
 * }
 * return c.json(result.success, 201)
 */
export async function runTableProgram<A, E>(
  program: Effect.Effect<A, E, TableServices | NamedFileServices | OrganizationBoundary>,
  app: App,
  reach: OrganizationReach = reachOfNobody(app)
): Promise<Result.Result<A, E>> {
  // The requirement channel is PINNED to what `TableLive` builds rather than
  // being generic and then asserted away. Effect's R channel is covariant, so a
  // program needing a SUBSET of these services still fits, while one reaching
  // for a service this layer does not build fails to compile at the call site
  // instead of dying as a missing-service defect at runtime.
  // These runners serve the CLI's seeding, where no server runtime owns the
  // client: the repositories read the unowned database.
  const provided = Effect.provide(program.pipe(withinReach(reach)), SeedTableLive(SeedBaseLive))
  return Effect.runPromise(Effect.result(provided))
}

/**
 * What the body of a {@link runTableUnit} reaches: the services `TableLive`
 * builds, plus the `Database` itself. Inside the unit that `Database` IS the
 * transaction's handle, so a read the body makes on its own (a seed reference
 * looked up by its values) runs inside the transaction instead of waiting for
 * it on the shared client.
 */
export type TableUnitServices = TableServices | Database | NamedFileServices | OrganizationBoundary

/** The record repositories and the `Database` itself, bound to one transaction handle. */
const unitServicesOver = (database: DatabaseService) =>
  Layer.merge(repositoriesOver(database), Layer.succeed(Database, database))

/**
 * `program` as ONE transaction over `database`: every record it writes is a
 * savepoint of that transaction, so the whole is kept or none of it is, and
 * the work its writes defer runs once, after the commit. Exported for its unit
 * test, which hands it a database of its own.
 */
export const inOneTableUnit =
  (database: DatabaseService) =>
  <A, E, R>(program: Effect.Effect<A, E, R>) =>
    // A seed is nobody's write; a row seeded as an account holds it itself, once for the table.
    runInOneTransaction(database, unitServicesOver)(undefined, program)

/**
 * {@link runTableProgram} as one unit: `TableLive` is built once for the whole
 * program, and the program runs in one transaction ({@link inOneTableUnit}).
 * The seeder writes each table this way: one commit per table instead of one
 * per row, and a row refused anywhere in it keeps none of the table's rows.
 */
export async function runTableUnit<A, E>(
  program: Effect.Effect<A, E, TableUnitServices>,
  app: App,
  reach: OrganizationReach = reachOfNobody(app)
): Promise<Result.Result<A, E | DatabaseError>> {
  const unit = Effect.flatMap(Database, (database) => inOneTableUnit(database)(program)).pipe(
    withinReach(reach)
  )
  const provided = Effect.provide(unit, SeedTableLive(SeedBaseLive))
  return Effect.runPromise(Effect.result(provided))
}

/**
 * Run an Effect program with the user_access layer. Used by the user-access
 * route handlers, which are mounted outside the regular table-route middleware
 * chain.
 */
export async function runUserAccessProgram<A, E>(
  program: Effect.Effect<A, E, Layer.Success<typeof UserAccessLive>>
): Promise<Result.Result<A, E>> {
  const provided = Effect.provide(program, UserAccessLive)
  return Effect.runPromise(Effect.result(provided))
}
