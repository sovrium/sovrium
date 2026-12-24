/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The wire half of a content-only (SPA) navigation: asking for a partial,
 * deciding whether the answer IS one, and applying what it carries for the
 * document around the swapped region (title, density, client script).
 *
 * The header names are spelled here rather than imported: this module is
 * client-bundle code and the server constants live in
 * `presentation/api/runtime/content-partial.ts`, which the browser must never
 * pull in. The two spellings must agree; `content-partial.test.ts` pins the
 * server half, and the title header is asserted end-to-end by
 * [internal ref].
 */

import { toSafeRedirectPath } from '@/domain/kernel/url/redirect-safety'

const PARTIAL_HEADER = 'X-Sovrium-Partial'
const PARTIAL_VALUE = 'content'
/**
 * Marks a request sent ahead of a click. A page cannot set the browser's own
 * `Sec-Purpose` on a `fetch`, so the engine says it in a header of its own; the
 * server answers it exactly as the partial it is.
 */
const PREFETCH_HEADER = 'X-Sovrium-Prefetch'
const TITLE_HEADER = 'X-Sovrium-Title'
const DENSITY_HEADER = 'X-Sovrium-Density'
const NEEDS_CLIENT_HEADER = 'X-Sovrium-Needs-Client'
/**
 * Names, opaquely, the reader a page's partial was drawn for, so a page kept in
 * the tab's memory is never shown to anyone else (`spa-nav-page-store.ts`).
 */
const READER_HEADER = 'X-Sovrium-Reader'

/**
 * How a navigation swaps: `mount` keeps the region node and replaces its
 * children (the operator console), `app` replaces the region node itself.
 */
export type SpaNavScope = 'mount' | 'app'

/** The page client script a region may need, at its unprefixed path. */
const CLIENT_SCRIPT_PATH = '/assets/client.js'

/** The same script under the content-hashed name a prebuilt release emits. */
const HASHED_CLIENT_SCRIPT = 'script[src*="/assets/client-"]'

/** What a partial answer carries. */
export interface PartialAnswer {
  readonly html: string
  /** The final URL, after any redirect the fetch followed. */
  readonly url: string
  readonly title: string | undefined
  readonly density: string | undefined
  readonly needsClient: boolean
  /**
   * The reader the server drew it for, as an opaque key: empty when the server
   * names none, and absent from a static host's answer (there is no reader there
   * either) and from the page a document opened on, until an answer names one.
   */
  readonly reader?: string
  /**
   * Whether the answer says no cache may store it (`Cache-Control: no-store`:
   * an invitation, a page unlocked by a password, a two-step code page): it is
   * shown, never kept to be shown again.
   */
  readonly noStore?: boolean
  /**
   * An answer sent in parts, taken on its first part (`spa-nav-parts.ts`): reads
   * the rest, handing `onPart` everything arrived so far each time a part
   * completes, and resolves with the whole answer. Absent from an answer whole.
   */
  readonly rest?: (onPart: (html: string) => void) => Promise<string>
  /**
   * When this partial was asked for (`Date.now()`): a write the page saw
   * answered after it may be missing from the answers its data block carries,
   * so the block seeds no island then (`seed-page-data.ts`). Absent from a
   * static host's document, which no write reaches.
   */
  readonly asked?: number
}

/** A partial, or the URL a full navigation should load instead. */
export type FetchedPartial =
  | { readonly ok: true; readonly answer: PartialAnswer }
  | { readonly ok: false; readonly fallbackUrl: string; readonly refusal?: PartialRefusal }

/**
 * Why a partial did not come back, when that changes what the reader is shown:
 * the request never reached the server (`offline`), or the server refused it
 * the way it refuses a caller with no session (401, or the anti-enumeration 404).
 */
export type PartialRefusal = 'offline' | 'unauthorized'

/**
 * Whether the response says its body IS a partial.
 *
 * A route that cannot extract its region answers with the FULL document, and a
 * full document swapped into a region nests a whole page inside the first. The
 * echo is the server's statement that it did not fall back.
 */
const isEchoedPartial = (response: Response): boolean =>
  response.headers.get(PARTIAL_HEADER) === PARTIAL_VALUE

/**
 * A partial the server answered but did not serve: 401, and the 404 a caller
 * with no session is given in its place, are told apart from every other
 * answer, so the console can ask whether the session ended.
 */
const declinedPartial = (response: Response, fallbackUrl: string): FetchedPartial =>
  response.status === 401 || response.status === 404
    ? { ok: false, fallbackUrl, refusal: 'unauthorized' }
    : { ok: false, fallbackUrl }

/** A partial whose request never reached the server — offline, unless it was aborted. */
const unreachedPartial = (url: string, signal: AbortSignal | undefined): FetchedPartial =>
  signal?.aborted === true
    ? { ok: false, fallbackUrl: url }
    : { ok: false, fallbackUrl: url, refusal: 'offline' }

/**
 * How a partial is asked for: `prefetch` marks a request sent ahead of a click,
 * and `adoptDocument` reads an answer that is not a partial but may still be
 * swapped (a static host answers every request with the whole document).
 */
export interface FetchPartialOptions {
  readonly prefetch?: boolean
  readonly adoptDocument?: (response: Response) => Promise<PartialAnswer | undefined>
}

/** The headers a partial request carries. */
const requestHeaders = (options: FetchPartialOptions): Record<string, string> => ({
  [PARTIAL_HEADER]: PARTIAL_VALUE,
  Accept: 'text/html',
  ...(options.prefetch === true && { [PREFETCH_HEADER]: '1' }),
})

/** An OK answer that is not a partial, read as one when the caller can (a static host's document). */
const adoptedDocument = async (
  response: Response,
  options: FetchPartialOptions
): Promise<PartialAnswer | undefined> =>
  response.ok && !isEchoedPartial(response) && options.adoptDocument !== undefined
    ? options.adoptDocument(response)
    : undefined

/** A partial answer: its body, and what its headers say about the document around it. */
const partialAnswerOf = async (
  response: Response,
  url: string,
  asked: number
): Promise<PartialAnswer> => ({
  html: await response.text(),
  url,
  title: response.headers.get(TITLE_HEADER) ?? undefined,
  density: response.headers.get(DENSITY_HEADER) ?? undefined,
  needsClient: response.headers.get(NEEDS_CLIENT_HEADER) === '1',
  reader: response.headers.get(READER_HEADER) ?? '',
  noStore: /no-store/i.test(response.headers.get('Cache-Control') ?? ''),
  asked,
})

/**
 * Fetch a content-only partial.
 *
 * `fetch` follows a 302 transparently, so `response.url` is the redirected
 * target when a bare console object-page path resolved to its first object
 * (Pass 1 item 1.5a) — the console swaps it and pushes that URL. An app page
 * that redirects is a different matter: an app redirects to send the reader
 * somewhere else entirely (a sign-in page, a moved page), so the `app` scope
 * hands a redirect to a full navigation of the redirected URL.
 */
export async function fetchPartial(
  url: string,
  scope: SpaNavScope,
  signal: AbortSignal | undefined,
  options: FetchPartialOptions = {}
): Promise<FetchedPartial> {
  const asked = Date.now()
  try {
    const response = await fetch(url, { headers: requestHeaders(options), signal })
    // Falls back to the requested URL when the response exposes no `url` (defensive).
    const finalUrl = response.url || url
    if (scope === 'app' && response.redirected) return declinedPartial(response, finalUrl)
    const adopted = await adoptedDocument(response, options)
    if (adopted !== undefined) return { ok: true, answer: { ...adopted, url: finalUrl } }
    if (!response.ok || !isEchoedPartial(response)) {
      return declinedPartial(response, response.redirected ? finalUrl : url)
    }
    return { ok: true, answer: await partialAnswerOf(response, finalUrl, asked) }
  } catch {
    // A rejected fetch that was not ABORTED never reached the server: the
    // reader is offline (or the server is), which a full navigation would turn
    // into the browser's own error page.
    return unreachedPartial(url, signal)
  }
}

/**
 * Adopt the swapped-in page's document title.
 *
 * A missing header leaves the current title alone: a destination that declares
 * no title is not a destination whose title is empty, and blanking the tab is a
 * louder wrong answer than keeping a stale one.
 */
export function adoptTitle(encoded: string | undefined): void {
  if (encoded === undefined || encoded === '') return
  try {
    document.title = decodeURIComponent(encoded)
  } catch {
    // A malformed percent-sequence would throw; a stale title beats a crashed
    // navigation, so the swap carries on with the title it had.
  }
}

/**
 * Adopt the swapped-in page's density step on the document root, which the
 * region's body cannot reach. Absent leaves the current step alone.
 */
export function adoptDensity(density: string | undefined): void {
  if (density === undefined || density === '') return
  document.documentElement.dataset.density = density
}

/**
 * The path prefix this document's assets are served under, read off an asset
 * the document already loads — so an app served under a base path asks for the
 * client script where its other assets live.
 */
function assetPathPrefix(): string {
  const probe =
    document.querySelector('script[src*="/assets/islands/"]')?.getAttribute('src') ??
    [...document.querySelectorAll('link[rel="stylesheet"]')]
      .map((link) => link.getAttribute('href'))
      .find(isEngineStylesheetHref)
  if (probe === undefined || probe === null) return ''
  const { pathname } = new URL(probe, window.location.href)
  return pathname.slice(0, Math.max(0, pathname.indexOf('/assets/')))
}

/**
 * Whether an href is the engine's own stylesheet, under either of the names it
 * is served by: the stable `/assets/output.css`, or the content-versioned
 * `/assets/output-<hash>.css` every rendered page actually links. Matching only
 * the stable name missed every real page, so a base-path app asked for its
 * client script at the root.
 */
export function isEngineStylesheetHref(href: string | null | undefined): href is string {
  return href !== null && href !== undefined && ENGINE_STYLESHEET.test(href)
}

const ENGINE_STYLESHEET = /\/assets\/output(?:-[a-f0-9]{8})?\.css(?:[?#]|$)/

/**
 * Load the page client script once, when a swapped-in region needs it and the
 * document was served without it (a page with no interactive features does not
 * ship it, and a swap does not re-run the document's own `<script>` tags).
 */
export function ensureClientScript(): void {
  // Either name counts: a prebuilt release references the script by its
  // content-hashed name (`/assets/client-<hash>.js`), and loading the alias on
  // top would run it twice.
  if (document.querySelector(`script[src$="${CLIENT_SCRIPT_PATH}"], ${HASHED_CLIENT_SCRIPT}`)) {
    return
  }
  const src = toSafeRedirectPath(`${assetPathPrefix()}${CLIENT_SCRIPT_PATH}`)
  if (src === undefined) return
  // A module script, as the server emits it: the entry is the client runtime's
  // loader, whose split build imports its chunks and so cannot run classic.
  const script = document.createElement('script')
  script.type = 'module'
  script.dataset.sovriumRuntime = 'core'
  script.src = src
  document.body.append(script)
}
