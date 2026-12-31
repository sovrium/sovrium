/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How a drawn console surface is sent: the page, or its SPA content-only
 * partial, with the status and `Cache-Control` the shared page answer decides
 * (`pageAnswerFor`, the app's page route asks the same function). A page whose
 * own record read failed is a `503`, kept by nobody, its partial a `503` too, so
 * the console's navigation loads it in full; any other page keeps the console's
 * own answer.
 */

import {
  extractSurfaceContent,
  isPartialRequest,
  partialEchoHeaders,
} from '@/presentation/api/runtime/content-partial'
import { pageAnswerFor } from '@/presentation/api/runtime/page-read-failure'
import type { Context } from 'hono'

/** A console page is drawn for its reader, so only her own browser keeps it, and asks again. */
const PER_READER = 'private, no-cache'

/** The console page a missing address renders, answered with a 404 even when asked for directly. */
export const NOT_FOUND_PATH = '/404'

/** The status a console page answers when nothing failed. */
export const statusOf = (mountPath: string): 200 | 404 => (mountPath === NOT_FOUND_PATH ? 404 : 200)

/**
 * Answer a rendered surface: the SPA partial, or the page.
 *
 * SPA content-only partial: a partial request
 * (header `X-Sovrium-Partial: content` or `?_partial=1`) returns ONLY the inner
 * HTML of `#admin-surface-content` — the shell is stripped so the client nav
 * module swaps just that region. The partial reuses the full render verbatim;
 * if the content marker is missing it falls back to the full document (never an
 * empty partial).
 */
export const respondWithSurface = (
  c: Context,
  rendered: string,
  {
    status = 200,
    readFailed = false,
  }: { readonly status?: 200 | 404; readonly readFailed?: boolean } = {}
): Response => {
  // A console page is drawn for its reader — her powers, and her identity for a
  // `$user.*` gate — so no shared cache may keep one and hand it to another.
  const answer = pageAnswerFor(readFailed, { status, cacheControl: PER_READER })
  c.header('Cache-Control', answer.cacheControl)
  if (isPartialRequest(c)) {
    const content = extractSurfaceContent(rendered)
    if (content !== undefined) {
      // The destination's title travels BESIDE the body, because it lives in
      // the `<head>` the partial strips. The echo says the body really IS the
      // region: a fallback to the full document below carries no echo, so the
      // client full-loads rather than nesting a whole page inside the region.
      return c.html(content, answer.status, partialEchoHeaders(rendered))
    }
  }
  return c.html(rendered, answer.status)
}
