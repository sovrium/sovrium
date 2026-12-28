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
 * imported automation is disabled anyway ([internal ref] A14, bounds 8 and 13).
 */

import { withSeedComments } from '@/application/use-cases/seed/seed-comments-plan'
import { buildSeedPlan } from '@/application/use-cases/seed/seed-plan'
import { applyDatabaseMigrations, refuse, requireApp } from '@/cli/commands/app-prelude'
import { requireAccountPlan, writeRun } from '@/cli/commands/seed'
import { requireSeedOrganization } from '@/cli/commands/seed/require-organization'
import { rethrowCliStop } from '@/cli/runtime/run-command'
import { instanceZoneId } from '@/domain/models/process-env/timezone'
import { loadSeedFiles } from './load'
import { asWritingCommand } from './writing-command'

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

/** Seed `seedDir` into the app of `configFile` in upsert mode, and return what changed. */
export const applyImportedSeed = async (
  configFile: string,
  seedDir: string,
  organization?: string
): Promise<readonly AppliedTable[]> => {
  const { app, authoredTableIds } = await requireApp(configFile)
  await applyDatabaseMigrations(app, { authoredTableIds })
  const loaded = await loadSeedFiles(seedDir)
  if (!loaded.ok) return refuse(`Error: seed files could not be read:\n${indent(loaded.errors)}`)
  const runAt = new Date()
  const planned = withSeedComments(
    buildSeedPlan({
      app,
      files: loaded.files,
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
  const accountPlan = await requireAccountPlan(app, loaded, planned.plan, undefined)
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
