/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { FormSubmissionRepository } from '@/application/ports/repositories/forms/form-submission-repository'
import { EmailSender } from '@/application/ports/services/email-sender'
import { ServerOrigin } from '@/application/ports/services/server-origin'
import { isValidEmail } from '@/domain/kernel/sanitize/email-validation'
import { escapeHtmlAttribute } from '@/domain/kernel/sanitize/html-escaping'
import { mailDisplayNameOf } from '@/domain/models/app/display-name-service'
import {
  DEFAULT_DRAFT_EXPIRES_IN,
  draftableAnswers,
  formLinkExpiry,
} from '@/domain/models/app/forms/form-access-link-service'
import { otherAnswersAsDrawn } from '@/domain/models/app/forms/form-other-choice-service'
import { withoutPasswordAnswers } from '@/domain/models/app/forms/form-password-answer-service'
import {
  coerceQuestionAnswers,
  questionShapesOf,
} from '@/domain/models/app/forms/form-question-answers-service'
import { foldRepeatRows } from '@/domain/models/app/forms/form-repeat-service'
import { validResumeStep, withResumeStep } from '@/domain/models/app/forms/form-resume-step-service'
import { withoutWriteOnlyValues } from '@/domain/models/app/tables/write-only-field-service'
import { draftLedgerData } from './judge-form-files'
import { refuseBlockedAnswers } from './refuse-blocked-answers'
import { FormFieldFormatError, FormNotFoundError, findFormByName } from './submit-form'
import { withRichTextAnswersRead } from './submit-form-answer-checks'
import { checkRateLimit } from './submit-form-rate-limit'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

/** What a saved draft answers its submitter: when the link stops working. */
export interface SavedFormDraft {
  readonly expiresAt: string
}

/** The form's title as plain text, for a mail subject. */
const titleOf = (title: unknown, fallback: string): string =>
  typeof title === 'string' && title.trim() !== '' && !title.startsWith('$t:') ? title : fallback

const resumeMail = (config: {
  readonly title: string
  readonly link: string
  readonly expiresAt: Readonly<Date>
}) => {
  const until = config.expiresAt.toUTCString()
  return {
    subject: `Continue your form: ${config.title}`,
    text: `Your answers to "${config.title}" are saved.\n\nContinue where you left off:\n${config.link}\n\nThis link works once, until ${until}. If you did not ask for it, you can ignore this message.`,
    html: `<p>Your answers to <strong>${escapeHtmlAttribute(config.title)}</strong> are saved.</p><p><a href="${escapeHtmlAttribute(config.link)}">Continue where you left off</a></p><p>This link works once, until ${escapeHtmlAttribute(until)}. If you did not ask for it, you can ignore this message.</p>`,
  }
}

/** Mail the resume link to the address the draft was saved under. */
const mailResumeLink = Effect.fn('forms.mail-resume-link')(function* (input: {
  readonly app: Readonly<App>
  readonly form: Readonly<Form>
  readonly address: string
  readonly token: string
  readonly expiresAt: Readonly<Date>
}) {
  const { app, form, address, token, expiresAt } = input
  const base = yield* (yield* ServerOrigin).current
  const link = `${base}/forms/${encodeURIComponent(form.name)}?resume=${token}`
  const mailer = yield* EmailSender
  yield* mailer.send({
    to: address,
    fromName: mailDisplayNameOf(app),
    ...resumeMail({ title: titleOf(form.title, form.name), link, expiresAt }),
  })
})

/**
 * The answers a draft keeps (`draftableAnswers`), less any bound for a
 * write-only column: the ledger is read by people, and keeps no copy of one.
 * A shaped question's answer is read as the submission reads it first: a
 * matrix's rows, posted one key each, folded into its one answer, a scale's
 * number as a number, and a ranking kept only once it was set.
 */
export const keptDraftAnswers = (
  app: App,
  form: Form,
  answers: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> => {
  const columns = app.tables?.find((table) => table.name === form.submitTo.table)?.fields ?? []
  // An Other choice is kept as the text typed, as the submission would store it.
  const shaped = coerceQuestionAnswers(
    questionShapesOf(form.fields, columns),
    // A repeating group's rows posted one key each are kept as one list; rich text as stored.
    otherAnswersAsDrawn(
      form.fields,
      withRichTextAnswersRead(app, form, foldRepeatRows(form, answers))
    )
  )
  // A draft keeps no password: the respondent types it again when she sends.
  return withoutPasswordAnswers(
    form,
    withoutWriteOnlyValues(app, form.submitTo.table, draftableAnswers(form, app.tables, shaped))
  )
}

/** The address a draft is kept under, trimmed, or the refusal of one that is not an address. */
const draftAddress = (email: string): Effect.Effect<string, FormFieldFormatError> => {
  const address = email.trim()
  return isValidEmail(address)
    ? Effect.succeed(address)
    : Effect.fail(
        new FormFieldFormatError({
          fieldName: 'email',
          message: 'email must be a valid email address',
        })
      )
}

/**
 * Keep a half-filled answer to a form that declares `saveAndResume`, and mail
 * the link that reopens it.
 *
 * The answers become one ledger row in status `draft`, keyed by the address
 * the submitter gave and reached only through the token in the mailed link —
 * stored here as its digest. Nothing is validated, and nothing reaches the
 * bound table or an automation: that happens on the final submit. A form
 * without the block answers as an unknown form (404). Saves count against the
 * form's per-address submission limits, since each one sends a mail.
 */
export const saveFormDraftProgram = (config: {
  readonly app: Readonly<App>
  readonly formName: string
  /** The form as offered to the submitter (see `SubmitFormConfig.form`); as declared when absent. */
  readonly form?: Readonly<Form>
  readonly email: string
  readonly answers: Readonly<Record<string, unknown>>
  /** The step (or question) it was saved on, where a multi-step or one-question form reopens. */
  readonly step?: string
  readonly token: string
  readonly tokenHash: string
  /** The submitter's address digests, as a submission is limited by (see `checkRateLimit`). */
  readonly submitterIpHash: string
  readonly rateLimitKeyHash: string | undefined
  readonly userAgent: string | undefined
}) =>
  Effect.gen(function* () {
    const { app, formName, email, token, tokenHash } = config
    const declared = findFormByName(app, formName)
    if (declared?.saveAndResume?.enabled !== true) {
      return yield* new FormNotFoundError({ formName })
    }
    // A draft keeps only what its submitter was offered, held to the table's block rules.
    const form = { ...(config.form ?? declared), saveAndResume: declared.saveAndResume }
    yield* refuseBlockedAnswers(app, form, config.answers)
    // A save mails a link, so the form's submission limits hold: no mail to any address at will.
    yield* checkRateLimit({
      form,
      tables: app.tables,
      body: config.answers,
      submitterIpHash: config.submitterIpHash,
      rateLimitKeyHash: config.rateLimitKeyHash,
      userAgent: config.userAgent,
    })
    const address = yield* draftAddress(email)
    const resumeStep = validResumeStep(form, config.step)
    yield* (yield* FormSubmissionRepository).createTopLevel({
      formName: form.name,
      formId: form.id,
      status: 'draft',
      data: draftLedgerData(
        withResumeStep(keptDraftAnswers(app, form, config.answers), resumeStep)
      ),
      guestEmail: address,
      accessTokenHash: tokenHash,
    })
    const expiresAt = new Date(
      formLinkExpiry(Date.now(), form.saveAndResume.expiresIn ?? DEFAULT_DRAFT_EXPIRES_IN)
    )
    yield* mailResumeLink({ app, form, address, token, expiresAt })
    return { expiresAt: expiresAt.toISOString() } satisfies SavedFormDraft
  }).pipe(Effect.withSpan('forms.save-form-draft', { attributes: { form: config.formName } }))
