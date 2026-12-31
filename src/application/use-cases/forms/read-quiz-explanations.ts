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
 * The explanations a reviewer kept for a quiz's graded questions
 * (`quiz.explanations`), one per question, read with the form's own authority
 * in ONE bounded query: only the rows whose `keptColumn` is ticked and whose
 * `questionColumn` names a graded question, one per question (the latest
 * `updated_at`, then the highest id), so at most as many rows come back as
 * the quiz grades, however many the table holds. Keeping a row is what
 * publishes it: a draft never leaves the database. Called only once the
 * respondent may see her result (a released result page, a practice check);
 * a quiz without explanations reads nothing.
 */
export const readQuizExplanationsProgram = (input: { readonly form: Readonly<Form> }) =>
  Effect.gen(function* () {
    const { quiz } = input.form
    const explanations = quiz?.explanations
    if (quiz === undefined || explanations === undefined) return {}
    const repo = yield* FormSubmissionRepository
    const rows = yield* repo.readKeptExplanations({
      ...explanations,
      questions: quiz.questions.map((question) => question.name),
    })
    return Object.fromEntries(
      rows
        .filter(({ text }) => text.trim() !== '')
        .map(({ question, text }) => [question, text] as const)
    )
  }).pipe(
    Effect.withSpan('forms.read-quiz-explanations', { attributes: { form: input.form.name } })
  )
