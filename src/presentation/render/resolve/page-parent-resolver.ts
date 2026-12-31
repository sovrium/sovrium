/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Page-level `dataSource: { mode: 'single' }` resolution.
 *
 * The helper below is the only piece of the renderer that touches the `$parent`
 * record exposed to embedded form-refs via `inlinePrefill` — keeping it
 * isolated also makes the contract obvious (one fetch, one of three outcomes).
 */

import { recordTitleOf } from '@/domain/models/app/tables/record-title-service'
import { renderDateClock } from '@/presentation/render/page/render-clock'
import { withLinksAndLabels } from './bound-record-links'
import { synthesizedComponent, tableBindingOf } from './component-rewrite'
import { resolveCurrentUserFilters } from './current-user-filter-pass'
import { scopeTablesOf } from './current-user-resolver'
import { UNAUTHORIZED, type DataSourceDb } from './data-source-contracts'
import { repeatedFieldNames } from './linked-rows'
import { recordForReader } from './parts-for-reader'
import { bindRouteParams } from './route-param-binding'
import { readBoundRecordForCaller, type SingleBindingQuery } from './single-record-read'
import { boundViewOf } from './view-route-rows'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Page } from '@/domain/models/app/pages'

/**
 * Outcome of resolving a page's host record.
 *
 * - `record` — `mode: 'single'` bound a row this visitor may read, already
 *   gated for her (`readRecordForCaller`): less the columns she may not read.
 *   Expose to inline-prefill.
 * - `not-found` — `mode: 'single'` bound no row she may read → 404 the page.
 *   A row that does not exist, one in the trash, and one the table's read
 *   permission or row-level rule keeps from her answer alike, so the page
 *   cannot be used to learn which ids exist (S1).
 * - `none` — no dataSource (or list/search mode); no parent context to
 *   expose. The form-ref expander should fall through to declarative
 *   defaults.
 */
export type PageParentResolution =
  | {
      readonly kind: 'record'
      readonly table: string
      readonly record: Readonly<Record<string, unknown>>
    }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'none' }

/** Who the host record is read for. */
export interface PageParentReader {
  readonly app: App
  readonly session: SessionInfo | undefined
  readonly db: DataSourceDb
  /** The request's cookies — what `$currentUser.activeAssignment` reads. */
  readonly cookies?: Readonly<Record<string, string>> | undefined
}

/** A page-level `dataSource`, as this resolver reads it. */
interface PageSingleBinding extends SingleBindingQuery {
  readonly table: string
  readonly mode?: string
  readonly param?: string
}

/**
 * The binding's `filter` made concrete for this request, as a component's is
 * before the data-source walk: each `$param.<name>` becomes the matched
 * segment (`bindRouteParams`), each `$currentUser` reference and relative date
 * its value (`resolveCurrentUserFilters`). Both read the binding alone, so the
 * page's binding is handed to them as the one component they look at.
 * `UNAUTHORIZED` for a `$currentUser` filter on a request with no session.
 */
async function concreteBindingOf(
  binding: PageSingleBinding,
  routeParams: Readonly<Record<string, string>>,
  reader: PageParentReader
): Promise<SingleBindingQuery | typeof UNAUTHORIZED> {
  if (binding.filter === undefined || binding.filter.length === 0) return binding
  const host = bindRouteParams(
    synthesizedComponent({ type: 'container', dataSource: binding }),
    routeParams
  )
  const resolved = await resolveCurrentUserFilters(host, {
    clock: renderDateClock(),
    tables: reader.app.tables,
    session: reader.session,
    cookies: reader.cookies,
    db: reader.db,
    scopeTables: scopeTablesOf(reader.app),
  })
  return resolved === UNAUTHORIZED ? UNAUTHORIZED : (tableBindingOf(resolved) ?? binding)
}

/**
 * The record with `_title`, the name its record sheet gives it (`$record._title`),
 * read from the values she may read: its first text field holding a value,
 * else its id.
 */
function withTitle(
  record: Readonly<Record<string, unknown>>,
  tableName: string,
  app: App
): Readonly<Record<string, unknown>> {
  const table = app.tables?.find((candidate) => candidate.name === tableName)
  return { ...record, _title: recordTitleOf(table?.fields, record) }
}

/** What reading a page's bound record names: its table, its row, and the binding. */
type BoundRead = Omit<Parameters<typeof readBoundRecordForCaller>[0], 'app' | 'session' | 'db'>

/**
 * Who the page's bound record is read for, and the reading itself. On a
 * mounted console page (`db.boundRecordOperator`) that is the host app's
 * operator, on the records API's own readers for her request: the record is
 * the one `GET /records/:id` hands her (her table gate, row rule, field grants
 * and the API's projection of every lookup, count, rollup and formula), and
 * its links and labels are read for her the same way. On any other page, the
 * page's own app, session and database.
 */
function boundRecordReading(reader: PageParentReader): {
  readonly app: App
  readonly session: SessionInfo | undefined
  readonly db: DataSourceDb
  readonly read: (read: BoundRead) => Promise<Readonly<Record<string, unknown>> | undefined>
} {
  const operator = reader.db.boundRecordOperator
  if (operator === undefined) {
    return { ...reader, read: (read) => readBoundRecordForCaller({ ...reader, ...read }) }
  }
  const { app, session, readReaderRows, loadRowRuleContext, readRecordLabels } = operator
  const db: DataSourceDb = { ...reader.db, readReaderRows, loadRowRuleContext, readRecordLabels }
  return {
    app,
    session,
    db,
    read: (read) => readBoundRecordForCaller({ app, session, db, ...read }),
  }
}

/**
 * Resolve a page-level `dataSource: { mode: 'single' }` declaration into
 * the parent record exposed to `inlinePrefill` resolvers, read for THIS
 * visitor. Returns `none` for absent or non-single dataSources so the
 * form-ref expander falls back to its declarative defaults; returns
 * `not-found` so the caller can 404 the page.
 *
 * Which row is bound follows the component-level single binding
 * (`resolveSingleMode`): among the rows the binding's `filter` matches, the
 * route parameter's row, or — with no `param` and no segment named after the
 * table (`/system/growth`) — the first row the visitor may read, a row hidden
 * from her being passed over rather than answered as missing. A declared
 * `param` the path does not carry, and a row the filter leaves out, are
 * `not-found`.
 *
 * List-mode and search-mode page-level dataSources are intentionally
 * ignored at this tier: inline-create only needs a single host record.
 */
export async function resolvePageParentRecord(
  page: Page,
  routeParams: Readonly<Record<string, string>>,
  reader: PageParentReader
): Promise<PageParentResolution> {
  const { dataSource } = page as { readonly dataSource?: PageSingleBinding }
  if (dataSource === undefined) return { kind: 'none' }
  if (dataSource.mode !== 'single') return { kind: 'none' }
  const paramName = dataSource.param ?? dataSource.table
  const paramValue = routeParams[paramName]
  if (paramValue === undefined && dataSource.param !== undefined) return { kind: 'not-found' }
  const binding = await concreteBindingOf(dataSource, routeParams, reader)
  // A filter naming the signed-in person binds no record for a visitor.
  if (binding === UNAUTHORIZED) return { kind: 'not-found' }
  // A trashed row, or one outside the binding's filter, answers as missing.
  const read = {
    tableName: dataSource.table,
    at:
      paramValue === undefined
        ? ('first-readable' as const)
        : { param: paramName, value: paramValue },
    binding,
  }
  // A mounted console page's record is the one the records API reads its operator.
  const reading = boundRecordReading(reader)
  const record = await reading.read(read)
  if (record === undefined) return { kind: 'not-found' }
  // Its to-many links and its labels, as the records API reads it for her —
  // and the linked rows of the fields a `repeat` on the page iterates.
  const linked = await withLinksAndLabels(record, {
    app: reading.app,
    session: reading.session,
    db: reading.db,
    tableName: dataSource.table,
    repeated: repeatedFieldNames(page.components),
    // Read through a view, the record never gains a field the view leaves out.
    leftOut: boundViewOf(reading.app, dataSource)?.leftOut,
  })
  const titled = withTitle(linked, dataSource.table, reader.app)
  // What the page holds on a field closed to her is left out where it is filled.
  const asked = { ...reading, binding: dataSource }
  return {
    kind: 'record',
    table: dataSource.table,
    record: await recordForReader(titled, page.components, asked),
  }
}
