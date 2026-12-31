/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { answeredFormNames } from '@/application/use-cases/forms/submit-form-ledger'
import { logError } from '@/infrastructure/logging/logger'
import { runOnRequest } from '@/presentation/api/runtime/run-effect'
import type { ReadAnsweredForms } from '@/application/ports/repositories/forms/form-submission-repository'
import type { Context } from 'hono'

/**
 * The forms taking one answer per account that the page's reader has already
 * answered, read from the submission ledger on this request's services: an
 * embed of one draws the "already answered" notice instead of the form. A read
 * that fails is logged and draws the forms: the submission route still refuses
 * a second answer, so the rule holds either way.
 */
export const answeredFormsReader =
  (c: Context): ReadAnsweredForms =>
  async (formNames, userId) => {
    if (formNames.length === 0) return new Set()
    const answer = await runOnRequest(c, answeredFormNames(formNames, userId))
    if (answer._tag === 'Success') return answer.success
    logError('[pages] the forms this reader has answered could not be read', answer.failure)
    return new Set()
  }
