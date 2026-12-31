/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { errorResponseSchema } from '@/domain/models/api/error'
import {
  batchCreateRecordsRequestSchema,
  batchDeleteRecordsRequestSchema,
  batchRestoreRecordsRequestSchema,
  batchUpdateRecordsRequestSchema,
  checkImportRequestSchema,
  checkImportResponseSchema,
  importColumnsRequestSchema,
  importColumnsResponseSchema,
  importRecordsRequestSchema,
  importRecordsResponseSchema,
  upsertRecordsRequestSchema,
} from '@/domain/models/api/tables/records'
import {
  batchCreateRecordsResponseSchema,
  batchDeleteRecordsResponseSchema,
  batchRestoreRecordsResponseSchema,
  batchUpdateRecordsResponseSchema,
  upsertRecordsResponseSchema,
} from '@/domain/models/api/tables/tables'
import { effectJsonBody, effectJsonResponse } from '@/presentation/api/openapi/route-fragments'
import { type ResourceGroupSpec, type RouteSpec } from '../openapi/route-spec'
import { loopRefusal, writeConflict } from './openapi-record'

/**
 * Batch record-operation routes — resource-scoped to `app.tables`. Each
 * configured table expands into a concrete copy of every route below, tagged
 * `Table: <name>`. The table id is baked into the concrete path, so
 * `request.params` omits it.
 */

const errorResponse = (description: string) => effectJsonResponse(errorResponseSchema, description)

const routes: readonly RouteSpec[] = [
  {
    method: 'post',
    pathTemplate: '/api/tables/{tableSlug}/records/batch',
    summary: 'Batch create records',
    description: 'Creates multiple records in a single request (up to 1000).',
    operationIdBase: 'batchCreateRecords',

    request: { body: effectJsonBody(batchCreateRecordsRequestSchema) },
    responses: {
      201: effectJsonResponse(batchCreateRecordsResponseSchema, 'Records created'),
      400: errorResponse('Validation error'),
      401: errorResponse('Unauthorized'),
      404: errorResponse('Table not found'),
      409: writeConflict,
    },
  },
  {
    method: 'patch',
    pathTemplate: '/api/tables/{tableSlug}/records/batch',
    summary: 'Batch update records',
    description: 'Updates multiple records in a single request (up to 100).',
    operationIdBase: 'batchUpdateRecords',

    request: { body: effectJsonBody(batchUpdateRecordsRequestSchema) },
    responses: {
      200: effectJsonResponse(batchUpdateRecordsResponseSchema, 'Records updated'),
      400: errorResponse('Validation error'),
      401: errorResponse('Unauthorized'),
      404: errorResponse('Table not found'),
      409: writeConflict,
    },
  },
  {
    method: 'delete',
    pathTemplate: '/api/tables/{tableSlug}/records/batch',
    summary: 'Batch delete records',
    description: 'Soft-deletes multiple records in a single request (up to 100).',
    operationIdBase: 'batchDeleteRecords',

    request: { body: effectJsonBody(batchDeleteRecordsRequestSchema) },
    responses: {
      200: effectJsonResponse(batchDeleteRecordsResponseSchema, 'Records deleted'),
      400: errorResponse('Validation error'),
      401: errorResponse('Unauthorized'),
      404: errorResponse('Table not found'),
      409: loopRefusal,
    },
  },
  {
    method: 'post',
    pathTemplate: '/api/tables/{tableSlug}/records/batch/restore',
    summary: 'Batch restore deleted records',
    description: 'Restores multiple soft-deleted records in a single request (up to 100).',
    operationIdBase: 'batchRestoreRecords',

    request: { body: effectJsonBody(batchRestoreRecordsRequestSchema) },
    responses: {
      200: effectJsonResponse(batchRestoreRecordsResponseSchema, 'Records restored'),
      400: errorResponse('Validation error'),
      401: errorResponse('Unauthorized'),
      404: errorResponse('Table not found'),
      409: writeConflict,
    },
  },
  {
    method: 'post',
    pathTemplate: '/api/tables/{tableSlug}/records/upsert',
    summary: 'Upsert records',
    description:
      'Creates or updates records based on merge fields. Existing records matching the merge fields are updated; new records are created.',
    operationIdBase: 'upsertRecords',

    request: { body: effectJsonBody(upsertRecordsRequestSchema) },
    responses: {
      200: effectJsonResponse(upsertRecordsResponseSchema, 'Records upserted'),
      400: errorResponse('Validation error'),
      401: errorResponse('Unauthorized'),
      404: errorResponse('Table not found'),
      409: writeConflict,
    },
  },
  {
    method: 'post',
    pathTemplate: '/api/tables/{tableSlug}/records/import',
    summary: 'Import records',
    description:
      "Imports one chunk of a CSV file (up to 100 rows): `create` every row, `skip` the rows whose `mergeOn` value a readable record already holds, `overwrite` the matching records, or `match` each row with the records already there: a new row is created, a recognised one fills the empty fields of its record when nothing differs, and nothing else changes (`outcomes` counts each). A text in a link field is read as the name of a record, then as its id: `links` says what each name tied to and which were added, `notes` what was not done as the row says. Fires the table's webhooks and record automations once per row, unless the table declares `import: { fireEvents: false }`.",
    operationIdBase: 'importRecords',

    request: { body: effectJsonBody(importRecordsRequestSchema) },
    responses: {
      200: effectJsonResponse(importRecordsResponseSchema, 'Rows imported'),
      400: errorResponse('Validation error'),
      401: errorResponse('Unauthorized'),
      404: errorResponse('Table not found'),
      409: loopRefusal,
    },
  },
  {
    method: 'post',
    pathTemplate: '/api/tables/{tableSlug}/records/import/check',
    summary: 'Check an import',
    description:
      'Says what importing a whole file (up to 50,000 rows) would do, and writes nothing: how many rows are new, already here, completed, kept or left out, what each name in a link field ties to, and what would not be done as a row says. `parts` lists the import calls to make, in order, so that a row is written after the ones it names. Judged as the caller: a record out of reach is neither found nor counted.',
    operationIdBase: 'checkImport',

    request: { body: effectJsonBody(checkImportRequestSchema) },
    responses: {
      200: effectJsonResponse(checkImportResponseSchema, 'What the import would do'),
      400: errorResponse('Validation error'),
      401: errorResponse('Unauthorized'),
      404: errorResponse('Table not found'),
    },
  },
  {
    method: 'post',
    pathTemplate: '/api/tables/{tableSlug}/records/import/columns',
    summary: 'Match the columns of a file',
    description:
      "Says which field each column of a file fills, from its name alone, and writes nothing: a field's name or label in any language of the app, then the words the app's `import.yaml` lists for it, then a word the two names share. Several columns put together in one text field each carry their `place`. Names only the fields the caller may fill. `options` gives the words the app lists for the options of the choice fields filled.",
    operationIdBase: 'matchImportColumns',

    request: { body: effectJsonBody(importColumnsRequestSchema) },
    responses: {
      200: effectJsonResponse(importColumnsResponseSchema, 'The field of each column'),
      400: errorResponse('Validation error'),
      401: errorResponse('Unauthorized'),
      404: errorResponse('Table not found'),
    },
  },
]

/** Batch record-operation route group — resource-scoped to the configured tables. */
export const batchGroupSpec: ResourceGroupSpec = {
  tagPrefix: 'Table',
  genericTag: 'Records',
  genericTagDescription: 'Record CRUD, comments, and history endpoints',
  collection: (app) => app.tables ?? [],
  resourcePlaceholder: '{tableSlug}',
  genericPlaceholder: '{tableId}',
  genericParamName: 'tableId',
  routes,
}
