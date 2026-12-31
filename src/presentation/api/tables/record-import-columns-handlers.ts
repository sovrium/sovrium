/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `POST /api/tables/:tableId/records/import/columns` — which field each column
 * of a file fills, before its rows are read.
 *
 * It takes the names of the columns, writes nothing and announces nothing. It
 * takes the grant its import takes, and names no field the caller may not fill.
 */

import { Effect } from 'effect'
import { proposeColumns } from '@/application/use-cases/tables/import/propose-columns'
import {
  importColumnsRequestSchema,
  importColumnsResponseSchema,
} from '@/domain/models/api/tables/records'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import {
  answerFailures,
  respondWith,
  runHandlerEffect,
} from '@/presentation/api/runtime/run-effect'
import { validateRequest } from '@/presentation/api/runtime/validate-request'
import { checkViewerPermission } from './batch-permission-helpers'
import { refuseImportLookup } from './batch-write-guards'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

const columnsResponse = (c: Context, app: App, columns: readonly string[]) =>
  Effect.gen(function* () {
    const refusal = yield* refuseImportLookup(c, app, undefined)
    if (refusal) return refusal
    const { tableName, userRole, userGroups } = getTableContext(c)
    const caller = { role: userRole, groups: userGroups }
    const program = proposeColumns(app, { tableName, columns, caller })
    return yield* respondWith(c, program, importColumnsResponseSchema)
  })

/** The columns route's handler. */
export const importColumnsRoute = (app: App) => async (c: Context) => {
  // A viewer the table does not name in its create grant is refused before validation.
  const viewerCheck = checkViewerPermission(c, app, ['create'])
  if (viewerCheck) return viewerCheck
  const result = await validateRequest(c, importColumnsRequestSchema)
  if (!result.success) return result.response
  return runHandlerEffect(c, answerFailures(c, columnsResponse(c, app, result.data.columns)))
}
