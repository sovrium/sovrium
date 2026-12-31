/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A view published as a live file (`views[].feed`):
 *
 *   GET /api/tables/:table/views/:view/feed.csv?key=…
 *   GET /api/tables/:table/views/:view/feed.xlsx?key=…
 *
 * A spreadsheet (`IMPORTDATA`, Power Query "From Web") reads it with no
 * cookie and no header, so the key rides in the query and is the only
 * credential; the route is registered AHEAD of the table chain, and a
 * signed-in browser's session changes nothing. The rows are the `readAs`
 * account's own export of the view (`readExportRows`): the table's read and
 * `export` grants for her roles, her row rule, field permissions and masks.
 *
 * Every refusal is one answer: an unknown table or view, a view with no feed,
 * a format the feed does not list, a wrong or missing key, an unset key
 * variable, and a `readAs` account that is missing, banned or not admitted all
 * answer the same 404 body with the same headers. The key is compared in
 * constant time over digests, so neither its value nor its length leaks.
 *
 * The table is named by its id, its name or its database name
 * (`workshop_registrations`), which needs no space in a spreadsheet formula:
 * this address is the only one that reads the database name.
 *
 * The key is judged first. Only a request whose key matches counts against
 * its feed's own budget, 60 reads a minute (`FEED_READS_PER_MINUTE`) whichever
 * spelling of its table and view reached it, and takes the feed's one slot:
 * one read of a feed is answered at a time, and a second, while the first is
 * being answered, gets `429` with `Retry-After: 1`. Every refusal counts
 * against one budget per client address instead, shared by every feed, and
 * answers the same 404 until that budget is spent, then the same `429`: a
 * request with no key or a wrong key never spends a feed's reads nor holds its
 * slot, and the answer says nothing about whether the feed exists. The counts
 * are the server's (`ViewExportLimits`). The key never reaches a log: the
 * access log records the path, and every recorded URL has `key=[redacted]`.
 */

import { createHash, timingSafeEqual } from 'node:crypto'
import { Effect } from 'effect'
import { ProcessEnv } from '@/application/ports/services/process-env'
import {
  countFeedReadOf,
  withSingleFeedRead,
} from '@/application/use-cases/tables/view-export-limits'
import { resolveFeedReader } from '@/application/use-cases/tables/view-feed-reader'
import { isOutsideTable } from '@/domain/models/app/tables/source-service'
import {
  feedFormats,
  feedKeyValue,
  feedRefusalBudgetKey,
  resolveViewFeed,
  type ResolvedViewFeed,
} from '@/domain/models/app/tables/views/feed-service'
import { parseSovriumFeedMaxRows } from '@/domain/models/process-env/view-exports'
import { logError } from '@/infrastructure/logging/logger'
import { getRequestRateLimitKey } from '@/presentation/api/middleware/client-ip'
import { notFoundBody } from '@/presentation/api/runtime/auth-helpers'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import { runHandlerEffect } from '@/presentation/api/runtime/run-effect'
import { readExportRows, type ExportReader, type ExportRows } from './export-read'
import { CSV_CONTENT_TYPE, csvText, workbookBytes, XLSX_CONTENT_TYPE } from './export-render'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { ViewExportLimits } from '@/application/ports/services/view-export-limits'
import type { App } from '@/domain/models/app'
import type { Context, Hono, Next } from 'hono'

/** The feed address, as registered: the last segment is `feed.csv` or `feed.xlsx`. */
export const VIEW_FEED_ROUTE = '/api/tables/:table/views/:view/:file'

const MINUTE_MS = 60_000

/** The headers every feed answer carries, a refusal included: not cached, not indexed, no referrer. */
const FEED_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex',
  'Referrer-Policy': 'no-referrer',
} as const

const FEED_FILE = /^feed\.(csv|xlsx)$/

/** The one answer every refusal gets. */
const feedNotFound = (c: Context): Response => c.json(notFoundBody(), 404, { ...FEED_HEADERS })

const sha256 = (value: string): Buffer => createHash('sha256').update(value, 'utf8').digest()

/** Whether `given` is the feed's key: a constant-time compare of fixed-length digests. */
export const feedKeyMatches = (expected: string, given: string): boolean =>
  timingSafeEqual(sha256(expected), sha256(given)) && expected.length === given.length

/** A session for the `readAs` account: no cookie, no token, nothing stored. */
const readAsSession = (userId: string): UserSession => ({
  id: '',
  userId,
  token: '',
  expiresAt: new Date(Date.now() + MINUTE_MS),
  createdAt: new Date(),
  updatedAt: new Date(),
  ipAddress: null,
  userAgent: null,
  impersonatedBy: null,
  activeOrganizationId: null,
  signInMethod: null,
})

/** The `readAs` account as an export reader, or `undefined` when it is missing or banned. */
const readAsReader = (app: App, address: string) =>
  Effect.map(resolveFeedReader(app, address), (account) =>
    account === undefined
      ? undefined
      : ({
          session: readAsSession(account.userId),
          userRole: account.role,
          userGroups: account.groups,
        } satisfies ExportReader)
  )

/** Whether the request names a format the feed lists and carries its key. */
const keyAdmits = (c: Context, app: App, found: ResolvedViewFeed, format: string): boolean => {
  if (!(feedFormats(found.feed) as readonly string[]).includes(format)) return false
  const expected = feedKeyValue(found.feed, app, requestEnv(c))
  const given = c.req.query('key') ?? ''
  return expected !== undefined && feedKeyMatches(expected, given)
}

/** One read written as the feed answers it: its file and its headers. */
const feedResponse = (read: ExportRows, format: string): Response => {
  const headers = {
    ...FEED_HEADERS,
    'Content-Type': format === 'xlsx' ? XLSX_CONTENT_TYPE : CSV_CONTENT_TYPE,
    ...(read.truncated ? { 'X-Sovrium-Feed-Truncated': 'true' } : {}),
  }
  const body =
    format === 'xlsx' ? new Blob([workbookBytes(read) as Uint8Array<ArrayBuffer>]) : csvText(read)
  return new Response(body, { status: 200, headers })
}

/** Read the feed as its account and write it in the asked format; `undefined` refuses. */
const feedAnswer = (c: Context, app: App, found: ResolvedViewFeed, format: string) =>
  Effect.gen(function* () {
    const reader = yield* readAsReader(app, found.feed.readAs)
    if (reader === undefined) return undefined
    const read = yield* readExportRows({
      c,
      app,
      table: found.table,
      view: found.view,
      reader,
      maxRows: parseSovriumFeedMaxRows(yield* ProcessEnv),
    })
    return read instanceof Response ? undefined : feedResponse(read, format)
  })

/** A `429` with the seconds to wait. */
const tooManyReads = (c: Context, retryAfterSeconds: number): Response =>
  c.json({ success: false, message: 'Too many reads of this feed', code: 'RATE_LIMITED' }, 429, {
    ...FEED_HEADERS,
    'Retry-After': String(retryAfterSeconds),
  })

/**
 * Refuse the request: counted against its client address's one refusal
 * budget, whatever it named, and answered 404, or 429 once that budget is
 * spent. Never touches a feed's own budget or its slot.
 */
export const refuseFeedRead = (c: Context): Effect.Effect<Response, never, ViewExportLimits> =>
  Effect.map(countFeedReadOf(feedRefusalBudgetKey(getRequestRateLimitKey(c))), (verdict) =>
    verdict.admitted ? feedNotFound(c) : tooManyReads(c, verdict.retryAfterSeconds)
  )

/** The request's gate: the feed whose key it carries, or the refusal it gets. */
export type FeedGate =
  | { readonly admitted: true; readonly found: ResolvedViewFeed }
  | { readonly admitted: false; readonly response: Response }

/**
 * Judge the request before anything is counted against a feed: resolve the
 * address, compare the key, and only then count the read against the feed's
 * own minute. A refusal of any kind goes to {@link refuseFeedRead}.
 */
export const gateFeedRead = (
  c: Context,
  app: App,
  format: string
): Effect.Effect<FeedGate, never, ViewExportLimits> =>
  Effect.gen(function* () {
    const found = resolveViewFeed(app, c.req.param('table') ?? '', c.req.param('view') ?? '')
    // A table whose rows live in an outside database has no feed: its rows are read
    // only through its own records doors, each judged by its permission compiler.
    if (found === undefined || isOutsideTable(found.table) || !keyAdmits(c, app, found, format)) {
      return { admitted: false, response: yield* refuseFeedRead(c) } as const
    }
    const verdict = yield* countFeedReadOf(found.budgetKey)
    return verdict.admitted
      ? ({ admitted: true, found } as const)
      : ({ admitted: false, response: tooManyReads(c, verdict.retryAfterSeconds) } as const)
  }).pipe(Effect.withSpan('tables.gate-feed-read'))

/** Judge the key, count the read, take the feed's one slot, then answer it. */
const feedProgram = (c: Context, app: App, format: string) =>
  Effect.gen(function* () {
    const gate = yield* gateFeedRead(c, app, format)
    if (!gate.admitted) return gate.response
    const answered = yield* withSingleFeedRead(
      gate.found.budgetKey,
      feedAnswer(c, app, gate.found, format).pipe(
        Effect.tapCause((cause) =>
          Effect.sync(() => logError('[view-feed] a feed could not be read', cause))
        ),
        // effect-swallow: a feed that cannot be read is refused as an unknown
        // address is: it says nothing about why to anyone holding any key. The
        // cause is logged on the way past (E6).
        Effect.orElseSucceed(() => undefined),
        Effect.map((response) => ({ response }))
      )
    )
    if (answered === undefined) return tooManyReads(c, 1)
    return answered.response ?? (yield* refuseFeedRead(c))
  })

/** `GET …/views/:view/feed.{csv,xlsx}`; any other last segment is another route's. */
const handleFeed = async (c: Context, next: Next, app: App): Promise<Response | undefined> => {
  const format = FEED_FILE.exec(c.req.param('file') ?? '')?.[1]
  if (format === undefined) {
    await next()
    return undefined
  }
  return runHandlerEffect(c, feedProgram(c, app, format))
}

/**
 * Register the feed address. Called AHEAD of the table middleware chain, so
 * a spreadsheet's cookie-less request never meets `validateTable`, the role
 * lookup or the read gate — the key is checked inside.
 */
export function chainViewFeedRoute(honoApp: Hono, app: App): void {
  honoApp.get(VIEW_FEED_ROUTE, (c, next) => handleFeed(c, next, app))
}
