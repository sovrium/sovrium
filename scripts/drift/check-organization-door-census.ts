/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `Organization Door Census`: nothing the engine keeps, and nothing Better
 * Auth's organization plugin serves, is outside the reviewed tenancy model.
 *
 * WHY THIS EXISTS
 * ---------------
 * An app whose config declares organisations serves several customers from one
 * database (ADR-185). Two sets decide whether they stay apart, and both grow
 * without anybody thinking of tenancy: the engine's own tables (a new ledger, a
 * new cache), and the routes of the organization plugin (an upgrade adds one,
 * and it is served the same day). A table nobody classed is a table nobody
 * limits. This check makes each addition a question that has to be answered.
 *
 * THE CONTRACT, part A: engine tables
 * -----------------------------------
 * Every table of either database, declared to Drizzle or created by a raw
 * `CREATE TABLE IF NOT EXISTS`, has ONE row of
 * `scripts/baselines/organization-engine-tables.json`, with a reason and one of
 * these verdicts:
 *
 *    - `identity`: a table of the plugin itself;
 *    - `own`: carries the organisation column. `column: "owed"` says it is not
 *      there yet; otherwise the row names it, and every declaration of the table
 *      must have it. An owed row whose table gained `organization_id` fails
 *      until it says so, so the list can only drain;
 *    - `through`: reached by one named parent, which must be `own`, `through` or
 *      `identity`, and to which a foreign key must exist on each database;
 *    - `record`: the state of one record, always read with it, so the record's
 *      own check covers it. The table must hold a table reference and a
 *      `record_id`;
 *    - `person`: follows one person across her organisations;
 *    - `instance`: the engine's machinery, or staff's.
 *
 * A table judged otherwise that carries `organization_id` is a finding: a column
 * nobody reads is worse than none. A file creating a table under a name built at
 * run time has a row under `runTimeNames`, since its table cannot be read here.
 *
 * THE CONTRACT, part B: plugin routes
 * -----------------------------------
 * Every endpoint of the plugin AS SOVRIUM CONFIGURES IT is one row of
 * `scripts/baselines/organization-plugin-routes.json` saying what tenant mode
 * does with it: `wrapped`, `replaced`, `closed`, `groups` or `server-only`. The
 * last is for an endpoint with no address, and only for one.
 *
 * THE CONTRACT, part C: read and write doors
 * ------------------------------------------
 * Every module that names an app table outside the statement builder, or an
 * engine table carrying an organisation, is a row of
 * `specs/tables/permissions/organization-doors.ts`, or waits its judgement on a
 * dated list that only shrinks. It is held by
 * `check-organization-door-census-doors.ts`, whose header is its contract.
 *
 * THE CONTRACT, part D: writers
 * -----------------------------
 * Every INSERT into a table that carries an organisation says whose the row is,
 * or is on a reasoned list. It is held by
 * `check-organization-door-census-writers.ts`, whose header is its contract.
 *
 * THE CONTRACT, part E: the limit of a write
 * -----------------------------------------
 * Every statement on a table named by the builder's `tenantTarget` carries the
 * limit of the caller's organisation, or is on a reasoned list. It is held by
 * `check-organization-door-census-targets.ts`, whose header is its contract.
 *
 * ENFORCING. No file it reads is ever regenerated: each row is a review. Skip
 * flag: `--skip-organization-door-census`.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as Schema from 'effect/Schema'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { readBaseline } from '../lib/drift/baseline'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloors, censusLine } from '../lib/drift/floors'
import {
  drizzleEngineTables,
  keyOfIdentifier,
  rawEngineTables,
  engineTableObjects,
  runTimeNamedFiles,
  type DdlSource,
  type EngineTable,
} from '../lib/drift/organization-engine-tables'
import { REPO_ROOT, toRepoRelative, walkSync } from '../lib/drift/walk'
import {
  DOOR_CANARIES,
  readDoorSources,
  runDoorCensus,
} from './check-organization-door-census-doors'
import { TARGET_CANARIES, runTargetCensus } from './check-organization-door-census-targets'
import { WRITER_CANARIES, runWriterCensus } from './check-organization-door-census-writers'
import type { DriftOutcome } from '../lib/drift-types'

const TAG = 'Organization Door Census'
const CHECK = 'check-organization-door-census'

/** The column the engine gives its own tables, spelled as the plugin's tables spell it. */
export const ORGANIZATION_COLUMN = 'organization_id'

/** An `own` row whose column is still to be added. */
export const OWED = 'owed'

/** How a pathless endpoint is keyed: it has no address, only a name. */
export const serverOnlyKey = (name: string): string => `(server only) ${name}`

const tableRowSchema = Schema.Struct({
  verdict: Schema.Literals(['identity', 'own', 'through', 'record', 'person', 'instance']),
  column: Schema.optional(Schema.String),
  parent: Schema.optional(Schema.String),
  reason: Schema.String,
})
export type TableRow = typeof tableRowSchema.Type

const tableFileSchema = Schema.Struct({
  $comment: Schema.String,
  tables: Schema.Record(Schema.String, tableRowSchema),
  runTimeNames: Schema.Record(Schema.String, Schema.String),
})

const routeRowSchema = Schema.Struct({
  tenantMode: Schema.Literals(['wrapped', 'replaced', 'closed', 'groups', 'server-only']),
  reason: Schema.String,
})
export type RouteRow = typeof routeRowSchema.Type

const routeFileSchema = Schema.Struct({
  $comment: Schema.String,
  routes: Schema.Record(Schema.String, routeRowSchema),
})

export const TABLES_PATH = 'scripts/baselines/organization-engine-tables.json'
export const ROUTES_PATH = 'scripts/baselines/organization-plugin-routes.json'

const HAND_WRITTEN = {
  check: CHECK,
  updateCommand: 'git log -- scripts/baselines (hand-written: restore it, never regenerate it)',
}

// =============================================================================
// Part A: engine tables
// =============================================================================

export interface TableCensusInput {
  readonly tables: readonly EngineTable[]
  readonly rows: Readonly<Record<string, TableRow>>
}

const TABLE_REFERENCES = ['table_name', 'table_id', 'table_slug']
const PARENT_VERDICTS = new Set(['own', 'through', 'identity'])

const ownFailures = (
  key: string,
  row: TableRow,
  declarations: readonly EngineTable[]
): readonly string[] => {
  if (row.column === undefined) {
    return [`${key}: an own row says its column, or "${OWED}" while it has none`]
  }
  if (row.column === OWED) {
    return declarations
      .filter((table) => table.columns.includes(ORGANIZATION_COLUMN))
      .map(
        (table) =>
          `${key}: ${ORGANIZATION_COLUMN} exists on ${table.dialect}, so it is no longer owed: name it on the row, once both databases have it`
      )
  }
  const { column } = row
  return declarations
    .filter((table) => !table.columns.includes(column))
    .map((table) => `${key}: the row names the column ${column}, absent on ${table.dialect}`)
}

const throughFailures = (
  key: string,
  row: TableRow,
  declarations: readonly EngineTable[],
  rows: Readonly<Record<string, TableRow>>
): readonly string[] => {
  const { parent } = row
  if (parent === undefined) return [`${key}: a through row names its parent table`]
  const parentRow = rows[parent]
  return [
    ...(parentRow !== undefined && PARENT_VERDICTS.has(parentRow.verdict)
      ? []
      : [
          `${key}: its parent ${parent} is ${parentRow?.verdict ?? 'not a row'}, so nothing limits it to one organisation`,
        ]),
    ...declarations
      .filter((table) => !table.references.includes(parent))
      .map((table) => `${key}: no foreign key to its parent ${parent} on ${table.dialect}`),
  ]
}

const recordFailures = (key: string, declarations: readonly EngineTable[]): readonly string[] =>
  declarations
    .filter(
      (table) =>
        !table.columns.includes('record_id') ||
        !TABLE_REFERENCES.some((column) => table.columns.includes(column))
    )
    .map((table) => `${key}: a record row whose table names no record on ${table.dialect}`)

const rowFailures = (
  key: string,
  row: TableRow,
  declarations: readonly EngineTable[],
  rows: Readonly<Record<string, TableRow>>
): readonly string[] => {
  const strayColumn =
    row.verdict === 'own' || row.verdict === 'identity'
      ? []
      : declarations
          .filter((table) => table.columns.includes(ORGANIZATION_COLUMN))
          .map(
            (table) =>
              `${key}: carries ${ORGANIZATION_COLUMN} on ${table.dialect} but is judged ${row.verdict}: make it own, or drop the column`
          )
  const stray = [
    ...(row.column !== undefined && row.verdict !== 'own'
      ? [`${key}: only an own row names a column`]
      : []),
    ...(row.parent !== undefined && row.verdict !== 'through'
      ? [`${key}: only a through row names a parent`]
      : []),
    ...(row.reason.trim() === '' ? [`${key}: the row carries no reason`] : []),
  ]
  const byVerdict =
    row.verdict === 'own'
      ? ownFailures(key, row, declarations)
      : row.verdict === 'through'
        ? throughFailures(key, row, declarations, rows)
        : row.verdict === 'record'
          ? recordFailures(key, declarations)
          : []
  return [...stray, ...strayColumn, ...byVerdict]
}

/** Part A over any set of tables and rows. Pure; failures come out sorted. */
export const censusEngineTables = (input: TableCensusInput): readonly string[] => {
  const declared = Map.groupBy(input.tables, (table) => table.key)
  const missing = [...declared.keys()]
    .filter((key) => input.rows[key] === undefined)
    .map(
      (key) =>
        `${key}: an engine table with no row in ${TABLES_PATH}: say how it is held to one organisation`
    )
  const judged = Object.entries(input.rows).flatMap(([key, row]) => {
    const declarations = declared.get(key)
    return declarations === undefined
      ? [`${key}: a row for a table no database has any more: remove it`]
      : rowFailures(key, row, declarations, input.rows)
  })
  return [...missing, ...judged].toSorted()
}

/** The files creating tables under run-time names against their reviewed rows. */
export const censusRunTimeNames = (
  files: readonly string[],
  rows: Readonly<Record<string, string>>
): readonly string[] =>
  [
    ...files
      .filter((file) => rows[file] === undefined)
      .map(
        (file) =>
          `${file}: creates a table under a name built at run time, with no runTimeNames row in ${TABLES_PATH}`
      ),
    ...Object.keys(rows)
      .filter((file) => !files.includes(file))
      .map((file) => `${file}: a runTimeNames row for a file that creates no such table any more`),
  ].toSorted()

// =============================================================================
// Part B: plugin routes
// =============================================================================

/** One endpoint of the plugin; no `path` means it is callable on the server only. */
export interface PluginEndpoint {
  readonly name: string
  readonly path?: string
}

export interface RouteCensusInput {
  readonly endpoints: readonly PluginEndpoint[]
  readonly rows: Readonly<Record<string, RouteRow>>
}

const endpointKey = (endpoint: PluginEndpoint): string =>
  endpoint.path ?? serverOnlyKey(endpoint.name)

/** Part B over any set of endpoints and rows. Pure; failures come out sorted. */
export const censusPluginRoutes = (input: RouteCensusInput): readonly string[] => {
  const declared = new Map(input.endpoints.map((endpoint) => [endpointKey(endpoint), endpoint]))
  const missing = [...declared.keys()]
    .filter((key) => input.rows[key] === undefined)
    .map(
      (key) =>
        `${key}: served by the organization plugin with no row in ${ROUTES_PATH}: say what tenant mode does with it`
    )
  const judged = Object.entries(input.rows).flatMap(([key, row]) => {
    const endpoint = declared.get(key)
    if (endpoint === undefined) {
      return [`${key}: a row for a route the plugin no longer declares: remove it`]
    }
    return [
      ...((endpoint.path === undefined) === (row.tenantMode === 'server-only')
        ? []
        : [`${key}: server-only is for an endpoint with no address, and only for one`]),
      ...(row.reason.trim() === '' ? [`${key}: the row carries no reason`] : []),
    ]
  })
  return [...missing, ...judged].toSorted()
}

/** The endpoints of a Better Auth plugin object, read off the object itself. */
export const endpointsOf = (plugin: unknown): readonly PluginEndpoint[] => {
  const { endpoints } = plugin as {
    readonly endpoints?: Readonly<Record<string, { readonly path?: string }>>
  }
  return Object.entries(endpoints ?? {}).map(([name, { path }]) => ({
    name,
    ...(path === undefined ? {} : { path }),
  }))
}

// =============================================================================
// Canaries
// =============================================================================

const table = (
  key: string,
  columns: readonly string[],
  references: readonly string[] = []
): EngineTable => ({ key, dialect: 'postgres', columns, references })

const own = (column: string): TableRow => ({ verdict: 'own', column, reason: 'probe' })

export const TABLE_CANARIES: readonly Canary<TableCensusInput>[] = [
  {
    name: 'a table with no row',
    input: { tables: [table('system.new_ledger', ['id'])], rows: {} },
    expect: 'flag',
    why: 'A new engine table would pass unjudged, which is the case this check exists for.',
  },
  {
    name: 'an owed column that exists',
    input: {
      tables: [table('system.runs', ['id', ORGANIZATION_COLUMN])],
      rows: { 'system.runs': own(OWED) },
    },
    expect: 'flag',
    why: 'The owed list would never drain, so its count would say nothing about what is left.',
  },
  {
    name: 'a named column that is gone',
    input: {
      tables: [table('system.runs', ['id'])],
      rows: { 'system.runs': own(ORGANIZATION_COLUMN) },
    },
    expect: 'flag',
    why: 'A table could lose its column while its row still promises it.',
  },
  {
    name: 'a parent that is not limited itself',
    input: {
      tables: [table('system.a', ['id']), table('system.b', ['id'], ['system.a'])],
      rows: {
        'system.a': { verdict: 'instance', reason: 'probe' },
        'system.b': { verdict: 'through', parent: 'system.a', reason: 'probe' },
      },
    },
    expect: 'flag',
    why: 'A table could claim the protection of a parent that has none.',
  },
  {
    name: 'an own table and its child',
    input: {
      tables: [
        table('system.a', ['id', ORGANIZATION_COLUMN]),
        table('system.b', ['id'], ['system.a']),
      ],
      rows: {
        'system.a': own(ORGANIZATION_COLUMN),
        'system.b': { verdict: 'through', parent: 'system.a', reason: 'probe' },
      },
    },
    expect: 'silent',
    why: 'The finished shape would be refused, so the list could never be drained.',
  },
]

export const ROUTE_CANARIES: readonly Canary<RouteCensusInput>[] = [
  {
    name: 'a route an upgrade added',
    input: { endpoints: [{ name: 'transfer', path: '/organization/transfer' }], rows: {} },
    expect: 'flag',
    why: 'A plugin upgrade could serve a new route to customers with nobody asked.',
  },
  {
    name: 'an addressed route called server-only',
    input: {
      endpoints: [{ name: 'list', path: '/organization/list' }],
      rows: { '/organization/list': { tenantMode: 'server-only', reason: 'probe' } },
    },
    expect: 'flag',
    why: 'A served route could be waved through as having no address.',
  },
  {
    name: 'a judged route and a judged pathless endpoint',
    input: {
      endpoints: [{ name: 'list', path: '/organization/list' }, { name: 'addMember' }],
      rows: {
        '/organization/list': { tenantMode: 'wrapped', reason: 'probe' },
        [serverOnlyKey('addMember')]: { tenantMode: 'server-only', reason: 'probe' },
      },
    },
    expect: 'silent',
    why: 'Every route would be a finding, so the list could never be complete.',
  },
]

// =============================================================================
// The run
// =============================================================================

const readDdlSources = (): readonly DdlSource[] =>
  walkSync({
    root: join(REPO_ROOT, 'src/infrastructure'),
    extensions: ['.ts'],
    excludeTests: true,
  })
    .filter((path) => !path.includes('__fixtures__'))
    .map((path) => ({ path: toRepoRelative(path), text: readFileSync(path, 'utf8') }))

/** The raw tables whose name is a constant, which reading the source cannot tell. */
const constantNamedTables = async (): Promise<readonly EngineTable[]> => {
  const { ADMIN_SEARCH_FTS_TABLE } =
    await import('@/infrastructure/database/lookup/admin-search-fts-ddl')
  const { NOTIFICATION_KEY_TABLE } =
    await import('@/infrastructure/database/notification-signature')
  const { POSTGRES_OBJECTS_TABLE } =
    await import('@/infrastructure/database/schema/postgres-objects-record')
  return [
    { key: keyOfIdentifier(ADMIN_SEARCH_FTS_TABLE), dialect: 'sqlite' as const },
    { key: keyOfIdentifier(NOTIFICATION_KEY_TABLE), dialect: 'postgres' as const },
    { key: keyOfIdentifier(POSTGRES_OBJECTS_TABLE), dialect: 'postgres' as const },
  ].map((named) => ({ ...named, columns: [], references: [] }))
}

const readPluginEndpoints = async (): Promise<readonly PluginEndpoint[]> => {
  const { buildOrganizationPlugin } =
    await import('@/infrastructure/auth/better-auth/plugins/organization')
  return buildOrganizationPlugin({ strategies: [{ type: 'emailAndPassword' }] }).flatMap(
    endpointsOf
  )
}

/**
 * Parts A and B over the committed rows, the real tables and the installed
 * plugin. It reads no module for doors or writers, so a unit test can afford it.
 */
export const judgeTablesAndRoutes = async () => {
  runCanaries(CHECK, TABLE_CANARIES, (input) => censusEngineTables(input).length > 0)
  runCanaries(CHECK, ROUTE_CANARIES, (input) => censusPluginRoutes(input).length > 0)

  const tableFile = readBaseline(join(REPO_ROOT, TABLES_PATH), tableFileSchema, HAND_WRITTEN)
  const routeFile = readBaseline(join(REPO_ROOT, ROUTES_PATH), routeFileSchema, HAND_WRITTEN)

  const postgresSchema = await import('@/infrastructure/database/drizzle/schema')
  const sqliteSchema = await import('@/infrastructure/database/drizzle/schema-sqlite')
  const drizzleTables = drizzleEngineTables(postgresSchema, sqliteSchema)
  const sources = readDdlSources()
  const rawTables = rawEngineTables(sources)
  const runTimeFiles = runTimeNamedFiles(sources)
  const endpoints = await readPluginEndpoints()

  const onDialect = (dialect: EngineTable['dialect']): number =>
    drizzleTables.filter((declared) => declared.dialect === dialect).length
  assertFloors([
    {
      check: CHECK,
      name: 'engine table(s) declared for PostgreSQL',
      actual: onDialect('postgres'),
      min: 100,
      why: 'The PostgreSQL schema barrel stopped resolving, so its tables would go unjudged.',
    },
    {
      check: CHECK,
      name: 'engine table(s) declared for SQLite',
      actual: onDialect('sqlite'),
      min: 100,
      why: 'The SQLite schema barrel stopped resolving, so its tables would go unjudged.',
    },
    {
      check: CHECK,
      name: 'foreign key(s) between engine tables',
      actual: drizzleTables.reduce((sum, declared) => sum + declared.references.length, 0),
      min: 60,
      why: 'Foreign keys stopped being read, so every through row would look unproven.',
    },
    {
      check: CHECK,
      name: 'table(s) created by raw statements',
      actual: rawTables.length,
      min: 4,
      why: 'The CREATE TABLE pattern stopped matching, so an opt-in table could appear unseen.',
    },
    {
      check: CHECK,
      name: 'endpoint(s) of the organization plugin',
      actual: endpoints.length,
      min: 25,
      why: 'The plugin object changed shape, so a new route would be served unjudged.',
    },
  ])

  const tables = [...drizzleTables, ...rawTables, ...(await constantNamedTables())]
  const rows = Object.values(tableFile.tables)
  const owed = rows.filter((row) => row.column === OWED).length
  return {
    failures: [
      ...censusEngineTables({ tables, rows: tableFile.tables }),
      ...censusRunTimeNames(runTimeFiles, tableFile.runTimeNames),
      ...censusPluginRoutes({ endpoints, rows: routeFile.routes }),
    ],
    census: [
      `${rows.length} engine table(s) judged, ${rows.filter((row) => row.verdict === 'own').length} carrying an organisation, ${owed} of them still owed the column`,
      `${endpoints.length} plugin endpoint(s) judged`,
    ],
    rows: tableFile.tables,
    objects: engineTableObjects(postgresSchema, sqliteSchema),
  }
}

export const runOrganizationDoorCensus = async (): Promise<DriftOutcome> => {
  const { rows, objects, ...judged } = await judgeTablesAndRoutes()
  const modules = readDoorSources(REPO_ROOT)
  const writers = runWriterCensus({
    ...{ objects, sources: modules },
    columns: new Map(
      Object.entries(rows).flatMap(([key, { verdict, column }]) =>
        verdict === 'own' && column !== undefined && column !== OWED ? [[key, column] as const] : []
      )
    ),
  })
  const doors = runDoorCensus({
    ...{ objects, sources: modules },
    verdicts: new Map(Object.entries(rows).map(([key, row]) => [key, row.verdict])),
  })
  const targets = runTargetCensus(modules)
  const failures = [judged, doors, writers, targets].flatMap((part) => part.failures)
  censusLine(TAG, [
    ...judged.census,
    ...doors.census,
    ...writers.census,
    ...targets.census,
    `tables: ${canaryCensus(TABLE_CANARIES)}; routes: ${canaryCensus(ROUTE_CANARIES)}; doors: ${canaryCensus(DOOR_CANARIES)}; writers: ${canaryCensus(WRITER_CANARIES)}; limits: ${canaryCensus(TARGET_CANARIES)}`,
    'not covered: whether a verdict or a reason is TRUE (review owns that), and a caller handing the wrong organisation to a right statement (the matrix specs own that); an UPDATE that files a row later, and a writer naming the wrong organisation',
  ])
  return failures.length === 0
    ? {
        ok: true,
        report: `${TAG}: every engine table and every organization plugin route is judged, no door is unlisted, every writer says whose its rows are, and every write through the builder carries its limit.`,
      }
    : {
        ok: false,
        report: [
          `${TAG}: ${failures.length} finding(s)`,
          ...failures.map((failure) => `  - ${failure}`),
          '',
          'Fix: judge the table or route by ADR-185 (D3 for routes, D5 for tables, D8 for doors, writers and limits) and write its row by hand.',
        ].join('\n'),
      }
}

if (import.meta.main) {
  const outcome = await runOrganizationDoorCensus()
  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }
  console.log(outcome.report)
  process.exit(0)
}
