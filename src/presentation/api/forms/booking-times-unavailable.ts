/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { renderSubmissionErrorHtml } from './submission-error-page'
import type { BookingTimesUnavailable } from '@/domain/models/api/forms/forms'
import type { Context } from 'hono'

/** The fixed words of free times that cannot be read: which calendar, and why, is the log's. */
const TIMES_UNAVAILABLE: BookingTimesUnavailable = {
  success: false,
  error: 'booking_times_unavailable',
  message: 'The free times cannot be read right now. Try again in a few minutes.',
  code: 'SERVICE_UNAVAILABLE',
}

/**
 * The 503 of a slots read, a booking or a move while a calendar the question
 * reads busy times from cannot be read and keeps no recent copy, under
 * `whenUnavailable: close`. Nothing was written; the visitor may try again in
 * a minute.
 */
export const timesUnavailable = (c: Context, isJsonClient = true): Response => {
  c.header('Retry-After', '60')
  c.header('Cache-Control', 'no-store')
  return isJsonClient
    ? c.json(TIMES_UNAVAILABLE, 503)
    : c.html(renderSubmissionErrorHtml(TIMES_UNAVAILABLE.message, '503 — times unavailable'), 503)
}
