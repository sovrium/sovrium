/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `GET /api/tables/:tableId/aggregate?view=<id>` — the figures over one view.
 *
 * A KPI bound to a view asks for its figure here rather than reducing a page
 * of the view's records in the browser, which was wrong past the hundredth.
 * The read is judged by the VIEW's grant, exactly as
 * `GET /api/tables/:t/views/:v/records` is judged, so it answers the same
 * callers, and refuses the others with the same `404`:
 *
 *  - a view the caller may not read, and one that does not exist, are refused
 *    before the query is examined, as the view's records are;
 *  - a caller who reads the table only through the view (a visitor on a
 *    `public: true` view) may name only the fields the view shows — in a
 *    figure, a grouping, a filter or a ratio side — and searches over them
 *    only; any other field answers `404`, as the whole table does for her;
 *  - the table's row rule still applies, folded into the read's filter.
 *
 * Every other check is the table's aggregate read's, in its order
 * (`aggregate-handlers.ts`): the read differs only in where it starts.
 */

import { Effect } from 'effect'
import { readerRowsOf } from '@/application/use-cases/tables/row-read-admission'
import { viewReadAdmits } from '@/application/use-cases/tables/table-operations'
import { createViewAggregateProgram } from '@/application/use-cases/tables/view-aggregate-program'
import { aggregateRecordsResponseSchema } from '@/domain/models/api/tables/aggregate'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import {
  fieldsOutsideView,
  filterFieldNames,
  findViewByKey,
} from '@/domain/models/app/tables/views/view-read-service'
import { runDomainPromise } from '@/infrastructure/logging/request-effect'
import { readPasswordsForViewRead } from '@/presentation/api/middleware/read-password-unlocks'
import { notFound } from '@/presentation/api/runtime/auth-helpers'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import {
  answerFailures,
  respondWith,
  runHandlerEffect,
} from '@/presentation/api/runtime/run-effect'
import {
  emptyAnswer,
  handleAggregateRecords,
  ratioFilters,
  readQuestion,
} from './aggregate-handlers'
import { keptRead } from './kept-read'
import { buildSearchFilter } from './list-records-search'
import { refuseUnreadableTable } from './readable-table-gate'
import { guardForTable, resolveAccessRolesFor } from './row-level-guard'
import { buildListFilter, checkListReadGate, mergeFilters } from './row-level-read-helpers'
import type { FilterStructure } from './row-level-read-helpers'
import type { App, Table } from '@/domain/models/app'
import type { Context, Next } from 'hono'

type TableView = NonNullable<Table['views']>[number]

/** The view a read names, `undefined` when it names none. */
const viewParam = (c: Context): string | undefined => {
  const raw = c.req.query('view')?.trim()
  return raw === undefined || raw === '' ? undefined : raw
}

/** The view, when the caller may read it: the records route's own verdict. */
const admittedView = (c: Context, app: App, viewId: string) =>
  Effect.gen(function* () {
    const { session, tableName, userRole, userGroups } = getTableContext(c)
    const table = app.tables?.find((candidate) => candidate.name === tableName)
    const view = findViewByKey(table?.views, viewId)
    if (table === undefined || view === undefined) return undefined
    const accessRoles = yield* resolveAccessRolesFor(session, [table])
    const caller = {
      role: userRole,
      groups: userGroups,
      accessRoles,
      anonymous: isGuestSession(session?.userId),
      unlockedReadPasswords: readPasswordsForViewRead(c, app),
    }
    return viewReadAdmits(app, table, view, caller) ? { table, view, accessRoles } : undefined
  })

type AdmittedView = NonNullable<Effect.Success<ReturnType<typeof admittedView>>>

/**
 * The view the read gate admitted, per request, so the handler behind it does
 * not ask the same question again. Keyed by the request's own context: it
 * lives exactly as long as the request.
 */
const admittedByRequest = new WeakMap<Context, AdmittedView>()

/** The view the gate admitted for this request, or the same verdict asked afresh. */
const admittedViewOnce = (c: Context, app: App, viewId: string) => {
  const admitted = admittedByRequest.get(c)
  return admitted === undefined
    ? admittedView(c, app, viewId)
    : Effect.succeed<AdmittedView | undefined>(admitted)
}

/**
 * The read gate of the aggregate route: the view's grant when the read names a
 * view, the table's otherwise — before the query is examined, so a malformed
 * query can never make a refusal say more than the view's existence would.
 */
export const refuseUnreadableTableOrView =
  (app: App) =>
  async (c: Context, next: Next): Promise<Response | void> => {
    const viewId = viewParam(c)
    if (viewId === undefined) return refuseUnreadableTable(app)(c, next)
    const admitted = await runDomainPromise(c, admittedView(c, app, viewId))
    if (admitted === undefined) return notFound(c)
    admittedByRequest.set(c, admitted)
    return next()
  }

/** Every field an `aggregate` parameter names: the part before each `:`. */
const aggregatedFieldNames = (raw: string | undefined): readonly string[] =>
  (raw ?? '')
    .split(',')
    .map((entry) => entry.split(':')[0]?.trim() ?? '')
    .filter((name) => name.length > 0)

/** The table as the view shows it: only the fields it lists, when it lists any. */
const narrowToView = (table: Table, view: TableView): Table =>
  view.fields === undefined || view.fields.length === 0
    ? table
    : { ...table, fields: table.fields.filter((field) => view.fields!.includes(field.name)) }

/** Whether the read names a field the view does not show. */
const namesFieldOutsideView = (
  c: Context,
  view: TableView,
  question: Exclude<ReturnType<typeof readQuestion>, Response>
): boolean =>
  fieldsOutsideView(view.fields, [
    ...aggregatedFieldNames(c.req.query('aggregate')),
    ...(question.groupBy === undefined ? [] : [question.groupBy]),
    ...filterFieldNames(question.filter.value),
    ...filterFieldNames(question.ratio?.numerator),
    ...filterFieldNames(question.ratio?.denominator),
  ]) !== undefined

/** What a gated view read asks, and who asks it. */
type ViewQuestion = Exclude<ReturnType<typeof readQuestion>, Response> & {
  readonly table: Table
  readonly view: TableView
  readonly accessRoles: readonly string[]
  readonly guard: Effect.Success<ReturnType<typeof guardForTable>>
  readonly readsTable: boolean
}

/**
 * The read's question once the view's grant and every field check have passed
 * it, or the refusal to answer. A caller who reads the table itself may ask of
 * any field she reads; one who reads it only through the view, of its fields.
 */
const readViewQuestion = (c: Context, app: App, viewId: string) =>
  Effect.gen(function* () {
    const { session, tableName, userRole, userGroups } = getTableContext(c)
    const admitted = yield* admittedViewOnce(c, app, viewId)
    if (admitted === undefined) return notFound(c)
    const { table, view } = admitted
    const guard = yield* guardForTable(session, { userRole, userGroups }, table, app)
    const gate = checkListReadGate({ c, app, table, userRole, userGroups, guard })
    const reader = { session, role: userRole, groups: userGroups }
    const rows = yield* readerRowsOf(app, tableName, reader)
    const signedOut = isGuestSession(session.userId)
    const question = readQuestion(c, { app, tableName, userRole, userGroups, rows, signedOut })
    if (question instanceof Response) return question
    const readsTable = gate === undefined
    if (!readsTable && namesFieldOutsideView(c, view, question)) return notFound(c)
    return { ...question, ...admitted, guard, readsTable } satisfies ViewQuestion
  })

/** Answer a gated view read: its filter, search and row rule folded, over the view. */
const answerViewQuestion = (c: Context, app: App, viewId: string, question: ViewQuestion) => {
  const { session, tableName, userRole, userGroups } = getTableContext(c)
  const { table, view, guard } = question
  const searched = question.readsTable ? table : narrowToView(table, view)
  const search = buildSearchFilter({ c, app, tableName, userRole, userGroups, table: searched })
  const requested = mergeFilters(question.filter.value, search)
  const build = (filter: FilterStructure) => buildListFilter(table, guard, undefined, filter)
  const finalFilter = build(requested)
  const sides = question.ratio && ratioFilters(build, requested, question.ratio)
  // The row rule admits nothing: every figure is over no records.
  if (typeof finalFilter === 'string' || sides === 'empty') {
    return respondWith(c, Effect.succeed(emptyAnswer(question)), aggregateRecordsResponseSchema)
  }
  const { aggregate, groupBy, interval, bins } = question
  const program = createViewAggregateProgram({
    ...{ session, tableName, viewId, app, userRole, userGroups },
    accessRoles: question.accessRoles,
    unlockedReadPasswords: readPasswordsForViewRead(c, app),
    filter: finalFilter,
    ...(aggregate ? { aggregate } : {}),
    ...(groupBy ? { groupBy } : {}),
    ...interval,
    ...bins,
    ...(sides ? { ratio: sides } : {}),
  })
  return respondWith(c, program, aggregateRecordsResponseSchema)
}

/** Gate and answer the aggregate read of one view, as one program. */
const viewAggregateResponse = (c: Context, app: App, viewId: string) =>
  Effect.gen(function* () {
    const question = yield* readViewQuestion(c, app, viewId)
    if (question instanceof Response) return question
    return yield* answerViewQuestion(c, app, viewId, question)
  })

/** The aggregate read: over one view when the request names one, over the table otherwise. */
export function handleAggregateRead(c: Context, app: App) {
  const viewId = viewParam(c)
  // A table's figures are kept until a write touches what they read.
  return keptRead(c, app, 'figures', () =>
    viewId === undefined
      ? handleAggregateRecords(c, app)
      : runHandlerEffect(c, answerFailures(c, viewAggregateResponse(c, app, viewId)))
  )
}
