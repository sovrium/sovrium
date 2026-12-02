/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `POST /api/tables/:tableId/records/:recordId/sheets/:field/operations` —
 * one batch of operations applied to a record's `sheet` field, the one road
 * its document is written by.
 *
 * Every reason the caller may not write the field answers the one 404 a
 * missing record answers (S1), before the body is read: a field that is not a
 * sheet or that the table does not declare, a field she may not read, one she
 * may read but not write, a record her row rules hide or that is not there.
 * A visitor who is not signed in is answered 401 by the tables middleware.
 *
 * Then the body is judged: more than 5000 operations is the
 * `sheet-max-operations` ceiling, a body of the wrong shape the request
 * schema's 400. The batch's own answers are the stored version (200), the
 * current version when it conflicts (409), a ceiling or an operation that
 * cannot apply (400), and 500 when the stored value does not read as a
 * document (nothing is stored over it). Every answer is shaped by its wire
 * contract, the 500 by `sanitizeError`.
 */

import { Effect } from 'effect'
import {
  applySheetOperations,
  type SheetBatchOutcome,
} from '@/application/use-cases/tables/sheet-operations-program'
import { NotFoundError } from '@/domain/errors'
import { validationErrorResponseSchema } from '@/domain/models/api/error'
import {
  sheetOperationsConflictSchema,
  sheetOperationsRequestSchema,
  sheetOperationsResponseSchema,
} from '@/domain/models/api/tables/operations'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { isFieldReadableByCaller } from '@/domain/models/app/tables/field-read-filter-service'
import {
  tooManyOperationsRefusal,
  type SheetBatchRefusal,
} from '@/domain/models/app/tables/fields/field-types/advanced/sheet-batch-service'
import { notFound } from '@/presentation/api/runtime/auth-helpers'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import { decodeOrValidationResponse } from '@/presentation/api/runtime/effect-validator'
import { decodeJsonBody } from '@/presentation/api/runtime/request-body'
import { resolveRequestBaseUrl } from '@/presentation/api/runtime/request-origin'
import { runHandlerEffect, shapedJson } from '@/presentation/api/runtime/run-effect'
import { handleRouteError } from './error-handlers'
import { isAuthorizationError } from './error-helpers'
import { filterAllowedFieldsWithRole } from './record-update-permissions'
import { updateGates } from './record-write-gates'
import { getLinkReader } from './relationship-rules'
import { guardForTable } from './row-level-guard'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/**
 * Whether the caller may write the sheet `field` of the record: every no is
 * the missing record's 404. A batch is a write of the field, so the field's
 * read and write rules, the table's update permission and the row rules all
 * apply, as they do to a record update naming it.
 */
const mayWriteSheet = (c: Context, app: App, field: string) =>
  Effect.gen(function* () {
    const { session, tableName, userRole, userGroups } = getTableContext(c)
    const table = app.tables?.find((candidate) => candidate.name === tableName)
    const column = table?.fields.find((candidate) => candidate.name === field)
    if (isGuestSession(session.userId) || column?.type !== 'sheet') return false
    const caller = { role: userRole, groups: userGroups }
    if (!isFieldReadableByCaller(app, tableName, caller, field)) return false
    const writer = { ...caller, signedOut: false }
    const change = { [field]: true }
    const { forbiddenFields } = filterAllowedFieldsWithRole(app, tableName, writer, change)
    if (forbiddenFields.length > 0) return false
    const guard = yield* guardForTable(session, { userRole, userGroups }, table, app)
    const recordId = c.req.param('recordId') ?? ''
    const gate = yield* updateGates({
      ...{ c, app, table, session, tableName, userRole, userGroups, recordId, guard, change },
    })
    return gate === undefined
  })

/** A batch refused whole: the validation envelope, its entry naming the field and the ceiling. */
const refusalResponse = (c: Context, field: string, refusal: SheetBatchRefusal): Response =>
  shapedJson(
    c,
    {
      success: false,
      code: 'VALIDATION_ERROR',
      message: refusal.message,
      errors: [
        {
          field,
          message: refusal.message,
          code: refusal.code,
        },
      ],
    },
    validationErrorResponseSchema,
    400
  )

/** What became of the batch, as the response its contract describes. */
const outcomeResponse = (c: Context, field: string, outcome: SheetBatchOutcome): Response => {
  switch (outcome.kind) {
    case 'stored':
      return shapedJson(
        c,
        { version: outcome.version, rebased: outcome.rebased, cells: outcome.cells },
        sheetOperationsResponseSchema,
        200
      )
    case 'conflict':
      return shapedJson(
        c,
        {
          success: false,
          code: 'CONFLICT',
          message: 'The sheet changed since the version this batch was made on',
          version: outcome.version,
        },
        sheetOperationsConflictSchema,
        409
      )
    case 'refused':
      return refusalResponse(c, field, outcome.refusal)
    case 'missing':
      return notFound(c)
    case 'unreadable':
      // The stored value is not a document: nothing is stored, and the caller is told no more.
      return handleRouteError(c, new Error('The stored sheet document could not be read'))
  }
}

/** The use-case's failure as the response the contract gives it. */
const failureResponse = (c: Context, error: unknown): Response =>
  error instanceof NotFoundError || isAuthorizationError(error)
    ? notFound(c)
    : handleRouteError(c, error)

/** The body's operation count, when it holds a list of them. */
const operationCountOf = (body: unknown): number => {
  const operations: unknown =
    typeof body === 'object' && body !== null ? Reflect.get(body, 'operations') : undefined
  return Array.isArray(operations) ? operations.length : 0
}

/** Apply the batch, once the caller may: judge the body, run it, answer the outcome. */
const operationsResponse = (c: Context, app: App, field: string) =>
  Effect.gen(function* () {
    if (!(yield* mayWriteSheet(c, app, field))) return notFound(c)
    // effect-promise: total -- `decodeJsonBody` never rejects: a body that is not JSON reads as none.
    const body = yield* Effect.promise(() => decodeJsonBody(c, sheetOperationsRequestSchema))
    const tooMany = tooManyOperationsRefusal(operationCountOf(body.raw))
    if (tooMany !== undefined) return refusalResponse(c, field, tooMany)
    const request = body.decoded.success
      ? body.decoded.data
      : decodeOrValidationResponse(c, sheetOperationsRequestSchema, body.raw, 'json')
    if (request instanceof Response) return request
    const { session, tableName, userRole, userGroups } = getTableContext(c)
    const program = applySheetOperations({
      ...{ session, app, tableName, userRole, userGroups, field, request },
      recordId: c.req.param('recordId') ?? '',
      linkReader: getLinkReader(c),
      origin: resolveRequestBaseUrl(c),
      forgetDerivedVariants: () => undefined,
    })
    return yield* Effect.match(program, {
      onFailure: (error) => failureResponse(c, error),
      onSuccess: (outcome) => outcomeResponse(c, field, outcome),
    })
  })

export function handleSheetOperations(c: Context, app: App): Promise<Response> {
  return runHandlerEffect(c, operationsResponse(c, app, c.req.param('field') ?? ''))
}
