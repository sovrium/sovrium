/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { toSafeClickDestination } from '@/domain/kernel/url/click-destination'
import { buildNavigateClick, isNavigateAction } from '../elements/button-navigate-action'

/** One key of a config object read loosely: `undefined` when the value holds none. */
const fieldOf = (value: unknown, key: string): unknown =>
  typeof value === 'object' && value !== null ? Reflect.get(value, key) : undefined

/** Where a clickable card or item leads, and whether it opens in a new tab. */
export interface ClickLink {
  readonly href: string
  readonly newTab: boolean
}

/** A web address written whole: it leads off this site, so it opens in a new tab. */
const OFF_SITE = /^https?:/i

/**
 * Where a clickable card or item leads, by the rule a button with the same
 * click follows, so the two never lead to different places:
 *
 *  - `interactions.click.navigate` or `openUrl`, held to the page's click rule
 *    (`toSafeClickDestination`, the server form of the click enhancer's own):
 *    a path, `#section`, `?query`, an `http(s)` address, `mailto:` or `tel:`;
 *  - an item's `action` of type `navigate`, by the one navigation rule
 *    (`destinationOf`, through `buildNavigateClick`), as a navigate button's.
 *
 * It opens in a new tab when the config asks (`openInNewTab`) and for an
 * address on another site. Anything the rule refuses is no link at all.
 */
export const clickLinkOf = (source: {
  readonly interactions?: unknown
  readonly action?: unknown
}): ClickLink | undefined => {
  const click = fieldOf(source.interactions, 'click')
  const address = fieldOf(click, 'navigate') ?? fieldOf(click, 'openUrl')
  if (address !== undefined) {
    const href = toSafeClickDestination(address)
    if (href === undefined) return undefined
    return { href, newTab: fieldOf(click, 'openInNewTab') === true || OFF_SITE.test(href) }
  }
  if (!isNavigateAction(source.action)) return undefined
  const to = buildNavigateClick(source.action, undefined)
  if (to?.openUrl !== undefined) return { href: to.openUrl, newTab: true }
  return to?.navigate === undefined ? undefined : { href: to.navigate, newTab: false }
}

/** The attributes of the `<a>` a link is served as: a new tab gets no handle on this one. */
export const linkAttributes = (link: ClickLink): Readonly<Record<string, string>> =>
  link.newTab
    ? { href: link.href, target: '_blank', rel: 'noopener noreferrer' }
    : { href: link.href }

/**
 * The click a card or an item holding controls of its own gives the page's
 * click enhancer, which follows it on a click anywhere outside those controls.
 * Its title, when it has one, is the link (the keyboard's stop, and the link
 * before any script). No cover is stretched over the box: a click lands on what
 * the reader clicked, its text stays selectable, and no control sits under
 * another element.
 */
export const clickAttributes = (link: ClickLink): Readonly<Record<string, string>> =>
  link.newTab
    ? { 'data-click-open-url': link.href, 'data-click-open-in-new-tab': 'true' }
    : { 'data-click-navigate': link.href }
