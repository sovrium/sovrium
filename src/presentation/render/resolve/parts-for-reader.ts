/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The parts of a template drawn from a record, as its reader receives them:
 * one standing on a field closed to her (`closed-record-fields.ts`) is left out
 * wherever the template is filled.
 *
 *  - The server fills it from a record in hand: the closed fields ride on that
 *    record ({@link recordForReader}, {@link rowsForReader}), and the pass that
 *    fills the template judges each part on it.
 *  - An island fills it once the page is loaded (a gallery's, a carousel's and
 *    a board's card, a drawer's content, a search list's row): the template
 *    leaves the server without the part ({@link withOpenTemplates}).
 *
 * The table is asked only for a template holding such a part, and its answer
 * is the one stamped on the component when there is one. A no-op where a page
 * names its tables as declared (`tableAnswersFor`).
 */

import {
  cardListsOf,
  pageChildLists,
  rewritePlaces,
  slotPlacesOf,
  type PlacePath,
} from '@/domain/models/app/pages/component-places-service'
import { pruneNodes, type PruneRule } from '@/domain/models/app/pages/component-prune-service'
import { someNodeIn } from '@/domain/models/app/pages/component-tree-has-type'
import { callerReaderFromSession } from '@/domain/models/app/tables/caller-record-gate-service'
import { callerTableOf } from '@/presentation/render/props/caller-table-inputs'
import { closedFieldsOf } from '@/presentation/render/props/closed-fields-for-reader'
import { markedWhereCarried } from './carried-part-marks'
import {
  closedIn,
  isClosedPart,
  standsOnFields,
  withClosedFields,
  withOpenLines,
} from './closed-record-fields'
import { componentFields, keyOf, tableBindingOf } from './component-rewrite'
import { recordGateFieldOf } from './record-visibility'
import { tableAnswersFor } from './table-answers'
import type { DataSourceDb } from './data-source-contracts'
import type { CallerTableView } from '@/application/ports/services/page-renderer'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Component } from '@/domain/models/app/pages/components'

type Row = Readonly<Record<string, unknown>>

/** Who is served, of which app, and the page's reads. */
export interface PartsReader {
  readonly app: App
  readonly session: SessionInfo | undefined
  readonly db: Pick<DataSourceDb, 'readTableAsCaller'>
}

/** What the records come from: a table, through one of its views or not. */
interface Binding {
  readonly table?: unknown
  readonly view?: unknown
}

const isNode = (entry: unknown): entry is object => typeof entry === 'object' && entry !== null

/** Whether a part standing on a field sits among `entries`, at any depth. */
const holdsFieldParts = (entries: readonly unknown[]): boolean =>
  someNodeIn(entries, (node) => standsOnFields(node, recordGateFieldOf(node)))

/** The fields of a table closed to its reader: everywhere, or but on records a role of hers opens. */
interface ClosedToReader {
  readonly closed: ReadonlySet<string>
  /** Those among them a role she has on a record opens there. */
  readonly opened: ReadonlySet<string>
}

const NOTHING_CLOSED: ClosedToReader = { closed: new Set(), opened: new Set() }

/** The fields of the binding's table closed to the reader: `known`, its answer, when at hand. */
export async function closedToReader(
  { table: tableName, view }: Binding,
  { app, session, db }: PartsReader,
  known?: CallerTableView
): Promise<ClosedToReader> {
  const table = app.tables?.find((candidate) => candidate.name === tableName)
  const read = tableAnswersFor(app, db)
  if (table === undefined || read === undefined) return NOTHING_CLOSED
  const through = typeof view === 'string' ? view : undefined
  const answer = known ?? (await read(app, table.name, session, through))
  const reader = callerReaderFromSession(session, app)
  const closed = closedFieldsOf(table, answer, { app, reader, view: through })
  return { closed, opened: closed.intersection(new Set(answer.recordRoleFields)) }
}

/** `record`, read through `binding`, carrying what `entries` may not be filled about for its reader. */
export async function recordForReader<R extends Row>(
  record: R,
  entries: readonly unknown[] | undefined,
  { binding, ...reader }: PartsReader & { readonly binding: Binding }
): Promise<R> {
  if (entries === undefined || !holdsFieldParts(entries)) return record
  return withClosedFields(record, (await closedToReader(binding, reader)).closed)
}

/** The rows a section draws from its `children` template, each as {@link recordForReader} hands one. */
export async function rowsForReader<R extends Row>(
  rows: readonly R[],
  section: Component,
  reader: PartsReader
): Promise<readonly R[]> {
  const template = pageChildLists(componentFields(section))
  if (rows.length === 0 || !template.some(holdsFieldParts)) return rows
  const binding = tableBindingOf(section) ?? {}
  const { closed } = await closedToReader(binding, reader, callerTableOf(section))
  return rows.map((row) => withClosedFields(row, closed))
}

/** The places holding what an island fills from a record: a card, a drawer's content. */
const islandPlacesOf = (component: Component): readonly PlacePath[] =>
  component.type === 'sheet'
    ? [['children'], ...slotPlacesOf(componentFields(component))]
    : cardListsOf(component.type)

/** Whether an island draws each entry of the templates of `component` on a record in hand. */
const isDrawnPerRecord = (component: Component): boolean =>
  cardListsOf(component.type).length > 0 || tableBindingOf(component)?.mode === 'search'

/**
 * `component` with the templates its island fills less the parts standing on a
 * closed field. One a role she has on a record opens there stays, marked on a
 * card and on a search list's row: the island draws it only on a record
 * carrying the field (`carried-part-marks.ts`). A component nested in one with a binding of its own is judged
 * by its own gate, and what it holds by its own answer.
 */
export async function withOpenTemplates(
  component: Component,
  reader: PartsReader,
  places: readonly PlacePath[] = islandPlacesOf(component)
): Promise<Component> {
  const held = places.filter((place) =>
    holdsFieldParts([place.reduce<unknown>(keyOf, component)].flat())
  )
  if (held.length === 0) return component
  const binding = tableBindingOf(component) ?? {}
  const { closed, opened } = await closedToReader(binding, reader, callerTableOf(component))
  if (closed.size === 0) return component
  const isClosed = closedIn(closed.difference(opened))
  const isMarked = closedIn(isDrawnPerRecord(component) ? opened : new Set())
  const rule: PruneRule = {
    keep: (node) => !isNode(node) || !isClosedPart(node, recordGateFieldOf(node), isClosed),
    reshape: (node) => markedWhereCarried(withOpenLines(node, isClosed), isMarked),
    enters: (node) => keyOf(node, 'dataSource') === undefined,
  }
  return rewritePlaces(component, held, (entries) => pruneNodes(entries, rule))
}
