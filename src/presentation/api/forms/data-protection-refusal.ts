/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isBusinessRuleViolationError } from '@/domain/errors/business-rule-violation-error'
import { isDataProtectionBlockedError } from '@/domain/errors/data-protection-blocked-error'
import {
  blockedAnswerMessage,
  type BlockedDetector,
} from '@/domain/models/app/tables/data-protection-service'
import { inPageLanguage } from '@/presentation/api/runtime/rule-refusal-language'
import type { Context } from 'hono'

/** A refusal of the submission's values: its first sentence, and one error per field. */
export interface ValueRefusal {
  readonly message: string
  readonly fieldErrors: ReadonlyArray<{ readonly name: string; readonly message: string }>
}

/**
 * What a refused submission is told when its VALUES were refused by the bound
 * table, or `undefined` for any other failure:
 *
 *  - a business rule: the rule author's own sentence, one field error per
 *    violation naming a field;
 *  - a `block` data-protection rule: one field error per refused field, the
 *    sentence saying what the answer looks like in the form's language
 *    (`?lang=`), never the answer itself.
 */
export const valueRefusalOf = (c: Context, failure: unknown): ValueRefusal | undefined => {
  const told = inPageLanguage(c, failure)
  if (isBusinessRuleViolationError(told)) {
    const fieldErrors = told.violations.flatMap((violation) =>
      violation.field === undefined ? [] : [{ name: violation.field, message: violation.message }]
    )
    return { message: told.message, fieldErrors }
  }
  if (!isDataProtectionBlockedError(failure)) return undefined
  const language = c.req.query('lang')?.toLowerCase().startsWith('fr') === true ? 'fr' : 'en'
  const fieldErrors = failure.violations.map((violation) => ({
    name: violation.field,
    message: blockedAnswerMessage(violation.detector as BlockedDetector, language),
  }))
  return { message: fieldErrors[0]?.message ?? failure.message, fieldErrors }
}
