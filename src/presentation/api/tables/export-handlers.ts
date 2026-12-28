/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { unlockedReadPasswordsOf } from '@/presentation/api/middleware/read-password-unlocks'
import { notFound } from '@/presentation/api/runtime/auth-helpers'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import { answerFailures, runHandlerEffect } from '@/presentation/api/runtime/run-effect'
import { readExportRows } from './export-read'
import { CSV_CONTENT_TYPE, csvText, jsonText } from './export-render'
import { exportParameterRefusal, recordIdsOf } from './list-bounds-validation'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/**
 * Build an AND-filter from `?filterField=&filterValue=` (single equals) and/or
 * `?recordIds=` (id IN (...)) query params. Returns `undefined` when no filter
 * inputs are provided. Shape matches `ListRecordsConfig['filter']`.
 *
 * `recordIds` powers "Export selected" — the data-table island sends a
 * comma-separated id list when the user checks specific rows and clicks
 * Export selected. When both filter inputs are present they are AND-merged
 * (e.g. an active toolbar filter intersected with the user's selection).
 */
type ExportFilterClause = {
  readonly field: string
  readonly operator: string
  readonly value: unknown
}

function buildExportFilter(
  filterField: string | undefined,
  filterValue: string | undefined,
  recordIds: readonly string[] | undefined
): { and: readonly ExportFilterClause[] } | undefined {
  const equalsClause: ExportFilterClause | undefined =
    filterField !== undefined && filterField !== '' && filterValue !== undefined
      ? { field: filterField, operator: 'equals', value: filterValue }
      : undefined
  const idsClause: ExportFilterClause | undefined =
    recordIds !== undefined && recordIds.length > 0
      ? { field: 'id', operator: 'in', value: recordIds }
      : undefined

  const conditions = [equalsClause, idsClause].filter(
    (c): c is ExportFilterClause => c !== undefined
  )
  return conditions.length > 0 ? { and: conditions } : undefined
}

/**
 * Parse the export query string into the inputs the handler actually needs.
 * Pulled out to drop a handful of statements and one branch from the main
 * handler so its size/complexity stays under the size-limit thresholds.
 */
function parseExportQuery(c: Context): {
  readonly filter: ReturnType<typeof buildExportFilter>
  readonly format: string
  readonly visibleFields: readonly string[] | undefined
  /** The organisation staff keep the file to, as the records list takes it. */
  readonly organization: string | undefined
} {
  const recordIds = recordIdsOf(c.req.query('recordIds'))
  const filter = buildExportFilter(
    c.req.query('filterField'),
    c.req.query('filterValue'),
    recordIds
  )
  const format = c.req.query('format') ?? 'csv'
  const fieldsParam = c.req.query('fields')
  const visibleFields = fieldsParam ? fieldsParam.split(',').map((f) => f.trim()) : undefined
  return { filter, format, visibleFields, organization: c.req.query('organization') }
}

/** The downloaded file: its body, type and the name it is offered under. */
const attachment = (body: string, contentType: string, fileName: string): Response =>
  new Response(body, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Content-Disposition': `attachment; filename="${fileName}"`,
    },
  })

export function handleExportTableCsv(c: Context, app: App) {
  return runHandlerEffect(c, answerFailures(c, exportResponse(c, app)))
}

/**
 * Gate, read and render an export, as one program. The read is the caller's
 * own (`readExportRows`): the table's read and `export` grants, the row rule,
 * the field permissions and the masks; a filter on a field she may not read is
 * refused before any row is read (which ROWS come back is one bit per request).
 */
const exportResponse = (c: Context, app: App) =>
  Effect.gen(function* () {
    const { session, tableName, userRole, userGroups } = getTableContext(c)
    const table = app.tables?.find((t) => t.name === tableName)
    if (table === undefined) return notFound(c)
    const { filter, format, visibleFields, organization } = parseExportQuery(c)
    const read = yield* readExportRows({
      c,
      app,
      table,
      // A page password opens the CSV download; the JSON one does not take it yet.
      reader: {
        session,
        userRole,
        userGroups,
        ...(format === 'json' ? {} : { unlockedReadPasswords: unlockedReadPasswordsOf(c, app) }),
      },
      filter,
      visibleFields,
      organization,
      overBound: exportParameterRefusal((parameter) => c.req.query(parameter)),
    })
    if (read instanceof Response) return read
    const date = new Date().toISOString().slice(0, 10)
    return format === 'json'
      ? attachment(jsonText(read), 'application/json; charset=utf-8', `${tableName}-${date}.json`)
      : attachment(csvText(read), CSV_CONTENT_TYPE, `${tableName}-${date}.csv`)
  })
