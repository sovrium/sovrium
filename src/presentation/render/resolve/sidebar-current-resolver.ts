/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { resolveTranslationPattern } from '@/domain/models/app/languages/translation-resolver'
import {
  normalizeSidebarPath,
  sidebarEntryMatches,
  sidebarEntrySpecificity,
  sidebarRequestAddress,
} from '@/domain/models/app/pages/sidebar-active-match'
import { resolvePageLanguage } from '@/presentation/render/page/page-lang-resolver'
import type { Languages } from '@/domain/models/app/languages'
import type { Page } from '@/domain/models/app/pages'

/**
 * The render-time-only marker a matched sidebar entry carries out of this pass.
 *
 * Private to the renderer, exactly like `_openDrawerDispatchedById`: it is not a
 * schema key, nothing may author it, and the only reader is
 * `renderSidebarGroups`, which turns it into `aria-current="page"`.
 */
export const CURRENT_ENTRY_KEY = '_isCurrentEntry'

/**
 * The render-time-only marker saying the reader is somewhere INSIDE this
 * entry's section — on the entry itself, or on one of its authored children.
 *
 * Private to the renderer exactly like {@link CURRENT_ENTRY_KEY}. Its one
 * reader turns it into a disclosure that is already open on arrival.
 */
export const CURRENT_SECTION_KEY = '_isCurrentSection'

/** What the request says beside its path: the query, and the reader's language. */
export interface SidebarRequestContext {
  readonly requestQuery?: Readonly<Record<string, string>> | undefined
  readonly languages?: Languages | undefined
  readonly detectedLanguage?: string | undefined
  readonly urlLanguage?: string | undefined
}

/**
 * How one entry's href is compared: a `$t:` href is resolved in the reader's
 * language first, and an address may be the request with its `/{lang}` prefix.
 *
 * The prefix is the one piece of the reader's address the route strips before
 * the page is matched — `/en/invoices` renders the page declared at
 * `/invoices` — while a translated href names the address as the reader sees
 * it. Without both forms, `$t:href.invoices` resolving to `/en/invoices` could
 * never equal the stripped request path, and the entry was marked in no language.
 */
interface EntryMatcher {
  readonly addresses: readonly string[]
  readonly resolveHref: (href: string) => string
  /**
   * The longest href, as {@link sidebarEntrySpecificity} measures it, among the
   * entries of the sidebar being walked that match the address: only the
   * entries at that length are marked. Zero outside a sidebar's walk.
   */
  readonly best: number
}

function entryMatcher(page: Page, fullPath: string, request: SidebarRequestContext): EntryMatcher {
  const { languages, detectedLanguage, urlLanguage } = request
  const { lang } = resolvePageLanguage(page, languages, detectedLanguage, urlLanguage)
  const prefixed = urlLanguage === undefined ? undefined : `/${urlLanguage}${fullPath}`
  return {
    addresses: prefixed === undefined || fullPath === '/' ? [fullPath] : [fullPath, prefixed],
    resolveHref: (href) => resolveTranslationPattern(href, lang, languages),
    best: 0,
  }
}

function entryMatches(href: string, activeMatch: unknown, matcher: EntryMatcher): boolean {
  const resolved = matcher.resolveHref(href)
  return matcher.addresses.some((address) => sidebarEntryMatches(resolved, activeMatch, address))
}

/** Whether an entry matches AND is among the most specific matches of its sidebar. */
function entryIsCurrent(href: unknown, activeMatch: unknown, matcher: EntryMatcher): boolean {
  return (
    typeof href === 'string' &&
    entryMatches(href, activeMatch, matcher) &&
    sidebarEntrySpecificity(matcher.resolveHref(href)) === matcher.best
  )
}

/**
 * The longest matching href among `entries` and every sub-entry beneath them,
 * at every depth: the one length {@link entryIsCurrent} marks. An entry with no
 * `href` (a toggle) matches nothing, but its sub-entries still count.
 */
function longestMatch(entries: unknown, matcher: EntryMatcher): number {
  if (!Array.isArray(entries)) return 0
  return entries.reduce<number>((best, entry) => {
    if (!isRecord(entry)) return best
    const { href } = entry
    const own =
      typeof href === 'string' && entryMatches(href, entry['activeMatch'], matcher)
        ? sidebarEntrySpecificity(matcher.resolveHref(href))
        : 0
    return Math.max(best, own, longestMatch(entry['children'], matcher))
  }, 0)
}

/** Whether this entry, or any sub-entry beneath it, matches the address. */
function matchesAtOrBelow(entry: unknown, matcher: EntryMatcher): boolean {
  if (!isRecord(entry)) return false
  const { href } = entry
  if (typeof href === 'string' && entryMatches(href, entry['activeMatch'], matcher)) return true
  return (
    Array.isArray(entry['children']) &&
    entry['children'].some((child) => matchesAtOrBelow(child, matcher))
  )
}

/**
 * Mark the sidebar entry that matches the REQUEST path.
 *
 * Resolved here rather than in the renderer for the same reason a derived
 * breadcrumb is: the request path is in hand in `renderPageByPath`, and
 * threading it down the `render-page → DynamicPage → PageMain → SectionRenderer
 * → ComponentRenderer` chain would add a prop to six files, inert for every
 * component but this one.
 *
 * Server-side and not client-side, because "where am I" must be answerable
 * before — and without — JavaScript, and because the mark is `aria-current`
 * rather than a colour: a nav that only highlights after hydration has told a
 * screen-reader user nothing.
 *
 * Pure, and a page with no marked entry is returned by reference.
 */
export function resolveSidebarCurrentEntries(
  page: Page,
  requestPath: string,
  basePath?: string,
  request: SidebarRequestContext = {}
): Page {
  if (!hasSidebarGroups(page.components) && !hasSidebarGroups(page.layout)) return page
  // Item hrefs were rewritten onto the mount at boot, while the path this
  // function receives has had that base stripped — so the two are compared in
  // the mount's own space.
  //
  // The QUERY travels beside the path for the same reason the path itself does:
  // an entry whose href declares one is current only when the request carries
  // it, and `renderPageByPath` is the last place holding the raw request query
  // before the component dispatcher — which never sees either.
  const fullPath = sidebarRequestAddress(
    normalizeSidebarPath(`${basePath ?? ''}${requestPath}`),
    request.requestQuery
  )
  const matcher = entryMatcher(page, fullPath, request)
  return {
    ...page,
    ...(page.components !== undefined
      ? { components: transform(page.components, matcher) as Page['components'] }
      : {}),
    ...(page.layout !== undefined
      ? { layout: transform(page.layout, matcher) as Page['layout'] }
      : {}),
  }
}

/** Cheap pre-check so a page with no grouped sidebar is never deep-copied. */
function hasSidebarGroups(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(hasSidebarGroups)
  if (!isRecord(value)) return false
  if (
    value['type'] === 'sidebar' &&
    (Array.isArray(value['groups']) || Array.isArray(value['footer']))
  )
    return true
  if (isNavigationMenu(value)) return true
  return Object.values(value).some(hasSidebarGroups)
}

function transform(value: unknown, matcher: EntryMatcher): unknown {
  if (Array.isArray(value)) return value.map((entry) => transform(entry, matcher))
  if (!isRecord(value)) return value

  const mapped = Object.fromEntries(
    Object.entries(value).map(([key, child]) => [key, transform(child, matcher)])
  )
  if (isNavigationMenu(value)) {
    const best = longestMatch(value['navItems'], matcher)
    return { ...mapped, navItems: markItems(value['navItems'], { ...matcher, best }) }
  }
  if (value['type'] !== 'sidebar') return mapped

  // One sidebar is one answer to "where am I": its entries at every level
  // compete, and only the longest matching href carries the mark.
  const groups = Array.isArray(value['groups']) ? value['groups'] : undefined
  const best = longestMatch(
    groups?.flatMap((group) =>
      isRecord(group) && Array.isArray(group['items']) ? group['items'] : []
    ),
    matcher
  )
  return {
    ...mapped,
    ...(groups === undefined ? {} : { groups: markGroups(groups, { ...matcher, best }) }),
    ...(Array.isArray(mapped['footer'])
      ? { footer: markFooterLinks(mapped['footer'], matcher) }
      : {}),
  }
}

/**
 * Mark a `link` placed in a sidebar's `footer` whose destination is the page
 * being read, as an entry is marked: `aria-current="page"` and `data-active`.
 *
 * A footer holds components rather than entries, so the mark lands on the
 * link's own props, where the link renderer writes them onto its `<a>`. The
 * match is the entry rule with its default, an exact address.
 */
function markFooterLinks(footer: readonly unknown[], matcher: EntryMatcher): readonly unknown[] {
  return footer.map((component) => {
    if (!isRecord(component) || component['type'] !== 'link') return component
    const props = isRecord(component['props']) ? component['props'] : {}
    const { href } = props
    if (typeof href !== 'string' || !entryMatches(href, undefined, matcher)) return component
    return { ...component, props: { ...props, 'aria-current': 'page', 'data-active': '' } }
  })
}

/**
 * A `navigation-menu`, in a header or drawn as a phone's tab bar: its links,
 * those of its panels included, are marked by the same rule as a sidebar's
 * entries, so the current one is `aria-current` before, and without, JavaScript.
 */
function isNavigationMenu(value: Readonly<Record<string, unknown>>): value is Record<
  string,
  unknown
> & {
  readonly navItems: readonly unknown[]
} {
  return value['type'] === 'navigation-menu' && Array.isArray(value['navItems'])
}

function markGroups(groups: readonly unknown[], matcher: EntryMatcher): readonly unknown[] {
  return groups.map((group) => {
    if (!isRecord(group) || !Array.isArray(group['items'])) return group
    return { ...group, items: markItems(group['items'], matcher) }
  })
}

/**
 * Mark the entry, its authored sub-entries, and whether its SECTION is current.
 *
 * "Section is current" is a separate question from "this entry is current", and
 * it is the one a disclosure asks: a reader sitting on `/tables/clients` is
 * inside the Records section whether the mark landed on Records itself (via
 * `prefix`) or on the Clients child. The disclosure opens on either, which is
 * what lets an operator deep-link into an object and see its siblings without a
 * second click — resolved HERE so it holds before, and without, JavaScript.
 *
 * A FETCHED disclosure has no children to test at render time, so its section
 * is current only when the entry's own `activeMatch` says so.
 *
 * ─── WHY THE HREF GUARD SITS ON THE MATCH AND NOT ON THE WALK ──────────────
 *
 * A top-level entry may omit `href`, which is what makes the whole row a TOGGLE
 * rather than a link. Such a row can never be the page being viewed, so it never
 * takes {@link CURRENT_ENTRY_KEY} — and that omission is the whole invariant,
 * not an oversight to be patched later.
 *
 * Its CHILDREN are pages, though. Returning the entry untouched — which this did
 * for as long as `href` was required at every level — left the child the reader
 * is actually on with no `aria-current` anywhere in the navigation, and left
 * {@link CURRENT_SECTION_KEY} unset, so the list they arrived through was shut
 * on arrival. The walk therefore runs for every entry and only the entry's OWN
 * match is gated.
 */
function markItems(items: readonly unknown[], matcher: EntryMatcher): readonly unknown[] {
  return items.map((item) => {
    if (!isRecord(item)) return item
    const isCurrent = entryIsCurrent(item['href'], item['activeMatch'], matcher)
    const children = Array.isArray(item['children'])
      ? markChildren(item['children'], matcher)
      : undefined
    return {
      ...item,
      ...(children === undefined ? {} : { children }),
      ...(isCurrent ? { [CURRENT_ENTRY_KEY]: true } : {}),
      ...(matchesAtOrBelow(item, matcher) ? { [CURRENT_SECTION_KEY]: true } : {}),
    }
  })
}

/**
 * Mark the sub-entries, and the LEAVES beneath any of them.
 *
 * Recursive rather than one level deep, because the third level is where the
 * reader most often is: a kit category is a filter of one page, so an operator
 * arriving on `/design-system/ui-kit?category=interactive` is sitting on a leaf
 * and nothing above it matches exactly. Marking only sub-entries would leave
 * that page with no `aria-current` anywhere in its navigation.
 *
 * The recursion terminates on the schema rather than on a depth counter: a leaf
 * is `SidebarLeafItemSchema`, which declares no `children`, so a third call is
 * unreachable for a decoded config. Written generally anyway, since this walks
 * `unknown` and a guard that depends on a shape it does not check is a guard
 * waiting to be wrong.
 */
function markChildren(children: readonly unknown[], matcher: EntryMatcher): readonly unknown[] {
  return children.map((child) => {
    if (!isRecord(child) || typeof child['href'] !== 'string') return child
    const nested = Array.isArray(child['children'])
      ? markChildren(child['children'], matcher)
      : undefined
    return {
      ...child,
      ...(nested === undefined ? {} : { children: nested }),
      ...(entryIsCurrent(child['href'], child['activeMatch'], matcher)
        ? { [CURRENT_ENTRY_KEY]: true }
        : {}),
    }
  })
}
