/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { searchRecordGroups } from '@/application/use-cases/search/record-search-groups'
import {
  RECORD_SEARCH_MAX_TABLES,
  recordSearchResponseSchema,
} from '@/domain/models/api/search/record-search'
import { SEARCH_TERM_MAX_LENGTH } from '@/domain/models/api/search-term'
import { answerFailures, runHandlerEffect, shapedJson } from '@/presentation/api/runtime/run-effect'
import { queryBoundsRefusal } from '@/presentation/api/runtime/text-parameter-refusal'
import { resolveRecordScope } from '@/presentation/api/search/routes'
import type { App } from '@/domain/models/app'
import type { Context, Hono } from 'hono'

/**
 * `GET /api/search/records?q=&tables=` — one query asked of several tables,
 * answered one group per table. It answers a `search-input` declared with
 * `scope: records`, per debounced keystroke.
 *
 * Each group is what that table's records search answers this reader (the
 * use case reads each table as her). A table she may not read, a table that
 * does not exist and a table with no match answer alike: no group, so the
 * endpoint confirms nothing about a table it does not show.
 *
 * Refused fast, before any read: `q` over 200 characters, and no table or
 * more than {@link RECORD_SEARCH_MAX_TABLES}, answer `400`. A query shorter
 * than two characters once trimmed answers `200` with no group, at no cost.
 */

/** Below this many characters a query costs no read: the answer is empty. */
const MIN_QUERY_LENGTH = 2

/**
 * `private`: the answer depends on who asks. `max-age=10` absorbs the
 * re-issues typing produces. `Vary: Cookie` keeps the browser's own cache from
 * answering the next reader of the same browser.
 */
const CACHE_HEADERS = { 'Cache-Control': 'private, max-age=10', Vary: 'Cookie' } as const

/** The answer, under the cache headers. */
const answer = (c: Context, body: unknown): Response => {
  Object.entries(CACHE_HEADERS).forEach(([name, value]) => c.header(name, value))
  return shapedJson(c, body, recordSearchResponseSchema)
}

/** The table names `tables` carries, in order, or `undefined` when there are none or too many. */
const tableNamesOf = (c: Context): readonly string[] | undefined => {
  const names = (c.req.query('tables') ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name !== '')
  return names.length === 0 || names.length > RECORD_SEARCH_MAX_TABLES ? undefined : names
}

const refuseTables = (c: Context): Response =>
  c.json(
    {
      success: false,
      message: `tables names between 1 and ${RECORD_SEARCH_MAX_TABLES} tables, separated by commas`,
      code: 'VALIDATION_ERROR',
    },
    400
  )

const buildRecordSearchHandler = (app: App) => (c: Context) =>
  runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.gen(function* () {
        const overBound = queryBoundsRefusal(c, { q: SEARCH_TERM_MAX_LENGTH })
        if (overBound) return overBound
        const tables = tableNamesOf(c)
        if (tables === undefined) return refuseTables(c)
        const query = (c.req.query('q') ?? '').trim()
        if (query.length < MIN_QUERY_LENGTH) return answer(c, { query, groups: [] })
        const scope = yield* resolveRecordScope(c, app, 'visitor')
        return answer(c, yield* searchRecordGroups(app, query, tables, scope))
      })
    )
  )

/** Chain `GET /api/search/records` onto a Hono app. */
export function chainRecordSearchRoutes(honoApp: Hono, app: App): Hono {
  return honoApp.get('/api/search/records', buildRecordSearchHandler(app))
}
