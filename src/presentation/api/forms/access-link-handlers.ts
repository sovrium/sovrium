/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { forgettingImageVariants } from '@/application/use-cases/buckets/image-variants'
import { removingFilesOfRefusedWrite } from '@/application/use-cases/buckets/remove-files-of-stopped-write'
import {
  autosaveFormDraftProgram,
  autosavesDrafts,
  openAutosavedDraftProgram,
} from '@/application/use-cases/forms/autosave-form-draft'
import {
  editFormSubmissionProgram,
  FormEditLinkNotFoundError,
} from '@/application/use-cases/forms/edit-form-submission'
import {
  openEditableSubmissionProgram,
  openResumeDraftProgram,
} from '@/application/use-cases/forms/open-form-access-link'
import { saveFormDraftProgram } from '@/application/use-cases/forms/save-form-draft'
import { FormNotFoundError } from '@/application/use-cases/forms/submit-form'
import {
  formDraftSavedResponseSchema,
  submissionEditResponseSchema,
} from '@/domain/models/api/forms/submissions'
import { answersFromLedgerData } from '@/domain/models/app/forms/form-access-link-service'
import { withoutPasswordAnswers } from '@/domain/models/app/forms/form-password-answer-service'
import {
  splitResumeStep,
  validResumeStep,
} from '@/domain/models/app/forms/form-resume-step-service'
import { FORM_RETURN_PARAM } from '@/domain/models/app/forms/submission-ledger-service'
import { hashAccessToken, issueAccessToken } from '@/infrastructure/forms/access-token'
import { hashIp, resolveIpHashSalt } from '@/infrastructure/forms/ip-hash'
import { createSlidingWindowLimiter } from '@/infrastructure/process/sliding-window-limiter'
import {
  denyFormAccess,
  evaluateFormAccessForRequest,
  type FormRequestSession,
} from '@/presentation/api/forms/access-gate'
import { checkEditAttachmentReferences } from '@/presentation/api/forms/attachment-reference-guard'
import { transformMultipartFiles } from '@/presentation/api/forms/file-upload-handler'
import { getRequestStoredIp } from '@/presentation/api/middleware/client-ip'
import { rateLimitedResponse } from '@/presentation/api/runtime/rate-limit-response'
import { answerNotFound, shapedJson } from '@/presentation/api/runtime/run-effect'
import { servedFormOf } from './draft-form-gate'
import { formForCaller } from './form-page-context'
import { awaitForm, runFormProgram } from './form-program'
import { formRateLimitKeyHash } from './form-rate-limit-key'
import { ensureDraftSession } from './step-draft-session'
import { mergeDraft } from './step-draft-store'
import { mergeStepDraftIntoBody } from './step-handlers'
import { formNotFound } from './submission-refusals'
import {
  detectJsonClient,
  resolveSubmitRedirectTarget,
  respondSubmissionFailure,
} from './submission-responses'
import type { ReadTableAsCaller } from '@/application/ports/services/page-renderer'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { RequestServices } from '@/infrastructure/logging/request-effect'
import type { Context } from 'hono'

/**
 * What a draft or an edit reads of its request as the submission endpoint
 * does: the body (JSON or a native form post), and the table API's answer to
 * what the caller may see of the form's table, so the form is offered — and
 * kept — exactly as on a first submission.
 */
export interface SubmissionRequestReaders {
  /** The body, or the refusal of a multipart one: not read whole, or a file `offered` does not take. */
  readonly read: (
    ...request: readonly [c: Context, app: App, offered: Readonly<Form>, isJsonClient: boolean]
  ) => Promise<Record<string, unknown> | Response>
  readonly readTableAsCaller: ((c: Context) => ReadTableAsCaller) | undefined
}

/**
 * What a resume or edit link brings to the form page: the answers to restore,
 * whether a resume link found nothing, and where the page posts instead.
 * Structurally the renderer's `FormLinkState`.
 */
export interface FormLinkState {
  readonly answers?: Readonly<Record<string, unknown>>
  readonly unavailable?: boolean
  readonly action?: string
  readonly editing?: boolean
  /** The step (or question) a resumed draft reopens at. */
  readonly step?: string
  /** An autosaved draft brought back: the page says its answers were restored. */
  readonly restored?: boolean
  /** The page drawn again for a refused post: it opens on the questions. */
  readonly redrawn?: boolean
  /** The earlier submission the page starts from (`?from=`), posted back with the answers. */
  readonly from?: string
}

/** The `?resume=` token of a request, when it carries one. */
export const resumeTokenOf = (c: Context): string | undefined => {
  const token = c.req.query('resume')
  return token === undefined || token === '' ? undefined : token
}

/** The address a submission with an edit link is reopened at. */
export const editPathOf = (formName: string, token: string): string =>
  `/forms/${encodeURIComponent(formName)}/edit/${token}`

/**
 * A token page's post names the page it comes back to: the page sends no
 * referrer, so a post without JavaScript could not find its way back otherwise.
 */
const returningTo = (page: string): string => `${FORM_RETURN_PARAM}=${encodeURIComponent(page)}`

/**
 * `GET /forms/:name?resume=<token>`: the saved answers and a form that posts
 * back with the token (so the submit consumes the draft) — or, for an
 * expired, used or unknown token, the same notice and an empty form.
 */
export const resolveResumeLink = (c: Context, form: Readonly<Form>) =>
  Effect.gen(function* () {
    const token = resumeTokenOf(c)
    if (token === undefined || form.saveAndResume?.enabled !== true) return undefined
    const saved = yield* openResumeDraftProgram({ form, tokenHash: hashAccessToken(token) })
    if (saved === undefined) return { unavailable: true } satisfies FormLinkState
    return {
      ...reopenAt(c, form, saved),
      // Back to the form without the spent link, never to the token's address.
      action: `/api/forms/${encodeURIComponent(form.name)}/submissions?resume=${encodeURIComponent(token)}&${returningTo(`/forms/${encodeURIComponent(form.name)}`)}`,
    } satisfies FormLinkState
  })

/**
 * A saved draft's answers and the step it reopens at. On a multi-step form the
 * answers also seed this visitor's step draft, so Previous finds an earlier
 * step filled and the final submit carries every step's answers.
 */
export const reopenAt = (
  c: Context,
  form: Readonly<Form>,
  saved: Readonly<Record<string, unknown>>
): Pick<FormLinkState, 'answers' | 'step'> => {
  const { answers, step } = splitResumeStep(saved)
  if (form.layout === 'multi-step')
    mergeDraft(ensureDraftSession(c, form.name), form.name, withoutPasswordAnswers(form, answers))
  const kept = validResumeStep(form, step)
  return kept === undefined ? { answers } : { answers, step: kept }
}

/**
 * `GET /forms/:name/edit/:token` — the form reopened with the submitted
 * answers, posting to the edit endpoint. Past the window, and for a token
 * never issued, the plain 404 page: a guessed link learns nothing.
 */
export const handleGetEditPage = <E>(
  c: Context,
  app: App,
  respond: (
    form: Readonly<Form>,
    link: FormLinkState
  ) => Effect.Effect<Response, E, RequestServices>
): Promise<Response> =>
  runFormProgram(
    c,
    Effect.gen(function* () {
      // The token is in the address: every answer here, a dead link's included, sends no referrer.
      c.header('Referrer-Policy', 'no-referrer')
      const form = yield* servedFormOf(c, app, c.req.param('name') ?? '', 'keep')
      const token = c.req.param('token') ?? ''
      if (form?.editAfterSubmit === undefined) return yield* answerNotFound(c)
      const { decision } = yield* evaluateFormAccessForRequest(c, form, app)
      const denied = denyFormAccess(c, form.name, decision, 'html')
      if (denied !== undefined) return yield* awaitForm(() => denied)
      const row = yield* openEditableSubmissionProgram({
        form,
        tokenHash: hashAccessToken(token),
      })
      if (row === undefined) return yield* answerNotFound(c)
      return yield* respond(form, {
        answers: answersFromLedgerData(form, row.data),
        action: `/api/forms/${encodeURIComponent(form.name)}/submissions/edit/${token}?${returningTo(editPathOf(form.name, token))}`,
        editing: true,
      })
    })
  )

/**
 * An edit's body with the files picked on the edit page uploaded, as on a first
 * submission, or the answer refusing it. A body that could not be read whole
 * arrives as its refusal and is answered with it. The files it names are
 * checked first, as a first submission's are, so a refusal stores nothing.
 */
const uploadedEditBody = (
  c: Context,
  input: {
    readonly app: App
    readonly declared: Form
    readonly offered: Form
    readonly tokenHash: string
    readonly body: Record<string, unknown> | Response
    readonly session: FormRequestSession | undefined
    readonly isJsonClient: boolean
  }
) =>
  Effect.gen(function* () {
    const { app, offered, body, session } = input
    if (body instanceof Response) return body
    const refused = yield* checkEditAttachmentReferences({ ...input, body, form: offered })
    if (refused) return respondSubmissionFailure(c, input.isJsonClient, refused)
    const uploaded = yield* Effect.result(transformMultipartFiles(app, offered, body, session))
    return uploaded._tag === 'Failure'
      ? respondSubmissionFailure(c, true, uploaded.failure)
      : uploaded.success
  })

/**
 * `PUT /api/forms/:name/submissions/edit/:token` (and `POST`, which a native
 * form can send) — save an edit. Refused like a first submission; an unknown
 * or expired link, or a form without `editAfterSubmit`, answers the one 404.
 * The files stored for an edit that is not kept are removed.
 */
export const handleEditSubmission = (
  c: Context,
  app: App,
  readers: SubmissionRequestReaders
): Promise<Response> =>
  runFormProgram(
    c,
    Effect.gen(function* () {
      const form = yield* servedFormOf(c, app, c.req.param('name') ?? '', 'keep')
      if (form?.editAfterSubmit === undefined) return formNotFound(c)
      const { decision, session } = yield* evaluateFormAccessForRequest(c, form, app)
      const denied = denyFormAccess(c, form.name, decision, 'json')
      if (denied !== undefined) return yield* awaitForm(() => denied)
      const isJsonClient = detectJsonClient(c)
      const offered = yield* formForCaller(c, app, form, {
        session,
        read: readers.readTableAsCaller,
      })
      const tokenHash = hashAccessToken(c.req.param('token') ?? '')
      const uploaded = yield* uploadedEditBody(c, {
        ...{ app, declared: form, offered, tokenHash, session, isJsonClient },
        body: yield* awaitForm(() => readers.read(c, app, offered, isJsonClient)),
      })
      if (uploaded instanceof Response) return uploaded
      const result = yield* Effect.result(
        forgettingImageVariants(editFormSubmissionProgram)({
          ...{ app, formName: form.name, form: offered, tokenHash, editor: session },
          body: uploaded,
          lang: c.req.query('lang'),
        })
      )
      if (result._tag === 'Failure') {
        if (result.failure instanceof FormEditLinkNotFoundError) return formNotFound(c)
        return respondSubmissionFailure(c, isJsonClient, result.failure)
      }
      if (!isJsonClient) return c.redirect(resolveSubmitRedirectTarget(c), 303)
      return shapedJson(c, result.success, submissionEditResponseSchema)
    }).pipe(removingFilesOfRefusedWrite)
  )

/** Read a draft request: an address and the answers so far, each of the expected kind. */
const readDraftRequest = (body: Readonly<Record<string, unknown>>) => ({
  email: typeof body['email'] === 'string' ? body['email'] : '',
  step: typeof body['step'] === 'string' ? body['step'] : undefined,
  answers:
    typeof body['data'] === 'object' && body['data'] !== null && !Array.isArray(body['data'])
      ? (body['data'] as Record<string, unknown>)
      : {},
})

/**
 * `POST /api/forms/:name/drafts` — keep a half-filled answer and mail its
 * resume link. The token travels only in the mail: the answer states when the
 * link expires and nothing else. A form without `saveAndResume` answers 404.
 */
export const handlePostDraft = (
  c: Context,
  app: App,
  readers: SubmissionRequestReaders
): Promise<Response> =>
  runFormProgram(
    c,
    Effect.gen(function* () {
      const form = yield* servedFormOf(c, app, c.req.param('name') ?? '', 'keep')
      if (form?.saveAndResume?.enabled !== true) return formNotFound(c)
      const { decision, session } = yield* evaluateFormAccessForRequest(c, form, app)
      const denied = denyFormAccess(c, form.name, decision, 'json')
      if (denied !== undefined) return yield* awaitForm(() => denied)
      const offered = yield* formForCaller(c, app, form, {
        session,
        read: readers.readTableAsCaller,
      })
      const body = yield* awaitForm(() => readers.read(c, app, offered, true))
      if (body instanceof Response) return body
      const draft = readDraftRequest(body)
      const { email, step } = draft
      // A multi-step form's earlier steps live in the visitor's step draft, not on the page.
      const answers = mergeStepDraftIntoBody(c, form, form.name, { ...draft.answers })
      const issued = issueAccessToken()
      const userAgent = c.req.header('user-agent')
      return yield* saveFormDraftProgram({
        app,
        formName: form.name,
        form: offered,
        email,
        answers,
        ...(step === undefined ? {} : { step }),
        token: issued.token,
        tokenHash: issued.hash,
        submitterIpHash: hashIp(resolveIpHashSalt(), getRequestStoredIp(c) ?? ''),
        rateLimitKeyHash: formRateLimitKeyHash(c, session),
        userAgent,
      }).pipe(
        Effect.map((saved) => shapedJson(c, saved, formDraftSavedResponseSchema, 201)),
        Effect.catch((failure) =>
          Effect.succeed(
            failure instanceof FormNotFoundError
              ? formNotFound(c)
              : respondSubmissionFailure(c, true, failure)
          )
        )
      )
    })
  )

/**
 * `GET /forms/:name` for a signed-in respondent of a form that autosaves: her
 * draft, reopened with a notice that her answers were restored, at the step
 * it was saved on. Another account, and anyone signed out, finds none.
 */
export const resolveAutosavedDraft = (
  c: Context,
  form: Readonly<Form>,
  session: { readonly userId: string } | undefined
) =>
  Effect.gen(function* () {
    if (session === undefined || !autosavesDrafts(form)) return undefined
    const saved = yield* openAutosavedDraftProgram({ form, submitterUserId: session.userId })
    if (saved === undefined) return undefined
    return { ...reopenAt(c, form, saved), restored: true } satisfies FormLinkState
  })

/**
 * Autosaves per account and form in a minute. The page saves at most once per
 * pause in typing (600 ms) and one save at a time, so a person stays far under
 * it; a script replaying the endpoint does not, and each save is a write.
 */
const AUTOSAVE_WINDOW = { windowMs: 60_000, maxRequests: 120 } as const
const autosaves = createSlidingWindowLimiter()

/**
 * `PUT /api/forms/:name/autosave` — keep a signed-in respondent's answers as
 * she types (`saveAndResume.autosave`), under her account: `204`. A form that
 * does not autosave, a caller its gate refuses, and a caller with no session
 * are answered as for an unknown form; nothing is mailed and no token issued.
 * Past {@link AUTOSAVE_WINDOW} saves of one account on one form, `429`.
 */
export const handlePutAutosave = (
  c: Context,
  app: App,
  readers: SubmissionRequestReaders
): Promise<Response> =>
  runFormProgram(
    c,
    Effect.gen(function* () {
      const form = yield* servedFormOf(c, app, c.req.param('name') ?? '', 'keep')
      if (form === undefined || !autosavesDrafts(form)) return formNotFound(c)
      const { decision, session } = yield* evaluateFormAccessForRequest(c, form, app)
      const denied = denyFormAccess(c, form.name, decision, 'json')
      if (denied !== undefined) return yield* awaitForm(() => denied)
      if (session === undefined) return formNotFound(c)
      const budget = autosaves.consume(`${form.name}\u0000${session.userId}`, AUTOSAVE_WINDOW)
      if (budget.limited) return rateLimitedResponse(c, budget.retryAfter)
      const offered = yield* formForCaller(c, app, form, {
        session,
        read: readers.readTableAsCaller,
      })
      const body = yield* awaitForm(() => readers.read(c, app, offered, true))
      if (body instanceof Response) return body
      const draft = readDraftRequest(body)
      return yield* autosaveFormDraftProgram({
        app,
        form: offered,
        submitterUserId: session.userId,
        answers: mergeStepDraftIntoBody(c, form, form.name, { ...draft.answers }),
        ...(draft.step === undefined ? {} : { step: draft.step }),
      }).pipe(
        Effect.as(c.body(null, 204)),
        // A value the table's block rules refuse is answered as a submission's.
        Effect.catchTag('DataProtectionBlockedError', (failure) =>
          Effect.succeed(respondSubmissionFailure(c, true, failure))
        )
      )
    })
  )
