/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A quiz respondent's own result page (`quiz.release`), at
 * `/forms/<name>/result/<token>` and under the form's own `path`.
 *
 * The form's own gate first (`servedFormOf`: drafts, countries, role expiry;
 * then `require`, email domains and a shared password), then her token, whose
 * digest alone is stored on her ledger row. A form that is not a released
 * quiz, a wrong token, a token of another form, an erased submission and a
 * refused visitor all get exactly what an unknown form returns. Behind a
 * shared password the page answers what the form's address answers until it
 * is typed: the prompt. A GET writes nothing. The page is served
 * `private, no-store`, `no-referrer`, with no tracker and no banner; the
 * per-address ceiling covers it (`/forms/*` and the form's `path/*`).
 */

import { Effect } from 'effect'
import { readQuizExplanationsProgram } from '@/application/use-cases/forms/read-quiz-explanations'
import { readQuizResultProgram } from '@/application/use-cases/forms/read-quiz-result'
import { isDraftForm } from '@/domain/models/app/forms/form-availability-flow'
import { quizResultViewOf } from '@/domain/models/app/forms/form-quiz-result-service'
import { hashAccessToken } from '@/infrastructure/forms/access-token'
import { answerNotFound } from '@/presentation/api/runtime/run-effect'
import { resolveDocumentLang } from '@/presentation/render/forms/form-document-lang'
import { evaluateFormAccessForRequest } from './access-gate'
import { servedFormOf } from './draft-form-gate'
import { runFormProgram } from './form-program'
import { registerFormResultsRoutes } from './form-results-handler'
import { servedFormLanguage } from './form-served-language'
import { answerLockedForm } from './form-unlock-handlers'
import { handlePostQuizCheck } from './quiz-check-handler'
import type { FormRenderers } from './form-renderers'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { QuizResultView } from '@/domain/models/app/forms/form-quiz-result-service'
import type { Context, Hono } from 'hono'

/** Draws a result page: injected, as every form page renderer is. */
export type QuizResultRenderer = (
  app: Readonly<App>,
  form: Readonly<Form>,
  view: QuizResultView,
  request: { readonly activeLang?: string | undefined }
) => string

/** A token as the link carries it: base64url, at least 22 characters (128 bits). */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{22,128}$/

/**
 * The address of her result page, under `/forms/<name>`, carrying the page
 * language when the submission was made in another than the default one.
 */
export const quizResultPathOf = (
  app: Readonly<App>,
  formName: string,
  token: string,
  lang: string | undefined
): string => {
  const language = resolveDocumentLang(app.languages, lang)
  const isDefault = app.languages === undefined || language === app.languages.default
  return `/forms/${encodeURIComponent(formName)}/result/${token}${isDefault ? '' : `?lang=${encodeURIComponent(language)}`}`
}

/**
 * The released quiz `name` serves this caller: the form, the password prompt
 * a locked form answers, or `undefined` for anyone the page is not for.
 */
const releasedQuizOf = (c: Context, app: App, name: string) =>
  Effect.gen(function* () {
    const form = yield* servedFormOf(c, app, name)
    if (form?.quiz?.release === undefined || isDraftForm(form)) return undefined
    const { decision } = yield* evaluateFormAccessForRequest(c, form, app)
    if (decision.kind === 'locked') {
      const { search } = new URL(c.req.url)
      return answerLockedForm(c, app, {
        action: `/forms/${encodeURIComponent(form.name)}${search}`,
        returnTo: `${c.req.path}${search}`,
      })
    }
    return decision.kind === 'allow' ? form : undefined
  })

/** Her result as her page shows it: the kept explanations read only once it is released. */
const resultViewOf = (
  form: Readonly<Form>,
  quiz: NonNullable<Form['quiz']>,
  columns: Parameters<typeof quizResultViewOf>[1],
  stored: Parameters<typeof quizResultViewOf>[2]
) =>
  Effect.gen(function* () {
    const plain = quizResultViewOf({ ...form, quiz }, columns, stored)
    if (plain.kind !== 'released' || quiz.explanations === undefined) return plain
    const explanations = yield* readQuizExplanationsProgram({ form })
    return quizResultViewOf({ ...form, quiz }, columns, stored, explanations)
  })

/** Answer her result page, or `refused()` (an unknown form's answer) for anyone it is not for. */
const answerQuizResult = (
  c: Context,
  input: {
    readonly app: App
    readonly name: string
    readonly token: string
    readonly render: QuizResultRenderer
    readonly refused: () => Effect.Effect<Response>
  }
) =>
  Effect.gen(function* () {
    const { app, render, refused, token } = input
    const served = yield* releasedQuizOf(c, app, input.name)
    if (served instanceof Response) return served
    const quiz = served?.quiz
    if (served === undefined || quiz === undefined || !TOKEN_SHAPE.test(token)) {
      return yield* refused()
    }
    const form = served
    const stored = yield* readQuizResultProgram({ form, resultTokenHash: hashAccessToken(token) })
    if (stored === undefined) return yield* refused()
    const columns = app.tables?.find((table) => table.name === form.submitTo.table)?.fields ?? []
    const view = yield* resultViewOf(form, quiz, columns, stored)
    return c.html(render(app, form, view, { activeLang: servedFormLanguage(c, app) }), 200, {
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
    })
  })

/** The answer a form's own path gives when it has no page for this caller: none, pass on. */
const PASS_ON = new Response(undefined, { status: 404 })

const handleGetResult = (
  c: Context,
  app: App,
  render: QuizResultRenderer,
  page: { readonly name: string; readonly refused?: Response }
): Promise<Response> =>
  runFormProgram(
    c,
    answerQuizResult(c, {
      app,
      name: page.name,
      token: c.req.param('token') ?? '',
      render,
      refused: () =>
        page.refused === undefined ? answerNotFound(c) : Effect.succeed(page.refused),
    })
  )

/**
 * Her result page at `/forms/<name>/result/<token>`, and under the `path` of
 * every released quiz declaring one, where anyone it is not for goes on, as
 * for an undeclared address; and a practice quiz's « Check answer ».
 */
const registerQuizRoutes = (honoApp: Hono, app: App, render: QuizResultRenderer): void => {
  honoApp
    .get('/forms/:name/result/:token', (c) =>
      handleGetResult(c, app, render, { name: c.req.param('name') })
    )
    .post('/api/forms/:name/check', (c) => handlePostQuizCheck(c, app))
  ;(app.forms ?? []).forEach((form) => {
    if (typeof form.path !== 'string' || form.quiz?.release === undefined) return
    honoApp.get(`${form.path}/result/:token`, async (c, next) => {
      const answer = await handleGetResult(c, app, render, { name: form.name, refused: PASS_ON })
      if (answer !== PASS_ON) return answer
      await next()
      return undefined
    })
  })
}

/** The pages a form's results are read on: its summary (`results`), and each respondent's own quiz result. */
export const registerFormResultPages = (
  honoApp: Hono,
  app: App,
  renderers: Readonly<Pick<FormRenderers, 'renderFormResults' | 'renderQuizResult'>>
): void => {
  registerFormResultsRoutes(honoApp, app, renderers.renderFormResults)
  registerQuizRoutes(honoApp, app, renderers.renderQuizResult)
}
