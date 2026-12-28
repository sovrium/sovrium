/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { signedInWriter } from '@/application/use-cases/buckets/files-named-by'
import { removingFilesOfRefusedWrite } from '@/application/use-cases/buckets/remove-files-of-stopped-write'
import { revalidateInlinePrefillParent } from '@/application/use-cases/forms/inline-prefill-revalidation'
import { submitFormProgram } from '@/application/use-cases/forms/submit-form'
import { translatedForReader } from '@/application/use-cases/forms/submit-form-messages'
import { requestDeclinesTracking } from '@/domain/models/app/analytics/privacy-signals-service'
import { withRichTextAnswersDrawnBack } from '@/domain/models/app/app-form-ledger-answers-service'
import { isDraftForm } from '@/domain/models/app/forms/form-availability-flow'
import { withoutPasswordAnswers } from '@/domain/models/app/forms/form-password-answer-service'
import { hashIp, resolveIpHashSalt } from '@/infrastructure/forms/ip-hash'
import { resolveFormOptionVisitor } from '@/presentation/api/forms/access-gate'
import { checkSubmissionAttachmentReferences } from '@/presentation/api/forms/attachment-reference-guard'
import { multipartFileFieldNames } from '@/presentation/api/forms/file-upload-handler'
import { resultsLinkFor } from '@/presentation/api/forms/form-results-handler'
import { signThenUploadAnswers } from '@/presentation/api/forms/signed-answer-uploads'
import { mergeStepDraftIntoBody } from '@/presentation/api/forms/step-handlers'
import { getRequestStoredIp } from '@/presentation/api/middleware/client-ip'
import { pageWriteLanguage } from '@/presentation/api/runtime/page-write-language'
import { readRequestQuery } from '@/presentation/api/runtime/request-query'
import { settleSubmission } from './accepted-submission'
import { answerCopyFor, takeAnswerCopyRequest } from './answer-copy-request'
import { bookingAttemptCeiling } from './booking-gate'
import { mailBookingConfirmation } from './booking-mails'
import {
  answerFlowBound,
  isFlowBound,
  withoutFlowSignature,
  withoutFlowSignatureRequirement,
} from './flow-signature-submission'
import { withFormEncodedSeconds } from './form-encoded-durations'
import { formForCaller } from './form-page-context'
import { awaitForm } from './form-program'
import { formRateLimitKeyHash } from './form-rate-limit-key'
import { answerSubmission } from './native-post-answer'
import { submissionLinkTokens } from './submission-link-tokens'
import { respondParentMissing, respondSubmissionFailure } from './submission-responses'
import type { FormRenderers } from './form-renderers'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'
import type { Context } from 'hono'

type TableReader = FormRenderers['readTableAsCaller']

/**
 * A submission past the access gate: uploads, the parent check, then the
 * program. A draft's preview is decided here, at the entrance, and keeps
 * nothing on any road: its files and drawn marks are checked and never stored,
 * and a signature field bound to a signing flow does nothing.
 */
export const acceptSubmission = (
  request: SubmissionRequest,
  submitted: Record<string, unknown>
) => {
  // A booking attempt past its ceiling is refused before anything is read or tried.
  const limited = bookingAttemptCeiling(request.c, request.form, submitted)
  return limited === undefined ? acceptWithinCeiling(request, submitted) : Effect.succeed(limited)
}

type SubmissionRequest = Omit<RunSubmitProgramConfig, 'formName' | 'body'> & {
  readonly read: TableReader
}

/** {@link acceptSubmission} once the booking ceiling let it through. */
const acceptWithinCeiling = (request: SubmissionRequest, submitted: Record<string, unknown>) =>
  Effect.gen(function* () {
    const keep = !isDraftForm(request.form)
    if (keep && (yield* isFlowBound(request, submitted))) {
      return yield* answerFlowBound(request, submitted)
    }
    // The files stored for a submission that is not kept are removed.
    return yield* removingFilesOfRefusedWrite(acceptAnswers(request, submitted, keep))
  })

/** A submission's answers: its files stored, its parent checked, then the program. */
const acceptAnswers = (
  request: SubmissionRequest,
  submitted: Record<string, unknown>,
  keep: boolean
) =>
  Effect.gen(function* () {
    const { c, app, session, isJsonClient } = request
    const rawBody = keep ? submitted : withoutFlowSignature(request.form, submitted)
    // Checked and kept over the fields the form offers this submitter.
    const form = yield* formForCaller(c, app, request.form, { session, read: request.read })
    const { name } = form
    // Multi-step: the browser only ever submits the LAST step's inputs, so the earlier
    // steps' answers come from the accumulated draft. Read once: a step kept while this
    // submission is under way belongs to no submission. None for a single-page form, and
    // for any caller that posts a complete payload.
    const earlier = mergeStepDraftIntoBody(c, form, name, {})
    // An attachment value NAMING a stored file must name one the submitter can download, in
    // the column's bucket: checked on the raw body, before any upload (a refusal orphans
    // nothing), with the earlier steps' answers merged in, since they reach the table.
    const referenceError = yield* checkSubmissionAttachmentReferences({
      app,
      form,
      body: { ...earlier, ...rawBody },
      uploadedFields: multipartFileFieldNames(rawBody),
      session,
    })
    if (referenceError) return respondSubmissionFailure(c, isJsonClient, referenceError)
    // [internal ref] (file-uploads): Multipart bodies may carry `File` instances on
    // attachment fields. Upload each one to the form's resolved bucket and
    // replace the raw File with canonical `{ key, url, name, size, mimeType }`
    // metadata BEFORE the inline-prefill revalidation pass and the bound-
    // table write. JSON / urlencoded bodies pass through untouched.
    const uploadResult = yield* Effect.result(
      signThenUploadAnswers(app, form, rawBody, { submitter: session, keep })
    )
    if (uploadResult._tag === 'Failure') {
      return respondSubmissionFailure(c, isJsonClient, uploadResult.failure)
    }

    // Y-5: Inline-prefill revalidation runs after the upload step: a deleted parent
    // stops the submission after its files are stored: they are removed, and no ledger row is kept.
    const revalidation = yield* revalidateInlinePrefillParent({
      app,
      formName: name,
      referer: c.req.header('referer'),
      submitterUserId: session?.userId,
    })
    if (revalidation.kind === 'parent-missing') {
      return respondParentMissing(c, isJsonClient)
    }

    return yield* submitAndAnswer({
      c,
      app,
      formName: name,
      form,
      body: { ...earlier, ...withFormEncodedSeconds(c, app, form, uploadResult.success) },
      isJsonClient,
      session,
    })
  })

interface RunSubmitProgramConfig {
  readonly c: Context
  readonly app: App
  readonly formName: string
  /** The form as offered to this submitter (`formForCaller`). */
  readonly form: Readonly<Form>
  readonly body: Record<string, unknown>
  readonly isJsonClient: boolean
  /**
   * The signed-in submitter, if any: their id is captured on the ledger row
   * and the form's choice filters resolve `$currentUser`
   * for them as the page did.
   */
  readonly session: Parameters<typeof resolveFormOptionVisitor>[0]
}

/**
 * Run the `submitFormProgram` Effect and convert the result to the right
 * HTTP response. Extracted from `acceptSubmission` to keep both
 * functions under the project's complexity caps.
 */
const submitAndAnswer = (config: Readonly<RunSubmitProgramConfig>) =>
  Effect.gen(function* () {
    const { c, app, formName, form, isJsonClient, session } = config
    // The copy box is a request, never an answer: taken out before the answers are read.
    const { asked, body } = takeAnswerCopyRequest(config.body)
    const submitterUserId = session?.userId
    const visitor = yield* resolveFormOptionVisitor(session)
    const ipAddress = getRequestStoredIp(c)
    const userAgent = c.req.header('user-agent')
    // An embedded form posts to `?surface=embed` (`buildFormAttributes`); the
    // program reads that marker off the query (`splitSubmissionSurface`).
    const query = readRequestQuery(c)
    // S5: hash-on-write at the route boundary, so the raw IP never crosses
    // into the application layer or persistence. A request without an IP
    // hashes the empty string, so the ledger column stays populated and
    // anonymous traffic shares a stable rate-limit bucket.
    const submitterIpHash = hashIp(resolveIpHashSalt(), ipAddress ?? '')
    const links = submissionLinkTokens(c, app, formName)
    const program = submitFormProgram({
      app,
      formName,
      // A preview took the flow-bound signature's answer out, so it does not ask for it.
      form: isDraftForm(form) ? withoutFlowSignatureRequirement(form) : form,
      body,
      sender: signedInWriter(session),
      query,
      submitterIpHash,
      // The anti-spam bucket counts a signed-in submitter on her account, a visitor on her
      // address (an IPv6 client by its /64); the ledger keeps the full address digest.
      rateLimitKeyHash: formRateLimitKeyHash(c, session),
      ...(userAgent !== undefined ? { userAgent } : {}),
      ...(submitterUserId !== undefined ? { submitterUserId } : {}),
      ...(visitor !== undefined ? { visitor } : {}),
      ...links.hashes,
      writeLanguage: pageWriteLanguage(c, app),
      // DNT / Sec-GPC skip the submission's analytics event, as they skip a page view.
      declinesTracking: requestDeclinesTracking((name) => c.req.header(name)),
    })
    const result = yield* Effect.result(program)
    const settled = yield* settleSubmission(c, { form, isJsonClient, submitterUserId }, result)
    if (settled !== undefined) return settled
    if (result._tag === 'Success') yield* confirmBooking(c, { app, form, links, result })
    const answerCopy = yield* answerCopyFor(c, { app, form, asked, session }, result)
    return yield* awaitForm(() =>
      answerSubmission(c, {
        form,
        isJsonClient,
        // A refused post is drawn again with its rich text cleaned and no password.
        answers: withoutPasswordAnswers(form, withRichTextAnswersDrawnBack(app, form, body)),
        result,
        links,
        answerCopy,
        ...resultsLinkFor(app, form, session, c.req.query('lang')),
        translate: (text) => translatedForReader({ app, lang: c.req.query('lang') }, text),
      })
    )
  })

/** The confirmation of a slot the submission booked, with its private link. */
const confirmBooking = (
  c: Context,
  input: {
    readonly app: App
    readonly form: Readonly<Form>
    readonly links: ReturnType<typeof submissionLinkTokens>
    readonly result: { readonly success: Effect.Success<ReturnType<typeof submitFormProgram>> }
  }
) => {
  const { booking, answers, record } = input.result.success
  return mailBookingConfirmation(c, {
    ...{ app: input.app, form: input.form, booking, answers, record },
    manageUrl: input.links.manageUrlFor(booking).manageUrl,
    lang: pageWriteLanguage(c, input.app) ?? c.req.query('lang'),
  })
}
