/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The bound table's `block` data-protection rules over a form's answers,
 * judged before anything of them is stored: a submission (ahead of the
 * honeypot's spam row and of the place `oneResponsePer` reserves), a saved
 * draft and an autosave are refused alike, with the refusal a submission gets,
 * so no row of the ledger or the table ever holds a blocked value.
 */

import { Effect } from 'effect'
import { DataProtectionBlockedError } from '@/domain/errors/data-protection-blocked-error'
import {
  blockedValueMessage,
  blockedValuesOf,
} from '@/domain/models/app/tables/data-protection-service'
import { applyMapping } from './submit-form-field-shaping'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

/** Fail with the refusal of the answers a `block` rule of the bound table recognises. */
export const refuseBlockedAnswers = (
  app: Readonly<App>,
  form: Readonly<Form>,
  answers: Readonly<Record<string, unknown>>
): Effect.Effect<void, DataProtectionBlockedError> => {
  const table = app.tables?.find((candidate) => candidate.name === form.submitTo.table)
  const blocked = blockedValuesOf(table, applyMapping(answers, form.submitTo.mapping))
  const judged =
    blocked.length === 0
      ? Effect.void
      : Effect.fail(
          new DataProtectionBlockedError(
            blocked.map((entry) => ({ ...entry, message: blockedValueMessage(entry) }))
          )
        )
  return judged.pipe(
    Effect.withSpan('forms.refuse-blocked-answers', { attributes: { form: form.name } })
  )
}
