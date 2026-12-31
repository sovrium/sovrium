/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The required-field rule of an upsert: each record names every required
 * field, by the shared domain rule (`required-fields-validation.ts`), and the
 * refusal names only the missing fields the writer may read.
 */

import { isFieldReadableByCaller } from '@/domain/models/app/tables/field-read-filter-service'
import {
  findMissingRequiredFieldNames,
  missingRequiredFieldsAsTold,
} from '@/domain/models/app/tables/required-fields-validation'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/**
 * Validate required fields for upsert records
 * Records come from schema in nested format: { fields: {...} }
 *
 * The rule is the shared one (`domain/models/app/tables/required-fields-validation`), NOT a local
 * copy, so this route gets the same `default` exemption `POST /records` has. A
 * local copy drifts: a field declared `required: true, default: 'draft'` would
 * create fine through one route and be rejected with `Required field is
 * missing` through this one.
 */
const missingUpsertFields = (
  table: NonNullable<App['tables']>[number] | undefined,
  records: readonly { fields: Record<string, unknown> }[],
  mayRead: (name: string) => boolean
): readonly { record: number; field?: string; error: string }[] =>
  records.flatMap((record, index) => {
    // A missing field the writer may not read refuses the record without being named.
    const told = missingRequiredFieldsAsTold(
      findMissingRequiredFieldNames(table, record.fields),
      mayRead
    )
    const named = told.named.map((field: string) => ({
      record: index,
      field,
      error: 'Required field is missing',
    }))
    return named.length === 0 && told.anyUnnamed
      ? [{ record: index, error: 'Required field is missing' }]
      : named
  })

/**
 * Check required field validation
 */
export function checkRequiredFields(
  table: NonNullable<App['tables']>[number] | undefined,
  strippedRecords: ReadonlyArray<{ fields: Record<string, unknown> }>,
  access: {
    readonly c: Context
    readonly app: App
    readonly caller: Readonly<{ role: string; groups: readonly string[] }>
  }
): { success: true } | { success: false; response: Response } {
  const { c, app, caller } = access
  const validationErrors = missingUpsertFields(table, strippedRecords, (name) =>
    table === undefined ? true : isFieldReadableByCaller(app, table.name, caller, name)
  )
  if (validationErrors.length === 0) {
    return { success: true }
  }

  return {
    success: false,
    response: c.json(
      {
        success: false,
        message: 'Validation failed: one or more records have invalid data',
        code: 'VALIDATION_ERROR',
        details: validationErrors,
      },
      400
    ),
  }
}
