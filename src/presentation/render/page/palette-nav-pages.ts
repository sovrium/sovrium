/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { primaryPagePath } from '@/domain/kernel/matching/localized-path'
import { mountHref } from '@/domain/models/app/admin/mount-hrefs'
import { findDeclaredLanguageCode } from '@/domain/models/app/languages/language-detection'
import { resolveTranslationPattern } from '@/domain/models/app/languages/translation-resolver'
import { isListablePage } from '@/domain/models/app/pages/page-access-check'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

/**
 * The pages a SEARCH palette matches beside its results: the app's pages its
 * navigation names, each under the words the navigation gives it.
 *
 * ─── NAMED AS THE NAVIGATION NAMES THEM ────────────────────────────────────
 *
 * A page's `meta.title` is written for a browser tab — « Sovrium — Connections »
 * — and reads wrong as a row of a list. The sidebar already names every page an
 * operator goes to, so a page is offered under its sidebar label, and a page no
 * sidebar names (a sign-in page, a record template) is not offered at all: it
 * is not somewhere a reader navigates to by name.
 *
 * ─── ONLY PAGES THE APP SERVES, AND THE CALLER MAY OPEN ────────────────────
 *
 * The label is looked up per declared page, so an entry leading to a page the
 * app does not serve (one `requires` pruned) offers nothing — a match is never a
 * dead end — and a page the caller is not served is left out (`isListablePage`:
 * the page route's question, then its embedded forms, no shared password, and
 * an address that opens one page).
 */

/** One page the palette can go to: its address, as the browser reaches it. */
export interface PaletteNavPage {
  readonly name: string
  readonly path: string
  readonly title: string
}

/** Every `{ href, label }` entry of a sidebar's groups, children included. */
const entryLabels = (entries: unknown): ReadonlyArray<readonly [string, string]> =>
  Array.isArray(entries)
    ? entries.flatMap((entry): ReadonlyArray<readonly [string, string]> => {
        if (!isRecord(entry)) return []
        const own =
          typeof entry['href'] === 'string' && typeof entry['label'] === 'string'
            ? [[entry['href'], entry['label']] as const]
            : []
        return [...own, ...entryLabels(entry['children'])]
      })
    : []

/** Every sidebar entry under `node`, at any depth, as `[href, label]`. */
const sidebarLabels = (node: unknown): ReadonlyArray<readonly [string, string]> => {
  if (Array.isArray(node)) return node.flatMap(sidebarLabels)
  if (!isRecord(node)) return []
  const own =
    node['type'] === 'sidebar' && Array.isArray(node['groups'])
      ? node['groups'].flatMap((group) => (isRecord(group) ? entryLabels(group['items']) : []))
      : []
  return [...own, ...Object.values(node).flatMap(sidebarLabels)]
}

/**
 * The base a mounted app's links point under (`data-admin-base-path`, which
 * the mount rewrites with every link), or `undefined` on an app's own pages.
 */
const mountBaseOf = (node: unknown): string | undefined => {
  if (Array.isArray(node)) {
    return node.reduce<string | undefined>((found, child) => found ?? mountBaseOf(child), undefined)
  }
  if (!isRecord(node)) return undefined
  const { props } = node
  const base = isRecord(props) ? props['data-admin-base-path'] : undefined
  if (typeof base === 'string') return base.replace(/\/+$/, '')
  return Object.values(node).reduce<string | undefined>(
    (found, child) => found ?? mountBaseOf(child),
    undefined
  )
}

interface NavLabels {
  /** The label each href is navigated to under, first sidebar entry first. */
  readonly labels: ReadonlyMap<string, string>
  /** The base the links carry (`/_admin` on the console), `''` on an app's own pages. */
  readonly base: string
}

/** Cached per app: a mounted console is built once and rendered per request. */
const navLabelCache = new WeakMap<App, NavLabels>()

const navLabelsOf = (app: App): NavLabels => {
  const cached = navLabelCache.get(app)
  if (cached !== undefined) return cached
  const tree = [app.pages, app.components]
  const found = { labels: new Map(sidebarLabels(tree).toReversed()), base: mountBaseOf(tree) ?? '' }
  navLabelCache.set(app, found)
  return found
}

/**
 * The pages of `app` its navigation names, which `session` may open, titled
 * in `lang`, each at the address its navigation links to — on a mounted
 * console, under the mount its links point under.
 */
export const paletteNavPages = (
  app: App,
  session: SessionInfo | undefined,
  options: { readonly lang: string }
): readonly PaletteNavPage[] => {
  const { labels, base } = navLabelsOf(app)
  const language = findDeclaredLanguageCode(app.languages, options.lang)
  return (app.pages ?? []).flatMap((page): readonly PaletteNavPage[] => {
    const own = primaryPagePath(page.path, language)
    const path = base === '' ? own : mountHref(base, own)
    const label = labels.get(path)
    if (label === undefined || !isListablePage({ ...page, path: own }, app, session)) return []
    return [
      {
        name: page.name ?? own,
        path,
        title: resolveTranslationPattern(label, options.lang, app.languages),
      },
    ]
  })
}

/**
 * The words the app's navigation names `page` with in `lang`, by the same
 * lookup the palette offers pages under, or `undefined` when no navigation
 * entry leads to it. The caller decides first whether the reader may open it.
 */
export const navLabelOfPage = (
  app: App,
  page: NonNullable<App['pages']>[number],
  lang: string
): string | undefined => {
  const { labels, base } = navLabelsOf(app)
  const own = primaryPagePath(page.path, findDeclaredLanguageCode(app.languages, lang))
  const label = labels.get(base === '' ? own : mountHref(base, own))
  return label === undefined ? undefined : resolveTranslationPattern(label, lang, app.languages)
}

/** A table the caller may read, under the words its records page is named with. */
export interface PaletteTable {
  readonly name: string
  readonly label: string
}

/** The trailing segment of a page drawn once per table: `/records/:table`. */
const TABLE_SEGMENT = '/:table'

/**
 * One entry per table in `tables` for each page of `app` drawn per table
 * (`<parent>/:table`) whose parent the navigation names — titled
 * `<parent's label> › <table label>` in `lang` (« Records › Quotes »), at that
 * table's address. `tables` is the caller's to decide: a table she may not
 * read is never passed in, so it is never named.
 */
export const paletteTablePages = (
  app: App,
  session: SessionInfo | undefined,
  tables: readonly PaletteTable[],
  options: { readonly lang: string }
): readonly PaletteNavPage[] => {
  const { labels, base } = navLabelsOf(app)
  const at = (path: string): string => (base === '' ? path : mountHref(base, path))
  const language = findDeclaredLanguageCode(app.languages, options.lang)
  return (app.pages ?? []).flatMap((page): readonly PaletteNavPage[] => {
    const own = primaryPagePath(page.path, language)
    if (!own.endsWith(TABLE_SEGMENT)) return []
    const parent = own.slice(0, -TABLE_SEGMENT.length)
    const label = labels.get(at(parent))
    if (label === undefined) return []
    const heading = resolveTranslationPattern(label, options.lang, app.languages)
    // Each table's address is judged: the page drawn per table opens once per table.
    const listed = tables.filter((table) =>
      isListablePage({ ...page, path: `${parent}/${table.name}` }, app, session)
    )
    return listed.map((table) => ({
      name: `${page.name ?? own}/${table.name}`,
      path: at(`${parent}/${table.name}`),
      title: `${heading} › ${table.label}`,
    }))
  })
}

/** Every `href` an authored `groups` row of a palette goes to. */
const authoredHrefs = (palette: unknown): readonly string[] => {
  const groups = isRecord(palette) ? palette['groups'] : undefined
  if (!Array.isArray(groups)) return []
  return groups.flatMap((group) =>
    isRecord(group) && Array.isArray(group['items'])
      ? group['items'].flatMap((item) =>
          isRecord(item) && typeof item['href'] === 'string' ? [item['href']] : []
        )
      : []
  )
}

/**
 * `pages` less every page an authored group of `palette` already goes to, so
 * typing never offers one destination twice: once in the author's group, once
 * under Pages. An authored `href` is matched as written and under the mount
 * the app's links point under.
 */
export const withoutAuthoredDestinations = (
  pages: readonly PaletteNavPage[],
  palette: unknown,
  app: App
): readonly PaletteNavPage[] => {
  const hrefs = authoredHrefs(palette)
  if (hrefs.length === 0) return pages
  const { base } = navLabelsOf(app)
  const offered = new Set(
    hrefs.flatMap((href) => [href, ...(base === '' ? [] : [mountHref(base, href)])])
  )
  return pages.filter((page) => !offered.has(page.path))
}
