/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How some of a page's regions are sent (`runtime/region-partial.ts`): the
 * page's own answer, past every gate it passes, cut down to the regions asked.
 *
 * - `200` with the regions' elements, in page order; `204` when the page draws
 *   none of them for this reader.
 * - It says what it is (`X-Sovrium-Partial: regions`), and names the reader and
 *   the session it was drawn for, as a content-only partial does, so the page
 *   that asked never shows a region drawn for someone else.
 * - It is the reader's alone: no cache may store it.
 * - The ids asked for that it does not hold are listed, so the page that asked
 *   draws itself again whole instead.
 *
 * A page that is redirected, refused, not found or whose own read failed is
 * answered as that page is: this module is reached past all of them. Whatever
 * a regions request is answered, that answer is its sender's alone too
 * ({@link keepRegionsAnswersPrivate}).
 */

import { notePageSessionMark } from '@/presentation/api/middleware/session-mark'
import { PARTIAL_ECHO_HEADER, READER_HEADER } from '@/presentation/api/runtime/content-partial'
import {
  asksForRegions,
  REGIONS_MARK_HEADER,
  REGIONS_MISSING_HEADER,
  REGIONS_VALUE,
  type RegionsAnswer,
} from '@/presentation/api/runtime/region-partial'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import { readerKeyOf, readerSecretOf, type PageReader } from './page-partial'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Context, Hono } from 'hono'

/** What every answer to a regions request says of itself: its sender's alone, kept by no cache. */
const PRIVATE = 'private, no-store'

/** The reader a regions answer is drawn for, and the session mark it is drawn under. */
export const regionsReaderOf = (c: Context, session: SessionInfo | undefined): PageReader => ({
  reader: readerKeyOf(session, readerSecretOf(requestEnv(c))),
  mark: notePageSessionMark(c, session !== undefined),
})

/** Send `answer`, with the page answer's own `headers`, for the reader it was drawn for. */
export function sendRegions(
  c: Context,
  answer: RegionsAnswer,
  sent: { readonly headers: Readonly<Record<string, string>>; readonly drawnFor: PageReader }
): Response {
  const headers = {
    ...sent.headers,
    'Cache-Control': PRIVATE,
    [PARTIAL_ECHO_HEADER]: REGIONS_VALUE,
    [READER_HEADER]: sent.drawnFor.reader,
    [REGIONS_MARK_HEADER]: sent.drawnFor.mark,
    ...(answer.missing.length === 0 ? {} : { [REGIONS_MISSING_HEADER]: answer.missing.join(',') }),
  }
  return answer.body === '' ? c.body(null, 204, headers) : c.html(answer.body, 200, headers)
}

/**
 * Mark every answer to a regions request as its sender's alone, whatever its
 * status: the regions, a refusal, a page that is not found or not allowed, a
 * request past its ceiling. Mounted ahead of the page routes, so it sees each
 * of their answers last. Any other request's answer is left as it is.
 */
export const keepRegionsAnswersPrivate = <T extends Hono>(hono: T): T =>
  hono.use('*', async (c, next) => {
    await next()
    if (asksForRegions(c)) c.res.headers.set('Cache-Control', PRIVATE)
  }) as T
