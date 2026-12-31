/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * In-page navigation on a site built with `sovrium build` and served by a
 * plain static host.
 *
 * A static host answers a partial request with the whole destination
 * document, and no `X-Sovrium-Partial` echo. A Sovrium server never does that
 * by accident: when it declines a partial it answers the whole document too,
 * but every page it answers says `Vary: X-Sovrium-Partial`. So a whole
 * document WITHOUT that `Vary` came from a static host, and is swapped when it
 * is a page of the same app — the same `data-sovrium-navigation` marker on its
 * root element, and a `<main id="main-content">`. Anything else (a page outside
 * the build, another site's page, a server's decline) loads in full.
 */

import type { PartialAnswer } from './spa-nav-partial'

/** The marker every page taking part carries on its root element. */
const NAVIGATION_ATTRIBUTE = 'data-sovrium-navigation'

/** The region a page's navigation swaps. */
const REGION_ID = 'main-content'

/** The stamp a server puts on a whole document's region: the reader it was drawn for (`spa-nav-opening.ts`). */
const READER_STAMP = 'data-sovrium-reader'

/** Whether a response came from a Sovrium server, which varies every page on the partial header. */
const variesOnPartial = (response: Response): boolean =>
  (response.headers.get('vary') ?? '').toLowerCase().includes('x-sovrium-partial')

/** Whether a response is an HTML document. */
const isHtml = (response: Response): boolean =>
  (response.headers.get('content-type') ?? '').toLowerCase().includes('text/html')

/** The reader `region` was drawn for, its stamp taken off: none when it names none. */
function takeReader(region: Element): Pick<PartialAnswer, 'reader' | 'noStore'> {
  const reader = region.getAttribute(READER_STAMP)
  region.removeAttribute(READER_STAMP)
  if (reader === null) return {}
  return reader === '' ? { reader, noStore: true } : { reader }
}

/**
 * Read a static host's answer as a partial, or `undefined` when it is not a
 * page of this app that can be swapped in.
 *
 * The document is parsed inert (`DOMParser` runs nothing and loads nothing);
 * only its region, its title, its density step and whether it asks for the
 * page client runtime are kept. The reader its region names (a built page is
 * drawn for a visitor) is read off it as a partial's header would carry it, so
 * the page kept from it is told apart from another reader's like any other
 * (`spa-nav-page-store.ts`); an empty stamp is an answer never to be kept.
 */
export async function adoptStaticDocument(response: Response): Promise<PartialAnswer | undefined> {
  if (variesOnPartial(response) || !isHtml(response)) return undefined
  const marker = document.documentElement.getAttribute(NAVIGATION_ATTRIBUTE)
  if (marker === null) return undefined
  const parsed = new DOMParser().parseFromString(await response.text(), 'text/html')
  const region = parsed.getElementById(REGION_ID)
  if (parsed.documentElement.getAttribute(NAVIGATION_ATTRIBUTE) !== marker || region === null) {
    return undefined
  }
  const runtime = parsed.querySelector('script[data-sovrium-runtime]')
  const stamped = takeReader(region)
  // The page's own banner and footer, drawn around its region, travel with it (`spa-nav-shells.ts`).
  const chrome = (edge: string): string =>
    parsed.querySelector(`[data-page-${edge}]`)?.outerHTML ?? ''
  return {
    ...stamped,
    html: `${chrome('banner')}${region.outerHTML}${chrome('footer')}`,
    url: response.url,
    title: parsed.title === '' ? undefined : encodeURIComponent(parsed.title),
    density: parsed.documentElement.dataset.density,
    needsClient: (runtime?.getAttribute('data-sovrium-runtime') ?? '').split(' ').includes('core'),
  }
}
