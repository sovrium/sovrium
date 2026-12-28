/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  FormFilesPastNumberError,
  FormStorageQuotaError,
  FormUndeclaredFileError,
  FormUploadError,
  FormUploadRefusedError,
  UNDECLARED_FILE_MESSAGE,
} from '@/presentation/api/forms/file-upload-admission'
import { storageErrorBody } from '@/presentation/api/runtime/auth-helpers'
import { renderSubmissionErrorHtml, respondValidation400 } from './submission-error-page'
import type { UploadOpenRefusal } from '@/application/ports/services/upload-ledger'
import type { FileCountStop } from '@/presentation/api/runtime/multipart-file-count'
import type { Context } from 'hono'

/*
 * How a submission whose files the server would not, or could not, store is
 * answered: shared by the submission endpoint and the edit endpoint through
 * `respondSubmissionFailure`.
 */

/**
 * A submission refused whole: a file under a name that takes none is a 400 whose
 * one fixed message names no field, so the posted name is never echoed; an
 * answer naming more stored files than its field takes, the 400 of one file too
 * many ({@link respondFileNotTaken}); files past `STORAGE_MAX_TOTAL_SIZE` are the bucket endpoint's 507, without figures.
 */
function respondSubmissionUploadRefusal(
  c: Context,
  isJsonClient: boolean,
  failure: unknown
): Response | undefined {
  if (failure instanceof FormUndeclaredFileError) {
    return respondValidation400(c, isJsonClient, '', failure.message)
  }
  if (failure instanceof FormFilesPastNumberError) {
    const { field, takes } = failure
    return respondFileNotTaken(c, isJsonClient, { kind: 'field-full', field, takes })
  }
  if (!(failure instanceof FormStorageQuotaError)) return undefined
  if (isJsonClient) return c.json(storageErrorBody(failure.message, 'QUOTA_EXCEEDED'), 507)
  return c.html(renderSubmissionErrorHtml(failure.message, '507 — storage full'), 507)
}

/**
 * A refused file: a refused type (or a bucket rule other than size) is a 400
 * validation answer naming the field; a refused size is a 413 naming the field.
 */
export function respondRefusedFile(
  c: Context,
  isJsonClient: boolean,
  failure: FormUploadRefusedError
): Response {
  if (failure.reason === 'type') {
    return respondValidation400(c, isJsonClient, failure.fieldName, failure.message)
  }
  const message = `${failure.fieldName} ${failure.message}`
  if (!isJsonClient) return c.html(renderSubmissionErrorHtml(message, '413 — file too large'), 413)
  const fieldErrors = [{ name: failure.fieldName, message: failure.message }]
  return c.json({ error: 'file_too_large', message, fieldErrors }, 413)
}

/**
 * A file the form does not take, refused as it starts to arrive, or before the
 * stored files an answer names are looked up: one more than its field takes is a
 * 400 naming the field and its number; one under a name
 * the form does not declare, the 400 whose one message repeats no name.
 */
export function respondFileNotTaken(
  c: Context,
  isJsonClient: boolean,
  stop: FileCountStop
): Response {
  if (stop.kind === 'undeclared-file') {
    return respondValidation400(c, isJsonClient, '', UNDECLARED_FILE_MESSAGE)
  }
  const { field, takes } = stop
  const sentence =
    takes === 1 ? `${field} takes one file` : `${field} takes at most ${String(takes)} files`
  return respondValidation400(c, isJsonClient, field, { sentence })
}

/**
 * A multipart post stopped for the uploads in progress: `507` when its files,
 * with what the others reserved, would pass `STORAGE_MAX_TOTAL_SIZE`; `429`
 * when its address has the most uploads in progress it may have; `503` when
 * they fill the spool cap. The last two say when to come back. Nothing is stored.
 */
export function respondUploadsInProgress(
  c: Context,
  isJsonClient: boolean,
  stop: 'quota' | UploadOpenRefusal
): Response {
  if (stop === 'quota') {
    const quota = new FormStorageQuotaError({ message: 'Storage quota exceeded' })
    return respondSubmissionUploadRefusal(c, isJsonClient, quota)!
  }
  const status = stop === 'too-many' ? 429 : 503
  const message =
    stop === 'too-many'
      ? 'Too many uploads are in progress from this address. Try again shortly.'
      : 'The server is receiving other uploads. Try again shortly.'
  const headers = { 'Retry-After': '5' }
  if (!isJsonClient) {
    return c.html(
      renderSubmissionErrorHtml(message, `${String(status)} — try again`),
      status,
      headers
    )
  }
  const code = stop === 'too-many' ? 'RATE_LIMITED' : 'SERVICE_UNAVAILABLE'
  return c.json(storageErrorBody(message, code), status, headers)
}

/**
 * A multipart post that was not read whole: `413` when its text answers ran
 * past what a form post carries in text (or the body past a bound the route
 * set), `400` when it broke off, is not the multipart it claims, or carries
 * more files than the route set. Nothing of it is stored.
 */
export function respondUnreadableBody(
  c: Context,
  isJsonClient: boolean,
  kind: 'text-too-large' | 'unreadable' | 'too-many-files' | 'body-too-large'
): Response {
  if (kind === 'text-too-large' || kind === 'body-too-large') {
    const message = 'The answers are longer than this form accepts.'
    if (!isJsonClient) return c.html(renderSubmissionErrorHtml(message, '413 — too long'), 413)
    return c.json({ error: 'answers_too_long', message }, 413)
  }
  const message = 'The form could not be read whole. Send it again.'
  if (!isJsonClient) return c.html(renderSubmissionErrorHtml(message, '400 — unreadable'), 400)
  return c.json({ error: 'unreadable_body', message }, 400)
}

/**
 * Map a file the server would not store, or could not store, to its response.
 * Returns `undefined` for any other failure.
 *
 * - A refused type (or a bucket rule other than size) is a 400 validation
 *   answer naming the field; a refused size is a 413 naming the field.
 * - A storage failure is the server's fault: 500 with a generic message. Its
 *   cause was logged where it happened, and never reaches the visitor.
 */
export function respondUploadFailure(
  c: Context,
  isJsonClient: boolean,
  failure: unknown
): Response | undefined {
  const wholeRefusal = respondSubmissionUploadRefusal(c, isJsonClient, failure)
  if (wholeRefusal !== undefined) return wholeRefusal
  if (failure instanceof FormUploadRefusedError) return respondRefusedFile(c, isJsonClient, failure)
  if (failure instanceof FormUploadError) {
    if (isJsonClient) return c.json({ error: 'upload_failed', message: failure.message }, 500)
    return c.html(renderSubmissionErrorHtml(failure.message, '500 — upload failed'), 500)
  }
  return undefined
}
