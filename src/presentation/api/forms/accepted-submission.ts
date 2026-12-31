/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, type Result } from 'effect'
import { forgetAutosavedDraftProgram } from '@/application/use-cases/forms/autosave-form-draft'
import { isDraftForm } from '@/domain/models/app/forms/form-availability-flow'
import { forgetFormClock } from './form-time-limit-gate'
import { answerRepeatedPost } from './native-post-answer'
import { isAlreadyAnswered, markAnsweredInThisBrowser } from './one-response-gate'
import { consumeStepDraft } from './step-draft-session'
import type { Form } from '@/domain/models/app/forms'
import type { Context } from 'hono'

/**
 * What a submission's outcome changes beyond its answer: a repeat refused as
 * already answered (its own `403`), and for an accepted one the browser's
 * one-answer marker and the account's autosaved draft, consumed. The step
 * draft token is consumed by any accepted submission, a draft's preview included.
 */
export const settleSubmission = (
  c: Context,
  submission: {
    readonly form: Readonly<Form>
    readonly isJsonClient: boolean
    readonly submitterUserId: string | undefined
  },
  result: Result.Result<unknown, unknown>
) =>
  Effect.gen(function* () {
    const { form, submitterUserId } = submission
    if (result._tag === 'Failure') {
      return isAlreadyAnswered(result.failure)
        ? yield* answerRepeatedPost(c, submission.isJsonClient)
        : undefined
    }
    // The steps' answers held for this submission are spent, a preview's too.
    consumeStepDraft(c, form.name)
    // A draft's preview keeps nothing, the one-answer marker included.
    if (isDraftForm(form)) return undefined
    markAnsweredInThisBrowser(c, form)
    // A timed form she has sent keeps no clock for her.
    yield* forgetFormClock(
      form,
      submitterUserId === undefined ? undefined : { userId: submitterUserId }
    )
    if (submitterUserId !== undefined) yield* forgetAutosavedDraftProgram({ form, submitterUserId })
    return undefined
  })
