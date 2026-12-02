/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Pure validation of a CONTACT address: a `mailto:` or a `tel:` address a page
 * hands to the reader's mail or phone program.
 *
 * It is the third canonical check of this directory, beside
 * {@link toSafeRedirectPath} (a path on this site) and {@link toSafeAssetUrl}
 * (a path on this site or an `http(s)` address). Those two refuse every other
 * scheme, and stay that way; this one admits exactly two, and nothing a web
 * address is:
 *
 *  - the scheme is `mailto:` or `tel:`, written in lower case at the very
 *    start: no leading whitespace, no other scheme, and never one the URL
 *    parser would have to guess;
 *  - what follows is not empty, does not open on `?`, and is made only of the
 *    characters an address is written with: letters, digits, `-._~`,
 *    `!$&'()*+,;=`, `:@/?` and percent-encoded bytes. A space, a control
 *    character, a quote, an angle bracket, a backslash, `#` and any raw
 *    non-ASCII character are refused, so a value has to arrive encoded.
 *
 * A refusal is `undefined`, which every caller treats as an ABSENCE: nothing is
 * followed.
 *
 * The check says WHAT the address is, never WHO chose it. Who may write one of
 * these two schemes is the navigation rule's to decide (`record-destination.ts`:
 * the config writes the scheme, a record fills one value of the address). A
 * caller hands this check only an address that rule built.
 *
 * As with its two siblings, the result is the URL parser's own `href`, never
 * the caller's text: for an admitted address the two are the same characters,
 * and the parser's output is what static analysis reads as checked.
 */

/** `mailto:` or `tel:`, then one or more address characters, the first not `?`. */
const CONTACT_ADDRESS = /^(?:mailto|tel):(?!\?)(?:[\w.~!$&'()*+,;=:@/?-]|%[0-9A-Fa-f]{2})+$/

/**
 * The address `value` denotes, serialised by the URL parser, when it is a
 * `mailto:` or `tel:` address written with safe characters only; `undefined`
 * for anything else.
 */
export const toSafeContactAddress = (value: unknown): string | undefined => {
  if (typeof value !== 'string' || !CONTACT_ADDRESS.test(value)) return undefined
  try {
    const url = new URL(value)
    return url.protocol === 'mailto:' || url.protocol === 'tel:' ? url.href : undefined
  } catch {
    return undefined
  }
}
