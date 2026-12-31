/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The evidence explore gathers around one action BESIDE the landmark diff, and
 * the reasons it gives for an action not being `nothing`. Pure.
 *
 * The landmark diff (`dom-diff.ts`) only sees what the DOM says. Some controls
 * do something the DOM does not show: the theme toggle flips a class on
 * `<html>` (no node, no landmark), a Copy button writes the clipboard, a
 * `_blank` link opens a tab, a file picker opens a native chooser, a sidebar
 * collapse changes a `data-state`. Each of those is its own field, so a review
 * can read WHY a row is not `nothing`, and `nothing` is left only for an
 * action after which every one of them was quiet.
 */

/** Request buckets: what was asked for, by Playwright resource type. */
export const REQUEST_TYPES = ['fetch', 'xhr', 'document', 'other'] as const
export type RequestType = (typeof REQUEST_TYPES)[number]
export type RequestCounts = { readonly [K in RequestType]: number }

export const NO_REQUESTS: RequestCounts = { fetch: 0, xhr: 0, document: 0, other: 0 }

/** The bucket of a Playwright `resourceType()`: everything that is not one of the three is `other`. */
export const requestTypeOf = (resourceType: string): RequestType =>
  resourceType === 'fetch' || resourceType === 'xhr' || resourceType === 'document'
    ? resourceType
    : 'other'

export const addRequestCounts = (a: RequestCounts, b: RequestCounts): RequestCounts => ({
  fetch: a.fetch + b.fetch,
  xhr: a.xhr + b.xhr,
  document: a.document + b.document,
  other: a.other + b.other,
})

/** `fetch 3 · xhr 0 · document 1 · other 7`. */
export const requestCountsLine = (counts: RequestCounts): string =>
  REQUEST_TYPES.map((t) => `${t} ${String(counts[t])}`).join(' · ')

export const requestTotal = (c: RequestCounts): number => c.fetch + c.xhr + c.document + c.other

/**
 * Share of viewport pixels that must differ before the screenshots count as a
 * change: 0.1 % (about 1 300 px at 1440 × 900). Below it sits anti-aliasing and
 * a focus ring; above it, a theme flip (most of the screen), a collapsed
 * sidebar, an expanded group, a suggestion typed into a box. A Copy icon
 * swapping to a tick can sit below it, which is why the clipboard is its own
 * signal rather than left to the pixels.
 */
export const PIXEL_DIFF_THRESHOLD = 0.001

/** What explore observed around one action, besides the landmark diff. */
export interface ActionSignals {
  /** `page.url()` AFTER the settle — where the page actually is, not the href the census read. */
  readonly urlAfter: string
  /** Main-frame document loads, a reload of the same URL included. */
  readonly documentLoads: number
  /** Changed share of the viewport between the before and after shots; `null` when not measured. */
  readonly pixelDiff: number | null
  /** URLs of the tabs the action opened (`target="_blank"`, `window.open`). */
  readonly popups: readonly string[]
  /** Native file choosers the action opened. */
  readonly fileChoosers: number
  /** `navigator.clipboard.writeText` / `write` / `execCommand('copy')` calls. */
  readonly clipboardWrites: number
  /** Suggested file names of the downloads the action started. */
  readonly downloads: readonly string[]
  /** Every request the action caused, by bucket (dev live-reload excluded). */
  readonly requestsByType: RequestCounts
  /** For a skip link: the element that held focus after it was followed. */
  readonly focusTarget?: string
}

/** One reason an action is not `nothing`, in the order a review reads them. */
export type SignalReason =
  | 'url'
  | 'url-search'
  | 'document'
  | 'popup'
  | 'download'
  | 'file-chooser'
  | 'clipboard'
  | 'focus'
  | 'pixels'
  | 'requests'

/** URL without its fragment: a `#hash` change is the same document. */
export const withoutFragment = (url: string): string => url.split('#')[0] ?? url

/**
 * URL without its `?search` and `#fragment`: the page itself. A tab that only
 * rewrites `?tab=…` (the MCP page's "Clients") stays on the page, so it is not
 * a navigation.
 */
export const pagePathOf = (url: string): string => withoutFragment(url).split('?')[0] ?? url

/** The `?search` of a URL, `''` when it has none. */
export const searchOf = (url: string): string => withoutFragment(url).slice(pagePathOf(url).length)

/**
 * Every signal that was NOT quiet, given the URL before the action. A path
 * change is `url`; the same path with another `?search` is `url-search` (in
 * place); a `#fragment`-only change is neither. A skip link's focus move
 * counts; anyone else's does not (a clicked button always takes focus).
 */
export const signalReasonsOf = (
  urlBefore: string,
  s: ActionSignals,
  skipLink: boolean,
  focusBefore?: string
): readonly SignalReason[] => [
  ...(pagePathOf(urlBefore) !== pagePathOf(s.urlAfter)
    ? (['url'] as const)
    : searchOf(urlBefore) !== searchOf(s.urlAfter)
      ? (['url-search'] as const)
      : []),
  ...(s.documentLoads > 0 ? (['document'] as const) : []),
  ...(s.popups.length > 0 ? (['popup'] as const) : []),
  ...(s.downloads.length > 0 ? (['download'] as const) : []),
  ...(s.fileChoosers > 0 ? (['file-chooser'] as const) : []),
  ...(s.clipboardWrites > 0 ? (['clipboard'] as const) : []),
  ...(skipLink && s.focusTarget !== undefined && s.focusTarget !== focusBefore
    ? (['focus'] as const)
    : []),
  ...(s.pixelDiff !== null && s.pixelDiff >= PIXEL_DIFF_THRESHOLD ? (['pixels'] as const) : []),
  ...(requestTotal(s.requestsByType) > 0 ? (['requests'] as const) : []),
]

/**
 * Whether a census item is a skip link: an in-page `#fragment` link. It is
 * hidden until focused, so it is followed by keyboard (focus, Enter) — a click
 * times out on it, which is what the first corpus recorded.
 */
export const isSkipLink = (item: { readonly role: string; readonly href?: string }): boolean =>
  item.role === 'link' && item.href !== undefined && /^#[\w-]+$/.test(item.href)
