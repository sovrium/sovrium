/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A table's row-level read rule for one visitor, asked two ways:
 *
 *  - of the database, for a read of many rows ({@link rowClauseOf}): the rule
 *    projected as the records list projects it, so the read is sorted, paged
 *    and counted over the rows the rule admits her and reads nothing else;
 *  - in memory, of ONE row a page already holds ({@link rowCheckOf}), and of
 *    the rows a lookup copies a value from ({@link withRowRuledLookupsHidden})
 *    — a lookup through a link to a row her records list of the related table
 *    does not return is left out, as the records API leaves it out. Both read
 *    rows by id.
 *
 * The page read gates of `record-read-gate.ts` answer through these.
 */

import {
  chainedLookupLinksOf,
  lookupKeyColumnsFor,
  MAX_LOOKUP_CHAIN_DEPTH,
  lookupLinksOf,
  namesLookup,
  withFormulasOver,
  withoutLookups,
  type LookupLink,
} from '@/domain/models/app/tables/lookup-link-service'
import {
  readerContextOf,
  type ReaderRowRule,
} from '@/domain/models/app/tables/reader-row-rule-service'
import {
  parseAssignmentScopeKey,
  type CurrentUserContext,
} from '@/domain/models/app/tables/row-level-evaluator-service'
import {
  rowReadClauseOf,
  type RowReadClause,
} from '@/domain/models/app/tables/row-level-rule-projection-service'
import {
  narrowsReader,
  relatedReaderFor,
} from '@/domain/models/app/tables/row-read-admission-service'
import { withHeldFields } from '@/domain/models/app/tables/row-rule-held-fields-service'
import { logError } from '@/infrastructure/logging/logger'
import { readableIdsOf, type PageRead, type RecordGate } from './page-linked-filter'
import type { DataSourceDb } from './data-source-contracts'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { CallerReader } from '@/domain/models/app/tables/caller-record-gate-service'

type RecordRow = Readonly<Record<string, unknown>>

/** "May this visitor see this row?" — `undefined` when there is nothing to ask. */
export type RowLevelReadCheck = (record: RecordRow) => Promise<boolean>

/**
 * The visitor's `user_access` record ids for every assignments key the rule
 * reads (a scope table, or a scope table and one grant role),
 * in parallel. A failed read degrades to "no assignments": the rule then
 * fails, which is the safe direction.
 */
async function loadAssignmentsForScopes(
  userId: string,
  scopeTables: readonly string[],
  db: DataSourceDb
): Promise<ReadonlyMap<string, readonly string[]>> {
  if (scopeTables.length === 0) return new Map<string, readonly string[]>()
  const entries = await Promise.all(
    scopeTables.map(async (key): Promise<readonly [string, readonly string[]]> => {
      const { tableSlug, role } = parseAssignmentScopeKey(key)
      const read = db.fetchUserAssignments(userId, tableSlug, role)
      return [key, await read.catch(() => [] as readonly string[])]
    })
  )
  return new Map(entries)
}

/**
 * The context the rule judges `reader` by: the records API's own, when the
 * request supplies a loader (`db.loadRowRuleContext`, read once per request
 * and table), else her assignments alone — under which a `contains` or
 * relationship leaf admits no row. A load that fails is logged and admits no
 * row at all: failing closed is the safe direction.
 */
async function readerContext(
  rule: Extract<ReaderRowRule, { readonly kind: 'check' }>,
  reader: CallerReader | undefined,
  at: RowCheckSite
): Promise<CurrentUserContext | undefined> {
  try {
    if (at.db.loadRowRuleContext !== undefined) {
      return await at.db.loadRowRuleContext(at.app, at.tableName, reader)
    }
    const assignments =
      reader === undefined || rule.scopeTables.length === 0
        ? new Map<string, readonly string[]>()
        : await loadAssignmentsForScopes(reader.userId, rule.scopeTables, at.db)
    return withHeldFields(readerContextOf(reader, assignments), tableOf(at), at.app)
  } catch (error) {
    logError(`[pages] the row rule of ${at.tableName} could not be loaded; no row is shown`, error)
    return undefined
  }
}

/** Where a row check is asked: the app, the ruled table, and the readers of this request. */
export interface RowCheckSite {
  readonly app: App
  readonly tableName: string
  readonly db: DataSourceDb
}

/** The declaration of the ruled table. */
const tableOf = (at: RowCheckSite) =>
  (at.app.tables ?? []).find((candidate) => candidate.name === at.tableName)

/**
 * The in-memory check of a table's row-level rule for one reader — the
 * domain's {@link readerRowRule}, judged against the context the records API
 * judges her by ({@link readerContext}). `undefined` when there is nothing to
 * check: the table declares no `rowLevelPermissions.read.when`, or the reader
 * is unrestricted (the records API lets an admin-equivalent role read every
 * row, and pages mirror it).
 *
 * A rule naming the signed-in person (`$currentUser.…`) shows an anonymous
 * visitor no row — there is no user to evaluate it against, and failing closed
 * is what the records API's own `'unresolved'` plan does. A rule naming no one
 * (`status = published`) applies to an anonymous reader as to anyone else, as
 * it does on the records API.
 *
 * The context is read once per check, however many rows it is then asked about.
 */
export function rowCheckOf(
  rule: ReaderRowRule,
  reader: CallerReader | undefined,
  at: RowCheckSite
): RowLevelReadCheck | undefined {
  if (rule.kind === 'all') return undefined
  if (rule.kind === 'none') return () => Promise.resolve(false)
  const context = readerContext(rule, reader, at)
  return async (record) => {
    const loaded = await context
    return loaded !== undefined && rule.admits(record, loaded)
  }
}

/**
 * The rule {@link rowCheckOf} judges in memory, projected for the database by
 * the records list's own projection (`rowReadClauseOf`), for the same reader
 * context ({@link readerContext}: her assignments, and the ids each lookup
 * leaf admits). So a page reads, sorts, pages and counts exactly the rows the
 * records list serves her, and never a row it would then drop.
 *
 *  - a rule naming the signed-in person, for a visitor with none, admits no row;
 *  - a context that cannot be loaded admits no row (failing closed);
 *  - a rule that cannot be projected, or a single `in` over nothing, admits no
 *    row, as on the records list; inside a group, a leaf that cannot be
 *    resolved matches no row and leaves its siblings to answer.
 *
 * There is nothing to judge after the read: every rule `validate` accepts
 * projects, so no read under a rule is ever judged over a whole table.
 */
export async function rowClauseOf(
  rule: ReaderRowRule,
  reader: CallerReader | undefined,
  at: RowCheckSite
): Promise<RowReadClause> {
  if (rule.kind === 'all') return { kind: 'every-row' }
  if (rule.kind === 'none') return { kind: 'no-row' }
  const context = await readerContext(rule, reader, at)
  if (context === undefined) return { kind: 'no-row' }
  return rowReadClauseOf(tableOf(at)?.rowLevelPermissions, context)
}

/** The key a lookup's relationship column holds on a row, if any. */
const linkKeyOf = (row: RecordRow, link: LookupLink): string | undefined => {
  const value = row[link.relationship]
  if (value === null || value === undefined || value === '') return undefined
  if (typeof value === 'object') {
    const { id } = value as { readonly id?: unknown }
    return id === undefined || id === null ? undefined : String(id)
  }
  return String(value)
}

/**
 * One link's verdict for a page of rows: the linked keys the visitor's records
 * list of the related table returns, or `undefined` when that list hides no
 * row from her. Judged as a page's link filter judges a linked id
 * (`readableIdsOf`): her row-level rule and her list's admission, through the
 * gate a page's read answers to. Read once, for every key the rows name.
 */
async function readableLinkedKeys(
  app: App,
  link: LookupLink,
  rows: readonly RecordRow[],
  ctx: LookupJudgement
): Promise<ReadonlySet<string> | undefined> {
  const keys = [
    ...new Set(rows.flatMap((row) => (link.road === 'column' ? [linkKeyOf(row, link)] : []))),
  ].filter((key): key is string => key !== undefined)
  const read = { app, tableName: link.relatedTable.name, session: ctx.session, db: ctx.db }
  return readableIdsOf(read, keys, ctx.gateOf)
}

/** Who reads, through what, and how deep in a lookup chain the judgement is. */
interface LookupJudgement {
  readonly reader: CallerReader | undefined
  /** The session `reader` was read from, which the related table's gate is asked for. */
  readonly session: SessionInfo | undefined
  /** The gate a page's read of one table answers to (`callerRecordGateOf`). */
  readonly gateOf: (read: PageRead) => RecordGate
  readonly db: DataSourceDb
  readonly refused: ReadonlySet<string>
  readonly depth?: number
}

/**
 * One lookup of a lookup's verdict for a page of rows ({@link chainedLookupLinksOf}):
 * the keys of the linked records whose copied field survives the visitor's
 * read of them — read, narrowed to that field, and judged through every link
 * they read in turn, as the records API judges them. `undefined` when the
 * chain cannot be judged by one record (it copies many linked rows, or runs
 * deeper than {@link MAX_LOOKUP_CHAIN_DEPTH}): the lookup is then left out whole.
 */
async function clearedChainKeys(
  app: App,
  link: LookupLink,
  rows: readonly RecordRow[],
  ctx: LookupJudgement
): Promise<ReadonlySet<string> | undefined> {
  const depth = ctx.depth ?? 0
  if (link.road !== 'column' || depth >= MAX_LOOKUP_CHAIN_DEPTH) return undefined
  const keys = [...new Set(rows.map((row) => linkKeyOf(row, link)))].filter(
    (key): key is string => key !== undefined
  )
  if (keys.length === 0) return new Set<string>()
  const relatedName = link.relatedTable.name
  const kept = new Set([
    'id',
    link.relatedField,
    ...lookupKeyColumnsFor(app, relatedName, [link.relatedField]),
  ])
  const linked = await ctx.db.fetchRecords(relatedName, {
    filter: [{ field: 'id', operator: 'in', value: keys }],
    liveOnly: true, // a trashed linked record feeds no judgement
  })
  const judged = await withRowRuledLookupsHidden(
    app,
    relatedName,
    linked.map((row) => Object.fromEntries(Object.entries(row).filter(([k]) => kept.has(k)))),
    { ...ctx, refused: new Set<string>(), depth: depth + 1 }
  )
  return new Set(
    judged.filter((row) => Object.hasOwn(row, link.relatedField)).map((row) => String(row['id']))
  )
}

/** Does `link` hide its lookup on `row`, given its verdict for the page? */
function hidesOn(
  row: RecordRow,
  link: LookupLink,
  readable: ReadonlySet<string> | undefined
): boolean {
  if (readable === undefined) return false
  if (link.road !== 'column') return true
  if (!Object.hasOwn(row, link.relationship)) return true
  const key = linkKeyOf(row, link)
  return key !== undefined && !readable.has(key)
}

/**
 * `rows` with every lookup through a link to a row her records list of the
 * related table does not return left out, as the records API leaves it out. A
 * lookup through a key column is judged by its linked row; one that copies many
 * linked rows (many-to-many, or the link a related table holds) is left out
 * whole when her list of the related table hides some row from her — a page has no recomputation
 * to narrow it with, and leaving it out never shows a hidden value. A lookup
 * of a lookup is judged through every record it reads, the one two tables
 * away included ({@link clearedChainKeys}). Every formula over a lookup left
 * out goes with it. Judged on the RAW rows: the column projection may drop
 * the key it is judged by — and a row that reached here without the key at
 * all cannot be judged, so its lookup is left out.
 */
export async function withRowRuledLookupsHidden(
  app: App,
  tableName: string,
  rows: readonly RecordRow[],
  ctx: LookupJudgement
): Promise<readonly RecordRow[]> {
  if (rows.length === 0 || ctx.reader?.isUnrestricted === true) return rows
  const carried = (link: LookupLink) =>
    !ctx.refused.has(link.lookup) &&
    rows.some((row) => namesLookup(app, tableName, new Set(Object.keys(row)), link.lookup))
  const links = lookupLinksOf(app, tableName).filter(carried)
  const narrows = narrowsReader(app, relatedReaderFor(ctx.reader))
  const chained = chainedLookupLinksOf(app, tableName, narrows).filter(carried)
  if (links.length === 0 && chained.length === 0) return rows
  const verdicts = await Promise.all([
    ...links.map(async (link) => [link, await readableLinkedKeys(app, link, rows, ctx)] as const),
    ...chained.map(
      async (link) =>
        [link, (await clearedChainKeys(app, link, rows, ctx)) ?? new Set<string>()] as const
    ),
  ])
  return rows.map((row) => {
    const hidden = new Set(
      verdicts
        .filter(([link, readable]) => hidesOn(row, link, readable))
        .map(([link]) => link.lookup)
    )
    return withoutLookups([row], withFormulasOver(app, tableName, hidden))[0] ?? row
  })
}
