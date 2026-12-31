/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Shared derivation of a `contentDir` article's URL slug from the route params
 * captured against its page pattern. Consumed by BOTH the presentation-layer
 * markdown-page resolver (HTML article route + collection-nav) and the
 * infrastructure-layer per-page `.md` export route
 * It lives in the `pages` slug, beside
 * the `ContentDir` model it reads, and the derivation is a pure function of
 * that model (`ContentDir.slugFrom`) plus plain route-param strings, with no
 * I/O — so both callers reach it.
 *
 * Pure: no I/O, no dependencies on infrastructure. Co-located with the rest of
 * the frontmatter/contentDir-shape semantics (`matchesContentDirFilter`) so the
 * single source of truth stays together.
 */

import type { ContentDir } from '@/domain/models/app/pages/content-dir'

/** What the route params of a `contentDir` page name. */
export type ContentDirSlug =
  /** No content-bearing segment was captured: the address of the collection itself. */
  | { readonly kind: 'index' }
  /** A segment was captured, and it names no article (see {@link namesArticle}). */
  | { readonly kind: 'no-article' }
  | { readonly kind: 'article'; readonly slug: string }

/**
 * Whether a slug names an article, so that each article has one address.
 *
 * A slug is the article's path below the directory, written plainly: no `.`,
 * `..` or empty segment, no backslash. With `slugFrom: 'filename'` it is the
 * file's name alone, so it holds no `/` either.
 */
const namesArticle = (slugFrom: ContentDir['slugFrom'], slug: string): boolean => {
  const segments = slug.split('/')
  return (
    !slug.includes('\\') &&
    segments.every((segment) => segment !== '' && segment !== '.' && segment !== '..') &&
    (slugFrom === 'filepath' || segments.length === 1)
  )
}

/**
 * Read the article slug off the route params of a `contentDir` page.
 *
 * `slugFrom: 'filename'` (default) takes the first dynamic-segment value —
 * typical for `/blog/:slug` shapes where one column captures the filename
 * without `.md`.
 *
 * `slugFrom: 'filepath'` joins all dynamic-segment values with `/` so nested
 * directory shapes like `/docs/:section/:page` map to
 * `${directory}/${section}/${page}.md`, and `/docs/:path*` to the nested path it
 * captured.
 *
 * The `:lang` segment is a LANGUAGE PREFIX, not a content slug — a bilingual
 * collection route `/:lang/:slug` must map `/en/getting-started` to the
 * `getting-started` slug, NOT `en`. The `lang` route param is therefore
 * excluded from slug derivation.
 *
 * A page answers its index at `index` and 404 at `no-article`; callers that need
 * only the slug use {@link deriveContentDirSlugFromRouteParams}.
 */
export const resolveContentDirSlug = (
  contentDir: ContentDir,
  routeParams: Readonly<Record<string, string>>
): ContentDirSlug => {
  const values = Object.entries(routeParams)
    .filter(([key, value]) => key !== 'lang' && typeof value === 'string' && value.length > 0)
    .map(([, value]) => value)
  // `filename` mode: take the first available dynamic segment.
  const slug = contentDir.slugFrom === 'filepath' ? values.join('/') : values[0]
  if (slug === undefined || slug === '') return { kind: 'index' }
  return namesArticle(contentDir.slugFrom, slug)
    ? { kind: 'article', slug }
    : { kind: 'no-article' }
}

/**
 * The slug of the article the route params name, or `undefined` when they name
 * none: at the collection's own address, and at one that names no article.
 */
export const deriveContentDirSlugFromRouteParams = (
  contentDir: ContentDir,
  routeParams: Readonly<Record<string, string>>
): string | undefined => {
  const resolved = resolveContentDirSlug(contentDir, routeParams)
  return resolved.kind === 'article' ? resolved.slug : undefined
}
