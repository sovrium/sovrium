/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * SQL Read Shape — the read shape of the SQL the engine generates, on both
 * dialects, held so it cannot regress (`.claude/rules/server-capacity.md`
 * SC6.1, with the dialect parity of SC6.3; ADR-073).
 *
 * ## Why
 *
 * A lookup, rollup or count that reads a related table through that table's
 * VIEW makes SQLite materialise every row of every view down the chain to read
 * one row (`lookup-base-read.ts`). The counts baseline of `perf:check` cannot
 * see it: a bad read shape costs time, not statements. So the shape itself is
 * the gate.
 *
 * ## The contract
 *
 * The corpus is every template app under `src/templates/` and the
 * purpose-built `check-sql-read-shape-fixture.ts` (every road, every named
 * fallback), each table list decoded through the real `TablesSchema`. Each
 * {@link READ_SOURCES} entry compiles it to SQL on SQLite and on PostgreSQL,
 * exactly as the engine does, with no database. Each compiled read, scanned
 * token by token (`check-sql-read-shape-scan.ts`):
 *
 * 1. reads a view only where one of its named fallbacks reads it (a lookup of
 *    a formula computed at read, a filter on a field the related table does
 *    not store, a chain deeper than eight links);
 * 2. joins each relationship of a stored relation once (`<parent>.<key>`,
 *    quotes folded);
 * 3. names only relations of its app (a view, a stored relation, a junction,
 *    its own CTE), with no shape the reader cannot place (a schema-qualified
 *    name, a comma join, a join off a key equality);
 * 4. reads the same relations, and has the same fallbacks, on both dialects;
 * 5. for a list read on stored rows (`check-sql-read-shape-window.ts`), computes
 *    each rollup and count as one grouped join, never a subquery per row;
 * 6. reads its table's OWN view at most once, and only where it declares the
 *    view as the projection of rows it chose elsewhere (`ownView`, the day
 *    window of a calendar, `check-sql-read-shape-day-window.ts`);
 * 7. a grouping (`check-sql-read-shape-group.ts`) holds rules 1 to 4; while
 *    SC6.2 is unmet it reads its own view once by a declared debt
 *    (`unmetOwnView`), counted on the census line, never silent.
 *
 * Every fallback is a row of `scripts/baselines/sql-read-shape-fallbacks.json`
 * with its reason. A new fallback fails until a row with a reason is added by
 * hand: a visible decision, not a silent regression. A row no fallback matches
 * fails too, until `--update-baseline` removes it (it never adds one).
 * ENFORCING. Skip flag: `--skip-sql-read-shape`. `--list` prints each read.
 *
 * ## The seam
 *
 * A later item that adds a generated read (totals and windows on the base
 * table, a batch create's read-back) adds a {@link ReadSource}: a function
 * from an app and a dialect to the SQL it would run, with the fallbacks it
 * declares (pure, or async when the engine's own read is driven against a
 * runner that answers its catalog questions and records its statements, as
 * the day window is). The scan, the rules, the parity and the baseline
 * apply to it unchanged.
 *
 * Not covered: SQL built at query time against a database (the read masks of
 * `lookup-read-mask.ts` introspect columns), statements no source compiles,
 * and what a read costs (`perf:check`).
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Schema } from 'effect'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { TablesSchema } from '@/domain/models/app/tables/table'
import { computedOnBaseRow } from '@/infrastructure/database/lookup/lookup-base-read'
import {
  getPhysicalTableName,
  getViewBodyReferencedTables,
  shouldUseView,
} from '@/infrastructure/database/lookup/lookup-view-generators'
import { generatedViewObjects } from '@/infrastructure/database/schema/view-definition-drift'
import { generateJunctionTableName } from '@/infrastructure/database/sql/sql-junction-tables'
import { printStderr } from '@/infrastructure/logging/cli-output'
import { loadTemplateApps } from '../lib/css-attribution-compile'
import { BASELINE_UPDATE_FLAG, baselineUpdateRequested, writeBaseline } from '../lib/drift/baseline'
import { canaryCensus, runCanaries, type Canary } from '../lib/drift/canaries'
import { assertFloors, censusLine } from '../lib/drift/floors'
import { REPO_ROOT } from '../lib/drift/walk'
import { DAY_WINDOW, dayWindowCanaryInputs } from './check-sql-read-shape-day-window'
import { FIXTURE_APPS } from './check-sql-read-shape-fixture'
import { GROUPED_READS } from './check-sql-read-shape-group'
import { duplicateJoins, scanSql } from './check-sql-read-shape-scan'
import {
  GROUPED_CANARIES,
  groupedReadFindings,
  probeGuards,
  WINDOW_READ_SOURCES,
} from './check-sql-read-shape-window'
import type { DriftOutcome } from '../lib/drift-types'
import type { Table } from '@/domain/models/app/tables'

const TAG = 'SQL Read Shape'
const CHECK = 'check-sql-read-shape'
export const BASELINE_PATH = 'scripts/baselines/sql-read-shape-fallbacks.json'
const DIALECTS = ['sqlite', 'postgres'] as const
type Dialect = (typeof DIALECTS)[number]

/** One app of the corpus: its name in messages and its decoded tables. */
export interface CorpusApp {
  readonly name: string
  readonly tables: readonly Table[]
}

/** A computed field read through a related VIEW, by decision: `reads` is that view. */
export interface Fallback {
  readonly table: string
  readonly field: string
  readonly reads: string
}

/** One generated statement, and the fallbacks it may read a view for. */
export interface CompiledRead {
  readonly label: string
  readonly sql: string
  readonly fallbacks: readonly Fallback[]
  /** What a source holds beyond the census's own rules (the grouped reads of a list). */
  readonly extraFindings?: readonly string[]
  /**
   * The table's own view, read once as the projection of the rows the statement
   * chose elsewhere (rule 6). A second read of it is a finding.
   */
  readonly ownView?: string
  /**
   * The table's own view, read by a statement whose rule the engine does not
   * meet yet (a grouping, SC6.2): allowed once like {@link ownView}, counted on
   * the census line. The build that moves the read deletes the declaration.
   */
  readonly unmetOwnView?: string
}

/** A kind of generated read: how the corpus compiles to it, per dialect, with no database. */
export interface ReadSource {
  readonly id: string
  readonly compile: (
    app: CorpusApp,
    dialect: Dialect
  ) => readonly CompiledRead[] | Promise<readonly CompiledRead[]>
}

const COMPUTED_TYPES: ReadonlySet<string> = new Set(['lookup', 'rollup', 'count'])

/** The fields of `table` its view reads through a related view, and which view. */
const viewFallbacksOf = (
  table: Table,
  allTables: readonly Table[],
  dialect: Dialect
): readonly Fallback[] =>
  table.fields
    .filter((field) => COMPUTED_TYPES.has(field.type))
    .filter((field) => computedOnBaseRow(table, field, allTables, dialect) === undefined)
    .map((field) => {
      const alone = {
        ...table,
        fields: table.fields.filter((f) => !COMPUTED_TYPES.has(f.type) || f.name === field.name),
      }
      const [related = ''] = [...getViewBodyReferencedTables(alone, allTables)]
      return { table: table.name, field: field.name, reads: sanitizeTableName(related) }
    })

/** A table's view, as the migration creates it. */
const TABLE_VIEWS: ReadSource = {
  id: 'table-view',
  compile: (app, dialect) =>
    generatedViewObjects(app.tables, dialect)
      .filter((object) => object.kind === 'view')
      .map((object) => {
        const table = app.tables.find((t) => sanitizeTableName(t.name) === object.name)
        return {
          label: `view ${object.name}`,
          sql: object.sql,
          fallbacks: table === undefined ? [] : viewFallbacksOf(table, app.tables, dialect),
        }
      }),
}

/**
 * Every generated read the census holds. A later item adds its source here; the
 * list reads on stored rows are in `check-sql-read-shape-window.ts`.
 */
export const READ_SOURCES: readonly ReadSource[] = [
  TABLE_VIEWS,
  ...WINDOW_READ_SOURCES,
  DAY_WINDOW,
  GROUPED_READS,
]

/** The relations an app's SQL may name, by kind. */
export interface Relations {
  readonly views: ReadonlySet<string>
  readonly stored: ReadonlySet<string>
}

export const relationsOf = (tables: readonly Table[]): Relations => ({
  views: new Set(tables.filter(shouldUseView).map((table) => sanitizeTableName(table.name))),
  stored: new Set(
    tables.flatMap((table) => [
      getPhysicalTableName(table),
      ...table.fields.flatMap((field) =>
        field.type === 'relationship' &&
        'relationType' in field &&
        field.relationType === 'many-to-many'
          ? [
              generateJunctionTableName(
                table,
                field as Parameters<typeof generateJunctionTableName>[1]
              ),
            ]
          : []
      ),
    ])
  ),
})

/** What a compiled read breaks, one sentence per finding; empty when it holds. */
export const findingsOf = (
  read: Pick<CompiledRead, 'sql' | 'fallbacks' | 'ownView' | 'unmetOwnView'>,
  relations: Relations
): readonly string[] => {
  const scanned = scanSql(read.sql)
  const allowed = new Set(read.fallbacks.map((fallback) => fallback.reads))
  const ownView = read.ownView ?? read.unmetOwnView
  const ownViewReads = scanned.reads.filter((r) => r.name === ownView).length
  const viewReads = scanned.reads.filter((r) => relations.views.has(r.name) && r.name !== ownView)
  const unplaced = scanned.reads.filter(
    (r) =>
      !relations.views.has(r.name) && !relations.stored.has(r.name) && !scanned.ctes.has(r.name)
  )
  const storedJoins = scanned.joins.filter((join) => !relations.views.has(join.relation))
  return [
    ...viewReads
      .filter((r) => !allowed.has(r.name))
      .map((r) => `reads the view \`${r.name}\` (${r.via.toUpperCase()}) with no named fallback`),
    ...(ownViewReads > 1
      ? [`reads its own view \`${ownView}\` ${ownViewReads} times, not once as its projection`]
      : []),
    ...duplicateJoins(storedJoins).map((key) => `joins the relationship \`${key}\` more than once`),
    ...unplaced.map((r) => `names \`${r.name}\`, a relation of no table of its app`),
    ...scanned.oddities.map((o) => `${o.kind} (${o.detail}): extend the reader before emitting it`),
  ]
}

/** The decoded corpus: every template app, then the fixture apps. */
export const loadCorpus = async (): Promise<readonly CorpusApp[]> => {
  const decode = Schema.decodeUnknownSync(TablesSchema)
  const templates = await loadTemplateApps()
  return [
    ...templates.map(({ slug, app }) => ({
      name: `template:${slug}`,
      tables: decode((app as { readonly tables?: unknown }).tables ?? []),
    })),
    ...FIXTURE_APPS.map((fixture) => ({ name: fixture.name, tables: decode(fixture.tables) })),
  ]
}

/** One compiled read in context. */
interface Measured extends CompiledRead {
  readonly source: string
  readonly app: string
  readonly dialect: Dialect
  readonly findings: readonly string[]
  readonly relationsRead: readonly string[]
}

/** Every source on every app and dialect, one at a time (the day window shares a column cache). */
export const measure = async (corpus: readonly CorpusApp[]): Promise<readonly Measured[]> => {
  const measured: Measured[] = []
  for (const app of corpus) {
    const relations = relationsOf(app.tables)
    for (const source of READ_SOURCES) {
      for (const dialect of DIALECTS) {
        for (const read of await source.compile(app, dialect)) {
          measured.push({
            ...read,
            source: source.id,
            app: app.name,
            dialect,
            findings: [...findingsOf(read, relations), ...(read.extraFindings ?? [])],
            relationsRead: scanSql(read.sql)
              .reads.map((r) => r.name)
              .toSorted(),
          })
        }
      }
    }
  }
  return measured
}

const fallbackKey = (m: Pick<Measured, 'source' | 'app'>, fallback: Fallback): string =>
  `${m.source} ${m.app} ${fallback.table}.${fallback.field} -> ${fallback.reads}`

/** Every fallback measured on `dialect`, as baseline keys. */
const fallbackKeys = (measured: readonly Measured[], dialect: Dialect): readonly string[] =>
  measured
    .filter((m) => m.dialect === dialect)
    .flatMap((m) => m.fallbacks.map((fallback) => fallbackKey(m, fallback)))
    .toSorted()

/** The reads whose relations or fallbacks differ between the dialects (SC6.3). */
const dialectDisagreements = (measured: readonly Measured[]): readonly string[] => {
  const [first, second] = DIALECTS
  const shapeOf = (dialect: Dialect) =>
    new Map(
      measured
        .filter((m) => m.dialect === dialect)
        .map((m) => [
          `${m.source} ${m.app} ${m.label}`,
          JSON.stringify([m.relationsRead, m.fallbacks.map((f) => fallbackKey(m, f)).toSorted()]),
        ])
    )
  const left = shapeOf(first)
  const right = shapeOf(second)
  const labels = [...new Set([...left.keys(), ...right.keys()])].toSorted()
  return labels
    .filter((label) => left.get(label) !== right.get(label))
    .map((label) => `${label}: reads differ between ${first} and ${second}`)
}

/** One baseline row: a fallback and why it is one. */
interface FallbackRow {
  readonly key: string
  readonly reason: string
}

export const readRows = (root: string): readonly FallbackRow[] => {
  const parsed = JSON.parse(readFileSync(join(root, BASELINE_PATH), 'utf8')) as {
    readonly rows?: unknown
  }
  if (!Array.isArray(parsed.rows)) throw new TypeError(`${CHECK}: ${BASELINE_PATH} has no rows[]`)
  const rows = parsed.rows as readonly FallbackRow[]
  const unreasoned = rows.filter((row) => typeof row.reason !== 'string' || row.reason.length < 10)
  if (unreasoned.length > 0) {
    throw new TypeError(`${CHECK}: ${BASELINE_PATH} row(s) without a reason: ${unreasoned[0]?.key}`)
  }
  return rows
}

export const evaluate = (
  measured: readonly Measured[],
  rows: readonly FallbackRow[]
): DriftOutcome => {
  const current = new Set(fallbackKeys(measured, 'sqlite'))
  const listed = new Set(rows.map((row) => row.key))
  const lines = [
    ...measured.flatMap((m) =>
      m.findings.map((finding) => `${m.app} ${m.label} (${m.dialect}): ${finding}`)
    ),
    ...dialectDisagreements(measured),
    ...[...current]
      .filter((key) => !listed.has(key))
      .map((key) => `new fallback, not a row of ${BASELINE_PATH}: ${key}`),
    ...[...listed]
      .filter((key) => !current.has(key))
      .map((key) => `stale row (no such fallback now): ${key} — run with ${BASELINE_UPDATE_FLAG}`),
  ]
  if (lines.length === 0) return { ok: true, report: '' }
  return {
    ok: false,
    report:
      `${TAG}: ${lines.length} finding(s)\n${lines.map((line) => `  - ${line}`).join('\n')}\n` +
      'A view read or a second join of one relationship is a regression of the generator ' +
      '(fix it in src/infrastructure/database/lookup/, owner spec-implementer). A new ' +
      `fallback that is a decision gets a row with its reason in ${BASELINE_PATH}.`,
  }
}

/** A canary input: one statement, the app's relations and the fallbacks it declares. */
interface Probe {
  readonly sql: string
  readonly fallbacks: readonly Fallback[]
  readonly ownView?: string
}

const PROBE_RELATIONS: Relations = {
  views: new Set(['projects', 'companies']),
  stored: new Set(['projects_base', 'companies_base', 'notes_base', 'regions']),
}

const viewProbe = (sql: string): Probe => ({ sql, fallbacks: [] })

export const CANARIES: readonly Canary<Probe>[] = [
  {
    name: 'a view read inside a correlated subquery',
    input: viewProbe(
      'SELECT (SELECT p.name FROM projects AS p WHERE p.id = base.project) FROM notes_base AS base'
    ),
    expect: 'flag',
    why: 'Only top-level FROMs are read, so a lookup through a related view in a subquery passes.',
  },
  {
    name: 'one relationship joined twice, once quoted',
    input: viewProbe(
      'SELECT 1 FROM notes_base AS base LEFT JOIN projects_base AS a ON a.id = base.project ' +
        'LEFT JOIN projects_base AS b ON b.id = base."project"'
    ),
    expect: 'flag',
    why: 'Join identity is textual again, so a duplicate join behind a quoted key passes.',
  },
  {
    name: 'a view named in EXTRACT, TRIM, a literal, a comment and IS DISTINCT FROM',
    input: viewProbe(
      "SELECT EXTRACT(YEAR FROM projects), TRIM(BOTH ' ' FROM companies), 'from projects', " +
        'base.a IS DISTINCT FROM projects -- FROM companies\nFROM notes_base AS base'
    ),
    expect: 'silent',
    why: 'A FROM that is a function argument, a literal or a comment reads as a view read, so every formula with EXTRACT fails.',
  },
  {
    name: 'a schema-qualified relation',
    input: viewProbe('SELECT 1 FROM public.projects_base AS p'),
    expect: 'flag',
    why: 'A qualified name is read as its schema, so `public.projects` would pass as an unknown relation unnoticed.',
  },
  {
    name: 'a comma join',
    input: viewProbe(
      'SELECT 1 FROM notes_base AS base, projects_base AS p WHERE p.id = base.project'
    ),
    expect: 'flag',
    why: 'The second relation of a comma join is never read, so a view behind a comma passes.',
  },
  {
    name: 'a view read by a named fallback',
    input: {
      sql: 'SELECT 1 FROM notes_base AS base LEFT JOIN projects AS p ON p.id = base.project',
      fallbacks: [{ table: 'notes', field: 'p_left', reads: 'projects' }],
    },
    expect: 'silent',
    why: 'A named fallback is refused, so every decided view read fails the gate.',
  },
  {
    name: 'a CTE declared with a column list',
    input: viewProbe('WITH d (x, y) AS (VALUES (1, 2)) SELECT x FROM d'),
    expect: 'silent',
    why: 'A CTE with a column list is not declared, so every day window names an unplaced relation.',
  },
  {
    name: 'a view read in the body of a CTE declared with a column list',
    input: viewProbe('WITH d (x) AS (SELECT id FROM projects) SELECT x FROM d'),
    expect: 'flag',
    why: 'Declaring a column-list CTE skips its body, so a view read inside it passes.',
  },
  {
    name: 'a CTE joined on a condition, not a key',
    input: viewProbe(
      'WITH d (x) AS (VALUES (1)) SELECT 1 FROM notes_base AS base JOIN d ON base.a <= d.x'
    ),
    expect: 'silent',
    why: "A join to the statement's own CTE needs a key again, so every day window fails.",
  },
  {
    name: 'a stored relation joined on a condition, not a key',
    input: viewProbe('SELECT 1 FROM notes_base AS base JOIN projects_base AS p ON base.a <= p.b'),
    expect: 'flag',
    why: 'Any join off a key equality is placed, so a second join of a relationship can hide.',
  },
  {
    name: 'its own view read once as the projection',
    input: {
      sql: 'SELECT * FROM projects WHERE id IN (SELECT id FROM projects_base AS p)',
      fallbacks: [],
      ownView: 'projects',
    },
    expect: 'silent',
    why: 'A declared projection is refused, so every calendar over a table with a view fails.',
  },
  {
    name: 'its own view read twice',
    input: {
      sql: 'SELECT * FROM projects WHERE id IN (SELECT id FROM projects AS p)',
      fallbacks: [],
      ownView: 'projects',
    },
    expect: 'flag',
    why: 'A projection allowance covers any number of view reads, so a pairing on the view passes.',
  },
]

const classify = (probe: Probe): boolean => findingsOf(probe, PROBE_RELATIONS).length > 0

/**
 * Floors on what was walked, per dialect: reads, relations, joins. Set low enough that
 * a generator regressed to view reads reports its findings rather than tripping a
 * floor.
 */
const FLOORS: {
  readonly templates: number
  readonly reads: number
  readonly relations: number
  readonly joins: number
  readonly windows: number
  readonly aggregates: number
  readonly dayWindows: number
  readonly projections: number
  readonly groups: number
} = {
  templates: 10,
  reads: 30,
  relations: 100,
  joins: 30,
  // List windows and aggregate relations, per dialect.
  windows: 30,
  aggregates: 50,
  // Day-window statements per dialect, each placing one column-list CTE and one CTE join.
  dayWindows: 80,
  projections: 5,
  // Grouped statements per dialect: bounded first levels, groupings of two depths, and those on
  // their table's own view.
  groups: 200,
}

/** The tables of the corpus app named `name`. */
const corpusTables = (corpus: readonly CorpusApp[], name: string): readonly Table[] =>
  corpus.find((app) => app.name === name)?.tables ?? []

/** The reads that still read their own view by a declared debt (SC6.2). */
const unmetDebt = (reads: readonly Measured[]): number =>
  reads.filter(
    (m) =>
      m.unmetOwnView !== undefined && scanSql(m.sql).reads.some((r) => r.name === m.unmetOwnView)
  ).length

/** Whether each guard of `list-window.ts` still keeps its read on the view (reported, never failed). */
const guardCensus = (corpus: readonly CorpusApp[]): string => {
  const roads = corpus.find((app) => app.name === 'fixture:roads')
  const probes = roads === undefined ? [] : probeGuards(roads)
  if (probes.length === 0) return 'NOT PROBED (no fixture:roads table with a lookup)'
  return probes
    .map((p) => `${p.name} ${p.keepsTheView ? 'keeps the view' : 'NOW READS THE STORED ROWS'}`)
    .join(', ')
}

export const runSqlReadShape = async (root = REPO_ROOT): Promise<DriftOutcome> => {
  runCanaries(CHECK, CANARIES, classify)
  runCanaries(CHECK, GROUPED_CANARIES, (sql) => groupedReadFindings('hours', sql).length > 0)
  const corpus = await loadCorpus()
  const measured = await measure(corpus)
  // End to end: the generator's own fallback SQL, with its fallbacks withheld, must flag.
  const fixtureRelations = relationsOf(
    corpus.find((a) => a.name === 'fixture:fallbacks')?.tables ?? []
  )
  // `notes` of the fallbacks fixture reads `projects` through its view for two fields.
  const fixtureFallback = measured.filter(
    (m) => m.app === 'fixture:fallbacks' && m.label === 'view notes'
  )
  runCanaries(
    CHECK,
    fixtureFallback.map((m) => ({
      name: `${m.app} ${m.label} (${m.dialect}) without its fallbacks`,
      input: { sql: m.sql, fallbacks: [] },
      expect: 'flag' as const,
      why: 'The reader no longer sees the view read the generator emits for a fallback, so a regression to view reads passes.',
    })),
    (probe) => findingsOf(probe, fixtureRelations).length > 0
  )
  // End to end: the day window paired on its view, and its projection undeclared, must flag.
  const dayCanaries = await dayWindowCanaryInputs(corpus)
  runCanaries(
    CHECK,
    dayCanaries.map((c) => ({
      name: c.name,
      input: c,
      expect: 'flag' as const,
      why: c.why,
    })),
    (c) =>
      findingsOf(
        { sql: c.sql, fallbacks: [], ...(c.ownView === undefined ? {} : { ownView: c.ownView }) },
        relationsOf(c.app.tables)
      ).length > 0
  )
  // End to end: a grouping on its own view, its declared debt withheld, must flag (SC6.2).
  runCanaries(
    CHECK,
    measured
      .filter((m) => m.source === 'crud-group' && m.unmetOwnView !== undefined)
      .slice(0, 2)
      .map((m) => ({
        name: `${m.app} ${m.label} (${m.dialect}) without its declared debt`,
        input: { sql: m.sql, fallbacks: [], relations: relationsOf(corpusTables(corpus, m.app)) },
        expect: 'flag' as const,
        why: 'The reader no longer sees a grouping read its own view, so SC6.2 would flip on nothing.',
      })),
    (probe) => findingsOf(probe, probe.relations).length > 0
  )
  const perDialect = (dialect: Dialect) => measured.filter((m) => m.dialect === dialect)
  assertFloors(
    DIALECTS.flatMap((dialect) => {
      const reads = perDialect(dialect)
      const scans = reads.map((m) => scanSql(m.sql))
      return [
        {
          check: CHECK,
          name: `generated read(s) compiled on ${dialect}`,
          actual: reads.length,
          min: FLOORS.reads,
          why: 'The corpus or a source compiled to nothing, so "no view read" holds over nothing.',
        },
        {
          check: CHECK,
          name: `relation(s) read on ${dialect}`,
          actual: scans.reduce((sum, s) => sum + s.reads.length, 0),
          min: FLOORS.relations,
          why: 'The reader stopped placing FROM and JOIN, so no view read can be seen.',
        },
        {
          check: CHECK,
          name: `join relationship(s) read on ${dialect}`,
          actual: scans.reduce((sum, s) => sum + s.joins.length, 0),
          min: FLOORS.joins,
          why: 'The reader stopped placing ON <alias>.id = <parent>.<key>, so a second join is invisible.',
        },
        {
          check: CHECK,
          name: `list window(s) compiled on ${dialect}`,
          actual: reads.filter((m) => m.source === 'list-window').length,
          min: FLOORS.windows,
          why: 'The list-window source compiled to nothing, so the stored-rows reads go unread.',
        },
        {
          check: CHECK,
          name: `aggregate relation(s) compiled on ${dialect}`,
          actual: reads.filter((m) => m.source === 'aggregate-relation').length,
          min: FLOORS.aggregates,
          why: 'The aggregate source compiled to nothing, so a rollup read per row would pass.',
        },
        {
          check: CHECK,
          name: `day-window statement(s) compiled on ${dialect}`,
          actual: reads.filter((m) => m.source === 'day-window').length,
          min: FLOORS.dayWindows,
          why: 'The day-window source compiled to nothing, so a calendar read goes unread.',
        },
        {
          check: CHECK,
          name: `column-list CTE(s) and CTE join(s) placed on ${dialect}`,
          actual: Math.min(
            scans.reduce((sum, s) => sum + s.cteColumnLists, 0),
            scans.reduce((sum, s) => sum + s.cteJoins, 0)
          ),
          min: FLOORS.dayWindows,
          why: 'The reader stopped placing the day list, so the day windows read nothing it can hold.',
        },
        {
          check: CHECK,
          name: `own-view projection(s) on ${dialect}`,
          actual: reads.filter((m) => m.source === 'day-window' && m.ownView !== undefined).length,
          min: FLOORS.projections,
          why: 'No day window over a table with a view compiled, so rule 6 holds over nothing.',
        },
        {
          check: CHECK,
          name: `grouped statement(s) compiled on ${dialect}`,
          actual: reads.filter((m) => m.source === 'crud-group').length,
          min: FLOORS.groups,
          why: 'The grouping source compiled to nothing, so a grouped read goes unread.',
        },
      ]
    }).concat({
      check: CHECK,
      name: 'template app(s) in the corpus',
      actual: corpus.filter((app) => app.name.startsWith('template:')).length,
      min: FLOORS.templates,
      why: 'The template walk collapsed, so the census reads the fixture alone.',
    })
  )
  const sqlite = perDialect('sqlite')
  censusLine(TAG, [
    `${corpus.length} app(s), ${sqlite.length} read(s) per dialect on ${DIALECTS.join(' and ')} from ${READ_SOURCES.length} source(s)`,
    `${fallbackKeys(measured, 'sqlite').length} named fallback(s)`,
    `day windows: ${sqlite.filter((m) => m.source === 'day-window').length} statement(s), ${sqlite.filter((m) => m.source === 'day-window' && m.ownView !== undefined).length} projecting their own view`,
    `groupings: ${sqlite.filter((m) => m.source === 'crud-group').length} statement(s), ${unmetDebt(sqlite)} still on their own view (SC6.2 unmet)`,
    `list-window guards: ${guardCensus(corpus)}`,
    canaryCensus(CANARIES),
    'not covered: SQL built at query time against a database (read masks), a day window with a masked lookup or a word search, cost',
  ])
  return evaluate(measured, readRows(root))
}

if (import.meta.main) {
  const argv = process.argv.slice(2)
  if (argv.includes('--list')) {
    for (const m of await measure(await loadCorpus())) {
      console.log(
        `${m.dialect}\t${m.app}\t${m.label}\t${m.relationsRead.join(',')}\t${m.fallbacks.length}`
      )
    }
    process.exit(0)
  }
  if (baselineUpdateRequested(argv)) {
    // Drain only: a row leaves when no fallback matches it; none is added.
    const current = new Set(fallbackKeys(await measure(await loadCorpus()), 'sqlite'))
    const path = join(REPO_ROOT, BASELINE_PATH)
    const previous = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
    const kept = readRows(REPO_ROOT).filter((row) => current.has(row.key))
    writeBaseline(path, { ...previous, rows: kept })
    console.log(`${TAG}: ${kept.length} row(s) kept in ${BASELINE_PATH}.`)
    process.exit(0)
  }
  const outcome = await runSqlReadShape()
  if (!outcome.ok) {
    printStderr(outcome.report)
    process.exit(1)
  }
  console.log(outcome.report)
}
