/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rows `sovrium seed --mode upsert` writes: merged in batches, one per
 * session that writes them, and the records among those it inserts
 * noted in the transaction that inserts them.
 */

import { Effect } from 'effect'
import { NAMED_BY_THE_SEED } from '@/application/use-cases/buckets/files-named-by'
import { explainWriteFailure } from '@/application/use-cases/seed/seed-write-failure'
import { announceRecordWrites } from '@/application/use-cases/tables/record-change-announcement'
import { seededSignaturesIn } from '@/application/use-cases/tables/signature-write-once-check'
import { runTableProgram, runTableUnit } from '@/infrastructure/layers/table-layer'
import { numberAddedRows } from './autonumber'
import { noteSamplesInUnit } from './sample-notes'
import { SeedWriteError } from './write-error'
import type { SessionBatch } from './authors'
import type { SeedTableConfig } from '@/application/use-cases/seed/seed-config'
import type { PlannedSeedTable } from '@/application/use-cases/seed/seed-plan'
import type { upsertProgram } from '@/application/use-cases/tables/batch-operations'
import type { App } from '@/domain/models/app'
import type { OrganizationReach } from '@/domain/models/app/auth/organization-reach-service'
import type { TenantDatabase } from '@/infrastructure/database/table-queries/statement/tenant-relation'

type Row = Readonly<Record<string, unknown>>

/** What the batches need from the run. */
interface UpsertRowsInput {
  readonly app: Readonly<App>
  readonly reach: OrganizationReach
  readonly tables: readonly SeedTableConfig[]
  /** The seed writer's raw program, handed in by the one file that may import it. */
  readonly programs: { readonly upsert: typeof upsertProgram }
  /** The rows matching none the table holds: the ones the upsert inserts. */
  readonly fresh: ReadonlySet<Row>
  /** The rows the upsert adds, in file order: `fresh`, and those whose only match is in the bin. */
  readonly added: readonly Row[]
  /** The database the highest number is read in. */
  readonly database: TenantDatabase
}

/** How many rows went in, and how many were matched. */
interface UpsertCounts {
  readonly created: number
  readonly updated: number
}

/** Merge one session's batch of the rows a replay changes; a refusal names the file and the reason. */
const upsertBatch = async (
  input: UpsertRowsInput,
  table: PlannedSeedTable,
  { session, rows: changed }: SessionBatch,
  noted: boolean
): Promise<UpsertCounts> => {
  const upsert = Effect.flatMap(seededSignaturesIn(input.app, table.name, changed), (rows) =>
    input.programs.upsert(session, table.name, {
      ...{ recordsData: rows.map((row) => ({ ...row })), fieldsToMergeOn: table.mergeOn },
      ...{ returnRecords: true, app: input.app, filesNamedBy: NAMED_BY_THE_SEED },
    })
  )
  // The rows and their notes are one transaction: both are kept, or neither is.
  const result = noted
    ? await runTableUnit(
        Effect.tap(upsert, ({ records }) =>
          noteSamplesInUnit(
            table,
            records.map(({ id }) => String(id)),
            input.reach
          )
        ).pipe(announceRecordWrites(input.app)),
        input.app,
        input.reach
      )
    : await runTableProgram(upsert, input.app, input.reach)
  if (result._tag === 'Failure') {
    // A batch upsert does not say WHICH row it rejected; the driver's reason names the field.
    const failed = { table: input.tables.find((one) => one.name === table.name), fields: {} }
    throw new SeedWriteError(`${table.fileName}: ${explainWriteFailure(result.failure, failed)}`)
  }
  return result.success
}

/**
 * Merge the rows a replay would change, one batch per session that writes
 * them. In a table whose rows are noted, those matching none it holds go in batches of
 * their own, each noted: a row the replay only updates was there before it.
 */
export const upsertChanged = async (
  input: UpsertRowsInput,
  table: PlannedSeedTable,
  batches: readonly SessionBatch[]
): Promise<UpsertCounts> => {
  const added = await numberAddedRows(input.database, table, input.tables, input.added)
  // Looked up by the row it numbers: every other step knows a row by its identity.
  const numbered = new Map(input.added.map((row, at) => [row, added[at] ?? row] as const))
  const split = batches
    .flatMap(({ session, rows }) => {
      if (table.noteAs === undefined) return [{ session, rows, noted: false }]
      return [
        { session, rows: rows.filter((row) => !input.fresh.has(row)), noted: false },
        { session, rows: rows.filter((row) => input.fresh.has(row)), noted: true },
      ]
    })
    .filter(({ rows }) => rows.length > 0)
    .map((batch) => ({ ...batch, rows: batch.rows.map((row) => numbered.get(row) ?? row) }))
  return split.reduce(
    (previous, { noted, ...batch }) =>
      previous.then(async (counts) => {
        const written = await upsertBatch(input, table, batch, noted)
        return {
          created: counts.created + written.created,
          updated: counts.updated + written.updated,
        }
      }),
    Promise.resolve({ created: 0, updated: 0 })
  )
}
