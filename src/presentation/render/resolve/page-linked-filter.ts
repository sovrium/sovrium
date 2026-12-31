/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A server-drawn list's `dataSource.filter`, as its visitor's read compiles it.
 *
 * The filter is first read as `pageReadFilterOf` reads it, every condition on a
 * many-to-many field rewritten through its links. Each such id condition then
 * compares only the linked records the visitor may read in the related table,
 * judged by the gate a page's read of one of those records answers to: an id
 * of a record its row-level rule keeps from her compares as an id no record
 * holds, exactly as the records API compares it.
 */

import {
  callerReaderFromSession,
  callerTableGate,
} from '@/domain/models/app/tables/caller-record-gate-service'
import {
  linkedIdsByRelatedTable,
  pageReadFilterOf,
  withReadableLinkedIds,
} from '@/domain/models/app/tables/linked-records-filter-service'
import { pageSearchCondition } from '@/domain/models/app/tables/page-search-service'
import { isRecordKeyShaped } from '@/domain/models/app/tables/record-id-service'
import type { DataSourceDb } from './data-source-contracts'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { DataFilter } from '@/domain/models/app/pages/components/data-source'
import type { PageSearchValue } from '@/domain/models/app/tables/page-search-service'

type RecordRow = Readonly<Record<string, unknown>>

/** Who reads which table, through what. */
export interface PageRead {
  readonly app: App
  readonly tableName: string
  readonly session: SessionInfo | undefined
  readonly db: DataSourceDb
}

/** The verdict a page's read of one record of a table answers to (`callerRecordGateOf`). */
export type RecordGate =
  | { readonly kind: 'refused' }
  | {
      readonly kind: 'open'
      readonly rowCheck: ((record: RecordRow) => Promise<boolean>) | undefined
    }

/**
 * Whether `tableName` hides no record from the visitor: no row-level read rule
 * binds her there and her list admits every row, the two checks a gate's
 * `rowCheck` makes. Such a table is not read for the filter, as the records
 * API does not read it (`readableKeys`).
 */
async function hidesNone(read: PageRead): Promise<boolean> {
  const reader = callerReaderFromSession(read.session, read.app)
  const gate = callerTableGate(read.app, read.tableName, reader)
  if (gate.kind !== 'open' || gate.rule.kind !== 'all') return false
  const { admission } = await read.db.readReaderRows(read.app, read.tableName, read.session)
  return admission.kind === 'every-row'
}

/**
 * The ids among `ids` the visitor may read in `tableName`, or `undefined` when
 * the table hides none from her. An id no record holds is never among them.
 * The verdict of the records API's `readableKeys`: her row-level rule and her
 * list's admission, through the gate `gateOf` answers (`callerRecordGateOf`).
 */
export async function readableIdsOf(
  read: PageRead,
  ids: readonly string[],
  gateOf: (read: PageRead) => RecordGate
): Promise<ReadonlySet<string> | undefined> {
  const gate = gateOf(read)
  if (gate.kind === 'refused') return new Set<string>()
  const check = gate.rowCheck
  if (check === undefined || (await hidesNone(read))) return undefined
  // An id no record of the table could hold is read as one no record holds.
  const table = (read.app.tables ?? []).find((candidate) => candidate.name === read.tableName)
  const scope = read.app.auth?.scopeTables
  const keys = ids.filter((id) => table !== undefined && isRecordKeyShaped(id, table, scope))
  if (keys.length === 0) return new Set<string>()
  // A linked record in the trash is one no record holds, as on the records API.
  const linked = await read.db.fetchRecords(read.tableName, {
    filter: [{ field: 'id', operator: 'in', value: keys }],
    liveOnly: true,
  })
  const verdicts = await Promise.all(linked.map((row) => check(row)))
  return new Set(linked.filter((_, index) => verdicts[index] === true).map((row) => String(row.id)))
}

/**
 * `query.filter` as the visitor's read of `tableName` compiles it, each id
 * condition through a many-to-many link narrowed to the linked records she may
 * read. A related table that is not declared is judged as hiding every id.
 */
export async function pageFilterFor(
  input: PageRead & { readonly query: { readonly filter?: readonly DataFilter[] } },
  gateOf: (read: PageRead) => RecordGate
): Promise<readonly DataFilter[]> {
  const { app, tableName, session, db } = input
  const filter = pageReadFilterOf(input.query.filter, { app, tableName, session })
  const wanted = linkedIdsByRelatedTable(filter)
  if (wanted.size === 0) return filter
  const declared = new Set((app.tables ?? []).map((table) => table.name))
  const verdicts = await Promise.all(
    [...wanted]
      .filter(([name]) => declared.has(name))
      .map(
        async ([name, ids]) =>
          [name, await readableIdsOf({ app, tableName: name, session, db }, ids, gateOf)] as const
      )
  )
  return withReadableLinkedIds(filter, new Map(verdicts))
}

/** A read's search term, kept on a row one of its fields holds it in (`page-search-service`). */
export interface SearchedRowsQuery {
  readonly search?: PageSearchValue
}

/**
 * `input.query` as the visitor's read compiles it: its filter through
 * {@link pageFilterFor}, its search joined after as the server's own condition
 * (it is judged on no column), live rows only on a `declared` table unless asked.
 */
export async function compiledPageQueryOf<
  Q extends SearchedRowsQuery & {
    readonly filter?: readonly DataFilter[]
    readonly liveOnly?: boolean
  },
>(
  input: PageRead & { readonly query: Q },
  gateOf: (read: PageRead) => RecordGate,
  declared: boolean
): Promise<Omit<Q, 'search'> & { readonly filter: readonly DataFilter[]; liveOnly: boolean }> {
  const { search, ...asked } = input.query
  const compiled = await pageFilterFor(input, gateOf)
  const searched = search === undefined ? [] : [pageSearchCondition(search)]
  const filter = [...compiled, ...searched] as readonly DataFilter[]
  return { ...asked, filter, liveOnly: asked.liveOnly ?? declared }
}
