/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { FormSubmissionRepository } from '@/application/ports/repositories/forms/form-submission-repository'
import { FormResultsCache } from '@/application/ports/services/form-results-cache'
import { quizCorrectShareOf } from '@/domain/models/app/forms/form-quiz-service'
import {
  answerNameOf,
  DEFAULT_MIN_ANSWERS,
  questionShapeOf,
  stopWordsFor,
  summariseQuestion,
  type FormResultsView,
  type SummarisedColumn,
  type SummarisedField,
} from '@/domain/models/app/forms/form-results-service'
import type { App } from '@/domain/models/app'
import type { Form, FormResults } from '@/domain/models/app/forms'

/**
 * The most answers a summary reads: the newest this many accepted submissions.
 * Bounds the work a public page can ask of the database and of the server.
 */
export const RESULTS_ANSWER_BOUND = 10_000

/** The statuses of a submission that was accepted and kept. */
const ACCEPTED_STATUSES = ['received', 'processing', 'done'] as const

/** The summary of `rows`, the accepted answers newest first, each question waiting for its own `minAnswers`. */
const summarise = (
  input: {
    readonly app: Readonly<App>
    readonly form: Readonly<Form>
    readonly results: FormResults
    readonly language: string
  },
  rows: readonly Readonly<Record<string, unknown>>[]
): FormResultsView => {
  const { app, form, results } = input
  const minAnswers = results.minAnswers ?? DEFAULT_MIN_ANSWERS
  const fields = form.fields as readonly SummarisedField[]
  const columns = (app.tables?.find((table) => table.name === form.submitTo.table)?.fields ??
    []) as readonly SummarisedColumn[]
  const stopWords = stopWordsFor(input.language)
  const questions = results.questions.flatMap((question) => {
    const field = fields.find((candidate) => answerNameOf(candidate) === question.name)
    const shape = field === undefined ? undefined : questionShapeOf(field, columns)
    if (field === undefined || shape === undefined) return []
    const label = field.label ?? question.name
    const summary = summariseQuestion(question, shape, { label, rows, stopWords, minAnswers })
    // A graded question of a quiz: the share of right answers, for a reviewer's summary.
    const correctShare = quizCorrectShareOf(form, columns, question.name, rows)
    return [correctShare === undefined ? summary : { ...summary, correctShare }]
  })
  return { kind: 'summary', questions }
}

/**
 * A form's results summary from its accepted answers as stored now, newest
 * first, at most {@link RESULTS_ANSWER_BOUND}. Nothing is stored in the
 * database. Below `minAnswers` it returns only how many answers are awaited,
 * no figure, and each question below its own `minAnswers` likewise.
 * `language` is the page's, for the text questions' stop words.
 *
 * One aggregate read per request tells whether the accepted answers changed
 * (their number, the newest one, the newest edit, the sum of their submission
 * instants, the greatest id); while they have not, the
 * summary this server computed for the form and language is served again
 * without reading an answer. A new, edited, deleted or erased answer changes
 * the stamp, so the next request computes afresh.
 */
export const readFormResults = Effect.fn('forms.read-results')(function* (input: {
  readonly app: Readonly<App>
  readonly form: Readonly<Form>
  readonly results: FormResults
  readonly language: string
}) {
  const { form, results } = input
  const repository = yield* FormSubmissionRepository
  const cache = yield* FormResultsCache
  const { count, stamp } = yield* repository.readAcceptedAnswersStamp({
    formName: form.name,
    statuses: ACCEPTED_STATUSES,
  })
  const minAnswers = results.minAnswers ?? DEFAULT_MIN_ANSWERS
  if (count < minAnswers) {
    return { kind: 'awaited', missing: minAnswers - count } satisfies FormResultsView
  }
  const key = `${form.name}\u0000${input.language}`
  const kept = yield* cache.read({ key, stamp, source: form })
  if (kept !== undefined) return kept
  const rows = yield* repository.listAcceptedAnswers({
    formName: form.name,
    statuses: ACCEPTED_STATUSES,
    limit: RESULTS_ANSWER_BOUND,
  })
  const view: FormResultsView =
    rows.length < minAnswers
      ? { kind: 'awaited', missing: minAnswers - rows.length }
      : summarise(input, rows)
  yield* cache.keep({ key, stamp, source: form, view })
  return view
})
