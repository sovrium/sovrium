/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The required-field rule of a record create: every required field present,
 * and no required text field blank. The missing-field question is the shared
 * domain one (`required-fields-validation.ts`); this file renders its verdict
 * into the write seam's error vocabulary, naming only the fields the writer
 * may read.
 */

import { Effect } from 'effect'
import { FieldValidationError } from '@/domain/errors/field-rule-error'
import { isFieldReadableByCaller } from '@/domain/models/app/tables/field-read-filter-service'
import {
  findMissingRequiredFieldNames,
  missingRequiredFieldsAsTold,
} from '@/domain/models/app/tables/required-fields-validation'
import { ValidationContext } from './record-rule-context'
import type { FieldErrorDetail } from '@/domain/errors/field-rule-error'

/**
 * Every required text field that is PRESENT but empty, in table
 * field-declaration order.
 *
 * The missing-field check in {@link validateRequiredFields} tests key presence
 * only (`!(field.name in fields)`), and `{ code: '' }` has the key — so without
 * this branch an empty string silently satisfies `required`. Whitespace is
 * trimmed first: '   ' supplies no value either.
 *
 * Emptiness is the WHOLE rule. AppSchema declares no minimum length for text
 * fields, so `required` can only ever mean "a value must be supplied", never
 * "a value must be N characters" — and the platform must not invent a boundary
 * the operator never configured. A one-character product code, initial, or
 * label is ordinary business data. The message
 * names the declared constraint, and matches the wording the client-side gate
 * already uses (`validateCrudInputs` in crud-form-island/submit-pipeline.ts),
 * so the two halves of the same rule read identically to the user.
 */
const findBlankRequiredFields = <
  F extends { readonly name: string; readonly type: string; readonly required?: boolean },
>(
  tableFields: readonly F[],
  fields: Readonly<Record<string, unknown>>
): readonly FieldErrorDetail[] =>
  tableFields
    .filter(
      (field) =>
        field.required &&
        field.type === 'single-line-text' &&
        field.name in fields &&
        typeof fields[field.name] === 'string' &&
        (fields[field.name] as string).trim().length === 0
    )
    .map((field) => ({ field: field.name, message: 'This field is required' }))

/**
 * Validate required fields are present
 */
export function validateRequiredFields(
  fields: Readonly<Record<string, unknown>>
): Effect.Effect<void, FieldValidationError, ValidationContext> {
  return Effect.gen(function* () {
    const ctx = yield* ValidationContext
    const table = ctx.app.tables?.find((t) => t.name === ctx.tableName)

    if (!table) return

    // The rule itself (key presence, primary-key and `default` exemptions) is
    // the single shared one — the upsert route asks the same question of the
    // same config and must get the same answer. Only the error ENVELOPE differs
    // between the routes, and that stays here.
    // A missing field the writer may not read refuses the write without being
    // named; one she may read is named as ever.
    const caller = { role: ctx.userRole, groups: ctx.userGroups }
    const told = missingRequiredFieldsAsTold(findMissingRequiredFieldNames(table, fields), (name) =>
      isFieldReadableByCaller(ctx.app, ctx.tableName, caller, name)
    )
    const missingRequiredFields = told.named.map((name) => ({
      field: name,
      message: `Missing required field '${name}'`,
    }))

    // The complete list was always computed here; only the envelope discarded
    // it. The top-level `message` stays the generic 'Missing required fields'
    // (an API tables records create spec pins it), while `errors` names each one
    const firstMissing = missingRequiredFields[0]
    if (firstMissing) {
      return yield* new FieldValidationError({
        message: 'Missing required fields',
        field: firstMissing.field,
        errors: missingRequiredFields,
      })
    }
    if (told.anyUnnamed)
      return yield* new FieldValidationError({ message: 'Missing required fields' })

    const blankRequiredFields = findBlankRequiredFields(table.fields, fields)

    const firstBlank = blankRequiredFields[0]
    if (firstBlank) {
      return yield* new FieldValidationError({
        message: firstBlank.message,
        field: firstBlank.field,
        errors: blankRequiredFields,
      })
    }
  }).pipe(Effect.withSpan('tables.validate-required-fields'))
}
