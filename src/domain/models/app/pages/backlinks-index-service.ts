/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { pageRoutePatterns } from '@/domain/kernel/matching/localized-path'
import {
  placedTemplatesOf,
  renderedNodesWhere,
  type TreeNode,
} from '@/domain/models/app/pages/component-tree-has-type'
import { findDeclaredPageAcrossLanguagePasses } from '@/domain/models/app/pages/page-path-resolvability'
import type { RouteParams } from '@/domain/kernel/matching/route-matcher'
import type { App } from '@/domain/models/app'
import type { Page } from '@/domain/models/app/pages'

/**
 * The links between the page files of an app, read off its config: which
 * page links to which, the way a `backlinks` component lists them.
 *
 * ─── WHAT COUNTS AS A LINK ────────────────────────────────────────────────
 *
 * A component a page draws, at any depth and inside every component template
 * it places (the shared walk of the page cache, so the two can never disagree
 * about what a page draws), whose `props.href`, or its own `href`, is an
 * internal path: one leading `/`, no `$` and no `{`. The query, the fragment
 * and a trailing slash are dropped, and the path is resolved as the router
 * resolves a request, as written first, then without its language prefix.
 *
 * Left out: a link to another site or to the page itself, navigation chrome
 * (sidebar entries, menu items, breadcrumbs and the page layout are not drawn
 * nodes carrying an `href`, and they are repeated on every page), a linking
 * page whose own address has a parameter or a wildcard (no single address),
 * the Markdown of a page, and a page guarded by a shared password (its title
 * must not reach someone who has not typed it). Pages whose `requires` the app
 * does not meet never reach here: the served app has already dropped them.
 *
 * ─── WHEN IT IS BUILT ─────────────────────────────────────────────────────
 *
 * Once per loaded app, kept in a `WeakMap` keyed by the app, as the route table
 * is: a reloaded config is a new object, which misses here and builds afresh.
 * Who may see which linking page is NOT decided here: that is the reader's,
 * judged per request by the page route's own access rule.
 */

/** One link: the page it leads to, the route parameters it fills, and the page it is on. */
interface PageLink {
  readonly target: Page
  readonly params: RouteParams
  readonly linker: number
}

/** The `href`s a drawn node carries: its props' and its own (a badge declares one). */
const hrefsOf = (node: TreeNode): readonly string[] => {
  const { props, href } = node as { readonly props?: unknown; readonly href?: unknown }
  const own = typeof href === 'string' ? [href] : []
  const fromProps =
    props !== null && typeof props === 'object'
      ? (props as { readonly href?: unknown }).href
      : undefined
  return typeof fromProps === 'string' ? [fromProps, ...own] : own
}

/**
 * The path an internal `href` names, query, fragment and trailing slash
 * dropped; `undefined` for another site, a protocol-relative address, or an
 * `href` still holding a variable to fill.
 */
const internalLinkPath = (href: string): string | undefined => {
  if (!href.startsWith('/') || href.startsWith('//')) return undefined
  if (href.includes('$') || href.includes('{')) return undefined
  const cut = href.search(/[?#]/)
  const path = cut === -1 ? href : href.slice(0, cut)
  const trimmed = path.replace(/\/+$/, '')
  return trimmed === '' ? '/' : trimmed
}

/** Whether a page can be listed as linking somewhere: one address, and no shared password. */
const canLink = (page: Page): boolean => {
  const patterns = pageRoutePatterns(page.path)
  if (patterns.some((pattern) => pattern.includes(':') || pattern.includes('*'))) return false
  // A page drawn from a record, a collection or Markdown is gated by data the
  // list cannot read without a query, and one that redirects to its first row is
  // answered with that redirect: neither is offered as a linking page.
  const drawnFromData = [page.dataSource, page.collection, page.source, page.markdown]
  const answeredElsewhere = [page.contentDir, page.redirectToFirst]
  if ([...drawnFromData, ...answeredElsewhere].some((key) => key !== undefined)) return false
  const { access } = page
  return !(
    access !== null &&
    typeof access === 'object' &&
    !Array.isArray(access) &&
    (access as { readonly password?: unknown }).password !== undefined
  )
}

/** Every link the page at `linker` draws to another declared page. */
const linksFrom = (app: App, page: Page, linker: number): readonly PageLink[] => {
  const items = (page.components ?? []) as readonly unknown[]
  const placed = placedTemplatesOf(items, (app.components ?? []) as readonly unknown[])
  const nodes = renderedNodesWhere(items, placed, (node) => hrefsOf(node).length > 0)
  return nodes.flatMap(hrefsOf).flatMap((href): readonly PageLink[] => {
    const path = internalLinkPath(href)
    const match = path === undefined ? undefined : findDeclaredPageAcrossLanguagePasses(app, path)
    if (match === undefined || match.page === page) return []
    return [{ target: match.page, params: match.params, linker }]
  })
}

const linkCache = new WeakMap<App, readonly PageLink[]>()

/** Every link between the pages of `app`, built once per app. */
const linksOf = (app: App): readonly PageLink[] => {
  const cached = linkCache.get(app)
  if (cached !== undefined) return cached
  const links = (app.pages ?? []).flatMap((page, index) =>
    canLink(page) ? linksFrom(app, page, index) : []
  )
  /* eslint-disable-next-line functional/no-expression-statements --
     the memo write IS the state this module-level cache exists to hold; it is not
     observable, since the links are a pure function of an immutable app */
  linkCache.set(app, links)
  return links
}

/** Whether two sets of route parameters name the same address. */
const sameParams = (left: RouteParams, right: RouteParams): boolean => {
  const keys = Object.keys(left)
  return keys.length === Object.keys(right).length && keys.every((key) => left[key] === right[key])
}

/**
 * The pages of `app` that link to `target` at the address `params` fills, each
 * once, in the order the pages are declared. `target` is the declaration from
 * `app.pages`, as the router resolved it. Nothing here asks who is reading:
 * the caller judges each page with the page route's access rule.
 */
export const pagesLinkingTo = (app: App, target: Page, params: RouteParams): readonly Page[] => {
  const linkers = new Set(
    linksOf(app)
      .filter((link) => link.target === target && sameParams(link.params, params))
      .map((link) => link.linker)
  )
  return (app.pages ?? []).filter((_page, index) => linkers.has(index))
}
