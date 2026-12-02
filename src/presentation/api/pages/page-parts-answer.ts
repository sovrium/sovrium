/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A signed-in reader's page, sent in parts: its frame and every section that
 * is ready first, then each late section as soon as it is read, always in the
 * page's order.
 *
 * - **Who.** A signed-in reader asking for a whole document, or for the
 *   content-only partial an in-app link asks for: the partial is then the
 *   page's region, opened by the first part and closed by the last, and says
 *   so in its echo (`page-partial.ts`). A visitor's page is sent whole (the
 *   page cache keeps it and its entity tag is taken over every byte), and so
 *   are a static build's page, a console's, and the partial of a page drawing
 *   a banner or a footer of its own.
 * - **The status and the headers** are settled before the first byte: the
 *   render's head phase (the page's access, its redirects, its own record)
 *   ends before any section is read, and a page that is refused, redirected or
 *   whose own read failed is answered whole, exactly as it was.
 * - **Order.** Each part is ordinary HTML the browser draws where it arrives.
 *   Nothing is placed by a script and no script is added: the island runtime's
 *   own module is named in the first part instead of the last, so each part's
 *   islands start when it arrives, from the data block that part ends with.
 * - **Between parts** one line says the rest is loading; the stylesheet hides
 *   it as soon as anything follows it.
 * - **`HEAD`** answers the status and the headers its `GET` answers, with no
 *   body: everything that decides them runs, and no late section is read or drawn.
 * - **The plan** is the request's own (`planReadsOf`): the reads it may make,
 *   the keys a part's block may answer and the scope its draw runs in are the
 *   ones a page drawn whole has.
 * - **A reader who leaves** ends the run; nothing more is drawn or sent.
 */

import { Effect } from 'effect'
import { BatchedReadDispatch } from '@/application/ports/services/batched-read-dispatch'
import {
  drawPagePartsWithPlan,
  type PagePart,
  type PagePartsOutcome,
} from '@/application/use-cases/pages/draw-page-parts-with-plan'
import { PageDrawError } from '@/application/use-cases/pages/run-page-data-plan'
import { escapeHtmlText } from '@/domain/kernel/sanitize/html-escaping'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { logError } from '@/infrastructure/logging/logger'
import { runDomainPromise } from '@/infrastructure/logging/request-effect'
import { isStaticBuildPage } from '@/presentation/api/middleware/api-ip-ceiling'
import { callerReadDispatch } from '@/presentation/api/runtime/caller-read-dispatch'
import { isPartialRequest } from '@/presentation/api/runtime/content-partial'
import { pageReadAppOf } from '@/presentation/api/runtime/page-endpoint-readers'
import { pagePartDataBlockHtml } from '@/presentation/render/page/page-data-payload'
import { planReadsOf, withDataBlock, type PlanRunInputs } from './page-data-plan-run'
import { cutAtSections, sectionHtmlOf } from './page-parts'
import { resolvePageResult, withReadFailure, type ResolvedPage } from './page-render-result'
import { requestNameOf, sectionFailureLogger } from './page-section-failure'
import type { pagePartialInParts } from './page-partial'
import type { HonoAppConfig } from '@/application/ports/contracts/hono-app-config'
import type { PlannedReadMade } from '@/application/ports/services/page-endpoint-reads'
import type { PageSections } from '@/application/ports/services/page-sections'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Context } from 'hono'

/** What the render is handed for a request (`PageRequestContext`, as the route built it). */
type RenderContext = NonNullable<Parameters<HonoAppConfig['renderPage']>[2]>

/**
 * Whether the page this request asks for may be sent in parts: a signed-in
 * reader's whole document, drawn by the app's own page routes.
 */
export const sendsInParts = (
  c: Context,
  session: SessionInfo | undefined,
  partial = false
): boolean =>
  session !== undefined &&
  // A content-only partial is sent in parts only where `partial` says the page allows it.
  (isPartialRequest(c)
    ? partial && c.req.method === 'GET'
    : ['GET', 'HEAD'].includes(c.req.method)) &&
  !isStaticBuildPage(c) &&
  pageReadAppOf(c) !== undefined

/** How a page in parts is drawn and answered: what the page's route settled before it. */
export interface PartsRequest {
  readonly config: HonoAppConfig
  readonly path: string
  readonly context: RenderContext
  /** Whether the page's own record read failed (it is then answered whole, `503`). */
  readonly readFailed: () => boolean
  readonly inputs: PlanRunInputs
  /** Answer a page drawn whole, as the route answers any page. */
  readonly whole: (resolved: ResolvedPage | Response) => Response | undefined
  /** A refusal decided before anything is read (the page's address ceiling), if any. */
  readonly refused: () => Response | undefined
  /** The headers of this page's answer, and its reader's stamp (`partsDisposition`). */
  readonly disposition: {
    readonly headers: () => Readonly<Record<string, string>>
    readonly stamp: (html: string) => string
    /** A content-only partial sent in parts, from the document drawn around its late sections. */
    readonly partial: (html: string) => ReturnType<typeof pagePartialInParts>
  }
}

const HTML_TYPE = 'text/html; charset=UTF-8'

/** The island runtime's module, as the document names it at its end. */
const ENTRY_SCRIPT =
  /<script\b(?=[^<>]*\sdata-island-entry-script="")[^<>]*\ssrc="([^"<>]+)"[^<>]*><\/script>/

/**
 * The island runtime's module named in the document's `<head>`, to run as soon
 * as it is loaded, instead of at the document's end: the same module, the same
 * external script, moved from the last part to the first. `early` writes it
 * into a first part; `closing` is the document's end without it.
 */
const earlyRuntime = (closing: string) => {
  const entry = ENTRY_SCRIPT.exec(closing)
  if (entry === null) return { early: (first: string) => first, closing }
  const tag = `<script src="${entry[1] ?? ''}" type="module" async="" data-island-entry-script=""></script>`
  return {
    early: (first: string): string => {
      const head = first.indexOf('</head>')
      return head === -1 ? `${first}${tag}` : `${first.slice(0, head)}${tag}${first.slice(head)}`
    },
    closing: closing.replace(entry[0], ''),
  }
}

/**
 * What opens and closes an answer sent in parts: a content-only partial opens
 * its region and closes it (`partial`); a document names its runtime early.
 */
const edgesOf = (partial: ReturnType<typeof pagePartialInParts>, closing: string) =>
  partial === undefined
    ? { partial, ...earlyRuntime(closing) }
    : { partial, closing: partial.closing(closing) }

/** The engine's words under `key`, in the document's language, as text. */
const wordsOf = (key: string, document: string, app: HonoAppConfig['app']): string =>
  escapeHtmlText(
    resolveInterpreterString(
      key,
      /<html\b[^<>]*\slang="([^"<>]*)"/.exec(document)?.[1],
      app.languages
    )
  )

/** The line standing after the last part sent so far. */
const loadingLine = (document: string, app: HonoAppConfig['app']): string =>
  `<p data-sovrium-loading-rest="">${wordsOf('page.loadingRest', document, app)}</p>`

/**
 * What stands in the place of a section the render never handed back: its
 * failure and a Retry opening the same address again.
 */
const missingSection = (document: string, app: HonoAppConfig['app']): string =>
  `<div role="alert"><p>${wordsOf('page.sectionReadFailed', document, app)}</p><a href="">${wordsOf('page.retry', document, app)}</a></div>`

/** The body of an answer sent in parts: what the route writes, and when the reader left. */
const partsBody = () => {
  const encoder = new TextEncoder()
  const gone = Promise.withResolvers<void>()
  const state: { controller?: ReadableStreamDefaultController<Uint8Array>; closed: boolean } = {
    closed: false,
  }
  const stream = new ReadableStream<Uint8Array>({
    start: (controller) => {
      state.controller = controller
    },
    cancel: () => {
      state.closed = true
      gone.resolve()
    },
  })
  const write = (html: string, last: boolean): void => {
    if (state.closed) return
    state.controller?.enqueue(encoder.encode(html))
    if (!last) return
    state.closed = true
    state.controller?.close()
  }
  return { stream, write, gone: gone.promise }
}

/** The request's late sections: asked for here, filled by the render. */
const requestSections = (
  allowed: () => boolean,
  failed: PageSections['failed'],
  headOnly: boolean
) => {
  const held = new Map<number, Promise<unknown>>()
  const sections: PageSections = {
    nonce: crypto.randomUUID().replaceAll('-', ''),
    allowed,
    headOnly,
    failed,
    hold: (slot, document) => {
      // Observed here so a section failing before it is asked for is no unhandled rejection.
      document.catch(() => undefined)
      held.set(slot, document)
    },
  }
  return { sections, held }
}

/**
 * A `HEAD`: the status and the headers its `GET` answers, with no body. The
 * page is finished around its late sections, none of them read or drawn, and
 * no planned read is made: nothing of either can change the status.
 */
async function answerHead(c: Context, request: PartsRequest): Promise<Response | undefined> {
  const { config, path, context, readFailed } = request
  const { sections } = requestSections(
    () => !readFailed(),
    () => undefined,
    true
  )
  const result = await planReadsOf(c, request.inputs).scoped(async () =>
    config.renderPage(config.app, path, { ...context, plannedReadMade: () => false, sections })
  )
  const resolved = withReadFailure(resolvePageResult(result), readFailed())
  if (resolved === undefined || !('html' in resolved) || 'unavailable' in resolved)
    return request.whole(resolved)
  return c.body(null, 200, { ...request.disposition.headers(), 'Content-Type': HTML_TYPE })
}

/**
 * Draw the page this request asks for and answer it: in parts when one of its
 * sections is not ready in time, whole otherwise. `undefined` is the route's
 * 404, as for any page.
 */
// eslint-disable-next-line max-lines-per-function -- one request: the plan handed to the runner, and the answer built from what it sends
export async function answerInParts(
  c: Context,
  request: PartsRequest
): Promise<Response | undefined> {
  // A refusal at the page's address ceiling is the answer, whatever the method.
  const refusal = request.refused()
  if (refusal !== undefined) return refusal
  if (c.req.method === 'HEAD') return answerHead(c, request)
  const hono = pageReadAppOf(c)
  if (hono === undefined) return undefined
  const { config, path, context, readFailed, inputs, disposition } = request
  const logFailed = sectionFailureLogger(c)
  const { sections, held } = requestSections(
    () => !readFailed(),
    (slot, cause) => logFailed(slot, 'could not be drawn', cause),
    false
  )
  // The request's plan: what it may read, what a block may answer, the scope it draws in.
  const { reads, keysIn, scoped } = planReadsOf(c, inputs)
  const body = partsBody()
  const answer = Promise.withResolvers<Response | undefined>()
  const sent = {
    parts: 0,
    closing: '',
    line: '',
    missing: '',
    slots: [] as readonly number[],
    early: (first: string): string => first,
    partial: undefined as ReturnType<typeof pagePartialInParts>,
  }
  const send = (part: PagePart): void => {
    const first = sent.parts === 0
    sent.parts += 1
    const block = pagePartDataBlockHtml(part.answers, first)
    const opened = (): string =>
      sent.partial?.opening(part.html) ?? disposition.stamp(sent.early(part.html))
    const html = first ? opened() : part.html
    body.write(`${html}${block}${part.last ? sent.closing : sent.line}`, part.last)
    if (!first) return
    answer.resolve(
      c.body(body.stream, 200, {
        ...disposition.headers(),
        ...sent.partial?.headers,
        'Content-Type': HTML_TYPE,
        // Each part reaches the reader as it is written: a proxy must not hold it back.
        'X-Accel-Buffering': 'no',
      })
    )
  }

  const plan = {
    open: (made: PlannedReadMade) =>
      Effect.tryPromise({
        try: async () => {
          const result = await scoped(async () =>
            config.renderPage(config.app, path, { ...context, plannedReadMade: made, sections })
          )
          const whole = withReadFailure(resolvePageResult(result), readFailed())
          if (
            held.size === 0 ||
            whole === undefined ||
            !('html' in whole) ||
            'unavailable' in whole
          )
            return { whole }
          const cut = cutAtSections(whole.html, sections.nonce)
          if (cut === undefined || cut.slots.length !== held.size)
            logError(
              `[page parts] ${requestNameOf(c)} a late section has no place in the drawn page`,
              undefined
            )
          if (cut === undefined) return { whole }
          Object.assign(sent, edgesOf(disposition.partial(whole.html), cut.closing), {
            line: loadingLine(whole.html, config.app),
            missing: missingSection(whole.html, config.app),
            slots: cut.slots,
          })
          return {
            segments: cut.segments,
            closing: cut.closing,
            sections: cut.slots.map((slot) =>
              // effect-promise: total -- the render settles a section's document with its own failure drawn (`finishInSections`); what is left is caught here
              Effect.promise(() =>
                (held.get(slot) ?? Promise.resolve(undefined))
                  .then((document) =>
                    typeof document === 'string'
                      ? (sectionHtmlOf(document, sections.nonce, slot) ?? sent.missing)
                      : sent.missing
                  )
                  .catch((error: unknown) => {
                    logFailed(slot, 'was not drawn', error)
                    return sent.missing
                  })
              )
            ),
          }
        },
        catch: (cause) => new PageDrawError({ cause }),
      }),
    wholeKeysIn: (page: ResolvedPage): readonly string[] =>
      page !== undefined && 'html' in page && !('unavailable' in page) ? keysIn(page.html) : [],
    keysIn,
    sectionFailed: (index: number) =>
      Effect.sync(() => {
        logFailed(sent.slots[index] ?? index, 'was not drawn in time')
        return sent.missing
      }),
    send: (part: PagePart) => Effect.sync(() => send(part)),
    // effect-promise: total -- resolved by the stream's own `cancel`, never rejected
    gone: Effect.promise(() => body.gone),
  }

  const answered = (outcome: PagePartsOutcome<ResolvedPage>): Response | undefined => {
    if (outcome.kind === 'whole') {
      const { page, answers } = outcome
      return request.whole(answers === undefined ? page : withDataBlock(page, answers))
    }
    if (outcome.kind !== 'assembled') return undefined
    const whole = { html: `${outcome.html}${outcome.closing}` }
    // A page planning no read carries no block, sent whole or in parts.
    return request.whole(inputs.bound === 0 ? whole : withDataBlock(whole, outcome.answers))
  }

  const program = drawPagePartsWithPlan(inputs.bound, plan, reads).pipe(
    Effect.provideService(BatchedReadDispatch, callerReadDispatch(c, hono, inputs.reader))
  )
  runDomainPromise(c, program)
    .then((outcome) => {
      if (outcome.kind !== 'sent') answer.resolve(answered(outcome))
    })
    .catch((error: unknown) => {
      // Before the first byte, the render's own failure reaches the route as it threw it.
      if (sent.parts === 0)
        return answer.reject(error instanceof PageDrawError ? error.cause : error)
      // After it, the status is sent: the document is closed properly and the failure logged.
      logError(
        `[page parts] ${requestNameOf(c)} a page sent in parts failed after its first part`,
        error
      )
      body.write(sent.closing, true)
    })
  return answer.promise
}
