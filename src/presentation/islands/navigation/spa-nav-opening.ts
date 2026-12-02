/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The page a document opened on, as in-page navigation keeps it: the region
 * the server sent, taken before any island drew into it, with the stamps the
 * server put on it read off (the reader it was drawn for, and the session mark
 * it was drawn under). The reader stamp is taken out, so it reads as a partial
 * of the same page, which names its reader in a header and its mark on the tag.
 *
 * The region is read by the client runtime's loader as it starts
 * (`../client.ts`), which the document runs ahead of the island entry, and
 * left under a key this module takes it from. A region read any later is not
 * the server's any more, and is never kept: shown again, an island host still
 * flagged as mounted would be skipped by the island runtime and stay dead.
 */

import { MARK_STAMP } from './spa-nav-session-mark'
import type { PartialAnswer } from './spa-nav-partial'

/**
 * The marker of a page that loads as a whole document (`scripts`, `presence`,
 * a layout sidebar): never kept, so never shown from memory.
 */
const LOADS_IN_FULL = '[data-loads-in-full]'

/**
 * The stamp a server puts on the region of a whole document: the reader it was
 * drawn for (`page-partial.ts`), or empty for an answer never to be kept.
 */
const READER_STAMP = 'data-sovrium-reader'

/**
 * The marks of a region that is no longer as the server sent it: a host an
 * island has drawn into, and the data block of a page sent in parts, whose
 * island entry runs as the parts arrive and joins the blocks as it goes
 * (`runtime/arriving-parts.ts`).
 */
const DRAWN_INTO = /\sdata-(?:island-mounted|sovrium-page-data)=/

/**
 * A banner or a footer the page draws of its own, outside its region
 * (`spa-nav-shells.ts`). The loader reads the region alone, so such a page is
 * not kept from its document: shown again from memory, it would lose them.
 */
const OWN_CHROME = '[data-page-banner],[data-page-footer]'

/** Where the loader leaves the opening region's markup (`../client.ts` writes the same key). */
const OPENING_KEY = Symbol.for('sovrium-opening')

/**
 * Take the opening region's markup the loader left, so it is held nowhere
 * else: once the store forgets the page, nothing keeps it.
 */
export function takeOpening(): string | undefined {
  const holder = globalThis as typeof globalThis & Record<symbol, string | undefined>
  const opening = holder[OPENING_KEY]
  delete holder[OPENING_KEY]
  return opening
}

/** What the opening page says, and what of it may be kept. */
export interface Opening {
  /** The session mark the page names, `null` or `undefined` when it names none. */
  readonly mark: string | null | undefined
  /**
   * The page to keep, with the reader it names (`undefined` for a static
   * host's page, which names none until the first answer does), or `undefined`
   * when it may not be kept.
   */
  readonly kept: { readonly answer: PartialAnswer; readonly reader: string | undefined } | undefined
}

/**
 * Read the page the document opened on, from `opening`, its region as the
 * server sent it; or, given `page`, a whole document read again for the page on
 * screen (`spa-nav-refresh.ts`), whose region is `opening`.
 */
export function readOpening(
  regionId: string,
  opening: string | undefined,
  page: Document = document
): Opening {
  const region = page.getElementById(regionId)
  const stamp = region?.getAttribute(READER_STAMP) ?? undefined
  const mark = region?.getAttribute(MARK_STAMP)
  if (
    opening === undefined ||
    stamp === '' ||
    DRAWN_INTO.test(opening) ||
    page.querySelector(`${LOADS_IN_FULL},${OWN_CHROME}`) !== null
  ) {
    return { mark, kept: undefined }
  }
  const answer: PartialAnswer = {
    html: opening.replace(` ${READER_STAMP}="${stamp ?? ''}"`, ''),
    url: window.location.href,
    title: encodeURIComponent(page.title),
    density: page.documentElement.dataset.density,
    needsClient: false,
  }
  return { mark, kept: { answer, reader: stamp } }
}
