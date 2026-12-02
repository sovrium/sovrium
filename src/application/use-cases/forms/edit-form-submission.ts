/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Data, Effect } from 'effect'
import { FormSubmissionRepository } from '@/application/ports/repositories/forms/form-submission-repository'
import { RecordWriteUnit } from '@/application/ports/repositories/tables/record-write-unit'
import {
  buildSyntheticSession,
  buildSystemSession,
} from '@/application/use-cases/automations/build-guest-session'
import { updateRecordWithSideEffects } from '@/application/use-cases/tables/record-write-roads'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import { ledgerAnswersOf } from '@/domain/models/app/app-form-ledger-answers-service'
import {
  answersFromLedgerData,
  keptFileAnswers,
} from '@/domain/models/app/forms/form-access-link-service'
import { chosenEndingOf } from '@/domain/models/app/forms/form-endings-service'
import { formTimeQuestions } from '@/domain/models/app/forms/form-field-helpers'
import {
  chosenLimitedOptions,
  firstSoldOutChoice,
  hasOptionLimits,
} from '@/domain/models/app/forms/form-option-limit-service'
import {
  passwordMarksOf,
  withPasswordsMasked,
} from '@/domain/models/app/forms/form-password-answer-service'
import {
  gradedColumnsOf,
  gradeFormAnswers,
  quizVariablesOf,
} from '@/domain/models/app/forms/form-quiz-service'
import { coerceScalarsForArrayColumns } from './coerce-array-columns'
import { coerceEmptySelectToNull } from './coerce-empty-select'
import { openEditableSubmissionProgram } from './open-form-access-link'
import { findFormByName } from './submit-form'
import { processSubmissionBody } from './submit-form-body'
import { constraintRefusalForField, withheldChoiceRefusal } from './submit-form-constraint-errors'
import { missingRowError } from './submit-form-errors'
import { filterTableBoundFields, withoutWithheldAnswers } from './submit-form-field-shaping'
import { readOptionUnitsTaken } from './submit-form-ledger'
import { columnSentenceForReader } from './submit-form-messages'
import { findUnofferedLinkField, submittedKeysOf } from './submit-form-offered-links'
import { pinStoredHiddenValues } from './submit-form-prefetch-pins'
import { passwordHashesOf } from './submit-form-server-writes'
import type { AccessibleFormSubmissionRow } from '@/application/ports/repositories/forms/form-submission-repository'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

/**
 * The edit link names nothing this form can still change: unknown token, a
 * form without `editAfterSubmit`, or a window that has passed. One error for
 * all three, so the answer (404) cannot tell them apart.
 */
export class FormEditLinkNotFoundError extends Data.TaggedError('FormEditLinkNotFoundError')<{
  readonly formName: string
}> {}

type EditConfig = Parameters<typeof editFormSubmissionProgram>[0]

/**
 * An edit choosing a limited option its first answers did not choose is
 * refused, as an option never offered, when no place of it is left. Read in
 * the edit's own transaction, under the form's lock, so a submission or
 * another edit of the form cannot take the last place between the count and
 * the update.
 */
const refuseSoldOutNewChoice = (
  app: App,
  form: Readonly<Form>,
  answers: {
    readonly mapped: Readonly<Record<string, unknown>>
    readonly stored: Readonly<Record<string, unknown>>
    readonly lang: string | undefined
  }
) =>
  Effect.gen(function* () {
    const kept = chosenLimitedOptions(form, answers.stored)
    const fresh = chosenLimitedOptions(form, answers.mapped).filter(
      (option) => !kept.some((old) => old.key === option.key && old.value === option.value)
    )
    if (fresh.length === 0) return
    const taken = yield* readOptionUnitsTaken(form)
    const soldOut = firstSoldOutChoice(
      form,
      Object.fromEntries(fresh.map((option) => [option.key, option.value])),
      taken
    )
    if (soldOut === undefined) return
    return yield* withheldChoiceRefusal(soldOut.name, (key, column) =>
      columnSentenceForReader({ app, lang: answers.lang }, form, { key, column })
    )
  })

/**
 * Update the bound row an edited submission wrote, through the one records
 * update path, as the first submission was authored: by its signed-in
 * submitter, or by the system actor for an anonymous one.
 */
const updateBoundRow = (input: {
  readonly app: App
  readonly form: Form
  readonly row: AccessibleFormSubmissionRow
  readonly tableName: string
  readonly mapped: Readonly<Record<string, unknown>>
  readonly lang?: string | undefined
  readonly isSqlite?: boolean
  readonly forgetDerivedVariants: EditConfig['forgetDerivedVariants']
  /** Columns the server writes itself: a quiz graded again. */
  readonly gradedColumns: Readonly<Record<string, unknown>>
}) => {
  const { app, form, row, tableName, mapped } = input
  const session =
    row.submitterUserId !== null ? buildSyntheticSession(row.submitterUserId) : buildSystemSession()
  return updateRecordWithSideEffects({
    session,
    app,
    tableName,
    recordId: row.linkedRecordId ?? '',
    fields: {
      ...coerceScalarsForArrayColumns(
        coerceEmptySelectToNull(filterTableBoundFields(mapped, form, app.tables), app, tableName),
        app,
        tableName
      ),
      ...input.gradedColumns,
    },
    // The form writes with its own authority, as on create: every column it binds.
    userRole: 'admin',
    userGroups: [],
    // Its links were judged by the form before anything was written (`refuseUnofferedEdit`).
    linkReader: { session, role: '', judgedByForm: true },
    // Recorded as a form edit: the form, the submission, the fields it changed.
    auditContext: { form: form.name, submission: row.id },
    ...(input.isSqlite === undefined ? {} : { isSqlite: input.isSqlite }),
    forgetDerivedVariants: input.forgetDerivedVariants,
  }).pipe(
    // A value refused by a unique, CHECK or NOT NULL rule is reported against its field.
    Effect.catchTag('DatabaseError', (failure) =>
      Effect.fail(
        constraintRefusalForField(failure, (key, column) =>
          columnSentenceForReader({ app, lang: input.lang }, form, { key, column })
        ) ?? failure
      )
    ),
    Effect.withSpan('forms.update-edited-bound-row', { attributes: { form: form.name } })
  )
}

/**
 * The writes of one edit, in one transaction: on a form with limited options
 * the form's lock and the count of a newly chosen option first (a limited
 * option the edit keeps counts once; one it leaves gives its place back with
 * the update), then the ledger row's answers, then the bound row. A refusal
 * anywhere stores nothing.
 */
const saveEdit = (input: {
  readonly app: App
  readonly form: Readonly<Form>
  readonly row: AccessibleFormSubmissionRow
  readonly mapped: Readonly<Record<string, unknown>>
  readonly lang?: string | undefined
  readonly isSqlite?: boolean
  readonly forgetDerivedVariants: EditConfig['forgetDerivedVariants']
  readonly gradedColumns: Readonly<Record<string, unknown>>
  readonly quizVariables: Readonly<Record<string, unknown>>
}) =>
  Effect.gen(function* () {
    const { app, form, row, mapped } = input
    const repo = yield* FormSubmissionRepository
    if (hasOptionLimits(form)) {
      yield* repo.lockForm({ formName: form.name })
      yield* refuseSoldOutNewChoice(app, form, { mapped, stored: row.data, lang: input.lang })
    }
    yield* repo.updateData({
      id: row.id,
      data: {
        // A password left empty keeps the mark of the hash it keeps.
        ...passwordMarksOf(form, row.data),
        ...ledgerAnswersOf(app, form, mapped),
        ...input.quizVariables,
      },
    })
    const tableName = form.submitTo.table
    if (tableName !== undefined && row.linkedRecordId !== null) {
      yield* updateBoundRow({ ...input, tableName })
    }
  }).pipe(Effect.withSpan('forms.save-edit', { attributes: { form: input.form.name } }))

/**
 * An edit's links, judged as a first submission's are (`findUnofferedLinkField`):
 * with the form's authority and the respondent's facts, her own role included
 * (judged as a first submission's is: a role the app no longer declares grants nothing).
 * A link the edit leaves as it was is not judged again; a link it changes to a
 * row the form does not offer her, to a row she may not read, or to one that
 * does not exist gets the form's one missing-row answer, before anything is written.
 */
const refuseUnofferedEdit = Effect.fn('forms.refuse-unoffered-edit')(function* (input: {
  readonly app: App
  readonly form: Readonly<Form>
  readonly row: AccessibleFormSubmissionRow
  readonly mapped: Readonly<Record<string, unknown>>
  readonly stored: Readonly<Record<string, unknown>>
  readonly lang?: string | undefined
}) {
  const { app, form, row, mapped, stored } = input
  const sameKeys = (key: string) =>
    submittedKeysOf(mapped[key]).join('\u0000') === submittedKeysOf(stored[key]).join('\u0000')
  const changed = Object.fromEntries(Object.entries(mapped).filter(([key]) => !sameKeys(key)))
  const id = row.submitterUserId
  const visitor = id === null ? undefined : { id, role: yield* getUserRole(id, app) }
  const field = yield* findUnofferedLinkField({ app, form, mapped: changed, visitor })
  if (field === undefined) return
  const sentence = (column: string) =>
    columnSentenceForReader({ app, lang: input.lang }, form, {
      key: 'form.recordMissingNamed',
      column,
    })
  return yield* missingRowError(field, sentence)
})

/**
 * Save an edit made through a submission's private edit link.
 *
 * The answers go through the same body pipeline as the first submission
 * (defaults, visibility, required fields, formats, calculations), then update
 * the SAME bound row — through the one records update path, so the activity
 * log records the change and the table's record-update automations run — and
 * the SAME ledger row. The form's submit automations are not started again:
 * a correction is not a new submission. Answers the submission id.
 */
export const editFormSubmissionProgram = (config: {
  readonly app: App
  readonly formName: string
  /** The form as offered to the editor (see `SubmitFormConfig.form`); as declared when absent. */
  readonly form?: Readonly<Form>
  readonly tokenHash: string
  readonly body: Readonly<Record<string, unknown>>
  /** The language the edit page was served in (`?lang=`): every refusal is worded in it. */
  readonly lang?: string | undefined
  /** Whether the write merges the AI-compute baseline itself; the engine answers when absent. */
  readonly isSqlite?: boolean
  readonly forgetDerivedVariants: (key: string) => void
}) =>
  Effect.gen(function* () {
    const { app, formName, tokenHash } = config
    const declared = findFormByName(app, formName)
    if (declared === undefined) return yield* new FormEditLinkNotFoundError({ formName })
    const row = yield* openEditableSubmissionProgram({ form: declared, tokenHash })
    if (row === undefined) return yield* new FormEditLinkNotFoundError({ formName })
    const form = config.form ?? declared
    const posted = withoutWithheldAnswers(config.body, declared, form)
    const answers = answersFromLedgerData(form, row.data)
    // A hidden question filled from her record keeps its stored value; nothing is written yet.
    const body = yield* pinStoredHiddenValues({ app, lang: config.lang }, form, {
      stored: answers,
      body: { ...keptFileAnswers(form, app.tables, answers, posted), ...posted },
    })
    // An edit reads no query string for `$query` defaults; only its language is passed on.
    // A duration kept untouched is accepted against the value stored with the submission.
    const answered = yield* processSubmissionBody(app, form, body, {
      query: {},
      lang: config.lang,
      starting: answers,
    })
    // A password typed again replaces the stored hash; left empty, the stored hash stays.
    const hashes = yield* passwordHashesOf(form, answered)
    const mapped = withPasswordsMasked(form, answered)
    // Compared column by column with what the ledger stored, an answer the mapping renames included.
    yield* refuseUnofferedEdit({ app, form, row, mapped, stored: row.data, lang: config.lang })
    // A quiz is graded again, from the edited answers.
    const grade = gradeFormAnswers(form, app.tables, mapped)
    const quizVariables = grade === undefined ? {} : quizVariablesOf(grade)
    const gradedColumns = {
      ...(grade === undefined || form.quiz === undefined ? {} : gradedColumnsOf(form.quiz, grade)),
      ...hashes,
    }
    const unit = yield* RecordWriteUnit
    yield* unit.inOneTransaction(
      saveEdit({ ...config, form, row, mapped, gradedColumns, quizVariables })
    )
    // The edited answers choose the ending, as a first submission's do.
    const ending = chosenEndingOf(
      form,
      { ...mapped, ...quizVariables },
      formTimeQuestions(form, app.tables)
    )
    return { submissionId: row.id, ...(ending === undefined ? {} : { ending }) }
  }).pipe(Effect.withSpan('forms.edit-form-submission', { attributes: { form: config.formName } }))
