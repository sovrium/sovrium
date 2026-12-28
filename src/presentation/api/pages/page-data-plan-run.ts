/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { BatchedReadDispatch } from '@/application/ports/services/batched-read-dispatch'
import {
  PageDrawError,
  drawPageWithPlan,
  plannedKeysToRun,
  type PlannedReadTally,
} from '@/application/use-cases/pages/run-page-data-plan'
import { decodeRecordId } from '@/domain/kernel/url/record-id-segment'
import { declaredSystemEndpoints } from '@/domain/models/app/pages/data-plan/planned-reads-service'
import {
  pageReadBound,
  pageReadBounds,
} from '@/domain/models/app/pages/data-plan/read-bound-service'
import { runDomainPromise, servedRequest } from '@/infrastructure/logging/request-effect'
import { isStaticBuildPage } from '@/presentation/api/middleware/api-ip-ceiling'
import { callerReadDispatch } from '@/presentation/api/runtime/caller-read-dispatch'
import { insertAtRegionEnd } from '@/presentation/api/runtime/content-partial'
import {
  pageReadAppOf,
  planReaderOf,
  type PageReader,
} from '@/presentation/api/runtime/page-endpoint-readers'
import { MAIN_REGION_ID, MAIN_REGION_TAG } from '@/presentation/render/page/main-region'
import {
  PLANNED_READ_ATTRIBUTE,
  pageDataBlockHtml,
  type PageDataAnswers,
} from '@/presentation/render/page/page-data-payload'
import { drawWithKeptRows } from './kept-page-rows'
import type { HonoAppConfig } from '@/application/ports/contracts/hono-app-config'
import type { PlannedReadMade } from '@/application/ports/services/page-endpoint-reads'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { PageReadWidth } from '@/presentation/api/runtime/page-read-width'
import type { Context } from 'hono'

/**
 * The page data plan, run for one page: the page's read bound (compiled from
 * its config with the app) is reserved against the reader's read budget
 * before anything is read or drawn; the page is drawn once, its planned reads
 * made as the request's reader through the app's own read routes, and the
 * answers its island hosts name (`data-planned-read`, in page order) carried in
 * its data block at the end of its main region.
 *
 * The app the reads go through is the one the page routes are chained on,
 * remembered on the request by `rememberPageReadApp`; a page drawn
 * without it carries no block, and its islands read after mount as before.
 */

/**
 * The attribute inside an element's opening tag, never in text: a tag starts
 * with `<` and holds no `<` or `>` (both are written as entities in text and in
 * attribute values, by React and by the rich-text sanitizer alike), so a
 * record's text that merely spells the attribute out is never read as a key.
 */
const HOST_KEY = new RegExp(`<[A-Za-z][^<>]*?\\s${PLANNED_READ_ATTRIBUTE}="([^"]*)"`, 'g')

/** React writes `&` and `"` as entities inside an attribute; a key holds both. */
const attributeText = (value: string): string =>
  value
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')

/** The planned keys a drawn page names, in page order. */
export const plannedKeysIn = (html: string): readonly string[] =>
  [...html.matchAll(HOST_KEY)].flatMap((match) =>
    attributeText(match[1] ?? '')
      .split(' ')
      .filter((key) => key !== '')
  )

/**
 * The system endpoints declared by each list of pages, computed once per list.
 * By the list and not by its app: a mount rebuilds its app on a request that
 * merges the operator's tables or languages into it, over the same pages.
 */
const systemEndpointsByPages = new WeakMap<object, ReadonlySet<string>>()

/** The system endpoints `app`'s pages declare: the plan may read these and the record reads. */
export const systemEndpointsOf = ({ pages }: HonoAppConfig['app']): ReadonlySet<string> =>
  pages === undefined
    ? new Set()
    : systemEndpointsByPages.getOrInsertComputed(pages, () => declaredSystemEndpoints(pages))

/** The tables of each decoded app whose records can be shared, as their records routes name them. */
const sharingTablesByApp = new WeakMap<object, ReadonlySet<string>>()

/** The table a records or view read names, as its path spells it. */
const TABLE_OF_KEY = /^\/api\/tables\/([^/?]+)/

/**
 * Whether the plan leaves `key` to the browser: a read of a table whose
 * records can be shared (`permissions.share`). The records routes answer a
 * recipient her shared records, and a page's markup carries nothing of a
 * shared record, so such a read is neither made for the drawing nor carried in
 * the data block: the island reads it after load, as itself. Decided by the
 * table alone, for every reader, so the page says nothing of who holds a share.
 */
export const withheldFromPlan = (app: HonoAppConfig['app'], key: string): boolean => {
  const known =
    sharingTablesByApp.get(app) ??
    new Set(
      (app.tables ?? []).flatMap((table) =>
        table.permissions?.share === undefined ? [] : [table.name, String(table.id)]
      )
    )
  sharingTablesByApp.set(app, known)
  const table = TABLE_OF_KEY.exec(key)?.[1]
  return table !== undefined && known.has(decodeRecordId(table) ?? table)
}

/** A drawn page, as the plan reads it: its HTML, unless it is answered 503 or not found. */
type DrawnPage = { readonly html: string; readonly unavailable?: true } | object | undefined

/** The HTML of a drawn page the plan may give a data block: not a 503, not a miss. */
const htmlOf = (page: DrawnPage): string | undefined =>
  page !== undefined && 'html' in page && !('unavailable' in page)
    ? (page as { readonly html: string }).html
    : undefined

/**
 * The planned reads one request's render makes, kept for that request alone:
 * the first `bound` distinct keys the draw asks for (`made`), never more; then
 * (`answered`) the keys the drawn page names, those it asked for first and the
 * rest in page order, up to the same bound; and how many distinct planned
 * reads were dispatched, by the draw or for the block (`dispatched`), each of
 * which spends its unit whatever its answer; a key the draw never asked for
 * only feeds a data block (`drawNeeds`).
 */
export const admittedReads = (bound: number): PlannedReadTally => {
  const asked = new Set<string>()
  const sent = new Set<string>()
  const made: PlannedReadMade = (key) => {
    if (asked.has(key)) return true
    if (asked.size >= bound) return false
    asked.add(key)
    return true
  }
  const answered = (named: readonly string[]): readonly string[] => {
    const left = named.filter((key) => !asked.has(key)).slice(0, Math.max(0, bound - asked.size))
    const chosen = new Set([...named.filter((key) => asked.has(key)), ...left])
    const keys = named.filter((key) => chosen.has(key))
    keys.forEach((key) => sent.add(key))
    return keys
  }
  const dispatched = (): number => new Set([...asked, ...sent]).size
  return { made, answered, dispatched, drawNeeds: (key) => asked.has(key) }
}

/** The read bounds of each decoded app's pages, compiled once per app (`read-bound-service.ts`). */
const readBoundsByApp = new WeakMap<object, ReadonlyMap<unknown, number>>()

/** The read bound of `page` in `app`: compiled with the app, looked up per request. */
export const readBoundOf = (app: HonoAppConfig['app'], page: unknown): number => {
  const known = readBoundsByApp.get(app) ?? pageReadBounds(app)
  readBoundsByApp.set(app, known)
  return page === undefined ? 0 : (known.get(page) ?? pageReadBound(page, app))
}

/** Who a page's plan runs as, the system endpoints its app declares, and the page's read bound. */
export interface PlanRunInputs {
  readonly reader: PageReader
  readonly systemEndpoints: ReadonlySet<string>
  /** How many distinct reads the page's config can plan: what its request reserves. */
  readonly bound: number
  /** A page the app's own static build writes: it spends no read budget. */
  readonly exempt?: boolean
  /** The reads the plan leaves to the browser ({@link withheldFromPlan}). */
  readonly withheld?: (key: string) => boolean
  /** The region the data block ends; an app page's main region when absent. */
  readonly region?: PageRegion
}

/** A region of a page: its id, and the element it is drawn on when only that one may be it. */
interface PageRegion {
  readonly id: string
  readonly tag?: string
}

/** The region an app page's navigation swaps. */
const MAIN_REGION: PageRegion = { id: MAIN_REGION_ID, tag: MAIN_REGION_TAG }

/**
 * Who a page's plan runs as (`planReaderOf`), the system endpoints its app
 * declares, the read bound of `page` (the page the request draws; none for an
 * address no page matches), and whether the app's own static build dispatched
 * it (no address, so it spends no budget).
 */
export const planRunInputsOf = (
  c: Context,
  config: Pick<HonoAppConfig, 'app' | 'resolvedSession'>,
  session: SessionInfo | undefined,
  page: unknown
): PlanRunInputs => ({
  reader: planReaderOf(c, config, session),
  systemEndpoints: systemEndpointsOf(config.app),
  bound: readBoundOf(config.app, page),
  exempt: isStaticBuildPage(c),
  withheld: (key) => withheldFromPlan(config.app, key),
})

/** `inputs` whose planned reads take their places in the page request's `width`, with its render's. */
export const withReadWidth = (inputs: PlanRunInputs, width: PageReadWidth): PlanRunInputs => ({
  ...inputs,
  reader: { ...inputs.reader, width },
})

/** `page` with the data block carrying `answers` at the end of its main region (or of `region`). */
export const withDataBlock = <P extends DrawnPage>(
  page: P,
  answers: PageDataAnswers,
  { id, tag }: PageRegion = MAIN_REGION
): P => {
  const html = htmlOf(page)
  if (html === undefined) return page
  const blocked = insertAtRegionEnd(html, id, pageDataBlockHtml(answers), tag) ?? html
  return { ...(page as object), html: blocked } as P
}

/** Completes once `signal` aborts (at once if it has). */
const abortedOf = (signal: AbortSignal): Effect.Effect<void> =>
  Effect.callback<void>((resume) => {
    const done = (): void => resume(Effect.void)
    if (signal.aborted) done()
    else signal.addEventListener('abort', done, { once: true })
    return Effect.sync(() => signal.removeEventListener('abort', done))
  })

/**
 * The planned reads of one request, as every way of answering a page takes
 * them: the ONE place a page's plan is narrowed to what it may read.
 *
 * - `reads` is the request's tally ({@link admittedReads}) with the reads the
 *   plan leaves to the browser (`inputs.withheld`) taken out of it: such a key
 *   is never made by the draw and never answered for a data block, whatever
 *   names it. Both runners (`drawPageWithPlan`, `drawPagePartsWithPlan`)
 *   dispatch a planned read only through a tally, so nothing a caller does
 *   with the keys can bring one back.
 * - `keysIn` is the keys a piece of drawn HTML names that the plan may run, in
 *   page order, the same reads taken out before the plan's cap is counted.
 * - `scoped` runs a draw inside the request's kept-rows scope
 *   (`kept-page-rows.ts`). A section drawn after the draw returned stays in it:
 *   the scope follows what the draw started.
 *
 * A page answered whole, in parts, or by a way not written yet builds its plan
 * here and nowhere else (held by this file's test).
 */
export const planReadsOf = (c: Context, inputs: PlanRunInputs) => {
  const withheld = inputs.withheld ?? (() => false)
  const planned = (keys: readonly string[]): readonly string[] =>
    keys.filter((key) => !withheld(key))
  const tally = admittedReads(inputs.bound)
  const waitEnds = servedRequest()?.waitEnds
  const reads: PlannedReadTally = {
    made: (key) => !withheld(key) && tally.made(key),
    answered: (named) => tally.answered(planned(named)),
    dispatched: tally.dispatched,
    ...(tally.drawNeeds === undefined ? {} : { drawNeeds: tally.drawNeeds }),
    // The block is waited for no longer than the page waits for its reads.
    ...(waitEnds === undefined ? {} : { stopsWaiting: abortedOf(waitEnds) }),
  }
  return {
    reads,
    keysIn: (html: string): readonly string[] =>
      plannedKeysToRun(planned(plannedKeysIn(html)), inputs.systemEndpoints),
    scoped: <P>(draw: () => Promise<P>): Promise<P> => drawWithKeptRows(c, draw),
  }
}

/**
 * A page drawn ONCE per request with its planned reads (`drawPageWithPlan`):
 * its read bound reserved against the reader's budget before anything is read
 * or drawn, the page drawn making at most that many distinct planned reads and
 * carrying their answers in its data block, and the units no read used handed
 * back once the draw ends. A refused admission makes none of them: the page is
 * drawn with each element whose read is planned in its loading state, and an
 * empty block. A page no app serves is drawn as it was, with no block. Nothing
 * is kept past the request.
 */
export async function drawWithPlan<P extends DrawnPage>(
  c: Context,
  draw: (made: PlannedReadMade | undefined) => Promise<P>,
  inputs: PlanRunInputs
): Promise<P> {
  const hono = pageReadAppOf(c)
  // The draw's reads of a table go through the answers this request's server keeps.
  const { reads, keysIn, scoped } = planReadsOf(c, inputs)
  if (hono === undefined) return scoped(() => draw(undefined))
  const dispatch = callerReadDispatch(c, hono, inputs.reader)
  const plan = {
    draw: (made: PlannedReadMade) =>
      Effect.tryPromise({
        try: () => scoped(() => draw(made)),
        catch: (cause) => new PageDrawError({ cause }),
      }),
    keysIn: (page: P): readonly string[] => keysIn(htmlOf(page) ?? ''),
  }
  const program = drawPageWithPlan(inputs.bound, plan, reads, {
    exempt: inputs.exempt === true,
  }).pipe(Effect.provideService(BatchedReadDispatch, dispatch))
  const { page, answers } = await runDomainPromise(c, program).catch((error: unknown) => {
    // The render's own failure reaches the page route as the render threw it.
    throw error instanceof PageDrawError ? error.cause : error
  })
  return answers === undefined ? page : withDataBlock(page, answers, inputs.region)
}
