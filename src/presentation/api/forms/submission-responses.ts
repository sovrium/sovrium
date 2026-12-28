/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { BookingTimesUnavailableError } from '@/application/use-cases/forms/booking-busy-times-program'
import {
  FormClosedError,
  FormFieldConstraintError,
  FormFieldForeignKeyError,
  FormFieldFormatError,
  FormFieldRequiredError,
  FormHoneypotTrippedError,
  FormNotFoundError,
  FormNotYetOpenError,
  FormRateLimitedError,
  FormSubmissionLimitError,
} from '@/application/use-cases/forms/submit-form'
import {
  BookingSlotTakenError,
  BookingUnansweredError,
} from '@/application/use-cases/forms/submit-form-booking'
import { CONSTRAINT_MESSAGES } from '@/domain/errors/constraint-violation-error'
import { findConstraintViolation } from '@/domain/errors/driver-failure'
import { writeOwnerGoneIn } from '@/domain/errors/organization-erasing-error'
import { RecordEventDepthLimitError } from '@/domain/errors/record-event-depth-limit-error'
import { ValidationError } from '@/domain/errors/validation-error'
import { isJsonMediaType, mediaTypeOf } from '@/domain/kernel/format/media-type'
import { parseUrl } from '@/domain/kernel/url/parse-url'
import { toSafeRedirectPath } from '@/domain/kernel/url/redirect-safety'
import { FORM_RETURN_PARAM } from '@/domain/models/app/forms/submission-ledger-service'
import { logError } from '@/infrastructure/logging/logger'
import { FieldValidationError } from '@/presentation/api/middleware/validation'
import { sanitizeError, statusOf } from '@/presentation/api/runtime/error-sanitizer'
import { toErrorResponse } from '@/presentation/api/runtime/run-effect'
import { timesUnavailable } from './booking-times-unavailable'
import { valueRefusalOf } from './data-protection-refusal'
import { renderSubmissionErrorHtml, respondValidation400 } from './submission-error-page'
import {
  formClosed,
  formHoneypotTripped,
  formNotFound,
  formNotYetOpen,
  formRateLimited,
  formSubmissionLimitReached,
} from './submission-refusals'
import { respondUploadFailure } from './submission-upload-responses'
import type { Context } from 'hono'

/*
 * The responses a form submission is answered with, shared by the submission
 * endpoint and the edit endpoint so a refused edit is answered exactly as a
 * refused first submission. (The body itself is read in `routes.ts`.)
 */

/**
 * Resolve the redirect target for a native browser form submission: the page
 * a form drawn again after a refusal names (`FORM_RETURN_PARAM`, since the
 * browser then stands on this address), else the Referer's path and query,
 * kept only when same-origin. Falls back to `'/'` when no Referer was sent
 * (some browsers strip it for cross-origin posts) or when its path would leave
 * the site — `https://host//evil.example/x` has the protocol-relative path
 * `//evil.example/x`. JSON clients never reach this branch.
 */
export function resolveSubmitRedirectTarget(c: Context): string {
  const page = toSafeRedirectPath(c.req.query(FORM_RETURN_PARAM) ?? '')
  if (page !== undefined && !page.startsWith('/api/')) return page
  const referer = c.req.header('referer')
  if (typeof referer !== 'string' || referer === '') return '/'
  // Strip the origin so the redirect stays same-origin even if the reverse
  // proxy rewrote the Host header, then let the one redirect check decide.
  const url = parseUrl(referer)
  return url === undefined ? '/' : (toSafeRedirectPath(`${url.pathname}${url.search}`) ?? '/')
}

/**
 * Build a parent-missing 422 response. Branches on the client's
 * `Content-Type` so JSON callers get `{ error, message }` while native
 * browser form submits get the inline-create error HTML page.
 *
 * Defense-in-depth: the response intentionally does NOT echo the submitted
 * `paramValue` back. The submitter already knows the value they sent, so
 * including it carries no UX benefit, and surfacing it in a 422 body would
 * make this endpoint a small enumeration oracle for any future auth-gated
 * inline-create flow ("did the host record exist at submit time?"). The
 * generic "parent record does not exist" message is sufficient for the
 * intended UX (the host record went away between page load and submit).
 */
export function respondParentMissing(c: Context, isJsonClient: boolean): Response {
  const message =
    'Parent record does not exist. The host record may have been deleted between page load and form submission.'
  if (isJsonClient) return c.json({ error: 'parent_missing', message }, 422)
  return c.html(renderSubmissionErrorHtml(message, '422 — parent does not exist'), 422)
}

/**
 * A write the bound table refused for its values (a business rule, a `block`
 * data-protection rule): a 400 with one field error per refused field
 * ({@link valueRefusalOf}). Returns `undefined` for any other failure.
 */
function respondBusinessRule400(
  c: Context,
  isJsonClient: boolean,
  failure: unknown
): Response | undefined {
  const refusal = valueRefusalOf(c, failure)
  if (refusal === undefined) return undefined
  if (isJsonClient) return c.json({ error: 'validation_failed', ...refusal }, 400)
  return c.html(renderSubmissionErrorHtml(refusal.message, '400 — validation failed'), 400)
}

/**
 * Map an availability / anti-spam rejection to its structured response.
 * Returns `undefined` when `failure` is not one of these errors so the caller
 * can fall through to the other failure branches. Extracted from
 * `respondSubmissionFailure` to keep that function under the complexity cap.
 *
 * - honeypot → 400 `{ error: 'invalid request' }`
 * - not-yet-open / closed / cap → 403
 */
function respondAvailability403(
  c: Context,
  failure: unknown,
  isJsonClient: boolean
): Response | undefined {
  // A start with no free place, or not offered: one answer whatever the cause.
  if (failure instanceof BookingSlotTakenError) return slotTaken(c, isJsonClient)
  if (failure instanceof BookingTimesUnavailableError) return timesUnavailable(c, isJsonClient)
  if (failure instanceof BookingUnansweredError) return bookingUnanswered(c, isJsonClient, failure)
  if (failure instanceof FormHoneypotTrippedError) {
    return formHoneypotTripped(c)
  }
  if (failure instanceof FormNotYetOpenError) {
    return formNotYetOpen(c, failure.opensAt, failure.message)
  }
  if (failure instanceof FormClosedError) {
    return formClosed(c, failure.closedAt)
  }
  if (failure instanceof FormSubmissionLimitError) {
    return formSubmissionLimitReached(c, failure.maxSubmissions, failure.currentCount)
  }
  return undefined
}

/**
 * Map a field-level validation failure (required / format / FK / generic
 * `FieldValidationError`) to its 400 `respondValidation400` response. Returns
 * `undefined` when `failure` is not one of these so the caller falls through
 * to the upload / 422 branches. Extracted to keep `respondSubmissionFailure`
 * under the complexity cap as the field-error family grew.
 */
function respondFieldValidation400(
  c: Context,
  isJsonClient: boolean,
  failure: unknown
): Response | undefined {
  // Required-field semantics: a field-level validation failure
  // (form `required: true`, column `required: true`, or any other
  // field-rule rejection) is a 400 with a `fieldErrors` envelope. The
  // catch-all 422 branch is kept for genuine server-side rejections
  // (table-validation crashes, permissions, etc.).
  // A required field or a format (email) refusal: both reasons name the field by its label.
  if (failure instanceof FormFieldRequiredError) {
    return respondValidation400(c, isJsonClient, failure.fieldName, {
      sentence: failure.message,
    })
  }
  // A format refusal may name several fields at once (times, durations, ranges), in the form's order.
  if (failure instanceof FormFieldFormatError) {
    return respondValidation400(c, isJsonClient, failure.fieldName, {
      sentence: failure.message,
      ...(failure.alsoRefused === undefined ? {} : { alsoRefused: failure.alsoRefused }),
    })
  }
  // FK violation on user-typed (or any FK) column.
  if (failure instanceof FormFieldForeignKeyError) {
    return respondValidation400(c, isJsonClient, failure.fieldName, {
      sentence: failure.message,
    })
  }
  // A unique / CHECK / NOT NULL refusal attributed to one submitted field.
  if (failure instanceof FormFieldConstraintError) {
    return respondValidation400(c, isJsonClient, failure.fieldName, {
      sentence: failure.message,
    })
  }
  if (failure instanceof FieldValidationError) {
    return respondValidation400(c, isJsonClient, failure.field ?? '', failure.message)
  }
  return undefined
}

/**
 * A submission an automation sent to the app's own address, refused before
 * anything was stored because its record would start the table's record
 * automations past the record-event depth limit: a 409, as the records API
 * answers it, whose message names the limit. Sending it again would be refused
 * again. Returns `undefined` for any other failure.
 */
function respondRecordEventDepth409(
  c: Context,
  isJsonClient: boolean,
  failure: unknown
): Response | undefined {
  if (!(failure instanceof RecordEventDepthLimitError)) return undefined
  if (isJsonClient) {
    return c.json({ error: 'record_event_depth_limit', message: failure.message }, 409)
  }
  return c.html(renderSubmissionErrorHtml(failure.message, '409 — loop stopped'), 409)
}

/** What a respondent reads on a page when what the form saves is frozen by a waiting approval. */
const APPROVAL_LOCK_PAGE_SENTENCE =
  'Your answers could not be sent: what this form saves is under review. Please try again later.'

/**
 * A submission refused because the table it writes, or the record it edits,
 * is frozen by a waiting approval: a 409, as the records API answers it.
 * Nothing was stored: the submission and its record are one transaction.
 * Returns `undefined` for any other failure.
 */
function respondApprovalLock409(
  c: Context,
  isJsonClient: boolean,
  failure: unknown
): Response | undefined {
  if (findConstraintViolation(failure) !== 'approval-lock') return undefined
  if (isJsonClient) {
    return c.json({ error: 'approval_lock', message: CONSTRAINT_MESSAGES['approval-lock'] }, 409)
  }
  return c.html(renderSubmissionErrorHtml(APPROVAL_LOCK_PAGE_SENTENCE, '409 — under review'), 409)
}

/**
 * A write the table refused before storing anything: a business rule's 400,
 * the loop stop's 409, or a waiting approval's 409.
 */
const respondWriteRefusal = (
  c: Context,
  isJsonClient: boolean,
  failure: unknown
): Response | undefined =>
  respondBusinessRule400(c, isJsonClient, failure) ??
  respondRecordEventDepth409(c, isJsonClient, failure) ??
  respondApprovalLock409(c, isJsonClient, failure)

/** What a visitor reads when the write failed for a reason no field explains. */
const SUBMISSION_NOT_STORED_MESSAGE = 'The submission could not be stored.'

/**
 * The words a visitor reads for a failure no earlier branch maps. Only the
 * engine's own validation refusal (a column a signing flow writes, a signature
 * already stored) was written for her and keeps its sentence; every other
 * failure (a database, driver, network or hashing fault, or any error not
 * foreseen here) may carry a table name, a query or a host (S4), so it reads
 * the generic sentence and its detail stays in the log.
 */
const visitorMessageOf = (failure: unknown): string =>
  failure instanceof ValidationError ? failure.message : SUBMISSION_NOT_STORED_MESSAGE

/** The words of a slot taken meanwhile or never offered. */
export const SLOT_TAKEN_MESSAGE = 'This time was just booked. Choose another one.'

/** The 409 of a booking whose slot has no free place: the same body whoever holds it. */
export const slotTaken = (c: Context, isJsonClient: boolean): Response =>
  isJsonClient
    ? c.json(
        { success: false, error: 'slot_taken', message: SLOT_TAKEN_MESSAGE, code: 'CONFLICT' },
        409
      )
    : c.html(renderSubmissionErrorHtml(SLOT_TAKEN_MESSAGE, '409 — time taken'), 409)

/**
 * A booking sent without a time: the question says what is missing; the
 * form's notice only that a time is needed, so the words are not said twice.
 */
const bookingUnanswered = (
  c: Context,
  isJsonClient: boolean,
  failure: BookingUnansweredError
): Response => {
  const named = `${failure.label}: choose a time`
  return isJsonClient
    ? c.json(
        {
          error: 'validation_failed',
          message: 'Choose a time to book.',
          fieldErrors: [{ name: failure.fieldName, message: named }],
        },
        400
      )
    : c.html(renderSubmissionErrorHtml(named, '400 — validation failed'), 400)
}

/**
 * A submission whose author's account, or whose organisation, is gone answers
 * what every write answers then, status and words read off the one error road; a
 * page reads the words.
 */
const respondOwnerGone = (c: Context, isJsonClient: boolean, failure: unknown): Response => {
  if (isJsonClient) return toErrorResponse(c, failure)
  const answer = sanitizeError(failure)
  const status = statusOf(answer)
  const page = renderSubmissionErrorHtml(
    answer.message ?? answer.error,
    `${String(status)} — ${answer.error}`
  )
  return c.html(page, status)
}

export function respondSubmissionFailure(
  c: Context,
  isJsonClient: boolean,
  failure: unknown
): Response {
  if (writeOwnerGoneIn(failure)) return respondOwnerGone(c, isJsonClient, failure)
  if (failure instanceof FormNotFoundError) {
    return formNotFound(c)
  }
  // Rate-limit rejections
  // surface a HTTP 429 with a `Retry-After: <seconds>` header. The body
  // intentionally does NOT include the trip reason — leaking
  // `rate_limit_per_ip` vs `rate_limit_per_form` to the client tells an
  // attacker which knob to circumvent. The ledger row records the reason
  // for admin visibility.
  if (failure instanceof FormRateLimitedError) {
    return formRateLimited(c, failure.retryAfterSec)
  }
  // Availability + anti-spam
  // rejections produce structured 400/403 bodies callers key on.
  const structured = respondAvailability403(c, failure, isJsonClient)
  if (structured !== undefined) return structured
  const refusal =
    respondFieldValidation400(c, isJsonClient, failure) ??
    respondWriteRefusal(c, isJsonClient, failure) ??
    respondUploadFailure(c, isJsonClient, failure)
  if (refusal !== undefined) return refusal
  const detail = failure instanceof Error ? failure.message : String(failure)
  // Log failures to stderr so DEBUG=sovrium:server runs surface them; the
  // raw `failure` is included so test debugging can see the underlying
  // Effect tagged error chain (FormSubmissionError / TableValidationError).
  logError(`[forms] submission rejected: ${detail}`, failure)
  const message = visitorMessageOf(failure)
  if (isJsonClient) return c.json({ error: 'submission_invalid', message }, 422)
  return c.html(renderSubmissionErrorHtml(message, '422 — submission rejected'), 422)
}

/**
 * Multipart submissions from the inline form runtime AND from
 * programmatic clients (test fixtures, third-party API consumers) want a
 * JSON response; a browser's own multipart post (a form offering a file,
 * sent without script) asks for HTML and is answered as a native post. Detect them alongside the application/json branch so
 * the Referer-based redirect is reserved for `<form action>` posts that
 * never set Accept and therefore truly want HTML navigation back to the
 * host page.
 */
export function detectJsonClient(c: Context): boolean {
  const contentType = c.req.header('content-type') ?? ''
  const acceptHeader = c.req.header('accept') ?? ''
  return (
    isJsonMediaType(mediaTypeOf(contentType)) ||
    (contentType.includes('multipart/form-data') && !acceptHeader.includes('text/html')) ||
    acceptHeader.includes('application/json')
  )
}
