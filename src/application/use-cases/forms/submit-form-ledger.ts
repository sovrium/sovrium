/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Data, Effect } from 'effect'
import { FormSubmissionRepository } from '@/application/ports/repositories/forms/form-submission-repository'
import { takesOneAnswerPerAccount } from '@/domain/models/app/forms/form-one-response-service'
import {
  chosenLimitedOptions,
  firstSoldOutChoice,
  limitedOptionsOf,
  optionStockOf,
  withOptionStock,
} from '@/domain/models/app/forms/form-option-limit-service'
import { storesSubmission } from '@/domain/models/app/forms/submission-ledger-service'
import { SHARED_POOL_FANOUT_CONCURRENCY } from '@/infrastructure/database/sql/db-effect'
import { judgedLedgerData } from './judge-form-files'
import type { JudgedAnswers } from '@/application/ports/repositories/forms/judged-answers'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { SubmissionSurface } from '@/domain/models/app/forms/submission-ledger-service'

/**
 * Optionally write the audit ledger row in `system.form_submissions`, the row
 * the console's Submissions inbox reads.
 *
 * Whether it is written depends on WHERE the submission was made
 * (`storesSubmission`): the form's own route stores unless the form says
 * `storeSubmission: false`; a `formRef` embed on an app page stores only when
 * the form says `storeSubmission: true`. Returns the row id when written,
 * `undefined` otherwise — which leaves `$submission.id` empty. (A capped form
 * reserves its row before the table write, `reserveLedgerSlot`, and never
 * reaches here.)
 */
export const writeLedgerRow = (input: {
  readonly form: Readonly<Form>
  /** The app's tables: a rich-text answer is kept cleaned, one bound for a write-only column not at all. */
  readonly tables: App['tables']
  readonly surface: SubmissionSurface
  readonly mapped: JudgedAnswers
  /** What the engine keeps beside the answers: a quiz's grade. */
  readonly ledgerExtras?: Readonly<Record<string, unknown>> | undefined
  readonly linkedRecordId: string | undefined
  readonly submitterIpHash: string | undefined
  readonly userAgent: string | undefined
  readonly submitterUserId: string | undefined
  /** The form's classification label at acceptance; none for an unlabelled form. */
  readonly classification?: string | undefined
}) =>
  Effect.gen(function* () {
    const { form, mapped, linkedRecordId, submitterIpHash, userAgent, submitterUserId } = input
    if (!storesSubmission(form, input.surface)) return undefined
    const repo = yield* FormSubmissionRepository
    const ledger = yield* repo.createTopLevel({
      formName: form.name,
      formId: form.id,
      status: 'received',
      data: judgedLedgerData({ tables: input.tables }, form, mapped, { over: input.ledgerExtras }),
      ...(form.submitTo.table !== undefined ? { linkedRecordTable: form.submitTo.table } : {}),
      ...(linkedRecordId !== undefined ? { linkedRecordId } : {}),
      ...(submitterIpHash !== undefined ? { submitterIpHash } : {}),
      ...(userAgent !== undefined ? { userAgent } : {}),
      ...(submitterUserId !== undefined ? { submitterUserId } : {}),
      classification: input.classification,
    })
    return ledger.id
  }).pipe(Effect.withSpan('forms.write-ledger-row', { attributes: { form: input.form.name } }))

/**
 * Statuses that count toward `availability.maxSubmissions`. Spam-flagged
 * (`spam`) and failed (`failed`) submissions never consume a cap slot — only
 * "real" submissions in the `received → processing → done` lifecycle do.
 */
export const CAP_COUNTED_STATUSES = ['received', 'processing', 'done'] as const

/**
 * Submission rejected because the form reached its `availability.maxSubmissions`
 * cap. Surfaces as 403 `{ error: 'submission limit reached', maxSubmissions,
 * currentCount }`.
 */
export class FormSubmissionLimitError extends Data.TaggedError('FormSubmissionLimitError')<{
  readonly maxSubmissions: number
  readonly currentCount: number
}> {}

/**
 * Submission rejected because the signed-in account already has an accepted
 * answer on a form asking `availability.oneResponsePer: account`. Surfaces as
 * 403 `{ error: 'already answered' }`.
 */
export class FormAlreadyAnsweredError extends Data.TaggedError('FormAlreadyAnsweredError')<
  Record<string, never>
> {}

/**
 * Whether `submitterUserId` already has an accepted answer on `form`: what the
 * form's page reads to show the "already answered" notice in its place.
 */
export const hasAnsweredForm = (form: Readonly<Form>, submitterUserId: string) =>
  Effect.gen(function* () {
    const repo = yield* FormSubmissionRepository
    const count = yield* repo.countByFormNameAndStatus({
      formName: form.name,
      statuses: CAP_COUNTED_STATUSES,
      submitterUserId,
    })
    return count > 0
  }).pipe(Effect.withSpan('forms.has-answered-form', { attributes: { form: form.name } }))

/**
 * Whether `form` already holds its `availability.maxSubmissions` answers, the
 * cap counted over the statuses that consume a slot: a form at its cap takes
 * no more answers, so it asks its geocoder for none either. A form without a
 * cap is never full, and its ledger is not read.
 */
export const hasReachedSubmissionCap = (form: Readonly<Form>) =>
  Effect.gen(function* () {
    const cap = form.availability?.maxSubmissions
    if (cap === undefined) return false
    const repo = yield* FormSubmissionRepository
    const count = yield* repo.countByFormNameAndStatus({
      formName: form.name,
      statuses: CAP_COUNTED_STATUSES,
      table: form.submitTo.table,
    })
    return count >= cap
  }).pipe(Effect.withSpan('forms.has-reached-submission-cap', { attributes: { form: form.name } }))

/**
 * Which of `formNames` the account `submitterUserId` has already answered:
 * what a page embedding forms that take one answer per account reads to draw
 * the "already answered" notice in their place.
 */
export const answeredFormNames = (formNames: readonly string[], submitterUserId: string) =>
  Effect.gen(function* () {
    const repo = yield* FormSubmissionRepository
    const counts = yield* Effect.forEach(
      formNames,
      (formName) =>
        Effect.map(
          repo.countByFormNameAndStatus({
            formName,
            statuses: CAP_COUNTED_STATUSES,
            submitterUserId,
          }),
          (count) => [formName, count] as const
        ),
      { concurrency: SHARED_POOL_FANOUT_CONCURRENCY }
    )
    return new Set(counts.filter(([, count]) => count > 0).map(([formName]) => formName))
  }).pipe(Effect.withSpan('forms.answered-form-names', { attributes: { forms: formNames.length } }))

/**
 * Submission refused because an option it chooses has no unit left (`limit`).
 * The route answers it exactly as an option the question never offered,
 * naming the question by its label.
 */
export class FormOptionSoldOutError extends Data.TaggedError('FormOptionSoldOutError')<{
  /** The name the question is posted under. */
  readonly fieldName: string
}> {}

/**
 * How many units each limited option of `form` has taken, in the order of
 * `limitedOptionsOf`: one read, nothing when the form limits no option.
 */
export const readOptionUnitsTaken = (form: Readonly<Form>) =>
  Effect.gen(function* () {
    const options = limitedOptionsOf(form)
    if (options.length === 0) return []
    const repo = yield* FormSubmissionRepository
    return yield* repo.countChosenOptions({
      formName: form.name,
      statuses: CAP_COUNTED_STATUSES,
      table: form.submitTo.table,
      options: options.map(({ key, value }) => ({ key, value })),
    })
  }).pipe(Effect.withSpan('forms.read-option-units-taken', { attributes: { form: form.name } }))

/**
 * The form as served now: carrying what each of its limited options has
 * left, read in one query for this render; the form itself when it limits none.
 */
export const withServedOptionStock = <F extends Readonly<Form>>(form: F) =>
  Effect.map(readOptionUnitsTaken(form), (taken) =>
    withOptionStock(form, optionStockOf(form, taken))
  ).pipe(Effect.withSpan('forms.with-served-option-stock', { attributes: { form: form.name } }))

/** A choice of `stored` with no unit left, refused; nothing when every chosen option has one. */
const refuseSoldOutChoice = (form: Readonly<Form>, stored: Readonly<Record<string, unknown>>) =>
  Effect.flatMap(readOptionUnitsTaken(form), (taken) => {
    const soldOut = firstSoldOutChoice(form, stored, taken)
    return soldOut === undefined
      ? Effect.void
      : Effect.fail(new FormOptionSoldOutError({ fieldName: soldOut.name }))
  })

/** Why a reservation inserted nothing: the cap when it is reached, else the account had answered. */
const refusalOf = (
  maxSubmissions: number | undefined,
  onePerSubmitter: boolean,
  currentCount: number
): Readonly<FormSubmissionLimitError> | Readonly<FormAlreadyAnsweredError> =>
  maxSubmissions !== undefined && (!onePerSubmitter || currentCount >= maxSubmissions)
    ? new FormSubmissionLimitError({ maxSubmissions, currentCount })
    : new FormAlreadyAnsweredError({})

/**
 * Atomically reserve a cap slot in the ledger. Returns the ledger row id on
 * success, or fails with {@link FormSubmissionLimitError} when the cap is
 * already reached, or {@link FormAlreadyAnsweredError} when a form taking one
 * answer per account already holds one from this submitter. Used in place of {@link writeLedgerRow} when the form
 * declares `availability.maxSubmissions`.
 *
 * The bound-table write happens AFTER the slot is reserved so a successful
 * reservation owns exactly one ledger row; a failed reservation never writes
 * the bound table (so `received|processing|done` rows never exceed the cap).
 */
export const reserveLedgerSlot = (input: {
  readonly form: Readonly<Form>
  /** The app's tables: a rich-text answer is kept cleaned, one bound for a write-only column not at all. */
  readonly tables: App['tables']
  readonly mapped: JudgedAnswers
  /** What the engine keeps beside the answers: a quiz's grade. */
  readonly ledgerExtras?: Readonly<Record<string, unknown>> | undefined
  readonly maxSubmissions: number | undefined
  readonly submitterIpHash: string | undefined
  readonly userAgent: string | undefined
  readonly submitterUserId: string | undefined
  /** The form's classification label at acceptance; none for an unlabelled form. */
  readonly classification?: string | undefined
}) =>
  Effect.gen(function* () {
    const { form, mapped, maxSubmissions, submitterIpHash, userAgent, submitterUserId } = input
    const repo = yield* FormSubmissionRepository
    const onePerSubmitter = takesOneAnswerPerAccount(form)
    const optionLimits = chosenLimitedOptions(form, mapped).map(({ key, value, limit }) => ({
      key,
      value,
      limit,
    }))
    const reserved = yield* repo.reserveTopLevelSlot({
      formName: form.name,
      formId: form.id,
      status: 'received',
      data: judgedLedgerData({ tables: input.tables }, form, mapped, { over: input.ledgerExtras }),
      ...(maxSubmissions === undefined ? {} : { maxSubmissions }),
      ...(onePerSubmitter ? { onePerSubmitter } : {}),
      ...(optionLimits.length > 0 ? { optionLimits } : {}),
      countStatuses: CAP_COUNTED_STATUSES,
      ...(form.submitTo.table !== undefined ? { linkedRecordTable: form.submitTo.table } : {}),
      ...(submitterIpHash !== undefined ? { submitterIpHash } : {}),
      ...(userAgent !== undefined ? { userAgent } : {}),
      ...(submitterUserId !== undefined ? { submitterUserId } : {}),
      classification: input.classification,
    })
    if (reserved === undefined) {
      // An option with no unit left is answered as an option never offered.
      if (optionLimits.length > 0) yield* refuseSoldOutChoice(form, mapped)
      const currentCount = yield* repo.countByFormNameAndStatus({
        formName: form.name,
        statuses: CAP_COUNTED_STATUSES,
        table: form.submitTo.table,
      })
      return yield* refusalOf(maxSubmissions, onePerSubmitter, currentCount)
    }
    return reserved.id
  }).pipe(Effect.withSpan('forms.reserve-ledger-slot', { attributes: { form: input.form.name } }))
