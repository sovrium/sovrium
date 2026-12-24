/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Cause, Clock, Effect } from 'effect'
import { EmailSender } from '@/application/ports/services/email-sender'
import { HourlySendCounts } from '@/application/ports/services/hourly-send-counts'
import { reserveHourlySends } from '@/application/use-cases/automations/hourly-send-ceiling'
import { startInTrackedBackground } from '@/application/use-cases/automations/tracked-background'
import { redactEmailAddresses } from '@/domain/kernel/sanitize/email-redaction'
import { mailDisplayNameOf } from '@/domain/models/app/display-name-service'
import {
  answerCopyBody,
  answerCopyLines,
  answerCopySubject,
  type AnswerListingQuestion,
} from '@/domain/models/app/forms/form-answer-copy-service'
import {
  resolveInterpreterString,
  resolveTranslationPattern,
} from '@/domain/models/app/languages/translation-resolver'
import { withoutWriteOnlyValues } from '@/domain/models/app/tables/write-only-field-service'
import { logWarning } from '@/infrastructure/logging/logger'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

/** The copies one form may mail per hour, counted per server from its start. */
export const ANSWER_COPIES_PER_HOUR = 100

/** What became of a copy a respondent asked for: handed to the transport, or held back. */
export type AnswerCopyOutcome = 'sent' | 'unsent'

/** One copy to mail: the accepted answers, the questions the review lists, and her account's address. */
export interface AnswerCopyRequest {
  readonly app: Readonly<App>
  readonly form: Readonly<Form>
  readonly answers: Readonly<Record<string, unknown>>
  readonly lang: string | undefined
  /** The questions the review page lists her, in the page language (`listedQuestionsOf`). */
  readonly questions: ReadonlyArray<AnswerListingQuestion>
  /** Her account's confirmed address, read by the server: never anything the request names. */
  readonly to: string
}

/** The copy itself: to her account's address, from the app's name, with the form's words and hers. */
const copyMessage = (input: AnswerCopyRequest) => {
  const { app, form, lang } = input
  const title =
    lang === undefined || app.languages === undefined
      ? form.title
      : resolveTranslationPattern(form.title, lang, app.languages)
  const heading = answerCopySubject(
    resolveInterpreterString('form.answerCopySubject', lang, app.languages)
      .split('{title}')
      .join(title)
  )
  // A write-only column's answer is never written back to anyone.
  const answers = withoutWriteOnlyValues(app, form.submitTo.table, input.answers)
  const words = {
    signed: resolveInterpreterString('form.signed', lang, app.languages),
    yes: resolveInterpreterString('checkbox.yes', lang, app.languages),
    no: resolveInterpreterString('checkbox.no', lang, app.languages),
  }
  return {
    to: input.to,
    fromName: mailDisplayNameOf(app),
    subject: heading,
    ...answerCopyBody(heading, answerCopyLines(input.questions, answers, words)),
  }
}

/** Why a send failed, by its tag and its message with every address in it masked. */
const failureOf = (cause: Cause.Cause<unknown>): string => {
  const error = Cause.squash(cause) as { readonly _tag?: unknown; readonly message?: unknown }
  const tag = typeof error?._tag === 'string' ? error._tag : 'failure'
  const message = typeof error?.message === 'string' ? redactEmailAddresses(error.message) : ''
  return message === '' ? tag : `${tag}: ${message}`
}

/**
 * The send, on its own: one mail, its failure logged by the form's name and
 * its cause, never the address or an answer. The answer it copies stands.
 */
const sendCopy = (formName: string, message: Readonly<ReturnType<typeof copyMessage>>) =>
  Effect.gen(function* () {
    const mailer = yield* EmailSender
    yield* mailer.send(message)
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logWarning(`[forms] answer copy: not sent for form "${formName}" (${failureOf(cause)})`)
      )
    ),
    // effect-swallow: logged above by form and cause (never the address) — the answer is kept, and the page already said the copy is on its way.
    Effect.ignore,
    Effect.withSpan('forms.send-answer-copy', { attributes: { form: formName } })
  )

/**
 * Mail a respondent the copy of her accepted answers she asked for
 * (`forms[].answerCopy`), to her account's confirmed address. Whether to send
 * is decided here, in the request: at most {@link ANSWER_COPIES_PER_HOUR} per
 * form per hour, reserved BEFORE the send so two answers at once share what is
 * left; past it nothing is sent (`'unsent'`). Within it, the send is handed to
 * a background fiber the server tracks and the answer does not wait for it:
 * `'sent'` means handed to the transport.
 */
export const mailAnswerCopy = (input: AnswerCopyRequest) =>
  Effect.gen(function* () {
    const { form } = input
    const { answerCopies } = yield* HourlySendCounts
    const granted = yield* reserveHourlySends(answerCopies, {
      automation: form.name,
      wanted: 1,
      ceiling: ANSWER_COPIES_PER_HOUR,
      nowMs: yield* Clock.currentTimeMillis,
      whole: true,
    })
    if (granted === 0) return 'unsent' as AnswerCopyOutcome
    yield* startInTrackedBackground('mail', sendCopy(form.name, copyMessage(input)))
    return 'sent' as AnswerCopyOutcome
  }).pipe(Effect.withSpan('forms.mail-answer-copy', { attributes: { form: input.form.name } }))
