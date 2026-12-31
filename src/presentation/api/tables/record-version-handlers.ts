/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  labelRecordVersionProgram,
  readRecordVersionEntriesProgram,
  recordHistoryCallersProgram,
} from '@/application/use-cases/tables/activity-programs'
import {
  createGetRecordProgram,
  rawGetRecordProgram,
} from '@/application/use-cases/tables/read-record-programs'
import {
  labelRecordVersionRequestSchema,
  labelRecordVersionResponseSchema,
} from '@/domain/models/api/tables/label'
import { restoreRecordVersionResponseSchema } from '@/domain/models/api/tables/record-versions'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import {
  DELETED_VERSION_LABEL_REFUSAL,
  DELETED_VERSION_RESTORE_REFUSAL,
  inFieldOrder,
  isVersionAction,
  judgeVersionLabel,
  readsWholeByAny,
  RESTORED_FROM_KEY,
  versionChangeOf,
  versionValuesBefore,
} from '@/domain/models/app/tables/record-version-service'
import { findTableByIdOrName } from '@/domain/models/app/tables/table-lookup-service'
import { notFound, validationError } from '@/presentation/api/runtime/auth-helpers'
import { getSessionContext, getTableContext } from '@/presentation/api/runtime/context-helpers'
import { pageReaderLanguage } from '@/presentation/api/runtime/page-write-language'
import { resolveRequestBaseUrl } from '@/presentation/api/runtime/request-origin'
import { respondWith, runHandlerEffect, shapedJson } from '@/presentation/api/runtime/run-effect'
import { validatedBody } from '@/presentation/api/runtime/validate-request'
import { formatValidationError } from '@/presentation/api/tables/validation'
import { handleRouteError } from './error-handlers'
import { checkRecordReadGate } from './record-read-gate'
import { checkedUpdateValues, validateUpdateComputedFields } from './record-update-guards'
import { updateResponse } from './record-update-handler'
import { filterAllowedFieldsWithRole } from './record-update-permissions'
import { updateGates } from './record-write-gates'
import { guardForTable } from './row-level-guard'
import { readRuleAdmits } from './row-level-read-helpers'
import { maskUnreadableUniqueConflict } from './unique-conflict-mask'
import type { App, Table } from '@/domain/models/app'
import type { RequestServices } from '@/infrastructure/logging/request-effect'
import type { Context } from 'hono'

/** The 401 the history read answers a caller who has not signed in. */
const signInRequired = (c: Context) =>
  c.json({ success: false, message: 'Authentication required', code: 'UNAUTHORIZED' }, 401)

/**
 * Every 404 a version route answers is the missing-record body, whichever gate
 * refused: a hidden record, an entry of another record, an unknown entry, one
 * past retention, an unknown table, a record in the trash and a
 * caller who may read but not update the record alike (S1 anti-enumeration).
 */
export const asMissingRecord = (c: Context) => (response: Response) =>
  response.status === 404 ? notFound(c) : response

/** The request a version route serves, once its table is known. */
interface VersionRequest {
  readonly c: Context
  readonly app: App
  readonly table: Table
  readonly recordId: string
  readonly entryId: string
}

/**
 * Gate a version route as a restore is gated: the record's read gate, then the
 * update gates (the table's update grant and row rule) with no change yet, then
 * the record live (a record in the trash is a missing one). Answers the refusal,
 * or the record as it stands with the caller's row guard.
 */
const versionGate = (request: VersionRequest) =>
  Effect.gen(function* () {
    const { c, app, table, recordId } = request
    const { session, tableName, userRole, userGroups } = getTableContext(c)
    const readError = yield* checkRecordReadGate(c, app, table, recordId)
    if (readError) return { _tag: 'refused' as const, response: readError }
    const guard = yield* guardForTable(session, { userRole, userGroups }, table, app)
    const gateInput = { c, app, table, session, tableName, userRole, userGroups, recordId, guard }
    const updateError = yield* updateGates({ ...gateInput, change: {} })
    if (updateError) return { _tag: 'refused' as const, response: updateError }
    // effect-swallow: a row that cannot be read is answered as a missing one (S1).
    const current = yield* Effect.result(rawGetRecordProgram(session, tableName, recordId, app))
    if (current._tag === 'Failure' || !current.success) {
      return { _tag: 'refused' as const, response: notFound(c) }
    }
    return { _tag: 'admitted' as const, current: current.success, guard, gateInput }
  })

/** The history entries of the record, and the one the request names (`undefined`: none). */
const entryOf = (request: VersionRequest) =>
  Effect.gen(function* () {
    const { session, tableName } = getTableContext(request.c)
    const { recordId, entryId } = request
    const entries = yield* readRecordVersionEntriesProgram({ session, tableName, recordId })
    return { entries, entry: entries.find((candidate) => candidate.id === entryId) }
  })

/** What a restore wrote and left, beside the record it answers. */
interface RestoreReport {
  readonly restoredFrom: string
  readonly restoredFields: readonly string[]
  readonly skippedFields: readonly string[]
}

/** A restore that writes nothing: the record as a read of it answers, with the report. */
const unchangedRestoreAnswer = (
  request: VersionRequest,
  guard: Effect.Success<ReturnType<typeof guardForTable>>,
  report: RestoreReport
) => {
  const { c, app, table, recordId } = request
  const { session, tableName, userRole, userGroups } = getTableContext(c)
  return respondWith(
    c,
    Effect.map(
      createGetRecordProgram({
        ...{ session, tableName, app, userRole, userGroups, recordId, includeDeleted: false },
        ...{ origin: resolveRequestBaseUrl(c), admits: readRuleAdmits(guard, table) },
        pageLanguage: pageReaderLanguage(c, app),
      }),
      (record) => ({ ...record, ...report })
    ),
    restoreRecordVersionResponseSchema
  )
}

/**
 * The restore's change, judged as a `PATCH` with those values is: the fields
 * she reads whole and may write, the rest she may read listed as skipped. A
 * field she may not read whole is in neither list.
 */
const restoreChange = (
  request: VersionRequest,
  version: Readonly<Record<string, unknown>>,
  /** Who the record's history is read as: the restore reads the version as it shows it. */
  callers: Parameters<typeof readsWholeByAny>[2]
) => {
  const { c, app, entryId } = request
  const { session, tableName, userRole, userGroups } = getTableContext(c)
  return (current: Readonly<Record<string, unknown>>) => {
    const caller = { role: userRole, groups: userGroups }
    const readsWhole = readsWholeByAny(app, tableName, callers)
    const change = versionChangeOf({ app, tableName, readsWhole, version, current })
    const writer = { ...caller, signedOut: isGuestSession(session.userId) }
    const { allowedData, forbiddenFields } = filterAllowedFieldsWithRole(app, tableName, writer, {
      ...change.candidates,
    })
    const report: RestoreReport = {
      restoredFrom: entryId,
      restoredFields: inFieldOrder(app, tableName, Object.keys(allowedData)),
      skippedFields: inFieldOrder(app, tableName, [...change.neverWritten, ...forbiddenFields]),
    }
    return { allowedData, report }
  }
}

/** Write the restore's change through the update's own pipeline, and answer it. */
const writeRestore = (
  request: VersionRequest,
  admitted: Extract<Effect.Success<ReturnType<typeof versionGate>>, { _tag: 'admitted' }>,
  change: ReturnType<ReturnType<typeof restoreChange>>
) =>
  Effect.gen(function* () {
    const { c, app, table, recordId, entryId } = request
    const { session, tableName, userRole } = getTableContext(c)
    const { allowedData, report } = change
    // The row rule reads the change the restore will make, as an update's does.
    const gateError = yield* updateGates({ ...admitted.gateInput, change: allowedData })
    if (gateError) return gateError
    const computedError = validateUpdateComputedFields(table, allowedData, c)
    if (computedError) return computedError
    const checked = yield* checkedUpdateValues({
      ...{ c, app, tableName, userRole, fields: allowedData },
      recordIds: [recordId],
    })
    if (checked._tag === 'Failure') return formatValidationError(checked.failure, c)
    // The same update a `PATCH` runs: one transaction, its side effects after the
    // commit, a link checked against what she may read now, rich text cleaned.
    const response = yield* updateResponse({
      ...{ session, tableName, recordId, app, userRole, c },
      allowedData: checked.success,
      auditContext: { [RESTORED_FROM_KEY]: entryId },
      // A restore writes an earlier version: it never accepts a reviewed field's proposal.
      acceptsProposals: false,
      answer: (updated) =>
        shapedJson(
          c,
          { ...(updated as Record<string, unknown>), ...report },
          restoreRecordVersionResponseSchema
        ),
    })
    const write = { written: [allowedData], excludeIds: [recordId] }
    return yield* maskUnreadableUniqueConflict(c, app, write, response)
  })

/** `POST …/history/{entryId}/restore`, as one program. */
const restoreAnswer = (request: VersionRequest) =>
  Effect.gen(function* () {
    const { c, entryId } = request
    const admitted = yield* versionGate(request)
    if (admitted._tag === 'refused') return admitted.response
    const found = yield* Effect.result(entryOf(request))
    if (found._tag === 'Failure') return handleRouteError(c, found.failure)
    const { entries, entry } = found.success
    if (entry === undefined) return notFound(c)
    if (!isVersionAction(entry.action)) {
      const refusal = DELETED_VERSION_RESTORE_REFUSAL
      return validationError(c, [{ field: 'entryId', message: refusal }], refusal)
    }
    const { session, tableName, userRole, userGroups } = getTableContext(c)
    const callers = yield* recordHistoryCallersProgram({
      ...{ app: request.app, tableName, session, recordId: request.recordId },
      ...{ userRole, userGroups },
    })
    // Rebuilt backwards: the record as it stands, each later change undone.
    const version = versionValuesBefore(admitted.current, entries, entryId)
    const change = restoreChange(request, version, callers)(admitted.current)
    if (change.report.restoredFields.length === 0) {
      return yield* unchangedRestoreAnswer(request, admitted.guard, change.report)
    }
    return yield* writeRestore(request, admitted, change)
  })

/**
 * The `label` a request body sent: text, `null`, or (for a body that is no
 * JSON object holding one of those) `undefined`, which the name's judge refuses.
 */
const sentLabel = (c: Context) =>
  Effect.map(validatedBody(c, labelRecordVersionRequestSchema), (body) =>
    body.success ? body.data.label : undefined
  )

/** `PUT …/history/{entryId}/label`, as one program. */
const labelAnswer = (request: VersionRequest) =>
  Effect.gen(function* () {
    const { c, app, recordId, entryId } = request
    const admitted = yield* versionGate(request)
    if (admitted._tag === 'refused') return admitted.response
    const found = yield* Effect.result(entryOf(request))
    if (found._tag === 'Failure') return handleRouteError(c, found.failure)
    const { entry } = found.success
    if (entry === undefined) return notFound(c)
    if (!isVersionAction(entry.action)) {
      const refusal = DELETED_VERSION_LABEL_REFUSAL
      return validationError(c, [{ field: 'entryId', message: refusal }], refusal)
    }
    const verdict = judgeVersionLabel(yield* sentLabel(c))
    if (verdict._tag === 'refused') {
      return validationError(c, [{ field: 'label', message: verdict.message }], verdict.message)
    }
    const { session, tableName, userRole, userGroups } = getTableContext(c)
    const named = yield* Effect.result(
      labelRecordVersionProgram({
        ...{ session, tableName, recordId, entryId, label: verdict.label ?? null },
        ...{ app, userRole, userGroups },
      })
    )
    if (named._tag === 'Failure') return handleRouteError(c, named.failure)
    if (named.success === undefined) return notFound(c)
    return shapedJson(c, { entry: named.success }, labelRecordVersionResponseSchema)
  })

/** Run a version route: signed in first, then its table. */
const versionRoute = (
  c: Context,
  app: App,
  program: (request: VersionRequest) => Effect.Effect<Response, never, RequestServices>
) => {
  if (!getSessionContext(c)) return Promise.resolve(signInRequired(c))
  const table = findTableByIdOrName(app.tables, c.req.param('tableId')!)
  if (!table) return Promise.resolve(notFound(c))
  const request = {
    ...{ c, app, table },
    ...{ recordId: c.req.param('recordId')!, entryId: c.req.param('entryId')! },
  }
  return runHandlerEffect(c, Effect.map(program(request), asMissingRecord(c)))
}

/**
 * `POST /api/tables/{table}/records/{id}/history/{entryId}/restore`: write the
 * version an entry left back as one update of the fields the caller may read
 * whole and write.
 */
export const handleRestoreRecordVersion = (c: Context, app: App) =>
  versionRoute(c, app, restoreAnswer)

/** `PUT /api/tables/{table}/records/{id}/history/{entryId}/label`: name a version. */
export const handleLabelRecordVersion = (c: Context, app: App) => versionRoute(c, app, labelAnswer)
