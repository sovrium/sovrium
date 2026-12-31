/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A form's results page (`results`), at `/forms/<name>/results` and under the
 * form's own `path`.
 *
 * The form's own gate first (the lookup every doorway takes: drafts, countries
 * and role expiry; then `require`, email domains and a shared password), then
 * the summary's `audience`. A form without `results`, a draft, and anyone the
 * gates or the audience refuse get exactly what an unknown form returns. Behind
 * a shared password the page answers what the form's address answers until it
 * is typed: the prompt. The summary is computed from the stored answers once
 * per set of them and kept by this server per form and page language (see
 * `readFormResults`); each request reads only whether they changed. The page
 * is served `private, no-store`, with no tracker and no banner.
 */

import { Effect } from 'effect'
import { readFormResults } from '@/application/use-cases/forms/read-form-results'
import { evaluateFormAccess, toFormAccessSession } from '@/domain/models/app/forms/form-access-flow'
import { isDraftForm } from '@/domain/models/app/forms/form-availability-flow'
import { answerNotFound } from '@/presentation/api/runtime/run-effect'
import { resolveDocumentLang } from '@/presentation/render/forms/form-document-lang'
import { evaluateFormAccessForRequest, type FormRequestSession } from './access-gate'
import { servedFormOf } from './draft-form-gate'
import { runFormProgram } from './form-program'
import { servedFormLanguage } from './form-served-language'
import { answerLockedForm } from './form-unlock-handlers'
import type { App } from '@/domain/models/app'
import type { Form, FormResults } from '@/domain/models/app/forms'
import type { FormResultsView } from '@/domain/models/app/forms/form-results-service'
import type { Context, Hono } from 'hono'

/** Draws a results page: injected, as every form page renderer is. */
export type FormResultsRenderer = (
  app: Readonly<App>,
  form: Readonly<Form>,
  view: FormResultsView,
  request: {
    readonly activeLang?: string | undefined
    readonly signedIn?: boolean
    readonly framed?: boolean
  }
) => string

/** The address of a form's results page: under its `path`, else under `/forms/<name>`. */
export const resultsPathOf = (form: Readonly<Form>): string =>
  `${typeof form.path === 'string' ? form.path : `/forms/${form.name}`}/results`

/** Whether the summary's audience admits this caller. */
const audienceAdmits = (
  results: FormResults,
  session: FormRequestSession | undefined,
  app: Readonly<App>
): boolean =>
  evaluateFormAccess(
    results.audience,
    session === undefined ? undefined : toFormAccessSession(session, app)
  ).kind === 'allow'

/**
 * The link a confirmation offers to the results, for a respondent the
 * summary's audience admits; nothing for a form without `results`, a draft,
 * or anyone else. Carries the page language when it is not the default one.
 */
export const resultsLinkFor = (
  app: Readonly<App>,
  form: Readonly<Form>,
  session: FormRequestSession | undefined,
  lang: string | undefined
): { readonly resultsUrl?: string } => {
  const { results } = form
  if (results === undefined || isDraftForm(form) || !audienceAdmits(results, session, app)) {
    return {}
  }
  const language = resolveDocumentLang(app.languages, lang)
  const isDefault = app.languages === undefined || language === app.languages.default
  return {
    resultsUrl: `${resultsPathOf(form)}${isDefault ? '' : `?lang=${encodeURIComponent(language)}`}`,
  }
}

/**
 * Answer the results page of the form `name`, or `refused()` (an unknown
 * form's answer at this address) for anyone the page is not for.
 */
export const answerFormResults = (
  c: Context,
  input: {
    readonly app: App
    readonly name: string
    readonly render: FormResultsRenderer
    readonly refused: () => Effect.Effect<Response>
  }
) =>
  Effect.gen(function* () {
    const { app, render, refused } = input
    const form = yield* servedFormOf(c, app, input.name)
    const results = form?.results
    if (form === undefined || results === undefined || isDraftForm(form)) return yield* refused()
    const { decision, session } = yield* evaluateFormAccessForRequest(c, form, app)
    if (decision.kind === 'locked') {
      const { search } = new URL(c.req.url)
      return answerLockedForm(c, app, {
        action: `/forms/${encodeURIComponent(form.name)}${search}`,
        returnTo: `${c.req.path}${search}`,
      })
    }
    if (decision.kind !== 'allow' || !audienceAdmits(results, session, app)) {
      return yield* refused()
    }
    const activeLang = servedFormLanguage(c, app)
    const view = yield* readFormResults({
      app,
      form,
      results,
      language: resolveDocumentLang(app.languages, activeLang),
    })
    // A signed-in reader outside a frame finds her way back and Sign out above the summary.
    const reader = { signedIn: session !== undefined, framed: c.req.query('embed') === 'true' }
    return c.html(render(app, form, view, { activeLang, ...reader }), 200, {
      'Cache-Control': 'private, no-store',
    })
  })

/** The answer a form's own address gives when it has no form for this caller: none, pass on. */
const PASS_ON = new Response(null, { status: 404 })

/**
 * A form's results page; `refused` stands in for anyone it is not for: an
 * unknown form's answer at `/forms/<name>/results`, or `PASS_ON` under a path.
 */
const handleGetResults = (
  c: Context,
  app: App,
  render: FormResultsRenderer,
  page: { readonly name: string; readonly refused?: Response }
): Promise<Response> =>
  runFormProgram(
    c,
    answerFormResults(c, {
      app,
      name: page.name,
      render,
      refused: () =>
        page.refused === undefined ? answerNotFound(c) : Effect.succeed(page.refused),
    })
  )

/**
 * A form's results page at `/forms/<name>/results`, and under its own `path`
 * for every form declaring one, where anyone it is not for goes on, as for an
 * undeclared address.
 */
export const registerFormResultsRoutes = (
  honoApp: Hono,
  app: App,
  render: FormResultsRenderer
): void => {
  honoApp.get('/forms/:name/results', (c) =>
    handleGetResults(c, app, render, { name: c.req.param('name') })
  )
  ;(app.forms ?? []).forEach((form) => {
    if (typeof form.path !== 'string') return
    honoApp.get(`${form.path}/results`, async (c, next) => {
      const answer = await handleGetResults(c, app, render, { name: form.name, refused: PASS_ON })
      if (answer !== PASS_ON) return answer
      await next()
      return undefined
    })
  })
}
