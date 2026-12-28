/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { resolveFormOptionSources } from '@/application/use-cases/forms/resolve-form-option-sources'
import { isMultipartFormData } from '@/domain/kernel/format/media-type'
import { withRichTextAnswersDrawnBack } from '@/domain/models/app/app-form-ledger-answers-service'
import { withoutPasswordAnswers } from '@/domain/models/app/forms/form-password-answer-service'
import { answersOnlyLocalNames } from '@/infrastructure/process/security-posture'
import {
  denyFormAccess,
  evaluateFormAccessForRequest,
  resolveFormOptionVisitor,
  signInOf,
} from '@/presentation/api/forms/access-gate'
import {
  handleEditSubmission,
  handleGetEditPage,
  handlePostDraft,
  handlePutAutosave,
  type FormLinkState,
} from '@/presentation/api/forms/access-link-handlers'
import {
  handleGetStepFragment,
  handlePostDraftReset,
  handlePostStepAdvance,
  keepStep,
} from '@/presentation/api/forms/step-handlers'
import { acceptsUploadBody } from '@/presentation/api/middleware/request-body-limit'
import {
  noteWhereCallerWorks,
  organizationMarkOf,
} from '@/presentation/api/middleware/session-mark'
import { hostScopedDefaultCaching } from '@/presentation/api/runtime/host-scoped-caching'
import { answerOnce } from '@/presentation/api/runtime/idempotency'
import { answerNotFound } from '@/presentation/api/runtime/run-effect'
import { withFormSpools } from '@/presentation/api/runtime/streamed-multipart-body'
import { withDrawnMark } from '@/presentation/render/forms/form-drawn-mark'
import { withDrawnPageScript } from '@/presentation/render/scripts/drawn-page-script'
import { registerFormReadPages } from './address-suggestions-handler'
import { servedFormOf } from './draft-form-gate'
import { answersOfPageDrawnHere } from './drawn-page-post'
import { handleGetFormClock } from './form-clock-handler'
import { closedReasonFor } from './form-closed-reason'
import { asEmbeddableFormPage, serveFormEmbedLauncher } from './form-embed-framing'
import { buildPrefillContext, formForCaller, servedFormFor } from './form-page-context'
import { pageLinkFor, withEarlierAnswersList } from './form-prefetch-page'
import { awaitForm, runFormProgram } from './form-program'
import { formQrCodeHandler } from './form-qr-handler'
import { formPageHeaders, privatePageHeaders, serveFactsFor } from './form-serve-facts'
import {
  isSentByTimer,
  isTimeUp,
  judgeFormClock,
  timeIsUp,
  withoutRequiredQuestions,
} from './form-time-limit-gate'
import { withTrackerPolicy } from './form-tracker-policy'
import { formPrompt, handlePostUnlock, unlockPostGuard } from './form-unlock-handlers'
import { openCountryDatabaseFor } from './form-visitor-gate'
import { answerRepeatedPost, answerRowChangePost, rememberPageApp } from './native-post-answer'
import { answeredInThisBrowser } from './one-response-gate'
import { answerPasswordPrompt } from './shared-password-door'
import { acceptSubmission } from './submission-acceptance'
import { readCappedSubmission, readSubmissionBody } from './submission-fields'
import { formNameRequired, formNotFound } from './submission-refusals'
import { detectJsonClient } from './submission-responses'
import type { FormRenderers } from './form-renderers'
import type { ProcessEnvShape } from '@/application/ports/services/process-env'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { Context, Hono } from 'hono'

/**
 * The GET-a-form decision chain, entered once the form has already been
 * resolved: access gate → availability window → render.
 *
 * Both doorways that serve a form's HTML run this — the canonical
 * `GET /forms/:name` and the custom `path` alias — so a form cannot be
 * reachable through one URL under rules only the other enforces.
 *
 * The seam is at the form-RESOLVED boundary rather than at the name
 * boundary on purpose: `c.req.param('name')` does not exist on a custom
 * path (the alias is registered as a literal route, not `/:name`), so the
 * alias cannot simply delegate to `handleGetForm`.
 *
 * A signed-out visitor goes to `access.redirectTo` when it is set; else an `authenticated` denial
 * gets a 401 page, and a role denial a 404 (S1 anti-enumeration), never a 403.
 */
const respondWithForm = (
  c: Context,
  app: App,
  form: Readonly<Form>,
  view: { readonly renderers: FormRenderers; readonly editLink?: FormLinkState }
) =>
  Effect.gen(function* () {
    const { renderers, editLink } = view
    const { decision, session } = yield* evaluateFormAccessForRequest(c, form, app)
    // Behind its shared password: the prompt, and nothing of the form.
    if (decision.kind === 'locked') return answerPasswordPrompt(c, app, formPrompt(c))
    const denied = denyFormAccess(c, form.name, decision, signInOf(c, form, session))
    if (denied !== undefined) return yield* awaitForm(() => denied)
    const activeLang = c.req.query('lang')
    const closed = yield* closedReasonFor(c, form, session)
    if (closed !== undefined) {
      // A frame on another site shows the notice too: the closed page is the form's page.
      const notice = yield* asEmbeddableFormPage(
        form,
        renderers.renderClosedForm(app, form, closed.reason, { activeLang, ...closed.at })
      )
      // A notice served to one person (signed in, or an admin's preview) is hers alone too.
      return c.html(notice.html, 200, {
        ...notice.headers,
        ...privatePageHeaders(form, session !== undefined),
      })
    }
    const prefillCtx = yield* buildPrefillContext(c)
    const shown = yield* servedFormFor(c, app, form, {
      session,
      read: renderers.readTableAsCaller,
      activeLang,
    })
    // Choices read from tables with the FORM's authority, on every serve — so a
    // public form lists rows its visitor could never read through the records
    // API, and a row added since the last load is offered on this one.
    const visitor = yield* resolveFormOptionVisitor(session)
    const optionSets = yield* resolveFormOptionSources({ app, form: shown, visitor })
    const link = yield* pageLinkFor(c, app, { form, shown }, { editLink, session, visitor })
    const serve = yield* serveFactsFor(c, app, shown, { session, link })
    const html = yield* awaitForm(() =>
      renderers.renderForm(app, shown, activeLang, {
        ...prefillCtx,
        optionSets,
        ...(link === undefined ? {} : { link }),
        ...serve,
      })
    )
    // A form other sites may open: the bridge to the framing site, and who may frame it.
    const { html: page, headers } = yield* asEmbeddableFormPage(
      form,
      yield* withEarlierAnswersList(c, app, shown, { session, visitor, html })
    )
    // A form drawing tracking pixels names their hosts, and only theirs, in its policy.
    const policy = withTrackerPolicy(shown, headers, serve)
    return sendFormPage(c, app, page, formPageHeaders(form, policy, serve, app))
  })

/**
 * A form page with its headers. One that declares no caching of its own is
 * kept off shared caches where its sharing image names the request's host.
 * In an app serving organisations it says which one it was drawn in.
 */
const sendFormPage = (
  c: Context,
  app: App,
  page: string,
  sent: Readonly<Record<string, string>>
): Response => {
  noteWhereCallerWorks(c)
  const marked = withDrawnMark(page, organizationMarkOf(c))
  return c.html(withDrawnPageScript(marked, app), 200, {
    ...sent,
    ...(sent['Cache-Control'] === undefined
      ? hostScopedDefaultCaching(c, { answersOnlyLocalNames: answersOnlyLocalNames() })
      : {}),
  })
}

/**
 * `GET /forms/:name` — render the form HTML at the canonical route.
 * Returns 404 when the form name is not registered in `app.forms[]`.
 */
const handleGetForm = (c: Context, app: App, renderers: FormRenderers): Promise<Response> =>
  runFormProgram(
    c,
    Effect.gen(function* () {
      const name = c.req.param('name')
      const form = name ? yield* servedFormOf(c, app, name) : undefined
      return yield* form ? respondWithForm(c, app, form, { renderers }) : answerNotFound(c)
    })
  )

type TableReader = FormRenderers['readTableAsCaller']

/**
 * `POST /api/forms/:name/submissions` — accept a submission, write to
 * the bound table when configured, then write the ledger row.
 *
 * JSON clients (the inline runtime included) get `{ submissionId, … }` or
 * `{ error, message, fieldErrors? }`. A native `<form action>` post goes back
 * to its page (with its success page in the form's place for a `successPage`
 * form), and a refusal naming fields answers 400 with that page, the fields
 * marked (`native-post-answer.ts`); any other refusal, a small error page.
 */
const handlePostSubmission = (c: Context, app: App, read: TableReader): Promise<Response> =>
  runFormProgram(
    c,
    Effect.gen(function* () {
      const name = c.req.param('name')
      const isJsonClient = detectJsonClient(c)
      if (!name) return formNameRequired(c)
      const form = yield* servedFormOf(c, app, name)
      if (!form) return formNotFound(c)
      // Enforce the form access gate before reading the
      // body. `authenticated` denial → 401; role denial → 404 (anti-enumeration).
      const { decision, session } = yield* evaluateFormAccessForRequest(c, form, app)
      const denied = denyFormAccess(c, form.name, decision, 'json')
      if (denied !== undefined) return yield* awaitForm(() => denied)
      // A timed form: a start that is missing, forged or past the limit is refused unread.
      const clock = yield* judgeFormClock(c, form, session)
      if (isTimeUp(clock)) return timeIsUp(c)
      if (answeredInThisBrowser(c, form)) return yield* answerRepeatedPost(c, isJsonClient)
      // A duplicate under its idempotency key is answered here, before anything
      // below — anti-spam, availability and the cap included — counts it.
      // Its files are taken as the form offered to this submitter takes them.
      const offered = isMultipartFormData(c.req.header('content-type'))
        ? yield* formForCaller(c, app, form, { session, read })
        : form
      const body = yield* awaitForm(async () => {
        const sent = await readCappedSubmission(c, app, offered, isJsonClient)
        return answersOfPageDrawnHere(c, { app, form, isJsonClient }, sent)
      })
      if (body instanceof Response) return body
      // A repeating group's add or remove button, posted without JavaScript: the page again.
      const redrawn = withoutPasswordAnswers(form, withRichTextAnswersDrawnBack(app, form, body))
      const rowChange = yield* awaitForm(() => answerRowChangePost(c, form, redrawn, isJsonClient))
      if (rowChange !== undefined) return rowChange
      return yield* answerOnce(
        c,
        { scope: { app, kind: 'forms', name, userId: session?.userId }, body },
        (rawBody) =>
          acceptSubmission(
            {
              c,
              app,
              // The timer's submission, once the server reads the limit reached, may leave questions empty.
              form: isSentByTimer(c, clock) ? withoutRequiredQuestions(form) : form,
              session,
              isJsonClient,
              read,
            },
            rawBody
          )
      )
    })
  )

/**
 * The form routes that take an answer: a multipart post to those that take
 * files may be upload-sized, and any other body is held as elsewhere.
 */
const formUploadHandlers = (honoApp: Hono, app: App, renderers: Readonly<FormRenderers>) => {
  const submissionBody = {
    read: async (c: Context, _app: App, offered: Readonly<Form>, isJsonClient: boolean) => {
      const read = await readSubmissionBody(c, app, offered, isJsonClient)
      return answersOfPageDrawnHere(c, { app, form: offered, isJsonClient }, read)
    },
    readTableAsCaller: renderers.readTableAsCaller,
  }
  return {
    submit: acceptsUploadBody(
      withFormSpools((c: Context) =>
        handlePostSubmission(rememberPageApp(c, honoApp), app, renderers.readTableAsCaller)
      )
    ),
    draft: acceptsUploadBody(withFormSpools((c) => handlePostDraft(c, app, submissionBody))),
    autosave: acceptsUploadBody(withFormSpools((c) => handlePutAutosave(c, app, submissionBody))),
    edit: acceptsUploadBody(withFormSpools((c) => handleEditSubmission(c, app, submissionBody))),
    advance: acceptsUploadBody(
      withFormSpools((c) => handlePostStepAdvance(c, app, renderers.readTableAsCaller))
    ),
  }
}

/** The answer a form's own address gives when it has no form for this caller: none, pass on. */
const PASS_ON = new Response(null, { status: 404 })

/**
 * Chain the form routes onto the parent Hono app.
 *
 * Registers:
 *   GET  /forms/:name              → render form HTML
 *   POST /api/forms/:name/submissions → write submission
 *
 * When a form declares a custom `path`, that path is also registered
 * as an alias for the canonical GET.
 *
 * `renderers` are injected by the caller (infrastructure/server) so this
 * file does not import directly from `presentation-rendering`; `env` is the
 * server's environment, which sizes the prompt's own guards.
 */
export function chainFormRoutes<T extends Hono>(
  honoApp: T,
  app: App,
  renderers: Readonly<FormRenderers>,
  env: ProcessEnvShape
): T {
  const uploads = formUploadHandlers(honoApp, app, renderers)
  registerFormReadPages(honoApp, app, renderers)
  const withCanonical = honoApp
    // The launcher another website loads, before `/forms/:name` would take its name.
    .get('/forms/embed.js', serveFormEmbedLauncher)
    .get('/forms/:name', (c) => handleGetForm(c, app, renderers))
    .get('/forms/:name/qr.svg', formQrCodeHandler(app))
    .post('/api/forms/:name/submissions', uploads.submit)
    // A shared password typed at the form's prompt, posted where it was drawn.
    .post('/forms/:name', unlockPostGuard(env), (c) => handlePostUnlock(c, app))
    .post('/api/forms/:name/unlock', (c) => handlePostUnlock(c, app))
    // Save and resume: keep a half-filled answer, mail its resume link.
    .post('/api/forms/:name/drafts', uploads.draft)
    // Autosave: a signed-in respondent's answers kept under her account as she types.
    .put('/api/forms/:name/autosave', uploads.autosave)
    // Edit after submit: the edit page, and the save (PUT, or POST from a native form).
    .get('/forms/:name/edit/:token', (c) =>
      handleGetEditPage(c, app, (form, editLink) =>
        respondWithForm(c, app, form, { renderers, editLink })
      )
    )
    .put('/api/forms/:name/submissions/edit/:token', uploads.edit)
    .post('/api/forms/:name/submissions/edit/:token', uploads.edit)
    // Multi-step navigation. Registered alongside the canonical submission
    // endpoint so the cross-validator's step-aware rules and the per-step
    // SSR share the same Hono app instance and access the same `app` payload.
    // Previous keeps the answers of the step it leaves (`keep`), unchecked.
    .post('/api/forms/:name/steps/:stepId/advance', uploads.advance)
    .post('/api/forms/:name/steps/:stepId/keep', keepStep(app, renderers.readTableAsCaller))
    // Draft reset backs `onSuccess: reset` on a multi-step form. Deliberately
    // NOT under `/steps/` — a form is free to declare a step whose id is
    // literally `reset`, and this must not be reachable by naming a step.
    .post('/api/forms/:name/draft/reset', (c) => handlePostDraftReset(c, app))
    .get('/api/forms/:name/steps/:stepId', (c) => handleGetStepFragment(c, app, renderers))
    // A timed form's signed start, for a page placing it with `formRef`.
    .get('/api/forms/:name/clock', (c) => handleGetFormClock(c, app))

  // Custom-path aliases: a form with a `path` is reached at `/forms/{name}` and at that path.
  //
  // The alias is a second doorway into the same form, so it runs the SAME
  // `respondWithForm` chain — access gate, then availability, then render.
  // It previously rendered unconditionally, which published a gated form's
  // whole body (field names and the anti-spam honeypot's input name
  // included) to anyone who knew the friendly URL.
  //
  // Note this only decides correctly when the request arrives with its
  // session attached: `authMiddleware` is mounted on each declared
  // `form.path` in `presentation/api/middleware/api-auth-guards.ts`.
  // Without that, every caller here looks anonymous and the gate would
  // deny the users it is meant to admit.
  return openCountryDatabaseFor(app.forms ?? []).reduce<T>((acc, form) => {
    if (typeof form.path !== 'string') return acc
    // The form's prompt posts its password back to this address too. A post
    // that reaches no prompt (a draft, a caller the gate turns away, a form
    // with no password) goes on to whatever answers an undeclared address.
    acc.post(form.path, unlockPostGuard(env), async (c, next) => {
      const answer = await handlePostUnlock(c, app, form.name, PASS_ON)
      if (answer !== PASS_ON) return answer
      await next()
      return undefined
    })
    return acc.get(form.path, async (c, next) => {
      const answer = await runFormProgram(
        c,
        Effect.flatMap(servedFormOf(c, app, form.name), (resolved) =>
          resolved ? respondWithForm(c, app, resolved, { renderers }) : Effect.succeed(PASS_ON)
        )
      )
      if (answer !== PASS_ON) return answer
      // A draft the caller may not see is no form at this address: the request
      // goes on to whatever answers an undeclared address, as for any other.
      await next()
      return undefined
    }) as T
  }, withCanonical as T)
}
