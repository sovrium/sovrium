/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium import --apply` — the records put in the app, and, for an import
 * into the app's own tables, what they were remembered for the next one: once
 * they are in, and never before, so an import stopped halfway is compared with
 * the one before it.
 */

import { isAbsolute, relative, resolve } from 'node:path'
import { SEED_IMPORT_DIR } from '@/domain/models/import/seed-emission-service'
import { parseDataDir } from '@/domain/models/process-env/data-dir'
import { ensureGitignored } from './write'
import type { MatchFiles } from './plan-match'
import type { AppliedTable } from '@/cli/commands/seed/apply'

/** Every table the import read, with the records it had nothing to write to counted as unchanged. */
const countedTables = (
  { landing, writes }: MatchFiles,
  applied: readonly AppliedTable[]
): readonly AppliedTable[] =>
  landing.compared.map(({ table, records }) => {
    const done = applied.find((one) => one.table === table)
    const held = records.filter((record) => record.kind === 'held').length
    const written = (writes.get(table) ?? []).filter((one) => one.row !== undefined).length
    const unchanged = held - written + (done?.unchanged ?? 0)
    return { table, inserted: done?.inserted ?? 0, updated: done?.updated ?? 0, unchanged }
  })

/** Keep the data folder, where the memory is, out of the project's repository. */
const ignoreDataFolder = async (projectRoot: string): Promise<readonly string[]> => {
  const inside = relative(projectRoot, parseDataDir(process.env))
  if (inside === '' || inside.startsWith('..') || isAbsolute(inside)) return []
  const entry = `${inside}/`
  return (await ensureGitignored(projectRoot, entry)).added ? [entry] : []
}

/** Put the records of an import in the app, and say what changed there. */
export const applyRecords = async (
  { configPath, projectRoot }: { readonly configPath: string; readonly projectRoot: string },
  organization: string | undefined,
  match: MatchFiles | undefined
): Promise<{
  readonly applied: readonly AppliedTable[]
  readonly gitignore: readonly string[]
}> => {
  const { applyImportedSeed } = await import('@/cli/commands/seed/apply')
  const seedDir = resolve(projectRoot, SEED_IMPORT_DIR)
  const applied = await applyImportedSeed(configPath, seedDir, {
    organization,
    writes: match?.writes,
  })
  if (match === undefined) return { applied, gitignore: [] }
  const { rememberImport } = await import('./last-import')
  const gitignore = await ignoreDataFolder(projectRoot)
  await rememberImport(configPath, match.memory, match.landing)
  return { applied: countedTables(match, applied), gitignore }
}
