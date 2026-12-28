/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How a drawn page becomes an HTTP answer: its headers (the cache status, its
 * caching, the feature grants of its config), its body (the document, its
 * content-only partial, or nothing for a 404), and the reader it is stamped
 * for. `page-render-pipeline.ts` decides what is drawn and from where; a page
 * sent in parts (`page-parts-answer.ts`) carries the same headers.
 */

import { type Context } from 'hono'
import { recordPageCacheOutcome } from '@/infrastructure/process/page-cache-telemetry'
import { answersOnlyLocalNames } from '@/infrastructure/process/security-posture'
import { organizationMarkOf } from '@/presentation/api/middleware/session-mark'
import { isPartialRequest } from '@/presentation/api/runtime/content-partial'
import { hostScopedCacheControl } from '@/presentation/api/runtime/host-scoped-caching'
import { featurePolicyHeaders } from '@/presentation/api/runtime/microphone-permission'
import { pageAnswerFor } from '@/presentation/api/runtime/page-read-failure'
import { markPageAnswerTiming } from '@/presentation/api/runtime/page-timing-mark'
import { varyOnPartial } from '@/presentation/api/runtime/vary'
import { withDrawnMark } from '@/presentation/render/forms/form-drawn-mark'
import { pageGrantedFeatures } from '@/presentation/render/page/page-microphone-detection'
import { sendPageRedirect } from './ended-session'
import {
  drawsOwnChrome,
  isPartialEligible,
  pagePartialInParts,
  pagePartialOf,
  pageReaderOf,
  stampReader,
} from './page-partial'
import { regionsReaderOf, sendRegions } from './page-regions-answer'
import {
  answeredAs,
  type resolvePageResult,
  type CacheStatus,
  type ResolvedPage,
} from './page-render-result'
import { isRevalidatedDisposition, sendRevalidatedPage } from './page-revalidation'
import type {
  HonoAppConfig,
  SessionCookie,
} from '../../../application/ports/contracts/hono-app-config'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { RegionsRun } from '@/presentation/api/runtime/region-partial'

/**
 * Sends a resolved page result as an HTTP response, or returns undefined for 404.
 *
 * HTML page responses carry two cache headers:
 *  - `X-Render-Cache`: the {@link CacheStatus} (diagnostic / E2E observable).
 *  - `Cache-Control`: the disposition chosen by the caller — see
 *    `page-cache-decision.ts` for the three constants and the decision matrix.
 *
 * Redirect and unauthorized responses are not pages and carry no cache headers.
 */
interface ResponseDisposition {
  readonly cacheStatus: CacheStatus
  readonly cacheControl: string
  /**
   * Permissions-Policy grants derived from the matched page's CONFIG
   * (`pageGrantedFeatures`) — never from the rendered HTML, which a
   * record value or a query-string prefill can put any string into.
   */
  readonly grants: Readonly<Record<string, string>>
  /**
   * Who a content-only partial is drawn for (`pageReaderOf`), absent when
   * the matched page may not answer one (see `page-partial.ts`) — decided from its CONFIG.
   */
  readonly partialFor: ReturnType<typeof pageReaderOf>
  /** A request for some of the page's regions alone, and the reader they are drawn for. */
  readonly regions?: RegionsRun | undefined
  readonly sendRegions: (
    answer: ReturnType<RegionsRun['answer']>,
    headers: Readonly<Record<string, string>>
  ) => Response
  readonly ended?: readonly SessionCookie[] // a refused session's cookies (`ended-session.ts`)
  readonly markTiming: () => void // marks a page answer for its `Server-Timing` header
}

/** What a response carries beside its body: from the matched page's config, and the request. */
const pageDispositionOf = (
  config: HonoAppConfig,
  page: Parameters<typeof isPartialEligible>[0],
  c: Context,
  { session }: { readonly session?: SessionInfo }
) => ({
  grants: featurePolicyHeaders(pageGrantedFeatures(page, config.app)),
  partialFor: pageReaderOf(c, session, isPartialEligible(page)),
  sendRegions: (
    answer: ReturnType<RegionsRun['answer']>,
    headers: Readonly<Record<string, string>>
  ) => sendRegions(c, answer, { headers, drawnFor: regionsReaderOf(c, session) }),
  ended: config.endedSession?.(c.req.raw.headers),
  markTiming: () => markPageAnswerTiming(c, session, config.app),
})

/** The headers of a page answer; counts it and marks it for its `Server-Timing`. */
function pageAnswerHeaders(
  disposition: Pick<ResponseDisposition, 'cacheStatus' | 'cacheControl' | 'grants' | 'markTiming'>,
  c: Context
): Readonly<Record<string, string>> {
  // Counted HERE, on the one branch that emits a page: a redirect, a 401 and a
  // 404 carry a `cacheStatus` they never used, which would inflate `bypasses`.
  recordPageCacheOutcome(disposition.cacheStatus)
  disposition.markTiming() // a page answer past the cache decision: signed-in callers get the header
  // One URL answers the document or its main region, by request header — so
  // every page response says so, partial or not.
  varyOnPartial(c)
  return {
    'X-Render-Cache': disposition.cacheStatus,
    // A page printing the request's address is never shared across hosts.
    'Cache-Control': hostScopedCacheControl(c, disposition.cacheControl, {
      answersOnlyLocalNames: answersOnlyLocalNames(),
    }),
    ...disposition.grants,
  }
}

/**
 * Whether a content-only partial of `page` may be sent in parts: a page that
 * answers partials and draws no banner or footer of its own around its main
 * region (those travel with a partial sent whole).
 */
export const partialInParts = (
  config: Pick<HonoAppConfig, 'app'>,
  page: Parameters<typeof isPartialEligible>[0]
): boolean =>
  page !== undefined && isPartialEligible(page) && !drawsOwnChrome(page, config.app.components)

/**
 * What a page sent in parts carries beside its body: the headers of the same
 * page sent whole and never kept by a cache, and its reader's stamp on the
 * region the first part opens.
 */
export const partsDisposition = (
  config: HonoAppConfig,
  page: Parameters<typeof isPartialEligible>[0],
  c: Context,
  request: { readonly session?: SessionInfo; readonly cacheControl: string }
) => {
  const { cacheControl } = request
  // Read once, when the answer is built: it notes the reader's session mark on the request.
  const memo: { of?: ReturnType<typeof pageDispositionOf> } = {}
  const disposition = () => (memo.of ??= pageDispositionOf(config, page, c, request))
  return {
    headers: () => {
      const { grants, markTiming } = disposition()
      return pageAnswerHeaders({ cacheStatus: 'bypass', cacheControl, grants, markTiming }, c)
    },
    stamp: (html: string): string => stampReader(html, disposition().partialFor, { cacheControl }),
    // The forms of one part name the mark the page is drawn under (`form-drawn-mark.ts`).
    forms: (html: string): string => {
      disposition()
      return withDrawnMark(html, organizationMarkOf(c))
    },
    // A content-only partial sent in parts, from the document drawn around its late sections.
    partial: (html: string) => {
      const { partialFor } = disposition()
      return partialFor && isPartialRequest(c) ? pagePartialInParts(html, partialFor) : undefined
    },
  }
}

function sendResolved(
  resolved: ReturnType<typeof resolvePageResult>,
  disposition: ResponseDisposition,
  c: Context
): Response | undefined {
  const { cacheStatus, cacheControl, grants, partialFor, ended, markTiming } = disposition
  if (!resolved) return undefined
  if ('redirect' in resolved) return sendPageRedirect(c, resolved, ended)
  if ('unauthorized' in resolved) {
    return c.text('Unauthorized', 401)
  }
  const headers = pageAnswerHeaders({ cacheStatus, cacheControl, grants, markTiming }, c)
  // Past every gate above: a partial is the same answer, cut down — never a
  // way around a redirect, a 401 or a 404, nor a 503 (the client then loads in full).
  const answer = pageAnswerFor('unavailable' in resolved, { status: 200, cacheControl })
  return (
    regionsOf(resolved, disposition, headers) ??
    sendWhole(c, resolved, { partialFor, headers, answer })
  )
}

/** A page's regions alone, when that is what was asked and the page could be read. */
const regionsOf = (
  resolved: { readonly html: string; readonly unavailable?: true },
  disposition: Pick<ResponseDisposition, 'regions' | 'sendRegions'>,
  headers: Readonly<Record<string, string>>
): Response | undefined => {
  const regions = 'unavailable' in resolved ? undefined : disposition.regions
  return regions && disposition.sendRegions(regions.answer(resolved.html), headers)
}

/** The page's document, or its content-only partial when that is what was asked. */
function sendWhole(
  c: Context,
  resolved: { readonly html: string },
  sending: Pick<ResponseDisposition, 'partialFor'> & {
    readonly headers: Readonly<Record<string, string>>
    readonly answer: ReturnType<typeof pageAnswerFor>
  }
): Response {
  const { partialFor, headers, answer } = sending
  const partial =
    partialFor && isPartialRequest(c) ? pagePartialOf(resolved.html, partialFor) : undefined
  const page = partial?.body ?? stampReader(resolved.html, partialFor, answer)
  const body = withDrawnMark(page, organizationMarkOf(c))
  const sent = { ...headers, ...partial?.headers }
  return sendPageBody(c, { body, sent, answer })
}

type PageBody = { readonly body: string; readonly sent: Readonly<Record<string, string>> } & {
  readonly answer: ReturnType<typeof pageAnswerFor>
}

/**
 * A page's bytes: `503` when its own read failed, never revalidated, stored or
 * reused; else a shared page (cached, or reading record data) carries a tag
 * that answers `304` — see `page-revalidation.ts`; else `200`.
 */
function sendPageBody(c: Context, page: PageBody): Response {
  const { body, sent } = page
  const { answer } = page
  if (!answer.cacheable) return c.html(body, answer.status, sent)
  if (isRevalidatedDisposition(answer.cacheControl)) return sendRevalidatedPage(c, body, sent)
  return c.html(body, 200, sent)
}

/**
 * How a render of the page is sent: a refusal at the ceiling as it is, any
 * other answer with its caching and the dispositions its config decides.
 */
export const pageSender =
  (
    config: HonoAppConfig,
    page: Parameters<typeof isPartialEligible>[0],
    c: Context,
    reqCtx: { readonly session?: SessionInfo; readonly regions?: RegionsRun | undefined }
  ) =>
  (resolved: ResolvedPage | Response, cacheStatus: CacheStatus, cacheControl: string) =>
    resolved instanceof Response
      ? resolved
      : sendResolved(
          resolved,
          {
            ...answeredAs(resolved, cacheStatus, cacheControl),
            ...pageDispositionOf(config, page, c, reqCtx),
            regions: reqCtx.regions,
          },
          c
        )
