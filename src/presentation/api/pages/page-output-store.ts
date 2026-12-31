/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { PageCache } from '@/application/ports/services/page-cache'
import { runDomainPromise } from '@/infrastructure/logging/request-effect'
import type { Context } from 'hono'

/**
 * The two ends of the page store, reached through the `PageCache` port on the
 * services of the request being answered: what a page drawn before said, and
 * the page just drawn, kept for the next reader. Whether a page may be stored
 * at all, and under which key, is `page-cache-decision.ts`'s.
 */

/** The store holds UTF-8 bytes (see `CachedPage`); a hit is decoded once, here. */
const cachedPageText = new TextDecoder('utf-8', { ignoreBOM: true })

/** The document stored under `cacheKey`, `undefined` when none is. */
export const readCachedPage = (c: Context, cacheKey: string): Promise<string | undefined> =>
  runDomainPromise(
    c,
    Effect.gen(function* () {
      const cache = yield* PageCache
      const cached = yield* cache.get(cacheKey)
      return cached && cachedPageText.decode(cached.body)
    })
  )

/** Store `html`, the document just drawn, under `cacheKey`. */
export const storeRenderedPage = (c: Context, cacheKey: string, html: string): Promise<void> =>
  runDomainPromise(
    c,
    Effect.gen(function* () {
      const cache = yield* PageCache
      return yield* cache.set(cacheKey, { html, timestamp: Date.now() })
    })
  )
