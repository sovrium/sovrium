/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium import` — planning the tables of a migration and their records.
 *
 * Two ways: tables of their own beside the app's, one whose name the config
 * already holds refused; or, for an app that says in its `import.yaml` what its
 * tables are called elsewhere, the app's own tables (`plan-match.ts`).
 */

import { TABLE_IMPORT_TOOLS } from '@/domain/models/import/import-detection-service'
import { withRowSecurity } from '@/domain/models/import/row-security-mapper-service'
import { planSeedFiles, type SeedPlan } from '@/domain/models/import/seed-emission-service'
import {
  planTables,
  type ConfigEntry,
  type MappedTable,
} from '@/domain/models/import/table-mapper-service'
import { accountSeedOf } from './plan-access'
import { planMatchPart, type MatchPart } from './plan-match'
import { importedInto, listOf, partition, refuseClashes, withoutId } from './plan-merge'
import type { PlanInput } from './plan'
import type { TableSourceTool } from '@/domain/models/import/field-type-mappings'
import type { ImportReport } from '@/domain/models/import/import-report'
import type { ImportDomain } from '@/domain/models/import/import-source'
import type { TableAdapterResult } from '@/domain/models/import/tabular-adapter-service'

type Json = Readonly<Record<string, unknown>>

/** The files read as one table each, named after the file. */
const ONE_TABLE_FILES: ReadonlySet<string> = new Set(['csv', 'xlsx', 'ods', 'xls', 'xml'])

/** What the table part adds; empty when the source holds no table. */
export interface TablePart {
  readonly add: readonly ConfigEntry[]
  /** Every table the source maps, added or already held: each gets a starter page. */
  readonly mapped: readonly MappedTable[]
  /** The table each source table goes into, by source name. */
  readonly names: ReadonlyMap<string, string>
  readonly seed: SeedPlan | undefined
  readonly tables: ImportReport['tables']
  readonly permissions: ImportReport['permissions']
  readonly unmapped: ImportReport['unmapped']
  readonly todo: ImportReport['todo']
  /** An import into the app's own tables: what the rest of the plan reads of it. */
  readonly match?: MatchPart
}

export const NO_TABLES: TablePart = {
  add: [],
  mapped: [],
  names: new Map(),
  seed: undefined,
  tables: undefined,
  permissions: undefined,
  unmapped: [],
  todo: [],
}

/** A note per seed file keyed by row position: a re-import matches only rows still in order. */
const identityNotes = (seed: SeedPlan | undefined): ImportReport['unmapped'] =>
  (seed?.files ?? [])
    .filter((file) => file.identity === 'row-position')
    .map((file) => ({
      domain: 'data' as const,
      source: `${file.table} records`,
      kind: 'identity' as const,
      reason:
        'The source has no id column, so each record is keyed by its row position: a re-import matches rows only if they stay in the same order.',
      fallback: 'row position',
    }))

/** The tables read, with what both ways of planning them ask first. */
interface TableRead {
  readonly read: TableAdapterResult
  readonly tool: TableSourceTool
  /** Whether the app declares sign-in accounts. */
  readonly accounts: boolean
}

const tableReadOf = (input: PlanInput): TableRead | undefined => {
  const read = input.source.tables
  if (read === undefined || !TABLE_IMPORT_TOOLS.has(input.tool)) return undefined
  // The base names the field-type table: a typed tool's untyped export (a Webflow
  // collection CSV) is read as a CSV, through the inferred types.
  const tool = TABLE_IMPORT_TOOLS.has(read.base.tool) ? read.base.tool : input.tool
  return {
    read,
    tool: tool as TableSourceTool,
    accounts: (input.parsed as Json | undefined)?.['auth'] !== undefined,
  }
}

/** Plan the tables and their records: into the app's own when it has an `import.yaml`, else beside them. */
export const planTablePart = async (
  input: PlanInput,
  domains: readonly ImportDomain[]
): Promise<TablePart> => {
  const tables = tableReadOf(input)
  if (tables === undefined) return NO_TABLES
  if (input.match === undefined || !(domains.includes('tables') || domains.includes('data'))) {
    return planBeside(input, domains, tables)
  }
  const { base, identities, notes = [] } = tables.read
  const seedless = accountSeedOf(input.source, domains)
  return planMatchPart({
    run: input.match,
    source: {
      tool: tables.tool,
      base: tables.accounts ? base : { ...base, users: [] },
      identities,
      parsed: input.parsed,
      accounts: tables.accounts,
      into: importedInto(input),
      ...(input.prefix === undefined ? {} : { prefix: input.prefix }),
    },
    refSources: input.refSources,
    domains,
    seedless,
    notes: (seed) => [...notes, ...identityNotes(seed)],
  })
}

/** Plan tables of their own beside the app's, a name it already has refused. */
const planBeside = (
  input: PlanInput,
  domains: readonly ImportDomain[],
  { read, tool, accounts }: TableRead
): TablePart => {
  const plan = withRowSecurity(
    planTables(read.base, {
      tool,
      into: importedInto(input),
      accounts,
      ...(input.prefix === undefined ? {} : { prefix: input.prefix }),
    })
  )
  // With no auth block there is no account to seed: collaborators are kept as text.
  const base = accounts ? read.base : { ...read.base, users: [] }
  const seed = domains.includes('data')
    ? planSeedFiles(base, plan, read.identities)
    : accountSeedOf(input.source, domains)
  const notes = read.notes ?? []
  if (!domains.includes('tables'))
    return { ...NO_TABLES, seed, unmapped: [...notes, ...identityNotes(seed)] }
  const split = partition(
    plan.tables.map((table) => table.entry),
    listOf(input.parsed, 'tables'),
    withoutId
  )
  refuseClashes('table', split.clashes, ONE_TABLE_FILES.has(input.tool))
  return {
    add: split.add,
    mapped: plan.tables,
    names: new Map(plan.section.created.map((table) => [table.source, table.name] as const)),
    seed,
    tables: plan.section,
    permissions: plan.permissions,
    unmapped: [...plan.unmapped, ...notes, ...identityNotes(seed)],
    todo: plan.todo,
  }
}
