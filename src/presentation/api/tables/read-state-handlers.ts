/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Read state — the parent's per-reader unread counts of a relationship, the
 * record's own read or unread state on a table declaring `readTracking`, and
 * `POST` / `DELETE /api/tables/:table/records/:id/read`.
 *
 * A relationship declaring `readState` (a message's `channel`) makes its
 * parent's rows carry, for a signed-in reader, the number of children created
 * after her last-read position. The count is taken through the CHILD table's
 * own list — its table grant, the rows her list admits, its row-level read
 * rule — so a child she may not read is never counted (S1), and her own
 * children are left out. One grouped count per relationship answers a whole
 * page of parents. A reader without an account carries no count.
 *
 * On a table declaring `readTracking`, each row also carries `unread` for a
 * signed-in reader: true while she holds no position on the record. Her
 * positions are read ONCE for the whole page, for the counts and the record's
 * own state alike, and only her own: no answer names another reader.
 */

import { Effect } from 'effect'
import { createListRecordsProgram } from '@/application/use-cases/tables/list-records-program'
import { rawGetRecordProgram } from '@/application/use-cases/tables/read-record-programs'
import {
  markParentReadProgram,
  markRecordUnreadProgram,
  readerRecordStateProgram,
} from '@/application/use-cases/tables/read-state-programs'
import { buildEffectiveRoles } from '@/application/use-cases/tables/user-groups'
import { markRecordReadResponseSchema } from '@/domain/models/api/tables/records'
import { hasReadPermissionForRoles } from '@/domain/models/app/auth/permission-evaluator-service'
import { createdByFieldNames } from '@/domain/models/app/tables/authorship-fields'
import { isFieldReadableByCaller } from '@/domain/models/app/tables/field-read-filter-service'
import {
  admitsReadMark,
  groupedUnreadFilterOf,
  readMarkAnswerOf,
  readerStateServedBy,
  signedInReaderOf,
  type ReadMark,
  type ReaderStateRead,
  type ReadStateCount,
  type UnreadParent,
} from '@/domain/models/app/tables/read-state-service'
import { findTableByIdOrName } from '@/domain/models/app/tables/table-lookup-service'
import { logError } from '@/infrastructure/logging/logger'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import { respondWith, runHandlerEffect } from '@/presentation/api/runtime/run-effect'
import { checkRecordReadGate } from './record-read-gate'
import { shareGrants } from './record-share-grant'
import { guardForTable } from './row-level-guard'
import { buildListFilter, NOT_FOUND_RESPONSE, type FilterNode } from './row-level-read-helpers'
import type { App, Table } from '@/domain/models/app'
import type { Context } from 'hono'

/** The caller a count is taken for. */
interface Reader {
  readonly c: Context
  readonly app: App
}

/** The caller a field or table read is judged for. */
interface TableCaller {
  readonly role: string
  readonly groups: readonly string[]
}

/**
 * Whether the reader may count the children of `count` at all: she reads the
 * child table, and its link field — a per-parent count over a link she may not
 * read would tell her which parent each child she reads belongs to.
 */
const mayCount = (app: App, child: Table, count: ReadStateCount, reader: TableCaller): boolean =>
  hasReadPermissionForRoles(child, buildEffectiveRoles(reader.role, reader.groups), app) &&
  isFieldReadableByCaller(app, child.name, reader, count.linkField)

/**
 * How many children of each parent, linked through `count`, the reader has not
 * read, by parent id — ONE grouped count over the whole page, taken through
 * her list of the child table: its table grant, the rows her list admits, its
 * row-level read rule. A child table she may not read, or whose link field she
 * may not read, counts nothing for any parent.
 */
const countUnreadByParent = (
  reader: Reader,
  count: ReadStateCount,
  parents: readonly UnreadParent[]
) =>
  Effect.gen(function* () {
    const { app, c } = reader
    const { session, userRole, userGroups } = getTableContext(c)
    const child = app.tables?.find((table) => table.name === count.childTable)
    if (
      child === undefined ||
      !mayCount(app, child, count, { role: userRole, groups: userGroups })
    ) {
      return new Map<string, number>()
    }
    const guard = yield* guardForTable(session, { userRole, userGroups }, child, app)
    const unread = groupedUnreadFilterOf({
      linkField: count.linkField,
      childTable: child.name,
      authorField: createdByFieldNames([child], child.name)[0],
      userId: session.userId,
      parents,
    }) as readonly FilterNode[]
    const filter = buildListFilter(child, guard, undefined, { and: unread })
    if (filter === 'empty' || filter === 'reject') return new Map<string, number>()
    const page = yield* createListRecordsProgram({
      ...{ session, tableName: child.name, app, userRole, userGroups },
      filter,
      limit: 1,
      groupBy: count.linkField,
    })
    return new Map((page.groups ?? []).map((group) => [String(group.name), group.count] as const))
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[read-state] unread count failed; counting none', cause))
    ),
    // effect-swallow: a count that cannot be taken reads as nothing unread — it never reveals a row.
    Effect.orElseSucceed(() => new Map<string, number>())
  )

/**
 * The caller's state of the given rows, by record id: each `readState` count
 * pointing at the table and, on a table declaring `readTracking`, `unread`.
 * Empty for a table with neither, and for a reader without an account.
 */
const readerStateOf = (
  reader: Reader & { readonly read?: ReaderStateRead },
  tableName: string,
  recordIds: readonly string[]
) =>
  Effect.gen(function* () {
    const served = readerStateServedBy(reader.app, tableName, reader.read ?? 'records')
    const { counts, tracksReading } = served
    const { session } = getTableContext(reader.c)
    const userId = signedInReaderOf(session?.userId)
    if ((counts.length === 0 && !tracksReading) || userId === undefined || recordIds.length === 0) {
      return new Map<string, Readonly<Record<string, number | boolean>>>()
    }
    return yield* readerRecordStateProgram({
      ...{ userId, tableName, recordIds, tracksReading },
      countChildren: (parents) =>
        Effect.forEach(counts, (count) =>
          countUnreadByParent(reader, count, parents).pipe(
            Effect.map((n) => [count.name, n] as const)
          )
        ).pipe(Effect.map((entries) => new Map(entries))),
    })
  })

/** A record answer with the caller's unread counts merged into its `fields`. */
const withUnreadCounts = <R extends { readonly id: unknown; readonly fields: object }>(
  reader: Reader & { readonly read?: ReaderStateRead },
  tableName: string,
  records: readonly R[]
) =>
  readerStateOf(
    reader,
    tableName,
    records.map((record) => String(record.id))
  ).pipe(
    Effect.map((counts) =>
      records.map((record) => {
        const own = counts.get(String(record.id))
        return own === undefined ? record : { ...record, fields: { ...record.fields, ...own } }
      })
    )
  )

/** The reader of one table's rows. */
type TableReader = Reader & { readonly tableName: string; readonly read?: ReaderStateRead }

/** Merge the caller's unread counts into a list answer's records. */
export const countsOnList =
  ({ tableName, ...reader }: TableReader) =>
  <
    A extends { readonly records: readonly { readonly id: unknown; readonly fields: object }[] },
    E,
    R,
  >(
    program: Effect.Effect<A, E, R>
  ) =>
    Effect.flatMap(program, (response) =>
      withUnreadCounts(reader, tableName, response.records).pipe(
        Effect.map((records) => ({ ...response, records }) as A)
      )
    )

/**
 * Merge the caller's own `unread` into a view's records, on a table tracking
 * reading: one lookup per page, no relationship count, nothing for a visitor.
 */
export const unreadOnViewList = (reader: TableReader) => countsOnList({ ...reader, read: 'view' })

/** Merge the caller's unread counts into one record's answer. */
export const countsOnRecord =
  ({ tableName, ...reader }: TableReader) =>
  <A extends { readonly id: unknown; readonly fields: object }, E, R>(
    program: Effect.Effect<A, E, R>
  ) =>
    Effect.flatMap(program, (record) =>
      withUnreadCounts(reader, tableName, [record]).pipe(
        Effect.map(([counted]) => counted ?? record)
      )
    )

/** The table a request names, by id or by name. */
const tableOf = (app: App, key: string): Table | undefined => findTableByIdOrName(app.tables, key)

/**
 * Move the caller's state on one record (`mark`), then answer the record's
 * state after the move. A record she may not read, a record that does not
 * exist and a table the mark does not apply to all answer the same 404, and
 * write nothing (S1); the table is judged before the record is looked up.
 *
 * A visitor without an account never reaches this handler where the app
 * declares sign-in: the session gate answers her its 401 first. The account
 * check below is kept as a defence for the app that declares no sign-in (the
 * session gate is not mounted there) and for any carve-out that ever admits
 * the guest principal here: such a caller answers the 404, writing nothing.
 */
const handleReadMark = (c: Context, app: App, mark: ReadMark): Promise<Response> => {
  const { session } = getTableContext(c)
  const userId = signedInReaderOf(session?.userId)
  const recordId = c.req.param('recordId')!
  const table = userId === undefined ? undefined : tableOf(app, c.req.param('tableId')!)
  if (userId === undefined || table === undefined || !admitsReadMark(app, table.name, mark)) {
    return Promise.resolve(NOT_FOUND_RESPONSE(c))
  }
  return runHandlerEffect(
    c,
    Effect.gen(function* () {
      // A live share's read grant on this very record opens it (the share gate judged it).
      const shared = shareGrants(c, { tableName: table.name, recordId }, 'read')
      const gateError = shared ? undefined : yield* checkRecordReadGate(c, app, table, recordId)
      if (gateError) return gateError
      const record = yield* rawGetRecordProgram(session, table.name, recordId, app).pipe(
        Effect.tapCause((cause) =>
          Effect.sync(() => logError('[read-state] record unreadable; answering 404', cause))
        ),
        // effect-swallow: a record that cannot be read is answered as one that does not exist.
        Effect.orElseSucceed(() => null)
      )
      if (record === null) return NOT_FOUND_RESPONSE(c)
      const target = { userId, tableName: table.name, recordId }
      const move = mark === 'read' ? markParentReadProgram(target) : markRecordUnreadProgram(target)
      const program = move.pipe(
        Effect.andThen(readerStateOf({ c, app }, table.name, [recordId])),
        Effect.map((state) => readMarkAnswerOf(recordId, state.get(recordId)))
      )
      return yield* respondWith(c, program, markRecordReadResponseSchema)
    })
  )
}

/**
 * Handle `POST /api/tables/:tableId/records/:recordId/read`: mark the record
 * read for the caller, on a table declaring `readTracking` or one a
 * `readState` relationship points at.
 */
export const handleMarkRecordRead = (c: Context, app: App): Promise<Response> =>
  handleReadMark(c, app, 'read')

/**
 * Handle `DELETE /api/tables/:tableId/records/:recordId/read`: mark the record
 * unread for the caller, on a table declaring `readTracking` only.
 */
export const handleMarkRecordUnread = (c: Context, app: App): Promise<Response> =>
  handleReadMark(c, app, 'unread')
