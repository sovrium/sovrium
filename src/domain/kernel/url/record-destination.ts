/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { CONFIG_OWNED_ABSOLUTE } from './action-address-pin'
import { fillActionUrl, isStoredFilePath } from './action-url'
import { toSafeAssetUrl } from './asset-url-safety'
import { toSafeRedirectPath } from './redirect-safety'
import type { EndpointFill } from './endpoint-value'

/**
 * Where a page sends its reader: THE CONFIG SAYS WHERE, A RECORD SAYS WHICH ONE.
 *
 * A navigation address is a template the config writes, filled from a record: a
 * row's or a drawer's `navigate` action, a row click, a `url` button, a `fetch`
 * action in `mode: navigate`, a navigate button, a record-driven sidebar entry.
 * One rule decides what such an address leads to, in three parts.
 *
 *  1. A value INSIDE an address the config writes (`/customers/$record.slug`,
 *     `https://docs.example.com/d/$record.id`, `?ref=$record.code`) is one
 *     value, exactly as in an address a request is sent to (`fillActionUrl`):
 *     one path segment, one query value, on the site the config wrote. A value
 *     that cannot be one builds no address.
 *  2. A LONE reference (`$record.website`) lets the record hold the whole
 *     address. A page of this app is followed in place, and so is a stored
 *     file of this app; any other address of the app's API or of its assets is
 *     no destination; an `http(s)` address on another site is one that opens
 *     APART from the app, whatever the config says about tabs.
 *  3. `mailto:` and `tel:` are the config's to write: `mailto:$record.email` is
 *     an address, its value one value. A record never chooses a scheme. Words
 *     the config writes after the scheme (`?subject=Follow up`) are
 *     percent-encoded for it, the same on every site.
 *
 * Every navigation site asks {@link destinationOf}, on the server and in the
 * browser alike, so no site can follow a rule of its own.
 */

/** Where a filled navigation address leads. */
export interface RecordDestination {
  /** The address, as the URL parser or the one-value fill built it. */
  readonly href: string
  /**
   * The address was held whole by a record and is on another site: it opens in
   * a new tab, with no handle on the app and no referrer.
   */
  readonly apart?: true
}

/** What a caller knows that the template does not say. */
export interface DestinationContext {
  /** This app's own origin, where the caller knows it (`https://app.example.com`). */
  readonly site?: string
}

/** One `$<namespace>.<field>` reference and nothing else: no chain, no dotted path. */
const LONE_REFERENCE = /^\$[a-zA-Z_]\w*\.\w+$/

/** Is `template` one reference and nothing else, so that a record holds the whole address? */
export const isLoneReference = (template: string): boolean => LONE_REFERENCE.test(template.trim())

/** The two schemes a config may write in front of a value. */
const WRITTEN_SCHEME = /^(mailto|tel):/i

/** The app's own addresses that are not pages: its API and its built assets. */
const NOT_A_PAGE = /^\/(?:api|assets)(?:\/|$)/

const asWritten = (value: string): string => value

/** One value, encoded as one value. */
const oneValue = (value: string): string => encodeURIComponent(value.toWellFormed())

/** One value of a phone number, which keeps the `+` of its country code. */
const onePhoneValue = (value: string): string => oneValue(value).replace(/^%2B/i, '+')

/** One percent-decoding, or the text as written when it is not valid encoding. */
const decodedOnce = (text: string): string => {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/**
 * Is the rooted `address` one a record may send a reader to: a page of the
 * app, or one of its stored files? Judged on the path as written and as a
 * server that decodes it once or twice would read it.
 */
const isPageOrStoredFile = (address: string): boolean => {
  const [path = ''] = address.split(/[?#]/, 1)
  const once = decodedOnce(path)
  return isStoredFilePath(path) || ![path, once, decodedOnce(once)].some((p) => NOT_A_PAGE.test(p))
}

/** Where an address a record holds whole leads, or nowhere. */
const chosenByRecord = (
  value: string,
  context: DestinationContext
): RecordDestination | undefined => {
  const safe = toSafeAssetUrl(value)
  if (safe === undefined) return undefined
  const { site } = context
  // An address of this very site, written with its origin, is the path it names.
  const own = site !== undefined && (safe === site || safe.startsWith(`${site}/`))
  const rooted = own ? safe.slice(site.length) || '/' : safe
  if (!rooted.startsWith('/')) return { href: safe, apart: true }
  return isPageOrStoredFile(rooted) ? { href: rooted } : undefined
}

/** What the config may not write after `mailto:` or `tel:`: a fragment mark, a control character. */
const NEVER_IN_CONTACT_TEXT = /[#\p{Cc}]/u

/**
 * A character an address is not written with (a space, an accented letter, a
 * double quote, an angle bracket, a backslash), or a `%` that does not open a
 * percent-encoded byte.
 */
const NOT_AN_ADDRESS_CHARACTER = /%(?![0-9A-Fa-f]{2})|[^\w.~!$&'()*+,;=:@/?%-]/gu

/**
 * The text of a `mailto:` or `tel:` address with the config's plain words
 * percent-encoded as UTF-8. A byte already written `%XX` is kept, never encoded
 * twice, and `?`, `&`, `=`, `@`, `,` and `;` keep their meaning. Every filled
 * value arrives here already encoded as one value, so a raw character can only
 * be one the config wrote, and a value is left exactly as it was filled.
 */
const plainWordsEncoded = (filled: string): string =>
  filled.toWellFormed().replace(NOT_AN_ADDRESS_CHARACTER, (character) => oneValue(character))

/**
 * `mailto:` or `tel:` as the config wrote it, each value it fills one value and
 * the words the config writes around them encoded for it.
 */
const schemeAddress = (
  scheme: string,
  rest: string,
  fill: EndpointFill
): RecordDestination | undefined => {
  if (NEVER_IN_CONTACT_TEXT.test(rest)) return undefined
  const at = rest.indexOf('?')
  const encode = scheme === 'tel' ? onePhoneValue : oneValue
  const address = plainWordsEncoded(fill(at < 0 ? rest : rest.slice(0, at), encode))
  if (address === '') return undefined
  const query = at < 0 ? '' : `?${plainWordsEncoded(fill(rest.slice(at + 1), oneValue))}`
  return { href: `${scheme}:${address}${query}` }
}

/**
 * Where `template`, filled by `fill`, sends a reader — or `undefined` when it
 * is no destination: a link is drawn without an address, a press goes nowhere.
 *
 * `fill` substitutes the template's references, writing each value through the
 * encoder it is handed; the surrounding text is the config's and is never
 * encoded. A template with nothing to fill is judged as the config's own
 * address.
 */
export const destinationOf = (
  template: string,
  fill: EndpointFill,
  context: DestinationContext = {}
): RecordDestination | undefined => {
  const written = template.trim()
  if (isLoneReference(written)) return chosenByRecord(fill(written, asWritten), context)
  const scheme = WRITTEN_SCHEME.exec(written)
  if (scheme !== null) {
    return schemeAddress((scheme[1] ?? '').toLowerCase(), written.slice(scheme[0].length), fill)
  }
  const filled = fillActionUrl(written, fill)
  if (filled === undefined) return undefined
  const href = CONFIG_OWNED_ABSOLUTE.test(written)
    ? toSafeAssetUrl(filled)
    : toSafeRedirectPath(filled)
  return href === undefined ? undefined : { href }
}
