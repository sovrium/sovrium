/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { FieldValidationError } from '@/domain/errors/field-rule-error'
import {
  isReviewedAiField,
  reviewedValueRefusal,
} from '@/domain/models/app/tables/ai-review-service'
import { ValidationContext } from './record-rule-context'

/**
 * Refuse a value written into an AI field declared `review: true` that the
 * field's own type refuses, as the config declares it now (`reviewedValueRefusal`):
 * a category it no longer lists, a tag outside its list, an extraction with a
 * key its schema lacks. Accepting a proposal is writing its value, so a
 * proposal made before the config changed is refused like any value typed in,
 * with the 400 of a field rule, and keeps waiting.
 */
export function validateReviewedAiValues(
  fields: Readonly<Record<string, unknown>>
): Effect.Effect<void, FieldValidationError, ValidationContext> {
  return Effect.gen(function* () {
    const ctx = yield* ValidationContext
    const table = ctx.app.tables?.find((t) => t.name === ctx.tableName)
    if (!table) return
    const refused = table.fields
      .filter((field) => field.name in fields && isReviewedAiField(field))
      .flatMap((field) => {
        const reason = reviewedValueRefusal(field, fields[field.name])
        return reason === undefined
          ? []
          : [{ field: field.name, message: `Invalid value for field '${field.name}': ${reason}` }]
      })
    const [first] = refused
    if (first !== undefined) {
      return yield* new FieldValidationError({
        message: first.message,
        field: first.field,
        errors: refused,
      })
    }
  }).pipe(Effect.withSpan('tables.validate-reviewed-ai-values'))
}
