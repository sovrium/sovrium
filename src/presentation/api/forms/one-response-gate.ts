/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One answer per respondent (`availability.oneResponsePer`), at the HTTP edge.
 *
 * `account` is a rule the server keeps: the ledger row of an accepted answer
 * names its account, the submission reserves its row under a guard no second
 * row of that account passes (`reserveLedgerSlot`), and the form's page asks
 * the ledger before it draws. `browser` is a courtesy: an HTTP-only marker
 * cookie, set after an accepted answer, carrying no answer and no identifier.
 * No IP address is read by either.
 */

import { Effect } from 'effect'
import { getCookie, setCookie } from 'hono/cookie'
import {
  FormAlreadyAnsweredError,
  hasAnsweredForm,
} from '@/application/use-cases/forms/submit-form-ledger'
import { ApiErrorCode } from '@/domain/models/api/error'
import {
  ANSWERED_MARKER_VALUE,
  answeredMarkerCookieName,
  carriesAnsweredMarker,
  takesOneAnswerPerAccount,
  takesOneAnswerPerBrowser,
} from '@/domain/models/app/forms/form-one-response-service'
import { isTransportRelaxed } from '@/infrastructure/process/security-posture'
import { errorBody } from '@/presentation/api/runtime/auth-helpers'
import type { FormRequestSession } from './access-gate'
import type { Form } from '@/domain/models/app/forms'
import type { Context } from 'hono'

/** A year: the marker outlives any survey it guards. */
const MARKER_MAX_AGE_SECONDS = 365 * 24 * 60 * 60

/** Whether this browser carries the form's answered marker (`oneResponsePer: browser`). */
export const answeredInThisBrowser = (c: Context, form: Readonly<Form>): boolean =>
  takesOneAnswerPerBrowser(form) && carriesAnsweredMarker(getCookie(c), form.name)

/**
 * Whether the caller has already answered the form: the browser's marker, or,
 * for a form taking one answer per account, an accepted ledger row naming her.
 */
export const answeredByCaller = (
  c: Context,
  form: Readonly<Form>,
  session: FormRequestSession | undefined
) => {
  if (answeredInThisBrowser(c, form)) return Effect.succeed(true)
  if (!takesOneAnswerPerAccount(form) || session === undefined) return Effect.succeed(false)
  return hasAnsweredForm(form, session.userId)
}

/**
 * Mark this browser as having answered `form` after an accepted submission, on
 * a form taking one answer per browser. `HttpOnly`, so no script reads it.
 *
 * - A form that is not embeddable: `SameSite=Lax`; `Secure` on a secure
 *   posture or an https request.
 * - An embeddable form (`embed.enabled`): `SameSite=None; Secure; Partitioned`,
 *   so a frame on another site keeps one mark per site showing the form, and
 *   no other site reads it. `Secure` always: a browser refuses a `Secure`
 *   cookie set over plain http (loopback excepted), so on a plain-http
 *   deployment the mark is simply not kept and the rule stays the courtesy it
 *   is. It never falls back to a cross-site cookie without `Secure`.
 */
export const markAnsweredInThisBrowser = (c: Context, form: Readonly<Form>): void => {
  if (!takesOneAnswerPerBrowser(form)) return
  const name = answeredMarkerCookieName(form.name)
  const lifetime = { path: '/', httpOnly: true, maxAge: MARKER_MAX_AGE_SECONDS } as const
  if (form.embed?.enabled === true) {
    setCookie(c, name, ANSWERED_MARKER_VALUE, {
      ...lifetime,
      sameSite: 'None',
      secure: true,
      partitioned: true,
    })
    return
  }
  setCookie(c, name, ANSWERED_MARKER_VALUE, {
    ...lifetime,
    sameSite: 'Lax',
    secure: !isTransportRelaxed() || new URL(c.req.url).protocol === 'https:',
  })
}

/** The words of the refusal, for a native post as for a JSON client. */
const ALREADY_ANSWERED_MESSAGE = 'You have already answered this form'

/**
 * A repeat answer, refused `403` with `error: "already answered"`: the form is
 * visible to this respondent, so the refusal is the closed-form family, not a
 * hidden one. A native post gets a small page saying the same.
 */
export const formAlreadyAnswered = (c: Context, isJsonClient: boolean): Response =>
  isJsonClient
    ? c.json(
        errorBody({
          error: 'already answered',
          message: ALREADY_ANSWERED_MESSAGE,
          code: ApiErrorCode.FORBIDDEN,
        }),
        403
      )
    : c.html(
        `<!DOCTYPE html>\n<html lang="en"><head><meta charset="UTF-8"><meta name="robots" content="noindex"><title>Already answered</title></head><body><main><p>${ALREADY_ANSWERED_MESSAGE}.</p></main></body></html>`,
        403
      )

/** Whether a program's failure is the one-answer-per-account refusal. */
export const isAlreadyAnswered = (failure: unknown): boolean =>
  failure instanceof FormAlreadyAnsweredError
