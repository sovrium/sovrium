/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** What a quiz's grade says on a submission's confirmation: its score, and the message printing it. */

import { printQuizTokens, quizTokensOf } from '@/domain/models/app/forms/form-quiz-service'
import type { AcceptedSubmission } from './submission-success'
import type { SubmitFormResult } from '@/application/use-cases/forms/submit-form'
import type { Form } from '@/domain/models/app/forms'
import type { successOfEnding } from '@/domain/models/app/forms/form-endings-service'

/** The score a quiz released on submit says on its confirmation. */
export const releasedScore = (
  form: Readonly<Pick<Form, 'quiz'>>,
  grade: SubmitFormResult['quiz']
): Pick<AcceptedSubmission, 'quizScore'> =>
  grade === undefined || form.quiz?.release?.when !== 'submit'
    ? {}
    : { quizScore: { score: grade.score, maxScore: grade.maxScore } }

/**
 * A success message printing a quiz's grade, printed by the server, which
 * alone knows it; a `$t:` message is read in the form's language first, so
 * its translation prints the grade too.
 */
export const gradedMessage = (
  success: ReturnType<typeof successOfEnding>,
  grade: SubmitFormResult['quiz'],
  translate: ((text: string) => string) | undefined
): { readonly message?: string } => {
  const written = success !== undefined && 'message' in success ? success.message : undefined
  if (grade === undefined || typeof written !== 'string') return {}
  const message = translate === undefined ? written : translate(written)
  return quizTokensOf(message).length === 0 ? {} : { message: printQuizTokens(message, grade) }
}
