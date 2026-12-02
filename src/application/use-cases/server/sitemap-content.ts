/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Data, Effect } from 'effect'
import {
  ContentDirReader,
  type ContentDirEntry,
  type ContentDirReadError,
} from '@/application/ports/services/content-dir-reader'
import { pageRoutePatterns, primaryPagePath } from '@/domain/kernel/matching/localized-path'
import { isPublicArticle } from '@/domain/models/app/pages/content-dir-access'
import { deriveContentDirIndexBasePath } from '@/domain/models/app/pages/content-dir-index-base-path'
import { opensOnePage } from '@/domain/models/app/pages/page-access-check'
import {
  SITEMAP_MAX_URLS,
  buildSitemapIndexXml,
  chunkSitemapEntries,
  isPageInSitemap,
} from '@/domain/models/app/pages/sitemap-builder'
import { SHARED_POOL_FANOUT_CONCURRENCY } from '@/infrastructure/database/sql/db-effect'
import {
  buildSitemapEntries,
  type ExpandedPage,
  type ExpandedPath,
} from './sitemap-language-entries'
import {
  recordResolverFor,
  toSitemapLastmod,
  type CollectionRecordIndex,
  type RecordPath,
  type SitemapReadMasks,
} from './sitemap-record-fan-out'
import { renderUrlset } from './sitemap-urlset'
import type { HreflangConfig } from './static-content-generators'
import type { FetchSitemapRecords } from '@/application/ports/services/page-renderer'
import type { App, Page } from '@/domain/models/app'

/**
 * The sitemap documents a site publishes: one `<url>` entry per page path,
 * expanded across languages and records, with its hreflang alternates.
 */

/**
 * Expand a single indexable page into the concrete paths that appear in the
 * sitemap.
 *
 *  - A `contentDir` page fans out into one resolved path per markdown file
 *    (the declared `:slug`/`:param` template is replaced by each real slug),
 *    so the sitemap lists `/docs/getting-started` rather than `/docs/:slug`.
 *  - Any remaining page whose path still carries a non-`:lang` dynamic segment
 *    is a record-detail template with no enumerable instances here and is
 *    dropped (it would otherwise leak a `:param` into a `<loc>`), and so is a
 *    `*` pattern: no single page opens at either.
 *  - A static (or `:lang`-only) page passes through unchanged.
 */
const expandPagePaths = async (
  page: Page,
  resolveRecords: ResolveRecordPaths,
  contentEntries: ContentEntriesByPage
): Promise<readonly ExpandedPath[]> => {
  const recordPaths = await resolveRecords(page)
  if (recordPaths !== undefined) return recordPaths
  if (page.contentDir) {
    const entries = contentEntries.get(page) ?? []
    return entries
      .filter((entry) => isPublicArticle(entry.access))
      .map((entry) => ({
        path: entry.path,
        lastmod: toSitemapLastmod(entry.lastmod),
      }))
  }
  // One path per address: a path per language lists each translated slug.
  return pageRoutePatterns(page.path).flatMap((path) => {
    const withoutLang = path.replace(/(^|\/):lang(\/|$)/, '$1$2')
    return opensOnePage(withoutLang) ? [{ path, lastmod: undefined }] : []
  })
}

/**
 * The record entries of one page, or `undefined` when it is not a listed
 * collection page — read live (the served route) or from an enumeration the
 * caller already made (the static build).
 */
type ResolveRecordPaths = (page: Page) => Promise<readonly RecordPath[] | undefined>

/**
 * The articles of every indexable `contentDir` page, read through the port
 * before the expansion runs, so the expansion itself touches no filesystem.
 */
type ContentEntriesByPage = ReadonlyMap<Page, readonly ContentDirEntry[]>

/** A collection page's records could not be read for the sitemap. */
export class SitemapRecordsReadError extends Data.TaggedError('SitemapRecordsReadError')<{
  readonly cause: unknown
}> {}

/** How many `contentDir` directories are read at once (filesystem, not the pool). */
const CONTENT_DIR_READ_CONCURRENCY = 4

/** Read every indexable `contentDir` page's articles through {@link ContentDirReader}. */
const readContentEntries = (
  pages: readonly Page[]
): Effect.Effect<ContentEntriesByPage, ContentDirReadError, ContentDirReader> =>
  Effect.gen(function* () {
    const reader = yield* ContentDirReader
    const pairs = yield* Effect.forEach(
      pages.filter(isPageInSitemap),
      (page) =>
        page.contentDir
          ? Effect.map(reader.enumerate(page.contentDir, primaryPagePath(page.path)), (entries) => [
              [page, entries] as const,
            ])
          : Effect.succeed([]),
      { concurrency: CONTENT_DIR_READ_CONCURRENCY }
    )
    return new Map(pairs.flat())
  })

/**
 * Filter to indexable pages and expand each into its concrete URL paths
 * (contentDir pages fan out to one path per markdown file).
 *
 * The eligibility predicate is the DOMAIN's `isPageInSitemap`, not a local
 * copy of it. A local duplicate drifts the moment the predicate changes — as
 * it must when `access` is honoured — and the live route and the static build
 * are the two halves of the same contract, and
 * a build that withholds a gated page's HTML while advertising its URL in the
 * sitemap it writes beside it hands every crawler a guaranteed 404. One
 * predicate means they cannot disagree.
 */
const collectExpandedPages = (
  pages: readonly Page[],
  resolveRecords: ResolveRecordPaths,
  contentEntries: ContentEntriesByPage
): Effect.Effect<readonly ExpandedPage[], SitemapRecordsReadError> =>
  Effect.map(
    // A collection page's records come off the shared database pool, so the
    // pages are expanded under the shared fan-out ceiling, not all at once.
    Effect.forEach(
      pages.filter(isPageInSitemap),
      (page) =>
        Effect.tryPromise({
          try: () => expandPagePaths(page, resolveRecords, contentEntries),
          catch: (cause) => new SitemapRecordsReadError({ cause }),
        }).pipe(Effect.map((paths) => paths.map((entry) => ({ page, ...entry })))),
      { concurrency: SHARED_POOL_FANOUT_CONCURRENCY }
    ),
    (perPage) => perPage.flat()
  )

/** Options shared by the sitemap generators. */
export interface SitemapOptions {
  readonly languages?: readonly string[]
  readonly hreflangConfig?: HreflangConfig
  /**
   * The app and a row reader. When both are given, a collection page
   * over an anonymously readable table fans out to one entry per record; when
   * absent, and no `collectionRecords` is given either, such a page is left out.
   */
  readonly app?: App
  readonly fetchRecords?: FetchSitemapRecords
  /** The masks a collection filter steers by, as a signed-out visitor's list reads them. */
  readonly readMasks?: SitemapReadMasks
  /**
   * The records a static build already enumerated. When given it wins over
   * `fetchRecords`: the build lists exactly the records it writes pages for,
   * read once, so the sitemap and the pages cannot disagree.
   */
  readonly collectionRecords?: CollectionRecordIndex
}

/**
 * Every route pattern a page answers: its declared path(s), plus — for a
 * content directory with an `index` — the collection base path that article is
 * served at. A sitemap entry names an alternate only where some page answers
 * it, so without the base path a collection index (`/en/docs`) would find no
 * sibling (`/fr/docs`) and be listed with none.
 */
const answeredRoutePatterns = (page: Page): readonly string[] => {
  const patterns = pageRoutePatterns(page.path)
  if (page.contentDir?.index === undefined) return patterns
  const basePaths = patterns.flatMap((pattern) => {
    const basePath = deriveContentDirIndexBasePath(pattern)
    return basePath === undefined ? [] : [basePath]
  })
  return [...patterns, ...basePaths]
}

/** Every `<url>` entry, plus whether the `xhtml` namespace is needed. */
const collectSitemapEntries = (
  pages: readonly Page[],
  baseUrl: string,
  options: SitemapOptions | undefined
): Effect.Effect<
  { readonly entries: readonly string[]; readonly hasHreflang: boolean },
  SitemapReadError,
  ContentDirReader
> =>
  Effect.gen(function* () {
    const contentEntries = yield* readContentEntries(pages)
    const expandedPages = yield* collectExpandedPages(
      pages,
      recordResolverFor(options),
      contentEntries
    )
    const languages = options?.languages
    const hreflangConfig = options?.hreflangConfig
    const hasHreflang =
      languages !== undefined && languages.length > 0 && hreflangConfig !== undefined
    const routes = pages.flatMap(answeredRoutePatterns)
    const entries = buildSitemapEntries({
      expandedPages,
      routes,
      baseUrl,
      languages,
      hreflangConfig,
    })
    return { entries, hasHreflang }
  })

/** Why a sitemap document could not be built: an unreadable article or record. */
export type SitemapReadError = ContentDirReadError | SitemapRecordsReadError

/**
 * Generate the `/sitemap.xml` document.
 *
 * An Effect because `contentDir` pages are expanded into one URL per markdown
 * file (read through {@link ContentDirReader}) and collection pages into one URL
 * per record. Up to 5 000 entries it is a `<urlset>`; past that it is a
 * `<sitemapindex>` naming `/sitemap-1.xml`, `/sitemap-2.xml`, … — see
 * {@link generateSitemapChildContent}.
 */
export const generateSitemapContent = (
  pages: readonly Page[],
  baseUrl: string,
  options?: SitemapOptions
): Effect.Effect<string, SitemapReadError, ContentDirReader> =>
  Effect.map(collectSitemapEntries(pages, baseUrl, options), ({ entries, hasHreflang }) =>
    entries.length <= SITEMAP_MAX_URLS
      ? renderUrlset(entries, hasHreflang)
      : buildSitemapIndexXml(baseUrl, chunkSitemapEntries(entries).length)
  ).pipe(Effect.withSpan('server.generate-sitemap'))

/**
 * Every document a static build writes for its sitemap, from ONE read of the
 * entries: `sitemap` is `/sitemap.xml` (a `<urlset>`, or a `<sitemapindex>`
 * past 5 000 entries) and `children[i]` is `/sitemap-{i + 1}.xml` — empty when
 * the sitemap is not split. Each document is byte-identical to what
 * {@link generateSitemapContent} and {@link generateSitemapChildContent} return
 * for the same entries.
 */
export const generateSitemapDocuments = (
  pages: readonly Page[],
  baseUrl: string,
  options?: SitemapOptions
): Effect.Effect<
  { readonly sitemap: string; readonly children: readonly string[] },
  SitemapReadError,
  ContentDirReader
> =>
  Effect.map(collectSitemapEntries(pages, baseUrl, options), ({ entries, hasHreflang }) => {
    if (entries.length <= SITEMAP_MAX_URLS) {
      return { sitemap: renderUrlset(entries, hasHreflang), children: [] }
    }
    const chunks = chunkSitemapEntries(entries)
    return {
      sitemap: buildSitemapIndexXml(baseUrl, chunks.length),
      children: chunks.map((chunk) => renderUrlset(chunk, hasHreflang)),
    }
  }).pipe(Effect.withSpan('server.generate-sitemap-documents'))

/**
 * Generate child sitemap `index` (1-based) of an app whose sitemap is split,
 * or `undefined` when there is no such child — including every child of an
 * app small enough to fit in one `/sitemap.xml`.
 */
export const generateSitemapChildContent = (
  pages: readonly Page[],
  baseUrl: string,
  index: number,
  options?: SitemapOptions
): Effect.Effect<string | undefined, SitemapReadError, ContentDirReader> =>
  Effect.map(collectSitemapEntries(pages, baseUrl, options), ({ entries, hasHreflang }) => {
    if (entries.length <= SITEMAP_MAX_URLS) return undefined
    const chunk = chunkSitemapEntries(entries)[index - 1]
    return chunk === undefined ? undefined : renderUrlset(chunk, hasHreflang)
  }).pipe(Effect.withSpan('server.generate-sitemap-child'))
