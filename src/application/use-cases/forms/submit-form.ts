/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { triggerFormSubmissionAutomations } from '@/application/use-cases/automations/trigger-form-submission'
import { emitFormSubmissionAnalyticsEvent } from '@/application/use-cases/forms/emit-form-analytics-event'
import { applySubmissionAccessLinks } from '@/application/use-cases/forms/submit-form-access-links'
import {
  constraintRefusalForField,
  withheldChoiceRefusal,
} from '@/application/use-cases/forms/submit-form-constraint-errors'
import { FormFieldFormatError } from '@/application/use-cases/forms/submit-form-format-validation'
import { withoutUnrenderedHiddenValues } from '@/application/use-cases/forms/submit-form-hidden-defaults'
import { findUnpinnedHiddenField } from '@/application/use-cases/forms/submit-form-hidden-pins'
import { checkHoneypot } from '@/application/use-cases/forms/submit-form-honeypot'
import { withHiddenLookupDefaults } from '@/application/use-cases/forms/submit-form-lookup-defaults'
import { checkRateLimit } from '@/application/use-cases/forms/submit-form-rate-limit'
import { takenValueRefusal } from '@/application/use-cases/forms/submit-form-taken-value'
import { isDraftForm } from '@/domain/models/app/forms/form-availability-flow'
import { gradeFormAnswers, type QuizGrade } from '@/domain/models/app/forms/form-quiz-service'
import { foldRepeatRows } from '@/domain/models/app/forms/form-repeat-service'
import { splitSubmissionSurface } from '@/domain/models/app/forms/submission-ledger-service'
import { findDeclaredLanguage } from '@/domain/models/app/languages/language-detection'
import { requestedRecordLanguage } from '@/domain/models/app/languages/localized-value-service'
import { judgeFormFiles } from './judge-form-files'
import { refuseBlockedAnswers } from './refuse-blocked-answers'
import {
  buildLinkedRecord,
  buildSubmitterMeta,
  checkAvailabilityWindow,
  processSubmissionBody,
} from './submit-form-body'
import {
  bookedColumnsOf,
  bookedSlotOf,
  settleBooking,
  type BookedSlot,
} from './submit-form-booking'
import { FormNotFoundError, missingRowError, refuseAsMissingRow } from './submit-form-errors'
import { filterTableBoundFields, withoutWithheldAnswers } from './submit-form-field-shaping'
import { endingOf, gradedWrites } from './submit-form-grading'
import { missingRowSentence, refusalSentence } from './submit-form-messages'
import { findUnofferedLinkField, findUnofferedRepeatLink } from './submit-form-offered-links'
import { persistSubmission } from './submit-form-persist'
import { prefetchedStartingValues, refuseUnfetchedHiddenValues } from './submit-form-prefetch-pins'
import { serverWritesOf, type ServerWrites } from './submit-form-server-writes'
import { refuseUnofferedSourceChoice } from './submit-form-source-choices'
import type { SubmitFormConfig } from './submit-form-body'
import type { JudgedAnswers } from '@/application/ports/repositories/forms/judged-answers'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

// Re-exported: one import surface for every submit-form failure type.
export { FormHoneypotTrippedError } from '@/application/use-cases/forms/submit-form-honeypot'
export { FormRateLimitedError } from '@/application/use-cases/forms/submit-form-rate-limit'
export { FormSubmissionLimitError } from '@/application/use-cases/forms/submit-form-ledger'
export { FormFieldFormatError }
export { FormFieldConstraintError } from '@/application/use-cases/forms/submit-form-constraint-errors'
export {
  FormClosedError,
  FormFieldForeignKeyError,
  FormFieldRequiredError,
  FormNotFoundError,
  FormNotYetOpenError,
} from './submit-form-errors'

/**
 * Result returned to the API layer after a successful submission.
 *
 * `submissionId` is `null` when the form opts out of the ledger via
 * `submitTo.storeSubmission: false` — matches the trigger envelope shape
 * exposed to action handlers (`{{trigger.data.submissionId}}` resolves to
 * the same null when the ledger is disabled).
 */
export interface SubmitFormResult {
  readonly submissionId: string | null
  readonly linkedRecordId: string | null
  /**
   * The submitter-supplied bound-table column values of the created row, keyed
   * by column name. Powers `$record.<column>` interpolation in
   * `onSuccess.redirect.url`.
   *
   * SECURITY: this carries ONLY the columns the submitter actually provided
   * through the form (via {@link filterTableBoundFields} over `mapped`) — never
   * server-computed / privileged columns (authorship, id, timestamps are added
   * downstream in the bound-table write and never appear here), so a redirect
   * URL can never leak a value the submitter didn't already supply. Empty for
   * table-less (`storeSubmission`-only) forms.
   */
  readonly record: Readonly<Record<string, unknown>>
  /**
   * The position (from 1) of the ending the accepted answers chose
   * (`forms[].endings`), absent when the form's own `onSuccess` applies.
   */
  readonly ending?: number
  /**
   * The answers as accepted, calculations included and every field a
   * condition hid left out: what a mailed copy lists. Never serialized.
   */
  readonly answers: Readonly<Record<string, unknown>>
  /** A quiz's grade, computed by the server from the accepted answers. Never sent as is. */
  readonly quiz?: QuizGrade
  /** The slot an appointment question booked, when the form has one. */
  readonly booking?: BookedSlot
}

/**
 * Locate a form definition in the validated `app.forms[]` array by name.
 */
export const findFormByName = (app: Readonly<App>, name: string): Form | undefined =>
  app.forms?.find((form) => form.name === name)

/**
 * The form as its submitter was offered it (`config.form`, the declared form
 * when absent) and her answers less every value for a field she was not
 * offered, which goes no further than one for a field the form does not declare.
 */
const offeredSubmission = (config: Readonly<SubmitFormConfig>) =>
  Effect.suspend(() => {
    const declared = findFormByName(config.app, config.formName)
    if (declared === undefined)
      return Effect.fail(new FormNotFoundError({ formName: config.formName }))
    const form = config.form ?? declared
    // A repeating group's rows posted one key each are read as one list from here on.
    const body = foldRepeatRows(declared, config.body)
    return Effect.succeed({ form, body: withoutWithheldAnswers(body, declared, form) })
  })

/** The language a translatable answer is filed under: the route's, else `?lang=` on the submission. */
const writeLanguageOf = (config: Readonly<SubmitFormConfig>): string | undefined =>
  config.writeLanguage ??
  requestedRecordLanguage(config.app.languages, config.query?.['lang'], undefined)

/**
 * The gates a submission meets before any of its answers is read: the form's
 * availability window, the honeypot, then the rate limit.
 */
const screenSubmission = (
  config: Readonly<SubmitFormConfig>,
  form: Form,
  body: SubmitFormConfig['body']
) =>
  Effect.gen(function* () {
    const { app, submitterIpHash, userAgent } = config

    // Availability window gate — see checkAvailabilityWindow. The cap is
    // enforced atomically inside persistSubmission (see reserveLedgerSlot).
    yield* checkAvailabilityWindow(form, { app, lang: config.query?.['lang'] })

    // Honeypot gate, on the raw body: a tripped one writes a `spam` ledger row and fails
    // with 400, never reaching the bound table or the cap. The table's block rules run
    // first, so no row — the spam row and a reserved `oneResponsePer` place included —
    // holds a blocked value.
    yield* refuseBlockedAnswers(app, form, body)
    yield* checkHoneypot({ form, tables: app.tables, body, submitterIpHash, userAgent })

    // Rate-limit gate, after the honeypot so a trip does not also take a slot: per
    // address and per form, a hit writes a spam row and fails with FormRateLimitedError
    // (429 + Retry-After). No address hashes '' against the same salt: one shared bucket.
    yield* checkRateLimit({
      form,
      tables: app.tables,
      body,
      submitterIpHash: submitterIpHash ?? '',
      rateLimitKeyHash: config.rateLimitKeyHash,
      userAgent,
    })
  })

/**
 * The submitter's answers as the bound row will store them: hidden fields
 * filled and pinned to what the server could have rendered, every value
 * coerced, and every link checked against the rows the form offers.
 */
const prepareAnswers = (
  config: Readonly<SubmitFormConfig>,
  form: Form,
  body: SubmitFormConfig['body']
) =>
  Effect.gen(function* () {
    const { app, submitterUserId, visitor } = config
    // An embedded form marks its surface on the query; the rest is the form's.
    const { surface, query: formQuery } = splitSubmissionSurface(config.query ?? {})
    // A hidden field's lookup default is the row it finds now, for this submitter.
    const filled = yield* withHiddenLookupDefaults(app, form, visitor)
    // A hidden field keeps only what the server could have rendered into it; a
    // value it could not falls back to the field's default.
    const rendered = yield* withoutUnrenderedHiddenValues({
      app,
      form: filled,
      body,
      visitor,
      submitterUserId,
    })
    // A duration kept untouched is accepted against the value her record offers her.
    const starting = yield* prefetchedStartingValues(config, filled, rendered)
    const mapped = yield* processSubmissionBody(app, filled, rendered, {
      query: formQuery,
      hiddenOverlay: 'when-absent',
      starting,
    })

    // A hidden link or account holds only what the server would have put in it
    // for this submitter, judged first, whatever its record; a visible link
    // must name a row the form offers. Both are answered like a missing row.
    const links = { app, form: filled, mapped, visitor, submitterUserId }
    const missing = refuseAsMissingRow(missingRowSentence(config, filled))
    yield* findUnpinnedHiddenField(links).pipe(Effect.flatMap(missing))
    yield* findUnofferedLinkField(links).pipe(Effect.flatMap(missing))
    // A repeating group's link answers are judged as a question's, row by row.
    yield* findUnofferedRepeatLink(links).pipe(Effect.flatMap(missing))
    yield* refuseUnofferedSourceChoice(links, refusalSentence(config, filled))
    return { surface, mapped }
  })

/** The answers a {@link prepareAnswers} step settled, and the surface they came from. */
type PreparedAnswers = Effect.Success<ReturnType<typeof prepareAnswers>>

/**
 * Write the ledger row and the bound row, reporting a value a database rule
 * refuses against the field it came from.
 */
const persistAnswers = (
  config: Readonly<SubmitFormConfig>,
  form: Form,
  { surface, mapped }: Readonly<PreparedAnswers> & { readonly mapped: JudgedAnswers },
  graded: {
    readonly grade: QuizGrade | undefined
    readonly server: ServerWrites
    readonly booking: Effect.Success<ReturnType<typeof settleBooking>>
  }
) => {
  const { app, submitterIpHash, userAgent, submitterUserId } = config
  const { grade, server, booking } = graded
  const quiz = gradedWrites(form, grade, config.body)
  // A foreign key the bound row violates becomes a FormFieldForeignKeyError, so
  // the route answers a 400 with `fieldErrors[]` instead of a generic 422.
  return persistSubmission({
    ...{ app, form, surface, mapped },
    ...quiz,
    // What the server writes itself (a quiz's grade, the classification) over any answer.
    gradedColumns: { ...quiz.gradedColumns, ...server.columns },
    classification: server.classification,
    // A booking, and its first link, kept in the submission's own transaction.
    booking,
    bookingLink: { digest: config.bookingTokenHash, language: writeLanguageOf(config) },
    ...{ submitterIpHash, userAgent, submitterUserId, sender: config.sender },
    // The bound row fires the table's record automations and webhooks as it is written.
    // A translatable field's answer is filed under the language the form was answered in.
    language: writeLanguageOf(config),
  }).pipe(
    Effect.catchTags({
      ForeignKeyViolationError: (fk) =>
        Effect.fail(missingRowError(fk.fieldName, missingRowSentence(config, form))),
      // A value refused by a unique, CHECK or NOT NULL rule is reported
      // against the field it came from, so the page can draw it there.
      UniqueConstraintViolationError: (unique) =>
        Effect.flatMap(
          takenValueRefusal({
            app,
            form,
            mapped,
            unique,
            submitterUserId,
            visitor: config.visitor,
            lang: config.query?.['lang'],
          }),
          Effect.fail
        ),
      // An option with no unit left: word for word the refusal of an option never offered.
      FormOptionSoldOutError: (soldOut) =>
        Effect.fail(withheldChoiceRefusal(soldOut.fieldName, refusalSentence(config, form))),
      DatabaseError: (failure) =>
        Effect.fail(constraintRefusalForField(failure, refusalSentence(config, form)) ?? failure),
    })
  )
}

/** What a committed submission set in motion: its access links, its analytics row, its automations. */
const followUpSubmission = (
  config: Readonly<SubmitFormConfig>,
  form: Form,
  mapped: Readonly<PreparedAnswers['mapped']>,
  persisted: {
    readonly submissionId: string | undefined
    readonly linkedRecordPresent: boolean
    readonly linkedRecordId: string | undefined
  }
) =>
  Effect.gen(function* () {
    const { app, submitterIpHash, submitterUserId } = config
    const { submissionId, linkedRecordPresent, linkedRecordId } = persisted
    yield* applySubmissionAccessLinks({
      form,
      submissionId,
      editTokenHash: config.editTokenHash,
      resumeTokenHash: config.resumeTokenHash,
      resultTokenHash: config.resultTokenHash,
    })

    // [internal ref]: write the unified analytics_events row for
    // every successful submission. Four-layer gate (env / app / form / the
    // submitter's privacy signal);
    // emission failures are absorbed so a missing analytics row never
    // rolls back the committed submission.
    yield* emitFormSubmissionAnalyticsEvent({
      app,
      form,
      submissionId,
      submitterIpHash,
      declinesTracking: config.declinesTracking === true,
    })

    // Start form-triggered automations AFTER the bound-table + ledger rows
    // commit so action templates referencing `{{trigger.data.linkedRecord.id}}`
    // see a committed row. They run in the background: the submission answers
    // without waiting, and a failing automation never rolls back its writes.
    yield* triggerFormSubmissionAutomations({
      app,
      formName: form.name,
      submissionData: mapped,
      submissionId: submissionId ?? null,
      formId: form.id,
      linkedRecord: buildLinkedRecord(form, linkedRecordPresent, linkedRecordId),
      meta: buildSubmitterMeta(config),
      // The language it was made in, as its translatable answers are filed.
      language: findDeclaredLanguage(app.languages, writeLanguageOf(config)) ?? '',
      // The submitter is the run's actor: `runAs: 'triggering-user'` actions
      // and per-user OAuth2 token lookups resolve against it. Omitted for
      // anonymous submissions, which keep the system actor.
      ...(submitterUserId !== undefined ? { userId: submitterUserId } : {}),
    })
  })

/**
 * A submission to a draft form, which only its admin reaches (the routes answer
 * anyone else as for an unknown form): its answers are settled exactly as a
 * live submission's are, every refusal included, and then nothing is kept. No
 * ledger row, no bound row, no access link, no analytics event, no automation;
 * the anti-spam gates are passed over too, since what they do on a trip is
 * write a ledger row.
 */
const previewSubmission = (
  config: Readonly<SubmitFormConfig>,
  form: Form,
  body: SubmitFormConfig['body']
) =>
  Effect.map(prepareAnswers(config, form, body), (prepared): SubmitFormResult => ({
    submissionId: null,
    linkedRecordId: null,
    record: filterTableBoundFields(prepared.mapped, form, config.app.tables),
    // The preview shows the ending its answers would choose.
    ...endingOf(config.app, form, prepared.mapped),
  }))

/**
 * One form submission, gate by gate: the form as offered, the screening gates,
 * the answers settled, the rows written, then what the commit sets in motion.
 * Each step needs the prior step's resolved state.
 */
export const submitFormProgram = (config: Readonly<SubmitFormConfig>) =>
  Effect.gen(function* () {
    const { form, body } = yield* offeredSubmission(config)
    // An admin's preview of a draft: every check of its answers, nothing written.
    if (isDraftForm(form)) return yield* previewSubmission(config, form, body)
    yield* screenSubmission(config, form, body)
    // A booked slot is re-derived from the rules now: a start not offered is refused unwritten.
    const booking = yield* settleBooking(form, body, config.app.env)
    // A hidden question a prefetch fills takes only the value fetched for her.
    yield* refuseUnfetchedHiddenValues(config, form, body)
    const answered = yield* prepareAnswers(config, form, body)
    const server = yield* serverWritesOf(config.app, form, answered.mapped)
    // The files the final answers name, asked about before the transaction that stores them.
    const judging = { app: config.app, form, sender: config.sender }
    const mapped = yield* judgeFormFiles({ ...judging, answers: server.mapped })
    const prepared = { ...answered, mapped }
    // A quiz is graded here, from the answers every other rule accepted.
    const grade = gradeFormAnswers(form, config.app.tables, prepared.mapped)
    const persisted = yield* persistAnswers(config, form, prepared, { grade, server, booking })
    const booked = bookedSlotOf(booking, persisted.linkedRecordId)
    yield* followUpSubmission(config, form, prepared.mapped, persisted)
    return {
      submissionId: persisted.submissionId ?? null,
      linkedRecordId: persisted.linkedRecordId ?? null,
      // The submitter-supplied bound-table columns (`$record.<column>`, see SubmitFormResult),
      // and a booking's own columns as they were written, whatever the body carried.
      record: {
        ...filterTableBoundFields(prepared.mapped, form, config.app.tables),
        ...bookedColumnsOf(booking, persisted.linkedRecordFields),
      },
      // The ending is chosen here, from what was stored; nothing the browser sent names it.
      ...endingOf(config.app, form, prepared.mapped, grade),
      ...booked,
    } satisfies SubmitFormResult
  }).pipe(Effect.withSpan('forms.submit-form-program', { attributes: { form: config.formName } }))
