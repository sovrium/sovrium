/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { type Hono } from 'hono'
import { requestedPath } from '@/domain/kernel/url/requested-path'
import { listFeedPaths } from '@/domain/models/app/pages/rss-feed-builder'
import { answersOnlyLocalNames } from '@/infrastructure/process/security-posture'
import { hostScopedCacheControl } from '@/presentation/api/runtime/host-scoped-caching'
import { answerRenderFailure } from '@/presentation/api/runtime/render-failure-answer'
import { resolveRequestBaseUrl } from '@/presentation/api/runtime/request-origin'
import { queryMasksReader } from './caller-table-reader'
import type { HonoAppConfig } from '../../../application/ports/contracts/hono-app-config'

/** A feed is shareable for five minutes, unless its links name the request's host. */
const FEED_CACHE_CONTROL = 'public, max-age=300'

/**
 * Setup the RSS endpoints: `/feed.xml`, and every address a page names with
 * `rss.path` (a gated page's too, so it answers the standard 404). Mounted
 * BEFORE the language routes and the catch-all (`*`), which would otherwise
 * swallow `/journal/feed.xml`; a reload builds a new app, so the addresses
 * read here never go stale. XML answers `200 application/rss+xml`; no public
 * page publishing at the address answers the standard not-found page (404);
 * an error is logged and answers the standard error page (500).
 */
export function setupRssFeedRoute(honoApp: Readonly<Hono>, config: HonoAppConfig): Readonly<Hono> {
  const { app, renderRssFeed, renderNotFoundPage, renderErrorPage } = config

  return listFeedPaths(app).reduce<Readonly<Hono>>(
    (routes, feedPath) =>
      routes.get(feedPath, async (c) => {
        const notFound = async () =>
          c.html(await renderNotFoundPage(app, undefined, requestedPath(c.req.url)), 404)
        if (!renderRssFeed) return notFound()
        try {
          // `BASE_URL` first, as the sitemap: the feed advertises the canonical
          // address, not the internal one a proxied request came in on.
          const baseUrl = resolveRequestBaseUrl(c)
          const xml = await renderRssFeed(app, baseUrl, queryMasksReader(c), feedPath)
          if (xml === undefined) return notFound()
          return c.body(xml, 200, {
            'Content-Type': 'application/rss+xml; charset=utf-8',
            'Cache-Control': hostScopedCacheControl(c, FEED_CACHE_CONTROL, {
              answersOnlyLocalNames: answersOnlyLocalNames(),
            }),
          })
        } catch (error) {
          return answerRenderFailure(c, error, (requestId) =>
            renderErrorPage(app, undefined, requestId)
          )
        }
      }),
    honoApp
  )
}
