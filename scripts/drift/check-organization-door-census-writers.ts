/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `Organization Door Census`, part D: every writer says whose row it is
 * (DEC-2040 point 80, ADR-185 D8).
 *
 * WHY THIS EXISTS
 * ---------------
 * A row filed with an empty organisation is nobody's: its customer does not see
 * it, and erasing her organisation leaves it behind. The column is nullable (an
 * app without organisations writes none), so neither the typecheck nor the
 * database notices, and the erasure list says which TABLES carry the column,
 * never that their writers fill it. The calls an assistant makes were filed that
 * way until a spec looked.
 *
 * THE CONTRACT
 * ------------
 * Every INSERT under `src/` into a table judged `own`
 * (`scripts/baselines/organization-engine-tables.json`) says whose the row is:
 * through `organizationOfOwnedRow`, `organizationBesideRecord` or
 * `organizationColumnSql`, or by naming the column with a value it was given.
 * Otherwise it is a row of `scripts/baselines/organization-writers.json`:
 *
 *    - `nobody`: names none on purpose, with the reason;
 *    - `handed`: another module builds the whole row; the row names that module,
 *      which must itself name an organisation;
 *    - `owed`: should name it and does not yet, dated, with who owes it.
 *
 * Each row counts its statements, so a second one in the same module is a
 * finding, and each fails once its writer names the organisation. An `own` table
 * no INSERT of `src/` was read for is under `writtenElsewhere`, with what writes
 * it: a writer whose spelling this reading does not follow is thereby missed
 * aloud, not in silence, when it is the table's only one.
 *
 * NOT COVERED
 * -----------
 * An UPDATE that files a row later; a writer naming the WRONG organisation; a
 * value that is empty at run time where the source names one; an INSERT whose
 * table the source does not fix (a copy between databases, an app table), which
 * the census counts; and what Better Auth writes itself. A spec owns each.
 *
 * ENFORCING, under the flag of the whole census.
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import * as Schema from 'effect/Schema'
import { readBaseline } from '../lib/drift/baseline'
import { runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloors } from '../lib/drift/floors'
import { selectorsIn, type DoorSource } from '../lib/drift/organization-door-reach'
import {
  FILING_HELPERS,
  FILING_MODULE,
  makeInsertReader,
  type InsertSite,
} from '../lib/drift/organization-insert-sites'
import { REPO_ROOT } from '../lib/drift/walk'

const CHECK = 'check-organization-door-census'
export const WRITERS_PATH = 'scripts/baselines/organization-writers.json'

const statements = { table: Schema.String, sites: Schema.Finite }

const writersFileSchema = Schema.Struct({
  $comment: Schema.String,
  nobody: Schema.Record(
    Schema.String,
    Schema.Struct({ ...statements, reason: Schema.NonEmptyString })
  ),
  handed: Schema.Record(
    Schema.String,
    Schema.Struct({ ...statements, builtBy: Schema.NonEmptyString })
  ),
  owed: Schema.Record(
    Schema.String,
    Schema.Struct({
      ...statements,
      since: Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/)),
      owner: Schema.NonEmptyString,
      owes: Schema.NonEmptyString,
    })
  ),
  writtenElsewhere: Schema.Record(Schema.String, Schema.NonEmptyString),
})
export type WritersFile = Omit<typeof writersFileSchema.Type, '$comment'>

export interface WriterCensusInput {
  readonly sources: readonly DoorSource[]
  readonly objects: ReadonlyMap<string, string>
  /** The column each table judged `own` carries its organisation in. */
  readonly columns: ReadonlyMap<string, string>
  readonly file: WritersFile
}

export interface WriterCensus {
  readonly failures: readonly string[]
  readonly sites: readonly InsertSite[]
  /** Tables an INSERT was read for. */
  readonly tables: number
  /** INSERTs whose table the source does not fix. */
  readonly unread: number
}

const NAMES_AN_ORGANISATION = new RegExp(`\\b(?:organizationId|${FILING_HELPERS.join('|')})\\b`)

const LISTS = ['nobody', 'handed', 'owed'] as const
/** The filing each list is for: any other makes its row stale. */
const FILING_OF = { nobody: 'absent', handed: 'handed', owed: 'absent' } as const

const listFailures = (
  file: WritersFile,
  sitesAt: (path: string) => readonly InsertSite[],
  textOf: ReadonlyMap<string, string>
): readonly string[] => [
  ...LISTS.flatMap((list) =>
    Object.entries(file[list]).flatMap(([path, row]) => {
      const held = sitesAt(path).filter(
        (site) => site.table === row.table && site.filing === FILING_OF[list]
      ).length
      return held === row.sites
        ? []
        : [
            `${path}: ${list} for ${row.sites} INSERT(s) into ${row.table}, and ${held} are: ${held === 0 ? 'remove the row' : 'judge each'}`,
          ]
    })
  ),
  ...Object.entries(file.handed)
    .filter(([, { builtBy }]) => !NAMES_AN_ORGANISATION.test(textOf.get(builtBy) ?? ''))
    .map(
      ([path, { builtBy }]) =>
        `${path}: its rows are built by ${builtBy}, which names no organisation`
    ),
  ...Object.keys(file.nobody)
    .filter((path) => file.owed[path] !== undefined || file.handed[path] !== undefined)
    .map((path) => `${path}: on two lists of ${WRITERS_PATH}`),
]

/** Part D over any tree. Pure; failures come out sorted. */
export const censusWriters = (input: WriterCensusInput): WriterCensus => {
  const { sources, objects, columns, file } = input
  const selectors = new Map(
    sources
      .map((source) => [source.path, selectorsIn(source, objects)] as const)
      .filter(([, exported]) => exported.size > 0)
  )
  const reader = makeInsertReader(sources, { objects, selectors, limited: new Set() })
  const read = sources.map((source) => reader.insertsOf(source, columns))
  const byPath = new Map(read.map((one) => [one.path, one.sites]))
  const sites = read.flatMap((one) => one.sites)
  const written = new Set(sites.map((site) => site.table))
  const listed = (path: string, table: string): boolean =>
    LISTS.some((list) => file[list][path]?.table === table)
  return {
    sites,
    tables: written.size,
    unread: read.reduce((sum, one) => sum + one.unread, 0),
    failures: [
      ...read.flatMap(({ path, sites: found }) =>
        found
          .filter(({ filing }) => filing === 'absent' || filing === 'handed')
          .filter(({ table }) => !listed(path, table))
          .map(
            ({ table, line, filing }) =>
              `${path}:${line}: inserts into ${table} ${filing === 'absent' ? 'and does not say whose the row is' : 'a row built elsewhere'}: file it through ${FILING_HELPERS.join(', ')} (${FILING_MODULE}), or give it a row in ${WRITERS_PATH}`
          )
      ),
      ...listFailures(
        file,
        (path) => byPath.get(path) ?? [],
        new Map(sources.map(({ path, text }) => [path, text]))
      ),
      ...[...columns.keys()]
        .filter((table) => !written.has(table) && file.writtenElsewhere[table] === undefined)
        .map(
          (table) =>
            `${table}: carries an organisation and no INSERT into it was read: say what writes it under writtenElsewhere in ${WRITERS_PATH}`
        ),
      ...Object.keys(file.writtenElsewhere)
        .filter((table) => written.has(table) || !columns.has(table))
        .map((table) => `${table}: under writtenElsewhere, and no longer is: remove it`),
    ].toSorted(),
  }
}

// =============================================================================
// Canaries
// =============================================================================

const PROBE = 'src/infrastructure/database/probe.ts'
const IMPORTS = `import { runs } from '@/infrastructure/database/drizzle/schema/runs'
import { ${FILING_HELPERS.join(', ')} } from '@/infrastructure/database/table-queries/statement/owned-rows'
`

export const NO_WRITERS: WritersFile = { nobody: {}, handed: {}, owed: {}, writtenElsewhere: {} }

/** A tree of one writer into one table, `system.runs`. */
export const probeWriters = (
  text: string,
  file: Partial<WritersFile> = {},
  others: readonly DoorSource[] = []
): WriterCensusInput => ({
  sources: [{ path: PROBE, text: `${IMPORTS}${text}` }, ...others],
  objects: new Map([['runs', 'system.runs']]),
  columns: new Map([['system.runs', 'organization_id']]),
  file: { ...NO_WRITERS, ...file },
})

const OWED_PROBE = {
  [PROBE]: {
    ...{ table: 'system.runs', sites: 1 },
    ...{ since: '2026-12-24', owner: 'x', owes: 'y' },
  },
}

export const WRITER_CANARIES: readonly Canary<WriterCensusInput>[] = [
  {
    name: 'a row with no organisation',
    input: probeWriters('const w = () => db.insert(runs).values({ id })\n'),
    expect: 'flag',
    why: 'A writer could file its rows as nobody’s, which is what this part exists for.',
  },
  {
    name: 'the same row in a hand-written statement',
    input: probeWriters(
      "const w = sql`INSERT INTO ${dialect.sql.systemTableRef('runs')} (id, state${extra}) VALUES (${id}, ${organizationId})`\n"
    ),
    expect: 'flag',
    why: 'Half the writers are hand-written, and a value among others would pass for the column.',
  },
  {
    name: 'a helper named beside the row, not in it',
    input: probeWriters(
      'const w = () => { const owned = organizationOfOwnedRow(d); return db.insert(runs).values({ id }) }\n'
    ),
    expect: 'flag',
    why: 'Reading the organisation would pass for writing it.',
  },
  {
    name: 'a second statement of a listed module',
    input: probeWriters(
      'const w = () => db.insert(runs).values({ id })\nconst v = () => db.insert(runs).values({ id })\n',
      { owed: OWED_PROBE }
    ),
    expect: 'flag',
    why: 'One reason would excuse every later statement of the module.',
  },
  {
    name: 'a listed writer that names it now',
    input: probeWriters('const w = () => db.insert(runs).values({ id, organizationId })\n', {
      owed: OWED_PROBE,
    }),
    expect: 'flag',
    why: 'The owed list would never drain, and would excuse the writer if it lost the column again.',
  },
  {
    name: 'a table nobody was read writing',
    input: probeWriters('const nothing = 1\n'),
    expect: 'flag',
    why: 'A writer in a spelling this reading does not follow would be missed in silence.',
  },
  {
    name: 'a row built by a function, through the helper',
    input: probeWriters(
      'const row = (d, one) => { const id = make(); return { id, ...organizationBesideRecord(d, one.table) } }\nconst w = () => { const rows = all.map((one) => row(d, one)); return db.insert(runs).values([...rows]) }\n'
    ),
    expect: 'silent',
    why: 'The usual way of building several rows would be refused.',
  },
  {
    name: 'a hand-written statement through the helper',
    input: probeWriters(
      "const w = () => { const filed = organizationColumnSql(id); return sql`INSERT INTO ${systemTableRef('runs')} (id${filed.column}) VALUES (${id}${filed.value})` }\n"
    ),
    expect: 'silent',
    why: 'The finished shape would be refused.',
  },
]

// =============================================================================
// The run
// =============================================================================

export const runWriterCensus = (
  engine: Pick<WriterCensusInput, 'sources' | 'objects' | 'columns'>
): { readonly failures: readonly string[]; readonly census: readonly string[] } => {
  runCanaries(CHECK, WRITER_CANARIES, (input) => censusWriters(input).failures.length > 0)
  if (!existsSync(join(REPO_ROOT, FILING_MODULE))) {
    throw new Error(
      `${CHECK}: ${FILING_MODULE} moved, so no helper is recognised: repoint FILING_MODULE`
    )
  }
  const file = readBaseline(join(REPO_ROOT, WRITERS_PATH), writersFileSchema, {
    check: CHECK,
    updateCommand: 'git log -- scripts/baselines (hand-written: restore it, never regenerate it)',
  })
  const census = censusWriters({ ...engine, file })
  const through = (filing: InsertSite['filing']): number =>
    census.sites.filter((site) => site.filing === filing).length
  assertFloors([
    {
      check: CHECK,
      name: 'INSERT(s) read into a table carrying an organisation',
      actual: census.sites.length,
      min: 35,
      why: 'The INSERTs or the names of their tables stopped being read, so "every writer says whose row it is" would hold over nothing.',
    },
    {
      check: CHECK,
      name: 'INSERT(s) read as filed through a helper',
      actual: through('helper'),
      min: 15,
      why: 'The helpers moved or their imports stopped resolving, so the reading no longer tells a filed row from another.',
    },
  ])
  const rowsOf = (list: (typeof LISTS)[number]): number => Object.keys(file[list]).length
  return {
    failures: census.failures,
    census: [
      `${census.sites.length} INSERT(s) into ${census.tables} table(s) carrying an organisation: ${through('helper')} filed through a helper, ${through('named')} naming the column, ${through('handed')} handed a row; ${rowsOf('nobody')} module(s) filing nobody's rows, ${rowsOf('owed')} owed; ${Object.keys(file.writtenElsewhere).length} table(s) no statement here writes; ${census.unread} INSERT(s) whose table the source does not fix`,
    ],
  }
}
