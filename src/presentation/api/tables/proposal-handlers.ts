/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `POST /api/tables/:tableId/proposals` and `POST .../proposals/dismiss`: a
 * person asks the model for proposals on records that already exist, for an AI
 * field declared `review: true`, or dismisses the ones waiting. Accepting one
 * is the ordinary record update; there is no route for it.
 *
 * Order, every check before any model call: 401 without a session (the
 * `/api/tables/*` gate); 400 for a body the contract refuses (no record, more
 * than 100, another shape); 404 for a field that is not reviewed, a field she
 * may not read or one of whose sources she may not read, a field she may not
 * write, and any named record she may not update (the table's update grant,
 * its row rules, her list of the table): never 403, and never a hint of
 * whether a record exists. Then 503 when asking with no AI provider. Asking
 * answers 202 with how many proposals were asked for; dismissing 200 with how
 * many ended.
 */

import { Effect } from 'effect'
import { AiService } from '@/application/ports/services/ai-service'
import {
  askForProposals,
  dismissProposals,
  resolveProposalRecords,
} from '@/application/use-cases/ai/review-proposals'
import { withRowGrants } from '@/application/use-cases/tables/permissions/record-write-reach'
import { ApiErrorCode } from '@/domain/models/api/error'
import {
  proposalsDismissedResponseSchema,
  proposalsRequestedResponseSchema,
  proposalsRequestSchema,
} from '@/domain/models/api/tables/proposals'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { mayReadProposal, reviewedFieldOf } from '@/domain/models/app/tables/ai-review-service'
import { errorBody, notFound } from '@/presentation/api/runtime/auth-helpers'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import { validateFieldWritePermissions } from '@/presentation/api/runtime/field-permission-validator'
import { answerFailures, runHandlerEffect, shapedJson } from '@/presentation/api/runtime/run-effect'
import { validateRequest } from '@/presentation/api/runtime/validate-request'
import { firstNonKeyBatchId } from './batch-record-ids'
import { updateGates } from './record-write-gates'
import { guardForTable } from './row-level-guard'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/**
 * Whether the caller may ask for, accept and dismiss the field's proposals:
 * the field is reviewed, she may read it and every source, and write it.
 */
const mayReviewField = (c: Context, app: App, fieldName: string): boolean => {
  const { session, tableName, userRole, userGroups } = getTableContext(c)
  if (isGuestSession(session.userId)) return false
  if (reviewedFieldOf(app, tableName, fieldName) === undefined) return false
  if (!mayReadProposal(app, tableName, { role: userRole, groups: userGroups }, fieldName)) {
    return false
  }
  const writer = { role: userRole, groups: userGroups, signedOut: false }
  return validateFieldWritePermissions(app, tableName, writer, { [fieldName]: null }).length === 0
}

/**
 * The first refusal among the named records: each must be one she may update
 * (the table's update grant, its row rules, her list of the table). The
 * change judged is none: asking or dismissing writes no value of the record.
 */
const firstRecordRefusal = (c: Context, app: App, recordIds: readonly string[]) =>
  Effect.gen(function* () {
    const { session, tableName, userRole, userGroups } = getTableContext(c)
    const table = app.tables?.find((candidate) => candidate.name === tableName)
    const caller = yield* guardForTable(session, { userRole, userGroups }, table, app)
    const guard = table && caller && (yield* withRowGrants(table, caller, session.userId))
    const refusals = yield* Effect.forEach(recordIds, (recordId) =>
      updateGates({
        ...{ c, app, table, session, tableName, userRole, userGroups, recordId, guard },
        change: {},
      })
    )
    return refusals.find((refusal) => refusal !== undefined)
  })

/**
 * The named records as the rows they are, after every gate: each id a key of
 * the table could hold, each matching a live row (one bound query), each row
 * one she may update. `undefined` for any miss, which answers 404 whole,
 * before any model call; otherwise each row once, by its own id.
 */
const gatedRecords = (c: Context, app: App, recordIds: readonly (string | number)[]) =>
  Effect.gen(function* () {
    const { tableName } = getTableContext(c)
    const table = app.tables?.find((candidate) => candidate.name === tableName)
    const named = recordIds.map(String)
    if (firstNonKeyBatchId(app, table, named) !== undefined) return undefined
    const rows = yield* resolveProposalRecords(tableName, named)
    if (rows === undefined) return undefined
    return (yield* firstRecordRefusal(c, app, rows)) === undefined ? rows : undefined
  })

/** The 503 of asking while no AI provider is configured. */
const providerMissing = (c: Context): Response =>
  c.json(
    errorBody({
      error: 'AI provider not configured — no proposal can be computed.',
      code: ApiErrorCode.SERVICE_UNAVAILABLE,
    }),
    503
  )

export async function handleAskProposals(c: Context, app: App): Promise<Response> {
  // A visitor who is not signed in may review nothing: answered as an unknown table, before the body.
  if (isGuestSession(getTableContext(c).session.userId)) return notFound(c)
  const body = await validateRequest(c, proposalsRequestSchema)
  if (!body.success) return body.response
  const { session, tableName } = getTableContext(c)
  const program = Effect.gen(function* () {
    if (!mayReviewField(c, app, body.data.field)) return notFound(c)
    const recordIds = yield* gatedRecords(c, app, body.data.recordIds)
    if (recordIds === undefined) return notFound(c)
    if (!(yield* AiService).isConfigured()) return providerMissing(c)
    const target = { app, tableName, fieldName: body.data.field, recordIds }
    const requested = yield* askForProposals(target, session.userId)
    return shapedJson(c, { requested }, proposalsRequestedResponseSchema, 202)
  })
  return runHandlerEffect(c, answerFailures(c, program))
}

export async function handleDismissProposals(c: Context, app: App): Promise<Response> {
  // A visitor who is not signed in may review nothing: answered as an unknown table, before the body.
  if (isGuestSession(getTableContext(c).session.userId)) return notFound(c)
  const body = await validateRequest(c, proposalsRequestSchema)
  if (!body.success) return body.response
  const { tableName } = getTableContext(c)
  const program = Effect.gen(function* () {
    if (!mayReviewField(c, app, body.data.field)) return notFound(c)
    const recordIds = yield* gatedRecords(c, app, body.data.recordIds)
    if (recordIds === undefined) return notFound(c)
    const target = { app, tableName, fieldName: body.data.field, recordIds }
    const dismissed = yield* dismissProposals(target)
    return shapedJson(c, { dismissed }, proposalsDismissedResponseSchema)
  })
  return runHandlerEffect(c, answerFailures(c, program))
}
