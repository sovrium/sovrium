/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium import` into an app that has an `import.yaml` — its records go into
 * the tables the app already has. Placing is decided by names
 * (`match-draft-service`), what the app holds is then read, and the records
 * land (`match-landing-service`); this file turns that into the edits of the
 * config's files, the seed files, and the entries the rest of the plan reads.
 */

import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { refuse } from '@/cli/commands/app-prelude'
import { loadSeedFiles } from '@/cli/commands/seed/load'
import {
  servesOrganizations,
  type OrganizationsAppLike,
} from '@/domain/models/app/auth/organizations-service'
import { withTableChanges } from '@/domain/models/import/match-changes-service'
import { draftMatch, type MatchInput } from '@/domain/models/import/match-draft-service'
import { withTellingColumns } from '@/domain/models/import/match-identity-service'
import { landMatch, type MatchLanding } from '@/domain/models/import/match-landing-service'
import { gainedSectionOf, matchSectionOf } from '@/domain/models/import/match-section-service'
import { recordWritesOf, type RecordWrites } from '@/domain/models/import/match-writes-service'
import { SEED_IMPORT_DIR, type SeedPlan } from '@/domain/models/import/seed-emission-service'
import {
  seedFilePath,
  withEarlierKeys,
  withEarlierRecords,
} from '@/domain/models/import/seed-merge-service'
import { showsOwnTable } from '@/domain/models/import/starter-page-service'
import { openLastImport, type OpenedMemory } from './last-import'
import { planTableEdits } from './match-edits'
import { withDecisions, type MatchFile } from './match-file'
import { listOf } from './plan-merge'
import type { TablePart } from './plan-tables'
import type { MatchTelling } from './report-text'
import type { ImportReport } from '@/domain/models/import/import-report'
import type { ImportDomain } from '@/domain/models/import/import-source'

type Json = Readonly<Record<string, unknown>>

/** An import into an app that has an `import.yaml`. */
export interface MatchRun {
  readonly configPath: string
  readonly file: MatchFile
  /** What the source is called in a decision. */
  readonly from: string
  readonly organization: string | undefined
  readonly apply: boolean
}

/** The files such an import writes besides the config's root and the seed. */
export interface MatchFiles {
  /** The new text of every file it edits, `import.yaml` included, by absolute path. */
  readonly texts: ReadonlyMap<string, string>
  /** Seed files another format replaces, by path from the project. */
  readonly replaced: readonly string[]
  /** What of the records goes into the app, by table: the rest is there, or stays as the app has it. */
  readonly writes: RecordWrites
  /** What was remembered of the last import, to be replaced once the records are in. */
  readonly memory: OpenedMemory
  /** The import placed, for the sentences of the report. */
  readonly landing: MatchLanding
}

/** What the rest of the plan reads of an import into the app's own tables. */
export interface MatchPart {
  /** The config with what its own tables gain in place. */
  readonly parsed: unknown
  /** Whether each list of its own gets a page: only a signed-in visitor could open it. */
  readonly pages: boolean
  /** The report's section, once the app's pages are known. */
  readonly section: (pages: readonly Json[]) => NonNullable<ImportReport['match']>
  readonly files: MatchFiles
}

/** What planning such an import reads. */
export interface MatchPlanning {
  readonly run: MatchRun
  readonly source: Pick<
    MatchInput,
    'tool' | 'base' | 'identities' | 'parsed' | 'accounts' | 'into' | 'prefix'
  >
  readonly refSources: ReadonlyMap<string, string>
  readonly domains: readonly ImportDomain[]
  /** The seed of a run that brings no record. */
  readonly seedless: SeedPlan | undefined
  readonly notes: (seed: SeedPlan | undefined) => ImportReport['unmapped']
}

/** The names a list of its own may not take: the app's pages, by name and by path. */
const pageNames = (parsed: unknown): ReadonlySet<string> =>
  new Set(
    listOf(parsed, 'pages').flatMap((page) => {
      const { name, path } = page
      return [
        ...(typeof name === 'string' ? [name] : []),
        ...(typeof path === 'string' ? [path.replace(/^\//, '')] : []),
      ]
    })
  )

/**
 * The records earlier imports left in the seed folder. An app serving customer
 * organisations keeps none: they may be another customer's, and a later
 * `sovrium seed` would give them to the one it names.
 */
const earlierSeeds = async (projectRoot: string, parsed: unknown) => {
  const folder = join(projectRoot, SEED_IMPORT_DIR)
  if (servesOrganizations((parsed ?? {}) as OrganizationsAppLike) || !existsSync(folder)) return []
  const loaded = await loadSeedFiles(folder)
  return loaded.ok
    ? loaded.files
    : refuse(
        `Error: The records of an earlier import, in ${SEED_IMPORT_DIR}/, could not be read, so nothing was written.\n\n` +
          loaded.errors.map((error) => `  ${error}`).join('\n')
      )
}

const planSeed = async (
  projectRoot: string,
  parsed: unknown,
  landing: MatchLanding
): Promise<{
  readonly seed: SeedPlan
  readonly replaced: readonly string[]
}> => {
  const planned = landing.seed
  const earlier = await earlierSeeds(projectRoot, parsed)
  const files = withEarlierKeys(planned.files, earlier, landing.adoptions).map((file) =>
    withEarlierRecords(file, earlier)
  )
  return {
    seed: {
      ...planned,
      files,
      section: {
        ...planned.section,
        tables: planned.section.tables.map((table, index) => ({
          ...table,
          file: files[index]?.path ?? table.file,
          format: files[index]?.format ?? table.format,
        })),
      },
    },
    replaced: files.map((file) =>
      seedFilePath(file.table, file.format === 'yaml' ? 'jsonl' : 'yaml')
    ),
  }
}

/** Refuse `--only data` when the records need more than the app has. */
const refuseMissing = (landing: MatchLanding, domains: readonly ImportDomain[]): void => {
  if (domains.includes('tables') || landing.changes.length + landing.newTables.length === 0) return
  refuse(
    'Error: The app does not have every table, field and choice these records need, so nothing was written.\n\n' +
      '  Import the tables too: leave out --only, or give --only tables,data.'
  )
}

const pageOf = (pages: readonly Json[], table: string): string | undefined => {
  const page = pages.find((one) => showsOwnTable(one, new Set([table])))
  return typeof page?.['path'] === 'string' ? page['path'] : undefined
}

/** What the text report reads of such an import; nothing for any other. */
export const tellingOf = ({ match }: { readonly match?: MatchFiles }): MatchTelling | undefined =>
  match === undefined ? undefined : { landing: match.landing }

/** Plan an import into the app's own tables. */
export const planMatchPart = async (planning: MatchPlanning): Promise<TablePart> => {
  const { run, source, domains, refSources } = planning
  const { file, path, text } = run.file
  const { openHeldApp, readMatchHeld } = await import('@/cli/commands/seed/held-rows')
  const held = await openHeldApp(source.parsed, run)
  const memory = await openLastImport(held)
  const { last } = memory
  const first = draftMatch({
    ...source,
    file,
    from: run.from,
    taken: pageNames(source.parsed),
    last,
  })
  const told = withTellingColumns(first)
  const asked = told === first.input ? first : draftMatch(told)
  const landing = landMatch(asked, await readMatchHeld(held, asked, last))
  const { draft } = landing
  refuseMissing(landing, domains)
  const records = domains.includes('data')
  const { seed, ...seeds } = records
    ? await planSeed(dirname(run.configPath), source.parsed, landing)
    : { seed: planning.seedless, replaced: [] }
  const edits = await planTableEdits(run.configPath, refSources, landing.changes)
  const { plan, places } = draft
  const beside = new Set(landing.newTables.map((entry) => String(entry['name'])))
  return {
    add: landing.newTables,
    mapped: landing.mapped.filter((table) => beside.has(table.name)),
    names: new Map(places.map((place) => [place.source.name, place.name] as const)),
    seed,
    tables: gainedSectionOf(landing),
    permissions: plan.permissions,
    unmapped: [...plan.unmapped, ...planning.notes(seed)],
    todo: plan.todo,
    match: {
      parsed: withTableChanges(source.parsed, landing.changes),
      pages: source.accounts,
      section: (pages) =>
        matchSectionOf(landing, { records, pathOf: (table) => pageOf(pages, table) }),
      files: {
        ...seeds,
        texts: new Map([...edits, [path, withDecisions(text, landing.decisions)] as const]),
        landing,
        memory,
        writes: records ? recordWritesOf(landing.compared, landing.adoptions) : new Map(),
      },
    },
  }
}
