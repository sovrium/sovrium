/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The records API's three read gates, applied to ONE record a page resolved
 * before any visitor was considered.
 *
 * A page reaches a single record three ways — a component bound with its own
 * `mode: single`, a page-level `dataSource: { mode: single }`, and a
 * `collection` slug — each fetching the row whole, where no session is known.
 * Whatever the page does with it (a prefill, `$record.*`, island props) puts it
 * in the HTML, so the row must answer the records API's questions per visitor:
 * may she read the table (1), does `rowLevelPermissions.read.when` admit the
 * row (2), which columns may she read (3)?
 *
 * {@link gateRecordForCaller} answers all three: `undefined` when the row is
 * not for this visitor, otherwise the row less the columns she may not read,
 * through the records API's own projection ({@link stripRestrictedColumns}),
 * carrying the verdict of its record's controls (`_disabled`), judged whole.
 *
 * A `lookup`, `rollup` or `count` column is read from ANOTHER table, so the
 * third gate also leaves out every one of them into a related table or field
 * the visitor may not read, and every formula over one ({@link relatedValuesRefusedTo}),
 * and every lookup through a link to a row the related table's row-level rule
 * hides from her ({@link withRowRuledLookupsHidden}).
 *
 * The row-level predicate of ONE record is evaluated in memory against the
 * fetched row. {@link callerRecordGateOf} is also what a collection page's
 * `permission-blocked` answer is built from, so the two paths cannot disagree
 * about which row a visitor may see. A read of MANY rows
 * ({@link readRowsForCaller}) asks the database instead, with the records
 * list's own projection of the rule ({@link rowClauseOf}).
 */

import {
  callerReaderFromSession,
  callerTableGate,
  type CallerReader,
  type CallerTableGate,
} from '@/domain/models/app/tables/caller-record-gate-service'
import { withMaskedPageConditions } from '@/domain/models/app/tables/data-protection-service'
import {
  lookupKeyColumnsFor,
  relatedValuesRefusedTo,
  withoutLookups,
} from '@/domain/models/app/tables/lookup-link-service'
import {
  fullAccessReadPlan,
  stripRestrictedColumns,
  type ReadAccessPlan,
  type TableLike,
} from '@/domain/models/app/tables/read-access-plan-service'
import { readerRowRule } from '@/domain/models/app/tables/reader-row-rule-service'
import {
  countsNarrowedFor,
  relatedReaderFor,
} from '@/domain/models/app/tables/row-read-admission-service'
import { mountedOperatorRead, NO_OPERATOR } from './mounted-operator-read'
import { readOutsideRowsFor, readsOutside } from './outside-rows-guard'
import { compiledPageQueryOf, type SearchedRowsQuery } from './page-linked-filter'
import { withVisitorCounts } from './page-linked-presence'
import { readAdmittedRows, withReaderRowAdmission } from './reader-row-admission'
import { judgedOn, judgedRead, judgedRows, narrowTo } from './record-disabled-controls'
import {
  rowCheckOf,
  rowClauseOf,
  withRowRuledLookupsHidden,
  type RowLevelReadCheck,
} from './row-rule-read-check'
import type { DataSourceDb, QueryLookupMasks } from './data-source-contracts'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { DataFilter, DataSort } from '@/domain/models/app/pages/components/data-source'
import type { RowLevelFilterNode } from '@/domain/models/app/tables/row-level-evaluator-service'

type RecordRow = Readonly<Record<string, unknown>>

/**
 * Rows less their unreadable columns: every lookup, rollup or count into a
 * related table or field the visitor may not read (and every formula over one),
 * every lookup through a link to a row hidden from her ({@link withRowRuledLookupsHidden}),
 * then the columns the read plan withholds. A visitor with no session reads as
 * the records API reads her, with or without an `auth` block.
 */
function projectionOf(
  app: App,
  tableName: string,
  reader: CallerReader | undefined,
  ctx: {
    readonly plan: ReadAccessPlan | undefined
    readonly db: DataSourceDb
    readonly session: SessionInfo | undefined
  }
): (rows: readonly RecordRow[]) => Promise<readonly RecordRow[]> {
  const related = relatedReaderFor(reader)
  // A count her list of the related table narrows is withheld too, with every
  // formula over one: a page cannot recount it from the rows she may list.
  const refused = new Set([
    ...relatedValuesRefusedTo(app, tableName, related),
    ...countsNarrowedFor(app, tableName, related),
  ])
  const { plan, db, session } = ctx
  return async (rows) => {
    const kept = withoutLookups(rows, refused)
    const judged = await withRowRuledLookupsHidden(app, tableName, kept, {
      ...{ reader, session, db, refused },
      gateOf: callerRecordGateOf,
    })
    return plan === undefined ? judged : judged.map((row) => stripRestrictedColumns(plan, row))
  }
}

/** A many-row projection asked about one row. */
const projectOne =
  (project: (rows: readonly RecordRow[]) => Promise<readonly RecordRow[]>) =>
  async (record: RecordRow): Promise<RecordRow> =>
    (await project([record]))[0] ?? record

/**
 * The three read gates of ONE table for one visitor, asked before any row of
 * it is read — the domain's {@link callerTableGate} over the reader the
 * page's session names ({@link callerReaderFromSession}), the gate the
 * records API and a hosted form answer too:
 *
 *  - `refused` — the visitor may read no row of the table: the table read
 *    verdict the records API asks answers `NotFound` (a role her assignment
 *    gives counts only on a table with row-level rules), it is not a declared
 *    table, or its row-level rule names the signed-in person and none is;
 *  - `open` — `rowCheck` asks whether a row is for her (`undefined` admits
 *    every row), and `project` hands a row back less the columns she may not
 *    read.
 *
 * With no `auth` block, every reader is a visitor with no session, under the
 * same gates. Every single-record read of a page answers through this —
 * {@link gateRecordForCaller}, {@link readRecordForCaller} and a collection
 * page's own 404 / access-denied split — so they cannot disagree.
 */
export type CallerRecordGate =
  | { readonly kind: 'refused' }
  | {
      readonly kind: 'open'
      readonly rowCheck: RowLevelReadCheck | undefined
      readonly project: (record: RecordRow) => Promise<RecordRow>
    }

export function callerRecordGateOf(input: {
  readonly app: App
  readonly tableName: string
  readonly session: SessionInfo | undefined
  readonly db: DataSourceDb
}): CallerRecordGate {
  const operator = mountedOperatorRead(input)
  if (operator !== undefined) {
    return operator === NO_OPERATOR ? { kind: 'refused' } : callerRecordGateOf(operator)
  }
  const { app, tableName, session, db } = input
  const reader = callerReaderFromSession(session, app)
  const gate = callerTableGate(app, tableName, reader, db.unlockedReadPasswords)
  if (gate.kind === 'refused') return { kind: 'refused' }
  const open = {
    rowCheck: rowCheckOf(gate.rule, reader, { app, tableName, db }),
    project: projectOne(projectionOf(app, tableName, reader, { plan: gate.plan, db, session })),
  }
  const admitted = withReaderRowAdmission({ ...input, reader }, open)
  return { kind: 'open', ...admitted, project: judgedOn(app, tableName, admitted.project, reader) }
}

/**
 * One record, gated for one visitor: `undefined` when the table's read
 * permission refuses the visitor, its row-level rule hides the row or her list
 * does not admit it (`withReaderRowAdmission`), the row as her list shows it
 * otherwise, less the columns she may not read.
 */
export async function gateRecordForCaller(input: {
  readonly app: App
  readonly tableName: string
  readonly session: SessionInfo | undefined
  readonly db: DataSourceDb
  readonly record: RecordRow
}): Promise<RecordRow | undefined> {
  const gate = callerRecordGateOf(input)
  if (gate.kind === 'refused') return undefined
  if (gate.rowCheck !== undefined && !(await gate.rowCheck(input.record))) return undefined
  return gate.project(input.record)
}

/** `record` less the plan's restricted columns; unchanged when there is no plan. */
const withoutPlanColumns = (plan: ReadAccessPlan | undefined, record: RecordRow): RecordRow =>
  plan === undefined ? record : stripRestrictedColumns(plan, record)

/**
 * A hosted form's read of its choices: the form, not the visitor, is granted
 * the table and the two columns a choice is built from (checked once, at
 * load), but the row-level rule is the visitor's, signed in or not. The
 * form's grant never reaches a write-only column: its plan withholds those.
 */
function formChoicesGate(
  app: App,
  table: TableLike,
  reader: CallerReader | undefined
): CallerTableGate {
  const rule = readerRowRule(table, reader, app)
  return rule.kind === 'none'
    ? { kind: 'refused' }
    : { kind: 'open', plan: fullAccessReadPlan(app, table), rule }
}

/** What a server-side read of many rows asks for. */
export interface CallerRowsQuery extends SearchedRowsQuery {
  readonly fields?: readonly string[]
  readonly filter?: readonly DataFilter[]
  readonly sort?: readonly DataSort[]
  /** Rows per page; absent reads every matching row. */
  readonly pageSize?: number
  /** 1-based page; `1` when absent. */
  readonly page?: number
  /**
   * Leave out soft-deleted rows. `true` by default on a declared table, as the
   * records API never lists a trashed row; `false` only for a surface that
   * must see the trash on purpose.
   */
  readonly liveOnly?: boolean
  /** The lookups and counts read as her records list reads them where the query names them. */
  readonly lookupMasks?: QueryLookupMasks
  /** At most `size` rows per value of `field`, each carrying its value's total (a nested batch). */
  readonly perValue?: { readonly field: string; readonly size: number }
}

/** The rows a visitor may read, and how many she may read in all. */
export interface CallerRows {
  readonly rows: readonly RecordRow[]
  /** The admitted rows matching the query, every page included — `0` unless counted. */
  readonly total: number
}

const NO_ROWS: CallerRows = { rows: [], total: 0 }

/**
 * Read the query's page in SQL, and count the matching rows when asked to —
 * under the reader's row-level read rule when one applies (`rowRule`, the
 * records list's own clause), so the page, its order and its total are taken
 * over the rows the rule admits her, and no other row is read.
 */
async function readGatedRows(
  tableName: string,
  query: CallerRowsQuery,
  ctx: GatedRead
): Promise<CallerRows> {
  const ruled = ctx.rowRule === undefined ? {} : { rowRule: ctx.rowRule }
  const { liveOnly, lookupMasks } = query
  const [rows, total] = await Promise.all([
    ctx.db.fetchRecords(tableName, {
      ...query,
      ...(query.fields !== undefined ? { fields: [...query.fields] } : {}),
      ...(query.pageSize !== undefined ? { page: query.page ?? 1 } : {}),
      ...ruled,
    }),
    ctx.withTotal
      ? ctx.db.countRecords(tableName, query.filter, { liveOnly, lookupMasks, ...ruled })
      : Promise.resolve(0),
  ])
  return { rows, total }
}

/**
 * Many rows of one table, read for one visitor — THE read every server-drawn
 * list, search, option list and sidebar of a page goes through, so each answers
 * the records API's three read gates exactly as one record does
 * ({@link gateRecordForCaller}):
 *
 *  1. a table the visitor may not read yields no row;
 *  2. a row its row-level rule hides, or its list does not admit, is not read nor counted;
 *  3. every row arrives less the columns the visitor may not read.
 * A trashed row is not read either, as on the records API ({@link CallerRowsQuery.liveOnly}).
 * `withTotal` asks for the count of admitted rows across every page (a pager's
 * total). With no `auth` block, every reader is a visitor with no session.
 *
 * `authority: 'form'` is a hosted form's read of its choices: the form, not
 * the visitor, is granted the table and the two columns a choice is built
 * from (checked once, at load), so gates 1 and 3 are the form's — but the
 * row-level rule is the visitor's, signed in or not, exactly as above.
 *
 * On the mounted console, a table it declares is read for its operator, on
 * the host app ({@link mountedOperatorRead}), and for no one else. A table held
 * in an outside database is read through the records API's own compiler.
 */
export async function readRowsForCaller(input: CallerRowsRead): Promise<CallerRows> {
  if (readsOutside(input)) return readOutsideRowsFor(input)
  const operator = mountedOperatorRead(input)
  if (operator === undefined) return readRowsForReader(input)
  return operator === NO_OPERATOR ? NO_ROWS : readRowsForReader(operator)
}

/** What one server-side read of many rows names. */
interface CallerRowsRead {
  readonly app: App
  readonly tableName: string
  readonly session: SessionInfo | undefined
  readonly db: DataSourceDb
  readonly query: CallerRowsQuery
  readonly withTotal?: boolean
  readonly authority?: 'visitor' | 'form'
}

/** {@link readRowsForCaller} once its reader is known: her gates, on her app. */
async function readRowsForReader(input: CallerRowsRead): Promise<CallerRows> {
  const { app, tableName, session, db } = input
  const withTotal = input.withTotal === true
  const table = (app.tables ?? []).find((t) => t.name === tableName) as TableLike | undefined
  // A trashed row is drawn on no page (live rows only, unless asked); a system
  // source has no trash. A filter is compiled as her read compiles it, a search joined.
  const compiled = await compiledPageQueryOf(input, callerRecordGateOf, table !== undefined)
  if (table === undefined) return readGatedRows(tableName, compiled, { db, withTotal })
  const reader = callerReaderFromSession(session, app)
  const gate =
    input.authority === 'form'
      ? formChoicesGate(app, table, reader)
      : callerTableGate(app, tableName, reader, db.unlockedReadPasswords)
  if (gate.kind === 'refused') return NO_ROWS
  const { plan } = gate
  // A field she reads masked is never compared with its stored text, as on her records list.
  const filter = withMaskedPageConditions(
    await withVisitorCounts({ app, session, reader, db }, compiled.filter),
    plan?.maskedColumns
  )
  const query = { ...compiled, filter }
  // The rule is asked of the database, as the records list asks it: a rule
  // admitting her no row reads nothing and counts 0.
  const clause = await rowClauseOf(gate.rule, reader, { app, tableName, db })
  if (clause.kind === 'no-row') return NO_ROWS
  const ctx = { db, withTotal, ...(clause.kind === 'clause' ? { rowRule: clause.node } : {}) }
  // A hosted form is granted the columns its choices are built from, by the
  // form; a visitor's read answers to her own gates, lookups included.
  if (input.authority === 'form') {
    const read = await readGatedRows(tableName, query, ctx)
    return { rows: read.rows.map((row) => withoutPlanColumns(plan, row)), total: read.total }
  }
  // The rows her list admits, widened by each listed lookup's key, then narrowed back.
  // Also fetched: what its controls are judged on (handed back: the binding's columns, the id).
  const { query: judgedQuery, kept } = judgedRead(app, tableName, query)
  const read = await readAdmittedRows({ app, tableName, session, db, reader }, judgedQuery, {
    read: (admitted) => readGatedRows(tableName, withLookupKeys(app, tableName, admitted), ctx),
    project: judgedRows(
      app,
      tableName,
      projectionOf(app, tableName, reader, { plan, db, session }),
      reader
    ),
  })
  return { rows: read.rows.map((row) => narrowTo(row, kept)), total: read.total }
}

interface GatedRead {
  readonly db: DataSourceDb
  readonly withTotal: boolean
  /** The reader's row-level read rule, as a WHERE clause; absent when none applies. */
  readonly rowRule?: RowLevelFilterNode
}

/** `query` with its `fields` widened by the key column of each lookup they list. */
const withLookupKeys = (app: App, tableName: string, query: CallerRowsQuery): CallerRowsQuery => {
  if (query.fields === undefined) return query
  const keys = lookupKeyColumnsFor(app, tableName, query.fields)
  return keys.length === 0 ? query : { ...query, fields: [...query.fields, ...keys] }
}
