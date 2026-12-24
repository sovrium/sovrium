/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { createListRecordsProgram } from '@/application/use-cases/tables/list-records-program'
import {
  createListTrashProgram,
  createGetRecordProgram,
} from '@/application/use-cases/tables/read-record-programs'
import { viewGrantAdmits, type TableCaller } from '@/application/use-cases/tables/table-operations'
import { buildEffectiveRoles } from '@/application/use-cases/tables/user-groups'
import {
  getRecordResponseSchema,
  listRecordsResponseSchema,
} from '@/domain/models/api/tables/tables'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { hasReadPermissionForRoles } from '@/domain/models/app/auth/permission-evaluator-service'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import {
  findViewByKey,
  viewFiltersForReader,
  viewReader,
  viewSortParam,
} from '@/domain/models/app/tables/views/view-read-service'
import { notFound } from '@/presentation/api/runtime/auth-helpers'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import { resolveRequestBaseUrl } from '@/presentation/api/runtime/request-origin'
import { respondWith, runHandlerEffect } from '@/presentation/api/runtime/run-effect'
import { withDispatchedRowCounts } from '@/presentation/api/runtime/shared-row-counts'
import { validateAggregateParam, validateGroupByParam } from './field-permission-validation'
import { listBoundsRefusal } from './list-bounds-validation'
import { parseFilter, requestDateClock } from './list-records-filter'
import { readSearchTerm, withSecondTry } from './list-records-search'
import { withOfferedParam, type OfferedParam } from './offered-records-param'
import { validateExpandParam, validatePaginationParams } from './pagination-validation'
import { parseListRecordsParams, readExpandParam } from './param-parsers'
import { countsOnList, countsOnRecord } from './read-state-handlers'
import { recordReadLanguageOf } from './record-read-language'
import { admittedSharedIds, sharedListOf, shareGrants } from './record-share-grant'
import { listFilterWithShares } from './record-share-list'
import { guardForTable, type RowLevelGuardContext } from './row-level-guard'
import {
  buildListFilter,
  mergeFilters,
  checkGetReadGate,
  checkListReadGate,
  EMPTY_LIST_RESPONSE,
  EMPTY_TRASH_RESPONSE,
  readRuleAdmits,
  NOT_FOUND_RESPONSE,
  viewFilterStructure,
  type FilterStructure,
} from './row-level-read-helpers'
import { keptSharedRead } from './shared-read'
import { validateSortPermission, withoutMaskedSorts } from './sort-validation'
import { validateTimezoneParam } from './timezone-validation'
import type { App, Table } from '@/domain/models/app'
import type {
  TableGateScope,
  hasReadPermission,
} from '@/domain/models/app/auth/permission-evaluator-service'
import type { Context } from 'hono'

/**
 * Check read permission for a table based on user role.
 * Returns 404 (S1 anti-enumeration) if permission denied, undefined otherwise.
 */
function checkReadPermission(
  table: Parameters<typeof hasReadPermission>[0],
  effectiveRoles: readonly string[],
  c: Context,
  allTables?: TableGateScope
) {
  if (!hasReadPermissionForRoles(table, effectiveRoles, allTables)) {
    return NOT_FOUND_RESPONSE(c)
  }
  return undefined
}

type ListRecordsValidationInput = {
  readonly c: Context
  readonly app: App
  readonly tableName: string
  readonly userRole: string
  readonly userGroups: readonly string[]
  readonly timezone: string | undefined
  readonly sort: string | undefined
  readonly aggregate: Parameters<typeof validateAggregateParam>[0]
  readonly groupBy: string | undefined
}

/**
 * Run list-records query parameter validations in order.
 * Returns the first error response, or undefined if all validations pass.
 *
 * The FILTER is deliberately absent from this list. It is checked by
 * `parseFilter`, while it is still the caller's own — by the time the merged
 * filter reaches here it also carries the saved view's clauses, the `?q=`
 * search group and the row-level read predicate, none of which are the
 * caller's to be judged on (see `validateFilterParam`).
 */
function validateListRecordsParams(input: ListRecordsValidationInput) {
  const access = {
    app: input.app,
    tableName: input.tableName,
    userRole: input.userRole,
    userGroups: input.userGroups,
    c: input.c,
  }

  return (
    validatePaginationParams(input.c) ??
    validateExpandParam(input.c) ??
    validateTimezoneParam(input.timezone, input.c) ??
    validateSortPermission({ ...access, sort: input.sort }) ??
    validateAggregateParam(input.aggregate, access) ??
    validateGroupByParam(input.groupBy, access)
  )
}

type ResolvedView = {
  readonly filter: FilterStructure
  readonly sort: string | undefined
}

type ResolveViewResult =
  | { readonly error: false; readonly view: ResolvedView | undefined }
  | { readonly error: true; readonly response: Response }

type ViewConfig = {
  readonly id: string | number
  readonly name: string
  readonly filters?: unknown
  readonly sorts?: readonly { readonly field: string; readonly direction: string }[]
  readonly permissions?: unknown
}

/**
 * Resolve a saved view (by id or name) from the table configuration.
 *
 * Returns `{ error: false, view: undefined }` with no ?view=, `{ error: false,
 * view: { filter, sort } }` for a found view, its conditions naming the reader
 * read as theirs, and `{ error: true, response }` with HTTP 404 for a view the
 * table lacks or the caller may not open — answered as one that does not exist.
 *
 * A view is opened here as on its own records route: its grant when it
 * declares one, else its table's read (already passed by the time this runs).
 * Its conditions then narrow the rows whatever fields they name — a condition
 * on a field hidden from the caller still applies, as it does there.
 */
function resolveView(
  c: Context,
  input: Readonly<{ table: Table | undefined; caller: TableCaller }>
): ResolveViewResult {
  const { table, caller } = input
  const viewName = c.req.query('view')
  if (!viewName) return { error: false, view: undefined }

  const views = table?.views as readonly ViewConfig[] | undefined
  if (!views || views.length === 0) {
    return {
      error: true,
      response: notFound(c, `View '${viewName}' not found`),
    }
  }

  const foundView = findViewByKey(views, viewName)
  // The table's read gate has already admitted this caller.
  if (!foundView || !table || !viewGrantAdmits(foundView, caller, true)) {
    return {
      error: true,
      response: notFound(c, `View '${viewName}' not found`),
    }
  }
  const { session, userRole } = getTableContext(c)
  const reader = viewReader(session?.userId, userRole, caller.anonymous === true)
  const filters = viewFiltersForReader(foundView.filters, reader, requestDateClock(c), table)
  return {
    error: false,
    view: { filter: viewFilterStructure(filters), sort: viewSortParam(foundView.sorts) },
  }
}

type ParsedRequestFilter =
  | { readonly ok: true; readonly value: FilterStructure }
  | { readonly ok: false; readonly response: Response }

/**
 * Parse filter from request and normalize error response to a single shape.
 */
function parseRequestFilter(
  c: Context,
  app: App,
  tableName: string,
  caller: Readonly<{ userRole: string; userGroups: readonly string[] }>
): ParsedRequestFilter {
  const filter = parseFilter(c, app, tableName, caller)
  if (!filter.error) return { ok: true, value: filter.value }
  const response =
    filter.response ??
    c.json(
      { success: false, message: 'Invalid filterByFormula syntax', code: 'VALIDATION_ERROR' },
      400
    )
  return { ok: false, response }
}

interface ListRequestPrep {
  readonly type: 'response'
  readonly response: Response
}

interface ListRequestReady {
  readonly type: 'ready'
  readonly finalFilter: FilterStructure
  readonly effectiveSort: string | undefined
  readonly params: ReturnType<typeof parseListRecordsParams>
}

interface PrepareListInput {
  readonly c: Context
  readonly app: App
  readonly tableName: string
  readonly userRole: string
  readonly userGroups: readonly string[]
  readonly table: Table | undefined
  readonly guard: RowLevelGuardContext | undefined
  /** The records a link's selection offers her (`offeredFor`): her filter and search within them. */
  readonly offered: Extract<OfferedParam, { readonly kind: 'list' }>
  readonly ownReads: boolean // when false, she lists only what is shared with her
  readonly secondTry?: boolean // a search's second try, one typo tolerated per word
}

/**
 * Resolve the request-level inputs (view, filter, params) and merge them
 * with the row-level read predicate. Returns either a short-circuit
 * response (empty list / view-not-found / invalid filter) or the merged
 * inputs ready for query execution.
 */
function prepareListRequest(input: PrepareListInput): ListRequestPrep | ListRequestReady {
  const { c, app, tableName, userRole, userGroups, table, guard, offered, ownReads } = input
  const caller = {
    role: userRole,
    groups: userGroups,
    anonymous: isGuestSession(getTableContext(c).session?.userId),
    adminEquivalent: isAdminEquivalent(userRole, app),
  }
  const viewResult = resolveView(c, { table, caller })
  if (viewResult.error) return { type: 'response', response: viewResult.response }
  const filterResult = parseRequestFilter(c, app, tableName, { userRole, userGroups })
  if (!filterResult.ok) return { type: 'response', response: filterResult.response }
  const finalFilter = listFilterWithShares(c, {
    ...{ table, guard, viewFilter: viewResult.view?.filter, ownReads },
    filter: mergeFilters(filterResult.value, offered.filter),
    searching: { c, app, tableName, userRole, userGroups, table, secondTry: input.secondTry },
  })
  if (finalFilter === 'empty' || finalFilter === 'reject') {
    return { type: 'response', response: EMPTY_LIST_RESPONSE(c) }
  }
  const params = parseListRecordsParams(c)
  const sort = params.sort ?? offered.sort ?? viewResult.view?.sort
  const effectiveSort = withoutMaskedSorts(sort, app, tableName, caller)
  return { type: 'ready', finalFilter, effectiveSort, params }
}

/** A page's own read of the list is kept until a write touches it; identical reads share one. */
export const handleListRecords = (c: Context, app: App) =>
  keptSharedRead(c, app, () => listRecords(c, app))

async function listRecords(c: Context, app: App) {
  // deleted=true means "list only deleted records" (trash view with deletedBy included).
  if (c.req.query('deleted') === 'true') {
    return handleListTrash(c, app)
  }

  const { session, tableName, userRole, userGroups } = getTableContext(c)
  const table = app.tables?.find((t) => t.name === tableName)
  return runHandlerEffect(
    c,
    Effect.flatMap(guardForTable(session, { userRole, userGroups }, table, app), (guard) =>
      withOfferedParam(c, app, (offered) => listAfterGuard({ c, app, table, guard, offered }))
    )
  )
}

/** The list, once the caller's row-level guard is known. */
function listAfterGuard(
  input: Pick<PrepareListInput, 'c' | 'app' | 'table' | 'guard' | 'offered'>
) {
  const { c, app, table, guard } = input
  const { session, tableName, userRole, userGroups } = getTableContext(c)
  const gateError = checkListReadGate({ c, app, table, userRole, userGroups, guard })
  const refused = gateError && !sharedListOf(c, tableName) ? gateError : listBoundsRefusal(c)
  if (refused) return Effect.succeed(refused)
  const ownReads = gateError === undefined
  const prepared = prepareListRequest({ ...input, tableName, userRole, userGroups, ownReads })
  if (prepared.type === 'response') return Effect.succeed(prepared.response)

  const { finalFilter, effectiveSort, params } = prepared

  const validationError = validateListRecordsParams({
    ...{ c, app, tableName, userRole, userGroups },
    timezone: params.timezone,
    sort: effectiveSort,
    aggregate: params.aggregate,
    groupBy: params.groupBy,
  })
  if (validationError) return Effect.succeed(validationError)
  // The route's own declaration that IT did the filtering, read by the grid by KEY
  // PRESENCE (`use-island-setup.ts` → `serverFiltered`); the term is already folded
  // into `finalFilter`, and the trash branch, which ignores `?q=`, never says it.
  const appliedQuery = readSearchTerm(c) ?? null
  const read = (filter: FilterStructure) =>
    createListRecordsProgram({
      ...{ session, tableName, app, userRole, userGroups },
      withProposals: true,
      ...{ filter, sharedIds: admittedSharedIds(c) },
      ...params,
      ...{ sort: effectiveSort, origin: resolveRequestBaseUrl(c) },
    })
  const retried = () =>
    prepareListRequest({ ...input, tableName, userRole, userGroups, ownReads, secondTry: true })
  const searching = { c, app, tableName, userRole, userGroups, table }
  return respondWith(
    c,
    withSecondTry(read(finalFilter), { searching, read, retried }).pipe(
      Effect.map((response) => ({ ...response, appliedQuery })),
      countsOnList({ c, app, tableName }),
      withDispatchedRowCounts(c)
    ),
    listRecordsResponseSchema
  )
}

export async function handleListTrash(c: Context, app: App) {
  const { session, tableName, userRole, userGroups } = getTableContext(c)
  const table = app.tables?.find((t) => t.name === tableName)

  // Check table-level read permission (group-aware, most-permissive-wins)
  const effectiveRoles = buildEffectiveRoles(userRole, userGroups)
  const permissionError = checkReadPermission(table, effectiveRoles, c, app)
  if (permissionError) return permissionError

  // ROW-LEVEL SCOPING. This handler never resolved the guard, so on a table
  // with `rowLevelPermissions.read.when` a scoped caller who could see only
  // their own live rows could see EVERY soft-deleted row — plus each row's
  // `deletedBy`. Its two siblings (`handleListRecords`, `handleGetRecord`) both
  // resolve it; the omission here was the whole of the gap. Deleting a record
  // does not widen who may read it.
  return runHandlerEffect(
    c,
    Effect.flatMap(guardForTable(session, { userRole, userGroups }, table, app), (guard) =>
      trashAfterGuard({ c, app, table, guard })
    )
  )
}

/** The trash list, once the caller's row-level guard is known. */
function trashAfterGuard(input: {
  readonly c: Context
  readonly app: App
  readonly table: Table | undefined
  readonly guard: RowLevelGuardContext | undefined
}) {
  const { c, app, table, guard } = input
  const { session, tableName, userRole, userGroups } = getTableContext(c)
  const overBound = listBoundsRefusal(c) // after the read gate, before the filter is parsed
  if (overBound) return Effect.succeed(overBound)
  const filter = parseRequestFilter(c, app, tableName, { userRole, userGroups })
  if (!filter.ok) return Effect.succeed(filter.response)

  const scopedFilter = buildListFilter(table, guard, undefined, filter.value)
  if (scopedFilter === 'empty' || scopedFilter === 'reject') {
    // Zero rows, WITHOUT the `appliedQuery` key the list branch carries: the
    // trash branch ignores `?q=` entirely, so announcing a search contract it
    // does not honour would mislead the grid.
    return Effect.succeed(EMPTY_TRASH_RESPONSE(c))
  }

  // Parse query parameters (sort, limit, offset)
  const { sort, limit, offset } = parseListRecordsParams(c)

  // The trash branch answers through the SAME `listRecordsResponseSchema`, so
  // an out-of-range `?limit=`/`?offset=` fails response validation here too
  // and reaches the caller as a 500. Guarded in both branches, after their
  // respective read gates, for one contract on one envelope.
  const paginationError = validatePaginationParams(c)
  if (paginationError) return Effect.succeed(paginationError)

  // Validate sort permission (the filter was checked by `parseFilter` above)
  const sortError = validateSortPermission({ sort, app, tableName, userRole, userGroups, c })
  if (sortError) return Effect.succeed(sortError)

  return respondWith(
    c,
    createListTrashProgram({
      ...{ session, tableName, app, userRole, userGroups },
      ...{ filter: scopedFilter, sort, limit, offset },
    }),
    listRecordsResponseSchema
  )
}

const VALID_FORMAT_VALUES = new Set(['display'])

export const handleGetRecord = (c: Context, app: App) =>
  keptSharedRead(c, app, () => getRecord(c, app))

async function getRecord(c: Context, app: App) {
  const { session, tableName, userRole, userGroups } = getTableContext(c)
  const recordId = c.req.param('recordId')!
  const includeDeleted = c.req.query('includeDeleted') === 'true'
  const formatParam = c.req.query('format')

  if (formatParam !== undefined && !VALID_FORMAT_VALUES.has(formatParam)) {
    return c.json(
      {
        success: false,
        message: `Invalid format parameter: '${formatParam}'. Valid values are: display`,
        code: 'VALIDATION_ERROR',
      },
      400
    )
  }

  // The requested wall clock, validated HERE beside `format`: the list sibling
  // already rejects an unknown zone with a 400 (`validateListRecordsParams`),
  // and a route ignoring one its sibling refused would make the same request
  // mean two things. `convertToTimezone` swallows an invalid zone and returns
  // the untouched instant: a 200 carrying the wrong clock, unexplained.
  const timezone = c.req.query('timezone')
  const timezoneError = validateTimezoneParam(timezone, c)
  if (timezoneError) return timezoneError

  const table = app.tables?.find((t) => t.name === tableName)
  return runHandlerEffect(
    c,
    Effect.flatMap(guardForTable(session, { userRole, userGroups }, table, app), (guard) => {
      // A share admits the read of this one record; the expand names are judged on every road.
      const shared = shareGrants(c, { tableName, recordId }, 'read')
      const readGate = shared
        ? undefined
        : checkGetReadGate({ c, app, table, userRole, userGroups, guard })
      const gateError = readGate || validateExpandParam(c)
      if (gateError) return Effect.succeed(gateError)
      return respondWith(
        c,
        createGetRecordProgram({
          ...{ session, tableName, app, userRole, recordId, includeDeleted, userGroups },
          format: formatParam === 'display' ? 'display' : undefined,
          ...{ timezone, language: recordReadLanguageOf(c), expand: readExpandParam(c) },
          origin: resolveRequestBaseUrl(c),
          admits: shared ? undefined : readRuleAdmits(guard, table),
          withProposals: true,
        }).pipe(countsOnRecord({ c, app, tableName })),
        getRecordResponseSchema
      )
    })
  )
}
