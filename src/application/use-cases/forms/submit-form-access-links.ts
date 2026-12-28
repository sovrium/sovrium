/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { FormSubmissionRepository } from '@/application/ports/repositories/forms/form-submission-repository'
import type { Form } from '@/domain/models/app/forms'

/**
 * The private links a successful submission touches, once its rows are
 * written: the edit link it is given (`editAfterSubmit`), the result page of a
 * released quiz (`quiz.release`), and the resume link
 * it was sent from (`saveAndResume`), which it consumes.
 *
 * Both tokens arrive as digests, hashed at the route boundary; the raw token
 * never reaches this layer or the database. A draft is consumed by a hard
 * delete — it holds personal data and has no further use — so the same link
 * then reopens nothing. A token that names no draft of this form is ignored.
 */
/** The result-page token a submission keeps: a released quiz's, once its ledger row exists. */
const resultLinkOf = (
  form: Readonly<Form>,
  resultTokenHash: string | undefined,
  submissionId: string | undefined
): { readonly id: string; readonly resultTokenHash: string } | undefined =>
  form.quiz?.release === undefined || resultTokenHash === undefined || !submissionId
    ? undefined
    : { id: submissionId, resultTokenHash }

export const applySubmissionAccessLinks = (input: {
  readonly form: Readonly<Form>
  readonly submissionId: string | undefined
  readonly editTokenHash: string | undefined
  readonly resumeTokenHash: string | undefined
  readonly resultTokenHash?: string | undefined
}) =>
  Effect.gen(function* () {
    const { form, submissionId, editTokenHash, resumeTokenHash, resultTokenHash } = input
    const repo = yield* FormSubmissionRepository
    if (form.editAfterSubmit !== undefined && editTokenHash !== undefined && submissionId) {
      yield* repo.setAccessTokenHash({ id: submissionId, accessTokenHash: editTokenHash })
    }
    // A released quiz's result page is reached by its own token, beside the edit link's.
    const resultLink = resultLinkOf(form, resultTokenHash, submissionId)
    if (resultLink !== undefined) yield* repo.setResultTokenHash(resultLink)
    if (form.saveAndResume?.enabled === true && resumeTokenHash !== undefined) {
      const draft = yield* repo.findByAccessToken({
        formName: form.name,
        accessTokenHash: resumeTokenHash,
        toWrite: true,
      })
      if (draft?.status === 'draft') yield* repo.deleteById({ id: draft.id })
    }
  }).pipe(
    Effect.withSpan('forms.apply-submission-access-links', {
      attributes: { form: input.form.name },
    })
  )
