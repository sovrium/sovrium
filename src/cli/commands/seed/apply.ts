/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium import --apply` — seeding what the import just wrote, in-process.
 *
 * It is exactly `sovrium seed --dir seed/import --mode upsert`, in the
 * organisation `--organization` names when the app serves several: the same
 * migrations, the same plan, the same accounts and the same write path, with
 * the per-table counts handed back for the import's report. Seeding starts no
 * automation and sends no webhook, as a plain seed run does not; and every
 * imported automation is disabled anyway (ADR-022 A14, bounds 8 and 13).
 */

import { withSeedComments } from '@/application/use-cases/seed/seed-comments-plan'
import { buildSeedPlan } from '@/application/use-cases/seed/seed-plan'
import { applyDatabaseMigrations, refuse, requireApp } from '@/cli/commands/app-prelude'
import { requireAccountPlan, writeRun } from '@/cli/commands/seed'
import { requireSeedOrganization } from '@/cli/commands/seed/require-organization'
import { rethrowCliStop } from '@/cli/runtime/run-command'
import { instanceZoneId } from '@/domain/models/process-env/timezone'
import { loadSeedFiles } from './load'
import { ownAccounts } from './sample-notes'
import { asWritingCommand } from './writing-command'
import type { RowsToUpdate } from './known-rows'
import type { LoadedSeedFile } from '@/application/use-cases/seed/seed-checks'
import type { RecordWrites } from '@/domain/models/import/match-writes-service'

/** What `--apply` did to one table. */
export interface AppliedTable {
  readonly table: string
  readonly inserted: number
  readonly updated: number
  readonly unchanged: number
}

const indent = (lines: readonly string[]): string => lines.map((line) => `  ${line}`).join('\n')

const UPSERT_LINE = /^created (\d+), updated (\d+)(?:, unchanged (\d+))?$/

/** One table's counts, read from the line the seed run printed for it. */
const appliedOf = (table: string, lines: readonly string[]): AppliedTable => {
  const said =
    lines.findLast((line) => line.startsWith(`${table}: `))?.slice(table.length + 2) ?? ''
  const match = UPSERT_LINE.exec(said)
  return {
    table,
    inserted: Number(match?.[1] ?? 0),
    updated: Number(match?.[2] ?? 0),
    unchanged: Number(match?.[3] ?? 0),
  }
}

/** What an import seeds of its folder, and for whom. */
interface ImportedSeedRun {
  readonly organization?: string | undefined
  /**
   * What to write, by table; every file whole when absent. An import into the
   * app's own tables has compared each record with the app's: the files say
   * what the source has, and this, what of it goes in.
   */
  readonly writes?: RecordWrites | undefined
}

const written = (
  files: readonly LoadedSeedFile[],
  writes: ImportedSeedRun['writes']
): readonly LoadedSeedFile[] =>
  writes === undefined
    ? files
    : files.flatMap((file) => {
        const records = writes.get(file.table) ?? []
        return records.length === 0
          ? []
          : [{ ...file, records: records.map(({ key, fields }) => ({ key, fields })) }]
      })

/** The rows the writes change, by table and record key. */
const rowsOf = (writes: ImportedSeedRun['writes']): RowsToUpdate | undefined =>
  writes === undefined
    ? undefined
    : new Map(
        [...writes].map(([table, records]) => [
          table,
          new Map(records.flatMap(({ key, row }) => (row === undefined ? [] : [[key, row]]))),
        ])
      )

/** Seed `seedDir` into the app of `configFile` in upsert mode, and return what changed. */
export const applyImportedSeed = async (
  configFile: string,
  seedDir: string,
  { organization, writes }: ImportedSeedRun = {}
): Promise<readonly AppliedTable[]> => {
  const { app, authoredTableIds } = await requireApp(configFile)
  await applyDatabaseMigrations(app, { authoredTableIds })
  const loaded = await loadSeedFiles(seedDir)
  if (!loaded.ok) return refuse(`Error: seed files could not be read:\n${indent(loaded.errors)}`)
  const runAt = new Date()
  const planned = withSeedComments(
    buildSeedPlan({
      app,
      // What an import writes is the person's own: no record of it is a sample.
      files: written(loaded.files, writes).map((file) => ({ ...file, noteAs: undefined })),
      mode: 'upsert',
      requestedTables: [],
      runAt,
      zone: instanceZoneId(Bun.env),
    }),
    loaded.comments,
    runAt
  )
  if (!planned.ok) return refuse(`Error: seed data was refused:\n${indent(planned.errors)}`)
  await requireSeedOrganization(app, { tables: planned.plan.order, mode: 'upsert' }, organization)
  const listed = { accounts: ownAccounts(loaded.accounts) }
  const accountPlan = await requireAccountPlan(app, listed, planned.plan, undefined)
  // Tells a server running on the database what it wrote (`writing-command.ts`).
  const lines = await asWritingCommand((stop) =>
    writeRun({
      app,
      plan: planned.plan,
      accountPlan,
      accounts: loaded.accounts,
      mode: 'upsert',
      seedDir,
      options: { configFile, seedDir, mode: 'upsert', tables: [], dryRun: false, organization },
      rows: rowsOf(writes),
      print: () => undefined,
      stop,
    })
  ).catch((error: unknown) => {
    rethrowCliStop(error)
    return refuse(
      `Error: seeding failed: ${error instanceof Error ? error.message : String(error)}`
    )
  })
  return planned.plan.order.map((table) => appliedOf(table, lines))
}
