/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `POST /api/tables/:tableId/records/import/check` — what the import of a
 * whole file would do, before it is made.
 *
 * It writes nothing. It answers, as the person importing: how many rows are
 * new, already here, completed, kept or left out; what each name in the place
 * of a link ties to; what will not be done as the file says; and the calls to
 * make, so that the verdict is one for the whole file whatever parts it is
 * sent in. A record she may not read is not there: neither found nor counted.
 *
 * It takes the grant its import takes: a caller who may not create in the
 * table is answered as the import answers her, before anything is looked up.
 * Rows naming a field no file can fill are refused as the import refuses them.
 */

import { Effect } from 'effect'
import { checkImport } from '@/application/use-cases/tables/import/plan-import'
import {
  checkImportRequestSchema,
  checkImportResponseSchema,
} from '@/domain/models/api/tables/records'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import { pageReaderLanguage } from '@/presentation/api/runtime/page-write-language'
import {
  answerFailures,
  respondWith,
  runHandlerEffect,
} from '@/presentation/api/runtime/run-effect'
import { validateRequest } from '@/presentation/api/runtime/validate-request'
import { checkViewerPermission } from './batch-permission-helpers'
import { refuseImportLookup } from './batch-write-guards'
import { refuseUnfillableFields } from './import-field-guard'
import { getLinkReader } from './link-reader'
import type { CheckImportRequest } from '@/domain/models/api/tables/record-import'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

const checkResponse = (c: Context, app: App, request: CheckImportRequest) =>
  Effect.gen(function* () {
    const { records, strategy, mergeOn } = request
    const refusal =
      (yield* refuseImportLookup(c, app, mergeOn)) ?? refuseUnfillableFields(c, app, request)
    if (refusal) return refusal
    const context = {
      ...{ app, tableName: getTableContext(c).tableName, reader: getLinkReader(c) },
      pageLanguage: pageReaderLanguage(c, app),
    }
    const rows = records.map((record) => record.fields)
    const program = checkImport(context, { rows, strategy, mergeOn })
    return yield* respondWith(c, program, checkImportResponseSchema)
  })

async function handleCheckImport(c: Context, app: App) {
  // A viewer the table does not name in its create grant is refused before validation.
  const viewerCheck = checkViewerPermission(c, app, ['create'])
  if (viewerCheck) return viewerCheck
  const result = await validateRequest(c, checkImportRequestSchema)
  if (!result.success) return result.response
  return runHandlerEffect(c, answerFailures(c, checkResponse(c, app, result.data)))
}

/** The check route's handler: records as JSON, a part of a file at a time. */
export const checkImportRoute = (app: App) => (c: Context) => handleCheckImport(c, app)
