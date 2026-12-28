/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { namedByPerson } from '@/application/use-cases/buckets/files-named-by'
import { removingFilesOfRefusedWrite } from '@/application/use-cases/buckets/remove-files-of-stopped-write'
import {
  batchDeleteWithSideEffects,
  batchUpdateWithSideEffects,
} from '@/application/use-cases/tables/record-batch-orchestration'
import { recordWriteRequester } from '@/application/use-cases/tables/record-create-orchestration'
import { buildEffectiveRoles } from '@/application/use-cases/tables/user-groups'
import { parseJsonOr } from '@/domain/kernel/format/json-text'
import { isSafeRedirectPath } from '@/domain/kernel/url/redirect-safety'
import { successResponseSchema } from '@/domain/models/api/common'
import { MAX_RECORDS_PER_BATCH_CHANGE } from '@/domain/models/api/tables/records'
import {
  hasDeletePermissionForRoles,
  hasUpdatePermissionForRoles,
} from '@/domain/models/app/auth/permission-evaluator-service'
import { inWriteLanguage } from '@/domain/models/app/tables/translatable-write-service'
import { notFound } from '@/presentation/api/runtime/auth-helpers'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import { pageWriteLanguage } from '@/presentation/api/runtime/page-write-language'
import { withFormBody, type FormBody } from '@/presentation/api/runtime/request-body'
import {
  answerFailures,
  respondWith,
  runHandlerEffect,
} from '@/presentation/api/runtime/run-effect'
import { formatValidationError } from '@/presentation/api/tables/validation'
import { refuseUnlistedBatchIds } from './batch-record-ids'
import { refuseEngineKeptColumns } from './engine-column-guard'
import { getLinkReader } from './link-reader'
import { callerUnlistedRows } from './readable-table-gate'
import {
  checkedUpdateValues,
  validateUpdateForbiddenFields,
  validateUpdateComputedFields,
} from './record-update-guards'
import { filterAllowedFieldsWithRole } from './record-update-permissions'
import { enforceBulkMutationGate, guardForTable, passesTableRoleGate } from './row-level-guard'
import { maskUnreadableUniqueConflict, updatedWrite } from './unique-conflict-mask'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/**
 * Parse JSON from a form field, returning empty array/object on failure.
 */
function parseJsonField<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string') return fallback
  return parseJsonOr(value, fallback) as T
}

/**
 * A bulk change takes at most as many records as the batch update and delete
 * take, counted as sent, and is refused whole before any record is read or
 * locked. A caller the table refuses the change still gets its 404 first,
 * whatever the count; a table without row-level rules refused her already.
 */
const refuseOverBatchCeiling = (input: {
  readonly c: Context
  readonly ids: readonly unknown[]
  readonly table: Parameters<typeof passesTableRoleGate>[0]
  readonly guard: Parameters<typeof passesTableRoleGate>[2] | undefined
  readonly op: 'write' | 'delete'
}): Response | undefined => {
  const { c, ids, table, guard, op } = input
  if (ids.length <= MAX_RECORDS_PER_BATCH_CHANGE) return undefined
  if (guard && !passesTableRoleGate(table, op, guard)) return notFound(c)
  const message = `Maximum ${MAX_RECORDS_PER_BATCH_CHANGE} records per batch`
  return c.json({ success: false, message, code: 'BAD_REQUEST' }, 400)
}

/**
 * The row gates of a bulk delete: under row-level rules, every id must
 * individually satisfy the read and delete predicates (atomic-fail on any
 * miss, so a partial success says nothing); then an id the caller's list of
 * the table does not admit is refused as a missing id is.
 */
const refuseBulkDeleteRows = (
  input: Omit<Parameters<typeof enforceBulkMutationGate>[0], 'guard' | 'op'> & {
    readonly app: App
    readonly guard: Parameters<typeof enforceBulkMutationGate>[0]['guard'] | undefined
  }
) =>
  Effect.gen(function* () {
    const { app, guard, ...rows } = input
    const ruleError = guard
      ? yield* enforceBulkMutationGate({ ...rows, guard, op: 'delete' })
      : undefined
    return ruleError ?? (yield* refuseUnlistedBatchIds(rows.c, app, rows.ids))
  })

/**
 * Handle form-based bulk DELETE with redirect.
 *
 * Accepts POST with form body containing:
 * - _ids: JSON array of record IDs
 * - _redirect: path to redirect after operation
 *
 * Uses synchronous navigation to ensure DB writes complete before
 * the browser proceeds (eliminates race conditions in E2E tests).
 */
export function handleFormBulkDelete(c: Context, app: App) {
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      withFormBody(c, (body) => formBulkDeleteResponse(c, app, body))
    )
  )
}

/** Gate, delete and redirect a form's bulk delete, as one program. */
const formBulkDeleteResponse = (c: Context, app: App, body: FormBody) =>
  Effect.gen(function* () {
    const { session, tableName, userRole, userGroups } = getTableContext(c)

    const table = app.tables?.find((t) => t.name === tableName)
    const guard = yield* guardForTable(session, { userRole, userGroups }, table, app)

    // Effective roles, not a bare role: the guarded branch below evaluates
    // `guard.effectiveRoles`, while this unguarded branch used a bare `userRole`
    // that no `group:<name>` permission entry could ever match. A refusal is the
    // 404 the single-record delete answers (S1): never a 403 confirming the
    // table holds records the caller may not remove.
    if (
      !guard &&
      !hasDeletePermissionForRoles(table, buildEffectiveRoles(userRole, userGroups), app)
    ) {
      return notFound(c)
    }

    const ids = parseJsonField<readonly string[]>(body['_ids'], [])
    const redirectPath = typeof body['_redirect'] === 'string' ? body['_redirect'] : undefined

    if (ids.length === 0) {
      return c.json({ success: false, message: 'No records specified', code: 'BAD_REQUEST' }, 400)
    }
    const overCeiling = refuseOverBatchCeiling({ c, ids, table, guard, op: 'delete' })
    if (overCeiling) return overCeiling

    // Z-3 row-level scoping, then the caller's list of the table.
    const gateError = yield* refuseBulkDeleteRows({ c, app, table, session, tableName, ids, guard })
    if (gateError) return gateError

    // A refused delete answers what the batch delete answers, never the page's success.
    const deleted = yield* respondWith(
      c,
      batchDeleteWithSideEffects({
        ...{ session, tableName, app, ids, permanent: false },
        requester: recordWriteRequester(session.userId, userRole),
        userGroups,
      })
    )
    if (!deleted.ok) return deleted

    // The path arrives in the request body, so it is only honoured once proven
    // same-origin — otherwise it is an open redirect off this site.
    if (isSafeRedirectPath(redirectPath)) {
      return c.redirect(redirectPath, 302)
    }

    return yield* respondWith(c, Effect.succeed({ success: true }), successResponseSchema)
  })

/** A bulk update's refusal, or the field map it writes. */
type BulkUpdateResolution =
  { readonly refusal: Response } | { readonly fields: Record<string, unknown> }

const refusedUpdate = (refusal: Response): BulkUpdateResolution => ({ refusal })

/**
 * Run every per-FIELD and per-VALUE update rule the single-record JSON verb
 * runs (`updateRecordAnswer`, record-write-handlers.ts) over the field
 * map a bulk-update would apply, in the same order: engine-managed readonly
 * columns, then field-level write permissions, then per-value rules. A
 * `rich-text` value is cleaned by the batch update itself.
 *
 * Returns the refusal `Response` for the first violated rule, or the field map
 * to write. This is why the bulk verb needs it at all: `batchUpdateRecords`
 * builds `UPDATE <table> SET <every supplied key>` from the parsed blob
 * verbatim, so without these rules a caller could write a column their role
 * cannot write — across every row they can address — and be told it succeeded.
 *
 * Every rule runs BEFORE the write, so the refusal is atomic: a payload mixing
 * a permitted column with a refused one writes NEITHER, on any targeted row. A
 * partially-applied bulk write is not an admissible outcome — silently dropping
 * the refused key across N rows would report success for a write that did not
 * happen.
 *
 * Only the columns the payload SUPPLIES are inspected, which is what keeps a
 * legitimate bulk write working: a column absent from `_data` is neither
 * validated nor written, and a column carrying no explicit `permissions.fields`
 * `write` entry stays writable to a caller who may read it.
 */
const resolveBulkUpdateFields = (input: {
  readonly c: Context
  readonly app: App
  readonly tableName: string
  readonly userRole: string
  readonly data: Record<string, unknown>
  /** The records the update lands on: a file every one of them holds is no new reference. */
  readonly ids: readonly string[]
}) =>
  Effect.gen(function* () {
    const { c, app, tableName, userRole, data, ids } = input

    const readonlyError = refuseEngineKeptColumns(c, app, [data], 'update')
    if (readonlyError) return refusedUpdate(readonlyError)

    // A key the table does not declare is answered as the records API answers
    // it: as a field she may not write (below), or — to a caller who may read or
    // write every field — the create road's 400 naming it (`checkedUpdateValues`).

    const { allowedData, forbiddenFields } = filterAllowedFieldsWithRole(
      app,
      tableName,
      { role: userRole, groups: getTableContext(c).userGroups },
      data
    )
    // S1 anti-enumeration: a field the role cannot write refuses the whole
    // request with 404 rather than dropping the key, so the field-permission
    // boundary stays undiscoverable — the contract the JSON verb pins.
    const forbiddenError = validateUpdateForbiddenFields(forbiddenFields, c)
    if (forbiddenError) return refusedUpdate(forbiddenError)

    const checked = yield* checkedUpdateValues({
      ...{ c, app, tableName, userRole },
      fields: allowedData,
      recordIds: ids.map(String),
    })
    if (checked._tag === 'Failure') return refusedUpdate(formatValidationError(checked.failure, c))

    // A `rich-text` value is cleaned by the batch update itself, on every road a
    // record is written through (`record-write-values.ts`).
    const resolved: BulkUpdateResolution = { fields: checked.success }
    return resolved
  })

/**
 * The bulk-update REQUEST gates, in order: the table-level update permission
 * (404), the empty-target and record-count checks (400), the per-field and per-value rules, then
 * the Z-3 row-level gate over every targeted id (404) — which reads each row as
 * it will be written, so it runs on the resolved field map — and last the
 * computed-field refusal (400), so it names a column only to a caller both gates
 * admitted. Returns the refusal
 * `Response`, or the field map to write.
 *
 * Extracted for the same reason `resolveFormUpdateAuth` is on the single-record
 * form verb (record-write-handlers.ts) — it keeps the handler within the
 * per-function size limits now that the field and value rules run there too.
 * Each check's behaviour AND its position relative to the others is unchanged
 * from when they sat inline, so no request changes status as a result of the
 * extraction.
 */
const resolveBulkUpdateGates = (input: {
  readonly c: Context
  readonly app: App
  readonly session: ReturnType<typeof getTableContext>['session']
  readonly tableName: string
  readonly userRole: string
  /** Group names the caller belongs to (un-prefixed) — group-aware RBAC. */
  readonly userGroups: readonly string[]
  readonly ids: readonly string[]
  /** The parsed `_data` blob. */
  readonly data: Record<string, unknown>
}) =>
  Effect.gen(function* () {
    const { c, app, session, tableName, userRole, userGroups, ids, data } = input

    const table = app.tables?.find((t) => t.name === tableName)
    const guard = yield* guardForTable(session, { userRole, userGroups }, table, app)

    // Effective roles, not a bare role — same contract, and the same 404, as the
    // bulk-delete gate above.
    if (
      !guard &&
      !hasUpdatePermissionForRoles(table, buildEffectiveRoles(userRole, userGroups), app)
    ) {
      return refusedUpdate(notFound(c))
    }

    if (ids.length === 0) {
      return refusedUpdate(
        c.json({ success: false, message: 'No records specified', code: 'BAD_REQUEST' }, 400)
      )
    }
    const overCeiling = refuseOverBatchCeiling({ c, ids, table, guard, op: 'write' })
    if (overCeiling) return refusedUpdate(overCeiling)

    // Per-FIELD and per-VALUE rules, after the table-level gate so an
    // unauthorized caller is refused before learning anything about the payload.
    const resolved = yield* resolveBulkUpdateFields({ c, app, tableName, userRole, data, ids })
    if ('refusal' in resolved) return resolved

    // Z-3: row-level scoping — every id must individually satisfy the read and
    // write predicates, each row checked as it stands AND as it will be written
    // (the resolved field map). Atomic-fail on any miss.
    const rowError = guard
      ? yield* enforceBulkMutationGate({
          c,
          table,
          session,
          tableName,
          ids,
          guard,
          op: 'write',
          changes: new Map(ids.map((id) => [String(id), resolved.fields])),
        })
      : undefined
    // A computed field she may write is refused for every row, after both gates:
    // a caller who may not update the rows learns no column name from it.
    const refusal = rowError ?? validateUpdateComputedFields(table, resolved.fields, c)
    return refusal ? refusedUpdate(refusal) : resolved
  })

/**
 * Handle form-based bulk UPDATE with redirect.
 *
 * Accepts POST with form body containing:
 * - _ids: JSON array of record IDs
 * - _data: JSON object of field values to apply
 * - _redirect: path to redirect after operation
 *
 * Uses synchronous navigation to ensure DB writes complete before
 * the browser proceeds (eliminates race conditions in E2E tests).
 */
export function handleFormBulkUpdate(c: Context, app: App) {
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      // An inline attachment stored for an update that wrote nothing is removed.
      removingFilesOfRefusedWrite(withFormBody(c, (body) => formBulkUpdateResponse(c, app, body)))
    )
  )
}

/** Gate, update and redirect a form's bulk update, as one program. */
const formBulkUpdateResponse = (c: Context, app: App, body: FormBody) =>
  Effect.gen(function* () {
    const { session, tableName, userRole, userGroups } = getTableContext(c)

    const ids = parseJsonField<readonly string[]>(body['_ids'], [])
    // A plain string fills the language of the page the action was run from.
    const posted = parseJsonField<Record<string, unknown>>(body['_data'], {})
    const data = { ...inWriteLanguage(app, tableName, posted, pageWriteLanguage(c, app)) }
    const redirectPath = typeof body['_redirect'] === 'string' ? body['_redirect'] : undefined

    const resolved = yield* resolveBulkUpdateGates({
      c,
      app,
      session,
      tableName,
      userRole,
      userGroups,
      ids,
      data,
    })
    if ('refusal' in resolved) return resolved.refusal

    // An id her list of the table does not admit is skipped, as a missing id is.
    const unlisted = new Set(yield* callerUnlistedRows(c, app, ids))
    const recordsData = ids
      .filter((id) => !unlisted.has(String(id)))
      .map((id) => ({ id, fields: resolved.fields }))

    // The batch update the records API runs, side effects included: a column the
    // user wrote by hand is no longer reported as a failed computed fallback.
    // A refused update answers what the batch update answers for the same change —
    // a taken unique value included — never the page's success or its redirect.
    const updated = yield* respondWith(
      c,
      batchUpdateWithSideEffects({
        ...{ session, tableName, app, linkReader: getLinkReader(c) },
        ...{ records: recordsData, returnRecords: false },
        filesNamedBy: namedByPerson(session.userId, userRole),
        requester: recordWriteRequester(session.userId, userRole),
        userGroups,
      })
    )
    if (!updated.ok) {
      return yield* maskUnreadableUniqueConflict(c, app, updatedWrite(recordsData), updated)
    }

    // The path arrives in the request body, so it is only honoured once proven
    // same-origin — otherwise it is an open redirect off this site.
    if (isSafeRedirectPath(redirectPath)) {
      return c.redirect(redirectPath, 302)
    }

    return yield* respondWith(c, Effect.succeed({ success: true }), successResponseSchema)
  })
