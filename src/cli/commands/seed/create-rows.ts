/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The default mode's writes: each table's rows created, then its links.
 *
 * ## Why each table is ONE transaction
 *
 * A row written in a transaction of its own pays a commit, and on SQLite a
 * commit is a disk flush: a seed of a few thousand rows spent most of its time
 * waiting for them. So every row of a table, and its links to its own rows, go
 * in through ONE unit ({@link runTableUnit}): one commit per table, the
 * repositories built once, each row's own transaction a savepoint of the
 * unit's. The rows still go in one by one through `createRecordProgram`, in
 * file order, each with the session of the author its record names, so ids,
 * autonumbers and the per-key refusal are what they were. A row refused
 * anywhere in the table rolls the whole table back; the tables written before
 * it keep their rows.
 *
 * ## Why every row's values are resolved BEFORE the unit opens
 *
 * Inside a transaction, nothing may reach the shared client: on SQLite such a
 * statement waits for the very transaction it is part of. Storing an
 * `@asset:` file writes the storage catalog through that client, and a
 * reference to a table this run did not write is looked up through it. So
 * every row's values are resolved first, outside the unit, in file order.
 * Nothing is lost: a row's insert never names a row of its own table (those
 * links wait for the second pass), so no row's values depend on the ids the
 * rows before it are given. The one difference is which refusal is reported
 * when a table holds two: a value that cannot be resolved, in any row, is now
 * reported before a row the database refuses.
 *
 * The second pass, each row's links to its own table, needs those ids, so it
 * resolves inside the unit, through the transaction's handle: a link value is
 * a reference, never a file, so the only read it can make is a lookup.
 */

import { Effect, type Result } from 'effect'
import { NAMED_BY_THE_SEED, NAMES_NO_FILE } from '@/application/use-cases/buckets/files-named-by'
import { explainWriteFailure } from '@/application/use-cases/seed/seed-write-failure'
import { announceRecordWrites } from '@/application/use-cases/tables/record-change-announcement'
import { seededSignaturesIn } from '@/application/use-cases/tables/signature-write-once-check'
import { Database } from '@/infrastructure/database/drizzle/layer'
import { withinReachOf } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { runTableUnit, type TableUnitServices } from '@/infrastructure/layers/table-layer'
import { insertSession, splitAuthor } from './authors'
import { numberAddedRows, withoutEmptyNumbers } from './autonumber'
import { idOfKey, resolveSeedFields, withKeys } from './resolve'
import { resolveDeferredLinks, resolveEachRecord, rowFieldsOf, selfLinksOf } from './row-links'
import { noteSamplesInUnit } from './sample-notes'
import { SeedWriteError } from './write-error'
import type { Resolved, SeedKeyIndex, SeedResolveContext } from './resolve'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { SeedTableConfig } from '@/application/use-cases/seed/seed-config'
import type { PlannedSeedTable } from '@/application/use-cases/seed/seed-plan'
import type {
  createRecordProgram,
  updateRecordProgram,
} from '@/application/use-cases/tables/write-record-programs'
import type { App } from '@/domain/models/app'
import type { OrganizationReach } from '@/domain/models/app/auth/organization-reach-service'

/**
 * Runs one table's writes as one unit. {@link runTableUnit} in production; a
 * test hands in its own to count the units a table is written in.
 */
export type TableUnitRunner = <A>(
  program: Effect.Effect<A, Error, TableUnitServices>,
  app: App,
  reach?: OrganizationReach
) => Promise<Result.Result<A, Error>>

/** What a table's writes need from the run. */
export interface CreateRowsInput {
  readonly app: Readonly<App>
  readonly tables: readonly SeedTableConfig[]
  /** The actor every row is written as: the system, or the `--as` account. */
  readonly session: Readonly<UserSession>
  /**
   * The raw record programs the rows go in through, handed in by the seed
   * writer (`write.ts`), the one file lint lets import them: a seeded row
   * fires no webhook and starts no automation, by design.
   */
  readonly programs: {
    readonly create: typeof createRecordProgram
    readonly update: typeof updateRecordProgram
  }
  /** The organisation the rows are written in, in an app serving several. */
  readonly reach?: OrganizationReach | undefined
  /** How a table's writes are run as one unit: {@link runTableUnit} unless a test says otherwise. */
  readonly run?: TableUnitRunner | undefined
}

/** One table's rows created, and what is left: its many-to-many links. */
export interface CreatedRows {
  readonly index: SeedKeyIndex
  readonly finish: (index: SeedKeyIndex) => Promise<Resolved<readonly string[]>>
}

/** The unit's answer, or its refusal thrown as the run's error. */
const unitOrThrow = async <A>(
  input: CreateRowsInput,
  table: PlannedSeedTable,
  program: Effect.Effect<A, Error, TableUnitServices>
): Promise<A> => {
  const run: TableUnitRunner = input.run ?? runTableUnit
  // One announcing scope for the whole unit: its rows are told, and their
  // tables' generations moved, ONCE after its commit, not once per row. In a
  // writing command that is also one notice per commit (`write-generations.ts`).
  const result = await run(program.pipe(announceRecordWrites(input.app)), input.app, input.reach)
  if (result._tag === 'Success') return result.success
  if (result.failure instanceof SeedWriteError) throw result.failure
  throw new SeedWriteError(`${table.fileName}: ${result.failure.message}`)
}

/** The refusal a row's write ends in: the file, the record's key, the database's reason. */
const refusalOf =
  (
    input: CreateRowsInput,
    table: PlannedSeedTable,
    row: { readonly key: string; readonly fields: Readonly<Record<string, unknown>> }
  ) =>
  (failure: unknown): SeedWriteError => {
    const config = input.tables.find((candidate) => candidate.name === table.name)
    const explained = explainWriteFailure(failure, { table: config, fields: row.fields })
    return new SeedWriteError(`${table.fileName} (key "${row.key}"): ${explained}`)
  }

/** Insert one row through the record-create path (splits many-to-many links); its new id. */
const createRow = (
  input: CreateRowsInput,
  table: PlannedSeedTable,
  record: { readonly key: string; readonly fields: Readonly<Record<string, unknown>> }
) => {
  // The author a record names writes it; a seeded signature is the operator's own.
  const row = splitAuthor(input.tables, table.name, record.fields)
  const session = insertSession(input.session, row.authorId)
  return Effect.flatMap(seededSignaturesIn(input.app, table.name, [row.fields]), ([fields]) =>
    input.programs.create({
      ...{ session, tableName: table.name, app: input.app, origin: '' },
      fields: fields ?? row.fields,
      filesNamedBy: NAMED_BY_THE_SEED,
      // The run keeps the new id only: the record's echo is never read.
      echo: false,
    })
  ).pipe(
    Effect.mapError(refusalOf(input, table, { key: record.key, fields: row.fields })),
    Effect.map(({ id }) => (typeof id === 'string' || typeof id === 'number' ? id : undefined))
  )
}

/** Write a row's link fields onto it, as the run's actor. */
const writeLinks = (
  input: CreateRowsInput,
  table: PlannedSeedTable,
  target: { readonly key: string; readonly id: string | number },
  fields: Readonly<Record<string, unknown>>
) =>
  input.programs
    .update(input.session, table.name, String(target.id), {
      fields,
      filesNamedBy: NAMES_NO_FILE,
      app: input.app,
    })
    .pipe(Effect.mapError(refusalOf(input, table, { key: target.key, fields })), Effect.asVoid)

/**
 * A link value that could not be resolved inside the unit, for a reason other
 * than one of the seeder's own refusals: reported by its message, prefixed with
 * the file as any failure of the unit is ({@link unitOrThrow}).
 */
class SelfLinkResolutionError extends Error {
  readonly _tag = 'SelfLinkResolutionError'
}

/** A rejected promise of the seeder's own, kept as itself; anything else named. */
const asError = (cause: unknown): SeedWriteError | SelfLinkResolutionError => {
  if (cause instanceof SeedWriteError) return cause
  return cause instanceof Error
    ? new SelfLinkResolutionError(cause.message)
    : new SeedWriteError(String(cause))
}

/**
 * The second pass, inside the unit: each link a row makes to a row of its own
 * table, resolved through the transaction's handle now that every row has its id.
 */
const writeSelfLinksInUnit = (
  input: CreateRowsInput,
  context: SeedResolveContext,
  table: PlannedSeedTable,
  index: SeedKeyIndex
) =>
  Effect.flatMap(Database, (transaction) =>
    Effect.reduce(
      table.records.filter((record) => Object.keys(selfLinksOf(table, record.fields)).length > 0),
      () => index,
      (carried, record) =>
        Effect.tryPromise({
          try: () =>
            resolveSeedFields(
              {
                ...context,
                client: transaction.client,
                dialect: withinReachOf(transaction.dialect, context.dialect.reach),
              },
              carried,
              selfLinksOf(table, record.fields),
              { table: table.name, key: record.key }
            ),
          catch: asError,
        }).pipe(
          Effect.flatMap((resolved) => {
            const id = idOfKey(resolved.index, table.name, record.key)
            if (id === undefined) {
              return Effect.fail(
                new SeedWriteError(
                  `${table.fileName} (key "${record.key}"): the row was not written, so its link ` +
                    `to the same table cannot be.`
                )
              )
            }
            return Effect.as(
              writeLinks(input, table, { key: record.key, id }, resolved.value),
              resolved.index
            )
          })
        )
    )
  )

/** The ids of the rows the run wrote in `table`. */
const idsOf = (index: SeedKeyIndex, table: PlannedSeedTable): readonly string[] =>
  table.records.flatMap(({ key }) => idOfKey(index, table.name, key) ?? []).map(String)

/** Every row of `table`, in file order, its links to its own rows, and its notes: one program. */
const tableProgram = (
  input: CreateRowsInput,
  context: SeedResolveContext,
  table: PlannedSeedTable,
  resolved: Resolved<readonly Readonly<Record<string, unknown>>[]>
) =>
  Effect.forEach(table.records, (record, position) =>
    Effect.map(
      createRow(input, table, { key: record.key, fields: resolved.value[position] ?? {} }),
      (id) => (id === undefined ? [] : [[record.key, id] as const])
    )
  ).pipe(
    // One copy of the index for the whole table, once its rows are written.
    Effect.map((ids) => withKeys(resolved.index, table.name, ids.flat())),
    Effect.flatMap((created) => writeSelfLinksInUnit(input, context, table, created)),
    Effect.tap((created) => noteSamplesInUnit(table, idsOf(created, table), input.reach)),
    Effect.withSpan('seed.create-table-rows', { attributes: { tableName: table.name } })
  )

/**
 * Add each freshly created row's many-to-many links, once every table's rows
 * exist: resolved first, outside the unit, then written in one. The rows are
 * new, so their link sets start empty and an add is the whole write.
 */
const addCreatedLinks = async (
  input: CreateRowsInput,
  context: SeedResolveContext,
  table: PlannedSeedTable,
  index: SeedKeyIndex
): Promise<SeedKeyIndex> => {
  if (table.manyToManyFields.length === 0) return index
  const resolved = await resolveDeferredLinks(context, index, table)
  const writes = table.records.flatMap((record, position) => {
    const links = resolved.value[position] ?? {}
    const id = idOfKey(resolved.index, table.name, record.key)
    return id === undefined || Object.keys(links).length === 0
      ? []
      : [{ target: { key: record.key, id }, links }]
  })
  if (writes.length > 0) {
    await unitOrThrow(
      input,
      table,
      Effect.forEach(writes, (write) => writeLinks(input, table, write.target, write.links), {
        discard: true,
      }).pipe(
        // The run wrote these rows again: nobody changed them.
        Effect.andThen(
          noteSamplesInUnit(
            table,
            writes.map(({ target }) => String(target.id)),
            input.reach
          )
        ),
        Effect.withSpan('seed.create-table-links', { attributes: { tableName: table.name } })
      )
    )
  }
  return resolved.index
}

/**
 * Every row of one table, as one unit; its many-to-many links are left to
 * `finish`, which writes them as a second unit once every table's rows exist.
 */
export const createAll = async (
  input: CreateRowsInput,
  context: SeedResolveContext,
  index: SeedKeyIndex,
  table: PlannedSeedTable
): Promise<CreatedRows> => {
  const lines = [`${table.name}: created ${table.records.length} records`]
  const resolved = await resolveEachRecord(context, index, table, (fields) =>
    rowFieldsOf(table, fields)
  )
  const written = withoutEmptyNumbers(input.tables, table, resolved.value)
  const value = await numberAddedRows(context, table, input.tables, written)
  const created =
    table.records.length === 0
      ? resolved.index
      : await unitOrThrow(input, table, tableProgram(input, context, table, { ...resolved, value }))
  return {
    index: created,
    finish: async (carried) => ({
      value: lines,
      index: await addCreatedLinks(input, context, table, carried),
    }),
  }
}
