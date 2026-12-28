/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { searchCommandPalette } from '@/application/use-cases/search/command-search'
import { getUserAccessRoles, getUserGroups } from '@/application/use-cases/tables/user-groups'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import { decodeOrThrow } from '@/domain/kernel/config-parsing/decode'
import { commandSearchResponseSchema } from '@/domain/models/api/search'
import { SEARCH_TERM_MAX_LENGTH } from '@/domain/models/api/search-term'
import { tableLabelsFor } from '@/domain/models/app/auth/readable-name-service'
import { resolveTranslationPattern } from '@/domain/models/app/languages/translation-resolver'
import { unlockedReadPasswordsOf } from '@/presentation/api/middleware/read-password-unlocks'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import {
  answerFailures,
  respondWith,
  runHandlerEffect,
} from '@/presentation/api/runtime/run-effect'
import { queryBoundsRefusal } from '@/presentation/api/runtime/text-parameter-refusal'
import { resolvePageReader, type PageReaderResolver } from '@/presentation/api/search/page-reader'
import type { RecordSearchScope } from '@/application/use-cases/search/record-search-scope'
import type { App } from '@/domain/models/app'
import type { RequestServices } from '@/infrastructure/logging/request-effect'
import type { Context, Hono } from 'hono'

/**
 * Command Palette Search API.
 *
 *   - `GET /api/command-search?q=<query>` — cross-table record search for the
 *     global command palette. Matches the query (case-insensitive substring)
 *     against every table's text-typed columns and returns the matching rows
 *     as palette result options.
 *
 * Results are ranked so that records the caller has favorited sort above
 * non-favorited records. Each result carries a `favorited` boolean so the
 * palette can render a star indicator next to favorited entries.
 *
 * Data access (the favorites load, the per-table text search) lives in the
 * `command-search` use case + repository; this handler keeps only HTTP, auth,
 * and query validation, then calls the use case via the effect runner.
 */

/**
 * Minimum length of the TRIMMED query before the endpoint will run the scan
 * (the pages command search hardening requirement, [internal ref]).
 *
 * A single character is the worst input this endpoint accepts: `%a%` selects a
 * large fraction of every text column on every table, the database materializes
 * all of it, and the use case then discards everything past the first 25 rows —
 * and a palette fires exactly that on the first keystroke of every search anyone
 * ever performs. `%ab%` is already ~26x more selective, so the second character
 * buys nearly all of the benefit; a floor of 3 would make two-letter searches
 * unreachable for no measured gain.
 */
const MIN_QUERY_LENGTH = 2

/**
 * Cache directive on every 200. Both halves are load-bearing:
 *
 *   `private`    results are session-dependent — the `favorited` boost reads the
 *                caller's own favorites — so a shared cache MUST NOT store them.
 *                Omitting it would let a proxy serve one reader's favorite
 *                ordering to another.
 *   `max-age=10` long enough to absorb the re-issues a palette generates by its
 *                normal operation (backspace-and-retype, reopening, a re-mount),
 *                short enough that a record created seconds ago is discoverable.
 *
 * Empty results carry it too: an empty answer is the response a fast typist
 * generates most often, so caching only the hits would miss most of the traffic
 * that actually costs a scan.
 */
const CACHE_CONTROL = 'private, max-age=10'

/**
 * `Vary: Cookie` beside it: `private` keeps a shared cache out, and this keeps
 * the browser's own cache from serving the answer given to the previous
 * session of the same browser after a sign-out or a sign-in.
 */
const CACHE_HEADERS = { 'Cache-Control': CACHE_CONTROL, Vary: 'Cookie' } as const

/**
 * Build the GET /api/command-search handler bound to the resolved app schema.
 */
/**
 * Resolve how far the RECORD half of this search may reach.
 *
 * Three answers, because the palette returns two kinds of result with different
 * risk (see {@link RecordSearchScope}):
 *
 *  - no `auth` block            → every reader is a visitor with no session:
 *    the tables that open `read` to everyone, narrowed by each one's row-level
 *    read rule and field read grants for her, as on the records API;
 *  - auth, but no session       → PAGES ONLY, and only the pages anyone may
 *    open. Not a 401: a public documentation search is served through this
 *    endpoint to anonymous readers. Records are simply out of scope;
 *  - a signed-in caller         → rows scoped by the composed read plan.
 *
 * Scanning EVERY table's text columns for EVERY caller and returning the
 * matched value as the result `label` would make the endpoint, anonymously, a
 * read primitive over the whole database: a query of `@gmail.com` would surface
 * values out of `read: ['admin']` tables, soft-deleted rows included.
 */
export const resolveRecordScope = (
  c: Context,
  app: App,
  /** What a caller with no session reaches when the app has sign-in: the grouped search reads as the visitor. */
  signedOut: 'pages-only' | 'visitor' = 'pages-only'
) =>
  Effect.gen(function* (): Effect.fn.Return<
    RecordSearchScope,
    Effect.Error<ReturnType<typeof getUserRole>>,
    RequestServices
  > {
    // A table password she typed on a page opens that table's records to her search.
    const visitor = { kind: 'visitor', unlockedReadPasswords: unlockedReadPasswordsOf(c, app) }
    if (!app.auth) return visitor as RecordSearchScope
    const session = getSessionContext(c)
    if (session?.userId === undefined) {
      return signedOut === 'visitor' ? (visitor as RecordSearchScope) : { kind: 'pages-only' }
    }
    // The records route's own lookups: the account role, the groups she belongs
    // to, and the roles her assignments give her (counted only on a table with
    // row-level rules — see `tableEffectiveRoles`).
    const [role, groups, accessRoles] = yield* Effect.all([
      getUserRole(session.userId, app),
      getUserGroups(session.userId),
      getUserAccessRoles(session.userId),
    ])
    return { kind: 'scoped', reader: { userId: session.userId, role, groups, accessRoles } }
  })

/**
 * A table's plural label in the app's default language, a readable name where
 * it declares none — what the palette's one "Records" group prints beside a match.
 */
const tableLabelOf = (app: App, tableName: string): string => {
  const table = app.tables?.find((candidate) => candidate.name === tableName)
  const translate = (text: string) =>
    resolveTranslationPattern(text, app.languages?.default ?? 'en', app.languages)
  return tableLabelsFor(table ?? { name: tableName }, translate).labelPlural
}

const buildSearchHandler = (app: App, getSession: PageReaderResolver | undefined) => (c: Context) =>
  runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.gen(function* () {
        const overBound = queryBoundsRefusal(c, { q: SEARCH_TERM_MAX_LENGTH })
        if (overBound) return overBound
        const query = (c.req.query('q') ?? '').trim()
        // Below the selectivity floor the honest answer is `200 []`, NOT `400`: a
        // palette types into this endpoint character by character, and a 400
        // mid-typing is an error state rendered for a user who has done nothing
        // wrong. This also covers the empty-query case it replaces. Checked BEFORE
        // the auth gate so a keystroke costs no session lookup.
        if (query.length < MIN_QUERY_LENGTH) {
          c.header('Cache-Control', CACHE_HEADERS['Cache-Control'])
          c.header('Vary', CACHE_HEADERS.Vary)
          return yield* respondWith(c, Effect.succeed([]), commandSearchResponseSchema)
        }

        const session = getSessionContext(c)
        const scope = yield* resolveRecordScope(c, app)
        // The PAGE half answers for the reader the router would see: their page
        // corpus is filtered by the same `checkPageAccess` it applies on a visit.
        const pageReader = yield* resolvePageReader(c, app, getSession)

        const results = yield* searchCommandPalette(app, query, {
          userId: session?.userId,
          scope,
          pageReader,
        })

        // Shaped by the wire contract, each record naming its table as a person reads it.
        const shaped = results.map((result) =>
          result.tableName === undefined
            ? result
            : { ...result, tableLabel: tableLabelOf(app, result.tableName) }
        )
        return c.json(decodeOrThrow(commandSearchResponseSchema)(shaped), 200, CACHE_HEADERS)
      })
    )
  )

/**
 * Chain the command-palette search route onto a Hono app.
 *
 * **Authentication**: `authMiddleware` is applied to `/api/command-search` in
 * `middleware/api-auth-guards.ts` when `app.auth` is configured. The endpoint stays reachable
 * anonymously — the public documentation search depends on it — but the RECORD
 * half of the scan is scoped by the caller's read permissions, and is skipped
 * entirely for an anonymous caller. See `resolveRecordScope`.
 */
export function chainCommandSearchRoutes(
  honoApp: Hono,
  app: App,
  getSession?: PageReaderResolver
): Hono {
  return honoApp.get('/api/command-search', buildSearchHandler(app, getSession))
}
