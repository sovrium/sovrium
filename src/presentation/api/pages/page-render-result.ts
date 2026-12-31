/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a page render answered, read as the page route sends it: a redirect, a
 * page (marked `unavailable` when its own read failed), an access refusal, or
 * nothing (a 404), and the cache status and caching it is answered with.
 */

import { pageAnswerFor } from '@/presentation/api/runtime/page-read-failure'
import type { PageRedirect } from './ended-session'
import type { PageRenderResult } from '@/application/ports/services/page-renderer'
import type { PageCacheOutcome } from '@/infrastructure/process/page-cache-telemetry'

/**
 * `X-Render-Cache`: `hit` (from the page cache), `miss` (rendered then stored),
 * `bypass` (not cacheable, authenticated, preview, `ECO_PAGE_CACHE=off`, or a
 * page whose own read failed). The telemetry module's own type, so the header
 * and the footprint counters share one vocabulary.
 */
export type CacheStatus = PageCacheOutcome

/** The page, marked `unavailable` when its own read failed: answered 503, never stored. */
export const withReadFailure = (resolved: ResolvedPage, failed: boolean): ResolvedPage =>
  failed && resolved !== undefined && 'html' in resolved
    ? { html: resolved.html, unavailable: true }
    : resolved

/** How a page is answered: an unavailable one bypasses every cache, kept by nobody. */
export const answeredAs = (
  resolved: ResolvedPage,
  cacheStatus: CacheStatus,
  cacheControl: string
) => {
  const answer = pageAnswerFor(resolved !== undefined && 'unavailable' in resolved, {
    status: 200,
    cacheControl,
  })
  return { cacheStatus: answer.cacheable ? cacheStatus : ('bypass' as const), ...answer }
}

/** Renders an access error page with a visible error message */
function renderAccessErrorPage(message: string): string {
  return `<!DOCTYPE html><html><head><title>Access Error</title></head><body><p>${message}</p></body></html>`
}

export type ResolvedPage =
  | PageRedirect
  | { readonly html: string; readonly unavailable?: true } // `unavailable`: its own read failed
  | { readonly unauthorized: true }
  | undefined

/** A PageRenderResult as a redirect, error or page HTML, unauthorized, or undefined (404). */
export function resolvePageResult(result: PageRenderResult): ResolvedPage {
  if (typeof result === 'string') return { html: result }
  if (!result || typeof result !== 'object') return undefined
  return resolveObjectResult(result)
}

function resolveObjectResult(
  result: PageRedirect | { readonly error: string } | { readonly unauthorized: true }
): ResolvedPage {
  if ('redirect' in result) return result
  if ('error' in result) return { html: renderAccessErrorPage(result.error) }
  if ('unauthorized' in result) return { unauthorized: true }
  return undefined
}
