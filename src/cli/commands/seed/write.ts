/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Execute a validated seed plan against the database.
 *
 * ## Why writes go through `createRecordProgram`, one row at a time
 *
 * `batchCreateProgram` is the obvious choice and it is the wrong one: it never
 * calls `splitManyToManyFields`, so a `many-to-many` field reaches the base
 * INSERT as a phantom column. Only `createRecordProgram` splits link fields out
 * and writes the junction rows. A seeder wired to the batch program produces a
 * green run and zero links, which looks exactly like success. The default
 * mode's rows are written in `create-rows.ts`, each table in one transaction.
 *
 * `--mode upsert` is the one exception: `upsertProgram` writes base columns
 * only, so each row's link set is replaced afterwards (`links.ts`).
 *
 * ## Why many-to-many links are written after every table
 *
 * A junction row needs the rows at both of its ends, so a many-to-many field
 * orders no table (`table-order.ts`): `jobs.apps` beside `apps.job` would
 * otherwise be a cycle. Every table's rows go in first, in dependency order,
 * with their many-to-many fields left out; once the last table is written,
 * each table's links are written onto its rows, whichever table they point at.
 *
 * ## Why `replace` deletes with raw SQL
 *
 * There is no delete-all program in the codebase, and building an id list first
 * would be both slower and wrong — `batchDeleteRecords` probes every id and
 * refuses the whole batch if one vanished between the read and the write. A
 * single `DELETE FROM` also takes soft-deleted rows with it, which `replace`
 * requires: leaving a ghost recoverable means a demo visitor restoring records
 * surfaces another visitor's data.
 */

import { Effect } from 'effect'
import { NAMED_BY_THE_SEED, NAMES_NO_FILE } from '@/application/use-cases/buckets/files-named-by'
import { explainWriteFailure } from '@/application/use-cases/seed/seed-write-failure'
import { upsertProgram } from '@/application/use-cases/tables/batch-operations'
import { seededSignaturesIn } from '@/application/use-cases/tables/signature-write-once-check'
import {
  createRecordProgram,
  updateRecordProgram,
} from '@/application/use-cases/tables/write-record-programs'
import { cancelRequestsOnTable } from '@/infrastructure/database/seed-reset-record-locks'
import { runTableProgram } from '@/infrastructure/layers/table-layer'
import { notifyWrittenTables } from '@/infrastructure/server/cache/write-generations'
import { readAccountIndex } from './account-reads'
import { createPlannedAccounts, type AccountPlan } from './accounts'
import { seedAssetStore } from './asset-store'
import { insertSession, sessionBatches, splitAuthor } from './authors'
import { alignSeededAutonumbers } from './autonumber'
import { createAll } from './create-rows'
import { refuseFrozenTables } from './frozen-tables'
import { replaceSeededLinks, splitSeedLinks, upsertReportLine } from './links'
import { deleteOrganizationRows, organizationHeldIn, seedScopeOf } from './organization'
import { dryRunLines } from './report'
import { emptyKeyIndex } from './resolve'
import { resolveDeferredLinks, resolveEachRecord, rowFieldsOf, writeSelfLinks } from './row-links'
import { clearJunctions, countRows, deleteSeededRows } from './table-rows'
import { indexUpsertedKeys, partitionReplay, storeChangedAssets } from './upsert'
import { SeedWriteError } from './write-error'
import type { SessionBatch } from './authors'
import type { WriteRowLinks } from './links'
import type { Resolved, SeedKeyIndex, SeedResolveContext } from './resolve'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { SeedTableConfig } from '@/application/use-cases/seed/seed-config'
import type { PlannedSeedTable, SeedPlan } from '@/application/use-cases/seed/seed-plan'
import type { App } from '@/domain/models/app'
import type { OrganizationReach } from '@/domain/models/app/auth/organization-reach-service'
import type { SeedMode } from '@/domain/models/seed'
import type { TenantDatabase } from '@/infrastructure/database/table-queries/statement/tenant-relation'

export interface ExecuteSeedPlanInput {
  /** The database the run reads and writes, limited to the organisation it seeds. */
  readonly database: TenantDatabase
  /** The organisation the rows are written in, in an app serving several. */
  readonly reach: OrganizationReach
  readonly app: Readonly<App>
  readonly plan: SeedPlan
  readonly tables: readonly SeedTableConfig[]
  readonly mode: SeedMode
  readonly seedDir: string
  readonly dryRun: boolean
  /** The actor every row is written as: the system, or the `--as` account. */
  readonly session: Readonly<UserSession>
  /** Account ids by lower-cased email, for `@user:<email>` values. */
  readonly accounts: ReadonlyMap<string, string>
  /**
   * Checked between tables: once aborted, the run stops before its next table
   * (a writing command handling a signal, `writing-command.ts`).
   */
  readonly stop?: AbortSignal | undefined
}

/** The report line(s) one table produced, and the index after writing it. */
type TableOutcome = Resolved<readonly string[]>

/**
 * One table's rows written. Its many-to-many links, and with them its report
 * line, wait until every table's rows exist: `finish` writes them.
 */
interface TableRows {
  readonly index: SeedKeyIndex
  readonly finish: (index: SeedKeyIndex) => Promise<TableOutcome>
}

/** A table whose rows are all written and which has no link left to write. */
const finished = (index: SeedKeyIndex, lines: readonly string[]): TableRows => ({
  index,
  finish: (carried) => Promise.resolve({ value: lines, index: carried }),
})

/** The raw programs the default mode's rows go in through (`create-rows.ts`). */
const SEED_PROGRAMS = { create: createRecordProgram, update: updateRecordProgram }

/** Best-effort human text for whatever a table program failed with. */
const describe = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** Write a row's link fields onto it — the many-to-many half of an upsert. */
const writeRowLinks =
  (input: ExecuteSeedPlanInput, table: PlannedSeedTable): WriteRowLinks =>
  async (target, fields) => {
    const result = await runTableProgram(
      updateRecordProgram(input.session, table.name, String(target.id), {
        ...{ fields, app: input.app, filesNamedBy: NAMES_NO_FILE },
      }),
      input.app,
      input.reach
    )
    if (result._tag === 'Failure') {
      const config = input.tables.find((one) => one.name === table.name)
      const explained = explainWriteFailure(result.failure, { table: config, fields })
      throw new SeedWriteError(`${table.fileName} (key "${target.key}"): ${explained}`)
    }
  }

/** Merge one session's batch of the rows a replay changes; a refusal names the file and the reason. */
const upsertBatch = async (
  input: ExecuteSeedPlanInput,
  table: PlannedSeedTable,
  { session, rows: changed }: SessionBatch
): Promise<{ readonly created: number; readonly updated: number }> => {
  const result = await runTableProgram(
    Effect.flatMap(seededSignaturesIn(input.app, table.name, changed), (rows) =>
      upsertProgram(session, table.name, {
        ...{ recordsData: rows.map((row) => ({ ...row })), fieldsToMergeOn: table.mergeOn },
        ...{ returnRecords: true, app: input.app, filesNamedBy: NAMED_BY_THE_SEED },
      })
    ),
    input.app,
    input.reach
  )
  if (result._tag === 'Failure') {
    // A batch upsert does not say WHICH row it rejected; the driver's reason names the field.
    const failed = { table: input.tables.find((one) => one.name === table.name), fields: {} }
    throw new SeedWriteError(`${table.fileName}: ${explainWriteFailure(result.failure, failed)}`)
  }
  return result.success
}

/** Merge the rows a replay would change, one batch per session that writes them. */
const upsertChanged = (
  input: ExecuteSeedPlanInput,
  table: PlannedSeedTable,
  batches: readonly SessionBatch[]
): Promise<{ readonly created: number; readonly updated: number }> =>
  batches.reduce(
    (previous, batch) =>
      previous.then(async (counts) => {
        const written = await upsertBatch(input, table, batch)
        return {
          created: counts.created + written.created,
          updated: counts.updated + written.updated,
        }
      }),
    Promise.resolve({ created: 0, updated: 0 })
  )

/** Replay one table idempotently through the upsert path. */
const upsertAll = async (
  input: ExecuteSeedPlanInput,
  context: SeedResolveContext,
  index: SeedKeyIndex,
  table: PlannedSeedTable
): Promise<TableRows> => {
  // An empty `records:` list is legal — under `--mode replace` it means "this
  // table should end up empty". There is nothing to merge, and handing the
  // upsert path an empty batch is a request no driver has a sensible answer to.
  if (table.records.length === 0) return finished(index, [`${table.name}: created 0, updated 0`])

  const resolved = await resolveEachRecord(
    { ...context, storeAssets: false },
    index,
    table,
    (fields) => rowFieldsOf(table, fields)
  )
  // A row is inserted by the author its record names; a matched row keeps its author.
  const rows = resolved.value.map((fields) => splitAuthor(input.tables, table.name, fields))
  const bases = rows.map((row) => row.fields)
  const replay = await partitionReplay(input.database, table, bases, input.app)
  const { changed, unchanged } = replay
  await storeChangedAssets(context, table, bases, changed)
  const sessionOf = (fields: Readonly<Record<string, unknown>>) =>
    replay.fresh.has(fields)
      ? insertSession(input.session, rows[bases.indexOf(fields)]?.authorId)
      : input.session
  const written = await upsertChanged(input, table, sessionBatches(changed, sessionOf))
  const indexed = await indexUpsertedKeys(input.database, resolved.index, table, bases)
  const finish = async (carried: SeedKeyIndex): Promise<TableOutcome> => {
    const links = await resolveDeferredLinks(context, carried, table)
    const config = input.tables.find((one) => one.name === table.name)
    const rows = splitSeedLinks(table, links.value)
    const write = writeRowLinks(input, table)
    const relinked = await replaceSeededLinks({
      ...{ app: input.app, reach: input.reach, table, config },
      ...{ index: links.index, rows, write },
    })
    const relinkedOnly = table.records.filter(
      (record, position) =>
        relinked.has(record.key) && !changed.some((row) => row === bases[position])
    ).length
    const counts = { ...written, unchanged, relinkedOnly }
    return { value: [upsertReportLine({ table: table.name, ...counts })], index: links.index }
  }
  return {
    index: await writeSelfLinks(writeRowLinks(input, table), context, indexed, table),
    finish,
  }
}

/** Write one table according to the active mode. */
const seedOneTable = async (
  input: ExecuteSeedPlanInput,
  context: SeedResolveContext,
  index: SeedKeyIndex,
  table: PlannedSeedTable
): Promise<TableRows> => {
  const existing = input.mode === 'if-empty' ? await countRows(input.database, table.name) : 0
  if (existing > 0) {
    return finished(index, [`${table.name}: skipped (${existing} rows already present)`])
  }
  const outcome =
    input.mode === 'upsert'
      ? await upsertAll(input, context, index, table)
      : await createAll({ ...input, programs: SEED_PROGRAMS }, context, index, table)
  await alignSeededAutonumbers(input.database, table, input.tables)
  return outcome
}

/**
 * Tell a running server, right after a raw delete committed, which table it
 * emptied: the notice of a writing command on PostgreSQL, nothing otherwise
 * (`write-generations.ts`). Never rejects.
 */
const noticeCommitted = (table: string): Promise<void> =>
  Effect.runPromise(notifyWrittenTables([table]))

/** Empty one table the run replaces, or, in a table of the organisations, the rows of the one it seeds. */
const emptyTable = (input: ExecuteSeedPlanInput, name: string): Promise<void> => {
  const organizationId = organizationHeldIn(input.reach, name)
  if (organizationId !== undefined) {
    return deleteOrganizationRows(input, input.app, { organizationId, tableName: name })
  }
  return (
    clearJunctions(input.database, name, input.tables, noticeCommitted)
      // A frozen record does not refuse the operator emptying its table.
      .then(() => cancelRequestsOnTable(input.database, name))
      .then(() => deleteSeededRows(input.database, { appId: input.app.name, tableName: name }))
  )
}

/** Clear every in-scope table, children first, before anything is inserted. */
const runReplaceDeletes = (input: ExecuteSeedPlanInput): Promise<void> =>
  input.plan.order
    .toReversed()
    .reduce<Promise<void>>(
      (previous, name) =>
        previous
          .then(() => input.stop?.throwIfAborted())
          .then(() => emptyTable(input, name))
          .then(() => noticeCommitted(name)),
      Promise.resolve()
    )
    .catch((error: unknown) => {
      throw new SeedWriteError(
        `--mode replace could not clear the target tables: ${describe(error)}. ` +
          `A table outside the seed set may hold a foreign key into one of them.`
      )
    })

/**
 * Run the plan and return the per-table report an operator reads in a journal,
 * with the id of every key it wrote — the accounts' grants are written after.
 *
 * Throws {@link SeedWriteError} on any failure — there is no partial-success
 * outcome, because `demo-reset.service` runs with `Type=oneshot` and the exit
 * code is the only signal the nightly reset produces.
 */
export const executeSeedPlan = async (input: ExecuteSeedPlanInput): Promise<TableOutcome> => {
  if (input.dryRun) {
    // `if-empty` skips a table that holds rows, so its plan says which ones would be skipped.
    const counted = input.mode === 'if-empty' ? input.plan.order : []
    const present = new Map(
      await Promise.all(counted.map(async (n) => [n, await countRows(input.database, n)] as const))
    )
    const lines = [...dryRunLines(input.plan, input.mode, present), '[dry-run] no changes written']
    return { value: lines, index: emptyKeyIndex }
  }

  const cleared = input.mode === 'replace' ? runReplaceDeletes(input) : Promise.resolve()
  const context: SeedResolveContext = {
    client: input.database.client,
    dialect: input.database.dialect,
    plan: input.plan,
    tables: input.tables,
    seedDir: input.seedDir,
    accounts: input.accounts,
    assetStore: seedAssetStore({ app: input.app, reach: input.reach }),
  }

  const tables = input.plan.order.flatMap((name) => {
    const table = input.plan.tables.find((candidate) => candidate.name === name)
    return table === undefined ? [] : [table]
  })
  await cleared
  const rows = await tables.reduce<Promise<Resolved<readonly TableRows[]>>>(
    (previous, table) =>
      previous.then(async (carried) => {
        input.stop?.throwIfAborted()
        const written = await seedOneTable(input, context, carried.index, table)
        return { value: [...carried.value, written], index: written.index }
      }),
    Promise.resolve({ value: [], index: emptyKeyIndex })
  )
  // Every table's rows exist: each table's links go in, in the same order.
  return rows.value.reduce<Promise<TableOutcome>>(
    (previous, table) =>
      previous.then(async (carried) => {
        input.stop?.throwIfAborted()
        const done = await table.finish(carried.index)
        return { value: [...carried.value, ...done.value], index: done.index }
      }),
    Promise.resolve({ value: [], index: rows.index })
  )
}

/**
 * The write phase's first step: the run's database and its accounts, read
 * under `--dry-run`, else created once {@link refuseFrozenTables} lets the run
 * go ahead, so a run refused for a frozen table creates no account either.
 */
export const runAccounts = async (
  app: Readonly<App>,
  run: {
    readonly accountPlan: AccountPlan
    readonly plan: SeedPlan
    readonly mode: SeedMode
    readonly options: { readonly dryRun: boolean; readonly organization?: string | undefined }
  }
) => {
  const scope = seedScopeOf(app, run.options.organization)
  const { database } = scope
  if (run.options.dryRun) {
    return { scope, accounts: await readAccountIndex(database), invitations: [] }
  }
  await refuseFrozenTables(database, run.plan, run.mode)
  return { scope, ...(await createPlannedAccounts(database, app, run.accountPlan)) }
}
