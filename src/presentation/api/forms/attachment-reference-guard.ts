/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The files a form's answers name, checked as the request arrives: before any
 * file it carries is stored, so a refusal leaves nothing behind.
 *
 * The rule is `judgeFormFiles`, which the submission and the edit ask again on
 * the values they store; this module decides what a request exposes to it.
 *
 * The number comes first: each entry of an answer counts as a file sent under
 * that field would (`filesPastNumber`), those an edit sends back included, and
 * the storage is asked about none of them. A field whose files this multipart
 * body sends itself is exempt by name: they are stored by the request being
 * checked. Every other field, JSON or multipart, is checked, because a
 * plain-text key travels as easily in either.
 *
 * A save through a submission's edit link is checked the same way, and a file
 * the submission already holds in a field is no new reference there.
 *
 * The refusal is a `FieldValidationError`, so the submission route answers it
 * through its ordinary field-validation 400. A catalogue that cannot be read
 * is returned as is and lands in the route's generic rejection branch.
 */

import { Effect } from 'effect'
import { signedInWriter } from '@/application/use-cases/buckets/files-named-by'
import { answersAsStored, judgeFormFiles } from '@/application/use-cases/forms/judge-form-files'
import { openEditableSubmissionProgram } from '@/application/use-cases/forms/open-form-access-link'
import { rowFormOf } from '@/application/use-cases/forms/submit-form-repeat-rows'
import { answersFromLedgerData } from '@/domain/models/app/forms/form-access-link-service'
import {
  filesPastNumber,
  namedFilesPerField,
  type FilesPastNumber,
} from '@/domain/models/app/forms/form-file-count-service'
import {
  foldRepeatRows,
  repeatAnswerName,
  repeatGroupsOf,
  rowsOf,
} from '@/domain/models/app/forms/form-repeat-service'
import { FormFilesPastNumberError } from '@/presentation/api/forms/file-upload-admission'
import { multipartFileFieldNames } from '@/presentation/api/forms/file-upload-handler'
import { FieldValidationError } from '@/presentation/api/middleware/validation'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { FormRequestSession } from '@/presentation/api/forms/access-gate'

/** Input to {@link checkSubmissionAttachmentReferences}. */
export interface SubmissionReferenceCheck {
  readonly app: App
  readonly form: Form
  /** The answers posted, an earlier step's included, under the form's field names. */
  readonly body: Readonly<Record<string, unknown>>
  /** Fields whose files this request uploads itself (multipart). */
  readonly uploadedFields: ReadonlySet<string>
  readonly session: FormRequestSession | undefined
  /** The answers the submission already holds, for an edit: a file kept in its field is no new reference. */
  readonly held?: Readonly<Record<string, unknown>>
}

/**
 * The first answer naming more stored files than its field takes, in the
 * form's order, then in each row of its groups. An edit writes no row.
 */
const pastNumberOf = ({ app, form, body, held }: SubmissionReferenceCheck) => {
  const own = filesPastNumber(namedFilesPerField(form, app.tables), body)
  if (own !== undefined || held !== undefined) return own
  const folded = foldRepeatRows(form, body)
  return repeatGroupsOf(form)
    .flatMap((group) => {
      const takes = namedFilesPerField(rowFormOf(form, group), app.tables)
      return rowsOf(folded[group.name]).map((row, index): FilesPastNumber | undefined => {
        const past = filesPastNumber(takes, row)
        return past && { ...past, field: repeatAnswerName(group.name, index, past.field) }
      })
    })
    .find((past) => past !== undefined)
}

/**
 * Refuse a submission naming more stored files than one of its fields takes,
 * before the storage is asked about any of them, then one whose answers, its
 * rows' included, name a file its sender may not name or its column does not
 * take. `undefined` when the answers pass.
 */
export const checkSubmissionAttachmentReferences = Effect.fn(
  'forms.check-submission-attachment-references'
)(function* (input: Readonly<SubmissionReferenceCheck>) {
  const { app, form, body, session, held } = input
  const past = pastNumberOf(input)
  if (past !== undefined) return new FormFilesPastNumberError(past)
  const judged = yield* Effect.result(
    judgeFormFiles({
      ...{ app, form, sender: signedInWriter(session), sent: input.uploadedFields },
      answers: answersAsStored(form, body),
      held: held === undefined ? undefined : answersAsStored(form, held),
    })
  )
  if (judged._tag === 'Success') return undefined
  const { failure } = judged
  // A catalogue that could not be read is no verdict about the file, so it is NOT
  // rendered as the field's refusal: the route's generic branch logs it.
  return failure._tag === 'FormFieldFormatError'
    ? new FieldValidationError({ message: failure.message, field: failure.fieldName })
    : failure
})

/**
 * The same check on a save through a submission's edit link, with the
 * answers the submission already holds exempt in their own fields. Held means
 * what the holder of the link is served: the stored answers to the questions
 * the form offers her, as the edit page draws them. `undefined`
 * when the link opens no submission: the edit itself answers that one 404.
 */
export const checkEditAttachmentReferences = Effect.fn('forms.check-edit-attachment-references')(
  function* (input: {
    readonly app: App
    /** The form as declared, which the link is opened against. */
    readonly declared: Form
    /** The form as offered to the editor. */
    readonly form: Form
    readonly tokenHash: string
    readonly body: Readonly<Record<string, unknown>>
    readonly session: FormRequestSession | undefined
  }) {
    const { app, form, body, session } = input
    const row = yield* openEditableSubmissionProgram({
      form: input.declared,
      tokenHash: input.tokenHash,
      toWrite: true,
    })
    if (row === undefined) return undefined
    return yield* checkSubmissionAttachmentReferences({
      ...{ app, form, body, session },
      uploadedFields: multipartFileFieldNames(body),
      held: answersFromLedgerData(form, row.data),
    })
  }
)
