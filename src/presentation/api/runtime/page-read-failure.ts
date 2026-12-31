/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether the read a page is NAMED after failed, for the answer the route
 * sends.
 *
 * A page bound to a `{ system }` record reads it through the request's record
 * reader, naming the endpoint as it is configured (`page-system-record-binding.ts`
 * is the one caller that does: a graph or a matrix reads through the same
 * reader without it). When that read FAILED — a server error, the 8-second
 * deadline, a connection failing or cut — the renderer draws the page saying
 * its data could not be loaded, and this watch tells the route, which answers
 * it `503`, never stored. A read the endpoint refused, or one that found no
 * record, is not a failure: the page keeps its own 404 (S1).
 */

import { isSystemReadFailed } from '@/domain/errors/system-read-failed-error'

type RecordReader = (
  endpoint: string,
  recordKey: string | undefined,
  configuredEndpoint?: string
) => Promise<Readonly<Record<string, unknown>> | undefined>

/** The request's record reader, and whether the page's own read through it failed. */
export interface WatchedPageRead {
  readonly read: RecordReader
  readonly failed: () => boolean
}

/** Watch `read` for the failure of the page's own record read. */
export function watchPageRead(read: RecordReader): WatchedPageRead {
  const seen = { failed: false }
  return {
    read: (endpoint, recordKey, configuredEndpoint) =>
      read(endpoint, recordKey, configuredEndpoint).catch((error: unknown) => {
        // One flag per request, read once the page is drawn.
        if (configuredEndpoint !== undefined && isSystemReadFailed(error)) seen.failed = true
        throw error
      }),
    failed: () => seen.failed,
  }
}

/** How a drawn page is sent: its status, its `Cache-Control`, and whether any cache may keep it. */
export interface PageAnswer {
  readonly status: 200 | 404 | 503
  readonly cacheControl: string
  readonly cacheable: boolean
}

/** A page whose own read failed: no copy kept anywhere, so the next visit reads afresh. */
const UNAVAILABLE: PageAnswer = { status: 503, cacheControl: 'no-store', cacheable: false }

/**
 * The answer for a page its route drew: `503`, `no-store`, never stored, never
 * revalidated (no `ETag`), when its own read failed; otherwise what the route
 * would send anyway. A refusal or a missing record never reaches here as a
 * failure: it keeps the route's own answer.
 */
export const pageAnswerFor = (
  readFailed: boolean,
  otherwise: { readonly status: 200 | 404; readonly cacheControl: string }
): PageAnswer => (readFailed ? UNAVAILABLE : { ...otherwise, cacheable: true })
