/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Page-render pipeline shared by every route that serves a page.
 *
 * `page-routes.ts` holds route REGISTRATION; this module, how a matched path
 * becomes an HTTP response: the readers of the request, the page-output cache,
 * a failed read's 503, and the request-edge tracing wrapper.
 *
 * The dependency runs strictly one way (`page-routes.ts` → this file). The
 * config contract the route modules share, `HonoAppConfig`, lives in a leaf
 * module that imports no sibling, so no route module imports a type back out of
 * another: import it from there, never re-export it from a route module.
 */

import { Data, Effect } from 'effect'
import { type Context } from 'hono'
import { routePath } from 'hono/route'
import { PageCache, type CachedPage } from '@/application/ports/services/page-cache'
import { withRepeatedWindowsVoided } from '@/domain/models/app/pages/components/component-types/data/list/list-window-service'
import { PAGE_DATA_PLAN_WIDTH } from '@/domain/models/app/pages/data-plan/planned-reads-service'
import {
  runDomainPromise,
  runRequestEffect,
  servedRequest,
} from '@/infrastructure/logging/request-effect'
import { admittedSigningPage } from '@/presentation/api/middleware/signing-session'
import {
  pageEndpointReadersOf,
  type PageEndpointReaders,
} from '@/presentation/api/runtime/page-endpoint-readers'
import { throwIfPageFaultInjected } from '@/presentation/api/runtime/page-fault-injection'
import { watchPageRead } from '@/presentation/api/runtime/page-read-failure'
import {
  pageReadWidth,
  widthUntilAnswered,
  type PageReadWidth,
} from '@/presentation/api/runtime/page-read-width'
import { regionsAskedOf, regionsRun } from '@/presentation/api/runtime/region-partial'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import { readRequestQueries } from '@/presentation/api/runtime/request-query'
import { absolutizeSharingImage } from '@/presentation/render/page/sharing-image-address'
import { resolveRequestBaseUrl } from '../runtime/request-origin'
import { callerTableReaders } from './caller-table-reader'
import { refusedDataPage } from './data-page-ceiling'
import { fileUrlSigner } from './file-url-signer'
import { pageSender, partialInParts, partsDisposition } from './page-answer'
import {
  CACHED_PAGE_CACHE_CONTROL,
  buildPageCacheKey,
  credentialOf,
  decidePageCache,
} from './page-cache-decision'
import { drawWithPlan, planRunInputsOf, withReadWidth } from './page-data-plan-run'
import { answerInParts, sendsInParts } from './page-parts-answer'
import { resolvePageResult, withReadFailure, type ResolvedPage } from './page-render-result'
import { tablesReaderReads } from './regions-tables-read'
import type { HonoAppConfig } from '../../../application/ports/contracts/hono-app-config'
import type { ReadAnsweredForms } from '@/application/ports/repositories/forms/form-submission-repository'
import type { ReadReadPosition } from '@/application/ports/repositories/tables/read-state-repository'
import type {
  PlannedReadMade,
  ReadEndpointAnswer,
  ReadEndpointPage,
} from '@/application/ports/services/page-endpoint-reads'
import type { PageRegions } from '@/application/ports/services/page-regions'
import type {
  LoadRowRuleContext,
  ReadReaderRows,
  ReadRecordLabels,
  ReadTableAsCaller,
  SignFileUrl,
} from '@/application/ports/services/page-renderer'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { RegionsAsked } from '@/domain/models/app/pages/data-plan/region-read-sets-service'

/** Per-request render context threaded through to the page renderer. */
export interface PageRequestContext {
  readonly detectedLanguage?: string
  readonly session?: SessionInfo
  readonly cookies?: Readonly<Record<string, string>>
  readonly previewMode?: boolean
  /** [internal ref] / a forms spec: request query string for embedded `$query` prefill. */
  readonly requestQuery?: Readonly<Record<string, string>>
  /** G1: the scheme + host this request arrived on (`$app.origin`); attached by {@link renderWithCache}. */
  readonly requestOrigin?: string
  /**
   * P3: server-side rows reader for `page.redirectToFirst`, and its paged
   * sibling. Never supplied by a route: {@link renderWithCache} attaches them.
   */
  readonly fetchSystemRows?: (
    endpoint: string,
    rowsKey: string
  ) => Promise<readonly Record<string, unknown>[]>
  readonly fetchSystemPage?: ReadEndpointPage
  readonly fetchSystemAnswer?: ReadEndpointAnswer
  readonly plannedReadMade?: PlannedReadMade // which planned reads a render draws from
  readonly readInTurn?: <T>(read: () => Promise<T>) => Promise<T> // its data reads, in the width
  readonly regions?: PageRegions // a request answered with some of the page's regions alone
  /**
   * server-side single-record reader for a page-level `{ system }` binding:
   * a page NAMED by its record reads it before the document ships, as the caller.
   */
  readonly fetchSystemRecord?: (
    endpoint: string,
    recordKey: string | undefined
  ) => Promise<Readonly<Record<string, unknown>> | undefined>
  /**
   * The `/:lang/` URL-prefix locale, when the request carried one: kept apart from
   * `detectedLanguage`, because only IT outranks a page's own `meta.lang`.
   */
  readonly urlLanguage?: string
  /** The table API's answers for this caller; never a route's: `renderWithCache` attaches them. */
  readonly readTableAsCaller?: ReadTableAsCaller
  readonly readRecordLabels?: ReadRecordLabels
  readonly loadRowRuleContext?: LoadRowRuleContext
  readonly readReadPosition?: ReadReadPosition
  readonly readAnsweredForms?: ReadAnsweredForms
  readonly readReaderRows?: ReadReaderRows
  readonly signFileUrl?: SignFileUrl // the `file-preview` signer, attached beside the readers
  readonly readSigningPage?: () => ReturnType<typeof admittedSigningPage> // what its gate admitted
  readonly unlockedReadPasswords?: ReadonlySet<string> // table passwords she typed on a page
}

/**
 * The two ends of the page store, reached through the `PageCache` port on THIS
 * request's services. Named rather than inlined so {@link renderWithCache} keeps
 * reading as the decision sequence it is: hit or miss.
 */
const readCachedPage = (c: Context, cacheKey: string): Promise<CachedPage | undefined> =>
  runDomainPromise(
    c,
    Effect.gen(function* () {
      const cache = yield* PageCache
      return yield* cache.get(cacheKey)
    })
  )

/** The store holds UTF-8 bytes (see `CachedPage`); a hit is decoded once, here. */
const cachedPageText = new TextDecoder('utf-8', { ignoreBOM: true })

/** @see readCachedPage */
const storeRenderedPage = (c: Context, cacheKey: string, html: string): Promise<void> =>
  runDomainPromise(
    c,
    Effect.gen(function* () {
      const cache = yield* PageCache
      return yield* cache.set(cacheKey, { html, timestamp: Date.now() })
    })
  )

/** P3: the request-bound readers and file signer, built in the one funnel holding the request. */
const requestRenderContext = (
  c: Context,
  app: HonoAppConfig['app'],
  reqCtx: PageRequestContext,
  readers: { readonly endpoints: PageEndpointReaders | undefined } & {
    readonly fetchSystemRecord: PageRequestContext['fetchSystemRecord']
  }
): PageRequestContext => ({
  ...reqCtx,
  // A list's window named twice in the address is no window: the page draws its first.
  requestQuery: withRepeatedWindowsVoided(reqCtx.requestQuery, readRequestQueries(c)),
  // The page's own API endpoints, read in process as the page's reader.
  fetchSystemRows: readers.endpoints?.fetchSystemRows,
  fetchSystemPage: readers.endpoints?.fetchSystemPage,
  fetchSystemAnswer: readers.endpoints?.fetchSystemAnswer,
  fetchSystemRecord: readers.fetchSystemRecord,
  // G1: the address this request arrived on — the shared resolver every
  // surface printing this instance's address uses, so none can disagree.
  requestOrigin: resolveRequestBaseUrl(c),
  // A grid's payload and a record's labels carry only what the table API answers
  // its reader; a `file-preview` draws its file through an address signed for her.
  ...callerTableReaders(c, app),
  signFileUrl: fileUrlSigner(app, reqCtx.session, c),
  readSigningPage: () => admittedSigningPage(c), // a flow's signing page renders only in its session
})

/**
 * The request's render context, its own API read in process as the page's
 * reader, whether the page's own record read failed (answered 503), and the
 * request's one read `width`: every read of its page takes a place in it.
 */
const watchedRenderContext = (c: Context, config: HonoAppConfig, reqCtx: PageRequestContext) => {
  const width = pageReadWidth(PAGE_DATA_PLAN_WIDTH)
  const endpoints = pageEndpointReadersOf(c, config, reqCtx.session, width)
  const pageRead = endpoints && watchPageRead(endpoints.fetchSystemRecord)
  return {
    renderCtx: {
      ...requestRenderContext(c, config.app, reqCtx, {
        endpoints,
        fetchSystemRecord: pageRead?.read,
      }),
      // The render's own reads of its data take their places in the same width.
      readInTurn: <T>(read: () => Promise<T>) => width.take(read),
    },
    readFailed: (): boolean => pageRead?.failed() === true,
    width,
  }
}

/** What a page sent in parts is drawn and answered with: what {@link renderWithCache} settled. */
const partsRequestOf = (
  c: Context,
  config: HonoAppConfig,
  settled: {
    readonly path: string
    readonly renderCtx: PageRequestContext
    readonly readFailed: () => boolean
    readonly decision: ReturnType<typeof decidePageCache>
    readonly send: ReturnType<typeof pageSender>
    readonly reqCtx: PageRequestContext
    readonly width: PageReadWidth
  }
): Parameters<typeof answerInParts>[1] => {
  const { path, renderCtx, readFailed, decision, send, reqCtx, width } = settled
  const [{ page }, cacheControl] = [decision.classification, decision.bypassCacheControl]
  return {
    config,
    path,
    context: renderCtx,
    readFailed,
    inputs: withReadWidth(planRunInputsOf(c, config, renderCtx.session, page), width),
    width,
    whole: (resolved) => send(resolved, 'bypass', cacheControl),
    refused: () => refusedDataPage(c, page),
    disposition: partsDisposition(config, page, c, { session: reqCtx.session, cacheControl }),
  }
}

/**
 * Render a page, serving it from — or storing it in — the static page-output
 * cache when eligible. Returns the HTTP response, or `undefined` for a 404
 * fall-through (the caller then renders its own not-found page).
 *
 * The cache is consulted only for anonymous, non-preview requests to a
 * `'static'` or `'content'` path while `ECO_PAGE_CACHE` is on (see
 * `domain/services/pages/page-cacheability.ts` for the safety model). Every
 * other request renders fresh and reports `bypass`. Cache entries are keyed by
 * the app render-checksum — so a schema change makes stale entries unreachable
 * — plus, for a `'content'` page, its content-corpus checksum, so a markdown
 * edit invalidates the entry with no schema change and no restart.
 */
export async function renderWithCache(
  config: HonoAppConfig,
  path: string,
  reqCtx: PageRequestContext,
  c: Context
): Promise<Response | undefined> {
  throwIfPageFaultInjected(c)
  const asked = regionsAskedOf(c)
  if (asked === 'refused')
    return c.text('Bad Request', 400, { 'Cache-Control': 'private, no-store' })
  // The SINGLE-RECORD reader: a page NAMED by its record reads it as the caller, 404 if
  // none, and is answered 503 when that read failed (`page-read-failure.ts`). Its read
  // width ends with its answer (a page in parts: with its stream), or once it is gone.
  const watched = watchedRenderContext(c, config, reqCtx)
  return widthUntilAnswered(watched.width, servedRequest()?.gone, (handOn) =>
    answerPage(config, path, reqCtx, { c, asked, watched, handOn })
  )
}

/** What a page's answer is drawn with: the request, what it asks, its readers and width. */
interface AnswerInputs {
  readonly c: Context
  readonly asked: RegionsAsked | undefined
  readonly watched: ReturnType<typeof watchedRenderContext>
  readonly handOn: () => void
}

/**
 * `readers` with what a request asks of the page's regions, and its run: the
 * same page, drawn for the same reader through the same plan, never from the
 * page cache and never in parts; the regions alone, whoever asks. Of the
 * tables asked, only those she may read count.
 */
const withRegionsAsked = async (
  app: HonoAppConfig['app'],
  asked: RegionsAsked | undefined,
  readers: PageRequestContext
) => {
  const regions =
    asked &&
    regionsRun({ ...asked, tables: await tablesReaderReads(app, asked.tables, readers) }, true)
  return { regions, renderCtx: { ...readers, regions: regions?.request } }
}

/** {@link decidePageCache} for `c`, read against the environment of the server answering it. */
const cacheDecisionFor = (
  c: Context,
  config: HonoAppConfig,
  path: string,
  renderCtx: Parameters<typeof decidePageCache>[2]
): ReturnType<typeof decidePageCache> =>
  decidePageCache(config.app, path, { ...renderCtx, ...credentialOf(c, config) }, requestEnv(c))

/** {@link renderWithCache}, for a request that asks for the page (`asked` absent) or some of its regions. */
async function answerPage(
  config: HonoAppConfig,
  path: string,
  reqCtx: PageRequestContext,
  { c, asked, watched: { renderCtx: readers, readFailed, width }, handOn }: AnswerInputs
): Promise<Response | undefined> {
  const { app, renderPage } = config
  const { regions, renderCtx } = await withRegionsAsked(app, asked, readers)
  const decision = cacheDecisionFor(c, config, path, renderCtx)
  // Its own read failed: the page saying so, answered 503 and never stored.
  const send = pageSender(config, decision.classification.page, c, { ...reqCtx, regions })
  // A page that reads the app's data counts once against its address's ceiling, at the door
  // (past the cache, which reads nothing): past it, the refusal is the answer.
  const render = async (ctx: PageRequestContext): Promise<ResolvedPage | Response> =>
    refusedDataPage(c, decision.classification.page) ??
    drawWithPlan(
      c,
      async (plannedReadMade) =>
        withReadFailure(
          resolvePageResult(await renderPage(app, path, { ...ctx, plannedReadMade })),
          readFailed()
        ),
      withReadWidth(planRunInputsOf(c, config, ctx.session, decision.classification.page), width)
    )
  // A signed-in reader's page leaves in parts when one of its sections is not ready in time.
  if (regions !== undefined) return send(await render(renderCtx), 'bypass', 'private, no-store')
  if (!decision.usable)
    return sendsInParts(c, reqCtx.session, partialInParts(config, decision.classification.page))
      ? answerInParts(
          c,
          partsRequestOf(c, config, { path, renderCtx, readFailed, decision, send, reqCtx, width }),
          handOn
        )
      : send(await render(renderCtx), 'bypass', decision.bypassCacheControl)

  const cacheKey = await buildPageCacheKey(c, {
    app,
    path,
    request: reqCtx,
    classification: decision.classification,
  })
  // The cache key names no host, so the stored document names none: it is rendered
  // WITHOUT the origin, and a sharing image is made absolute per response.
  const { requestOrigin, ...originFreeCtx } = renderCtx
  const cached = await readCachedPage(c, cacheKey)
  if (cached !== undefined) {
    const html = absolutizeSharingImage(cachedPageText.decode(cached.body), requestOrigin)
    return send({ html }, 'hit', CACHED_PAGE_CACHE_CONTROL)
  }

  const resolved = await render(originFreeCtx)
  if (resolved !== undefined && 'html' in resolved && !('unavailable' in resolved)) {
    await storeRenderedPage(c, cacheKey, resolved.html)
    const html = absolutizeSharingImage(resolved.html, requestOrigin)
    return send({ html }, 'miss', CACHED_PAGE_CACHE_CONTROL)
  }
  return send(resolved, 'bypass', decision.bypassCacheControl)
}

/**
 * Render a page through the request-edge tracing wrapper.
 *
 * `runRequestEffect` opens the ROOT `http.server <METHOD> <route>` span (and the
 * in-span request log that auto-correlates to it); the SSR render runs as a CHILD
 * `page.render` span chaining under that root — the guaranteed child a `GET /`
 * fires. Transparent when traces are off: `Effect.withSpan`
 * resolves to the no-op tracer, so only the render runs and the Response is
 * returned unchanged.
 */
class PageRenderError extends Data.TaggedError('PageRenderError')<{
  readonly cause: unknown
}> {}

export function renderTracedPage(
  c: Context,
  config: HonoAppConfig,
  path: string,
  reqCtx: PageRequestContext
): Promise<Response | undefined> {
  return runRequestEffect(
    c,
    // Typed rather than `Effect.promise`: a render that throws is an ordinary
    // 500 through the app's error boundary either way, but as a DEFECT it also
    // skipped the span's own failure recording, so a broken page looked like a
    // successful trace.
    Effect.tryPromise({
      try: () => renderWithCache(config, path, reqCtx, c),
      catch: (cause) => new PageRenderError({ cause }),
    }).pipe(Effect.withSpan('page.render', { attributes: { route: routePath(c) } }))
  )
}
