/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What markup a file holds, read from its ROOT element: HTML, SVG, or any
 * other XML (a GPX track, a KML map, an RSS feed…).
 *
 * The root is the first element after the preamble: a byte-order mark,
 * whitespace, the `<?xml` prolog and other processing instructions, comments
 * and the doctype (its internal subset included). The preamble is read in one
 * pass over the part of the file the judge reads (64 KiB, not a first
 * kilobyte), so an SVG behind a long licence comment is still an SVG.
 *
 *  - root `svg` (with or without a namespace prefix): `image/svg+xml`;
 *  - root `html`, or an HTML doctype: `text/html`;
 *  - any other root: `application/xml`, never HTML;
 *  - no root to be found: `application/xml` behind a prolog, `text/html`
 *    otherwise, since a browser parses such bytes as HTML.
 *
 * Bytes that do not open with `<` (after the mark and whitespace) are not
 * markup: `undefined`.
 */

/**
 * The preamble, item by item, then the root element's name. Every item has
 * one way to match (its body cannot run past its own end marker), so the
 * expression never backtracks into itself.
 */
const PREAMBLE_THEN_ROOT =
  /^(?:\s|<\?(?:[^?]|\?(?!>))*\?>|<!--(?:[^-]|-(?!->))*-->|<!(?!--)(?:[^>[]|\[[^\]]*\])*>)*<([A-Za-z_][\w.:-]*)/

const HTML_DOCTYPE = /<!doctype\s+html/i
const XML_PROLOG = /^\s*<\?xml[\s?]/

/** The markup type the root names, once the preamble is known. */
const typeOfRoot = (root: string, preamble: string): string => {
  const local = (root.split(':').at(-1) ?? root).toLowerCase()
  if (local === 'svg') return 'image/svg+xml'
  if (local === 'html' || HTML_DOCTYPE.test(preamble)) return 'text/html'
  return 'application/xml'
}

/** The root element and the preamble before it. */
interface RootReading {
  readonly root: string
  readonly preamble: string
}

/** The root reading, `'no-root'` when none follows the preamble, `'outsized'` when the expression gives up. */
const readRoot = (text: string): RootReading | 'no-root' | 'outsized' => {
  try {
    const match = PREAMBLE_THEN_ROOT.exec(text)
    const root = match?.[1]
    return match === null || root === undefined ? 'no-root' : { root, preamble: match[0] }
  } catch {
    return 'outsized'
  }
}

/**
 * `text/html`, `image/svg+xml` or `application/xml` when `bytes` are markup,
 * by their root element; `undefined` when they do not open with `<`.
 *
 * UTF-16 with a byte-order mark is decoded as such, so UTF-16 markup is markup.
 * `bytes` may be the file's first part only, `fileSize` its whole length: a
 * root found in that part decides whatever the file's size, and only a
 * preamble that runs past the part read leaves the file not judged markup
 * (`undefined`), so its claims decide.
 */
export const markupType = (bytes: Uint8Array, fileSize = bytes.length): string | undefined => {
  const text = decodedText(bytes)
  if (!text.trimStart().startsWith('<')) return undefined
  const reading = readRoot(text)
  if (typeof reading === 'object') return typeOfRoot(reading.root, reading.preamble)
  if (fileSize > bytes.length) return undefined
  return reading === 'no-root' && XML_PROLOG.test(text) ? 'application/xml' : 'text/html'
}

/** The UTF-16 encoding a byte-order mark names, or `undefined` when the bytes open with none. */
export const utf16Encoding = (bytes: Uint8Array): 'utf-16le' | 'utf-16be' | undefined => {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le'
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be'
  return undefined
}

/** The text of `bytes`: UTF-16 by its byte-order mark, UTF-8 otherwise (leniently), the mark dropped. */
export const decodedText = (bytes: Uint8Array): string =>
  new TextDecoder(utf16Encoding(bytes) ?? 'utf-8', { fatal: false })
    .decode(bytes)
    .replace(/^\uFEFF/, '')

/** True for the markup types a browser runs a script in. */
export const isActiveMarkupType = (type: string): boolean =>
  type === 'text/html' || type === 'image/svg+xml'
