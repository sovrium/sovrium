/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { judgeTableGrant } from '@/application/use-cases/tables/permissions/authorize-record-verbs'
import { rawGetRecordProgram } from '@/application/use-cases/tables/read-record-programs'
import { unchangedRecordResponseSchema } from '@/domain/models/api/tables/tables'
import { filterReadableFields } from '@/domain/models/app/tables/field-read-filter-service'
import { transformRecord } from '@/domain/models/app/tables/record-transformer-service'
import { notFound } from '@/presentation/api/runtime/auth-helpers'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import { validateFieldWritePermissions } from '@/presentation/api/runtime/field-permission-validator'
import { shapedJson } from '@/presentation/api/runtime/run-effect'
import { handleRouteError } from './error-handlers'
import type { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'
import type { FieldWriter } from '@/domain/models/app/tables/field-write-permission-service'
import type { Context } from 'hono'

/**
 * Names omitted from the `forbiddenFields` list reported back to the caller, so
 * an error response never enumerates an internal column name. This is the set's
 * ONLY remaining role — it must NOT be used to strip fields from a write. Doing
 * so dropped the column silently while still returning 201/200, which is data
 * loss rather than protection; genuinely readonly fields are rejected loudly and
 * by TYPE in `validateEngineKeptColumns` / `validateReadonlyComputedFields`.
 */
const SYSTEM_PROTECTED_FIELDS = new Set(['user_id'])

/**
 * The table-level update verdict (`judgeTableGrant`) for a table without
 * row-level rules, mapped to the 404 on refusal.
 *
 * Takes the caller's EFFECTIVE ROLES — their global role plus a `group:<name>`
 * entry per membership — not a bare role, and evaluates them
 * most-permissive-wins. A bare role can never match a `group:` entry, because
 * that overlay exists only in the effective-role set `buildEffectiveRoles`
 * produces; passing one left every `group:` update grant silently inert while
 * the sibling create gate honoured it.
 */
export function checkTableUpdatePermissionWithRole(
  app: App,
  tableName: string,
  effectiveRoles: readonly string[],
  c: Context
): { allowed: true } | { allowed: false; response: Response } {
  const table = app.tables?.find((t) => t.name === tableName)
  const caller = { effectiveRoles, allTables: app, signedOut: false }
  // S1 anti-enumeration: every refusal is the plain 404, whichever role asked.
  return judgeTableGrant(table, 'write', caller)._tag === 'Allowed'
    ? { allowed: true }
    : { allowed: false, response: notFound(c) }
}

/**
 * Filter update data to only include fields user has permission to modify (using pre-fetched role from middleware)
 */
export function filterAllowedFieldsWithRole(
  app: App,
  tableName: string,
  writer: FieldWriter,
  data: Record<string, unknown>
): {
  allowedData: Record<string, unknown>
  forbiddenFields: readonly string[]
} {
  const forbiddenFields = validateFieldWritePermissions(app, tableName, writer, data)

  // Filter out forbidden fields only. `SYSTEM_PROTECTED_FIELDS` is deliberately
  // NOT applied here: stripping a name-matched column from the write silently
  // dropped it while the PATCH still reported 200. The set's remaining, valid
  // purpose is 403/404-suppression in `handleNoAllowedFields` below.
  const forbidden = new Set(forbiddenFields)
  const allowedData = Object.fromEntries(
    Object.entries(data).filter(([fieldName]) => !forbidden.has(fieldName))
  )

  return { allowedData, forbiddenFields }
}

/**
 * Answer an update left with no field to write once the forbidden ones were
 * filtered out.
 */
export const noAllowedFieldsResponse = (config: {
  readonly recordId: string
  readonly forbiddenFields: readonly string[]
  readonly app: App
  readonly c: Context
}): Effect.Effect<Response, never, TableRepository | OrganizationBoundary> => {
  const { recordId, forbiddenFields, app, c } = config
  // Both callers derive these from the same `getTableContext(c)`, so reading
  // them here keeps the caller-supplied set down to what is genuinely local.
  const { session, tableName, userRole, userGroups } = getTableContext(c)
  // Filter out system-protected fields from forbidden list
  const attemptedForbiddenFields = forbiddenFields.filter(
    (field) => !SYSTEM_PROTECTED_FIELDS.has(field)
  )

  // S1 anti-enumeration: forbidden-field attempts return 404 (not 403) so
  // the field-permission boundary is not discoverable. The attempted field
  // names are intentionally omitted from the response envelope.
  if (attemptedForbiddenFields.length > 0) {
    return Effect.succeed(
      c.json(
        {
          success: false,
          error: 'Not Found',
          message: 'Resource not found',
          code: 'NOT_FOUND',
        },
        404
      )
    )
  }

  // If only system-protected fields were filtered, return unchanged record
  return Effect.match(rawGetRecordProgram(session, tableName, recordId), {
    onFailure: (error) => handleRouteError(c, error),
    onSuccess: (record) => {
      if (!record) return notFound(c)
      // This is the ONLY PATCH branch that emits the `{ record }` envelope, so
      // it must not serve `rawGetRecordProgram`'s output verbatim — a program
      // that receives neither `app` nor `userRole` and so structurally cannot
      // filter. A PATCH whose body reduces to exactly the system-protected
      // `user_id` clears the 404 guard above and would echo every
      // read-restricted column on the row. Route it through the same canonical
      // filter every other record-bearing response uses.
      const caller = { role: userRole, groups: userGroups }
      const readable = filterReadableFields({ app, tableName, caller, record })
      return shapedJson(
        c,
        { record: transformRecord(readable, { app, tableName }) },
        unchangedRecordResponseSchema
      )
    },
  })
}
