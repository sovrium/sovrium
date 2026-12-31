/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { pageRoutePatterns } from '@/domain/kernel/matching/localized-path'
import { isPublicPage } from './is-public'
import type { Page } from './page'

/**
 * `getPublicPagePaths` — pure Domain helper returning the paths of pages that
 * are eligible for anonymous static emission and indexing.
 *
 * A page is "publicly emittable" when:
 * 1. Its `path` does NOT start with `_` (admin/internal pages are excluded
 *    from sitemaps, static HTML, and the search index by convention), AND
 * 2. `isPublicPage(page)` returns true (the page is anonymously readable —
 *    `access` is missing / `'all'` / `{ require: 'all' }`).
 *
 * This is the single source of truth for the "static emission + search index"
 * page set. It is NOT the sitemap filter: `isPageInSitemap`
 * (`sitemap-builder.ts`) is an independent predicate that shares the
 * `isPublicPage` and `/_`-prefix conditions but adds `meta.noindex`,
 * `meta.robots: noindex` and `sitemap: false` — an indexing concern this set has
 * no opinion on. The two filters agree on the access question by calling the
 * SAME `isPublicPage`, not by one being derived from the other.
 *
 * ## Why one helper
 *
 * Three sites need the same set:
 * - `application/use-cases/server/static-language-generators.ts` (multi-lang)
 * - `application/use-cases/server/static-language-generators.ts` (single-lang)
 * - `index.ts::build` (search-indexer `publicPagePaths`)
 *
 * They must stay in lock-step: a search index and the emitted HTML that disagree
 * would list a page the other does not hold.
 *
 * @param pages - The `app.pages` array (typically `validatedApp.pages`).
 * @returns Page paths in original schema order. Empty when `pages` is nullish.
 */
export const getPublicPagePaths = (pages: readonly Page[] | undefined): readonly string[] =>
  (pages ?? [])
    .filter((page) => isPublicPage(page))
    .flatMap((page) => pageRoutePatterns(page.path))
    .filter((path) => !path.startsWith('/_'))
