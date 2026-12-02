/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { chosenEndingOf } from '@/domain/models/app/forms/form-endings-service'
import { formTimeQuestions } from '@/domain/models/app/forms/form-field-helpers'
import {
  gradedColumnsOf,
  gradeFormAnswers,
  quizLeftColumnsOf,
  quizVariablesOf,
  type QuizGrade,
} from '@/domain/models/app/forms/form-quiz-service'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

/**
 * What a quiz's grade writes: its columns on the bound row (each replacing a
 * value the browser sent), a locked quiz's left count as her browser sent it
 * (`$quizLeft`), and `$score`, `$maxScore`, `$outcome` on the ledger.
 */
export const gradedWrites = (
  form: Form,
  grade: QuizGrade | undefined,
  body: Readonly<Record<string, unknown>>
) =>
  form.quiz === undefined || grade === undefined
    ? {}
    : {
        gradedColumns: {
          ...gradedColumnsOf(form.quiz, grade),
          ...quizLeftColumnsOf(form.quiz, body['$quizLeft']),
        },
        ledgerExtras: quizVariablesOf(grade),
      }

/**
 * The ending the accepted answers choose, as a result field (none when the
 * form's own success applies), a quiz's grade read as `$score`, `$maxScore`
 * and `$outcome`, a time question as a time of day; and the grade itself,
 * which the answer to the submitter reads. The grade is computed from the
 * answers when the caller has not graded them.
 */
export const endingOf = (
  app: Readonly<App>,
  form: Form,
  mapped: Readonly<Record<string, unknown>>,
  grade: QuizGrade | undefined = gradeFormAnswers(form, app.tables, mapped)
): {
  readonly answers: Readonly<Record<string, unknown>>
  readonly ending?: number
  readonly quiz?: QuizGrade
} => {
  const graded = grade === undefined ? mapped : { ...mapped, ...quizVariablesOf(grade) }
  const ending = chosenEndingOf(form, graded, formTimeQuestions(form, app.tables))
  return {
    answers: mapped,
    ...(ending === undefined ? {} : { ending }),
    ...(grade === undefined ? {} : { quiz: grade }),
  }
}
