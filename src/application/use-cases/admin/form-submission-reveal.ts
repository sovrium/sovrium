/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Reading form submissions through the body-reveal gate: a body is answered
 * only when the caller asks to reveal it, the instance allows body capture
 * (`ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED=true`) AND the caller's ACCOUNT role is
 * admin-equivalent.
 *
 * One submission: a reveal owes the critical `form.submission.body.revealed`
 * audit event, and a failed gate is refused by name (`body-capture-disabled`),
 * on HTTP (403) and over MCP alike.
 *
 * One page of the list: a reveal owes ONE critical
 * `form.submission.bodies.revealed` event for the read, and a failed gate is
 * NOT refused — the page answers without bodies and says so
 * (`bodiesRevealed: false`), so a read-only tier keeps its inbox.
 */

import { Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import {
  submissionLabelOf,
  submissionsResultSummary,
} from '@/application/use-cases/admin/form-labels'
import {
  answerWordsOf,
  withSubmissionRuns,
  withSubmissionsTriage,
} from '@/application/use-cases/admin/form-submission-triage'
import {
  buildSubmissionDetail,
  buildSubmissionsList,
  type SubmissionsListInput,
} from '@/application/use-cases/admin/form-submissions-overview'
import { resolveOperatorLanguage } from '@/application/use-cases/admin/operator-language'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { AUDIT_ACTIONS } from '@/domain/models/api/admin/audit-log/action-catalog'
import { bodyCaptureDisabledErrorSchema } from '@/domain/models/api/admin/forms'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import { groupSubmissionAnswers } from '@/domain/models/app/forms/form-submission-answers-service'
import { parseSovriumTimezone } from '@/domain/models/process-env/timezone'
import type {
  AdminReadOutcome,
  AdminReadRequest,
} from '@/application/use-cases/admin/admin-read-operation'
import type { App } from '@/domain/models/app'

export interface SubmissionRequest {
  readonly formName: string
  readonly submissionId: string
  readonly reveal: boolean
}

/**
 * Whether this instance lets an admin reveal submission bodies. Read per
 * request so a restart-free env change is honoured as the route always did.
 */
const bodyCaptureAllowed = ProcessEnv.pipe(
  Effect.map((env) => env['ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED'] === 'true')
)

const BODY_CAPTURE_DISABLED = 'body-capture-disabled'

/**
 * Whether the caller may be shown submission bodies on this instance: capture
 * allowed AND an admin-equivalent ACCOUNT role (not the audit actor's coerced
 * tier — the built-in `admin` and the app's top role both qualify).
 */
export const canRevealSubmissionBodies = Effect.fn('admin.forms.can-reveal-bodies')(function* (
  app: App,
  actorUserId: string
) {
  if (!(yield* bodyCaptureAllowed)) return false
  return isAdminEquivalent(yield* getUserRole(actorUserId, app), app)
})

/**
 * A revealed submission with its answers read through its form — each under
 * its question's label, in the form's sections — beside the raw `body`, which
 * stays what an export or an integration reads. Unrevealed, it is unchanged.
 */
const withAnswers = <T extends { readonly body?: Readonly<Record<string, unknown>> }>(
  app: App,
  formName: string,
  submission: T
): T => {
  const form = app.forms?.find((candidate) => candidate.name === formName)
  if (submission.body === undefined || form === undefined) return submission
  const answers = groupSubmissionAnswers(form, submission.body, answerWordsOf(app, form))
  return { ...submission, answers }
}

/** One submission, its body revealed only through the reveal gate, and named for people. */
export const readSubmission = (
  app: App,
  { formName, submissionId, reveal }: SubmissionRequest,
  caller: AdminReadRequest
) =>
  Effect.gen(function* () {
    // Judged on the ACCOUNT role, not the audit actor's coerced tier.
    const accountRole = yield* getUserRole(caller.actorUserId, app)
    const outcome = yield* buildSubmissionDetail({
      formName,
      submissionId,
      reveal,
      captureAllowed: yield* bodyCaptureAllowed,
      isAdmin: isAdminEquivalent(accountRole, app),
    })
    switch (outcome._tag) {
      case 'RevealDenied':
        return {
          _tag: 'Refused',
          status: 403,
          body: decodeOrThrow(bodyCaptureDisabledErrorSchema)({ error: BODY_CAPTURE_DISABLED }),
          reason: BODY_CAPTURE_DISABLED,
        } satisfies AdminReadOutcome
      case 'Ok': {
        const language = yield* resolveOperatorLanguage(caller)
        const operatorTimezone = parseSovriumTimezone(yield* ProcessEnv).zoneId
        const label = submissionLabelOf(app, outcome.body, language, operatorTimezone)
        const submission = yield* withSubmissionRuns(app, formName, outcome.body)
        return {
          _tag: 'Ok',
          body: { ...withAnswers(app, formName, submission), label },
          alsoAudit: outcome.bodyRevealed
            ? [{ action: AUDIT_ACTIONS.FORM_SUBMISSION_BODY_REVEALED, severity: 'critical' }]
            : [],
        } satisfies AdminReadOutcome
      }
      case 'NotFound':
      case 'ValidationFailed':
        return outcome
    }
  }).pipe(
    Effect.withSpan('admin.forms.read-submission', {
      attributes: { 'admin.form': formName, 'admin.reveal_requested': reveal },
    })
  )

/**
 * One page of a form's submissions, each with its body when the gate passes,
 * and every match counted in one phrase.
 */
export const readSubmissionsList = (
  app: App,
  input: SubmissionsListInput,
  caller: AdminReadRequest
) =>
  Effect.gen(function* () {
    const revealBodies = input.reveal && (yield* canRevealSubmissionBodies(app, caller.actorUserId))
    const outcome = yield* buildSubmissionsList(input, revealBodies)
    if (outcome._tag !== 'Ok') return outcome
    const language = yield* resolveOperatorLanguage(caller)
    return {
      _tag: 'Ok',
      body: {
        ...outcome.body,
        items: yield* withSubmissionsTriage(app, input.formName, outcome.body.items),
        resultSummary: submissionsResultSummary(outcome.body.total, language),
      },
      alsoAudit: revealBodies
        ? [{ action: AUDIT_ACTIONS.FORM_SUBMISSION_BODIES_REVEALED, severity: 'critical' }]
        : [],
    } satisfies AdminReadOutcome
  }).pipe(
    Effect.withSpan('admin.forms.read-submissions-list', {
      attributes: { 'admin.form': input.formName, 'admin.reveal_requested': input.reveal },
    })
  )
