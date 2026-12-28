/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Multi-step form route handlers.
 *
 * Endpoints (registered in `presentation/api/routes/forms.ts`):
 *
 *   GET  /api/forms/:name/steps/:stepId
 *     Returns the step's HTML fragment with prefilled values from the
 *     per-session draft store. Backs the Previous button and any deep
 *     link to a non-first step.
 *
 *   POST /api/forms/:name/draft/reset
 *     Replaces the per-session draft with the posted values, discarding
 *     everything else the submitter had entered. Backs `onSuccess: reset`
 *     on a multi-step form: the flow restarts at step 1, and only the
 *     `preserveFields` values keep prefilling later steps.
 *
 *   POST /api/forms/:name/steps/:stepId/keep
 *     Merges the step's answers into the draft unchecked. Backs Previous,
 *     so the way back loses nothing answered on the step it leaves.
 *
 *   POST /api/forms/:name/steps/:stepId/advance
 *     Validates the current step's required + visible fields, merges the
 *     submitted values into the per-session draft, evaluates `goToWhen`
 *     rules to decide the next step, and returns `{ nextStepId }` JSON.
 *     `nextStepId` is `null` when the supplied step is already the last
 *     visible step (the runtime then shows the Submit button).
 *
 * The draft store lives in `./step-draft-store.ts`; which draft a request
 * continues is `./step-draft-session.ts`'s: the token the form's script sends
 * in a request header, else the `sovrium_form_draft` cookie.
 */

import { Effect } from 'effect'
import { resolveFormOptionSources } from '@/application/use-cases/forms/resolve-form-option-sources'
import { withoutWithheldAnswers } from '@/application/use-cases/forms/submit-form-field-shaping'
import { withServedOptionStock } from '@/application/use-cases/forms/submit-form-ledger'
import { isMultipartFormData } from '@/domain/kernel/format/media-type'
import { formStepAdvanceResponseSchema } from '@/domain/models/api/forms'
import {
  buildConditionValueMap,
  formTimeQuestions,
} from '@/domain/models/app/forms/form-field-helpers'
import { otherAnswersAsDrawn } from '@/domain/models/app/forms/form-other-choice-service'
import { withoutPasswordAnswers } from '@/domain/models/app/forms/form-password-answer-service'
import { foldRepeatRows } from '@/domain/models/app/forms/form-repeat-service'
import {
  findStep,
  resolveNextStepId,
  isStepVisible,
} from '@/domain/models/app/forms/multi-step-flow'
import { answerNotFound, shapedJson } from '@/presentation/api/runtime/run-effect'
import {
  denyFormAccess,
  evaluateFormAccessForRequest,
  resolveFormOptionVisitor,
} from './access-gate'
import { servedFormOf } from './draft-form-gate'
import { buildPrefillContext, formForCaller } from './form-page-context'
import { prefetchedPageLink } from './form-prefetched-answers'
import { awaitForm, runFormProgram } from './form-program'
import { isTimeUp, judgeFormClock, timeIsUp } from './form-time-limit-gate'
import { draftSessionOf, ensureDraftSession } from './step-draft-session'
import { mergeDraft, readDraft, replaceDraft } from './step-draft-store'
import { stepRefusalOf } from './step-refusal'
import type { ReadTableAsCaller } from '@/application/ports/services/page-renderer'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { FormOptionSets } from '@/domain/models/app/forms/form-option-source-service'
import type { Context } from 'hono'

/**
 * Renderer callback injected by the server-startup wiring. The route
 * cannot import directly from `presentation-rendering` under the layer
 * boundaries, so the infrastructure layer composes the route registration
 * with the rendering function it imports legally.
 */
export interface StepFragmentRenderer {
  readonly renderStepFragment: (
    app: Readonly<App>,
    form: Readonly<Form>,
    stepId: string,
    state: {
      readonly draftValues: Readonly<Record<string, unknown>>
      readonly optionSets?: FormOptionSets
      readonly query?: Readonly<Record<string, string>>
      readonly user?: Readonly<Record<string, unknown>>
    }
  ) => string
  /** The table API's answer to what this request's caller may see of a form's table. */
  readonly readTableAsCaller?: (c: Context) => ReadTableAsCaller
}

/**
 * Read the JSON body posted by the runtime's advance fetch. Falls back
 * to an empty object when the body is missing or malformed. A post labelled
 * multipart is never read as JSON: it may be as large as the files it carries.
 */
async function readJsonBody(c: Context): Promise<Record<string, unknown>> {
  if (isMultipartFormData(c.req.header('content-type'))) return {}
  const json = await c.req.json().catch(() => undefined)
  return ((json as Record<string, unknown> | undefined) ?? {}) as Record<string, unknown>
}

/** A step's draft over what `prefetch` fetched for her: the draft is her latest word. */
const withPrefetched = (
  c: Context,
  app: App,
  shown: Readonly<Form>,
  who: Parameters<typeof prefetchedPageLink>[3] & {
    readonly draft: Readonly<Record<string, unknown>>
  }
) =>
  Effect.map(prefetchedPageLink(c, app, shown, who), (link) => ({
    ...link?.answers,
    ...who.draft,
  }))

/**
 * `GET /api/forms/:name/steps/:stepId` — render the step's HTML
 * fragment with prefilled values from the per-session draft. Returns
 * 404 when the form or the step is not registered.
 *
 * This endpoint serves the gated form's own inputs, so it
 * enforces the form's `access.require` exactly as the canonical route
 * does. A status-only gate would not be enough here — the endpoint answers
 * with a bare fragment, so the denial must also carry none of the step.
 */
export const handleGetStepFragment = (
  c: Context,
  app: App,
  renderer: StepFragmentRenderer
): Promise<Response> =>
  runFormProgram(
    c,
    Effect.gen(function* () {
      const name = c.req.param('name')
      const stepId = c.req.param('stepId')
      if (!name || !stepId) return yield* answerNotFound(c)
      const form = yield* servedFormOf(c, app, name)
      if (!form) return yield* answerNotFound(c)
      const { decision, session } = yield* evaluateFormAccessForRequest(c, form, app)
      // A timed form's step requests carry its start, judged as the submission's is.
      const denied =
        denyFormAccess(c, form.name, decision, 'html') ??
        (isTimeUp(yield* judgeFormClock(c, form, session)) ? timeIsUp(c) : undefined)
      if (denied !== undefined) return yield* awaitForm(() => denied)
      const step = findStep(form, stepId)
      if (!step) return yield* answerNotFound(c)
      // The step offers what the whole form page offers this caller, and no other field.
      const shown = yield* withServedOptionStock(
        yield* formForCaller(c, app, form, {
          session,
          read: renderer.readTableAsCaller,
        })
      )
      const sessionId = ensureDraftSession(c, name)
      const draft = readDraft(sessionId, name)
      // A step asking a table-backed question carries the same choices as the
      // full page does (`respondWithForm`), read on this request.
      const visitor = yield* resolveFormOptionVisitor(session)
      const optionSets = yield* resolveFormOptionSources({ app, form: shown, visitor })
      // What a prefetch fetched for her fills the step as it fills the page; her draft wins.
      const answers = yield* withPrefetched(c, app, shown, { session, visitor, draft })
      // The step speaks the language its page was served in (the runtime forwards it).
      const activeLang = c.req.query('lang')
      // The page's query string and its reader, as the page has them: a `$query`
      // or `$user` prefill fills every step.
      const html = renderer.renderStepFragment(app, shown, stepId, {
        // An Other choice's typed text is drawn back in its box.
        draftValues: otherAnswersAsDrawn(form.fields, answers),
        optionSets,
        ...(yield* buildPrefillContext(c)),
        ...(activeLang !== undefined && activeLang !== '' ? { activeLang } : {}),
      })
      return c.html(html)
    })
  )

/**
 * `POST /api/forms/:name/steps/:stepId/advance` — validate the current
 * step, merge values into the draft, and resolve the next step id via
 * `goToWhen` rules (or linear fallthrough). Returns:
 *   - 400 `{ error, message, fieldErrors }` when a required+visible
 *     field is empty.
 *   - 200 `{ nextStepId }` on success. `nextStepId` is `null` when the
 *     supplied step was already the last visible step.
 *   - 404 when the form or step is not registered.
 *
 * Gated by the form's `access.require` before anything is
 * read or merged. The response body reveals the flow's step graph, so a
 * denied caller must not reach the resolver.
 */
export const handlePostStepAdvance = (
  c: Context,
  app: App,
  read: ((c: Context) => ReadTableAsCaller) | undefined
): Promise<Response> =>
  runFormProgram(
    c,
    Effect.gen(function* () {
      const name = c.req.param('name')
      const stepId = c.req.param('stepId')
      if (!name || !stepId) return yield* answerNotFound(c)
      const form = yield* servedFormOf(c, app, name)
      if (!form) return yield* answerNotFound(c)
      const { decision, session } = yield* evaluateFormAccessForRequest(c, form, app)
      // A timed form's step requests carry its start, judged as the submission's is.
      const denied =
        denyFormAccess(c, form.name, decision, 'json') ??
        (isTimeUp(yield* judgeFormClock(c, form, session)) ? timeIsUp(c) : undefined)
      if (denied !== undefined) return yield* awaitForm(() => denied)
      const step = findStep(form, stepId)
      if (!step) return yield* answerNotFound(c)

      // The step is checked over the fields the form offers this caller, and a
      // value for one it does not offer her is kept nowhere.
      const shown = yield* formForCaller(c, app, form, { session, read })
      const posted = foldRepeatRows(form, yield* awaitForm(() => readJsonBody(c)))
      const body = withoutWithheldAnswers(posted, form, shown)
      const sessionId = ensureDraftSession(c, name)
      const merged = { ...readDraft(sessionId, name), ...body }

      const refused = yield* stepRefusalOf(c, { app, session }, shown, {
        fields: step.fields,
        merged,
      })
      if (refused !== undefined) {
        return c.json(
          {
            error: 'validation_failed',
            message: refused.message,
            fieldErrors: [refused],
          },
          400
        )
      }

      // The draft keeps no password: the form's script carries it to the final submission.
      mergeDraft(sessionId, name, withoutPasswordAnswers(form, body))

      return shapedJson(
        c,
        { nextStepId: resolveVisibleNextStepId(app, form, stepId, merged) ?? null },
        formStepAdvanceResponseSchema
      )
    })
  )

/**
 * `POST /api/forms/:name/steps/:stepId/keep` — merge the step's answers into
 * the draft WITHOUT checking them, and answer 204. Backs Previous: the way
 * back leaves a step that may be half answered, and what was answered there
 * must still be there on the way on, and reach the submission.
 *
 * Gated exactly as the advance is, and a value for a field the form does not
 * offer this caller is kept nowhere.
 */
export const keepStep =
  (app: App, read: ((c: Context) => ReadTableAsCaller) | undefined) =>
  (c: Context): Promise<Response> =>
    runFormProgram(
      c,
      Effect.gen(function* () {
        const name = c.req.param('name')
        const stepId = c.req.param('stepId')
        if (!name || !stepId) return yield* answerNotFound(c)
        const form = yield* servedFormOf(c, app, name)
        if (!form) return yield* answerNotFound(c)
        const { decision, session } = yield* evaluateFormAccessForRequest(c, form, app)
        // A timed form's step requests carry its start, judged as the submission's is.
        const denied =
          denyFormAccess(c, form.name, decision, 'json') ??
          (isTimeUp(yield* judgeFormClock(c, form, session)) ? timeIsUp(c) : undefined)
        if (denied !== undefined) return yield* awaitForm(() => denied)
        if (!findStep(form, stepId)) return yield* answerNotFound(c)
        const shown = yield* formForCaller(c, app, form, { session, read })
        const body = withoutWithheldAnswers(yield* awaitForm(() => readJsonBody(c)), form, shown)
        mergeDraft(ensureDraftSession(c, name), name, withoutPasswordAnswers(form, body))
        return c.body(null, 204)
      })
    )

/**
 * Resolve the id of the next step the submitter should see, or `undefined`
 * when the supplied step was already the last visible one.
 *
 * Applies the skipped-step guard: never advance into a step whose
 * `visibleWhen` evaluates false. The resolver already handles linear
 * fall-through, so this is a defensive check on top of that.
 */
function resolveVisibleNextStepId(
  app: App,
  form: Readonly<Form>,
  stepId: string,
  merged: Readonly<Record<string, unknown>>
): string | undefined {
  // A `goToWhen` on a time question compares a time of day, a bound one included.
  const valueMap = buildConditionValueMap(form, merged, formTimeQuestions(form, app.tables))
  const nextStepId = resolveNextStepId(form, stepId, valueMap)
  if (nextStepId === undefined) return undefined
  const target = findStep(form, nextStepId)
  if (target === undefined || !isStepVisible(target, valueMap)) return undefined
  return nextStepId
}

/**
 * `POST /api/forms/:name/draft/reset` — replace the per-session draft with
 * the posted values. Returns 204 on success, 404 when the form is not
 * registered.
 *
 * The client posts the values its `onSuccess.preserveFields` names, read off
 * the DOM before the flow is rewound. Everything else is dropped: without
 * this the submitter restarts at step 1 but every later step still prefills
 * from the submission they just completed, so a "reset" form quietly
 * re-proposes the previous answers.
 *
 * Gated by the form's `access.require` exactly as the sibling step endpoints
 * are — it writes state keyed to the caller's own draft cookie, and a denied
 * caller must not reach it.
 */
export const handlePostDraftReset = (c: Context, app: App): Promise<Response> =>
  runFormProgram(
    c,
    Effect.gen(function* () {
      const name = c.req.param('name')
      if (!name) return yield* answerNotFound(c)
      const form = yield* servedFormOf(c, app, name)
      if (!form) return yield* answerNotFound(c)
      const { decision } = yield* evaluateFormAccessForRequest(c, form, app)
      const denied = denyFormAccess(c, form.name, decision, 'json')
      if (denied !== undefined) return yield* awaitForm(() => denied)

      const body = yield* awaitForm(() => readJsonBody(c))
      replaceDraft(ensureDraftSession(c, name), name, withoutPasswordAnswers(form, body))
      return c.body(null, 204)
    })
  )

/**
 * Fold the per-session step draft UNDER a multi-step form's final submission
 * body.
 *
 * A multi-step form renders exactly one step at a time — earlier steps are
 * REPLACED in the DOM, not hidden — so the browser's final submit carries only
 * the last step's inputs. Every answer from every earlier step is simply not in
 * the payload, and the submission is rejected for a required field the
 * submitter did fill. (This never surfaced because the shipped multi-step
 * specs post a complete payload straight to the submissions endpoint, skipping
 * the browser entirely; the browser path had no coverage.)
 *
 * The draft is already the accumulated flow — it is what `goToWhen` branches
 * on and what later steps prefill from — so it is the natural place to recover
 * those values. The posted body wins on every key: the visible step is the
 * submitter's most recent word, and a value they just changed must not be
 * overwritten by the copy the draft recorded on the way through.
 *
 * Scoped to stepped forms and further limited by the draft's carrier (the
 * script's header token, else the cookie): only the step endpoints ever write
 * a draft, and a caller that posts a complete payload without walking the
 * flow carries neither, so this is a no-op for them. The carrier is READ,
 * never created — a submission is not a reason to open a draft session.
 */
export function mergeStepDraftIntoBody(
  c: Context,
  form: Readonly<Form>,
  formName: string,
  body: Record<string, unknown>
): Record<string, unknown> {
  if (form.steps === undefined || form.steps.length === 0) return body
  const sessionId = draftSessionOf(c, formName)
  if (sessionId === undefined) return body
  return { ...readDraft(sessionId, formName), ...body }
}
