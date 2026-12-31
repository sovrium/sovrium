/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { findConfirmedEmail } from '@/application/use-cases/auth/find-user-email'
import { mailAnswerCopy } from '@/application/use-cases/forms/mail-answer-copy'
import {
  formOfferingAnswerCopy,
  isAnswerCopyEligible,
} from '@/domain/models/app/forms/form-answer-copy-service'
import { isDraftForm } from '@/domain/models/app/forms/form-availability-flow'
import { isEmailConfigured } from '@/infrastructure/process/env'
import { pageWriteLanguage } from '@/presentation/api/runtime/page-write-language'
import { ANSWER_COPY_FIELD } from '@/presentation/render/forms/form-answer-copy-box'
import { resolveAllFields } from '@/presentation/render/forms/form-field-resolver'
import { listedQuestionsOf } from '@/presentation/render/forms/form-review-config'
import type { SubmitFormResult } from '@/application/use-cases/forms/submit-form'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { Result } from 'effect'
import type { Context } from 'hono'

/** The values a ticked box posts: a native form's `true`, a script's `true` or `'true'`. */
const TICKED: ReadonlySet<unknown> = new Set([true, 'true', 'on', '1'])

/**
 * Whether the respondent ticked « Email me a copy of my answers », and the
 * submitted body without the box: it is a request about the answers, never an
 * answer of its own, so nothing of it is stored.
 */
export const takeAnswerCopyRequest = (
  body: Readonly<Record<string, unknown>>
): { readonly asked: boolean; readonly body: Record<string, unknown> } => {
  const { [ANSWER_COPY_FIELD]: ticked, ...answers } = body
  const value = Array.isArray(ticked) ? ticked.at(-1) : ticked
  return { asked: TICKED.has(value), body: answers }
}

/**
 * The confirmed address of the signed-in respondent the copy may go to, read
 * from her stored account as the email-domain door reads it; none for a
 * visitor who is not signed in, an address not confirmed, or an instance with
 * no mail transport.
 */
const copyRecipientOf = (session: { readonly userId: string } | undefined) =>
  Effect.gen(function* () {
    if (session === undefined || !isEmailConfigured()) return undefined
    const confirmedEmail = yield* findConfirmedEmail(session.userId)
    return isAnswerCopyEligible({ confirmedEmail, canSendMail: true }) ? confirmedEmail : undefined
  })

/**
 * The form as offered to this respondent: its copy box kept only for a
 * signed-in respondent whose address is confirmed, on an instance that sends
 * mail. For anyone else `answerCopy` is taken out, so the box is not drawn and
 * a posted tick finds nothing to honour; it is never refused.
 */
export const offerAnswerCopy = (
  form: Readonly<Form>,
  session: { readonly userId: string } | undefined
) =>
  form.answerCopy === true
    ? Effect.map(copyRecipientOf(session), (to) => formOfferingAnswerCopy(form, to !== undefined))
    : Effect.succeed(formOfferingAnswerCopy(form, false))

/**
 * The copy of her answers a respondent asked for, once her submission is
 * accepted: handed to the transport (or held back past the form's hourly
 * allowance) and its outcome named for the page. It goes to her account's
 * confirmed address, read here by the server: nothing the request carries
 * can name a recipient. Nothing is mailed, and no outcome is named, when she
 * did not ask, when the form offers her no copy, when the submission was
 * refused (a honeypot catch, a failed check, the anti-spam limits, the
 * automation depth limit) and on an admin's preview of a draft, which keeps
 * nothing. A post retried under its idempotency key is answered from the
 * first answer before it reaches here, so it mails nothing twice.
 */
export const answerCopyFor = (
  c: Context,
  request: {
    readonly app: App
    readonly form: Readonly<Form>
    readonly asked: boolean
    readonly session: { readonly userId: string } | undefined
  },
  result: Result.Result<SubmitFormResult, unknown>
) =>
  Effect.gen(function* () {
    const { app, form, asked } = request
    if (!asked || form.answerCopy !== true || isDraftForm(form)) return undefined
    if (result._tag === 'Failure') return undefined
    const to = yield* copyRecipientOf(request.session)
    if (to === undefined) return undefined
    const lang = pageWriteLanguage(c, app) ?? c.req.query('lang')
    return yield* mailAnswerCopy({
      app,
      form,
      answers: result.success.answers,
      lang,
      questions: listedQuestionsOf(form, resolveAllFields(app, form, lang)),
      to,
    })
  })
