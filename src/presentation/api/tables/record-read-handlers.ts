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
import {
  organizationConditionOf,
  type OrganizationCondition,
} from '@/application/use-cases/tables/record-organizations'
import { buildEffectiveRoles } from '@/application/use-cases/tables/user-groups'
import {
  getRecordResponseSchema,
  listRecordsResponseSchema,
} from '@/domain/models/api/tables/tables'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { hasReadPermissionForRoles } from '@/domain/models/app/auth/permission-evaluator-service'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import { resolveRequestBaseUrl } from '@/presentation/api/runtime/request-origin'
import {
  answerFailures,
  respondWith,
  runHandlerEffect,
} from '@/presentation/api/runtime/run-effect'
import { withDispatchedRowCounts } from '@/presentation/api/runtime/shared-row-counts'
import { validateAggregateParam, validateGroupByParam } from './field-permission-validation'
import { listBoundsRefusal } from './list-bounds-validation'
import { parseFilter } from './list-records-filter'
import { namedCondition, namedRefusal, withRecordOfName } from './list-records-named'
import { readSearchTerm, withSecondTry } from './list-records-search'
import { resolveView } from './list-records-view'
import { withOfferedParam, type OfferedParam } from './offered-records-param'
import { validateExpandParam, validatePaginationParams } from './pagination-validation'
import { parseListRecordsParams, readExpandParam } from './param-parsers'
import { countsOnList, countsOnRecord } from './read-state-handlers'
import { isKeptToErased, withOrganizationNames } from './record-organization-names'
import { readLanguagesOf } from './record-read-language'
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
  caller: Parameters<typeof parseFilter>[3]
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
  /** The organisation staff keep the list to (`organizationConditionOf`). */
  readonly whose?: OrganizationCondition | undefined
  readonly ownReads: boolean // when false, she lists only what is shared with her
  readonly secondTry?: boolean // a search's second try, one typo tolerated per word
  readonly unnamed?: boolean // the list as it reads without its `named` parameter
}

const whoseFilter = (whose: OrganizationCondition | undefined): FilterStructure =>
  whose === undefined ? undefined : { and: [whose] }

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
  const viewResult = resolveView(c, { app, table, caller })
  if (viewResult.error) return { type: 'response', response: viewResult.response }
  const also = namedCondition(c, input.unnamed)
  const filterResult = parseRequestFilter(c, app, tableName, { userRole, userGroups, also })
  if (!filterResult.ok) return { type: 'response', response: filterResult.response }
  const finalFilter = listFilterWithShares(c, {
    ...{ table, guard, viewFilter: viewResult.view?.filter, ownReads },
    filter: mergeFilters(
      filterResult.value,
      mergeFilters(offered.filter, whoseFilter(input.whose))
    ),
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
  withOrganizationNames(
    c,
    isKeptToErased(c) ? listRecords(c, app) : keptSharedRead(c, app, () => listRecords(c, app))
  )

async function listRecords(c: Context, app: App) {
  // deleted=true means "list only deleted records" (trash view with deletedBy included).
  if (c.req.query('deleted') === 'true') {
    return listTrash(c, app)
  }

  const { session, tableName, userRole, userGroups } = getTableContext(c)
  const table = app.tables?.find((t) => t.name === tableName)
  return runHandlerEffect(
    c,
    Effect.flatMap(guardForTable(session, { userRole, userGroups }, table, app), (guard) =>
      withOfferedParam(c, app, (offered) =>
        Effect.flatMap(organizationConditionOf(tableName, c.req.query('organization')), (whose) =>
          listAfterGuard({ c, app, table, guard, offered, whose })
        )
      )
    )
  )
}

/** The list, once the caller's row-level guard is known. */
function listAfterGuard(
  input: Pick<PrepareListInput, 'c' | 'app' | 'table' | 'guard' | 'offered' | 'whose'>
) {
  const { c, app, table, guard } = input
  const { session, tableName, userRole, userGroups } = getTableContext(c)
  const gateError = checkListReadGate({ c, app, table, userRole, userGroups, guard })
  const refused =
    gateError && !sharedListOf(c, tableName) ? gateError : (listBoundsRefusal(c) ?? namedRefusal(c))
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
  const listOf = (filter: FilterStructure) => ({
    ...{ session, tableName, app, userRole, userGroups, withProposals: true },
    ...{ filter, sharedIds: admittedSharedIds(c), ...params },
    ...{ sort: effectiveSort, origin: resolveRequestBaseUrl(c) },
  })
  const read = (filter: FilterStructure) => createListRecordsProgram(listOf(filter))
  const again = (how: Pick<PrepareListInput, 'secondTry' | 'unnamed'>) =>
    prepareListRequest({ ...input, tableName, userRole, userGroups, ownReads, ...how })
  const retried = () => again({ secondTry: true })
  const unnamed = () => {
    const list = again({ unnamed: true })
    return list.type === 'ready' ? listOf(list.finalFilter) : undefined
  }
  const searching = { c, app, tableName, userRole, userGroups, table }
  return respondWith(
    c,
    withSecondTry(read(finalFilter), { searching, read, retried }).pipe(
      withRecordOfName(c, unnamed),
      Effect.map((response) => ({ ...response, appliedQuery })),
      countsOnList({ c, app, tableName }),
      withDispatchedRowCounts(c)
    ),
    listRecordsResponseSchema
  )
}

export const handleListTrash = (c: Context, app: App) => withOrganizationNames(c, listTrash(c, app))

async function listTrash(c: Context, app: App) {
  const { session, tableName, userRole, userGroups } = getTableContext(c)
  const table = app.tables?.find((t) => t.name === tableName)

  // Check table-level read permission (group-aware, most-permissive-wins)
  const effectiveRoles = buildEffectiveRoles(userRole, userGroups)
  const permissionError = checkReadPermission(table, effectiveRoles, c, app)
  if (permissionError) return permissionError

  // ROW-LEVEL SCOPING. The trash resolves the row-level read guard as its two siblings
  // (`handleListRecords`, `handleGetRecord`) do: deleting a record does not widen who may
  // read it.
  return runHandlerEffect(
    c,
    Effect.flatMap(guardForTable(session, { userRole, userGroups }, table, app), (guard) =>
      answerFailures(
        c,
        Effect.flatMap(organizationConditionOf(tableName, c.req.query('organization')), (whose) =>
          trashAfterGuard({ c, app, table, guard, whose })
        )
      )
    )
  )
}

/** The trash list, once the caller's row-level guard is known. */
function trashAfterGuard(input: {
  readonly c: Context
  readonly app: App
  readonly table: Table | undefined
  readonly guard: RowLevelGuardContext | undefined
  /** The organisation staff keep the deleted records to, as on the live list. */
  readonly whose: OrganizationCondition | undefined
}) {
  const { c, app, table, guard, whose } = input
  const { session, tableName, userRole, userGroups } = getTableContext(c)
  const overBound = listBoundsRefusal(c) // after the read gate, before the filter is parsed
  if (overBound) return Effect.succeed(overBound)
  const filter = parseRequestFilter(c, app, tableName, { userRole, userGroups })
  if (!filter.ok) return Effect.succeed(filter.response)

  const asked = mergeFilters(filter.value, whoseFilter(whose))
  const scopedFilter = buildListFilter(table, guard, undefined, asked)
  if (scopedFilter === 'empty' || scopedFilter === 'reject') {
    // Zero rows, WITHOUT the `appliedQuery` key the list branch carries: the
    // trash branch ignores `?q=` entirely, so announcing a search contract it
    // does not honour would mislead the grid.
    return Effect.succeed(EMPTY_TRASH_RESPONSE(c))
  }

  // Parse query parameters (sort, limit, offset)
  const { sort, limit, offset, pageLanguage } = parseListRecordsParams(c)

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
      ...{ filter: scopedFilter, sort, limit, offset, pageLanguage },
    }),
    listRecordsResponseSchema
  )
}

const VALID_FORMAT_VALUES = new Set(['display'])

export const handleGetRecord = (c: Context, app: App) =>
  withOrganizationNames(
    c,
    keptSharedRead(c, app, () => getRecord(c, app))
  )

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
          ...{ timezone, ...readLanguagesOf(c), expand: readExpandParam(c) },
          origin: resolveRequestBaseUrl(c),
          admits: shared ? undefined : readRuleAdmits(guard, table),
          withProposals: true,
        }).pipe(countsOnRecord({ c, app, tableName })),
        getRecordResponseSchema
      )
    })
  )
}
