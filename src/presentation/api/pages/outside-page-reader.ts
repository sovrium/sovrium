/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rows a page draws of a table whose rows live in an outside database,
 * read by the records API's own program (`listOutsideRecords`): the outside
 * permission compiler judges the page's reader exactly as it judges her at
 * `GET /api/tables/:t/records`, the one place an authorised query is made. A
 * page therefore shows her what that API answers her, and nothing it would not.
 *
 * A read that cannot be made (a table she may not read, a source that cannot
 * be reached, a filter the compiler refuses) answers no row and is logged with
 * the connection and the kind of failure only.
 */

import {
  buildSignedOutReader,
  buildSyntheticSession,
} from '@/application/use-cases/automations/build-guest-session'
import {
  getOutsideRecord,
  listOutsideRecords,
} from '@/application/use-cases/tables/outside-record-programs'
import { isTableSourceError, sourceFailureKindOf } from '@/domain/errors/table-source-error'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { callerReaderFromSession } from '@/domain/models/app/tables/caller-record-gate-service'
import { isOutsideTable } from '@/domain/models/app/tables/source-service'
import { logWarning } from '@/infrastructure/logging/logger'
import { unlockedReadPasswordsOf } from '@/presentation/api/middleware/read-password-unlocks'
import { runOnRequest } from '@/presentation/api/runtime/run-effect'
import type { QueryFilterNode } from '@/application/ports/repositories/tables/query-filter'
import type {
  OutsideRowsQuery,
  ReadOutsideRows,
} from '@/application/ports/services/outside-rows-reader'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { DataFilter } from '@/domain/models/app/pages/components/data-source'
import type { Context } from 'hono'

/** The records API's page when a page names none, and its largest. */
const DEFAULT_PAGE = 100
const MAX_PAGE = 100

/** A page operator as the records API's filter names it. */
const OPERATORS: Readonly<Record<string, string>> = {
  eq: 'equals',
  neq: 'notEquals',
  contains: 'contains',
  startsWith: 'startsWith',
  gt: 'greaterThan',
  lt: 'lessThan',
  gte: 'greaterThanOrEqual',
  lte: 'lessThanOrEqual',
  in: 'in',
  isEmpty: 'isEmpty',
  isNotEmpty: 'isNotEmpty',
}

const isPlain = (value: unknown): boolean =>
  value === undefined ||
  ['string', 'number', 'boolean'].includes(typeof value) ||
  (Array.isArray(value) && value.every((item) => ['string', 'number'].includes(typeof item)))

/** One page filter as a filter leaf, or `undefined` when it holds what no leaf can say. */
const leafOf = (filter: DataFilter): QueryFilterNode | undefined => {
  const { field, operator, value } = filter
  if (!isPlain(value)) return undefined
  if (operator === 'between') {
    if (!Array.isArray(value) || value.length !== 2) return undefined
    return {
      and: [
        { field, operator: 'greaterThanOrEqual', value: value[0] },
        { field, operator: 'lessThanOrEqual', value: value[1] },
      ],
    }
  }
  const named = OPERATORS[operator]
  return named === undefined ? undefined : { field, operator: named, value }
}

/** The page's filters ANDed, or `'refused'` when one of them cannot be said. */
const filterOf = (
  filters: readonly DataFilter[] | undefined
): QueryFilterNode | undefined | 'refused' => {
  if (filters === undefined || filters.length === 0) return undefined
  const leaves = filters.map(leafOf)
  if (leaves.some((leaf) => leaf === undefined)) return 'refused'
  return { and: leaves as readonly QueryFilterNode[] }
}

/** The page asked for, bounded as the records API bounds it. */
const pageOf = (query: OutsideRowsQuery) => {
  const limit = Math.min(Math.max(query.pageSize ?? DEFAULT_PAGE, 1), MAX_PAGE)
  const page = Math.max(query.page ?? 1, 1)
  return { limit, offset: (page - 1) * limit }
}

/** The page's reader as the records routes judge her: her session, role and groups, or a visitor. */
const readerOf = (app: App, session: SessionInfo | undefined) => {
  const reader = callerReaderFromSession(session, app)
  if (reader !== undefined && !isGuestSession(reader.userId)) {
    return {
      session: buildSyntheticSession(reader.userId),
      role: reader.role,
      groups: reader.groups,
    }
  }
  return buildSignedOutReader(app)
}

/** No row, logging a source's failure with its connection and kind only. */
const drewNoRow = (tableName: string, failure: unknown) => {
  if (isTableSourceError(failure)) {
    logWarning(
      `[pages] table '${tableName}' drew no row: connection '${failure.connection}' (${sourceFailureKindOf(failure)})`
    )
  }
  return { rows: [], total: 0 }
}

/** The outside rows reader of this request's page. */
export const outsideRowsReader =
  (c: Context): ReadOutsideRows =>
  async (app, tableName, session, query) => {
    const table = (app.tables ?? []).find((candidate) => candidate.name === tableName)
    const filter = filterOf(query.filter)
    if (table === undefined || !isOutsideTable(table) || filter === 'refused') {
      return { rows: [], total: 0 }
    }
    const reader = readerOf(app, session)
    const caller = {
      session: reader.session,
      userRole: reader.role,
      userGroups: reader.groups,
      unlockedReadPasswords: unlockedReadPasswordsOf(c, app),
    }
    if (query.recordId !== undefined) {
      const one = await runOnRequest(c, getOutsideRecord(app, table, caller, query.recordId))
      if (one._tag === 'Failure') return drewNoRow(tableName, one.failure)
      return { rows: [{ ...one.success.fields, id: one.success.id }], total: 1 }
    }
    const request = {
      filter,
      sort: (query.sort ?? []).map((key) => ({ field: key.field, direction: key.direction })),
      ...pageOf(query),
    }
    const answer = await runOnRequest(c, listOutsideRecords(app, table, caller, request))
    if (answer._tag === 'Failure') return drewNoRow(tableName, answer.failure)
    return {
      rows: answer.success.records.map((row) => ({ ...row.fields, id: row.id })),
      total: answer.success.pagination.total,
    }
  }
