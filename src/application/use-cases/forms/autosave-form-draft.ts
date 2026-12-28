/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { FormSubmissionRepository } from '@/application/ports/repositories/forms/form-submission-repository'
import {
  DEFAULT_DRAFT_EXPIRES_IN,
  answersFromLedgerData,
  isWithinFormLinkWindow,
} from '@/domain/models/app/forms/form-access-link-service'
import { validResumeStep, withResumeStep } from '@/domain/models/app/forms/form-resume-step-service'
import { draftLedgerData } from './judge-form-files'
import { refuseBlockedAnswers } from './refuse-blocked-answers'
import { keptDraftAnswers } from './save-form-draft'
import { FormNotFoundError } from './submit-form'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

/**
 * Autosave (`saveAndResume.autosave`): a signed-in respondent's answers kept
 * under her account as she types, with no mail and no token.
 *
 * The draft is one ledger row in status `draft` naming the account in
 * `submitter_user_id` and carrying no token, so it is reached through the
 * session alone, never through an address. That column is what the account
 * export reads and what account erasure deletes by: the draft is exported
 * with the account and erased with it. Submitting the form consumes it.
 */

/** Whether a form keeps a signed-in respondent's answers as she types. */
export const autosavesDrafts = (form: Readonly<Form>): boolean =>
  form.saveAndResume?.enabled === true && form.saveAndResume.autosave === true

/**
 * Keep `answers` as the account's draft of the form, replacing the one before
 * in one transaction: a fresh row per save, so the draft's expiry counts from
 * its last save, and a save that fails midway keeps the previous draft. A
 * form that does not autosave answers as an unknown one.
 */
export const autosaveFormDraftProgram = (config: {
  readonly app: Readonly<App>
  /** The form as offered to the respondent: a draft keeps only what she was offered. */
  readonly form: Readonly<Form>
  readonly submitterUserId: string
  readonly answers: Readonly<Record<string, unknown>>
  readonly step?: string
}) =>
  Effect.gen(function* () {
    const { app, form, submitterUserId } = config
    if (!autosavesDrafts(form)) return yield* new FormNotFoundError({ formName: form.name })
    // An autosave is held to the table's block rules as a submission is.
    yield* refuseBlockedAnswers(app, form, config.answers)
    const repo = yield* FormSubmissionRepository
    yield* repo.replaceAutosavedDraft({
      formName: form.name,
      formId: form.id,
      submitterUserId,
      data: draftLedgerData(
        withResumeStep(
          keptDraftAnswers(app, form, config.answers),
          validResumeStep(form, config.step)
        )
      ),
    })
  }).pipe(Effect.withSpan('forms.autosave-form-draft', { attributes: { form: config.form.name } }))

/**
 * The account's autosaved draft of the form, its answers under the form's
 * field names, while it lives; an expired one is deleted on the way, since it
 * holds personal data nobody will reopen. `undefined` when there is none.
 */
export const openAutosavedDraftProgram = (input: {
  readonly form: Readonly<Form>
  readonly submitterUserId: string
}) =>
  Effect.gen(function* () {
    const { form, submitterUserId } = input
    if (!autosavesDrafts(form)) return undefined
    const repo = yield* FormSubmissionRepository
    const draft = yield* repo.findAutosavedDraft({ formName: form.name, submitterUserId })
    if (draft === undefined) return undefined
    const expiresIn = form.saveAndResume?.expiresIn ?? DEFAULT_DRAFT_EXPIRES_IN
    if (!isWithinFormLinkWindow(draft.savedAt.getTime(), expiresIn, Date.now())) {
      yield* repo.deleteAutosavedDrafts({ formName: form.name, submitterUserId })
      return undefined
    }
    return answersFromLedgerData(form, draft.data)
  }).pipe(Effect.withSpan('forms.open-autosaved-draft', { attributes: { form: input.form.name } }))

/** Consume the account's autosaved draft of the form: its answer was submitted. */
export const forgetAutosavedDraftProgram = (input: {
  readonly form: Readonly<Form>
  readonly submitterUserId: string
}) =>
  Effect.gen(function* () {
    if (!autosavesDrafts(input.form)) return
    const repo = yield* FormSubmissionRepository
    yield* repo.deleteAutosavedDrafts({
      formName: input.form.name,
      submitterUserId: input.submitterUserId,
    })
  }).pipe(
    Effect.withSpan('forms.forget-autosaved-draft', { attributes: { form: input.form.name } })
  )
