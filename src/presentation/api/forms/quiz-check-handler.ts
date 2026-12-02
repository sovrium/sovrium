/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A practice quiz's « Check answer » (`quiz.practice`): `POST
 * /api/forms/<name>/check` with one question's answer says whether it is
 * right and gives the right answer, worded in the page language, with the
 * explanation a reviewer kept for the question (`quiz.explanations`), never a
 * draft. A practice quiz's key is public by design; the only stored data read
 * is that kept explanation. Through the
 * form's own gate (`servedFormOf`, then `require`, email domains and a shared
 * password) and the per-address ceiling every `/api/*` request passes. On a
 * form that is not a practice quiz, for a question it does not grade, and for
 * anyone the gate refuses, it answers what an unknown form answers: the
 * endpoint does not exist for them.
 */

import { Effect } from 'effect'
import { readQuizExplanationsProgram } from '@/application/use-cases/forms/read-quiz-explanations'
import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import {
  quizCheckRequestSchema,
  quizCheckResponseSchema,
} from '@/domain/models/api/forms/submissions'
import { isDraftForm } from '@/domain/models/app/forms/form-availability-flow'
import {
  correctValuesOf,
  isRightAnswer,
  quizKindsOf,
} from '@/domain/models/app/forms/form-quiz-service'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { answerNotFound, shapedJson } from '@/presentation/api/runtime/run-effect'
import { validatedBody } from '@/presentation/api/runtime/validate-request'
import { resolveDocumentLang } from '@/presentation/render/forms/form-document-lang'
import { evaluateFormAccessForRequest } from './access-gate'
import { servedFormOf } from './draft-form-gate'
import { runFormProgram } from './form-program'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { Context } from 'hono'

/** The practice quiz `name` serves this caller, or `undefined` for anyone it is not for. */
const practiceFormOf = (c: Context, app: App, name: string) =>
  Effect.gen(function* () {
    const form = yield* servedFormOf(c, app, name)
    if (form?.quiz?.practice !== true || isDraftForm(form)) return undefined
    const { decision } = yield* evaluateFormAccessForRequest(c, form, app)
    return decision.kind === 'allow' ? form : undefined
  })

/** How a graded question of the form is compared, if it is one. */
const kindOf = (app: App, form: Readonly<Form>, name: string) => {
  const columns = app.tables?.find((table) => table.name === form.submitTo.table)?.fields ?? []
  return form.quiz === undefined ? undefined : quizKindsOf(form.quiz, form.fields, columns)[name]
}

/** The check of one answer, worded; `undefined` for a question the quiz does not grade. */
const checkOf = (
  app: App,
  form: Readonly<Form>,
  checked: { readonly question: string; readonly answer?: unknown },
  lang: string | undefined
) => {
  const { quiz } = form
  const question = quiz?.questions.find((entry) => entry.name === checked.question)
  const kind = question === undefined ? undefined : kindOf(app, form, question.name)
  if (question?.correct === undefined || kind === undefined) return undefined
  const right = isRightAnswer(kind, question, checked.answer)
  const correct = correctValuesOf(question)
  const language = resolveDocumentLang(app.languages, lang)
  const word = (key: string, values: Readonly<Record<string, string>> = {}) =>
    fillPlaceholders(resolveInterpreterString(key, language, app.languages), values)
  const message = [
    word(right ? 'form.quizRight' : 'form.quizWrong'),
    word('form.quizCorrectAnswer', { answer: correct.join(', ') }),
  ].join(' · ')
  return { right, correct, message }
}

const answerCheck = (c: Context, app: App, name: string) =>
  Effect.gen(function* () {
    const form = yield* practiceFormOf(c, app, name)
    if (form === undefined) return yield* answerNotFound(c)
    const body = yield* validatedBody(c, quizCheckRequestSchema)
    if (!body.success) return body.response
    const check = checkOf(app, form, body.data, c.req.query('lang'))
    if (check === undefined) return yield* answerNotFound(c)
    // The explanation a reviewer kept for the question, never a draft.
    const explanation = (yield* readQuizExplanationsProgram({ form }))[body.data.question]
    c.header('Cache-Control', 'no-store')
    return shapedJson(
      c,
      explanation === undefined ? check : { ...check, explanation },
      quizCheckResponseSchema
    )
  })

/** `POST /api/forms/:name/check`: a practice quiz's « Check answer ». */
export const handlePostQuizCheck = (c: Context, app: App): Promise<Response> =>
  runFormProgram(c, answerCheck(c, app, c.req.param('name') ?? ''))
